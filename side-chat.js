const fs = require('fs');
const os = require('os');
const {
  AgyRunner,
  getAssistantPlainText,
  sanitizeMsgForWire,
  applyStreamEventToMsg
} = require('./agy-bridge');
const { StorageManager } = require('./storage');
const { isAuthFailureText } = require('./account-manager');

function sideUid(prefix = 'side') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildMainContextSummary(mainConv, maxTurns = 6, maxChars = 4000) {
  if (!mainConv || typeof mainConv !== 'object') {
    return { summary: '', validMsgCount: 0 };
  }
  const rawMsgs = Array.isArray(mainConv.messages) ? mainConv.messages : [];
  const validEntries = [];

  for (const m of rawMsgs) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    if (m.role === 'user') {
      const rawUser = String(m.displayText || m.rawText || m.text || '').trim();
      if (!rawUser) continue;
      const clipped = rawUser.length > 600 ? `${rawUser.slice(0, 600)}…` : rawUser;
      validEntries.push({ role: 'user', line: `用户: ${clipped.replace(/\s+/g, ' ')}` });
    } else {
      const plain = getAssistantPlainText(m).trim();
      const toolNames = Array.isArray(m.tools) && m.tools.length > 0
        ? Array.from(new Set(m.tools.map((t) => t?.name).filter(Boolean))).slice(0, 6)
        : [];
      if (!plain && toolNames.length === 0 && !m.error) continue;
      const toolHint = toolNames.length > 0 ? ` [已调用工具: ${toolNames.join(', ')}]` : '';
      const errHint = m.error ? ` [错误: ${String(m.error).slice(0, 140)}]` : '';
      const body = plain ? (plain.length > 800 ? `${plain.slice(0, 800)}…` : plain) : '';
      const combined = `${body}${toolHint}${errHint}`.replace(/\s+/g, ' ').trim();
      if (!combined) continue;
      validEntries.push({ role: 'assistant', line: `助手: ${combined}` });
    }
  }

  const validMsgCount = validEntries.length;
  if (validMsgCount === 0) {
    return { summary: '', validMsgCount: 0 };
  }

  const recent = validEntries.slice(-maxTurns);
  const headerLines = [
    `主会话标题: ${String(mainConv.title || '新对话').trim()}`,
    mainConv.cwd ? `工作目录: ${mainConv.cwd}` : '',
    mainConv.model ? `主模型: ${mainConv.model}` : ''
  ].filter(Boolean);
  const header = headerLines.join('\n');

  // Keep total summary strictly <= maxChars while favoring the most recent turns
  const keptLines = [];
  let usedChars = header.length + 2;
  for (let i = recent.length - 1; i >= 0; i--) {
    const line = recent[i].line;
    const needed = line.length + 1;
    if (usedChars + needed <= maxChars) {
      keptLines.unshift(line);
      usedChars += needed;
    } else {
      const remaining = maxChars - usedChars - 2;
      if (remaining >= 60 && keptLines.length === 0) {
        keptLines.unshift(`${line.slice(0, remaining)}…`);
      }
      break;
    }
  }

  const summary = `${header}\n${keptLines.join('\n')}`.slice(0, maxChars);
  return { summary, validMsgCount };
}

class SideChatManager {
  constructor(deps = {}) {
    this.storage = deps.storage || new StorageManager();
    this.runner = deps.runner || new AgyRunner();
    this.getConversationFull = deps.getConversationFull || (() => null);
    this.onEvent = deps.onEvent || (() => {});
    this.liveRuns = new Map(); // scopeId -> RunCtx (completely isolated from main liveRuns)
  }

  _emit(type, payload = {}) {
    const evt = { type, ...payload };
    try {
      this.onEvent(evt);
    } catch {}
  }

  _sanitizeThread(thread, liveCtx = null) {
    const msgs = Array.isArray(thread?.messages) ? thread.messages.slice() : [];
    const cleaned = msgs.map((m) => {
      if (!m) return m;
      const wire = sanitizeMsgForWire(m);
      if (!liveCtx && wire.streaming) {
        return { ...wire, streaming: false, statusText: '' };
      }
      return wire;
    });
    if (liveCtx && liveCtx.msg) {
      const liveSnap = sanitizeMsgForWire(liveCtx.msg);
      const idx = cleaned.findIndex((m) => m && m.id === liveSnap.id);
      if (idx >= 0) cleaned[idx] = liveSnap;
      else if (cleaned.length > 0 && cleaned[cleaned.length - 1]?.role === 'assistant' && cleaned[cleaned.length - 1]?.streaming) {
        cleaned[cleaned.length - 1] = liveSnap;
      } else {
        cleaned.push(liveSnap);
      }
    }
    return {
      scopeId: thread.scopeId,
      sideCliConvId: thread.sideCliConvId || '',
      model: thread.model || '',
      attachContext: Boolean(thread.attachContext),
      lastSyncedMainMsgCount: Number(thread.lastSyncedMainMsgCount) || 0,
      messages: cleaned,
      updatedAt: thread.updatedAt || 0
    };
  }

  getThread(scopeId = 'global') {
    const targetScope = String(scopeId || 'global').trim() || 'global';
    const live = this.liveRuns.get(targetScope) || null;
    const thread = live ? live.thread : this.storage.getSideChat(targetScope);
    return {
      ok: true,
      thread: this._sanitizeThread(thread, live),
      running: Boolean(live),
      runId: live ? live.runId : ''
    };
  }

  _isRunStillOwned(scopeId, runId) {
    const cur = this.liveRuns.get(scopeId);
    return Boolean(cur && !cur.cleared && cur.runId === runId);
  }

  send(params = {}) {
    const settings = this.storage.getSettings();
    const scopeId = String(params.scopeId || 'global').trim() || 'global';
    const cleanPrompt = String(params.prompt || '').trim();
    if (!cleanPrompt) {
      return { ok: false, error: '请输入旁路提问内容' };
    }

    const existing = this.liveRuns.get(scopeId);
    if (existing) {
      return {
        ok: false,
        busy: true,
        runId: existing.runId,
        error: '当前旁路提问仍在回复中，请等待完成或先停止'
      };
    }

    const thread = this.storage.getSideChat(scopeId);
    const wantAttachContext =
      typeof params.attachContext === 'boolean'
        ? params.attachContext
        : (typeof thread.attachContext === 'boolean' ? thread.attachContext : settings.sideChatAttachContext !== false);
    thread.attachContext = wantAttachContext;

    if (typeof params.model === 'string') {
      thread.model = params.model.trim();
    }

    const mainConvId = String(params.mainConvId || (scopeId !== 'global' ? scopeId : '')).trim();
    const mainConv = mainConvId ? this.getConversationFull(mainConvId) : null;

    const effectiveModel =
      (typeof params.model === 'string' && params.model.trim()) ||
      thread.model ||
      String(settings.sideChatModel || '').trim() ||
      mainConv?.model ||
      settings.model;

    const rawCwd =
      (typeof params.cwd === 'string' && params.cwd.trim() && fs.existsSync(params.cwd.trim()) ? params.cwd.trim() : '') ||
      (mainConv?.cwd && fs.existsSync(mainConv.cwd) ? mainConv.cwd : '') ||
      (settings.cwd && fs.existsSync(settings.cwd) ? settings.cwd : os.homedir());

    const quoteText = typeof params.quoteText === 'string' && params.quoteText.trim()
      ? params.quoteText.trim().slice(0, 2000)
      : '';

    let cliPrompt = quoteText ? `[引用内容：\n${quoteText}\n]\n\n${cleanPrompt}` : cleanPrompt;
    let attachedContextNow = false;

    if (wantAttachContext && mainConv) {
      const { summary, validMsgCount } = buildMainContextSummary(mainConv, 6, 4000);
      const isFirst = !thread.sideCliConvId || thread.messages.length === 0;
      const hasNewMainTurns = validMsgCount > (thread.lastSyncedMainMsgCount || 0);
      if (summary && (isFirst || hasNewMainTurns)) {
        cliPrompt = `[旁路上下文参考（仅作参考，请直接简洁回答下方临时提问，不要修改主会话或启动编排）：\n${summary}\n]\n\n${cliPrompt}`;
        thread.lastSyncedMainMsgCount = validMsgCount;
        attachedContextNow = true;
      }
    }

    const origin = params.origin || 'desktop';
    const userMsg = {
      id: sideUid('su'),
      role: 'user',
      text: cliPrompt,
      displayText: cleanPrompt,
      ...(quoteText ? { quoteText } : {}),
      attachedContext: attachedContextNow,
      timestamp: Date.now(),
      origin
    };

    const assistantMsg = {
      id: sideUid('sa'),
      role: 'assistant',
      text: '',
      tools: [],
      blocks: [],
      model: effectiveModel,
      streaming: true,
      statusText: '正在旁路思考...',
      usage: null,
      duration: null,
      error: null,
      timestamp: Date.now(),
      _stepUsage: {}
    };

    thread.messages.push(userMsg, assistantMsg);
    thread.updatedAt = Date.now();
    this.storage.saveSideChat(scopeId, thread);

    const runId = sideUid('side');
    const ctx = {
      runId,
      scopeId,
      origin,
      thread,
      userMsg,
      msg: assistantMsg,
      startedAt: Date.now(),
      cleared: false,
      _broadcastTimer: null,
      _pendingBroadcast: false
    };
    this.liveRuns.set(scopeId, ctx);

    const cliTarget = {
      cwd: rawCwd,
      onCliConvId: (cid) => {
        if (!cid) return;
        thread.sideCliConvId = cid;
        this.storage.registerSideChatCliId(cid);
      }
    };

    const flushBroadcast = () => {
      ctx._broadcastTimer = null;
      if (!ctx._pendingBroadcast) return;
      if (!this._isRunStillOwned(scopeId, runId)) return;
      ctx._pendingBroadcast = false;
      const snap = sanitizeMsgForWire(assistantMsg);
      this._emit('sidechat:event', {
        scopeId,
        runId,
        origin,
        msgSnapshot: snap,
        msg: snap
      });
    };

    const scheduleBroadcast = () => {
      ctx._pendingBroadcast = true;
      if (ctx._broadcastTimer) return;
      ctx._broadcastTimer = setTimeout(flushBroadcast, 100);
    };

    const initThreadSnap = this._sanitizeThread(thread, ctx);
    const initAssistantSnap = sanitizeMsgForWire(assistantMsg);
    this._emit('sidechat:started', {
      scopeId,
      runId,
      origin,
      userMsg,
      msgSnapshot: initAssistantSnap,
      msg: initAssistantSnap,
      thread: initThreadSnap
    });

    this.runner.runTurn(
      {
        runId,
        prompt: cliPrompt,
        conversationId: thread.sideCliConvId || null,
        model: effectiveModel,
        cwd: rawCwd,
        mode: params.mode ?? settings.mode,
        effort: params.effort ?? settings.effort,
        skipPermissions: params.skipPermissions ?? settings.skipPermissions,
        sandbox: params.sandbox ?? settings.sandbox,
        addDirs: Array.isArray(mainConv?.addDirs) ? mainConv.addDirs : [],
        customAgyPath: settings.customAgyPath
      },
      {
        onEvent: (evt) => {
          if (!this._isRunStillOwned(scopeId, runId)) return;
          applyStreamEventToMsg(ctx, 'agy', { event: evt }, cliTarget);
          scheduleBroadcast();
        },
        onRawOutput: (text) => {
          if (!this._isRunStillOwned(scopeId, runId)) return;
          if (!getAssistantPlainText(assistantMsg)) {
            assistantMsg.statusText = String(text).slice(0, 80);
            scheduleBroadcast();
          }
        },
        onStderr: (text) => {
          if (!this._isRunStillOwned(scopeId, runId)) return;
          applyStreamEventToMsg(ctx, 'stderr', { text }, cliTarget);
        },
        onAuthPrompt: (info) => {
          if (!this._isRunStillOwned(scopeId, runId)) return;
          assistantMsg.authError = true;
          this._emit('sidechat:auth-prompt', {
            scopeId,
            runId,
            origin,
            info
          });
        },
        onDone: (result) => {
          if (ctx._broadcastTimer) {
            clearTimeout(ctx._broadcastTimer);
            ctx._broadcastTimer = null;
          }
          ctx._pendingBroadcast = false;

          const owns = this._isRunStillOwned(scopeId, runId);
          if (this.liveRuns.get(scopeId)?.runId === runId) {
            this.liveRuns.delete(scopeId);
          }
          if (!owns) return;

          applyStreamEventToMsg(ctx, 'done', { result }, cliTarget);
          if (assistantMsg.error && isAuthFailureText(assistantMsg.error)) {
            assistantMsg.authError = true;
          }
          delete assistantMsg._stepUsage;
          delete assistantMsg._stderr;
          thread.updatedAt = Date.now();
          this.storage.saveSideChat(scopeId, thread);

          const snap = sanitizeMsgForWire(assistantMsg);
          this._emit('sidechat:done', {
            scopeId,
            runId,
            origin,
            cancelled: Boolean(result?.cancelled),
            authError: Boolean(assistantMsg.authError),
            error: assistantMsg.error || '',
            userMsg,
            msgSnapshot: snap,
            msg: snap,
            thread: this._sanitizeThread(thread)
          });
        }
      }
    );

    return {
      ok: true,
      scopeId,
      runId,
      userMsg,
      assistantMsg: initAssistantSnap,
      thread: initThreadSnap
    };
  }

  stop(scopeId = 'global') {
    const targetScope = String(scopeId || 'global').trim() || 'global';
    const ctx = this.liveRuns.get(targetScope);
    if (!ctx) {
      return { ok: true, stopped: false, runId: '' };
    }
    const stopped = this.runner.stopRun(ctx.runId);
    return { ok: true, stopped, runId: ctx.runId };
  }

  clear(scopeId = 'global') {
    const targetScope = String(scopeId || 'global').trim() || 'global';
    const ctx = this.liveRuns.get(targetScope);
    if (ctx) {
      ctx.cleared = true;
      if (ctx._broadcastTimer) {
        clearTimeout(ctx._broadcastTimer);
        ctx._broadcastTimer = null;
      }
      ctx._pendingBroadcast = false;
      this.liveRuns.delete(targetScope);
      this.runner.stopRun(ctx.runId);
    }
    const thread = this.storage.clearSideChat(targetScope);
    this._emit('sidechat:cleared', {
      scopeId: targetScope,
      runId: ctx?.runId || '',
      origin: ctx?.origin || 'system',
      thread
    });
    return { ok: true, thread };
  }
}

module.exports = {
  SideChatManager,
  buildMainContextSummary
};

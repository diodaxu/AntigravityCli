const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const DATA_DIR = path.join(os.homedir(), '.antigravity-desktop');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const CONVS_DIR = path.join(DATA_DIR, 'conversations');
const IMAGES_DIR = path.join(DATA_DIR, 'pasted-images');

const DEFAULT_TEMPLATES = [
  {
    id: 'tpl-arch',
    name: '分析项目结构',
    desc: '梳理当前工作区目录结构、技术栈与关键入口文件',
    prompt: '请帮我分析当前工作区的项目结构、技术栈，并总结关键文件和模块职责。'
  },
  {
    id: 'tpl-review',
    name: 'Git 代码审查',
    desc: '检查当前 Git 改动并排查潜在 Bug、性能与安全隐患',
    prompt: '请检查最近的 git 状态和改动，帮我做一次严谨的代码审查，重点指出潜在 Bug、边界情况和改进建议。'
  },
  {
    id: 'tpl-debug',
    name: '定位报错修复',
    desc: '分析错误堆栈原因并给出最小化修复方案',
    prompt: '请帮我定位以下报错的根本原因，并给出最小化、可验证的修复方案：\n'
  },
  {
    id: 'tpl-tests',
    name: '补充单元测试',
    desc: '为关键逻辑编写边界完备的自动化测试并运行验证',
    prompt: '请为当前改动的核心逻辑补充单元测试（覆盖正常路径与关键边界），并实际运行确保全部通过。'
  }
];

const DEFAULT_SETTINGS = {
  model: 'gemini-4-neon-high',
  orchestrationMode: false,
  orchestrationWorkerModel: 'gemini-4-hydrogen-high',
  sideChatModel: '',
  sideChatAttachContext: true,
  cwd: os.homedir(),
  mode: '',
  effort: '',
  skipPermissions: true,
  sandbox: false,
  theme: 'dark',
  uiZoom: 1,
  sendOnEnter: true,
  notifyOnBackgroundDone: true,
  minimizeToTray: true,
  launchAtLogin: false,
  showToolSteps: false,
  mobileQuickChips: [],
  customAgyPath: '',
  recentWorkspaces: [os.homedir()],
  favoriteModels: ['gemini-4-neon-xhigh', 'gemini-4-neon-high', 'gemini-3.8-flash-high', 'claude-sonnet-5-5-high'],
  sidebarWidth: 276,
  inspectorWidth: 340,
  inspectorOpen: false,
  remoteEnabled: true,
  remotePort: 3789,
  remoteToken: '',
  remotePublicUrl: '',
  remoteTunnelToken: '',
  remoteAutoTunnel: false
};

function ensureDirsFor(dataDir, convsDir, imagesDir) {
  for (const dir of [dataDir, convsDir, imagesDir]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

function safeId(id) {
  return String(id || '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'unknown';
}

function atomicWriteJson(filePath, data, { compact = false } = {}) {
  const parent = path.dirname(filePath);
  if (!fs.existsSync(parent)) {
    fs.mkdirSync(parent, { recursive: true });
  }
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, compact ? JSON.stringify(data) : JSON.stringify(data, null, 2), 'utf8');
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fs.copyFileSync(tmpPath, filePath);
      fs.unlinkSync(tmpPath);
    } catch {
      try { fs.unlinkSync(tmpPath); } catch {}
      throw err;
    }
  }
}

async function atomicWriteRawAsync(filePath, rawText, shouldCommit = null) {
  const parent = path.dirname(filePath);
  await fs.promises.mkdir(parent, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  await fs.promises.writeFile(tmpPath, rawText, 'utf8');
  if (typeof shouldCommit === 'function' && !shouldCommit()) {
    try { await fs.promises.unlink(tmpPath); } catch {}
    return false;
  }
  try {
    await fs.promises.rename(tmpPath, filePath);
  } catch (err) {
    if (typeof shouldCommit === 'function' && !shouldCommit()) {
      try { await fs.promises.unlink(tmpPath); } catch {}
      return false;
    }
    try {
      await fs.promises.copyFile(tmpPath, filePath);
      await fs.promises.unlink(tmpPath);
    } catch {
      try { await fs.promises.unlink(tmpPath); } catch {}
      throw err;
    }
  }
  return true;
}

function extractMeta(conv) {
  return {
    id: conv.id,
    conversationId: conv.conversationId || null,
    title: conv.title || '新对话',
    source: conv.source || 'desktop',
    model: conv.model || '',
    cwd: conv.cwd || '',
    addDirs: Array.isArray(conv.addDirs) ? conv.addDirs : [],
    pinned: Boolean(conv.pinned),
    orchestrationMode: Boolean(conv.orchestrationMode),
    createdAt: conv.createdAt || Date.now(),
    updatedAt: conv.updatedAt || Date.now(),
    messageCount: Array.isArray(conv.messages) ? conv.messages.length : (conv.messageCount || 0)
  };
}

const MAX_PERSISTED_TOOL_OUTPUT_CHARS = 16000;

function pathToLocalFileUrl(filePath) {
  const normalized = String(filePath || '').replace(/\\/g, '/').trim();
  if (!normalized) return '';
  const parts = normalized.split('/');
  const encoded = parts
    .map((seg, idx) => (idx === 0 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
    .join('/');
  return encoded.startsWith('/') ? `file://${encoded}` : `file:///${encoded}`;
}

function sanitizeToolForDisk(tool) {
  if (!tool || typeof tool !== 'object') return tool;
  if (typeof tool.output === 'string' && tool.output.length > MAX_PERSISTED_TOOL_OUTPUT_CHARS) {
    return {
      ...tool,
      output: `${tool.output.slice(0, MAX_PERSISTED_TOOL_OUTPUT_CHARS)}\n…（输出过长，保存时已截断）`
    };
  }
  return tool;
}

function sanitizeStoredMessage(msg) {
  if (!msg || typeof msg !== 'object') return msg;
  const { _stepUsage, _stderr, _lastHeaderSig, ...clean } = msg;

  // Replace huge inline base64 data:image previewUrls with lightweight file:/// links when file exists on disk
  if (Array.isArray(clean.attachments) && clean.attachments.length > 0) {
    let attChanged = false;
    const nextAtts = clean.attachments.map((att) => {
      if (
        att &&
        att.isImage &&
        typeof att.path === 'string' &&
        att.path &&
        typeof att.previewUrl === 'string' &&
        att.previewUrl.startsWith('data:')
      ) {
        attChanged = true;
        return { ...att, previewUrl: pathToLocalFileUrl(att.path) };
      }
      return att;
    });
    if (attChanged) clean.attachments = nextAtts;
  }

  // Deduplicate msg.tools vs msg.blocks[].tool on disk (eliminates ~50% JSON bloat & object duplication!)
  if (Array.isArray(clean.blocks) && clean.blocks.length > 0) {
    let blocksChanged = false;
    const nextBlocks = clean.blocks.map((b) => {
      if (b && b.type === 'tool' && b.tool) {
        const st = sanitizeToolForDisk(b.tool);
        if (st !== b.tool) {
          blocksChanged = true;
          return { ...b, tool: st };
        }
      }
      return b;
    });
    if (blocksChanged) clean.blocks = nextBlocks;
    delete clean.tools;
  } else if (Array.isArray(clean.tools) && clean.tools.length > 0) {
    clean.tools = clean.tools.map(sanitizeToolForDisk);
  }
  return clean;
}

function stripHydratedDuplicateTools(msg) {
  if (
    msg &&
    msg.role === 'assistant' &&
    Array.isArray(msg.blocks) &&
    msg.blocks.length > 0 &&
    (Object.prototype.hasOwnProperty.call(msg, 'tools') ||
      Object.prototype.hasOwnProperty.call(msg, '_stepUsage') ||
      Object.prototype.hasOwnProperty.call(msg, '_stderr') ||
      Object.prototype.hasOwnProperty.call(msg, '_lastHeaderSig'))
  ) {
    const { tools, _stepUsage, _stderr, _lastHeaderSig, ...rest } = msg;
    return rest;
  }
  return msg;
}

function hydrateStoredMessage(msg) {
  if (!msg || typeof msg !== 'object') return msg;
  if (msg.role === 'assistant' && Array.isArray(msg.blocks) && msg.blocks.length > 0) {
    // Reconstruct msg.tools as shared references to block.tool so callers expecting msg.tools work with zero duplicate allocation
    const blockTools = [];
    for (const b of msg.blocks) {
      if (b && b.type === 'tool' && b.tool) blockTools.push(b.tool);
    }
    if (!Array.isArray(msg.tools) || msg.tools.length === 0) {
      msg.tools = blockTools;
    } else if (blockTools.length > 0 && msg.tools.length === blockTools.length) {
      // Unify legacy on-disk duplicate copies to share block.tool references
      msg.tools = blockTools;
    }
  }
  return msg;
}

function isPathInsideDir(targetPath, baseDir) {
  if (!targetPath || !baseDir) return false;
  try {
    const resolvedBase = path.resolve(baseDir);
    const resolvedTarget = path.resolve(targetPath);
    const baseCmp = process.platform === 'win32' ? resolvedBase.toLowerCase() : resolvedBase;
    const targetCmp = process.platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget;
    const rel = path.relative(baseCmp, targetCmp);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
    if (fs.existsSync(resolvedBase) && fs.existsSync(resolvedTarget)) {
      const realBase = fs.realpathSync(resolvedBase);
      const realTarget = fs.realpathSync(resolvedTarget);
      const rb = process.platform === 'win32' ? realBase.toLowerCase() : realBase;
      const rt = process.platform === 'win32' ? realTarget.toLowerCase() : realTarget;
      const realRel = path.relative(rb, rt);
      return Boolean(realRel) && !realRel.startsWith('..') && !path.isAbsolute(realRel);
    }
    return true;
  } catch {
    return false;
  }
}

function collectAttachmentPathsFromConv(conv) {
  const paths = [];
  if (!conv || !Array.isArray(conv.messages)) return paths;
  for (const msg of conv.messages) {
    if (!msg || !Array.isArray(msg.attachments)) continue;
    for (const att of msg.attachments) {
      if (!att || typeof att !== 'object') continue;
      const p = att.path || att.filePath || '';
      if (typeof p === 'string' && p.trim()) {
        paths.push(p.trim());
      }
    }
  }
  return paths;
}

class StorageManager {
  constructor(customDataDir = '') {
    this.dataDir = customDataDir ? path.resolve(customDataDir) : DATA_DIR;
    this.stateFile = path.join(this.dataDir, 'state.json');
    this.convsDir = path.join(this.dataDir, 'conversations');
    this.imagesDir = path.join(this.dataDir, 'pasted-images');
    this.uploadsDir = path.join(this.dataDir, 'uploaded-files');
    this.sideChatsDir = path.join(this.dataDir, 'side-chats');
    this.sideChatCliIdsFile = path.join(this.sideChatsDir, '_cli_ids.json');
    this._sideChatCliIdsCache = null;
    this._saveTimer = null;
    this._explicitSettingKeys = new Set();
    this._deletedConvIds = new Set();
    this._pendingConvWrites = new Map();
    this._activeConvWrites = new Map();
    this._drainingConvIds = new Set();
    this._convWriteSeq = new Map();
    this.state = this._loadAndMigrate();
  }

  _convFilePath(id) {
    return path.join(this.convsDir, `${safeId(id)}.json`);
  }

  _defaultState() {
    return {
      version: 3,
      settings: {
        ...DEFAULT_SETTINGS,
        remoteToken: crypto.randomBytes(16).toString('hex')
      },
      conversationMeta: {},
      hiddenCliIds: [],
      promptHistory: [],
      promptTemplates: DEFAULT_TEMPLATES.map((t) => ({ ...t })),
      windowBounds: { width: 1320, height: 860 }
    };
  }

  _loadAndMigrate() {
    ensureDirsFor(this.dataDir, this.convsDir, this.imagesDir);
    if (!fs.existsSync(this.stateFile)) {
      return this._defaultState();
    }

    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
    } catch {
      return this._defaultState();
    }

    const state = {
      version: 3,
      settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) },
      conversationMeta: raw.conversationMeta && typeof raw.conversationMeta === 'object' ? { ...raw.conversationMeta } : {},
      hiddenCliIds: Array.isArray(raw.hiddenCliIds) ? raw.hiddenCliIds : [],
      promptHistory: Array.isArray(raw.promptHistory) ? raw.promptHistory.slice(0, 80) : [],
      promptTemplates:
        Array.isArray(raw.promptTemplates) && raw.promptTemplates.length > 0
          ? raw.promptTemplates
          : DEFAULT_TEMPLATES.map((t) => ({ ...t })),
      windowBounds: raw.windowBounds || { width: 1320, height: 860 }
    };

    let migrated = false;
    if (!Array.isArray(state.settings.favoriteModels)) {
      state.settings.favoriteModels = [...DEFAULT_SETTINGS.favoriteModels];
    }
    if (!state.settings.remoteToken || typeof state.settings.remoteToken !== 'string' || state.settings.remoteToken.length < 16) {
      state.settings.remoteToken = crypto.randomBytes(16).toString('hex');
      migrated = true;
    }

    if (raw.conversations && typeof raw.conversations === 'object') {
      for (const [id, conv] of Object.entries(raw.conversations)) {
        if (!conv || typeof conv !== 'object') continue;
        const fullConv = { ...conv, id };
        state.conversationMeta[id] = extractMeta(fullConv);
        const convPath = this._convFilePath(id);
        if (!fs.existsSync(convPath) && Array.isArray(fullConv.messages) && fullConv.messages.length > 0) {
          try {
            atomicWriteJson(convPath, fullConv);
          } catch {}
        }
        migrated = true;
      }
    }

    if (migrated || raw.version !== 3) {
      try {
        atomicWriteJson(this.stateFile, state);
      } catch {}
    }

    return state;
  }

  saveStateNow() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    try {
      // Safe merge-on-write: prevent stale/multi-instance processes from clobbering newer remoteToken or hiddenCliIds
      if (fs.existsSync(this.stateFile)) {
        try {
          const disk = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
          if (disk && typeof disk === 'object') {
            if (Array.isArray(disk.hiddenCliIds)) {
              const mergedHidden = new Set([...disk.hiddenCliIds, ...(this.state.hiddenCliIds || [])]);
              this.state.hiddenCliIds = Array.from(mergedHidden);
            }
            if (disk.settings && typeof disk.settings === 'object') {
              const ds = disk.settings;
              if (
                !this._explicitSettingKeys.has('remoteToken') &&
                typeof ds.remoteToken === 'string' &&
                ds.remoteToken.length >= 16 &&
                this.state.settings.remoteToken !== ds.remoteToken
              ) {
                this.state.settings.remoteToken = ds.remoteToken;
              }
              for (const k of ['remotePublicUrl', 'remoteTunnelToken']) {
                if (!this._explicitSettingKeys.has(k) && typeof ds[k] === 'string' && ds[k] && !this.state.settings[k]) {
                  this.state.settings[k] = ds[k];
                }
              }
            }
            if (disk.conversationMeta && typeof disk.conversationMeta === 'object') {
              for (const [cid, dMeta] of Object.entries(disk.conversationMeta)) {
                if (!this.state.conversationMeta[cid] && !this._deletedConvIds.has(cid) && dMeta && typeof dMeta === 'object') {
                  this.state.conversationMeta[cid] = dMeta;
                }
              }
            }
          }
        } catch {}
      }
      atomicWriteJson(this.stateFile, this.state);
    } catch (err) {
      console.error('Failed to save state.json:', err);
    }
  }

  scheduleSaveState(delayMs = 250) {
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.saveStateNow();
    }, delayMs);
  }

  getSettings() {
    return this.state.settings;
  }

  updateSettings(patch) {
    if (patch && typeof patch === 'object') {
      for (const k of Object.keys(patch)) this._explicitSettingKeys.add(k);
    }
    this.state.settings = { ...this.state.settings, ...patch };
    if (patch && patch.cwd) {
      const recents = Array.isArray(this.state.settings.recentWorkspaces)
        ? this.state.settings.recentWorkspaces.filter((p) => p && p !== this.state.settings.cwd)
        : [];
      recents.unshift(this.state.settings.cwd);
      this.state.settings.recentWorkspaces = recents.slice(0, 12);
    }
    this.saveStateNow();
    return this.state.settings;
  }

  setWindowBounds(bounds) {
    this.state.windowBounds = bounds;
    this.scheduleSaveState(350);
  }

  getWindowBounds() {
    return this.state.windowBounds || { width: 1320, height: 860 };
  }

  getConversationMeta(id) {
    return this.state.conversationMeta[id] || null;
  }

  getAllConversationMeta() {
    return this.state.conversationMeta;
  }

  _nextConvSeq(id) {
    const next = (this._convWriteSeq.get(id) || 0) + 1;
    this._convWriteSeq.set(id, next);
    return next;
  }

  _startConvDrain(id) {
    if (this._drainingConvIds.has(id)) return;
    this._drainingConvIds.add(id);

    const drain = async () => {
      let current = null;
      try {
        while (this._pendingConvWrites.has(id)) {
          if (this._deletedConvIds.has(id)) {
            this._pendingConvWrites.delete(id);
            break;
          }
          const next = this._pendingConvWrites.get(id);
          this._pendingConvWrites.delete(id);
          current = next;
          this._activeConvWrites.set(id, next);
          const shouldCommit = () =>
            !this._deletedConvIds.has(id) &&
            this._convWriteSeq.get(id) === next.seq;
          try {
            await atomicWriteRawAsync(next.filePath, next.jsonStr, shouldCommit);
          } catch (err) {
            console.error(`Failed async conversation write (${id}):`, err);
          }
          if (this._deletedConvIds.has(id)) {
            try {
              if (fs.existsSync(next.filePath)) fs.unlinkSync(next.filePath);
            } catch {}
            this._pendingConvWrites.delete(id);
            break;
          }
        }
      } finally {
        if (current && this._activeConvWrites.get(id) === current) {
          this._activeConvWrites.delete(id);
        }
        this._drainingConvIds.delete(id);
        if (this._pendingConvWrites.has(id) && !this._deletedConvIds.has(id)) {
          this._startConvDrain(id);
        }
      }
    };

    drain();
  }

  _enqueueAsyncConvWrite(id, filePath, jsonStr) {
    const entry = {
      filePath,
      jsonStr,
      seq: this._nextConvSeq(id),
      queuedAt: Date.now(),
      byteLen: Buffer.byteLength(jsonStr, 'utf8')
    };
    this._pendingConvWrites.set(id, entry);
    this._startConvDrain(id);
  }

  flushPendingWritesSync() {
    const ids = new Set([
      ...this._pendingConvWrites.keys(),
      ...this._activeConvWrites.keys()
    ]);
    for (const id of ids) {
      const entry = this._pendingConvWrites.get(id) || this._activeConvWrites.get(id);
      this._pendingConvWrites.delete(id);
      this._activeConvWrites.delete(id);
      if (!entry || this._deletedConvIds.has(id)) continue;
      this._nextConvSeq(id);
      try {
        const parent = path.dirname(entry.filePath);
        if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
        const tmpPath = `${entry.filePath}.${process.pid}.${Date.now()}.flush.tmp`;
        fs.writeFileSync(tmpPath, entry.jsonStr, 'utf8');
        try {
          fs.renameSync(tmpPath, entry.filePath);
        } catch {
          fs.copyFileSync(tmpPath, entry.filePath);
          try { fs.unlinkSync(tmpPath); } catch {}
        }
      } catch (err) {
        console.error(`Failed sync flush for conversation (${id}):`, err);
      }
    }
  }

  getConversationFileStat(id) {
    const mem = this._pendingConvWrites.get(id) || this._activeConvWrites.get(id);
    if (mem && !this._deletedConvIds.has(id)) {
      return { exists: true, mtimeMs: mem.queuedAt, size: mem.byteLen };
    }
    const filePath = this._convFilePath(id);
    try {
      const st = fs.statSync(filePath);
      return { exists: true, mtimeMs: st.mtimeMs, size: st.size };
    } catch {
      return { exists: false, mtimeMs: 0, size: 0 };
    }
  }

  loadConversationFile(id) {
    const mem = this._pendingConvWrites.get(id) || this._activeConvWrites.get(id);
    if (mem && !this._deletedConvIds.has(id)) {
      try {
        const parsed = JSON.parse(mem.jsonStr);
        if (parsed && Array.isArray(parsed.messages)) {
          for (let i = 0; i < parsed.messages.length; i++) {
            hydrateStoredMessage(parsed.messages[i]);
          }
        }
        return parsed;
      } catch {}
    }
    const filePath = this._convFilePath(id);
    if (!fs.existsSync(filePath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && Array.isArray(parsed.messages)) {
        for (let i = 0; i < parsed.messages.length; i++) {
          hydrateStoredMessage(parsed.messages[i]);
        }
      }
      return parsed;
    } catch {
      return null;
    }
  }

  async loadConversationFileAsync(id) {
    const mem = this._pendingConvWrites.get(id) || this._activeConvWrites.get(id);
    if (mem && !this._deletedConvIds.has(id)) {
      try {
        const parsed = JSON.parse(mem.jsonStr);
        if (parsed && Array.isArray(parsed.messages)) {
          for (let i = 0; i < parsed.messages.length; i++) {
            hydrateStoredMessage(parsed.messages[i]);
          }
        }
        return parsed;
      } catch {}
    }
    const filePath = this._convFilePath(id);
    try {
      const raw = await fs.promises.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.messages)) {
        for (let i = 0; i < parsed.messages.length; i++) {
          hydrateStoredMessage(parsed.messages[i]);
        }
      }
      return parsed;
    } catch {
      return null;
    }
  }

  saveConversation(conv, opts = {}) {
    if (!conv || !conv.id) return null;
    this._deletedConvIds.delete(conv.id);
    const prevMeta = this.state.conversationMeta[conv.id] || {};
    const skipPrefix = Math.max(0, Number(opts?.preSanitizedPrefixCount) || 0);
    const sanitizedMessages = Array.isArray(conv.messages)
      ? skipPrefix > 0 && skipPrefix <= conv.messages.length
        ? [
            ...conv.messages.slice(0, skipPrefix).map(stripHydratedDuplicateTools),
            ...conv.messages.slice(skipPrefix).map(sanitizeStoredMessage)
          ]
        : conv.messages.map(sanitizeStoredMessage)
      : conv.messages;
    const merged = {
      ...prevMeta,
      ...conv,
      messages: sanitizedMessages,
      updatedAt: conv.updatedAt || Date.now(),
      createdAt: conv.createdAt || prevMeta.createdAt || Date.now()
    };
    this.state.conversationMeta[conv.id] = extractMeta(merged);
    if (Array.isArray(merged.messages)) {
      const filePath = this._convFilePath(conv.id);
      if (opts && opts.sync) {
        this._pendingConvWrites.delete(conv.id);
        this._activeConvWrites.delete(conv.id);
        this._nextConvSeq(conv.id);
        atomicWriteJson(filePath, merged, { compact: true });
      } else {
        this._enqueueAsyncConvWrite(conv.id, filePath, JSON.stringify(merged));
      }
    }
    this.scheduleSaveState(120);
    return merged;
  }

  updateConversationMeta(id, patch) {
    if (!id) return null;
    const existingMeta = this.state.conversationMeta[id] || {};
    const mergedMeta = {
      ...existingMeta,
      ...patch,
      id
    };
    this.state.conversationMeta[id] = extractMeta(mergedMeta);
    this.scheduleSaveState(120);
    return this.state.conversationMeta[id];
  }

  _cleanupOrphanedAttachments(candidatePaths) {
    if (!Array.isArray(candidatePaths) || candidatePaths.length === 0) return 0;
    const managed = [];
    const seen = new Set();
    for (const rawPath of candidatePaths) {
      const resolved = path.resolve(rawPath);
      const normKey = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
      if (seen.has(normKey)) continue;
      seen.add(normKey);
      if (isPathInsideDir(resolved, this.imagesDir) || isPathInsideDir(resolved, this.uploadsDir)) {
        if (fs.existsSync(resolved)) {
          managed.push({ resolved, baseName: path.basename(resolved) });
        }
      }
    }
    if (managed.length === 0) return 0;

    // Scan remaining conversation JSON files to ensure no other conversation still references these files
    const referencedNames = new Set();
    try {
      if (fs.existsSync(this.convsDir)) {
        const files = fs.readdirSync(this.convsDir);
        for (const fileName of files) {
          if (!fileName.endsWith('.json')) continue;
          try {
            const rawText = fs.readFileSync(path.join(this.convsDir, fileName), 'utf8');
            for (const item of managed) {
              if (referencedNames.has(item.baseName)) continue;
              if (rawText.includes(item.baseName)) {
                referencedNames.add(item.baseName);
              }
            }
            if (referencedNames.size === managed.length) break;
          } catch {}
        }
      }
    } catch {}

    let removed = 0;
    for (const item of managed) {
      if (referencedNames.has(item.baseName)) continue;
      try {
        const st = fs.statSync(item.resolved);
        if (st.isFile()) {
          fs.unlinkSync(item.resolved);
          removed++;
        }
      } catch {}
    }
    return removed;
  }

  _removeConversationRecord(id) {
    if (!id) return [];
    const existingConv = this.loadConversationFile(id);
    this._deletedConvIds.add(id);
    this._pendingConvWrites.delete(id);
    this._activeConvWrites.delete(id);
    this._nextConvSeq(id);
    const attachmentPaths = collectAttachmentPathsFromConv(existingConv);
    const meta = this.state.conversationMeta[id];
    if (meta) {
      if (meta.conversationId && !this.state.hiddenCliIds.includes(meta.conversationId)) {
        this.state.hiddenCliIds.push(meta.conversationId);
      }
      delete this.state.conversationMeta[id];
    }
    if (!this.state.hiddenCliIds.includes(id)) {
      this.state.hiddenCliIds.push(id);
    }
    const filePath = this._convFilePath(id);
    if (fs.existsSync(filePath)) {
      try { fs.unlinkSync(filePath); } catch {}
    }
    if (id !== 'global') {
      const sidePath = this._sideChatFilePath(id);
      if (fs.existsSync(sidePath)) {
        try { fs.unlinkSync(sidePath); } catch {}
      }
    }
    return attachmentPaths;
  }

  _sideChatFilePath(scopeId = 'global') {
    const clean = safeId(scopeId || 'global');
    const fileStem = clean === '_cli_ids' ? '_scope__cli_ids' : clean;
    return path.join(this.sideChatsDir, `${fileStem}.json`);
  }

  _defaultSideChatThread(scopeId = 'global') {
    return {
      scopeId: String(scopeId || 'global'),
      sideCliConvId: '',
      model: '',
      attachContext: this.state?.settings?.sideChatAttachContext !== false,
      lastSyncedMainMsgCount: 0,
      messages: [],
      updatedAt: 0
    };
  }

  getSideChat(scopeId = 'global') {
    const targetScope = String(scopeId || 'global');
    const filePath = this._sideChatFilePath(targetScope);
    const fallback = this._defaultSideChatThread(targetScope);
    if (!fs.existsSync(filePath)) return fallback;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (!parsed || typeof parsed !== 'object') return fallback;
      return {
        scopeId: targetScope,
        sideCliConvId: typeof parsed.sideCliConvId === 'string' ? parsed.sideCliConvId : '',
        model: typeof parsed.model === 'string' ? parsed.model : '',
        attachContext: typeof parsed.attachContext === 'boolean' ? parsed.attachContext : fallback.attachContext,
        lastSyncedMainMsgCount: Number(parsed.lastSyncedMainMsgCount) || 0,
        messages: Array.isArray(parsed.messages) ? parsed.messages : [],
        updatedAt: Number(parsed.updatedAt) || 0
      };
    } catch {
      return fallback;
    }
  }

  saveSideChat(scopeId = 'global', data = {}) {
    const targetScope = String(scopeId || 'global');
    if (!fs.existsSync(this.sideChatsDir)) {
      fs.mkdirSync(this.sideChatsDir, { recursive: true });
    }
    const prev = this.getSideChat(targetScope);
    const sanitizedMessages = Array.isArray(data.messages)
      ? data.messages.map(sanitizeStoredMessage)
      : prev.messages;
    const next = {
      scopeId: targetScope,
      sideCliConvId: typeof data.sideCliConvId === 'string' ? data.sideCliConvId : prev.sideCliConvId,
      model: typeof data.model === 'string' ? data.model : prev.model,
      attachContext: typeof data.attachContext === 'boolean' ? data.attachContext : prev.attachContext,
      lastSyncedMainMsgCount:
        typeof data.lastSyncedMainMsgCount === 'number' ? data.lastSyncedMainMsgCount : prev.lastSyncedMainMsgCount,
      messages: sanitizedMessages,
      updatedAt: data.updatedAt || Date.now()
    };
    atomicWriteJson(this._sideChatFilePath(targetScope), next);
    if (next.sideCliConvId) {
      this.registerSideChatCliId(next.sideCliConvId);
    }
    return next;
  }

  clearSideChat(scopeId = 'global') {
    const targetScope = String(scopeId || 'global');
    const prev = this.getSideChat(targetScope);
    if (prev.sideCliConvId) {
      this.registerSideChatCliId(prev.sideCliConvId);
    }
    const cleared = {
      scopeId: targetScope,
      sideCliConvId: '',
      model: prev.model || '',
      attachContext: typeof prev.attachContext === 'boolean' ? prev.attachContext : true,
      lastSyncedMainMsgCount: 0,
      messages: [],
      updatedAt: Date.now()
    };
    if (!fs.existsSync(this.sideChatsDir)) {
      fs.mkdirSync(this.sideChatsDir, { recursive: true });
    }
    atomicWriteJson(this._sideChatFilePath(targetScope), cleared);
    return cleared;
  }

  getSideChatCliIds() {
    if (this._sideChatCliIdsCache) {
      return new Set(this._sideChatCliIdsCache);
    }
    const set = new Set();
    try {
      if (fs.existsSync(this.sideChatCliIdsFile)) {
        const raw = JSON.parse(fs.readFileSync(this.sideChatCliIdsFile, 'utf8'));
        const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.ids) ? raw.ids : []);
        for (const id of list) {
          if (typeof id === 'string' && id.trim()) set.add(id.trim());
        }
      }
    } catch {}
    this._sideChatCliIdsCache = set;
    return new Set(set);
  }

  registerSideChatCliId(cliUuid) {
    const clean = String(cliUuid || '').trim();
    if (!clean || !/^[0-9a-f-]{8,80}$/i.test(clean)) return false;
    const set = this.getSideChatCliIds();
    if (set.has(clean)) return true;
    set.add(clean);
    const list = Array.from(set);
    const trimmed = list.length > 2000 ? list.slice(-2000) : list;
    this._sideChatCliIdsCache = new Set(trimmed);
    try {
      if (!fs.existsSync(this.sideChatsDir)) {
        fs.mkdirSync(this.sideChatsDir, { recursive: true });
      }
      atomicWriteJson(this.sideChatCliIdsFile, trimmed);
    } catch {}
    return true;
  }

  deleteConversation(id) {
    const attachmentPaths = this._removeConversationRecord(id);
    this.saveStateNow();
    this._cleanupOrphanedAttachments(attachmentPaths);
    return true;
  }

  deleteConversationsBatch(ids) {
    const arr = Array.isArray(ids) ? ids.filter((x) => typeof x === 'string' && x.trim()) : [];
    const allAttachments = [];
    for (const id of arr) {
      const paths = this._removeConversationRecord(id);
      for (const p of paths) allAttachments.push(p);
    }
    this.saveStateNow();
    this._cleanupOrphanedAttachments(allAttachments);
    return arr.length;
  }

  getHiddenCliIds() {
    return new Set(this.state.hiddenCliIds || []);
  }

  getPromptHistory() {
    return this.state.promptHistory || [];
  }

  pushPromptHistory(text) {
    const clean = String(text || '').trim();
    if (!clean) return this.state.promptHistory;
    const list = (this.state.promptHistory || []).filter((item) => item !== clean);
    list.unshift(clean);
    this.state.promptHistory = list.slice(0, 80);
    this.scheduleSaveState(300);
    return this.state.promptHistory;
  }

  getPromptTemplates() {
    return this.state.promptTemplates || [];
  }

  savePromptTemplates(templates) {
    if (!Array.isArray(templates)) return this.state.promptTemplates;
    this.state.promptTemplates = templates
      .filter((t) => t && t.name && t.prompt)
      .map((t) => ({
        id: t.id || `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: String(t.name).trim().slice(0, 48),
        desc: String(t.desc || '').trim().slice(0, 100),
        prompt: String(t.prompt)
      }));
    this.saveStateNow();
    return this.state.promptTemplates;
  }

  savePastedImage(buffer, ext = 'png') {
    ensureDirsFor(this.dataDir, this.convsDir, this.imagesDir);
    const safeExt = /^[a-z0-9]+$/i.test(ext) ? ext.toLowerCase() : 'png';
    const name = `paste-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${safeExt}`;
    const filePath = path.join(this.imagesDir, name);
    fs.writeFileSync(filePath, buffer);
    return { filePath, name, size: buffer.length };
  }

  saveUploadedFile(buffer, originalName = 'upload.txt') {
    ensureDirsFor(this.dataDir, this.convsDir, this.imagesDir);
    if (!fs.existsSync(this.uploadsDir)) {
      fs.mkdirSync(this.uploadsDir, { recursive: true });
    }
    const baseRaw = path.basename(String(originalName || 'upload.txt')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
    const ext = path.extname(baseRaw).slice(0, 16);
    const stem = path.basename(baseRaw, ext).replace(/\s+/g, '_').slice(0, 48) || 'upload';
    const isImage = /^\.(png|jpe?g|gif|webp|bmp)$/i.test(ext);
    const isVideo = /^\.(mp4|webm|mov|m4v|mkv|avi|ogv|flv|wmv|3gp|mpe?g)$/i.test(ext);
    const storedName = `${stem}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}${ext}`;
    const targetDir = isImage ? this.imagesDir : this.uploadsDir;
    const filePath = path.join(targetDir, storedName);
    fs.writeFileSync(filePath, buffer);
    return {
      filePath,
      name: baseRaw || storedName,
      storedName,
      size: buffer.length,
      isImage,
      isVideo
    };
  }

  async _scanDirStatsAsync(dirPath, maxDepth = 4) {
    let count = 0;
    let bytes = 0;
    const walk = async (cur, depth) => {
      let entries;
      try {
        entries = await fs.promises.readdir(cur, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        const full = path.join(cur, ent.name);
        if (ent.isDirectory()) {
          if (depth < maxDepth) await walk(full, depth + 1);
        } else if (ent.isFile()) {
          try {
            const st = await fs.promises.stat(full);
            count++;
            bytes += st.size || 0;
          } catch {}
        }
      }
    };
    if (dirPath) await walk(dirPath, 0);
    return { count, bytes };
  }

  async _findOrphanManagedAttachmentsAsync(opts = {}) {
    const minAgeMs = typeof opts.minAgeMs === 'number' ? Math.max(0, opts.minAgeMs) : 10 * 60 * 1000;
    const cutoff = Date.now() - minAgeMs;
    const extraProtected = new Set(
      (Array.isArray(opts.extraReferencedNames) ? opts.extraReferencedNames : [])
        .map((n) => path.basename(String(n || '').trim()))
        .filter(Boolean)
    );

    const candidates = [];
    for (const dir of [this.imagesDir, this.uploadsDir]) {
      let entries;
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of entries) {
        if (!ent.isFile()) continue;
        const fullPath = path.join(dir, ent.name);
        try {
          const st = await fs.promises.stat(fullPath);
          if (st.mtimeMs > cutoff) continue; // Keep recent files (e.g. unsent draft screenshots)
          if (extraProtected.has(ent.name)) continue;
          candidates.push({ fullPath, baseName: ent.name, size: st.size || 0 });
        } catch {}
      }
    }
    if (candidates.length === 0) return [];

    const referenced = new Set();
    const scanText = (rawText) => {
      if (!rawText) return;
      for (const item of candidates) {
        if (referenced.has(item.baseName)) continue;
        if (rawText.includes(item.baseName)) referenced.add(item.baseName);
      }
    };

    for (const map of [this._pendingConvWrites, this._activeConvWrites]) {
      for (const entry of map.values()) {
        if (entry?.jsonStr) scanText(entry.jsonStr);
      }
    }

    for (const jsonDir of [this.convsDir, this.sideChatsDir]) {
      if (referenced.size === candidates.length) break;
      let files;
      try {
        files = await fs.promises.readdir(jsonDir);
      } catch {
        continue;
      }
      for (const fileName of files) {
        if (!fileName.endsWith('.json')) continue;
        if (referenced.size === candidates.length) break;
        try {
          const rawText = await fs.promises.readFile(path.join(jsonDir, fileName), 'utf8');
          scanText(rawText);
        } catch {}
      }
    }

    return candidates.filter((item) => !referenced.has(item.baseName));
  }

  async getStorageStats(opts = {}) {
    const [convs, images, uploads, sideChats, brain, orphans] = await Promise.all([
      this._scanDirStatsAsync(this.convsDir, 2),
      this._scanDirStatsAsync(this.imagesDir, 2),
      this._scanDirStatsAsync(this.uploadsDir, 2),
      this._scanDirStatsAsync(this.sideChatsDir, 2),
      opts.brainDir ? this._scanDirStatsAsync(opts.brainDir, 4) : Promise.resolve({ count: 0, bytes: 0 }),
      this._findOrphanManagedAttachmentsAsync(opts)
    ]);
    let stateBytes = 0;
    try {
      stateBytes = (await fs.promises.stat(this.stateFile)).size || 0;
    } catch {}
    const dirs = [
      { key: 'conversations', label: '对话记录', path: this.convsDir, count: convs.count, bytes: convs.bytes },
      { key: 'images', label: '粘贴截图', path: this.imagesDir, count: images.count, bytes: images.bytes },
      { key: 'uploads', label: '上传文件', path: this.uploadsDir, count: uploads.count, bytes: uploads.bytes },
      { key: 'sideChats', label: '侧边聊天', path: this.sideChatsDir, count: sideChats.count, bytes: sideChats.bytes }
    ];
    const totalDesktopBytes = convs.bytes + images.bytes + uploads.bytes + sideChats.bytes + stateBytes;
    const orphanBytes = orphans.reduce((acc, it) => acc + (it.size || 0), 0);
    return {
      ok: true,
      dataDir: this.dataDir,
      brainDir: opts.brainDir || '',
      dirs,
      totalDesktopBytes,
      brainStats: brain,
      orphanCount: orphans.length,
      orphanBytes
    };
  }

  async cleanupOrphanManagedAttachments(opts = {}) {
    const orphans = await this._findOrphanManagedAttachmentsAsync(opts);
    let removedCount = 0;
    let freedBytes = 0;
    for (const item of orphans) {
      if (!isPathInsideDir(item.fullPath, this.imagesDir) && !isPathInsideDir(item.fullPath, this.uploadsDir)) {
        continue;
      }
      try {
        await fs.promises.unlink(item.fullPath);
        removedCount++;
        freedBytes += item.size || 0;
      } catch {}
    }
    return { ok: true, removedCount, freedBytes };
  }
}

module.exports = {
  DATA_DIR,
  IMAGES_DIR,
  DEFAULT_SETTINGS,
  DEFAULT_TEMPLATES,
  StorageManager
};

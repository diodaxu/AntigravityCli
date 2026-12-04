(function () {
  const AG = (window.AG = window.AG || {});

  const WIDTH_KEY = 'ag_desktop_sidechat_width_v1';
  let sideRenderGen = 0;
  let sideRafId = null;
  let sideDirty = false;
  let sideLastRenderAt = 0;

  AG.getSideChatScopeId = function getSideChatScopeId() {
    if (AG.state.sideChatScopeMode === 'global') return 'global';
    return AG.state.activeConv?.id || 'global';
  };

  AG.applySavedSideChatWidth = function applySavedSideChatWidth() {
    const panel = AG.els.sideChatPanel;
    if (!panel) return;
    try {
      const saved = Number(localStorage.getItem(WIDTH_KEY));
      if (saved >= 300 && saved <= 560) {
        panel.style.width = `${saved}px`;
        panel.style.minWidth = `${saved}px`;
      }
    } catch {}
  };

  AG.autoResizeSideChatInput = function autoResizeSideChatInput() {
    const el = AG.els.sideChatInput;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(180, Math.max(38, el.scrollHeight))}px`;
  };

  AG.updateSideChatLiveBadge = function updateSideChatLiveBadge() {
    const runningAny = AG.state.sideChatRunningScopes.size > 0;
    if (AG.els.sideChatLiveDot) {
      AG.els.sideChatLiveDot.style.display = runningAny ? 'inline-block' : 'none';
    }
    if (AG.els.btnToggleSideChat) {
      AG.els.btnToggleSideChat.classList.toggle('running', runningAny);
    }
  };

  AG.populateSideChatModels = function populateSideChatModels() {
    const sel = AG.els.sideChatModelSelect;
    if (!sel) return;
    const saved = String(AG.state.settings?.sideChatModel || '').trim();
    const models = Array.isArray(AG.state.models) ? AG.state.models : [];
    const options = ['<option value="">跟随主模型</option>'];
    for (const m of models) {
      options.push(`<option value="${AG.escapeHtml(m.id)}">${AG.escapeHtml(m.label || m.id)}</option>`);
    }
    if (saved && !models.some((m) => m.id === saved)) {
      options.push(`<option value="${AG.escapeHtml(saved)}">${AG.escapeHtml(AG.getModelLabel(saved))}</option>`);
    }
    sel.innerHTML = options.join('');
    sel.value = saved;
  };

  AG.updateSideChatControls = function updateSideChatControls() {
    const mode = AG.state.sideChatScopeMode === 'global' ? 'global' : 'conv';
    if (AG.els.sideChatScopePills) {
      AG.els.sideChatScopePills.querySelectorAll('.sc-scope-pill').forEach((btn) => {
        const active = btn.dataset.scScope === mode;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
    }
    if (AG.els.sideChatAttachCtx) {
      AG.els.sideChatAttachCtx.checked = AG.state.settings?.sideChatAttachContext !== false;
    }
    if (AG.els.sideChatModelSelect) {
      const targetModel = String(AG.state.settings?.sideChatModel || '').trim();
      if (AG.els.sideChatModelSelect.value !== targetModel) {
        AG.els.sideChatModelSelect.value = targetModel;
      }
    }

    const quote = String(AG.state.sideChatQuote || '').trim();
    if (AG.els.sideChatQuoteBar && AG.els.sideChatQuoteText) {
      AG.els.sideChatQuoteBar.style.display = quote ? 'flex' : 'none';
      AG.els.sideChatQuoteText.textContent = quote;
    }

    const scopeId = AG.getSideChatScopeId();
    const isRunning = AG.state.sideChatRunningScopes.has(scopeId);
    if (AG.els.btnSideChatSend) AG.els.btnSideChatSend.style.display = isRunning ? 'none' : 'inline-flex';
    if (AG.els.btnSideChatStop) AG.els.btnSideChatStop.style.display = isRunning ? 'inline-flex' : 'none';
    if (AG.els.sideChatRunHint) {
      if (isRunning) {
        AG.els.sideChatRunHint.textContent = '正在旁路思考中（与主对话并发）…';
      } else if (mode === 'global') {
        AG.els.sideChatRunHint.textContent = '全局独立线程 · 跨对话持久保存';
      } else {
        const title = AG.state.activeConv?.title || '新对话';
        AG.els.sideChatRunHint.textContent = `旁路：${title.length > 20 ? `${title.slice(0, 20)}…` : title}`;
      }
    }
    AG.updateSideChatLiveBadge();
  };

  function getSideAssistantPlainText(msg) {
    if (!msg) return '';
    if (typeof msg.text === 'string' && msg.text.trim()) return msg.text;
    const blocks = Array.isArray(msg.blocks) ? msg.blocks : [];
    const parts = blocks.filter((b) => b && b.type === 'text' && b.text).map((b) => b.text.trim());
    return parts.join('\n\n');
  }

  function isSideFeedNearBottom(threshold = 110) {
    const el = AG.els.sideChatFeed;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < threshold;
  }

  AG.renderSideChatFeed = async function renderSideChatFeed(autoScroll = true) {
    const feed = AG.els.sideChatFeed;
    if (!feed) return;
    const gen = ++sideRenderGen;
    const thread = AG.state.sideChatThread;
    const msgs = Array.isArray(thread?.messages) ? thread.messages : [];

    if (msgs.length === 0) {
      const modeHint =
        AG.state.sideChatScopeMode === 'global'
          ? '当前处于「全局独立」模式，跨会话保留的临时灵感、命令或笔记都可以放这里。'
          : '主对话或 Swarm 正在运行时，可随时在这里旁路追问、查概念或校验片段，绝不打断主队列。';
      feed.innerHTML = `
        <div class="sidechat-empty">
          <div class="sidechat-empty-icon">💬</div>
          <div class="sidechat-empty-title">应用内旁路伴随聊天</div>
          <div class="sidechat-empty-desc">${AG.escapeHtml(modeHint)}</div>
        </div>`;
      return;
    }

    const wasNearBottom = autoScroll && isSideFeedNearBottom();
    const htmlParts = [];
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (!m) continue;
      if (m.role === 'user') {
        const disp = String(m.displayText || m.text || '').trim();
        const quoteHtml = m.quoteText
          ? `<div class="sc-msg-quote" title="${AG.escapeHtml(m.quoteText)}">❝ ${AG.escapeHtml(m.quoteText)}</div>`
          : '';
        const ctxBadge = m.attachedContext ? '<span class="sc-ctx-badge">已带主上下文</span>' : '';
        const timeStr = AG.formatClockTime(m.timestamp);
        htmlParts.push(`
          <div class="sc-msg user">
            <div class="sc-msg-user-card">
              ${quoteHtml}
              <div class="sc-msg-user-text">${AG.escapeHtml(disp)}</div>
              ${ctxBadge || timeStr ? `<div class="sc-msg-meta">${ctxBadge}${timeStr ? `<span>${timeStr}</span>` : ''}</div>` : ''}
            </div>
          </div>`);
      } else {
        const plain = getSideAssistantPlainText(m);
        const mdHtml = plain ? await AG.getRenderedMarkdown(plain, { cache: !m.streaming }) : '';
        if (gen !== sideRenderGen) return;

        const streamingHtml = m.streaming
          ? `<div class="streaming-status"><div class="typing-dots"><span></span><span></span><span></span></div><span>${AG.escapeHtml(
              m.statusText || '正在旁路思考...'
            )}</span></div>`
          : '';
        const errHtml = m.error ? `<div class="msg-error"><div class="msg-error-text">${AG.escapeHtml(m.error)}</div></div>` : '';
        const metaParts = [];
        if (m.model) metaParts.push(AG.getModelLabel(m.model));
        if (m.duration) metaParts.push(`${Number(m.duration).toFixed(1)}s`);
        const clock = AG.formatClockTime(m.timestamp);
        if (clock) metaParts.push(clock);

        const actionsHtml = !m.streaming
          ? `<div class="sc-msg-footer">
               <span class="sc-msg-meta-txt">${AG.escapeHtml(metaParts.join(' · '))}</span>
               <div class="sc-msg-actions">
                 ${plain ? `<button type="button" class="msg-footer-btn" data-sc-copy-msg="${i}" title="复制回复内容">复制</button>` : ''}
                 ${plain ? `<button type="button" class="msg-footer-btn" data-sc-insert-msg="${i}" title="填入主对话输入框">插入主输入框</button>` : ''}
               </div>
             </div>`
          : '';

        htmlParts.push(`
          <div class="sc-msg assistant">
            ${mdHtml ? `<div class="markdown-body">${mdHtml}</div>` : ''}
            ${streamingHtml}
            ${errHtml}
            ${actionsHtml}
          </div>`);
      }
    }

    if (gen !== sideRenderGen) return;
    feed.innerHTML = htmlParts.join('');
    if (feed.querySelector('.mermaid-block')) {
      AG.renderMermaidInContainer?.(feed);
    }
    if (wasNearBottom) {
      feed.scrollTop = feed.scrollHeight;
    }
  };

  function scheduleSideChatRender() {
    sideDirty = true;
    if (sideRafId) return;
    const elapsed = performance.now() - sideLastRenderAt;
    const delay = elapsed >= 50 ? 0 : 50 - elapsed;
    const run = () => {
      sideRafId = requestAnimationFrame(async () => {
        sideRafId = null;
        if (!sideDirty) return;
        sideDirty = false;
        sideLastRenderAt = performance.now();
        await AG.renderSideChatFeed(true);
        if (sideDirty) scheduleSideChatRender();
      });
    };
    if (delay > 0) setTimeout(run, delay);
    else run();
  }

  AG.loadSideChatThread = async function loadSideChatThread() {
    if (typeof AG.api.getSideChat !== 'function') return;
    const scopeId = AG.getSideChatScopeId();
    try {
      const res = await AG.api.getSideChat(scopeId);
      if (scopeId !== AG.getSideChatScopeId()) return;
      if (res && res.ok) {
        AG.state.sideChatThread = res.thread;
        if (res.running) AG.state.sideChatRunningScopes.add(scopeId);
        else AG.state.sideChatRunningScopes.delete(scopeId);
        AG.updateSideChatControls();
        await AG.renderSideChatFeed(true);
        if (AG.els.sideChatFeed) {
          AG.els.sideChatFeed.scrollTop = AG.els.sideChatFeed.scrollHeight;
        }
      }
    } catch {}
  };

  AG.setSideChatOpen = async function setSideChatOpen(open) {
    const next = Boolean(open);
    if (next && AG.state.inspectorOpen && typeof AG.setInspectorOpen === 'function') {
      await AG.setInspectorOpen(false, false);
    }
    AG.state.sideChatOpen = next;
    if (AG.els.sideChatPanel) AG.els.sideChatPanel.style.display = next ? 'flex' : 'none';
    if (AG.els.sideChatResizer) AG.els.sideChatResizer.style.display = next ? 'block' : 'none';
    if (AG.els.btnToggleSideChat) AG.els.btnToggleSideChat.classList.toggle('active', next);

    if (next) {
      AG.applySavedSideChatWidth();
      AG.populateSideChatModels();
      AG.updateSideChatControls();
      await AG.loadSideChatThread();
      AG.autoResizeSideChatInput();
      AG.els.sideChatInput?.focus();
    }
  };

  AG.setSideChatScopeMode = async function setSideChatScopeMode(mode) {
    const nextMode = mode === 'global' ? 'global' : 'conv';
    const prevScope = AG.getSideChatScopeId();
    if (AG.els.sideChatInput) {
      const curText = AG.els.sideChatInput.value;
      if (curText) AG.state.sideChatDrafts.set(prevScope, curText);
      else AG.state.sideChatDrafts.delete(prevScope);
    }
    AG.state.sideChatScopeMode = nextMode;
    const nextScope = AG.getSideChatScopeId();
    if (AG.els.sideChatInput) {
      AG.els.sideChatInput.value = AG.state.sideChatDrafts.get(nextScope) || '';
      AG.autoResizeSideChatInput();
    }
    AG.updateSideChatControls();
    await AG.loadSideChatThread();
  };

  AG.onMainConversationChangedForSideChat = async function onMainConversationChangedForSideChat() {
    if (AG.state.sideChatScopeMode !== 'conv') return;
    const nextScope = AG.getSideChatScopeId();
    if (AG.els.sideChatInput) {
      AG.els.sideChatInput.value = AG.state.sideChatDrafts.get(nextScope) || '';
      AG.autoResizeSideChatInput();
    }
    if (AG.state.sideChatOpen) {
      await AG.loadSideChatThread();
    } else {
      AG.updateSideChatControls();
    }
  };

  AG.sendSideChatMessage = async function sendSideChatMessage() {
    if (typeof AG.api.sendSideChat !== 'function') return;
    const inp = AG.els.sideChatInput;
    const prompt = String(inp?.value || '').trim();
    if (!prompt) return;

    const scopeId = AG.getSideChatScopeId();
    if (AG.state.sideChatRunningScopes.has(scopeId)) {
      AG.showToast('当前旁路提问仍在回复中，请稍候或先停止', 'error');
      return;
    }

    const quoteText = String(AG.state.sideChatQuote || '').trim();
    const attachContext = AG.els.sideChatAttachCtx
      ? Boolean(AG.els.sideChatAttachCtx.checked)
      : AG.state.settings?.sideChatAttachContext !== false;
    const model = String(AG.els.sideChatModelSelect?.value || AG.state.settings?.sideChatModel || '').trim();
    const mainConvId = AG.state.sideChatScopeMode === 'conv' ? (AG.state.activeConv?.id || '') : '';
    const cwd = AG.state.activeConv?.cwd || AG.state.settings?.cwd || '';

    if (inp) {
      inp.value = '';
      AG.autoResizeSideChatInput();
    }
    AG.state.sideChatDrafts.delete(scopeId);
    AG.state.sideChatQuote = '';
    AG.updateSideChatControls();

    const res = await AG.api.sendSideChat({
      scopeId,
      prompt,
      attachContext,
      model,
      mainConvId,
      quoteText,
      cwd
    });

    if (!res || !res.ok) {
      if (inp && !inp.value) {
        inp.value = prompt;
        AG.autoResizeSideChatInput();
      }
      if (quoteText && !AG.state.sideChatQuote) {
        AG.state.sideChatQuote = quoteText;
      }
      if (res?.state) {
        AG.state.accountsState = res.state;
        AG.renderAccountCard?.();
      }
      AG.updateSideChatControls();
      AG.showToast(res?.error || '侧边聊天发送失败', 'error');
      if (res?.authRequired && typeof AG.promptReconnectConfirm === 'function') {
        AG.promptReconnectConfirm({
          error: res.error || '',
          reason: res.reason || '',
          validationUrl: res.validationUrl || ''
        });
      }
      return;
    }

    AG.state.sideChatRunningScopes.add(scopeId);
    if (res.thread) AG.state.sideChatThread = res.thread;
    AG.updateSideChatControls();
    await AG.renderSideChatFeed(true);
  };

  AG.stopSideChatRun = async function stopSideChatRun() {
    if (typeof AG.api.stopSideChat !== 'function') return;
    await AG.api.stopSideChat(AG.getSideChatScopeId());
  };

  AG.clearSideChatThread = async function clearSideChatThread() {
    if (typeof AG.api.clearSideChat !== 'function') return;
    const scopeId = AG.getSideChatScopeId();
    const res = await AG.api.clearSideChat(scopeId);
    if (res && res.ok) {
      AG.state.sideChatRunningScopes.delete(scopeId);
      AG.state.sideChatThread = res.thread;
      AG.state.sideChatQuote = '';
      AG.state.sideChatDrafts.delete(scopeId);
      AG.updateSideChatControls();
      await AG.renderSideChatFeed(true);
      AG.showToast('已清空当前侧边聊天');
    }
  };

  AG.askInSideChat = async function askInSideChat(msgIdx) {
    const msg = AG.state.activeConv?.messages?.[msgIdx];
    if (!msg) return;

    let quote = '';
    try {
      const sel = window.getSelection();
      const selText = sel ? sel.toString().trim() : '';
      if (selText) {
        const msgRow = AG.els.messagesInner?.querySelector(`.msg-row.assistant[data-msg-idx="${msgIdx}"]`);
        if (msgRow && sel.anchorNode && msgRow.contains(sel.anchorNode)) {
          quote = selText;
        }
      }
    } catch {}
    if (!quote) {
      quote = AG.getAssistantPlainMarkdown(msg) || '';
    }
    quote = quote.replace(/\s+/g, ' ').trim();
    if (quote.length > 600) quote = `${quote.slice(0, 600)}…`;

    AG.state.sideChatScopeMode = 'conv';
    AG.state.sideChatQuote = quote;
    if (AG.state.settings?.sideChatAttachContext === false) {
      AG.state.settings = await AG.api.saveSettings({ sideChatAttachContext: true });
    }
    await AG.setSideChatOpen(true);
    AG.updateSideChatControls();
    AG.els.sideChatInput?.focus();
  };

  AG.handleSideChatEvent = function handleSideChatEvent(evt) {
    if (!evt || !evt.type) return;
    const scopeId = evt.scopeId || 'global';
    const isViewingScope = scopeId === AG.getSideChatScopeId();

    if (evt.type === 'sidechat:started') {
      AG.state.sideChatRunningScopes.add(scopeId);
      AG.updateSideChatLiveBadge();
      if (isViewingScope && evt.thread) {
        AG.state.sideChatThread = evt.thread;
        AG.updateSideChatControls();
        AG.renderSideChatFeed(true);
      }
    } else if (evt.type === 'sidechat:event') {
      AG.state.sideChatRunningScopes.add(scopeId);
      AG.updateSideChatLiveBadge();
      if (isViewingScope && AG.state.sideChatThread) {
        const snap = evt.msgSnapshot || evt.msg;
        if (snap && Array.isArray(AG.state.sideChatThread.messages)) {
          const msgs = AG.state.sideChatThread.messages;
          const idx = snap.id ? msgs.findIndex((m) => m && m.id === snap.id) : -1;
          if (idx >= 0) msgs[idx] = snap;
          else if (msgs.length && msgs[msgs.length - 1]?.role === 'assistant') msgs[msgs.length - 1] = snap;
          else msgs.push(snap);
        }
        if (AG.state.sideChatOpen) {
          scheduleSideChatRender();
        }
      }
    } else if (evt.type === 'sidechat:auth-prompt') {
      if (evt.state && evt.state.ok) {
        AG.state.accountsState = evt.state;
        AG.renderAccountCard?.();
      }
      if (typeof AG.promptReconnectConfirm === 'function') {
        AG.promptReconnectConfirm({
          error: evt.info?.excerpt || '账号登录已失效，请重新登录或切换账号',
          reason: evt.info?.isValidationRequired || evt.info?.validationUrl ? 'validation_required' : 'expired',
          validationUrl: evt.info?.validationUrl || ''
        });
      }
    } else if (evt.type === 'sidechat:done') {
      AG.state.sideChatRunningScopes.delete(scopeId);
      AG.updateSideChatLiveBadge();
      if (evt.state && evt.state.ok) {
        AG.state.accountsState = evt.state;
        AG.renderAccountCard?.();
      }
      if (isViewingScope) {
        if (evt.thread) {
          AG.state.sideChatThread = evt.thread;
        } else if (AG.state.sideChatThread && (evt.msgSnapshot || evt.msg)) {
          const snap = evt.msgSnapshot || evt.msg;
          const msgs = AG.state.sideChatThread.messages || [];
          const idx = snap.id ? msgs.findIndex((m) => m && m.id === snap.id) : -1;
          if (idx >= 0) msgs[idx] = snap;
          else if (msgs.length && msgs[msgs.length - 1]?.role === 'assistant') msgs[msgs.length - 1] = snap;
        }
        AG.updateSideChatControls();
        if (AG.state.sideChatOpen) {
          AG.renderSideChatFeed(true);
        }
      }
      if (evt.authError && !evt.cancelled && typeof AG.promptReconnectConfirm === 'function') {
        AG.promptReconnectConfirm({ error: evt.error || '账号登录已失效，请重新登录或切换账号' });
      }
    } else if (evt.type === 'sidechat:cleared') {
      AG.state.sideChatRunningScopes.delete(scopeId);
      AG.updateSideChatLiveBadge();
      if (isViewingScope) {
        AG.state.sideChatThread = evt.thread || { scopeId, messages: [] };
        AG.updateSideChatControls();
        if (AG.state.sideChatOpen) {
          AG.renderSideChatFeed(true);
        }
      }
    }
  };

  AG.bindSideChatEvents = function bindSideChatEvents() {
    AG.els.btnToggleSideChat?.addEventListener('click', () => {
      AG.setSideChatOpen(!AG.state.sideChatOpen);
    });
    AG.els.btnSideChatClose?.addEventListener('click', () => {
      AG.setSideChatOpen(false);
    });
    AG.els.btnSideChatClear?.addEventListener('click', () => {
      AG.clearSideChatThread();
    });
    AG.els.btnSideChatClearQuote?.addEventListener('click', () => {
      AG.state.sideChatQuote = '';
      AG.updateSideChatControls();
    });

    AG.els.sideChatScopePills?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-sc-scope]');
      if (btn) AG.setSideChatScopeMode(btn.dataset.scScope);
    });

    AG.els.sideChatAttachCtx?.addEventListener('change', async () => {
      const checked = Boolean(AG.els.sideChatAttachCtx.checked);
      AG.state.settings = await AG.api.saveSettings({ sideChatAttachContext: checked });
      AG.updateSideChatControls();
    });

    AG.els.sideChatModelSelect?.addEventListener('change', async () => {
      const val = String(AG.els.sideChatModelSelect.value || '').trim();
      AG.state.settings = await AG.api.saveSettings({ sideChatModel: val });
      AG.updateSideChatControls();
      AG.showToast(val ? `侧边聊天模型已设为：${AG.getModelLabel(val)}` : '侧边聊天模型已设为：跟随主模型');
    });

    AG.els.sideChatInput?.addEventListener('input', () => {
      AG.autoResizeSideChatInput();
      const scopeId = AG.getSideChatScopeId();
      const val = AG.els.sideChatInput.value;
      if (val) AG.state.sideChatDrafts.set(scopeId, val);
      else AG.state.sideChatDrafts.delete(scopeId);
    });

    AG.els.sideChatInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        AG.sendSideChatMessage();
      }
    });

    AG.els.btnSideChatSend?.addEventListener('click', () => {
      AG.sendSideChatMessage();
    });

    AG.els.btnSideChatStop?.addEventListener('click', () => {
      AG.stopSideChatRun();
    });

    AG.els.sideChatFeed?.addEventListener('click', (e) => {
      const copyBtn = e.target.closest('[data-sc-copy-msg]');
      if (copyBtn) {
        const msg = AG.state.sideChatThread?.messages?.[Number(copyBtn.dataset.scCopyMsg)];
        const txt = getSideAssistantPlainText(msg);
        if (txt) {
          navigator.clipboard.writeText(txt);
          AG.showToast('已复制侧边聊天回复');
        }
        return;
      }

      const insertBtn = e.target.closest('[data-sc-insert-msg]');
      if (insertBtn) {
        const msg = AG.state.sideChatThread?.messages?.[Number(insertBtn.dataset.scInsertMsg)];
        const txt = getSideAssistantPlainText(msg);
        if (txt && AG.els.promptInput) {
          const cur = AG.els.promptInput.value;
          AG.els.promptInput.value = cur && !cur.endsWith('\n') ? `${cur}\n\n${txt}` : `${cur}${txt}`;
          AG.autoResizeTextarea();
          AG.updateContextMeter();
          AG.els.promptInput.focus();
          AG.showToast('已插入到主对话输入框');
        }
        return;
      }

      const wrapCodeBtn = e.target.closest('.wrap-code-btn');
      if (wrapCodeBtn) {
        const block = wrapCodeBtn.closest('.code-block');
        if (block) {
          const wrapped = block.classList.toggle('code-wrap');
          wrapCodeBtn.classList.toggle('active', wrapped);
        }
        return;
      }

      const copyCodeBtn = e.target.closest('.copy-code-btn');
      if (copyCodeBtn) {
        const b64 = copyCodeBtn.dataset.codeB64;
        try {
          const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const decoded = new TextDecoder().decode(bytes);
          navigator.clipboard.writeText(decoded);
          const span = copyCodeBtn.querySelector('span');
          if (span) {
            span.textContent = '已复制';
            setTimeout(() => (span.textContent = '复制'), 1500);
          }
        } catch {}
        return;
      }

      const lbEl = e.target.closest('[data-lightbox-src]');
      if (lbEl) {
        e.stopPropagation();
        AG.openLightbox?.(lbEl.dataset.lightboxSrc, lbEl.dataset.lightboxPath || '', lbEl.dataset.lightboxName || '图片预览');
        return;
      }

      const revBtn = e.target.closest('[data-reveal-path]');
      if (revBtn) {
        e.stopPropagation();
        AG.api.showInFolder(revBtn.dataset.revealPath).then((ok) => {
          if (!ok) AG.showToast('文件不存在或已被移动', 'error');
        });
        return;
      }

      const link = e.target.closest('a.md-link');
      if (link) {
        e.preventDefault();
        AG.openMarkdownLink(link.getAttribute('href') || '', { preview: e.altKey });
      }
    });

    if (typeof AG.api?.onSideChatEvent === 'function') {
      AG.api.onSideChatEvent(AG.handleSideChatEvent);
    }
  };
})();

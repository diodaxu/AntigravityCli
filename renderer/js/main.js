(function () {
  const AG = (window.AG = window.AG || {});

  let liveTickInterval = null;

  function applyTheme(theme) {
    const isLight = theme === 'light';
    document.documentElement.setAttribute('data-theme', isLight ? 'light' : 'dark');
    AG.$('hljs-theme-dark').disabled = isLight;
    AG.$('hljs-theme-light').disabled = !isLight;
    AG.els.iconSun.style.display = isLight ? 'none' : 'block';
    AG.els.iconMoon.style.display = isLight ? 'block' : 'none';
    AG.rerenderAllMermaidForTheme?.();
  }

  let zoomSaveTimer = null;
  AG.applyUiZoom = function applyUiZoom(factor, opts = {}) {
    const rounded = Math.round(Math.max(0.8, Math.min(1.4, Number(factor) || 1)) * 20) / 20;
    const applied = typeof AG.api?.setZoomFactor === 'function' ? AG.api.setZoomFactor(rounded) : rounded;
    if (AG.state.settings) AG.state.settings.uiZoom = applied;
    if (opts.toast !== false) {
      AG.showToast(`界面缩放：${Math.round(applied * 100)}%`);
    }
    if (opts.persist !== false && typeof AG.api?.saveSettings === 'function') {
      if (zoomSaveTimer) clearTimeout(zoomSaveTimer);
      zoomSaveTimer = setTimeout(() => {
        zoomSaveTimer = null;
        AG.api.saveSettings({ uiZoom: applied }).catch(() => {});
      }, 300);
    }
    return applied;
  };

  function applyWindowMaxState(maximized) {
    AG.els.iconWinMax.style.display = maximized ? 'none' : 'block';
    AG.els.iconWinRestore.style.display = maximized ? 'block' : 'none';
  }

  function applySavedPanelWidths() {
    const sw = Number(AG.state.settings.sidebarWidth);
    if (sw >= 210 && sw <= 420) {
      AG.els.sidebar.style.width = `${sw}px`;
      AG.els.sidebar.style.minWidth = `${sw}px`;
    }
    const iw = Number(AG.state.settings.inspectorWidth);
    if (iw >= 260 && iw <= 540) {
      AG.els.inspectorPanel.style.width = `${iw}px`;
      AG.els.inspectorPanel.style.minWidth = `${iw}px`;
    }
  }

  function populateSettingsModels() {
    AG.els.setModel.innerHTML = '';
    for (const m of AG.state.models) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      AG.els.setModel.appendChild(opt);
    }
    if (AG.state.settings.model && AG.state.models.some((m) => m.id === AG.state.settings.model)) {
      AG.els.setModel.value = AG.state.settings.model;
    }
  }

  function syncLiveTicker() {
    if (AG.state.activeRuns.size > 0 && !liveTickInterval) {
      liveTickInterval = setInterval(() => {
        if (document.hidden) return;
        const activeConv = AG.state.activeConv;
        const runCtx = activeConv ? AG.state.activeRuns.get(activeConv.id) : null;
        if (runCtx) {
          AG.els.runTimerBadge.textContent = `${((Date.now() - runCtx.startedAt) / 1000).toFixed(1)}s`;
          const activeRow = runCtx.msg?.id
            ? AG.els.messagesInner.querySelector(`.msg-row.assistant[data-msg-id="${CSS.escape(runCtx.msg.id)}"]`)
            : null;
          if (activeRow) {
            activeRow.querySelectorAll('.tool-duration[data-tool-started]').forEach((el) => {
              const st = Number(el.dataset.toolStarted);
              if (st > 0) {
                el.textContent = `${((Date.now() - st) / 1000).toFixed(1)}s`;
              }
            });
          }
        }
      }, 500);
    } else if (AG.state.activeRuns.size === 0 && liveTickInterval) {
      clearInterval(liveTickInterval);
      liveTickInterval = null;
    }
  }

  function clearRunScheduling(runCtx) {
    if (!runCtx) return;
    if (runCtx.renderTimer) {
      clearTimeout(runCtx.renderTimer);
      runCtx.renderTimer = null;
    }
    if (runCtx.rafId) {
      cancelAnimationFrame(runCtx.rafId);
      runCtx.rafId = null;
    }
    runCtx.dirty = false;
  }

  function scheduleIncrementalPatch(runCtx) {
    if (!AG.state.activeConv || AG.state.activeConv.id !== runCtx.convId) return;
    runCtx.dirty = true;
    if (document.hidden) return;
    if (runCtx.rafId || runCtx.renderTimer) return;
    const now = performance.now();
    const elapsed = now - (runCtx.lastPatchAt || 0);
    const waitMs = elapsed >= 100 ? 0 : Math.max(0, 100 - elapsed);
    const queueFrame = () => {
      runCtx.rafId = requestAnimationFrame(async () => {
        runCtx.rafId = null;
        if (!runCtx.dirty) return;
        runCtx.dirty = false;
        runCtx.lastPatchAt = performance.now();
        await AG.patchAssistantMessage(runCtx.conv, runCtx.msg, true);
        if (runCtx.dirty) scheduleIncrementalPatch(runCtx);
      });
    };
    if (waitMs > 0) {
      runCtx.renderTimer = setTimeout(() => {
        runCtx.renderTimer = null;
        queueFrame();
      }, waitMs);
    } else {
      queueFrame();
    }
  }

  let orchStreamRefreshTimer = null;
  function scheduleStreamOrchRefresh() {
    if (orchStreamRefreshTimer) return;
    orchStreamRefreshTimer = setTimeout(() => {
      orchStreamRefreshTimer = null;
      AG.refreshOrchestrationBadge();
    }, 350);
  }

  function getUserCleanPrompt(userMsg) {
    if (!userMsg) return '';
    if (typeof userMsg.rawText === 'string') return userMsg.rawText;
    const dt = String(userMsg.displayText || '');
    if (dt === '（附件消息）' && Array.isArray(userMsg.attachments) && userMsg.attachments.length > 0) {
      return '';
    }
    if (dt) {
      return dt.replace(/^\[编排[^\]]*\]\n?/, '');
    }
    const txt = String(userMsg.text || '');
    if (Array.isArray(userMsg.attachments) && userMsg.attachments.length > 0 && /^参考文件：\n/.test(txt)) {
      return '';
    }
    return txt;
  }

  const LAST_CONV_KEY = 'ag_desktop_last_conv_v1';

  function saveLastActiveConvId(id) {
    try {
      if (id) localStorage.setItem(LAST_CONV_KEY, String(id));
      else localStorage.removeItem(LAST_CONV_KEY);
    } catch {}
  }

  function loadLastActiveConvId() {
    try {
      return String(localStorage.getItem(LAST_CONV_KEY) || '').trim();
    } catch {
      return '';
    }
  }

  function saveCurrentScrollPosition() {
    if (AG.state.isRenderingAll) return;
    const conv = AG.state.activeConv;
    const vp = AG.els.messagesViewport;
    if (!conv?.id || !vp || !Array.isArray(conv.messages) || conv.messages.length === 0) return;
    const distFromBottom = vp.scrollHeight - vp.scrollTop - vp.clientHeight;
    const winCount =
      AG.state.renderedMsgWindow?.convId === conv.id ? AG.state.renderedMsgWindow.count : 0;
    AG.state.scrollPositions.set(conv.id, {
      atBottom: distFromBottom < 80,
      scrollTop: vp.scrollTop,
      windowCount: winCount,
      msgCount: conv.messages.length
    });
  }

  AG.createNewChat = function createNewChat(opts = {}) {
    saveCurrentScrollPosition();
    AG.saveCurrentDraft();
    AG.closeFindBar();
    AG.closeChatOutline?.();
    if (!opts?.preserveLastConv) saveLastActiveConvId('');
    const initialOrch = Boolean(AG.state.settings.orchestrationMode);
    AG.state.orchestrationMode = initialOrch;
    AG.state.orchRenderSig = '';
    AG.state.activeConv = {
      id: AG.uid(),
      conversationId: null,
      title: '新对话',
      source: 'desktop',
      model: AG.state.settings.model || AG.state.models[0]?.id || '',
      cwd: AG.state.settings.cwd,
      addDirs: [],
      orchestrationMode: initialOrch,
      pinned: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: []
    };
    AG.restoreDraft(AG.state.activeConv.id);
    AG.state.orchestrationData = null;
    AG.updateComposerControls();
    AG.renderConversationList();
    AG.renderAllMessages(true);
    AG.refreshWorkspaceGitBadge();
    AG.refreshOrchestrationBadge();
    AG.onMainConversationChangedForSideChat?.();
    if (AG.state.inspectorOpen) AG.refreshInspector();
    AG.els.promptInput.focus();
  };

  let openConvGen = 0;
  let openingConvId = '';

  function hydrateConvMessages(conv) {
    if (!conv || !Array.isArray(conv.messages)) return conv;
    for (const m of conv.messages) {
      if (m && m.role === 'assistant' && Array.isArray(m.blocks) && m.blocks.length > 0) {
        const blockTools = [];
        for (const b of m.blocks) {
          if (b && b.type === 'tool' && b.tool) blockTools.push(b.tool);
        }
        if (!Array.isArray(m.tools) || m.tools.length === 0 || m.tools.length === blockTools.length) {
          m.tools = blockTools;
        }
      }
    }
    return conv;
  }

  function prepareSingleMessageForSave(m) {
    if (!m || typeof m !== 'object') return m;
    if (m.role === 'assistant' && Array.isArray(m.blocks) && m.blocks.length > 0) {
      const { tools, _stepUsage, _stderr, _lastHeaderSig, ...rest } = m;
      return rest;
    }
    if (
      Object.prototype.hasOwnProperty.call(m, '_stepUsage') ||
      Object.prototype.hasOwnProperty.call(m, '_stderr') ||
      Object.prototype.hasOwnProperty.call(m, '_lastHeaderSig')
    ) {
      const { _stepUsage, _stderr, _lastHeaderSig, ...rest } = m;
      return rest;
    }
    return m;
  }

  function prepareConvForSave(conv) {
    if (!conv || !Array.isArray(conv.messages)) return conv;
    const { _syncedMsgCount, _syncedLastMsgId, ...restConv } = conv;
    return {
      ...restConv,
      messages: conv.messages.map(prepareSingleMessageForSave)
    };
  }

  function markConvSyncedBaseline(conv) {
    if (!conv || !Array.isArray(conv.messages)) return;
    conv._syncedMsgCount = conv.messages.length;
    conv._syncedLastMsgId = conv.messages.length > 0 ? conv.messages[conv.messages.length - 1]?.id || '' : '';
  }

  AG.openConversation = async function openConversation(id) {
    if (!id || AG.state.activeConv?.id === id) return;
    if (openingConvId === id) return;
    const myGen = ++openConvGen;
    openingConvId = id;
    saveCurrentScrollPosition();
    AG.saveCurrentDraft();
    AG.closeFindBar();
    AG.closeChatOutline?.();
    AG.cancelPinScrollToBottom?.();
    const wasUnread = AG.state.unreadConvIds.has(id);
    AG.state.unreadConvIds.delete(id);

    try {
      const runningCtx = AG.state.activeRuns.get(id);
      const conv = runningCtx ? runningCtx.conv : hydrateConvMessages(await AG.api.getConversation(id));
      if (!conv || myGen !== openConvGen) return;
      if (!runningCtx) markConvSyncedBaseline(conv);

      AG.state.activeConv = conv;
      saveLastActiveConvId(conv.id);
      AG.state.orchestrationData = null;
      AG.state.orchRenderSig = '';
      // Isolate orchestrationMode per conversation so historical normal chats never auto-wrap in /swarm
      AG.state.orchestrationMode = Boolean(conv.orchestrationMode);

      const savedScroll = AG.state.scrollPositions.get(conv.id) || null;
      const msgCount = Array.isArray(conv.messages) ? conv.messages.length : 0;
      const shouldScrollBottom =
        !savedScroll ||
        savedScroll.atBottom ||
        wasUnread ||
        (savedScroll.msgCount && savedScroll.msgCount !== msgCount);
      if (!shouldScrollBottom && savedScroll && savedScroll.windowCount > 0) {
        AG.state.renderedMsgWindow = { convId: conv.id, count: savedScroll.windowCount };
      }

      if (conv.cwd) {
        const skills = await AG.api.listSkills(conv.cwd);
        if (myGen !== openConvGen) return;
        AG.state.skills = skills;
      }
      AG.restoreDraft(conv.id);
      AG.updateComposerControls();
      AG.renderConversationList();
      await AG.renderAllMessages(shouldScrollBottom, { forceBottom: shouldScrollBottom });
      if (myGen !== openConvGen) return;
      if (shouldScrollBottom) {
        AG.pinScrollToBottom(() => myGen === openConvGen && AG.state.activeConv?.id === conv.id);
      } else if (AG.els.messagesViewport) {
        const vp = AG.els.messagesViewport;
        vp.scrollTop = Math.max(0, Math.min(vp.scrollHeight - vp.clientHeight, savedScroll.scrollTop));
        AG.updateScrollBottomButton();
      }
      AG.refreshWorkspaceGitBadge();
      AG.refreshOrchestrationBadge();
      AG.onMainConversationChangedForSideChat?.();
      if (AG.state.inspectorOpen) AG.refreshInspector();
    } finally {
      if (openingConvId === id) openingConvId = '';
    }
  };

  async function persistConversation(conv) {
    if (!conv) return;
    conv.updatedAt = Date.now();
    if (AG.state.activeConv?.id === conv.id && ((Array.isArray(conv.messages) && conv.messages.length > 0) || conv.forkContextSeed)) {
      saveLastActiveConvId(conv.id);
    }
    const msgs = Array.isArray(conv.messages) ? conv.messages : null;
    let savedIncremental = false;
    if (
      msgs &&
      msgs.length >= 10 &&
      typeof AG.api.upsertConversationTail === 'function' &&
      conv._syncedMsgCount > 0 &&
      conv._syncedMsgCount <= msgs.length
    ) {
      // Include the previously-synced last message in case it was mutated (e.g. streaming -> done)
      const baseCount = Math.max(0, conv._syncedMsgCount - 1);
      const baseLastMsgId = baseCount > 0 ? msgs[baseCount - 1]?.id || '' : '';
      const syncedLastOk =
        !conv._syncedLastMsgId || msgs[conv._syncedMsgCount - 1]?.id === conv._syncedLastMsgId;
      if (syncedLastOk && (baseCount === 0 || baseLastMsgId)) {
        const tailMessages = msgs.slice(baseCount).map(prepareSingleMessageForSave);
        if (tailMessages.length <= 6) {
          try {
            const res = await AG.api.upsertConversationTail({
              id: conv.id,
              expectedBaseCount: baseCount,
              baseLastMsgId,
              tailMessages,
              updatedAt: conv.updatedAt,
              meta: {
                conversationId: conv.conversationId || null,
                title: conv.title || '新对话',
                source: conv.source || 'desktop',
                model: conv.model || '',
                cwd: conv.cwd || '',
                addDirs: Array.isArray(conv.addDirs) ? conv.addDirs : [],
                pinned: Boolean(conv.pinned),
                orchestrationMode: Boolean(conv.orchestrationMode),
                createdAt: conv.createdAt
              }
            });
            if (res && res.ok) savedIncremental = true;
          } catch {}
        }
      }
    }
    if (!savedIncremental) {
      await AG.api.saveConversation(prepareConvForSave(conv));
    }
    markConvSyncedBaseline(conv);
    await AG.refreshConversationList();
  }

  // Core turn dispatcher (works for both active conversation & background queued follow-ups!)
  async function dispatchPromptForConv(conv, trimmed, attachments, snapOpts = {}) {
    let finalPrompt = trimmed;
    if (attachments.length > 0) {
      const refLines = attachments.map((a) => {
        if (a.isImage) return `- [图片文件，可用 read_file 查看] ${a.path}`;
        if (a.isVideo || AG.isVideoPath?.(a.name || a.path)) {
          return `- [视频文件，可用 read_file 查看] ${a.path}`;
        }
        return `- ${a.path}`;
      });
      finalPrompt = `${trimmed ? `${trimmed}\n\n` : ''}参考文件：\n${refLines.join('\n')}`;
    }

    let cliPrompt = finalPrompt;
    if (!conv.conversationId && conv.forkContextSeed) {
      const seedHeader = conv.handoffFrom
        ? '[以下是从上一轮长对话交接继承的结构化上下文摘要，请直接在此基础上继续协助用户]'
        : '[以下是从先前对话分支继承的历史上下文摘要，请在此基础上继续回答用户新问题]';
      cliPrompt = `${seedHeader}\n${conv.forkContextSeed}\n\n[用户当前输入]\n${finalPrompt}`;
    }

    const displayText = typeof snapOpts.displayText === 'string' && snapOpts.displayText.trim()
      ? snapOpts.displayText.trim()
      : trimmed;
    const rawText = typeof snapOpts.rawText === 'string' ? snapOpts.rawText : trimmed;
    const wasOrchWrapped = Boolean(snapOpts.wasOrchWrapped);

    if (!conv.messages) conv.messages = [];
    if (conv.messages.length === 0 && !(conv.handoffFrom && conv.title && conv.title !== '新对话')) {
      const firstTitle = (rawText || displayText || attachments[0]?.name || '新对话').replace(/\s+/g, ' ');
      conv.title = firstTitle.length > 44 ? `${firstTitle.slice(0, 44)}…` : firstTitle;
    }

    const selectedModel = snapOpts.model || conv.model || AG.state.settings.model || AG.state.models[0]?.id || '';
    const selectedMode = snapOpts.mode ?? conv.mode ?? AG.state.settings.mode ?? '';
    const selectedEffort = snapOpts.effort ?? conv.effort ?? AG.state.settings.effort ?? '';
    const selectedSkipPerm = snapOpts.skipPermissions ?? AG.state.settings.skipPermissions;
    const selectedSandbox = snapOpts.sandbox ?? AG.state.settings.sandbox;
    conv.model = selectedModel;
    conv.cwd = conv.cwd || AG.state.settings.cwd;

    conv.messages.push({
      id: AG.uid(),
      role: 'user',
      text: finalPrompt,
      rawText,
      displayText: displayText || '',
      wasOrchWrapped,
      attachments: attachments.map((a) => {
        const isImage = Boolean(a.isImage);
        const isVideo = !isImage && Boolean(a.isVideo || AG.isVideoPath?.(a.name || a.path));
        return {
          path: a.path,
          name: a.name,
          isImage,
          isVideo,
          previewUrl: (isImage || isVideo) ? (a.previewUrl || AG.toLocalFileUrl(a.path)) : null,
          size: a.size || 0
        };
      }),
      timestamp: Date.now()
    });

    const assistantMsg = {
      id: AG.uid(),
      role: 'assistant',
      text: '',
      tools: [],
      blocks: [],
      model: selectedModel,
      streaming: true,
      statusText: '正在连接 Antigravity CLI...',
      usage: null,
      duration: null,
      error: null,
      timestamp: Date.now(),
      _stepUsage: {}
    };
    conv.messages.push(assistantMsg);

    const runId = AG.uid();
    const runCtx = {
      runId,
      convId: conv.id,
      conv,
      msg: assistantMsg,
      startedAt: Date.now(),
      renderTimer: null,
      rafId: null,
      lastPatchAt: 0,
      dirty: false
    };
    AG.state.activeRuns.set(conv.id, runCtx);
    AG.state.runIdToConvId.set(runId, conv.id);
    syncLiveTicker();
    AG.syncOrchestrationPolling();

    if (AG.state.activeConv?.id === conv.id) {
      AG.updateComposerControls();
      await AG.renderAllMessages(true);
      AG.scrollToBottom(false);
    }
    AG.renderConversationList();

    await persistConversation(conv);

    const sendRes = await AG.api.sendMessage({
      runId,
      convId: conv.id,
      prompt: cliPrompt,
      conversationId: conv.conversationId || null,
      model: selectedModel,
      cwd: conv.cwd,
      mode: selectedMode,
      effort: selectedEffort,
      skipPermissions: selectedSkipPerm,
      sandbox: selectedSandbox,
      addDirs: conv.addDirs || []
    });

    if (sendRes && sendRes.ok === false) {
      clearRunScheduling(runCtx);
      AG.state.activeRuns.delete(conv.id);
      AG.state.runIdToConvId.delete(runId);
      syncLiveTicker();
      AG.syncOrchestrationPolling();
      assistantMsg.streaming = false;
      assistantMsg.statusText = '';
      delete assistantMsg._stepUsage;

      if (sendRes.conflict) {
        // Drop optimistic duplicate bubble pair cleanly so no stuck streaming bubble remains
        const aIdx = conv.messages.indexOf(assistantMsg);
        const uIdx = aIdx > 0 && conv.messages[aIdx - 1]?.role === 'user' ? aIdx - 1 : -1;
        const droppedUserText = uIdx >= 0 ? conv.messages[uIdx]?.text : '';
        if (uIdx >= 0) conv.messages.splice(uIdx, 2);
        else if (aIdx >= 0) conv.messages.splice(aIdx, 1);
        if (sendRes.credentialSwapping && droppedUserText && !AG.els.promptInput.value.trim()) {
          AG.els.promptInput.value = droppedUserText;
          AG.autoResizeTextarea();
        }
        AG.showToast(sendRes.error || '当前对话已有正在运行的任务，请稍候或排队发送', 'error');
        if (AG.state.activeConv?.id === conv.id) {
          AG.updateComposerControls();
          await AG.renderAllMessages(false);
        }
        AG.renderConversationList();
        return;
      }

      assistantMsg.error = sendRes.error || '发送请求失败';
      if (sendRes.authRequired) {
        assistantMsg.authError = true;
        assistantMsg.authReason = sendRes.reason || '';
        assistantMsg.authValidationUrl = sendRes.validationUrl || '';
        if (sendRes.state) {
          AG.state.accountsState = sendRes.state;
          AG.renderAccountCard?.();
        }
      }
      AG.showToast(assistantMsg.error, 'error');
      if (AG.state.activeConv?.id === conv.id) {
        AG.updateComposerControls();
        await AG.patchAssistantMessage(conv, assistantMsg, true);
      }
      AG.renderConversationList();
      await persistConversation(conv);
      if (sendRes.authRequired && typeof AG.promptReconnectConfirm === 'function') {
        AG.promptReconnectConfirm({
          error: sendRes.error || '',
          reason: sendRes.reason || '',
          validationUrl: sendRes.validationUrl || ''
        });
      }
    }
  }

  AG.pickOrchestratorModel = async function pickOrchestratorModel() {
    const models = AG.state.models || [];
    const target =
      models.find((m) => m.id === 'gemini-pro-orchestrator-neon') ||
      models.find((m) => /orchestrator/i.test(m.id));
    if (!target) {
      AG.showToast('当前模型列表中未发现 Orchestrator 模型', 'error');
      return false;
    }
    await AG.selectModel(target.id);
    if (AG.state.inspectorOpen && AG.state.inspectorTab === 'orchestration') AG.refreshInspector(true);
    AG.showToast(`已切换主模型为：${target.label}`);
    return true;
  };

  AG.pickNeonMainModel = async function pickNeonMainModel() {
    const models = AG.state.models || [];
    const target =
      models.find((m) => m.id === 'gemini-4-neon-high') ||
      models.find((m) => m.id === 'gemini-4-neon-xhigh') ||
      models.find((m) => /neon/i.test(m.id) && !/orchestrator/i.test(m.id)) ||
      models.find((m) => /neon/i.test(m.id));
    if (!target) {
      AG.showToast('当前模型列表中未发现 Neon 模型', 'error');
      return false;
    }
    await AG.selectModel(target.id);
    if (AG.state.inspectorOpen && AG.state.inspectorTab === 'orchestration') AG.refreshInspector(true);
    AG.showToast(`已切换主模型为：${target.label}`);
    return true;
  };

  AG.setOrchestrationWorkerModel = async function setOrchestrationWorkerModel(modelId) {
    const clean = String(modelId || '').trim();
    AG.state.settings = await AG.api.saveSettings({ orchestrationWorkerModel: clean });
    AG.updateComposerControls();
    if (AG.state.inspectorOpen && AG.state.inspectorTab === 'orchestration') AG.refreshInspector(false);
    AG.showToast(clean ? `Worker 执行模型已设为：${AG.getModelLabel(clean)}` : 'Worker 执行模型已设为：跟随主模型');
  };

  AG.applyNeonHydrogenPreset = async function applyNeonHydrogenPreset() {
    const models = AG.state.models || [];
    const mainTarget =
      models.find((m) => m.id === 'gemini-4-neon-high') ||
      models.find((m) => m.id === 'gemini-4-neon-xhigh') ||
      models.find((m) => /neon/i.test(m.id) && !/orchestrator/i.test(m.id)) ||
      models.find((m) => /neon/i.test(m.id));
    const workerTarget =
      models.find((m) => m.id === 'gemini-4-hydrogen-high') ||
      models.find((m) => m.id === 'gemini-4-hydrogen-xhigh') ||
      models.find((m) => /hydrogen/i.test(m.id));
    if (!mainTarget || !workerTarget) {
      AG.showToast('当前账号模型列表缺少 Neon 或 Hydrogen 模型', 'error');
      return false;
    }
    await AG.selectModel(mainTarget.id);
    AG.state.settings = await AG.api.saveSettings({ orchestrationMode: true, orchestrationWorkerModel: workerTarget.id });
    AG.state.orchestrationMode = true;
    AG.updateComposerControls();
    if (AG.state.inspectorOpen && AG.state.inspectorTab === 'orchestration') AG.refreshInspector(true);
    AG.showToast(`已应用双模型编排：主 ${mainTarget.label} → 执行 ${workerTarget.label}`);
    return true;
  };

  AG.sendPrompt = async function sendPrompt(overrideText, opts = {}) {
    if (AG.state.accountsBusy) {
      AG.showToast('正在切换账号或刷新账号额度，请等待完成后再发送', 'error');
      return;
    }
    if (!AG.state.activeConv) {
      AG.createNewChat();
    }
    const conv = AG.state.activeConv;

    const rawText = typeof overrideText === 'string' ? overrideText : AG.els.promptInput.value;
    const origTrimmed = rawText.trim();
    let trimmed = origTrimmed;
    let displayText = '';
    let wasOrchWrapped = false;
    const attachments = Array.isArray(opts.attachments) ? opts.attachments : AG.state.attachedFiles.slice();
    if (!trimmed && attachments.length === 0) return;

    // Auto-launch official /swarm (with optional dedicated Worker execution model!) when Orchestration Mode is armed
    const swarmAlreadyActive = Boolean(AG.state.orchestrationData?.active && AG.state.orchestrationData?.mode === 'swarm');
    const convOrchEnabled = Boolean(AG.state.orchestrationMode && conv.orchestrationMode !== false);
    if (
      !opts.skipOrchWrap &&
      convOrchEnabled &&
      !swarmAlreadyActive &&
      trimmed &&
      !trimmed.startsWith('/') &&
      !/^\[编排/i.test(trimmed)
    ) {
      wasOrchWrapped = true;
      const workerModelId = String(AG.state.settings.orchestrationWorkerModel || '').trim();
      if (workerModelId) {
        trimmed = `/swarm [编排模式指令：请作为协调者拆解任务，务必调用 swarm 工具（swarm title + swarm add）派发子 Worker 并行执行，不要单人直接包办；所有新派发的 Worker 请统一显式传入 model:"${workerModelId}"。]\n\n${origTrimmed}`;
        displayText = `[编排 · Worker: ${AG.getModelLabel(workerModelId)}]\n${origTrimmed}`;
      } else {
        trimmed = `/swarm [编排模式指令：请作为协调者拆解任务，务必调用 swarm 工具（swarm title + swarm add）派发子 Worker 并行执行，不要单人直接包办。]\n\n${origTrimmed}`;
        displayText = `[编排 /swarm]\n${origTrimmed}`;
      }
    }

    const snapOpts = {
      model: conv.model || AG.state.settings.model,
      mode: AG.els.modeSelect.value,
      effort: AG.els.effortSelect.value,
      skipPermissions: AG.state.settings.skipPermissions,
      sandbox: AG.state.settings.sandbox,
      displayText: opts.displayText || displayText,
      rawText: origTrimmed,
      wasOrchWrapped
    };

    // Record prompt history & clear composer
    if (origTrimmed && !opts.skipHistory) {
      AG.state.promptHistory = await AG.api.pushPromptHistory(origTrimmed);
      AG.state.promptHistoryIdx = -1;
    }
    if (typeof overrideText !== 'string') {
      AG.els.promptInput.value = '';
      AG.autoResizeTextarea();
    }
    if (!Array.isArray(opts.attachments)) {
      AG.state.attachedFiles = [];
      AG.deleteDraft(conv.id);
      AG.state.drafts.delete('__new_chat__');
      AG.persistDraftsNow?.();
      AG.renderAttachments();
    }
    AG.hideSlashMenu();
    AG.hideMentionMenu();

    // If THIS conversation is already running -> queue follow-up cleanly with its settings snapshot!
    if (AG.state.activeRuns.has(conv.id)) {
      const q = AG.state.messageQueues.get(conv.id) || [];
      q.push({ id: AG.uid(), text: trimmed, attachments, options: snapOpts });
      AG.state.messageQueues.set(conv.id, q);
      AG.renderQueueBanner();
      AG.renderConversationList();
      AG.showToast(`已加入排队 (#${q.length})，当前任务完成后自动发送`);
      return;
    }

    await dispatchPromptForConv(conv, trimmed, attachments, snapOpts);
  };

  AG.forkConversationAt = async function forkConversationAt(msgIdx) {
    const src = AG.state.activeConv;
    if (!src || !Array.isArray(src.messages) || msgIdx < 0 || msgIdx >= src.messages.length) return;
    AG.saveCurrentDraft();

    const sliced = src.messages.slice(0, msgIdx + 1).map((m) => {
      const clone = JSON.parse(JSON.stringify(m));
      delete clone.streaming;
      delete clone.statusText;
      delete clone._stepUsage;
      delete clone._stderr;
      return clone;
    });

    // Build concise branch context summary for the first prompt after fork
    const summaryParts = [];
    for (const m of sliced.slice(-8)) {
      if (m.role === 'user') {
        const uText = getUserCleanPrompt(m) || m.text || '';
        if (uText) summaryParts.push(`User: ${uText.slice(0, 600)}`);
      } else {
        const aText = AG.getAssistantPlainMarkdown(m);
        if (aText) summaryParts.push(`Assistant: ${aText.slice(0, 1200)}`);
      }
    }

    const baseTitle = String(src.title || '新对话').replace(/\s*\(分支.*\)$/, '');
    const forked = {
      id: AG.uid(),
      conversationId: null,
      title: `${baseTitle} (分支)`,
      source: 'desktop',
      model: src.model || AG.state.settings.model || AG.state.models[0]?.id || '',
      cwd: src.cwd || AG.state.settings.cwd,
      addDirs: Array.isArray(src.addDirs) ? src.addDirs.slice() : [],
      orchestrationMode: false,
      pinned: false,
      forkedFrom: { id: src.id, title: src.title || '', atMsgIdx: msgIdx },
      forkContextSeed: summaryParts.join('\n\n'),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: sliced
    };

    await AG.api.saveConversation(prepareConvForSave(forked));
    await AG.refreshConversationList();
    await AG.openConversation(forked.id);
    AG.els.promptInput.focus();
    AG.showToast('已从该回合创建独立分支对话');
  };

  function compactSummarySnippet(raw, maxLen, keepTail = false) {
    const clean = String(raw || '')
      .replace(/```[\s\S]*?```/g, (m) => (m.length > 160 ? '[代码块已省略]' : m))
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!clean) return '';
    if (clean.length <= maxLen) return clean;
    if (!keepTail || maxLen < 120) return `${clean.slice(0, maxLen).trimEnd()}…`;
    const headLen = Math.floor(maxLen * 0.44);
    const tailLen = maxLen - headLen - 4;
    return `${clean.slice(0, headLen).trimEnd()}\n…\n${clean.slice(-tailLen).trimStart()}`;
  }

  function isCompletedToolExecution(tool) {
    if (!tool || typeof tool !== 'object') return false;
    if (tool.isError || tool.error) return false;
    const st = String(tool.state || tool.status || '').trim().toUpperCase();
    if (!st) return true;
    return !/^(CANCELLED|CANCELED|ERROR|FAILED|REJECTED|DENIED|ACTIVE|RUNNING|PENDING)$/.test(st);
  }

  AG.buildConversationHandoffSummary = function buildConversationHandoffSummary(conv) {
    if (!conv || !Array.isArray(conv.messages) || conv.messages.length === 0) return '';
    const MAX_SUMMARY_CHARS = 3800;
    const cwd = String(conv.cwd || '').trim();
    const cwdNorm = cwd.replace(/[\\/]+$/, '');
    const cwdLower = cwdNorm.toLowerCase();
    const relPath = (fp) => {
      const s = String(fp || '').trim();
      if (!s) return '';
      if (cwdLower && s.toLowerCase().startsWith(cwdLower)) {
        const rest = s.slice(cwdNorm.length).replace(/^[\\/]+/, '');
        if (rest) return rest;
      }
      return s;
    };

    const userTurns = conv.messages.filter((m) => m && m.role === 'user').length;
    const bgLines = [
      '## 交接背景',
      `- 原对话：${conv.title || '未命名对话'}（共 ${userTurns} 轮）`
    ];
    if (cwd) bgLines.push(`- 工作区：${cwd}`);
    if (Array.isArray(conv.addDirs) && conv.addDirs.length > 0) {
      bgLines.push(`- 附加目录：${conv.addDirs.join('；')}`);
    }
    const bgSection = bgLines.join('\n');

    // Extract latest completed update_steps checklist & completed write/edit touched files
    let latestSteps = null;
    const touchedMap = new Map();
    for (const m of conv.messages) {
      if (!m || m.role !== 'assistant') continue;
      const blocks = AG.ensureMessageBlocks(m);
      for (const b of blocks) {
        if (b.type !== 'tool' || !b.tool) continue;
        if (!isCompletedToolExecution(b.tool)) continue;
        const tName = String(b.tool.name || '');
        if (/update_steps/i.test(tName)) {
          const steps = b.tool.parameters?.steps;
          if (Array.isArray(steps) && steps.length > 0) latestSteps = steps;
          continue;
        }
        if (/write|edit|replace|patch|notebook_edit/i.test(tName)) {
          const fp = AG.extractToolFilePath(b.tool);
          if (!fp) continue;
          const prev = touchedMap.get(fp);
          touchedMap.set(fp, { path: fp, count: (prev?.count || 0) + 1 });
        }
      }
    }

    const formatStepLine = (s) => {
      const st = String(s?.status || '').toLowerCase();
      const mark = st === 'done' ? 'x' : st === 'in_progress' ? '~' : st === 'failed' ? '!' : ' ';
      const rawTitle = String(s?.title || '').replace(/\s+/g, ' ').trim();
      if (!rawTitle) return '';
      const title = rawTitle.length > 140 ? `${rawTitle.slice(0, 139)}…` : rawTitle;
      return `- [${mark}] ${title}`;
    };
    // Filter from the full checklist first so unfinished items past index 12 are never dropped
    const normalizedSteps = Array.isArray(latestSteps)
      ? latestSteps
          .map((s) => ({
            status: String(s?.status || '').toLowerCase(),
            line: formatStepLine(s)
          }))
          .filter((s) => s.line)
      : [];
    const unfinishedStepLines = normalizedSteps.filter((s) => s.status !== 'done').map((s) => s.line);
    const doneStepsCount = normalizedSteps.filter((s) => s.status === 'done').length;

    const touched = Array.from(touchedMap.values()).reverse().slice(0, 16);

    // Collect up to last 5 non-empty turns
    const rawTurns = [];
    for (const m of conv.messages) {
      if (!m) continue;
      if (m.role === 'user') {
        rawTurns.push({ userRaw: getUserCleanPrompt(m) || m.text || '', assistantRaw: '' });
      } else if (m.role === 'assistant') {
        const aRaw = AG.getAssistantPlainMarkdown(m) || (m.error ? `[错误] ${m.error}` : '');
        if (rawTurns.length === 0) rawTurns.push({ userRaw: '', assistantRaw: aRaw });
        else if (aRaw) rawTurns[rawTurns.length - 1].assistantRaw = aRaw;
      }
    }
    const recentRawTurns = rawTurns.filter((t) => (t.userRaw || '').trim() || (t.assistantRaw || '').trim()).slice(-5);
    const recentTurns = recentRawTurns.map((t, i) => {
      const isLatest = i === recentRawTurns.length - 1;
      return {
        user: compactSummarySnippet(t.userRaw, isLatest ? 300 : 210, false),
        assistant: compactSummarySnippet(t.assistantRaw, isLatest ? 620 : 360, true)
      };
    });

    const formatTurnBlock = (t, num) => {
      const parts = [`${num}. **用户**：${t.user || '（附件/指令）'}`];
      if (t.assistant) parts.push(`   **结论**：${t.assistant.replace(/\n/g, '\n   ')}`);
      return parts.join('\n');
    };

    // Priority 1: Reserve fixed floor for the latest turn so huge unfinished checklists never push it out or exceed MAX_SUMMARY_CHARS
    let remaining = Math.max(0, MAX_SUMMARY_CHARS - bgSection.length);
    const baseStepsHeader = '## 当前步骤进度';
    const turnsHeaderReserve = 2 + '## 近期对话要点（最近 5 轮）'.length + 1;
    const latestTurnIdealLen = recentTurns.length > 0
      ? turnsHeaderReserve + formatTurnBlock(recentTurns[recentTurns.length - 1], 1).length
      : 0;
    const latestTurnFloor = recentTurns.length > 0
      ? Math.min(latestTurnIdealLen, Math.max(220, Math.min(1000, Math.floor(remaining * 0.45))))
      : 0;

    // Priority 1a: Fit unfinished steps strictly within (remaining - latestTurnFloor)
    const chosenUnfinishedLines = [];
    let reservedStepsLen = 0;
    let allUnfinishedIncluded = unfinishedStepLines.length === 0;
    if (unfinishedStepLines.length > 0) {
      const stepsBudget = Math.max(0, remaining - latestTurnFloor);
      const headerCost = 2 + baseStepsHeader.length;
      if (stepsBudget > headerCost + 16) {
        let usedLen = headerCost;
        for (let i = 0; i < unfinishedStepLines.length; i++) {
          const line = unfinishedStepLines[i];
          const moreAfter = unfinishedStepLines.length - i - 1;
          const tailNote = moreAfter > 0 ? `- …等其余 ${moreAfter} 项未完成步骤` : '';
          const tailReserve = tailNote ? 1 + tailNote.length : 0;
          if (usedLen + 1 + line.length + tailReserve <= stepsBudget) {
            chosenUnfinishedLines.push(line);
            usedLen += 1 + line.length;
          } else {
            const omitted = unfinishedStepLines.length - chosenUnfinishedLines.length;
            const omittedLine = `- …等其余 ${omitted} 项未完成步骤`;
            if (omitted > 0 && usedLen + 1 + omittedLine.length <= stepsBudget) {
              chosenUnfinishedLines.push(omittedLine);
              usedLen += 1 + omittedLine.length;
            }
            break;
          }
        }
        if (chosenUnfinishedLines.length > 0) {
          reservedStepsLen = usedLen;
          remaining -= reservedStepsLen;
        }
        allUnfinishedIncluded = chosenUnfinishedLines.length === unfinishedStepLines.length &&
          chosenUnfinishedLines.every((l, idx) => l === unfinishedStepLines[idx]);
      }
    }

    // Priority 1b: Fit latest turn conclusion strictly within remaining budget
    const chosenTurns = [];
    if (recentTurns.length > 0) {
      const latestTurn = recentTurns[recentTurns.length - 1];
      let latestText = formatTurnBlock(latestTurn, 1);
      const maxLatestBody = Math.max(0, remaining - turnsHeaderReserve);
      if (latestText.length > maxLatestBody && maxLatestBody > 40) {
        const avail = Math.max(40, maxLatestBody - 28);
        const uBudget = Math.min(180, Math.floor(avail * 0.34));
        const aBudget = Math.max(24, avail - uBudget);
        latestTurn.user = compactSummarySnippet(recentRawTurns[recentRawTurns.length - 1].userRaw, uBudget, false);
        latestTurn.assistant = compactSummarySnippet(recentRawTurns[recentRawTurns.length - 1].assistantRaw, aBudget, true);
        latestText = formatTurnBlock(latestTurn, 1);
        if (latestText.length > maxLatestBody && latestTurn.assistant) {
          const over = latestText.length - maxLatestBody + 2;
          latestTurn.assistant = compactSummarySnippet(latestTurn.assistant, Math.max(20, latestTurn.assistant.length - over), true);
          latestText = formatTurnBlock(latestTurn, 1);
        }
      }
      if (turnsHeaderReserve + latestText.length <= remaining) {
        chosenTurns.push(latestTurn);
        remaining -= turnsHeaderReserve + latestText.length;

        // Priority 2: Add older turns from newest to oldest while budget allows
        for (let i = recentTurns.length - 2; i >= 0; i--) {
          const candidateLen = 1 + formatTurnBlock(recentTurns[i], i + 1).length;
          if (candidateLen <= remaining) {
            chosenTurns.unshift(recentTurns[i]);
            remaining -= candidateLen;
          } else {
            break;
          }
        }
      }
    }

    // Priority 3: Fill touched files with remaining budget
    const chosenFileLines = [];
    if (touched.length > 0) {
      const filesHeader = '## 涉及改动文件';
      const headerCost = 2 + filesHeader.length;
      if (remaining > headerCost + 16) {
        let usedFilesLen = headerCost;
        for (let i = 0; i < touched.length; i++) {
          const f = touched[i];
          const suffix = f.count > 1 ? ` (${f.count}次)` : '';
          const line = `- ${relPath(f.path)}${suffix}`;
          const moreAfter = touched.length - i - 1;
          const tailNote = moreAfter > 0 ? `- …等其余 ${moreAfter} 个文件` : '';
          const tailNoteCost = tailNote ? 1 + tailNote.length : 0;
          if (usedFilesLen + 1 + line.length + tailNoteCost <= remaining) {
            chosenFileLines.push(line);
            usedFilesLen += 1 + line.length;
          } else {
            const omitted = touched.length - chosenFileLines.length;
            const omittedLine = `- …等其余 ${omitted} 个文件`;
            if (chosenFileLines.length > 0 && omitted > 0 && usedFilesLen + 1 + omittedLine.length <= remaining) {
              chosenFileLines.push(omittedLine);
              usedFilesLen += 1 + omittedLine.length;
            }
            break;
          }
        }
        if (chosenFileLines.length > 0) {
          remaining -= usedFilesLen;
        }
      }
    }

    // Priority 4: Fill completed steps if space remains, else show compact done count
    let stepsSection = '';
    if (normalizedSteps.length > 0) {
      const fullStepLines = normalizedSteps.slice(0, 12).map((s) => s.line);
      const canShowFullChecklist = allUnfinishedIncluded && normalizedSteps.length <= 12;
      const fullStepsLen = canShowFullChecklist
        ? 2 + baseStepsHeader.length + 1 + fullStepLines.join('\n').length
        : Infinity;
      const extraCostForFull = fullStepsLen - reservedStepsLen;
      if (canShowFullChecklist && extraCostForFull <= remaining) {
        stepsSection = `${baseStepsHeader}\n${fullStepLines.join('\n')}`;
        remaining -= Math.max(0, extraCostForFull);
      } else {
        const compactStepLines = [];
        if (doneStepsCount > 0) {
          const doneSummaryLine = `- [x] 已完成 ${doneStepsCount} 项步骤`;
          const extraCost = reservedStepsLen > 0
            ? 1 + doneSummaryLine.length
            : 2 + baseStepsHeader.length + 1 + doneSummaryLine.length;
          if (extraCost <= remaining) {
            compactStepLines.push(doneSummaryLine);
            remaining -= extraCost;
          }
        }
        compactStepLines.push(...chosenUnfinishedLines);
        if (compactStepLines.length > 0) {
          stepsSection = `${baseStepsHeader}\n${compactStepLines.join('\n')}`;
        }
      }
    }

    const filesSection = chosenFileLines.length > 0
      ? `## 涉及改动文件\n${chosenFileLines.join('\n')}`
      : '';
    const turnsSection = chosenTurns.length > 0
      ? `## 近期对话要点（最近 ${chosenTurns.length} 轮）\n${chosenTurns.map((t, idx) => formatTurnBlock(t, idx + 1)).join('\n')}`
      : '';

    return [bgSection, stepsSection, filesSection, turnsSection].filter(Boolean).join('\n\n').trim();
  };

  AG.createHandoffChat = async function createHandoffChat(summaryText, srcConv) {
    const src = srcConv || AG.state.activeConv;
    const summary = String(summaryText || '').trim();
    if (!summary) {
      AG.showToast('摘要内容不能为空', 'error');
      return;
    }
    saveCurrentScrollPosition();
    AG.saveCurrentDraft();
    AG.closeFindBar();
    AG.closeChatOutline?.();
    AG.cancelPinScrollToBottom?.();

    const baseTitle = String(src?.title || '新对话')
      .replace(/\s*(?:·\s*续|\(分支.*\))+$/g, '')
      .trim() || '新对话';
    const nextOrch = Boolean(src?.orchestrationMode);
    const nextConv = {
      id: AG.uid(),
      conversationId: null,
      title: `${baseTitle} · 续`,
      source: 'desktop',
      model: src?.model || AG.state.settings.model || AG.state.models[0]?.id || '',
      mode: src?.mode ?? AG.state.settings.mode ?? '',
      effort: src?.effort ?? AG.state.settings.effort ?? '',
      cwd: src?.cwd || AG.state.settings.cwd,
      addDirs: Array.isArray(src?.addDirs) ? src.addDirs.slice() : [],
      orchestrationMode: nextOrch,
      pinned: false,
      handoffFrom: { id: src?.id || '', title: src?.title || baseTitle },
      forkContextSeed: summary,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: []
    };

    await AG.api.saveConversation(prepareConvForSave(nextConv));
    saveLastActiveConvId(nextConv.id);
    await AG.refreshConversationList();
    await AG.openConversation(nextConv.id);
    AG.els.promptInput.focus();
    AG.showToast('已携带交接摘要开启新对话，直接输入即可继续');
  };

  let handoffModalState = { mode: 'create', srcConv: null };

  function ensureHandoffModalEl() {
    let modal = document.getElementById('handoff-modal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'handoff-modal';
    modal.className = 'modal-backdrop';
    modal.style.display = 'none';
    modal.innerHTML = `
      <div class="modal-card modal-card-handoff" role="dialog" aria-modal="true" aria-labelledby="handoff-modal-title">
        <div class="modal-header">
          <div>
            <h2 id="handoff-modal-title">带摘要开新对话（交接续聊）</h2>
            <span class="preview-subtitle" id="handoff-modal-subtitle">提炼核心上下文，以低 Token 占用无缝续聊</span>
          </div>
          <button type="button" class="icon-btn" id="btn-close-handoff-modal" title="关闭">✕</button>
        </div>
        <div class="modal-body">
          <div class="handoff-modal-hint">以下摘要将在新对话发送<strong>第一条消息时</strong>自动附带给模型，你可以自由删改或补充待办事项：</div>
          <textarea id="handoff-summary-input" class="handoff-modal-textarea" rows="14" spellcheck="false" placeholder="输入要交接给新对话的背景摘要..."></textarea>
          <div class="handoff-meta-row">
            <span id="handoff-summary-stats">0 字符 · ≈ 0 tokens</span>
            <span class="handoff-meta-tip">保留当前工作区、附加目录与模型配置</span>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn-secondary" id="btn-copy-handoff-summary">复制摘要</button>
          <button type="button" class="btn-secondary" id="btn-cancel-handoff-modal">取消</button>
          <button type="button" class="btn-primary" id="btn-confirm-handoff-modal">✨ 开启交接新对话</button>
        </div>
      </div>`;
    document.body.appendChild(modal);

    const textarea = modal.querySelector('#handoff-summary-input');
    const statsEl = modal.querySelector('#handoff-summary-stats');
    const syncStats = () => {
      const val = textarea.value || '';
      const toks = typeof AG.estimateDraftTokens === 'function' ? AG.estimateDraftTokens(val) : Math.ceil(val.length * 0.45);
      statsEl.textContent = `${val.length.toLocaleString()} 字符 · ≈ ${toks.toLocaleString()} tokens`;
    };
    textarea.addEventListener('input', syncStats);
    modal._syncStats = syncStats;

    modal.addEventListener('click', (e) => {
      if (e.target === modal) AG.closeHandoffModal();
    });
    modal.querySelector('#btn-close-handoff-modal').addEventListener('click', () => AG.closeHandoffModal());
    modal.querySelector('#btn-cancel-handoff-modal').addEventListener('click', () => AG.closeHandoffModal());
    modal.querySelector('#btn-copy-handoff-summary').addEventListener('click', () => {
      const text = textarea.value.trim();
      if (!text) return;
      navigator.clipboard.writeText(text);
      AG.showToast('已复制交接摘要');
    });
    modal.querySelector('#btn-confirm-handoff-modal').addEventListener('click', async () => {
      const text = textarea.value.trim();
      if (handoffModalState.mode === 'edit-seed') {
        const cur = AG.state.activeConv;
        if (cur && !cur.conversationId) {
          if (text) {
            cur.forkContextSeed = text;
            await persistConversation(cur);
            await AG.refreshConversationList();
          } else {
            delete cur.forkContextSeed;
            delete cur.handoffFrom;
            if (cur.title && /\s*·\s*续$/.test(cur.title)) cur.title = '新对话';
            if (!Array.isArray(cur.messages) || cur.messages.length === 0) {
              if (loadLastActiveConvId() === cur.id) saveLastActiveConvId('');
              try {
                await AG.api.deleteConversation(cur.id);
              } catch {}
              await AG.refreshConversationList();
            } else {
              await persistConversation(cur);
              await AG.refreshConversationList();
            }
          }
          AG.updateContextMeter();
          await AG.renderAllMessages(false);
          AG.showToast(text ? '已保存交接摘要' : '已移除交接摘要');
        }
        AG.closeHandoffModal();
        return;
      }
      if (!text) {
        AG.showToast('摘要内容不能为空', 'error');
        textarea.focus();
        return;
      }
      const srcConv = handoffModalState.srcConv;
      AG.closeHandoffModal();
      await AG.createHandoffChat(text, srcConv);
    });
    return modal;
  }

  AG.openHandoffModal = function openHandoffModal(opts = {}) {
    AG.closeAllPopovers();
    const mode = opts.mode === 'edit-seed' ? 'edit-seed' : 'create';
    const conv = opts.conv || AG.state.activeConv;
    if (mode === 'create') {
      if (!conv || !Array.isArray(conv.messages) || conv.messages.length === 0) {
        AG.showToast('当前对话暂无可提炼的内容', 'error');
        return;
      }
    } else if (!conv || conv.conversationId) {
      return;
    }

    handoffModalState = { mode, srcConv: conv };
    const modal = ensureHandoffModalEl();
    const titleEl = modal.querySelector('#handoff-modal-title');
    const subEl = modal.querySelector('#handoff-modal-subtitle');
    const confirmBtn = modal.querySelector('#btn-confirm-handoff-modal');
    const textarea = modal.querySelector('#handoff-summary-input');

    if (mode === 'edit-seed') {
      titleEl.textContent = '查看 / 编辑交接摘要';
      subEl.textContent = `来源：${conv.handoffFrom?.title || conv.forkedFrom?.title || '先前对话'}`;
      confirmBtn.textContent = '保存摘要';
      textarea.value = conv.forkContextSeed || '';
    } else {
      titleEl.textContent = '带摘要开新对话（交接续聊）';
      subEl.textContent = `原对话：${conv.title || '新对话'} · 共 ${conv.messages.length} 条消息`;
      confirmBtn.textContent = '✨ 开启交接新对话';
      textarea.value = AG.buildConversationHandoffSummary(conv);
    }
    modal._syncStats?.();
    modal.style.display = 'flex';
    AG.onModalOpened(modal);
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  };

  AG.closeHandoffModal = function closeHandoffModal() {
    const modal = document.getElementById('handoff-modal');
    if (!modal || modal.style.display === 'none') return;
    modal.style.display = 'none';
    AG.onModalClosed(modal);
  };

  function recomputeStepUsage(msg) {
    if (!msg._stepUsage) return;
    const sum = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, thinking_tokens: 0 };
    let hasAny = false;
    for (const u of Object.values(msg._stepUsage)) {
      if (!u) continue;
      hasAny = true;
      sum.input_tokens += u.input_tokens || 0;
      sum.output_tokens += u.output_tokens || 0;
      sum.cache_read_tokens += u.cache_read_tokens || 0;
      sum.thinking_tokens += u.thinking_tokens || 0;
    }
    if (hasAny) msg.usage = sum;
  }

  function handleChatEvent(payload) {
    const { runId, type, event, text, result } = payload;
    const convId = AG.state.runIdToConvId.get(runId);
    if (!convId) return;
    const runCtx = AG.state.activeRuns.get(convId);
    if (!runCtx) return;

    const { conv, msg } = runCtx;
    const blocks = AG.ensureMessageBlocks(msg);

    if (type === 'agy' && event) {
      if (event.event === 'init') {
        if (event.conversation_id) {
          conv.conversationId = event.conversation_id;
          delete conv.forkContextSeed;
        }
        if (event.init?.model) {
          msg.model = event.init.model;
        }
        if (event.init?.cwd && !conv.cwd) {
          conv.cwd = event.init.cwd;
        }
        msg.statusText = '模型思考中...';
        scheduleIncrementalPatch(runCtx);
      } else if (event.event === 'step_update' && event.step_update) {
        const su = event.step_update;
        if (su.conversation_id && !conv.conversationId) {
          conv.conversationId = su.conversation_id;
          delete conv.forkContextSeed;
        }

        if (su.step_type === 'checkpoint') {
          let cpBlock = blocks.find((b) => b.type === 'checkpoint' && b.stepIndex === su.step_index);
          if (!cpBlock) {
            cpBlock = { type: 'checkpoint', stepIndex: su.step_index, text: '上下文已压缩并生成摘要检查点' };
            blocks.push(cpBlock);
          }
          if (su.usage) {
            msg._stepUsage = msg._stepUsage || {};
            msg._stepUsage[su.step_index ?? 'cp'] = su.usage;
            recomputeStepUsage(msg);
          }
          // Context drops to compacted summary + system base immediately
          msg.contextTokens = Math.max(8000, (su.usage?.output_tokens || 0) + 9000);
          msg.contextCompacted = true;
          msg.statusText = su.state === 'DONE' ? '上下文压缩完成' : '正在压缩上下文...';
          scheduleIncrementalPatch(runCtx);
        } else if (su.step_type === 'thinking' || su.thinking_delta) {
          let thinkBlock = blocks.find((b) => b.type === 'thinking' && b.stepIndex === su.step_index);
          if (!thinkBlock) {
            thinkBlock = { type: 'thinking', stepIndex: su.step_index, text: '' };
            blocks.push(thinkBlock);
          }
          if (su.thinking_delta) thinkBlock.text += su.thinking_delta;
          else if (su.text_delta) thinkBlock.text += su.text_delta;
          msg.statusText = '深度思考中...';
          scheduleIncrementalPatch(runCtx);
        } else if (su.step_type === 'agent_response') {
          if (su.text_delta) {
            let textBlock = blocks.find((b) => b.type === 'text' && b.stepIndex === su.step_index);
            if (!textBlock) {
              textBlock = { type: 'text', stepIndex: su.step_index, text: '' };
              blocks.push(textBlock);
            }
            textBlock.text += su.text_delta;
            msg.statusText = '正在输出...';
          } else if (su.state === 'ACTIVE') {
            msg.statusText = '模型思考中...';
          }
          if (su.usage) {
            msg._stepUsage = msg._stepUsage || {};
            msg._stepUsage[su.step_index ?? 'step'] = su.usage;
            recomputeStepUsage(msg);
            const stepCtx = (su.usage.input_tokens || 0) + (su.usage.cache_read_tokens || 0) + (su.usage.output_tokens || 0);
            if (stepCtx > 0) {
              msg.contextTokens = stepCtx;
              msg.contextCompacted = false;
            }
          }
          if (su.duration_seconds) {
            msg.duration = (Date.now() - runCtx.startedAt) / 1000;
          }
          scheduleIncrementalPatch(runCtx);
        } else if (su.step_type === 'tool') {
          const stepIdx = su.step_index;
          const clipOut = (raw) => {
            if (typeof raw !== 'string') return '';
            return raw.length > 24000 ? `${raw.slice(0, 24000)}\n…（输出过长，已截断预览）` : raw;
          };
          let tool = msg.tools.find((t) => t.stepIndex === stepIdx);
          if (!tool) {
            tool = {
              stepIndex: stepIdx,
              name: su.tool_name || su.tool_info?.name || 'tool',
              state: su.state || 'ACTIVE',
              parameters: su.tool_info?.parameters || null,
              output: clipOut(su.tool_info?.output || ''),
              duration: su.duration_seconds || null,
              startedAt: Date.now(),
              _rev: 1
            };
            msg.tools.push(tool);
            blocks.push({ type: 'tool', stepIndex: stepIdx, tool });
          } else {
            tool.state = su.state || tool.state;
            if (su.tool_info?.parameters) tool.parameters = su.tool_info.parameters;
            if (su.tool_info?.output) tool.output = clipOut(su.tool_info.output);
            if (su.duration_seconds) tool.duration = su.duration_seconds;
            tool._rev = (tool._rev || 0) + 1;
          }
          const latestStepsInfo = typeof AG.getLatestMessageSteps === 'function' ? AG.getLatestMessageSteps(msg) : null;
          const stepStatusTxt = latestStepsInfo ? AG.formatActiveStepStatusText(latestStepsInfo.steps) : '';
          if (stepStatusTxt) {
            msg.statusText = stepStatusTxt;
          } else if (su.state === 'ACTIVE') {
            const cat = AG.getToolCategory ? AG.getToolCategory(tool.name) : null;
            msg.statusText = cat && cat.label && cat.label !== '工具' ? `正在执行${cat.label}操作…` : `正在执行 ${tool.name}...`;
          } else {
            msg.statusText = '整理结果中…';
          }
          scheduleIncrementalPatch(runCtx);
          if (/swarm|invoke_subagent|run_workflow/i.test(tool.name || '') && AG.state.activeConv?.id === convId) {
            scheduleStreamOrchRefresh();
          }
        }
      } else if (event.event === 'result' && event.result) {
        const r = event.result;
        if (r.conversation_id) conv.conversationId = r.conversation_id;
        if (r.response && !AG.getAssistantPlainMarkdown(msg)) {
          blocks.push({ type: 'text', stepIndex: 'result', text: r.response });
          msg.text = r.response;
        }
        // NOTE: In agy -r <id>, result.usage and result.duration_seconds are conversation-wide cumulative (num_turns > 1).
        // Only fall back to r.usage when no per-step usage was recorded AND this is the first turn!
        const hasStepUsage = msg._stepUsage && Object.keys(msg._stepUsage).length > 0;
        const isFirstTurn = !r.num_turns || r.num_turns <= 1;
        if (r.usage && !hasStepUsage && isFirstTurn) {
          msg.usage = r.usage;
        }
        if (r.usage && !msg.contextTokens && !msg.contextCompacted && isFirstTurn) {
          const resCtx = (r.usage.input_tokens || 0) + (r.usage.cache_read_tokens || 0) + (r.usage.output_tokens || 0);
          if (resCtx > 0) msg.contextTokens = resCtx;
        }
        // Always prefer wall-clock duration of THIS turn over cumulative conversation duration
        const wallDur = (Date.now() - runCtx.startedAt) / 1000;
        msg.duration = wallDur > 0.05 ? wallDur : (isFirstTurn && r.duration_seconds ? r.duration_seconds : wallDur);
        if (r.status === 'ERROR' && r.error) {
          msg.error = r.error;
        }
        scheduleIncrementalPatch(runCtx);
      }
    } else if (type === 'raw' && text) {
      if (!AG.getAssistantPlainMarkdown(msg)) {
        msg.statusText = text.slice(0, 80);
        scheduleIncrementalPatch(runCtx);
      }
    } else if (type === 'auth-prompt' && payload?.info) {
      const info = payload.info;
      msg.authError = true;
      if (info.isValidationRequired || info.validationUrl) {
        msg.authReason = 'validation_required';
      }
      if (info.validationUrl) {
        msg.authValidationUrl = info.validationUrl;
      }
      msg.statusText = '检测到账号登录已失效，已阻止自动弹网页，等待确认…';
      if (payload.state && payload.state.ok) {
        AG.state.accountsState = payload.state;
        AG.renderAccountCard?.();
      }
      scheduleIncrementalPatch(runCtx);
      if (!runCtx._authPromptShown && typeof AG.promptReconnectConfirm === 'function') {
        runCtx._authPromptShown = true;
        AG.promptReconnectConfirm({
          error: info.excerpt || '当前账号认证已失效，需要重新登录或切换账号',
          reason: info.isValidationRequired || info.validationUrl ? 'validation_required' : 'expired',
          validationUrl: info.validationUrl || ''
        });
      }
    } else if (type === 'stderr' && text) {
      const clean = text.trim();
      if (clean && !clean.startsWith('Fetching ')) {
        msg._stderr = (msg._stderr || '') + text;
      }
    } else if (type === 'done') {
      clearRunScheduling(runCtx);
      AG.state.activeRuns.delete(convId);
      AG.state.runIdToConvId.delete(runId);
      syncLiveTicker();
      AG.syncOrchestrationPolling();

      msg.streaming = false;
      msg.statusText = '';
      msg.text = AG.getAssistantPlainMarkdown(msg);
      if (!msg.duration) {
        msg.duration = (Date.now() - runCtx.startedAt) / 1000;
      }
      delete msg._stepUsage;
      delete msg._lastHeaderSig;

      if (result?.cancelled) {
        for (const t of msg.tools || []) {
          if (t.state === 'ACTIVE') t.state = 'CANCELLED';
        }
        const cancelNote = '*（已手动停止生成）*';
        blocks.push({ type: 'text', stepIndex: 'cancel', text: cancelNote });
        msg.text = AG.getAssistantPlainMarkdown(msg);
      } else if (!result?.ok && result?.error && !msg.error) {
        msg.error = result.error;
      } else if (!AG.getAssistantPlainMarkdown(msg) && !msg.error && !msg.contextCompacted && msg._stderr) {
        msg.error = msg._stderr.trim();
      }
      if (msg.error && typeof AG.isAuthErrorText === 'function' && AG.isAuthErrorText(msg.error)) {
        msg.authError = true;
        AG.refreshAccountsState?.(true);
        if (!runCtx._authPromptShown && AG.state.activeConv?.id === convId && typeof AG.promptReconnectConfirm === 'function') {
          runCtx._authPromptShown = true;
          AG.promptReconnectConfirm({
            error: msg.error,
            reason: msg.authReason || '',
            validationUrl: msg.authValidationUrl || ''
          });
        }
      }

      const isViewingThis = AG.state.activeConv?.id === convId;
      if (isViewingThis) {
        AG.updateComposerControls();
        AG.patchAssistantMessage(conv, msg, true);
        AG.refreshWorkspaceGitBadge();
        if (AG.state.inspectorOpen) AG.refreshInspector(true);
      } else {
        AG.state.unreadConvIds.add(convId);
        AG.updateComposerControls();
        if (!result?.cancelled) {
          AG.showToast(`后台对话「${conv.title || '对话'}」已完成`);
        }
      }

      persistConversation(conv).then(() => {
        // Refresh quota in background after a completed turn (rate-limited to 15s cooldown)
        if (!result?.cancelled) AG.refreshQuota(false);
        if (AG.state.activeConv?.id === convId) {
          AG.refreshOrchestrationBadge();
          if (AG.state.inspectorOpen && AG.state.inspectorTab === 'orchestration') {
            AG.refreshInspector(true);
          }
        }

        // Auto-dispatch next queued follow-up message if not cancelled and no fatal error
        const queue = AG.state.messageQueues.get(convId);
        if (!result?.cancelled && !msg.error && Array.isArray(queue) && queue.length > 0) {
          const nextItem = queue.shift();
          if (queue.length === 0) AG.state.messageQueues.delete(convId);
          if (AG.state.activeConv?.id === convId) AG.renderQueueBanner();
          AG.renderConversationList();
          dispatchPromptForConv(conv, nextItem.text, nextItem.attachments || [], nextItem.options || {});
          return;
        }
        if (!result?.cancelled) {
          AG.api.notify(
            `Antigravity · ${conv.title || '任务完成'}`,
            msg.error ? `发生错误：${msg.error.slice(0, 80)}` : '回复已生成完毕，点击查看详情',
            conv.id
          );
        }
      });
    }
  }

  function bindEvents() {
    // Window controls
    AG.els.winMin.addEventListener('click', () => AG.api.minimizeWindow());
    AG.els.winMax.addEventListener('click', () => AG.api.maximizeWindow());
    AG.els.winClose.addEventListener('click', () => AG.api.closeWindow());
    AG.api.onWindowStateChange(({ maximized }) => applyWindowMaxState(maximized));

    AG.els.btnToggleSidebar.addEventListener('click', () => {
      const collapsed = AG.els.sidebar.classList.toggle('collapsed');
      AG.els.sidebarResizer.style.display = collapsed ? 'none' : 'block';
    });

    AG.els.btnToggleInspector.addEventListener('click', () => {
      AG.setInspectorOpen(!AG.state.inspectorOpen);
    });
    AG.els.btnCloseInspector.addEventListener('click', () => AG.setInspectorOpen(false));
    AG.els.btnRefreshInspector.addEventListener('click', () => AG.refreshInspector());
    AG.els.inspectorTabs.addEventListener('click', (e) => {
      const tab = e.target.closest('.inspector-tab');
      if (tab) AG.setInspectorTab(tab.dataset.tab);
    });
    let treeSearchTimer = null;
    async function sendOrchSteerInput(val, forceBoard = false) {
      const conv = AG.state.activeConv;
      const data = AG.state.orchestrationData;
      const isSwarm = Boolean(data?.active && data.mode === 'swarm');
      const members = Array.isArray(data?.members) ? data.members : [];
      const mentionMatch = val.match(/^@([a-z0-9][a-z0-9_-]{0,23})\s+([\s\S]+)$/i);
      const targetHandle = mentionMatch ? mentionMatch[1] : '';
      const targetIsWorker = Boolean(
        targetHandle &&
          targetHandle.toLowerCase() !== 'coordinator' &&
          (targetHandle.toLowerCase() === 'all' || members.some((m) => m.name.toLowerCase() === targetHandle.toLowerCase()))
      );

      if (isSwarm && (forceBoard || targetIsWorker)) {
        const res = await AG.api.steerOrchestration({
          conversationId: conv?.conversationId || '',
          convId: conv?.id || '',
          action: 'post',
          target: targetIsWorker ? targetHandle : '',
          message: mentionMatch && targetIsWorker ? mentionMatch[2].trim() : val
        });
        if (res?.ok && res.orchestration) {
          AG.state.orchestrationData = res.orchestration;
          AG.updateComposerControls();
          AG.refreshInspector(true);
          AG.showToast(targetIsWorker ? `已向 @${targetHandle} 发送协作板指令` : '已写入 Swarm 协作板');
        } else {
          AG.showToast(res?.error || '写入协作板失败', 'error');
        }
        return;
      }
      AG.sendPrompt(val, { skipOrchWrap: true });
    }

    AG.els.inspectorBody.addEventListener('click', async (e) => {
      if (e.target.closest('.git-file-chk')) {
        e.stopPropagation();
        return;
      }
      const filesSubTab = e.target.closest('[data-files-subtab]');
      if (filesSubTab) {
        AG.state.filesSubTab = filesSubTab.dataset.filesSubtab;
        AG.refreshInspector(false);
        return;
      }
      const treeMention = e.target.closest('[data-tree-mention]');
      if (treeMention) {
        e.stopPropagation();
        const rel = treeMention.dataset.treeMention;
        const cur = AG.els.promptInput.value;
        const insert = `@${rel} `;
        AG.els.promptInput.value = cur && !cur.endsWith(' ') && !cur.endsWith('\n') ? `${cur} ${insert}` : `${cur}${insert}`;
        AG.autoResizeTextarea();
        AG.els.promptInput.focus();
        AG.showToast(`已引用 @${rel}`);
        return;
      }
      const treeDirEl = e.target.closest('[data-tree-dir]');
      if (treeDirEl) {
        AG.state.filesTreeSearch = '';
        const searchEl = document.getElementById('insp-tree-search');
        if (searchEl) searchEl.value = '';
        await AG.loadWorkspaceTreeListing(treeDirEl.dataset.treeDir || '');
        return;
      }
      const csaFileChip = e.target.closest('[data-csa-preview-file]');
      if (csaFileChip) {
        e.stopPropagation();
        await AG.openTouchedFilePreview(csaFileChip.dataset.csaPreviewFile, csaFileChip.dataset.csaWorkspace || '');
        return;
      }
      const shellRunBtn = e.target.closest('[data-shell-run]');
      if (shellRunBtn) {
        await AG.runInspectorShell();
        return;
      }
      const shellPreset = e.target.closest('[data-shell-preset]');
      if (shellPreset) {
        await AG.runInspectorShell(shellPreset.dataset.shellPreset);
        return;
      }
      const shellClearHist = e.target.closest('[data-shell-clear-hist]');
      if (shellClearHist) {
        AG.saveShellHistory([]);
        AG.refreshInspector(true);
        return;
      }
      const shellCopy = e.target.closest('[data-shell-copy]');
      if (shellCopy && AG.state.shellResult) {
        const txt = [AG.state.shellResult.stdout, AG.state.shellResult.stderr].filter(Boolean).join('\n');
        navigator.clipboard.writeText(txt || '');
        AG.showToast('已复制终端输出');
        return;
      }
      const shellAskAi = e.target.closest('[data-shell-ask-ai]');
      if (shellAskAi && AG.state.shellResult) {
        const r = AG.state.shellResult;
        const out = [r.stdout, r.stderr ? `[stderr]\n${r.stderr}` : ''].filter(Boolean).join('\n').slice(0, 6000);
        AG.sendPrompt(
          `我在工作区终端执行了命令 \`${r.command}\`（退出码 ${r.exitCode}${r.timedOut ? '，超时' : ''}），输出如下，请帮我分析原因或给出处理建议：\n\n\`\`\`\n${out || '（无输出）'}\n\`\`\``,
          { skipOrchWrap: true, attachments: [] }
        );
        return;
      }
      const manageTpl = e.target.closest('#insp-manage-templates');
      if (manageTpl) {
        AG.openTemplatesModal();
        return;
      }
      const orchAction = e.target.closest('[data-orch-action]');
      if (orchAction) {
        const act = orchAction.dataset.orchAction;
        if (act === 'enable-swarm') {
          AG.state.orchestrationMode = true;
          if (AG.state.activeConv) AG.state.activeConv.orchestrationMode = true;
          AG.state.settings = await AG.api.saveSettings({ orchestrationMode: true });
          AG.updateComposerControls();
          AG.refreshInspector(true);
          AG.els.promptInput.focus();
          AG.showToast('已开启编排模式：输入目标后将自动触发 /swarm 多智能体协作');
        } else if (act === 'pick-orch-model') {
          AG.pickOrchestratorModel();
        } else if (act === 'pick-neon-main') {
          AG.pickNeonMainModel();
        } else if (act === 'preset-nh') {
          AG.applyNeonHydrogenPreset();
        } else if (act === 'apply-worker-model') {
          const wm = String(AG.state.settings.orchestrationWorkerModel || '').trim();
          if (wm) {
            AG.sendPrompt(
              `请将当前所有待命中的 Worker 模型切换为 ${wm}（调用 swarm model），后续新派发的 Worker 也请统一使用 ${wm}。`,
              { skipOrchWrap: true, attachments: [] }
            );
          }
        }
        return;
      }
      const stopCoordBtn = e.target.closest('[data-orch-stop-coord]');
      if (stopCoordBtn) {
        const conv = AG.state.activeConv;
        const runCtx = conv ? AG.state.activeRuns.get(conv.id) : null;
        if (runCtx) AG.api.stopRun(runCtx.runId);
        if (AG.state.orchestrationData?.mode === 'swarm') {
          await AG.api.steerOrchestration({
            conversationId: conv?.conversationId || '',
            convId: conv?.id || '',
            action: 'stop',
            target: 'coordinator'
          });
        }
        AG.showToast('已发送停止协调者请求');
        return;
      }
      const boardMentionBtn = e.target.closest('[data-board-mention]');
      if (boardMentionBtn) {
        const handle = boardMentionBtn.dataset.boardMention;
        const bf = AG.state.orchBoardFilter;
        bf.member = bf.member.toLowerCase() === handle.toLowerCase() ? '' : handle;
        bf.limit = 30;
        AG.refreshInspector(true);
        if (bf.member) {
          const card = Array.from(AG.els.inspectorBody.querySelectorAll('[data-orch-member-card]')).find(
            (el) => el.dataset.orchMemberCard.toLowerCase() === bf.member.toLowerCase()
          );
          if (card) {
            card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            card.classList.add('orch-card-flash');
            setTimeout(() => card.classList.remove('orch-card-flash'), 1200);
          }
        }
        return;
      }
      const boardDoneBtn = e.target.closest('[data-board-filter-done]');
      if (boardDoneBtn) {
        AG.state.orchBoardFilter.onlyDone = !AG.state.orchBoardFilter.onlyDone;
        AG.state.orchBoardFilter.limit = 30;
        AG.refreshInspector(true);
        return;
      }
      const boardLoadMore = e.target.closest('[data-board-load-more]');
      if (boardLoadMore) {
        AG.state.orchBoardFilter.limit = (AG.state.orchBoardFilter.limit || 30) + 30;
        AG.refreshInspector(true);
        return;
      }
      const orchMention = e.target.closest('[data-orch-mention]');
      if (orchMention) {
        e.stopPropagation();
        const name = orchMention.dataset.orchMention;
        const steerInp = document.getElementById('insp-orch-steer-input');
        const targetInp = steerInp || AG.els.promptInput;
        const cur = targetInp.value;
        const prefix = `@${name} `;
        const nextVal = cur.replace(/^@[a-z0-9_-]+\s+/i, '');
        targetInp.value = cur.startsWith(prefix) ? cur : `${prefix}${nextVal}`;
        if (targetInp === steerInp) {
          AG.state.orchSteerDraft = targetInp.value;
        } else {
          AG.autoResizeTextarea();
        }
        targetInp.focus();
        AG.showToast(`已填入 @${name} 指令前缀`);
        return;
      }
      const steerBtn = e.target.closest('[data-orch-steer-send], [data-orch-steer-board]');
      if (steerBtn) {
        const forceBoard = Boolean(steerBtn.dataset.orchSteerBoard);
        const input = document.getElementById('insp-orch-steer-input');
        const val = input ? input.value.trim() : '';
        if (!val) {
          AG.showToast('请输入要发送的编排指令', 'error');
          input?.focus();
          return;
        }
        if (input) input.value = '';
        AG.state.orchSteerDraft = '';
        await sendOrchSteerInput(val, forceBoard);
        return;
      }
      const workerEl = e.target.closest('[data-orch-worker-id]');
      if (workerEl) {
        AG.openWorkerTranscriptPreview(
          workerEl.dataset.orchWorkerId,
          workerEl.dataset.orchWorkerName,
          workerEl.dataset.orchWorkerRole
        );
        return;
      }
      const orchTpl = e.target.closest('[data-orch-template]');
      if (orchTpl) {
        AG.state.orchestrationMode = true;
        if (AG.state.activeConv) AG.state.activeConv.orchestrationMode = true;
        AG.state.settings = await AG.api.saveSettings({ orchestrationMode: true });
        AG.updateComposerControls();
        AG.els.promptInput.value = orchTpl.dataset.orchTemplate || '';
        AG.autoResizeTextarea();
        AG.els.promptInput.focus();
        AG.showToast('已开启编排模式并填入模板（发送即按双模型配置启动）');
        return;
      }
      const insertBtn = e.target.closest('[data-insert-cmd]');
      if (insertBtn) {
        AG.els.promptInput.value = insertBtn.dataset.insertCmd;
        AG.autoResizeTextarea();
        AG.els.promptInput.focus();
        AG.showToast('已插入到输入框');
        return;
      }
      const gitToggleAllBtn = e.target.closest('[data-git-toggle-all]');
      if (gitToggleAllBtn) {
        const gitFiles = AG.state.gitStatus?.files || [];
        const allChecked = gitFiles.length > 0 && gitFiles.every((f) => AG.state.gitSelectedFiles.has(f.relPath));
        if (allChecked) AG.state.gitSelectedFiles.clear();
        else gitFiles.forEach((f) => AG.state.gitSelectedFiles.add(f.relPath));
        AG.refreshInspector(true);
        return;
      }
      const gitPullBtn = e.target.closest('[data-git-pull]');
      if (gitPullBtn) {
        const cwd = AG.state.activeConv?.cwd || AG.state.settings.cwd;
        gitPullBtn.disabled = true;
        gitPullBtn.textContent = '拉取中…';
        AG.api.gitPull(cwd).then((res) => {
          if (res?.ok) AG.showToast(`Git 拉取成功：${(res.message || '已是最新').slice(0, 60)}`);
          else AG.showToast(res?.error || 'Git 拉取失败', 'error');
          AG.refreshInspector(true);
        });
        return;
      }
      const collectCheckedGitCommitFiles = () => {
        const gitFiles = AG.state.gitStatus?.files || [];
        const selectedFiles = [];
        for (const f of gitFiles) {
          if (!AG.state.gitSelectedFiles.has(f.relPath)) continue;
          if (f.oldRelPath) selectedFiles.push(f.oldRelPath);
          selectedFiles.push(f.relPath);
        }
        return { gitFiles, selectedFiles };
      };
      const gitCommitBtn = e.target.closest('[data-git-commit]');
      if (gitCommitBtn) {
        const inp = document.getElementById('insp-git-commit-msg');
        const msg = inp ? inp.value.trim() : '';
        if (!msg) {
          AG.showToast('请先输入提交说明', 'error');
          if (inp) inp.focus();
          return;
        }
        const { gitFiles, selectedFiles } = collectCheckedGitCommitFiles();
        if (gitFiles.length > 0 && selectedFiles.length === 0) {
          AG.showToast('请至少勾选一个要提交的文件', 'error');
          return;
        }
        const cwd = AG.state.activeConv?.cwd || AG.state.settings.cwd;
        gitCommitBtn.disabled = true;
        gitCommitBtn.textContent = '提交中…';
        // Always pass explicit checked files so unseen files (>120) or pre-staged unchecked files are never swept into the commit
        const filesArg = gitFiles.length > 0 ? selectedFiles : undefined;
        AG.api.gitCommit(cwd, msg, filesArg).then((res) => {
          if (res?.ok) {
            AG.showToast(`已提交 ${res.hash || ''}`);
            AG.state.gitCommitDraft = '';
            if (inp) inp.value = '';
          } else {
            AG.showToast(res?.error || '提交失败', 'error');
          }
          AG.refreshInspector(true);
        });
        return;
      }
      const gitAiCommitBtn = e.target.closest('[data-git-ai-commit]');
      if (gitAiCommitBtn) {
        if (AG.state.aiCommitRunId) {
          const runToCancel = AG.state.aiCommitRunId;
          gitAiCommitBtn.disabled = true;
          gitAiCommitBtn.textContent = '取消中…';
          AG.api.cancelGitCommitMessage?.(runToCancel);
          return;
        }
        if (gitAiCommitBtn.disabled) return;
        const { gitFiles, selectedFiles } = collectCheckedGitCommitFiles();
        if (gitFiles.length > 0 && selectedFiles.length === 0) {
          AG.showToast('请至少勾选一个要提交的文件', 'error');
          return;
        }
        const cwd = AG.state.activeConv?.cwd || AG.state.settings.cwd;
        const inp = document.getElementById('insp-git-commit-msg');
        const regularCommitBtn = AG.els.inspectorBody?.querySelector('[data-git-commit]');
        const runId = `gitmsg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        AG.state.aiCommitRunId = runId;
        if (regularCommitBtn) regularCommitBtn.disabled = true;
        gitAiCommitBtn.textContent = '取消生成';
        gitAiCommitBtn.title = '正在由 AI 生成提交说明，点击可立即取消';
        const model = AG.state.activeConv?.model || AG.state.settings.model || '';
        const filesArg = gitFiles.length > 0 ? selectedFiles : undefined;
        (async () => {
          try {
            const genRes = await AG.api.generateGitCommitMessage(cwd, selectedFiles, model, runId);
            if (AG.state.aiCommitRunId === runId) AG.state.aiCommitRunId = '';
            if (!genRes?.ok || !genRes.message) {
              AG.showToast(genRes?.error || 'AI 生成提交说明失败', genRes?.cancelled ? 'info' : 'error');
              return;
            }
            const generatedMsg = String(genRes.message).trim();
            AG.state.gitCommitDraft = generatedMsg;
            if (inp) inp.value = generatedMsg;
            gitAiCommitBtn.disabled = true;
            gitAiCommitBtn.textContent = '提交中…';
            const commitRes = await AG.api.gitCommit(cwd, generatedMsg, filesArg);
            if (commitRes?.ok) {
              AG.showToast(`已提交 ${commitRes.hash || ''}：${generatedMsg}`);
              AG.state.gitCommitDraft = '';
              if (inp) inp.value = '';
            } else {
              AG.showToast(commitRes?.error || '提交失败（已保留生成的说明）', 'error');
            }
          } catch (err) {
            AG.showToast(err?.message || 'AI 提交失败', 'error');
          } finally {
            if (AG.state.aiCommitRunId === runId) AG.state.aiCommitRunId = '';
            AG.refreshInspector(true);
          }
        })();
        return;
      }
      const gitDiscardBtn = e.target.closest('[data-insp-gitdiscard]');
      if (gitDiscardBtn) {
        e.stopPropagation();
        const rel = gitDiscardBtn.dataset.inspGitdiscard;
        const cwd = AG.state.activeConv?.cwd || AG.state.settings.cwd;
        AG.showConfirm({
          title: '确认放弃文件改动',
          message: `确定要还原「${rel}」的所有未提交修改吗？（未跟踪的新文件会被删除，此操作不可撤销）`,
          okText: '确认还原',
          danger: true
        }).then(async (ok) => {
          if (!ok) return;
          const res = await AG.api.gitDiscardFile(cwd, rel);
          if (res?.ok) AG.showToast(res.message || `已还原 ${rel}`);
          else AG.showToast(res?.error || '还原失败', 'error');
          AG.refreshInspector(true);
        });
        return;
      }
      const revealBtn = e.target.closest('[data-insp-reveal]');
      if (revealBtn) {
        e.stopPropagation();
        AG.api.showInFolder(revealBtn.dataset.inspReveal);
        return;
      }
      const diffRow = e.target.closest('[data-insp-gitdiff]');
      if (diffRow) {
        AG.openGitDiffPreview(diffRow.dataset.inspGitdiff, diffRow.dataset.inspFullpath);
        return;
      }
      const previewRow = e.target.closest('[data-insp-preview]');
      if (previewRow) {
        AG.openFilePreview(previewRow.dataset.inspPreview);
      }
    });

    AG.els.inspectorBody.addEventListener('input', (e) => {
      if (!e.target) return;
      if (e.target.id === 'insp-git-commit-msg') {
        AG.state.gitCommitDraft = e.target.value;
      } else if (e.target.id === 'insp-shell-cmd') {
        AG.state.shellCmd = e.target.value;
      } else if (e.target.id === 'insp-orch-steer-input') {
        AG.state.orchSteerDraft = e.target.value;
      } else if (e.target.id === 'insp-board-search') {
        AG.state.orchBoardFilter.query = e.target.value;
        AG.state.orchBoardFilter.limit = 30;
        AG.refreshInspector(true);
      } else if (e.target.id === 'insp-tree-search') {
        AG.state.filesTreeSearch = e.target.value;
        if (treeSearchTimer) clearTimeout(treeSearchTimer);
        treeSearchTimer = setTimeout(() => AG.loadWorkspaceTreeListing(), 180);
      }
    });

    AG.els.inspectorBody.addEventListener('change', (e) => {
      if (!e.target) return;
      if (e.target.id === 'insp-orch-worker-select') {
        AG.setOrchestrationWorkerModel(e.target.value);
      } else if (e.target.id === 'insp-board-member-filter') {
        AG.state.orchBoardFilter.member = e.target.value;
        AG.state.orchBoardFilter.limit = 30;
        AG.refreshInspector(true);
      } else if (e.target.classList.contains('git-file-chk') && e.target.dataset.gitSelect) {
        const rel = e.target.dataset.gitSelect;
        if (e.target.checked) AG.state.gitSelectedFiles.add(rel);
        else AG.state.gitSelectedFiles.delete(rel);
        const gitFiles = AG.state.gitStatus?.files || [];
        const selCnt = gitFiles.filter((f) => AG.state.gitSelectedFiles.has(f.relPath)).length;
        const commitBtn = AG.els.inspectorBody.querySelector('[data-git-commit]');
        if (commitBtn) {
          commitBtn.textContent = selCnt === gitFiles.length ? '提交' : `提交 (${selCnt})`;
        }
        const toggleBtn = AG.els.inspectorBody.querySelector('[data-git-toggle-all]');
        if (toggleBtn) {
          toggleBtn.textContent = gitFiles.length > 0 && selCnt === gitFiles.length ? '取消全选' : '全选';
        }
      }
    });

    AG.els.inspectorBody.addEventListener('keydown', async (e) => {
      if (e.target && e.target.id === 'insp-orch-steer-input' && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        const val = e.target.value.trim();
        if (val) {
          e.target.value = '';
          AG.state.orchSteerDraft = '';
          await sendOrchSteerInput(val, false);
        }
        return;
      }
      if (e.target && e.target.id === 'insp-shell-cmd' && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        await AG.runInspectorShell();
        return;
      }
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.insp-file-row[tabindex], .orch-member-card.clickable[tabindex], .orch-task-row.clickable[tabindex]')) {
        e.preventDefault();
        e.target.click();
      }
    });

    AG.els.btnShortcuts.addEventListener('click', AG.openShortcuts);
    AG.els.btnCloseShortcuts.addEventListener('click', AG.closeShortcuts);
    AG.els.btnOkShortcuts.addEventListener('click', AG.closeShortcuts);
    AG.els.shortcutsModal.addEventListener('click', (e) => {
      if (e.target === AG.els.shortcutsModal) AG.closeShortcuts();
    });

    // Mobile Remote Control Modal events
    AG.els.btnMobileRemote.addEventListener('click', AG.openMobileModal);
    AG.els.btnCloseMobile.addEventListener('click', AG.closeMobileModal);
    AG.els.btnDoneMobile.addEventListener('click', AG.closeMobileModal);
    AG.els.mobileModal.addEventListener('click', (e) => {
      if (e.target === AG.els.mobileModal) AG.closeMobileModal();
    });
    AG.els.mobEnabled.addEventListener('change', async () => {
      const st = await AG.api.updateMobileConfig({
        enabled: AG.els.mobEnabled.checked,
        preferredBaseUrl: AG.state.mobilePreferredBase
      });
      AG.renderMobileModal(st);
      AG.showToast(st?.running ? `手机遥控服务已启动 (:${st.port})` : '手机遥控服务已关闭');
    });
    AG.els.btnMobTunnel.addEventListener('click', async () => {
      const curState = AG.state.mobileStatus?.tunnel?.state;
      if (curState === 'running' || curState === 'reconnecting') {
        AG.state.mobilePreferredBase = '';
        const st = await AG.api.stopMobileTunnel();
        AG.renderMobileModal(st);
        AG.showToast(curState === 'reconnecting' ? '已停止公网隧道重连' : '已关闭公网隧道');
        return;
      }
      AG.els.btnMobTunnel.disabled = true;
      AG.els.btnMobTunnel.textContent = '连接中…';
      AG.els.mobTunnelPill.textContent = '正在建立…';
      AG.els.mobTunnelPill.className = 'mob-tunnel-pill warn';
      AG.state.mobilePreferredBase = '';
      const res = await AG.api.startMobileTunnel();
      if (res?.status) AG.renderMobileModal(res.status);
      if (res?.ok) {
        AG.showToast('公网隧道已开启！二维码已切换为公网 HTTPS 地址');
      } else {
        AG.showToast(res?.error || '开启公网隧道失败', 'error');
      }
    });
    AG.els.mobClientsList.addEventListener('click', async (e) => {
      if (e.target.closest('[data-clear-blocked]')) {
        const res = await AG.api.clearMobileBlockedIps();
        if (res?.status) AG.renderMobileModal(res.status);
        AG.showToast('已解除全部 IP 临时封禁');
        return;
      }
      const kickBtn = e.target.closest('[data-kick-client]');
      if (!kickBtn) return;
      const cid = kickBtn.dataset.kickClient;
      if (!cid) return;
      const res = await AG.api.kickMobileClient(cid);
      if (res?.status) AG.renderMobileModal(res.status);
      AG.showToast(res?.kicked ? '已断开该远程设备连接' : (res?.error || '设备已离线'));
    });

    // Inline Sub-Agents live activity card click handler
    AG.els.orchLiveWorkers.addEventListener('click', async (e) => {
      if (e.target.closest('[data-open-orch-panel]')) {
        e.stopPropagation();
        if (!AG.state.inspectorOpen) await AG.setInspectorOpen(true, false);
        await AG.setInspectorTab('orchestration');
        return;
      }
      if (e.target.closest('[data-toggle-inline-orch]')) {
        AG.state.inlineOrchCollapsed = !AG.state.inlineOrchCollapsed;
        AG.renderInlineOrchWorkers();
        return;
      }
      const workerEl = e.target.closest('[data-orch-worker-id]');
      if (workerEl && workerEl.dataset.orchWorkerId) {
        await AG.openWorkerTranscriptPreview(
          workerEl.dataset.orchWorkerId,
          workerEl.dataset.orchWorkerName || '',
          workerEl.dataset.orchWorkerRole || 'Worker'
        );
      }
    });

    // Preview Modal interactive actions (Worker refresh/tools/files, Diff Prev/Next & AI Review)
    AG.els.previewBody.addEventListener('click', async (e) => {
      const csaFile = e.target.closest('[data-csa-preview-file]');
      if (csaFile) {
        e.stopPropagation();
        await AG.openTouchedFilePreview(csaFile.dataset.csaPreviewFile, csaFile.dataset.csaWorkspace || '');
        return;
      }
      const wtToolPill = e.target.closest('[data-wt-tool-key]');
      if (wtToolPill) {
        AG.toggleWorkerModalTool(wtToolPill.dataset.wtToolKey);
        return;
      }
      const wtCopyTool = e.target.closest('[data-wt-copy-tool]');
      if (wtCopyTool) {
        AG.copyWorkerModalToolOutput(wtCopyTool.dataset.wtCopyTool);
        return;
      }
      const diffNavBtn = e.target.closest('[data-diff-nav]');
      if (diffNavBtn && AG.state.diffNavState) {
        const st = AG.state.diffNavState;
        const delta = diffNavBtn.dataset.diffNav === 'prev' ? -1 : 1;
        const nextIdx = st.currentIdx + delta;
        if (nextIdx >= 0 && nextIdx < st.files.length) {
          const targetFile = st.files[nextIdx];
          await AG.openGitDiffPreview(targetFile.relPath, targetFile.fullPath);
        }
        return;
      }
      const diffAiBtn = e.target.closest('[data-diff-ai-review]');
      if (diffAiBtn && AG.state.diffNavState) {
        const st = AG.state.diffNavState;
        const snippet = (st.diff || '').slice(0, 6000);
        AG.closePreviewModal();
        AG.sendPrompt(
          `请对文件 \`${st.relPath}\` 的当前 Git Diff 进行严谨的代码审查，重点指出潜在 Bug、边界情况和改进建议：\n\n\`\`\`diff\n${snippet || '（请使用 git diff 查看完整变更）'}\n\`\`\``,
          { skipOrchWrap: true, attachments: [] }
        );
        return;
      }
      const refBtn = e.target.closest('[data-wt-refresh-id]');
      if (refBtn && refBtn.dataset.wtRefreshId) {
        refBtn.disabled = true;
        refBtn.textContent = '刷新中…';
        await AG.openWorkerTranscriptPreview(
          refBtn.dataset.wtRefreshId,
          refBtn.dataset.wtRefreshName || '',
          refBtn.dataset.wtRefreshRole || 'Worker'
        );
      }
    });

    AG.els.mobQrTabs.addEventListener('click', (e) => {
      const tab = e.target.closest('.mob-qr-tab');
      if (!tab) return;
      AG.state.mobileQrTab = tab.dataset.qrTab;
      if (AG.state.mobileStatus) AG.renderMobileModal(AG.state.mobileStatus);
    });
    AG.els.mobAddrSelect.addEventListener('change', async () => {
      AG.state.mobilePreferredBase = AG.els.mobAddrSelect.value;
      const st = await AG.api.getMobileStatus(AG.state.mobilePreferredBase);
      AG.renderMobileModal(st);
    });
    AG.els.btnMobSaveCfg.addEventListener('click', async () => {
      const portNum = Number(AG.els.mobPort.value.trim());
      if (!Number.isInteger(portNum) || portNum < 1024 || portNum > 65535) {
        AG.showToast('端口需在 1024 ~ 65535 之间', 'error');
        return;
      }
      const pubUrl = AG.els.mobPublicUrl.value.trim();
      const tunnelToken = AG.els.mobTunnelToken ? AG.els.mobTunnelToken.value.trim() : '';
      const autoTunnel = AG.els.mobAutoTunnel ? Boolean(AG.els.mobAutoTunnel.checked) : false;
      AG.state.mobilePreferredBase = pubUrl || '';
      const st = await AG.api.updateMobileConfig({
        enabled: AG.els.mobEnabled.checked,
        port: portNum,
        publicUrl: pubUrl,
        tunnelToken,
        autoTunnel,
        preferredBaseUrl: AG.state.mobilePreferredBase
      });
      AG.renderMobileModal(st);
      AG.showToast(st?.error ? st.error : '手机遥控网络配置已应用', st?.error ? 'error' : 'info');
    });
    AG.els.btnMobCopyUrl.addEventListener('click', () => {
      if (AG.els.mobPairUrl.value) {
        navigator.clipboard.writeText(AG.els.mobPairUrl.value);
        AG.showToast('已复制手机配对链接');
      }
    });
    AG.els.btnMobCopyToken.addEventListener('click', () => {
      if (AG.els.mobTokenDisplay.value) {
        navigator.clipboard.writeText(AG.els.mobTokenDisplay.value);
        AG.showToast('已复制安全配对码');
      }
    });
    AG.els.btnMobResetToken.addEventListener('click', async () => {
      const ok = await AG.showConfirm({
        title: '重置安全配对码',
        message: '重置后所有已配对的手机需要重新扫码或输入新配对码才能连接，确定继续吗？',
        okText: '立即重置',
        danger: true
      });
      if (!ok) return;
      const st = await AG.api.resetMobileToken(AG.state.mobilePreferredBase);
      AG.renderMobileModal(st);
      AG.showToast('已生成新的安全配对码');
    });
    AG.els.btnMobRevealApk.addEventListener('click', () => {
      if (AG.state.mobileStatus?.apkPath) {
        AG.api.showInFolder(AG.state.mobileStatus.apkPath);
      }
    });

    AG.els.btnTheme.addEventListener('click', async () => {
      const next = AG.state.settings.theme === 'light' ? 'dark' : 'light';
      AG.state.settings = await AG.api.saveSettings({ theme: next });
      applyTheme(next);
    });

    // Workspace popover
    AG.els.btnWorkspace.addEventListener('click', (e) => {
      e.stopPropagation();
      AG.closeModelPicker();
      AG.toggleWorkspacePopover();
    });
    AG.els.wpPathApply.addEventListener('click', () => AG.switchWorkspace(AG.els.wpPathInput.value.trim()));
    AG.els.wpPathInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        AG.switchWorkspace(AG.els.wpPathInput.value.trim());
      } else if (e.key === 'Escape') {
        AG.closeWorkspacePopover();
      }
    });
    AG.els.wpOpenExplorer.addEventListener('click', () => {
      AG.api.openInExplorer(AG.state.activeConv?.cwd || AG.state.settings.cwd);
      AG.closeWorkspacePopover();
    });
    AG.els.wpOpenTerminal.addEventListener('click', () => {
      AG.api.openInTerminal(AG.state.activeConv?.cwd || AG.state.settings.cwd);
      AG.closeWorkspacePopover();
    });
    AG.els.wpBrowseDir.addEventListener('click', async () => {
      const picked = await AG.api.pickDirectory(AG.state.activeConv?.cwd || AG.state.settings.cwd);
      if (picked) await AG.switchWorkspace(picked);
    });
    AG.els.wpAddExtraDir.addEventListener('click', async () => {
      const picked = await AG.api.pickDirectory(AG.state.activeConv?.cwd || AG.state.settings.cwd);
      if (!picked || !AG.state.activeConv) return;
      if (!Array.isArray(AG.state.activeConv.addDirs)) AG.state.activeConv.addDirs = [];
      if (!AG.state.activeConv.addDirs.includes(picked)) {
        AG.state.activeConv.addDirs.push(picked);
        if (AG.state.activeConv.messages?.length > 0) {
          await AG.api.updateConversationMeta(AG.state.activeConv.id, { addDirs: AG.state.activeConv.addDirs });
        }
        AG.updateComposerControls();
        AG.renderWorkspacePopover();
        AG.showToast(`已附加目录：${AG.shortenPath(picked)}`);
      }
    });
    AG.els.wpExtraDirs.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-remove-extra-dir]');
      if (!btn || !AG.state.activeConv) return;
      AG.state.activeConv.addDirs.splice(Number(btn.dataset.removeExtraDir), 1);
      if (AG.state.activeConv.messages?.length > 0) {
        await AG.api.updateConversationMeta(AG.state.activeConv.id, { addDirs: AG.state.activeConv.addDirs });
      }
      AG.updateComposerControls();
      AG.renderWorkspacePopover();
    });
    AG.els.wpRecentList.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-pick-recent-ws]');
      if (btn) await AG.switchWorkspace(btn.dataset.pickRecentWs);
    });

    // Model Picker popover
    AG.els.btnModelPicker.addEventListener('click', (e) => {
      e.stopPropagation();
      AG.toggleModelPicker();
    });
    AG.els.modelPickerSearch.addEventListener('input', (e) => {
      AG.state.modelPickerIndex = 0;
      AG.closeModelEffortPopover();
      AG.renderModelPickerList(e.target.value);
    });
    AG.els.modelPickerSearch.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        AG.moveModelPickerSelection(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        AG.moveModelPickerSelection(-1);
      } else if (e.key === 'ArrowRight' && !AG.state.modelPickerExpandedBase) {
        const activeEl = AG.els.modelPickerList.querySelector('.mp-item.kb-active');
        if (activeEl?.dataset.expandBase) {
          e.preventDefault();
          AG.openModelEffortPopover(activeEl.dataset.expandBase, activeEl);
        }
      } else if (e.key === 'ArrowLeft' && AG.state.modelPickerExpandedBase) {
        e.preventDefault();
        AG.closeModelEffortPopover();
      } else if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        AG.confirmModelPickerSelection();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (AG.state.modelPickerExpandedBase) {
          AG.closeModelEffortPopover();
        } else {
          AG.closeModelPicker();
          AG.els.promptInput.focus();
        }
      }
    });
    AG.els.modelPickerList.addEventListener('click', async (e) => {
      const favBaseBtn = e.target.closest('[data-toggle-fav-base]');
      if (favBaseBtn) {
        e.stopPropagation();
        await AG.toggleFavoriteMainModel(favBaseBtn.dataset.toggleFavBase);
        return;
      }
      const expandItem = e.target.closest('[data-expand-base]');
      if (expandItem) {
        e.stopPropagation();
        const baseKey = expandItem.dataset.expandBase;
        if (AG.state.modelPickerExpandedBase === baseKey) {
          AG.closeModelEffortPopover();
        } else {
          AG.openModelEffortPopover(baseKey, expandItem);
        }
        return;
      }
      const item = e.target.closest('[data-pick-model]');
      if (item) {
        await AG.selectModel(item.dataset.pickModel);
      }
    });
    AG.els.modelPickerEffortPopover.addEventListener('click', async (e) => {
      const item = e.target.closest('[data-pick-model]');
      if (item) {
        e.stopPropagation();
        await AG.selectModel(item.dataset.pickModel);
      }
    });

    // Global click-outside dismissal for popovers
    document.addEventListener('click', (e) => {
      if (
        AG.els.workspacePopover.style.display === 'block' &&
        !AG.els.workspacePopover.contains(e.target) &&
        !AG.els.btnWorkspace.contains(e.target)
      ) {
        AG.closeWorkspacePopover();
      }
      if (
        AG.els.modelPickerPopover.style.display === 'flex' &&
        !AG.els.modelPickerPopover.contains(e.target) &&
        !AG.els.btnModelPicker.contains(e.target)
      ) {
        AG.closeModelPicker();
      }
      if (
        AG.els.quotaPopover.style.display === 'block' &&
        !AG.els.quotaPopover.contains(e.target) &&
        !AG.els.quotaCard.contains(e.target)
      ) {
        AG.closeQuotaPopover();
      }
      if (
        AG.els.contextPopover.style.display === 'block' &&
        !AG.els.contextPopover.contains(e.target) &&
        !AG.els.btnContextMeter.contains(e.target)
      ) {
        AG.closeContextPopover();
      }
      if (
        AG.els.chatOutlinePopover &&
        AG.els.chatOutlinePopover.style.display === 'flex' &&
        !AG.els.chatOutlinePopover.contains(e.target) &&
        !AG.els.btnChatOutline?.contains(e.target)
      ) {
        AG.closeChatOutline?.();
      }
    });

    // Bottom-Left Quota Card & Popover events
    AG.els.quotaCard.addEventListener('click', (e) => {
      if (e.target.closest('#btn-refresh-quota')) return;
      const quickSw = e.target.closest('[data-quota-quick-switch]');
      if (quickSw) {
        e.stopPropagation();
        const targetId = quickSw.dataset.quotaQuickSwitch;
        if (targetId && typeof AG.switchToAccount === 'function') {
          AG.switchToAccount(targetId);
        }
        return;
      }
      e.stopPropagation();
      AG.toggleQuotaPopover();
    });
    AG.els.quotaCard.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        AG.toggleQuotaPopover();
      }
    });
    AG.els.btnRefreshQuota.addEventListener('click', (e) => {
      e.stopPropagation();
      AG.refreshQuota(true);
    });
    AG.els.quotaPopover.addEventListener('click', (e) => {
      const refreshBtn = e.target.closest('[data-quota-refresh]');
      if (refreshBtn) {
        AG.refreshQuota(true);
        return;
      }
      const upgradeBtn = e.target.closest('[data-quota-upgrade]');
      if (upgradeBtn) {
        AG.api.openExternal(upgradeBtn.dataset.quotaUpgrade);
      }
    });

    // Context Window Meter & Popover events
    AG.els.btnContextMeter.addEventListener('click', (e) => {
      e.stopPropagation();
      AG.toggleContextPopover();
    });
    AG.els.contextPopover.addEventListener('click', (e) => {
      const compactBtn = e.target.closest('#btn-compact-context');
      if (compactBtn && !compactBtn.disabled) {
        AG.closeContextPopover();
        AG.sendPrompt('/compact');
        return;
      }
      const handoffBtn = e.target.closest('#btn-handoff-new-chat');
      if (handoffBtn && !handoffBtn.disabled) {
        AG.closeContextPopover();
        AG.openHandoffModal();
      }
    });

    // Sidebar actions (title + debounced full-text content search)
    let sidebarSearchTimer = null;
    let sidebarSearchGen = 0;
    AG.els.btnNewChat.addEventListener('click', AG.createNewChat);
    AG.els.searchInput.addEventListener('input', (e) => {
      AG.state.searchQuery = e.target.value;
      AG.state.sidebarKbIndex = e.target.value.trim() ? 0 : -1;
      AG.els.btnClearSearch.style.display = e.target.value ? 'inline-flex' : 'none';
      const q = e.target.value.trim();
      if (!q) {
        AG.state.sidebarContentHits = [];
        if (sidebarSearchTimer) clearTimeout(sidebarSearchTimer);
        AG.renderConversationList();
        return;
      }
      AG.renderConversationList();
      if (sidebarSearchTimer) clearTimeout(sidebarSearchTimer);
      if (q.length >= 2) {
        const gen = ++sidebarSearchGen;
        sidebarSearchTimer = setTimeout(async () => {
          try {
            const hits = await AG.api.searchConversations(q);
            if (gen !== sidebarSearchGen) return;
            AG.state.sidebarContentHits = Array.isArray(hits) ? hits : [];
            AG.renderConversationList();
          } catch {}
        }, 200);
      } else {
        AG.state.sidebarContentHits = [];
      }
    });
    AG.els.searchInput.addEventListener('keydown', async (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const rows = AG.els.convList.querySelectorAll('.conv-item[data-conv-id]');
        if (rows.length > 0) {
          e.preventDefault();
          const delta = e.key === 'ArrowDown' ? 1 : -1;
          if (AG.state.sidebarKbIndex < 0) {
            AG.state.sidebarKbIndex = delta > 0 ? 0 : rows.length - 1;
          } else {
            AG.state.sidebarKbIndex = (AG.state.sidebarKbIndex + delta + rows.length) % rows.length;
          }
          AG.updateSidebarKbHighlight();
        }
        return;
      }
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        const targetRow =
          AG.els.convList.querySelector('.conv-item.kb-selected[data-conv-id]') ||
          AG.els.convList.querySelector('.conv-item[data-conv-id]');
        if (targetRow) {
          await AG.openConversation(targetRow.dataset.convId);
          const sq = targetRow.dataset.searchQuery;
          const smIdx = targetRow.dataset.searchMsgIdx !== undefined ? Number(targetRow.dataset.searchMsgIdx) : -1;
          if (sq) {
            AG.openFindBar({ skipInitialRun: true });
            if (AG.els.findInput) {
              AG.els.findInput.value = sq;
              AG.runFindInChat(true, { preferMsgIdx: Number.isInteger(smIdx) ? smIdx : -1 });
            }
          } else {
            AG.els.promptInput.focus();
          }
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (AG.els.searchInput.value) {
          AG.els.searchInput.value = '';
          AG.state.searchQuery = '';
          AG.state.sidebarKbIndex = -1;
          AG.state.sidebarContentHits = [];
          AG.els.btnClearSearch.style.display = 'none';
          AG.renderConversationList();
        } else {
          AG.els.searchInput.blur();
          AG.els.promptInput.focus();
        }
      }
    });
    AG.els.btnClearSearch.addEventListener('click', () => {
      AG.els.searchInput.value = '';
      AG.state.searchQuery = '';
      AG.state.sidebarKbIndex = -1;
      AG.state.sidebarContentHits = [];
      AG.els.btnClearSearch.style.display = 'none';
      AG.renderConversationList();
      AG.els.searchInput.focus();
    });

    AG.els.sidebarFilters.addEventListener('click', (e) => {
      if (e.target.closest('#btn-batch-convs')) {
        AG.state.batchMode = !AG.state.batchMode;
        if (!AG.state.batchMode) AG.state.batchSelected.clear();
        AG.renderConversationList();
        return;
      }
      const tab = e.target.closest('.filter-tab');
      if (!tab) return;
      AG.state.sidebarFilter = tab.dataset.filter;
      AG.els.sidebarFilters.querySelectorAll('.filter-tab').forEach((el) => {
        el.classList.toggle('active', el === tab);
      });
      AG.renderConversationList();
    });

    AG.els.btnBatchSelectAll.addEventListener('click', () => {
      const ids = Array.from(AG.els.convList.querySelectorAll('.conv-item[data-conv-id]')).map((el) => el.dataset.convId);
      const allSelected = ids.length > 0 && ids.every((id) => AG.state.batchSelected.has(id));
      if (allSelected) AG.state.batchSelected.clear();
      else ids.forEach((id) => AG.state.batchSelected.add(id));
      AG.renderConversationList();
    });

    AG.els.btnBatchCancel.addEventListener('click', () => {
      AG.state.batchMode = false;
      AG.state.batchSelected.clear();
      AG.renderConversationList();
    });

    AG.els.btnBatchDelete.addEventListener('click', async () => {
      const ids = Array.from(AG.state.batchSelected);
      if (ids.length === 0) return;
      const ok = await AG.showConfirm({
        title: '批量移除对话',
        message: `确定要一次性移除选中的 ${ids.length} 条对话记录吗？`,
        okText: `删除 ${ids.length} 条`,
        danger: true
      });
      if (!ok) return;
      for (const id of ids) {
        const runCtx = AG.state.activeRuns.get(id);
        if (runCtx) {
          clearRunScheduling(runCtx);
          AG.api.stopRun(runCtx.runId);
          AG.state.activeRuns.delete(id);
          AG.state.runIdToConvId.delete(runCtx.runId);
        }
        AG.state.messageQueues.delete(id);
        AG.state.unreadConvIds.delete(id);
        AG.deleteDraft(id);
        AG.state.scrollPositions.delete(id);
        if (loadLastActiveConvId() === id) saveLastActiveConvId('');
      }
      syncLiveTicker();
      AG.syncOrchestrationPolling();
      await AG.api.batchDeleteConversations(ids);
      if (AG.state.activeConv && ids.includes(AG.state.activeConv.id)) {
        AG.createNewChat();
      }
      AG.state.batchMode = false;
      AG.state.batchSelected.clear();
      await AG.refreshConversationList();
      AG.showToast(`已批量移除 ${ids.length} 条对话`);
    });

    AG.els.btnRefreshHistory.addEventListener('click', async () => {
      await AG.refreshConversationList();
      AG.showToast('已同步本地 Antigravity CLI 历史');
    });

    AG.els.convList.addEventListener('click', async (e) => {
      const actionBtn = e.target.closest('.conv-action-btn');
      if (actionBtn) {
        e.stopPropagation();
        const action = actionBtn.dataset.action;
        const id = actionBtn.dataset.id;
        const item = AG.state.conversations.find((c) => c.id === id) || AG.state.activeRuns.get(id)?.conv;
        if (!item) return;

        if (action === 'pin') {
          await AG.api.updateConversationMeta(id, { pinned: !item.pinned });
          if (AG.state.activeConv?.id === id) AG.state.activeConv.pinned = !item.pinned;
          await AG.refreshConversationList();
        } else if (action === 'rename') {
          const row = actionBtn.closest('.conv-item');
          const titleEl = row?.querySelector('.conv-item-title');
          if (titleEl) AG.startInlineRename(id, titleEl, item.title || '');
        } else if (action === 'delete') {
          const isRunning = AG.state.activeRuns.has(id);
          const ok = await AG.showConfirm({
            title: '移除对话',
            message: isRunning
              ? `「${item.title || '新对话'}」正在运行中，确认中止并移除此对话吗？`
              : `确定要从列表中移除对话「${item.title || '新对话'}」吗？`,
            okText: isRunning ? '中止并移除' : '移除',
            danger: true
          });
          if (!ok) return;
          if (isRunning) {
            const runCtx = AG.state.activeRuns.get(id);
            clearRunScheduling(runCtx);
            AG.api.stopRun(runCtx.runId);
            AG.state.activeRuns.delete(id);
            AG.state.runIdToConvId.delete(runCtx.runId);
            syncLiveTicker();
            AG.syncOrchestrationPolling();
          }
          AG.state.messageQueues.delete(id);
          await AG.api.deleteConversation(id);
          AG.state.unreadConvIds.delete(id);
          AG.deleteDraft(id);
          AG.state.scrollPositions.delete(id);
          if (loadLastActiveConvId() === id) saveLastActiveConvId('');
          if (AG.state.activeConv?.id === id) {
            AG.createNewChat();
          }
          await AG.refreshConversationList();
          AG.showToast('已从列表中移除对话');
        }
        return;
      }

      const row = e.target.closest('.conv-item');
      if (row && row.dataset.convId) {
        if (AG.state.batchMode) {
          const cid = row.dataset.convId;
          if (AG.state.batchSelected.has(cid)) AG.state.batchSelected.delete(cid);
          else AG.state.batchSelected.add(cid);
          AG.renderConversationList();
          return;
        }
        await AG.openConversation(row.dataset.convId);
        if (row.dataset.searchQuery) {
          const smIdx = row.dataset.searchMsgIdx !== undefined ? Number(row.dataset.searchMsgIdx) : -1;
          AG.openFindBar({ skipInitialRun: true });
          if (AG.els.findInput) {
            AG.els.findInput.value = row.dataset.searchQuery;
            AG.runFindInChat(true, { preferMsgIdx: Number.isInteger(smIdx) ? smIdx : -1 });
          }
        }
      }
    });

    AG.els.convList.addEventListener('dblclick', (e) => {
      const titleEl = e.target.closest('.conv-item-title');
      const row = e.target.closest('.conv-item');
      if (titleEl && row?.dataset.convId) {
        e.stopPropagation();
        AG.startInlineRename(row.dataset.convId, titleEl, titleEl.textContent);
      }
    });

    AG.els.convList.addEventListener('keydown', (e) => {
      const row = e.target.closest('.conv-item[data-conv-id]');
      if (!row || e.target.matches('input, button')) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        row.click();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const rows = Array.from(AG.els.convList.querySelectorAll('.conv-item[data-conv-id]'));
        const curIdx = rows.indexOf(row);
        if (curIdx >= 0 && rows.length > 0) {
          const nextIdx = (curIdx + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
          rows[nextIdx].focus();
        }
      }
    });

    AG.els.activeChatTitle.addEventListener('dblclick', () => {
      if (!AG.state.activeConv) return;
      AG.startInlineRename(AG.state.activeConv.id, AG.els.activeChatTitle, AG.state.activeConv.title || '');
    });

    AG.els.activeConvId.addEventListener('click', () => {
      const fullId = AG.els.activeConvId.dataset.fullId;
      if (fullId) {
        navigator.clipboard.writeText(fullId);
        AG.showToast(`已复制会话 ID: ${fullId}`);
      }
    });

    AG.els.btnResumeTerminal.addEventListener('click', () => {
      const conv = AG.state.activeConv;
      if (!conv?.conversationId) return;
      AG.api.resumeInTerminal(conv.cwd || AG.state.settings.cwd, conv.conversationId);
      AG.showToast(`已在终端启动 agy -r ${conv.conversationId.slice(0, 8)}`);
    });

    AG.els.btnExportMd.addEventListener('click', async () => {
      const conv = AG.state.activeConv;
      if (!conv || !conv.messages || conv.messages.length === 0) {
        AG.showToast('当前对话暂无可导出的内容');
        return;
      }
      const md = AG.exportConversationToMarkdown(conv);
      const savedPath = await AG.api.exportConversationMd(conv.title || 'Antigravity对话', md);
      if (savedPath) {
        AG.showToast(`已导出 Markdown：${AG.folderBaseName(savedPath)}`);
      }
    });

    // Chat Outline / Prompt Quick Jump Popover
    AG.els.btnChatOutline?.addEventListener('click', (e) => {
      e.stopPropagation();
      AG.toggleChatOutline?.();
    });
    AG.els.chatOutlinePopover?.addEventListener('click', async (e) => {
      const edgeBtn = e.target.closest('[data-outline-edge]');
      if (edgeBtn) {
        const entries = AG.buildChatOutlineEntries?.(AG.state.activeConv) || [];
        if (entries.length > 0) {
          const target = edgeBtn.dataset.outlineEdge === 'top' ? entries[0] : entries[entries.length - 1];
          await AG.jumpToMessageIndex?.(target.msgIdx);
        }
        return;
      }
      const item = e.target.closest('[data-outline-idx]');
      if (item) {
        await AG.jumpToMessageIndex?.(Number(item.dataset.outlineIdx));
      }
    });
    AG.els.chatOutlinePopover?.addEventListener('input', (e) => {
      if (e.target && e.target.id === 'co-filter-input') {
        AG.renderChatOutline?.(e.target.value);
      }
    });
    AG.els.chatOutlinePopover?.addEventListener('keydown', async (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        AG.closeChatOutline?.();
      } else if (e.key === 'Enter' && e.target?.id === 'co-filter-input' && !e.isComposing) {
        const first = AG.els.chatOutlinePopover.querySelector('[data-outline-idx]');
        if (first) {
          e.preventDefault();
          await AG.jumpToMessageIndex?.(Number(first.dataset.outlineIdx));
        }
      }
    });

    // In-chat Find bar
    AG.els.btnFindInChat.addEventListener('click', () => AG.openFindBar());
    AG.els.btnFindClose.addEventListener('click', AG.closeFindBar);
    AG.els.findInput.addEventListener('input', () => AG.runFindInChat(true));
    AG.els.findInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        AG.navigateFindMatch(e.shiftKey ? -1 : 1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        AG.closeFindBar();
      }
    });
    AG.els.btnFindNext.addEventListener('click', () => {
      AG.navigateFindMatch(1);
    });
    AG.els.btnFindPrev.addEventListener('click', () => {
      AG.navigateFindMatch(-1);
    });

    AG.els.messagesViewport.addEventListener('scroll', AG.updateScrollBottomButton);
    AG.els.btnScrollBottom.addEventListener('click', () => AG.scrollToBottom(true));

    // Messages delegation (including In-Chat Live Sub-Agents, Lazy Tool Details, Fork, Retry/Re-edit)
    async function sendChatWorkerSteer(targetName, workerKey) {
      const conv = AG.state.activeConv;
      const inp = AG.els.messagesInner.querySelector(`.csa-steer-input[data-csa-steer-key="${CSS.escape(workerKey)}"]`);
      const text = (inp ? inp.value : AG.state.chatWorkerSteerDrafts.get(workerKey) || '').trim();
      if (!text) {
        AG.showToast(`请输入要发给 @${targetName} 的指令`, 'error');
        inp?.focus();
        return;
      }
      if (inp) inp.value = '';
      AG.state.chatWorkerSteerDrafts.delete(workerKey);
      const res = await AG.api.steerOrchestration({
        conversationId: conv?.conversationId || '',
        convId: conv?.id || '',
        action: 'post',
        target: targetName,
        message: text
      });
      if (res?.ok && res.orchestration) {
        AG.state.orchestrationData = res.orchestration;
        AG.updateComposerControls();
        if (AG.state.inspectorOpen && AG.state.inspectorTab === 'orchestration') AG.refreshInspector(true);
        AG.showToast(`已向 @${targetName} 发送指示`);
      } else {
        AG.showToast(res?.error || '发送指令失败', 'error');
      }
    }

    AG.els.messagesInner.addEventListener('input', (e) => {
      const steerInp = e.target.closest('.csa-steer-input');
      if (steerInp && steerInp.dataset.csaSteerKey) {
        AG.state.chatWorkerSteerDrafts.set(steerInp.dataset.csaSteerKey, steerInp.value);
      }
    });

    AG.els.messagesInner.addEventListener('keydown', async (e) => {
      const steerInp = e.target.closest('.csa-steer-input');
      if (steerInp && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        await sendChatWorkerSteer(steerInp.dataset.csaSteerTarget, steerInp.dataset.csaSteerKey);
        return;
      }
      if (e.target.matches('input, textarea, button, a, select')) return;
      if (e.key === 'Enter' || e.key === ' ') {
        const kbTarget = e.target.closest('.starter-card[tabindex], .tool-header[tabindex], .thinking-header[tabindex], .csa-worker-head[tabindex]');
        if (kbTarget) {
          e.preventDefault();
          kbTarget.click();
        }
      }
    });

    AG.els.messagesInner.addEventListener('click', async (e) => {
      const editHandoffBtn = e.target.closest('[data-edit-handoff-seed]');
      if (editHandoffBtn) {
        e.stopPropagation();
        AG.openHandoffModal({ mode: 'edit-seed' });
        return;
      }

      const clearHandoffBtn = e.target.closest('[data-clear-handoff-seed]');
      if (clearHandoffBtn) {
        e.stopPropagation();
        const cur = AG.state.activeConv;
        if (cur && !cur.conversationId) {
          delete cur.forkContextSeed;
          delete cur.handoffFrom;
          if (cur.title && /\s*·\s*续$/.test(cur.title)) cur.title = '新对话';
          if (!Array.isArray(cur.messages) || cur.messages.length === 0) {
            if (loadLastActiveConvId() === cur.id) saveLastActiveConvId('');
            try {
              await AG.api.deleteConversation(cur.id);
            } catch {}
            await AG.refreshConversationList();
          } else {
            await persistConversation(cur);
            await AG.refreshConversationList();
          }
          AG.updateContextMeter();
          await AG.renderAllMessages(false);
          AG.showToast('已移除继承摘要');
        }
        return;
      }

      const csaOpenInsp = e.target.closest('[data-csa-open-inspector]');
      if (csaOpenInsp) {
        e.stopPropagation();
        if (!AG.state.inspectorOpen) await AG.setInspectorOpen(true, false);
        await AG.setInspectorTab('orchestration');
        return;
      }

      const csaToggleAll = e.target.closest('[data-csa-toggle-all]');
      if (csaToggleAll) {
        e.stopPropagation();
        AG.state.chatSubagentsCollapsed = !AG.state.chatSubagentsCollapsed;
        AG.renderChatSubagentsPanel();
        return;
      }

      const csaFileChip = e.target.closest('[data-csa-preview-file]');
      if (csaFileChip) {
        e.stopPropagation();
        await AG.openTouchedFilePreview(csaFileChip.dataset.csaPreviewFile, csaFileChip.dataset.csaWorkspace || '');
        return;
      }

      const csaSteerSend = e.target.closest('[data-csa-steer-send]');
      if (csaSteerSend) {
        e.stopPropagation();
        await sendChatWorkerSteer(csaSteerSend.dataset.csaSteerSend, csaSteerSend.dataset.csaSteerKey);
        return;
      }

      const csaStopWorker = e.target.closest('[data-csa-stop-worker]');
      if (csaStopWorker) {
        e.stopPropagation();
        const conv = AG.state.activeConv;
        const targetName = csaStopWorker.dataset.csaStopWorker;
        const workerConvId = csaStopWorker.dataset.csaStopConv || '';
        const res = await AG.api.steerOrchestration({
          conversationId: conv?.conversationId || '',
          convId: conv?.id || '',
          action: 'stop',
          target: targetName,
          workerConvId
        });
        if (res?.ok && res.orchestration) {
          AG.state.orchestrationData = res.orchestration;
          AG.updateComposerControls();
          if (AG.state.inspectorOpen && AG.state.inspectorTab === 'orchestration') AG.refreshInspector(true);
          AG.showToast(`已停止 @${targetName}`);
        } else {
          AG.showToast(res?.error || `停止 @${targetName} 失败`, 'error');
        }
        return;
      }

      const csaWorkerTranscript = e.target.closest('.chat-subagents-card [data-orch-worker-id]');
      if (csaWorkerTranscript) {
        e.stopPropagation();
        await AG.openWorkerTranscriptPreview(
          csaWorkerTranscript.dataset.orchWorkerId,
          csaWorkerTranscript.dataset.orchWorkerName || '',
          csaWorkerTranscript.dataset.orchWorkerRole || 'Worker'
        );
        return;
      }

      const csaToggleWorker = e.target.closest('[data-csa-toggle-worker]');
      if (csaToggleWorker) {
        e.stopPropagation();
        const wk = csaToggleWorker.dataset.csaToggleWorker;
        if (AG.state.expandedChatWorkers.has(wk)) AG.state.expandedChatWorkers.delete(wk);
        else AG.state.expandedChatWorkers.add(wk);
        AG.renderChatSubagentsPanel();
        return;
      }

      const welcomeWs = e.target.closest('[data-welcome-ws]');
      if (welcomeWs) {
        await AG.switchWorkspace(welcomeWs.dataset.welcomeWs);
        return;
      }

      const starter = e.target.closest('.starter-card');
      if (starter) {
        const card = AG.STARTER_CARDS[Number(starter.dataset.starter)];
        if (card) AG.sendPrompt(card.prompt);
        return;
      }

      const lightboxEl = e.target.closest('[data-lightbox-src]');
      if (lightboxEl) {
        e.stopPropagation();
        AG.openLightbox(
          lightboxEl.dataset.lightboxSrc,
          lightboxEl.dataset.lightboxPath,
          lightboxEl.dataset.lightboxName,
          { mediaType: lightboxEl.dataset.lightboxType || '' }
        );
        return;
      }

      const previewBtn = e.target.closest('[data-preview-path]');
      if (previewBtn) {
        e.stopPropagation();
        AG.openFilePreview(previewBtn.dataset.previewPath);
        return;
      }

      const revealBtn = e.target.closest('[data-reveal-path]');
      if (revealBtn) {
        e.stopPropagation();
        const ok = await AG.api.showInFolder(revealBtn.dataset.revealPath);
        if (!ok) AG.showToast('文件不存在或已被移动', 'error');
        return;
      }

      const loadOlderBtn = e.target.closest('[data-load-older]');
      if (loadOlderBtn) {
        const val = loadOlderBtn.dataset.loadOlder;
        await AG.loadOlderMessages(val === 'all' ? 'all' : Number(val));
        return;
      }

      const stepsToggle = e.target.closest('[data-toggle-steps]');
      if (stepsToggle) {
        const card = stepsToggle.closest('.task-steps-card');
        if (card) {
          const collapsed = card.classList.toggle('collapsed');
          card.dataset.userToggled = '1';
          const hdr = card.querySelector('.ts-header');
          if (hdr) hdr.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
          const btn = card.querySelector('.ts-toggle-btn');
          if (btn) btn.textContent = collapsed ? '展开' : '收起';
        }
        return;
      }

      const stackToggle = !e.target.closest('.detail-btn') ? e.target.closest('[data-toggle-stack]') : null;
      if (stackToggle) {
        const stack = stackToggle.closest('.tools-stack');
        if (stack) {
          const collapsed = stack.classList.toggle('stack-collapsed');
          stack.dataset.userToggled = '1';
          if (!collapsed && typeof AG.ensureToolStackPopulated === 'function') {
            AG.ensureToolStackPopulated(stack);
          }
          const count = Number(stack.dataset.toolCount) || stack.querySelectorAll(':scope > .tool-card').length;
          const btn = stack.querySelector('.stack-btn');
          const isQuiet = stack.classList.contains('is-quiet');
          if (btn) btn.textContent = collapsed ? (isQuiet ? '查看细节' : `展开 ${count} 步`) : '收起';
        }
        return;
      }

      const groupToggle = e.target.closest('[data-toggle-group]');
      if (groupToggle) {
        const stack = groupToggle.closest('.tools-stack');
        if (stack && typeof AG.ensureToolStackPopulated === 'function') {
          AG.ensureToolStackPopulated(stack);
        }
        const expand = groupToggle.dataset.toggleGroup === 'expand';
        stack?.querySelectorAll('.tool-card').forEach((card) => {
          if (expand) AG.ensureToolDetailsPopulated(card);
          card.classList.toggle('open', expand);
          const hdr = card.querySelector(':scope > .tool-header');
          if (hdr) hdr.setAttribute('aria-expanded', expand ? 'true' : 'false');
        });
        return;
      }

      const toolHeader = e.target.closest('.tool-header');
      if (toolHeader) {
        const card = toolHeader.parentElement;
        const nextOpen = !card.classList.contains('open');
        if (nextOpen) AG.ensureToolDetailsPopulated(card);
        card.classList.toggle('open', nextOpen);
        toolHeader.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        return;
      }

      const thinkingHeader = e.target.closest('.thinking-header');
      if (thinkingHeader) {
        const card = thinkingHeader.parentElement;
        const nextOpen = !card.classList.contains('open');
        if (nextOpen && typeof AG.ensureThinkingBodyPopulated === 'function') {
          AG.ensureThinkingBodyPopulated(card);
        }
        card.classList.toggle('open', nextOpen);
        thinkingHeader.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
        return;
      }

      const copyToolOut = e.target.closest('[data-copy-tool-out]');
      if (copyToolOut) {
        const pre = copyToolOut.closest('.tool-details')?.querySelector('.tool-output-pre');
        if (pre) {
          navigator.clipboard.writeText(pre.textContent || '');
          AG.showToast('已复制工具输出');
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

      const copyMsgBtn = e.target.closest('[data-copy-msg]');
      if (copyMsgBtn) {
        const idx = Number(copyMsgBtn.dataset.copyMsg);
        const msg = AG.state.activeConv?.messages?.[idx];
        const text = AG.getAssistantPlainMarkdown(msg);
        if (text) {
          navigator.clipboard.writeText(text);
          AG.showToast('已复制 Markdown 回复');
        }
        return;
      }

      const forkBtn = e.target.closest('[data-fork-msg]');
      if (forkBtn) {
        const idx = Number(forkBtn.dataset.forkMsg);
        await AG.forkConversationAt(idx);
        return;
      }

      const sideChatAskBtn = e.target.closest('[data-sidechat-ask]');
      if (sideChatAskBtn) {
        const idx = Number(sideChatAskBtn.dataset.sidechatAsk);
        await AG.askInSideChat?.(idx);
        return;
      }

      const authReauthBtn = e.target.closest('[data-auth-reauth-web]');
      if (authReauthBtn) {
        const idx = Number(authReauthBtn.dataset.authReauthWeb);
        const msg = AG.state.activeConv?.messages?.[idx] || null;
        AG.reauthCurrentAccountInBrowser?.({
          validationUrl: msg?.authValidationUrl || '',
          reason: msg?.authReason || ''
        });
        return;
      }

      const authSwitchBtn = e.target.closest('[data-auth-switch-msg]');
      if (authSwitchBtn) {
        AG.openAccountsModal?.(AG.pickReconnectAccountsTab?.() || 'list');
        return;
      }

      const retryOrRegen = e.target.closest('[data-retry-error-msg], [data-regenerate-msg]');
      if (retryOrRegen) {
        const isErrorRetry = Boolean(retryOrRegen.dataset.retryErrorMsg);
        const idx = Number(retryOrRegen.dataset.retryErrorMsg ?? retryOrRegen.dataset.regenerateMsg);
        const conv = AG.state.activeConv;
        const msgs = conv?.messages || [];
        let prevUserIdx = -1;
        for (let j = idx - 1; j >= 0; j--) {
          if (msgs[j].role === 'user') {
            prevUserIdx = j;
            break;
          }
        }
        if (prevUserIdx >= 0) {
          const prevUser = msgs[prevUserIdx];
          const targetAssistant = msgs[idx];
          // If retrying the latest failed/cancelled turn, drop the broken bubble pair so history stays clean
          const isLastTurn = idx === msgs.length - 1;
          const isFailedOrCancelled = Boolean(
            isErrorRetry ||
            targetAssistant?.error ||
            (targetAssistant?.text || '').includes('已手动停止生成')
          );
          if (isLastTurn && isFailedOrCancelled && !AG.state.activeRuns.has(conv.id)) {
            msgs.splice(prevUserIdx, idx - prevUserIdx + 1);
          }
          const cleanText = getUserCleanPrompt(prevUser);
          AG.sendPrompt(cleanText, {
            attachments: prevUser.attachments || [],
            skipOrchWrap: !prevUser.wasOrchWrapped,
            skipHistory: true
          });
        }
        return;
      }

      const copyUserBtn = e.target.closest('[data-copy-user]');
      if (copyUserBtn) {
        const msg = AG.state.activeConv?.messages?.[Number(copyUserBtn.dataset.copyUser)];
        if (msg) {
          const clean = getUserCleanPrompt(msg);
          navigator.clipboard.writeText(clean || msg.text || '');
          AG.showToast('已复制用户消息');
        }
        return;
      }

      const editUserBtn = e.target.closest('[data-edit-user]');
      if (editUserBtn) {
        const idx = Number(editUserBtn.dataset.editUser);
        const msg = AG.state.activeConv?.messages?.[idx];
        if (msg) {
          AG.els.promptInput.value = getUserCleanPrompt(msg);
          if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
            AG.state.attachedFiles = msg.attachments.slice();
            AG.renderAttachments();
          }
          AG.autoResizeTextarea();
          AG.updateContextMeter();
          AG.els.promptInput.focus();
          AG.els.promptInput.setSelectionRange(AG.els.promptInput.value.length, AG.els.promptInput.value.length);
          AG.showToast('已载入输入框，修改后即可重新发送');
        }
        return;
      }

      const link = e.target.closest('a.md-link');
      if (link) {
        e.preventDefault();
        AG.openMarkdownLink(link.getAttribute('href') || '', { preview: e.altKey });
      }
    });

    // Queue banner delegation
    AG.els.queueBanner.addEventListener('click', (e) => {
      const convId = AG.state.activeConv?.id;
      if (!convId) return;
      const queue = AG.state.messageQueues.get(convId) || [];
      const removeBtn = e.target.closest('[data-queue-remove]');
      if (removeBtn) {
        queue.splice(Number(removeBtn.dataset.queueRemove), 1);
        if (queue.length === 0) AG.state.messageQueues.delete(convId);
        AG.renderQueueBanner();
        AG.renderConversationList();
        return;
      }
      const editBtn = e.target.closest('[data-queue-edit]');
      if (editBtn) {
        const [item] = queue.splice(Number(editBtn.dataset.queueEdit), 1);
        if (queue.length === 0) AG.state.messageQueues.delete(convId);
        if (item) {
          AG.els.promptInput.value = item.text || '';
          if (Array.isArray(item.attachments)) AG.state.attachedFiles = item.attachments.slice();
          AG.renderAttachments();
          AG.autoResizeTextarea();
          AG.els.promptInput.focus();
        }
        AG.renderQueueBanner();
        AG.renderConversationList();
      }
    });

    // Composer events
    AG.els.promptInput.addEventListener('input', () => {
      AG.autoResizeTextarea();
      AG.updateSlashMenu();
      AG.checkMentionTrigger();
      AG.updateContextMeter();
      AG.saveCurrentDraft();
    });
    window.addEventListener('beforeunload', () => {
      AG.saveCurrentDraft();
      AG.persistDraftsNow?.();
    });
    AG.els.promptInput.addEventListener('click', () => {
      if (AG.els.mentionMenu.style.display === 'block') AG.checkMentionTrigger();
    });
    AG.els.promptInput.addEventListener('keyup', (e) => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && AG.els.mentionMenu.style.display === 'block') {
        AG.checkMentionTrigger();
      }
    });
    AG.els.promptInput.addEventListener('paste', AG.handlePasteEvent);

    AG.els.promptInput.addEventListener('keydown', (e) => {
      if (AG.els.mentionMenu.style.display === 'block' && AG.state.mentionState) {
        const ms = AG.state.mentionState;
        if (e.key === 'Escape') {
          e.preventDefault();
          AG.hideMentionMenu();
          return;
        }
        if (ms.items.length > 0) {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            ms.index = (ms.index + 1) % ms.items.length;
            AG.renderMentionMenu();
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            ms.index = (ms.index - 1 + ms.items.length) % ms.items.length;
            AG.renderMentionMenu();
            return;
          }
          if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.isComposing)) {
            e.preventDefault();
            AG.applyMentionSelection(ms.index);
            return;
          }
        }
      }

      if (AG.els.slashMenu.style.display === 'block') {
        const items = AG.els.slashMenu.querySelectorAll('.ac-item');
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          AG.state.slashIndex = (AG.state.slashIndex + 1) % items.length;
          AG.updateSlashMenu();
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          AG.state.slashIndex = (AG.state.slashIndex - 1 + items.length) % items.length;
          AG.updateSlashMenu();
          return;
        }
        if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.isComposing)) {
          const selected = items[AG.state.slashIndex];
          if (selected) {
            e.preventDefault();
            const cmd = selected.dataset.slashCmd || '';
            const isExactNoArg = e.key === 'Enter' && !cmd.endsWith(' ') && AG.els.promptInput.value.trim() === cmd.trim();
            AG.els.promptInput.value = cmd;
            AG.hideSlashMenu();
            AG.autoResizeTextarea();
            if (isExactNoArg) {
              AG.sendPrompt();
            }
            return;
          }
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          AG.hideSlashMenu();
          return;
        }
      }

      if (AG.handlePromptHistoryKey(e)) return;

      const sendOnEnter = AG.state.settings.sendOnEnter !== false;
      if (e.key === 'Enter') {
        if (sendOnEnter && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          AG.sendPrompt();
        } else if (!sendOnEnter && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          AG.sendPrompt();
        }
      }
    });

    AG.els.slashMenu.addEventListener('click', (e) => {
      const item = e.target.closest('.ac-item');
      if (!item) return;
      AG.els.promptInput.value = item.dataset.slashCmd;
      AG.hideSlashMenu();
      AG.autoResizeTextarea();
      AG.els.promptInput.focus();
    });

    AG.els.mentionMenu.addEventListener('click', (e) => {
      const item = e.target.closest('[data-mention-idx]');
      if (!item) return;
      AG.applyMentionSelection(Number(item.dataset.mentionIdx));
    });

    AG.els.btnSend.addEventListener('click', () => AG.sendPrompt());
    AG.els.btnStop.addEventListener('click', () => {
      const convId = AG.state.activeConv?.id;
      const runCtx = convId ? AG.state.activeRuns.get(convId) : null;
      if (runCtx) AG.api.stopRun(runCtx.runId);
    });

    AG.els.modeSelect.addEventListener('change', async () => {
      const val = AG.els.modeSelect.value;
      if (AG.state.activeConv) AG.state.activeConv.mode = val;
      AG.state.settings = await AG.api.saveSettings({ mode: val });
    });

    AG.els.effortSelect.addEventListener('change', async () => {
      const val = AG.els.effortSelect.value;
      if (AG.state.activeConv) AG.state.activeConv.effort = val;
      AG.state.settings = await AG.api.saveSettings({ effort: val });
    });

    AG.els.btnSkipPerm.addEventListener('click', async () => {
      const next = !AG.state.settings.skipPermissions;
      AG.state.settings = await AG.api.saveSettings({ skipPermissions: next });
      AG.updateComposerControls();
      AG.showToast(next ? '已开启：自动免确认执行工具' : '已关闭：工具需要终端许可策略');
    });

    AG.els.btnSandbox.addEventListener('click', async () => {
      const next = !AG.state.settings.sandbox;
      AG.state.settings = await AG.api.saveSettings({ sandbox: next });
      AG.updateComposerControls();
      AG.showToast(next ? '已开启：终端沙箱模式 (--sandbox)' : '已关闭：终端沙箱模式');
    });

    AG.els.btnOrchMode.addEventListener('click', async () => {
      AG.state.orchestrationMode = !AG.state.orchestrationMode;
      if (AG.state.activeConv) {
        AG.state.activeConv.orchestrationMode = AG.state.orchestrationMode;
        if (AG.state.activeConv.messages?.length > 0) {
          await AG.api.updateConversationMeta(AG.state.activeConv.id, { orchestrationMode: AG.state.orchestrationMode });
        }
      }
      AG.state.settings = await AG.api.saveSettings({ orchestrationMode: AG.state.orchestrationMode });
      AG.updateComposerControls();
      if (AG.state.orchestrationMode) {
        if (!AG.state.inspectorOpen) {
          await AG.setInspectorOpen(true, false);
        }
        await AG.setInspectorTab('orchestration');
        AG.showToast('已开启多智能体编排模式：发送任务自动触发 /swarm');
        AG.els.promptInput.focus();
      } else {
        AG.syncOrchestrationPolling();
        AG.showToast('已关闭编排模式');
      }
    });

    AG.els.orchWorkerModelSelect.addEventListener('change', () => {
      AG.setOrchestrationWorkerModel(AG.els.orchWorkerModelSelect.value);
    });

    AG.els.btnOrchPresetNh.addEventListener('click', () => {
      AG.applyNeonHydrogenPreset();
    });

    AG.els.btnOrchOpenPanel.addEventListener('click', async () => {
      if (!AG.state.inspectorOpen) {
        await AG.setInspectorOpen(true, false);
      }
      await AG.setInspectorTab('orchestration');
    });

    AG.els.btnOrchExit.addEventListener('click', async () => {
      AG.state.orchestrationMode = false;
      if (AG.state.activeConv) {
        AG.state.activeConv.orchestrationMode = false;
        if (AG.state.activeConv.messages?.length > 0) {
          await AG.api.updateConversationMeta(AG.state.activeConv.id, { orchestrationMode: false });
        }
      }
      AG.state.settings = await AG.api.saveSettings({ orchestrationMode: false });
      AG.updateComposerControls();
      AG.syncOrchestrationPolling();
      AG.showToast('已退出编排模式（恢复普通问答）');
    });

    // Composer Quick Chips Strip & Manager Modal
    if (AG.els.composerQuickChips) {
      AG.els.composerQuickChips.addEventListener('click', (e) => {
        if (e.target.closest('#btn-edit-quick-chips')) {
          AG.openQuickChipsModal();
          return;
        }
        const chipBtn = e.target.closest('[data-quick-chip-idx]');
        if (!chipBtn) return;
        const chips = AG.getActiveQuickChips ? AG.getActiveQuickChips() : [];
        const chip = chips[Number(chipBtn.dataset.quickChipIdx)];
        if (!chip || !chip.prompt) return;
        if (e.shiftKey || chip.prompt.endsWith(' ')) {
          AG.els.promptInput.value = chip.prompt;
          AG.autoResizeTextarea();
          AG.updateContextMeter();
          AG.els.promptInput.focus();
        } else {
          AG.sendPrompt(chip.prompt);
        }
      });
    }
    if (AG.els.quickChipsModal) {
      AG.els.btnCloseQuickChips?.addEventListener('click', AG.closeQuickChipsModal);
      AG.els.btnDoneQuickChips?.addEventListener('click', AG.closeQuickChipsModal);
      AG.els.quickChipsModal.addEventListener('click', (e) => {
        if (e.target === AG.els.quickChipsModal) AG.closeQuickChipsModal();
      });
      AG.els.btnResetQuickChips?.addEventListener('click', async () => {
        AG.state.settings = await AG.api.saveSettings({ mobileQuickChips: [] });
        AG.renderQuickChipsList();
        AG.renderComposerQuickChips();
        AG.showToast('已恢复默认快捷指令');
      });
      AG.els.btnAddQuickChip?.addEventListener('click', async () => {
        const lbl = (AG.els.qcNewLabel?.value || '').trim();
        const prm = AG.els.qcNewPrompt?.value || '';
        if (!lbl || !prm.trim()) {
          AG.showToast('请填写按钮名称和指令内容', 'error');
          return;
        }
        const cur = (AG.getActiveQuickChips ? AG.getActiveQuickChips() : []).slice();
        cur.push({ label: lbl.slice(0, 24), prompt: prm.slice(0, 500) });
        AG.state.settings = await AG.api.saveSettings({ mobileQuickChips: cur.slice(0, 16) });
        if (AG.els.qcNewLabel) AG.els.qcNewLabel.value = '';
        if (AG.els.qcNewPrompt) AG.els.qcNewPrompt.value = '';
        AG.renderQuickChipsList();
        AG.renderComposerQuickChips();
        AG.showToast(`已添加快捷指令「${lbl}」`);
      });
      AG.els.qcList?.addEventListener('click', async (e) => {
        const delBtn = e.target.closest('[data-qc-del]');
        if (!delBtn) return;
        const cur = (AG.getActiveQuickChips ? AG.getActiveQuickChips() : []).slice();
        cur.splice(Number(delBtn.dataset.qcDel), 1);
        AG.state.settings = await AG.api.saveSettings({ mobileQuickChips: cur });
        AG.renderQuickChipsList();
        AG.renderComposerQuickChips();
      });
    }

    AG.els.btnAttach.addEventListener('click', async () => {
      const files = await AG.api.pickFiles(AG.state.activeConv?.cwd || AG.state.settings.cwd);
      if (files && files.length) {
        AG.addAttachmentPaths(files);
        AG.els.promptInput.focus();
      }
    });

    AG.els.attachmentsBar.addEventListener('click', (e) => {
      const removeBtn = e.target.closest('[data-remove-attach]');
      if (removeBtn) {
        AG.state.attachedFiles.splice(Number(removeBtn.dataset.removeAttach), 1);
        AG.renderAttachments();
        AG.updateContextMeter();
        AG.saveCurrentDraft();
        return;
      }
      const previewEl = e.target.closest('[data-attach-preview]');
      if (previewEl) {
        const item = AG.state.attachedFiles[Number(previewEl.dataset.attachPreview)];
        if (item?.isImage && item.previewUrl) {
          AG.openLightbox(item.previewUrl, item.path, item.name, { mediaType: 'image' });
        } else if ((item?.isVideo || AG.isVideoPath?.(item?.name || item?.path)) && (item?.previewUrl || item?.path)) {
          AG.openLightbox(item.previewUrl || AG.toLocalFileUrl(item.path), item.path, item.name, { mediaType: 'video' });
        }
      }
    });

    // Drag & drop files (only activate overlay when real files are dragged, never for text selection drags!)
    let dragCounter = 0;
    const isFileDrag = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
    AG.els.chatMain.addEventListener('dragenter', (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      dragCounter++;
      AG.els.dropOverlay.classList.add('visible');
    });
    AG.els.chatMain.addEventListener('dragleave', (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) AG.els.dropOverlay.classList.remove('visible');
    });
    AG.els.chatMain.addEventListener('dragover', (e) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
    });
    AG.els.chatMain.addEventListener('drop', (e) => {
      dragCounter = 0;
      AG.els.dropOverlay.classList.remove('visible');
      if (!isFileDrag(e)) return;
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files || []);
      const items = files
        .map((f) => {
          const fp = AG.api.getFilePath ? AG.api.getFilePath(f) : f.path;
          return fp ? { path: fp, size: Number(f.size) || 0 } : null;
        })
        .filter(Boolean);
      AG.addAttachmentPaths(items);
      AG.updateContextMeter();
    });
    window.addEventListener('dragend', () => {
      dragCounter = 0;
      AG.els.dropOverlay.classList.remove('visible');
    });

    // Settings modal
    AG.els.btnSettings.addEventListener('click', AG.openSettings);
    AG.els.btnCloseSettings.addEventListener('click', AG.closeSettings);
    AG.els.btnCancelSettings.addEventListener('click', AG.closeSettings);
    AG.els.btnSaveSettings.addEventListener('click', AG.saveSettingsFromModal);
    AG.els.btnOpenTemplates.addEventListener('click', AG.openTemplatesModal);
    document.getElementById('btn-storage-refresh')?.addEventListener('click', () => {
      AG.refreshSettingsStorageStats?.();
    });
    document.getElementById('btn-storage-open-dir')?.addEventListener('click', () => {
      AG.openStorageDataDir?.();
    });
    document.getElementById('btn-storage-cleanup')?.addEventListener('click', () => {
      AG.runStorageOrphanCleanup?.();
    });
    AG.els.btnCreateDesktopShortcut?.addEventListener('click', async () => {
      const btn = AG.els.btnCreateDesktopShortcut;
      btn.disabled = true;
      try {
        const res = await AG.api.createDesktopShortcut();
        if (!res?.ok) {
          AG.showToast(res?.error || '生成桌面快捷方式失败', 'error');
          return;
        }
        btn.textContent = '重新生成快捷方式';
        if (AG.els.setDesktopShortcutDesc) {
          AG.els.setDesktopShortcutDesc.textContent = `桌面已存在快捷方式（${res.shortcutPath}），点击可覆盖更新图标与路径`;
        }
        AG.showToast('已生成桌面快捷方式：Antigravity Desktop');
      } catch (err) {
        AG.showToast(`生成桌面快捷方式失败：${err?.message || err}`, 'error');
      } finally {
        btn.disabled = false;
      }
    });
    AG.els.settingsModal.addEventListener('click', (e) => {
      if (e.target === AG.els.settingsModal) AG.closeSettings();
    });
    AG.els.btnPickCwd.addEventListener('click', async () => {
      const picked = await AG.api.pickDirectory(AG.els.setCwd.value || AG.state.settings.cwd);
      if (picked) AG.els.setCwd.value = picked;
    });
    AG.els.recentWorkspaces.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-recent-cwd]');
      if (chip) AG.els.setCwd.value = chip.dataset.recentCwd;
    });
    AG.els.btnRefreshModels.addEventListener('click', async () => {
      AG.els.btnRefreshModels.disabled = true;
      AG.els.btnRefreshModels.textContent = '刷新中...';
      AG.state.models = await AG.api.refreshModels();
      populateSettingsModels();
      AG.updateComposerControls();
      AG.populateSideChatModels?.();
      AG.els.btnRefreshModels.disabled = false;
      AG.els.btnRefreshModels.textContent = '刷新';
      AG.showToast(`已加载 ${AG.state.models.length} 个可用模型`);
    });

    // Preview Modal & Lightbox
    AG.els.btnClosePreview.addEventListener('click', AG.closePreviewModal);
    AG.els.previewModal.addEventListener('click', (e) => {
      if (e.target === AG.els.previewModal) AG.closePreviewModal();
    });
    AG.els.btnPreviewCopy.addEventListener('click', () => {
      if (AG.state.previewCopyText) {
        navigator.clipboard.writeText(AG.state.previewCopyText);
        AG.showToast('已复制预览内容');
      }
    });
    AG.els.btnPreviewReveal.addEventListener('click', () => {
      if (AG.state.previewFilePath) AG.api.showInFolder(AG.state.previewFilePath);
    });
    AG.els.btnPreviewOpen.addEventListener('click', () => {
      if (AG.state.previewFilePath) AG.api.openFile(AG.state.previewFilePath);
    });
    AG.els.previewBody.addEventListener('click', async (e) => {
      const lbEl = e.target.closest('[data-lightbox-src]');
      if (lbEl) {
        e.stopPropagation();
        AG.openLightbox(
          lbEl.dataset.lightboxSrc,
          lbEl.dataset.lightboxPath || '',
          lbEl.dataset.lightboxName || '媒体预览',
          { mediaType: lbEl.dataset.lightboxType || '' }
        );
        return;
      }
      const revBtn = e.target.closest('[data-reveal-path]');
      if (revBtn) {
        e.stopPropagation();
        const ok = await AG.api.showInFolder(revBtn.dataset.revealPath);
        if (!ok) AG.showToast('文件不存在或已被移动', 'error');
        return;
      }
      const link = e.target.closest('a.md-link');
      if (link) {
        e.preventDefault();
        AG.openMarkdownLink(link.getAttribute('href') || '', { preview: e.altKey });
      }
    });

    AG.els.btnCloseLightbox.addEventListener('click', AG.closeLightbox);
    AG.els.btnLightboxReveal.addEventListener('click', () => {
      if (AG.state.lightboxFilePath) AG.api.showInFolder(AG.state.lightboxFilePath);
    });
    AG.els.btnLightboxOpen?.addEventListener('click', () => {
      if (AG.state.lightboxFilePath) AG.api.openFile?.(AG.state.lightboxFilePath);
    });
    AG.els.btnLightboxFallbackOpen?.addEventListener('click', () => {
      if (AG.state.lightboxFilePath) AG.api.openFile?.(AG.state.lightboxFilePath);
    });
    AG.els.lightboxModal.addEventListener('click', (e) => {
      if (e.target === AG.els.lightboxModal) AG.closeLightbox();
    });

    // Templates Manager Modal
    AG.els.btnCloseTemplates.addEventListener('click', AG.closeTemplatesModal);
    AG.els.btnDoneTemplates.addEventListener('click', AG.closeTemplatesModal);
    AG.els.templatesModal.addEventListener('click', (e) => {
      if (e.target === AG.els.templatesModal) AG.closeTemplatesModal();
    });
    AG.els.btnAddTemplate.addEventListener('click', async () => {
      const name = AG.els.tplNewName.value.trim();
      const desc = AG.els.tplNewDesc.value.trim();
      const prompt = AG.els.tplNewPrompt.value.trim();
      if (!name || !prompt) {
        AG.showToast('请填写模板名称与 Prompt 内容', 'error');
        return;
      }
      const next = [...(AG.state.promptTemplates || []), { id: AG.uid(), name, desc, prompt }];
      AG.state.promptTemplates = await AG.api.saveTemplates(next);
      AG.state.skills = await AG.api.listSkills(AG.state.activeConv?.cwd || AG.state.settings.cwd);
      AG.els.tplNewName.value = '';
      AG.els.tplNewDesc.value = '';
      AG.els.tplNewPrompt.value = '';
      AG.renderTemplatesList();
      if (AG.state.inspectorOpen && AG.state.inspectorTab === 'cli') AG.refreshInspector();
      AG.showToast('模板已添加，可在输入框按 / 快速调用');
    });
    AG.els.tplList.addEventListener('click', async (e) => {
      const useBtn = e.target.closest('[data-tpl-use]');
      if (useBtn) {
        const tpl = AG.state.promptTemplates[Number(useBtn.dataset.tplUse)];
        if (tpl) {
          AG.els.promptInput.value = tpl.prompt;
          AG.autoResizeTextarea();
          AG.closeTemplatesModal();
          AG.els.promptInput.focus();
        }
        return;
      }
      const delBtn = e.target.closest('[data-tpl-del]');
      if (delBtn) {
        const next = AG.state.promptTemplates.slice();
        next.splice(Number(delBtn.dataset.tplDel), 1);
        AG.state.promptTemplates = await AG.api.saveTemplates(next);
        AG.state.skills = await AG.api.listSkills(AG.state.activeConv?.cwd || AG.state.settings.cwd);
        AG.renderTemplatesList();
        if (AG.state.inspectorOpen && AG.state.inspectorTab === 'cli') AG.refreshInspector();
      }
    });

    // Confirm modal
    AG.els.btnCloseConfirm.addEventListener('click', () => AG.closeConfirm(false));
    AG.els.btnConfirmCancel.addEventListener('click', () => AG.closeConfirm(false));
    AG.els.btnConfirmAlt?.addEventListener('click', () => AG.closeConfirm('secondary'));
    AG.els.btnConfirmOk.addEventListener('click', () => AG.closeConfirm(true));
    AG.els.confirmModal.addEventListener('click', (e) => {
      if (e.target === AG.els.confirmModal) AG.closeConfirm(false);
    });

    // Command Palette (Ctrl+K)
    AG.els.cmdPaletteModal.addEventListener('click', (e) => {
      if (e.target === AG.els.cmdPaletteModal) AG.closeCommandPalette();
    });
    AG.els.cmdPaletteInput.addEventListener('input', (e) => {
      AG.onCommandPaletteInput(e.target.value);
    });
    AG.els.cmdPaletteInput.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        AG.moveCommandPalette(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        AG.moveCommandPalette(-1);
      } else if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        AG.executeCommandPalette();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        AG.closeCommandPalette();
      }
    });
    AG.els.cmdPaletteList.addEventListener('click', (e) => {
      const item = e.target.closest('.cmd-item[data-cmd-idx]');
      if (item) AG.executeCommandPalette(Number(item.dataset.cmdIdx));
    });

    // Global keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        AG.createNewChat();
      } else if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (AG.els.cmdPaletteModal.style.display === 'flex') {
          AG.closeCommandPalette();
        } else {
          AG.openCommandPalette('');
        }
      } else if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        AG.openFindBar();
      } else if (mod && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        const collapsed = AG.els.sidebar.classList.toggle('collapsed');
        AG.els.sidebarResizer.style.display = collapsed ? 'none' : 'block';
      } else if (mod && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        AG.setInspectorOpen(!AG.state.inspectorOpen);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        AG.setSideChatOpen?.(!AG.state.sideChatOpen);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        AG.toggleChatOutline?.();
      } else if (mod && (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd')) {
        e.preventDefault();
        const cur = typeof AG.api?.getZoomFactor === 'function' ? AG.api.getZoomFactor() : (AG.state.settings?.uiZoom || 1);
        AG.applyUiZoom(cur + 0.05);
      } else if (mod && (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract')) {
        e.preventDefault();
        const cur = typeof AG.api?.getZoomFactor === 'function' ? AG.api.getZoomFactor() : (AG.state.settings?.uiZoom || 1);
        AG.applyUiZoom(cur - 0.05);
      } else if (mod && (e.key === '0' || e.code === 'Numpad0')) {
        e.preventDefault();
        AG.applyUiZoom(1);
      } else if (mod && e.key === ',') {
        e.preventDefault();
        AG.openSettings();
      } else if (mod && e.key === '/') {
        e.preventDefault();
        AG.openShortcuts();
      } else if (e.key === 'Escape') {
        const handoffModalEl = document.getElementById('handoff-modal');
        if (handoffModalEl && handoffModalEl.style.display === 'flex') {
          AG.closeHandoffModal();
        } else if (AG.els.cmdPaletteModal.style.display === 'flex') {
          AG.closeCommandPalette();
        } else if (AG.els.lightboxModal.style.display === 'flex') {
          AG.closeLightbox();
        } else if (AG.els.previewModal.style.display === 'flex') {
          AG.closePreviewModal();
        } else if (AG.els.confirmModal.style.display === 'flex') {
          AG.closeConfirm(false);
        } else if (AG.els.quickChipsModal && AG.els.quickChipsModal.style.display === 'flex') {
          AG.closeQuickChipsModal();
        } else if (AG.els.templatesModal.style.display === 'flex') {
          AG.closeTemplatesModal();
        } else if (AG.els.settingsModal.style.display === 'flex') {
          AG.closeSettings();
        } else if (AG.els.shortcutsModal.style.display === 'flex') {
          AG.closeShortcuts();
        } else if (AG.els.mobileModal.style.display === 'flex') {
          AG.closeMobileModal();
        } else if (AG.els.accountsModal && AG.els.accountsModal.style.display === 'flex') {
          AG.closeAccountsModal?.();
        } else if (AG.els.modelPickerPopover.style.display === 'flex') {
          AG.closeModelPicker();
        } else if (AG.els.contextPopover.style.display === 'block') {
          AG.closeContextPopover();
        } else if (AG.els.accountPopover && AG.els.accountPopover.style.display === 'block') {
          AG.closeAccountPopover?.();
        } else if (AG.els.quotaPopover.style.display === 'block') {
          AG.closeQuotaPopover();
        } else if (AG.els.workspacePopover.style.display === 'block') {
          AG.closeWorkspacePopover();
        } else if (AG.els.chatOutlinePopover && AG.els.chatOutlinePopover.style.display === 'flex') {
          AG.closeChatOutline?.();
        } else if (AG.state.findState.open) {
          AG.closeFindBar();
        } else if (
          AG.state.sideChatOpen &&
          (AG.els.sideChatPanel?.contains(document.activeElement) ||
            !(AG.state.activeConv?.id && AG.state.activeRuns.get(AG.state.activeConv.id)))
        ) {
          AG.setSideChatOpen?.(false);
        } else {
          const convId = AG.state.activeConv?.id;
          const runCtx = convId ? AG.state.activeRuns.get(convId) : null;
          if (runCtx) {
            const now = Date.now();
            if (now - AG.state.lastEscStopAt < 1500) {
              AG.state.lastEscStopAt = 0;
              AG.els.btnStop.classList.remove('esc-armed');
              AG.api.stopRun(runCtx.runId);
            } else {
              AG.state.lastEscStopAt = now;
              AG.els.btnStop.classList.add('esc-armed');
              setTimeout(() => AG.els.btnStop.classList.remove('esc-armed'), 1500);
              AG.showToast('再按一次 Esc 停止当前生成');
            }
          }
        }
      }
    });

    AG.api.onChatEvent(handleChatEvent);

    if (typeof AG.api.onNotificationClick === 'function') {
      AG.api.onNotificationClick(({ convId } = {}) => {
        if (convId) AG.openConversation(convId);
      });
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      const activeId = AG.state.activeConv?.id;
      const runCtx = activeId ? AG.state.activeRuns.get(activeId) : null;
      if (runCtx && runCtx.dirty) {
        scheduleIncrementalPatch(runCtx);
      }
    });

    if (typeof AG.api.onModelsUpdated === 'function') {
      AG.api.onModelsUpdated(({ models, agyVersion } = {}) => {
        if (Array.isArray(models) && models.length > 0) {
          AG.state.models = models;
          populateSettingsModels();
          AG.updateComposerControls();
          AG.populateSideChatModels?.();
          if (AG.els.modelPickerPopover.style.display === 'flex') {
            AG.renderModelPickerList(AG.els.modelPickerSearch.value);
          }
          if (AG.state.inspectorOpen && AG.state.inspectorTab === 'orchestration') {
            AG.refreshInspector(true);
          }
        }
        if (agyVersion) {
          AG.state.agyVersion = agyVersion;
          AG.updateCliFooterStatus();
          AG.els.cliStatus.title = `CLI 路径: ${AG.state.agyPath}${agyVersion ? ` (v${agyVersion})` : ''}`;
        }
      });
    }

    // Bidirectional live sync from Mobile Remote Bridge -> Desktop UI
    if (typeof AG.api.onMobileEvent === 'function') {
      const matchesActiveDesktopConv = (convId, conversationId) => {
        if (!AG.state.activeConv) return false;
        if (convId && AG.state.activeConv.id === convId) return true;
        if (conversationId && AG.state.activeConv.conversationId && AG.state.activeConv.conversationId === conversationId) return true;
        return false;
      };

      AG.api.onMobileEvent(async (evt) => {
        if (!evt || !evt.type) return;
        if (evt.type === 'bridge:security-alert') {
          const msg = `🛡️ 安全警报：IP ${evt.ip || '未知'} 连续 ${evt.failures || 15} 次配对失败，已临时拦截`;
          AG.showToast(msg, 'error');
          AG.api.notify('Antigravity 安全拦截', msg);
        } else if (evt.type === 'bridge:status') {
          AG.updateMobileTitlebarBadge(evt.running, evt.clientCount || 0);
          if (AG.els.mobileModal.style.display === 'flex') {
            const st = await AG.api.getMobileStatus(AG.state.mobilePreferredBase);
            AG.renderMobileModal(st);
          }
        } else if (evt.type === 'mobile:run-started') {
          const { convId, conversationId, runId, conv } = evt;
          const lastMsg = conv?.messages?.[conv.messages.length - 1];
          if (conv && lastMsg) {
            const matchedActive = matchesActiveDesktopConv(convId, conversationId);
            const trackKey = matchedActive ? AG.state.activeConv.id : convId;
            if (matchedActive) conv.id = trackKey;
            AG.state.activeRuns.set(trackKey, {
              runId,
              convId: trackKey,
              conv,
              msg: lastMsg,
              startedAt: Date.now(),
              renderTimer: null,
              rafId: null,
              lastPatchAt: 0,
              dirty: false,
              fromMobile: true
            });
            AG.state.runIdToConvId.set(runId, trackKey);
            syncLiveTicker();
            AG.syncOrchestrationPolling();
            if (matchedActive) {
              AG.state.activeConv = conv;
              AG.updateComposerControls();
              AG.renderConversationList();
              await AG.renderAllMessages(true);
              AG.scrollToBottom(false);
            } else {
              AG.renderConversationList();
              AG.showToast(`📱 手机端发起指令：「${conv.title || '新对话'}」`);
            }
            await AG.refreshConversationList();
          }
        } else if (evt.type === 'mobile:run-event') {
          const trackKey = AG.state.runIdToConvId.get(evt.runId) || evt.convId;
          const runCtx = AG.state.activeRuns.get(trackKey);
          if (runCtx && evt.msg) {
            if (evt.conversationId) runCtx.conv.conversationId = evt.conversationId;
            Object.assign(runCtx.msg, evt.msg);
            if (matchesActiveDesktopConv(trackKey, evt.conversationId)) {
              if (AG.state.activeConv !== runCtx.conv) {
                runCtx.conv.id = AG.state.activeConv.id;
                const activeMsg = AG.state.activeConv.messages?.find((m) => m.id === runCtx.msg.id);
                if (activeMsg) Object.assign(activeMsg, evt.msg);
              }
              scheduleIncrementalPatch(runCtx);
            }
          }
        } else if (evt.type === 'mobile:run-done') {
          const trackKey = AG.state.runIdToConvId.get(evt.runId) || evt.convId;
          const runCtx = AG.state.activeRuns.get(trackKey);
          if (runCtx) {
            clearRunScheduling(runCtx);
            if (evt.conversationId) runCtx.conv.conversationId = evt.conversationId;
            if (evt.msg) Object.assign(runCtx.msg, evt.msg);
            runCtx.msg.streaming = false;
            runCtx.msg.statusText = '';
            AG.state.activeRuns.delete(trackKey);
            AG.state.runIdToConvId.delete(runCtx.runId);
            syncLiveTicker();
            AG.syncOrchestrationPolling();
            AG.updateComposerControls();
            AG.renderConversationList();
            if (matchesActiveDesktopConv(trackKey, evt.conversationId)) {
              runCtx.conv.id = AG.state.activeConv.id;
              if (AG.state.activeConv !== runCtx.conv) {
                const activeMsg = AG.state.activeConv.messages?.find((m) => m.id === runCtx.msg.id);
                if (activeMsg) {
                  Object.assign(activeMsg, runCtx.msg);
                  await AG.patchAssistantMessage(AG.state.activeConv, activeMsg, true);
                } else {
                  AG.state.activeConv = runCtx.conv;
                  await AG.renderAllMessages(true);
                }
              } else {
                await AG.patchAssistantMessage(runCtx.conv, runCtx.msg, true);
              }
              AG.refreshWorkspaceGitBadge();
              AG.refreshOrchestrationBadge();
              if (AG.state.inspectorOpen) AG.refreshInspector(true);
            } else {
              AG.state.unreadConvIds.add(trackKey);
              AG.renderConversationList();
            }
            if (!evt.cancelled) AG.refreshQuota(false);
          } else if (matchesActiveDesktopConv(evt.convId, evt.conversationId)) {
            // Fallback reload if Desktop missed mobile:run-started
            const fresh = hydrateConvMessages(await AG.api.getConversation(AG.state.activeConv.id));
            if (fresh) {
              AG.state.activeConv = fresh;
              AG.updateComposerControls();
              AG.renderConversationList();
              await AG.renderAllMessages(true);
              AG.scrollToBottom(false);
            }
          }
          await AG.refreshConversationList();
        } else if (evt.type === 'mobile:conversations-changed') {
          if (evt.reason === 'delete' && evt.convId) {
            AG.state.activeRuns.delete(evt.convId);
            AG.state.messageQueues.delete(evt.convId);
            AG.state.unreadConvIds.delete(evt.convId);
            AG.state.scrollPositions.delete(evt.convId);
            if (loadLastActiveConvId() === evt.convId) saveLastActiveConvId('');
            syncLiveTicker();
            if (matchesActiveDesktopConv(evt.convId, evt.convId)) {
              AG.createNewChat();
            }
          } else if (evt.reason === 'batch-delete' && Array.isArray(evt.ids)) {
            for (const cid of evt.ids) {
              AG.state.activeRuns.delete(cid);
              AG.state.messageQueues.delete(cid);
              AG.state.unreadConvIds.delete(cid);
              AG.state.scrollPositions.delete(cid);
              if (loadLastActiveConvId() === cid) saveLastActiveConvId('');
            }
            syncLiveTicker();
            if (AG.state.activeConv && evt.ids.includes(AG.state.activeConv.id)) {
              AG.createNewChat();
            }
          }
          await AG.refreshConversationList();
        } else if (evt.type === 'mobile:settings-changed' && evt.settings) {
          const prevShowTools = Boolean(AG.state.settings.showToolSteps);
          AG.state.settings = { ...AG.state.settings, ...evt.settings };
          if (typeof evt.settings.orchestrationMode === 'boolean') {
            const isEmptyConv = !AG.state.activeConv || !AG.state.activeConv.messages?.length;
            if (isEmptyConv) {
              AG.state.orchestrationMode = evt.settings.orchestrationMode;
              if (AG.state.activeConv) AG.state.activeConv.orchestrationMode = evt.settings.orchestrationMode;
            }
          }
          AG.updateComposerControls();
          AG.populateSideChatModels?.();
          AG.updateSideChatControls?.();
          AG.syncOrchestrationPolling();
          if (Boolean(AG.state.settings.showToolSteps) !== prevShowTools) {
            AG.renderAllMessages(false);
          }
          if (AG.state.inspectorOpen && AG.state.inspectorTab === 'orchestration') {
            AG.refreshInspector(true);
          }
        } else if (evt.type === 'mobile:accounts-refresh-progress' && evt.progress) {
          const prog = evt.progress;
          AG.state.accountsRefreshProgress = prog.total ? { current: prog.current, total: prog.total } : null;
          if (Array.isArray(prog.accounts) && AG.state.accountsState) {
            AG.state.accountsState = { ...AG.state.accountsState, accounts: prog.accounts };
          }
          AG.renderAccountCard?.();
          if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal?.();
        } else if (evt.type === 'mobile:accounts-changed') {
          AG.state.accountsRefreshProgress = null;
          if (evt.state && evt.state.ok) {
            AG.state.accountsState = evt.state;
            AG.renderAccountCard?.();
            if (AG.els.accountsModal?.style.display === 'flex') {
              AG.renderAccountsModal?.();
            }
          } else {
            AG.refreshAccountsState?.(true);
          }
          if (evt.quota && evt.quota.ok) {
            AG.state.quota = evt.quota;
            AG.state.lastQuotaFetchAt = Date.now();
            AG.renderQuotaCard?.();
          } else {
            AG.refreshQuota?.(true);
          }
        } else if (evt.type === 'mobile:templates-changed' && Array.isArray(evt.templates)) {
          AG.state.promptTemplates = evt.templates;
          AG.renderTemplatesList();
          AG.state.skills = await AG.api.listSkills(AG.state.activeConv?.cwd || AG.state.settings.cwd);
        } else if (evt.type === 'orchestration:updated' && evt.orchestration) {
          if (matchesActiveDesktopConv(evt.convId, evt.swarmId)) {
            AG.state.orchestrationData = evt.orchestration;
            AG.updateComposerControls();
            AG.syncOrchestrationPolling();
            if (AG.state.inspectorOpen && AG.state.inspectorTab === 'orchestration') {
              AG.refreshInspector(true);
            } else {
              AG.refreshOrchestrationBadge();
            }
            const wp = AG.state.openWorkerPreview;
            if (wp && AG.els.previewModal.style.display === 'flex' && wp.workerConvId) {
              const member = evt.orchestration.members?.find((m) => m.conversationId === wp.workerConvId);
              if (!member || member.status === 'working' || (member.updatedAt && member.updatedAt !== wp.updatedAt)) {
                AG.openWorkerTranscriptPreview(wp.workerConvId, wp.memberName, wp.memberRole, { silent: true });
              }
            }
          }
        } else if (evt.type === 'orchestration:worker-done') {
          const msgTxt = evt.allDone
            ? `🏁 Swarm 全部 Workers 已完成（最新：@${evt.from}）`
            : `✅ Swarm Worker @${evt.from} 已汇报 [done]`;
          AG.showToast(msgTxt);
          AG.api.notify(
            `Antigravity 编排 · ${evt.title || 'Swarm'}`,
            `${msgTxt}\n${evt.text || ''}`,
            evt.convId || evt.swarmId || ''
          );
        }
      });
    }
  }

  async function init() {
    bindEvents();
    AG.bindAccountEvents?.();
    AG.bindSideChatEvents?.();
    AG.initPanelResizers();

    const data = await AG.api.getInitialData();
    AG.state.settings = data.settings || {};
    AG.state.orchestrationMode = Boolean(AG.state.settings.orchestrationMode);
    AG.state.agyPath = data.agyPath || '';
    AG.state.agyVersion = data.agyVersion || '';
    AG.state.models = data.models || [];
    AG.state.skills = data.skills || [];
    AG.state.promptTemplates = data.promptTemplates || [];
    AG.state.conversations = data.conversations || [];
    AG.state.promptHistory = data.promptHistory || [];

    applyTheme(AG.state.settings.theme || 'dark');
    if (AG.state.settings.uiZoom && AG.state.settings.uiZoom !== 1) {
      AG.applyUiZoom(AG.state.settings.uiZoom, { persist: false, toast: false });
    }
    applyWindowMaxState(Boolean(data.isMaximized));
    applySavedPanelWidths();
    AG.applySavedSideChatWidth?.();
    populateSettingsModels();
    AG.populateSideChatModels?.();
    AG.updateSideChatControls?.();
    AG.els.cliStatus.title = `CLI 路径: ${data.agyPath}${data.agyVersion ? ` (v${data.agyVersion})` : ''}`;

    const lastConvId = loadLastActiveConvId();
    const targetMeta = lastConvId
      ? AG.state.conversations.find((c) => c && (c.id === lastConvId || c.conversationId === lastConvId))
      : null;
    if (targetMeta) {
      await AG.openConversation(targetMeta.id);
      if (!AG.state.activeConv) AG.createNewChat({ preserveLastConv: true });
    } else {
      AG.createNewChat();
    }
    if (data.mobileBridge) {
      AG.updateMobileTitlebarBadge(data.mobileBridge.running, data.mobileBridge.clientCount || 0);
    }
    if (AG.state.settings.inspectorOpen) {
      await AG.setInspectorOpen(true, false);
    }
    AG.renderConversationList();

    // Fetch live account state & quota non-blockingly on startup
    AG.refreshAccountsState?.(false);
    AG.refreshQuota(true);
    setInterval(() => AG.refreshQuota(false), 5 * 60_000);
  }

  init();
})();

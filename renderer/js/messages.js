(function () {
  const AG = (window.AG = window.AG || {});

  function isNearBottom(threshold = 130) {
    const vp = AG.els.messagesViewport;
    return vp.scrollHeight - vp.scrollTop - vp.clientHeight < threshold;
  }

  let activePinCleanup = null;

  AG.cancelPinScrollToBottom = function cancelPinScrollToBottom() {
    if (typeof activePinCleanup === 'function') {
      activePinCleanup();
      activePinCleanup = null;
    }
  };

  AG.scrollToBottom = function scrollToBottom(smooth = false) {
    const vp = AG.els.messagesViewport;
    if (!vp) return;
    if (smooth) {
      vp.scrollTo({ top: vp.scrollHeight, behavior: 'smooth' });
    } else {
      vp.scrollTop = vp.scrollHeight;
    }
    AG.updateScrollBottomButton();
  };

  // Keep viewport pinned to the true bottom across post-mount layout frames & async image decodes,
  // cancelling immediately as soon as the user interacts or switches conversations.
  AG.pinScrollToBottom = function pinScrollToBottom(guardFn) {
    AG.cancelPinScrollToBottom();
    const vp = AG.els.messagesViewport;
    const inner = AG.els.messagesInner;
    if (!vp) return;
    let active = true;
    const imgHandlers = [];
    let raf1 = 0;
    let raf2 = 0;
    let timer = null;

    const cleanup = () => {
      if (!active) return;
      active = false;
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      if (timer) clearTimeout(timer);
      vp.removeEventListener('wheel', cleanup);
      vp.removeEventListener('pointerdown', cleanup);
      vp.removeEventListener('touchstart', cleanup);
      for (const [img, fn] of imgHandlers) {
        img.removeEventListener('load', fn);
        img.removeEventListener('error', fn);
      }
      if (activePinCleanup === cleanup) activePinCleanup = null;
    };
    activePinCleanup = cleanup;

    const apply = () => {
      if (!active) return;
      if (typeof guardFn === 'function' && !guardFn()) {
        cleanup();
        return;
      }
      vp.scrollTop = vp.scrollHeight;
      AG.updateScrollBottomButton();
    };

    vp.addEventListener('wheel', cleanup, { passive: true });
    vp.addEventListener('pointerdown', cleanup, { passive: true });
    vp.addEventListener('touchstart', cleanup, { passive: true });

    apply();
    raf1 = requestAnimationFrame(() => {
      raf1 = 0;
      apply();
      raf2 = requestAnimationFrame(() => {
        raf2 = 0;
        apply();
      });
    });

    if (inner) {
      const imgs = inner.querySelectorAll('img');
      for (const img of imgs) {
        if (!img.complete) {
          const onImg = () => apply();
          img.addEventListener('load', onImg, { once: true });
          img.addEventListener('error', onImg, { once: true });
          imgHandlers.push([img, onImg]);
        }
      }
    }
    timer = setTimeout(cleanup, 1200);
  };

  AG.updateScrollBottomButton = function updateScrollBottomButton() {
    const vp = AG.els.messagesViewport;
    const hasOverflow = vp.scrollHeight - vp.clientHeight > 160;
    const away = vp.scrollHeight - vp.clientHeight - vp.scrollTop > 160;
    const btn = AG.els.btnScrollBottom;
    btn.style.display = hasOverflow && away ? 'inline-flex' : 'none';
    if (hasOverflow && away) {
      const isLive = Boolean(AG.state.activeConv && AG.state.activeRuns.has(AG.state.activeConv.id));
      btn.classList.toggle('is-live', isLive);
      const lbl = btn.querySelector('span');
      if (lbl) lbl.textContent = isLive ? '新内容 · 回到底部' : '回到底部';
    }
  };

  const renderedToolMap = new Map();
  const lazyToolGroupsMap = new Map();
  const thinkingTextMap = new Map();

  const INITIAL_RENDER_WINDOW = 30;
  const WINDOW_THRESHOLD = 40;

  AG.ensureThinkingBodyPopulated = function ensureThinkingBodyPopulated(cardEl) {
    if (!cardEl) return;
    const bodyEl = cardEl.querySelector(':scope > .thinking-body');
    if (!bodyEl || bodyEl.dataset.lazy !== '1') return;
    const key = cardEl.dataset.thinkingKey || cardEl.dataset.blockKey || '';
    const fullText = thinkingTextMap.get(key);
    if (typeof fullText === 'string') {
      bodyEl.textContent = fullText;
    }
    delete bodyEl.dataset.lazy;
  };

  AG.ensureToolStackPopulated = function ensureToolStackPopulated(stackEl) {
    if (!stackEl || stackEl.dataset.cardsLazy !== '1') return;
    const entry = lazyToolGroupsMap.get(stackEl.dataset.blockKey);
    delete stackEl.dataset.cardsLazy;
    if (!entry || !Array.isArray(entry.group) || entry.group.length === 0) return;
    const frag = document.createDocumentFragment();
    for (const { block, idx } of entry.group) {
      const toolKey = `${entry.msgId}-b${idx}`;
      const existingCard = stackEl.querySelector(`:scope > .tool-card[data-tool-key="${CSS.escape(toolKey)}"]`);
      if (existingCard) continue;
      frag.appendChild(createElementFromHtml(buildToolCardHtml(block.tool, toolKey, false)));
    }
    stackEl.appendChild(frag);
  };

  AG.isUpdateStepsTool = function isUpdateStepsTool(tool) {
    return /^(?:[a-z0-9_]+:)?update_steps$/i.test(String(tool?.name || '').trim());
  };

  AG.extractStepsFromTool = function extractStepsFromTool(tool) {
    if (!tool || !AG.isUpdateStepsTool(tool)) return null;
    let params = tool.parameters;
    if (typeof params === 'string') {
      try { params = JSON.parse(params); } catch { return null; }
    }
    if (!params || typeof params !== 'object') return null;
    let rawSteps = params.steps;
    if (typeof rawSteps === 'string') {
      try { rawSteps = JSON.parse(rawSteps); } catch { return null; }
    }
    if (!Array.isArray(rawSteps) || rawSteps.length === 0) return null;
    const validStatuses = new Set(['done', 'in_progress', 'pending', 'failed', 'skipped']);
    const normalized = rawSteps
      .filter((s) => s && typeof s === 'object' && String(s.title || '').trim())
      .map((s) => {
        const st = String(s.status || 'pending').toLowerCase().trim();
        return {
          title: String(s.title || '').trim(),
          status: validStatuses.has(st) ? st : 'pending'
        };
      });
    return normalized.length > 0 ? normalized : null;
  };

  AG.getLatestMessageSteps = function getLatestMessageSteps(msg) {
    const blocks = AG.ensureMessageBlocks(msg);
    let latest = null;
    let firstIdx = -1;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.type !== 'tool') continue;
      const steps = AG.extractStepsFromTool(b.tool);
      if (steps) {
        if (firstIdx < 0) firstIdx = i;
        latest = steps;
      }
    }
    if (!latest && Array.isArray(msg?.tools)) {
      for (const t of msg.tools) {
        const steps = AG.extractStepsFromTool(t);
        if (steps) latest = steps;
      }
    }
    return latest ? { steps: latest, firstIdx } : null;
  };

  AG.formatActiveStepStatusText = function formatActiveStepStatusText(steps) {
    if (!Array.isArray(steps) || steps.length === 0) return '';
    const inProgIndices = [];
    for (let i = 0; i < steps.length; i++) {
      if (steps[i].status === 'in_progress') inProgIndices.push(i);
    }
    if (inProgIndices.length > 0) {
      const firstIdx = inProgIndices[0];
      const extra = inProgIndices.length > 1 ? ` 等 ${inProgIndices.length} 项` : '';
      return `步骤 ${firstIdx + 1}/${steps.length}：${steps[firstIdx].title}${extra}`;
    }
    const doneCnt = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
    if (doneCnt >= steps.length) {
      return `已完成全部 ${steps.length} 个步骤，正在整理回复…`;
    }
    return `执行进度 ${doneCnt}/${steps.length}…`;
  };

  function hasCompletedNormalReply(msg) {
    if (!msg || msg.streaming || msg.error) return false;
    const plain = typeof AG.getAssistantPlainMarkdown === 'function'
      ? AG.getAssistantPlainMarkdown(msg)
      : String(msg.text || '');
    const trimmed = String(plain || '').trim();
    if (!trimmed) return false;
    if (/已手动停止生成/.test(trimmed)) return false;
    return true;
  }

  function getStepsFingerprint(steps, streaming, isReplied) {
    return `${streaming ? 1 : 0}|${isReplied ? 1 : 0}|` + (steps || []).map((s) => `${s.status}:${s.title}`).join('||');
  }

  function buildTaskStepsCardHtml(steps, blockKey, isStreaming, isCollapsed, isReplied = false) {
    const total = steps.length;
    const doneCnt = steps.filter((s) => s.status === 'done').length;
    const skippedCnt = steps.filter((s) => s.status === 'skipped').length;
    const failedCnt = steps.filter((s) => s.status === 'failed').length;
    const inProgCnt = steps.filter((s) => s.status === 'in_progress').length;
    const completedCnt = doneCnt + skippedCnt;
    const allDone = completedCnt >= total && failedCnt === 0 && inProgCnt === 0;
    const isRepliedUnsynced = Boolean(!isStreaming && isReplied && !allDone && failedCnt === 0);
    const pct = total > 0 ? Math.round((completedCnt / total) * 100) : 0;

    const headTitle = allDone
      ? '执行步骤'
      : isStreaming && inProgCnt > 0
      ? '正在执行'
      : '执行步骤';
    const progressText = allDone
      ? `已完成 ${total}/${total}`
      : failedCnt > 0
      ? `已完成 ${completedCnt}/${total} · ${failedCnt} 异常`
      : isRepliedUnsynced
      ? `本轮已回复 · 清单停在 ${completedCnt}/${total}`
      : `已完成 ${completedCnt}/${total}`;
    const pillCls = allDone ? 'is-done' : failedCnt > 0 ? 'is-fail' : isRepliedUnsynced ? 'is-settled' : '';

    const rowsHtml = steps
      .map((s, idx) => {
        const st = s.status;
        let iconHtml = '';
        let badgeHtml = '';
        let itemExtraCls = '';
        if (st === 'done') {
          iconHtml = '<span class="ts-icon st-done" aria-label="已完成"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>';
        } else if (st === 'in_progress') {
          if (isStreaming) {
            iconHtml = '<span class="ts-icon st-running" aria-label="进行中"><span class="ts-spin"></span></span>';
            badgeHtml = '<span class="ts-badge st-running">进行中</span>';
          } else if (isRepliedUnsynced) {
            itemExtraCls = ' is-settled';
            iconHtml = '<span class="ts-icon st-settled" aria-label="未同步"></span>';
            badgeHtml = '<span class="ts-badge st-settled" title="本轮已正常输出回复，模型未补调收尾步骤更新">未同步</span>';
          } else {
            iconHtml = '<span class="ts-icon st-paused" aria-label="未完结"></span>';
            badgeHtml = '<span class="ts-badge st-running">未完结</span>';
          }
        } else if (st === 'failed') {
          iconHtml = '<span class="ts-icon st-failed" aria-label="失败">✕</span>';
          badgeHtml = '<span class="ts-badge st-failed">失败</span>';
        } else if (st === 'skipped') {
          iconHtml = '<span class="ts-icon st-skipped" aria-label="已跳过">—</span>';
          badgeHtml = '<span class="ts-badge st-skipped">已跳过</span>';
        } else {
          iconHtml = '<span class="ts-icon st-pending" aria-label="待执行"></span>';
        }
        return `<div class="ts-item st-${AG.escapeHtml(st)}${itemExtraCls}">
          ${iconHtml}
          <span class="ts-idx">${idx + 1}.</span>
          <span class="ts-title">${AG.escapeHtml(s.title)}</span>
          ${badgeHtml}
        </div>`;
      })
      .join('');

    const fp = getStepsFingerprint(steps, isStreaming, isReplied);
    return `<div class="task-steps-card ${allDone ? 'is-complete' : ''} ${isRepliedUnsynced ? 'is-settled' : ''} ${isStreaming && inProgCnt > 0 ? 'is-live' : ''} ${isCollapsed ? 'collapsed' : ''}" data-block-key="${AG.escapeHtml(blockKey)}" data-steps-fp="${AG.escapeHtml(fp)}">
      <div class="ts-header" data-toggle-steps="1" tabindex="0" role="button" aria-expanded="${isCollapsed ? 'false' : 'true'}">
        <div class="ts-head-left">
          <span class="ts-head-icon">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
          </span>
          <span class="ts-head-title">${AG.escapeHtml(headTitle)}</span>
          <span class="ts-head-pill ${pillCls}">${AG.escapeHtml(progressText)}</span>
        </div>
        <button type="button" class="ts-toggle-btn" data-toggle-steps="1">${isCollapsed ? '展开' : '收起'}</button>
      </div>
      <div class="ts-progress-track"><div class="ts-progress-fill ${allDone ? 'is-done' : isRepliedUnsynced ? 'is-settled' : ''}" style="width:${pct}%"></div></div>
      <div class="ts-list">${rowsHtml}</div>
    </div>`;
  }

  function getToolFingerprint(tool) {
    const pSize = tool.parameters
      ? typeof tool.parameters === 'string'
        ? tool.parameters.length
        : Object.keys(tool.parameters).length
      : 0;
    return `${tool.state || ''}|${tool.name || ''}|${tool.duration || ''}|${(tool.output || '').length}|${tool._rev || 0}|${pSize}`;
  }

  AG.buildToolDetailsHtml = function buildToolDetailsHtml(tool) {
    if (!tool) return '';
    const diffHtml = AG.renderToolDiffHtml(tool);
    const paramsHtml =
      tool.parameters && !diffHtml
        ? `<div class="tool-detail-label">参数</div><pre>${AG.escapeHtml(
            typeof tool.parameters === 'string' ? tool.parameters : JSON.stringify(tool.parameters, null, 2)
          )}</pre>`
        : tool.parameters && diffHtml
        ? `<details class="tool-raw-params"><summary>查看原始参数 JSON</summary><pre>${AG.escapeHtml(
            JSON.stringify(tool.parameters, null, 2)
          )}</pre></details>`
        : '';

    const outputHtml = tool.output
      ? `<div class="tool-detail-row">
           <span class="tool-detail-label">输出</span>
           <button class="tool-copy-out-btn" data-copy-tool-out="1" title="复制输出结果">复制输出</button>
         </div>
         <pre class="tool-output-pre">${AG.escapeHtml(tool.output)}</pre>`
      : '';

    return `${diffHtml}${paramsHtml}${outputHtml}`;
  };

  AG.ensureToolDetailsPopulated = function ensureToolDetailsPopulated(cardEl) {
    if (!cardEl) return;
    const detailsEl = cardEl.querySelector(':scope > .tool-details');
    if (!detailsEl || detailsEl.dataset.lazy !== '1') return;
    const tool = renderedToolMap.get(cardEl.dataset.toolKey);
    detailsEl.innerHTML = AG.buildToolDetailsHtml(tool);
    delete detailsEl.dataset.lazy;
  };

  function buildToolCardHtml(tool, toolKey, isOpen) {
    renderedToolMap.set(toolKey, tool);
    const cat = AG.getToolCategory(tool.name);
    const isActive = tool.state === 'ACTIVE';
    const isCancelled = tool.state === 'CANCELLED';
    const summary = AG.summarizeToolParams(tool);
    const filePath = AG.extractToolFilePath(tool);
    const dur = tool.duration
      ? `${tool.duration.toFixed(1)}s`
      : isActive && tool.startedAt
      ? `${((Date.now() - tool.startedAt) / 1000).toFixed(1)}s`
      : '';

    const detailsInner = isOpen ? AG.buildToolDetailsHtml(tool) : '';
    const lazyAttr = isOpen ? '' : ' data-lazy="1"';

    const openFileBtn = filePath
      ? `<button class="tool-file-btn" data-preview-path="${AG.escapeHtml(filePath)}" title="预览文件：${AG.escapeHtml(filePath)}">预览</button>
         <button class="tool-file-btn" data-reveal-path="${AG.escapeHtml(filePath)}" title="在资源管理器中定位：${AG.escapeHtml(filePath)}">定位</button>`
      : '';

    const stateIcon = isActive
      ? '<span class="tool-spinner"></span>'
      : isCancelled
      ? '<span class="tool-cancel-icon" title="已中止">✕</span>'
      : '<span class="tool-done-icon"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg></span>';

    const startedAttr = isActive && tool.startedAt ? ` data-tool-started="${tool.startedAt}"` : '';

    return `<div class="tool-card ${isOpen ? 'open' : ''} ${isActive ? 'running' : ''}" data-tool-key="${AG.escapeHtml(toolKey)}" data-tool-fp="${AG.escapeHtml(getToolFingerprint(tool))}" data-tool-kind="${cat.kind}">
      <div class="tool-header" tabindex="0" role="button" aria-expanded="${isOpen ? 'true' : 'false'}">
        ${stateIcon}
        <span class="tool-cat-badge kind-${cat.kind}">${cat.icon}<span>${cat.label}</span></span>
        <span class="tool-name">${AG.escapeHtml(tool.name || 'tool')}</span>
        <span class="tool-summary" title="${AG.escapeHtml(summary)}">${AG.escapeHtml(summary)}</span>
        ${openFileBtn}
        ${dur ? `<span class="tool-duration"${startedAttr}>${dur}</span>` : ''}
        <svg class="tool-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
      </div>
      <div class="tool-details"${lazyAttr}>${detailsInner}</div>
    </div>`;
  }

  function buildThinkingBlockHtml(block, blockKey, isOpen, previewSource = '', thinkCount = 1) {
    const fullText = String(block.text || '');
    thinkingTextMap.set(blockKey, fullText);
    const rawPrev = previewSource || fullText;
    const preview = String(rawPrev).replace(/\s+/g, ' ').slice(0, 72);
    const titleText = thinkCount > 1 ? `思考过程 (${thinkCount} 段)` : '思考过程';
    const bodyInner = isOpen ? AG.escapeHtml(fullText) : '';
    const lazyAttr = isOpen ? '' : ' data-lazy="1"';
    return `<div class="thinking-card ${isOpen ? 'open' : ''}" data-thinking-key="${AG.escapeHtml(blockKey)}" data-block-key="${AG.escapeHtml(blockKey)}" data-text-len="${fullText.length}">
      <div class="thinking-header" tabindex="0" role="button" aria-expanded="${isOpen ? 'true' : 'false'}">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24 2.5 2.5 0 0 1 1.98-3A2.5 2.5 0 0 1 9.5 2Z"/><path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24 2.5 2.5 0 0 0-1.98-3A2.5 2.5 0 0 0 14.5 2Z"/></svg>
        <span class="thinking-title">${titleText}</span>
        <span class="thinking-preview">${AG.escapeHtml(preview)}${rawPrev.length > 72 ? '…' : ''}</span>
        <svg class="tool-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
      </div>
      <div class="thinking-body"${lazyAttr}>${bodyInner}</div>
    </div>`;
  }

  function extractMessageTouchedFiles(msg) {
    if (!msg || msg.role !== 'assistant') return [];
    const blocks = AG.ensureMessageBlocks(msg);
    const map = new Map();
    for (const b of blocks) {
      if (b.type !== 'tool' || !b.tool) continue;
      const name = String(b.tool.name || '').toLowerCase();
      if (!/write|edit|replace|patch|notebook_edit/.test(name)) continue;
      const fp = AG.extractToolFilePath(b.tool);
      if (!fp) continue;
      const key = AG.normalizePathKey(fp);
      const action = /write/.test(name) ? 'W' : 'E';
      const prev = map.get(key);
      map.set(key, {
        fullPath: fp,
        name: AG.folderBaseName(fp) || fp,
        action: prev?.action === 'W' ? 'W' : action,
        count: (prev?.count || 0) + 1
      });
    }
    return Array.from(map.values());
  }

  function buildMsgTouchedFilesHtml(msg) {
    if (msg.streaming) return '';
    const touched = extractMessageTouchedFiles(msg);
    if (touched.length === 0) return '';
    const maxShown = 10;
    const shown = touched.slice(0, maxShown);
    const extra = touched.length - shown.length;
    const chipsHtml = shown
      .map(
        (f) => `<span class="mtf-chip">
          <button type="button" class="mtf-file-btn" data-preview-path="${AG.escapeHtml(f.fullPath)}" title="点击预览文件：${AG.escapeHtml(f.fullPath)}">
            <span class="mtf-act act-${f.action}">${f.action === 'W' ? '写' : '改'}</span>
            <span class="mtf-name">${AG.escapeHtml(f.name)}</span>
            ${f.count > 1 ? `<span class="mtf-cnt">×${f.count}</span>` : ''}
          </button>
          <button type="button" class="mtf-loc-btn" data-reveal-path="${AG.escapeHtml(f.fullPath)}" title="在资源管理器中定位：${AG.escapeHtml(f.fullPath)}" aria-label="在资源管理器中定位">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
          </button>
        </span>`
      )
      .join('');
    const moreHtml = extra > 0 ? `<span class="mtf-more">+${extra} 个文件</span>` : '';
    return `<div class="msg-touched-files">
      <span class="mtf-label">本轮改动 (${touched.length})</span>
      <div class="mtf-list">${chipsHtml}${moreHtml}</div>
    </div>`;
  }

  function buildAssistantFooterHtml(msg, msgIdx) {
    if (msg.streaming) return '';
    const metaParts = [];
    if (msg.model) metaParts.push(AG.getModelLabel(msg.model));
    if (msg.duration) metaParts.push(`${msg.duration.toFixed(1)}s`);
    let usageTitle = '';
    if (msg.usage) {
      const u = msg.usage;
      metaParts.push(`↑${AG.formatNumber(u.input_tokens)} ↓${AG.formatNumber(u.output_tokens)}`);
      if (u.cache_read_tokens) metaParts.push(`缓存 ${AG.formatNumber(u.cache_read_tokens)}`);
      if (u.thinking_tokens) metaParts.push(`思考 ${AG.formatNumber(u.thinking_tokens)}`);
      usageTitle = `输入: ${u.input_tokens || 0} | 缓存读取: ${u.cache_read_tokens || 0} | 输出: ${u.output_tokens || 0} | 思考: ${u.thinking_tokens || 0}`;
    }
    const clock = AG.formatClockTime(msg.timestamp);
    if (clock) metaParts.push(clock);

    const touchedBarHtml = buildMsgTouchedFilesHtml(msg);

    return `${touchedBarHtml}<div class="msg-footer">
      <span title="${AG.escapeHtml(usageTitle)}">${AG.escapeHtml(metaParts.join(' · '))}</span>
      <div class="msg-footer-actions">
        ${
          AG.getAssistantPlainMarkdown(msg)
            ? `<button class="msg-footer-btn" data-copy-msg="${msgIdx}" title="复制 Markdown 回复">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                复制
              </button>`
            : ''
        }
        <button class="msg-footer-btn" data-regenerate-msg="${msgIdx}" title="重新生成此条回复">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
          重新生成
        </button>
        <button class="msg-footer-btn" data-fork-msg="${msgIdx}" title="从此处分叉出独立的新对话（保留截至本回合上下文）">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v1a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V9"/><path d="M12 12v3"/></svg>
          分叉
        </button>
        <button class="msg-footer-btn" data-sidechat-ask="${msgIdx}" title="在右侧伴随侧边聊天中基于此回复旁路追问（不打断主对话）">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
          侧边追问
        </button>
      </div>
    </div>`;
  }

  function buildUserAttachmentsHtml(msg) {
    if (!Array.isArray(msg.attachments) || msg.attachments.length === 0) return '';
    return `<div class="msg-user-attachments">
      ${msg.attachments
        .map((a) => {
          const displayName = a.name || a.path.split(/[\\/]/).pop();
          if (a.isImage && a.previewUrl) {
            return `<div class="msg-attach-img" data-lightbox-src="${AG.escapeHtml(a.previewUrl)}" data-lightbox-type="image" data-lightbox-path="${AG.escapeHtml(a.path)}" data-lightbox-name="${AG.escapeHtml(displayName)}" title="点击放大预览：${AG.escapeHtml(displayName)}">
              <img src="${AG.escapeHtml(a.previewUrl)}" alt="${AG.escapeHtml(displayName)}" />
              <span>${AG.escapeHtml(displayName)}</span>
            </div>`;
          }
          const isVideo = Boolean(a.isVideo || AG.isVideoPath?.(a.name || a.path));
          if (isVideo && a.path) {
            const videoUrl = a.previewUrl || AG.toLocalFileUrl?.(a.path) || '';
            const sizeMeta = a.size ? ` · ${AG.formatFileSize(a.size)}` : '';
            return `<button type="button" class="msg-attach-video" data-lightbox-src="${AG.escapeHtml(videoUrl)}" data-lightbox-type="video" data-lightbox-path="${AG.escapeHtml(a.path)}" data-lightbox-name="${AG.escapeHtml(displayName)}" title="点击播放视频：${AG.escapeHtml(a.path)}">
              <span class="msg-attach-video-badge"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg></span>
              <span class="msg-attach-video-meta">
                <span class="msg-attach-video-name">${AG.escapeHtml(displayName)}</span>
                <span class="msg-attach-video-sub">视频${AG.escapeHtml(sizeMeta)} · 点击播放</span>
              </span>
            </button>`;
          }
          return `<button class="msg-attach-file" data-preview-path="${AG.escapeHtml(a.path)}" title="点击预览文件：${AG.escapeHtml(a.path)}">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            <span>${AG.escapeHtml(displayName)}</span>
          </button>`;
        })
        .join('')}
    </div>`;
  }

  // Group blocks into logical render units with stable keys.
  // - Elevates `update_steps` into a single live `task-steps` checklist card at its first occurrence.
  // - When `showToolSteps` is OFF (default), merges repeated thinking & raw tool calls within each
  //   non-text execution phase into 1 thinking card + 1 quiet raw-tool summary row so the chat stays clean.
  function groupBlocks(msg) {
    const blocks = AG.ensureMessageBlocks(msg);
    const showToolSteps = Boolean(AG.state.settings?.showToolSteps);
    const stepsInfo = AG.getLatestMessageSteps(msg);
    const units = [];
    let stepsEmitted = false;

    if (!showToolSteps) {
      let i = 0;
      while (i < blocks.length) {
        const b = blocks[i];
        if (b.type === 'text') {
          units.push({ kind: 'text', key: `${msg.id}-m${i}`, block: b, idx: i });
          i++;
        } else if (b.type === 'checkpoint') {
          units.push({ kind: 'checkpoint', key: `${msg.id}-cp${i}`, block: b, idx: i });
          i++;
        } else if (b.type === 'thinking' || b.type === 'tool') {
          const phaseStart = i;
          const thinkTexts = [];
          const rawTools = [];
          let containsFirstSteps = false;
          while (i < blocks.length && (blocks[i].type === 'thinking' || blocks[i].type === 'tool')) {
            const cur = blocks[i];
            if (cur.type === 'thinking') {
              const t = String(cur.text || '').trim();
              if (t) thinkTexts.push(t);
            } else if (cur.type === 'tool') {
              if (AG.isUpdateStepsTool(cur.tool)) {
                if (stepsInfo && i === stepsInfo.firstIdx) containsFirstSteps = true;
              } else {
                rawTools.push({ block: cur, idx: i });
              }
            }
            i++;
          }
          if (thinkTexts.length > 0) {
            units.push({
              kind: 'thinking',
              key: `${msg.id}-pt${phaseStart}`,
              block: { type: 'thinking', text: thinkTexts.join('\n\n') },
              previewText: thinkTexts[thinkTexts.length - 1],
              thinkCount: thinkTexts.length
            });
          }
          if (containsFirstSteps && stepsInfo && !stepsEmitted) {
            stepsEmitted = true;
            units.push({
              kind: 'task-steps',
              key: `${msg.id}-steps`,
              steps: stepsInfo.steps
            });
          }
          if (rawTools.length > 0) {
            units.push({
              kind: 'tool-group',
              key: `${msg.id}-ptg${phaseStart}`,
              group: rawTools,
              quiet: true
            });
          }
        } else {
          i++;
        }
      }
      if (stepsInfo && !stepsEmitted) {
        units.unshift({ kind: 'task-steps', key: `${msg.id}-steps`, steps: stepsInfo.steps });
      }
      return units;
    }

    let i = 0;
    while (i < blocks.length) {
      const b = blocks[i];
      if (b.type === 'tool') {
        const startIdx = i;
        const group = [];
        let containsFirstSteps = false;
        while (i < blocks.length && blocks[i].type === 'tool') {
          if (AG.isUpdateStepsTool(blocks[i].tool)) {
            if (stepsInfo && i === stepsInfo.firstIdx) containsFirstSteps = true;
          } else {
            group.push({ block: blocks[i], idx: i });
          }
          i++;
        }
        if (containsFirstSteps && stepsInfo && !stepsEmitted) {
          stepsEmitted = true;
          units.push({ kind: 'task-steps', key: `${msg.id}-steps`, steps: stepsInfo.steps });
        }
        if (group.length > 0) {
          units.push({ kind: 'tool-group', key: `${msg.id}-tg${startIdx}`, group, quiet: false });
        }
      } else if (b.type === 'thinking') {
        units.push({ kind: 'thinking', key: `${msg.id}-t${i}`, block: b, idx: i });
        i++;
      } else if (b.type === 'checkpoint') {
        units.push({ kind: 'checkpoint', key: `${msg.id}-cp${i}`, block: b, idx: i });
        i++;
      } else if (b.type === 'text') {
        units.push({ kind: 'text', key: `${msg.id}-m${i}`, block: b, idx: i });
        i++;
      } else {
        i++;
      }
    }
    if (stepsInfo && !stepsEmitted) {
      units.unshift({ kind: 'task-steps', key: `${msg.id}-steps`, steps: stepsInfo.steps });
    }
    return units;
  }

  function createElementFromHtml(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html.trim();
    return tpl.content.firstElementChild;
  }

  function summarizeToolGroupBreakdown(group) {
    const counts = new Map();
    for (const { block } of group) {
      const cat = AG.getToolCategory(block.tool?.name);
      counts.set(cat.label, (counts.get(cat.label) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([lbl, n]) => `${lbl} ${n}`)
      .join(' · ');
  }

  function buildErrorBoxHtml(errorText, msgIdx, msg = null) {
    if (!errorText) return '';
    const isAuthErr = Boolean(msg?.authError || (typeof AG.isAuthErrorText === 'function' && AG.isAuthErrorText(errorText)));
    const isValidation = Boolean(
      msg?.authReason === 'validation_required' ||
      msg?.authValidationUrl ||
      /validation_required|validation_url|verify\s+your\s+account|安全验证|eligibility\s+check\s+failed|accounts\.google\.com\/v3\/signin\/continue/i.test(errorText)
    );
    const reauthLabel = isValidation ? '🌐 网页验证' : '🌐 网页重登';
    const reauthTitle = isValidation
      ? '在浏览器打开 Google 安全验证页，验证通过后自动刷新状态'
      : '在浏览器重新登录当前账号，登录完成后自动刷新状态';
    const authActions = isAuthErr
      ? `<button class="msg-auth-btn" data-auth-reauth-web="${msgIdx}" title="${reauthTitle}">${reauthLabel}</button>
        <button class="msg-auth-switch-btn" data-auth-switch-msg="${msgIdx}" title="打开账号管理切换其他账号或粘贴 RT">🔁 切换账号</button>`
      : '';
    return `<div class="msg-error">
      <div class="msg-error-text">${AG.escapeHtml(errorText)}</div>
      <div class="msg-error-actions">
        ${authActions}
        <button class="msg-retry-btn" data-retry-error-msg="${msgIdx}" title="移除报错并重新发送">↻ 重试</button>
      </div>
    </div>`;
  }

  // Granular block-level reconciliation inside a single assistant `.msg-blocks` container.
  // Never wipes or re-renders already-settled text blocks, thinking blocks, or completed tool cards!
  async function reconcileAssistantBlocks(blocksEl, conv, msg, shouldAbort) {
    const units = groupBlocks(msg);
    const desiredKeys = new Set(units.map((u) => u.key));

    // Remove stale children not in desiredKeys
    for (const child of Array.from(blocksEl.children)) {
      if (!desiredKeys.has(child.dataset.blockKey)) {
        child.remove();
      }
    }

    for (let uIdx = 0; uIdx < units.length; uIdx++) {
      if (shouldAbort && shouldAbort()) return;
      const unit = units[uIdx];
      let existing = blocksEl.querySelector(`:scope > [data-block-key="${CSS.escape(unit.key)}"]`);

      if (unit.kind === 'text') {
        const text = unit.block.text || '';
        const sig = `${text.length}:${text.slice(-36)}`;
        if (existing && existing.dataset.textSig === sig) {
          continue; // Unchanged text block — zero DOM touch!
        }
        const isStreamingTail = Boolean(msg.streaming && uIdx === units.length - 1);
        const mdHtml = text
          ? await AG.getRenderedMarkdown(text, { cache: !isStreamingTail, streaming: isStreamingTail })
          : '';
        if (!AG.state.activeConv || AG.state.activeConv.id !== conv.id) return;
        if (shouldAbort && shouldAbort()) return;
        if (!existing) {
          existing = document.createElement('div');
          existing.className = 'markdown-body';
          existing.dataset.blockKey = unit.key;
          blocksEl.appendChild(existing);
        }
        existing.dataset.textSig = sig;
        existing.innerHTML = mdHtml;
        if (!isStreamingTail && existing.isConnected && existing.querySelector('.mermaid-block')) {
          AG.renderMermaidInContainer?.(existing);
        }
      } else if (unit.kind === 'thinking') {
        const text = unit.block.text || '';
        const lenStr = String(text.length);
        thinkingTextMap.set(unit.key, text);
        if (existing && existing.dataset.textLen === lenStr) {
          continue; // Unchanged thinking block!
        }
        if (existing) {
          // Update collapsed or open thinking card in place (zero subtree teardown during streaming!)
          existing.dataset.textLen = lenStr;
          const thinkCount = unit.thinkCount || 1;
          const titleEl = existing.querySelector(':scope > .thinking-header > .thinking-title');
          if (titleEl) {
            const nextTitle = thinkCount > 1 ? `思考过程 (${thinkCount} 段)` : '思考过程';
            if (titleEl.textContent !== nextTitle) titleEl.textContent = nextTitle;
          }
          const rawPrev = unit.previewText || text;
          const preview = String(rawPrev).replace(/\s+/g, ' ').slice(0, 72);
          const nextPrev = `${preview}${rawPrev.length > 72 ? '…' : ''}`;
          const prevEl = existing.querySelector(':scope > .thinking-header > .thinking-preview');
          if (prevEl && prevEl.textContent !== nextPrev) prevEl.textContent = nextPrev;
          const bodyEl = existing.querySelector(':scope > .thinking-body');
          if (bodyEl) {
            if (existing.classList.contains('open')) {
              bodyEl.textContent = text;
              delete bodyEl.dataset.lazy;
            } else {
              bodyEl.dataset.lazy = '1';
              if (bodyEl.textContent) bodyEl.textContent = '';
            }
          }
        } else {
          const nextEl = createElementFromHtml(
            buildThinkingBlockHtml(unit.block, unit.key, false, unit.previewText || '', unit.thinkCount || 1)
          );
          blocksEl.appendChild(nextEl);
        }
      } else if (unit.kind === 'task-steps') {
        const isReplied = hasCompletedNormalReply(msg);
        const fp = getStepsFingerprint(unit.steps, Boolean(msg.streaming), isReplied);
        if (existing && existing.dataset.stepsFp === fp) {
          continue;
        }
        const total = unit.steps.length;
        const completedCnt = unit.steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
        const failedCnt = unit.steps.filter((s) => s.status === 'failed').length;
        const inProgCnt = unit.steps.filter((s) => s.status === 'in_progress').length;
        const allDone = completedCnt >= total && failedCnt === 0 && inProgCnt === 0;
        const isRepliedUnsynced = Boolean(!msg.streaming && isReplied && !allDone && failedCnt === 0);
        const userToggled = existing?.dataset.userToggled === '1';
        const isCollapsed = userToggled
          ? existing.classList.contains('collapsed')
          : isRepliedUnsynced;
        const nextEl = createElementFromHtml(
          buildTaskStepsCardHtml(unit.steps, unit.key, Boolean(msg.streaming), isCollapsed, isReplied)
        );
        if (userToggled) nextEl.dataset.userToggled = '1';
        if (existing) existing.replaceWith(nextEl);
        else blocksEl.appendChild(nextEl);
      } else if (unit.kind === 'checkpoint') {
        if (existing) continue;
        const cpEl = createElementFromHtml(`<div class="checkpoint-divider" data-block-key="${AG.escapeHtml(unit.key)}">
          <span class="checkpoint-pill">✦ ${AG.escapeHtml(unit.block.text || '上下文已压缩并生成摘要检查点')}</span>
        </div>`);
        blocksEl.appendChild(cpEl);
      } else if (unit.kind === 'tool-group') {
        const activeCount = unit.group.filter((g) => g.block.tool?.state === 'ACTIVE').length;
        const defaultShowTools = Boolean(AG.state.settings?.showToolSteps);
        const canCollapseStack = true;
        let isNewStack = false;
        if (!existing) {
          isNewStack = true;
          existing = document.createElement('div');
          existing.className = `tools-stack${unit.quiet ? ' is-quiet' : ''}`;
          existing.dataset.blockKey = unit.key;
          if (!defaultShowTools) {
            existing.classList.add('stack-collapsed');
          }
          blocksEl.appendChild(existing);
        }

        existing.classList.toggle('is-quiet', Boolean(unit.quiet));
        if (!isNewStack && !existing.dataset.userToggled) {
          existing.classList.toggle('stack-collapsed', !defaultShowTools);
        }

        // Always render a compact single-line summary bar so raw tool steps stay unobtrusive until expanded
        let barEl = existing.querySelector(':scope > .tool-group-bar');
        const breakdown = summarizeToolGroupBreakdown(unit.group);
        const isCollapsed = existing.classList.contains('stack-collapsed');
        const lastTool = unit.group[unit.group.length - 1]?.block?.tool;
        const lastSum = lastTool ? AG.summarizeToolParams(lastTool) : '';
        const lastSnippet = lastSum ? ` · ${lastSum.slice(0, 38)}` : '';
        const barLabel = unit.quiet
          ? activeCount > 0
            ? `底层操作执行中 (${unit.group.length} 项${lastSnippet})…`
            : `底层操作 · ${unit.group.length} 项（${breakdown}）`
          : activeCount > 0
          ? `⏳ 正在执行工具 (${unit.group.length} 项${lastSnippet})…`
          : `🔧 已执行 ${unit.group.length} 个工具步骤（${breakdown}）`;
        const stackBtnHtml = `<button class="tool-group-toggle stack-btn" data-toggle-stack="1">${isCollapsed ? (unit.quiet ? '查看细节' : activeCount > 0 ? '查看步骤' : `展开 ${unit.group.length} 步`) : '收起'}</button>`;
        const detailBtnsHtml = unit.group.length >= 2
          ? `<button class="tool-group-toggle detail-btn" data-toggle-group="expand">全部展开</button>
              <button class="tool-group-toggle detail-btn" data-toggle-group="collapse">全部折叠</button>`
          : '';
        const barSig = `${barLabel}|${canCollapseStack}|${isCollapsed}|${unit.group.length}`;
        if (!barEl) {
          barEl = createElementFromHtml(`<div class="tool-group-bar" data-bar-sig="${AG.escapeHtml(barSig)}" data-toggle-stack="1" style="cursor:pointer">
            <span class="tool-group-label">${AG.escapeHtml(barLabel)}</span>
            <div class="tool-group-actions">${stackBtnHtml}${detailBtnsHtml}</div>
          </div>`);
          existing.prepend(barEl);
        } else if (barEl.dataset.barSig !== barSig) {
          barEl.dataset.barSig = barSig;
          barEl.innerHTML = `<span class="tool-group-label">${AG.escapeHtml(barLabel)}</span>
            <div class="tool-group-actions">${stackBtnHtml}${detailBtnsHtml}</div>`;
        }

        // Store group for on-demand lazy rendering; skip building hidden .tool-card DOM nodes while collapsed!
        lazyToolGroupsMap.set(unit.key, { msgId: msg.id, group: unit.group });
        existing.dataset.toolCount = String(unit.group.length);

        if (isCollapsed) {
          existing.dataset.cardsLazy = '1';
        } else {
          delete existing.dataset.cardsLazy;
          // Reconcile each tool card individually so expanded cards & scroll positions stay intact!
          for (const { block, idx } of unit.group) {
            const toolKey = `${msg.id}-b${idx}`;
            const fp = getToolFingerprint(block.tool);
            const cardEl = existing.querySelector(`:scope > .tool-card[data-tool-key="${CSS.escape(toolKey)}"]`);
            if (cardEl && cardEl.dataset.toolFp === fp) {
              continue; // Unchanged tool card — preserve open state, <details>, and scroll!
            }
            const wasOpen = cardEl ? cardEl.classList.contains('open') : false;
            const nextCard = createElementFromHtml(buildToolCardHtml(block.tool, toolKey, wasOpen));
            if (cardEl) cardEl.replaceWith(nextCard);
            else existing.appendChild(nextCard);
          }
        }
      }
    }

    // Ensure DOM child order matches units order without recreating unchanged nodes
    for (let uIdx = 0; uIdx < units.length; uIdx++) {
      const targetEl = blocksEl.querySelector(`:scope > [data-block-key="${CSS.escape(units[uIdx].key)}"]`);
      if (targetEl && blocksEl.children[uIdx] !== targetEl) {
        blocksEl.insertBefore(targetEl, blocksEl.children[uIdx] || null);
      }
    }
  }

  AG.updateChatHeader = function updateChatHeader() {
    const conv = AG.state.activeConv;
    AG.els.activeChatTitle.textContent = conv ? conv.title || '新对话' : '新对话';
    if (conv?.conversationId) {
      AG.els.activeConvId.style.display = 'inline-block';
      AG.els.activeConvId.textContent = conv.conversationId.slice(0, 8);
      AG.els.activeConvId.dataset.fullId = conv.conversationId;
      AG.els.btnResumeTerminal.style.display = 'inline-flex';
    } else {
      AG.els.activeConvId.style.display = 'none';
      AG.els.btnResumeTerminal.style.display = 'none';
    }

    let totalIn = 0;
    let totalOut = 0;
    let totalCache = 0;
    let totalThink = 0;
    if (conv?.messages) {
      for (const m of conv.messages) {
        if (m.usage) {
          totalIn += m.usage.input_tokens || 0;
          totalOut += m.usage.output_tokens || 0;
          totalCache += m.usage.cache_read_tokens || 0;
          totalThink += m.usage.thinking_tokens || 0;
        }
      }
    }
    if (totalIn || totalOut) {
      AG.els.sessionUsage.textContent = `Tokens ↑${AG.formatNumber(totalIn)} ↓${AG.formatNumber(totalOut)}`;
      AG.els.sessionUsage.title = `会话累计 · 输入 ${totalIn.toLocaleString()} / 缓存命中 ${totalCache.toLocaleString()} / 输出 ${totalOut.toLocaleString()} / 思考 ${totalThink.toLocaleString()}`;
    } else {
      AG.els.sessionUsage.textContent = '';
      AG.els.sessionUsage.title = '';
    }
    if (typeof AG.updateContextMeter === 'function') {
      AG.updateContextMeter();
    }
  };

  function buildWelcomeHtml() {
    const conv = AG.state.activeConv;
    const hasSeed = Boolean(conv && !conv.conversationId && conv.forkContextSeed);
    let handoffBannerHtml = '';
    if (hasSeed) {
      const seedText = String(conv.forkContextSeed || '');
      const seedTokens = typeof AG.estimateDraftTokens === 'function' ? AG.estimateDraftTokens(seedText) : Math.ceil(seedText.length * 0.45);
      const fromTitle = conv.handoffFrom?.title || conv.forkedFrom?.title || '先前对话';
      const previewText = seedText
        .replace(/^#+\s*/gm, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 180);
      handoffBannerHtml = `<div class="handoff-seed-banner">
        <div class="handoff-seed-head">
          <div class="handoff-seed-title">
            <span class="handoff-seed-badge">交接续聊</span>
            <span>已挂载「${AG.escapeHtml(fromTitle)}」上下文摘要</span>
            <span class="handoff-seed-meta">≈ ${seedTokens.toLocaleString()} tokens · 首条消息自动附带</span>
          </div>
          <div class="handoff-seed-actions">
            <button type="button" class="handoff-seed-btn" data-edit-handoff-seed="1">查看 / 编辑</button>
            <button type="button" class="handoff-seed-btn is-danger" data-clear-handoff-seed="1">移除摘要</button>
          </div>
        </div>
        <div class="handoff-seed-preview">${AG.escapeHtml(previewText)}${seedText.length > 180 ? '…' : ''}</div>
      </div>`;
    }

    const recents = (AG.state.settings.recentWorkspaces || []).slice(0, 4);
    const recentHtml =
      recents.length > 0
        ? `<div class="welcome-recents">
            <span class="welcome-recents-label">快速切换工作区：</span>
            ${recents
              .map(
                (dir) =>
                  `<button class="welcome-ws-chip" data-welcome-ws="${AG.escapeHtml(dir)}" title="${AG.escapeHtml(dir)}">${AG.escapeHtml(
                    AG.folderBaseName(dir)
                  )}</button>`
              )
              .join('')}
          </div>`
        : '';

    return `
      <div class="welcome-view">
        <div class="welcome-emblem">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="9" stroke="#818cf8" stroke-width="1.8"/>
            <path d="M12 5L16.5 16.5L12 13.8L7.5 16.5L12 5Z" fill="#818cf8"/>
          </svg>
        </div>
        <h1>Antigravity Desktop Workbench</h1>
        <p>多会话并发 · 块级无闪烁流式输出 · 排队自动续发 · 实时 Git Diff & Artifacts 工作台</p>
        ${handoffBannerHtml}
        ${recentHtml}
        <div class="starter-grid">
          ${AG.STARTER_CARDS.map(
            (card, i) => `
            <div class="starter-card" data-starter="${i}" tabindex="0" role="button">
              <div class="starter-card-title">${AG.escapeHtml(card.title)}</div>
              <div class="starter-card-desc">${AG.escapeHtml(card.desc)}</div>
            </div>`
          ).join('')}
        </div>
        <div class="welcome-tips">
          <span><kbd>/</kbd> 指令与技能</span>
          <span><kbd>@</kbd> 引用文件</span>
          <span><kbd>Ctrl+V</kbd> 粘贴截图</span>
          <span><kbd>Ctrl+J</kbd> 右侧工作台</span>
        </div>
      </div>`;
  }

  AG.loadOlderMessages = async function loadOlderMessages(amount = INITIAL_RENDER_WINDOW) {
    const conv = AG.state.activeConv;
    if (!conv || !Array.isArray(conv.messages)) return;
    const total = conv.messages.length;
    if (!AG.state.renderedMsgWindow || AG.state.renderedMsgWindow.convId !== conv.id) {
      AG.state.renderedMsgWindow = { convId: conv.id, count: INITIAL_RENDER_WINDOW };
    }
    const prevCount = AG.state.renderedMsgWindow.count;
    AG.state.renderedMsgWindow.count = amount === 'all' ? total : Math.min(total, prevCount + (Number(amount) || INITIAL_RENDER_WINDOW));
    if (AG.state.renderedMsgWindow.count === prevCount) return;

    const vp = AG.els.messagesViewport;
    const prevHeight = vp ? vp.scrollHeight : 0;
    const prevTop = vp ? vp.scrollTop : 0;
    await AG.renderAllMessages(false);
    if (vp) {
      vp.scrollTop = Math.max(0, prevTop + (vp.scrollHeight - prevHeight));
      AG.updateScrollBottomButton();
    }
  };

  AG.renderAllMessages = async function renderAllMessages(autoScroll = true, opts = {}) {
    const gen = ++AG.state.renderGen;
    ++AG.state.patchGen;
    AG.state.isRenderingAll = true;
    try {
      const conv = AG.state.activeConv;
      AG.updateChatHeader();

      if (!conv || !conv.messages || conv.messages.length === 0) {
        renderedToolMap.clear();
        lazyToolGroupsMap.clear();
        thinkingTextMap.clear();
        AG.els.messagesInner.innerHTML = buildWelcomeHtml();
        AG.updateScrollBottomButton();
        return;
      }

      const totalMsgs = conv.messages.length;
      if (!AG.state.renderedMsgWindow || AG.state.renderedMsgWindow.convId !== conv.id) {
        AG.state.renderedMsgWindow = { convId: conv.id, count: INITIAL_RENDER_WINDOW };
      }
      const startIdx =
        totalMsgs > WINDOW_THRESHOLD
          ? Math.max(0, totalMsgs - Math.max(INITIAL_RENDER_WINDOW, AG.state.renderedMsgWindow.count))
          : 0;

      // Pre-warm markdown cache ONLY for the visible window so giant conversations open instantaneously
      const uncachedTexts = [];
      for (let i = startIdx; i < totalMsgs; i++) {
        const msg = conv.messages[i];
        if (msg.role !== 'assistant' || msg.streaming) continue;
        for (const b of AG.ensureMessageBlocks(msg)) {
          if (b.type === 'text' && b.text && !AG.state.mdCache.has(b.text)) {
            uncachedTexts.push(b.text);
          }
        }
      }
      if (uncachedTexts.length > 0) {
        if (typeof AG.prewarmRenderedMarkdown === 'function') {
          await AG.prewarmRenderedMarkdown(uncachedTexts);
        } else {
          await Promise.all(uncachedTexts.map((t) => AG.getRenderedMarkdown(t)));
        }
        if (gen !== AG.state.renderGen) return;
      }

      renderedToolMap.clear();
      lazyToolGroupsMap.clear();
      thinkingTextMap.clear();
      const frag = document.createDocumentFragment();
      if (startIdx > 0) {
        const shownCnt = totalMsgs - startIdx;
        frag.appendChild(
          createElementFromHtml(`<div class="history-window-banner" data-history-banner="1">
            <span>当前展示最近 ${shownCnt} 条消息（共 ${totalMsgs} 条，已折叠更早 ${startIdx} 条以保持流畅）</span>
            <div class="history-window-actions">
              <button type="button" class="history-win-btn primary" data-load-older="${INITIAL_RENDER_WINDOW}">加载更早 ${Math.min(INITIAL_RENDER_WINDOW, startIdx)} 条</button>
              <button type="button" class="history-win-btn" data-load-older="all">加载全部</button>
            </div>
          </div>`)
        );
      }
      for (let i = startIdx; i < totalMsgs; i++) {
        const msg = conv.messages[i];
        if (msg.role === 'user') {
          const rawDisp = msg.displayText ?? msg.text ?? '';
          const displayText = rawDisp || (msg.attachments?.length ? '（附件消息）' : '');
          const clock = AG.formatClockTime(msg.timestamp);
          const lineCount = displayText ? displayText.split(/\r?\n/).length : 0;
          const isLongUser = displayText.length > 600 || lineCount > 12;
          const collapseMeta = `${lineCount > 1 ? `${lineCount} 行 · ` : ''}${displayText.length} 字`;
          const row = createElementFromHtml(`
            <div class="msg-row user" data-msg-id="${AG.escapeHtml(msg.id)}" data-msg-idx="${i}">
              <div class="msg-user-col">
                ${buildUserAttachmentsHtml(msg)}
                <div class="msg-bubble-user${isLongUser ? ' is-collapsible is-collapsed' : ''}"${isLongUser ? ` data-collapse-meta="${AG.escapeHtml(collapseMeta)}"` : ''}>${AG.escapeHtml(displayText)}</div>
                ${isLongUser ? `<button type="button" class="user-bubble-toggle" data-toggle-user-collapse="1">展开全部 (${AG.escapeHtml(collapseMeta)}) ↓</button>` : ''}
                <div class="msg-user-actions">
                  ${clock ? `<span class="msg-time-hint">${clock}</span>` : ''}
                  <button class="msg-footer-btn" data-copy-user="${i}" title="复制消息">复制</button>
                  <button class="msg-footer-btn" data-edit-user="${i}" title="载入到输入框再次编辑发送">再次编辑</button>
                </div>
              </div>
            </div>`);
          frag.appendChild(row);
        } else {
          const row = createElementFromHtml(`
            <div class="msg-row assistant" data-msg-id="${AG.escapeHtml(msg.id)}" data-msg-idx="${i}">
              <div class="msg-avatar">A</div>
              <div class="msg-assistant-body">
                <div class="msg-blocks"></div>
                <div class="msg-subagents-slot"></div>
                <div class="msg-live-slot"></div>
                <div class="msg-footer-slot"></div>
              </div>
            </div>`);
          const blocksEl = row.querySelector('.msg-blocks');
          await reconcileAssistantBlocks(blocksEl, conv, msg, () => gen !== AG.state.renderGen);
          if (gen !== AG.state.renderGen) return;

          // Compute live/error/footer slots AFTER async markdown reconciliation so state changes during render (e.g. run-done) are never overwritten by stale streamingHtml!
          const liveEl = row.querySelector('.msg-live-slot');
          const footerEl = row.querySelector('.msg-footer-slot');
          const streamingHtml = msg.streaming
            ? `<div class="streaming-status"><div class="typing-dots"><span></span><span></span><span></span></div><span>${AG.escapeHtml(
                msg.statusText || '正在生成回复...'
              )}</span></div>`
            : '';
          const errorHtml = buildErrorBoxHtml(msg.error, i, msg);
          const nextLive = `${streamingHtml}${errorHtml}`;
          liveEl.dataset.liveSig = nextLive;
          liveEl.innerHTML = nextLive;

          const nextFooter = buildAssistantFooterHtml(msg, i);
          footerEl.dataset.footerSig = nextFooter;
          footerEl.innerHTML = nextFooter;

          frag.appendChild(row);
        }
      }

      if (gen !== AG.state.renderGen) return;
      const shouldStick = Boolean(opts?.forceBottom) || (autoScroll && isNearBottom());
      AG.els.messagesInner.innerHTML = '';
      AG.els.messagesInner.appendChild(frag);
      AG.state.isRenderingAll = false;

      if (typeof AG.renderChatSubagentsPanel === 'function') {
        AG.renderChatSubagentsPanel();
      }

      if (shouldStick) {
        AG.els.messagesViewport.scrollTop = AG.els.messagesViewport.scrollHeight;
      }
      AG.updateScrollBottomButton();
      if (AG.els.messagesInner.querySelector('.mermaid-block')) {
        AG.renderMermaidInContainer?.(AG.els.messagesInner);
      }
      if (AG.state.findState.open && AG.state.findState.query) {
        AG.runFindInChat(false, { allowAutoExpand: false });
      }

      // Flush any streaming/done patch that arrived while renderAllMessages was in flight
      const pending = AG.state.pendingPatch;
      AG.state.pendingPatch = null;
      if (pending && AG.state.activeConv && AG.state.activeConv.id === pending.conv.id) {
        await AG.patchAssistantMessage(pending.conv, pending.msg, pending.autoScroll);
      }
    } finally {
      if (gen === AG.state.renderGen) {
        AG.state.isRenderingAll = false;
      }
    }
  };

  // True block-level granular patch during streaming!
  AG.patchAssistantMessage = async function patchAssistantMessage(conv, msg, autoScroll = true) {
    if (!AG.state.activeConv || AG.state.activeConv.id !== conv.id) return;

    // If a full renderAllMessages is currently in-flight, queue this patch instead of cancelling it!
    if (AG.state.isRenderingAll) {
      AG.state.pendingPatch = { conv, msg, autoScroll };
      return;
    }

    const row = AG.els.messagesInner.querySelector(`.msg-row.assistant[data-msg-id="${CSS.escape(msg.id)}"]`);
    if (!row) {
      await AG.renderAllMessages(autoScroll);
      return;
    }

    const myPatchGen = ++AG.state.patchGen;
    const convId = conv.id;
    const msgIdx = conv.messages.indexOf(msg);
    const shouldStick = autoScroll && isNearBottom(140);
    const blocksEl = row.querySelector('.msg-blocks');
    const liveEl = row.querySelector('.msg-live-slot');
    const footerEl = row.querySelector('.msg-footer-slot');

    if (blocksEl) {
      await reconcileAssistantBlocks(
        blocksEl,
        conv,
        msg,
        () => myPatchGen !== AG.state.patchGen || !AG.state.activeConv || AG.state.activeConv.id !== convId
      );
      if (!msg.streaming && blocksEl.querySelector('.mermaid-block[data-mermaid-state="pending"]')) {
        AG.renderMermaidInContainer?.(blocksEl);
      }
    }
    if (!AG.state.activeConv || AG.state.activeConv.id !== convId || myPatchGen !== AG.state.patchGen) return;

    if (liveEl) {
      const streamingHtml = msg.streaming
        ? `<div class="streaming-status"><div class="typing-dots"><span></span><span></span><span></span></div><span>${AG.escapeHtml(
            msg.statusText || '正在生成回复...'
          )}</span></div>`
        : '';
      const errorHtml = buildErrorBoxHtml(msg.error, msgIdx, msg);
      const nextLive = `${streamingHtml}${errorHtml}`;
      if (liveEl.dataset.liveSig !== nextLive) {
        liveEl.dataset.liveSig = nextLive;
        liveEl.innerHTML = nextLive;
      }
    }
    if (footerEl) {
      const nextFooter = buildAssistantFooterHtml(msg, msgIdx);
      if (footerEl.dataset.footerSig !== nextFooter) {
        footerEl.dataset.footerSig = nextFooter;
        footerEl.innerHTML = nextFooter;
      }
    }

    const u = msg.usage;
    const headerSig = `${msg.streaming ? 1 : 0}|${msg.contextTokens || 0}|${msg.contextCompacted ? 1 : 0}|${u ? `${u.input_tokens || 0}:${u.output_tokens || 0}:${u.cache_read_tokens || 0}:${u.thinking_tokens || 0}` : ''}`;
    if (!msg.streaming || msg._lastHeaderSig !== headerSig) {
      msg._lastHeaderSig = headerSig;
      AG.updateChatHeader();
    }
    if (
      typeof AG.renderChatSubagentsPanel === 'function' &&
      (!msg.streaming || AG.state.orchestrationData?.active || AG.state.orchestrationMode || messageHasOrchTool(msg))
    ) {
      AG.renderChatSubagentsPanel();
    }

    if (shouldStick) {
      AG.els.messagesViewport.scrollTop = AG.els.messagesViewport.scrollHeight;
    }
    AG.updateScrollBottomButton();
  };

  // =========================================================================
  // In-Chat Live Sub-Agent Feed (.chat-subagents-card inside #messages-inner)
  // =========================================================================
  const CSA_STATUS_META = {
    working: { label: '运行中', cls: 'st-working' },
    done: { label: '已完成', cls: 'st-done' },
    waiting: { label: '待命', cls: 'st-waiting' },
    killed: { label: '已终止', cls: 'st-killed' },
    stopped: { label: '待命', cls: 'st-stopped' }
  };

  function cleanSubagentText(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    // Strip leading @mention / [done] board tags so the list row reads plainly
    s = s.replace(/^(?:@[a-z0-9_-]+\s*)+/i, '').replace(/^\[(?:done|wip|blocked|status)\]\s*/i, '');
    s = s.replace(/`([^`]+)`/g, '$1').replace(/\s+/g, ' ').trim();
    return s;
  }

  function getWorkerRowSummary(m) {
    if (m.status === 'working') {
      return (
        cleanSubagentText(m.currentAction) ||
        cleanSubagentText(m.lastAction) ||
        cleanSubagentText(m.task) ||
        '正在执行中…'
      );
    }
    if (m.status === 'done') {
      return (
        cleanSubagentText(m.latestOutput) ||
        cleanSubagentText(m.lastBoardPost?.text) ||
        cleanSubagentText(m.task) ||
        '已完成分配任务'
      );
    }
    return (
      cleanSubagentText(m.task) ||
      cleanSubagentText(m.latestOutput) ||
      cleanSubagentText(m.lastBoardPost?.text) ||
      '等待分配'
    );
  }

  function getWorkerExpandedSummary(m) {
    const outRaw = cleanSubagentText(m.latestOutput) || cleanSubagentText(m.lastBoardPost?.text);
    const taskRaw = cleanSubagentText(m.task);
    const actRaw = cleanSubagentText(m.currentAction || m.lastAction);
    if (m.status === 'working') {
      if (actRaw && outRaw && !outRaw.includes(actRaw.slice(0, 16))) return `${actRaw} — ${outRaw}`;
      return actRaw || outRaw || taskRaw || '正在执行中…';
    }
    if (outRaw) return outRaw;
    return taskRaw || actRaw || '暂无更多说明';
  }

  function buildWorkerLiveHtml(m, workerKey, isExpanded, workspaceHint) {
    const st = CSA_STATUS_META[m.status] || CSA_STATUS_META.waiting;
    const rowSummary = getWorkerRowSummary(m);

    let detailHtml = '';
    if (isExpanded) {
      const fullSummary = getWorkerExpandedSummary(m);
      const filesHtml =
        Array.isArray(m.touchedFiles) && m.touchedFiles.length > 0
          ? `<div class="csa-files-row">${m.touchedFiles
              .slice(0, 8)
              .map(
                (f) =>
                  `<button type="button" class="orch-file-chip clickable" data-csa-preview-file="${AG.escapeHtml(f)}" data-csa-workspace="${AG.escapeHtml(workspaceHint)}" title="点击预览或查看 Diff：${AG.escapeHtml(f)}">${AG.escapeHtml(f)}</button>`
              )
              .join('')}</div>`
          : '';

      detailHtml = `<div class="csa-worker-detail-body">
        <div class="csa-detail-summary">${AG.escapeHtml(fullSummary)}</div>
        ${filesHtml}
      </div>`;
    }

    const statusIconHtml =
      m.status === 'done'
        ? '<span class="csa-status-check" aria-hidden="true">✓</span>'
        : `<span class="orch-status-dot ${st.cls}" aria-hidden="true"></span>`;

    return `
      <div class="csa-worker-head" data-csa-toggle-worker="${AG.escapeHtml(workerKey)}" tabindex="0" role="button" aria-expanded="${isExpanded ? 'true' : 'false'}">
        <div class="csa-worker-id">
          ${statusIconHtml}
          <span class="csa-worker-name">@${AG.escapeHtml(m.name)}</span>
          <span class="csa-worker-st ${st.cls}">${st.label}</span>
        </div>
        <div class="csa-worker-summary-inline" title="${AG.escapeHtml(rowSummary)}">${AG.escapeHtml(rowSummary)}</div>
        <span class="csa-chevron" aria-hidden="true">▾</span>
      </div>
      ${detailHtml}`;
  }

  function buildWorkerSteerHtml(m, workerKey, data) {
    const canSteer = data.mode === 'swarm';
    const canStop = m.status === 'working' || m.status === 'waiting';
    const canTranscript = Boolean(m.conversationId && m.hasTranscript);
    if (!canSteer && !canStop && !canTranscript) return '';

    const savedDraft = AG.state.chatWorkerSteerDrafts.get(workerKey) || '';
    const steerInputHtml = canSteer
      ? `<input type="text" class="csa-steer-input" data-csa-steer-key="${AG.escapeHtml(workerKey)}" data-csa-steer-target="${AG.escapeHtml(m.name)}" placeholder="给 @${AG.escapeHtml(m.name)} 发指令…" value="${AG.escapeHtml(savedDraft)}" />
         <button type="button" class="csa-action-btn primary" data-csa-steer-send="${AG.escapeHtml(m.name)}" data-csa-steer-key="${AG.escapeHtml(workerKey)}">发送</button>`
      : '';
    const stopBtnHtml = canStop && canSteer
      ? `<button type="button" class="csa-action-btn danger" data-csa-stop-worker="${AG.escapeHtml(m.name)}" data-csa-stop-conv="${AG.escapeHtml(m.conversationId || '')}" title="向 @${AG.escapeHtml(m.name)} 发送停止指令并中断其当前执行">停止</button>`
      : '';
    const histBtnHtml = canTranscript
      ? `<button type="button" class="csa-action-btn link" data-orch-worker-id="${AG.escapeHtml(m.conversationId)}" data-orch-worker-name="${AG.escapeHtml(m.name)}" data-orch-worker-role="${AG.escapeHtml(m.role || 'Worker')}" title="打开完整对话历史弹窗">完整历史 ›</button>`
      : '';

    return `${steerInputHtml}${stopBtnHtml}${histBtnHtml}`;
  }

  function messageHasOrchTool(msg) {
    if (!msg) return false;
    const isOrchName = (name) => /(?:^|:)(?:swarm|invoke_subagent|run_workflow)$/i.test(String(name || '').trim());
    if (Array.isArray(msg.tools) && msg.tools.some((t) => isOrchName(t?.name))) return true;
    if (Array.isArray(msg.blocks) && msg.blocks.some((b) => b?.type === 'tool' && isOrchName(b.tool?.name))) return true;
    return false;
  }

  AG.renderChatSubagentsPanel = function renderChatSubagentsPanel() {
    const conv = AG.state.activeConv;
    const data = AG.state.orchestrationData;
    const rows = Array.from(AG.els.messagesInner.querySelectorAll(':scope > .msg-row.assistant'));

    const workers = data?.active && Array.isArray(data.members)
      ? data.members.filter((m) => m.role !== 'coordinator')
      : [];
    const regularWorkers = workers.filter((m) => !m.isRoleWorker);
    const countPool = regularWorkers.length > 0 ? regularWorkers : workers;
    const workingCnt = countPool.filter((m) => m.status === 'working').length;
    const hasRunningWorkflow = Array.isArray(data?.workflows) && data.workflows.some((w) => /running|pending/i.test(String(w?.state || '')));
    const hasLiveActivity = workingCnt > 0 || hasRunningWorkflow;
    const orchOn = Boolean(AG.state.orchestrationMode);
    const hasOrchEntities = Boolean(data?.active && (workers.length > 0 || data.mode === 'swarm' || (data.workflows && data.workflows.length > 0)));

    // Pick target assistant row:
    // - If workers are actively running OR orchestration mode is ON, attach to active streaming row (or latest row).
    // - Otherwise (orchestration mode is OFF and all historical subagents already finished), ONLY keep the card
    //   attached to the latest assistant row if that row itself invoked subagents/swarm — never transplant
    //   stale completed subagents from old turns into a brand-new unrelated turn!
    let targetRow = null;
    if (hasOrchEntities && rows.length > 0) {
      const streamingRow = rows.slice().reverse().find((r) => Boolean(r.querySelector('.streaming-status'))) || null;
      const latestRow = streamingRow || rows[rows.length - 1];
      const latestMsgId = latestRow?.dataset.msgId || '';
      const latestMsg = (conv?.messages || []).find((m) => m && String(m.id) === latestMsgId) || null;
      if (hasLiveActivity || orchOn || messageHasOrchTool(latestMsg)) {
        targetRow = latestRow;
      }
    }

    for (const r of rows) {
      if (r !== targetRow) {
        const s = r.querySelector('.msg-subagents-slot');
        if (s && s.innerHTML) s.innerHTML = '';
      }
    }

    const shouldShow = Boolean(conv && conv.messages?.length > 0 && targetRow && hasOrchEntities);

    const slot = targetRow ? targetRow.querySelector('.msg-subagents-slot') : null;
    if (!shouldShow || !slot) {
      if (slot && slot.innerHTML) slot.innerHTML = '';
      if (typeof AG.renderInlineOrchWorkers === 'function') AG.renderInlineOrchWorkers();
      return false;
    }

    const nearBot = isNearBottom(140);
    const collapsed = Boolean(AG.state.chatSubagentsCollapsed);
    const doneCnt = countPool.filter((m) => m.status === 'done').length;
    const totalCnt = countPool.length;

    let card = slot.querySelector(':scope > .chat-subagents-card');
    if (!card) {
      card = document.createElement('div');
      card.className = 'chat-subagents-card';
      card.innerHTML = `
        <div class="csa-header"></div>
        <div class="csa-workers-list"></div>`;
      slot.appendChild(card);
    }

    const headerEl = card.querySelector(':scope > .csa-header');
    const listEl = card.querySelector(':scope > .csa-workers-list');

    const countParts = [];
    if (workingCnt > 0) countParts.push(`${workingCnt} 运行中`);
    if (doneCnt > 0) countParts.push(`${doneCnt} 已完成`);
    if (countParts.length === 0 && totalCnt > 0) countParts.push(`${totalCnt} 个子代理`);
    const summaryLabel = countParts.length > 0 ? ` · ${countParts.join(' / ')}` : '';
    const headerSig = JSON.stringify([workingCnt, doneCnt, totalCnt, collapsed]);
    if (headerEl.dataset.headerSig !== headerSig) {
      headerEl.dataset.headerSig = headerSig;
      headerEl.innerHTML = `
        <div class="csa-header-left">
          <span class="csa-title">⚡ 子代理进展${AG.escapeHtml(summaryLabel)}</span>
        </div>
        <div class="csa-header-right">
          <button type="button" class="csa-hdr-btn" data-csa-open-inspector="1" title="在右侧工作台查看编排全景与协作板">全景</button>
          <button type="button" class="csa-hdr-btn" data-csa-toggle-all="1">${collapsed ? '展开' : '收起'}</button>
        </div>`;
    }

    card.classList.toggle('collapsed', collapsed);
    listEl.style.display = collapsed ? 'none' : 'flex';

    if (!collapsed) {
      if (workers.length === 0) {
        if (!listEl.querySelector('.csa-empty-hint')) {
          listEl.innerHTML = '<div class="csa-empty-hint">协调者正在拆解任务并召唤子 Agent，请稍候…</div>';
        }
      } else {
        const emptyHint = listEl.querySelector('.csa-empty-hint');
        if (emptyHint) emptyHint.remove();

        const desiredKeys = new Set();
        for (const m of workers) {
          const workerKey = `${conv.id}::${m.name}`;
          desiredKeys.add(workerKey);
          const isExpanded = AG.state.expandedChatWorkers.has(workerKey);
          const wsHint = m.workspace || conv.cwd || AG.state.settings.cwd || '';

          let wEl = listEl.querySelector(`:scope > .csa-worker-card[data-csa-worker-key="${CSS.escape(workerKey)}"]`);
          if (!wEl) {
            wEl = document.createElement('div');
            wEl.dataset.csaWorkerKey = workerKey;
            wEl.innerHTML = '<div class="csa-worker-live"></div><div class="csa-worker-steer"></div>';
            listEl.appendChild(wEl);
          }

          const stCls = (CSA_STATUS_META[m.status] || CSA_STATUS_META.waiting).cls;
          wEl.className = `csa-worker-card ${stCls}${isExpanded ? ' expanded' : ''}`;

          const liveWrap = wEl.querySelector(':scope > .csa-worker-live');
          const steerWrap = wEl.querySelector(':scope > .csa-worker-steer');

          const liveSig = JSON.stringify([
            m.status, m.task,
            m.currentAction || m.lastAction, m.latestOutput,
            m.lastBoardPost?.text, m.touchedFiles,
            isExpanded, wsHint
          ]);
          if (liveWrap.dataset.liveSig !== liveSig) {
            liveWrap.dataset.liveSig = liveSig;
            liveWrap.innerHTML = buildWorkerLiveHtml(m, workerKey, isExpanded, wsHint);
          }

          const steerSig = JSON.stringify([isExpanded, data.mode, m.status, m.conversationId, m.hasTranscript]);
          const activeInp = steerWrap.querySelector('.csa-steer-input');
          const inputFocused = Boolean(activeInp && document.activeElement === activeInp);
          if (!isExpanded) {
            if (steerWrap.dataset.steerSig !== 'collapsed') {
              steerWrap.dataset.steerSig = 'collapsed';
              steerWrap.innerHTML = '';
              steerWrap.style.display = 'none';
            }
          } else if (steerWrap.dataset.steerSig !== steerSig) {
            if (inputFocused) {
              // Keep existing <input> intact while user is typing!
              const stopBtn = steerWrap.querySelector('[data-csa-stop-worker]');
              if (stopBtn) stopBtn.style.display = (m.status === 'working' || m.status === 'waiting') ? 'inline-flex' : 'none';
            } else {
              steerWrap.dataset.steerSig = steerSig;
              const steerHtml = buildWorkerSteerHtml(m, workerKey, data, conv);
              steerWrap.innerHTML = steerHtml;
              steerWrap.style.display = steerHtml ? 'flex' : 'none';
            }
          }
        }

        // Remove stale worker cards no longer present
        for (const child of Array.from(listEl.children)) {
          if (child.dataset.csaWorkerKey && !desiredKeys.has(child.dataset.csaWorkerKey)) {
            child.remove();
          }
        }
      }
    }

    if (nearBot) {
      AG.els.messagesViewport.scrollTop = AG.els.messagesViewport.scrollHeight;
    }
    if (typeof AG.renderInlineOrchWorkers === 'function') AG.renderInlineOrchWorkers();
    return true;
  };

  function messageMatchesLowerQuery(msg, lowerQ) {
    if (!msg || !lowerQ) return false;
    const rawUser = String(msg.displayText ?? msg.text ?? '');
    if (rawUser && rawUser.toLowerCase().includes(lowerQ)) return true;
    if (Array.isArray(msg.blocks)) {
      for (const b of msg.blocks) {
        if (!b) continue;
        if ((b.type === 'text' || b.type === 'thinking') && typeof b.text === 'string' && b.text.toLowerCase().includes(lowerQ)) {
          return true;
        }
        if (b.type === 'tool' && b.tool) {
          if (typeof b.tool.output === 'string' && b.tool.output.toLowerCase().includes(lowerQ)) return true;
          if (b.tool.parameters) {
            try {
              const pStr = typeof b.tool.parameters === 'string' ? b.tool.parameters : JSON.stringify(b.tool.parameters);
              if (pStr.toLowerCase().includes(lowerQ)) return true;
            } catch {}
          }
        }
      }
    }
    return false;
  }

  function findFoldedMatchingMsgIndices(conv, lowerQ) {
    if (!conv || !Array.isArray(conv.messages) || !lowerQ) return [];
    const startIdx = getCurrentWindowStartIdx(conv);
    if (startIdx <= 0) return [];
    const indices = [];
    for (let i = 0; i < startIdx; i++) {
      if (messageMatchesLowerQuery(conv.messages[i], lowerQ)) {
        indices.push(i);
      }
    }
    return indices;
  }

  AG.ensureMessageIndexMounted = async function ensureMessageIndexMounted(msgIdx) {
    const conv = AG.state.activeConv;
    if (!conv || !Array.isArray(conv.messages)) return false;
    const idx = Number(msgIdx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= conv.messages.length) return false;
    const startIdx = getCurrentWindowStartIdx(conv);
    if (idx < startIdx) {
      const needed = conv.messages.length - idx + 4;
      AG.state.renderedMsgWindow = { convId: conv.id, count: Math.min(conv.messages.length, needed) };
      await AG.renderAllMessages(false);
    }
    return true;
  };

  // In-Conversation Find (Ctrl+F)
  AG.clearFindHighlights = function clearFindHighlights() {
    AG.els.messagesInner.querySelectorAll('mark.find-highlight').forEach((mark) => {
      const parent = mark.parentNode;
      if (parent) {
        parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
        parent.normalize();
      }
    });
    AG.state.findState.matches = [];
    AG.state.findState.foldedMsgIndices = [];
    AG.state.findState.current = -1;
    AG.els.findCount.textContent = '0 / 0';
  };

  let findExpandGen = 0;

  AG.runFindInChat = function runFindInChat(scrollToFirst = true, opts = {}) {
    AG.clearFindHighlights();
    const query = (AG.els.findInput.value || '').trim();
    AG.state.findState.query = query;
    if (!query) return;

    const lowerQ = query.toLowerCase();
    const conv = AG.state.activeConv;
    const foldedIndices = findFoldedMatchingMsgIndices(conv, lowerQ);
    AG.state.findState.foldedMsgIndices = foldedIndices;
    const preferMsgIdx = Number.isInteger(opts?.preferMsgIdx) ? opts.preferMsgIdx : -1;
    const allowAutoExpand = opts?.allowAutoExpand !== false;

    // If caller asked for a specific folded message (e.g. sidebar search hit), mount just enough to reach it!
    const winStart = getCurrentWindowStartIdx(conv);
    if (allowAutoExpand && preferMsgIdx >= 0 && preferMsgIdx < winStart) {
      const myGen = ++findExpandGen;
      AG.ensureMessageIndexMounted(preferMsgIdx).then(() => {
        if (myGen !== findExpandGen || !AG.state.findState.open || AG.state.findState.query !== query) return;
        AG.runFindInChat(scrollToFirst, { preferMsgIdx, allowAutoExpand: false });
      });
      return;
    }

    // Hydrate lazy .thinking-body ONLY for thinking cards whose text actually matches the query
    AG.els.messagesInner.querySelectorAll('.thinking-card').forEach((cardEl) => {
      const bodyEl = cardEl.querySelector(':scope > .thinking-body[data-lazy="1"]');
      if (!bodyEl) return;
      const key = cardEl.dataset.thinkingKey || cardEl.dataset.blockKey || '';
      const fullText = thinkingTextMap.get(key);
      if (typeof fullText === 'string' && fullText.toLowerCase().includes(lowerQ)) {
        AG.ensureThinkingBodyPopulated(cardEl);
      }
    });

    // Hydrate lazy .tool-details ONLY for tool cards whose output/params actually match the query
    AG.els.messagesInner.querySelectorAll('.tool-card').forEach((cardEl) => {
      const detailsEl = cardEl.querySelector(':scope > .tool-details[data-lazy="1"]');
      if (!detailsEl) return;
      const tool = renderedToolMap.get(cardEl.dataset.toolKey);
      if (!tool) return;
      const outMatch = typeof tool.output === 'string' && tool.output.toLowerCase().includes(lowerQ);
      let paramMatch = false;
      if (!outMatch && tool.parameters) {
        try {
          const pStr = typeof tool.parameters === 'string' ? tool.parameters : JSON.stringify(tool.parameters);
          paramMatch = pStr.toLowerCase().includes(lowerQ);
        } catch {}
      }
      if (outMatch || paramMatch) {
        AG.ensureToolDetailsPopulated(cardEl);
      }
    });

    const targets = AG.els.messagesInner.querySelectorAll('.msg-bubble-user, .markdown-body, .thinking-body, .tool-summary, .tool-details');
    const matches = [];

    for (const root of targets) {
      if (root.classList.contains('tool-details') && root.dataset.lazy === '1') continue;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const textNodes = [];
      let node;
      while ((node = walker.nextNode())) {
        if (node.nodeValue && node.nodeValue.toLowerCase().includes(lowerQ)) {
          textNodes.push(node);
        }
      }
      for (const tn of textNodes) {
        const val = tn.nodeValue;
        const lowerVal = val.toLowerCase();
        const frag = document.createDocumentFragment();
        let lastIdx = 0;
        let idx = lowerVal.indexOf(lowerQ, lastIdx);
        while (idx !== -1) {
          if (idx > lastIdx) {
            frag.appendChild(document.createTextNode(val.slice(lastIdx, idx)));
          }
          const mark = document.createElement('mark');
          mark.className = 'find-highlight';
          mark.textContent = val.slice(idx, idx + query.length);
          frag.appendChild(mark);
          matches.push(mark);
          lastIdx = idx + query.length;
          idx = lowerVal.indexOf(lowerQ, lastIdx);
        }
        if (lastIdx < val.length) {
          frag.appendChild(document.createTextNode(val.slice(lastIdx)));
        }
        tn.parentNode.replaceChild(frag, tn);
      }
    }

    AG.state.findState.matches = matches;
    if (matches.length > 0) {
      let targetMatchIdx = 0;
      if (preferMsgIdx >= 0) {
        const preferred = matches.findIndex((m) => Number(m.closest('.msg-row')?.dataset.msgIdx) === preferMsgIdx);
        if (preferred >= 0) targetMatchIdx = preferred;
      }
      AG.state.findState.current = targetMatchIdx;
      AG.highlightActiveFindMatch(scrollToFirst);
    } else if (allowAutoExpand && foldedIndices.length > 0) {
      // No hits in visible window, but older folded messages match — expand ONLY down to the newest matching folded message!
      const targetMsgIdx = foldedIndices[foldedIndices.length - 1];
      const myGen = ++findExpandGen;
      AG.els.findCount.textContent = `展开历史 (+${foldedIndices.length})…`;
      AG.ensureMessageIndexMounted(targetMsgIdx).then(() => {
        if (myGen !== findExpandGen || !AG.state.findState.open || AG.state.findState.query !== query) return;
        AG.runFindInChat(scrollToFirst, { preferMsgIdx: targetMsgIdx, allowAutoExpand: false });
      });
    } else {
      AG.els.findCount.textContent = foldedIndices.length > 0 ? `0 / 0 (+${foldedIndices.length} 历史)` : '0 / 0';
    }
  };

  function setCodeBlockCollapsed(blockEl, collapsed) {
    if (!blockEl) return;
    blockEl.classList.toggle('is-collapsed', collapsed);
    const lines = Number(blockEl.dataset.lineCount) || 0;
    const headBtn = blockEl.querySelector('.collapse-code-btn');
    if (headBtn) headBtn.textContent = collapsed ? '展开' : '收起';
    const pillBtn = blockEl.querySelector('.code-expand-pill');
    if (pillBtn) pillBtn.textContent = collapsed ? `展开全部 ${lines} 行 ↓` : '收起代码块 ↑';
  }

  function setUserBubbleCollapsed(bubbleEl, collapsed) {
    if (!bubbleEl) return;
    bubbleEl.classList.toggle('is-collapsed', collapsed);
    const col = bubbleEl.closest('.msg-user-col');
    const toggleBtn = col?.querySelector('[data-toggle-user-collapse]');
    const meta = bubbleEl.dataset.collapseMeta || '';
    if (toggleBtn) {
      toggleBtn.textContent = collapsed ? `展开全部 (${meta}) ↓` : '收起 ↑';
    }
  }

  document.addEventListener('click', (e) => {
    const codeTog = e.target.closest('[data-toggle-code-collapse]');
    if (codeTog) {
      const block = codeTog.closest('.code-block.is-collapsible');
      if (block) {
        e.stopPropagation();
        setCodeBlockCollapsed(block, !block.classList.contains('is-collapsed'));
      }
      return;
    }
    const userTog = e.target.closest('[data-toggle-user-collapse]');
    if (userTog) {
      const bubble = userTog.closest('.msg-user-col')?.querySelector('.msg-bubble-user.is-collapsible');
      if (bubble) {
        e.stopPropagation();
        setUserBubbleCollapsed(bubble, !bubble.classList.contains('is-collapsed'));
      }
    }
  });

  function revealFoldedMatchAncestors(markEl) {
    if (!markEl) return;
    const collapsedCode = markEl.closest('.code-block.is-collapsed');
    if (collapsedCode) setCodeBlockCollapsed(collapsedCode, false);
    const collapsedUser = markEl.closest('.msg-bubble-user.is-collapsed');
    if (collapsedUser) setUserBubbleCollapsed(collapsedUser, false);
    const thinkingCard = markEl.closest('.thinking-card');
    if (thinkingCard) {
      AG.ensureThinkingBodyPopulated(thinkingCard);
      if (!thinkingCard.classList.contains('open')) {
        thinkingCard.classList.add('open');
        const hdr = thinkingCard.querySelector(':scope > .thinking-header');
        if (hdr) hdr.setAttribute('aria-expanded', 'true');
      }
    }
    const toolCard = markEl.closest('.tool-card');
    if (toolCard) {
      AG.ensureToolDetailsPopulated(toolCard);
      if (!toolCard.classList.contains('open')) {
        toolCard.classList.add('open');
        const hdr = toolCard.querySelector(':scope > .tool-header');
        if (hdr) hdr.setAttribute('aria-expanded', 'true');
      }
    }
    const stack = markEl.closest('.tools-stack');
    if (stack && stack.classList.contains('stack-collapsed')) {
      stack.classList.remove('stack-collapsed');
      stack.dataset.userToggled = '1';
      const btn = stack.querySelector(':scope > .tool-group-bar .stack-btn');
      if (btn) btn.textContent = '收起步骤';
    }
  }

  AG.highlightActiveFindMatch = function highlightActiveFindMatch(scroll = true) {
    const fs = AG.state.findState;
    const foldedCnt = Array.isArray(fs.foldedMsgIndices) ? fs.foldedMsgIndices.length : 0;
    fs.matches.forEach((m) => m.classList.remove('active'));
    if (fs.matches.length === 0) {
      AG.els.findCount.textContent = foldedCnt > 0 ? `0 / 0 (+${foldedCnt} 历史)` : '0 / 0';
      return;
    }
    if (fs.current < 0) fs.current = fs.matches.length - 1;
    if (fs.current >= fs.matches.length) fs.current = 0;
    const active = fs.matches[fs.current];
    revealFoldedMatchAncestors(active);
    active.classList.add('active');
    AG.els.findCount.textContent =
      foldedCnt > 0 ? `${fs.current + 1} / ${fs.matches.length} (+${foldedCnt} 历史)` : `${fs.current + 1} / ${fs.matches.length}`;
    if (scroll) {
      AG.cancelPinScrollToBottom?.();
      active.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  AG.navigateFindMatch = async function navigateFindMatch(delta) {
    const fs = AG.state.findState;
    const folded = Array.isArray(fs.foldedMsgIndices) ? fs.foldedMsgIndices : [];
    const nextIdx = fs.current + delta;
    // When stepping past the top (or wrapping past the bottom) and older folded matches exist, expand on demand!
    if (folded.length > 0 && ((delta < 0 && nextIdx < 0) || (delta > 0 && nextIdx >= fs.matches.length))) {
      const targetMsgIdx = delta < 0 ? folded[folded.length - 1] : folded[0];
      const q = fs.query;
      const myGen = ++findExpandGen;
      await AG.ensureMessageIndexMounted(targetMsgIdx);
      if (myGen !== findExpandGen || !AG.state.findState.open || AG.state.findState.query !== q) return;
      AG.runFindInChat(true, { preferMsgIdx: targetMsgIdx, allowAutoExpand: false });
      return;
    }
    fs.current = nextIdx;
    AG.highlightActiveFindMatch(true);
  };

  AG.openFindBar = function openFindBar(opts = {}) {
    AG.state.findState.open = true;
    AG.els.findBar.style.display = 'flex';
    AG.els.findInput.focus();
    AG.els.findInput.select();
    if (!opts?.skipInitialRun && AG.els.findInput.value.trim()) {
      AG.runFindInChat(true, opts);
    }
  };

  AG.closeFindBar = function closeFindBar() {
    AG.state.findState.open = false;
    AG.els.findBar.style.display = 'none';
    AG.clearFindHighlights();
  };

  // =========================================================================
  // Conversation Prompt Outline / Quick Jump Popover (for long conversations)
  // =========================================================================
  function getCurrentWindowStartIdx(conv) {
    const total = Array.isArray(conv?.messages) ? conv.messages.length : 0;
    if (total <= WINDOW_THRESHOLD) return 0;
    const count =
      AG.state.renderedMsgWindow?.convId === conv.id
        ? Math.max(INITIAL_RENDER_WINDOW, AG.state.renderedMsgWindow.count)
        : INITIAL_RENDER_WINDOW;
    return Math.max(0, total - count);
  }

  AG.buildChatOutlineEntries = function buildChatOutlineEntries(conv) {
    if (!conv || !Array.isArray(conv.messages) || conv.messages.length === 0) return [];
    const startIdx = getCurrentWindowStartIdx(conv);
    const entries = [];
    let turnNum = 0;
    for (let i = 0; i < conv.messages.length; i++) {
      const m = conv.messages[i];
      if (!m || m.role !== 'user') continue;
      turnNum++;
      const raw = String(m.rawText ?? m.displayText ?? m.text ?? '')
        .replace(/^\[编排[^\]]*\]\s*/, '')
        .replace(/\s+/g, ' ')
        .trim();
      const attFallback =
        Array.isArray(m.attachments) && m.attachments.length > 0
          ? `[附件: ${m.attachments[0].name || m.attachments.length + ' 项'}]`
          : '（空消息）';
      const preview = raw || attFallback;
      entries.push({
        msgIdx: i,
        msgId: m.id || '',
        turnNum,
        preview: preview.length > 84 ? `${preview.slice(0, 84)}…` : preview,
        fullText: preview,
        clock: AG.formatClockTime(m.timestamp),
        folded: i < startIdx
      });
    }
    return entries;
  };

  AG.renderChatOutline = function renderChatOutline(query = '') {
    const pop = AG.els.chatOutlinePopover;
    if (!pop) return;
    const conv = AG.state.activeConv;
    const entries = AG.buildChatOutlineEntries(conv);
    const q = String(query || '').trim().toLowerCase();
    const filtered = q
      ? entries.filter((it) => it.fullText.toLowerCase().includes(q) || `#${it.turnNum}`.includes(q))
      : entries;

    const showFilter = entries.length >= 5;
    const existingInput = pop.querySelector('#co-filter-input');
    const keepInput = Boolean(showFilter && existingInput);

    const listHtml =
      filtered.length === 0
        ? `<div class="co-empty">${entries.length === 0 ? '当前对话暂无历史提问' : '未找到匹配的提问'}</div>`
        : filtered
            .map(
              (it) => `<button type="button" class="co-item ${it.folded ? 'is-folded' : ''}" data-outline-idx="${it.msgIdx}" title="${AG.escapeHtml(it.fullText)}">
                <span class="co-turn-num">#${it.turnNum}</span>
                <span class="co-text">${AG.escapeHtml(it.preview)}</span>
                <span class="co-meta">
                  ${it.folded ? '<span class="co-folded-tag">历史</span>' : ''}
                  ${it.clock ? `<span>${AG.escapeHtml(it.clock)}</span>` : ''}
                </span>
              </button>`
            )
            .join('');

    if (keepInput) {
      const listEl = pop.querySelector('.co-list');
      const countEl = pop.querySelector('.co-count');
      if (listEl) listEl.innerHTML = listHtml;
      if (countEl) countEl.textContent = q ? `${filtered.length} / ${entries.length} 轮` : `共 ${entries.length} 轮提问`;
      return;
    }

    const filterHtml = showFilter
      ? `<div class="co-search-row">
           <input type="text" id="co-filter-input" class="co-filter-input" placeholder="筛选提问关键词或 #轮次…" value="${AG.escapeHtml(query)}" />
         </div>`
      : '';

    pop.innerHTML = `
      <div class="co-head">
        <span class="co-title">提问目录</span>
        <span class="co-count">${q ? `${filtered.length} / ${entries.length} 轮` : `共 ${entries.length} 轮提问`}</span>
      </div>
      ${filterHtml}
      <div class="co-list">${listHtml}</div>
      ${
        entries.length > 0
          ? `<div class="co-foot">
               <button type="button" class="co-foot-btn" data-outline-edge="top">↑ 第一轮</button>
               <button type="button" class="co-foot-btn" data-outline-edge="bottom">↓ 最新一轮</button>
             </div>`
          : ''
      }`;
  };

  AG.closeChatOutline = function closeChatOutline() {
    if (AG.els.chatOutlinePopover) AG.els.chatOutlinePopover.style.display = 'none';
    if (AG.els.btnChatOutline) AG.els.btnChatOutline.classList.remove('active');
  };

  AG.toggleChatOutline = function toggleChatOutline() {
    const pop = AG.els.chatOutlinePopover;
    if (!pop) return;
    const isOpen = pop.style.display === 'flex';
    if (isOpen) {
      AG.closeChatOutline();
      return;
    }
    AG.closeAllPopovers('outline');
    AG.renderChatOutline('');
    pop.style.display = 'flex';
    if (AG.els.btnChatOutline) AG.els.btnChatOutline.classList.add('active');
    // Scroll outline list to bottom so the most recent turns are immediately visible, and focus filter if present
    const listEl = pop.querySelector('.co-list');
    if (listEl) listEl.scrollTop = listEl.scrollHeight;
    const filterInp = pop.querySelector('#co-filter-input');
    if (filterInp) setTimeout(() => filterInp.focus(), 16);
  };

  AG.jumpToMessageIndex = async function jumpToMessageIndex(msgIdx) {
    const conv = AG.state.activeConv;
    if (!conv || !Array.isArray(conv.messages)) return false;
    const idx = Number(msgIdx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= conv.messages.length) return false;

    const startIdx = getCurrentWindowStartIdx(conv);
    if (idx < startIdx) {
      const needed = conv.messages.length - idx + 4;
      AG.state.renderedMsgWindow = { convId: conv.id, count: Math.min(conv.messages.length, needed) };
      await AG.renderAllMessages(false);
    }

    const row = AG.els.messagesInner?.querySelector(`.msg-row[data-msg-idx="${idx}"]`);
    if (!row) return false;
    AG.cancelPinScrollToBottom?.();
    AG.closeChatOutline();
    row.scrollIntoView({ behavior: 'smooth', block: 'start' });
    row.classList.remove('msg-jump-flash');
    void row.offsetWidth;
    row.classList.add('msg-jump-flash');
    setTimeout(() => row.classList.remove('msg-jump-flash'), 1500);
    AG.updateScrollBottomButton();
    return true;
  };
})();

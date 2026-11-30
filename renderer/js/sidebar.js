(function () {
  const AG = (window.AG = window.AG || {});

  AG.updateCliFooterStatus = function updateCliFooterStatus() {
    const runningCount = AG.state.activeRuns.size;
    const dot = AG.els.cliStatus.querySelector('.status-dot');
    dot.classList.toggle('busy', runningCount > 0);
    const ver = AG.state.agyVersion ? ` v${AG.state.agyVersion}` : '';
    if (runningCount > 0) {
      AG.els.cliStatusText.textContent = `${runningCount} 个对话运行中…`;
    } else {
      AG.els.cliStatusText.textContent = `agy${ver} 就绪`;
    }

    if (runningCount > 0) {
      AG.els.runningCountBadge.style.display = 'inline-flex';
      AG.els.runningCountBadge.textContent = String(runningCount);
    } else {
      AG.els.runningCountBadge.style.display = 'none';
    }
  };

  AG.renderConversationList = function renderConversationList() {
    AG.updateCliFooterStatus();

    const q = AG.state.searchQuery.trim().toLowerCase();
    const filter = AG.state.sidebarFilter;
    const activeCwdKey = AG.normalizePathKey(AG.state.activeConv?.cwd || AG.state.settings.cwd);

    const listMap = new Map();
    for (const c of AG.state.conversations) {
      listMap.set(c.id, c);
    }
    for (const [convId, runCtx] of AG.state.activeRuns.entries()) {
      if (!listMap.has(convId)) {
        listMap.set(convId, {
          id: convId,
          conversationId: runCtx.conv.conversationId,
          title: runCtx.conv.title || '新对话',
          source: runCtx.conv.source || 'desktop',
          cwd: runCtx.conv.cwd,
          pinned: Boolean(runCtx.conv.pinned),
          updatedAt: runCtx.conv.updatedAt || Date.now()
        });
      }
    }

    const allItems = Array.from(listMap.values());
    allItems.sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });

    const filtered = allItems.filter((c) => {
      const isRunning = AG.state.activeRuns.has(c.id);
      if (filter === 'running' && !isRunning) return false;
      if (filter === 'pinned' && !c.pinned) return false;
      if (filter === 'workspace') {
        const itemKey = AG.normalizePathKey(c.cwd);
        if (!itemKey || itemKey !== activeCwdKey) return false;
      }
      if (!q) return true;
      return (
        (c.title || '').toLowerCase().includes(q) ||
        (c.conversationId || '').toLowerCase().includes(q) ||
        (c.cwd || '').toLowerCase().includes(q)
      );
    });

    const hitMap = new Map();
    if (q && Array.isArray(AG.state.sidebarContentHits)) {
      for (const h of AG.state.sidebarContentHits) {
        if (h && h.convId) hitMap.set(h.convId, h);
      }
    }

    const contentHits = q && Array.isArray(AG.state.sidebarContentHits)
      ? AG.state.sidebarContentHits.filter((h) => h && h.convId && !filtered.some((c) => c.id === h.convId))
      : [];

    if (filtered.length === 0 && contentHits.length === 0) {
      const emptyText =
        filter === 'running'
          ? '当前没有运行中的对话'
          : filter === 'pinned'
          ? '暂无已置顶的对话'
          : filter === 'workspace'
          ? '当前工作区目录下暂无对话'
          : '暂无匹配对话';
      AG.els.convList.innerHTML = `<div class="conv-empty">${emptyText}</div>`;
      AG.state.sidebarKbIndex = -1;
      AG.updateBatchBarUI();
      return;
    }

    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();

    const groups = { running: [], pinned: [], today: [], earlier: [] };
    for (const c of filtered) {
      if (AG.state.activeRuns.has(c.id)) groups.running.push(c);
      else if (c.pinned) groups.pinned.push(c);
      else if ((c.updatedAt || now) >= todayMs) groups.today.push(c);
      else groups.earlier.push(c);
    }

    let html = '';
    const renderGroup = (label, items) => {
      if (!items.length) return;
      html += `<div class="conv-group-label">${label}</div>`;
      for (const c of items) {
        const isActive = AG.state.activeConv && AG.state.activeConv.id === c.id;
        const isRunning = AG.state.activeRuns.has(c.id);
        const isUnread = AG.state.unreadConvIds.has(c.id);
        const queueLen = (AG.state.messageQueues.get(c.id) || []).length;
        const wsName = c.cwd ? AG.folderBaseName(c.cwd) : '';
        const dualHit = q ? hitMap.get(c.id) : null;
        const hasBodyMatch = Boolean(dualHit && (dualHit.matchIn === 'content' || dualHit.matchIn === 'both'));
        const searchQueryAttr = hasBodyMatch
          ? ` data-search-query="${AG.escapeHtml(AG.state.searchQuery.trim())}"${Number.isInteger(dualHit.msgIdx) && dualHit.msgIdx >= 0 ? ` data-search-msg-idx="${dualHit.msgIdx}"` : ''}`
          : '';

        const batchMode = Boolean(AG.state.batchMode);
        const isChecked = batchMode && AG.state.batchSelected.has(c.id);
        const statusIndicator = batchMode
          ? `<input type="checkbox" class="conv-batch-chk" data-batch-id="${AG.escapeHtml(c.id)}" ${isChecked ? 'checked' : ''} aria-label="选择 ${AG.escapeHtml(c.title || '新对话')}" />`
          : isRunning
          ? '<span class="conv-running-spinner" title="正在后台运行"></span>'
          : isUnread
          ? '<span class="conv-unread-dot" title="后台任务已完成"></span>'
          : '';

        html += `<div class="conv-item ${isActive ? 'active' : ''} ${isRunning ? 'is-running' : ''} ${isChecked ? 'batch-selected' : ''}" data-conv-id="${AG.escapeHtml(c.id)}"${searchQueryAttr} tabindex="0" role="button" aria-current="${isActive ? 'true' : 'false'}">
          ${statusIndicator}
          <div class="conv-item-main">
            <div class="conv-item-title" title="${AG.escapeHtml(c.title || '新对话')}">${q && AG.highlightSearchText ? AG.highlightSearchText(c.title || '新对话', AG.state.searchQuery.trim()) : AG.escapeHtml(c.title || '新对话')}</div>
            <div class="conv-item-meta">
              ${c.source === 'cli' ? '<span class="badge-cli">CLI</span>' : ''}
              ${queueLen > 0 ? `<span class="badge-queue">排队 ${queueLen}</span>` : ''}
              ${wsName ? `<span class="badge-ws" title="${AG.escapeHtml(c.cwd)}">${AG.escapeHtml(wsName)}</span>` : ''}
              <span>${isRunning ? '运行中' : AG.formatTimeAgo(c.updatedAt)}</span>
            </div>
            ${hasBodyMatch && dualHit.snippet ? `<div class="conv-hit-snippet">${AG.highlightSearchText ? AG.highlightSearchText(dualHit.snippet, AG.state.searchQuery.trim()) : AG.escapeHtml(dualHit.snippet)}</div>` : ''}
          </div>
          ${
            batchMode
              ? ''
              : `<div class="conv-item-actions">
            <button type="button" class="conv-action-btn ${c.pinned ? 'pinned' : ''}" data-action="pin" data-id="${AG.escapeHtml(c.id)}" title="${c.pinned ? '取消置顶' : '置顶'}" aria-label="${c.pinned ? '取消置顶' : '置顶对话'}">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="${c.pinned ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z"/></svg>
            </button>
            <button type="button" class="conv-action-btn" data-action="rename" data-id="${AG.escapeHtml(c.id)}" title="重命名" aria-label="重命名对话">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </button>
            <button type="button" class="conv-action-btn del" data-action="delete" data-id="${AG.escapeHtml(c.id)}" title="删除" aria-label="删除对话">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
            </button>
          </div>`
          }
        </div>`;
      }
    };

    const prevScrollTop = AG.els.convList.scrollTop;
    renderGroup('运行中', groups.running);
    renderGroup('已置顶', groups.pinned);
    renderGroup('今天', groups.today);
    renderGroup('更早', groups.earlier);
    if (contentHits.length > 0) {
      html += `<div class="conv-group-label">正文全文命中 (${contentHits.length})</div>`;
      for (const h of contentHits) {
        const isActive = AG.state.activeConv && AG.state.activeConv.id === h.convId;
        html += `<div class="conv-item conv-content-hit ${isActive ? 'active' : ''}" data-conv-id="${AG.escapeHtml(h.convId)}" data-search-query="${AG.escapeHtml(AG.state.searchQuery.trim())}"${Number.isInteger(h.msgIdx) && h.msgIdx >= 0 ? ` data-search-msg-idx="${h.msgIdx}"` : ''} tabindex="0" role="button" aria-current="${isActive ? 'true' : 'false'}">
          <div class="conv-item-main">
            <div class="conv-item-title" title="${AG.escapeHtml(h.title || '新对话')}">${AG.escapeHtml(h.title || '新对话')}</div>
            <div class="conv-hit-snippet">${AG.highlightSearchText ? AG.highlightSearchText(h.snippet || '', AG.state.searchQuery.trim()) : AG.escapeHtml(h.snippet || '')}</div>
          </div>
        </div>`;
      }
    }
    AG.els.convList.innerHTML = html;
    AG.els.convList.scrollTop = prevScrollTop;
    AG.updateSidebarKbHighlight();
    AG.updateBatchBarUI();
  };

  AG.updateSidebarKbHighlight = function updateSidebarKbHighlight() {
    const rows = Array.from(AG.els.convList.querySelectorAll('.conv-item[data-conv-id]'));
    if (rows.length === 0 || AG.state.sidebarKbIndex < 0) {
      rows.forEach((r) => r.classList.remove('kb-selected'));
      return null;
    }
    if (AG.state.sidebarKbIndex >= rows.length) AG.state.sidebarKbIndex = rows.length - 1;
    let activeRow = null;
    rows.forEach((r, idx) => {
      const sel = idx === AG.state.sidebarKbIndex;
      r.classList.toggle('kb-selected', sel);
      if (sel) activeRow = r;
    });
    if (activeRow) activeRow.scrollIntoView({ block: 'nearest' });
    return activeRow;
  };

  AG.updateBatchBarUI = function updateBatchBarUI() {
    const on = Boolean(AG.state.batchMode);
    if (AG.els.btnBatchConvs) AG.els.btnBatchConvs.classList.toggle('active', on);
    if (AG.els.sidebarBatchBar) AG.els.sidebarBatchBar.style.display = on ? 'flex' : 'none';
    if (AG.els.btnBatchDelete) {
      const cnt = AG.state.batchSelected.size;
      AG.els.btnBatchDelete.textContent = `删除 (${cnt})`;
      AG.els.btnBatchDelete.disabled = cnt === 0;
    }
  };

  AG.refreshConversationList = async function refreshConversationList() {
    AG.state.conversations = await AG.api.listConversations();
    AG.renderConversationList();
  };

  AG.startInlineRename = function startInlineRename(convId, targetEl, currentTitle) {
    if (!targetEl || targetEl.querySelector('input')) return;
    const originalText = currentTitle ?? targetEl.textContent ?? '';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'inline-rename-input';
    input.value = originalText;

    targetEl.textContent = '';
    targetEl.appendChild(input);
    input.focus();
    input.select();

    let finished = false;
    const finish = async (save) => {
      if (finished) return;
      finished = true;
      const next = input.value.trim();
      if (save && next && next !== originalText) {
        await AG.api.updateConversationMeta(convId, { title: next });
        if (AG.state.activeConv?.id === convId) {
          AG.state.activeConv.title = next;
          AG.els.activeChatTitle.textContent = next;
        }
        const runCtx = AG.state.activeRuns.get(convId);
        if (runCtx) runCtx.conv.title = next;
        await AG.refreshConversationList();
        AG.showToast('已更新对话标题');
      } else {
        targetEl.textContent = originalText;
      }
    };

    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
  };
})();

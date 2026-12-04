(function () {
  const AG = (window.AG = window.AG || {});

  const DRAFTS_STORAGE_KEY = 'ag_desktop_drafts_v1';
  const MAX_PERSISTED_DRAFTS = 40;
  let mentionDebounceTimer = null;
  let draftPersistTimer = null;

  function sanitizeDraftAttachments(list) {
    if (!Array.isArray(list) || list.length === 0) return [];
    const out = [];
    for (const a of list.slice(0, 20)) {
      if (!a || typeof a.path !== 'string' || !a.path) continue;
      const name = a.name || a.path.split(/[\\/]/).pop() || a.path;
      const isImage = Boolean(a.isImage);
      const isVideo = !isImage && Boolean(a.isVideo || AG.isVideoPath?.(name));
      out.push({
        path: a.path,
        name,
        isImage,
        isVideo,
        size: Number(a.size) || 0
      });
    }
    return out;
  }

  function hydrateDraftAttachments(list) {
    if (!Array.isArray(list) || list.length === 0) return [];
    return list
      .filter((a) => a && typeof a.path === 'string' && a.path)
      .map((a) => {
        const name = a.name || a.path.split(/[\\/]/).pop() || a.path;
        const isImage = Boolean(a.isImage);
        const isVideo = !isImage && Boolean(a.isVideo || AG.isVideoPath?.(name));
        return {
          path: a.path,
          name,
          isImage,
          isVideo,
          size: Number(a.size) || 0,
          previewUrl: (isImage || isVideo) ? AG.toLocalFileUrl(a.path) : null
        };
      });
  }

  function loadPersistedDrafts() {
    try {
      const raw = localStorage.getItem(DRAFTS_STORAGE_KEY);
      if (!raw) return;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return;
      for (const [id, d] of Object.entries(obj)) {
        if (!id || !d || typeof d !== 'object') continue;
        const text = typeof d.text === 'string' ? d.text : '';
        const attachments = hydrateDraftAttachments(d.attachments);
        if (!text && attachments.length === 0) continue;
        AG.state.drafts.set(id, {
          text,
          attachments,
          updatedAt: Number(d.updatedAt) || Date.now()
        });
      }
    } catch {}
  }

  AG.persistDraftsNow = function persistDraftsNow() {
    if (draftPersistTimer) {
      clearTimeout(draftPersistTimer);
      draftPersistTimer = null;
    }
    try {
      const entries = Array.from(AG.state.drafts.entries())
        .filter(([, d]) => d && (d.text || (Array.isArray(d.attachments) && d.attachments.length > 0)))
        .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
        .slice(0, MAX_PERSISTED_DRAFTS);
      const out = {};
      for (const [id, d] of entries) {
        out[id] = {
          text: String(d.text || '').slice(0, 32000),
          attachments: sanitizeDraftAttachments(d.attachments),
          updatedAt: d.updatedAt || Date.now()
        };
      }
      if (Object.keys(out).length === 0) {
        localStorage.removeItem(DRAFTS_STORAGE_KEY);
      } else {
        localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(out));
      }
    } catch {}
  };

  AG.schedulePersistDrafts = function schedulePersistDrafts() {
    if (draftPersistTimer) clearTimeout(draftPersistTimer);
    draftPersistTimer = setTimeout(() => {
      draftPersistTimer = null;
      AG.persistDraftsNow();
    }, 250);
  };

  function getDraftKeyForConv(conv) {
    if (!conv || !conv.id) return '';
    // Unsaved blank new chats share a stable key so an unsent draft survives restart
    const isBlankNew = (!Array.isArray(conv.messages) || conv.messages.length === 0) && !conv.conversationId && !AG.state.conversations.some((c) => c.id === conv.id);
    return isBlankNew ? '__new_chat__' : conv.id;
  }

  AG.deleteDraft = function deleteDraft(convId) {
    if (!convId) return;
    const deletedDirect = AG.state.drafts.delete(convId);
    let deletedBlank = false;
    if (AG.state.activeConv?.id === convId && getDraftKeyForConv(AG.state.activeConv) === '__new_chat__') {
      deletedBlank = AG.state.drafts.delete('__new_chat__');
    }
    if (deletedDirect || deletedBlank) {
      AG.schedulePersistDrafts();
    }
  };

  AG.autoResizeTextarea = function autoResizeTextarea() {
    const el = AG.els.promptInput;
    el.style.height = 'auto';
    el.style.height = `${Math.min(220, Math.max(46, el.scrollHeight))}px`;
  };

  AG.saveCurrentDraft = function saveCurrentDraft() {
    const conv = AG.state.activeConv;
    const key = getDraftKeyForConv(conv);
    if (!key) return;
    const text = AG.els.promptInput.value;
    const attachments = AG.state.attachedFiles.slice();
    if (!text && attachments.length === 0) {
      if (AG.state.drafts.delete(key)) {
        AG.schedulePersistDrafts();
      }
    } else {
      AG.state.drafts.set(key, { text, attachments, updatedAt: Date.now() });
      AG.schedulePersistDrafts();
    }
  };

  AG.restoreDraft = function restoreDraft(convId) {
    const key = AG.state.activeConv?.id === convId ? getDraftKeyForConv(AG.state.activeConv) : convId;
    const draft = key ? AG.state.drafts.get(key) || (convId && convId !== key ? AG.state.drafts.get(convId) : null) : null;
    AG.els.promptInput.value = draft ? draft.text : '';
    AG.state.attachedFiles = draft ? draft.attachments.slice() : [];
    AG.state.promptHistoryIdx = -1;
    AG.autoResizeTextarea();
    AG.renderAttachments();
    AG.renderQueueBanner();
    AG.hideSlashMenu();
    AG.hideMentionMenu();
  };

  loadPersistedDrafts();

  // Two-Level Main Model + Thinking Effort Picker Popover
  const EFFORT_META = {
    max: { order: 0, label: 'Max', cn: '最高' },
    xhigh: { order: 1, label: 'XHigh', cn: '极高' },
    high: { order: 2, label: 'High', cn: '高' },
    medium: { order: 3, label: 'Medium', cn: '中' },
    low: { order: 4, label: 'Low', cn: '低' },
    minimal: { order: 5, label: 'Minimal', cn: '极简' },
    none: { order: 6, label: 'None', cn: '关闭' }
  };

  let lastMainModelMap = new Map();

  function parseModelBaseAndEffort(m) {
    const id = String(m?.id || '').trim();
    const label = String(m?.label || id).trim();
    const labelMatch = label.match(/^(.+?)\s*\((max|xhigh|high|medium|low|minimal|none)\)\s*$/i);
    const idMatch = id.match(/^(.+?)-(max|xhigh|high|medium|low|minimal|none)$/i);
    if (labelMatch) {
      const effortKey = labelMatch[2].toLowerCase();
      const meta = EFFORT_META[effortKey];
      const baseName = labelMatch[1].trim();
      const baseKey = idMatch ? idMatch[1].toLowerCase() : baseName.toLowerCase();
      return { baseKey, baseName, effortKey, effortLabel: meta.label, effortCn: meta.cn, effortOrder: meta.order, model: m };
    }
    if (idMatch) {
      const effortKey = idMatch[2].toLowerCase();
      const meta = EFFORT_META[effortKey];
      const baseName = label.replace(/\s*\([^)]+\)\s*$/, '').trim() || idMatch[1];
      return { baseKey: idMatch[1].toLowerCase(), baseName, effortKey, effortLabel: meta.label, effortCn: meta.cn, effortOrder: meta.order, model: m };
    }
    return { baseKey: id.toLowerCase(), baseName: label, effortKey: '', effortLabel: '', effortCn: '', effortOrder: 99, model: m };
  }

  AG.modelHasEmbeddedEffort = function modelHasEmbeddedEffort(modelId) {
    const id = String(modelId || '').trim();
    if (!id) return false;
    const found = (AG.state.models || []).find((m) => m && m.id === id);
    return Boolean(parseModelBaseAndEffort(found || { id, label: AG.getModelLabel(id) }).effortKey);
  };

  function classifyMainModelGroup(entry) {
    const k = (entry.baseKey || '').toLowerCase();
    const n = (entry.baseName || '').toLowerCase();
    if (k.includes('orchestrator') || n.includes('orchestrator')) return 'Orchestrator 编排';
    if (k.startsWith('gemini-4') || n.startsWith('gemini 4')) return 'Gemini 4';
    if (k.includes('flash') || n.includes('flash')) return 'Gemini 3.8';
    if (k.includes('claude') || n.includes('claude')) return 'Claude 5.5';
    if (k.includes('gpt') || n.includes('gpt')) return 'GPT-OSS';
    return '其他模型';
  }

  AG.groupMainModels = function groupMainModels(models, query = '', activeId = '', favSet = new Set()) {
    const q = String(query || '').trim().toLowerCase();
    const byBase = new Map();

    for (const m of models || []) {
      const parsed = parseModelBaseAndEffort(m);
      if (!byBase.has(parsed.baseKey)) {
        byBase.set(parsed.baseKey, {
          baseKey: parsed.baseKey,
          baseName: parsed.baseName,
          variants: []
        });
      }
      byBase.get(parsed.baseKey).variants.push({
        id: m.id,
        label: m.label,
        effortKey: parsed.effortKey,
        effortLabel: parsed.effortLabel,
        effortCn: parsed.effortCn,
        effortOrder: parsed.effortOrder
      });
    }

    const entries = [];
    for (const entry of byBase.values()) {
      entry.variants.sort((a, b) => a.effortOrder - b.effortOrder);
      if (q) {
        const matchesBase = entry.baseName.toLowerCase().includes(q) || entry.baseKey.includes(q);
        const matchesVariant = entry.variants.some(
          (v) =>
            v.id.toLowerCase().includes(q) ||
            v.label.toLowerCase().includes(q) ||
            v.effortLabel.toLowerCase().includes(q) ||
            (v.effortCn && v.effortCn.includes(q))
        );
        if (!matchesBase && !matchesVariant) continue;
      }
      entry.activeVariant = entry.variants.find((v) => v.id === activeId) || null;
      entry.isFav = entry.variants.some((v) => favSet.has(v.id));
      entry.defaultVariant =
        entry.activeVariant ||
        entry.variants.find((v) => favSet.has(v.id)) ||
        entry.variants.find((v) => v.effortKey === 'high') ||
        entry.variants.find((v) => v.effortKey === 'xhigh') ||
        entry.variants.find((v) => v.effortKey === 'medium') ||
        entry.variants[0];
      entries.push(entry);
    }
    return entries;
  };

  function positionModelEffortPopover(anchorRowEl) {
    const popover = AG.els.modelPickerPopover;
    const effortEl = AG.els.modelPickerEffortPopover;
    if (!popover || !effortEl || effortEl.style.display === 'none') return;

    const popRect = popover.getBoundingClientRect();
    const effortW = effortEl.offsetWidth || 226;
    const effortH = effortEl.offsetHeight || 180;

    if (popRect.right + 8 + effortW > window.innerWidth - 12 && popRect.left - 8 - effortW > 12) {
      effortEl.style.left = 'auto';
      effortEl.style.right = 'calc(100% + 8px)';
    } else {
      effortEl.style.right = 'auto';
      effortEl.style.left = 'calc(100% + 8px)';
    }

    let top = 0;
    if (anchorRowEl) {
      const rowRect = anchorRowEl.getBoundingClientRect();
      top = Math.round(rowRect.top - popRect.top - 6);
    }
    const maxTop = Math.max(0, Math.round(popRect.height - effortH));
    top = Math.max(0, Math.min(top, maxTop));
    effortEl.style.bottom = 'auto';
    effortEl.style.top = `${top}px`;
  }

  AG.closeModelEffortPopover = function closeModelEffortPopover() {
    AG.state.modelPickerExpandedBase = '';
    AG.state.modelPickerEffortIndex = 0;
    if (AG.els.modelPickerEffortPopover) {
      AG.els.modelPickerEffortPopover.style.display = 'none';
      AG.els.modelPickerEffortPopover.innerHTML = '';
    }
    if (AG.els.modelPickerList) {
      AG.els.modelPickerList.querySelectorAll('.mp-item.expanded').forEach((el) => el.classList.remove('expanded'));
    }
  };

  AG.openModelEffortPopover = function openModelEffortPopover(baseKey, anchorRowEl = null) {
    const entry = lastMainModelMap.get(baseKey);
    const effortEl = AG.els.modelPickerEffortPopover;
    if (!entry || !effortEl || entry.variants.length <= 1) {
      AG.closeModelEffortPopover();
      return;
    }

    const activeId = AG.getActiveModelId();
    AG.state.modelPickerExpandedBase = baseKey;
    const activeIdx = entry.variants.findIndex((v) => v.id === activeId);
    AG.state.modelPickerEffortIndex = activeIdx >= 0 ? activeIdx : 0;

    AG.els.modelPickerList.querySelectorAll('.mp-item').forEach((el) => {
      el.classList.toggle('expanded', el.dataset.expandBase === baseKey);
    });

    const rowsHtml = entry.variants
      .map((v, idx) => {
        const isSelected = v.id === activeId;
        const isKb = idx === AG.state.modelPickerEffortIndex;
        const title = v.effortLabel || v.label;
        const cn = v.effortCn ? `<span class="mp-effort-cn">${AG.escapeHtml(v.effortCn)}</span>` : '';
        return `<div class="mp-effort-item ${isSelected ? 'selected' : ''} ${isKb ? 'kb-active' : ''}" data-pick-model="${AG.escapeHtml(v.id)}" data-effort-idx="${idx}">
          <div class="mp-effort-main">
            <div class="mp-effort-name-row">
              <span class="mp-effort-name">${AG.escapeHtml(title)}</span>
              ${cn}
            </div>
            <div class="mp-item-id">${AG.escapeHtml(v.id)}</div>
          </div>
          ${isSelected ? '<span class="mp-effort-check">✓</span>' : ''}
        </div>`;
      })
      .join('');

    effortEl.innerHTML = `
      <div class="mp-effort-head">
        <div class="mp-effort-head-title">${AG.escapeHtml(entry.baseName)}</div>
        <div class="mp-effort-head-sub">选择思考强度以切换模型</div>
      </div>
      <div class="mp-effort-list">${rowsHtml}</div>
    `;
    effortEl.style.display = 'flex';

    const rowEl =
      anchorRowEl ||
      Array.from(AG.els.modelPickerList.querySelectorAll('.mp-item')).find((el) => el.dataset.expandBase === baseKey) ||
      null;
    positionModelEffortPopover(rowEl);
  };

  AG.renderModelPickerList = function renderModelPickerList(query = '') {
    const q = query.trim().toLowerCase();
    const activeId = AG.getActiveModelId();
    const favSet = new Set(AG.state.settings.favoriteModels || []);

    const matchedEntries = AG.groupMainModels(AG.state.models || [], q, activeId, favSet);
    lastMainModelMap = new Map(matchedEntries.map((e) => [e.baseKey, e]));

    if (matchedEntries.length === 0) {
      AG.els.modelPickerList.innerHTML = '<div class="mp-empty">未找到匹配模型</div>';
      AG.state.modelPickerIndex = 0;
      AG.closeModelEffortPopover();
      return;
    }

    const groups = new Map();
    const shownInFavs = new Set();
    if (!q) {
      const favs = matchedEntries.filter((e) => e.isFav);
      if (favs.length > 0) {
        groups.set('★ 常用收藏', favs);
        for (const f of favs) shownInFavs.add(f.baseKey);
      }
    }
    for (const entry of matchedEntries) {
      if (shownInFavs.has(entry.baseKey)) continue;
      const fam = classifyMainModelGroup(entry);
      if (!groups.has(fam)) groups.set(fam, []);
      groups.get(fam).push(entry);
    }

    const totalItems = Array.from(groups.values()).reduce((acc, arr) => acc + arr.length, 0);
    AG.state.modelPickerIndex = Math.max(0, Math.min(AG.state.modelPickerIndex, totalItems - 1));

    const expandedBase = AG.state.modelPickerExpandedBase;
    let html = '';
    let flatIdx = 0;
    for (const [groupName, items] of groups.entries()) {
      html += `<div class="mp-group-label">${AG.escapeHtml(groupName)}</div>`;
      for (const entry of items) {
        const hasMultiple = entry.variants.length > 1;
        const isSelected = Boolean(entry.activeVariant);
        const isExpanded = hasMultiple && expandedBase === entry.baseKey;
        const isKbActive = flatIdx === AG.state.modelPickerIndex;
        const ctxLim = AG.formatNumber(AG.getModelContextLimit(entry.defaultVariant.id));
        const activeEffortBadge =
          isSelected && entry.activeVariant.effortLabel
            ? `<span class="mp-effort-badge">${AG.escapeHtml(entry.activeVariant.effortLabel)}</span>`
            : '';
        const subtitle = hasMultiple
          ? entry.variants.map((v) => v.effortLabel || v.label).join(' · ')
          : entry.variants[0].effortLabel
            ? `${entry.variants[0].effortLabel} · ${entry.variants[0].id}`
            : entry.variants[0].id;
        const actionAttr = hasMultiple
          ? `data-expand-base="${AG.escapeHtml(entry.baseKey)}"`
          : `data-pick-model="${AG.escapeHtml(entry.variants[0].id)}"`;
        const chevronHtml = hasMultiple
          ? '<span class="mp-chevron" title="选择思考强度"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 6 15 12 9 18"/></svg></span>'
          : '';
        html += `<div class="mp-item ${isSelected ? 'selected' : ''} ${isExpanded ? 'expanded' : ''} ${isKbActive ? 'kb-active' : ''}" ${actionAttr} data-mp-idx="${flatIdx}">
          <div class="mp-item-main">
            <div class="mp-item-label-row">
              <span class="mp-item-label">${AG.escapeHtml(entry.baseName)}</span>
              ${activeEffortBadge}
              <span class="mp-ctx-tag" title="上下文窗口上限">${ctxLim}</span>
            </div>
            <div class="mp-item-id">${AG.escapeHtml(subtitle)}</div>
          </div>
          <div class="mp-item-right">
            <button class="mp-fav-btn ${entry.isFav ? 'fav' : ''}" data-toggle-fav-base="${AG.escapeHtml(entry.baseKey)}" title="${entry.isFav ? '取消收藏' : '加入收藏'}">${entry.isFav ? '★' : '☆'}</button>
            ${chevronHtml}
          </div>
        </div>`;
        flatIdx++;
      }
    }
    AG.els.modelPickerList.innerHTML = html;
    const kbEl = AG.els.modelPickerList.querySelector('.mp-item.kb-active');
    if (kbEl) kbEl.scrollIntoView({ block: 'nearest' });

    if (expandedBase && lastMainModelMap.has(expandedBase) && lastMainModelMap.get(expandedBase).variants.length > 1) {
      AG.openModelEffortPopover(expandedBase);
    } else if (expandedBase) {
      AG.closeModelEffortPopover();
    }
  };

  AG.moveModelPickerSelection = function moveModelPickerSelection(delta) {
    if (AG.state.modelPickerExpandedBase && AG.els.modelPickerEffortPopover?.style.display === 'flex') {
      const eItems = AG.els.modelPickerEffortPopover.querySelectorAll('.mp-effort-item');
      if (eItems.length === 0) return;
      AG.state.modelPickerEffortIndex = (AG.state.modelPickerEffortIndex + delta + eItems.length) % eItems.length;
      eItems.forEach((el, idx) => el.classList.toggle('kb-active', idx === AG.state.modelPickerEffortIndex));
      const activeEl = eItems[AG.state.modelPickerEffortIndex];
      if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
      return;
    }
    const items = AG.els.modelPickerList.querySelectorAll('.mp-item');
    if (items.length === 0) return;
    AG.state.modelPickerIndex = (AG.state.modelPickerIndex + delta + items.length) % items.length;
    items.forEach((el, idx) => el.classList.toggle('kb-active', idx === AG.state.modelPickerIndex));
    const activeEl = items[AG.state.modelPickerIndex];
    if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
  };

  AG.confirmModelPickerSelection = function confirmModelPickerSelection() {
    if (AG.state.modelPickerExpandedBase && AG.els.modelPickerEffortPopover?.style.display === 'flex') {
      const eEl =
        AG.els.modelPickerEffortPopover.querySelector('.mp-effort-item.kb-active') ||
        AG.els.modelPickerEffortPopover.querySelector('.mp-effort-item');
      if (eEl?.dataset.pickModel) {
        AG.selectModel(eEl.dataset.pickModel);
      }
      return;
    }
    const activeEl =
      AG.els.modelPickerList.querySelector('.mp-item.kb-active') ||
      AG.els.modelPickerList.querySelector('.mp-item');
    if (!activeEl) return;
    if (activeEl.dataset.expandBase) {
      AG.openModelEffortPopover(activeEl.dataset.expandBase, activeEl);
    } else if (activeEl.dataset.pickModel) {
      AG.selectModel(activeEl.dataset.pickModel);
    }
  };

  AG.toggleModelPicker = function toggleModelPicker() {
    const isOpen = AG.els.modelPickerPopover.style.display === 'flex';
    if (isOpen) {
      AG.closeModelPicker();
    } else {
      AG.closeAllPopovers('model');
      AG.els.modelPickerSearch.value = '';
      AG.state.modelPickerIndex = 0;
      AG.closeModelEffortPopover();
      AG.renderModelPickerList('');
      AG.els.modelPickerPopover.style.display = 'flex';
      setTimeout(() => AG.els.modelPickerSearch.focus(), 20);
    }
  };

  AG.closeModelPicker = function closeModelPicker() {
    AG.closeModelEffortPopover();
    AG.els.modelPickerPopover.style.display = 'none';
  };

  AG.selectModel = async function selectModel(modelId) {
    if (!modelId) return;
    const patch = { model: modelId };
    const hasEmbedded = AG.modelHasEmbeddedEffort(modelId);
    if (hasEmbedded && (AG.state.settings.effort || AG.state.activeConv?.effort)) {
      patch.effort = '';
    }
    AG.state.settings = await AG.api.saveSettings(patch);
    if (AG.state.activeConv) {
      AG.state.activeConv.model = modelId;
      if (hasEmbedded) AG.state.activeConv.effort = '';
      if (AG.state.activeConv.messages?.length > 0) {
        await AG.api.updateConversationMeta(AG.state.activeConv.id, { model: modelId });
      }
    }
    AG.updateComposerControls();
    AG.closeModelPicker();
    AG.showToast(`已切换模型：${AG.getModelLabel(modelId)}`);
  };

  AG.toggleFavoriteMainModel = async function toggleFavoriteMainModel(baseKey) {
    const entry = lastMainModelMap.get(baseKey);
    if (!entry) return;
    const favs = new Set(AG.state.settings.favoriteModels || []);
    const hasAny = entry.variants.some((v) => favs.has(v.id));
    if (hasAny) {
      for (const v of entry.variants) favs.delete(v.id);
    } else if (entry.defaultVariant?.id) {
      favs.add(entry.defaultVariant.id);
    }
    AG.state.settings = await AG.api.saveSettings({ favoriteModels: Array.from(favs) });
    AG.renderModelPickerList(AG.els.modelPickerSearch.value);
  };

  AG.toggleFavoriteModel = async function toggleFavoriteModel(modelId) {
    const favs = new Set(AG.state.settings.favoriteModels || []);
    if (favs.has(modelId)) favs.delete(modelId);
    else favs.add(modelId);
    AG.state.settings = await AG.api.saveSettings({ favoriteModels: Array.from(favs) });
    AG.renderModelPickerList(AG.els.modelPickerSearch.value);
  };

  // Queued Follow-up Messages Banner
  AG.renderQueueBanner = function renderQueueBanner() {
    const convId = AG.state.activeConv?.id;
    const queue = convId ? AG.state.messageQueues.get(convId) || [] : [];
    const el = AG.els.queueBanner;
    if (queue.length === 0) {
      el.style.display = 'none';
      el.innerHTML = '';
      return;
    }
    el.style.display = 'flex';
    el.innerHTML = `
      <div class="queue-banner-head">
        <span class="queue-dot"></span>
        <span>排队续发 (${queue.length}) · 当前回复完成后将自动发送</span>
      </div>
      <div class="queue-items">
        ${queue
          .map(
            (q, idx) => `<div class="queue-item">
              <span class="queue-item-idx">#${idx + 1}</span>
              <span class="queue-item-text" title="${AG.escapeHtml(q.text)}">${AG.escapeHtml(q.text || '（附件消息）')}</span>
              <button class="queue-item-btn" data-queue-edit="${idx}" title="移回输入框编辑">编辑</button>
              <button class="queue-item-btn del" data-queue-remove="${idx}" title="取消排队">&times;</button>
            </div>`
          )
          .join('')}
      </div>`;
  };

  AG.renderAttachments = function renderAttachments() {
    const bar = AG.els.attachmentsBar;
    if (AG.state.attachedFiles.length === 0) {
      bar.style.display = 'none';
      bar.innerHTML = '';
      return;
    }
    bar.style.display = 'flex';
    bar.innerHTML = AG.state.attachedFiles
      .map((item, idx) => {
        if (item.isImage && item.previewUrl) {
          return `<div class="attach-chip attach-chip-img" title="点击预览图片：${AG.escapeHtml(item.path)}">
            <img src="${AG.escapeHtml(item.previewUrl)}" alt="${AG.escapeHtml(item.name)}" data-attach-preview="${idx}" />
            <div class="attach-img-meta" data-attach-preview="${idx}">
              <span class="attach-name">${AG.escapeHtml(item.name)}</span>
              ${item.size ? `<span class="attach-size">${AG.formatFileSize(item.size)}</span>` : ''}
            </div>
            <button data-remove-attach="${idx}" title="移除">&times;</button>
          </div>`;
        }
        if (item.isVideo || AG.isVideoPath?.(item.name || item.path)) {
          return `<div class="attach-chip attach-chip-video" title="点击播放视频：${AG.escapeHtml(item.path)}">
            <span class="attach-video-thumb" data-attach-preview="${idx}">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>
            </span>
            <div class="attach-img-meta" data-attach-preview="${idx}">
              <span class="attach-name">${AG.escapeHtml(item.name)}</span>
              <span class="attach-size">${item.size ? `视频 · ${AG.formatFileSize(item.size)}` : '视频文件'}</span>
            </div>
            <button data-remove-attach="${idx}" title="移除">&times;</button>
          </div>`;
        }
        return `<div class="attach-chip" title="${AG.escapeHtml(item.path)}">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
          <span class="attach-name">${AG.escapeHtml(item.name)}</span>
          <button data-remove-attach="${idx}" title="移除">&times;</button>
        </div>`;
      })
      .join('');
  };

  AG.addAttachmentPaths = function addAttachmentPaths(paths) {
    let added = 0;
    for (const entry of paths) {
      const fp = typeof entry === 'string' ? entry : entry?.path;
      const size = typeof entry === 'object' && entry ? Number(entry.size) || 0 : 0;
      if (!fp) continue;
      if (AG.state.attachedFiles.some((a) => a.path === fp)) continue;
      const name = fp.split(/[\\/]/).pop() || fp;
      const isImage = /\.(png|jpe?g|gif|webp|bmp)$/i.test(name);
      const isVideo = !isImage && Boolean(AG.isVideoPath?.(name));
      AG.state.attachedFiles.push({
        path: fp,
        name,
        isImage,
        isVideo,
        size,
        previewUrl: (isImage || isVideo) ? AG.toLocalFileUrl(fp) : null
      });
      added++;
    }
    if (added > 0) {
      AG.renderAttachments();
      AG.updateContextMeter();
      AG.saveCurrentDraft();
    }
  };

  AG.handlePasteEvent = async function handlePasteEvent(e) {
    const items = Array.from(e.clipboardData?.items || []);
    const imageItems = items.filter((item) => item.type && item.type.startsWith('image/'));
    if (imageItems.length > 0) {
      e.preventDefault();
      for (const item of imageItems) {
        const file = item.getAsFile();
        if (!file) continue;
        const dataUrl = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(file);
        });
        if (!dataUrl) continue;
        const saved = await AG.api.savePastedImage(dataUrl, file.type.split('/')[1] || 'png');
        if (saved && saved.filePath) {
          AG.state.attachedFiles.push({
            path: saved.filePath,
            name: saved.name,
            size: saved.size,
            isImage: true,
            previewUrl: saved.previewUrl
          });
          AG.renderAttachments();
          AG.updateContextMeter();
          AG.saveCurrentDraft();
          AG.showToast(`已粘贴截图：${saved.name}`);
        }
      }
      return;
    }

    // Also support pasting files copied from File Explorer (Ctrl+C -> Ctrl+V)
    const pastedFiles = Array.from(e.clipboardData?.files || []);
    if (pastedFiles.length > 0) {
      const paths = pastedFiles
        .map((f) => (AG.api.getFilePath ? AG.api.getFilePath(f) : f.path))
        .filter(Boolean);
      if (paths.length > 0) {
        e.preventDefault();
        AG.addAttachmentPaths(paths);
        AG.updateContextMeter();
        AG.showToast(`已附加 ${paths.length} 个剪贴板文件`);
      }
    }
  };

  AG.getWorkerModelOptionsHtml = function getWorkerModelOptionsHtml(selectedId = '') {
    const models = Array.isArray(AG.state.models) ? AG.state.models.slice() : [];
    const cur = String(selectedId || '').trim();
    if (cur && !models.some((m) => m.id === cur)) {
      models.unshift({ id: cur, label: AG.getModelLabel(cur) });
    }
    const hydro = models.filter((m) => /hydrogen/i.test(m.id));
    const others = models.filter((m) => !/hydrogen/i.test(m.id));
    let html = `<option value="" ${!cur ? 'selected' : ''}>跟随主模型</option>`;
    if (hydro.length > 0) {
      html += `<optgroup label="推荐执行模型 (Hydrogen)">${hydro
        .map((m) => `<option value="${AG.escapeHtml(m.id)}" ${m.id === cur ? 'selected' : ''}>${AG.escapeHtml(m.label)}</option>`)
        .join('')}</optgroup>`;
    }
    if (others.length > 0) {
      html += `<optgroup label="其他可用模型">${others
        .map((m) => `<option value="${AG.escapeHtml(m.id)}" ${m.id === cur ? 'selected' : ''}>${AG.escapeHtml(m.label)}</option>`)
        .join('')}</optgroup>`;
    }
    return html;
  };

  AG.getActiveQuickChips = function getActiveQuickChips() {
    const custom = AG.state.settings?.mobileQuickChips;
    return Array.isArray(custom) && custom.length > 0 ? custom : AG.DEFAULT_QUICK_CHIPS;
  };

  AG.renderComposerQuickChips = function renderComposerQuickChips() {
    const wrap = AG.els.composerQuickChips;
    if (!wrap) return;
    const chips = AG.getActiveQuickChips();
    const sig = JSON.stringify(chips);
    if (wrap.dataset.qcSig === sig) return;
    wrap.dataset.qcSig = sig;
    wrap.innerHTML =
      chips
        .map(
          (c, idx) =>
            `<button type="button" class="qc-chip" data-quick-chip-idx="${idx}" title="${AG.escapeHtml(c.prompt)}（点击发送 · Shift+点击填入输入框）">${AG.escapeHtml(c.label)}</button>`
        )
        .join('') +
      `<button type="button" class="qc-chip qc-edit-btn" id="btn-edit-quick-chips" title="自定义快捷指令" aria-label="自定义快捷指令">✎ 自定义</button>`;
  };

  AG.updateComposerControls = function updateComposerControls() {
    const conv = AG.state.activeConv;
    const cwd = conv?.cwd || AG.state.settings.cwd;
    AG.els.workspaceLabel.textContent = AG.shortenPath(cwd);
    AG.els.btnWorkspace.title = `当前工作区：${cwd}\n点击展开工作区快捷菜单`;

    const extraCount = Array.isArray(conv?.addDirs) ? conv.addDirs.length : 0;
    if (extraCount > 0) {
      AG.els.workspaceExtraCount.style.display = 'inline-flex';
      AG.els.workspaceExtraCount.textContent = `+${extraCount}`;
    } else {
      AG.els.workspaceExtraCount.style.display = 'none';
    }

    const activeModelId = AG.getActiveModelId();
    AG.els.modelPickerLabel.textContent = AG.getModelLabel(activeModelId);
    AG.els.btnModelPicker.title = `当前模型：${AG.getModelLabel(activeModelId)} (${activeModelId})\n点击切换或搜索模型`;

    AG.els.modeSelect.value = conv?.mode ?? AG.state.settings.mode ?? '';
    const effVal = conv?.effort ?? AG.state.settings.effort ?? '';
    AG.els.effortSelect.value = effVal;
    const hideEffortSelect = AG.modelHasEmbeddedEffort(activeModelId) && !effVal;
    AG.els.effortSelect.style.display = hideEffortSelect ? 'none' : '';
    AG.els.btnSkipPerm.classList.toggle('active', Boolean(AG.state.settings.skipPermissions));
    AG.els.btnSandbox.classList.toggle('active', Boolean(AG.state.settings.sandbox));
    const orchActive = Boolean(AG.state.orchestrationData?.active);
    const orchWorking = Number(AG.state.orchestrationData?.summary?.working || 0);
    const orchOn = Boolean(AG.state.orchestrationMode);
    if (AG.els.btnOrchMode) {
      AG.els.btnOrchMode.classList.toggle('active', orchOn);
      AG.els.btnOrchMode.classList.toggle('orch-live', Boolean(orchActive && orchWorking > 0));
    }
    if (AG.els.orchModeBanner) {
      AG.els.orchModeBanner.style.display = orchOn ? 'flex' : 'none';
      const workerModelId = String(AG.state.settings.orchestrationWorkerModel || '').trim();
      if (orchOn && AG.els.orchModeText) {
        AG.els.orchModeText.textContent = orchActive
          ? `编排运行中 (${AG.state.orchestrationData.summary?.total || AG.state.orchestrationData.members?.length || 0} Agent)`
          : '编排已开 · 首条自动 /swarm';
      }
      if (AG.els.orchWorkerModelSelect) {
        const nextHtml = AG.getWorkerModelOptionsHtml(workerModelId);
        if (AG.els.orchWorkerModelSelect.dataset.renderedKey !== `${workerModelId}::${(AG.state.models || []).length}`) {
          AG.els.orchWorkerModelSelect.innerHTML = nextHtml;
          AG.els.orchWorkerModelSelect.dataset.renderedKey = `${workerModelId}::${(AG.state.models || []).length}`;
        }
        AG.els.orchWorkerModelSelect.value = workerModelId;
      }
      if (AG.els.btnOrchPresetNh) {
        const hasNeon = (AG.state.models || []).some((m) => /neon/i.test(m.id));
        const hasHydro = (AG.state.models || []).some((m) => /hydrogen/i.test(m.id));
        const alreadyNh = /neon/i.test(activeModelId || '') && /hydrogen/i.test(workerModelId);
        AG.els.btnOrchPresetNh.style.display = hasNeon && hasHydro && !alreadyNh ? 'inline-flex' : 'none';
      }
    }

    const sendKeyHint = AG.state.settings.sendOnEnter === false ? 'Ctrl+Enter' : 'Enter';
    const runCtx = conv ? AG.state.activeRuns.get(conv.id) : null;
    const busy = Boolean(runCtx);
    AG.els.btnStop.style.display = busy ? 'inline-flex' : 'none';
    AG.els.runTimerBadge.style.display = busy ? 'inline-flex' : 'none';
    AG.els.btnSend.classList.toggle('queue-mode', busy);
    AG.els.btnSendLabel.style.display = busy ? 'inline' : 'none';
    AG.els.btnSend.title = busy
      ? `当前对话正在运行，点击或按 ${sendKeyHint} 加入排队（完成后自动发送）`
      : `发送消息 (${sendKeyHint})`;
    AG.els.promptInput.placeholder =
      AG.state.settings.sendOnEnter === false
        ? 'Ctrl+Enter 发送 · / 指令与技能 · @ 文件 · Ctrl+V 粘贴截图或文件'
        : '输入消息 · / 指令与技能 · @ 文件 · Ctrl+V 粘贴截图或文件';
    if (busy && runCtx) {
      AG.els.runTimerBadge.textContent = `${((Date.now() - runCtx.startedAt) / 1000).toFixed(1)}s`;
    }

    AG.renderQueueBanner();
    AG.renderComposerQuickChips();
    if (typeof AG.renderChatSubagentsPanel === 'function') AG.renderChatSubagentsPanel();
    if (typeof AG.renderInlineOrchWorkers === 'function') AG.renderInlineOrchWorkers();
    AG.updateContextMeter();
    AG.renderQuotaCard();
    AG.updateCliFooterStatus();
  };

  // =========================================================================
  // Bottom-Left Quota Card & Popover (driven by official agy /usage & /credits)
  // =========================================================================
  function getQuotaLevelClass(pct) {
    if (pct < 15) return 'q-low';
    if (pct < 40) return 'q-mid';
    return 'q-ok';
  }

  function pickActiveQuotaGroup(groups, modelId) {
    if (!Array.isArray(groups) || groups.length === 0) return null;
    const id = String(modelId || '').toLowerCase();
    const want3p = id.includes('claude') || id.includes('gpt');
    const found = groups.find((g) => {
      const name = String(g.name || '').toLowerCase();
      return want3p ? (name.includes('claude') || name.includes('gpt')) : name.includes('gemini');
    });
    return found || groups[0];
  }

  function findBucket(group, windowKey) {
    if (!group || !Array.isArray(group.buckets)) return null;
    return group.buckets.find((b) => b.window === windowKey) || null;
  }

  AG.renderQuotaCard = function renderQuotaCard() {
    const q = AG.state.quota;
    AG.els.btnRefreshQuota.classList.toggle('spinning', Boolean(AG.state.quotaLoading));

    if (!q && AG.state.quotaLoading) {
      AG.els.quotaGroupTitle.textContent = '额度获取中…';
      return;
    }
    if (!q || !q.ok || !Array.isArray(q.groups) || q.groups.length === 0) {
      AG.els.quotaGroupTitle.textContent = '额度暂不可用';
      AG.els.quotaCreditsChip.style.display = 'none';
      AG.els.quotaBars.innerHTML = `<div class="quota-error-hint">${AG.escapeHtml(q?.error ? '点击刷新重试' : '点击获取额度')}</div>`;
      return;
    }

    const activeGroup = pickActiveQuotaGroup(q.groups, AG.getActiveModelId());
    const shortGroupTitle = /claude|gpt/i.test(activeGroup?.name || '') ? 'Claude/GPT 额度' : 'Gemini 额度';
    AG.els.quotaGroupTitle.textContent = shortGroupTitle;

    if (q.credits && q.credits.remaining > 0) {
      AG.els.quotaCreditsChip.style.display = 'inline-flex';
      AG.els.quotaCreditsChip.textContent = `积分 ${AG.formatNumber(q.credits.remaining)}`;
    } else {
      AG.els.quotaCreditsChip.style.display = 'none';
    }

    const b5h = findBucket(activeGroup, '5h');
    const bWk = findBucket(activeGroup, 'weekly');
    const rows = [];
    let minActivePct = 100;
    for (const [label, bucket] of [
      ['5h', b5h],
      ['周', bWk]
    ]) {
      if (!bucket) continue;
      const pct = Math.max(0, Math.min(100, Math.round((bucket.remaining_fraction ?? 0) * 100)));
      if (pct < minActivePct) minActivePct = pct;
      const resetTip = AG.formatResetCountdown(bucket.reset_time);
      rows.push(`<div class="quota-bar-row" title="${AG.escapeHtml(bucket.name || label)}：剩余 ${pct}%${resetTip ? ` (${resetTip})` : ''}">
        <span class="quota-bar-lbl">${label}</span>
        <div class="quota-track"><div class="quota-fill ${getQuotaLevelClass(pct)}" style="width:${pct}%"></div></div>
        <span class="quota-bar-val">${pct}%</span>
      </div>`);
    }
    if (minActivePct <= 5 && typeof AG.findBestBackupAccountForModel === 'function') {
      const best = AG.findBestBackupAccountForModel(AG.getActiveModelId());
      if (best) {
        rows.push(`<button type="button" class="quota-switch-btn" data-quota-quick-switch="${AG.escapeHtml(best.id)}" title="当前模型额度见底，点击一键切换至剩余额度最高的账号">切到「${AG.escapeHtml(best.title)}」(${best.pct}%) →</button>`);
      }
    }
    AG.els.quotaBars.innerHTML = rows.join('');

    if (AG.els.quotaPopover.style.display === 'block') {
      AG.renderQuotaPopover();
    }
  };

  AG.renderQuotaPopover = function renderQuotaPopover() {
    const q = AG.state.quota;
    if (!q || !q.ok) {
      AG.els.quotaPopover.innerHTML = `
        <div class="qp-head">
          <span>模型额度详情</span>
          <button class="popover-link-btn" data-quota-refresh="1">刷新</button>
        </div>
        <div class="wp-empty-hint">${AG.escapeHtml(q?.error || '尚未获取到额度数据，请点击刷新')}</div>`;
      return;
    }

    const activeGroup = pickActiveQuotaGroup(q.groups, AG.getActiveModelId());
    const groupsHtml = (q.groups || [])
      .map((g) => {
        const isCurrent = activeGroup && g.name === activeGroup.name;
        const bucketsHtml = (g.buckets || [])
          .map((b) => {
            const pct = Math.max(0, Math.min(100, Math.round((b.remaining_fraction ?? 0) * 100)));
            const winLbl = b.window === '5h' ? '5 小时额度' : b.window === 'weekly' ? '每周额度' : b.name;
            const countdown = AG.formatResetCountdown(b.reset_time);
            return `<div class="qp-bucket">
              <div class="qp-bucket-top">
                <span>${AG.escapeHtml(winLbl)}</span>
                <span class="qp-bucket-pct">${pct}%</span>
              </div>
              <div class="quota-track qp-track"><div class="quota-fill ${getQuotaLevelClass(pct)}" style="width:${pct}%"></div></div>
              ${countdown ? `<div class="qp-reset">${AG.escapeHtml(countdown)}</div>` : ''}
            </div>`;
          })
          .join('');
        return `<div class="qp-group ${isCurrent ? 'current' : ''}">
          <div class="qp-group-head">
            <span>${AG.escapeHtml(g.name)}</span>
            ${isCurrent ? '<span class="qp-cur-tag">当前模型</span>' : ''}
          </div>
          ${bucketsHtml}
        </div>`;
      })
      .join('');

    const creditsHtml = q.credits
      ? `<div class="qp-credits">
           <span>AI Credits 余额：<strong>${q.credits.remaining.toLocaleString()}</strong></span>
           ${
             q.credits.upgradeUri
               ? `<button class="popover-link-btn" data-quota-upgrade="${AG.escapeHtml(q.credits.upgradeUri)}">升级额度 ↗</button>`
               : ''
           }
         </div>`
      : '';

    const updatedText = q.fetchedAt ? `更新于 ${AG.formatClockTime(q.fetchedAt)}` : '';
    AG.els.quotaPopover.innerHTML = `
      <div class="qp-head">
        <span>Antigravity 额度详情</span>
        <button class="popover-link-btn" data-quota-refresh="1">${AG.state.quotaLoading ? '刷新中…' : '立即刷新'}</button>
      </div>
      <div class="qp-groups">${groupsHtml}</div>
      ${creditsHtml}
      <div class="qp-foot">${AG.escapeHtml(updatedText)}</div>`;
  };

  AG.toggleQuotaPopover = function toggleQuotaPopover() {
    const isOpen = AG.els.quotaPopover.style.display === 'block';
    if (isOpen) {
      AG.closeQuotaPopover();
    } else {
      AG.closeAllPopovers('quota');
      AG.renderQuotaPopover();
      AG.els.quotaPopover.style.display = 'block';
    }
  };

  AG.closeQuotaPopover = function closeQuotaPopover() {
    AG.els.quotaPopover.style.display = 'none';
  };

  AG.refreshQuota = async function refreshQuota(force = false) {
    if (AG.state.quotaLoading) return;
    if (!force && Date.now() - AG.state.lastQuotaFetchAt < 15_000) return;
    AG.state.quotaLoading = true;
    AG.renderQuotaCard();
    try {
      const res = await AG.api.getQuotaStatus({ force: Boolean(force) });
      AG.state.quota = res;
      AG.state.lastQuotaFetchAt = Date.now();
      if (res && ((res.ok && AG.els.accountsModal?.style.display === 'flex') || res.authRequired)) {
        AG.refreshAccountsState?.(true);
      }
      if (force && res && res.authRequired && typeof AG.promptReconnectConfirm === 'function') {
        AG.promptReconnectConfirm({
          error: res.error || '',
          reason: res.reason || '',
          validationUrl: res.validationUrl || ''
        });
      }
    } catch (err) {
      AG.state.quota = { ok: false, error: err?.message || '查询失败' };
    } finally {
      AG.state.quotaLoading = false;
      AG.renderQuotaCard();
    }
  };

  // =========================================================================
  // Composer Context Window Occupation Meter (left of Send button)
  // =========================================================================
  const RING_CIRCUMFERENCE = 2 * Math.PI * 7; // 43.9823

  AG.updateContextMeter = function updateContextMeter() {
    const info = AG.computeConversationContext(AG.state.activeConv);
    const btn = AG.els.btnContextMeter;
    const fg = AG.els.ctxRingFg;
    const txt = AG.els.ctxPctText;
    if (!btn || !fg || !txt) return;

    const visualRatio = info.usedTokens > 0 ? Math.max(0.025, info.ratio) : 0;
    const offset = RING_CIRCUMFERENCE * (1 - visualRatio);
    fg.setAttribute('stroke-dashoffset', offset.toFixed(2));

    let pctLabel = '0%';
    if (info.usedTokens > 0 && info.pct < 1) pctLabel = '<1%';
    else if (info.pct >= 1 && info.pct < 10) pctLabel = `${info.pct.toFixed(1)}%`;
    else if (info.pct >= 10) pctLabel = `${Math.round(info.pct)}%`;
    txt.textContent = pctLabel;

    btn.classList.remove('level-ok', 'level-warn', 'level-high');
    if (info.pct >= 80) btn.classList.add('level-high');
    else if (info.pct >= 50) btn.classList.add('level-warn');
    else btn.classList.add('level-ok');

    btn.title = `上下文占用：${AG.formatNumber(info.usedTokens)} / ${AG.formatNumber(info.limit)} tokens (${pctLabel}) · 点击查看详情或压缩`;

    if (AG.els.contextPopover.style.display === 'block') {
      AG.renderContextPopover(info);
    }
  };

  AG.renderContextPopover = function renderContextPopover(precomputed) {
    const info = precomputed || AG.computeConversationContext(AG.state.activeConv);
    const pctText = info.usedTokens > 0 && info.pct < 0.1 ? '<0.1%' : `${info.pct.toFixed(1)}%`;
    const levelCls = info.pct >= 80 ? 'q-low' : info.pct >= 50 ? 'q-mid' : 'q-accent';
    const conv = AG.state.activeConv;
    const canHandoff = Boolean(conv && conv.messages?.length > 0 && !AG.state.activeRuns.has(conv.id));
    const hasCliSession = Boolean(conv?.conversationId && !/^local-/i.test(String(conv.conversationId)));
    const canCompact = Boolean(canHandoff && hasCliSession);

    AG.els.contextPopover.innerHTML = `
      <div class="cp-head">
        <span>上下文窗口占用</span>
        <span class="cp-limit-pill">${AG.formatNumber(info.limit)} 窗口</span>
      </div>
      <div class="cp-main-row">
        <span class="cp-used-num">${AG.formatNumber(info.usedTokens)} / ${AG.formatNumber(info.limit)}</span>
        <span class="cp-used-pct">${pctText}</span>
      </div>
      <div class="quota-track cp-track"><div class="quota-fill ${levelCls}" style="width:${Math.min(100, info.pct).toFixed(1)}%"></div></div>
      <div class="cp-stats">
        <div class="cp-stat-row"><span>当前会话上下文</span><span>${info.latestContext.toLocaleString()}${info.compacted ? ' (已压缩)' : ''}</span></div>
        ${info.seedTokens > 0 ? `<div class="cp-stat-row"><span>交接摘要预估</span><span>+${info.seedTokens.toLocaleString()}</span></div>` : ''}
        <div class="cp-stat-row"><span>当前草稿预估</span><span>+${info.draftTokens.toLocaleString()}</span></div>
        ${info.attachmentCount > 0 ? `<div class="cp-stat-row"><span>已附文件预估 (${info.attachmentCount})</span><span>+${(info.attachmentTokens || 0).toLocaleString()}</span></div>` : ''}
        <div class="cp-stat-row"><span>本会话累计输入 / 输出</span><span>↑${AG.formatNumber(info.totalIn)} ↓${AG.formatNumber(info.totalOut)}</span></div>
        <div class="cp-stat-row"><span>提示缓存命中率</span><span>${info.cacheHitRate}% (${AG.formatNumber(info.totalCache)})</span></div>
      </div>
      <div class="cp-actions">
        <button class="cp-compact-btn" id="btn-compact-context" ${canCompact ? '' : 'disabled'} title="${hasCliSession ? '发送 /compact 压缩当前会话上下文' : '当前会话尚未建立 CLI 对话记录，发送首条消息后即可压缩'}">
          一键压缩上下文 (/compact)
        </button>
        <button class="cp-handoff-btn" id="btn-handoff-new-chat" ${canHandoff ? '' : 'disabled'} title="提炼当前会话结论、改动文件与任务进度，以轻量摘要开启全新对话">
          ✨ 带摘要开新对话（轻量续聊）
        </button>
      </div>`;
  };

  AG.toggleContextPopover = function toggleContextPopover() {
    const isOpen = AG.els.contextPopover.style.display === 'block';
    if (isOpen) {
      AG.closeContextPopover();
    } else {
      AG.closeAllPopovers('context');
      AG.renderContextPopover();
      AG.els.contextPopover.style.display = 'block';
    }
  };

  AG.closeContextPopover = function closeContextPopover() {
    AG.els.contextPopover.style.display = 'none';
  };

  // Dynamic / Slash Command Menu
  AG.getSlashMatches = function getSlashMatches(val) {
    const q = val.toLowerCase();
    const list = AG.state.skills || [];
    if (q === '/') return list;
    return list.filter(
      (c) =>
        (c.cmd || '').toLowerCase().includes(q) ||
        (c.name || '').toLowerCase().includes(q.slice(1)) ||
        (c.desc || '').toLowerCase().includes(q.slice(1))
    );
  };

  AG.updateSlashMenu = function updateSlashMenu() {
    const val = AG.els.promptInput.value;
    if (!val.startsWith('/') || val.includes('\n') || val.includes(' ')) {
      AG.hideSlashMenu();
      return;
    }
    const matches = AG.getSlashMatches(val);
    if (matches.length === 0) {
      AG.hideSlashMenu();
      return;
    }
    AG.hideMentionMenu();
    AG.state.slashIndex = Math.max(0, Math.min(AG.state.slashIndex, matches.length - 1));
    AG.els.slashMenu.style.display = 'block';
    AG.els.slashMenu.innerHTML = matches
      .map(
        (item, idx) => `
        <div class="ac-item ${idx === AG.state.slashIndex ? 'selected' : ''}" data-slash-cmd="${AG.escapeHtml(item.cmd)}">
          <div class="ac-item-left">
            <span class="ac-cmd">${AG.escapeHtml(item.category === '模板' ? item.name : item.cmd.trim())}</span>
            <span class="ac-tag tag-${item.category === 'CLI' ? 'cli' : item.category === '模板' ? 'tpl' : 'skill'}">${AG.escapeHtml(item.category || 'Skill')}</span>
          </div>
          <span class="ac-desc">${AG.escapeHtml(item.desc)}</span>
        </div>`
      )
      .join('');
    const selectedEl = AG.els.slashMenu.querySelector('.ac-item.selected');
    if (selectedEl) selectedEl.scrollIntoView({ block: 'nearest' });
  };

  AG.hideSlashMenu = function hideSlashMenu() {
    AG.els.slashMenu.style.display = 'none';
    AG.state.slashIndex = 0;
  };

  // @ Workspace File Autocomplete
  AG.hideMentionMenu = function hideMentionMenu() {
    AG.els.mentionMenu.style.display = 'none';
    AG.state.mentionState = null;
  };

  const DIR_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
  const FILE_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';

  AG.renderMentionMenu = function renderMentionMenu() {
    const ms = AG.state.mentionState;
    if (!ms) {
      AG.els.mentionMenu.style.display = 'none';
      return;
    }
    if (ms.items.length === 0) {
      AG.els.mentionMenu.style.display = 'block';
      AG.els.mentionMenu.innerHTML = `<div class="ac-header">未在当前工作区找到匹配「${AG.escapeHtml(ms.query)}」的文件</div>`;
      return;
    }
    ms.index = Math.max(0, Math.min(ms.index, ms.items.length - 1));
    AG.els.mentionMenu.style.display = 'block';
    AG.els.mentionMenu.innerHTML = `
      <div class="ac-header">引用当前工作区文件 · ↑↓ 选择 · Enter / Tab 插入</div>
      ${ms.items
        .map(
          (item, idx) => `
        <div class="ac-item ${idx === ms.index ? 'selected' : ''}" data-mention-idx="${idx}">
          <div class="ac-item-left">
            <span class="ac-file-icon">${item.isDir ? DIR_SVG : FILE_SVG}</span>
            <span class="ac-cmd">${AG.escapeHtml(item.name)}</span>
          </div>
          <span class="ac-desc ac-mono">${AG.escapeHtml(item.relPath)}</span>
        </div>`
        )
        .join('')}`;
    const selectedEl = AG.els.mentionMenu.querySelector('.ac-item.selected');
    if (selectedEl) selectedEl.scrollIntoView({ block: 'nearest' });
  };

  AG.applyMentionSelection = function applyMentionSelection(idx) {
    const ms = AG.state.mentionState;
    if (!ms || !ms.items[idx]) return;
    const item = ms.items[idx];
    const input = AG.els.promptInput;
    const val = input.value;
    const endPos = input.selectionStart;
    const before = val.slice(0, ms.startPos);
    const after = val.slice(endPos);
    const inserted = `@${item.relPath} `;
    input.value = `${before}${inserted}${after}`;
    const nextCursor = before.length + inserted.length;
    input.setSelectionRange(nextCursor, nextCursor);
    AG.hideMentionMenu();
    AG.autoResizeTextarea();
    input.focus();
  };

  AG.checkMentionTrigger = function checkMentionTrigger() {
    const input = AG.els.promptInput;
    const cursor = input.selectionStart;
    const beforeCursor = input.value.slice(0, cursor);
    const match = beforeCursor.match(/(?:^|\s)@([^\s@]*)$/);
    if (!match) {
      AG.hideMentionMenu();
      return;
    }

    const query = match[1];
    const startPos = cursor - query.length - 1;
    const cwd = AG.state.activeConv?.cwd || AG.state.settings.cwd;

    if (mentionDebounceTimer) clearTimeout(mentionDebounceTimer);
    mentionDebounceTimer = setTimeout(async () => {
      const items = await AG.api.searchWorkspaceFiles(cwd, query);
      const nowBefore = AG.els.promptInput.value.slice(0, AG.els.promptInput.selectionStart);
      if (!/(?:^|\s)@([^\s@]*)$/.test(nowBefore)) {
        AG.hideMentionMenu();
        return;
      }
      if (!items || items.length === 0) {
        if (query) {
          AG.state.mentionState = { startPos, query, items: [], index: 0 };
          AG.renderMentionMenu();
        } else {
          AG.hideMentionMenu();
        }
        return;
      }
      AG.state.mentionState = { startPos, query, items, index: 0 };
      AG.renderMentionMenu();
    }, 80);
  };

  AG.handlePromptHistoryKey = function handlePromptHistoryKey(e) {
    const input = AG.els.promptInput;
    const history = AG.state.promptHistory || [];
    if (history.length === 0) return false;

    if (e.key === 'ArrowUp' && input.selectionStart === 0 && input.selectionEnd === 0 && !input.value.includes('\n')) {
      e.preventDefault();
      if (AG.state.promptHistoryIdx === -1) {
        AG.state.promptHistoryScratch = input.value;
      }
      if (AG.state.promptHistoryIdx < history.length - 1) {
        AG.state.promptHistoryIdx++;
        input.value = history[AG.state.promptHistoryIdx];
        AG.autoResizeTextarea();
        input.setSelectionRange(0, 0);
      }
      return true;
    }

    if (
      e.key === 'ArrowDown' &&
      AG.state.promptHistoryIdx >= 0 &&
      input.selectionStart === input.value.length &&
      !input.value.includes('\n')
    ) {
      e.preventDefault();
      AG.state.promptHistoryIdx--;
      if (AG.state.promptHistoryIdx < 0) {
        input.value = AG.state.promptHistoryScratch || '';
      } else {
        input.value = history[AG.state.promptHistoryIdx];
      }
      AG.autoResizeTextarea();
      input.setSelectionRange(input.value.length, input.value.length);
      return true;
    }

    return false;
  };
})();

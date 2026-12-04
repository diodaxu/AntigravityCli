(function () {
  const AG = (window.AG = window.AG || {});

  let confirmResolver = null;
  const modalStack = [];

  function getFocusableElements(container) {
    if (!container) return [];
    const selector = [
      'a[href]',
      'button:not([disabled])',
      'input:not([disabled]):not([type="hidden"])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[tabindex]:not([tabindex="-1"])'
    ].join(',');
    return Array.from(container.querySelectorAll(selector)).filter((el) => {
      const style = window.getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden' && (el.offsetWidth > 0 || el.offsetHeight > 0 || el === document.activeElement);
    });
  }

  AG.onModalOpened = function onModalOpened(modalEl) {
    if (!modalEl) return;
    const existingIdx = modalStack.findIndex((entry) => entry.modalEl === modalEl);
    if (existingIdx >= 0) {
      modalStack.splice(existingIdx, 1);
    }
    const prevFocus = document.activeElement && !modalEl.contains(document.activeElement) ? document.activeElement : null;
    modalStack.push({ modalEl, prevFocus });
    requestAnimationFrame(() => {
      if (modalEl.style.display === 'none') return;
      if (modalEl.contains(document.activeElement)) return;
      const focusables = getFocusableElements(modalEl);
      if (focusables.length > 0) {
        focusables[0].focus();
      }
    });
  };

  AG.onModalClosed = function onModalClosed(modalEl) {
    if (!modalEl) return;
    const idx = modalStack.findIndex((entry) => entry.modalEl === modalEl);
    let prevFocus = null;
    if (idx >= 0) {
      prevFocus = modalStack[idx].prevFocus;
      modalStack.splice(idx, 1);
    }
    if (prevFocus && document.contains(prevFocus) && typeof prevFocus.focus === 'function') {
      requestAnimationFrame(() => {
        try {
          prevFocus.focus();
        } catch {}
      });
    }
  };

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || modalStack.length === 0) return;
    const top = modalStack[modalStack.length - 1];
    const modalEl = top?.modalEl;
    if (!modalEl || modalEl.style.display === 'none') return;
    const focusables = getFocusableElements(modalEl);
    if (focusables.length === 0) {
      e.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!modalEl.contains(document.activeElement)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
      return;
    }
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  let confirmReturnRaw = false;

  AG.showConfirm = function showConfirm({ title = '确认操作', message = '', okText = '确认', cancelText = '取消', danger = true }) {
    return new Promise((resolve) => {
      confirmResolver = resolve;
      confirmReturnRaw = false;
      AG.els.confirmTitle.textContent = title;
      AG.els.confirmMessage.textContent = message;
      AG.els.btnConfirmOk.textContent = okText;
      if (AG.els.btnConfirmCancel) AG.els.btnConfirmCancel.textContent = cancelText;
      if (AG.els.btnConfirmAlt) AG.els.btnConfirmAlt.style.display = 'none';
      AG.els.btnConfirmOk.className = danger ? 'btn-danger' : 'btn-primary';
      AG.els.confirmModal.style.display = 'flex';
      AG.onModalOpened(AG.els.confirmModal);
      AG.els.btnConfirmOk.focus();
    });
  };

  AG.showChoiceDialog = function showChoiceDialog({
    title = '请选择操作',
    message = '',
    primaryText = '确认',
    secondaryText = '',
    cancelText = '取消',
    danger = false
  }) {
    return new Promise((resolve) => {
      confirmResolver = resolve;
      confirmReturnRaw = true;
      AG.els.confirmTitle.textContent = title;
      AG.els.confirmMessage.textContent = message;
      AG.els.btnConfirmOk.textContent = primaryText;
      if (AG.els.btnConfirmCancel) AG.els.btnConfirmCancel.textContent = cancelText;
      if (AG.els.btnConfirmAlt) {
        if (secondaryText) {
          AG.els.btnConfirmAlt.textContent = secondaryText;
          AG.els.btnConfirmAlt.style.display = 'inline-flex';
        } else {
          AG.els.btnConfirmAlt.style.display = 'none';
        }
      }
      AG.els.btnConfirmOk.className = danger ? 'btn-danger' : 'btn-primary';
      AG.els.confirmModal.style.display = 'flex';
      AG.onModalOpened(AG.els.confirmModal);
      AG.els.btnConfirmOk.focus();
    });
  };

  AG.closeConfirm = function closeConfirm(result) {
    AG.els.confirmModal.style.display = 'none';
    if (AG.els.btnConfirmAlt) AG.els.btnConfirmAlt.style.display = 'none';
    AG.onModalClosed(AG.els.confirmModal);
    if (confirmResolver) {
      const r = confirmResolver;
      const raw = confirmReturnRaw;
      confirmResolver = null;
      confirmReturnRaw = false;
      if (raw) {
        r(result === true ? 'primary' : result === 'secondary' ? 'secondary' : 'cancel');
      } else {
        r(Boolean(result));
      }
    }
  };

  // Workspace Quick Switcher Popover
  AG.renderWorkspacePopover = function renderWorkspacePopover() {
    const conv = AG.state.activeConv;
    const cwd = conv?.cwd || AG.state.settings.cwd || '';
    AG.els.wpPathInput.value = cwd;

    const addDirs = Array.isArray(conv?.addDirs) ? conv.addDirs : [];
    if (addDirs.length === 0) {
      AG.els.wpExtraDirs.innerHTML = '<div class="wp-empty-hint">未添加额外目录</div>';
    } else {
      AG.els.wpExtraDirs.innerHTML = addDirs
        .map(
          (dir, idx) => `<div class="wp-extra-chip" title="${AG.escapeHtml(dir)}">
            <span>${AG.escapeHtml(AG.shortenPath(dir))}</span>
            <button data-remove-extra-dir="${idx}" title="移除目录">&times;</button>
          </div>`
        )
        .join('');
    }

    const recents = Array.isArray(AG.state.settings.recentWorkspaces) ? AG.state.settings.recentWorkspaces : [];
    const filteredRecents = recents.filter((d) => d && d !== cwd);
    if (filteredRecents.length === 0) {
      AG.els.wpRecentList.innerHTML = '<div class="wp-empty-hint">暂无其他最近工作区</div>';
    } else {
      AG.els.wpRecentList.innerHTML = filteredRecents
        .map(
          (dir) => `<button class="wp-recent-item" data-pick-recent-ws="${AG.escapeHtml(dir)}" title="${AG.escapeHtml(dir)}">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
            <div class="wp-recent-text">
              <div class="wp-recent-name">${AG.escapeHtml(AG.folderBaseName(dir))}</div>
              <div class="wp-recent-path">${AG.escapeHtml(dir)}</div>
            </div>
          </button>`
        )
        .join('');
    }
  };

  AG.toggleWorkspacePopover = function toggleWorkspacePopover() {
    const isOpen = AG.els.workspacePopover.style.display === 'block';
    if (isOpen) {
      AG.closeWorkspacePopover();
    } else {
      AG.closeAllPopovers('workspace');
      AG.renderWorkspacePopover();
      AG.els.workspacePopover.style.display = 'block';
      setTimeout(() => AG.els.wpPathInput.select(), 20);
    }
  };

  AG.closeWorkspacePopover = function closeWorkspacePopover() {
    AG.els.workspacePopover.style.display = 'none';
  };

  AG.switchWorkspace = async function switchWorkspace(newDir) {
    if (!newDir) return;
    const valid = await AG.api.validateDir(newDir);
    if (!valid || !valid.ok) {
      AG.showToast(`目录不存在或不可访问：${newDir}`, 'error');
      return;
    }
    const resolved = valid.path;
    AG.state.settings = await AG.api.saveSettings({ cwd: resolved });
    if (AG.state.activeConv) {
      AG.state.activeConv.cwd = resolved;
      if (AG.state.activeConv.messages?.length > 0) {
        await AG.api.updateConversationMeta(AG.state.activeConv.id, { cwd: resolved });
      }
    }
    AG.state.skills = await AG.api.listSkills(resolved);
    AG.updateComposerControls();
    AG.renderConversationList();
    AG.refreshWorkspaceGitBadge();
    if (AG.state.inspectorOpen) AG.refreshInspector();
    AG.closeWorkspacePopover();
    AG.showToast(`已切换工作区：${AG.shortenPath(resolved)}`);
  };

  // Templates Manager Modal
  AG.renderTemplatesList = function renderTemplatesList() {
    const list = AG.state.promptTemplates || [];
    if (list.length === 0) {
      AG.els.tplList.innerHTML = '<div class="insp-empty">暂无自定义模板，在下方添加一个吧</div>';
      return;
    }
    AG.els.tplList.innerHTML = list
      .map(
        (t, idx) => `<div class="tpl-card">
          <div class="tpl-card-head">
            <div>
              <strong>${AG.escapeHtml(t.name)}</strong>
              ${t.desc ? `<span class="tpl-card-desc">${AG.escapeHtml(t.desc)}</span>` : ''}
            </div>
            <div class="tpl-card-actions">
              <button class="insp-mini-btn" data-tpl-use="${idx}">使用</button>
              <button class="insp-mini-btn del" data-tpl-del="${idx}">删除</button>
            </div>
          </div>
          <div class="tpl-card-body">${AG.escapeHtml(t.prompt)}</div>
        </div>`
      )
      .join('');
  };

  AG.openTemplatesModal = function openTemplatesModal() {
    AG.closeSettings();
    AG.renderTemplatesList();
    AG.els.templatesModal.style.display = 'flex';
    AG.onModalOpened(AG.els.templatesModal);
  };

  AG.closeTemplatesModal = function closeTemplatesModal() {
    AG.els.templatesModal.style.display = 'none';
    AG.onModalClosed(AG.els.templatesModal);
  };

  // Custom Quick Prompt Chips Modal (synced with settings.mobileQuickChips)
  AG.renderQuickChipsList = function renderQuickChipsList() {
    if (!AG.els.qcList) return;
    const chips = AG.getActiveQuickChips ? AG.getActiveQuickChips() : [];
    if (chips.length === 0) {
      AG.els.qcList.innerHTML = '<div class="insp-empty">暂无快捷指令，请在下方添加</div>';
      return;
    }
    AG.els.qcList.innerHTML = chips
      .map(
        (c, idx) => `<div class="tpl-card">
          <div class="tpl-card-head">
            <strong>${AG.escapeHtml(c.label)}</strong>
            <div class="tpl-card-actions">
              <button type="button" class="insp-mini-btn del" data-qc-del="${idx}">删除</button>
            </div>
          </div>
          <div class="tpl-card-body">${AG.escapeHtml(c.prompt)}</div>
        </div>`
      )
      .join('');
  };

  AG.openQuickChipsModal = function openQuickChipsModal() {
    if (!AG.els.quickChipsModal) return;
    AG.closeAllPopovers();
    AG.renderQuickChipsList();
    AG.els.quickChipsModal.style.display = 'flex';
    AG.onModalOpened(AG.els.quickChipsModal);
  };

  AG.closeQuickChipsModal = function closeQuickChipsModal() {
    if (!AG.els.quickChipsModal) return;
    AG.els.quickChipsModal.style.display = 'none';
    AG.onModalClosed(AG.els.quickChipsModal);
  };

  function collectDraftReferencedFileNames() {
    const names = new Set();
    const pushList = (list) => {
      if (!Array.isArray(list)) return;
      for (const a of list) {
        if (!a || !a.path) continue;
        const base = String(a.path).split(/[\\/]/).pop();
        if (base) names.add(base);
      }
    };
    pushList(AG.state.attachedFiles);
    if (AG.state.drafts instanceof Map) {
      for (const d of AG.state.drafts.values()) {
        pushList(d?.attachments);
      }
    }
    return Array.from(names);
  }

  let lastStorageStats = null;

  AG.refreshSettingsStorageStats = async function refreshSettingsStorageStats() {
    const gridEl = document.getElementById('set-storage-grid');
    const hintEl = document.getElementById('set-storage-orphan-hint');
    const cleanBtn = document.getElementById('btn-storage-cleanup');
    if (!gridEl || typeof AG.api?.getStorageStats !== 'function') return;
    gridEl.innerHTML = '<span class="storage-loading-txt">正在统计本地空间…</span>';
    if (cleanBtn) cleanBtn.disabled = true;
    try {
      const res = await AG.api.getStorageStats({
        extraReferencedNames: collectDraftReferencedFileNames()
      });
      if (!res || !res.ok) {
        gridEl.innerHTML = `<span class="storage-loading-txt">统计失败：${AG.escapeHtml(res?.error || '未知错误')}</span>`;
        return;
      }
      lastStorageStats = res;
      const items = [
        ...(Array.isArray(res.dirs) ? res.dirs : []),
        {
          key: 'brain',
          label: 'CLI Brain',
          count: res.brainStats?.count || 0,
          bytes: res.brainStats?.bytes || 0
        }
      ];
      gridEl.innerHTML = items
        .map(
          (d) => `<div class="storage-stat-cell" title="${AG.escapeHtml(d.path || res.brainDir || '')}">
            <span class="storage-stat-lbl">${AG.escapeHtml(d.label)}</span>
            <span class="storage-stat-val">${AG.escapeHtml(AG.formatFileSize(d.bytes || 0))}</span>
            <span class="storage-stat-cnt">${d.count || 0} 个文件</span>
          </div>`
        )
        .join('');
      if (hintEl) {
        const totalStr = AG.formatFileSize(res.totalDesktopBytes || 0);
        hintEl.textContent =
          res.orphanCount > 0
            ? `桌面数据共 ${totalStr} · 发现 ${res.orphanCount} 个无引用孤立附件（可释放 ${AG.formatFileSize(res.orphanBytes || 0)}）`
            : `桌面数据共 ${totalStr} · 暂无可清理的孤立附件`;
      }
      if (cleanBtn) {
        cleanBtn.disabled = !(res.orphanCount > 0);
        cleanBtn.textContent =
          res.orphanCount > 0
            ? `清理孤立附件 (${res.orphanCount})`
            : '无需清理';
      }
    } catch (err) {
      gridEl.innerHTML = `<span class="storage-loading-txt">统计失败：${AG.escapeHtml(err?.message || '')}</span>`;
    }
  };

  AG.runStorageOrphanCleanup = async function runStorageOrphanCleanup() {
    if (!lastStorageStats || !(lastStorageStats.orphanCount > 0)) return;
    const confirmed = await AG.openConfirm(
      '清理无引用孤立附件',
      `将安全删除 ${lastStorageStats.orphanCount} 个未被任何对话或草稿引用的历史截图/上传文件（约 ${AG.formatFileSize(lastStorageStats.orphanBytes || 0)}），不会影响任何对话记录。确认清理？`,
      '立即清理'
    );
    if (!confirmed) return;
    const res = await AG.api.cleanupOrphanAttachments({
      extraReferencedNames: collectDraftReferencedFileNames()
    });
    if (res && res.ok) {
      AG.showToast(`已清理 ${res.removedCount} 个孤立附件，释放 ${AG.formatFileSize(res.freedBytes || 0)}`);
      await AG.refreshSettingsStorageStats();
    } else {
      AG.showToast(res?.error || '清理失败', 'error');
    }
  };

  AG.openStorageDataDir = function openStorageDataDir() {
    if (lastStorageStats?.dataDir) {
      AG.api.openInExplorer(lastStorageStats.dataDir);
    }
  };

  // Settings Modal
  AG.openSettings = function openSettings() {
    const s = AG.state.settings;
    AG.els.setCwd.value = s.cwd || '';
    if (s.model && AG.state.models.some((m) => m.id === s.model)) {
      AG.els.setModel.value = s.model;
    }
    AG.els.setEffort.value = s.effort || '';
    AG.els.setMode.value = s.mode || '';
    AG.els.setSendKey.value = s.sendOnEnter === false ? 'ctrl-enter' : 'enter';
    if (AG.els.setUiZoom) {
      const z = Number(s.uiZoom) || 1;
      const opts = [0.85, 0.9, 1, 1.1, 1.2, 1.3];
      const closest = opts.reduce((best, v) => (Math.abs(v - z) < Math.abs(best - z) ? v : best), 1);
      AG.els.setUiZoom.value = String(closest);
    }
    AG.els.setSkipPerm.checked = Boolean(s.skipPermissions);
    AG.els.setSandbox.checked = Boolean(s.sandbox);
    AG.els.setNotify.checked = s.notifyOnBackgroundDone !== false;
    AG.els.setMinimizeTray.checked = s.minimizeToTray !== false;
    AG.els.setLaunchLogin.checked = Boolean(s.launchAtLogin);
    if (AG.els.setShowTools) AG.els.setShowTools.checked = Boolean(s.showToolSteps);
    AG.els.setAgyPath.value = s.customAgyPath || '';
    const skillCount = (AG.state.skills || []).filter((x) => x.category && x.category.includes('Skill')).length;
    AG.els.setCliDiag.textContent = `当前检测：${AG.state.agyVersion ? `agy v${AG.state.agyVersion}` : 'agy'} · ${AG.state.agyPath || '自动检测'} · 已发现 ${skillCount} 个本地技能`;

    const recents = Array.isArray(s.recentWorkspaces) ? s.recentWorkspaces : [];
    AG.els.recentWorkspaces.innerHTML = recents
      .map(
        (dir) =>
          `<button type="button" class="recent-chip" data-recent-cwd="${AG.escapeHtml(dir)}" title="${AG.escapeHtml(dir)}">${AG.escapeHtml(AG.shortenPath(dir))}</button>`
      )
      .join('');

    AG.els.settingsModal.style.display = 'flex';
    AG.onModalOpened(AG.els.settingsModal);
    AG.refreshSettingsStorageStats();

    if (typeof AG.api?.getDesktopShortcutStatus === 'function' && AG.els.btnCreateDesktopShortcut) {
      AG.api
        .getDesktopShortcutStatus()
        .then((res) => {
          if (!res?.ok) return;
          AG.els.btnCreateDesktopShortcut.textContent = res.exists ? '重新生成快捷方式' : '一键生成快捷方式';
          if (AG.els.setDesktopShortcutDesc) {
            AG.els.setDesktopShortcutDesc.textContent = res.exists
              ? `桌面已存在快捷方式（${res.shortcutPath}），点击可覆盖更新图标与路径`
              : '在桌面生成带图标的「Antigravity Desktop」快捷方式，双击无黑窗启动';
          }
        })
        .catch(() => {});
    }
  };

  AG.closeSettings = function closeSettings() {
    AG.els.settingsModal.style.display = 'none';
    AG.onModalClosed(AG.els.settingsModal);
  };

  AG.saveSettingsFromModal = async function saveSettingsFromModal() {
    const prevCwd = AG.state.settings.cwd;
    const targetCwd = AG.els.setCwd.value.trim() || AG.state.settings.cwd;
    const valid = await AG.api.validateDir(targetCwd);
    if (!valid || !valid.ok) {
      AG.showToast(`工作区目录无效：${targetCwd}`, 'error');
      return;
    }
    const updated = {
      cwd: valid.path,
      model: AG.els.setModel.value || AG.state.settings.model,
      effort: AG.els.setEffort.value,
      mode: AG.els.setMode.value,
      sendOnEnter: AG.els.setSendKey.value === 'enter',
      uiZoom: AG.els.setUiZoom ? Number(AG.els.setUiZoom.value) || 1 : (AG.state.settings.uiZoom || 1),
      skipPermissions: AG.els.setSkipPerm.checked,
      sandbox: AG.els.setSandbox.checked,
      notifyOnBackgroundDone: AG.els.setNotify.checked,
      minimizeToTray: AG.els.setMinimizeTray.checked,
      launchAtLogin: AG.els.setLaunchLogin.checked,
      showToolSteps: Boolean(AG.els.setShowTools?.checked),
      customAgyPath: AG.els.setAgyPath.value.trim()
    };
    const prevShowTools = Boolean(AG.state.settings.showToolSteps);
    AG.state.settings = await AG.api.saveSettings(updated);
    AG.applyUiZoom?.(AG.state.settings.uiZoom || 1, { persist: false, toast: false });
    if (Boolean(AG.state.settings.showToolSteps) !== prevShowTools) {
      AG.renderAllMessages(false);
    }
    if (AG.state.activeConv && (!AG.state.activeConv.messages || AG.state.activeConv.messages.length === 0)) {
      AG.state.activeConv.cwd = AG.state.settings.cwd;
      AG.state.activeConv.model = AG.state.settings.model;
    }
    if (updated.cwd !== prevCwd) {
      AG.state.skills = await AG.api.listSkills(updated.cwd);
      AG.refreshWorkspaceGitBadge();
      if (AG.state.inspectorOpen) AG.refreshInspector();
    }
    AG.updateComposerControls();
    AG.closeSettings();
    AG.showToast('设置已保存');
  };

  AG.openShortcuts = function openShortcuts() {
    AG.els.shortcutsModal.style.display = 'flex';
    AG.onModalOpened(AG.els.shortcutsModal);
  };

  AG.closeShortcuts = function closeShortcuts() {
    AG.els.shortcutsModal.style.display = 'none';
    AG.onModalClosed(AG.els.shortcutsModal);
  };

  // Mobile Remote Control & QR Pairing Modal
  AG.updateMobileTitlebarBadge = function updateMobileTitlebarBadge(running, clientCount = 0) {
    AG.els.mobileLiveDot.style.display = running ? 'block' : 'none';
    AG.els.btnMobileRemote.classList.toggle('active', Boolean(running && clientCount > 0));
    if (running && clientCount > 0) {
      AG.els.mobileClientCount.style.display = 'inline-flex';
      AG.els.mobileClientCount.textContent = String(clientCount);
      AG.els.btnMobileRemote.title = `手机远程遥控运行中 · 已连接 ${clientCount} 台设备`;
    } else {
      AG.els.mobileClientCount.style.display = 'none';
      AG.els.btnMobileRemote.title = running ? '手机远程遥控运行中 · 点击扫码配对' : '手机远程遥控未开启 · 点击配置';
    }
  };

  AG.renderMobileModal = function renderMobileModal(st) {
    if (!st) return;
    AG.state.mobileStatus = st;
    AG.updateMobileTitlebarBadge(st.running, st.clientCount || 0);

    AG.els.mobEnabled.checked = Boolean(st.enabled);
    AG.els.mobStatusBadge.textContent = st.running ? `运行中 :${st.port}` : (st.error ? '启动失败' : '已关闭');
    AG.els.mobStatusBadge.className = `mob-status-badge ${st.running ? 'live' : (st.error ? 'err' : '')}`;

    AG.els.mobPort.value = String(st.port || 3789);
    AG.els.mobPublicUrl.value = st.publicUrl || '';
    if (AG.els.mobTunnelToken) AG.els.mobTunnelToken.value = st.tunnelToken || '';
    if (AG.els.mobAutoTunnel) AG.els.mobAutoTunnel.checked = Boolean(st.autoTunnel);
    AG.els.mobPairUrl.value = st.pairUrl || '';
    AG.els.mobTokenDisplay.value = st.token || '';

    // Tunnel status row
    const tun = st.tunnel || { state: 'idle', url: '', error: '', isNamed: false, binaryFound: false };
    const tunPill = AG.els.mobTunnelPill;
    const tunBtn = AG.els.btnMobTunnel;
    if (tun.state === 'running' && (tun.url || tun.isNamed)) {
      tunPill.textContent = tun.isNamed ? '固定隧道在线' : '公网已就绪';
      tunPill.className = 'mob-tunnel-pill live';
      AG.els.mobTunnelDesc.textContent = tun.isNamed
        ? `固定域名隧道运行中：${tun.url || st.publicUrl || '已连接 Cloudflare'}（地址永久不变，无需重新扫码）`
        : `当前临时公网地址：${tun.url}（已自动切换至下方二维码；重启桌面端后会更换新域名，配固定隧道可永久不变）`;
      tunBtn.textContent = '关闭公网隧道';
      tunBtn.className = 'btn-danger compact-btn';
      tunBtn.disabled = false;
    } else if (tun.state === 'starting') {
      tunPill.textContent = '正在建立…';
      tunPill.className = 'mob-tunnel-pill warn';
      AG.els.mobTunnelDesc.textContent = '正在向 Cloudflare 申请加密 HTTPS/WSS 临时隧道（通常 3~8 秒）…';
      tunBtn.textContent = '连接中…';
      tunBtn.className = 'btn-secondary compact-btn';
      tunBtn.disabled = true;
    } else if (tun.state === 'reconnecting') {
      tunPill.textContent = '自动重连中…';
      tunPill.className = 'mob-tunnel-pill warn';
      AG.els.mobTunnelDesc.textContent = tun.error || '公网隧道意外断开，守护进程正在自动重连…';
      tunBtn.textContent = '停止重连';
      tunBtn.className = 'btn-danger compact-btn';
      tunBtn.disabled = false;
    } else if (tun.state === 'error') {
      tunPill.textContent = '连接失败';
      tunPill.className = 'mob-tunnel-pill err';
      AG.els.mobTunnelDesc.textContent = tun.error || '公网隧道建立失败，请重试';
      tunBtn.textContent = '重试开启';
      tunBtn.className = 'btn-primary compact-btn';
      tunBtn.disabled = false;
    } else {
      tunPill.textContent = '未开启';
      tunPill.className = 'mob-tunnel-pill';
      AG.els.mobTunnelDesc.textContent = '人在外面用 4G/5G 时开启，免注册自动生成加密公网链接并更新下方二维码';
      tunBtn.textContent = '开启公网隧道';
      tunBtn.className = 'btn-primary compact-btn';
      tunBtn.disabled = false;
    }

    // Populate address options (Active Tunnel + Public/Tailscale + all detected LAN IPs)
    const opts = [];
    if (tun.state === 'running' && tun.url) {
      opts.push({ value: tun.url, label: `公网隧道 (HTTPS) · ${tun.url}` });
    }
    if (st.publicUrl) {
      opts.push({ value: st.publicUrl, label: `自定义穿透 · ${st.publicUrl}` });
    }
    for (const item of st.lanIps || []) {
      const base = `http://${item.ip}:${st.port}`;
      const tag = item.isTailscale ? 'Tailscale' : item.name;
      opts.push({ value: base, label: `${tag} · ${base}` });
    }
    if (opts.length === 0) {
      opts.push({ value: `http://127.0.0.1:${st.port}`, label: `本机 · http://127.0.0.1:${st.port}` });
    }
    AG.els.mobAddrSelect.innerHTML = opts
      .map((o) => `<option value="${AG.escapeHtml(o.value)}">${AG.escapeHtml(o.label)}</option>`)
      .join('');
    if (st.selectedBase && opts.some((o) => o.value === st.selectedBase)) {
      AG.els.mobAddrSelect.value = st.selectedBase;
    }

    // QR Code display
    const tab = AG.state.mobileQrTab || 'pair';
    AG.els.mobQrTabs.querySelectorAll('.mob-qr-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.qrTab === tab);
    });
    if (!st.running) {
      AG.els.mobQrBox.innerHTML = `<div class="mob-qr-empty">${AG.escapeHtml(st.error || '请先开启上方「手机遥控桥接服务」')}</div>`;
      AG.els.mobQrCaption.textContent = '开启后将自动生成局域网配对二维码';
    } else if (tab === 'apk') {
      if (st.apkExists && st.apkQrSvg) {
        AG.els.mobQrBox.innerHTML = st.apkQrSvg;
        AG.els.mobQrCaption.textContent = '手机相机扫码即可直接下载安装 AntigravityMobile.apk';
      } else {
        AG.els.mobQrBox.innerHTML = '<div class="mob-qr-empty">暂未找到编译好的 APK<br/>请先运行 android-app\\build-apk.ps1</div>';
        AG.els.mobQrCaption.textContent = '构建完成后可在此直接扫码传手机安装';
      }
    } else {
      AG.els.mobQrBox.innerHTML = st.qrSvg || '<div class="mob-qr-empty">二维码生成中…</div>';
      AG.els.mobQrCaption.textContent = '手机扫码即连：支持浏览直连，或自动导入安卓 App 配对码';
    }

    // APK status
    if (st.apkExists) {
      AG.els.mobApkInfo.textContent = `安卓安装包就绪：AntigravityMobile.apk (${AG.formatFileSize(st.apkSize)})`;
      AG.els.btnMobRevealApk.style.display = 'inline-flex';
    } else {
      AG.els.mobApkInfo.textContent = '安卓 APK 尚未生成';
      AG.els.btnMobRevealApk.style.display = 'none';
    }

    // Connected phones list with device tag & one-click kick
    const parseDeviceLabel = (ua) => {
      const s = String(ua || '');
      if (/AntigravityMobile|wv\)/i.test(s)) return 'Android App';
      if (/Android/i.test(s)) return 'Android 浏览器';
      if (/iPhone/i.test(s)) return 'iPhone';
      if (/iPad/i.test(s)) return 'iPad';
      if (/Windows/i.test(s)) return 'Windows';
      if (/Macintosh/i.test(s)) return 'Mac';
      return '远程设备';
    };
    const clients = st.clients || [];
    const blocked = st.blockedIps || [];
    const blockedHtml = blocked.length > 0
      ? `<div class="mob-blocked-box">
          <div class="mob-blocked-head">
            <span>🛡️ 已拦截 ${blocked.length} 个异常爆破 IP：${blocked.map((b) => AG.escapeHtml(`${b.ip} (${b.retryAfterSec}s)`)).join('、')}</span>
            <button class="mob-kick-btn" data-clear-blocked="1" type="button">解除封禁</button>
          </div>
        </div>`
      : '';
    if (clients.length === 0) {
      AG.els.mobClientsList.innerHTML = `<div class="wp-empty-hint">暂无已连接的手机设备</div>${blockedHtml}`;
    } else {
      AG.els.mobClientsList.innerHTML =
        clients
          .map(
            (c) => `<div class="mob-client-row">
              <span class="status-dot"></span>
              <span class="mob-client-ua">${AG.escapeHtml(parseDeviceLabel(c.ua))}</span>
              <span class="mob-client-ip">${AG.escapeHtml(c.ip || '未知 IP')}</span>
              <span class="mob-client-time">${AG.formatClockTime(c.connectedAt)}</span>
              <button class="mob-kick-btn" data-kick-client="${AG.escapeHtml(c.id || '')}" type="button" title="断开该设备连接">踢出</button>
            </div>`
          )
          .join('') + blockedHtml;
    }
  };

  AG.openMobileModal = async function openMobileModal() {
    AG.closeAllPopovers();
    const st = await AG.api.getMobileStatus(AG.state.mobilePreferredBase || '');
    AG.renderMobileModal(st);
    AG.els.mobileModal.style.display = 'flex';
    AG.onModalOpened(AG.els.mobileModal);
  };

  AG.closeMobileModal = function closeMobileModal() {
    AG.els.mobileModal.style.display = 'none';
    AG.onModalClosed(AG.els.mobileModal);
  };

  // Highlight search keywords safely
  AG.highlightSearchText = function highlightSearchText(text, query) {
    const raw = String(text || '');
    const q = String(query || '').trim();
    if (!q) return AG.escapeHtml(raw);
    const qLower = q.toLowerCase();
    const rawLower = raw.toLowerCase();
    let out = '';
    let pos = 0;
    while (pos < raw.length) {
      const idx = rawLower.indexOf(qLower, pos);
      if (idx < 0) {
        out += AG.escapeHtml(raw.slice(pos));
        break;
      }
      out += AG.escapeHtml(raw.slice(pos, idx));
      out += `<mark class="search-hl-mark">${AG.escapeHtml(raw.slice(idx, idx + q.length))}</mark>`;
      pos = idx + q.length;
    }
    return out;
  };

  // Global Command Palette & Cross-Conversation Full-Text Search (Ctrl+K)
  let cmdPaletteItems = [];
  let cmdPaletteIdx = 0;
  let cmdSearchTimer = null;
  let cmdSearchGen = 0;
  let cmdContentHits = [];

  function buildCommandPaletteItems(query) {
    const q = String(query || '').trim();
    const ql = q.toLowerCase();
    const items = [];

    const actions = [
      { id: 'act-new', icon: '✨', title: '新建对话', sub: '开启新对话（不中断后台任务）', badge: 'Ctrl+N', run: () => AG.createNewChat() },
      { id: 'act-handoff', icon: '🧾', title: '带摘要开新对话（交接续聊）', sub: '提炼当前会话结论、改动文件与进度，以低上下文开启新对话', badge: '续聊', run: () => AG.openHandoffModal?.() },
      { id: 'act-sidechat', icon: '💬', title: AG.state.sideChatOpen ? '关闭侧边聊天' : '打开侧边聊天', sub: '旁路提问伴随抽屉（不打断主对话与队列）', badge: 'Ctrl+Shift+L', run: () => AG.setSideChatOpen && AG.setSideChatOpen(!AG.state.sideChatOpen) },
      { id: 'act-orch', icon: '🧩', title: AG.state.orchestrationMode ? '退出编排模式' : '开启编排模式 (Swarm)', sub: '多智能体协作编排视图', badge: '/swarm', run: () => AG.els.btnOrchMode?.click() },
      { id: 'act-nh', icon: '⚡', title: '套用 Neon + Hydrogen 双模型编排', sub: 'Neon 主控编排 + Hydrogen 高速执行', badge: '编排', run: () => AG.applyNeonHydrogenPreset() },
      { id: 'act-mob', icon: '📱', title: '打开手机远程遥控与扫码配对', sub: '查看二维码、公网隧道与在线设备', badge: '远程', run: () => AG.openMobileModal() },
      { id: 'act-acc', icon: '👤', title: '账号切换与 RT 登录', sub: '管理多账号、粘贴 Refresh Token 快速登录切换', badge: '账号', run: () => AG.openAccountsModal?.('list') },
      { id: 'act-acc-rt', icon: '🔑', title: '使用 Refresh Token (RT) 登录', sub: '直接粘贴 Google Refresh Token 切换 Antigravity 账号', badge: 'RT', run: () => AG.openAccountsModal?.('rt') },
      { id: 'act-tpl', icon: '📋', title: '打开 Prompt 模板库', sub: '管理与调用常用提示词模板', badge: '模板', run: () => AG.openTemplatesModal() },
      { id: 'act-set', icon: '⚙️', title: '打开应用设置', sub: '工作区、模型、系统托盘与开机自启', badge: 'Ctrl+,', run: () => AG.openSettings() }
    ];

    const matchedActions = actions.filter((a) => !ql || a.title.toLowerCase().includes(ql) || a.sub.toLowerCase().includes(ql));
    if (matchedActions.length > 0) {
      items.push({ kind: 'group', label: '快捷命令' });
      for (const a of matchedActions) items.push({ kind: 'item', ...a });
    }

    // Conversations (full-text hits when searching, else recent conversations)
    const convSection = [];
    if (q) {
      const seen = new Set();
      for (const h of cmdContentHits) {
        seen.add(h.convId);
        convSection.push({
          kind: 'item',
          icon: h.matchIn === 'content' ? '🔍' : '💬',
          title: h.title || '新对话',
          titleHtml: AG.highlightSearchText(h.title || '新对话', q),
          subHtml: h.snippet ? AG.highlightSearchText(h.snippet, q) : AG.escapeHtml(h.cwd || ''),
          badge: h.matchIn === 'title' ? '标题' : `命中 ${h.matchCount || 1}`,
          run: async () => {
            await AG.openConversation(h.convId);
            if (h.matchIn !== 'title') {
              AG.openFindBar({ skipInitialRun: true });
              if (AG.els.findInput) {
                AG.els.findInput.value = q;
                AG.runFindInChat(true, { preferMsgIdx: Number.isInteger(h.msgIdx) ? h.msgIdx : -1 });
              }
            }
          }
        });
      }
      for (const c of AG.state.conversations || []) {
        if (seen.has(c.id)) continue;
        if ((c.title || '').toLowerCase().includes(ql) || (c.cwd || '').toLowerCase().includes(ql)) {
          convSection.push({
            kind: 'item',
            icon: '💬',
            title: c.title || '新对话',
            titleHtml: AG.highlightSearchText(c.title || '新对话', q),
            sub: c.cwd || '',
            badge: AG.formatTimeAgo(c.updatedAt),
            run: () => AG.openConversation(c.id)
          });
        }
      }
    } else {
      for (const c of (AG.state.conversations || []).slice(0, 8)) {
        convSection.push({
          kind: 'item',
          icon: AG.state.activeRuns.has(c.id) ? '⚡' : '💬',
          title: c.title || '新对话',
          sub: c.cwd || '',
          badge: AG.formatTimeAgo(c.updatedAt),
          run: () => AG.openConversation(c.id)
        });
      }
    }
    if (convSection.length > 0) {
      items.push({ kind: 'group', label: q ? `跨会话全文命中 (${convSection.length})` : '最近对话' });
      for (const c of convSection.slice(0, 14)) items.push(c);
    }

    // Saved accounts quick switch in Command Palette
    const savedAccounts = AG.state.accountsState?.accounts || [];
    if (savedAccounts.length > 0 && (!ql || ql.includes('账号') || ql.includes('account') || ql.includes('rt') || savedAccounts.some((a) => `${a.label} ${a.email} ${a.name}`.toLowerCase().includes(ql)))) {
      const matchedAccs = savedAccounts.filter(
        (a) => !ql || ql.includes('账号') || ql.includes('account') || `${a.label} ${a.email} ${a.name}`.toLowerCase().includes(ql)
      );
      if (matchedAccs.length > 0) {
        items.push({ kind: 'group', label: '快速切换账号' });
        for (const a of matchedAccs.slice(0, 6)) {
          items.push({
            kind: 'item',
            icon: a.isActive ? '✅' : '👤',
            title: a.label || a.email || a.rtPreview || '未命名账号',
            sub: a.label && a.email ? a.email : (a.isActive ? '当前正在使用' : '点击切换此账号'),
            badge: a.isActive ? '当前' : '切换',
            run: () => (a.isActive ? AG.openAccountsModal?.('list') : AG.switchToAccount?.(a.id))
          });
        }
      }
    }

    // Recent workspaces
    const wss = (AG.state.settings.recentWorkspaces || []).filter((w) => !ql || w.toLowerCase().includes(ql));
    if (wss.length > 0) {
      items.push({ kind: 'group', label: '切换工作区目录' });
      for (const w of wss.slice(0, 6)) {
        items.push({
          kind: 'item',
          icon: '📁',
          title: AG.folderBaseName(w),
          sub: w,
          badge: '工作区',
          run: () => AG.switchWorkspace(w)
        });
      }
    }

    // Models
    if (ql) {
      const mods = (AG.state.models || []).filter((m) => (m.id || '').toLowerCase().includes(ql) || (m.label || '').toLowerCase().includes(ql));
      if (mods.length > 0) {
        items.push({ kind: 'group', label: '切换模型' });
        for (const m of mods.slice(0, 6)) {
          items.push({
            kind: 'item',
            icon: '🤖',
            title: m.label || m.id,
            sub: m.id,
            badge: '模型',
            run: () => AG.selectModel(m.id)
          });
        }
      }
    }
    return items;
  }

  AG.renderCommandPalette = function renderCommandPalette() {
    const q = AG.els.cmdPaletteInput?.value || '';
    const rows = buildCommandPaletteItems(q);
    cmdPaletteItems = rows.filter((r) => r.kind === 'item');
    if (cmdPaletteIdx >= cmdPaletteItems.length) cmdPaletteIdx = Math.max(0, cmdPaletteItems.length - 1);

    if (cmdPaletteItems.length === 0) {
      AG.els.cmdPaletteList.innerHTML = '<div class="conv-empty" style="padding:28px 0">未找到匹配的对话、工作区或命令</div>';
      return;
    }

    let itemCursor = 0;
    AG.els.cmdPaletteList.innerHTML = rows
      .map((row) => {
        if (row.kind === 'group') {
          return `<div class="cmd-group-label">${AG.escapeHtml(row.label)}</div>`;
        }
        const idx = itemCursor++;
        const active = idx === cmdPaletteIdx ? 'active' : '';
        const titleHtml = row.titleHtml || AG.escapeHtml(row.title || '');
        const subHtml = row.subHtml || AG.escapeHtml(row.sub || '');
        return `<div class="cmd-item ${active}" data-cmd-idx="${idx}">
          <span class="cmd-item-icon">${row.icon || '•'}</span>
          <div class="cmd-item-body">
            <div class="cmd-item-title">${titleHtml}</div>
            ${subHtml ? `<div class="cmd-item-sub">${subHtml}</div>` : ''}
          </div>
          ${row.badge ? `<span class="cmd-item-badge">${AG.escapeHtml(row.badge)}</span>` : ''}
        </div>`;
      })
      .join('');
    const activeEl = AG.els.cmdPaletteList.querySelector('.cmd-item.active');
    if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
  };

  AG.openCommandPalette = function openCommandPalette(initialQuery = '') {
    AG.closeAllPopovers();
    cmdPaletteIdx = 0;
    cmdContentHits = [];
    if (AG.els.cmdPaletteInput) AG.els.cmdPaletteInput.value = initialQuery || '';
    AG.els.cmdPaletteModal.style.display = 'flex';
    AG.onModalOpened(AG.els.cmdPaletteModal);
    AG.renderCommandPalette();
    AG.els.cmdPaletteInput?.focus();
    if (initialQuery) AG.onCommandPaletteInput(initialQuery);
  };

  AG.closeCommandPalette = function closeCommandPalette() {
    if (cmdSearchTimer) clearTimeout(cmdSearchTimer);
    AG.els.cmdPaletteModal.style.display = 'none';
    AG.onModalClosed(AG.els.cmdPaletteModal);
  };

  AG.onCommandPaletteInput = function onCommandPaletteInput(val) {
    cmdPaletteIdx = 0;
    const q = String(val || '').trim();
    if (!q) {
      cmdContentHits = [];
      if (AG.els.cmdPaletteHint) AG.els.cmdPaletteHint.textContent = '↑↓ 选择 · Enter 执行 · 支持跨会话正文全文检索';
      AG.renderCommandPalette();
      return;
    }
    AG.renderCommandPalette();
    if (cmdSearchTimer) clearTimeout(cmdSearchTimer);
    const gen = ++cmdSearchGen;
    if (AG.els.cmdPaletteHint) AG.els.cmdPaletteHint.textContent = '正在检索所有历史对话正文…';
    cmdSearchTimer = setTimeout(async () => {
      try {
        const hits = await AG.api.searchConversations(q);
        if (gen !== cmdSearchGen) return;
        cmdContentHits = Array.isArray(hits) ? hits : [];
        if (AG.els.cmdPaletteHint) {
          AG.els.cmdPaletteHint.textContent = cmdContentHits.length > 0
            ? `全文命中 ${cmdContentHits.length} 个会话 · Enter 直达并高亮定位`
            : '↑↓ 选择 · Enter 执行';
        }
        AG.renderCommandPalette();
      } catch {}
    }, 150);
  };

  AG.moveCommandPalette = function moveCommandPalette(delta) {
    if (!cmdPaletteItems.length) return;
    cmdPaletteIdx = (cmdPaletteIdx + delta + cmdPaletteItems.length) % cmdPaletteItems.length;
    AG.renderCommandPalette();
  };

  AG.executeCommandPalette = async function executeCommandPalette(idx = cmdPaletteIdx) {
    const target = cmdPaletteItems[idx];
    if (!target || typeof target.run !== 'function') return;
    AG.closeCommandPalette();
    await target.run();
  };
})();

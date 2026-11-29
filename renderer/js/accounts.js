(function () {
  const AG = (window.AG = window.AG || {});

  const AVATAR_GRADIENTS = [
    'linear-gradient(135deg, #6366f1, #38bdf8)',
    'linear-gradient(135deg, #ec4899, #f97316)',
    'linear-gradient(135deg, #10b981, #14b8a6)',
    'linear-gradient(135deg, #8b5cf6, #d946ef)',
    'linear-gradient(135deg, #f59e0b, #ef4444)',
    'linear-gradient(135deg, #0ea5e9, #2563eb)',
    'linear-gradient(135deg, #22c55e, #84cc16)'
  ];

  function hashString(str) {
    const s = String(str || '');
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function getAvatarStyle(seed) {
    const idx = hashString(seed || 'default') % AVATAR_GRADIENTS.length;
    return AVATAR_GRADIENTS[idx];
  }

  function getAvatarInitial(acc) {
    const raw = String(acc?.label || acc?.name || acc?.email || '').trim();
    if (!raw) return '?';
    const first = Array.from(raw)[0] || '?';
    return first.toUpperCase();
  }

  function getDisplayTitle(acc) {
    if (!acc) return '未登录账号';
    if (acc.label) return acc.label;
    if (acc.email) return acc.email;
    if (acc.name) return acc.name;
    if (acc.rtPreview) return `RT ${acc.rtPreview}`;
    return '未命名账号';
  }

  function formatAuthMethodBadge(method) {
    const m = String(method || '').toLowerCase();
    if (m === 'enterprise') return '企业版';
    if (m === 'consumer') return '个人版';
    return m || '个人版';
  }

  function extractQuotaSummary(quota) {
    if (!quota || !quota.ok || !Array.isArray(quota.groups) || quota.groups.length === 0) return null;
    const gemGroup = quota.groups.find((g) => /gemini/i.test(g.name || '')) || quota.groups[0];
    const claudeGroup = quota.groups.find((g) => /claude|gpt/i.test(g.name || '')) || null;
    const pctOf = (group, win) => {
      const b = group?.buckets?.find((x) => x.window === win);
      if (!b || typeof b.remaining_fraction !== 'number') return null;
      return Math.max(0, Math.min(100, Math.round(b.remaining_fraction * 100)));
    };
    return {
      gem5h: pctOf(gemGroup, '5h'),
      gemWk: pctOf(gemGroup, 'weekly'),
      claude5h: claudeGroup ? pctOf(claudeGroup, '5h') : null,
      claudeWk: claudeGroup ? pctOf(claudeGroup, 'weekly') : null,
      credits: quota.credits ? Number(quota.credits.remaining || 0) : null,
      fetchedAt: quota.fetchedAt || 0
    };
  }

  function quotaLevelCls(pct) {
    if (pct === null || pct === undefined) return '';
    if (pct <= 15) return 'q-low';
    if (pct <= 40) return 'q-mid';
    return 'q-ok';
  }

  function setFeedback(el, type, htmlText) {
    if (!el) return;
    if (!htmlText) {
      el.style.display = 'none';
      el.innerHTML = '';
      el.className = 'acc-feedback';
      return;
    }
    el.style.display = 'flex';
    el.className = `acc-feedback is-${type || 'info'}`;
    el.innerHTML = htmlText;
  }

  AG.renderAccountCard = function renderAccountCard() {
    const st = AG.state.accountsState;
    const cur = st?.current;
    const count = Array.isArray(st?.accounts) ? st.accounts.length : 0;
    const busy = Boolean(AG.state.accountsBusy);

    if (AG.els.accountCountBadge) {
      if (count > 0) {
        AG.els.accountCountBadge.style.display = 'inline-flex';
        AG.els.accountCountBadge.textContent = String(count);
      } else {
        AG.els.accountCountBadge.style.display = 'none';
      }
    }

    if (AG.els.accountLiveDot && AG.els.btnAccounts) {
      if (cur?.loggedIn) {
        AG.els.accountLiveDot.style.display = 'block';
        AG.els.accountLiveDot.classList.remove('warn');
        AG.els.btnAccounts.title = `当前账号：${getDisplayTitle(cur)}${cur.email && cur.label ? ` (${cur.email})` : ''} · 点击切换或 RT 登录`;
      } else if (st) {
        AG.els.accountLiveDot.style.display = 'block';
        AG.els.accountLiveDot.classList.add('warn');
        AG.els.btnAccounts.title = '当前未登录 Antigravity 账号 · 点击 RT 登录';
      } else {
        AG.els.accountLiveDot.style.display = 'none';
      }
    }

    if (!AG.els.accountCard) return;
    AG.els.accountCard.classList.toggle('is-busy', busy);

    if (!st && AG.state.accountsLoading) {
      AG.els.accountAvatar.textContent = '…';
      AG.els.accountAvatar.style.background = 'var(--bg-hover)';
      AG.els.accountCardName.textContent = '账号检测中…';
      AG.els.accountCardSub.textContent = '读取系统凭证状态';
      return;
    }

    if (cur?.loggedIn) {
      const seed = cur.email || cur.label || cur.rtPreview || 'user';
      AG.els.accountAvatar.textContent = getAvatarInitial(cur);
      AG.els.accountAvatar.style.background = getAvatarStyle(seed);
      AG.els.accountAvatar.classList.remove('logged-out');
      AG.els.accountCardName.textContent = busy ? '正在切换账号…' : getDisplayTitle(cur);
      if (busy) {
        AG.els.accountCardSub.textContent = '验证凭证与刷新额度中';
      } else if (cur.label && cur.email) {
        AG.els.accountCardSub.textContent = cur.email;
      } else if (!cur.savedInVault) {
        AG.els.accountCardSub.textContent = '未保存到库 · 点击导入或切换';
      } else {
        AG.els.accountCardSub.textContent = `${formatAuthMethodBadge(cur.authMethod)} · 点击切换账号`;
      }
    } else {
      AG.els.accountAvatar.textContent = '!';
      AG.els.accountAvatar.style.background = '';
      AG.els.accountAvatar.classList.add('logged-out');
      AG.els.accountCardName.textContent = busy ? '正在 RT 登录…' : '未登录账号';
      AG.els.accountCardSub.textContent = count > 0 ? `账号库有 ${count} 个账号可切换` : '点击使用 RT 登录';
    }

    if (AG.els.accountPopover && AG.els.accountPopover.style.display === 'block') {
      AG.renderAccountPopover();
    }
  };

  AG.renderAccountPopover = function renderAccountPopover() {
    if (!AG.els.accountPopover) return;
    const st = AG.state.accountsState;
    const cur = st?.current;
    const accounts = Array.isArray(st?.accounts) ? st.accounts : [];
    const busy = Boolean(AG.state.accountsBusy);

    let unsavedHtml = '';
    if (cur?.loggedIn && !cur.savedInVault) {
      unsavedHtml = `<div class="acc-pop-unsaved">
        <div class="acc-pop-unsaved-txt">
          <strong>${AG.escapeHtml(cur.email || '当前 CLI 账号')}</strong>
          <span>尚未保存到账号库</span>
        </div>
        <button type="button" class="insp-mini-btn primary" data-acc-pop-import="1" ${busy ? 'disabled' : ''}>保存</button>
      </div>`;
    }

    let listHtml = '';
    if (accounts.length === 0) {
      listHtml = `<div class="wp-empty-hint" style="padding:10px 4px">账号库为空，可点击下方「RT 登录」添加或先保存当前登录账号</div>`;
    } else {
      listHtml = accounts
        .map((a) => {
          const title = getDisplayTitle(a);
          const sub = a.label && a.email ? a.email : (a.email ? formatAuthMethodBadge(a.authMethod) : a.rtPreview || 'RT 账号');
          const qs = extractQuotaSummary(a.quota);
          const quotaChip = qs && qs.gem5h !== null
            ? `<span class="acc-pop-quota ${quotaLevelCls(qs.gem5h)}" title="上次缓存 Gemini 额度：5h ${qs.gem5h}% / 周 ${qs.gemWk ?? '--'}%">${qs.gem5h}%</span>`
            : '';
          const seed = a.email || a.label || a.id;
          return `<button type="button" class="acc-pop-item ${a.isActive ? 'active' : ''}" data-acc-pop-switch="${AG.escapeHtml(a.id)}" ${busy ? 'disabled' : ''}>
            <span class="acc-pop-avatar" style="background:${getAvatarStyle(seed)}">${AG.escapeHtml(getAvatarInitial(a))}</span>
            <span class="acc-pop-info">
              <span class="acc-pop-name">${AG.escapeHtml(title)}</span>
              <span class="acc-pop-sub">${AG.escapeHtml(sub)}</span>
            </span>
            ${quotaChip}
            ${a.isActive ? '<span class="acc-pop-cur">当前</span>' : ''}
          </button>`;
        })
        .join('');
    }

    AG.els.accountPopover.innerHTML = `
      <div class="qp-head">
        <span>账号切换</span>
        <button type="button" class="popover-link-btn" data-acc-pop-manage="list">管理全部</button>
      </div>
      ${unsavedHtml}
      <div class="acc-pop-list">${listHtml}</div>
      <div class="acc-pop-foot">
        <button type="button" class="popover-action-btn primary" data-acc-pop-manage="rt">🔑 RT 登录</button>
        <button type="button" class="popover-action-btn" data-acc-pop-manage="batch">批量 / OAuth</button>
      </div>`;
  };

  AG.toggleAccountPopover = async function toggleAccountPopover() {
    if (!AG.els.accountPopover) return;
    const isOpen = AG.els.accountPopover.style.display === 'block';
    if (isOpen) {
      AG.closeAccountPopover();
    } else {
      AG.closeAllPopovers('account');
      AG.renderAccountPopover();
      AG.els.accountPopover.style.display = 'block';
      // Refresh live keyring state in background so external CLI changes appear immediately
      AG.refreshAccountsState(true);
    }
  };

  AG.closeAccountPopover = function closeAccountPopover() {
    if (AG.els.accountPopover) AG.els.accountPopover.style.display = 'none';
  };

  AG.setAccountsModalTab = function setAccountsModalTab(tab) {
    const valid = tab === 'rt' || tab === 'batch' ? tab : 'list';
    AG.state.accountsModalTab = valid;
    if (AG.els.accModalTabs) {
      AG.els.accModalTabs.querySelectorAll('.acc-tab').forEach((btn) => {
        const active = btn.dataset.accTab === valid;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
    }
    if (AG.els.accPaneList) AG.els.accPaneList.style.display = valid === 'list' ? 'block' : 'none';
    if (AG.els.accPaneRt) AG.els.accPaneRt.style.display = valid === 'rt' ? 'block' : 'none';
    if (AG.els.accPaneBatch) AG.els.accPaneBatch.style.display = valid === 'batch' ? 'block' : 'none';
    if (valid === 'rt') {
      setTimeout(() => AG.els.accRtInput?.focus(), 30);
    } else if (valid === 'batch') {
      setTimeout(() => AG.els.accBatchInput?.focus(), 30);
    }
  };

  AG.renderAccountsModal = function renderAccountsModal() {
    const st = AG.state.accountsState;
    const cur = st?.current;
    const accounts = Array.isArray(st?.accounts) ? st.accounts : [];
    const busy = Boolean(AG.state.accountsBusy);

    if (AG.els.accEncBadge) {
      AG.els.accEncBadge.style.display = st?.encrypted ? 'inline-flex' : 'none';
    }
    if (AG.els.accTabCount) {
      AG.els.accTabCount.textContent = String(accounts.length);
    }
    if (AG.els.btnAccExport) {
      AG.els.btnAccExport.disabled = accounts.length === 0 || busy;
    }
    if (AG.els.btnAccImportCurrent) {
      AG.els.btnAccImportCurrent.disabled = !cur?.loggedIn || busy;
      AG.els.btnAccImportCurrent.textContent = cur?.savedInVault ? '同步当前凭证' : '导入当前账号';
    }

    // Current Live Keyring Banner
    if (AG.els.accCurrentBanner) {
      if (!st) {
        AG.els.accCurrentBanner.innerHTML = `<div class="acc-cur-left"><div class="acc-cur-meta">正在读取系统凭证管理器…</div></div>`;
      } else if (cur?.loggedIn) {
        const seed = cur.email || cur.label || cur.rtPreview || 'cur';
        const tokenBadge = cur.tokenFresh
          ? `<span class="acc-pill ok">Access Token 有效${cur.tokenRemainingMin > 0 ? ` · 约 ${cur.tokenRemainingMin} 分` : ''}</span>`
          : `<span class="acc-pill warn">Access Token 待自动刷新</span>`;
        const savePrompt = !cur.savedInVault
          ? `<button type="button" class="btn-primary compact-btn" data-acc-banner-action="import" ${busy ? 'disabled' : ''}>一键保存到账号库</button>`
          : '';
        AG.els.accCurrentBanner.innerHTML = `
          <div class="acc-cur-left">
            <div class="acc-cur-avatar" style="background:${getAvatarStyle(seed)}">${AG.escapeHtml(getAvatarInitial(cur))}</div>
            <div class="acc-cur-text">
              <div class="acc-cur-title-row">
                <strong>${AG.escapeHtml(getDisplayTitle(cur))}</strong>
                <span class="acc-pill neutral">${AG.escapeHtml(formatAuthMethodBadge(cur.authMethod))}</span>
                ${tokenBadge}
              </div>
              <div class="acc-cur-meta">
                ${cur.email && cur.label ? `<span>${AG.escapeHtml(cur.email)}</span><span>·</span>` : ''}
                <span>凭证源：${AG.escapeHtml(st.keyringTarget || 'gemini:antigravity')}</span>
                ${cur.rtPreview ? `<span>·</span><span class="acc-mono">RT ${AG.escapeHtml(cur.rtPreview)}</span>` : ''}
              </div>
            </div>
          </div>
          <div class="acc-cur-actions">
            ${savePrompt}
            <button type="button" class="btn-secondary compact-btn" data-acc-banner-action="refresh" ${busy ? 'disabled' : ''}>刷新</button>
            <button type="button" class="btn-secondary compact-btn danger-text" data-acc-banner-action="logout" ${busy ? 'disabled' : ''}>退出登录</button>
          </div>`;
      } else {
        AG.els.accCurrentBanner.innerHTML = `
          <div class="acc-cur-left">
            <div class="acc-cur-avatar logged-out">!</div>
            <div class="acc-cur-text">
              <div class="acc-cur-title-row">
                <strong>当前未登录 Antigravity CLI</strong>
                <span class="acc-pill warn">未认证</span>
              </div>
              <div class="acc-cur-meta">
                ${st.keyringError ? `<span class="acc-err-inline">${AG.escapeHtml(st.keyringError)}</span>` : '<span>可从下方一键切换已有账号，或切换到「🔑 RT 登录」输入 Refresh Token</span>'}
              </div>
            </div>
          </div>
          <div class="acc-cur-actions">
            <button type="button" class="btn-primary compact-btn" data-acc-banner-action="goto-rt">🔑 RT 登录</button>
            <button type="button" class="btn-secondary compact-btn" data-acc-banner-action="refresh" ${busy ? 'disabled' : ''}>刷新</button>
          </div>`;
      }
    }

    // Filter search box visibility
    if (AG.els.accSearchWrap) {
      AG.els.accSearchWrap.style.display = accounts.length >= 3 ? 'flex' : 'none';
    }

    // Saved Accounts List
    if (!AG.els.accList) return;
    const q = String(AG.state.accountsSearch || '').trim().toLowerCase();
    const filtered = q
      ? accounts.filter((a) =>
          [a.label, a.email, a.name, a.authMethod, a.rtPreview].some((v) => String(v || '').toLowerCase().includes(q))
        )
      : accounts;

    if (accounts.length === 0) {
      AG.els.accList.innerHTML = `<div class="acc-empty-box">
        <div class="acc-empty-title">还没有保存任何账号</div>
        <div class="acc-empty-desc">你可以点击上方「导入当前账号」保存正在使用的 Google 账号，或点击「🔑 RT 登录」粘贴 Refresh Token 添加并切换账号。</div>
        <div class="acc-empty-actions">
          ${cur?.loggedIn ? `<button type="button" class="btn-secondary compact-btn" data-acc-banner-action="import">导入当前账号</button>` : ''}
          <button type="button" class="btn-primary compact-btn" data-acc-banner-action="goto-rt">🔑 使用 RT 登录</button>
        </div>
      </div>`;
      return;
    }

    if (filtered.length === 0) {
      AG.els.accList.innerHTML = `<div class="insp-empty">没有匹配「${AG.escapeHtml(q)}」的账号</div>`;
      return;
    }

    AG.els.accList.innerHTML = filtered
      .map((a) => {
        const seed = a.email || a.label || a.id;
        const title = getDisplayTitle(a);
        const isEditing = AG.state.editingAccountId === a.id;
        const qs = extractQuotaSummary(a.quota);

        let quotaHtml = '';
        if (qs) {
          const pills = [];
          if (qs.gem5h !== null) {
            pills.push(`<span class="acc-q-pill ${quotaLevelCls(qs.gem5h)}">Gemini 5h ${qs.gem5h}% · 周 ${qs.gemWk ?? '--'}%</span>`);
          }
          if (qs.claude5h !== null) {
            pills.push(`<span class="acc-q-pill ${quotaLevelCls(qs.claude5h)}">Claude 5h ${qs.claude5h}% · 周 ${qs.claudeWk ?? '--'}%</span>`);
          }
          if (qs.credits !== null && qs.credits > 0) {
            pills.push(`<span class="acc-q-pill accent">积分 ${AG.formatNumber(qs.credits)}</span>`);
          }
          if (qs.fetchedAt) {
            pills.push(`<span class="acc-q-time">${AG.escapeHtml(AG.formatTimeAgo(qs.fetchedAt))}</span>`);
          }
          quotaHtml = `<div class="acc-quota-row">${pills.join('')}</div>`;
        }

        const statusBadge = a.isActive
          ? '<span class="acc-pill ok">当前使用</span>'
          : a.status === 'error'
          ? '<span class="acc-pill err" title="' + AG.escapeHtml(a.lastError || '上次验证失败') + '">验证异常</span>'
          : a.status === 'unverified'
          ? '<span class="acc-pill neutral">未验证</span>'
          : '';

        const headerMainHtml = isEditing
          ? `<div class="acc-inline-edit">
              <input type="text" class="acc-inline-input" data-acc-edit-input="${AG.escapeHtml(a.id)}" value="${AG.escapeHtml(a.label || '')}" placeholder="输入备注名（留空恢复显示邮箱）" maxlength="60" />
              <button type="button" class="insp-mini-btn primary" data-acc-action="save-edit" data-id="${AG.escapeHtml(a.id)}">保存</button>
              <button type="button" class="insp-mini-btn" data-acc-action="cancel-edit" data-id="${AG.escapeHtml(a.id)}">取消</button>
            </div>`
          : `<div class="acc-item-title-row">
              <span class="acc-item-name">${AG.escapeHtml(title)}</span>
              ${statusBadge}
              <span class="acc-pill neutral">${AG.escapeHtml(formatAuthMethodBadge(a.authMethod))}</span>
            </div>`;

        const subParts = [];
        if (a.label && a.email) subParts.push(a.email);
        else if (a.name && a.name !== title) subParts.push(a.name);
        if (a.rtPreview) subParts.push(`RT: ${a.rtPreview}`);
        if (a.lastUsedAt) subParts.push(`最近使用 ${AG.formatTimeAgo(a.lastUsedAt)}`);

        const primaryActionBtn = a.isActive
          ? `<button type="button" class="insp-mini-btn" data-acc-action="refresh-quota" data-id="${AG.escapeHtml(a.id)}" ${busy ? 'disabled' : ''}>刷新额度</button>`
          : `<button type="button" class="insp-mini-btn primary" data-acc-action="switch" data-id="${AG.escapeHtml(a.id)}" ${busy ? 'disabled' : ''}>切换</button>`;

        return `<div class="acc-item ${a.isActive ? 'active' : ''} ${a.status === 'error' ? 'has-error' : ''}" data-account-id="${AG.escapeHtml(a.id)}">
          <div class="acc-item-top">
            <div class="acc-item-avatar" style="background:${getAvatarStyle(seed)}">${AG.escapeHtml(getAvatarInitial(a))}</div>
            <div class="acc-item-body">
              ${headerMainHtml}
              <div class="acc-item-meta">${AG.escapeHtml(subParts.join(' · ') || '已保存账号')}</div>
              ${quotaHtml}
              ${a.lastError ? `<div class="acc-item-err">${AG.escapeHtml(a.lastError)}</div>` : ''}
            </div>
            <div class="acc-item-actions">
              ${primaryActionBtn}
              <button type="button" class="insp-mini-btn" data-acc-action="edit" data-id="${AG.escapeHtml(a.id)}" title="修改备注名" ${busy ? 'disabled' : ''}>备注</button>
              <button type="button" class="insp-mini-btn" data-acc-action="copy-rt" data-id="${AG.escapeHtml(a.id)}" title="复制 Refresh Token 到剪贴板" ${busy || !a.hasRt ? 'disabled' : ''}>复制 RT</button>
              <button type="button" class="insp-mini-btn del" data-acc-action="delete" data-id="${AG.escapeHtml(a.id)}" title="从账号库移除" ${busy ? 'disabled' : ''}>删除</button>
            </div>
          </div>
        </div>`;
      })
      .join('');

    if (AG.state.editingAccountId) {
      const inp = AG.els.accList.querySelector(`[data-acc-edit-input="${CSS.escape(AG.state.editingAccountId)}"]`);
      if (inp) {
        inp.focus();
        inp.select();
      }
    }
  };

  AG.refreshAccountsState = async function refreshAccountsState(silent = true) {
    if (!AG.api?.getAccountsState) return null;
    if (!silent) {
      AG.state.accountsLoading = true;
      AG.renderAccountCard();
    }
    try {
      const st = await AG.api.getAccountsState();
      if (st && st.ok) {
        AG.state.accountsState = st;
      }
      return st;
    } catch (err) {
      if (!silent) AG.showToast(`读取账号状态失败：${err?.message || err}`, 'error');
      return null;
    } finally {
      AG.state.accountsLoading = false;
      AG.renderAccountCard();
      if (AG.els.accountsModal && AG.els.accountsModal.style.display === 'flex') {
        AG.renderAccountsModal();
      }
    }
  };

  AG.openAccountsModal = async function openAccountsModal(tab = 'list') {
    AG.closeAllPopovers();
    if (AG.els.settingsModal?.style.display === 'flex') AG.closeSettings();
    AG.state.editingAccountId = '';
    setFeedback(AG.els.accRtFeedback, 'info', '');
    setFeedback(AG.els.accBatchFeedback, 'info', '');
    AG.setAccountsModalTab(tab);
    AG.renderAccountsModal();
    AG.els.accountsModal.style.display = 'flex';
    AG.onModalOpened(AG.els.accountsModal);
    await AG.refreshAccountsState(false);
  };

  AG.closeAccountsModal = function closeAccountsModal() {
    AG.state.editingAccountId = '';
    if (AG.els.accountsModal) {
      AG.els.accountsModal.style.display = 'none';
      AG.onModalClosed(AG.els.accountsModal);
    }
  };

  async function applySwitchResultQuota(res) {
    if (res?.quota && res.quota.ok) {
      AG.state.quota = res.quota;
      AG.state.lastQuotaFetchAt = Date.now();
      AG.renderQuotaCard();
    } else if (typeof AG.refreshQuota === 'function') {
      AG.refreshQuota(true);
    }
  }

  AG.switchToAccount = async function switchToAccount(accountId, { verify = true, force = false } = {}) {
    if (!accountId || AG.state.accountsBusy) return;
    AG.state.accountsBusy = true;
    AG.closeAccountPopover();
    AG.renderAccountCard();
    if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();

    try {
      const res = await AG.api.switchAccount(accountId, { verify, rollbackOnFail: verify, force });
      if (res?.needConfirmRunning) {
        AG.state.accountsBusy = false;
        AG.renderAccountCard();
        if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
        const ok = await AG.showConfirm({
          title: '确认切换账号',
          message: res.error || '当前有正在运行的对话，切换账号可能影响正在进行的请求，是否继续？',
          okText: '继续切换',
          danger: true
        });
        if (ok) {
          await AG.switchToAccount(accountId, { verify, force: true });
        }
        return;
      }

      if (res?.state) AG.state.accountsState = res.state;

      if (!res?.ok) {
        const rbNote = res?.rolledBack ? '（已自动回滚原账号）' : '';
        AG.showToast(`切换失败${rbNote}：${res?.error || '未知错误'}`, 'error');
        if (verify && res?.rolledBack) {
          const tryForce = await AG.showConfirm({
            title: '账号校验未通过',
            message: `${res?.error || 'RT 校验失败'}\n\n已自动保留原账号。如果你确定该 RT 有效（例如当前处于离线/特殊代理环境），是否跳过在线校验并强制写入凭证？`,
            okText: '跳过校验强制切换',
            danger: true
          });
          if (tryForce) {
            AG.state.accountsBusy = false;
            await AG.switchToAccount(accountId, { verify: false, force: true });
            return;
          }
        }
        return;
      }

      const label = getDisplayTitle(res.account);
      const extra = res.autoBackedUp ? '（已自动备份原登录账号）' : '';
      AG.showToast(`已切换账号：${label}${extra}`);
      await applySwitchResultQuota(res);
    } catch (err) {
      AG.showToast(`切换账号失败：${err?.message || err}`, 'error');
    } finally {
      AG.state.accountsBusy = false;
      AG.renderAccountCard();
      if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
    }
  };

  AG.submitRtLogin = async function submitRtLogin({ switchNow = true, verifyOverride = null, force = false } = {}) {
    if (AG.state.accountsBusy) return;
    const rawInput = String(AG.els.accRtInput?.value || '').trim();
    const label = String(AG.els.accRtLabel?.value || '').trim();
    const email = String(AG.els.accRtEmail?.value || '').trim();
    const authMethod = String(AG.els.accRtAuthMethod?.value || 'consumer');
    const verify = verifyOverride !== null ? Boolean(verifyOverride) : Boolean(AG.els.accRtVerify?.checked);

    if (!rawInput) {
      setFeedback(AG.els.accRtFeedback, 'err', '<span>请先粘贴有效的 Google Refresh Token (RT)</span>');
      AG.els.accRtInput?.focus();
      return;
    }

    AG.state.accountsBusy = true;
    AG.renderAccountCard();
    if (AG.els.btnAccRtLogin) AG.els.btnAccRtLogin.disabled = true;
    if (AG.els.btnAccRtSave) AG.els.btnAccRtSave.disabled = true;

    try {
      if (!switchNow) {
        setFeedback(AG.els.accRtFeedback, 'info', '<span>正在解析并保存 Refresh Token…</span>');
        const res = await AG.api.addAccountsFromRt({ input: rawInput, label, email, authMethod });
        if (!res?.ok) {
          setFeedback(AG.els.accRtFeedback, 'err', `<span>${AG.escapeHtml(res?.error || '保存失败')}</span>`);
          return;
        }
        if (res.state) AG.state.accountsState = res.state;
        AG.els.accRtInput.value = '';
        AG.els.accRtLabel.value = '';
        AG.els.accRtEmail.value = '';
        setFeedback(AG.els.accRtFeedback, 'ok', `<span>已保存 ${res.total} 个账号到账号库（新增 ${res.added}，更新 ${res.updated}）</span>`);
        AG.showToast('已保存 RT 到账号库');
        AG.setAccountsModalTab('list');
        return;
      }

      setFeedback(
        AG.els.accRtFeedback,
        'info',
        `<span class="acc-spinner"></span><span>${verify ? '正在写入凭证并通过 agy 验证 RT、自动识别邮箱与额度…' : '正在写入凭证到系统凭证管理器…'}</span>`
      );
      const res = await AG.api.loginWithRt({
        input: rawInput,
        label,
        email,
        authMethod,
        verify,
        rollbackOnFail: verify,
        force
      });

      if (res?.needConfirmRunning) {
        AG.state.accountsBusy = false;
        if (AG.els.btnAccRtLogin) AG.els.btnAccRtLogin.disabled = false;
        if (AG.els.btnAccRtSave) AG.els.btnAccRtSave.disabled = false;
        AG.renderAccountCard();
        setFeedback(AG.els.accRtFeedback, 'info', '');
        const ok = await AG.showConfirm({
          title: '确认 RT 登录并切换',
          message: res.error || '当前有正在运行的对话，切换账号可能影响进行中的请求，是否继续？',
          okText: '继续登录切换',
          danger: true
        });
        if (ok) {
          await AG.submitRtLogin({ switchNow: true, verifyOverride: verify, force: true });
        }
        return;
      }

      if (res?.state) AG.state.accountsState = res.state;

      if (!res?.ok) {
        const rbTag = res?.rolledBack ? '（已自动恢复原账号）' : '';
        const forceBtn = verify
          ? `<button type="button" class="insp-mini-btn" id="btn-acc-rt-force-write">跳过校验直接写入</button>`
          : '';
        setFeedback(
          AG.els.accRtFeedback,
          'err',
          `<div class="acc-fb-col"><span>${AG.escapeHtml((res?.error || 'RT 登录失败') + rbTag)}</span>${forceBtn ? `<div class="acc-fb-actions">${forceBtn}</div>` : ''}</div>`
        );
        return;
      }

      AG.els.accRtInput.value = '';
      AG.els.accRtLabel.value = '';
      AG.els.accRtEmail.value = '';
      const disp = getDisplayTitle(res.account);
      const extra = res.autoBackedUp ? '，原账号已自动备份到列表' : '';
      setFeedback(AG.els.accRtFeedback, 'ok', `<span>RT 登录成功：已切换至 ${AG.escapeHtml(disp)}${extra}</span>`);
      AG.showToast(`RT 登录成功：${disp}`);
      await applySwitchResultQuota(res);
      AG.setAccountsModalTab('list');
    } catch (err) {
      setFeedback(AG.els.accRtFeedback, 'err', `<span>RT 登录异常：${AG.escapeHtml(err?.message || String(err))}</span>`);
    } finally {
      AG.state.accountsBusy = false;
      if (AG.els.btnAccRtLogin) AG.els.btnAccRtLogin.disabled = false;
      if (AG.els.btnAccRtSave) AG.els.btnAccRtSave.disabled = false;
      AG.renderAccountCard();
      if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
    }
  };

  AG.importCurrentCliAccount = async function importCurrentCliAccount() {
    if (AG.state.accountsBusy) return;
    AG.state.accountsBusy = true;
    AG.renderAccountCard();
    if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
    try {
      const res = await AG.api.importCurrentAccount({ quota: AG.state.quota?.ok ? AG.state.quota : null });
      if (!res?.ok) {
        AG.showToast(res?.error || '未检测到已登录的账号', 'error');
        return;
      }
      if (res.state) AG.state.accountsState = res.state;
      const name = getDisplayTitle(res.account);
      AG.showToast(res.created ? `已导入当前账号：${name}` : `已同步当前账号凭证：${name}`);
    } catch (err) {
      AG.showToast(`导入失败：${err?.message || err}`, 'error');
    } finally {
      AG.state.accountsBusy = false;
      AG.renderAccountCard();
      if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
    }
  };

  AG.logoutCurrentCliAccount = async function logoutCurrentCliAccount(force = false) {
    if (AG.state.accountsBusy) return;
    if (!force) {
      const ok = await AG.showConfirm({
        title: '退出当前账号登录',
        message: '将清除系统凭证管理器中的当前 Antigravity 登录凭证（已保存到账号库的 RT 不会被删除，随时可再次切换回来）。确定继续吗？',
        okText: '退出登录',
        danger: true
      });
      if (!ok) return;
    }

    AG.state.accountsBusy = true;
    AG.renderAccountCard();
    if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
    try {
      const res = await AG.api.logoutCurrentAccount({ force, autoBackup: true });
      if (res?.needConfirmRunning) {
        AG.state.accountsBusy = false;
        const ok2 = await AG.showConfirm({
          title: '确认强制退出登录',
          message: res.error,
          okText: '继续退出',
          danger: true
        });
        if (ok2) await AG.logoutCurrentCliAccount(true);
        return;
      }
      if (!res?.ok) {
        AG.showToast(res?.error || '退出登录失败', 'error');
        return;
      }
      if (res.state) AG.state.accountsState = res.state;
      AG.state.quota = { ok: false, error: '当前未登录账号' };
      AG.renderQuotaCard();
      AG.showToast('已退出当前 Antigravity 登录');
    } catch (err) {
      AG.showToast(`退出登录失败：${err?.message || err}`, 'error');
    } finally {
      AG.state.accountsBusy = false;
      AG.renderAccountCard();
      if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
    }
  };

  AG.bindAccountEvents = function bindAccountEvents() {
    // Titlebar account icon button
    AG.els.btnAccounts?.addEventListener('click', () => AG.openAccountsModal('list'));

    // Settings shortcut
    AG.els.btnOpenAccountsFromSettings?.addEventListener('click', () => AG.openAccountsModal('list'));

    // Sidebar account card & quick "+" RT button
    AG.els.accountCard?.addEventListener('click', (e) => {
      if (e.target.closest('#btn-quick-rt-login')) return;
      e.stopPropagation();
      AG.toggleAccountPopover();
    });
    AG.els.accountCard?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        AG.toggleAccountPopover();
      }
    });
    AG.els.btnQuickRtLogin?.addEventListener('click', (e) => {
      e.stopPropagation();
      AG.openAccountsModal('rt');
    });

    // Quick switch popover events
    AG.els.accountPopover?.addEventListener('click', async (e) => {
      const importBtn = e.target.closest('[data-acc-pop-import]');
      if (importBtn) {
        e.stopPropagation();
        await AG.importCurrentCliAccount();
        return;
      }
      const manageBtn = e.target.closest('[data-acc-pop-manage]');
      if (manageBtn) {
        e.stopPropagation();
        AG.openAccountsModal(manageBtn.dataset.accPopManage || 'list');
        return;
      }
      const switchBtn = e.target.closest('[data-acc-pop-switch]');
      if (switchBtn) {
        e.stopPropagation();
        const id = switchBtn.dataset.accPopSwitch;
        if (switchBtn.classList.contains('active')) {
          AG.closeAccountPopover();
          AG.refreshQuota(true);
          AG.showToast('已是当前账号，正在刷新额度…');
          return;
        }
        await AG.switchToAccount(id);
      }
    });

    // Close popover when clicking outside
    document.addEventListener('click', (e) => {
      if (
        AG.els.accountPopover?.style.display === 'block' &&
        !AG.els.accountPopover.contains(e.target) &&
        !AG.els.accountCard?.contains(e.target)
      ) {
        AG.closeAccountPopover();
      }
    });

    // Modal close buttons & backdrop
    AG.els.btnCloseAccounts?.addEventListener('click', AG.closeAccountsModal);
    AG.els.btnDoneAccounts?.addEventListener('click', AG.closeAccountsModal);
    AG.els.accountsModal?.addEventListener('click', (e) => {
      if (e.target === AG.els.accountsModal) AG.closeAccountsModal();
    });

    // Tabs
    AG.els.accModalTabs?.addEventListener('click', (e) => {
      const btn = e.target.closest('.acc-tab');
      if (!btn) return;
      AG.setAccountsModalTab(btn.dataset.accTab);
    });

    // Banner actions (delegated)
    AG.els.accCurrentBanner?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-acc-banner-action]');
      if (!btn) return;
      const act = btn.dataset.accBannerAction;
      if (act === 'import') await AG.importCurrentCliAccount();
      else if (act === 'refresh') {
        await AG.refreshAccountsState(false);
        AG.showToast('已刷新当前凭证状态');
      } else if (act === 'logout') await AG.logoutCurrentCliAccount(false);
      else if (act === 'goto-rt') AG.setAccountsModalTab('rt');
    });

    // Search filter
    AG.els.accSearchInput?.addEventListener('input', () => {
      AG.state.accountsSearch = AG.els.accSearchInput.value || '';
      AG.renderAccountsModal();
    });

    // List toolbar actions
    AG.els.btnAccImportCurrent?.addEventListener('click', () => AG.importCurrentCliAccount());
    AG.els.btnAccExport?.addEventListener('click', async () => {
      const ok = await AG.showConfirm({
        title: '导出账号 RT 备份',
        message: '导出的 JSON 文件包含明文 Refresh Token，请务必妥善保管、切勿上传到公开仓库或分享给他人。是否继续导出？',
        okText: '选择保存位置',
        danger: false
      });
      if (!ok) return;
      const res = await AG.api.exportAccountsBackup();
      if (res?.canceled) return;
      if (!res?.ok) {
        AG.showToast(res?.error || '导出失败', 'error');
        return;
      }
      AG.showToast(`已导出 ${res.count} 个账号备份`);
    });

    // List item delegated actions
    AG.els.accList?.addEventListener('click', async (e) => {
      const bannerBtn = e.target.closest('[data-acc-banner-action]');
      if (bannerBtn) {
        const act = bannerBtn.dataset.accBannerAction;
        if (act === 'import') await AG.importCurrentCliAccount();
        else if (act === 'goto-rt') AG.setAccountsModalTab('rt');
        return;
      }

      const btn = e.target.closest('[data-acc-action]');
      if (!btn) return;
      const action = btn.dataset.accAction;
      const id = btn.dataset.id;
      if (!id) return;

      if (action === 'switch') {
        await AG.switchToAccount(id);
      } else if (action === 'refresh-quota') {
        await AG.refreshQuota(true);
        await AG.refreshAccountsState(true);
        AG.showToast('已刷新当前账号额度');
      } else if (action === 'edit') {
        AG.state.editingAccountId = id;
        AG.renderAccountsModal();
      } else if (action === 'cancel-edit') {
        AG.state.editingAccountId = '';
        AG.renderAccountsModal();
      } else if (action === 'save-edit') {
        const inp = AG.els.accList.querySelector(`[data-acc-edit-input="${CSS.escape(id)}"]`);
        const nextLabel = inp ? inp.value.trim() : '';
        const res = await AG.api.updateAccountMeta(id, { label: nextLabel });
        AG.state.editingAccountId = '';
        if (res?.state) AG.state.accountsState = res.state;
        AG.renderAccountCard();
        AG.renderAccountsModal();
        AG.showToast('已更新账号备注');
      } else if (action === 'copy-rt') {
        const res = await AG.api.copyAccountRt(id);
        if (res?.ok) AG.showToast('已复制 Refresh Token 到剪贴板');
        else AG.showToast(res?.error || '复制失败', 'error');
      } else if (action === 'delete') {
        const acc = (AG.state.accountsState?.accounts || []).find((x) => x.id === id);
        const ok = await AG.showConfirm({
          title: '从账号库移除账号',
          message: `确定要从本地账号库移除「${getDisplayTitle(acc)}」吗？${acc?.isActive ? '\n（不会强制登出当前已生效的 CLI 会话，但之后切换走将无法再一键切回）' : ''}`,
          okText: '确认移除',
          danger: true
        });
        if (!ok) return;
        const res = await AG.api.deleteAccount(id);
        if (res?.state) AG.state.accountsState = res.state;
        AG.renderAccountCard();
        AG.renderAccountsModal();
        AG.showToast('已移除该账号');
      }
    });

    AG.els.accList?.addEventListener('keydown', async (e) => {
      const inp = e.target.closest('[data-acc-edit-input]');
      if (!inp) return;
      const id = inp.dataset.accEditInput;
      if (e.key === 'Enter') {
        e.preventDefault();
        const res = await AG.api.updateAccountMeta(id, { label: inp.value.trim() });
        AG.state.editingAccountId = '';
        if (res?.state) AG.state.accountsState = res.state;
        AG.renderAccountCard();
        AG.renderAccountsModal();
        AG.showToast('已更新账号备注');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        AG.state.editingAccountId = '';
        AG.renderAccountsModal();
      }
    });

    // Tab 2: RT Login events
    AG.els.btnAccRtToggleMask?.addEventListener('click', () => {
      AG.state.rtInputMasked = !AG.state.rtInputMasked;
      AG.els.accRtInput?.classList.toggle('masked', AG.state.rtInputMasked);
      AG.els.btnAccRtToggleMask.textContent = AG.state.rtInputMasked ? '显示明文' : '隐藏明文';
    });

    AG.els.btnAccRtSave?.addEventListener('click', () => AG.submitRtLogin({ switchNow: false }));
    AG.els.btnAccRtLogin?.addEventListener('click', () => AG.submitRtLogin({ switchNow: true }));

    AG.els.accRtFeedback?.addEventListener('click', (e) => {
      if (e.target.closest('#btn-acc-rt-force-write')) {
        AG.submitRtLogin({ switchNow: true, verifyOverride: false });
      }
    });

    // Tab 3: Batch Import & Browser OAuth events
    AG.els.btnAccBatchImport?.addEventListener('click', async () => {
      const text = String(AG.els.accBatchInput?.value || '').trim();
      if (!text) {
        setFeedback(AG.els.accBatchFeedback, 'err', '<span>请先粘贴待导入的 RT 列表或 JSON 内容</span>');
        return;
      }
      const res = await AG.api.addAccountsFromRt({ input: text });
      if (!res?.ok) {
        setFeedback(AG.els.accBatchFeedback, 'err', `<span>${AG.escapeHtml(res?.error || '批量导入失败')}</span>`);
        return;
      }
      if (res.state) AG.state.accountsState = res.state;
      AG.els.accBatchInput.value = '';
      setFeedback(
        AG.els.accBatchFeedback,
        'ok',
        `<span>导入完成：共识别 ${res.total} 个账号（新增 ${res.added}，更新 ${res.updated}）</span>`
      );
      AG.renderAccountCard();
      AG.renderAccountsModal();
      AG.showToast(`已导入 ${res.total} 个账号`);
    });

    AG.els.btnAccImportFile?.addEventListener('click', async () => {
      const res = await AG.api.importAccountsFile();
      if (res?.canceled) return;
      if (!res?.ok) {
        setFeedback(AG.els.accBatchFeedback, 'err', `<span>${AG.escapeHtml(res?.error || '文件导入失败')}</span>`);
        return;
      }
      if (res.state) AG.state.accountsState = res.state;
      setFeedback(
        AG.els.accBatchFeedback,
        'ok',
        `<span>文件导入成功：共识别 ${res.total} 个账号（新增 ${res.added}，更新 ${res.updated}）</span>`
      );
      AG.renderAccountCard();
      AG.renderAccountsModal();
      AG.showToast(`已从文件导入 ${res.total} 个账号`);
    });

    AG.els.btnAccLaunchOauth?.addEventListener('click', async () => {
      if (AG.state.accountsBusy) return;
      const runOauth = async (force = false) => {
        AG.state.accountsBusy = true;
        try {
          const res = await AG.api.launchOAuthLogin({ force });
          if (res?.needConfirmRunning) {
            AG.state.accountsBusy = false;
            const ok = await AG.showConfirm({
              title: '确认启动浏览器登录新账号',
              message: res.error,
              okText: '继续登录',
              danger: true
            });
            if (ok) await runOauth(true);
            return;
          }
          if (!res?.ok) {
            AG.showToast(res?.error || '启动浏览器登录失败', 'error');
            return;
          }
          if (res.state) AG.state.accountsState = res.state;
          AG.showToast(
            res.autoBackedUp
              ? '已备份原账号并打开登录终端，完成后请点「检测并导入」'
              : '已打开 CLI 登录终端，完成后请点「检测并导入」'
          );
        } finally {
          AG.state.accountsBusy = false;
          AG.renderAccountCard();
          AG.renderAccountsModal();
        }
      };
      await runOauth(false);
    });

    AG.els.btnAccDetectOauth?.addEventListener('click', async () => {
      await AG.importCurrentCliAccount();
      if (AG.state.accountsState?.current?.loggedIn) {
        AG.refreshQuota(true);
        AG.setAccountsModalTab('list');
      }
    });
  };
})();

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

  function renderTierPill(acc) {
    const tier = String(acc?.subscriptionTier || acc?.quota?.subscriptionTier || '').trim().toUpperCase();
    if (!tier) return '';
    const map = {
      ULTRA: { label: 'Ultra', cls: 'tier-ultra' },
      PRO: { label: 'Pro', cls: 'tier-pro' },
      FREE: { label: 'Free', cls: 'tier-free' },
      ENTERPRISE: { label: 'Enterprise', cls: 'tier-enterprise' }
    };
    const info = map[tier] || { label: tier, cls: 'neutral' };
    return `<span class="acc-pill ${info.cls}">${AG.escapeHtml(info.label)}</span>`;
  }

  function formatQuotaGroupShortName(rawName) {
    const s = String(rawName || '').trim();
    if (/gemini/i.test(s)) return 'Gemini';
    if (/claude/i.test(s)) return 'Claude';
    if (/gpt/i.test(s)) return 'GPT';
    return s.replace(/\s*(quota|配额)\s*$/i, '').trim().slice(0, 12) || '模型';
  }

  function extractQuotaSummary(quota) {
    if (!quota || !quota.ok || !Array.isArray(quota.groups) || quota.groups.length === 0) return null;
    const toBucket = (b) => {
      if (!b || typeof b.remaining_fraction !== 'number') return null;
      return {
        pct: Math.max(0, Math.min(100, Math.round(b.remaining_fraction * 100))),
        resetTime: b.reset_time || '',
        window: b.window || '',
        name: b.name || ''
      };
    };
    const groups = quota.groups.map((g) => {
      const rawName = String(g?.name || '').trim() || '模型';
      const fullName = rawName.replace(/\s*(quota|配额)\s*$/i, '').trim() || rawName;
      const shortName = formatQuotaGroupShortName(rawName);
      const kind = /claude|gpt/i.test(rawName) ? 'claude' : 'gemini';
      const buckets = Array.isArray(g?.buckets) ? g.buckets : [];
      const b5h = toBucket(buckets.find((x) => x.window === '5h'));
      const bWk = toBucket(buckets.find((x) => x.window === 'weekly'));
      const extraBuckets = buckets
        .filter((x) => x && x.window !== '5h' && x.window !== 'weekly')
        .map(toBucket)
        .filter(Boolean);
      return { kind, rawName, fullName, shortName, b5h, bWk, extraBuckets };
    });
    const gemGroup = groups.find((g) => /gemini/i.test(g.rawName)) || groups[0];
    const claudeGroup = groups.find((g) => /claude|gpt/i.test(g.rawName)) || null;
    return {
      groups,
      gem5h: gemGroup?.b5h ? gemGroup.b5h.pct : null,
      gemWk: gemGroup?.bWk ? gemGroup.bWk.pct : null,
      claude5h: claudeGroup?.b5h ? claudeGroup.b5h.pct : null,
      claudeWk: claudeGroup?.bWk ? claudeGroup.bWk.pct : null,
      credits: quota.credits ? Number(quota.credits.remaining || 0) : null,
      fetchedAt: quota.fetchedAt || 0
    };
  }

  function sortAccountsForDisplay(accounts, sortMode) {
    if (!Array.isArray(accounts) || sortMode === 'default') return accounts;
    const scoreOf = (a) => {
      const qs = extractQuotaSummary(a.quota);
      if (!qs) return { primary: -1, secondary: -1 };
      if (sortMode === 'claude_5h') {
        return {
          primary: qs.claude5h !== null ? qs.claude5h : -1,
          secondary: qs.claudeWk !== null ? qs.claudeWk : -1
        };
      }
      return {
        primary: qs.gem5h !== null ? qs.gem5h : -1,
        secondary: qs.gemWk !== null ? qs.gemWk : -1
      };
    };
    return accounts.slice().sort((a, b) => {
      const sa = scoreOf(a);
      const sb = scoreOf(b);
      if (sb.primary !== sa.primary) return sb.primary - sa.primary;
      if (sb.secondary !== sa.secondary) return sb.secondary - sa.secondary;
      return (b.isActive ? 1 : 0) - (a.isActive ? 1 : 0);
    });
  }

  AG.findBestBackupAccountForModel = function findBestBackupAccountForModel(modelId) {
    const accounts = Array.isArray(AG.state.accountsState?.accounts) ? AG.state.accountsState.accounts : [];
    const want3p = /claude|gpt/i.test(String(modelId || ''));
    let best = null;
    for (const a of accounts) {
      if (!a || a.isActive || a.status === 'error') continue;
      const qs = extractQuotaSummary(a.quota);
      if (!qs) continue;
      const pct5h = want3p ? qs.claude5h : qs.gem5h;
      const pctWk = want3p ? qs.claudeWk : qs.gemWk;
      if (pct5h === null || pct5h < 20) continue;
      if (pctWk !== null && pctWk <= 0) continue;
      const effectivePct = pctWk !== null ? Math.min(pct5h, pctWk) : pct5h;
      if (effectivePct < 20) continue;
      if (!best || effectivePct > best.pct || (effectivePct === best.pct && pct5h > best.pct5h)) {
        best = {
          id: a.id,
          title: getDisplayTitle(a),
          pct: effectivePct,
          pct5h
        };
      }
    }
    return best;
  };

  const GEMINI_SPARK_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M12 2C12 7.5 7.5 12 2 12H12V2Z" fill="#ea4335"/><path d="M12 2C12 7.5 16.5 12 22 12H12V2Z" fill="#fbbc05"/><path d="M12 22C12 16.5 16.5 12 22 12H12V22Z" fill="#34a853"/><path d="M12 22C12 16.5 7.5 12 2 12H12V22Z" fill="#4285f4"/></svg>';
  const CLAUDE_SPARK_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z"/></svg>';
  const CLOCK_MINI_SVG = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>';

  function formatResetShort(iso) {
    if (!iso || String(iso).startsWith('1970-')) return '';
    const diff = Date.parse(iso) - Date.now();
    if (!diff || Number.isNaN(diff) || diff <= 0) return '';
    const totalMin = Math.ceil(diff / 60_000);
    if (totalMin >= 1440) {
      const days = Math.floor(totalMin / 1440);
      const hrs = Math.floor((totalMin % 1440) / 60);
      return `${days}d ${hrs}h`;
    }
    if (totalMin >= 60) {
      const hrs = Math.floor(totalMin / 60);
      const mins = totalMin % 60;
      return `${hrs}h ${mins}m`;
    }
    return `${totalMin}m`;
  }

  function quotaLevelCls(pct) {
    if (pct === null || pct === undefined) return '';
    if (pct < 20) return 'q-low';
    if (pct < 50) return 'q-mid';
    return 'q-ok';
  }

  function renderQuotaPillCard({ kind, label, pct, resetIso, windowType, compact = false }) {
    if (pct === null || pct === undefined) return '';
    const lvl = quotaLevelCls(pct);
    const iconSvg = kind === 'claude' ? CLAUDE_SPARK_SVG : GEMINI_SPARK_SVG;
    const resetTxt = formatResetShort(resetIso);
    const resetHtml = resetTxt
      ? `<span class="acc-q-card-reset ${windowType === 'weekly' ? 'is-weekly' : 'is-5h'}">${CLOCK_MINI_SVG}<span>${AG.escapeHtml(resetTxt)}</span></span>`
      : '<span class="acc-q-card-reset is-na">N/A</span>';
    return `<div class="acc-q-card ${compact ? 'compact' : ''}">
      <span class="acc-q-card-icon">${iconSvg}</span>
      <span class="acc-q-card-name" title="${AG.escapeHtml(label)}">${AG.escapeHtml(label)}</span>
      ${resetHtml}
      <span class="acc-q-card-pct ${lvl}">${pct}%</span>
      <div class="acc-q-card-track"><div class="acc-q-card-fill ${lvl}" style="width:${pct}%"></div></div>
    </div>`;
  }

  function renderAccountQuotaCards(qs, { compact = false, showFoot = false } = {}) {
    if (!qs || !Array.isArray(qs.groups) || qs.groups.length === 0) return '';
    const cards5h = [];
    const cardsWk = [];
    const cardsExtra = [];
    for (const g of qs.groups) {
      if (g.b5h) {
        cards5h.push(
          renderQuotaPillCard({
            kind: g.kind,
            label: compact ? `${g.shortName} 5H` : `${g.fullName} 5H`,
            pct: g.b5h.pct,
            resetIso: g.b5h.resetTime,
            windowType: '5h',
            compact
          })
        );
      }
      if (g.bWk) {
        cardsWk.push(
          renderQuotaPillCard({
            kind: g.kind,
            label: `${g.shortName} 周配额`,
            pct: g.bWk.pct,
            resetIso: g.bWk.resetTime,
            windowType: 'weekly',
            compact
          })
        );
      }
      for (const eb of g.extraBuckets || []) {
        cardsExtra.push(
          renderQuotaPillCard({
            kind: g.kind,
            label: compact ? `${g.shortName} ${eb.window || eb.name || ''}`.trim() : `${g.fullName} ${eb.name || eb.window || ''}`.trim(),
            pct: eb.pct,
            resetIso: eb.resetTime,
            windowType: '5h',
            compact
          })
        );
      }
    }
    const cards = [...cards5h, ...cardsWk, ...cardsExtra].filter(Boolean);
    if (cards.length === 0) return '';
    let footHtml = '';
    if (showFoot) {
      const footPills = [];
      if (qs.credits !== null && qs.credits > 0) {
        footPills.push(`<span class="acc-q-pill accent">积分 ${AG.formatNumber(qs.credits)}</span>`);
      }
      if (qs.fetchedAt) {
        footPills.push(`<span class="acc-q-time">更新于 ${AG.escapeHtml(AG.formatTimeAgo(qs.fetchedAt))}</span>`);
      }
      if (footPills.length > 0) {
        footHtml = `<div class="acc-q-foot">${footPills.join('')}</div>`;
      }
    }
    return `${cards.join('')}${footHtml}`;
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
      if (cur?.loggedIn && !cur.authIssue) {
        AG.els.accountLiveDot.style.display = 'block';
        AG.els.accountLiveDot.classList.remove('warn');
        AG.els.btnAccounts.title = `当前账号：${getDisplayTitle(cur)}${cur.email && cur.label ? ` (${cur.email})` : ''} · 点击切换或 RT 登录`;
      } else if (cur?.loggedIn && cur.authIssue) {
        AG.els.accountLiveDot.style.display = 'block';
        AG.els.accountLiveDot.classList.add('warn');
        AG.els.btnAccounts.title =
          cur.authIssue.reason === 'validation_required'
            ? `当前账号需完成网页安全验证：${getDisplayTitle(cur)}`
            : `当前账号登录已失效：${getDisplayTitle(cur)}`;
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
      AG.els.accountAvatar.classList.toggle('logged-out', Boolean(cur.authIssue));
      AG.els.accountCardName.textContent = busy ? '正在切换账号…' : getDisplayTitle(cur);
      if (busy) {
        AG.els.accountCardSub.textContent = '验证凭证与刷新额度中';
      } else if (cur.authIssue) {
        AG.els.accountCardSub.textContent =
          cur.authIssue.reason === 'validation_required'
            ? '需网页安全验证 · 点击验证或切号'
            : '登录已失效 · 点击网页重登或切号';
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

    let authWarnHtml = '';
    if (cur?.authIssue) {
      const isVal = cur.authIssue.reason === 'validation_required';
      authWarnHtml = `<div class="acc-pop-auth-warn">
        <div class="acc-pop-auth-warn-txt">
          <strong>${isVal ? '需完成 Google 网页安全验证' : '当前账号登录已失效'}</strong>
          <span>${isVal ? '完成验证后将自动刷新恢复' : '可网页重登或直接切换下方账号'}</span>
        </div>
        <div class="acc-pop-auth-warn-btns">
          <button type="button" class="insp-mini-btn primary" data-acc-pop-reauth="1" ${busy ? 'disabled' : ''}>${isVal ? '🌐 网页验证' : '🌐 网页重登'}</button>
          <button type="button" class="insp-mini-btn" data-acc-pop-verify="1" ${busy ? 'disabled' : ''} title="立刻联网检查是否已验证通过">↻ 已验证</button>
        </div>
      </div>`;
    }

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
    const prog = AG.state.accountsRefreshProgress;
    if (accounts.length === 0) {
      listHtml = `<div class="wp-empty-hint" style="padding:10px 4px">账号库为空，可点击下方「RT 登录」添加或先保存当前登录账号</div>`;
    } else {
      listHtml = accounts
        .map((a) => {
          const title = getDisplayTitle(a);
          const sub = a.label && a.email ? a.email : (a.email ? formatAuthMethodBadge(a.authMethod) : a.rtPreview || 'RT 账号');
          const qs = extractQuotaSummary(a.quota);
          const popCards = renderAccountQuotaCards(qs, { compact: true, showFoot: false });
          const quotaHtml = popCards
            ? `<div class="acc-pop-quotas">${popCards}</div>`
            : '<div class="acc-pop-quotas"><span class="acc-pop-quota-empty">暂无额度信息 · 点击上方刷新全部</span></div>';
          const seed = a.email || a.label || a.id;
          return `<button type="button" class="acc-pop-item ${a.isActive ? 'active' : ''}" data-acc-pop-switch="${AG.escapeHtml(a.id)}" ${busy ? 'disabled' : ''}>
            <span class="acc-pop-avatar" style="background:${getAvatarStyle(seed)}">${AG.escapeHtml(getAvatarInitial(a))}</span>
            <span class="acc-pop-info">
              <span class="acc-pop-head-row">
                <span class="acc-pop-name">${AG.escapeHtml(title)}</span>
                ${renderTierPill(a)}
                ${a.isActive ? '<span class="acc-pop-cur">当前</span>' : ''}
              </span>
              <span class="acc-pop-sub">${AG.escapeHtml(sub)}</span>
              ${quotaHtml}
            </span>
          </button>`;
        })
        .join('');
    }

    const refreshLabel = prog ? `刷新中 ${prog.current}/${prog.total}` : '刷新全部额度';
    const cancelPopBtn = prog
      ? `<button type="button" class="popover-link-btn danger-text" data-acc-pop-cancel-refresh="1" ${AG.state.accountsCancelling ? 'disabled' : ''}>${AG.state.accountsCancelling ? '停止中…' : '停止'}</button>`
      : '';
    AG.els.accountPopover.innerHTML = `
      <div class="qp-head">
        <span>账号切换</span>
        <div style="display:flex;align-items:center;gap:8px">
          ${accounts.length > 0 ? `<button type="button" class="popover-link-btn" data-acc-pop-refresh-all="1" ${busy ? 'disabled' : ''}>${AG.escapeHtml(refreshLabel)}</button>` : ''}
          ${cancelPopBtn}
          ${accounts.length > 0 || cur?.loggedIn ? `<button type="button" class="popover-link-btn" data-acc-pop-export="1" ${busy ? 'disabled' : ''}>导出(含RT)</button>` : ''}
          <button type="button" class="popover-link-btn" data-acc-pop-manage="list">管理全部</button>
        </div>
      </div>
      ${authWarnHtml}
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
    if (AG.els.accSortSelect) {
      AG.els.accSortSelect.style.display = accounts.length >= 2 ? 'inline-block' : 'none';
      AG.els.accSortSelect.value = AG.state.accountsSort || 'default';
    }
    if (AG.els.btnAccRefreshAllQuota) {
      const prog = AG.state.accountsRefreshProgress;
      AG.els.btnAccRefreshAllQuota.disabled = accounts.length === 0 || busy;
      AG.els.btnAccRefreshAllQuota.textContent = prog
        ? `刷新中 (${prog.current}/${prog.total})…`
        : '一键刷新全部额度';
    }
    if (AG.els.btnAccCancelRefresh) {
      const showCancel = Boolean(AG.state.accountsRefreshProgress);
      AG.els.btnAccCancelRefresh.style.display = showCancel ? 'inline-flex' : 'none';
      AG.els.btnAccCancelRefresh.disabled = Boolean(AG.state.accountsCancelling);
      AG.els.btnAccCancelRefresh.textContent = AG.state.accountsCancelling ? '停止中…' : '停止';
    }
    if (AG.els.btnAccExport) {
      AG.els.btnAccExport.disabled = (accounts.length === 0 && !cur?.loggedIn) || busy;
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
        const issue = cur.authIssue || null;
        const isValIssue = issue?.reason === 'validation_required';
        const tokenBadge = issue
          ? `<span class="acc-pill warn">${isValIssue ? '需网页安全验证' : '登录已失效'}</span>`
          : cur.tokenFresh
            ? `<span class="acc-pill ok">Access Token 有效${cur.tokenRemainingMin > 0 ? ` · 约 ${cur.tokenRemainingMin} 分` : ''}</span>`
            : `<span class="acc-pill warn">Access Token 待自动刷新</span>`;
        const savePrompt = !cur.savedInVault
          ? `<button type="button" class="btn-primary compact-btn" data-acc-banner-action="import" ${busy ? 'disabled' : ''}>一键保存到账号库</button>`
          : '';
        const issueActions = issue
          ? `<button type="button" class="btn-primary compact-btn" data-acc-banner-action="reauth-web" ${busy ? 'disabled' : ''}>${isValIssue ? '🌐 网页验证' : '🌐 网页重登'}</button>
             <button type="button" class="btn-secondary compact-btn" data-acc-banner-action="verify-auth" ${busy ? 'disabled' : ''} title="立刻检测验证是否已生效并刷新状态">↻ 我已验证</button>`
          : '';
        AG.els.accCurrentBanner.innerHTML = `
          <div class="acc-cur-left">
            <div class="acc-cur-avatar" style="background:${getAvatarStyle(seed)}">${AG.escapeHtml(getAvatarInitial(cur))}</div>
            <div class="acc-cur-text">
              <div class="acc-cur-title-row">
                <strong>${AG.escapeHtml(getDisplayTitle(cur))}</strong>
                ${renderTierPill(cur)}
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
            ${issueActions}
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
    const matched = q
      ? accounts.filter((a) =>
          [a.label, a.email, a.name, a.authMethod, a.rtPreview].some((v) => String(v || '').toLowerCase().includes(q))
        )
      : accounts;
    const filtered = sortAccountsForDisplay(matched, AG.state.accountsSort || 'default');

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

        const quotaCardsHtml = renderAccountQuotaCards(qs, { compact: false, showFoot: true });
        const quotaHtml = quotaCardsHtml
          ? `<div class="acc-quota-grid">${quotaCardsHtml}</div>`
          : `<div class="acc-q-empty-hint">暂未获取额度信息 · 点击上方「一键刷新全部额度」查看</div>`;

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
              ${renderTierPill(a)}
              <span class="acc-pill neutral">${AG.escapeHtml(formatAuthMethodBadge(a.authMethod))}</span>
            </div>`;

        const subParts = [];
        if (a.label && a.email) subParts.push(a.email);
        else if (a.name && a.name !== title) subParts.push(a.name);
        if (a.rtPreview) subParts.push(`RT: ${a.rtPreview}`);
        if (a.lastUsedAt) subParts.push(`最近使用 ${AG.formatTimeAgo(a.lastUsedAt)}`);

        const primaryActionBtn = a.isActive
          ? `<button type="button" class="insp-mini-btn" data-acc-action="refresh-quota" data-id="${AG.escapeHtml(a.id)}" ${busy ? 'disabled' : ''}>刷新额度</button>`
          : `<button type="button" class="insp-mini-btn primary" data-acc-action="switch" data-id="${AG.escapeHtml(a.id)}" ${busy ? 'disabled' : ''}>切换</button>
             <button type="button" class="insp-mini-btn" data-acc-action="refresh-quota" data-id="${AG.escapeHtml(a.id)}" title="直连查询该账号实时额度（不切换当前登录账号）" ${busy || !a.hasRt ? 'disabled' : ''}>刷新额度</button>`;

        return `<div class="acc-item ${a.isActive ? 'active' : ''} ${a.status === 'error' ? 'has-error' : ''}" data-account-id="${AG.escapeHtml(a.id)}">
          <div class="acc-item-top">
            <div class="acc-item-avatar" style="background:${getAvatarStyle(seed)}">${AG.escapeHtml(getAvatarInitial(a))}</div>
            <div class="acc-item-body">
              ${headerMainHtml}
              <div class="acc-item-meta">${AG.escapeHtml(subParts.join(' · ') || '已保存账号')}</div>
              ${a.lastError ? `<div class="acc-item-err">${AG.escapeHtml(a.lastError)}</div>` : ''}
            </div>
            <div class="acc-item-actions">
              ${primaryActionBtn}
              <button type="button" class="insp-mini-btn" data-acc-action="edit" data-id="${AG.escapeHtml(a.id)}" title="修改备注名" ${busy ? 'disabled' : ''}>备注</button>
              <button type="button" class="insp-mini-btn" data-acc-action="copy-rt" data-id="${AG.escapeHtml(a.id)}" title="复制 Refresh Token 到剪贴板" ${busy || !a.hasRt ? 'disabled' : ''}>复制 RT</button>
              <button type="button" class="insp-mini-btn del" data-acc-action="delete" data-id="${AG.escapeHtml(a.id)}" title="从账号库移除" ${busy ? 'disabled' : ''}>删除</button>
            </div>
          </div>
          ${quotaHtml}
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
      AG.renderQuotaCard?.();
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

  AG.isAuthErrorText = function isAuthErrorText(rawText) {
    const s = String(rawText || '').trim();
    if (!s) return false;
    return /(?:invalid_grant|expired\s+or\s+revoked|unauthenticated|unauthorized|not\s+logged\s+in|login\s+required|sign\s*in\s+required|re-?authenticate|authentication\s+(?:failed|required|expired)|token\s*(?:has\s*)?(?:expired|revoked|invalid)|HTTP\s*401\b|\bstatus\s*[:=]?\s*401\b|validation_required|validation_url|verify\s+your\s+account|further\s+action\s+is\s+required|eligibility\s+check\s+failed|not\s+eligible\s+for\s+antigravity|accounts\.google\.com\/(?:o\/oauth2|v3\/signin\/continue)|paste\s+(?:the\s+|this\s+)?(?:authorization\s+)?code|请将此代码粘贴|完成身份认证|当前未登录|登录已失效|安全验证)/i.test(
      s
    );
  };

  AG.pickReconnectAccountsTab = function pickReconnectAccountsTab() {
    const accounts = AG.state.accountsState?.accounts || [];
    const hasBackup = accounts.some((a) => !a.isActive && a.status !== 'error');
    if (hasBackup || accounts.length > 1) return 'list';
    return 'rt';
  };

  function applyAuthRecoveredPayload(payload, toastText = '') {
    if (payload?.state && payload.state.ok) {
      AG.state.accountsState = payload.state;
    }
    if (payload?.quota && payload.quota.ok) {
      AG.state.quota = payload.quota;
      AG.state.lastQuotaFetchAt = Date.now();
    }
    AG.renderAccountCard();
    AG.renderQuotaCard?.();
    if (AG.els.accountsModal?.style.display === 'flex') {
      AG.renderAccountsModal();
    }
    if (AG.state.authConfirmOpen && AG.els.confirmModal?.style.display === 'flex') {
      AG.closeConfirm?.(false);
    }
    if (toastText) {
      AG.showToast(toastText);
    }
  }

  AG.reauthCurrentAccountInBrowser = async function reauthCurrentAccountInBrowser({
    validationUrl = '',
    reason = '',
    forceOauth = false,
    force = false
  } = {}) {
    if (AG.state.accountsBusy) return false;
    if (typeof AG.api?.reauthInBrowser !== 'function') {
      await AG.openAccountsModal('batch');
      return false;
    }
    AG.closeAccountPopover();
    AG.state.accountsBusy = true;
    AG.renderAccountCard();
    if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();

    try {
      const curIssue = AG.state.accountsState?.current?.authIssue || null;
      const res = await AG.api.reauthInBrowser({
        validationUrl: validationUrl || curIssue?.validationUrl || '',
        reason: reason || curIssue?.reason || '',
        forceOauth: Boolean(forceOauth),
        force: Boolean(force)
      });

      if (res?.needConfirmRunning) {
        AG.state.accountsBusy = false;
        AG.renderAccountCard();
        if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
        const ok = await AG.showConfirm({
          title: '确认启动网页重新登录',
          message: res.error || '当前有正在运行的对话，重新登录会切换本地凭证，是否继续？',
          okText: '继续重登',
          danger: true
        });
        if (ok) {
          return await AG.reauthCurrentAccountInBrowser({ validationUrl, reason, forceOauth, force: true });
        }
        return false;
      }

      if (!res?.ok) {
        AG.showToast(res?.error || '启动网页验证/重登失败', 'error');
        return false;
      }

      if (res.alreadyRecovered) {
        applyAuthRecoveredPayload(res, '✅ 身份验证已通过，账号状态已刷新恢复');
        return true;
      }

      if (res.state) AG.state.accountsState = res.state;
      if (res.mode === 'validation') {
        AG.showToast('已在浏览器打开 Google 安全验证页，验证完成后切回本窗口将自动刷新恢复');
      } else {
        AG.showToast(
          res.autoBackedUp
            ? '已备份原账号并打开网页重登流程，登录完成后将自动同步并刷新状态'
            : '已打开网页重登流程，登录完成后将自动同步并刷新状态'
        );
      }
      return true;
    } catch (err) {
      AG.showToast(`启动网页重登异常：${err?.message || err}`, 'error');
      return false;
    } finally {
      AG.state.accountsBusy = false;
      AG.renderAccountCard();
      if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
    }
  };

  AG.verifyActiveAccountAuth = async function verifyActiveAccountAuth() {
    if (AG.state.accountsBusy || typeof AG.api?.verifyActiveAuth !== 'function') return false;
    AG.state.accountsBusy = true;
    AG.renderAccountCard();
    if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
    try {
      const res = await AG.api.verifyActiveAuth();
      if (res?.ok) {
        applyAuthRecoveredPayload(res, '✅ 身份验证已通过，账号状态与额度已刷新');
        return true;
      }
      if (res?.state) AG.state.accountsState = res.state;
      AG.showToast(res?.error || '服务端尚未确认验证通过，请在网页完成验证后再试', 'error');
      return false;
    } catch (err) {
      AG.showToast(`刷新验证状态失败：${err?.message || err}`, 'error');
      return false;
    } finally {
      AG.state.accountsBusy = false;
      AG.renderAccountCard();
      if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
    }
  };

  AG.promptReconnectConfirm = async function promptReconnectConfirm({
    error = '',
    reason = '',
    validationUrl = ''
  } = {}) {
    if (AG.state.authConfirmOpen) return false;
    if (AG.els.accountsModal?.style.display === 'flex') return false;

    const curIssue = AG.state.accountsState?.current?.authIssue || null;
    const effectiveUrl = validationUrl || curIssue?.validationUrl || '';
    const effectiveReason = reason || curIssue?.reason || '';
    const reasonLine = String(error || curIssue?.error || '当前 Antigravity 账号登录状态已失效或掉线').trim();
    const isValidation = Boolean(
      effectiveReason === 'validation_required' ||
      effectiveUrl ||
      /validation_required|validation_url|verify\s+your\s+account|安全验证|eligibility\s+check\s+failed|accounts\.google\.com\/v3\/signin\/continue/i.test(reasonLine)
    );

    AG.state.authConfirmOpen = true;
    try {
      const choice = await AG.showChoiceDialog({
        title: isValidation ? '账号需完成网页身份验证' : '账号已掉线，请选择处理方式',
        message: isValidation
          ? `检测到当前账号触发了 Google 安全验证：\n${reasonLine}\n\n（已阻止自动弹网页以防触发风控。点「🌐 打开网页验证」将在浏览器打开验证页，验证通过切回本窗口后会自动刷新恢复，无需重登客户端；也可直接点「🔁 切换账号」。）`
          : `检测到当前账号登录已失效：\n${reasonLine}\n\n（已阻止自动弹网页以防触发风控。点「🌐 网页重登」可直接在浏览器重新登录并自动同步刷新；点「🔁 切换账号」可切到其他备用号。）`,
        primaryText: isValidation ? '🌐 打开网页验证' : '🌐 网页重登',
        secondaryText: '🔁 切换账号',
        cancelText: '暂不处理',
        danger: false
      });

      if (choice === 'primary') {
        await AG.reauthCurrentAccountInBrowser({
          validationUrl: effectiveUrl,
          reason: isValidation ? 'validation_required' : effectiveReason
        });
        return true;
      }
      if (choice === 'secondary') {
        await AG.openAccountsModal(AG.pickReconnectAccountsTab());
        return true;
      }
      return false;
    } finally {
      AG.state.authConfirmOpen = false;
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

  AG.refreshSingleAccountQuota = async function refreshSingleAccountQuota(accountId, force = false) {
    if (!accountId || AG.state.accountsBusy) return;
    AG.state.accountsBusy = true;
    AG.renderAccountCard();
    if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();

    try {
      const res = await AG.api.refreshAccountQuota(accountId, { force });
      if (res?.needConfirmRunning) {
        AG.state.accountsBusy = false;
        AG.renderAccountCard();
        if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
        const ok = await AG.showConfirm({
          title: '确认刷新该账号额度',
          message: res.error || '当前有正在运行的对话，刷新非当前账号额度会短暂切换凭证，确定继续吗？',
          okText: '继续刷新',
          danger: true
        });
        if (ok) await AG.refreshSingleAccountQuota(accountId, true);
        return;
      }
      if (res?.state) AG.state.accountsState = res.state;
      if (res?.activeQuota && res.activeQuota.ok) {
        AG.state.quota = res.activeQuota;
        AG.state.lastQuotaFetchAt = Date.now();
      }
      AG.renderQuotaCard?.();
      if (!res?.ok) {
        AG.showToast(res?.error || '刷新该账号额度失败', 'error');
        return;
      }
      AG.showToast(`已刷新「${getDisplayTitle(res.account)}」的实时额度`);
    } catch (err) {
      AG.showToast(`刷新额度失败：${err?.message || err}`, 'error');
    } finally {
      AG.state.accountsBusy = false;
      AG.renderAccountCard();
      if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
    }
  };

  AG.cancelRefreshAllAccountsQuotas = async function cancelRefreshAllAccountsQuotas() {
    if (!AG.state.accountsRefreshProgress || AG.state.accountsCancelling) return;
    AG.state.accountsCancelling = true;
    AG.renderAccountCard();
    if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
    try {
      await AG.api.cancelRefreshAllAccountQuotas?.();
    } catch {}
  };

  AG.refreshAllAccountsQuotas = async function refreshAllAccountsQuotas(force = false) {
    if (AG.state.accountsBusy) return;
    const total = Array.isArray(AG.state.accountsState?.accounts) ? AG.state.accountsState.accounts.length : 0;
    if (total === 0) {
      AG.showToast('账号库暂无可刷新的账号', 'error');
      return;
    }

    AG.state.accountsBusy = true;
    AG.state.accountsCancelling = false;
    AG.state.accountsRefreshProgress = { current: 0, total };
    AG.renderAccountCard();
    if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();

    try {
      const res = await AG.api.refreshAllAccountQuotas({ force });
      if (res?.needConfirmRunning) {
        AG.state.accountsBusy = false;
        AG.state.accountsCancelling = false;
        AG.state.accountsRefreshProgress = null;
        AG.renderAccountCard();
        if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
        const ok = await AG.showConfirm({
          title: '确认一键刷新全部账号额度',
          message: res.error || '当前有正在运行的对话，批量刷新额度会短暂切换凭证，确定继续吗？',
          okText: '继续刷新',
          danger: true
        });
        if (ok) await AG.refreshAllAccountsQuotas(true);
        return;
      }

      if (res?.state) AG.state.accountsState = res.state;
      if (!res?.ok) {
        AG.showToast(res?.error || '批量刷新额度失败', 'error');
        return;
      }
      if (res.activeQuota && res.activeQuota.ok) {
        AG.state.quota = res.activeQuota;
        AG.state.lastQuotaFetchAt = Date.now();
      }
      AG.renderQuotaCard?.();
      const summary = res.cancelled
        ? `已停止刷新：已完成 ${res.completed}/${res.total} 个（成功 ${res.succeeded}，失败 ${res.failed}）`
        : res.failed > 0
          ? `全部额度刷新完成：成功 ${res.succeeded} 个，失败 ${res.failed} 个`
          : `已刷新全部 ${res.succeeded} 个账号的实时额度`;
      AG.showToast(summary, res.failed > 0 && res.succeeded === 0 ? 'error' : 'info');
    } catch (err) {
      AG.showToast(`刷新全部额度失败：${err?.message || err}`, 'error');
    } finally {
      AG.state.accountsBusy = false;
      AG.state.accountsCancelling = false;
      AG.state.accountsRefreshProgress = null;
      AG.renderAccountCard();
      if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
    }
  };

  AG.exportAccountsWithRt = async function exportAccountsWithRt() {
    const ok = await AG.showConfirm({
      title: '导出账号信息备份（含 RT）',
      message: '导出的文件包含全部账号信息及明文 Refresh Token（支持保存为 JSON 完整备份或 TXT「邮箱----RT」文本，包含当前登录账号）。请务必妥善保管、切勿上传公开仓库或泄露给他人。是否继续导出？',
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
    const fmtLabel = res.format === 'txt' ? 'TXT 文本' : 'JSON 备份';
    AG.showToast(`已导出 ${res.count} 个账号信息（含 RT · ${fmtLabel}）`);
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
      const refreshAllBtn = e.target.closest('[data-acc-pop-refresh-all]');
      if (refreshAllBtn) {
        e.stopPropagation();
        await AG.refreshAllAccountsQuotas(false);
        return;
      }
      const reauthPopBtn = e.target.closest('[data-acc-pop-reauth]');
      if (reauthPopBtn) {
        e.stopPropagation();
        await AG.reauthCurrentAccountInBrowser();
        return;
      }
      const verifyPopBtn = e.target.closest('[data-acc-pop-verify]');
      if (verifyPopBtn) {
        e.stopPropagation();
        await AG.verifyActiveAccountAuth();
        return;
      }
      const cancelRefreshBtn = e.target.closest('[data-acc-pop-cancel-refresh]');
      if (cancelRefreshBtn) {
        e.stopPropagation();
        await AG.cancelRefreshAllAccountsQuotas();
        return;
      }
      const exportBtn = e.target.closest('[data-acc-pop-export]');
      if (exportBtn) {
        e.stopPropagation();
        AG.closeAccountPopover();
        await AG.exportAccountsWithRt();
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
      else if (act === 'reauth-web') await AG.reauthCurrentAccountInBrowser();
      else if (act === 'verify-auth') await AG.verifyActiveAccountAuth();
      else if (act === 'refresh') {
        const curIssue = AG.state.accountsState?.current?.authIssue;
        if (curIssue) {
          await AG.verifyActiveAccountAuth();
        } else {
          await AG.refreshAccountsState(false);
          AG.showToast('已刷新当前凭证状态');
        }
      } else if (act === 'logout') await AG.logoutCurrentCliAccount(false);
      else if (act === 'goto-rt') AG.setAccountsModalTab('rt');
    });

    // Search filter
    AG.els.accSearchInput?.addEventListener('input', () => {
      AG.state.accountsSearch = AG.els.accSearchInput.value || '';
      AG.renderAccountsModal();
    });

    // List toolbar actions
    AG.els.accSortSelect?.addEventListener('change', () => {
      AG.state.accountsSort = AG.els.accSortSelect.value || 'default';
      AG.renderAccountsModal();
    });
    AG.els.btnAccRefreshAllQuota?.addEventListener('click', () => AG.refreshAllAccountsQuotas(false));
    AG.els.btnAccCancelRefresh?.addEventListener('click', () => AG.cancelRefreshAllAccountsQuotas());
    AG.els.btnAccImportCurrent?.addEventListener('click', () => AG.importCurrentCliAccount());
    AG.els.btnAccExport?.addEventListener('click', () => AG.exportAccountsWithRt());

    if (typeof AG.api?.onAccountsAuthRecovered === 'function') {
      AG.api.onAccountsAuthRecovered((payload) => {
        const msg =
          payload?.mode === 'oauth'
            ? '✅ 网页重新登录成功，凭证与额度已自动刷新'
            : '✅ 身份验证已通过，账号状态已自动刷新恢复';
        applyAuthRecoveredPayload(payload, msg);
      });
    }

    if (typeof AG.api?.onAccountsRefreshProgress === 'function') {
      AG.api.onAccountsRefreshProgress((prog) => {
        AG.state.accountsRefreshProgress = prog && prog.total ? { current: prog.current, total: prog.total } : null;
        if (Array.isArray(prog?.accounts) && AG.state.accountsState) {
          AG.state.accountsState = { ...AG.state.accountsState, accounts: prog.accounts };
        }
        AG.renderAccountCard();
        if (AG.els.accountsModal?.style.display === 'flex') AG.renderAccountsModal();
      });
    }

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
        await AG.refreshSingleAccountQuota(id, false);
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

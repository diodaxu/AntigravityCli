(function () {
  const AG = (window.AG = window.AG || {});

  AG.api = window.antigravityAPI;

  AG.STARTER_CARDS = [
    {
      title: '探索当前工作区',
      desc: '快速了解目录结构、技术栈和关键文件',
      prompt: '请帮我分析当前工作区目录的结构，列出主要项目或文件。'
    },
    {
      title: '编写与调试代码',
      desc: '定位项目潜在问题、重构关键模块或补齐测试',
      prompt: '请帮我浏览当前工作区的核心源码，找出最值得优化的 3 处代码或潜在 Bug，并给出修复建议。'
    },
    {
      title: 'Git 状态与代码审查',
      desc: '检查本地未提交改动并排查潜在问题',
      prompt: '请检查当前工作区的 git 状态和最近改动，帮我做一次代码审查。'
    },
    {
      title: '终端检查与工具能力',
      desc: '查看本机开发环境或了解可用工具',
      prompt: '检查一下我当前机器的开发环境（Node、Python、Git 等版本）并汇总。'
    }
  ];

  AG.DEFAULT_QUICK_CHIPS = [
    { label: 'Git 状态', prompt: '请汇报当前工作区的 git 状态和最近改动' },
    { label: '/plan', prompt: '/plan ' },
    { label: '/compact', prompt: '/compact' },
    { label: '总结进展', prompt: '请总结目前已完成的工作和下一步计划' },
    { label: '排查修复', prompt: '请检查项目有没有语法或测试报错并修复' }
  ];

  function loadShellHistorySafe() {
    try {
      const raw = localStorage.getItem('ag_desktop_shell_hist_v1');
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x.trim()).slice(0, 12) : [];
    } catch {
      return [];
    }
  }

  AG.saveShellHistory = function saveShellHistory(list) {
    AG.state.shellHistory = Array.isArray(list) ? list.slice(0, 12) : [];
    try {
      localStorage.setItem('ag_desktop_shell_hist_v1', JSON.stringify(AG.state.shellHistory));
    } catch {}
  };

  AG.state = {
    settings: {},
    agyPath: '',
    agyVersion: '',
    models: [],
    skills: [],
    promptTemplates: [],
    conversations: [],
    activeConv: null,
    // Concurrent background runs: Map<convId, { runId, convId, conv, msg, startedAt, renderTimer, rafId, lastPatchAt, dirty }>
    activeRuns: new Map(),
    runIdToConvId: new Map(),
    // Queued follow-up messages per conversation: Map<convId, Array<{ id, text, attachments }>>
    messageQueues: new Map(),
    unreadConvIds: new Set(),
    drafts: new Map(),
    scrollPositions: new Map(),
    attachedFiles: [],
    searchQuery: '',
    sidebarFilter: 'all', // 'all' | 'workspace' | 'running' | 'pinned'
    sidebarKbIndex: -1,
    batchMode: false,
    batchSelected: new Set(),
    promptHistory: [],
    promptHistoryIdx: -1,
    promptHistoryScratch: '',
    slashIndex: 0,
    mentionState: null,
    mdCache: new Map(),
    renderGen: 0,
    patchGen: 0,
    findState: { open: false, query: '', matches: [], current: -1 },
    // In-chat Live Sub-Agents state
    expandedChatWorkers: new Set(),
    chatWorkerSteerDrafts: new Map(),
    chatSubagentsCollapsed: false,
    // Inspector state
    inspectorOpen: false,
    inspectorTab: 'files', // 'files' | 'artifacts' | 'orchestration' | 'cli'
    filesSubTab: 'git', // 'git' | 'tree'
    filesTreeRelDir: '',
    filesTreeSearch: '',
    gitStatus: null,
    gitSelectedFiles: new Set(),
    gitSelectionInitializedRepo: '',
    gitCommitDraft: '',
    artifacts: [],
    orchestrationMode: false,
    orchestrationData: null,
    orchRenderSig: '',
    orchPollTimer: null,
    orchBoardFilter: { member: '', onlyDone: false, query: '', limit: 30 },
    openWorkerPreview: null,
    diffNavState: null,
    shellCmd: '',
    shellBusy: false,
    shellResult: null,
    shellHistory: loadShellHistorySafe(),
    cliDiagnostics: null,
    previewFilePath: '',
    previewCopyText: '',
    lightboxFilePath: '',
    modelPickerIndex: 0,
    modelPickerExpandedBase: '',
    modelPickerEffortIndex: 0,
    lastEscStopAt: 0,
    // Quota state
    quota: null,
    quotaLoading: false,
    lastQuotaFetchAt: 0,
    // Accounts & RT Login state
    accountsState: null,
    accountsLoading: false,
    accountsBusy: false,
    accountsRefreshProgress: null,
    accountsCancelling: false,
    accountsSort: 'default', // 'default' | 'gemini_5h' | 'claude_5h'
    accountsModalTab: 'list', // 'list' | 'rt' | 'batch'
    accountsSearch: '',
    editingAccountId: '',
    rtInputMasked: false,
    authConfirmOpen: false,
    // Mobile remote bridge state
    mobileStatus: null,
    mobileQrTab: 'pair',
    mobilePreferredBase: '',
    // Side Chat state
    sideChatOpen: false,
    sideChatScopeMode: 'conv', // 'conv' | 'global'
    sideChatThread: null,
    sideChatQuote: '',
    sideChatRunningScopes: new Set(),
    sideChatDrafts: new Map()
  };

  const $ = (id) => document.getElementById(id);
  AG.$ = $;

  AG.els = {
    sidebar: $('sidebar'),
    sidebarResizer: $('sidebar-resizer'),
    btnToggleSidebar: $('btn-toggle-sidebar'),
    btnWorkspace: $('btn-workspace'),
    workspaceLabel: $('workspace-label'),
    workspaceGitBranch: $('workspace-git-branch'),
    workspaceExtraCount: $('workspace-extra-count'),
    workspacePopover: $('workspace-popover'),
    wpPathInput: $('wp-path-input'),
    wpPathApply: $('wp-path-apply'),
    wpOpenExplorer: $('wp-open-explorer'),
    wpOpenTerminal: $('wp-open-terminal'),
    wpBrowseDir: $('wp-browse-dir'),
    wpAddExtraDir: $('wp-add-extra-dir'),
    wpExtraDirs: $('wp-extra-dirs'),
    wpRecentList: $('wp-recent-list'),
    btnAccounts: $('btn-accounts'),
    accountLiveDot: $('account-live-dot'),
    btnMobileRemote: $('btn-mobile-remote'),
    mobileLiveDot: $('mobile-live-dot'),
    mobileClientCount: $('mobile-client-count'),
    btnToggleInspector: $('btn-toggle-inspector'),
    btnToggleSideChat: $('btn-toggle-sidechat'),
    sideChatLiveDot: $('sidechat-live-dot'),
    btnShortcuts: $('btn-shortcuts'),
    btnTheme: $('btn-theme'),
    iconSun: $('icon-sun'),
    iconMoon: $('icon-moon'),
    btnSettings: $('btn-settings'),
    winMin: $('win-min'),
    winMax: $('win-max'),
    iconWinMax: $('icon-win-max'),
    iconWinRestore: $('icon-win-restore'),
    winClose: $('win-close'),
    btnNewChat: $('btn-new-chat'),
    searchInput: $('search-input'),
    btnClearSearch: $('btn-clear-search'),
    sidebarFilters: $('sidebar-filters'),
    btnBatchConvs: $('btn-batch-convs'),
    sidebarBatchBar: $('sidebar-batch-bar'),
    btnBatchSelectAll: $('btn-batch-select-all'),
    btnBatchDelete: $('btn-batch-delete'),
    btnBatchCancel: $('btn-batch-cancel'),
    runningCountBadge: $('running-count-badge'),
    convList: $('conv-list'),
    sidebarAccountWrap: $('sidebar-account-wrap'),
    accountPopover: $('account-popover'),
    accountCard: $('account-card'),
    accountAvatar: $('account-avatar'),
    accountCardName: $('account-card-name'),
    accountCardSub: $('account-card-sub'),
    accountCountBadge: $('account-count-badge'),
    btnQuickRtLogin: $('btn-quick-rt-login'),
    sidebarQuotaWrap: $('sidebar-quota-wrap'),
    quotaPopover: $('quota-popover'),
    quotaCard: $('quota-card'),
    quotaGroupTitle: $('quota-group-title'),
    quotaCreditsChip: $('quota-credits-chip'),
    btnRefreshQuota: $('btn-refresh-quota'),
    quotaBars: $('quota-bars'),
    cliStatus: $('cli-status'),
    cliStatusText: $('cli-status-text'),
    btnRefreshHistory: $('btn-refresh-history'),
    chatMain: $('chat-main'),
    dropOverlay: $('drop-overlay'),
    activeChatTitle: $('active-chat-title'),
    activeConvId: $('active-conv-id'),
    sessionUsage: $('session-usage'),
    btnResumeTerminal: $('btn-resume-terminal'),
    btnChatOutline: $('btn-chat-outline'),
    chatOutlinePopover: $('chat-outline-popover'),
    btnFindInChat: $('btn-find-in-chat'),
    btnExportMd: $('btn-export-md'),
    findBar: $('find-bar'),
    findInput: $('find-input'),
    findCount: $('find-count'),
    btnFindPrev: $('btn-find-prev'),
    btnFindNext: $('btn-find-next'),
    btnFindClose: $('btn-find-close'),
    messagesViewport: $('messages-viewport'),
    messagesInner: $('messages-inner'),
    btnScrollBottom: $('btn-scroll-bottom'),
    slashMenu: $('slash-menu'),
    mentionMenu: $('mention-menu'),
    queueBanner: $('queue-banner'),
    composerQuickChips: $('composer-quick-chips'),
    attachmentsBar: $('attachments-bar'),
    promptInput: $('prompt-input'),
    btnModelPicker: $('btn-model-picker'),
    modelPickerLabel: $('model-picker-label'),
    modelPickerPopover: $('model-picker-popover'),
    modelPickerSearch: $('model-picker-search'),
    modelPickerList: $('model-picker-list'),
    modelPickerEffortPopover: $('model-picker-effort-popover'),
    modeSelect: $('mode-select'),
    effortSelect: $('effort-select'),
    btnSkipPerm: $('btn-skip-perm'),
    btnSandbox: $('btn-sandbox'),
    btnOrchMode: $('btn-orch-mode'),
    orchModeBanner: $('orch-mode-banner'),
    orchLiveWorkers: $('orch-live-workers'),
    orchModeText: $('orch-mode-text'),
    orchWorkerModelSelect: $('orch-worker-model-select'),
    btnOrchPresetNh: $('btn-orch-preset-nh'),
    btnOrchOpenPanel: $('btn-orch-open-panel'),
    btnOrchExit: $('btn-orch-exit'),
    btnAttach: $('btn-attach'),
    runTimerBadge: $('run-timer-badge'),
    btnContextMeter: $('btn-context-meter'),
    ctxRingFg: $('ctx-ring-fg'),
    ctxPctText: $('ctx-pct-text'),
    contextPopover: $('context-popover'),
    btnStop: $('btn-stop'),
    btnSend: $('btn-send'),
    btnSendLabel: $('btn-send-label'),
    inspectorResizer: $('inspector-resizer'),
    inspectorPanel: $('inspector-panel'),
    inspectorTabs: $('inspector-tabs'),
    inspOrchBadge: $('insp-orch-badge'),
    btnRefreshInspector: $('btn-refresh-inspector'),
    btnCloseInspector: $('btn-close-inspector'),
    inspectorBody: $('inspector-body'),
    sideChatResizer: $('sidechat-resizer'),
    sideChatPanel: $('sidechat-panel'),
    sideChatScopePills: $('sidechat-scope-pills'),
    btnSideChatClear: $('btn-sidechat-clear'),
    btnSideChatClose: $('btn-sidechat-close'),
    sideChatAttachCtx: $('sidechat-attach-ctx'),
    sideChatModelSelect: $('sidechat-model-select'),
    sideChatQuoteBar: $('sidechat-quote-bar'),
    sideChatQuoteText: $('sidechat-quote-text'),
    btnSideChatClearQuote: $('btn-sidechat-clear-quote'),
    sideChatFeed: $('sidechat-feed'),
    sideChatInput: $('sidechat-input'),
    sideChatRunHint: $('sidechat-run-hint'),
    btnSideChatStop: $('btn-sidechat-stop'),
    btnSideChatSend: $('btn-sidechat-send'),
    settingsModal: $('settings-modal'),
    btnCloseSettings: $('btn-close-settings'),
    btnCancelSettings: $('btn-cancel-settings'),
    btnSaveSettings: $('btn-save-settings'),
    setCwd: $('set-cwd'),
    btnPickCwd: $('btn-pick-cwd'),
    recentWorkspaces: $('recent-workspaces'),
    setModel: $('set-model'),
    btnRefreshModels: $('btn-refresh-models'),
    setEffort: $('set-effort'),
    setMode: $('set-mode'),
    setSendKey: $('set-send-key'),
    setUiZoom: $('set-ui-zoom'),
    setSkipPerm: $('set-skip-perm'),
    setSandbox: $('set-sandbox'),
    setNotify: $('set-notify'),
    setMinimizeTray: $('set-minimize-tray'),
    setLaunchLogin: $('set-launch-login'),
    setShowTools: $('set-show-tools'),
    btnOpenAccountsFromSettings: $('btn-open-accounts-from-settings'),
    btnCreateDesktopShortcut: $('btn-create-desktop-shortcut'),
    setDesktopShortcutDesc: $('set-desktop-shortcut-desc'),
    btnOpenTemplates: $('btn-open-templates'),
    setAgyPath: $('set-agy-path'),
    setCliDiag: $('set-cli-diag'),
    previewModal: $('preview-modal'),
    previewTitle: $('preview-title'),
    previewSubtitle: $('preview-subtitle'),
    btnPreviewCopy: $('btn-preview-copy'),
    btnPreviewReveal: $('btn-preview-reveal'),
    btnPreviewOpen: $('btn-preview-open'),
    btnClosePreview: $('btn-close-preview'),
    previewBody: $('preview-body'),
    templatesModal: $('templates-modal'),
    btnCloseTemplates: $('btn-close-templates'),
    btnDoneTemplates: $('btn-done-templates'),
    tplList: $('tpl-list'),
    tplNewName: $('tpl-new-name'),
    tplNewDesc: $('tpl-new-desc'),
    tplNewPrompt: $('tpl-new-prompt'),
    btnAddTemplate: $('btn-add-template'),
    lightboxModal: $('lightbox-modal'),
    lightboxCaption: $('lightbox-caption'),
    lightboxImg: $('lightbox-img'),
    lightboxVideo: $('lightbox-video'),
    lightboxZoomControls: $('lightbox-zoom-controls'),
    lightboxVideoFallback: $('lightbox-video-fallback'),
    btnLightboxOpen: $('btn-lightbox-open'),
    btnLightboxFallbackOpen: $('btn-lightbox-fallback-open'),
    btnLightboxReveal: $('btn-lightbox-reveal'),
    btnCloseLightbox: $('btn-close-lightbox'),
    confirmModal: $('confirm-modal'),
    confirmTitle: $('confirm-title'),
    confirmMessage: $('confirm-message'),
    btnCloseConfirm: $('btn-close-confirm'),
    btnConfirmCancel: $('btn-confirm-cancel'),
    btnConfirmAlt: $('btn-confirm-alt'),
    btnConfirmOk: $('btn-confirm-ok'),
    shortcutsModal: $('shortcuts-modal'),
    btnCloseShortcuts: $('btn-close-shortcuts'),
    btnOkShortcuts: $('btn-ok-shortcuts'),
    mobileModal: $('mobile-modal'),
    btnCloseMobile: $('btn-close-mobile'),
    btnDoneMobile: $('btn-done-mobile'),
    mobEnabled: $('mob-enabled'),
    mobStatusBadge: $('mob-status-badge'),
    mobTunnelPill: $('mob-tunnel-pill'),
    mobTunnelDesc: $('mob-tunnel-desc'),
    btnMobTunnel: $('btn-mob-tunnel'),
    mobQrTabs: $('mob-qr-tabs'),
    mobQrBox: $('mob-qr-box'),
    mobQrCaption: $('mob-qr-caption'),
    mobAddrSelect: $('mob-addr-select'),
    mobPort: $('mob-port'),
    mobPublicUrl: $('mob-public-url'),
    mobTunnelToken: $('mob-tunnel-token'),
    mobAutoTunnel: $('mob-auto-tunnel'),
    btnMobSaveCfg: $('btn-mob-save-cfg'),
    mobPairUrl: $('mob-pair-url'),
    btnMobCopyUrl: $('btn-mob-copy-url'),
    mobTokenDisplay: $('mob-token-display'),
    btnMobCopyToken: $('btn-mob-copy-token'),
    btnMobResetToken: $('btn-mob-reset-token'),
    mobApkInfo: $('mob-apk-info'),
    btnMobRevealApk: $('btn-mob-reveal-apk'),
    mobClientsList: $('mob-clients-list'),
    cmdPaletteModal: $('cmd-palette-modal'),
    cmdPaletteInput: $('cmd-palette-input'),
    cmdPaletteList: $('cmd-palette-list'),
    cmdPaletteHint: $('cmd-palette-hint'),
    quickChipsModal: $('quick-chips-modal'),
    btnCloseQuickChips: $('btn-close-quick-chips'),
    btnDoneQuickChips: $('btn-done-quick-chips'),
    qcList: $('qc-list'),
    qcNewLabel: $('qc-new-label'),
    qcNewPrompt: $('qc-new-prompt'),
    btnAddQuickChip: $('btn-add-quick-chip'),
    btnResetQuickChips: $('btn-reset-quick-chips'),
    accountsModal: $('accounts-modal'),
    accEncBadge: $('acc-enc-badge'),
    btnCloseAccounts: $('btn-close-accounts'),
    btnDoneAccounts: $('btn-done-accounts'),
    accCurrentBanner: $('acc-current-banner'),
    accModalTabs: $('acc-modal-tabs'),
    accTabCount: $('acc-tab-count'),
    accPaneList: $('acc-pane-list'),
    accPaneRt: $('acc-pane-rt'),
    accPaneBatch: $('acc-pane-batch'),
    accSearchWrap: $('acc-search-wrap'),
    accSearchInput: $('acc-search-input'),
    accSortSelect: $('acc-sort-select'),
    btnAccRefreshAllQuota: $('btn-acc-refresh-all-quota'),
    btnAccCancelRefresh: $('btn-acc-cancel-refresh'),
    btnAccImportCurrent: $('btn-acc-import-current'),
    btnAccExport: $('btn-acc-export'),
    accList: $('acc-list'),
    accRtInput: $('acc-rt-input'),
    btnAccRtToggleMask: $('btn-acc-rt-toggle-mask'),
    accRtLabel: $('acc-rt-label'),
    accRtEmail: $('acc-rt-email'),
    accRtAuthMethod: $('acc-rt-auth-method'),
    accRtVerify: $('acc-rt-verify'),
    accRtFeedback: $('acc-rt-feedback'),
    btnAccRtSave: $('btn-acc-rt-save'),
    btnAccRtLogin: $('btn-acc-rt-login'),
    accBatchInput: $('acc-batch-input'),
    btnAccImportFile: $('btn-acc-import-file'),
    accBatchFeedback: $('acc-batch-feedback'),
    btnAccBatchImport: $('btn-acc-batch-import'),
    btnAccLaunchOauth: $('btn-acc-launch-oauth'),
    btnAccDetectOauth: $('btn-acc-detect-oauth'),
    accModalFootHint: $('acc-modal-foot-hint'),
    toastContainer: $('toast-container')
  };

  AG.isVideoPath = function isVideoPath(filePath) {
    return /\.(mp4|webm|mov|m4v|mkv|avi|ogv|flv|wmv|3gp|mpe?g)$/i.test(String(filePath || '').trim());
  };

  AG.toLocalFileUrl = function toLocalFileUrl(filePath) {
    const normalized = String(filePath || '').replace(/\\/g, '/').trim();
    if (!normalized) return '';
    const parts = normalized.split('/');
    const encoded = parts
      .map((seg, idx) => {
        if (idx === 0 && /^[a-zA-Z]:$/.test(seg)) return seg;
        return encodeURIComponent(seg);
      })
      .join('/');
    return encoded.startsWith('/') ? `file://${encoded}` : `file:///${encoded}`;
  };

  AG.uid = function uid() {
    return `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  };

  AG.escapeHtml = function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  AG.showToast = function showToast(msg, type = 'info') {
    const div = document.createElement('div');
    div.className = `toast ${type === 'error' ? 'toast-error' : ''}`;
    div.textContent = msg;
    div.title = '点击关闭提示';
    let dismissed = false;
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      div.classList.add('toast-leaving');
      setTimeout(() => div.remove(), 180);
    };
    div.addEventListener('click', dismiss);
    AG.els.toastContainer.appendChild(div);
    // Keep at most 3 toasts stacked so screen stays clean
    while (AG.els.toastContainer.children.length > 3) {
      AG.els.toastContainer.firstElementChild.remove();
    }
    setTimeout(dismiss, 2400);
  };

  AG.closeAllPopovers = function closeAllPopovers(except = '') {
    if (except !== 'workspace' && typeof AG.closeWorkspacePopover === 'function') AG.closeWorkspacePopover();
    if (except !== 'model' && typeof AG.closeModelPicker === 'function') AG.closeModelPicker();
    if (except !== 'account' && typeof AG.closeAccountPopover === 'function') AG.closeAccountPopover();
    if (except !== 'quota' && typeof AG.closeQuotaPopover === 'function') AG.closeQuotaPopover();
    if (except !== 'context' && typeof AG.closeContextPopover === 'function') AG.closeContextPopover();
    if (except !== 'outline' && typeof AG.closeChatOutline === 'function') AG.closeChatOutline();
  };

  AG.parseLocalFileLink = function parseLocalFileLink(href) {
    const raw = String(href || '').trim();
    if (!raw || !/^file:\/\//i.test(raw)) return null;
    const [urlPart, hashPart = ''] = raw.split('#');
    let filePath = '';
    try {
      filePath = decodeURIComponent(urlPart.replace(/^file:\/\//i, ''));
    } catch {
      filePath = urlPart.replace(/^file:\/\//i, '');
    }
    if (/^\/[a-zA-Z]:/.test(filePath)) filePath = filePath.slice(1);
    if (/^[a-zA-Z]:/.test(filePath)) filePath = filePath.replace(/\//g, '\\');

    let startLine = null;
    let endLine = null;
    const lineMatch = hashPart.match(/^L(\d+)(?:-L?(\d+))?$/i);
    if (lineMatch) {
      startLine = Number(lineMatch[1]);
      endLine = lineMatch[2] ? Number(lineMatch[2]) : startLine;
    }
    return { filePath, startLine, endLine };
  };

  AG.openMarkdownLink = async function openMarkdownLink(href, opts = {}) {
    const localFile = AG.parseLocalFileLink(href);
    if (localFile) {
      if (opts && opts.preview && typeof AG.openFilePreview === 'function') {
        await AG.openFilePreview(localFile.filePath, {
          startLine: localFile.startLine,
          endLine: localFile.endLine,
          fallbackShowInFolder: true
        });
        return;
      }
      const ok = await AG.api.showInFolder(localFile.filePath);
      if (!ok) AG.showToast('文件不存在或已被移动', 'error');
      return;
    }
    AG.api.openExternal(href);
  };

  AG.shortenPath = function shortenPath(p) {
    if (!p) return '未设置工作区';
    const parts = p.split(/[\\/]/).filter(Boolean);
    if (parts.length <= 2) return p;
    return `${parts[0]}\\…\\${parts.slice(-2).join('\\')}`;
  };

  AG.folderBaseName = function folderBaseName(p) {
    if (!p) return '';
    const parts = p.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || p;
  };

  AG.normalizePathKey = function normalizePathKey(p) {
    return String(p || '').replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
  };

  AG.formatTimeAgo = function formatTimeAgo(ts) {
    if (!ts) return '';
    const diff = Date.now() - ts;
    if (diff < 60_000) return '刚刚';
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  };

  AG.formatClockTime = function formatClockTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  };

  AG.formatNumber = function formatNumber(n) {
    if (!n) return '0';
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`.replace(/\.?0+M$/, 'M');
    if (n >= 1000) return `${(n / 1000).toFixed(1)}k`.replace(/\.0k$/, 'k');
    return String(n);
  };

  AG.formatFileSize = function formatFileSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  AG.getModelLabel = function getModelLabel(modelId) {
    const found = AG.state.models.find((m) => m.id === modelId);
    return found ? found.label : modelId || '默认模型';
  };

  AG.getActiveModelId = function getActiveModelId() {
    return AG.state.activeConv?.model || AG.state.settings.model || AG.state.models[0]?.id || '';
  };

  // Accurate model context window limits
  AG.getModelContextLimit = function getModelContextLimit(modelId, observedTokens = 0) {
    const id = String(modelId || '').toLowerCase();
    if (id.includes('gemini') || id.includes('orchestrator')) return 1_000_000;
    if (id.includes('claude')) {
      return observedTokens > 200_000 ? 1_000_000 : 200_000;
    }
    if (id.includes('gpt-oss')) return 128_000;
    return observedTokens > 200_000 ? 1_000_000 : 200_000;
  };

  AG.estimateDraftTokens = function estimateDraftTokens(text) {
    const s = String(text || '');
    if (!s) return 0;
    let cjk = 0;
    let other = 0;
    for (let i = 0; i < s.length; i++) {
      if (s.charCodeAt(i) > 255) cjk++;
      else other++;
    }
    return Math.ceil(cjk * 0.72 + other * 0.28);
  };

  AG.computeConversationContext = function computeConversationContext(conv) {
    const modelId = conv?.model || AG.getActiveModelId();
    let latestContext = 0;
    let compacted = false;
    let totalIn = 0;
    let totalOut = 0;
    let totalCache = 0;
    let totalThink = 0;

    if (conv && Array.isArray(conv.messages)) {
      for (const m of conv.messages) {
        if (m.role !== 'assistant') continue;
        if (m.usage) {
          totalIn += m.usage.input_tokens || 0;
          totalOut += m.usage.output_tokens || 0;
          totalCache += m.usage.cache_read_tokens || 0;
          totalThink += m.usage.thinking_tokens || 0;
        }
        if (typeof m.contextTokens === 'number' && m.contextTokens > 0) {
          latestContext = m.contextTokens;
          compacted = Boolean(m.contextCompacted);
        } else if (m.usage) {
          const est = (m.usage.cache_read_tokens || 0) > 0
            ? Math.max(m.usage.cache_read_tokens || 0, m.usage.input_tokens || 0) + (m.usage.output_tokens || 0)
            : (m.usage.input_tokens || 0) + (m.usage.output_tokens || 0);
          if (est > 0) {
            latestContext = est;
            compacted = false;
          }
        }
      }
    }

    const isActiveConv = Boolean(conv && AG.state.activeConv?.id === conv.id);
    const draftText = isActiveConv ? (AG.els.promptInput?.value || '') : '';
    const attached = isActiveConv && Array.isArray(AG.state.attachedFiles) ? AG.state.attachedFiles : [];
    const attachmentCount = attached.length;
    let attachmentTokens = 0;
    for (const item of attached) {
      if (item?.isImage) {
        attachmentTokens += 1200;
      } else if (item?.isVideo || AG.isVideoPath(item?.name || item?.path)) {
        attachmentTokens += 4000;
      } else {
        const bytes = Number(item?.size) || 0;
        attachmentTokens += bytes > 0 ? Math.max(400, Math.min(4000, Math.ceil(bytes / 4))) : 600;
      }
    }
    const seedTokens = (!conv?.conversationId && conv?.forkContextSeed)
      ? AG.estimateDraftTokens(conv.forkContextSeed)
      : 0;
    const draftTokens = AG.estimateDraftTokens(draftText);
    const usedTokens = latestContext + seedTokens + draftTokens + attachmentTokens;
    const limit = AG.getModelContextLimit(modelId, usedTokens);
    const ratio = limit > 0 ? Math.min(1, usedTokens / limit) : 0;
    const pct = ratio * 100;
    const cacheTotal = totalIn + totalCache;
    const cacheHitRate = cacheTotal > 0 ? Math.round((totalCache / cacheTotal) * 100) : 0;

    return {
      modelId,
      latestContext,
      compacted,
      seedTokens,
      draftTokens,
      attachmentCount,
      attachmentTokens,
      usedTokens,
      limit,
      ratio,
      pct,
      totalIn,
      totalOut,
      totalCache,
      totalThink,
      cacheHitRate
    };
  };

  AG.formatResetCountdown = function formatResetCountdown(isoStr) {
    if (!isoStr) return '';
    const ts = Date.parse(isoStr);
    if (!ts || ts < 946684800000) return ''; // ignore 1970 epoch placeholder
    const diffMs = ts - Date.now();
    if (diffMs <= 0) return '即将重置';
    const mins = Math.ceil(diffMs / 60_000);
    if (mins < 60) return `${mins}分钟后重置`;
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hours < 24) return remMins > 0 ? `${hours}小时${remMins}分后重置` : `${hours}小时后重置`;
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return remHours > 0 ? `${days}天${remHours}小时后重置` : `${days}天后重置`;
  };

  AG.ensureMessageBlocks = function ensureMessageBlocks(msg) {
    if (!msg || msg.role !== 'assistant') return [];
    if (Array.isArray(msg.blocks) && msg.blocks.length > 0) {
      return msg.blocks;
    }
    const blocks = [];
    if (Array.isArray(msg.tools) && msg.tools.length > 0) {
      for (const t of msg.tools) {
        blocks.push({ type: 'tool', stepIndex: t.stepIndex, tool: t });
      }
    }
    if (msg.text) {
      blocks.push({ type: 'text', stepIndex: 'legacy-text', text: msg.text });
    }
    msg.blocks = blocks;
    return blocks;
  };

  AG.getAssistantPlainMarkdown = function getAssistantPlainMarkdown(msg) {
    if (!msg) return '';
    const blocks = AG.ensureMessageBlocks(msg);
    const textParts = blocks.filter((b) => b.type === 'text' && b.text).map((b) => b.text.trim());
    if (textParts.length > 0) return textParts.join('\n\n');
    return msg.text || '';
  };

  AG.exportConversationToMarkdown = function exportConversationToMarkdown(conv) {
    if (!conv) return '';
    const lines = [];
    lines.push(`# ${conv.title || 'Antigravity 对话'}`);
    lines.push('');
    lines.push(`- 导出时间：${new Date().toLocaleString()}`);
    if (conv.conversationId) lines.push(`- 会话 ID：\`${conv.conversationId}\``);
    if (conv.cwd) lines.push(`- 工作区：\`${conv.cwd}\``);
    if (conv.model) lines.push(`- 模型：${AG.getModelLabel(conv.model)}`);
    lines.push('');
    lines.push('---');
    lines.push('');

    for (const msg of conv.messages || []) {
      if (msg.role === 'user') {
        lines.push('## 用户');
        lines.push('');
        lines.push(msg.text || '');
        lines.push('');
      } else {
        lines.push(`## Antigravity${msg.model ? ` (${AG.getModelLabel(msg.model)})` : ''}`);
        lines.push('');
        const blocks = AG.ensureMessageBlocks(msg);
        for (const b of blocks) {
          if (b.type === 'thinking' && b.text) {
            lines.push('<details><summary>思考过程</summary>');
            lines.push('');
            lines.push(b.text);
            lines.push('');
            lines.push('</details>');
            lines.push('');
          } else if (b.type === 'tool' && b.tool) {
            const t = b.tool;
            lines.push(`> **工具调用**: \`${t.name || 'tool'}\`${t.duration ? ` (${t.duration.toFixed(1)}s)` : ''}`);
            lines.push('');
          } else if (b.type === 'text' && b.text) {
            lines.push(b.text);
            lines.push('');
          }
        }
        if (msg.error) {
          lines.push(`> **错误**: ${msg.error}`);
          lines.push('');
        }
      }
      lines.push('---');
      lines.push('');
    }
    return lines.join('\n');
  };
})();

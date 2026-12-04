const { contextBridge, ipcRenderer, webUtils, webFrame } = require('electron');

contextBridge.exposeInMainWorld('antigravityAPI', {
  setZoomFactor: (factor) => {
    const clamped = Math.max(0.8, Math.min(1.4, Number(factor) || 1));
    webFrame.setZoomFactor(clamped);
    return clamped;
  },
  getZoomFactor: () => {
    try {
      return webFrame.getZoomFactor();
    } catch {
      return 1;
    }
  },
  getFilePath: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return file?.path || '';
    }
  },

  // Window controls
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  maximizeWindow: () => ipcRenderer.invoke('window:maximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  onWindowStateChange: (cb) => {
    const listener = (_e, data) => cb(data);
    ipcRenderer.on('window:state', listener);
    return () => ipcRenderer.removeListener('window:state', listener);
  },

  // App state, settings, templates & diagnostics
  getInitialData: () => ipcRenderer.invoke('app:init'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  refreshModels: () => ipcRenderer.invoke('models:list'),
  onModelsUpdated: (cb) => {
    const listener = (_e, data) => cb(data);
    ipcRenderer.on('models:updated', listener);
    return () => ipcRenderer.removeListener('models:updated', listener);
  },
  listSkills: (cwd) => ipcRenderer.invoke('skills:list', cwd),
  listTemplates: () => ipcRenderer.invoke('templates:list'),
  saveTemplates: (templates) => ipcRenderer.invoke('templates:save', templates),
  getCliDiagnostics: (cwd) => ipcRenderer.invoke('cli:diagnostics', cwd),
  getQuotaStatus: (opts) => ipcRenderer.invoke('quota:get', opts),

  // Account Switching & RT Login
  getAccountsState: () => ipcRenderer.invoke('accounts:get-state'),
  importCurrentAccount: (opts) => ipcRenderer.invoke('accounts:import-current', opts),
  addAccountsFromRt: (opts) => ipcRenderer.invoke('accounts:add-rt', opts),
  loginWithRt: (opts) => ipcRenderer.invoke('accounts:login-rt', opts),
  switchAccount: (accountId, opts) =>
    ipcRenderer.invoke('accounts:switch', typeof accountId === 'object' && accountId !== null ? accountId : { accountId, ...(opts || {}) }),
  updateAccountMeta: (accountId, patch) => ipcRenderer.invoke('accounts:update', { accountId, patch }),
  deleteAccount: (accountId) => ipcRenderer.invoke('accounts:delete', accountId),
  logoutCurrentAccount: (opts) => ipcRenderer.invoke('accounts:logout', opts),
  refreshAccountQuota: (accountId, opts) =>
    ipcRenderer.invoke('accounts:refresh-one-quota', typeof accountId === 'object' && accountId !== null ? accountId : { accountId, ...(opts || {}) }),
  refreshAllAccountQuotas: (opts) => ipcRenderer.invoke('accounts:refresh-all-quotas', opts),
  cancelRefreshAllAccountQuotas: () => ipcRenderer.invoke('accounts:cancel-refresh-all'),
  onAccountsRefreshProgress: (cb) => {
    const listener = (_e, data) => cb(data);
    ipcRenderer.on('accounts:refresh-progress', listener);
    return () => ipcRenderer.removeListener('accounts:refresh-progress', listener);
  },
  copyAccountRt: (accountId) => ipcRenderer.invoke('accounts:copy-rt', accountId),
  exportAccountsBackup: () => ipcRenderer.invoke('accounts:export'),
  importAccountsFile: () => ipcRenderer.invoke('accounts:import-file'),
  launchOAuthLogin: (opts) => ipcRenderer.invoke('accounts:launch-oauth', opts),
  reauthInBrowser: (opts) => ipcRenderer.invoke('accounts:reauth-web', opts),
  verifyActiveAuth: () => ipcRenderer.invoke('accounts:verify-auth'),
  onAccountsAuthRecovered: (cb) => {
    const listener = (_e, data) => cb(data);
    ipcRenderer.on('accounts:auth-recovered', listener);
    return () => ipcRenderer.removeListener('accounts:auth-recovered', listener);
  },

  // Workbench Inspector (Git, Artifacts, Orchestration, File Preview)
  getGitStatus: (cwd) => ipcRenderer.invoke('git:status', cwd),
  getGitDiff: (cwd, file) => ipcRenderer.invoke('git:diff', { cwd, file }),
  gitPull: (cwd) => ipcRenderer.invoke('git:pull', cwd),
  gitCommit: (cwd, message, files) => ipcRenderer.invoke('git:commit', { cwd, message, files }),
  generateGitCommitMessage: (cwd, files, model, runId) =>
    ipcRenderer.invoke('git:generate-commit-msg', { cwd, files, model, runId }),
  cancelGitCommitMessage: (runId) => ipcRenderer.invoke('git:cancel-commit-msg', runId),
  gitDiscardFile: (cwd, file) => ipcRenderer.invoke('git:discard', { cwd, file }),
  listArtifacts: (conversationId) => ipcRenderer.invoke('artifacts:list', conversationId),
  getOrchestrationState: (payload) => ipcRenderer.invoke('orchestration:state', payload),
  getWorkerTranscript: (workerConvId) => ipcRenderer.invoke('orchestration:worker', workerConvId),
  steerOrchestration: (payload) => ipcRenderer.invoke('orchestration:steer', payload),
  previewFile: (filePath, opts) =>
    ipcRenderer.invoke('file:preview', opts && typeof opts === 'object' ? { filePath, ...opts } : filePath),

  // Workspace helpers
  validateDir: (dirPath) => ipcRenderer.invoke('workspace:validate-dir', dirPath),
  searchWorkspaceFiles: (cwd, query) => ipcRenderer.invoke('workspace:search-files', { cwd, query }),
  listWorkspaceDir: (cwd, relDir = '', limit = 200) => ipcRenderer.invoke('workspace:listDir', { cwd, relDir, limit }),
  execShell: (command, cwd, timeoutMs) =>
    ipcRenderer.invoke('shell:exec', typeof command === 'object' && command !== null ? command : { command, cwd, timeoutMs }),
  openInExplorer: (dirPath) => ipcRenderer.invoke('workspace:open-in-explorer', dirPath),
  openInTerminal: (dirPath) => ipcRenderer.invoke('workspace:open-in-terminal', dirPath),
  resumeInTerminal: (cwd, conversationId) => ipcRenderer.invoke('workspace:resume-in-terminal', { cwd, conversationId }),

  // Conversations & history
  listConversations: () => ipcRenderer.invoke('conversations:list'),
  searchConversations: (query) => ipcRenderer.invoke('conversations:search', query),
  getConversation: (id) => ipcRenderer.invoke('conversations:get', id),
  saveConversation: (conv) => ipcRenderer.invoke('conversations:save', conv),
  upsertConversationTail: (payload) => ipcRenderer.invoke('conversations:upsert-tail', payload),
  updateConversationMeta: (id, patch) => ipcRenderer.invoke('conversations:update-meta', { id, patch }),
  deleteConversation: (id) => ipcRenderer.invoke('conversations:delete', id),
  batchDeleteConversations: (ids) => ipcRenderer.invoke('conversations:batch-delete', ids),
  pushPromptHistory: (text) => ipcRenderer.invoke('history:push-prompt', text),
  exportConversationMd: (title, content) => ipcRenderer.invoke('conversation:export-md', { title, content }),

  // Chat streaming
  sendMessage: (payload) => ipcRenderer.invoke('chat:send', payload),
  stopRun: (runId) => ipcRenderer.invoke('chat:stop', runId),
  onChatEvent: (cb) => {
    const listener = (_e, data) => cb(data);
    ipcRenderer.on('chat:event', listener);
    return () => ipcRenderer.removeListener('chat:event', listener);
  },

  // Side Chat (isolated right-side companion chat)
  getSideChat: (scopeId = 'global') => ipcRenderer.invoke('sidechat:get', scopeId),
  sendSideChat: (payload) => ipcRenderer.invoke('sidechat:send', payload),
  stopSideChat: (scopeId = 'global') => ipcRenderer.invoke('sidechat:stop', scopeId),
  clearSideChat: (scopeId = 'global') => ipcRenderer.invoke('sidechat:clear', scopeId),
  onSideChatEvent: (cb) => {
    const listener = (_e, data) => cb(data);
    ipcRenderer.on('sidechat:event', listener);
    return () => ipcRenderer.removeListener('sidechat:event', listener);
  },

  // Clipboard & Dialogs & OS integration
  savePastedImage: (dataUrl, ext) => ipcRenderer.invoke('clipboard:save-image', { dataUrl, ext }),
  pickDirectory: (defaultPath) => ipcRenderer.invoke('dialog:pick-dir', defaultPath),
  pickFiles: (defaultPath) => ipcRenderer.invoke('dialog:pick-files', defaultPath),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  showInFolder: (filePath) => ipcRenderer.invoke('shell:show-in-folder', filePath),
  openFile: (filePath) => ipcRenderer.invoke('shell:open-file', filePath),
  createDesktopShortcut: () => ipcRenderer.invoke('app:create-desktop-shortcut'),
  getDesktopShortcutStatus: () => ipcRenderer.invoke('app:get-desktop-shortcut-status'),
  getStorageStats: (opts) => ipcRenderer.invoke('storage:get-stats', opts || {}),
  cleanupOrphanAttachments: (opts) => ipcRenderer.invoke('storage:cleanup-orphans', opts || {}),
  notify: (title, body, convId) => ipcRenderer.invoke('app:notify', { title, body, convId }),
  onNotificationClick: (cb) => {
    const listener = (_e, data) => cb(data);
    ipcRenderer.on('notify:click', listener);
    return () => ipcRenderer.removeListener('notify:click', listener);
  },

  // Mobile Remote Bridge
  getMobileStatus: (preferredBaseUrl) => ipcRenderer.invoke('mobile:status', preferredBaseUrl),
  updateMobileConfig: (cfg) => ipcRenderer.invoke('mobile:update-config', cfg),
  resetMobileToken: (preferredBaseUrl) => ipcRenderer.invoke('mobile:reset-token', preferredBaseUrl),
  startMobileTunnel: () => ipcRenderer.invoke('mobile:tunnel-start'),
  stopMobileTunnel: () => ipcRenderer.invoke('mobile:tunnel-stop'),
  kickMobileClient: (clientId) => ipcRenderer.invoke('mobile:kick-client', clientId),
  clearMobileBlockedIps: () => ipcRenderer.invoke('mobile:clear-blocked-ips'),
  onMobileEvent: (cb) => {
    const listener = (_e, data) => cb(data);
    ipcRenderer.on('mobile:event', listener);
    return () => ipcRenderer.removeListener('mobile:event', listener);
  },

  // Markdown rendering (local offline marked + highlight.js + GFM Alerts + XSS sanitized)
  renderMarkdown: (text) => ipcRenderer.invoke('markdown:render', text),
  renderMarkdownBatch: (texts) => ipcRenderer.invoke('markdown:render-batch', texts)
});

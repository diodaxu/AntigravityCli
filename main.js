const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage, Notification, Tray, Menu, clipboard, powerMonitor, safeStorage, net } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { marked } = require('marked');
const hljs = require('highlight.js');
const {
  DEFAULT_MODELS,
  findAgyBinary,
  getAgyVersion,
  fetchQuotaStatus,
  getCliDiagnostics,
  listModels,
  discoverSkills,
  getWorkspaceRuleAndSkillPreviewRoots,
  getGitStatus,
  getGitDiff,
  getGitDiffSummaryForFiles,
  generateGitCommitMessage,
  cancelGitCommitMessage,
  gitPull,
  gitCommitAll,
  gitDiscardFile,
  listConversationArtifacts,
  readFilePreview,
  runQuickShell,
  searchWorkspaceFiles,
  listWorkspaceDirectory,
  searchConversationsFullText,
  searchConversationsFullTextAsync,
  invalidateSearchIndex,
  scanCliConversations,
  loadCliTranscript,
  getBrainDir,
  getOrchestrationState,
  getWorkerTranscript,
  steerOrchestration,
  AgyRunner
} = require('./agy-bridge');
const { StorageManager } = require('./storage');
const { MobileBridgeServer } = require('./mobile-bridge');
const { SideChatManager } = require('./side-chat');
const { AccountManager, isAuthFailureText } = require('./account-manager');

let mainWindow = null;
let tray = null;
let isQuitting = false;
let authRecoveryWatcher = null;
let quitConfirmed = false;
let trayHintShown = false;
const runner = new AgyRunner();
const storage = new StorageManager();
let accountManager = null;
let mobileBridge = null;
let sideChatManager = null;
let cachedModels = null;
let cachedAgyVersion = '';
let metadataRefreshInFlight = null;
let activeDesktopConvId = '';

// Prevent duplicate desktop windows from accumulating and fighting over port 3789 / mobile IPC
const allowMultiInstance = process.env.AG_ALLOW_MULTI_INSTANCE === '1';
const gotSingleInstanceLock = allowMultiInstance ? true : app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else if (!allowMultiInstance) {
  app.on('second-instance', () => {
    if (app.isReady()) {
      showAndFocusMainWindow();
    } else if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHref(href) {
  const raw = String(href || '').trim();
  if (!raw) return '#';
  if (/^(https?:|mailto:|file:|#)/i.test(raw)) return raw;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) return raw;
  return '#';
}

const ALERT_META = {
  NOTE: { cls: 'note', title: '说明', icon: 'ℹ' },
  TIP: { cls: 'tip', title: '提示', icon: '💡' },
  IMPORTANT: { cls: 'important', title: '重要', icon: '✦' },
  WARNING: { cls: 'warning', title: '注意', icon: '⚠' },
  CAUTION: { cls: 'caution', title: '警告', icon: '⛔' }
};

// Configure marked with highlight.js, GFM Alerts, scrollable tables, and strict HTML sanitization
const defaultRenderer = new marked.Renderer();
const renderer = new marked.Renderer();

renderer.html = function ({ text }) {
  return escapeHtml(text || '');
};

renderer.blockquote = function (token) {
  const body = this.parser.parse(token.tokens || []);
  const alertMatch = body.match(/^\s*<p>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:<br\s*\/?>|\s*)([\s\S]*)/i);
  if (alertMatch) {
    const kind = alertMatch[1].toUpperCase();
    const meta = ALERT_META[kind] || ALERT_META.NOTE;
    const cleanedBody = `<p>${alertMatch[2]}`.replace(/^<p>\s*<\/p>/, '');
    return `<div class="md-alert md-alert-${meta.cls}">
      <div class="md-alert-title"><span class="md-alert-icon">${meta.icon}</span><span>${meta.title}</span></div>
      <div class="md-alert-body">${cleanedBody}</div>
    </div>`;
  }
  return `<blockquote>${body}</blockquote>\n`;
};

renderer.table = function (token) {
  const html = defaultRenderer.table.call(this, token);
  return `<div class="table-wrap">${html}</div>`;
};

renderer.code = function ({ text, lang }) {
  const rawCode = String(text || '');
  const normLang = String(lang || '').trim().toLowerCase();
  const lineCount = rawCode.split(/\r?\n/).length;
  const encoded = Buffer.from(rawCode, 'utf8').toString('base64');

  if (normLang === 'mermaid' && rawCode.trim()) {
    return `<div class="code-block mermaid-block" data-mermaid-b64="${encoded}" data-mermaid-state="pending">
      <div class="code-header mermaid-header">
        <div class="code-header-left">
          <span class="code-lang mermaid-lang">Mermaid 图表</span>
          <span class="code-lines">${lineCount} 行</span>
          <span class="mermaid-status"></span>
        </div>
        <div class="code-header-actions">
          <button type="button" class="code-action-btn mermaid-toggle-btn" data-mermaid-toggle="1" title="切换图表 / 源码视图">源码</button>
          <button type="button" class="code-action-btn mermaid-zoom-btn" data-mermaid-zoom="1" title="全屏放大查看（支持滚轮缩放与拖拽）">放大</button>
          <button type="button" class="code-action-btn copy-code-btn" data-code-b64="${encoded}" title="复制 Mermaid 源码">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            <span>复制</span>
          </button>
        </div>
      </div>
      <div class="mermaid-canvas" style="display:none"></div>
      <pre class="mermaid-source"><code class="hljs language-mermaid">${escapeHtml(rawCode)}</code></pre>
    </div>`;
  }

  const language = lang && hljs.getLanguage(lang) ? lang : null;
  let highlighted;
  try {
    // Only syntax-highlight explicitly tagged blocks of reasonable size; never run highlightAuto()
    // across all ~190 grammars synchronously on the Electron main process (can stall 300ms+ per block).
    highlighted =
      language && rawCode.length <= 24000
        ? hljs.highlight(rawCode, { language, ignoreIllegals: true }).value
        : escapeHtml(rawCode);
  } catch {
    highlighted = escapeHtml(rawCode);
  }
  const displayLang = escapeHtml(lang || 'text');
  const isLongCode = lineCount > 35;
  const collapseHeadBtn = isLongCode
    ? `<button type="button" class="code-action-btn collapse-code-btn" data-toggle-code-collapse="1" title="展开或收起长代码块">展开</button>`
    : '';
  const collapseFootBar = isLongCode
    ? `<div class="code-collapse-bar" data-toggle-code-collapse="1"><button type="button" class="code-expand-pill">展开全部 ${lineCount} 行 ↓</button></div>`
    : '';
  return `<div class="code-block${isLongCode ? ' is-collapsible is-collapsed' : ''}" data-line-count="${lineCount}">
    <div class="code-header">
      <div class="code-header-left">
        <span class="code-lang">${displayLang}</span>
        <span class="code-lines">${lineCount} 行</span>
      </div>
      <div class="code-header-actions">
        ${collapseHeadBtn}
        <button class="code-action-btn wrap-code-btn" title="切换自动换行">换行</button>
        <button class="code-action-btn copy-code-btn" data-code-b64="${encoded}" title="复制代码">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
          <span>复制</span>
        </button>
      </div>
    </div>
    <pre><code class="hljs ${language ? `language-${escapeHtml(language)}` : ''}">${highlighted}</code></pre>
    ${collapseFootBar}
  </div>`;
};

renderer.link = function ({ href, title, tokens }) {
  const text = this.parser.parseInline(tokens);
  const cleanHref = sanitizeHref(href);
  const safeHref = escapeHtml(cleanHref);
  const effectiveTitle = title || (/^file:\/\//i.test(cleanHref) ? '点击在文件夹中定位 · Alt+点击应用内快速预览' : '');
  const titleAttr = effectiveTitle ? ` title="${escapeHtml(effectiveTitle)}"` : '';
  return `<a href="${safeHref}"${titleAttr} class="md-link" target="_blank" rel="noopener noreferrer">${text}</a>`;
};

function toSafeImageFileUrl(absPath) {
  const norm = String(absPath || '').replace(/\\/g, '/').trim();
  if (!norm) return '';
  const encoded = norm
    .split('/')
    .map((seg, idx) => (idx === 0 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
    .join('/');
  return encoded.startsWith('/') ? `file://${encoded}` : `file:///${encoded}`;
}

renderer.image = function ({ href, title, text }) {
  const raw = String(href || '').trim();
  if (!raw) return '';
  let src = '';
  let localPath = '';
  if (/^[a-zA-Z]:[\\/]/.test(raw)) {
    localPath = raw;
    src = toSafeImageFileUrl(raw);
  } else if (/^file:\/\//i.test(raw)) {
    src = raw;
    localPath = normalizeFileUrlToPath(raw);
  } else if (raw.startsWith('/')) {
    localPath = raw;
    src = toSafeImageFileUrl(raw);
  } else if (/^(https?:\/\/|data:image\/|blob:)/i.test(raw)) {
    src = raw;
  } else {
    return escapeHtml(text || raw);
  }
  const caption = String(title || text || (localPath ? path.basename(localPath) : '图片')).trim();
  const safeSrc = escapeHtml(src);
  const safeLocal = escapeHtml(localPath);
  const safeCap = escapeHtml(caption);
  return `<figure class="md-image-card">
    <div class="md-image-wrap" data-lightbox-src="${safeSrc}" data-lightbox-path="${safeLocal}" data-lightbox-name="${safeCap}" title="点击放大预览（支持滚轮缩放与拖拽）">
      <img src="${safeSrc}" alt="${safeCap}" loading="lazy" />
    </div>
    <figcaption class="md-image-cap">
      <span class="md-image-cap-text" title="${safeLocal || safeCap}">${safeCap}</span>
      ${localPath ? `<button type="button" class="md-image-loc-btn" data-reveal-path="${safeLocal}" title="在资源管理器中定位">定位</button>` : ''}
    </figcaption>
  </figure>`;
};

marked.setOptions({
  renderer,
  gfm: true,
  breaks: true
});

// Restrict GFM strikethrough to double tilde (~~text~~) only so single tildes used as ranges
// (e.g. `12~15 ... 12~15`, `1~8`) stay literal instead of turning intervening text into <del>.
const DOUBLE_TILDE_DEL_RE = /^~~(?=[^\s~])((?:\\.|[^\\])*?(?:\\.|[^\s~\\]))~~(?=[^~]|$)/;
marked.use({
  tokenizer: {
    del(src) {
      const cap = DOUBLE_TILDE_DEL_RE.exec(src);
      if (cap) {
        return {
          type: 'del',
          raw: cap[0],
          text: cap[1],
          tokens: this.lexer.inlineTokens(cap[1])
        };
      }
      // Return undefined (NOT false) so marked does not fall back to the default single-tilde del rule
      return undefined;
    }
  }
});

function buildConversationList() {
  const merged = new Map();
  const hidden = storage.getHiddenCliIds();
  const sideCliIds = storage.getSideChatCliIds();
  if (sideChatManager?.liveRuns) {
    for (const ctx of sideChatManager.liveRuns.values()) {
      const scid = ctx?.thread?.sideCliConvId;
      if (scid) sideCliIds.add(scid);
    }
  }
  const liveLocalToCli = new Map();
  if (mobileBridge?.liveRuns) {
    for (const ctx of mobileBridge.liveRuns.values()) {
      const localId = ctx?.convId || ctx?.conv?.id;
      const cliId = ctx?.conv?.conversationId;
      if (localId && cliId && localId !== cliId) {
        liveLocalToCli.set(localId, cliId);
      }
    }
  }
  const settings = storage.getSettings();

  const cliConvs = scanCliConversations(80, '', { excludeIds: sideCliIds });
  for (const c of cliConvs) {
    if (hidden.has(c.id) || sideCliIds.has(c.id)) continue;
    merged.set(c.id, c);
  }

  for (const [id, meta] of Object.entries(storage.getAllConversationMeta())) {
    const effectiveCliId = meta.conversationId || liveLocalToCli.get(id) || null;
    if (sideCliIds.has(id) || (effectiveCliId && sideCliIds.has(effectiveCliId))) continue;
    const existing = merged.get(id) || (effectiveCliId ? merged.get(effectiveCliId) : null);
    if (existing && effectiveCliId && effectiveCliId !== id) {
      merged.delete(effectiveCliId);
    }
    merged.set(id, {
      id,
      conversationId: effectiveCliId || (existing ? existing.conversationId : null),
      title: meta.title || (existing ? existing.title : '新对话'),
      source: meta.source || 'desktop',
      model: meta.model || (existing ? existing.model : settings.model),
      cwd: meta.cwd || (existing ? existing.cwd : '') || settings.cwd,
      addDirs: Array.isArray(meta.addDirs) ? meta.addDirs : [],
      pinned: Boolean(meta.pinned),
      updatedAt: Math.max(meta.updatedAt || 0, existing ? existing.updatedAt : 0) || Date.now(),
      createdAt: meta.createdAt || (existing ? existing.createdAt : Date.now()),
      messageCount: Math.max(meta.messageCount || 0, existing ? existing.messageCount : 0)
    });
  }

  const list = Array.from(merged.values());
  list.sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
  return list;
}

function normalizeFileUrlToPath(url) {
  let raw = decodeURIComponent(url.replace(/^file:\/\//i, '').replace(/#.*$/, ''));
  if (process.platform === 'win32') {
    if (/^\/[a-zA-Z]:/.test(raw)) raw = raw.slice(1);
    raw = raw.replace(/\//g, '\\');
  }
  return raw;
}

function openTerminalInDir(dirPath, agyResumeId = null, customAgyPath = '') {
  const target = dirPath && fs.existsSync(dirPath) ? dirPath : os.homedir();
  const agyBin = findAgyBinary(customAgyPath);
  const resumeSafeId = agyResumeId && /^[0-9a-f-]+$/i.test(agyResumeId) ? agyResumeId : null;

  if (process.platform === 'win32') {
    const psCmd = resumeSafeId
      ? `Set-Location -LiteralPath '${target.replace(/'/g, "''")}'; & '${agyBin.replace(/'/g, "''")}' -r ${resumeSafeId}`
      : `Set-Location -LiteralPath '${target.replace(/'/g, "''")}'`;

    const wtArgs = resumeSafeId
      ? ['-d', target, 'powershell.exe', '-NoExit', '-Command', psCmd]
      : ['-d', target];

    const wt = spawn('wt.exe', wtArgs, { detached: true, stdio: 'ignore', windowsHide: false });
    wt.on('error', () => {
      spawn('cmd.exe', ['/c', 'start', '""', 'powershell.exe', '-NoExit', '-Command', psCmd], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      }).unref();
    });
    wt.unref();
  } else if (process.platform === 'darwin') {
    spawn('open', ['-a', 'Terminal', target], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('x-terminal-emulator', ['--working-directory', target], { detached: true, stdio: 'ignore' }).unref();
  }
}

function openTerminalForAgyLogin(customAgyPath = '') {
  const agyBin = findAgyBinary(customAgyPath);
  const cwd = os.homedir();
  if (process.platform === 'win32') {
    const psCmd = `Write-Host '请在弹出的浏览器中完成 Google 账号登录，登录成功后可关闭此窗口并回到 Antigravity Desktop 点击「检测并导入」。' -ForegroundColor Cyan; & '${agyBin.replace(/'/g, "''")}'`;
    const wt = spawn('wt.exe', ['-d', cwd, 'powershell.exe', '-NoExit', '-Command', psCmd], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false
    });
    wt.on('error', () => {
      spawn('cmd.exe', ['/c', 'start', '""', 'powershell.exe', '-NoExit', '-Command', psCmd], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      }).unref();
    });
    wt.unref();
  } else if (process.platform === 'darwin') {
    const cmd = `'${agyBin.replace(/'/g, "'\\''")}'`;
    spawn('osascript', ['-e', `tell application "Terminal" to do script "${cmd.replace(/"/g, '\\"')}"`], {
      detached: true,
      stdio: 'ignore'
    }).unref();
  } else {
    spawn('x-terminal-emulator', ['-e', agyBin], { detached: true, stdio: 'ignore' }).unref();
  }
}

function getAccountManager() {
  if (accountManager) return accountManager;
  accountManager = new AccountManager({
    dataDir: storage.dataDir,
    crypto: {
      isAvailable: () => {
        try {
          return app.isReady() && safeStorage.isEncryptionAvailable();
        } catch {
          return false;
        }
      },
      encrypt: (str) => safeStorage.encryptString(String(str || '')).toString('base64'),
      decrypt: (b64) => safeStorage.decryptString(Buffer.from(String(b64 || ''), 'base64'))
    },
    fetchImpl: (...args) => (typeof net?.fetch === 'function' ? net.fetch(...args) : fetch(...args)),
    fetchQuota: (customPath) => fetchQuotaStatus(customPath),
    getCustomAgyPath: () => storage.getSettings().customAgyPath,
    getRunningCount: () => runner?.activeProcesses?.size || 0
  });
  return accountManager;
}

function getRunningTasksCount() {
  let count = runner?.activeProcesses?.size || 0;
  if (sideChatManager?.runner && sideChatManager.runner !== runner) {
    count += sideChatManager.runner.activeProcesses?.size || 0;
  }
  return count;
}

function confirmQuitWithActiveRuns() {
  if (quitConfirmed || allowMultiInstance || process.env.AG_FORCE_QUIT === '1') return true;
  const activeCount = getRunningTasksCount();
  if (activeCount <= 0) return true;
  try {
    const parentWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    if (parentWin && !parentWin.isVisible()) {
      parentWin.show();
      parentWin.focus();
    }
    const choice = dialog.showMessageBoxSync(parentWin, {
      type: 'warning',
      title: '有任务正在运行',
      message: `当前有 ${activeCount} 个对话任务正在运行`,
      detail: '现在退出将立即中止正在生成的回复。确定要彻底退出 Antigravity 吗？',
      buttons: ['继续运行（取消退出）', '中止任务并退出'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    });
    if (choice === 1) {
      quitConfirmed = true;
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

function showAndFocusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow(false);
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function refreshTrayMenu() {
  if (!tray) return;
  const st = mobileBridge ? mobileBridge.getStatus() : null;
  const bridgeLabel = st?.running
    ? `手机桥接：运行中 (:${st.port} · ${st.clientCount || 0} 台在线)`
    : '手机桥接：未启动';
  const tunnelRunning = st?.tunnel?.state === 'running';
  const tunnelReconnecting = st?.tunnel?.state === 'reconnecting';
  const menu = Menu.buildFromTemplate([
    { label: '显示 Antigravity 窗口', click: () => showAndFocusMainWindow() },
    { type: 'separator' },
    { label: bridgeLabel, enabled: false },
    {
      label: '复制手机配对链接',
      enabled: Boolean(st?.pairUrl),
      click: () => {
        if (st?.pairUrl) clipboard.writeText(st.pairUrl);
      }
    },
    {
      label: tunnelRunning ? '关闭公网隧道' : tunnelReconnecting ? '停止公网隧道重连' : '开启公网隧道',
      enabled: Boolean(mobileBridge),
      click: () => {
        if (!mobileBridge) return;
        if (tunnelRunning || tunnelReconnecting) mobileBridge.stopTunnel(true, true);
        else mobileBridge.startTunnel().catch(() => {});
      }
    },
    { type: 'separator' },
    {
      label: '彻底退出 Antigravity',
      click: () => {
        if (!confirmQuitWithActiveRuns()) return;
        isQuitting = true;
        app.quit();
      }
    }
  ]);
  tray.setToolTip(st?.running ? `Antigravity Desktop (手机桥接 :${st.port})` : 'Antigravity Desktop');
  tray.setContextMenu(menu);
}

function ensureSystemTray() {
  if (tray || process.env.AG_NO_TRAY === '1') return;
  try {
    const iconPath = path.join(__dirname, 'assets', 'icon.png');
    let icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
    if (!icon.isEmpty()) icon = icon.resize({ width: 20, height: 20 });
    tray = new Tray(icon);
    tray.on('click', () => showAndFocusMainWindow());
    tray.on('double-click', () => showAndFocusMainWindow());
    refreshTrayMenu();
  } catch {
    tray = null;
  }
}

function createWindow(startHidden = false) {
  const bounds = storage.getWindowBounds();
  const settings = storage.getSettings();
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  const winIcon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined;

  mainWindow = new BrowserWindow({
    width: Math.max(960, bounds.width || 1320),
    height: Math.max(640, bounds.height || 860),
    minWidth: 840,
    minHeight: 580,
    show: !startHidden,
    frame: false,
    backgroundColor: settings.theme === 'light' ? '#f8fafc' : '#0b0e14',
    title: 'Antigravity Desktop',
    icon: winIcon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  if (!startHidden) {
    // Win32 ignores nCmdShow on a process's first ShowWindow call if parent passed SW_HIDE in STARTUPINFO;
    // confirming visibility on ready-to-show guarantees the window pops up regardless of how Electron was spawned.
    const ensureVisible = () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    };
    mainWindow.once('ready-to-show', ensureVisible);
  }

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:state', { maximized: true });
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:state', { maximized: false });
  });
  mainWindow.on('focus', () => {
    if (authRecoveryWatcher) {
      runAuthRecoveryCheck('focus').catch(() => {});
    }
  });

  mainWindow.on('resize', () => {
    if (!mainWindow || mainWindow.isMaximized() || mainWindow.isMinimized()) return;
    const b = mainWindow.getBounds();
    storage.setWindowBounds({ width: b.width, height: b.height });
  });

  mainWindow.on('close', (e) => {
    const curSettings = storage.getSettings();
    if (!isQuitting && !allowMultiInstance && tray && curSettings.minimizeToTray !== false) {
      e.preventDefault();
      mainWindow.hide();
      if (!trayHintShown && Notification.isSupported()) {
        trayHintShown = true;
        try {
          new Notification({
            title: 'Antigravity 已最小化到托盘',
            body: '手机远程桥接服务保持运行中，右键托盘图标可彻底退出。'
          }).show();
        } catch {}
      }
      return;
    }
    if (!confirmQuitWithActiveRuns()) {
      e.preventDefault();
      isQuitting = false;
      return;
    }
  });

  mainWindow.on('closed', () => {
    runner.stopAll();
    mainWindow = null;
  });
}

// Window controls
ipcMain.handle('window:minimize', () => mainWindow?.minimize());
ipcMain.handle('window:maximize', () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
    return false;
  }
  mainWindow.maximize();
  return true;
});
ipcMain.handle('window:close', () => mainWindow?.close());
ipcMain.handle('window:is-maximized', () => Boolean(mainWindow?.isMaximized()));

function getDesktopAllowedPreviewRoots(convId = '') {
  const settings = storage.getSettings();
  const home = os.homedir();
  const cfgDir = path.join(home, '.gemini', 'config');
  const roots = [
    settings.cwd,
    storage.imagesDir,
    storage.uploadsDir,
    path.join(home, '.gemini', 'antigravity-cli', 'brain'),
    path.join(home, '.gemini', 'antigravity-cli', 'skills'),
    path.join(home, '.agents', 'skills'),
    path.join(cfgDir, 'GEMINI.md'),
    path.join(cfgDir, 'AGENTS.md'),
    path.join(cfgDir, 'rules'),
    path.join(cfgDir, 'skills')
  ];
  // Allow previewing plugin SKILL.md files only (never plugin auth.json credentials)
  try {
    const pluginsDir = path.join(cfgDir, 'plugins');
    if (fs.existsSync(pluginsDir)) {
      for (const ent of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
        if (ent.isDirectory()) {
          roots.push(path.join(pluginsDir, ent.name, 'skills'));
        }
      }
    }
  } catch {}
  const addWorkspaceRuleAndSkillAncestors = (dir) => {
    if (!dir) return;
    roots.push(...getWorkspaceRuleAndSkillPreviewRoots(dir));
  };
  addWorkspaceRuleAndSkillAncestors(settings.cwd);
  const addConv = (c) => {
    if (!c || typeof c !== 'object') return;
    if (c.cwd) {
      roots.push(c.cwd);
      addWorkspaceRuleAndSkillAncestors(c.cwd);
    }
    if (Array.isArray(c.addDirs)) {
      for (const d of c.addDirs) roots.push(d);
    }
  };
  const targetIds = [convId, activeDesktopConvId].filter((x, i, a) => x && a.indexOf(x) === i);
  for (const cid of targetIds) {
    const live = mobileBridge?._findLiveRun(cid);
    if (live?.conv) {
      addConv(live.conv);
    } else {
      const meta = storage.getConversationMeta(cid);
      if (meta) addConv(meta);
      else {
        try {
          const saved = storage.loadConversationFile(cid);
          if (saved) addConv(saved);
        } catch {}
      }
    }
  }
  if (mobileBridge?.liveRuns) {
    for (const ctx of mobileBridge.liveRuns.values()) {
      addConv(ctx.conv);
    }
  }
  return roots.filter((r) => typeof r === 'string' && r.trim());
}

function getDesktopDenyPreviewRoots() {
  return [
    storage.stateFile,
    storage.convsDir,
    path.join(storage.dataDir, 'accounts.json'),
    path.join(os.homedir(), '.ssh'),
    path.join(os.homedir(), '.gnupg'),
    path.join(os.homedir(), '.aws'),
    path.join(os.homedir(), '.kube')
  ];
}

function refreshCliMetadataAsync(customAgyPath) {
  if (metadataRefreshInFlight) return metadataRefreshInFlight;
  metadataRefreshInFlight = (async () => {
    try {
      const authCheck = await getAccountManager().ensureActiveAuthReady().catch(() => ({ ok: true }));
      const canQueryModels = Boolean(authCheck && authCheck.ok);
      const [freshModels, freshVersion] = await Promise.all([
        canQueryModels ? listModels(customAgyPath).catch(() => null) : Promise.resolve(null),
        getAgyVersion(customAgyPath).catch(() => '')
      ]);
      let changed = false;
      if (Array.isArray(freshModels) && freshModels.length > 0) {
        const prevKey = JSON.stringify(cachedModels || DEFAULT_MODELS);
        const nextKey = JSON.stringify(freshModels);
        if (!cachedModels || prevKey !== nextKey) {
          changed = true;
        }
        cachedModels = freshModels;
        if (mobileBridge) {
          mobileBridge._cachedModels = freshModels;
        }
      }
      if (freshVersion && freshVersion !== cachedAgyVersion) {
        cachedAgyVersion = freshVersion;
        if (mobileBridge && !mobileBridge._cachedVersion) {
          mobileBridge._cachedVersion = freshVersion;
        }
        changed = true;
      }
      if (changed && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('models:updated', {
          models: cachedModels || DEFAULT_MODELS.map((m) => ({ ...m })),
          agyVersion: cachedAgyVersion || ''
        });
      }
    } finally {
      metadataRefreshInFlight = null;
    }
  })();
  return metadataRefreshInFlight;
}

// App initialization & settings (non-blocking: returns cached/fallback models immediately)
ipcMain.handle('app:init', () => {
  const settings = storage.getSettings();
  const agyPath = findAgyBinary(settings.customAgyPath);
  const models =
    (Array.isArray(cachedModels) && cachedModels.length > 0 && cachedModels) ||
    (Array.isArray(mobileBridge?._cachedModels) && mobileBridge._cachedModels.length > 0 && mobileBridge._cachedModels) ||
    DEFAULT_MODELS.map((m) => ({ ...m }));
  const agyVersion = cachedAgyVersion || mobileBridge?._cachedVersion || '';
  const conversations = buildConversationList();
  const promptTemplates = storage.getPromptTemplates();
  const skills = discoverSkills(settings.cwd, promptTemplates);

  // Trigger non-blocking background refresh; pushes models:updated when CLI returns
  refreshCliMetadataAsync(settings.customAgyPath).catch(() => {});

  return {
    settings,
    agyPath,
    agyVersion,
    models,
    skills,
    promptTemplates,
    conversations,
    promptHistory: storage.getPromptHistory(),
    homeDir: os.homedir(),
    isMaximized: Boolean(mainWindow?.isMaximized()),
    mobileBridge: mobileBridge
      ? {
          running: mobileBridge.running,
          enabled: settings.remoteEnabled !== false,
          clientCount: mobileBridge.wsClients.size
        }
      : { running: false, enabled: false, clientCount: 0 }
  };
});

ipcMain.handle('settings:save', (_e, newSettings) => {
  const next = storage.updateSettings(newSettings || {});
  if (newSettings && Object.prototype.hasOwnProperty.call(newSettings, 'launchAtLogin')) {
    try {
      app.setLoginItemSettings({
        openAtLogin: Boolean(next.launchAtLogin),
        path: process.execPath,
        args: [app.getAppPath(), '--hidden']
      });
    } catch {}
  }
  if (mobileBridge && mobileBridge.running) {
    const { remoteToken, remoteTunnelToken, ...safeSettings } = next;
    mobileBridge.broadcastWs({ event: 'settings:updated', settings: safeSettings });
  }
  refreshTrayMenu();
  return next;
});

ipcMain.handle('models:list', async () => {
  const settings = storage.getSettings();
  const authCheck = await getAccountManager().ensureActiveAuthReady().catch(() => ({ ok: true }));
  if (authCheck && !authCheck.ok && authCheck.authRequired) {
    return cachedModels || DEFAULT_MODELS;
  }
  const models = await listModels(settings.customAgyPath);
  if (Array.isArray(models) && models.length > 0) {
    cachedModels = models;
    if (mobileBridge) mobileBridge._cachedModels = models;
  }
  return models;
});

ipcMain.handle('skills:list', (_e, cwd) => {
  return discoverSkills(cwd || storage.getSettings().cwd, storage.getPromptTemplates());
});

ipcMain.handle('templates:list', () => {
  return storage.getPromptTemplates();
});

ipcMain.handle('templates:save', (_e, templates) => {
  const saved = storage.savePromptTemplates(templates);
  if (mobileBridge && mobileBridge.running) {
    mobileBridge.broadcastWs({ event: 'templates:updated', templates: saved });
  }
  return saved;
});

ipcMain.handle('cli:diagnostics', async (_e, cwd) => {
  const settings = storage.getSettings();
  return await getCliDiagnostics(settings.customAgyPath, cwd || settings.cwd);
});

ipcMain.handle('quota:get', async (_e, opts) => {
  const forceKeyring = Boolean(opts && opts.force);
  const res = await getAccountManager().refreshActiveQuota({
    forceKeyring,
    allowCliFallback: true
  });
  return res;
});

function broadcastAccountsStateToMobile(state, quota = null) {
  if (!mobileBridge || !mobileBridge.running) return;
  if (state && state.ok) {
    mobileBridge.broadcastWs({ event: 'accounts:updated', state });
  }
  if (quota && quota.ok) {
    mobileBridge._cachedQuota = quota;
    mobileBridge.broadcastWs({ event: 'quota:updated', quota });
  }
}

function stopAuthRecoveryWatcher() {
  if (!authRecoveryWatcher) return;
  if (authRecoveryWatcher.timer) {
    clearInterval(authRecoveryWatcher.timer);
  }
  authRecoveryWatcher = null;
}

function notifyAuthRecovered({ state = null, quota = null, mode = 'validation' } = {}) {
  stopAuthRecoveryWatcher();
  refreshCliMetadataAsync(storage.getSettings().customAgyPath).catch(() => {});
  broadcastAccountsStateToMobile(state, quota);
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('accounts:auth-recovered', {
        ok: true,
        mode,
        state,
        quota
      });
    }
  } catch {}
}

async function runAuthRecoveryCheck(trigger = 'poll') {
  const watcher = authRecoveryWatcher;
  if (!watcher || watcher.inFlight) return { ok: false, skipped: true };
  if (Date.now() > watcher.expiresAt) {
    stopAuthRecoveryWatcher();
    return { ok: false, expired: true };
  }
  if (trigger !== 'manual' && Date.now() - watcher.lastProbeAt < 1800) {
    return { ok: false, debounced: true };
  }
  watcher.inFlight = true;
  watcher.lastProbeAt = Date.now();
  try {
    const am = getAccountManager();
    if (watcher.mode === 'oauth') {
      const cred = await am.readActiveCredential();
      const curKey = am._credKey(cred);
      if (!curKey || (watcher.baselineCredKey && curKey === watcher.baselineCredKey)) {
        return { ok: false, pending: true };
      }
      const probeRes = await am.probeActiveAuthRecovery({ forceKeyring: false, syncVault: true });
      if (probeRes.ok) {
        notifyAuthRecovered({ state: probeRes.state, quota: probeRes.quota, mode: 'oauth' });
        return { ok: true, recovered: true, state: probeRes.state, quota: probeRes.quota };
      }
      return probeRes;
    }

    const probeRes = await am.probeActiveAuthRecovery({ forceKeyring: true, syncVault: true });
    if (probeRes.ok) {
      notifyAuthRecovered({ state: probeRes.state, quota: probeRes.quota, mode: 'validation' });
      return { ok: true, recovered: true, state: probeRes.state, quota: probeRes.quota };
    }
    return probeRes;
  } catch {
    return { ok: false };
  } finally {
    if (authRecoveryWatcher === watcher) {
      watcher.inFlight = false;
    }
  }
}

function startAuthRecoveryWatcher({ mode = 'validation', baselineCredKey = '', durationMs = 180_000 } = {}) {
  stopAuthRecoveryWatcher();
  const watcher = {
    mode,
    baselineCredKey,
    expiresAt: Date.now() + durationMs,
    inFlight: false,
    lastProbeAt: Date.now(),
    timer: null
  };
  watcher.timer = setInterval(() => {
    runAuthRecoveryCheck('poll').catch(() => {});
  }, 4000);
  if (typeof watcher.timer.unref === 'function') watcher.timer.unref();
  authRecoveryWatcher = watcher;
}

// Account switching & Refresh Token (RT) login IPC
ipcMain.handle('accounts:get-state', async () => {
  return await getAccountManager().getState();
});

ipcMain.handle('accounts:import-current', async (_e, opts) => {
  const res = await getAccountManager().importCurrentAccount(opts || {});
  if (res?.ok) stopAuthRecoveryWatcher();
  if (res?.state) broadcastAccountsStateToMobile(res.state);
  return res;
});

ipcMain.handle('accounts:add-rt', async (_e, opts) => {
  const res = await getAccountManager().addAccountsFromInput(opts || {});
  if (res?.state) broadcastAccountsStateToMobile(res.state);
  return res;
});

ipcMain.handle('accounts:login-rt', async (_e, opts) => {
  const res = await getAccountManager().loginWithRefreshToken(opts || {});
  if (res && res.ok) {
    stopAuthRecoveryWatcher();
    refreshCliMetadataAsync(storage.getSettings().customAgyPath).catch(() => {});
  }
  if (res?.state) broadcastAccountsStateToMobile(res.state, res.quota || null);
  return res;
});

ipcMain.handle('accounts:switch', async (_e, payload) => {
  const p = payload && typeof payload === 'object' ? payload : { accountId: payload };
  const res = await getAccountManager().switchAccount(p.accountId, {
    verify: p.verify !== false,
    rollbackOnFail: p.rollbackOnFail !== false,
    force: Boolean(p.force)
  });
  if (res && res.ok) {
    stopAuthRecoveryWatcher();
    refreshCliMetadataAsync(storage.getSettings().customAgyPath).catch(() => {});
  }
  if (res?.state) broadcastAccountsStateToMobile(res.state, res.quota || null);
  return res;
});

ipcMain.handle('accounts:update', async (_e, { accountId, patch }) => {
  const res = await getAccountManager().updateAccountMeta(accountId, patch || {});
  if (res?.state) broadcastAccountsStateToMobile(res.state);
  return res;
});

ipcMain.handle('accounts:delete', async (_e, accountId) => {
  const res = await getAccountManager().deleteAccount(accountId);
  if (res?.state) broadcastAccountsStateToMobile(res.state);
  return res;
});

ipcMain.handle('accounts:logout', async (_e, opts) => {
  stopAuthRecoveryWatcher();
  const res = await getAccountManager().logoutCurrent(opts || {});
  if (res?.state) broadcastAccountsStateToMobile(res.state);
  return res;
});

ipcMain.handle('accounts:refresh-one-quota', async (_e, payload) => {
  const p = payload && typeof payload === 'object' ? payload : { accountId: payload };
  const res = await getAccountManager().refreshAccountQuota(p.accountId, {
    force: Boolean(p.force)
  });
  if (res?.state) {
    broadcastAccountsStateToMobile(res.state, res.activeQuota || null);
  }
  return res;
});

ipcMain.handle('accounts:refresh-all-quotas', async (_e, opts) => {
  const p = opts && typeof opts === 'object' ? opts : {};
  const res = await getAccountManager().refreshAllQuotas({
    force: Boolean(p.force),
    onProgress: (prog) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('accounts:refresh-progress', prog);
      }
      if (mobileBridge && mobileBridge.running) {
        mobileBridge.broadcastWs({ event: 'accounts:refresh-progress', ...prog });
      }
    }
  });
  if (res?.state) {
    broadcastAccountsStateToMobile(res.state, res.activeQuota || null);
  }
  return res;
});

ipcMain.handle('accounts:cancel-refresh-all', () => {
  return getAccountManager().cancelRefreshAllQuotas();
});

ipcMain.handle('accounts:copy-rt', (_e, accountId) => {
  const rt = getAccountManager().getRawRefreshToken(accountId);
  if (!rt) return { ok: false, error: '该账号未保存 Refresh Token' };
  clipboard.writeText(rt);
  return { ok: true };
});

ipcMain.handle('accounts:export', async () => {
  const am = getAccountManager();
  const payload = await am.buildExportData();
  if (!payload.accounts.length) {
    return { ok: false, error: '当前没有可导出的账号（请先登录或添加账号）' };
  }
  const dateTag = new Date().toISOString().slice(0, 10);
  const res = await dialog.showSaveDialog(mainWindow, {
    title: '导出账号信息备份（含明文 RT，请妥善保管）',
    defaultPath: path.join(app.getPath('desktop'), `antigravity-accounts-${dateTag}.json`),
    filters: [
      { name: 'JSON 完整备份 (含账号信息与 RT)', extensions: ['json'] },
      { name: '纯文本列表 (备注|邮箱----RT)', extensions: ['txt'] }
    ]
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  const isTxt = res.filePath.toLowerCase().endsWith('.txt');
  const content = isTxt ? am.formatExportAsText(payload) : JSON.stringify(payload, null, 2);
  fs.writeFileSync(res.filePath, content, { encoding: 'utf8', mode: 0o600 });
  return { ok: true, filePath: res.filePath, count: payload.accounts.length, format: isTxt ? 'txt' : 'json' };
});

ipcMain.handle('accounts:import-file', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '选择账号 RT 备份或文本文件',
    defaultPath: app.getPath('desktop'),
    properties: ['openFile'],
    filters: [
      { name: '账号文件 (*.json, *.txt)', extensions: ['json', 'txt'] },
      { name: '所有文件', extensions: ['*'] }
    ]
  });
  if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
  const filePath = res.filePaths[0];
  let content = '';
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    return { ok: false, error: `读取文件失败：${err.message}` };
  }
  const impRes = await getAccountManager().addAccountsFromInput({ input: content });
  if (impRes?.state) broadcastAccountsStateToMobile(impRes.state);
  return impRes;
});

ipcMain.handle('accounts:launch-oauth', async (_e, opts) => {
  const p = opts && typeof opts === 'object' ? opts : {};
  const am = getAccountManager();
  const prevCred = await am.readActiveCredential();
  const baselineCredKey = am._credKey(prevCred);
  const logoutRes = await am.logoutCurrent({
    force: Boolean(p.force),
    autoBackup: true,
    autoBackupNew: true
  });
  if (!logoutRes.ok) return logoutRes;
  if (logoutRes.state) broadcastAccountsStateToMobile(logoutRes.state);
  openTerminalForAgyLogin(storage.getSettings().customAgyPath);
  startAuthRecoveryWatcher({ mode: 'oauth', baselineCredKey });
  return {
    ok: true,
    autoBackedUp: Boolean(logoutRes.autoBackedUp),
    state: logoutRes.state
  };
});

// Dedicated "Web Re-login / Verify" flow:
// - For Google VALIDATION_REQUIRED: opens the exact verification URL directly in browser and auto-watches server recovery.
// - For OAuth expiration / logged-out: launches official browser login and auto-watches Keyring recovery.
ipcMain.handle('accounts:reauth-web', async (_e, opts) => {
  const p = opts && typeof opts === 'object' ? opts : {};
  const am = getAccountManager();
  const forceOauth = Boolean(p.forceOauth);
  const failure = am.getAuthFailure();

  if (!forceOauth) {
    let targetUrl = String(p.validationUrl || failure?.validationUrl || '').trim();
    const isLikelyValidation =
      Boolean(targetUrl) ||
      p.reason === 'validation_required' ||
      failure?.reason === 'validation_required';
    const urlTooOld = Boolean(failure?.at && Date.now() - failure.at > 120_000);

    // Refresh a fresh validation URL (and detect if the user already verified in browser!)
    if (!targetUrl || urlTooOld || isLikelyValidation) {
      const probe = await am.probeActiveAuthRecovery({ forceKeyring: true, syncVault: true }).catch(() => null);
      if (probe && probe.ok) {
        notifyAuthRecovered({ state: probe.state, quota: probe.quota, mode: 'validation' });
        return {
          ok: true,
          mode: 'validation',
          alreadyRecovered: true,
          state: probe.state,
          quota: probe.quota
        };
      }
      if (probe?.validationUrl) {
        targetUrl = probe.validationUrl;
      }
    }

    if (targetUrl && /^https:\/\/accounts\.google\.com\//i.test(targetUrl)) {
      await shell.openExternal(targetUrl);
      startAuthRecoveryWatcher({ mode: 'validation' });
      const state = await am.getState({ syncActive: false }).catch(() => null);
      return {
        ok: true,
        mode: 'validation',
        openedUrl: targetUrl,
        state
      };
    }
  }

  // OAuth re-login path: backup & clear expired credential, open browser OAuth login, and auto-watch Keyring update
  const prevCred = await am.readActiveCredential();
  const baselineCredKey = am._credKey(prevCred);
  const logoutRes = await am.logoutCurrent({
    force: Boolean(p.force),
    autoBackup: true,
    autoBackupNew: true
  });
  if (!logoutRes.ok) return logoutRes;
  if (logoutRes.state) broadcastAccountsStateToMobile(logoutRes.state);
  openTerminalForAgyLogin(storage.getSettings().customAgyPath);
  startAuthRecoveryWatcher({ mode: 'oauth', baselineCredKey });
  return {
    ok: true,
    mode: 'oauth',
    autoBackedUp: Boolean(logoutRes.autoBackedUp),
    state: logoutRes.state
  };
});

ipcMain.handle('accounts:verify-auth', async () => {
  const am = getAccountManager();
  const probe = await am.probeActiveAuthRecovery({ forceKeyring: true, syncVault: true });
  if (probe.ok) {
    notifyAuthRecovered({ state: probe.state, quota: probe.quota, mode: 'validation' });
    return {
      ok: true,
      recovered: true,
      state: probe.state,
      quota: probe.quota
    };
  }
  if (probe.state) broadcastAccountsStateToMobile(probe.state);
  return {
    ok: false,
    authRequired: Boolean(probe.authRequired),
    reason: probe.reason || '',
    validationUrl: probe.validationUrl || '',
    error: probe.error || '身份验证尚未通过，请在网页完成验证后再试',
    state: probe.state || null
  };
});

// Git & Artifacts & File Preview for Workbench Inspector
ipcMain.handle('git:status', async (_e, cwd) => {
  return await getGitStatus(cwd || storage.getSettings().cwd);
});

ipcMain.handle('git:diff', async (_e, { cwd, file }) => {
  return await getGitDiff(cwd || storage.getSettings().cwd, file);
});

ipcMain.handle('git:pull', async (_e, cwd) => {
  return await gitPull(cwd || storage.getSettings().cwd);
});

ipcMain.handle('git:commit', async (_e, { cwd, message, files }) => {
  return await gitCommitAll(cwd || storage.getSettings().cwd, message, files);
});

ipcMain.handle('git:generate-commit-msg', async (_e, { cwd, files, model, runId } = {}) => {
  return await generateGitCommitMessage({
    runner,
    storage,
    accountManager,
    cwd,
    files,
    model,
    runId
  });
});

ipcMain.handle('git:cancel-commit-msg', (_e, runId) => {
  return { ok: cancelGitCommitMessage(runner, runId) };
});

ipcMain.handle('git:discard', async (_e, { cwd, file }) => {
  return await gitDiscardFile(cwd || storage.getSettings().cwd, file);
});

ipcMain.handle('artifacts:list', (_e, conversationId) => {
  return listConversationArtifacts(conversationId);
});

ipcMain.handle('orchestration:state', (_e, payload) => {
  const { conversationId, messages, isRunning } = payload || {};
  if (conversationId) activeDesktopConvId = conversationId;
  const state = getOrchestrationState(conversationId || '', Array.isArray(messages) ? messages : []);
  if (isRunning && state && Array.isArray(state.members)) {
    const coord = state.members.find((m) => m.role === 'coordinator');
    if (coord && coord.status === 'waiting') {
      coord.status = 'working';
      state.summary.working += 1;
      state.summary.waiting = Math.max(0, state.summary.waiting - 1);
    }
  }
  if (state?.active && state.swarmId && mobileBridge) {
    mobileBridge._watchSwarmDir(conversationId || state.swarmId, state.swarmId);
  }
  return state;
});

ipcMain.handle('orchestration:worker', (_e, workerConvId) => {
  return getWorkerTranscript(workerConvId);
});

ipcMain.handle('orchestration:steer', (_e, payload) => {
  const p = payload && typeof payload === 'object' ? payload : {};
  const targetConvId = String(p.convId || p.conversationId || activeDesktopConvId || '').trim();
  const live = mobileBridge ? mobileBridge._findLiveRun(targetConvId) : null;
  const conv = live?.conv || (targetConvId ? getConversationFull(targetConvId) : null);
  const cliConvId = String(p.conversationId || conv?.conversationId || targetConvId || '').trim();
  const action = String(p.action || 'post').trim().toLowerCase();
  const target = String(p.target || p.member || '').trim();
  const message = String(p.message || p.prompt || p.text || '').trim();
  const workerConvId = String(p.workerConvId || '').trim();

  let stoppedRun = false;
  if (action === 'stop') {
    const workerLive = workerConvId && mobileBridge ? mobileBridge._findLiveRun(workerConvId) : null;
    if (workerLive) {
      stoppedRun = runner.stopRun(workerLive.runId);
    } else if ((!target || target.replace(/^@+/, '').toLowerCase() === 'coordinator') && live) {
      stoppedRun = runner.stopRun(live.runId);
    }
  }

  const steerRes = steerOrchestration({
    conversationId: cliConvId,
    action,
    target,
    message
  });
  if (!steerRes.ok && !stoppedRun) {
    return steerRes;
  }

  const orchestration = getOrchestrationState(cliConvId, conv?.messages || []);
  if (live && orchestration && Array.isArray(orchestration.members)) {
    const coord = orchestration.members.find((m) => m.role === 'coordinator');
    if (coord && coord.status === 'waiting') {
      coord.status = 'working';
      orchestration.summary.working += 1;
      orchestration.summary.waiting = Math.max(0, orchestration.summary.waiting - 1);
    }
  }
  if (mobileBridge) {
    if (orchestration?.active && orchestration.swarmId) {
      mobileBridge._watchSwarmDir(targetConvId || orchestration.swarmId, orchestration.swarmId);
    }
    mobileBridge.broadcastWs({
      event: 'orchestration:updated',
      convId: targetConvId,
      swarmId: orchestration?.swarmId || steerRes.swarmId || '',
      orchestration
    });
  }
  return {
    ok: true,
    action,
    target: steerRes.target || target.replace(/^@+/, ''),
    seq: steerRes.seq || 0,
    text: steerRes.text || '',
    stoppedRun,
    orchestration
  };
});

const EXT_TO_HLJS_LANG = {
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript',
  '.ts': 'typescript', '.tsx': 'typescript',
  '.py': 'python', '.go': 'go', '.rs': 'rust', '.java': 'java', '.cs': 'csharp',
  '.cpp': 'cpp', '.cc': 'cpp', '.c': 'c', '.h': 'cpp', '.hpp': 'cpp',
  '.json': 'json', '.yaml': 'yaml', '.yml': 'yaml', '.toml': 'ini', '.ini': 'ini',
  '.html': 'xml', '.htm': 'xml', '.xml': 'xml', '.svg': 'xml',
  '.css': 'css', '.scss': 'scss', '.less': 'less',
  '.sh': 'bash', '.bash': 'bash', '.ps1': 'powershell', '.bat': 'dos', '.cmd': 'dos',
  '.sql': 'sql', '.md': 'markdown'
};

function highlightCodeLines(content, ext) {
  const lang = EXT_TO_HLJS_LANG[String(ext || '').toLowerCase()] || null;
  const lines = String(content || '').split(/\r?\n/);
  // Highlight per line safely (fast, guarantees line-aligned spans for line-number gutter & range highlight)
  return lines.map((line) => {
    if (!line) return '';
    try {
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(line, { language: lang, ignoreIllegals: true }).value;
      }
    } catch {}
    return escapeHtml(line);
  });
}

ipcMain.handle('file:preview', (_e, payload) => {
  const filePath = typeof payload === 'string' ? payload : (payload?.filePath || payload?.path || '');
  const convId = typeof payload === 'object' && payload ? (payload.convId || '') : '';
  const res = readFilePreview(filePath, {
    allowedRoots: getDesktopAllowedPreviewRoots(convId),
    denyRoots: getDesktopDenyPreviewRoots()
  });
  if (res && res.ok && !res.isImage && !res.isMarkdown && typeof res.content === 'string') {
    res.highlightedLines = highlightCodeLines(res.content, res.ext);
  }
  return res;
});

// Workspace helpers
ipcMain.handle('workspace:validate-dir', (_e, dirPath) => {
  if (!dirPath || typeof dirPath !== 'string') return { ok: false };
  const resolved = path.resolve(dirPath.trim());
  try {
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
      return { ok: true, path: resolved };
    }
  } catch {}
  return { ok: false };
});

ipcMain.handle('workspace:search-files', (_e, { cwd, query }) => {
  return searchWorkspaceFiles(cwd || storage.getSettings().cwd, query || '', 30);
});

ipcMain.handle('workspace:listDir', (_e, payload) => {
  const opts = payload && typeof payload === 'object' ? payload : { relDir: payload };
  const targetCwd = opts.cwd || storage.getSettings().cwd;
  const relDir = opts.relDir ?? opts.dir ?? '';
  const limit = Math.max(1, Math.min(500, Number(opts.limit) || 200));
  return listWorkspaceDirectory(targetCwd, relDir, limit);
});

ipcMain.handle('shell:exec', async (_e, payload) => {
  const opts = payload && typeof payload === 'object' ? payload : { command: payload };
  const settings = storage.getSettings();
  const targetCwd = opts.cwd && fs.existsSync(opts.cwd) ? path.resolve(opts.cwd) : (settings.cwd && fs.existsSync(settings.cwd) ? settings.cwd : os.homedir());
  return await runQuickShell({
    command: opts.command,
    cwd: targetCwd,
    timeoutMs: opts.timeoutMs
  });
});

ipcMain.handle('workspace:open-in-explorer', async (_e, dirPath) => {
  const target = dirPath && fs.existsSync(dirPath) ? dirPath : storage.getSettings().cwd;
  if (target && fs.existsSync(target)) {
    await shell.openPath(target);
    return true;
  }
  return false;
});

ipcMain.handle('workspace:open-in-terminal', (_e, dirPath) => {
  openTerminalInDir(dirPath || storage.getSettings().cwd);
  return true;
});

ipcMain.handle('workspace:resume-in-terminal', (_e, { cwd, conversationId }) => {
  const settings = storage.getSettings();
  openTerminalInDir(cwd || settings.cwd, conversationId, settings.customAgyPath);
  return true;
});

// Conversations (with bounded mtime/size-validated LRU cache & CLI tail recovery)
const convFullCache = new Map();
const MAX_CONV_FULL_CACHE = 8;

function setConvFullCache(id, entry) {
  if (convFullCache.has(id)) convFullCache.delete(id);
  convFullCache.set(id, entry);
  while (convFullCache.size > MAX_CONV_FULL_CACHE) {
    const oldest = convFullCache.keys().next().value;
    convFullCache.delete(oldest);
  }
}

function invalidateConvFullCache(id) {
  if (!id) return;
  convFullCache.delete(id);
  invalidateSearchIndex(id);
  for (const [k, v] of convFullCache.entries()) {
    if (v?.conv?.conversationId === id) {
      convFullCache.delete(k);
      invalidateSearchIndex(k);
    }
  }
}

function isStaleEmptyStreamingTail(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return false;
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'assistant' || !last.streaming) return false;
  const hasText = typeof last.text === 'string' && last.text.trim().length > 0;
  const hasBlocks = Array.isArray(last.blocks) && last.blocks.length > 0;
  return !hasText && !hasBlocks;
}

function clearStaleStreamingFlags(conv, isLiveRun) {
  if (!conv || !Array.isArray(conv.messages) || isLiveRun) return conv;
  let dirty = false;
  for (const m of conv.messages) {
    if (m && m.streaming) {
      dirty = true;
      break;
    }
  }
  if (!dirty) return conv;
  return {
    ...conv,
    messages: conv.messages.map((m) => (m && m.streaming ? { ...m, streaming: false, statusText: '' } : m))
  };
}

function stripDuplicateToolsForIpc(conv) {
  if (!conv || !Array.isArray(conv.messages) || conv.messages.length === 0) return conv;
  const messages = conv.messages.map((m) => {
    if (m && m.role === 'assistant' && Array.isArray(m.blocks) && m.blocks.length > 0 && Array.isArray(m.tools)) {
      const { tools, _stepUsage, _stderr, ...rest } = m;
      return rest;
    }
    return m;
  });
  return { ...conv, messages };
}

function getConversationFull(id) {
  const settings = storage.getSettings();
  const meta = storage.getConversationMeta(id);
  const savedStat = typeof storage.getConversationFileStat === 'function' ? storage.getConversationFileStat(id) : null;
  const hintConvId = meta?.conversationId || id;
  const hintHasCliId = Boolean(hintConvId && /^[0-9a-f-]{20,}$/i.test(hintConvId));
  let tpStat = null;
  if (hintHasCliId) {
    try {
      const tp = path.join(getBrainDir(), hintConvId, '.system_generated', 'logs', 'transcript.jsonl');
      const st = fs.statSync(tp);
      tpStat = { mtimeMs: st.mtimeMs, size: st.size };
    } catch {}
  }

  const isLiveRun = Boolean(mobileBridge?._findLiveRun(id) || (hintConvId && mobileBridge?._findLiveRun(hintConvId)));
  const metaSig = meta
    ? `${meta.conversationId || ''}|${meta.title || ''}|${meta.pinned ? 1 : 0}|${meta.model || ''}|${meta.cwd || ''}|${meta.orchestrationMode ? 1 : 0}|${meta.updatedAt || 0}|${(meta.addDirs || []).join(',')}`
    : '';
  const cacheKeySig = `${savedStat?.mtimeMs || 0}:${savedStat?.size || 0}|${tpStat?.mtimeMs || 0}:${tpStat?.size || 0}|${metaSig}|${isLiveRun ? 1 : 0}`;

  const cached = convFullCache.get(id);
  if (cached && cached.sig === cacheKeySig) {
    setConvFullCache(id, cached);
    return cached.conv;
  }

  const saved = storage.loadConversationFile(id);
  const convId = saved?.conversationId || meta?.conversationId || id;
  const hasCliId = Boolean(convId && /^[0-9a-f-]{20,}$/i.test(convId));

  if (
    saved &&
    !saved.conversationId &&
    Array.isArray(saved.messages) &&
    saved.messages.length === 0 &&
    (saved.forkContextSeed || saved.handoffFrom)
  ) {
    const result = {
      ...saved,
      ...(meta || {}),
      id,
      conversationId: null,
      messages: []
    };
    setConvFullCache(id, { sig: cacheKeySig, conv: result });
    return result;
  }

  if (saved && Array.isArray(saved.messages) && saved.messages.length > 0) {
    let cliData = null;
    if (hasCliId) {
      try {
        let st = tpStat;
        if (!st || convId !== hintConvId) {
          const tp = path.join(getBrainDir(), convId, '.system_generated', 'logs', 'transcript.jsonl');
          st = fs.existsSync(tp) ? fs.statSync(tp) : null;
        }
        if (st && st.mtimeMs > (saved.updatedAt || 0) + 2000) {
          cliData = loadCliTranscript(convId);
        }
      } catch {}
    }

    const cliHasMoreMsgs = Boolean(
      cliData &&
        cliData.messages.length > saved.messages.length &&
        cliData.mtimeMs > (saved.updatedAt || 0) + 2000
    );
    const cliTail = cliData?.messages?.[cliData.messages.length - 1];
    const cliHasCompletedTail = Boolean(
      cliTail &&
        cliTail.role === 'assistant' &&
        ((typeof cliTail.text === 'string' && cliTail.text.trim().length > 0) ||
          (Array.isArray(cliTail.blocks) && cliTail.blocks.length > 0))
    );
    const cliRecoversStaleStreaming = Boolean(
      !isLiveRun &&
        cliData &&
        cliData.messages.length >= saved.messages.length &&
        cliData.mtimeMs > (saved.updatedAt || 0) + 2000 &&
        isStaleEmptyStreamingTail(saved.messages) &&
        cliHasCompletedTail
    );

    if (cliHasMoreMsgs || cliRecoversStaleStreaming) {
      const mergedMessages =
        cliRecoversStaleStreaming && cliData.messages.length === saved.messages.length
          ? [...saved.messages.slice(0, -1), cliTail]
          : cliData.messages;
      const recovered = {
        ...saved,
        ...(meta || {}),
        conversationId: convId,
        messages: mergedMessages,
        updatedAt: Math.max(saved.updatedAt || 0, cliData.mtimeMs)
      };
      if (!isLiveRun) {
        try {
          storage.saveConversation(recovered);
        } catch {}
      }
      const nextSavedStat = typeof storage.getConversationFileStat === 'function' ? storage.getConversationFileStat(id) : savedStat;
      const nextMeta = storage.getConversationMeta(id) || meta;
      const nextMetaSig = nextMeta
        ? `${nextMeta.conversationId || ''}|${nextMeta.title || ''}|${nextMeta.pinned ? 1 : 0}|${nextMeta.model || ''}|${nextMeta.cwd || ''}|${nextMeta.orchestrationMode ? 1 : 0}|${nextMeta.updatedAt || 0}|${(nextMeta.addDirs || []).join(',')}`
        : metaSig;
      const nextSig = `${nextSavedStat?.mtimeMs || 0}:${nextSavedStat?.size || 0}|${tpStat?.mtimeMs || 0}:${tpStat?.size || 0}|${nextMetaSig}|${isLiveRun ? 1 : 0}`;
      setConvFullCache(id, { sig: nextSig, conv: recovered });
      return recovered;
    }

    const result = clearStaleStreamingFlags(
      {
        ...saved,
        ...(meta || {}),
        messages: saved.messages
      },
      isLiveRun
    );
    setConvFullCache(id, { sig: cacheKeySig, conv: result });
    return result;
  }

  const cliData = hasCliId ? loadCliTranscript(convId) : null;

  const messages = cliData ? cliData.messages : [];
  const result = {
    id,
    conversationId: hasCliId ? convId : null,
    title: meta?.title || (messages[0]?.text?.replace(/\s+/g, ' ').slice(0, 48) || (hasCliId ? 'CLI 对话' : '新对话')),
    model: meta?.model || cliData?.model || settings.model,
    cwd: meta?.cwd || cliData?.cwd || settings.cwd,
    addDirs: Array.isArray(meta?.addDirs) ? meta.addDirs : [],
    pinned: Boolean(meta?.pinned),
    orchestrationMode: Boolean(meta?.orchestrationMode),
    source: meta?.source || (hasCliId ? 'cli' : 'desktop'),
    createdAt: meta?.createdAt || (cliData?.createdAt ? Date.parse(cliData.createdAt) || Date.now() : Date.now()),
    updatedAt: meta?.updatedAt || cliData?.mtimeMs || Date.now(),
    messages
  };
  setConvFullCache(id, { sig: cacheKeySig, conv: result });
  return result;
}

ipcMain.handle('conversations:list', () => {
  return buildConversationList();
});

async function getConversationForSearchAsync(id) {
  const cached = convFullCache.get(id);
  if (cached?.conv) return cached.conv;
  const saved = typeof storage.loadConversationFileAsync === 'function'
    ? await storage.loadConversationFileAsync(id)
    : storage.loadConversationFile(id);
  if (saved && Array.isArray(saved.messages) && saved.messages.length > 0) {
    return saved;
  }
  return getConversationFull(id);
}

ipcMain.handle('conversations:search', async (_e, query) => {
  const q = String(query || '').trim();
  if (!q) return [];
  const getStatFn = (id) => (typeof storage.getConversationFileStat === 'function' ? storage.getConversationFileStat(id) : null);
  return searchConversationsFullTextAsync(buildConversationList(), getConversationForSearchAsync, q, 30, getStatFn);
});

ipcMain.handle('conversations:get', (_e, id) => {
  if (id) activeDesktopConvId = id;
  return stripDuplicateToolsForIpc(getConversationFull(id));
});

ipcMain.handle('conversations:save', (_e, conv) => {
  if (conv && conv.id && mobileBridge) {
    const live = mobileBridge._findLiveRun(conv.id);
    if (live && live.origin === 'mobile' && Array.isArray(live.conv?.messages)) {
      if (!Array.isArray(conv.messages) || conv.messages.length < live.conv.messages.length) {
        return storage.getConversationMeta(conv.id) || { id: conv.id };
      }
    }
  }
  storage.saveConversation(conv);
  if (conv?.id) invalidateConvFullCache(conv.id);
  // Return lightweight metadata only — never structured-clone a multi-MB messages array back over IPC!
  return (conv?.id && storage.getConversationMeta(conv.id)) || { id: conv?.id || '' };
});

ipcMain.handle('conversations:upsert-tail', (_e, payload) => {
  const id = payload?.id;
  const tailMessages = Array.isArray(payload?.tailMessages) ? payload.tailMessages : null;
  const baseCount = Number(payload?.expectedBaseCount);
  if (!id || !tailMessages || !Number.isInteger(baseCount) || baseCount < 0) {
    return { ok: false, fallbackFull: true };
  }
  if (mobileBridge) {
    const live = mobileBridge._findLiveRun(id);
    if (live && live.origin === 'mobile' && Array.isArray(live.conv?.messages)) {
      if (baseCount + tailMessages.length < live.conv.messages.length) {
        return { ok: true, meta: storage.getConversationMeta(id) || { id }, skipped: true };
      }
    }
  }
  const existing = convFullCache.get(id)?.conv || storage.loadConversationFile(id);
  if (!existing || !Array.isArray(existing.messages) || existing.messages.length < baseCount) {
    return { ok: false, fallbackFull: true };
  }
  if (baseCount > 0) {
    const baseLast = existing.messages[baseCount - 1];
    if (!baseLast || !payload.baseLastMsgId || baseLast.id !== payload.baseLastMsgId) {
      return { ok: false, fallbackFull: true };
    }
  }
  const nextMessages = existing.messages.slice(0, baseCount).concat(tailMessages);
  const metaPatch = payload.meta && typeof payload.meta === 'object' ? payload.meta : {};
  const merged = {
    ...existing,
    ...metaPatch,
    id,
    messages: nextMessages,
    updatedAt: payload.updatedAt || Date.now()
  };
  storage.saveConversation(merged, { preSanitizedPrefixCount: baseCount });
  invalidateConvFullCache(id);
  return { ok: true, meta: storage.getConversationMeta(id) || { id } };
});

ipcMain.handle('conversations:update-meta', (_e, { id, patch }) => {
  const updated = storage.updateConversationMeta(id, patch || {});
  invalidateConvFullCache(id);
  return updated;
});

ipcMain.handle('conversations:delete', (_e, id) => {
  mobileBridge?.markConversationDeleted(id);
  invalidateConvFullCache(id);
  const res = storage.deleteConversation(id);
  mobileBridge?.broadcastWs({ event: 'conversations:updated', reason: 'delete', convId: id });
  return res;
});

ipcMain.handle('conversations:batch-delete', (_e, ids) => {
  const arr = Array.isArray(ids) ? ids.filter((x) => typeof x === 'string' && x.trim()) : [];
  for (const id of arr) {
    mobileBridge?.markConversationDeleted(id);
    invalidateConvFullCache(id);
  }
  const deleted = typeof storage.deleteConversationsBatch === 'function'
    ? storage.deleteConversationsBatch(arr)
    : arr.reduce((acc, id) => acc + (storage.deleteConversation(id) ? 1 : 0), 0);
  mobileBridge?.broadcastWs({ event: 'conversations:updated', reason: 'batch-delete', ids: arr });
  return { ok: true, deleted };
});

ipcMain.handle('history:push-prompt', (_e, text) => {
  return storage.pushPromptHistory(text);
});

// Chat streaming
ipcMain.handle('chat:send', async (_e, payload) => {
  if (accountManager && accountManager.isSwappingCredentials()) {
    return {
      ok: false,
      conflict: true,
      credentialSwapping: true,
      error: '正在切换账号或刷新全部账号额度，请等待凭证恢复后再发送'
    };
  }
  const authCheck = await getAccountManager().ensureActiveAuthReady({ probeValidation: true }).catch(() => ({ ok: true }));
  if (authCheck && authCheck.ok && authCheck.recovered) {
    notifyAuthRecovered({ state: authCheck.state, quota: authCheck.quota, mode: 'validation' });
  }
  if (authCheck && !authCheck.ok && authCheck.authRequired) {
    if (authCheck.state) broadcastAccountsStateToMobile(authCheck.state);
    return {
      ok: false,
      authRequired: true,
      reason: authCheck.reason || 'expired',
      validationUrl: authCheck.validationUrl || '',
      accountId: authCheck.accountId || '',
      email: authCheck.email || '',
      label: authCheck.label || '',
      authMethod: authCheck.authMethod || 'consumer',
      state: authCheck.state || null,
      error: authCheck.error || '当前账号已掉线或未登录，请先重新登录或切换账号'
    };
  }
  const settings = storage.getSettings();
  const { runId, convId, prompt, conversationId, model, cwd, mode, effort, skipPermissions, sandbox, addDirs } = payload;
  if (convId) activeDesktopConvId = convId;
  if (mobileBridge && convId) {
    const reg = mobileBridge.registerDesktopRun({
      runId,
      convId,
      conversationId: conversationId || null,
      prompt,
      model: model || settings.model,
      cwd: cwd || settings.cwd
    });
    if (reg && reg.ok === false) {
      setImmediate(() => {
        mainWindow?.webContents.send('chat:event', {
          runId,
          type: 'done',
          result: {
            ok: false,
            cancelled: false,
            conflict: Boolean(reg.conflict),
            error: reg.error || '该对话已有正在运行的任务'
          }
        });
      });
      return {
        ok: false,
        conflict: Boolean(reg.conflict),
        activeRunId: reg.activeRunId || '',
        error: reg.error || '该对话已有正在运行的任务'
      };
    }
  }
  let boundCliConvId = conversationId || '';
  return runner.runTurn(
    {
      runId,
      prompt,
      conversationId,
      model: model || settings.model,
      cwd: cwd || settings.cwd,
      mode: mode ?? settings.mode,
      effort: effort ?? settings.effort,
      skipPermissions: skipPermissions ?? settings.skipPermissions,
      sandbox: sandbox ?? settings.sandbox,
      addDirs: Array.isArray(addDirs) ? addDirs : [],
      customAgyPath: settings.customAgyPath
    },
    {
      onEvent: (evt) => {
        const cliId = evt?.conversation_id || evt?.step_update?.conversation_id || evt?.result?.conversation_id || '';
        if (convId && cliId && cliId !== boundCliConvId && /^[0-9a-f-]{20,}$/i.test(cliId)) {
          boundCliConvId = cliId;
          try {
            if (storage.getConversationMeta(convId) && !mobileBridge?.deletedConvIds?.has(convId)) {
              storage.updateConversationMeta(convId, { conversationId: cliId });
              invalidateConvFullCache(convId);
            }
          } catch {}
        }
        mainWindow?.webContents.send('chat:event', { runId, type: 'agy', event: evt });
        mobileBridge?.mirrorDesktopEvent(runId, 'agy', { event: evt });
      },
      onRawOutput: (text) => {
        mainWindow?.webContents.send('chat:event', { runId, type: 'raw', text });
        mobileBridge?.mirrorDesktopEvent(runId, 'raw', { text });
      },
      onStderr: (text) => {
        mainWindow?.webContents.send('chat:event', { runId, type: 'stderr', text });
        mobileBridge?.mirrorDesktopEvent(runId, 'stderr', { text });
      },
      onAuthPrompt: (info) => {
        const st = getAccountManager().markAuthRequired(
          info?.excerpt || '账号登录已失效，请重新登录或切换账号',
          null,
          {
            validationUrl: info?.validationUrl || '',
            isValidationRequired: Boolean(info?.isValidationRequired)
          }
        );
        broadcastAccountsStateToMobile(st);
        mainWindow?.webContents.send('chat:event', { runId, type: 'auth-prompt', info, state: st });
      },
      onDone: (result) => {
        if (result?.ok) {
          getAccountManager().markAuthenticated();
        } else if (!result?.cancelled && isAuthFailureText(result?.error || result?.stderr || '')) {
          const st = getAccountManager().markAuthRequired(result?.error || result?.stderr || '');
          broadcastAccountsStateToMobile(st);
        }
        mainWindow?.webContents.send('chat:event', { runId, type: 'done', result });
        mobileBridge?.mirrorDesktopEvent(runId, 'done', { result });
      }
    }
  );
});

ipcMain.handle('chat:stop', (_e, runId) => {
  return runner.stopRun(runId);
});

// Mobile Remote Control Bridge IPC
ipcMain.handle('mobile:status', (_e, preferredBaseUrl) => {
  return mobileBridge ? mobileBridge.getStatus(preferredBaseUrl || '') : null;
});

ipcMain.handle('mobile:update-config', async (_e, cfg) => {
  const patch = {};
  if (typeof cfg?.enabled === 'boolean') patch.remoteEnabled = cfg.enabled;
  if (cfg?.port !== undefined) {
    const p = Number(cfg.port);
    if (Number.isInteger(p) && p >= 1024 && p <= 65535) patch.remotePort = p;
  }
  if (typeof cfg?.publicUrl === 'string') {
    patch.remotePublicUrl = cfg.publicUrl.trim().replace(/\/+$/, '');
  }
  if (typeof cfg?.tunnelToken === 'string') {
    patch.remoteTunnelToken = cfg.tunnelToken.trim();
  }
  if (typeof cfg?.autoTunnel === 'boolean') {
    patch.remoteAutoTunnel = cfg.autoTunnel;
  }
  const next = storage.updateSettings(patch);
  if (mobileBridge) {
    if (next.remoteEnabled !== false) {
      await mobileBridge.start(next.remotePort);
    } else {
      await mobileBridge.stop();
    }
    return mobileBridge.getStatus(cfg?.preferredBaseUrl || '');
  }
  return null;
});

ipcMain.handle('mobile:reset-token', (_e, preferredBaseUrl) => {
  if (!mobileBridge) return null;
  mobileBridge.resetToken();
  return mobileBridge.getStatus(preferredBaseUrl || '');
});

ipcMain.handle('mobile:tunnel-start', async () => {
  if (!mobileBridge) return null;
  const res = await mobileBridge.startTunnel();
  return { ...res, status: mobileBridge.getStatus('') };
});

ipcMain.handle('mobile:tunnel-stop', () => {
  if (!mobileBridge) return null;
  mobileBridge.stopTunnel(true, true);
  return mobileBridge.getStatus('');
});

ipcMain.handle('mobile:kick-client', (_e, clientId) => {
  if (!mobileBridge) return null;
  const res = mobileBridge.kickClient(clientId);
  return { ...res, status: mobileBridge.getStatus('') };
});

ipcMain.handle('mobile:clear-blocked-ips', () => {
  if (!mobileBridge) return null;
  const res = mobileBridge.clearBlockedIps();
  return { ...res, status: mobileBridge.getStatus('') };
});

// Clipboard image save (return file:/// preview URL instead of multi-MB base64 dataUrl to keep conversation JSON light)
ipcMain.handle('clipboard:save-image', (_e, { dataUrl, ext }) => {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) return null;
  const detectedExt = ext || (match[1] === 'jpeg' ? 'jpg' : match[1].replace(/[^a-z0-9]/gi, '')) || 'png';
  const buf = Buffer.from(match[2], 'base64');
  const saved = storage.savePastedImage(buf, detectedExt);
  const normalized = String(saved.filePath || '').replace(/\\/g, '/');
  const encoded = normalized
    .split('/')
    .map((seg, idx) => (idx === 0 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
    .join('/');
  const previewUrl = encoded.startsWith('/') ? `file://${encoded}` : `file:///${encoded}`;
  return { ...saved, previewUrl };
});

// Export conversation to Markdown
ipcMain.handle('conversation:export-md', async (_e, { title, content }) => {
  const safeName = String(title || 'conversation').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
  const res = await dialog.showSaveDialog(mainWindow, {
    title: '导出对话为 Markdown',
    defaultPath: path.join(os.homedir(), 'Desktop', `${safeName}.md`),
    filters: [{ name: 'Markdown 文件', extensions: ['md'] }]
  });
  if (res.canceled || !res.filePath) return null;
  fs.writeFileSync(res.filePath, String(content || ''), 'utf8');
  return res.filePath;
});

// Dialogs & OS integration
ipcMain.handle('dialog:pick-dir', async (_e, defaultPath) => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '选择目录',
    defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : os.homedir(),
    properties: ['openDirectory']
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('dialog:pick-files', async (_e, defaultPath) => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '选择要引用的文件',
    defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : os.homedir(),
    properties: ['openFile', 'multiSelections']
  });
  if (res.canceled || !res.filePaths.length) return [];
  return res.filePaths;
});

ipcMain.handle('shell:open-external', async (_e, url) => {
  if (!url) return;
  if (/^(https?:|mailto:)/i.test(url)) {
    await shell.openExternal(url);
  } else if (/^file:\/\//i.test(url)) {
    const filePath = normalizeFileUrlToPath(url);
    if (fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
    }
  } else if (fs.existsSync(url)) {
    shell.showItemInFolder(url);
  }
});

ipcMain.handle('shell:show-in-folder', (_e, filePath) => {
  if (typeof filePath !== 'string' || !filePath.trim()) return false;
  const resolved = path.resolve(filePath.trim());
  if (fs.existsSync(resolved)) {
    shell.showItemInFolder(resolved);
    return true;
  }
  return false;
});

ipcMain.handle('shell:open-file', async (_e, filePath) => {
  if (filePath && fs.existsSync(filePath)) {
    await shell.openPath(filePath);
    return true;
  }
  return false;
});

function getDesktopShortcutPath() {
  const desktopDir = app.getPath('desktop');
  if (process.platform === 'win32') {
    return path.join(desktopDir, 'Antigravity Desktop.lnk');
  }
  if (process.platform === 'linux') {
    return path.join(desktopDir, 'Antigravity Desktop.desktop');
  }
  return path.join(desktopDir, 'Antigravity Desktop.command');
}

ipcMain.handle('app:get-desktop-shortcut-status', () => {
  try {
    const shortcutPath = getDesktopShortcutPath();
    return { ok: true, exists: fs.existsSync(shortcutPath), shortcutPath };
  } catch (err) {
    return { ok: false, exists: false, error: err.message };
  }
});

ipcMain.handle('storage:get-stats', async (_e, opts) => {
  try {
    return await storage.getStorageStats({
      brainDir: getBrainDir(),
      extraReferencedNames: Array.isArray(opts?.extraReferencedNames) ? opts.extraReferencedNames : []
    });
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
});

ipcMain.handle('storage:cleanup-orphans', async (_e, opts) => {
  try {
    return await storage.cleanupOrphanManagedAttachments({
      extraReferencedNames: Array.isArray(opts?.extraReferencedNames) ? opts.extraReferencedNames : []
    });
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
});

ipcMain.handle('app:create-desktop-shortcut', () => {
  try {
    const shortcutPath = getDesktopShortcutPath();
    if (process.platform === 'win32') {
      const vbsPath = path.join(__dirname, '启动 Antigravity Desktop.vbs');
      const icoPath = path.join(__dirname, 'assets', 'icon.ico');
      const wscriptPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');
      const useVbs = fs.existsSync(vbsPath) && fs.existsSync(wscriptPath);
      const opts = {
        target: useVbs ? wscriptPath : process.execPath,
        args: useVbs ? `"${vbsPath}"` : `"${__dirname}"`,
        cwd: __dirname,
        description: 'Antigravity Desktop - AI CLI 工作台',
        icon: fs.existsSync(icoPath) ? icoPath : process.execPath,
        iconIndex: 0
      };
      const desktopDir = path.dirname(shortcutPath);
      if (!fs.existsSync(desktopDir)) {
        fs.mkdirSync(desktopDir, { recursive: true });
      }
      const ok = shell.writeShortcutLink(shortcutPath, 'create', opts);
      if (!ok) {
        return { ok: false, error: '系统拒绝写入桌面快捷方式，请检查桌面目录权限' };
      }
      return { ok: true, shortcutPath, exists: true };
    }
    if (process.platform === 'linux') {
      const iconPng = path.join(__dirname, 'assets', 'icon.png');
      const desktopEntry = [
        '[Desktop Entry]',
        'Type=Application',
        'Name=Antigravity Desktop',
        `Exec="${process.execPath}" "${__dirname}"`,
        `Path=${__dirname}`,
        fs.existsSync(iconPng) ? `Icon=${iconPng}` : '',
        'Terminal=false'
      ]
        .filter(Boolean)
        .join('\n');
      fs.writeFileSync(shortcutPath, `${desktopEntry}\n`, { encoding: 'utf8', mode: 0o755 });
      return { ok: true, shortcutPath, exists: true };
    }
    const cmd = `#!/bin/sh\ncd "${__dirname}" && "${process.execPath}" "${__dirname}" &\n`;
    fs.writeFileSync(shortcutPath, cmd, { encoding: 'utf8', mode: 0o755 });
    return { ok: true, shortcutPath, exists: true };
  } catch (err) {
    return { ok: false, error: `创建桌面快捷方式失败：${err.message}` };
  }
});

ipcMain.handle('app:notify', (_e, { title, body, convId }) => {
  const settings = storage.getSettings();
  if (!settings.notifyOnBackgroundDone) return false;
  if (mainWindow && mainWindow.isFocused()) return false;
  if (!Notification.isSupported()) return false;
  const n = new Notification({
    title: title || 'Antigravity Desktop',
    body: body || '任务已完成'
  });
  n.on('click', () => {
    showAndFocusMainWindow();
    if (convId && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('notify:click', { convId });
    }
  });
  n.show();
  return true;
});

const mainMarkdownCache = new Map();
function renderMarkdownCached(text) {
  const src = String(text || '');
  if (!src) return '';
  if (mainMarkdownCache.has(src)) {
    const hit = mainMarkdownCache.get(src);
    mainMarkdownCache.delete(src);
    mainMarkdownCache.set(src, hit);
    return hit;
  }
  let html;
  try {
    html = marked.parse(src);
  } catch {
    html = `<p>${escapeHtml(src)}</p>`;
  }
  if (src.length <= 120000) {
    while (mainMarkdownCache.size >= 250) {
      const oldest = mainMarkdownCache.keys().next().value;
      mainMarkdownCache.delete(oldest);
    }
    mainMarkdownCache.set(src, html);
  }
  return html;
}

ipcMain.handle('markdown:render', (_e, text) => {
  return renderMarkdownCached(text);
});

ipcMain.handle('markdown:render-batch', (_e, texts) => {
  if (!Array.isArray(texts)) return [];
  return texts.map((t) => renderMarkdownCached(t));
});

function getMainConversationForSideChat(id) {
  if (!id) return null;
  const live = mobileBridge?._findLiveRun(id);
  if (live && live.conv) {
    if (live.origin === 'desktop') {
      const base = getConversationFull(live.convId) || live.conv;
      const msgs = Array.isArray(base?.messages) ? base.messages.slice() : [];
      if (live.msg) {
        const idx = msgs.findIndex((m) => m && m.id === live.msg.id);
        if (idx >= 0) msgs[idx] = live.msg;
        else msgs.push(live.msg);
      }
      return { ...(base || {}), messages: msgs };
    }
    return live.conv;
  }
  return getConversationFull(id);
}

sideChatManager = new SideChatManager({
  storage,
  runner,
  getConversationFull: getMainConversationForSideChat,
  onEvent: (evt) => {
    if (evt?.type === 'sidechat:auth-prompt') {
      const st = getAccountManager().markAuthRequired(
        evt?.info?.excerpt || '账号登录已失效，请重新登录或切换账号',
        null,
        {
          validationUrl: evt?.info?.validationUrl || '',
          isValidationRequired: Boolean(evt?.info?.isValidationRequired)
        }
      );
      broadcastAccountsStateToMobile(st);
      evt = { ...evt, state: st };
    } else if (evt?.type === 'sidechat:done') {
      if (evt.authError && !evt.cancelled) {
        const st = getAccountManager().markAuthRequired(evt.error || '账号登录已失效');
        broadcastAccountsStateToMobile(st);
        evt = { ...evt, state: st };
      } else if (!evt.error && !evt.cancelled) {
        getAccountManager().markAuthenticated();
      }
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('sidechat:event', evt);
    }
    if (mobileBridge && mobileBridge.running) {
      mobileBridge.broadcastWs({ event: evt.type, ...evt });
    }
  }
});

ipcMain.handle('sidechat:get', (_e, scopeId) => {
  return sideChatManager.getThread(scopeId || 'global');
});

ipcMain.handle('sidechat:send', async (_e, payload) => {
  if (accountManager && accountManager.isSwappingCredentials()) {
    return {
      ok: false,
      busy: true,
      error: '正在切换账号或刷新全部账号额度，请稍候再发送'
    };
  }
  const authCheck = await getAccountManager().ensureActiveAuthReady({ probeValidation: true }).catch(() => ({ ok: true }));
  if (authCheck && authCheck.ok && authCheck.recovered) {
    notifyAuthRecovered({ state: authCheck.state, quota: authCheck.quota, mode: 'validation' });
  }
  if (authCheck && !authCheck.ok && authCheck.authRequired) {
    if (authCheck.state) broadcastAccountsStateToMobile(authCheck.state);
    return {
      ok: false,
      authRequired: true,
      reason: authCheck.reason || 'expired',
      validationUrl: authCheck.validationUrl || '',
      accountId: authCheck.accountId || '',
      email: authCheck.email || '',
      label: authCheck.label || '',
      authMethod: authCheck.authMethod || 'consumer',
      state: authCheck.state || null,
      error: authCheck.error || '当前账号已掉线或未登录，请先重新登录或切换账号'
    };
  }
  return sideChatManager.send({ ...(payload || {}), origin: 'desktop' });
});

ipcMain.handle('sidechat:stop', (_e, scopeId) => {
  return sideChatManager.stop(scopeId || 'global');
});

ipcMain.handle('sidechat:clear', (_e, scopeId) => {
  return sideChatManager.clear(scopeId || 'global');
});

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  mobileBridge = new MobileBridgeServer({
    storage,
    runner,
    sideChatManager,
    getAccountManager,
    buildConversationList,
    getConversationFull,
    getExtraPreviewRoots: () => getDesktopAllowedPreviewRoots(activeDesktopConvId),
    renderMarkdown: renderMarkdownCached,
    highlightCodeLines,
    onDesktopSync: (evt) => {
      if (evt?.type === 'bridge:status') refreshTrayMenu();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('mobile:event', evt);
      }
    }
  });
  ensureSystemTray();
  const bootSettings = storage.getSettings();
  if (bootSettings.remoteEnabled !== false) {
    mobileBridge
      .start()
      .then((res) => {
        refreshTrayMenu();
        if (res?.ok && bootSettings.remoteAutoTunnel) {
          mobileBridge.startTunnel().catch(() => {});
        }
      })
      .catch(() => {});
  }
  const startHidden = process.argv.includes('--hidden') && Boolean(tray);
  createWindow(startHidden);
  try {
    powerMonitor.on('resume', () => {
      mobileBridge?.handleSystemResume();
    });
  } catch {}
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(false);
    else showAndFocusMainWindow();
  });
});

app.on('before-quit', (e) => {
  if (!quitConfirmed && !confirmQuitWithActiveRuns()) {
    e.preventDefault();
    isQuitting = false;
    return;
  }
  isQuitting = true;
  stopAuthRecoveryWatcher();
  if (tray) {
    try { tray.destroy(); } catch {}
    tray = null;
  }
  mobileBridge?.stop().catch(() => {});
  storage.flushPendingWritesSync?.();
  storage.saveStateNow();
});

app.on('window-all-closed', () => {
  if (!isQuitting && tray && !allowMultiInstance) return;
  stopAuthRecoveryWatcher();
  runner.stopAll();
  mobileBridge?.stop().catch(() => {});
  storage.flushPendingWritesSync?.();
  storage.saveStateNow();
  if (process.platform !== 'darwin') app.quit();
});

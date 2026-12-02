(function () {
  const $ = (id) => document.getElementById(id);
  const Native = window.AndroidBridge || null;

  const STORAGE_HOSTS_KEY = 'ag_mobile_hosts_v1';
  const STORAGE_ACTIVE_KEY = 'ag_mobile_active_host_v1';
  const STORAGE_THEME_KEY = 'ag_mobile_theme_v1';
  const STORAGE_KEEPALIVE_KEY = 'ag_mobile_keepalive_v1';
  const STORAGE_NOTIFY_KEY = 'ag_mobile_notify_v1';
  const STORAGE_NOTIFY_FG_KEY = 'ag_mobile_notify_fg_v1';
  const STORAGE_AUTO_UPDATE_KEY = 'ag_mobile_autoupdate_v1';
  const STORAGE_LAST_CONV_KEY = 'ag_mobile_last_conv_v1';
  const STORAGE_DRAFTS_KEY = 'ag_mobile_drafts_v1';
  const STORAGE_OFFLINE_CACHE_KEY = 'ag_mobile_offline_cache_v1';
  const STORAGE_SHELL_HIST_KEY = 'ag_mobile_shell_hist_v1';
  const STORAGE_OUTBOX_KEY = 'ag_mobile_outbox_v1';

  const DEFAULT_QUICK_CHIPS = [
    { label: 'Git 状态', prompt: '请汇报当前工作区的 git 状态和最近改动' },
    { label: '/plan', prompt: '/plan ' },
    { label: '/compact', prompt: '/compact' },
    { label: '总结进展', prompt: '请总结目前已完成的工作和下一步计划' },
    { label: '排查修复', prompt: '请检查项目有没有语法或测试报错并修复' }
  ];

  const FALLBACK_MODELS = [
    { id: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)' },
    { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
    { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
    { id: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)' },
    { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini 4 Hydrogen (XHigh)' },
    { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
    { id: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' },
    { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
    { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' }
  ];

  const state = {
    host: null, // { id, url, token, label, hostname, lastConvId }
    hosts: [],
    hostStatus: {}, // hostId -> { state: 'checking'|'online'|'offline', pingMs, activeCount, hostname }
    hostSwitcherOpen: false,
    switchingHostId: '',
    editingHostId: '',
    selectedFormColor: 'indigo',
    activeHostEffectiveUrl: '',
    fleetBroadcastOpen: false,
    fleetBroadcastResults: [],
    pendingQrPurpose: 'pair',
    otherHostPollTimer: null,
    otherHostBootMs: Date.now(),
    hostname: '',
    agyVersion: '',
    settings: {},
    models: [],
    skills: [],
    promptTemplates: [],
    conversations: [],
    drafts: {}, // convId -> string
    previewCopyText: '',
    activeConv: null,
    activeRuns: {}, // convId -> { runId, startedAt, msg, origin }
    queues: {}, // convId -> []
    unreadIds: new Set(),
    notifiedRunIds: new Set(),
    attachedImages: [], // { path, name, previewUrl }
    quota: null,
    accountsState: null,
    accountsLoading: false,
    accountsBusy: false,
    accountsRefreshProgress: null,
    accountsCancelling: false,
    accountsSort: 'default',
    mobileAccRtOpen: false,
    mobileAccRtDraftInput: '',
    mobileAccRtDraftLabel: '',
    modelPickerExpandedBase: '',
    apkAvailable: false,
    serverAppVersion: null,
    browserWebHash: '',
    updateMode: '', // '' | 'apk' | 'ota-ready' | 'browser-reload'
    updateBusy: false,
    updateDismissedKey: '',
    lastUpdateCheckAt: 0,
    otaInFlightHash: '',
    filter: 'all',
    search: '',
    drawerContentHits: [],
    sheetTab: 'control',
    filesMode: 'tree', // 'tree' | 'search'
    filesRelDir: '',
    shellHistory: [],
    ws: null,
    wsConnected: false,
    wsReconnectTimer: null,
    wsConnectTimer: null,
    wsPingTimer: null,
    wsVerifyTimer: null,
    wsLastActivityAt: 0,
    wsRetryMs: 1200,
    wsConsecutiveFails: 0,
    wsProbingAlt: false,
    _healingConn: false,
    feedLimit: 30,
    convStartIndex: 0,
    convTotalMessages: 0,
    convOutline: [],
    loadingOlderMsgs: false,
    modelSearch: '',
    modelPickerMode: 'main', // 'main' | 'worker'
    shellBusy: false,
    shellCmd: '',
    shellResult: null,
    orchestrationMode: false,
    orchData: null,
    orchRenderSig: '',
    orchLoading: false,
    orchPollTimer: null,
    offlineMode: false,
    offlineCachedAt: 0,
    offlineRetryTimer: null,
    mentionState: null,
    mentionDebounceTimer: null,
    batchMode: false,
    batchSelected: new Set(),
    bootGen: 0,
    bootAbortCtrl: null,
    pollSyncTimer: null,
    convSyncGen: 0,
    orphanSyncRunId: '',
    keepAlive: true,
    notifyEnabled: true,
    notifyInForeground: true,
    autoUpdate: true,
    confirmResolver: null,
    findMatches: [],
    findIdx: -1,
    liveTickTimer: null,
    _streamPatchTimer: null,
    _streamPatchRaf: null,
    _streamPatchPending: null,
    _lastStreamPatchAt: 0,
    voiceRec: null,
    pendingSharePayload: null,
    userToggledStacks: new Map(),
    userCollapsedSteps: new Map(),
    orchStripExpanded: true,
    activeWorkerInspect: null,
    expandedInlineWorkers: new Set(),
    inlineSteerDrafts: {},
    chatOrchSig: '',
    outbox: [],
    _flushingOutbox: false,
    sendingPrompt: false,
    offlineCacheMap: null,
    _offlineCacheSaveTimer: null,
    _draftSaveTimer: null,
    _lastResumeEventAt: 0,
    _lastFgHealAt: 0,
    pendingDeepLinkTarget: null,
    lb: { scale: 1, x: 0, y: 0, src: '', title: '', filePath: '' },
    _fpChunkState: null,
    sideChat: {
      open: false,
      scopeMode: 'conv', // 'conv' | 'global'
      threads: {}, // scopeId -> thread
      runningScopes: {}, // scopeId -> { runId, startedAt }
      quoteText: '',
      drafts: {}, // scopeId -> string
      sending: false,
      loadingScope: '',
      _renderTimer: null
    },
    theme: 'dark'
  };

  function prefGet(k) {
    if (Native && typeof Native.loadPref === 'function') {
      try {
        const v = Native.loadPref(k);
        if (v !== '' && v != null) return v;
      } catch {}
    }
    try {
      return localStorage.getItem(k) || '';
    } catch {
      return '';
    }
  }

  function prefSet(k, v) {
    const str = v == null ? '' : String(v);
    if (Native && typeof Native.savePref === 'function') {
      try {
        Native.savePref(k, str);
      } catch {}
    }
    try {
      localStorage.setItem(k, str);
    } catch {}
  }

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeUtf16(str) {
    return String(str ?? '').replace(/([\uD800-\uDBFF][\uDC00-\uDFFF])|[\uD800-\uDFFF]/g, (_m, pair) => pair || '\uFFFD');
  }

  function utf8ToBase64(str) {
    const clean = sanitizeUtf16(str);
    if (typeof TextEncoder !== 'undefined') {
      const bytes = new TextEncoder().encode(clean);
      let bin = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      return btoa(bin);
    }
    return btoa(unescape(encodeURIComponent(clean)));
  }

  function base64ToUtf8(b64) {
    const bin = atob(String(b64 || ''));
    if (typeof TextDecoder !== 'undefined') {
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    }
    return decodeURIComponent(escape(bin));
  }

  function fmtNum(n) {
    if (!n) return '0';
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`.replace(/\.?0+M$/, 'M');
    if (n >= 1000) return `${(n / 1000).toFixed(1)}k`.replace(/\.0k$/, 'k');
    return String(n);
  }

  function fmtTimeAgo(ts) {
    if (!ts) return '';
    const d = Date.now() - ts;
    if (d < 60_000) return '刚刚';
    if (d < 3_600_000) return `${Math.floor(d / 60_000)}分钟前`;
    if (d < 86_400_000) return `${Math.floor(d / 3_600_000)}小时前`;
    const dt = new Date(ts);
    return `${dt.getMonth() + 1}/${dt.getDate()}`;
  }

  function fmtClock(ts) {
    if (!ts) return '';
    const dt = new Date(ts);
    if (Number.isNaN(dt.getTime())) return '';
    return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  }

  function fmtReset(iso) {
    if (!iso) return '';
    const ts = Date.parse(iso);
    if (!ts || ts < 946684800000) return '';
    const mins = Math.ceil((ts - Date.now()) / 60_000);
    if (mins <= 0) return '即将重置';
    if (mins < 60) return `${mins}分钟后重置`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h < 24) return m ? `${h}小时${m}分后重置` : `${h}小时后重置`;
    return `${Math.floor(h / 24)}天后重置`;
  }

  function shortName(p) {
    const parts = String(p || '').split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || p || '';
  }

  function modelLabel(id) {
    const m = state.models.find((x) => x.id === id);
    return m ? m.label : id || '默认模型';
  }

  function modelCtxLimit(id, used = 0) {
    const s = String(id || '').toLowerCase();
    if (s.includes('gemini') || s.includes('orchestrator')) return 1_000_000;
    if (s.includes('claude')) return used > 200_000 ? 1_000_000 : 200_000;
    if (s.includes('gpt-oss')) return 128_000;
    return used > 200_000 ? 1_000_000 : 200_000;
  }

  function showToast(msg, isErr = false) {
    const wrap = $('m-toast-wrap');
    const div = document.createElement('div');
    div.className = `m-toast${isErr ? ' err' : ''}`;
    div.textContent = msg;
    div.onclick = () => div.remove();
    wrap.appendChild(div);
    while (wrap.children.length > 2) wrap.firstElementChild.remove();
    setTimeout(() => div.remove(), 2400);
  }

  function copyText(text) {
    if (Native && typeof Native.copyToClipboard === 'function') {
      Native.copyToClipboard(String(text || ''));
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(String(text || '')).catch(() => {});
    }
    showToast('已复制');
  }

  function applyTheme(t) {
    state.theme = t === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', state.theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', state.theme === 'light' ? '#f1f5f9' : '#111622');
    prefSet(STORAGE_THEME_KEY, state.theme);
    if (Native && typeof Native.setSystemBarTheme === 'function') {
      Native.setSystemBarTheme(state.theme === 'light');
    }
    if (typeof rerenderMobileMermaidForTheme === 'function') {
      rerenderMobileMermaidForTheme();
    }
  }

  // Lightweight Offline XSS-Safe Markdown Renderer (with GFM Alerts, clickable file links, wrap toggle & streaming fence guard)
  function parseFileUriTarget(href) {
    let raw = String(href || '').replace(/^file:\/\//i, '');
    let lineRange = '';
    const hashIdx = raw.indexOf('#');
    if (hashIdx >= 0) {
      lineRange = raw.slice(hashIdx + 1);
      raw = raw.slice(0, hashIdx);
    }
    try { raw = decodeURIComponent(raw); } catch {}
    if (/^\/[a-zA-Z]:/.test(raw)) raw = raw.slice(1);
    return { filePath: raw, lineRange };
  }

  const ALERT_META = {
    NOTE: { cls: 'note', icon: 'ℹ', label: '说明' },
    TIP: { cls: 'tip', icon: '💡', label: '提示' },
    IMPORTANT: { cls: 'important', icon: '✦', label: '重要' },
    WARNING: { cls: 'warning', icon: '⚠', label: '注意' },
    CAUTION: { cls: 'caution', icon: '⛔', label: '警告' }
  };

  const HL_KW_SETS = {
    js: new Set('const,let,var,function,return,if,else,for,while,do,switch,case,break,continue,try,catch,finally,throw,new,class,extends,super,import,export,from,default,async,await,typeof,instanceof,in,of,void,delete,yield,this,true,false,null,undefined,interface,type,enum,implements,private,public,protected,readonly'.split(',')),
    py: new Set('def,class,return,if,elif,else,for,while,break,continue,try,except,finally,raise,with,as,import,from,pass,lambda,yield,global,nonlocal,assert,del,in,is,not,and,or,async,await,True,False,None,self'.split(',')),
    java: new Set('public,private,protected,class,interface,enum,extends,implements,static,final,void,return,if,else,for,while,do,switch,case,break,continue,try,catch,finally,throw,throws,new,this,super,import,package,boolean,int,long,double,float,char,byte,short,true,false,null,synchronized,volatile,abstract,override,using,namespace,async,await,var,string'.split(',')),
    go: new Set('package,import,func,return,if,else,for,range,switch,case,default,break,continue,go,defer,chan,select,struct,interface,map,type,var,const,nil,true,false,make,len,cap,append,fn,let,mut,pub,use,mod,impl,trait,match,enum,self,Self,crate,async,await,where'.split(',')),
    sh: new Set('if,then,else,elif,fi,for,in,do,done,while,case,esac,function,return,local,export,echo,exit,cd,ls,rm,cp,mv,mkdir,grep,sed,awk,cat,curl,git,npm,node,python,pip,sudo,chmod,chown,param,foreach,try,catch'.split(',')),
    sql: new Set('SELECT,FROM,WHERE,INSERT,INTO,VALUES,UPDATE,SET,DELETE,CREATE,TABLE,DROP,ALTER,JOIN,LEFT,RIGHT,INNER,OUTER,ON,GROUP,BY,ORDER,ASC,DESC,LIMIT,OFFSET,HAVING,AS,AND,OR,NOT,IN,IS,NULL,LIKE,DISTINCT,COUNT,SUM,AVG,MIN,MAX,UNION,PRIMARY,KEY,INDEX,BEGIN,COMMIT,ROLLBACK'.split(','))
  };

  function resolveHlFamily(rawLang) {
    const l = String(rawLang || '').toLowerCase().replace(/^\./, '').trim();
    if (!l) return 'js';
    if (l === 'diff' || l === 'patch') return 'diff';
    if (l === 'json' || l === 'jsonc') return 'json';
    if (l === 'html' || l === 'xml' || l === 'svg' || l === 'htm') return 'xml';
    if (l === 'css' || l === 'scss' || l === 'less') return 'css';
    if (l === 'py' || l === 'python') return 'py';
    if (l === 'java' || l === 'cs' || l === 'csharp' || l === 'kt' || l === 'kotlin' || l === 'c' || l === 'cpp' || l === 'cc' || l === 'h' || l === 'hpp') return 'java';
    if (l === 'go' || l === 'golang' || l === 'rs' || l === 'rust') return 'go';
    if (l === 'sh' || l === 'bash' || l === 'zsh' || l === 'shell' || l === 'ps1' || l === 'powershell' || l === 'yaml' || l === 'yml' || l === 'toml' || l === 'ini') return 'sh';
    if (l === 'sql') return 'sql';
    if (l === 'txt' || l === 'text' || l === 'plain' || l === 'plaintext' || l === 'log' || l === 'md' || l === 'markdown') return 'plain';
    return 'js';
  }

  function highlightCode(rawCode, rawLang = '') {
    const code = String(rawCode || '');
    if (!code) return '';
    const fam = resolveHlFamily(rawLang);
    if (fam === 'plain' || code.length > 60000) return esc(code);

    if (fam === 'diff') {
      return code
        .split(/\r?\n/)
        .map((line) => {
          if (line.startsWith('@@')) return `<span class="hljs-meta">${esc(line)}</span>`;
          if (line.startsWith('+') && !line.startsWith('+++')) return `<span class="hljs-addition">${esc(line)}</span>`;
          if (line.startsWith('-') && !line.startsWith('---')) return `<span class="hljs-deletion">${esc(line)}</span>`;
          if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ')) return `<span class="hljs-comment">${esc(line)}</span>`;
          return esc(line);
        })
        .join('\n');
    }

    if (fam === 'json') {
      const jsonRe = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
      let out = '';
      let last = 0;
      let match;
      while ((match = jsonRe.exec(code)) !== null) {
        if (match.index > last) out += esc(code.slice(last, match.index));
        const [, str, colon, kw, num] = match;
        if (str) out += colon ? `<span class="hljs-attr">${esc(str)}</span>${esc(colon)}` : `<span class="hljs-string">${esc(str)}</span>`;
        else if (kw) out += `<span class="hljs-keyword">${esc(kw)}</span>`;
        else if (num) out += `<span class="hljs-number">${esc(num)}</span>`;
        else out += esc(match[0]);
        last = jsonRe.lastIndex;
      }
      if (last < code.length) out += esc(code.slice(last));
      return out;
    }

    if (fam === 'xml') {
      const xmlRe = /(<!--[\s\S]*?-->)|(<\/?)([a-zA-Z0-9:_-]+)((?:"[^"]*"|'[^']*'|[^<>])*?)(\/?>)/g;
      const attrRe = /([a-zA-Z0-9:_-]+)(=)("[^"]*"|'[^']*')/g;
      let out = '';
      let last = 0;
      let match;
      while ((match = xmlRe.exec(code)) !== null) {
        if (match.index > last) out += esc(code.slice(last, match.index));
        const [, cmt, open, tag, attrs, close] = match;
        if (cmt) {
          out += `<span class="hljs-comment">${esc(cmt)}</span>`;
        } else {
          let aOut = '';
          let aLast = 0;
          let am;
          attrRe.lastIndex = 0;
          while ((am = attrRe.exec(attrs)) !== null) {
            if (am.index > aLast) aOut += esc(attrs.slice(aLast, am.index));
            aOut += `<span class="hljs-attr">${esc(am[1])}</span>${esc(am[2])}<span class="hljs-string">${esc(am[3])}</span>`;
            aLast = attrRe.lastIndex;
          }
          if (aLast < attrs.length) aOut += esc(attrs.slice(aLast));
          out += `${esc(open)}<span class="hljs-tag">${esc(tag)}</span>${aOut}${esc(close)}`;
        }
        last = xmlRe.lastIndex;
      }
      if (last < code.length) out += esc(code.slice(last));
      return out;
    }

    if (fam === 'css') {
      const cssRe = /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(@[a-zA-Z-]+)|([a-zA-Z-]+)(\s*:)|(#[0-9a-fA-F]{3,8}\b|-?\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s|ms|deg)?\b)/g;
      let out = '';
      let last = 0;
      let match;
      while ((match = cssRe.exec(code)) !== null) {
        if (match.index > last) out += esc(code.slice(last, match.index));
        const [, cmt, str, atRule, prop, colon, num] = match;
        if (cmt) out += `<span class="hljs-comment">${esc(cmt)}</span>`;
        else if (str) out += `<span class="hljs-string">${esc(str)}</span>`;
        else if (atRule) out += `<span class="hljs-keyword">${esc(atRule)}</span>`;
        else if (prop) out += `<span class="hljs-attr">${esc(prop)}</span>${esc(colon)}`;
        else if (num) out += `<span class="hljs-number">${esc(num)}</span>`;
        else out += esc(match[0]);
        last = cssRe.lastIndex;
      }
      if (last < code.length) out += esc(code.slice(last));
      return out;
    }

    const kwSet = HL_KW_SETS[fam] || HL_KW_SETS.js;
    const hashComment = fam === 'py' || fam === 'sh';
    const sqlMode = fam === 'sql';
    const tokenRe = sqlMode
      ? /(--[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g
      : hashComment
        ? /(#[^\n]*|'''[\s\S]*?'''|"""[\s\S]*?"""|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b(?=\s*\()|\b[A-Za-z_$][A-Za-z0-9_$]*\b)/g
        : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][A-Za-z0-9_$]*\b(?=\s*\()|\b[A-Za-z_$][A-Za-z0-9_$]*\b)/g;

    let out = '';
    let last = 0;
    let match;
    while ((match = tokenRe.exec(code)) !== null) {
      if (match.index > last) out += esc(code.slice(last, match.index));
      const tok = match[0];
      const nextCh = code[tokenRe.lastIndex] || '';
      if (tok.startsWith('//') || tok.startsWith('/*') || (hashComment && tok.startsWith('#')) || (sqlMode && tok.startsWith('--'))) {
        out += `<span class="hljs-comment">${esc(tok)}</span>`;
      } else if (tok[0] === '"' || tok[0] === "'" || tok[0] === '`') {
        out += `<span class="hljs-string">${esc(tok)}</span>`;
      } else if (/^(?:0x[0-9a-fA-F]+|\d)/.test(tok)) {
        out += `<span class="hljs-number">${esc(tok)}</span>`;
      } else if (kwSet.has(sqlMode ? tok.toUpperCase() : tok)) {
        out += `<span class="hljs-keyword">${esc(tok)}</span>`;
      } else if (nextCh === '(') {
        out += `<span class="hljs-title">${esc(tok)}</span>`;
      } else if (/^[A-Z][A-Za-z0-9_]+$/.test(tok)) {
        out += `<span class="hljs-type">${esc(tok)}</span>`;
      } else {
        out += esc(tok);
      }
      last = tokenRe.lastIndex;
    }
    if (last < code.length) out += esc(code.slice(last));
    return out;
  }

  function renderMarkdown(raw) {
    let text = String(raw || '');
    if (!text) return '';
    // Gracefully close an in-progress fenced code block during live streaming
    const fenceMatches = text.match(/^[ \t]*```/gm);
    if (fenceMatches && fenceMatches.length % 2 === 1) {
      text += '\n```';
    }

    const codeBlocks = [];
    let working = text.replace(/```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g, (_m, lang, code) => {
      const idx = codeBlocks.length;
      const cleanCode = code.replace(/\r?\n[ \t]*$/, '');
      const b64 = utf8ToBase64(cleanCode);
      const lineCnt = cleanCode ? cleanCode.split(/\r?\n/).length : 0;
      if (String(lang || '').trim().toLowerCase() === 'mermaid' && cleanCode.trim()) {
        codeBlocks.push(
          `<div class="md-code m-mermaid-block" data-m-mermaid-b64="${b64}" data-m-mermaid-state="pending"><div class="md-code-head"><span>Mermaid 图表${lineCnt ? ` · ${lineCnt}行` : ''}<span class="m-mermaid-status"></span></span><div class="md-code-acts"><button class="md-copy-btn" data-m-mermaid-toggle="1" type="button" style="display:none">源码</button><button class="md-copy-btn" data-m-mermaid-zoom="1" type="button" style="display:none">放大</button><button class="md-copy-btn" data-copy-b64="${b64}" type="button">复制</button></div></div><div class="m-mermaid-canvas" style="display:none"></div><pre class="m-mermaid-source"><code>${esc(cleanCode)}</code></pre></div>`
        );
        return `\u0000CODE${idx}\u0000`;
      }
      const renderedCode = highlightCode(cleanCode, lang || '');
      const isLongCode = lineCnt > 30;
      const collapseHeadBtn = isLongCode
        ? `<button class="md-copy-btn" data-m-toggle-code="1" type="button">展开</button>`
        : '';
      const collapseFootBar = isLongCode
        ? `<div class="m-code-collapse-bar" data-m-toggle-code="1"><button type="button" class="m-code-expand-pill">展开全部 ${lineCnt} 行 ↓</button></div>`
        : '';
      codeBlocks.push(
        `<div class="md-code${isLongCode ? ' is-collapsible is-collapsed' : ''}" data-line-count="${lineCnt}"><div class="md-code-head"><span>${esc(lang || 'code')}${lineCnt ? ` · ${lineCnt}行` : ''}</span><div class="md-code-acts">${collapseHeadBtn}<button class="md-copy-btn" data-wrap-code="1" type="button">换行</button><button class="md-copy-btn" data-copy-b64="${b64}" type="button">复制</button></div></div><pre><code>${renderedCode}</code></pre>${collapseFootBar}</div>`
      );
      return `\u0000CODE${idx}\u0000`;
    });

    const inlineFmt = (s) => {
      let r = esc(s);
      const inlineCodes = [];
      r = r.replace(/`([^`]+)`/g, (_m, inner) => {
        const icIdx = inlineCodes.length;
        inlineCodes.push(`<code class="ic">${inner}</code>`);
        return `\u0000IC${icIdx}\u0000`;
      });
      r = r.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      r = r.replace(/~~([^~]+)~~/g, '<del>$1</del>');
      r = r.replace(/\*([^*]+)\*/g, '<em>$1</em>');
      r = r.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (_m, alt, src) => {
        return `<img class="md-inline-img" src="${src}" alt="${alt}" data-lightbox-src="${src}" data-lightbox-title="${alt || '图片预览'}" loading="lazy" />`;
      });
      r = r.replace(/!\[([^\]]*)\]\((file:\/\/[^)\s]+)\)/g, (_m, alt, href) => {
        const { filePath } = parseFileUriTarget(href);
        const rawSrc = buildRawImageUrl(filePath);
        if (rawSrc) {
          return `<img class="md-inline-img" src="${esc(rawSrc)}" alt="${alt}" data-lightbox-src="${esc(rawSrc)}" data-lightbox-title="${alt || esc(shortName(filePath))}" data-lightbox-path="${esc(filePath)}" loading="lazy" />`;
        }
        return `<button class="md-file-link" data-preview-file="${esc(filePath)}" type="button">🖼️ ${alt || esc(shortName(filePath))}</button>`;
      });
      // Also support bare Windows (E:\...\img.png) & POSIX (/.../img.png) local image paths
      r = r.replace(/!\[([^\]]*)\]\(([a-zA-Z]:[\\/][^)\r\n]+|\/[^)\r\n]+\.(?:png|jpe?g|gif|webp|bmp|svg))\)/gi, (_m, alt, rawLocal) => {
        const filePath = String(rawLocal || '').replace(/&amp;/g, '&').trim();
        const rawSrc = buildRawImageUrl(filePath);
        if (rawSrc) {
          return `<img class="md-inline-img" src="${esc(rawSrc)}" alt="${alt}" data-lightbox-src="${esc(rawSrc)}" data-lightbox-title="${alt || esc(shortName(filePath))}" data-lightbox-path="${esc(filePath)}" loading="lazy" />`;
        }
        return `<button class="md-file-link" data-preview-file="${esc(filePath)}" type="button">🖼️ ${alt || esc(shortName(filePath))}</button>`;
      });
      r = r.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
      r = r.replace(/\[([^\]]+)\]\((file:\/\/[^)\s]+)\)/g, (_m, label, href) => {
        const { filePath, lineRange } = parseFileUriTarget(href);
        return `<button class="md-file-link" data-preview-file="${esc(filePath)}" data-preview-lines="${esc(lineRange)}" type="button">📄 ${label}</button>`;
      });
      if (inlineCodes.length > 0) {
        r = r.replace(/\u0000IC(\d+)\u0000/g, (_m, idx) => inlineCodes[Number(idx)] || '');
      }
      return r;
    };

    const getIndent = (s) => {
      const m = String(s || '').match(/^[ \t]*/);
      return m ? m[0].replace(/\t/g, '  ').length : 0;
    };

    const stripIndent = (s, n) => {
      let cols = 0;
      let idx = 0;
      while (idx < s.length && cols < n) {
        if (s[idx] === ' ') {
          cols += 1;
          idx += 1;
        } else if (s[idx] === '\t') {
          cols += 2;
          idx += 1;
        } else {
          break;
        }
      }
      return s.slice(idx);
    };

    const UL_RE = /^([ \t]*)[-*+]\s+(.*)$/;
    const OL_RE = /^([ \t]*)(\d+)\.\s+(.*)$/;
    const HR_RE = /^[ \t]*(?:---+|___+|\*\*\*+)[ \t]*$/;
    const HEADING_RE = /^[ \t]*(#{1,6})\s+(.+)$/;
    const BQ_RE = /^[ \t]*>\s?/;
    const CODE_PLACEHOLDER_RE = /^\u0000CODE(\d+)\u0000$/;

    const isBlockBoundary = (blockLines, idx) => {
      const l = blockLines[idx];
      if (!l || !l.trim()) return true;
      if (CODE_PLACEHOLDER_RE.test(l.trim())) return true;
      if (HR_RE.test(l)) return true;
      if (HEADING_RE.test(l)) return true;
      if (BQ_RE.test(l)) return true;
      if (UL_RE.test(l) || OL_RE.test(l)) return true;
      if (l.includes('|') && idx + 1 < blockLines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(blockLines[idx + 1])) {
        return true;
      }
      return false;
    };

    const renderBlocks = (blockLines, depth = 0) => {
      const out = [];
      let i = 0;

      while (i < blockLines.length) {
        const line = blockLines[i];
        if (!line.trim()) {
          i++;
          continue;
        }
        if (CODE_PLACEHOLDER_RE.test(line.trim())) {
          const idx = Number(line.trim().match(/(\d+)/)[1]);
          out.push(codeBlocks[idx]);
          i++;
          continue;
        }
        if (HR_RE.test(line)) {
          out.push('<hr/>');
          i++;
          continue;
        }
        // Table
        if (line.includes('|') && i + 1 < blockLines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(blockLines[i + 1])) {
          const parseRow = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
          const headers = parseRow(line);
          i += 2;
          const rows = [];
          while (i < blockLines.length && blockLines[i].includes('|') && blockLines[i].trim()) {
            rows.push(parseRow(blockLines[i]));
            i++;
          }
          out.push(
            `<div class="md-table-wrap"><table><thead><tr>${headers.map((h) => `<th>${inlineFmt(h)}</th>`).join('')}</tr></thead><tbody>${rows
              .map((r) => `<tr>${r.map((c) => `<td>${inlineFmt(c)}</td>`).join('')}</tr>`)
              .join('')}</tbody></table></div>`
          );
          continue;
        }
        // Headings (H1 - H6)
        const hm = line.match(HEADING_RE);
        if (hm) {
          const lvl = Math.min(6, hm[1].length);
          out.push(`<h${lvl}>${inlineFmt(hm[2])}</h${lvl}>`);
          i++;
          continue;
        }
        // Blockquote & GFM Alerts
        if (BQ_RE.test(line)) {
          const bq = [];
          while (i < blockLines.length && BQ_RE.test(blockLines[i])) {
            bq.push(blockLines[i].replace(BQ_RE, ''));
            i++;
          }
          const firstAlert = bq[0]?.match(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);
          if (firstAlert) {
            const meta = ALERT_META[firstAlert[1].toUpperCase()] || ALERT_META.NOTE;
            const restLines = [firstAlert[2], ...bq.slice(1)].filter((l, idx) => idx > 0 || l.trim());
            out.push(
              `<div class="md-alert ${meta.cls}"><div class="md-alert-head"><span>${meta.icon}</span><span>${meta.label}</span></div><div>${restLines.map(inlineFmt).join('<br/>')}</div></div>`
            );
          } else {
            out.push(`<blockquote>${bq.map(inlineFmt).join('<br/>')}</blockquote>`);
          }
          continue;
        }
        // Ordered or Unordered list (supports nested sub-lists, child blocks & preserved numbering)
        const olFirst = line.match(OL_RE);
        const ulFirst = !olFirst ? line.match(UL_RE) : null;
        if (olFirst || ulFirst) {
          const isOrdered = Boolean(olFirst);
          const itemRe = isOrdered ? OL_RE : UL_RE;
          const baseIndent = getIndent(line);
          const items = [];

          while (i < blockLines.length) {
            const cur = blockLines[i];
            if (!cur.trim()) {
              let k = i;
              while (k < blockLines.length && !blockLines[k].trim()) k++;
              if (k < blockLines.length && itemRe.test(blockLines[k])) {
                const peekIndent = getIndent(blockLines[k]);
                if (peekIndent >= baseIndent && peekIndent <= baseIndent + 1) {
                  i = k;
                  continue;
                }
              }
              break;
            }
            const curIndent = getIndent(cur);
            const m = cur.match(itemRe);
            if (!m || curIndent < baseIndent || curIndent > baseIndent + 1) break;

            const num = isOrdered ? Number(m[2]) : null;
            const firstText = isOrdered ? m[3] : m[2];
            i++;

            const childLines = [];
            while (i < blockLines.length) {
              const next = blockLines[i];
              if (!next.trim()) {
                let k = i;
                while (k < blockLines.length && !blockLines[k].trim()) k++;
                if (k >= blockLines.length) break;
                const peek = blockLines[k];
                const peekIndent = getIndent(peek);
                const peekSameType = itemRe.test(peek);
                if (peekIndent >= (peekSameType ? baseIndent + 2 : baseIndent + 1)) {
                  while (i < k) {
                    childLines.push('');
                    i++;
                  }
                  continue;
                }
                break;
              }
              const nextIndent = getIndent(next);
              const nextSameType = itemRe.test(next);
              if (nextIndent >= (nextSameType ? baseIndent + 2 : baseIndent + 1)) {
                childLines.push(next);
                i++;
                continue;
              }
              break;
            }

            items.push({ num, firstText, childLines });
          }

          const renderItem = (item) => {
            let body = inlineFmt(item.firstText);
            if (item.childLines.length > 0) {
              let minIndent = Infinity;
              for (const cl of item.childLines) {
                if (cl.trim()) {
                  const ind = getIndent(cl);
                  if (ind < minIndent) minIndent = ind;
                }
              }
              const stripBy = Number.isFinite(minIndent) ? minIndent : baseIndent + 2;
              const dedented = item.childLines.map((cl) => (cl.trim() ? stripIndent(cl, stripBy) : ''));
              if (depth < 6) {
                body += renderBlocks(dedented, depth + 1);
              } else {
                body += `<br/>${dedented.filter((l) => l.trim()).map(inlineFmt).join('<br/>')}`;
              }
            }
            if (isOrdered && Number.isFinite(item.num)) {
              return `<li value="${item.num}">${body}</li>`;
            }
            return `<li>${body}</li>`;
          };

          if (isOrdered) {
            const startNum = items.length > 0 && Number.isFinite(items[0].num) ? items[0].num : 1;
            const startAttr = startNum !== 1 ? ` start="${startNum}"` : '';
            out.push(`<ol${startAttr}>${items.map(renderItem).join('')}</ol>`);
          } else {
            out.push(`<ul>${items.map(renderItem).join('')}</ul>`);
          }
          continue;
        }
        // Paragraph (always consume at least 1 line to guarantee forward progress)
        const para = [];
        do {
          para.push(blockLines[i]);
          i++;
        } while (i < blockLines.length && !isBlockBoundary(blockLines, i));
        out.push(`<p>${para.map(inlineFmt).join('<br/>')}</p>`);
      }
      return out.join('');
    };

    return renderBlocks(working.split(/\r?\n/), 0);
  }

  // =========================================================================
  // Multi-PC Host Persistence, Probing & Seamless Switching
  // =========================================================================
  function fmtUptime(sec) {
    const s = Number(sec) || 0;
    if (s < 60) return '<1分';
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d}天${h}时`;
    if (h > 0) return `${h}时${m}分`;
    return `${m}分钟`;
  }

  function osBadgeLabel(plat) {
    if (plat === 'win32') return 'Windows';
    if (plat === 'darwin') return 'macOS';
    if (plat === 'linux') return 'Linux';
    return plat || 'PC';
  }

  function ensureHostId(h) {
    if (!h) return null;
    if (!h.id) {
      h.id = `pc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    }
    h.url = String(h.url || '').trim().replace(/\/+$/, '');
    h.fallbackUrl = String(h.fallbackUrl || '').trim().replace(/\/+$/, '');
    if (h.fallbackUrl === h.url) h.fallbackUrl = '';
    h.lastGoodUrl = String(h.lastGoodUrl || '').trim().replace(/\/+$/, '');
    if (h.lastGoodUrl && h.lastGoodUrl !== h.url && h.lastGoodUrl !== h.fallbackUrl) h.lastGoodUrl = '';
    h.token = String(h.token || '').trim();
    h.label = String(h.label || '').trim() || h.hostname || h.url.replace(/^https?:\/\//i, '');
    h.color = h.color || 'indigo';
    return h;
  }

  function persistHostsState() {
    prefSet(STORAGE_HOSTS_KEY, JSON.stringify(state.hosts));
    if (state.host) prefSet(STORAGE_ACTIVE_KEY, JSON.stringify(state.host));
    else prefSet(STORAGE_ACTIVE_KEY, '');
  }

  function loadSavedHosts() {
    let migrated = false;
    try {
      const raw = prefGet(STORAGE_HOSTS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      state.hosts = Array.isArray(parsed) ? parsed.filter((h) => h && h.url).map((h) => {
        if (!h.id) migrated = true;
        return ensureHostId({ ...h });
      }) : [];
    } catch {
      state.hosts = [];
    }
    // Auto-recover saved hosts from native SharedPreferences background keys (fixes upgrades from builds where file:// localStorage threw before savePref)
    if (state.hosts.length === 0 && Native && typeof Native.loadPref === 'function') {
      try {
        const bgHostsRaw = Native.loadPref('bg_hosts_json');
        const bgParsed = bgHostsRaw ? JSON.parse(bgHostsRaw) : [];
        if (Array.isArray(bgParsed) && bgParsed.length > 0) {
          state.hosts = bgParsed.filter((h) => h && h.url && h.token).map((h) => ensureHostId({ ...h }));
          if (state.hosts.length > 0) migrated = true;
        }
      } catch {}
      if (state.hosts.length === 0) {
        try {
          const bgUrl = Native.loadPref('bg_host_url');
          const bgTok = Native.loadPref('bg_host_token');
          if (bgUrl && bgTok) {
            state.hosts = [ensureHostId({ url: bgUrl, token: bgTok })];
            migrated = true;
          }
        } catch {}
      }
    }
    try {
      const act = prefGet(STORAGE_ACTIVE_KEY);
      if (act) {
        const parsedAct = JSON.parse(act);
        const matched = state.hosts.find((h) => (parsedAct.id && h.id === parsedAct.id) || h.url === parsedAct.url);
        state.host = matched || ensureHostId(parsedAct);
      }
    } catch {
      state.host = null;
    }
    if (!state.host && state.hosts.length > 0) {
      state.host = state.hosts[0];
      migrated = true;
    }
    if (migrated) persistHostsState();
  }

  function saveHostProfile(host, editId = '') {
    const cleanUrl = String(host.url || '').trim().replace(/\/+$/, '');
    const existing =
      (editId && state.hosts.find((h) => h.id === editId)) ||
      (host.id && state.hosts.find((h) => h.id === host.id)) ||
      state.hosts.find((h) => h.url === cleanUrl);

    const clean = ensureHostId({
      ...(existing || {}),
      id: existing?.id || host.id || undefined,
      url: cleanUrl,
      fallbackUrl: host.fallbackUrl !== undefined ? host.fallbackUrl : (existing?.fallbackUrl || ''),
      token: String(host.token || '').trim(),
      label: String(host.label || '').trim() || existing?.label || host.hostname || cleanUrl.replace(/^https?:\/\//i, ''),
      color: host.color || existing?.color || 'indigo',
      hostname: host.hostname || existing?.hostname || '',
      lastGoodUrl: host.lastGoodUrl || existing?.lastGoodUrl || '',
      lastConvId: existing?.lastConvId || '',
      lastConnectedAt: Date.now()
    });
    state.host = clean;
    state.hosts = [clean, ...state.hosts.filter((h) => h.id !== clean.id && h.url !== clean.url)].slice(0, 12);
    persistHostsState();
    return clean;
  }

  function rememberActiveHostGoodUrl(goodUrl) {
    const clean = String(goodUrl || '').trim().replace(/\/+$/, '');
    if (!clean || !state.host) return;
    state.activeHostEffectiveUrl = clean;
    if (state.host.lastGoodUrl === clean) return;
    state.host.lastGoodUrl = clean;
    const item = state.hosts.find((h) => h.id === state.host.id);
    if (item) item.lastGoodUrl = clean;
    persistHostsState();
    syncNativeBackgroundConfig();
  }

  function saveActiveHostLastConv(convId) {
    prefSet(STORAGE_LAST_CONV_KEY, convId || '');
    if (!state.host) return;
    state.host.lastConvId = convId || '';
    const item = state.hosts.find((h) => h.id === state.host.id);
    if (item) item.lastConvId = convId || '';
    persistHostsState();
  }

  function getActiveHostLastConv() {
    if (state.host?.lastConvId) return state.host.lastConvId;
    const item = state.host && state.hosts.find((h) => h.id === state.host.id);
    if (item?.lastConvId) return item.lastConvId;
    return state.hosts.length <= 1 ? prefGet(STORAGE_LAST_CONV_KEY) : '';
  }

  async function probeEndpointTelemetry(baseUrl, token) {
    const t0 = Date.now();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 4500) : null;
    try {
      // Prefer authenticated /api/system/info (gives CPU, RAM, OS, uptime, activeRuns in 1 fast call!)
      if (token) {
        const res = await fetch(`${baseUrl}/api/system/info`, {
          headers: { 'X-AG-Token': token },
          signal: ctrl?.signal
        });
        if (res.ok) {
          const info = await res.json().catch(() => null);
          if (info && info.ok) {
            return { ok: true, pingMs: Math.max(1, Date.now() - t0), info };
          }
        }
      }
      // Fallback for older PC bridge versions without /api/system/info
      const res = await fetch(`${baseUrl}/api/ping`, { signal: ctrl?.signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error('offline');
      const pingMs = Math.max(1, Date.now() - t0);
      let activeRuns = [];
      if (token) {
        try {
          const rs = await fetch(`${baseUrl}/api/runs/status`, {
            headers: { 'X-AG-Token': token },
            signal: ctrl?.signal
          });
          const rj = await rs.json().catch(() => ({}));
          if (rj?.activeRuns) activeRuns = Object.values(rj.activeRuns);
        } catch {}
      }
      return {
        ok: true,
        pingMs,
        info: { hostname: data.hostname || '', activeRunCount: activeRuns.length, activeRuns }
      };
    } catch {
      return { ok: false };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function probeSingleHost(h) {
    if (!h || !h.url) return;
    const prev = state.hostStatus[h.id] || {};
    const preferFallback = Boolean(
      h.fallbackUrl &&
      (prev.usedFallback || (state.host?.id === h.id && state.activeHostEffectiveUrl === h.fallbackUrl))
    );
    state.hostStatus[h.id] = { ...prev, state: 'checking' };
    let usedFallback = preferFallback;
    let res = await probeEndpointTelemetry(preferFallback ? h.fallbackUrl : h.url, h.token);
    if (!res.ok) {
      const altUrl = preferFallback ? h.url : h.fallbackUrl;
      if (altUrl && altUrl !== (preferFallback ? h.fallbackUrl : h.url)) {
        res = await probeEndpointTelemetry(altUrl, h.token);
        if (res.ok) usedFallback = !preferFallback;
      }
    }
    if (res.ok) {
      const info = res.info || {};
      state.hostStatus[h.id] = {
        state: 'online',
        pingMs: res.pingMs,
        usedFallback,
        activeCount: info.activeRunCount ?? (info.activeRuns?.length || 0),
        activeRuns: Array.isArray(info.activeRuns) ? info.activeRuns : [],
        hostname: info.hostname || h.hostname || '',
        platform: info.platform || '',
        cpus: info.cpus || 0,
        memTotalGB: info.memTotalGB || 0,
        memFreeGB: info.memFreeGB || 0,
        memUsedPct: info.memUsedPct || 0,
        uptimeSec: info.uptimeSec || 0,
        agyVersion: info.agyVersion || '',
        cwd: info.cwd || ''
      };
    } else {
      state.hostStatus[h.id] = { state: 'offline', pingMs: 0, activeCount: 0, activeRuns: [] };
    }
  }

  function refreshHostPanels() {
    renderSavedHosts();
    renderDrawerHostSwitcher();
    if ($('m-fleet-modal')?.style.display === 'flex') renderFleetDashboard();
  }

  async function probeAllSavedHosts() {
    if (state.hosts.length === 0) return;
    for (const h of state.hosts) {
      state.hostStatus[h.id] = { ...(state.hostStatus[h.id] || {}), state: 'checking' };
    }
    refreshHostPanels();
    await Promise.all(
      state.hosts.map((h) => probeSingleHost(h).finally(() => refreshHostPanels()))
    );
  }

  function parsePairingInput(raw) {
    const str = String(raw || '').trim();
    if (!str) return null;
    try {
      if (/^antigravity:\/\//i.test(str)) {
        const u = new URL(str);
        const target = u.searchParams.get('url');
        const token = u.searchParams.get('token');
        if (target && token) return { url: target.replace(/\/+$/, ''), token };
      }
      if (/^https?:\/\//i.test(str)) {
        const u = new URL(str);
        const token = u.searchParams.get('token') || '';
        const base = `${u.protocol}//${u.host}`;
        return { url: base, token };
      }
    } catch {}
    return null;
  }

  function hostStatusHtml(h) {
    const isCur = Boolean(state.host && state.host.id === h.id);
    const st = state.hostStatus[h.id];
    const dotCls = st?.state || (isCur && state.wsConnected ? 'online' : '');
    const pingTxt = st?.state === 'online'
      ? `${st.pingMs}ms`
      : st?.state === 'offline'
      ? '离线'
      : st?.state === 'checking'
      ? '检测中…'
      : isCur && state.wsConnected
      ? '在线'
      : '';
    const activeCnt = isCur ? Object.keys(state.activeRuns || {}).length : (st?.activeCount || 0);
    return { isCur, dotCls, pingTxt, activeCnt };
  }

  function renderSavedHosts() {
    const wrap = $('saved-hosts-wrap');
    const list = $('saved-hosts-list');
    if (state.hosts.length === 0) {
      wrap.style.display = 'none';
      return;
    }
    wrap.style.display = 'flex';
    list.innerHTML = state.hosts
      .map((h, idx) => {
        const { isCur, dotCls, pingTxt, activeCnt } = hostStatusHtml(h);
        return `<div class="host-card${isCur ? ' current' : ''}" data-connect-host="${idx}">
          <span class="host-status-dot ${dotCls}"></span>
          <div class="host-card-main">
            <div class="host-card-name">
              <span>${esc(h.label)}</span>
              ${isCur ? '<span class="host-cur-tag">当前</span>' : ''}
              ${activeCnt > 0 ? `<span class="host-run-tag">${activeCnt} 运行中</span>` : ''}
              ${pingTxt ? `<span class="host-ping-tag">${esc(pingTxt)}</span>` : ''}
            </div>
            <div class="host-card-url">${esc(h.url)}</div>
          </div>
          <div class="host-card-acts">
            <button class="host-del-btn" data-edit-host="${idx}" type="button" title="编辑" aria-label="编辑电脑 ${esc(h.label)}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </button>
            <button class="host-del-btn" data-del-host="${idx}" type="button" title="移除" aria-label="移除电脑 ${esc(h.label)}">&times;</button>
          </div>
        </div>`;
      })
      .join('');
  }

  function renderDrawerHostSwitcher() {
    const countEl = $('d-pc-count');
    if (countEl) {
      countEl.style.display = state.hosts.length > 1 ? 'inline-block' : 'none';
      countEl.textContent = `${state.hosts.length}台`;
    }
    $('d-head-host-toggle')?.classList.toggle('sw-open', state.hostSwitcherOpen);
    const panel = $('d-host-switcher');
    if (!panel) return;
    panel.style.display = state.hostSwitcherOpen ? 'flex' : 'none';
    if (!state.hostSwitcherOpen) return;

    const listEl = $('d-host-sw-list');
    if (state.hosts.length === 0) {
      listEl.innerHTML = '<div style="text-align:center;color:var(--text-muted);font-size:12px;padding:10px 0">暂无已保存电脑，点击右上角添加</div>';
      return;
    }
    listEl.innerHTML = state.hosts
      .map((h, idx) => {
        const { isCur, dotCls, pingTxt, activeCnt } = hostStatusHtml(h);
        const isSwitching = state.switchingHostId === h.id;
        return `<div class="d-host-item${isCur ? ' current' : ''}${isSwitching ? ' switching' : ''}" data-sw-host="${idx}">
          <span class="d-host-color-dot hc-${esc(h.color || 'indigo')}"></span>
          <span class="host-status-dot ${dotCls}"></span>
          <div class="d-host-item-main">
            <div class="d-host-item-name">
              <span>${esc(h.label)}</span>
              ${isSwitching ? '<span class="host-ping-tag">切换中…</span>' : isCur ? '<span class="host-cur-tag">当前</span>' : ''}
              ${activeCnt > 0 ? `<span class="host-run-tag">${activeCnt} 运行中</span>` : ''}
            </div>
            <div class="d-host-item-sub">
              <span>${esc(h.url.replace(/^https?:\/\//i, ''))}</span>
              ${pingTxt ? `<span>${esc(pingTxt)}</span>` : ''}
            </div>
          </div>
          <div class="d-conv-acts">
            <button class="d-conv-act" data-sw-edit-host="${idx}" type="button" title="编辑配置" aria-label="编辑配置 ${esc(h.label)}">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </button>
            <button class="d-conv-act del" data-sw-del-host="${idx}" type="button" title="移除电脑" aria-label="移除电脑 ${esc(h.label)}">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
            </button>
          </div>
        </div>`;
      })
      .join('');
  }

  function setHostSwitcherOpen(open) {
    state.hostSwitcherOpen = Boolean(open);
    $('d-head-host-toggle')?.setAttribute('aria-expanded', state.hostSwitcherOpen ? 'true' : 'false');
    $('btn-switch-host')?.setAttribute('aria-expanded', state.hostSwitcherOpen ? 'true' : 'false');
    renderDrawerHostSwitcher();
    if (state.hostSwitcherOpen) {
      probeAllSavedHosts();
    }
  }

  function setFormColor(color) {
    state.selectedFormColor = color || 'indigo';
    $('c-color-picker')?.querySelectorAll('.c-color-dot').forEach((b) => {
      b.classList.toggle('active', b.dataset.hostColor === state.selectedFormColor);
    });
  }

  // =========================================================================
  // Offline Read-Only Cache (IndexedDB backed, graceful localStorage fallback)
  // =========================================================================
  const OFFLINE_IDB_NAME = 'ag_mobile_cache_v1';
  const OFFLINE_IDB_STORE = 'kv';
  const OFFLINE_IDB_KEY = 'offline_cache_map';

  function openOfflineCacheDb() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(OFFLINE_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(OFFLINE_IDB_STORE)) {
            db.createObjectStore(OFFLINE_IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function idbGetOfflineCache() {
    const db = await openOfflineCacheDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(OFFLINE_IDB_STORE, 'readonly');
        const store = tx.objectStore(OFFLINE_IDB_STORE);
        const req = store.get(OFFLINE_IDB_KEY);
        req.onsuccess = () => {
          db.close();
          resolve(req.result && typeof req.result === 'object' ? req.result : null);
        };
        req.onerror = () => {
          db.close();
          resolve(null);
        };
      } catch {
        try { db.close(); } catch {}
        resolve(null);
      }
    });
  }

  async function idbSetOfflineCache(data) {
    const db = await openOfflineCacheDb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(OFFLINE_IDB_STORE, 'readwrite');
        const store = tx.objectStore(OFFLINE_IDB_STORE);
        const req = store.put(data, OFFLINE_IDB_KEY);
        req.onsuccess = () => {
          db.close();
          resolve(true);
        };
        req.onerror = () => {
          db.close();
          resolve(false);
        };
      } catch {
        try { db.close(); } catch {}
        resolve(false);
      }
    });
  }

  function readLegacyOfflineCacheLocal() {
    try {
      const lsRaw = localStorage.getItem(STORAGE_OFFLINE_CACHE_KEY);
      if (lsRaw) {
        const parsed = JSON.parse(lsRaw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    if (Native && typeof Native.loadPref === 'function') {
      try {
        const natRaw = Native.loadPref(STORAGE_OFFLINE_CACHE_KEY);
        if (natRaw) {
          const parsed = JSON.parse(natRaw);
          if (parsed && typeof parsed === 'object') return parsed;
        }
      } catch {}
    }
    return {};
  }

  async function loadOfflineCacheSnapshot() {
    try {
      const fromIdb = await idbGetOfflineCache();
      if (fromIdb && Object.keys(fromIdb).length > 0) {
        state.offlineCacheMap = fromIdb;
      } else {
        const legacy = readLegacyOfflineCacheLocal();
        state.offlineCacheMap = legacy;
        if (Object.keys(legacy).length > 0) {
          const saved = await idbSetOfflineCache(legacy);
          if (saved) {
            try { localStorage.removeItem(STORAGE_OFFLINE_CACHE_KEY); } catch {}
            if (Native && typeof Native.savePref === 'function') {
              try { Native.savePref(STORAGE_OFFLINE_CACHE_KEY, ''); } catch {}
            }
          }
        }
      }
    } catch {
      state.offlineCacheMap = readLegacyOfflineCacheLocal();
    }
    // Refresh offline cache button visibility if boot/connect view is currently shown
    const hasCache = Boolean(state.host?.id && getOfflineCacheForHost(state.host.id));
    if ($('btn-boot-offline') && $('view-boot')?.style.display === 'flex') {
      $('btn-boot-offline').style.display = hasCache ? 'block' : 'none';
    }
    if ($('btn-connect-offline') && $('view-connect')?.style.display === 'block') {
      $('btn-connect-offline').style.display = hasCache ? 'block' : 'none';
    }
    return state.offlineCacheMap || {};
  }

  function persistOfflineCacheMapAsync(allMap) {
    if (state._offlineCacheSaveTimer) clearTimeout(state._offlineCacheSaveTimer);
    state._offlineCacheSaveTimer = setTimeout(async () => {
      state._offlineCacheSaveTimer = null;
      const saved = await idbSetOfflineCache(allMap);
      if (saved) {
        // Ensure legacy SharedPreferences/localStorage remains free of multi-MB cache
        if (Native && typeof Native.savePref === 'function') {
          try {
            if (Native.loadPref(STORAGE_OFFLINE_CACHE_KEY)) Native.savePref(STORAGE_OFFLINE_CACHE_KEY, '');
          } catch {}
        }
        return;
      }
      // Graceful fallback to localStorage only (never bloat SharedPreferences XML)
      try {
        localStorage.setItem(STORAGE_OFFLINE_CACHE_KEY, JSON.stringify(allMap));
      } catch {}
    }, 180);
  }

  function getAllOfflineCaches() {
    if (state.offlineCacheMap && typeof state.offlineCacheMap === 'object') {
      return state.offlineCacheMap;
    }
    const legacy = readLegacyOfflineCacheLocal();
    state.offlineCacheMap = legacy;
    return legacy;
  }

  function getOfflineCacheForHost(hostId) {
    if (!hostId) return null;
    const all = getAllOfflineCaches();
    const entry = all[hostId];
    return entry && (Array.isArray(entry.conversations) || entry.activeConv) ? entry : null;
  }

  function saveOfflineCacheSnapshot() {
    if (state.offlineMode || !state.host?.id) return;
    try {
      const all = { ...getAllOfflineCaches() };
      const prev = all[state.host.id] || {};
      const convs = Array.isArray(state.conversations)
        ? state.conversations.slice(0, 40).map((c) => ({
            id: c.id,
            conversationId: c.conversationId || null,
            title: c.title || '新对话',
            cwd: c.cwd || '',
            model: c.model || '',
            pinned: Boolean(c.pinned),
            updatedAt: c.updatedAt || Date.now()
          }))
        : (prev.conversations || []);

      const convMap = prev.convDetails && typeof prev.convDetails === 'object' ? { ...prev.convDetails } : {};
      if (state.activeConv && state.activeConv.id && Array.isArray(state.activeConv.messages) && state.activeConv.messages.length > 0) {
        const compactMsgs = state.activeConv.messages.slice(-30).map((m) => ({
          id: m.id,
          role: m.role,
          text: String(m.text || '').slice(0, 8000),
          displayText: m.displayText ? String(m.displayText).slice(0, 4000) : undefined,
          model: m.model || '',
          timestamp: m.timestamp || 0,
          duration: m.duration || null,
          error: m.error || null,
          blocks: Array.isArray(m.blocks)
            ? m.blocks.slice(0, 20).map((b) =>
                b.type === 'tool'
                  ? { type: 'tool', tool: { name: b.tool?.name, state: b.tool?.state, parameters: b.tool?.parameters, output: String(b.tool?.output || '').slice(0, 400) } }
                  : { type: b.type, text: String(b.text || '').slice(0, 6000) }
              )
            : []
        }));
        convMap[state.activeConv.id] = {
          id: state.activeConv.id,
          conversationId: state.activeConv.conversationId || null,
          title: state.activeConv.title || '新对话',
          cwd: state.activeConv.cwd || '',
          model: state.activeConv.model || '',
          messages: compactMsgs
        };
        // Keep up to 4 most recent detailed conversations per host
        const keys = Object.keys(convMap);
        while (keys.length > 4) {
          const dropKey = keys.shift();
          if (dropKey !== state.activeConv.id) delete convMap[dropKey];
        }
      }

      all[state.host.id] = {
        savedAt: Date.now(),
        hostname: state.hostname || state.host.label || '',
        conversations: convs,
        lastActiveId: state.activeConv?.id || prev.lastActiveId || '',
        convDetails: convMap
      };
      // Keep up to 4 hosts cached
      const hostKeys = Object.keys(all);
      if (hostKeys.length > 4) {
        hostKeys.sort((a, b) => (all[a]?.savedAt || 0) - (all[b]?.savedAt || 0));
        while (hostKeys.length > 4) delete all[hostKeys.shift()];
      }
      state.offlineCacheMap = all;
      persistOfflineCacheMapAsync(all);
    } catch {}
  }

  function stopOfflineRetryPoller() {
    if (state.offlineRetryTimer) {
      clearInterval(state.offlineRetryTimer);
      state.offlineRetryTimer = null;
    }
  }

  function enterOfflineReadOnlyMode(targetHost) {
    const h = targetHost || state.host;
    if (!h?.id) return false;
    const cache = getOfflineCacheForHost(h.id);
    if (!cache) {
      showToast('该电脑暂无本地离线缓存', true);
      return false;
    }
    cancelPendingBoot();
    teardownHostSession();
    state.host = h;
    state.offlineMode = true;
    state.offlineCachedAt = cache.savedAt || Date.now();
    state.hostname = cache.hostname || h.label || 'PC';
    state.conversations = Array.isArray(cache.conversations) ? cache.conversations : [];
    const detailMap = cache.convDetails || {};
    const firstDetail = detailMap[cache.lastActiveId] || Object.values(detailMap)[0] || null;
    state.activeConv = firstDetail || {
      id: 'offline-empty',
      title: state.conversations[0]?.title || '离线历史缓存',
      messages: []
    };
    showChatView();
    renderQuickChips();
    renderDrawerList();
    renderFeed(false);
    updateRunningIndicators();
    updateConnectionUI();
    stopOfflineRetryPoller();
    state.offlineRetryTimer = setInterval(async () => {
      if (!state.offlineMode || !state.host?.url) {
        stopOfflineRetryPoller();
        return;
      }
      try {
        await bootstrapAndEnter(state.host, false, '', state.activeConv?.id || '', { isBoot: true, timeoutMs: 2800 });
        showToast(`✅「${state.host.label || state.hostname}」已恢复在线！`);
      } catch {}
    }, 8000);
    showToast('已进入离线只读模式（电脑上线将自动重连）');
    return true;
  }

  function showConnectView(canReturn = false, mode = 'add', editHost = null) {
    if ($('view-boot')) $('view-boot').style.display = 'none';
    $('view-chat').style.display = 'none';
    $('view-connect').style.display = 'block';
    $('btn-back-chat').style.display = canReturn ? 'block' : 'none';
    const offBtn = $('btn-connect-offline');
    if (offBtn) {
      const hasCache = Boolean(state.host?.id && getOfflineCacheForHost(state.host.id));
      offBtn.style.display = hasCache ? 'block' : 'none';
    }
    $('c-error').style.display = 'none';
    $('c-paste-link').value = '';

    if (mode === 'edit' && editHost) {
      state.editingHostId = editHost.id || '';
      $('c-form-title').textContent = `编辑电脑：${editHost.label || ''}`;
      $('btn-c-clear-form').style.display = 'inline-block';
      $('btn-connect').textContent = '保存并连接';
      $('c-url').value = editHost.url || '';
      $('c-fallback-url').value = editHost.fallbackUrl || '';
      $('c-token').value = editHost.token || '';
      $('c-label').value = editHost.label || '';
      setFormColor(editHost.color || 'indigo');
    } else if (mode === 'add') {
      state.editingHostId = '';
      $('c-form-title').textContent = state.hosts.length > 0 ? '添加新电脑' : '连接电脑端 Antigravity';
      $('btn-c-clear-form').style.display = 'none';
      $('btn-connect').textContent = '连接并保存电脑';
      $('c-url').value = '';
      $('c-fallback-url').value = '';
      $('c-token').value = '';
      $('c-label').value = '';
      const palette = ['indigo', 'emerald', 'sky', 'amber', 'rose', 'purple'];
      setFormColor(palette[state.hosts.length % palette.length]);
    } else {
      state.editingHostId = state.host?.id || '';
      $('c-form-title').textContent = state.host ? `重新连接：${state.host.label || ''}` : '连接电脑端 Antigravity';
      $('btn-c-clear-form').style.display = state.host ? 'inline-block' : 'none';
      $('btn-connect').textContent = '连接电脑';
      $('c-url').value = state.host?.url || '';
      $('c-fallback-url').value = state.host?.fallbackUrl || '';
      $('c-token').value = state.host?.token || '';
      $('c-label').value = state.host?.label || '';
      setFormColor(state.host?.color || 'indigo');
    }
    renderSavedHosts();
    if (state.hosts.length > 0) probeAllSavedHosts();
  }

  function openFleetModal() {
    closeDrawer();
    $('m-fleet-modal').style.display = 'flex';
    renderFleetDashboard();
    probeAllSavedHosts();
  }

  function closeFleetModal() {
    $('m-fleet-modal').style.display = 'none';
  }

  async function exportFleetConfig() {
    if (state.hosts.length === 0) {
      showToast('当前没有可导出的电脑配置', true);
      return;
    }
    const payload = state.hosts.map((h) => ({
      label: h.label,
      url: h.url,
      fallbackUrl: h.fallbackUrl || '',
      token: h.token,
      color: h.color || 'indigo'
    }));
    const b64 = utf8ToBase64(JSON.stringify(payload));
    const uri = `antigravity-fleet://v1/${b64}`;
    copyText(uri);
    showToast(`已复制 ${payload.length} 台电脑的备份串，并生成迁移二维码`);

    state.previewCopyText = uri;
    $('btn-m-preview-copy').style.display = 'inline-flex';
    $('m-preview-title').textContent = `多机一键迁移二维码 (${payload.length}台)`;
    $('m-preview-sub').textContent = '新手机打开「多机总控台 → 扫码加机」扫描即可导入全部电脑';
    $('m-preview-body').innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:24px">正在生成迁移二维码…</div>';
    $('m-preview-modal').style.display = 'flex';
    try {
      const res = await apiFetch('/api/qr', { method: 'POST', body: { text: uri }, timeoutMs: 6000 });
      if (res && res.ok && res.svg) {
        $('m-preview-body').innerHTML = `<div class="qr-export-card">
          <div class="qr-export-box">${res.svg}</div>
          <div class="qr-export-tip">已自动复制文本备份串到剪贴板。<br/>包含 ${payload.length} 台电脑的主/备地址、配对码与颜色标识。</div>
        </div>`;
      } else {
        throw new Error(res?.error || '配置过长，超出单张二维码容量');
      }
    } catch (err) {
      $('m-preview-body').innerHTML = `<div class="qr-export-card">
        <div class="qr-export-tip">备份串已复制到剪贴板（${esc(err.message)}），可直接粘贴到新手机「导入配置」中。</div>
        <div class="sh-out-box" style="width:100%;max-height:140px">${esc(uri)}</div>
      </div>`;
    }
  }

  async function importFleetConfigInteractive() {
    const raw = await showConfirm(
      '批量导入多机配置',
      '粘贴之前导出的 antigravity-fleet://v1/... 备份串（自动合并去重，不会删除现有电脑）：',
      '确认导入',
      { promptValue: '', placeholder: 'antigravity-fleet://v1/...', primary: true }
    );
    if (!raw) return;
    try {
      await importFleetBackupText(raw);
    } catch (err) {
      showToast(`导入失败：${err.message}`, true);
    }
  }

  async function runFleetBroadcast(promptText, selectedIds) {
    const cleanPrompt = String(promptText || '').trim();
    if (!cleanPrompt) {
      showToast('请输入要群发的指令内容', true);
      return;
    }
    const targets = state.hosts.filter((h) => selectedIds.includes(h.id));
    if (targets.length === 0) {
      showToast('请至少勾选 1 台在线电脑', true);
      return;
    }
    state.fleetBroadcastResults = targets.map((h) => ({
      hostId: h.id,
      label: h.label,
      color: h.color || 'indigo',
      status: 'sending',
      convId: '',
      error: ''
    }));
    renderFleetDashboard();

    await Promise.all(
      targets.map(async (h, idx) => {
        const st = state.hostStatus[h.id];
        const useUrl = st?.usedFallback && h.fallbackUrl ? h.fallbackUrl : h.url;
        const sendOne = async (base) => {
          const res = await fetch(`${base}/api/chat/send`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-AG-Token': h.token },
            body: JSON.stringify({ prompt: cleanPrompt })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
          return data;
        };
        try {
          let data;
          try {
            data = await sendOne(useUrl);
          } catch (e1) {
            const alt = useUrl === h.url ? h.fallbackUrl : h.url;
            if (alt && alt !== useUrl) data = await sendOne(alt);
            else throw e1;
          }
          state.fleetBroadcastResults[idx] = {
            ...state.fleetBroadcastResults[idx],
            status: 'ok',
            convId: data.convId || ''
          };
        } catch (err) {
          state.fleetBroadcastResults[idx] = {
            ...state.fleetBroadcastResults[idx],
            status: 'err',
            error: err.message
          };
        }
        renderFleetDashboard();
      })
    );
    const okCnt = state.fleetBroadcastResults.filter((r) => r.status === 'ok').length;
    showToast(`群发完成：${okCnt}/${targets.length} 台电脑已开始执行`);
    probeAllSavedHosts();
  }

  function startOtherHostsForegroundWatcher() {
    if (state.otherHostPollTimer) return;
    state.otherHostPollTimer = setInterval(async () => {
      if (document.hidden || state.hosts.length <= 1 || !state.notifyEnabled) return;
      const others = state.hosts.filter((h) => !state.host || h.id !== state.host.id);
      for (const h of others) {
        const st = state.hostStatus[h.id];
        const base = st?.usedFallback && h.fallbackUrl ? h.fallbackUrl : h.url;
        if (!base || !h.token) continue;
        try {
          const res = await fetch(`${base}/api/runs/status?since=${Math.max(0, state.otherHostBootMs - 5000)}`, {
            headers: { 'X-AG-Token': h.token }
          });
          if (!res.ok) continue;
          const data = await res.json().catch(() => null);
          if (!data) continue;
          const activeCnt = data.activeRuns ? Object.keys(data.activeRuns).length : 0;
          state.hostStatus[h.id] = { ...(state.hostStatus[h.id] || {}), state: 'online', activeCount: activeCnt };
          for (const item of data.recentCompleted || []) {
            if (!item || item.cancelled || !item.runId) continue;
            const key = `${h.id}:${item.runId}`;
            if (state.notifiedRunIds.has(key)) continue;
            state.notifiedRunIds.add(key);
            showToast(`🔔 [${h.label}]「${item.title || '任务'}」已完成`);
            if (Native) {
              if (typeof Native.notifyWithIdForHost === 'function') {
                Native.notifyWithIdForHost(key, `[${h.label}] ${item.title || '对话完成'}`, item.preview || '已执行完毕', item.convId || '', h.id || '', false);
              } else if (typeof Native.notifyWithId === 'function') {
                Native.notifyWithId(key, `[${h.label}] ${item.title || '对话完成'}`, item.preview || '已执行完毕', item.convId || '', false);
              }
            }
          }
        } catch {}
      }
    }, 18_000);
  }

  function renderFleetDashboard() {
    const body = $('m-fleet-body');
    const sub = $('m-fleet-sub');
    if (!body) return;
    const total = state.hosts.length;
    let onlineCnt = 0;
    let runningCnt = 0;
    for (const h of state.hosts) {
      const st = state.hostStatus[h.id];
      const isCur = state.host && state.host.id === h.id;
      if (st?.state === 'online' || (isCur && state.wsConnected)) onlineCnt++;
      runningCnt += isCur ? Object.keys(state.activeRuns || {}).length : (st?.activeCount || 0);
    }
    if (sub) sub.textContent = `已配对 ${total} 台 · 在线 ${onlineCnt} 台 · 运行中 ${runningCnt} 个任务`;

    const broadcastHtml = state.fleetBroadcastOpen
      ? `<div class="fl-bc-card">
          <div class="fl-bc-head">
            <span>📡 多机同步群发指令</span>
            <button class="d-link-btn" id="btn-fl-bc-close" type="button">收起</button>
          </div>
          <div class="fl-bc-checks">
            ${state.hosts
              .map((h) => {
                const st = state.hostStatus[h.id];
                const isCur = state.host && state.host.id === h.id;
                const isOn = st?.state === 'online' || (isCur && state.wsConnected);
                return `<label class="fl-bc-chip"><input type="checkbox" data-bc-host="${esc(h.id)}" ${isOn ? 'checked' : ''} /><span>${esc(h.label)}</span></label>`;
              })
              .join('')}
          </div>
          <div class="m-quick-chips">
            <button class="q-chip" data-bc-quick="请汇报本机系统资源、磁盘剩余与开发环境状态。" type="button">巡检系统</button>
            <button class="q-chip" data-bc-quick="请检查当前工作区 git status 与未提交变更。" type="button">查 Git 状态</button>
            <button class="q-chip" data-bc-quick="请运行项目测试并汇报通过情况。" type="button">跑测试</button>
          </div>
          <textarea class="fl-bc-textarea" id="fl-bc-input" placeholder="输入一条指令，同步发给勾选的全部电脑并行执行…"></textarea>
          <button class="c-btn-primary" id="btn-fl-bc-send" type="button" style="height:38px;font-size:13.5px">同步群发到已选电脑</button>
          ${
            state.fleetBroadcastResults.length > 0
              ? `<div class="fl-bc-res-list">${state.fleetBroadcastResults
                  .map((r) => {
                    const hostIdx = state.hosts.findIndex((x) => x.id === r.hostId);
                    const statusTxt = r.status === 'sending' ? '发送中…' : r.status === 'ok' ? '✅ 已开始执行' : `❌ ${r.error}`;
                    const jumpBtn = r.status === 'ok' && r.convId && hostIdx >= 0
                      ? `<button class="d-link-btn" data-fl-jump-host="${hostIdx}" data-fl-jump-conv="${esc(r.convId)}" type="button">查看 →</button>`
                      : '';
                    return `<div class="fl-bc-res-row"><span><strong>${esc(r.label)}</strong> · ${esc(statusTxt)}</span>${jumpBtn}</div>`;
                  })
                  .join('')}</div>`
              : ''
          }
        </div>`
      : '';

    const cardsHtml = state.hosts
      .map((h, idx) => {
        const { isCur, dotCls, pingTxt } = hostStatusHtml(h);
        const st = state.hostStatus[h.id] || {};
        const memPct = st.memUsedPct || 0;
        const memCls = memPct >= 85 ? 'low' : memPct >= 65 ? 'mid' : '';
        const runsList = isCur
          ? Object.values(state.activeRuns || {})
          : (Array.isArray(st.activeRuns) ? st.activeRuns : []);
        const runsHtml = runsList.length > 0
          ? `<div class="fl-runs">${runsList
              .map(
                (r) => `<div class="fl-run-pill" data-fl-jump-host="${idx}" data-fl-jump-conv="${esc(r.convId)}">
                  <span class="tool-spin"></span>
                  <span>${esc(r.title || '运行中任务')}</span>
                  <span>查看 →</span>
                </div>`
              )
              .join('')}</div>`
          : '';
        const metricsHtml = st.state === 'online' && st.memTotalGB
          ? `<div class="fl-metrics">
              <div class="fl-stat"><div class="fl-stat-lbl">内存 (${memPct}%)</div><div class="fl-stat-val">${(st.memTotalGB - st.memFreeGB).toFixed(1)}/${st.memTotalGB}G</div><div class="q-track" style="margin-top:3px"><div class="q-fill ${memCls}" style="width:${memPct}%"></div></div></div>
              <div class="fl-stat"><div class="fl-stat-lbl">CPU / 系统</div><div class="fl-stat-val">${st.cpus}核 · ${esc(osBadgeLabel(st.platform))}</div></div>
              <div class="fl-stat"><div class="fl-stat-lbl">已运行 / CLI</div><div class="fl-stat-val">${esc(fmtUptime(st.uptimeSec))}${st.agyVersion ? ` · v${esc(st.agyVersion)}` : ''}</div></div>
            </div>`
          : '';
        return `<div class="fl-card${isCur ? ' current' : ''}">
          <div class="fl-head">
            <div class="fl-title-row">
              <span class="host-status-dot ${dotCls}"></span>
              <span class="host-color-pill hc-${esc(h.color || 'indigo')}">${esc(h.label)}</span>
              ${isCur ? '<span class="host-cur-tag">当前</span>' : ''}
              ${st.usedFallback ? '<span class="host-run-tag">备用链路</span>' : ''}
            </div>
            <span class="host-ping-tag">${esc(pingTxt || (st.state === 'offline' ? '离线' : ''))}</span>
          </div>
          <div class="fl-url">${esc(h.url)}${h.fallbackUrl ? ` · 备: ${esc(h.fallbackUrl)}` : ''}</div>
          ${metricsHtml}
          ${runsHtml}
          <div class="fl-acts">
            <button class="fl-btn-enter" data-fl-enter="${idx}" type="button">${isCur ? '返回对话' : '切换到此机器'}</button>
            <button class="fl-btn-sec" data-fl-edit="${idx}" type="button">编辑</button>
          </div>
        </div>`;
      })
      .join('');

    body.innerHTML = `<div class="fl-wrap">
      <div class="fl-toolbar">
        <button class="c-btn-primary" id="btn-fl-scan" type="button">📷 扫码加机</button>
        <button class="c-btn-sec" id="btn-fl-add" type="button">+ 手动添加</button>
        <button class="c-btn-sec" id="btn-fl-broadcast" type="button">📡 群发指令</button>
        <button class="c-btn-sec" id="btn-fl-export" type="button">导出配置</button>
        <button class="c-btn-sec" id="btn-fl-import" type="button">导入配置</button>
      </div>
      ${broadcastHtml}
      ${cardsHtml || '<div style="text-align:center;color:var(--text-muted);padding:28px 0">暂未配对电脑</div>'}
    </div>`;
  }

  async function removeHostByIndex(idx) {
    const h = state.hosts[idx];
    if (!h) return;
    const isCur = Boolean(state.host && state.host.id === h.id);
    const ok = await showConfirm(
      '移除电脑连接',
      isCur
        ? `确定移除当前正在连接的「${h.label}」吗？移除后将断开连接。`
        : `确定从列表中移除「${h.label}」吗？`,
      '确认移除'
    );
    if (!ok) return;
    state.hosts.splice(idx, 1);
    delete state.hostStatus[h.id];
    if (isCur) {
      teardownHostSession();
      state.host = state.hosts[0] || null;
      persistHostsState();
      if (state.host) {
        try {
          await switchToHost(state.host);
          showToast(`已移除并自动切换至「${state.host.label}」`);
          return;
        } catch {}
      }
      closeDrawer();
      showConnectView(false, 'add');
      showToast('已移除该电脑');
      return;
    }
    persistHostsState();
    renderSavedHosts();
    renderDrawerHostSwitcher();
    showToast(`已移除「${h.label}」`);
  }

  function teardownHostSession() {
    if (state.ws) {
      const oldWs = state.ws;
      state.ws = null;
      try { oldWs.close(); } catch {}
    }
    if (state.wsReconnectTimer) { clearTimeout(state.wsReconnectTimer); state.wsReconnectTimer = null; }
    if (state.wsConnectTimer) { clearTimeout(state.wsConnectTimer); state.wsConnectTimer = null; }
    if (state.wsPingTimer) { clearInterval(state.wsPingTimer); state.wsPingTimer = null; }
    if (state.wsVerifyTimer) { clearTimeout(state.wsVerifyTimer); state.wsVerifyTimer = null; }
    if (state.pollSyncTimer) { clearInterval(state.pollSyncTimer); state.pollSyncTimer = null; }
    if (state.liveTickTimer) { clearInterval(state.liveTickTimer); state.liveTickTimer = null; }
    if (state.otherHostPollTimer) { clearInterval(state.otherHostPollTimer); state.otherHostPollTimer = null; }
    if (state._draftSaveTimer) { clearTimeout(state._draftSaveTimer); state._draftSaveTimer = null; }
    stopOrchPolling();
    stopOfflineRetryPoller();
    cancelPendingStreamingPatch();
    state.wsConnected = false;
    state.activeRuns = {};
    state.queues = {};
    state.unreadIds.clear();
    state.orphanSyncRunId = '';
    state.orchData = null;
    state.chatOrchSig = '';
    state.expandedInlineWorkers.clear();
    state.inlineSteerDrafts = {};
    if (state.sideChat) {
      if (state.sideChat._renderTimer) { clearTimeout(state.sideChat._renderTimer); state.sideChat._renderTimer = null; }
      closeSideChatDrawer(true);
      state.sideChat.threads = {};
      state.sideChat.runningScopes = {};
      state.sideChat.quoteText = '';
      state.sideChat.drafts = {};
      state.sideChat.sending = false;
      state.sideChat.loadingScope = '';
      renderSideChatDot();
    }
    state.convSyncGen++;
    hideUpdateBanner();
    closeInChatFind();
  }

  async function switchToHost(hostProfile) {
    if (!hostProfile || !hostProfile.url || !hostProfile.token) return;
    if (state.switchingHostId) return;
    if (state.host && state.host.id === hostProfile.id && state.wsConnected && $('view-chat').style.display !== 'none') {
      setHostSwitcherOpen(false);
      closeDrawer();
      showToast(`当前已连接「${hostProfile.label}」`);
      return;
    }

    saveCurrentDraft();
    state.switchingHostId = hostProfile.id || hostProfile.url;
    renderDrawerHostSwitcher();
    try {
      await bootstrapAndEnter(hostProfile, true, hostProfile.id || '');
      state.hostSwitcherOpen = false;
      closeDrawer();
      showToast(`已切换至「${state.host?.label || state.hostname}」`);
    } catch (err) {
      showToast(`无法连接「${hostProfile.label}」：${err.message}`, true);
      throw err;
    } finally {
      state.switchingHostId = '';
      renderDrawerHostSwitcher();
    }
  }

  function showChatView() {
    if ($('view-boot')) $('view-boot').style.display = 'none';
    $('view-connect').style.display = 'none';
    $('view-chat').style.display = 'flex';
  }

  function showBootSplash(title, statusText, urlText = '', showActions = true) {
    const el = $('view-boot');
    if (!el) return;
    $('view-connect').style.display = 'none';
    $('view-chat').style.display = 'none';
    el.style.display = 'flex';
    if ($('boot-title')) $('boot-title').textContent = title || '正在连接电脑…';
    if ($('boot-status-text')) $('boot-status-text').textContent = statusText || '正在连接中…';
    const urlEl = $('boot-url');
    if (urlEl) {
      urlEl.textContent = urlText || '';
      urlEl.style.display = urlText ? 'inline-block' : 'none';
    }
    const acts = $('boot-acts');
    if (acts) acts.style.display = showActions ? 'flex' : 'none';
    const fleetBtn = $('btn-boot-fleet');
    if (fleetBtn) fleetBtn.style.display = state.hosts.length > 1 ? 'block' : 'none';
    const offBootBtn = $('btn-boot-offline');
    if (offBootBtn) {
      const hasCache = Boolean(state.host?.id && getOfflineCacheForHost(state.host.id));
      offBootBtn.style.display = hasCache ? 'block' : 'none';
    }
  }

  function cancelPendingBoot() {
    state.bootGen++;
    if (state.bootAbortCtrl) {
      try { state.bootAbortCtrl.abort(); } catch {}
      state.bootAbortCtrl = null;
    }
  }

  function isPrivateLanUrl(u) {
    return /^http:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(String(u || ''));
  }

  // =========================================================================
  // Authenticated API Client & WebSocket Live Stream
  // =========================================================================
  function getEffectiveHostUrl() {
    return state.activeHostEffectiveUrl || state.host?.url || '';
  }

  async function apiFetch(pathAndQuery, opts = {}) {
    const base = opts.baseUrl || getEffectiveHostUrl();
    if (!base) throw new Error('尚未配置电脑连接地址');
    const headers = {
      'X-AG-Token': opts.token !== undefined ? opts.token : (state.host?.token || ''),
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {})
    };
    const defaultTimeout = String(pathAndQuery || '').startsWith('/api/chat/send') ? 25000 : 15000;
    const timeoutMs = opts.timeoutMs !== undefined ? Number(opts.timeoutMs) : defaultTimeout;

    const singleFetch = async (targetBase) => {
      const ctrl = (timeoutMs > 0 || opts.signal) && typeof AbortController !== 'undefined' ? new AbortController() : null;
      const onExtAbort = () => ctrl && ctrl.abort();
      if (opts.signal && ctrl) {
        if (opts.signal.aborted) ctrl.abort();
        else opts.signal.addEventListener('abort', onExtAbort, { once: true });
      }
      const timer = ctrl && timeoutMs > 0 ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
      try {
        const res = await fetch(`${targetBase}${pathAndQuery}`, {
          method: opts.method || 'GET',
          headers,
          body: opts.body ? JSON.stringify(opts.body) : undefined,
          signal: ctrl?.signal
        });
        const rawText = await res.text();
        let data = null;
        if (rawText) {
          try {
            data = JSON.parse(rawText);
          } catch {
            data = null;
          }
        }
        if (!res.ok) {
          const httpErr = new Error((data && data.error) || `HTTP ${res.status}`);
          httpErr._httpStatus = res.status;
          throw httpErr;
        }
        if (!data || typeof data !== 'object') {
          throw new Error('响应数据不完整，请重试');
        }
        return data;
      } finally {
        if (timer) clearTimeout(timer);
        if (opts.signal && ctrl) opts.signal.removeEventListener('abort', onExtAbort);
      }
    };

    try {
      return await singleFetch(base);
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      const canFailover =
        !opts.baseUrl &&
        !opts.noFailover &&
        state.host?.fallbackUrl &&
        (!err._httpStatus || err._httpStatus >= 502);
      if (canFailover) {
        const altUrl = base === state.host.url ? state.host.fallbackUrl : state.host.url;
        if (altUrl && altUrl !== base) {
          const data = await singleFetch(altUrl);
          rememberActiveHostGoodUrl(altUrl);
          if (!state.wsConnected && $('view-chat')?.style.display === 'flex') {
            connectWebSocket();
          }
          return data;
        }
      }
      throw err;
    }
  }

  function updateConnectionUI() {
    const dot = $('ws-dot');
    const meta = $('m-header-meta');
    const banner = $('m-net-banner');
    dot.className = `ws-dot ${state.wsConnected ? 'online' : 'offline'}`;
    const activeModel = modelLabel(state.activeConv?.model || state.settings.model);
    const hostDisplay = state.host?.label || state.hostname || 'PC';
    const pill = $('m-host-pill');
    if (pill) {
      if (state.hosts.length > 1 || (state.host?.color && state.host.color !== 'indigo')) {
        pill.style.display = 'inline-block';
        pill.className = `m-host-pill hc-${state.host?.color || 'indigo'}`;
        pill.textContent = `${hostDisplay}${state.hosts.length > 1 ? ' ▾' : ''}`;
        meta.textContent = state.wsConnected ? `${activeModel} ▾` : '离线重连中…';
      } else {
        pill.style.display = 'none';
        meta.textContent = state.wsConnected
          ? `${hostDisplay} · ${activeModel} ▾`
          : `${hostDisplay} · 离线重连中…`;
      }
    } else {
      meta.textContent = state.wsConnected
        ? `${hostDisplay}${state.hosts.length > 1 ? ' ▾' : ''} · ${activeModel} ▾`
        : `${hostDisplay} · 离线重连中…`;
    }
    banner.style.display = !state.offlineMode && !state.wsConnected ? 'flex' : 'none';
    const offBanner = $('m-offline-banner');
    if (offBanner) {
      offBanner.style.display = state.offlineMode ? 'flex' : 'none';
      if (state.offlineMode && $('m-offline-text')) {
        const ts = state.offlineCachedAt ? `缓存于 ${fmtClock(state.offlineCachedAt)}` : '本地缓存';
        $('m-offline-text').textContent = `离线只读模式 (${ts}) · 电脑上线自动重连`;
      }
    }
    $('d-pc-name').textContent = state.host?.label || state.hostname || 'Antigravity PC';
    $('d-pc-url').textContent = getEffectiveHostUrl() || state.host?.url || '';
    renderDrawerHostSwitcher();
  }

  function isActiveConvMatch(convId, conversationId) {
    if (!state.activeConv) return false;
    if (convId && state.activeConv.id === convId) return true;
    if (conversationId && state.activeConv.conversationId && state.activeConv.conversationId === conversationId) return true;
    return false;
  }

  function getConvRenderSignature(conv) {
    if (!conv || !Array.isArray(conv.messages) || conv.messages.length === 0) return `empty:${conv?.id || ''}:${conv?.cwd || ''}`;
    return `${conv.id}|${conv.messages.length}|` + conv.messages.map((m) => {
      const blocks = Array.isArray(m.blocks) ? m.blocks : [];
      const bSig = blocks.map((b) => `${b.type}:${(b.text || '').length}:${b.tool ? `${b.tool.state || ''}:${(b.tool.output || '').length}` : ''}`).join(',');
      return `${m.id}:${m.role}:${m.streaming ? 1 : 0}:${m.statusText || ''}:${(m.text || '').length}:${m.error || ''}:${m.duration || ''}:${bSig}`;
    }).join(';');
  }

  function hasActiveStreamingInCurrentConv() {
    const conv = state.activeConv;
    if (!conv) return false;
    if (state.activeRuns[conv.id]) return true;
    if (conv.conversationId && state.activeRuns[conv.conversationId]) return true;
    return (conv.messages || []).some((m) => m.role === 'assistant' && m.streaming);
  }

  function upsertTurnMessages(userMsg, assistantMsg) {
    if (!state.activeConv) return;
    if (!Array.isArray(state.activeConv.messages)) state.activeConv.messages = [];
    const msgs = state.activeConv.messages;

    if (userMsg && !msgs.some((m) => m.id === userMsg.id)) {
      const aIdx = assistantMsg ? msgs.findIndex((m) => m.id === assistantMsg.id) : -1;
      if (aIdx >= 0) {
        // Always place user bubble right BEFORE its corresponding assistant reply!
        msgs.splice(aIdx, 0, userMsg);
      } else {
        msgs.push(userMsg);
      }
    }
    if (assistantMsg) {
      const aIdx = msgs.findIndex((m) => m.id === assistantMsg.id);
      if (aIdx >= 0) msgs[aIdx] = assistantMsg;
      else msgs.push(assistantMsg);
    }
  }

  function getLocalApkVersionCode() {
    try {
      if (Native && typeof Native.getAppVersionCode === 'function') return Number(Native.getAppVersionCode()) || 1;
    } catch {}
    return 0;
  }

  function getLocalApkVersionName() {
    try {
      if (Native && typeof Native.getAppVersionName === 'function') return String(Native.getAppVersionName() || '1.0.0');
    } catch {}
    return 'Web';
  }

  function getLocalWebHash() {
    try {
      if (Native && typeof Native.getInstalledWebHash === 'function') return String(Native.getInstalledWebHash() || '');
    } catch {}
    return state.browserWebHash || '';
  }

  function syncNativeBackgroundConfig() {
    if (!Native) return;
    try {
      if (typeof Native.syncBackgroundConfig === 'function') {
        Native.syncBackgroundConfig(
          getEffectiveHostUrl(),
          state.host?.token || '',
          Boolean(state.notifyEnabled),
          Boolean(state.notifyInForeground),
          state.activeConv?.id || ''
        );
      }
      if (typeof Native.syncBackgroundHosts === 'function') {
        const compact = state.hosts.map((h) => ({
          id: h.id,
          label: h.label,
          url: h.url,
          fallbackUrl: h.fallbackUrl || '',
          lastGoodUrl: h.lastGoodUrl || (state.host?.id === h.id ? getEffectiveHostUrl() : ''),
          token: h.token
        }));
        Native.syncBackgroundHosts(JSON.stringify(compact), state.host?.id || '');
      }
    } catch {}
  }

  function buildMsgPreviewText(msg, fallbackError) {
    if (fallbackError || msg?.error) {
      return `执行报错：${String(fallbackError || msg.error).replace(/\s+/g, ' ').trim().slice(0, 100)}`;
    }
    const blocks = Array.isArray(msg?.blocks) ? msg.blocks : [];
    const joined = blocks.filter((b) => b.type === 'text' && b.text).map((b) => b.text).join(' ') || msg?.text || '';
    const clean = joined.replace(/[`*_#>\[\]]+/g, '').replace(/\s+/g, ' ').trim();
    if (!clean) return '电脑端已执行完毕，点击查看结果';
    return clean.length > 100 ? `${clean.slice(0, 100)}…` : clean;
  }

  function notifyTurnCompleted({ runId, convId, conversationId, title, preview, error, cancelled, msg }) {
    if (cancelled) return;
    const dedupKey = runId || `${convId || ''}:${msg?.id || ''}`;
    if (dedupKey && state.notifiedRunIds.has(dedupKey)) return;
    if (dedupKey) {
      state.notifiedRunIds.add(dedupKey);
      if (state.notifiedRunIds.size > 60) {
        const first = state.notifiedRunIds.values().next().value;
        state.notifiedRunIds.delete(first);
      }
    }

    if (Native && typeof Native.vibrate === 'function') {
      Native.vibrate(45);
    }

    const notifTitle = `Antigravity · ${title || '对话完成'}`;
    const notifBody = preview || buildMsgPreviewText(msg, error);
    const sameActiveFg = !document.hidden && isActiveConvMatch(convId, conversationId);
    const shouldPushSystemNotif = state.notifyEnabled && (!sameActiveFg || state.notifyInForeground);

    if (Native) {
      if (shouldPushSystemNotif) {
        const hostId = state.host?.id || '';
        if (typeof Native.notifyWithIdForHost === 'function') {
          Native.notifyWithIdForHost(dedupKey, notifTitle, notifBody, convId || '', hostId, false);
        } else if (typeof Native.notifyWithId === 'function') {
          Native.notifyWithId(dedupKey, notifTitle, notifBody, convId || '', false);
        } else if (typeof Native.notify === 'function') {
          Native.notify(notifTitle, notifBody, convId || '');
        }
      } else if (typeof Native.markRunNotified === 'function' && dedupKey) {
        Native.markRunNotified(dedupKey);
      }
    } else if (shouldPushSystemNotif && 'Notification' in window && Notification.permission === 'granted') {
      try {
        const n = new Notification(notifTitle, { body: notifBody });
        n.onclick = () => {
          window.focus();
          if (convId) openConversation(convId);
        };
      } catch {}
    }
  }

  function showUpdateBanner(mode, text, btnLabel) {
    state.updateMode = mode;
    $('m-update-text').textContent = text;
    $('m-update-track').style.display = 'none';
    $('m-update-fill').style.width = '0%';
    const btn = $('btn-m-update-go');
    btn.disabled = false;
    btn.textContent = btnLabel;
    $('m-update-banner').style.display = 'flex';
  }

  function hideUpdateBanner() {
    state.updateMode = '';
    state.updateBusy = false;
    $('m-update-banner').style.display = 'none';
  }

  async function checkForUpdates(manual = false, prefetched = null) {
    if (!state.host?.url) return;
    if (!manual && Date.now() - state.lastUpdateCheckAt < 90_000 && !prefetched) return;
    state.lastUpdateCheckAt = Date.now();
    try {
      const info = prefetched || (await apiFetch('/api/app-version'));
      if (!info || !info.ok) return;
      state.serverAppVersion = info;

      if (Native) {
        const localCode = getLocalApkVersionCode();
        const localName = getLocalApkVersionName();
        const localHash = getLocalWebHash();

        // 1. Native APK version update takes priority (includes Java / AndroidManifest changes)
        if (info.apkAvailable && info.apkVersionCode > localCode) {
          const dismissKey = `apk:${info.apkVersionCode}`;
          if (manual || state.updateDismissedKey !== dismissKey) {
            showUpdateBanner(
              'apk',
              `✨ 发现新版本 v${info.apkVersionName}（当前 v${localName}）`,
              '立即更新'
            );
          }
          if (manual) showToast(`发现新版 APK v${info.apkVersionName}，点击顶部横幅一键升级`);
          return;
        }

        // 2. Same or newer native APK -> seamless Web OTA hot-update when mobile-web changed!
        if (info.webHash && localHash && info.webHash !== localHash) {
          if (typeof Native.applyWebOta === 'function') {
            if (state.autoUpdate || manual) {
              if (state.otaInFlightHash === info.webHash) return;
              state.otaInFlightHash = info.webHash;
              if (manual) showToast('正在后台同步最新界面资源…');
              Native.applyWebOta(getEffectiveHostUrl(), state.host.token, info.webHash);
            } else {
              showUpdateBanner('ota-fetch', `⚡ 发现界面热更新 (${info.webHash.slice(0, 6)})`, '立即更新');
            }
          }
          return;
        }

        if (manual) {
          showToast(`已是最新版本 (v${localName} · ${localHash ? localHash.slice(0, 6) : 'built-in'})`);
        }
      } else {
        // Mobile browser mode
        if (!state.browserWebHash) {
          state.browserWebHash = info.webHash || '';
        } else if (info.webHash && info.webHash !== state.browserWebHash) {
          showUpdateBanner('browser-reload', '⚡ 电脑端已更新手机界面，刷新即可生效', '刷新生效');
        } else if (manual) {
          showToast('当前网页版已是最新');
        }
      }
    } catch (err) {
      if (manual) showToast(`检查更新失败：${err.message}`, true);
    }
  }

  async function syncActiveConversationFromServer(force = false) {
    const conv = state.activeConv;
    if (!conv || !conv.id || !state.host?.url) return;
    if (!force && (!conv.messages || conv.messages.length === 0) && !state.activeRuns[conv.id]) return;
    const targetConvId = conv.id;
    const prevRunInfo = state.activeRuns[targetConvId] || (conv.conversationId ? state.activeRuns[conv.conversationId] : null);
    const wasRunning = Boolean(prevRunInfo || (conv.messages || []).some((m) => m.role === 'assistant' && m.streaming));
    const myGen = ++state.convSyncGen;
    try {
      const keepCount = Math.max(30, Math.min(200, state.activeConv?.messages?.length || state.feedLimit || 30));
      const res = await apiFetch(`/api/conversations/${encodeURIComponent(targetConvId)}?limit=${keepCount}`);
      // Discard stale HTTP response if user sent a message, switched chats, or WS received newer run events!
      if (myGen !== state.convSyncGen || !res?.conversation || state.activeConv?.id !== targetConvId) return;

      const prevConv = state.activeConv;
      const prevStartIdx = state.convStartIndex || 0;
      const prevSig = getConvRenderSignature(prevConv);
      const nextSig = getConvRenderSignature(res.conversation);
      state.activeConv = res.conversation;
      state.convStartIndex = Number(res.pagination?.startIndex) || 0;
      state.convTotalMessages = Number(res.pagination?.totalMessages) || (res.conversation.messages?.length || 0);
      if (Array.isArray(res.outline)) state.convOutline = res.outline;
      const lastA = [...(res.conversation.messages || [])].reverse().find((m) => m.role === 'assistant');
      if (res.isRunning) {
        state.activeRuns[targetConvId] = state.activeRuns[targetConvId] || {
          convId: targetConvId,
          startedAt: Date.now(),
          msg: lastA || null
        };
      } else {
        delete state.activeRuns[targetConvId];
        if (conv.conversationId) delete state.activeRuns[conv.conversationId];
      }
      if (Array.isArray(res.queue) && res.queue.length > 0) state.queues[targetConvId] = res.queue;
      else delete state.queues[targetConvId];
      renderQueueBar();
      updateRunningIndicators();
      if (nextSig !== prevSig) {
        // Fast incremental path: when message list prefix matches and only the trailing assistant message updated, patch in place!
        const prevMsgs = Array.isArray(prevConv?.messages) ? prevConv.messages : [];
        const nextMsgs = Array.isArray(res.conversation.messages) ? res.conversation.messages : [];
        let patchedInPlace = false;
        if (
          prevStartIdx === state.convStartIndex &&
          prevMsgs.length === nextMsgs.length &&
          nextMsgs.length > 0 &&
          nextMsgs[nextMsgs.length - 1]?.role === 'assistant' &&
          nextMsgs[nextMsgs.length - 1]?.id &&
          prevMsgs[prevMsgs.length - 1]?.id === nextMsgs[nextMsgs.length - 1]?.id
        ) {
          let prefixSame = true;
          for (let i = 0; i < nextMsgs.length - 1; i++) {
            if (prevMsgs[i]?.id !== nextMsgs[i]?.id) {
              prefixSame = false;
              break;
            }
          }
          if (prefixSame) {
            patchedInPlace = patchStreamingMessage(nextMsgs[nextMsgs.length - 1], nextMsgs.length - 1);
          }
        }
        if (!patchedInPlace) {
          renderFeed(true);
        }
      }
      // If a running turn transitioned to finished while WS was disconnected, still trigger completion notification!
      if (wasRunning && !res.isRunning && lastA && !lastA.streaming) {
        notifyTurnCompleted({
          runId: prevRunInfo?.runId || '',
          convId: targetConvId,
          conversationId: res.conversation.conversationId,
          title: res.conversation.title,
          error: lastA.error || '',
          cancelled: false,
          msg: lastA
        });
      }
    } catch {}
  }

  function ensureActiveRunFallbackPoller() {
    if (state.pollSyncTimer) return;
    state.pollSyncTimer = setInterval(() => {
      if (!hasActiveStreamingInCurrentConv()) {
        clearInterval(state.pollSyncTimer);
        state.pollSyncTimer = null;
        return;
      }
      // If WS is disconnected OR hasn't pushed any event in >2.2s while spinning, self-heal via HTTP!
      const wsQuietMs = Date.now() - (state.wsLastActivityAt || 0);
      if (!state.wsConnected || wsQuietMs > 2200) {
        syncActiveConversationFromServer(true);
      }
    }, 2000);
  }

  async function probeFastLiveEndpoint(urls) {
    const unique = [];
    for (const raw of urls || []) {
      const clean = String(raw || '').trim().replace(/\/+$/, '');
      if (clean && !unique.includes(clean)) unique.push(clean);
    }
    if (unique.length === 0) return null;

    return new Promise((resolve) => {
      let settled = false;
      let remaining = unique.length;
      const ctrls = [];
      const done = (winner) => {
        if (settled) return;
        settled = true;
        for (const c of ctrls) {
          try { c.abort(); } catch {}
        }
        resolve(winner);
      };

      for (const base of unique) {
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        if (ctrl) ctrls.push(ctrl);
        const timeoutMs = isPrivateLanUrl(base) ? 2200 : 6500;
        const timer = setTimeout(() => { try { ctrl?.abort(); } catch {} }, timeoutMs);
        const t0 = Date.now();
        fetch(`${base}/api/ping`, { method: 'GET', cache: 'no-store', signal: ctrl?.signal })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d && d.ok) {
              done({ url: base, ms: Date.now() - t0 });
            } else {
              remaining--;
              if (remaining <= 0) done(null);
            }
          })
          .catch(() => {
            remaining--;
            if (remaining <= 0) done(null);
          })
          .finally(() => clearTimeout(timer));
      }
    });
  }

  async function healConnectionOnForeground(forceHardProbe = false, bypassCooldown = false) {
    if (!state.host?.url || !state.host?.token) return;
    if ($('view-chat')?.style.display !== 'flex') return;
    if (state._healingConn) return;
    const now = Date.now();
    if (!bypassCooldown && !forceHardProbe && now - (state._lastFgHealAt || 0) < 1500) return;
    state._lastFgHealAt = now;

    const h = state.host;
    const curEff = getEffectiveHostUrl();
    const altUrl = h.fallbackUrl ? (curEff === h.url ? h.fallbackUrl : h.url) : '';
    const ws = state.ws;
    const idleMs = Date.now() - (state.wsLastActivityAt || 0);

    // If WS appears open & recently active and not a forced hard probe, send a fast ping probe (2.5s) to verify it's not a half-open zombie!
    if (!forceHardProbe && !state.offlineMode && state.wsConnected && ws && ws.readyState === 1 && idleMs < 10_000) {
      const beforeTs = state.wsLastActivityAt;
      try { ws.send(JSON.stringify({ type: 'ping', ts: Date.now() })); } catch {}
      if (state.wsVerifyTimer) clearTimeout(state.wsVerifyTimer);
      state.wsVerifyTimer = setTimeout(() => {
        state.wsVerifyTimer = null;
        if (state.ws === ws && state.wsLastActivityAt === beforeTs) {
          healConnectionOnForeground(true, true);
        }
      }, 2500);
      syncActiveConversationFromServer(true);
      refreshConversationsList();
      fetchOrchestrationState(true);
      flushOfflineOutbox().catch(() => {});
      checkForUpdates(false);
      return;
    }

    state._healingConn = true;
    try {
      const candidates = altUrl ? [curEff, altUrl] : [curEff];
      const winner = await probeFastLiveEndpoint(candidates);
      if (state.host?.id !== h.id) return;

      if (winner) {
        const switched = winner.url !== curEff;
        rememberActiveHostGoodUrl(winner.url);
        if (state.offlineMode) {
          try {
            await bootstrapAndEnter({ ...h, lastGoodUrl: winner.url }, false, '', state.activeConv?.id || '');
            showToast('网络已恢复，已重新连接电脑');
          } catch {}
          return;
        }
        if (switched) {
          const isLan = isPrivateLanUrl(winner.url);
          showToast(isLan ? '已自动切回局域网高速直连' : '主链路不可用，已秒切备用链路重连');
        }
        // Force tear down any half-open zombie socket & open a fresh WS immediately
        state.wsConnected = false;
        state.wsConsecutiveFails = 0;
        state.wsRetryMs = 1200;
        connectWebSocket();
        syncActiveConversationFromServer(true);
        refreshConversationsList();
        fetchOrchestrationState(true);
        flushOfflineOutbox().catch(() => {});
        checkForUpdates(false);
      } else {
        // Network still waking up after Doze -> close zombie socket cleanly and schedule fast retry
        if (state.ws) {
          const stale = state.ws;
          state.ws = null;
          try { stale.close(); } catch {}
        }
        state.wsConnected = false;
        state.wsRetryMs = 1500;
        updateConnectionUI();
        connectWebSocket();
      }
    } finally {
      state._healingConn = false;
    }
  }

  window.onAndroidResume = function (awayMs) {
    const away = Number(awayMs) || 0;
    const now = Date.now();
    if (now - (state._lastResumeEventAt || 0) < 1500 && away < 8000) return;
    state._lastResumeEventAt = now;
    // Give Android a brief 220ms moment to restore Doze/Wi-Fi/4G routing tables before probing
    setTimeout(() => {
      if (!document.hidden && state.host?.url) {
        healConnectionOnForeground(away >= 8000, true);
      }
    }, 220);
  };

  function connectWebSocket() {
    if (state.ws) {
      const prev = state.ws;
      state.ws = null;
      try { prev.close(); } catch {}
    }
    if (state.wsReconnectTimer) {
      clearTimeout(state.wsReconnectTimer);
      state.wsReconnectTimer = null;
    }
    if (state.wsConnectTimer) {
      clearTimeout(state.wsConnectTimer);
      state.wsConnectTimer = null;
    }
    if (state.wsPingTimer) {
      clearInterval(state.wsPingTimer);
      state.wsPingTimer = null;
    }
    const effBase = getEffectiveHostUrl();
    if (!effBase || !state.host?.token) return;

    const wsBase = effBase.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    const wsUrl = `${wsBase}/ws?token=${encodeURIComponent(state.host.token)}`;
    const ws = new WebSocket(wsUrl);
    state.ws = ws;

    // Prevent WebSocket CONNECTING from hanging 30-75s on an unreachable LAN IP when on 4G!
    const openTimeoutMs = isPrivateLanUrl(effBase) ? 3500 : 8500;
    state.wsConnectTimer = setTimeout(() => {
      state.wsConnectTimer = null;
      if (state.ws === ws && ws.readyState === 0) {
        try { ws.close(); } catch {}
      }
    }, openTimeoutMs);

    ws.onopen = () => {
      if (state.wsConnectTimer) {
        clearTimeout(state.wsConnectTimer);
        state.wsConnectTimer = null;
      }
      state.wsConnected = true;
      state.wsRetryMs = 1200;
      state.wsConsecutiveFails = 0;
      state.wsLastActivityAt = Date.now();
      rememberActiveHostGoodUrl(effBase);
      updateConnectionUI();
      flushOfflineOutbox().catch(() => {});
      // Client-side heartbeat detects half-open 4G/Cloudflare sockets quickly
      state.wsPingTimer = setInterval(() => {
        if (state.ws !== ws || ws.readyState !== 1) return;
        if (Date.now() - state.wsLastActivityAt > 20_000) {
          try { ws.close(); } catch {}
          return;
        }
        try { ws.send(JSON.stringify({ type: 'ping', ts: Date.now() })); } catch {}
      }, 10_000);
    };

    ws.onmessage = (e) => {
      state.wsLastActivityAt = Date.now();
      let data;
      try { data = JSON.parse(e.data); } catch { return; }
      handleWsEvent(data);
    };

    ws.onclose = () => {
      if (state.ws !== ws) return;
      if (state.wsConnectTimer) {
        clearTimeout(state.wsConnectTimer);
        state.wsConnectTimer = null;
      }
      if (state.wsPingTimer) {
        clearInterval(state.wsPingTimer);
        state.wsPingTimer = null;
      }
      state.wsConnected = false;
      state.wsConsecutiveFails++;
      updateConnectionUI();
      if (hasActiveStreamingInCurrentConv()) ensureActiveRunFallbackPoller();

      const h = state.host;
      const curEff = getEffectiveHostUrl();
      const altUrl = h && h.fallbackUrl ? (curEff === h.url ? h.fallbackUrl : h.url) : '';
      // Failover immediately on the VERY FIRST disconnect instead of waiting through multiple 40s timeouts!
      if (state.wsConsecutiveFails >= 1 && altUrl && altUrl !== curEff && !state.wsProbingAlt) {
        state.wsProbingAlt = true;
        probeFastLiveEndpoint([altUrl])
          .then((winner) => {
            if (winner && state.host?.id === h.id && !state.wsConnected) {
              rememberActiveHostGoodUrl(winner.url);
              state.wsConsecutiveFails = 0;
              state.wsRetryMs = 1200;
              const isLan = isPrivateLanUrl(winner.url);
              showToast(isLan ? '已自动切换至局域网直连链路' : '已自动切换至备用链路重连');
              connectWebSocket();
              syncActiveConversationFromServer(true);
            }
          })
          .catch(() => {})
          .finally(() => {
            state.wsProbingAlt = false;
          });
      }

      state.wsReconnectTimer = setTimeout(() => {
        state.wsRetryMs = Math.min(6_000, Math.round(state.wsRetryMs * 1.4));
        connectWebSocket();
        startOtherHostsForegroundWatcher();
      }, state.wsRetryMs);
    };

    ws.onerror = () => {
      try { ws.close(); } catch {}
    };
  }

  function handleWsEvent(evt) {
    if (!evt || !evt.event) return;
    if (evt.event === 'pong') return;
    if (evt.event === 'hello') {
      state.hostname = evt.hostname || state.hostname;
      state.activeRuns = evt.activeRuns || {};
      updateRunningIndicators();
      updateConnectionUI();
      if (hasActiveStreamingInCurrentConv() || (state.activeConv?.messages?.length > 0)) {
        syncActiveConversationFromServer(true);
      }
      if (state.sideChat.open) {
        loadSideChatThread(getSideChatScopeId(), true);
      } else if (state.activeConv?.id) {
        loadSideChatThread(getSideChatScopeId(), true);
      }
    } else if (evt.event === 'run:started') {
      const { convId, conversationId, runId, origin, title, prompt, userMsg, assistantMsg } = evt;
      state.activeRuns[convId] = { runId, convId, origin, title, startedAt: Date.now(), msg: assistantMsg };
      if (isActiveConvMatch(convId, conversationId)) {
        state.convSyncGen++;
        const resolvedUserMsg =
          userMsg ||
          (prompt
            ? { id: `desk-u-${runId}`, role: 'user', text: prompt, displayText: prompt, timestamp: Date.now() }
            : null);
        upsertTurnMessages(resolvedUserMsg, assistantMsg);
        renderFeed(true);
        ensureActiveRunFallbackPoller();
        syncOrchPolling();
      }
      updateRunningIndicators();
      refreshConversationsList();
    } else if (evt.event === 'run:event') {
      const { convId, conversationId, runId, msgSnapshot } = evt;
      if (state.activeRuns[convId] && msgSnapshot) {
        state.activeRuns[convId].msg = msgSnapshot;
      }
      if (isActiveConvMatch(convId, conversationId) && msgSnapshot) {
        const msgs = state.activeConv.messages || [];
        let idx = msgs.findIndex((m) => m.id === msgSnapshot.id);
        if (idx >= 0) {
          msgs[idx] = msgSnapshot;
        } else {
          state.convSyncGen++;
          msgs.push(msgSnapshot);
          idx = msgs.length - 1;
          // Missed run:started (so userMsg may be missing) -> pull authoritative snapshot once!
          if (runId && state.orphanSyncRunId !== runId) {
            state.orphanSyncRunId = runId;
            syncActiveConversationFromServer(true);
          }
        }
        scheduleStreamingPatch(msgSnapshot, idx);
      }
    } else if (evt.event === 'run:done') {
      const { convId, conversationId, runId, title, cancelled, error, preview, userMsg, msg } = evt;
      cancelPendingStreamingPatch();
      delete state.activeRuns[convId];
      if (conversationId) delete state.activeRuns[conversationId];
      if (state.activeConv?.id === convId && state.activeConv?.conversationId) {
        delete state.activeRuns[state.activeConv.conversationId];
      }
      if (isActiveConvMatch(convId, conversationId) && msg) {
        state.convSyncGen++;
        const hadAssistant = (state.activeConv.messages || []).some((m) => m.id === msg.id);
        upsertTurnMessages(userMsg || null, msg);
        const doneIdx = hadAssistant ? (state.activeConv.messages || []).findIndex((m) => m.id === msg.id) : -1;
        if (doneIdx < 0 || !patchStreamingMessage(msg, doneIdx)) {
          renderFeed(true);
        }
        if (!hadAssistant && !userMsg) {
          syncActiveConversationFromServer(true);
        }
      } else {
        state.unreadIds.add(convId);
      }
      updateRunningIndicators();
      refreshConversationsList();
      if (isActiveConvMatch(convId, conversationId)) {
        saveOfflineCacheSnapshot();
        processPendingSharePayload().catch(() => {});
        fetchOrchestrationState(true).finally(() => syncOrchPolling());
      } else {
        syncOrchPolling();
      }
      if (!cancelled) {
        refreshQuota();
        notifyTurnCompleted({ runId, convId, conversationId, title, preview, error, cancelled, msg });
      }
    } else if (evt.event === 'queue:updated') {
      if (Array.isArray(evt.queue) && evt.queue.length > 0) state.queues[evt.convId] = evt.queue;
      else delete state.queues[evt.convId];
      renderQueueBar();
    } else if (evt.event === 'conversations:updated') {
      refreshConversationsList();
    } else if (evt.event === 'quota:updated' && evt.quota) {
      state.quota = evt.quota;
      renderDrawerQuota();
      if ($('m-sheet').classList.contains('open') && state.sheetTab === 'status') {
        renderSheetContent();
      }
    } else if (evt.event === 'accounts:refresh-progress') {
      state.accountsRefreshProgress = evt.total ? { current: evt.current, total: evt.total } : null;
      if (Array.isArray(evt.accounts) && state.accountsState) {
        state.accountsState = { ...state.accountsState, accounts: evt.accounts };
      }
      renderDrawerAccountCard();
      if ($('m-accounts-modal')?.style.display === 'flex') {
        renderMobileAccountsModal();
      }
    } else if (evt.event === 'accounts:updated' && evt.state && evt.state.ok) {
      state.accountsRefreshProgress = null;
      state.accountsState = evt.state;
      renderDrawerAccountCard();
      if ($('m-accounts-modal')?.style.display === 'flex') {
        renderMobileAccountsModal();
      }
      if ($('m-sheet').classList.contains('open') && state.sheetTab === 'status') {
        renderSheetContent();
      }
    } else if (evt.event === 'models:updated' && Array.isArray(evt.models) && evt.models.length > 0) {
      state.models = evt.models;
      updateRunningIndicators();
      if ($('m-sheet').classList.contains('open') && (state.sheetTab === 'control' || state.sheetTab === 'orch')) {
        renderSheetContent(true);
      }
      if (state.sideChat.open) renderSideChatControls();
    } else if (evt.event === 'settings:updated' && evt.settings && typeof evt.settings === 'object') {
      const prevShowTools = Boolean(state.settings?.showToolSteps);
      state.settings = { ...state.settings, ...evt.settings };
      if (typeof evt.settings.orchestrationMode === 'boolean') {
        state.orchestrationMode = evt.settings.orchestrationMode;
      }
      updateOrchestrationUI();
      renderQuickChips();
      if (state.sideChat.open) renderSideChatControls();
      if (Boolean(state.settings.showToolSteps) !== prevShowTools) {
        state.userToggledStacks.clear();
        renderFeed(false);
      }
      if ($('m-sheet').classList.contains('open') && (state.sheetTab === 'control' || state.sheetTab === 'orch')) {
        renderSheetContent(true);
      }
    } else if (evt.event === 'templates:updated' && Array.isArray(evt.templates)) {
      state.promptTemplates = evt.templates;
      if ($('m-templates-modal')?.style.display === 'flex') renderTemplatesModalBody();
    } else if (evt.event === 'orchestration:updated' && evt.orchestration) {
      if (isActiveConvMatch(evt.convId, evt.swarmId)) {
        state.orchData = evt.orchestration;
        updateOrchestrationUI();
        if ($('m-sheet')?.classList.contains('open') && state.sheetTab === 'orch') {
          renderOrchSheetBody(true);
        }
        syncOrchPolling();
      }
    } else if (evt.event === 'orchestration:worker-done') {
      const msgTxt = evt.allDone
        ? `🏁 全部 Workers 已完成（最新：@${evt.from}）`
        : `✅ Worker @${evt.from} 已完成任务`;
      showToast(msgTxt);
      const targetConvId = evt.convId || (state.activeConv?.conversationId === evt.swarmId ? state.activeConv?.id : '') || '';
      const notifTitle = `Antigravity 编排 · ${evt.title || 'Swarm'}`;
      const notifBody = `${msgTxt}${evt.text ? `：${evt.text}` : ''}`;
      if (state.notifyEnabled && (document.hidden || state.notifyInForeground)) {
        if (Native && typeof Native.showNotification === 'function') {
          Native.showNotification(notifTitle, notifBody, targetConvId, state.host?.id || '');
        } else if (Native && typeof Native.notifyWithIdForHost === 'function') {
          Native.notifyWithIdForHost(`orch:${evt.swarmId || ''}:${evt.from || ''}:${Date.now()}`, notifTitle, notifBody, targetConvId, state.host?.id || '', false);
        } else if (!Native && 'Notification' in window && Notification.permission === 'granted') {
          try {
            const n = new Notification(notifTitle, { body: notifBody });
            n.onclick = () => {
              window.focus();
              if (targetConvId) openConversation(targetConvId);
            };
          } catch {}
        }
      }
    } else if (
      evt.event === 'sidechat:started' ||
      evt.event === 'sidechat:event' ||
      evt.event === 'sidechat:done' ||
      evt.event === 'sidechat:cleared'
    ) {
      handleSideChatWsEvent(evt);
    }
  }

  async function bootstrapAndEnter(host, save = true, editId = '', targetConvId = '', bootOpts = null) {
    const cleanUrl = String(host.url || '').trim().replace(/\/+$/, '');
    const cleanFallback = String(host.fallbackUrl || '').trim().replace(/\/+$/, '');
    const cleanToken = String(host.token || '').trim();
    if (!cleanUrl || !cleanToken) {
      throw new Error('请填写完整的电脑地址和安全配对码');
    }

    const prevHost = state.host;
    const prevEffUrl = state.activeHostEffectiveUrl;
    const isHostChanging = Boolean(prevHost && (prevHost.id !== host.id || prevHost.url !== cleanUrl));
    const hasFallback = Boolean(cleanFallback && cleanFallback !== cleanUrl);
    const extSignal = bootOpts?.signal || null;
    const isBoot = Boolean(bootOpts?.isBoot);

    // Probe target host BEFORE mutating state.host so concurrent old-host events never corrupt UI or leak tokens!
    // Use smart staggered parallel race between primary & fallback (prioritizing lastGoodUrl) so 4G cold starts succeed in 1 shot!
    let data;
    let effectiveUrl = cleanUrl;
    let usedFallback = false;
    const fetchAndValidateBootstrap = async (baseUrl, timeoutMs, signalOverride = extSignal) => {
      const resData = await apiFetch('/api/bootstrap', {
        baseUrl,
        token: cleanToken,
        timeoutMs,
        signal: signalOverride
      });
      if (!resData || resData.ok !== true || !Array.isArray(resData.models)) {
        throw new Error('电脑端初始化数据异常，请重试');
      }
      return resData;
    };
    const timeoutForUrl = (u) => {
      if (isPrivateLanUrl(u)) return hasFallback ? 2600 : (isBoot ? 3600 : 8000);
      return isBoot ? Math.max(7500, bootOpts?.timeoutMs || 7500) : 11000;
    };
    if (hasFallback) {
      const preferFallbackFirst = Boolean(host.lastGoodUrl && host.lastGoodUrl === cleanFallback);
      const firstUrl = preferFallbackFirst ? cleanFallback : cleanUrl;
      const secondUrl = preferFallbackFirst ? cleanUrl : cleanFallback;
      const staggerMs = isPrivateLanUrl(firstUrl) ? 350 : 0;

      const raceResult = await new Promise((resolve, reject) => {
        let settled = false;
        let failures = 0;
        let firstErr = null;
        let staggerTimer = null;
        const raceCtrls = [];

        const abortAll = () => {
          if (staggerTimer) { clearTimeout(staggerTimer); staggerTimer = null; }
          for (const c of raceCtrls) { try { c.abort(); } catch {} }
        };
        const onExtAbort = () => {
          if (settled) return;
          settled = true;
          abortAll();
          reject(new Error('已取消连接'));
        };
        if (extSignal) {
          if (extSignal.aborted) return onExtAbort();
          extSignal.addEventListener('abort', onExtAbort, { once: true });
        }
        const cleanupExt = () => {
          if (extSignal) extSignal.removeEventListener('abort', onExtAbort);
        };

        const launch = (urlToTry, isFb) => {
          if (settled) return;
          const c = typeof AbortController !== 'undefined' ? new AbortController() : null;
          if (c) raceCtrls.push(c);
          if (isFb && !preferFallbackFirst && typeof bootOpts?.onFallback === 'function') {
            bootOpts.onFallback(urlToTry);
          }
          fetchAndValidateBootstrap(urlToTry, timeoutForUrl(urlToTry), c?.signal || extSignal)
            .then((resData) => {
              if (settled) return;
              settled = true;
              cleanupExt();
              abortAll();
              resolve({ data: resData, url: urlToTry, usedFallback: isFb });
            })
            .catch((err) => {
              if (settled) return;
              failures++;
              if (!firstErr || /配对码|未授权|401|429/.test(String(err?.message || ''))) {
                firstErr = err;
              }
              // If first failed before stagger fired, launch second immediately!
              if (failures === 1 && staggerTimer) {
                clearTimeout(staggerTimer);
                staggerTimer = null;
                launch(secondUrl, secondUrl === cleanFallback);
                return;
              }
              if (failures >= 2) {
                settled = true;
                cleanupExt();
                abortAll();
                reject(firstErr || new Error('主地址与备用链路均无法连接'));
              }
            });
        };

        launch(firstUrl, firstUrl === cleanFallback);
        if (staggerMs > 0) {
          staggerTimer = setTimeout(() => {
            staggerTimer = null;
            launch(secondUrl, secondUrl === cleanFallback);
          }, staggerMs);
        } else {
          launch(secondUrl, secondUrl === cleanFallback);
        }
      });
      data = raceResult.data;
      effectiveUrl = raceResult.url;
      usedFallback = raceResult.usedFallback;
    } else {
      data = await fetchAndValidateBootstrap(cleanUrl, timeoutForUrl(cleanUrl));
    }
    if (extSignal?.aborted) throw new Error('已取消连接');

    try {
      if (isHostChanging) {
        teardownHostSession();
      }
      state.activeHostEffectiveUrl = effectiveUrl;
      // Auto-learn complementary LAN <-> Public/Tailscale fallback URL if host has no fallback yet
      let learnedFallback = cleanFallback;
      if (!learnedFallback && data.endpoints) {
        const ep = data.endpoints;
        const isPublicOrHttps = /^https:\/\//i.test(cleanUrl);
        const candidates = [];
        if (ep.publicUrl && ep.publicUrl !== cleanUrl) candidates.push(ep.publicUrl);
        if (ep.tailscaleUrl && ep.tailscaleUrl !== cleanUrl) candidates.push(ep.tailscaleUrl);
        if (isPublicOrHttps && Array.isArray(ep.lanUrls)) {
          for (const lu of ep.lanUrls) {
            if (lu && lu !== cleanUrl) candidates.push(lu);
          }
        }
        if (!isPublicOrHttps && ep.tunnelUrl && ep.tunnelUrl !== cleanUrl) {
          candidates.push(ep.tunnelUrl);
        }
        if (candidates.length > 0) {
          learnedFallback = String(candidates[0]).replace(/\/+$/, '');
        }
      }
      const shouldPersist = save || (Boolean(learnedFallback) && learnedFallback !== cleanFallback) || host.lastGoodUrl !== effectiveUrl;
      if (shouldPersist) {
        saveHostProfile(
          {
            id: host.id,
            url: cleanUrl,
            fallbackUrl: learnedFallback,
            lastGoodUrl: effectiveUrl,
            token: cleanToken,
            label: host.label || data.systemInfo?.label || data.hostname || cleanUrl.replace(/^https?:\/\//i, ''),
            color: host.color,
            hostname: data.hostname || ''
          },
          editId
        );
      } else {
        state.host = ensureHostId({ ...host, url: cleanUrl, fallbackUrl: learnedFallback, lastGoodUrl: effectiveUrl, token: cleanToken, hostname: data.hostname || host.hostname || '' });
        persistHostsState();
      }
      state.hostname = data.hostname || '';
      state.agyVersion = data.agyVersion || '';
      state.settings = data.settings || {};
      state.orchestrationMode = Boolean(state.settings.orchestrationMode);
      state.models = data.models || [];
      state.skills = data.skills || [];
      state.promptTemplates = data.promptTemplates || [];
      state.conversations = data.conversations || [];
      state.activeRuns = data.activeRuns || {};
      state.queues = data.queues || {};
      state.quota = data.quota || null;
      state.apkAvailable = Boolean(data.apkAvailable);
      state.lastUpdateCheckAt = 0;

      if (data.systemInfo && state.host?.id) {
        state.hostStatus[state.host.id] = {
          ...(state.hostStatus[state.host.id] || {}),
          state: 'online',
          usedFallback,
          ...data.systemInfo,
          activeCount: data.systemInfo.activeRunCount ?? Object.keys(state.activeRuns || {}).length
        };
      }

      if (!Native && state.apkAvailable) {
        const dlBtn = $('btn-d-download-apk');
        dlBtn.style.display = 'inline-flex';
        dlBtn.href = `${getEffectiveHostUrl()}/download/app.apk?token=${encodeURIComponent(state.host.token)}`;
      }
      if (!Native) {
        let openAppLink = document.getElementById('btn-d-open-app');
        if (!openAppLink) {
          openAppLink = document.createElement('a');
          openAppLink.id = 'btn-d-open-app';
          openAppLink.className = 'd-foot-btn';
          openAppLink.textContent = '在 App 中打开';
          $('btn-d-theme').parentElement.appendChild(openAppLink);
        }
        openAppLink.href = `antigravity://pair?url=${encodeURIComponent(getEffectiveHostUrl())}&token=${encodeURIComponent(state.host.token)}`;
      }

      state.offlineMode = false;
      stopOfflineRetryPoller();
      showChatView();
      renderQuickChips();
      const desiredConv = targetConvId || getActiveHostLastConv();
      if (desiredConv && state.conversations.some((c) => c.id === desiredConv)) {
        await openConversation(desiredConv);
      } else {
        createNewChat(false);
      }
      saveOfflineCacheSnapshot();
      processPendingSharePayload().catch(() => {});
      renderDrawerList();
      renderDrawerAccountCard();
      renderDrawerQuota();
      renderDrawerHostSwitcher();
      updateRunningIndicators();
      refreshMobileAccounts(true);
      syncNativeBackgroundConfig();
      if (Native && state.keepAlive && typeof Native.setKeepAlive === 'function') {
        Native.setKeepAlive(true);
      }
      connectWebSocket();
      startOtherHostsForegroundWatcher();
      renderOutboxBar();
      flushOfflineOutbox().catch(() => {});
      syncOrchPolling();
      if (usedFallback) {
        showToast(`主地址不可达，已自动通过备用链路连接「${state.host.label}」`);
      }
      if (data.appVersion) {
        checkForUpdates(false, { ok: true, ...data.appVersion });
      } else {
        checkForUpdates(false);
      }
      return data;
    } catch (err) {
      state.host = prevHost;
      state.activeHostEffectiveUrl = prevEffUrl;
      throw err;
    }
  }

  async function refreshConversationsList() {
    try {
      const res = await apiFetch('/api/conversations');
      state.conversations = res.conversations || [];
      if (res.activeRuns) state.activeRuns = res.activeRuns;
      renderDrawerList();
      updateRunningIndicators();
    } catch {}
  }

  let metaRefreshInFlight = false;
  async function refreshBootstrapMeta(forceModels = false) {
    if (metaRefreshInFlight || !state.host?.url) return;
    metaRefreshInFlight = true;
    try {
      const data = await apiFetch('/api/bootstrap', { timeoutMs: 10000 });
      if (data && data.ok) {
        if (Array.isArray(data.models) && data.models.length > 0) state.models = data.models;
        if (data.settings && typeof data.settings === 'object') {
          state.settings = { ...state.settings, ...data.settings };
          if (typeof state.settings.orchestrationMode === 'boolean') {
            state.orchestrationMode = state.settings.orchestrationMode;
          }
        }
        if (Array.isArray(data.skills)) state.skills = data.skills;
        if (data.quota) {
          state.quota = data.quota;
          renderDrawerQuota();
        }
        updateOrchestrationUI();
        renderQuickChips();
      }
      if (forceModels) {
        try {
          const mRes = await apiFetch('/api/models?refresh=1', { timeoutMs: 15000 });
          if (mRes && Array.isArray(mRes.models) && mRes.models.length > 0) {
            state.models = mRes.models;
          }
        } catch {}
      }
      updateRunningIndicators();
      if (state.sideChat.open) renderSideChatControls();
      if ($('m-sheet').classList.contains('open') && (state.sheetTab === 'control' || state.sheetTab === 'orch')) {
        renderSheetContent(true);
      }
    } catch {
    } finally {
      metaRefreshInFlight = false;
    }
  }

  async function refreshQuota() {
    try {
      const res = await apiFetch('/api/quota');
      if (res.quota) {
        state.quota = res.quota;
        renderDrawerQuota();
        if ($('m-sheet').classList.contains('open') && state.sheetTab === 'status') {
          renderSheetContent();
        }
      }
    } catch {}
  }

  // =========================================================================
  // Conversations, Rendering & Composer
  // =========================================================================
  function draftKeyFor(cid) {
    return `${state.host?.id || 'default'}::${cid || ''}`;
  }

  function loadPersistedDrafts() {
    try {
      const raw = prefGet(STORAGE_DRAFTS_KEY);
      const obj = raw ? JSON.parse(raw) : {};
      if (obj && typeof obj === 'object') state.drafts = obj;
    } catch {
      state.drafts = {};
    }
  }

  function persistDrafts() {
    try {
      const keys = Object.keys(state.drafts);
      if (keys.length > 20) {
        for (const k of keys.slice(0, keys.length - 20)) delete state.drafts[k];
      }
      prefSet(STORAGE_DRAFTS_KEY, JSON.stringify(state.drafts));
    } catch {}
  }

  function saveCurrentDraft() {
    if (state._draftSaveTimer) {
      clearTimeout(state._draftSaveTimer);
      state._draftSaveTimer = null;
    }
    const cid = state.activeConv?.id;
    const input = $('m-prompt-input');
    if (!cid || !input) return;
    const key = draftKeyFor(cid);
    if (input.value) state.drafts[key] = input.value;
    else delete state.drafts[key];
    persistDrafts();
  }

  function scheduleSaveDraft() {
    if (state._draftSaveTimer) clearTimeout(state._draftSaveTimer);
    state._draftSaveTimer = setTimeout(() => {
      state._draftSaveTimer = null;
      saveCurrentDraft();
    }, 350);
  }

  function restoreDraftForConv(cid) {
    const input = $('m-prompt-input');
    if (!input) return;
    input.value = (cid && state.drafts[draftKeyFor(cid)]) || '';
    autoResizeInput();
    syncComposerTypingState();
    hideSlashMenu();
  }

  function exportActiveConversationMarkdown() {
    const conv = state.activeConv;
    if (!conv || !Array.isArray(conv.messages) || conv.messages.length === 0) {
      showToast('当前对话暂无可导出的消息', true);
      return;
    }
    const header = [
      `# ${conv.title || 'Antigravity 对话记录'}`,
      `- 电脑：${state.host?.label || state.hostname || 'PC'}`,
      conv.cwd ? `- 工作区：\`${conv.cwd}\`` : '',
      `- 导出时间：${new Date().toLocaleString('zh-CN')}`,
      '',
      '---',
      ''
    ].filter(Boolean).join('\n');
    const body = conv.messages
      .map((m) => {
        if (m.role === 'user') {
          return `## 👤 用户\n\n${m.displayText ?? m.text ?? ''}`;
        }
        const text = (Array.isArray(m.blocks) ? m.blocks : [])
          .filter((b) => b.type === 'text' && b.text)
          .map((b) => b.text)
          .join('\n\n') || m.text || (m.error ? `> 错误：${m.error}` : '');
        return `## 🤖 Antigravity\n\n${text}`;
      })
      .join('\n\n---\n\n');
    copyText(`${header}${body}`);
    showToast('已复制完整 Markdown 对话到剪贴板');
  }

  function createNewChat(closeDrawerFlag = true, opts = {}) {
    const prevConv = state.activeConv;
    const isInteractive = Boolean(opts && opts.interactive);
    const alreadyBlank = Boolean(
      prevConv &&
      (!Array.isArray(prevConv.messages) || prevConv.messages.length === 0) &&
      !prevConv.conversationId
    );
    if (isInteractive && alreadyBlank) {
      if (closeDrawerFlag) closeDrawer();
      closeInChatFind();
      closeOutlineModal();
      if (Native && typeof Native.vibrate === 'function') {
        try { Native.vibrate(12); } catch {}
      }
      const inp = $('m-prompt-input');
      const hasDraft = Boolean((inp && inp.value.trim()) || (state.attachedImages && state.attachedImages.length > 0));
      showToast(hasDraft ? '当前已是新对话，点击右下角发送即可' : '当前已是新对话，可直接输入提问');
      if (inp) {
        try { inp.focus(); } catch {}
      }
      return;
    }

    saveCurrentDraft();
    closeInChatFind();
    closeOutlineModal();
    state.convSyncGen++;
    state.feedLimit = 30;
    state.convStartIndex = 0;
    state.convTotalMessages = 0;
    state.convOutline = [];
    state.loadingOlderMsgs = false;
    state.expandedInlineWorkers.clear();
    state.inlineSteerDrafts = {};
    state.chatOrchSig = '';
    state.activeConv = {
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      conversationId: null,
      title: '新对话',
      model: state.settings.model || state.models[0]?.id || '',
      cwd: state.settings.cwd || '',
      messages: []
    };
    state.attachedImages = [];
    state.orchData = null;
    updateOrchestrationUI();
    saveActiveHostLastConv('');
    restoreDraftForConv(state.activeConv.id);
    renderAttachments();
    renderQueueBar();
    renderOutboxBar();
    updateRunningIndicators();
    renderFeed(false);
    renderDrawerList();
    syncNativeBackgroundConfig();
    syncOrchPolling();
    if (state.sideChat.scopeMode === 'conv') {
      state.sideChat.quoteText = '';
      if (state.sideChat.open) {
        restoreSideChatDraft(getSideChatScopeId());
        renderSideChatControls();
        renderSideChatFeed(true);
      }
    }
    if (closeDrawerFlag) closeDrawer();
    if (isInteractive) {
      if (Native && typeof Native.vibrate === 'function') {
        try { Native.vibrate(15); } catch {}
      }
      showToast('已新建空白对话');
      const inp = $('m-prompt-input');
      if (inp) {
        try { inp.focus(); } catch {}
      }
    }
  }

  async function openConversation(id) {
    const prevId = state.activeConv?.id;
    if (state.sideChat.open) saveSideChatDraft();
    saveCurrentDraft();
    closeDrawer();
    state.unreadIds.delete(id);
    state.feedLimit = 30;
    state.convStartIndex = 0;
    state.convTotalMessages = 0;
    state.convOutline = [];
    state.loadingOlderMsgs = false;
    if (prevId !== id) {
      state.expandedInlineWorkers.clear();
      state.inlineSteerDrafts = {};
      state.chatOrchSig = '';
      state.sideChat.quoteText = '';
    }
    if (state.offlineMode) {
      const cache = getOfflineCacheForHost(state.host?.id);
      const cached = cache?.convDetails?.[id];
      if (cached) {
        state.activeConv = cached;
        renderFeed(false);
        scrollFeedToBottom();
        updateRunningIndicators();
        renderOutboxBar();
        renderDrawerList();
        if (state.sideChat.open) {
          restoreSideChatDraft(getSideChatScopeId());
          renderSideChatControls();
          renderSideChatFeed(true);
        }
      } else {
        showToast('该对话暂无离线内容缓存（仅缓存最近打开过的对话）', true);
      }
      return;
    }
    const myGen = ++state.convSyncGen;
    try {
      const res = await apiFetch(`/api/conversations/${encodeURIComponent(id)}?limit=30`);
      if (myGen !== state.convSyncGen || !res.conversation) return;
      state.activeConv = res.conversation;
      state.convStartIndex = Number(res.pagination?.startIndex) || 0;
      state.convTotalMessages = Number(res.pagination?.totalMessages) || (res.conversation.messages?.length || 0);
      state.convOutline = Array.isArray(res.outline) ? res.outline : [];
      state.feedLimit = Math.max(30, res.conversation.messages?.length || 30);
      state.orchData = null;
      updateOrchestrationUI();
      saveActiveHostLastConv(res.conversation.id || id);
      restoreDraftForConv(id);
      if (state.sideChat.scopeMode === 'conv') {
        if (state.sideChat.open) {
          restoreSideChatDraft(getSideChatScopeId());
          renderSideChatControls();
          renderSideChatFeed(true);
        }
        loadSideChatThread(getSideChatScopeId(), !state.sideChat.open);
      }
      if (res.isRunning) {
        const lastA = [...(res.conversation.messages || [])].reverse().find((m) => m.role === 'assistant');
        state.activeRuns[id] = state.activeRuns[id] || { convId: id, startedAt: Date.now(), msg: lastA || null };
      } else {
        delete state.activeRuns[id];
      }
      if (Array.isArray(res.queue) && res.queue.length > 0) state.queues[id] = res.queue;
      else delete state.queues[id];
      renderQueueBar();
      renderOutboxBar();
      updateRunningIndicators();
      renderFeed(false);
      scrollFeedToBottom();
      renderDrawerList();
      saveOfflineCacheSnapshot();
      processPendingSharePayload().catch(() => {});
      fetchOrchestrationState(true).finally(() => syncOrchPolling());
      syncNativeBackgroundConfig();
      if (res.isRunning || hasActiveStreamingInCurrentConv()) {
        ensureActiveRunFallbackPoller();
        syncOrchPolling();
      }
    } catch (err) {
      showToast(`打开对话失败：${err.message}`, true);
    }
  }

  function computeContextInfo() {
    const conv = state.activeConv;
    const modelId = conv?.model || state.settings.model || '';
    const srvSum = state.convStartIndex > 0 && conv?._serverContextSummary ? conv._serverContextSummary : null;
    let latest = srvSum ? (srvSum.latestContext || 0) : 0;
    let compacted = srvSum ? Boolean(srvSum.compacted) : false;
    let totalIn = srvSum ? (srvSum.totalIn || 0) : 0;
    let totalOut = srvSum ? (srvSum.totalOut || 0) : 0;
    let totalCache = srvSum ? (srvSum.totalCache || 0) : 0;
    for (const m of conv?.messages || []) {
      if (m.role !== 'assistant') continue;
      if (!srvSum && m.usage) {
        totalIn += m.usage.input_tokens || 0;
        totalOut += m.usage.output_tokens || 0;
        totalCache += m.usage.cache_read_tokens || 0;
      }
      if (typeof m.contextTokens === 'number' && m.contextTokens > 0) {
        latest = m.contextTokens;
        compacted = Boolean(m.contextCompacted);
      } else if (m.usage) {
        const est = (m.usage.cache_read_tokens || 0) > 0
          ? Math.max(m.usage.cache_read_tokens || 0, m.usage.input_tokens || 0) + (m.usage.output_tokens || 0)
          : (m.usage.input_tokens || 0) + (m.usage.output_tokens || 0);
        if (est > 0) latest = est;
      }
    }
    const limit = modelCtxLimit(modelId, latest);
    const ratio = limit > 0 ? Math.min(1, latest / limit) : 0;
    const pct = ratio * 100;
    return { modelId, latest, compacted, limit, ratio, pct, totalIn, totalOut, totalCache };
  }

  function updateContextRing() {
    const info = computeContextInfo();
    const btn = $('btn-m-ctx');
    const fg = $('m-ctx-ring');
    const txt = $('m-ctx-pct');
    const circ = 43.9823;
    const vis = info.latest > 0 ? Math.max(0.03, info.ratio) : 0;
    fg.setAttribute('stroke-dashoffset', (circ * (1 - vis)).toFixed(2));
    txt.textContent = info.latest > 0 && info.pct < 1 ? '<1%' : `${Math.round(info.pct)}%`;
    btn.classList.remove('level-ok', 'level-warn', 'level-high');
    btn.classList.add(info.pct >= 80 ? 'level-high' : info.pct >= 50 ? 'level-warn' : 'level-ok');
  }

  function updateRunningIndicators() {
    const runCount = Object.keys(state.activeRuns).length;
    const badge = $('m-running-badge');
    badge.style.display = runCount > 0 ? 'inline-flex' : 'none';
    badge.textContent = String(runCount);

    const conv = state.activeConv;
    $('m-chat-title').textContent = conv?.title || '新对话';
    const isBusy = Boolean(conv && (state.activeRuns[conv.id] || (conv.conversationId && state.activeRuns[conv.conversationId])));
    $('btn-m-stop').style.display = isBusy ? 'inline-flex' : 'none';
    $('btn-m-send').classList.toggle('queue-mode', isBusy);
    syncLiveElapsedTicker();
    updateContextRing();
    updateConnectionUI();
  }

  function syncLiveElapsedTicker() {
    const busy = hasActiveStreamingInCurrentConv();
    if (busy && !state.liveTickTimer) {
      state.liveTickTimer = setInterval(() => {
        if (!hasActiveStreamingInCurrentConv()) {
          clearInterval(state.liveTickTimer);
          state.liveTickTimer = null;
          return;
        }
        const conv = state.activeConv;
        const run = conv ? (state.activeRuns[conv.id] || (conv.conversationId && state.activeRuns[conv.conversationId])) : null;
        const startedAt = run?.startedAt || 0;
        if (!startedAt) return;
        const el = document.querySelector('.m-stream-elapsed');
        if (el) el.textContent = `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
      }, 300);
    } else if (!busy && state.liveTickTimer) {
      clearInterval(state.liveTickTimer);
      state.liveTickTimer = null;
    }
  }

  function buildToolDiff(tool) {
    const p = tool?.parameters;
    if (!p || typeof p !== 'object') return '';
    const chunks = [];
    if (typeof p.Target === 'string' && typeof p.Replacement === 'string') {
      chunks.push({ before: p.Target, after: p.Replacement });
    } else if (typeof p.TargetContent === 'string' && typeof p.ReplacementContent === 'string') {
      chunks.push({ before: p.TargetContent, after: p.ReplacementContent });
    }
    if (chunks.length === 0) return '';
    return `<div class="diff-box">${chunks
      .map(
        (ch) =>
          ch.before.split(/\r?\n/).slice(0, 20).map((l) => `<div class="diff-l diff-del">- ${esc(l)}</div>`).join('') +
          ch.after.split(/\r?\n/).slice(0, 20).map((l) => `<div class="diff-l diff-add">+ ${esc(l)}</div>`).join('')
      )
      .join('')}</div>`;
  }

  function toolSummary(tool) {
    const p = tool?.parameters;
    if (!p) return '';
    if (typeof p === 'string') return p;
    if (p.toolSummary) return p.toolSummary;
    if (p.CommandLine) return p.CommandLine;
    if (p.Path) return shortName(p.Path);
    if (p.TargetFile) return shortName(p.TargetFile);
    if (p.Query || p.query) return p.Query || p.query;
    return '';
  }

  function toolCat(name) {
    const n = String(name || '').toLowerCase();
    if (/command|terminal|bash|shell/.test(n)) return { cls: 'k-term', lbl: '终端' };
    if (/edit|write|replace|patch/.test(n)) return { cls: 'k-edit', lbl: '编辑' };
    if (/read|view|list_dir|file/.test(n)) return { cls: 'k-read', lbl: '文件' };
    return { cls: '', lbl: '工具' };
  }

  function fastTextSig(str) {
    const s = String(str || '');
    let h = 2166136261;
    const step = s.length > 256 ? Math.floor(s.length / 64) : 1;
    for (let i = 0; i < s.length; i += step) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${s.length}:${h >>> 0}`;
  }

  function isUpdateStepsTool(tool) {
    return /^(?:[a-z0-9_]+:)?update_steps$/i.test(String(tool?.name || '').trim());
  }

  function extractMobileStepsFromTool(tool) {
    if (!tool || !isUpdateStepsTool(tool)) return null;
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
    const valid = new Set(['done', 'in_progress', 'pending', 'failed', 'skipped']);
    const out = rawSteps
      .filter((s) => s && typeof s === 'object' && String(s.title || '').trim())
      .map((s) => {
        const st = String(s.status || 'pending').toLowerCase().trim();
        return { title: String(s.title || '').trim(), status: valid.has(st) ? st : 'pending' };
      });
    return out.length > 0 ? out : null;
  }

  function getLatestMobileMessageSteps(msg, blocks) {
    let latest = null;
    let firstIdx = -1;
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i]?.type !== 'tool') continue;
      const steps = extractMobileStepsFromTool(blocks[i].tool);
      if (steps) {
        if (firstIdx < 0) firstIdx = i;
        latest = steps;
      }
    }
    if (!latest && Array.isArray(msg?.tools)) {
      for (const t of msg.tools) {
        const steps = extractMobileStepsFromTool(t);
        if (steps) latest = steps;
      }
    }
    return latest ? { steps: latest, firstIdx } : null;
  }

  function hasMobileCompletedNormalReply(msg, blocks) {
    if (!msg || msg.streaming || msg.error) return false;
    const textParts = [];
    if (Array.isArray(blocks) && blocks.length > 0) {
      for (const b of blocks) {
        if (b && b.type === 'text' && b.text) textParts.push(b.text);
      }
    }
    const plain = (textParts.length > 0 ? textParts.join('\n') : String(msg.text || '')).trim();
    if (!plain) return false;
    if (/已手动停止生成/.test(plain)) return false;
    return true;
  }

  function renderMobileTaskStepsCard(steps, blockKey, isStreaming, isCollapsed, sig, isReplied = false) {
    const total = steps.length;
    const doneCnt = steps.filter((s) => s.status === 'done').length;
    const skippedCnt = steps.filter((s) => s.status === 'skipped').length;
    const failedCnt = steps.filter((s) => s.status === 'failed').length;
    const inProgCnt = steps.filter((s) => s.status === 'in_progress').length;
    const completedCnt = doneCnt + skippedCnt;
    const allDone = completedCnt >= total && failedCnt === 0 && inProgCnt === 0;
    const isRepliedUnsynced = Boolean(!isStreaming && isReplied && !allDone && failedCnt === 0);
    const pct = total > 0 ? Math.round((completedCnt / total) * 100) : 0;
    const headTitle = allDone ? '执行步骤' : isStreaming && inProgCnt > 0 ? '正在执行' : '执行步骤';
    const pillTxt = allDone
      ? `已完成 ${total}/${total}`
      : failedCnt > 0
      ? `已完成 ${completedCnt}/${total} · ${failedCnt} 异常`
      : isRepliedUnsynced
      ? `本轮已回复 · 清单停在 ${completedCnt}/${total}`
      : `已完成 ${completedCnt}/${total}`;
    const pillCls = allDone ? ' is-done' : failedCnt > 0 ? ' is-fail' : isRepliedUnsynced ? ' is-settled' : '';
    const rows = steps
      .map((s, idx) => {
        const st = s.status;
        let icon = '<span class="m-ts-icon st-pending"></span>';
        let badge = '';
        let itemExtra = '';
        if (st === 'done') icon = '<span class="m-ts-icon st-done">✓</span>';
        else if (st === 'in_progress') {
          if (isStreaming) {
            icon = '<span class="m-ts-icon st-running"><span class="m-ts-spin"></span></span>';
            badge = '<span class="m-ts-badge st-running">进行中</span>';
          } else if (isRepliedUnsynced) {
            itemExtra = ' is-settled';
            icon = '<span class="m-ts-icon st-settled"></span>';
            badge = '<span class="m-ts-badge st-settled">未同步</span>';
          } else {
            icon = '<span class="m-ts-icon st-paused"></span>';
            badge = '<span class="m-ts-badge st-running">未完结</span>';
          }
        } else if (st === 'failed') {
          icon = '<span class="m-ts-icon st-failed">✕</span>';
          badge = '<span class="m-ts-badge st-failed">失败</span>';
        } else if (st === 'skipped') {
          icon = '<span class="m-ts-icon st-skipped">—</span>';
          badge = '<span class="m-ts-badge st-skipped">已跳过</span>';
        }
        return `<div class="m-ts-item st-${esc(st)}${itemExtra}">${icon}<span class="m-ts-idx">${idx + 1}.</span><span class="m-ts-title">${esc(s.title)}</span>${badge}</div>`;
      })
      .join('');
    return `<div class="m-task-steps-card${allDone ? ' is-complete' : ''}${isRepliedUnsynced ? ' is-settled' : ''}${isCollapsed ? ' collapsed' : ''}" data-steps-key="${esc(blockKey)}" data-block-key="${esc(blockKey)}" data-block-sig="${esc(sig)}">
      <div class="m-ts-head" data-toggle-steps="1">
        <div class="m-ts-head-left">
          <span class="m-ts-title-hdr">${esc(headTitle)}</span>
          <span class="m-ts-pill${pillCls}">${esc(pillTxt)}</span>
        </div>
        <button class="m-ts-toggle" data-toggle-steps="1" type="button">${isCollapsed ? '展开' : '收起'}</button>
      </div>
      <div class="m-ts-track"><div class="m-ts-fill${allDone ? ' is-done' : isRepliedUnsynced ? ' is-settled' : ''}" style="width:${pct}%"></div></div>
      <div class="m-ts-list">${rows}</div>
    </div>`;
  }

  function buildBlockSegments(msg, openKeys) {
    const blocks = Array.isArray(msg.blocks) && msg.blocks.length > 0
      ? msg.blocks
      : msg.text
      ? [{ type: 'text', text: msg.text }]
      : [];

    const defaultShowTools = Boolean(state.settings?.showToolSteps);
    const stepsInfo = getLatestMobileMessageSteps(msg, blocks);
    const segments = [];
    let stepsEmitted = false;

    const pushStepsSeg = () => {
      if (!stepsInfo || stepsEmitted) return;
      stepsEmitted = true;
      const stepsKey = `${msg.id || 'm'}-steps`;
      const isReplied = hasMobileCompletedNormalReply(msg, blocks);
      const completedCnt = stepsInfo.steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
      const failedCnt = stepsInfo.steps.filter((s) => s.status === 'failed').length;
      const inProgCnt = stepsInfo.steps.filter((s) => s.status === 'in_progress').length;
      const allDone = completedCnt >= stepsInfo.steps.length && failedCnt === 0 && inProgCnt === 0;
      const isRepliedUnsynced = Boolean(!msg.streaming && isReplied && !allDone && failedCnt === 0);
      const isCollapsed = state.userCollapsedSteps.has(stepsKey)
        ? Boolean(state.userCollapsedSteps.get(stepsKey))
        : isRepliedUnsynced;
      const sig = `${msg.streaming ? 1 : 0}|${isReplied ? 1 : 0}|${isCollapsed ? 1 : 0}|` + stepsInfo.steps.map((s) => `${s.status}:${s.title}`).join('||');
      segments.push({
        key: stepsKey,
        sig,
        renderHtml: () => renderMobileTaskStepsCard(stepsInfo.steps, stepsKey, Boolean(msg.streaming), isCollapsed, sig, isReplied)
      });
    };

    const pushThinkSeg = (cardKey, textVal, previewSource, thinkCount) => {
      const sig = `${thinkCount}|${fastTextSig(textVal)}`;
      segments.push({
        key: cardKey,
        sig,
        renderHtml: (localOpenKeys) => {
          const keys = localOpenKeys || openKeys;
          const isOpen = keys && keys.has(cardKey);
          const rawPrev = previewSource || textVal;
          const prev = rawPrev.replace(/\s+/g, ' ').slice(0, 50);
          return `<div class="think-card${isOpen ? ' open' : ''}" data-card-key="${esc(cardKey)}" data-block-key="${esc(cardKey)}" data-block-sig="${esc(sig)}">
            <div class="think-head">
              <span class="think-title">${thinkCount > 1 ? `思考过程 (${thinkCount} 段)` : '思考过程'}</span>
              <span class="think-prev">${esc(prev)}${rawPrev.length > 50 ? '…' : ''}</span>
            </div>
            <div class="think-body">${esc(textVal)}</div>
          </div>`;
        }
      });
    };

    const pushToolGroupSeg = (stackKey, group, quiet) => {
      const isExpanded = state.userToggledStacks.has(stackKey)
        ? Boolean(state.userToggledStacks.get(stackKey))
        : defaultShowTools;
      const sig = `${quiet ? 1 : 0}|${isExpanded ? 1 : 0}|` + group.map(({ tool: t }) => `${t.name || ''}:${t.state || ''}:${t.duration || 0}:${(t.output || '').length}`).join(',');
      segments.push({
        key: stackKey,
        sig,
        renderHtml: (localOpenKeys) => {
          const keys = localOpenKeys || openKeys;
          const hasActive = group.some((g) => g.tool.state === 'ACTIVE');
          const collapse = !isExpanded;
          const cardsHtml = group
            .map(({ tool: t, bIdx }) => {
              const c = toolCat(t.name);
              const isAct = t.state === 'ACTIVE';
              const cardKey = `${msg.id || 'm'}-tool-${bIdx}`;
              const isOpen = keys && keys.has(cardKey);
              const diff = buildToolDiff(t);
              const toolFile = t.parameters && typeof t.parameters === 'object' ? (t.parameters.Path || t.parameters.TargetFile || '') : '';
              const previewBtn = toolFile
                ? `<button class="tool-preview-btn" data-preview-file="${esc(toolFile)}" type="button">预览</button>`
                : '';
              const params = !diff && t.parameters ? `<pre>${esc(JSON.stringify(t.parameters, null, 2).slice(0, 1500))}</pre>` : '';
              const output = t.output ? `<div style="margin-top:6px;opacity:.85">${esc(String(t.output).slice(0, 2000))}</div>` : '';
              return `<div class="tool-card${isOpen ? ' open' : ''}" data-card-key="${esc(cardKey)}">
                <div class="tool-head">
                  ${isAct ? '<span class="tool-spin"></span>' : '<span class="tool-done">✓</span>'}
                  <span class="tool-badge ${c.cls}">${c.lbl}</span>
                  <span class="tool-name">${esc(t.name || 'tool')}</span>
                  <span class="tool-sum">${esc(toolSummary(t))}</span>
                  ${previewBtn}
                  ${t.duration ? `<span class="tool-dur">${t.duration.toFixed(1)}s</span>` : ''}
                </div>
                <div class="tool-body">${diff}${params}${output || '（无输出）'}</div>
              </div>`;
            })
            .join('');
          const lastT = group[group.length - 1]?.tool;
          const lastSum = lastT ? toolSummary(lastT) : '';
          const barTitle = quiet
            ? hasActive
              ? `底层操作执行中 (${group.length}${lastSum ? ` · ${lastSum.slice(0, 20)}` : ''})…`
              : `底层操作 · ${group.length} 项`
            : hasActive
            ? `⏳ 正在执行工具 (${group.length}${lastSum ? ` · ${lastSum.slice(0, 22)}` : ''})…`
            : `🔧 已执行 ${group.length} 个工具步骤`;
          const bar = `<div class="tool-stack-bar" data-toggle-stack="1" style="cursor:pointer">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(barTitle)}</span>
            <button class="tool-stack-btn" data-toggle-stack="1" type="button">${collapse ? (quiet ? '查看细节' : hasActive ? '查看步骤' : `展开 ${group.length} 步`) : '收起'}</button>
          </div>`;
          return `<div class="tool-stack${quiet ? ' is-quiet' : ''}${collapse ? ' collapsed' : ''}" data-stack-key="${esc(stackKey)}" data-block-key="${esc(stackKey)}" data-block-sig="${esc(sig)}">${bar}${cardsHtml}</div>`;
        }
      });
    };

    let i = 0;
    while (i < blocks.length) {
      const b = blocks[i];
      if (!defaultShowTools && (b.type === 'thinking' || b.type === 'tool')) {
        const phaseStart = i;
        const thinkTexts = [];
        const rawTools = [];
        let hasFirstSteps = false;
        while (i < blocks.length && (blocks[i].type === 'thinking' || blocks[i].type === 'tool')) {
          const cur = blocks[i];
          if (cur.type === 'thinking' && cur.text) {
            const t = String(cur.text).trim();
            if (t) thinkTexts.push(t);
          } else if (cur.type === 'tool') {
            if (isUpdateStepsTool(cur.tool)) {
              if (stepsInfo && i === stepsInfo.firstIdx) hasFirstSteps = true;
            } else {
              rawTools.push({ tool: cur.tool || {}, bIdx: i });
            }
          }
          i++;
        }
        if (thinkTexts.length > 0) {
          pushThinkSeg(`${msg.id || 'm'}-pthink-${phaseStart}`, thinkTexts.join('\n\n'), thinkTexts[thinkTexts.length - 1], thinkTexts.length);
        }
        if (hasFirstSteps) pushStepsSeg();
        if (rawTools.length > 0) pushToolGroupSeg(`${msg.id || 'm'}-pst-${phaseStart}`, rawTools, true);
      } else if (b.type === 'tool') {
        const groupStart = i;
        const group = [];
        let hasFirstSteps = false;
        while (i < blocks.length && blocks[i].type === 'tool') {
          if (isUpdateStepsTool(blocks[i].tool)) {
            if (stepsInfo && i === stepsInfo.firstIdx) hasFirstSteps = true;
          } else {
            group.push({ tool: blocks[i].tool || {}, bIdx: i });
          }
          i++;
        }
        if (hasFirstSteps) pushStepsSeg();
        if (group.length > 0) pushToolGroupSeg(`${msg.id || 'm'}-st-${groupStart}`, group, false);
      } else if (b.type === 'thinking' && b.text) {
        pushThinkSeg(`${msg.id || 'm'}-think-${i}`, b.text, b.text, 1);
        i++;
      } else if (b.type === 'checkpoint') {
        const cpKey = `${msg.id || 'm'}-cp-${i}`;
        const cpText = String(b.text || '上下文已压缩');
        const sig = fastTextSig(cpText);
        segments.push({
          key: cpKey,
          sig,
          renderHtml: () => `<div class="cp-divider" data-block-key="${esc(cpKey)}" data-block-sig="${esc(sig)}"><span>✦ ${esc(cpText)}</span></div>`
        });
        i++;
      } else if (b.type === 'text' && b.text) {
        const txtKey = `${msg.id || 'm'}-txt-${i}`;
        const sig = fastTextSig(b.text);
        const mdText = b.text;
        segments.push({
          key: txtKey,
          sig,
          renderHtml: () => `<div class="md-body" data-block-key="${esc(txtKey)}" data-block-sig="${esc(sig)}">${renderMarkdown(mdText)}</div>`
        });
        i++;
      } else {
        i++;
      }
    }
    if (stepsInfo && !stepsEmitted) {
      const beforeLen = segments.length;
      pushStepsSeg();
      if (segments.length > beforeLen) {
        segments.unshift(segments.pop());
      }
    }
    return segments;
  }

  function renderBlocksHtml(msg, openKeys) {
    return buildBlockSegments(msg, openKeys).map((seg) => seg.renderHtml(openKeys)).join('');
  }

  function isFeedNearBottom() {
    const f = $('m-feed');
    return f.scrollHeight - f.scrollTop - f.clientHeight < 120;
  }

  function scrollFeedToBottom() {
    const f = $('m-feed');
    f.scrollTop = f.scrollHeight;
    $('btn-m-scroll-bottom').style.display = 'none';
  }

  function extractMobileTouchedFiles(m) {
    if (!m || m.role !== 'assistant') return [];
    const blocks =
      Array.isArray(m.blocks) && m.blocks.length > 0
        ? m.blocks
        : Array.isArray(m.tools)
        ? m.tools.map((tool) => ({ type: 'tool', tool }))
        : [];
    const map = new Map();
    for (const b of blocks) {
      if (!b || b.type !== 'tool' || !b.tool) continue;
      const name = String(b.tool.name || '').toLowerCase();
      if (!/write|edit|replace|patch|notebook_edit/.test(name)) continue;
      const p = b.tool.parameters;
      const fp = p && typeof p === 'object'
        ? (p.Path || p.TargetFile || p.AbsolutePath || p.path || p.file_path || '')
        : '';
      if (!fp || typeof fp !== 'string') continue;
      const key = fp.replace(/\\/g, '/').toLowerCase();
      const action = /write/.test(name) ? 'W' : 'E';
      const prev = map.get(key);
      map.set(key, {
        fullPath: fp,
        name: shortName(fp) || fp,
        action: prev?.action === 'W' ? 'W' : action,
        count: (prev?.count || 0) + 1
      });
    }
    return Array.from(map.values());
  }

  function buildMobileTouchedFilesHtml(m) {
    if (!m || m.streaming) return '';
    const touched = extractMobileTouchedFiles(m);
    if (touched.length === 0) return '';
    const maxShown = 8;
    const shown = touched.slice(0, maxShown);
    const extra = touched.length - shown.length;
    const chipsHtml = shown
      .map(
        (f) => `<button type="button" class="m-tf-chip" data-preview-file="${esc(f.fullPath)}" title="点击预览：${esc(f.fullPath)}">
          <span class="m-tf-act act-${f.action}">${f.action === 'W' ? '写' : '改'}</span>
          <span class="m-tf-name">${esc(f.name)}</span>
          ${f.count > 1 ? `<span class="m-tf-cnt">×${f.count}</span>` : ''}
        </button>`
      )
      .join('');
    const moreHtml = extra > 0 ? `<span class="m-tf-more">+${extra} 个文件</span>` : '';
    return `<div class="m-touched-files"><span class="m-tf-label">本轮改动 (${touched.length})</span><div class="m-tf-list">${chipsHtml}${moreHtml}</div></div>`;
  }

  function renderMessageItemHtml(m, idx, openKeys) {
    const conv = state.activeConv;
    const msgIdAttr = esc(m.id || `idx-${idx}`);
    if (m.role === 'user') {
      const atts = Array.isArray(m.attachments) && m.attachments.length > 0
        ? `<div class="msg-user-att">${m.attachments.map((a) => `<span class="msg-att-chip" data-preview-file="${esc(a.path || '')}">📎 ${esc(a.name || shortName(a.path))}</span>`).join('')}</div>`
        : '';
      const clk = fmtClock(m.timestamp);
      const dispTxt = String(m.displayText ?? m.text ?? '');
      const uLines = dispTxt ? dispTxt.split(/\r?\n/).length : 0;
      const isLongUser = dispTxt.length > 420 || uLines > 10;
      const uMeta = `${uLines > 1 ? `${uLines} 行 · ` : ''}${dispTxt.length} 字`;
      return `<div class="msg-row user" data-msg-id="${msgIdAttr}" data-msg-idx="${idx}">${atts}<div class="msg-bubble-user${isLongUser ? ' is-collapsible is-collapsed' : ''}"${isLongUser ? ` data-collapse-meta="${esc(uMeta)}"` : ''}>${esc(dispTxt)}</div>${isLongUser ? `<button type="button" class="m-user-bubble-toggle" data-m-toggle-user="1">展开全部 (${esc(uMeta)}) ↓</button>` : ''}<div class="msg-user-meta">${clk ? `<span>${clk}</span>` : ''}<button class="msg-foot-btn" data-copy-user="${idx}" type="button">复制</button><button class="msg-foot-btn" data-edit-user="${idx}" type="button">编辑</button></div></div>`;
    }
    const runInfo = conv ? (state.activeRuns[conv.id] || (conv.conversationId && state.activeRuns[conv.conversationId])) : null;
    const elapsedTxt = m.streaming && runInfo?.startedAt ? `${((Date.now() - runInfo.startedAt) / 1000).toFixed(1)}s` : '';
    const live = m.streaming
      ? `<div class="m-streaming"><span class="tool-spin"></span><span>${esc(m.statusText || '正在执行…')}</span><span class="m-stream-elapsed">${elapsedTxt}</span></div>`
      : '';
    const errBox = m.error
      ? `<div class="m-error-box"><span>${esc(m.error)}</span><button class="m-retry-btn" data-retry-idx="${idx}" type="button">↻ 重试</button></div>`
      : '';
    const touched = !m.streaming ? buildMobileTouchedFilesHtml(m) : '';
    const foot = !m.streaming ? buildAssistantFooterHtml(m, idx) : '';
    return `<div class="msg-row assistant" data-msg-id="${msgIdAttr}" data-msg-idx="${idx}">
      <div class="msg-assistant-head"><span class="msg-avatar">A</span><span>Antigravity</span></div>
      <div class="msg-blocks">${renderBlocksHtml(m, openKeys)}</div>
      ${live}${errBox}${touched}${foot}
    </div>`;
  }

  function cancelPendingStreamingPatch() {
    if (state._streamPatchTimer) {
      clearTimeout(state._streamPatchTimer);
      state._streamPatchTimer = null;
    }
    if (state._streamPatchRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(state._streamPatchRaf);
      state._streamPatchRaf = null;
    }
    state._streamPatchPending = null;
  }

  function flushStreamingPatch() {
    const pending = state._streamPatchPending;
    state._streamPatchPending = null;
    state._streamPatchRaf = null;
    if (!pending) return;
    state._lastStreamPatchAt = Date.now();
    if (!patchStreamingMessage(pending.msg, pending.idx)) {
      renderFeed(true);
    }
  }

  function scheduleStreamingPatch(msg, idx) {
    state._streamPatchPending = { msg, idx };
    if (state._streamPatchRaf || state._streamPatchTimer) return;
    const elapsed = Date.now() - (state._lastStreamPatchAt || 0);
    const delay = Math.max(0, 80 - elapsed);
    const kickRaf = () => {
      state._streamPatchTimer = null;
      if (typeof requestAnimationFrame === 'function') {
        state._streamPatchRaf = requestAnimationFrame(flushStreamingPatch);
      } else {
        flushStreamingPatch();
      }
    };
    if (delay === 0) kickRaf();
    else state._streamPatchTimer = setTimeout(kickRaf, delay);
  }

  function buildAssistantFooterHtml(m, idx) {
    if (m.streaming) return '';
    const meta = [];
    if (m.model) meta.push(modelLabel(m.model));
    if (m.duration) meta.push(`${m.duration.toFixed(1)}s`);
    if (m.usage) meta.push(`↑${fmtNum(m.usage.input_tokens)} ↓${fmtNum(m.usage.output_tokens)}`);
    const clk = fmtClock(m.timestamp);
    if (clk) meta.push(clk);
    return `<div class="msg-foot"><span>${esc(meta.join(' · '))}</span><div class="msg-foot-acts"><button class="msg-foot-btn msg-foot-sidechat" data-m-sidechat-ask="${idx}" type="button">侧边追问</button><button class="msg-foot-btn" data-copy-msg="${idx}" type="button">复制</button><button class="msg-foot-btn" data-regen-msg="${idx}" type="button">重新生成</button></div></div>`;
  }

  function patchStreamingMessage(msg, idx) {
    if (!msg || !msg.id) return false;
    const inner = $('m-feed-inner');
    if (!inner) return false;
    const target = Array.from(inner.querySelectorAll('.msg-row[data-msg-id]')).find((el) => el.dataset.msgId === String(msg.id));
    if (!target || msg.role !== 'assistant') return false;
    const blocksEl = target.querySelector('.msg-blocks');
    if (!blocksEl) return false;

    const shouldStick = isFeedNearBottom();
    const openKeys = new Set();
    target.querySelectorAll('.think-card.open[data-card-key], .tool-card.open[data-card-key]').forEach((el) => {
      openKeys.add(el.dataset.cardKey);
    });

    const segments = buildBlockSegments(msg, openKeys);
    const wrap = document.createElement('div');
    for (let sIdx = 0; sIdx < segments.length; sIdx++) {
      const seg = segments[sIdx];
      const existing = blocksEl.children[sIdx] || null;
      if (existing && existing.dataset.blockKey === seg.key && existing.dataset.blockSig === seg.sig) {
        continue;
      }
      wrap.innerHTML = seg.renderHtml(openKeys);
      const nextNode = wrap.firstElementChild;
      if (!nextNode) continue;
      if (existing && existing.dataset.blockKey === seg.key) {
        existing.replaceWith(nextNode);
      } else if (existing) {
        blocksEl.insertBefore(nextNode, existing);
      } else {
        blocksEl.appendChild(nextNode);
      }
    }
    while (blocksEl.children.length > segments.length) {
      blocksEl.lastElementChild.remove();
    }

    // Update streaming indicator, error box, and footer in-place without disturbing .msg-blocks or #m-chat-subagents
    const liveEl = target.querySelector(':scope > .m-streaming');
    const conv = state.activeConv;
    const runInfo = conv ? (state.activeRuns[conv.id] || (conv.conversationId && state.activeRuns[conv.conversationId])) : null;
    const elapsedTxt = msg.streaming && runInfo?.startedAt ? `${((Date.now() - runInfo.startedAt) / 1000).toFixed(1)}s` : '';
    if (msg.streaming) {
      if (liveEl) {
        const spans = liveEl.querySelectorAll('span');
        if (spans[1]) spans[1].textContent = msg.statusText || '正在执行…';
        if (spans[2] && elapsedTxt) spans[2].textContent = elapsedTxt;
      } else {
        wrap.innerHTML = `<div class="m-streaming"><span class="tool-spin"></span><span>${esc(msg.statusText || '正在执行…')}</span><span class="m-stream-elapsed">${elapsedTxt}</span></div>`;
        if (wrap.firstElementChild) target.appendChild(wrap.firstElementChild);
      }
    } else if (liveEl) {
      liveEl.remove();
    }

    const oldErr = target.querySelector(':scope > .m-error-box');
    if (msg.error) {
      wrap.innerHTML = `<div class="m-error-box"><span>${esc(msg.error)}</span><button class="m-retry-btn" data-retry-idx="${idx}" type="button">↻ 重试</button></div>`;
      const errNode = wrap.firstElementChild;
      if (oldErr) oldErr.replaceWith(errNode);
      else target.appendChild(errNode);
    } else if (oldErr) {
      oldErr.remove();
    }

    const oldTouched = target.querySelector(':scope > .m-touched-files');
    const touchedHtml = !msg.streaming ? buildMobileTouchedFilesHtml(msg) : '';
    if (touchedHtml) {
      wrap.innerHTML = touchedHtml;
      const tfNode = wrap.firstElementChild;
      if (oldTouched && tfNode) oldTouched.replaceWith(tfNode);
      else if (tfNode) target.appendChild(tfNode);
    } else if (oldTouched) {
      oldTouched.remove();
    }

    const oldFoot = target.querySelector(':scope > .msg-foot');
    if (!msg.streaming) {
      wrap.innerHTML = buildAssistantFooterHtml(msg, idx);
      const footNode = wrap.firstElementChild;
      if (oldFoot && footNode) oldFoot.replaceWith(footNode);
      else if (footNode) target.appendChild(footNode);
    } else if (oldFoot) {
      oldFoot.remove();
    }

    renderInChatSubagents(false);
    updateContextRing();
    if (!msg.streaming && target.querySelector('.m-mermaid-block[data-m-mermaid-state="pending"]')) {
      renderMobileMermaidInContainer(target);
    }
    if (shouldStick) scrollFeedToBottom();
    return true;
  }

  let mobileHandoffModalCtx = { mode: 'create', convId: '' };

  function closeMobileHandoffModal() {
    const el = $('m-handoff-modal');
    if (el) el.style.display = 'none';
  }

  function ensureMobileHandoffModal() {
    let el = $('m-handoff-modal');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'm-handoff-modal';
    el.className = 'm-handoff-modal-backdrop';
    el.style.display = 'none';
    el.innerHTML = `<div class="m-handoff-modal-card" role="dialog" aria-modal="true">
      <div>
        <div class="m-handoff-modal-title" id="m-handoff-title">带摘要开新对话（交接续聊）</div>
        <div class="m-handoff-modal-sub" id="m-handoff-sub">首条消息将自动附带以下摘要，可自由删改</div>
      </div>
      <textarea class="m-handoff-textarea" id="m-handoff-input" spellcheck="false" placeholder="正在提炼摘要…"></textarea>
      <div class="m-handoff-modal-foot">
        <span class="m-handoff-meta" id="m-handoff-stats">0 字</span>
        <div class="m-handoff-modal-btns">
          <button class="c-btn-sec" id="btn-m-handoff-cancel" type="button" style="height:34px;padding:0 12px;font-size:12.5px">取消</button>
          <button class="c-btn-primary" id="btn-m-handoff-ok" type="button" style="width:auto;height:34px;padding:0 14px;font-size:12.5px">开启交接新对话</button>
        </div>
      </div>
    </div>`;
    document.body.appendChild(el);
    const inp = $('m-handoff-input');
    const syncStats = () => {
      const len = (inp.value || '').length;
      const stats = $('m-handoff-stats');
      if (stats) stats.textContent = `${len.toLocaleString()} 字 · ≈ ${Math.ceil(len * 0.5).toLocaleString()} tokens`;
    };
    inp.addEventListener('input', syncStats);
    el._syncStats = syncStats;
    el.addEventListener('click', (e) => {
      if (e.target === el) closeMobileHandoffModal();
    });
    $('btn-m-handoff-cancel').onclick = closeMobileHandoffModal;
    $('btn-m-handoff-ok').onclick = async () => {
      const text = (inp.value || '').trim();
      const okBtn = $('btn-m-handoff-ok');
      const { mode, convId } = mobileHandoffModalCtx;
      if (mode === 'edit-seed') {
        okBtn.disabled = true;
        try {
          const r = await apiFetch(`/api/conversations/${encodeURIComponent(convId)}/handoff-seed`, {
            method: 'POST',
            body: { summary: text }
          });
          if (state.activeConv?.id === convId) {
            if (text) {
              state.activeConv.forkContextSeed = text;
            } else {
              delete state.activeConv.forkContextSeed;
              delete state.activeConv.handoffFrom;
              if (state.activeConv.title && /\s*·\s*续$/.test(state.activeConv.title)) state.activeConv.title = '新对话';
            }
          }
          closeMobileHandoffModal();
          renderFeed(false);
          await refreshConversationsList().catch(() => {});
          showToast(r?.deleted ? '已移除继承摘要' : '已保存交接摘要');
        } catch (err) {
          showToast(`保存失败：${err.message}`, true);
        } finally {
          okBtn.disabled = false;
        }
        return;
      }
      if (!text) {
        showToast('摘要内容不能为空', true);
        inp.focus();
        return;
      }
      okBtn.disabled = true;
      okBtn.textContent = '创建中…';
      try {
        const r = await apiFetch(`/api/conversations/${encodeURIComponent(convId)}/handoff`, {
          method: 'POST',
          body: { summary: text }
        });
        if (!r?.ok || !r.conversation) {
          showToast(r?.error || '创建交接对话失败', true);
          return;
        }
        closeMobileHandoffModal();
        await refreshConversationsList().catch(() => {});
        await openConversation(r.conversation.id);
        showToast('已携带交接摘要开启新对话');
      } catch (err) {
        showToast(`创建失败：${err.message}`, true);
      } finally {
        okBtn.disabled = false;
        okBtn.textContent = '开启交接新对话';
      }
    };
    return el;
  }

  async function openMobileHandoffModal(mode = 'create') {
    const conv = state.activeConv;
    if (!conv?.id) return;
    if (mode === 'create' && (!Array.isArray(conv.messages) || conv.messages.length === 0)) {
      showToast('当前对话暂无可提炼的内容', true);
      return;
    }
    mobileHandoffModalCtx = { mode, convId: conv.id };
    const modal = ensureMobileHandoffModal();
    const titleEl = $('m-handoff-title');
    const subEl = $('m-handoff-sub');
    const inp = $('m-handoff-input');
    const okBtn = $('btn-m-handoff-ok');

    if (mode === 'edit-seed') {
      titleEl.textContent = '查看 / 编辑交接摘要';
      subEl.textContent = `来源：${conv.handoffFrom?.title || '先前对话'}`;
      okBtn.textContent = '保存摘要';
      inp.value = conv.forkContextSeed || '';
      inp.disabled = false;
      okBtn.disabled = false;
      modal._syncStats?.();
      modal.style.display = 'flex';
      inp.focus();
      return;
    }

    titleEl.textContent = '带摘要开新对话（交接续聊）';
    subEl.textContent = `正在从电脑端提炼「${conv.title || '当前对话'}」核心摘要…`;
    okBtn.textContent = '开启交接新对话';
    inp.value = '';
    inp.disabled = true;
    okBtn.disabled = true;
    modal._syncStats?.();
    modal.style.display = 'flex';
    try {
      const r = await apiFetch(`/api/conversations/${encodeURIComponent(conv.id)}/handoff`, {
        method: 'POST',
        body: { previewOnly: true },
        timeoutMs: 15000
      });
      if (!r?.ok) {
        closeMobileHandoffModal();
        showToast(r?.error || '提炼摘要失败', true);
        return;
      }
      subEl.textContent = `原对话：${r.title || conv.title || '当前对话'} · 共 ${r.msgCount || conv.messages.length} 条消息`;
      inp.value = r.summary || '';
      inp.disabled = false;
      okBtn.disabled = false;
      modal._syncStats?.();
      inp.focus();
    } catch (err) {
      closeMobileHandoffModal();
      showToast(`提炼失败：${err.message}`, true);
    }
  }

  function renderFeed(stickIfNear = true) {
    const conv = state.activeConv;
    const inner = $('m-feed-inner');
    const shouldStick = stickIfNear && isFeedNearBottom();
    updateContextRing();

    if (!conv || !conv.messages || conv.messages.length === 0) {
      inner.dataset.renderedConvId = '';
      const hasSeed = Boolean(conv && !conv.conversationId && conv.forkContextSeed);
      let handoffBannerHtml = '';
      if (hasSeed) {
        const seedText = String(conv.forkContextSeed || '');
        const approxToks = Math.ceil(seedText.length * 0.5);
        const fromTitle = conv.handoffFrom?.title || conv.forkedFrom?.title || '先前对话';
        const preview = seedText.replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim().slice(0, 150);
        handoffBannerHtml = `<div class="m-handoff-banner">
          <div class="m-handoff-head">
            <span class="m-handoff-badge">交接续聊</span>
            <span>已挂载「${esc(fromTitle)}」摘要</span>
            <span class="m-handoff-meta">≈ ${approxToks.toLocaleString()} tokens · 首条自动附带</span>
          </div>
          <div class="m-handoff-preview">${esc(preview)}${seedText.length > 150 ? '…' : ''}</div>
          <div class="m-handoff-actions">
            <button class="m-handoff-btn" type="button" data-m-edit-handoff="1">查看 / 编辑摘要</button>
            <button class="m-handoff-btn is-danger" type="button" data-m-clear-handoff="1">移除摘要</button>
          </div>
        </div>`;
      }
      inner.innerHTML = `<div class="m-welcome">
        <h2>电脑端 Antigravity 已就绪</h2>
        <p>直接发送指令，电脑将实时执行并同步完整过程到手机</p>
        <div class="m-ws-pill" title="${esc(conv?.cwd || state.settings.cwd)}">📁 ${esc(conv?.cwd || state.settings.cwd || '默认工作区')}</div>
        ${handoffBannerHtml}
        <div class="m-starter-grid">
          <div class="m-starter" data-starter="请分析当前工作区的项目结构并总结关键文件。"><div class="m-starter-t">分析项目结构</div><div class="m-starter-d">快速摸清电脑当前目录</div></div>
          <div class="m-starter" data-starter="请检查当前工作区的 git 状态与未提交变更。"><div class="m-starter-t">查看 Git 变更</div><div class="m-starter-d">审查本地代码改动</div></div>
          <div class="m-starter" data-starter="请运行项目测试并汇报通过情况，如有报错帮我定位。"><div class="m-starter-t">运行测试排查</div><div class="m-starter-d">远程执行并看结果</div></div>
          <div class="m-starter" data-starter="查看当前电脑的开发环境与进程状态并汇总。"><div class="m-starter-t">检查电脑环境</div><div class="m-starter-d">确认版本与运行状态</div></div>
        </div>
      </div>`;
      return;
    }

    const total = conv.messages.length;
    const startIdx = Math.max(0, total - (state.feedLimit || 30));
    const serverHidden = Math.max(0, state.convStartIndex || 0);
    const totalHidden = startIdx + serverHidden;
    const totalAll = Math.max(total + serverHidden, state.convTotalMessages || total);
    const loadOlderHtml = totalHidden > 0
      ? `<button class="m-load-older-btn" id="btn-m-load-older" type="button" ${state.loadingOlderMsgs ? 'disabled' : ''}>${
          state.loadingOlderMsgs ? '正在加载更早消息…' : `↑ 加载更早的 ${totalHidden} 条消息（共 ${totalAll} 条）`
        }</button>`
      : '';

    const showToolsSig = String(Boolean(state.settings?.showToolSteps));
    // Incremental fast-path: if the same conversation is mounted with identical visible prefix rows,
    // only append/update the trailing 1-3 rows instead of destroying & re-parsing the entire feed DOM!
    const existingRows =
      inner.dataset.renderedConvId === conv.id && inner.dataset.showToolsSig === showToolsSig
        ? Array.from(inner.querySelectorAll(':scope > .msg-row[data-msg-id]'))
        : [];
    const expectedCount = total - startIdx;
    if (
      existingRows.length > 0 &&
      existingRows.length <= expectedCount &&
      expectedCount - existingRows.length <= 3 &&
      Number(existingRows[0].dataset.msgIdx) === startIdx
    ) {
      let prefixMatches = true;
      for (let i = 0; i < existingRows.length; i++) {
        const m = conv.messages[startIdx + i];
        const expectedId = String(m?.id || `idx-${startIdx + i}`);
        if (existingRows[i].dataset.msgId !== expectedId) {
          prefixMatches = false;
          break;
        }
      }
      if (prefixMatches) {
        // Keep load-older button synced if present/needed
        const oldBtn = inner.querySelector(':scope > #btn-m-load-older');
        if (loadOlderHtml) {
          const tmp = document.createElement('div');
          tmp.innerHTML = loadOlderHtml;
          if (oldBtn && tmp.firstElementChild) oldBtn.replaceWith(tmp.firstElementChild);
          else if (tmp.firstElementChild) inner.prepend(tmp.firstElementChild);
        } else if (oldBtn) {
          oldBtn.remove();
        }
        // Patch the last previously-existing assistant row in case it changed, then append newly added rows
        const lastExistingIdx = startIdx + existingRows.length - 1;
        const lastExistingMsg = conv.messages[lastExistingIdx];
        if (lastExistingMsg?.role === 'assistant') {
          patchStreamingMessage(lastExistingMsg, lastExistingIdx);
        }
        if (expectedCount > existingRows.length) {
          const frag = document.createDocumentFragment();
          const tmp = document.createElement('div');
          for (let idx = startIdx + existingRows.length; idx < total; idx++) {
            tmp.innerHTML = renderMessageItemHtml(conv.messages[idx], idx, new Set());
            while (tmp.firstElementChild) frag.appendChild(tmp.firstElementChild);
          }
          inner.appendChild(frag);
        }
        renderInChatSubagents(false, false);
        if (inner.querySelector('.m-mermaid-block[data-m-mermaid-state="pending"]')) {
          renderMobileMermaidInContainer(inner);
        }
        if (shouldStick) scrollFeedToBottom();
        return;
      }
    }

    // Preserve open state of expanded thinking/tool cards across full re-renders
    const openKeys = new Set();
    inner.querySelectorAll('.think-card.open[data-card-key], .tool-card.open[data-card-key]').forEach((el) => {
      openKeys.add(el.dataset.cardKey);
    });

    const itemsHtml = [];
    for (let idx = startIdx; idx < total; idx++) {
      itemsHtml.push(renderMessageItemHtml(conv.messages[idx], idx, openKeys));
    }
    inner.dataset.renderedConvId = conv.id;
    inner.dataset.showToolsSig = showToolsSig;
    inner.innerHTML = loadOlderHtml + itemsHtml.join('');

    renderInChatSubagents(false, true);
    if (inner.querySelector('.m-mermaid-block')) {
      renderMobileMermaidInContainer(inner);
    }
    if (shouldStick) scrollFeedToBottom();
  }

  function renderQueueBar() {
    const bar = $('m-queue-bar');
    const convId = state.activeConv?.id;
    const q = convId ? state.queues[convId] || [] : [];
    if (q.length === 0) {
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'flex';
    bar.innerHTML =
      `<div>排队续发 (${q.length}) · 当前任务完成后自动执行</div>` +
      q
        .map(
          (item, idx) => `<div class="m-q-item"><span>#${idx + 1} ${esc(item.text || '（图片）')}</span><button data-del-q="${idx}" type="button">&times;</button></div>`
        )
        .join('');
  }

  function hideMentionMenu() {
    const el = $('m-mention-menu');
    if (el) el.style.display = 'none';
    state.mentionState = null;
  }

  function updateMentionMenu() {
    if (state.offlineMode || !state.host?.url) {
      hideMentionMenu();
      return;
    }
    const input = $('m-prompt-input');
    if (!input) return;
    const cursor = input.selectionStart ?? input.value.length;
    const before = input.value.slice(0, cursor);
    const m = before.match(/(?:^|\s)@([^\s@]*)$/);
    if (!m) {
      hideMentionMenu();
      return;
    }
    const query = m[1] || '';
    const startPos = cursor - query.length - 1;
    if (state.mentionDebounceTimer) clearTimeout(state.mentionDebounceTimer);
    state.mentionDebounceTimer = setTimeout(async () => {
      try {
        const cwd = state.activeConv?.cwd || state.settings.cwd || '';
        const res = await apiFetch(`/api/workspace/search?cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(query)}`, { timeoutMs: 4000 });
        const curBefore = ($('m-prompt-input')?.value || '').slice(0, $('m-prompt-input')?.selectionStart ?? 0);
        if (!/(?:^|\s)@([^\s@]*)$/.test(curBefore)) {
          hideMentionMenu();
          return;
        }
        const items = Array.isArray(res?.items) ? res.items.slice(0, 10) : [];
        const menu = $('m-mention-menu');
        if (!menu || items.length === 0) {
          hideMentionMenu();
          return;
        }
        hideSlashMenu();
        state.mentionState = { startPos, query, items };
        menu.style.display = 'block';
        menu.innerHTML =
          `<div style="font-size:11px;color:var(--text-muted);padding:4px 8px 6px;border-bottom:1px solid var(--border)">工作区文件引用 (@)</div>` +
          items
            .map(
              (f, idx) => `<div class="slash-item" data-mention-idx="${idx}">
                <div class="slash-cmd">${esc(f.name || shortName(f.relPath))}</div>
                <div class="slash-desc">${esc(f.relPath || f.fullPath || '')}</div>
              </div>`
            )
            .join('');
      } catch {
        hideMentionMenu();
      }
    }, 120);
  }

  function applyMentionSelection(idx) {
    const ms = state.mentionState;
    const input = $('m-prompt-input');
    if (!ms || !input) return;
    const item = ms.items[idx];
    if (!item) return;
    const rel = item.relPath || item.fullPath || item.name || '';
    const before = input.value.slice(0, ms.startPos);
    const after = input.value.slice(input.selectionStart ?? input.value.length);
    const inserted = `@${rel} `;
    input.value = `${before}${inserted}${after}`;
    const pos = before.length + inserted.length;
    input.setSelectionRange(pos, pos);
    hideMentionMenu();
    autoResizeInput();
    syncComposerTypingState();
    saveCurrentDraft();
    input.focus();
  }

  function renderAttachments() {
    const strip = $('m-attach-strip');
    if (state.attachedImages.length === 0) {
      strip.style.display = 'none';
      strip.innerHTML = '';
      return;
    }
    strip.style.display = 'flex';
    strip.innerHTML = state.attachedImages
      .map((item, idx) => {
        if (item.isImage && item.previewUrl) {
          return `<div class="m-att-thumb"><img src="${esc(item.previewUrl)}" alt="" /><button data-rm-att="${idx}" type="button">&times;</button></div>`;
        }
        const sz = item.size ? `${item.size > 1048576 ? `${(item.size / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(item.size / 1024))}KB`}` : '';
        return `<div class="m-att-file" title="${esc(item.name || '')}">
          <span class="m-att-file-ic">📄</span>
          <div class="m-att-file-info">
            <div class="m-att-file-name">${esc(item.name || '文件')}</div>
            ${sz ? `<div class="m-att-file-sz">${esc(sz)}</div>` : ''}
          </div>
          <button data-rm-att="${idx}" type="button">&times;</button>
        </div>`;
      })
      .join('');
  }

  // =========================================================================
  // Persistent Offline Outbox & Double-Send Guarded Send Flow
  // =========================================================================
  function loadOutbox() {
    try {
      const raw = prefGet(STORAGE_OUTBOX_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      state.outbox = Array.isArray(parsed) ? parsed.filter((x) => x && x.id && (x.prompt || (Array.isArray(x.attachments) && x.attachments.length > 0))).slice(0, 20) : [];
    } catch {
      state.outbox = [];
    }
  }

  function persistOutbox() {
    try {
      state.outbox = (state.outbox || []).slice(0, 20);
      prefSet(STORAGE_OUTBOX_KEY, JSON.stringify(state.outbox));
    } catch {}
  }

  function getVisibleOutboxItems() {
    const hid = state.host?.id || '';
    return (state.outbox || []).filter((it) => !it.hostId || !hid || it.hostId === hid);
  }

  function renderOutboxBar() {
    const bar = $('m-outbox-bar');
    if (!bar) return;
    const list = getVisibleOutboxItems();
    if (list.length === 0) {
      bar.style.display = 'none';
      bar.innerHTML = '';
      return;
    }
    bar.style.display = 'flex';
    bar.innerHTML = `
      <div class="m-outbox-head">
        <span>📤 待发队列 (${list.length}) · 恢复连接后自动发送</span>
        ${!state.offlineMode ? `<button class="d-link-btn" id="btn-m-outbox-flush" type="button">全部重试</button>` : ''}
      </div>
      <div class="m-outbox-list">
        ${list
          .map((it) => {
            const label = it.displayText || it.prompt || `（${(it.attachments || []).length} 个附件）`;
            const attTxt = it.attachments?.length ? ` · ${it.attachments.length}附件` : '';
            const errTxt = it.lastError ? ` · ${it.lastError}` : '';
            return `<div class="m-outbox-item" data-outbox-id="${esc(it.id)}">
              <div class="m-outbox-info">
                <div class="m-outbox-txt">${esc(label)}</div>
                <div class="m-outbox-meta">${esc(fmtClock(it.createdAt) || '待发送')}${esc(attTxt)}${esc(errTxt)}</div>
              </div>
              <div class="m-outbox-acts">
                <button class="m-outbox-btn retry" data-outbox-retry="${esc(it.id)}" type="button" aria-label="重试发送">重试</button>
                <button class="m-outbox-btn del" data-outbox-del="${esc(it.id)}" type="button" aria-label="删除待发消息">删除</button>
              </div>
            </div>`;
          })
          .join('')}
      </div>`;
  }

  function enqueueOutboxItem(payload, errMsg = '') {
    const item = {
      id: `ob-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      hostId: state.host?.id || '',
      convId: payload.convId || state.activeConv?.id || '',
      prompt: payload.prompt || '',
      displayText: payload.displayText || '',
      attachments: (payload.attachments || []).map((a) => ({
        path: a.path,
        name: a.name,
        isImage: Boolean(a.isImage),
        size: a.size || 0
      })),
      model: payload.model || '',
      cwd: payload.cwd || '',
      mode: payload.mode || '',
      effort: payload.effort || '',
      skipPermissions: Boolean(payload.skipPermissions),
      sandbox: Boolean(payload.sandbox),
      orchestrationMode: Boolean(payload.orchestrationMode),
      orchestrationWorkerModel: payload.orchestrationWorkerModel || '',
      createdAt: Date.now(),
      lastError: String(errMsg || '').slice(0, 60)
    };
    state.outbox.push(item);
    persistOutbox();
    renderOutboxBar();
    return item;
  }

  function removeOutboxItem(itemId) {
    state.outbox = (state.outbox || []).filter((x) => x.id !== itemId);
    persistOutbox();
    renderOutboxBar();
  }

  async function dispatchOutboxItem(item) {
    if (!item || !state.host?.url || state.offlineMode) return false;
    const res = await apiFetch('/api/chat/send', {
      method: 'POST',
      timeoutMs: 25000,
      body: {
        convId: item.convId || state.activeConv?.id,
        prompt: item.prompt,
        displayText: item.displayText,
        attachments: item.attachments || [],
        model: item.model || state.activeConv?.model || state.settings.model,
        cwd: item.cwd || state.activeConv?.cwd || state.settings.cwd,
        mode: item.mode,
        effort: item.effort,
        skipPermissions: item.skipPermissions,
        sandbox: item.sandbox,
        orchestrationMode: item.orchestrationMode,
        orchestrationWorkerModel: item.orchestrationWorkerModel
      }
    });
    removeOutboxItem(item.id);
    if (state.activeConv && item.convId === state.activeConv.id) {
      state.convSyncGen++;
      if (!res.queued) {
        upsertTurnMessages(res.userMsg || null, res.assistantMsg || null);
        if (res.runId) {
          state.activeRuns[state.activeConv.id] = {
            runId: res.runId,
            convId: state.activeConv.id,
            origin: 'mobile',
            startedAt: Date.now(),
            msg: res.assistantMsg || null
          };
        }
        updateRunningIndicators();
        renderFeed(true);
        ensureActiveRunFallbackPoller();
        syncOrchPolling();
      }
    }
    return true;
  }

  async function flushOfflineOutbox(targetId = '') {
    if (state._flushingOutbox || state.offlineMode || !state.host?.url) return;
    const items = targetId
      ? (state.outbox || []).filter((x) => x.id === targetId)
      : getVisibleOutboxItems();
    if (items.length === 0) return;

    state._flushingOutbox = true;
    let sentCnt = 0;
    try {
      for (const item of items) {
        try {
          await dispatchOutboxItem(item);
          sentCnt++;
        } catch (err) {
          item.lastError = String(err?.message || '发送失败').slice(0, 60);
          persistOutbox();
          renderOutboxBar();
          if (targetId) showToast(`重试发送失败：${err.message}`, true);
          break;
        }
      }
      if (sentCnt > 0) {
        showToast(sentCnt > 1 ? `已自动续发 ${sentCnt} 条待发消息` : '待发消息已成功发送');
        if (Native && typeof Native.vibrate === 'function') Native.vibrate(15);
      }
    } finally {
      state._flushingOutbox = false;
    }
  }

  async function sendPrompt(overrideText) {
    if (state.sendingPrompt) return;
    if (!state.activeConv) createNewChat(false);
    const input = $('m-prompt-input');
    const origText = (typeof overrideText === 'string' ? overrideText : input.value).trim();
    let text = origText;
    let displayText = '';
    const atts = state.attachedImages.slice();
    if (!text && atts.length === 0) return;

    const swarmAlreadyActive = Boolean(state.orchData?.active && state.orchData?.mode === 'swarm');
    if (state.orchestrationMode && !swarmAlreadyActive && text && !text.startsWith('/')) {
      const workerModelId = String(state.settings.orchestrationWorkerModel || '').trim();
      if (workerModelId) {
        text = `/swarm [编排模式指令：请作为协调者拆解任务，务必调用 swarm 工具（swarm title + swarm add）派发子 Worker 并行执行，不要单人直接包办；所有新派发的 Worker 请统一显式传入 model:"${workerModelId}"。]\n\n${origText}`;
        displayText = `[编排 · Worker: ${modelLabel(workerModelId)}]\n${origText}`;
      } else {
        text = `/swarm [编排模式指令：请作为协调者拆解任务，务必调用 swarm 工具（swarm title + swarm add）派发子 Worker 并行执行，不要单人直接包办。]\n\n${origText}`;
        displayText = `[编排 /swarm]\n${origText}`;
      }
    }

    const payload = {
      convId: state.activeConv.id,
      prompt: text,
      displayText,
      attachments: atts.map((a) => ({ path: a.path, name: a.name, isImage: Boolean(a.isImage), size: a.size || 0 })),
      model: state.activeConv.model || state.settings.model,
      cwd: state.activeConv.cwd || state.settings.cwd,
      mode: state.settings.mode,
      effort: state.settings.effort,
      skipPermissions: state.settings.skipPermissions,
      sandbox: state.settings.sandbox,
      orchestrationMode: Boolean(state.orchestrationMode),
      orchestrationWorkerModel: String(state.settings.orchestrationWorkerModel || '').trim()
    };

    const targetConvId = state.activeConv.id;
    const prevDraft = targetConvId ? state.drafts[draftKeyFor(targetConvId)] : undefined;
    const clearComposer = () => {
      if (typeof overrideText !== 'string') {
        input.value = '';
        if (targetConvId) {
          delete state.drafts[draftKeyFor(targetConvId)];
          if (state._draftSaveTimer) {
            clearTimeout(state._draftSaveTimer);
            state._draftSaveTimer = null;
          }
          persistDrafts();
        }
        autoResizeInput();
        syncComposerTypingState();
        hideSlashMenu();
        hideMentionMenu();
      }
      state.attachedImages = [];
      renderAttachments();
    };

    if (state.offlineMode) {
      clearComposer();
      enqueueOutboxItem(payload, '离线待发');
      showToast('当前离线，消息已存入待发队列，电脑上线后自动发送');
      return;
    }

    clearComposer();
    state.sendingPrompt = true;
    const sendBtn = $('btn-m-send');
    if (sendBtn) sendBtn.disabled = true;

    // Invalidate any in-flight GET /api/conversations/:id started before this send!
    state.convSyncGen++;
    try {
      const res = await apiFetch('/api/chat/send', {
        method: 'POST',
        timeoutMs: 25000,
        body: payload
      });
      if (res.queued) {
        showToast(`已加入排队 (#${res.queueLength})`);
      } else {
        // Render optimistically in strict [user, assistant] order and block any stale sync from overwriting it
        state.convSyncGen++;
        saveActiveHostLastConv(state.activeConv.id);
        upsertTurnMessages(res.userMsg || null, res.assistantMsg || null);
        if (res.runId) {
          state.activeRuns[state.activeConv.id] = {
            runId: res.runId,
            convId: state.activeConv.id,
            origin: 'mobile',
            startedAt: Date.now(),
            msg: res.assistantMsg || null
          };
        }
        updateRunningIndicators();
        renderFeed(false);
        scrollFeedToBottom();
        ensureActiveRunFallbackPoller();
        syncOrchPolling();
        if (state.orchestrationMode) {
          fetchOrchestrationState(true);
        }
      }
      if (Native && typeof Native.vibrate === 'function') Native.vibrate(15);
    } catch (err) {
      const isNetworkOrServerErr =
        !err?._httpStatus ||
        err._httpStatus >= 500 ||
        err?.name === 'AbortError' ||
        /Failed to fetch|NetworkError|timeout|超时|不完整/i.test(String(err?.message || ''));
      if (isNetworkOrServerErr) {
        enqueueOutboxItem(payload, err?.message || '网络异常');
        showToast('网络异常，消息已暂存至待发队列（恢复后自动续发）', true);
      } else {
        // Restore input/draft/attachments on validation/conflict error so user never loses text
        if (typeof overrideText !== 'string' && !input.value) {
          input.value = origText;
          autoResizeInput();
          syncComposerTypingState();
        }
        if (targetConvId && prevDraft !== undefined) {
          state.drafts[draftKeyFor(targetConvId)] = prevDraft;
          persistDrafts();
        }
        if (state.attachedImages.length === 0 && atts.length > 0) {
          state.attachedImages = atts;
          renderAttachments();
        }
        showToast(`发送失败：${err.message}`, true);
      }
    } finally {
      state.sendingPrompt = false;
      if (sendBtn) sendBtn.disabled = false;
    }
  }

  async function stopActiveRun() {
    const convId = state.activeConv?.id;
    if (!convId) return;
    try {
      await apiFetch('/api/chat/stop', { method: 'POST', body: { convId } });
      showToast('已发送停止信号给电脑');
    } catch (err) {
      showToast(`停止失败：${err.message}`, true);
    }
  }

  // =========================================================================
  // Drawer & Quota
  // =========================================================================
  function openDrawer() {
    $('m-drawer-backdrop').style.display = 'block';
    $('m-drawer').classList.add('open');
    $('btn-open-drawer')?.setAttribute('aria-expanded', 'true');
    refreshConversationsList();
    if (!state.quota) refreshQuota();
  }
  function closeDrawer() {
    $('m-drawer-backdrop').style.display = 'none';
    $('m-drawer').classList.remove('open');
    $('btn-open-drawer')?.setAttribute('aria-expanded', 'false');
  }

  // =========================================================================
  // Side Chat (Right Slide-out Drawer & Dual-End WS Sync)
  // =========================================================================
  function getSideChatScopeId() {
    if (state.sideChat.scopeMode === 'global' || !state.activeConv?.id) return 'global';
    return state.activeConv.id;
  }

  function getSideChatThread(scopeId = getSideChatScopeId()) {
    return state.sideChat.threads[scopeId] || {
      scopeId,
      sideCliConvId: '',
      model: '',
      attachContext: true,
      lastSyncedMainMsgCount: 0,
      messages: []
    };
  }

  function isSideChatScopeRunning(scopeId = getSideChatScopeId()) {
    return Boolean(scopeId && state.sideChat.runningScopes[scopeId]);
  }

  function renderSideChatDot() {
    const hasRunning = Object.keys(state.sideChat.runningScopes || {}).length > 0;
    const dot = $('m-sidechat-dot');
    const btn = $('btn-m-sidechat');
    if (dot) dot.style.display = hasRunning ? 'block' : 'none';
    if (btn) btn.classList.toggle('has-running', hasRunning);
  }

  function getMsgPlainTextForQuote(m) {
    if (!m) return '';
    let txt = String(m.text || '').trim();
    if (!txt && Array.isArray(m.blocks)) {
      txt = m.blocks
        .filter((b) => b && b.type === 'text' && b.text)
        .map((b) => b.text)
        .join('\n')
        .trim();
    }
    return txt.replace(/\n{3,}/g, '\n\n');
  }

  function extractSideChatQuote(m) {
    const clean = getMsgPlainTextForQuote(m);
    if (!clean) return '';
    return clean.length > 500 ? `${clean.slice(0, 500)}…` : clean;
  }

  function autoResizeSideChatInput() {
    const el = $('m-sidechat-input');
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(112, Math.max(40, el.scrollHeight))}px`;
  }

  function saveSideChatDraft() {
    const el = $('m-sidechat-input');
    if (!el) return;
    const scopeId = getSideChatScopeId();
    const val = el.value || '';
    if (val) state.sideChat.drafts[scopeId] = val;
    else delete state.sideChat.drafts[scopeId];
  }

  function restoreSideChatDraft(scopeId = getSideChatScopeId()) {
    const el = $('m-sidechat-input');
    if (!el) return;
    el.value = state.sideChat.drafts[scopeId] || '';
    autoResizeSideChatInput();
  }

  function upsertSideChatMessage(scopeId, incomingMsg) {
    if (!scopeId || !incomingMsg) return;
    const thread = getSideChatThread(scopeId);
    const msgs = Array.isArray(thread.messages) ? [...thread.messages] : [];
    const idx = incomingMsg.id ? msgs.findIndex((m) => m && m.id === incomingMsg.id) : -1;
    if (idx >= 0) msgs[idx] = { ...msgs[idx], ...incomingMsg };
    else msgs.push(incomingMsg);
    state.sideChat.threads[scopeId] = { ...thread, scopeId, messages: msgs };
  }

  function renderSideChatControls() {
    const hasConv = Boolean(state.activeConv?.id);
    const effectiveScope = getSideChatScopeId();
    const isGlobal = effectiveScope === 'global';
    const convBtn = $('btn-m-sc-scope-conv');
    const globalBtn = $('btn-m-sc-scope-global');
    if (convBtn) {
      convBtn.disabled = !hasConv;
      const act = !isGlobal && state.sideChat.scopeMode === 'conv';
      convBtn.classList.toggle('active', act);
      convBtn.setAttribute('aria-selected', act ? 'true' : 'false');
    }
    if (globalBtn) {
      const act = isGlobal || state.sideChat.scopeMode === 'global';
      globalBtn.classList.toggle('active', act);
      globalBtn.setAttribute('aria-selected', act ? 'true' : 'false');
    }

    const ctxOn = state.settings.sideChatAttachContext !== false;
    const ctxBtn = $('btn-m-sidechat-ctx');
    if (ctxBtn) {
      ctxBtn.classList.toggle('active', ctxOn);
      ctxBtn.classList.toggle('dimmed', isGlobal);
      ctxBtn.setAttribute('aria-pressed', ctxOn ? 'true' : 'false');
    }
    const hint = $('m-sc-ctx-hint');
    if (hint) {
      hint.textContent = isGlobal
        ? '全局独立会话 · 不关联特定主对话，绝不污染主历史'
        : ctxOn
          ? '当前旁路：自动摘录主对话近期要点，不打断主队列、不污染主历史'
          : '当前旁路（未带主上下文）：仅围绕本次提问独立回答';
    }

    const sel = $('m-sidechat-model');
    if (sel) {
      const curModel = state.settings.sideChatModel || '';
      const baseModels = Array.isArray(state.models) && state.models.length > 0 ? [...state.models] : [...FALLBACK_MODELS];
      if (curModel && !baseModels.some((m) => m && m.id === curModel)) {
        baseModels.unshift({ id: curModel, label: modelLabel(curModel) });
      }
      const optionsHtml = [
        '<option value="">跟随主模型</option>',
        ...baseModels.map((m) => `<option value="${esc(m.id)}">${esc(m.label || m.id)}</option>`)
      ].join('');
      if (sel.dataset.renderedOpts !== optionsHtml) {
        sel.innerHTML = optionsHtml;
        sel.dataset.renderedOpts = optionsHtml;
      }
      sel.value = curModel;
    }

    const quoteBar = $('m-sidechat-quote-bar');
    const quoteTextEl = $('m-sc-quote-text');
    if (quoteBar && quoteTextEl) {
      const q = String(state.sideChat.quoteText || '').trim();
      quoteBar.style.display = q ? 'flex' : 'none';
      quoteTextEl.textContent = q;
    }

    const running = isSideChatScopeRunning(effectiveScope);
    const sendBtn = $('btn-m-sidechat-send');
    const stopBtn = $('btn-m-sidechat-stop');
    if (sendBtn) {
      sendBtn.style.display = running ? 'none' : 'inline-flex';
      sendBtn.disabled = Boolean(state.sideChat.sending || state.offlineMode);
    }
    if (stopBtn) {
      stopBtn.style.display = running ? 'inline-flex' : 'none';
    }
  }

  function renderSideChatFeed(stickIfNear = true) {
    const feed = $('m-sidechat-feed');
    if (!feed) return;
    const scopeId = getSideChatScopeId();
    const thread = getSideChatThread(scopeId);
    const msgs = Array.isArray(thread.messages) ? thread.messages : [];
    const wasNearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 64;

    if (msgs.length === 0) {
      const loadingTxt = state.sideChat.loadingScope === scopeId ? '正在同步侧边聊天记录…' : '暂无侧边聊天消息';
      feed.innerHTML = `<div class="m-sc-empty">
        <strong>${esc(loadingTxt)}</strong>
        <div>主任务或编排运行期间，可随时在这里临时追问、查概念或确认细节，与主队列完全并发隔离。</div>
      </div>`;
      return;
    }

    feed.innerHTML = msgs.map((m, idx) => {
      if (!m) return '';
      const clk = fmtClock(m.timestamp);
      if (m.role === 'user') {
        const text = m.displayText ?? m.text ?? '';
        return `<div class="m-sc-msg user">
          <div class="m-sc-user-bubble">${esc(text)}</div>
          <div class="m-sc-user-meta">
            ${m.attachedContext ? '<span class="m-sc-ctx-tag">已带主上下文</span>' : ''}
            ${m.quoteText ? '<span class="m-sc-ctx-tag">已附引用</span>' : ''}
            ${clk ? `<span>${esc(clk)}</span>` : ''}
          </div>
        </div>`;
      }
      const txt = getMsgPlainTextForQuote(m);
      const bodyHtml = txt ? `<div class="md-body">${renderMarkdown(txt)}</div>` : '';
      const liveHtml = m.streaming
        ? `<div class="m-streaming"><span class="tool-spin"></span><span>${esc(m.statusText || '正在思考回答…')}</span></div>`
        : '';
      const errHtml = m.error ? `<div class="m-error-box"><span>${esc(m.error)}</span></div>` : '';
      const actsHtml = !m.streaming && txt
        ? `<div class="m-sc-msg-acts">
            <button class="m-sc-act-btn" data-sc-copy="${idx}" type="button">复制</button>
            <button class="m-sc-act-btn primary" data-sc-insert="${idx}" type="button">填入主输入框</button>
          </div>`
        : '';
      const metaLeft = [m.model ? modelLabel(m.model) : '', clk].filter(Boolean).join(' · ');
      return `<div class="m-sc-msg assistant">
        <div class="m-sc-ai-card">
          ${metaLeft ? `<div class="m-sc-ai-head"><span>${esc(metaLeft)}</span></div>` : ''}
          ${bodyHtml}${liveHtml}${errHtml}${actsHtml}
        </div>
      </div>`;
    }).join('');

    if (feed.querySelector('.m-mermaid-block')) {
      renderMobileMermaidInContainer(feed);
    }
    if (stickIfNear && wasNearBottom) {
      feed.scrollTop = feed.scrollHeight;
    }
  }

  function scheduleSideChatFeedRender() {
    if (!state.sideChat.open || state.sideChat._renderTimer) return;
    state.sideChat._renderTimer = setTimeout(() => {
      state.sideChat._renderTimer = null;
      if (state.sideChat.open) renderSideChatFeed(true);
    }, 60);
  }

  async function loadSideChatThread(scopeId = getSideChatScopeId(), silent = false) {
    if (!scopeId || state.offlineMode || !state.host?.url) return;
    if (!silent) {
      state.sideChat.loadingScope = scopeId;
      if (state.sideChat.open && getSideChatScopeId() === scopeId) renderSideChatFeed(true);
    }
    try {
      const res = await apiFetch(`/api/sidechat/${encodeURIComponent(scopeId)}`, { timeoutMs: 8000 });
      if (res && res.ok && res.thread) {
        state.sideChat.threads[scopeId] = res.thread;
        if (res.running) {
          state.sideChat.runningScopes[scopeId] = state.sideChat.runningScopes[scopeId] || {
            runId: res.runId || '',
            startedAt: Date.now()
          };
        } else {
          delete state.sideChat.runningScopes[scopeId];
        }
        renderSideChatDot();
        if (state.sideChat.open && getSideChatScopeId() === scopeId) {
          renderSideChatControls();
          renderSideChatFeed(true);
        }
      }
    } catch {
    } finally {
      if (state.sideChat.loadingScope === scopeId) {
        state.sideChat.loadingScope = '';
        if (state.sideChat.open && getSideChatScopeId() === scopeId) {
          renderSideChatFeed(true);
        }
      }
    }
  }

  function openSideChatDrawer(opts = {}) {
    if (opts.scopeMode) {
      state.sideChat.scopeMode = opts.scopeMode === 'global' || !state.activeConv?.id ? 'global' : 'conv';
    }
    state.sideChat.open = true;
    $('m-sidechat-backdrop').style.display = 'block';
    $('m-sidechat-drawer').classList.add('open');
    $('btn-m-sidechat')?.setAttribute('aria-expanded', 'true');
    const scopeId = getSideChatScopeId();
    restoreSideChatDraft(scopeId);
    renderSideChatControls();
    renderSideChatFeed(true);
    loadSideChatThread(scopeId, false);
    if (opts.focusInput) {
      setTimeout(() => $('m-sidechat-input')?.focus(), 140);
    }
  }

  function closeSideChatDrawer(skipDraftSave = false) {
    if (!skipDraftSave && state.sideChat.open) saveSideChatDraft();
    if (state.sideChat._renderTimer) {
      clearTimeout(state.sideChat._renderTimer);
      state.sideChat._renderTimer = null;
    }
    state.sideChat.open = false;
    const bd = $('m-sidechat-backdrop');
    const dr = $('m-sidechat-drawer');
    if (bd) bd.style.display = 'none';
    if (dr) dr.classList.remove('open');
    $('btn-m-sidechat')?.setAttribute('aria-expanded', 'false');
  }

  function setSideChatScope(nextMode) {
    saveSideChatDraft();
    const targetMode = nextMode === 'global' || !state.activeConv?.id ? 'global' : 'conv';
    state.sideChat.scopeMode = targetMode;
    const scopeId = getSideChatScopeId();
    restoreSideChatDraft(scopeId);
    renderSideChatControls();
    renderSideChatFeed(true);
    loadSideChatThread(scopeId, false);
  }

  async function toggleSideChatContext() {
    const nextVal = !(state.settings.sideChatAttachContext !== false);
    state.settings.sideChatAttachContext = nextVal;
    renderSideChatControls();
    if (!state.offlineMode && state.host?.url) {
      try {
        await apiFetch('/api/settings', { method: 'POST', body: { sideChatAttachContext: nextVal } });
      } catch (err) {
        showToast(`同步旁路上下文设置失败：${err.message}`, true);
      }
    }
  }

  async function setSideChatModel(modelId) {
    const clean = String(modelId || '');
    state.settings.sideChatModel = clean;
    renderSideChatControls();
    if (!state.offlineMode && state.host?.url) {
      try {
        await apiFetch('/api/settings', { method: 'POST', body: { sideChatModel: clean } });
        showToast(clean ? `侧边聊模型已设为：${modelLabel(clean)}` : '侧边聊模型已设为：跟随主模型');
      } catch (err) {
        showToast(`切换侧边聊模型失败：${err.message}`, true);
      }
    }
  }

  async function sendSideChatPrompt() {
    if (state.sideChat.sending) return;
    if (state.offlineMode || !state.host?.url) {
      showToast('离线只读模式下无法发送侧边聊消息', true);
      return;
    }
    const input = $('m-sidechat-input');
    const rawPrompt = (input?.value || '').trim();
    if (!rawPrompt) {
      input?.focus();
      return;
    }
    const scopeId = getSideChatScopeId();
    if (isSideChatScopeRunning(scopeId)) {
      showToast('当前侧边聊正在生成中，请稍候或点击停止', true);
      return;
    }

    const quoteBackup = state.sideChat.quoteText || '';
    state.sideChat.sending = true;
    if (input) {
      input.value = '';
      autoResizeSideChatInput();
    }
    delete state.sideChat.drafts[scopeId];
    state.sideChat.quoteText = '';
    renderSideChatControls();

    try {
      const res = await apiFetch(`/api/sidechat/${encodeURIComponent(scopeId)}/send`, {
        method: 'POST',
        timeoutMs: 25000,
        body: {
          prompt: rawPrompt,
          attachContext: state.settings.sideChatAttachContext !== false,
          model: state.settings.sideChatModel || '',
          mainConvId: scopeId === 'global' ? (state.activeConv?.id || '') : scopeId,
          quoteText: quoteBackup,
          cwd: state.activeConv?.cwd || state.settings.cwd || ''
        }
      });
      if (res?.thread) state.sideChat.threads[scopeId] = res.thread;
      else {
        if (res?.userMsg) upsertSideChatMessage(scopeId, res.userMsg);
        if (res?.assistantMsg) upsertSideChatMessage(scopeId, res.assistantMsg);
      }
      if (res?.runId) {
        state.sideChat.runningScopes[scopeId] = { runId: res.runId, startedAt: Date.now() };
      }
      renderSideChatDot();
      renderSideChatControls();
      renderSideChatFeed(true);
    } catch (err) {
      if (input && !input.value) {
        input.value = rawPrompt;
        autoResizeSideChatInput();
      }
      if (quoteBackup && !state.sideChat.quoteText) state.sideChat.quoteText = quoteBackup;
      saveSideChatDraft();
      if (err?._httpStatus === 409) {
        loadSideChatThread(scopeId, true);
      }
      showToast(`侧边聊发送失败：${err.message}`, true);
    } finally {
      state.sideChat.sending = false;
      renderSideChatControls();
    }
  }

  async function stopSideChatRun() {
    const scopeId = getSideChatScopeId();
    if (!scopeId || state.offlineMode) return;
    try {
      await apiFetch(`/api/sidechat/${encodeURIComponent(scopeId)}/stop`, { method: 'POST', body: {} });
      showToast('已停止侧边聊生成');
    } catch (err) {
      showToast(`停止失败：${err.message}`, true);
    }
  }

  async function clearSideChatThread() {
    const scopeId = getSideChatScopeId();
    if (!scopeId || state.offlineMode) {
      showToast('离线只读模式下无法清空', true);
      return;
    }
    try {
      const res = await apiFetch(`/api/sidechat/${encodeURIComponent(scopeId)}`, { method: 'DELETE' });
      delete state.sideChat.runningScopes[scopeId];
      state.sideChat.quoteText = '';
      state.sideChat.threads[scopeId] = res?.thread || { scopeId, messages: [] };
      renderSideChatDot();
      renderSideChatControls();
      renderSideChatFeed(true);
      showToast('已清空侧边聊天');
    } catch (err) {
      showToast(`清空失败：${err.message}`, true);
    }
  }

  function openSideChatAskFromMessage(msgIdx) {
    const m = state.activeConv?.messages?.[Number(msgIdx)];
    if (!m) return;
    const quote = extractSideChatQuote(m);
    state.sideChat.quoteText = quote;
    if (state.settings.sideChatAttachContext === false) {
      state.settings.sideChatAttachContext = true;
      if (!state.offlineMode && state.host?.url) {
        apiFetch('/api/settings', { method: 'POST', body: { sideChatAttachContext: true } }).catch(() => {});
      }
    }
    openSideChatDrawer({
      scopeMode: state.activeConv?.id ? 'conv' : 'global',
      focusInput: true
    });
  }

  function handleSideChatWsEvent(evt) {
    const scopeId = evt?.scopeId;
    if (!scopeId) return;
    if (evt.event === 'sidechat:started') {
      state.sideChat.runningScopes[scopeId] = { runId: evt.runId || '', startedAt: Date.now() };
      if (evt.thread) state.sideChat.threads[scopeId] = evt.thread;
      else {
        if (evt.userMsg) upsertSideChatMessage(scopeId, evt.userMsg);
        const aiMsg = evt.msgSnapshot || evt.msg;
        if (aiMsg) upsertSideChatMessage(scopeId, aiMsg);
      }
      renderSideChatDot();
      if (state.sideChat.open && getSideChatScopeId() === scopeId) {
        renderSideChatControls();
        renderSideChatFeed(true);
      }
    } else if (evt.event === 'sidechat:event') {
      state.sideChat.runningScopes[scopeId] = state.sideChat.runningScopes[scopeId] || { runId: evt.runId || '', startedAt: Date.now() };
      const snap = evt.msgSnapshot || evt.msg;
      if (snap) upsertSideChatMessage(scopeId, snap);
      renderSideChatDot();
      if (state.sideChat.open && getSideChatScopeId() === scopeId) {
        scheduleSideChatFeedRender();
      }
    } else if (evt.event === 'sidechat:done') {
      delete state.sideChat.runningScopes[scopeId];
      if (evt.thread) state.sideChat.threads[scopeId] = evt.thread;
      else {
        if (evt.userMsg) upsertSideChatMessage(scopeId, evt.userMsg);
        const finalMsg = evt.msg || evt.msgSnapshot;
        if (finalMsg) upsertSideChatMessage(scopeId, finalMsg);
      }
      if (state.sideChat._renderTimer) {
        clearTimeout(state.sideChat._renderTimer);
        state.sideChat._renderTimer = null;
      }
      renderSideChatDot();
      if (state.sideChat.open && getSideChatScopeId() === scopeId) {
        renderSideChatControls();
        renderSideChatFeed(true);
      }
    } else if (evt.event === 'sidechat:cleared') {
      delete state.sideChat.runningScopes[scopeId];
      if (state.sideChat._renderTimer) {
        clearTimeout(state.sideChat._renderTimer);
        state.sideChat._renderTimer = null;
      }
      state.sideChat.threads[scopeId] = evt.thread || { scopeId, messages: [] };
      renderSideChatDot();
      if (state.sideChat.open && getSideChatScopeId() === scopeId) {
        renderSideChatControls();
        renderSideChatFeed(true);
      }
    }
  }

  function showConfirm(title, desc, okText = '删除', opts = {}) {
    return new Promise((resolve) => {
      state.confirmResolver = resolve;
      $('m-confirm-title').textContent = title || '确认操作';
      $('m-confirm-desc').textContent = desc || '';
      $('m-confirm-desc').style.display = desc ? 'block' : 'none';
      const inp = $('m-confirm-input');
      if (opts.promptValue !== undefined) {
        inp.style.display = 'block';
        inp.value = String(opts.promptValue || '');
        inp.placeholder = opts.placeholder || '';
        setTimeout(() => { inp.focus(); inp.select(); }, 30);
      } else {
        inp.style.display = 'none';
        inp.value = '';
      }
      const okBtn = $('btn-m-confirm-ok');
      okBtn.textContent = okText;
      okBtn.className = opts.primary ? 'm-btn-primary-modal' : 'm-btn-danger';
      $('m-confirm-modal').style.display = 'flex';
    });
  }

  function closeConfirm(result) {
    const inp = $('m-confirm-input');
    const isPrompt = inp.style.display !== 'none';
    const val = isPrompt ? (result ? inp.value.trim() : null) : Boolean(result);
    $('m-confirm-modal').style.display = 'none';
    inp.style.display = 'none';
    const fn = state.confirmResolver;
    state.confirmResolver = null;
    if (fn) fn(val);
  }

  async function togglePinConversation(id, currentPinned) {
    try {
      const nextPinned = !currentPinned;
      await apiFetch(`/api/conversations/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { pinned: nextPinned }
      });
      const target = (state.conversations || []).find((c) => c.id === id);
      if (target) target.pinned = nextPinned;
      if (state.activeConv?.id === id) state.activeConv.pinned = nextPinned;
      state.conversations.sort((a, b) => (Boolean(b.pinned) - Boolean(a.pinned)) || ((b.updatedAt || 0) - (a.updatedAt || 0)));
      renderDrawerList();
      if (Native && typeof Native.vibrate === 'function') Native.vibrate(15);
      showToast(nextPinned ? '已置顶对话' : '已取消置顶');
    } catch (err) {
      showToast(`操作失败：${err.message}`, true);
    }
  }

  async function renameConversationById(id, currentTitle) {
    const nextTitle = await showConfirm('重命名对话', '', '保存', {
      promptValue: currentTitle || '',
      placeholder: '输入新的对话标题…',
      primary: true
    });
    if (!nextTitle || nextTitle === currentTitle) return;
    try {
      await apiFetch(`/api/conversations/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { title: nextTitle }
      });
      const target = (state.conversations || []).find((c) => c.id === id);
      if (target) target.title = nextTitle;
      if (state.activeConv?.id === id) {
        state.activeConv.title = nextTitle;
        $('m-chat-title').textContent = nextTitle;
      }
      renderDrawerList();
      showToast('已更新标题');
    } catch (err) {
      showToast(`重命名失败：${err.message}`, true);
    }
  }

  async function deleteConversationById(id, title) {
    if (!id) return;
    const isRun = Boolean(state.activeRuns[id]);
    const label = title ? `「${title}」` : '该对话';
    const desc = isRun
      ? `${label}正在电脑端运行中，删除将同时停止当前任务并移除记录，确定继续吗？`
      : `确定要删除${label}吗？删除后将从电脑端列表移除。`;
    const ok = await showConfirm('删除对话', desc, '确认删除');
    if (!ok) return;

    try {
      await apiFetch(`/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const wasActive = isActiveConvMatch(id, id);
      state.conversations = (state.conversations || []).filter((c) => c.id !== id);
      delete state.activeRuns[id];
      delete state.queues[id];
      state.unreadIds.delete(id);
      if (wasActive) {
        createNewChat(false);
      } else {
        renderDrawerList();
        updateRunningIndicators();
      }
      if (Native && typeof Native.vibrate === 'function') Native.vibrate(20);
      showToast('已删除对话');
    } catch (err) {
      showToast(`删除失败：${err.message}`, true);
    }
  }

  function getActiveQuickChips() {
    const custom = state.settings?.mobileQuickChips;
    return Array.isArray(custom) && custom.length > 0 ? custom : DEFAULT_QUICK_CHIPS;
  }

  function renderQuickChips() {
    const wrap = $('m-quick-chips');
    if (!wrap) return;
    const chips = getActiveQuickChips();
    const orchData = state.orchData;
    const isSwarmActive = Boolean(orchData?.active && orchData?.mode === 'swarm');
    const isWorking = Boolean((orchData?.summary?.working || 0) > 0 || isSwarmActive);
    const isOn = Boolean(state.orchestrationMode);
    const orchCls = `q-chip q-chip-orch${isOn ? ' active' : ''}${isWorking ? ' running' : ''}`;
    wrap.innerHTML =
      `<button class="${orchCls}" id="btn-m-orch-toggle" type="button" role="switch" aria-checked="${isOn ? 'true' : 'false'}" title="切换编排模式（Swarm）">` +
        `<span class="m-orch-switch-track" aria-hidden="true"><span class="m-orch-switch-thumb"></span></span>` +
        `<span class="m-orch-switch-label">⚡ 编排</span>` +
        `<span class="m-orch-switch-live" aria-hidden="true"></span>` +
      `</button>` +
      `<button class="q-chip" id="btn-m-open-tpl" type="button">📋 模板</button>` +
      chips.map((c) => `<button class="q-chip" data-quick="${esc(c.prompt)}" type="button">${esc(c.label)}</button>`).join('') +
      `<button class="q-chip q-chip-edit" id="btn-m-edit-chips" type="button" title="自定义快捷指令">✎</button>`;
  }

  function highlightMobileSearch(text, query) {
    const raw = String(text || '');
    const q = String(query || '').trim();
    if (!q) return esc(raw);
    const ql = q.toLowerCase();
    const rl = raw.toLowerCase();
    let out = '';
    let pos = 0;
    while (pos < raw.length) {
      const idx = rl.indexOf(ql, pos);
      if (idx < 0) {
        out += esc(raw.slice(pos));
        break;
      }
      out += esc(raw.slice(pos, idx));
      out += `<mark class="m-hl-mark">${esc(raw.slice(idx, idx + q.length))}</mark>`;
      pos = idx + q.length;
    }
    return out;
  }

  function loadShellHistory() {
    try {
      const parsed = JSON.parse(prefGet(STORAGE_SHELL_HIST_KEY) || '[]');
      state.shellHistory = Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string' && x.trim()).slice(0, 12) : [];
    } catch {
      state.shellHistory = [];
    }
  }

  function pushShellHistory(cmd) {
    const c = String(cmd || '').trim();
    if (!c) return;
    state.shellHistory = [c, ...(state.shellHistory || []).filter((x) => x !== c)].slice(0, 12);
    prefSet(STORAGE_SHELL_HIST_KEY, JSON.stringify(state.shellHistory));
  }

  function clearShellHistory() {
    state.shellHistory = [];
    prefSet(STORAGE_SHELL_HIST_KEY, '[]');
  }

  function openTemplatesModal() {
    renderTemplatesModalBody();
    $('m-templates-modal').style.display = 'flex';
  }

  function closeTemplatesModal() {
    $('m-templates-modal').style.display = 'none';
  }

  function renderTemplatesModalBody() {
    const body = $('m-tpl-body');
    if (!body) return;
    const tpls = Array.isArray(state.promptTemplates) ? state.promptTemplates : [];
    const cardsHtml = tpls.length > 0
      ? tpls
          .map(
            (t, idx) => `<div class="m-tpl-card">
              <div class="m-tpl-head">
                <span class="m-tpl-name">${esc(t.name || '未命名模板')}</span>
                <button class="d-link-btn" style="color:var(--danger)" data-tpl-del="${idx}" type="button">删除</button>
              </div>
              ${t.desc ? `<div class="m-tpl-desc">${esc(t.desc)}</div>` : ''}
              <div class="m-tpl-prompt">${esc(t.prompt || '')}</div>
              <div class="m-tpl-acts">
                <button class="c-btn-sec" data-tpl-fill="${idx}" type="button" style="height:30px;padding:0 10px;font-size:12px">填入输入框</button>
                <button class="c-btn-primary" data-tpl-send="${idx}" type="button" style="width:auto;height:30px;padding:0 12px;font-size:12px">直接发送</button>
              </div>
            </div>`
          )
          .join('')
      : '<div style="text-align:center;color:var(--text-muted);padding:16px;font-size:12.5px">暂无提示词模板，可在下方快速添加（自动同步到电脑端）</div>';

    body.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:10px">
        ${cardsHtml}
        <div class="s-card" style="gap:8px;margin-top:4px">
          <div style="font-size:12.5px;font-weight:700">+ 新增同步模板</div>
          <input class="s-input" id="m-tpl-new-name" placeholder="模板名称（如：代码重构检查）" autocomplete="off" />
          <input class="s-input" id="m-tpl-new-desc" placeholder="简短描述（可选）" autocomplete="off" />
          <textarea class="s-input" id="m-tpl-new-prompt" rows="3" placeholder="输入模板 Prompt 内容…" style="height:auto;padding:8px 10px"></textarea>
          <button class="c-btn-primary" id="btn-m-tpl-add" type="button" style="height:38px;font-size:13px">保存并同步到电脑端</button>
        </div>
      </div>`;
  }

  function openDiagnosticLogModal() {
    let crashTxt = '';
    if (Native && typeof Native.getCrashLog === 'function') {
      try { crashTxt = String(Native.getCrashLog() || '').trim(); } catch {}
    }
    const cacheKeys = Object.keys(getAllOfflineCaches());
    const report = [
      `=== Antigravity Mobile 诊断报告 ===`,
      `时间: ${new Date().toLocaleString('zh-CN')}`,
      `客户端: ${Native ? `Android APK v${getLocalApkVersionName()} (#${getLocalApkVersionCode()})` : 'Web Browser'}`,
      `界面版本: ${getLocalWebHash() || 'built-in'}`,
      `当前电脑: ${state.host?.label || state.hostname || '--'}`,
      `当前链路: ${getEffectiveHostUrl() || state.host?.url || '--'}`,
      `WebSocket: ${state.wsConnected ? '已连接' : '未连接'} · 离线模式: ${state.offlineMode ? '是' : '否'}`,
      `已保存电脑: ${state.hosts.length} 台 · 本地离线缓存: ${cacheKeys.length} 台`,
      '',
      `=== 最近原生崩溃记录 (last_crash.txt) ===`,
      crashTxt || '（暂无崩溃记录，运行正常）'
    ].join('\n');

    state.previewCopyText = report;
    $('btn-m-preview-copy').style.display = 'inline-flex';
    $('m-preview-title').textContent = '诊断与崩溃日志';
    $('m-preview-sub').textContent = crashTxt ? '检测到历史异常日志，可一键复制反馈' : '运行正常 · 暂无原生崩溃';
    $('m-preview-body').innerHTML = `
      <div style="display:flex;flex-direction:column;gap:10px">
        <pre class="sh-out-box" style="max-height:65vh;margin:0">${esc(report)}</pre>
        ${crashTxt && Native && typeof Native.clearCrashLog === 'function' ? '<button class="m-btn-danger-outline" id="btn-m-clear-crash" type="button">清空历史崩溃日志</button>' : ''}
      </div>`;
    $('m-preview-modal').style.display = 'flex';
  }

  function updateMobileBatchBarUI() {
    const on = Boolean(state.batchMode);
    if ($('btn-d-batch')) $('btn-d-batch').classList.toggle('active', on);
    if ($('d-batch-bar')) $('d-batch-bar').style.display = on ? 'flex' : 'none';
    if ($('btn-d-batch-del')) {
      const cnt = state.batchSelected.size;
      $('btn-d-batch-del').textContent = `删除 (${cnt})`;
      $('btn-d-batch-del').disabled = cnt === 0;
    }
  }

  function renderDrawerList(resetScroll = false) {
    const q = state.search.trim().toLowerCase();
    const filtered = (state.conversations || []).filter((c) => {
      const running = Boolean(state.activeRuns[c.id]);
      if (state.filter === 'running' && !running) return false;
      if (state.filter === 'pinned' && !c.pinned) return false;
      if (!q) return true;
      return (c.title || '').toLowerCase().includes(q) || (c.cwd || '').toLowerCase().includes(q);
    });
    const contentHits = q && Array.isArray(state.drawerContentHits)
      ? state.drawerContentHits.filter((h) => h && h.convId && !filtered.some((c) => c.id === h.convId))
      : [];
    const el = $('d-conv-list');
    const savedScrollTop = resetScroll ? 0 : (el ? el.scrollTop : 0);
    if (filtered.length === 0 && contentHits.length === 0) {
      el.innerHTML = '<div style="text-align:center;color:var(--text-muted);font-size:12.5px;padding:24px 0">暂无匹配对话</div>';
      updateMobileBatchBarUI();
      return;
    }
    const batch = Boolean(state.batchMode);
    const titleHtml = filtered
      .map((c) => {
        const isAct = state.activeConv?.id === c.id;
        const isRun = Boolean(state.activeRuns[c.id]);
        const isUnread = state.unreadIds.has(c.id);
        const isSel = batch && state.batchSelected.has(c.id);
        const dot = batch
          ? `<input type="checkbox" class="d-batch-chk" data-batch-conv="${esc(c.id)}" ${isSel ? 'checked' : ''} aria-label="选择对话 ${esc(c.title || '新对话')}" />`
          : isRun
          ? '<span class="tool-spin"></span>'
          : isUnread
          ? '<span class="d-unread"></span>'
          : '';
        return `<div class="d-conv${isAct ? ' active' : ''}${isSel ? ' batch-sel' : ''}" data-open-conv="${esc(c.id)}">
          ${dot}
          <div class="d-conv-main">
            <div class="d-conv-t">${c.pinned ? '★ ' : ''}${esc(c.title || '新对话')}</div>
            <div class="d-conv-m">
              ${c.cwd ? `<span>${esc(shortName(c.cwd))}</span>` : ''}
              <span>${isRun ? '运行中' : fmtTimeAgo(c.updatedAt)}</span>
            </div>
          </div>
          ${
            batch
              ? ''
              : `<div class="d-conv-acts">
            <button class="d-conv-act${c.pinned ? ' pinned' : ''}" data-pin-conv="${esc(c.id)}" data-pinned="${c.pinned ? '1' : '0'}" type="button" title="${c.pinned ? '取消置顶' : '置顶'}" aria-label="${c.pinned ? '取消置顶' : '置顶'} ${esc(c.title || '新对话')}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="${c.pinned ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
            </button>
            <button class="d-conv-act" data-rename-conv="${esc(c.id)}" data-rename-title="${esc(c.title || '新对话')}" type="button" title="重命名" aria-label="重命名 ${esc(c.title || '新对话')}">
              <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </button>
            <button class="d-conv-act del" data-del-conv="${esc(c.id)}" data-del-title="${esc(c.title || '新对话')}" type="button" title="删除对话" aria-label="删除对话 ${esc(c.title || '新对话')}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
            </button>
          </div>`
          }
        </div>`;
      })
      .join('');
    const hitsHtml = contentHits.length > 0
      ? `<div style="font-size:11px;font-weight:700;color:var(--text-muted);padding:10px 8px 4px">🔍 正文全文命中 (${contentHits.length})</div>` +
        contentHits
          .map(
            (h) => `<div class="d-conv" data-open-conv="${esc(h.convId)}" data-find-q="${esc(state.search.trim())}">
              <div class="d-conv-main">
                <div class="d-conv-t">${highlightMobileSearch(h.title || '新对话', state.search.trim())}</div>
                <div class="d-hit-snippet">${highlightMobileSearch(h.snippet || '', state.search.trim())}</div>
              </div>
            </div>`
          )
          .join('')
      : '';
    el.innerHTML = titleHtml + hitsHtml;
    el.scrollTop = savedScrollTop;
    updateMobileBatchBarUI();
  }

  // =========================================================================
  // Mobile Account Switching (synced with Desktop AccountManager)
  // =========================================================================
  const M_ACC_GRADIENTS = [
    'linear-gradient(135deg, #6366f1, #38bdf8)',
    'linear-gradient(135deg, #ec4899, #f97316)',
    'linear-gradient(135deg, #10b981, #14b8a6)',
    'linear-gradient(135deg, #8b5cf6, #d946ef)',
    'linear-gradient(135deg, #f59e0b, #ef4444)',
    'linear-gradient(135deg, #0ea5e9, #2563eb)'
  ];

  function mAccHash(str) {
    const s = String(str || '');
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mAccAvatarBg(seed) {
    return M_ACC_GRADIENTS[mAccHash(seed || 'acc') % M_ACC_GRADIENTS.length];
  }

  function mAccTitle(acc) {
    if (!acc) return '未登录账号';
    return acc.label || acc.email || acc.name || (acc.rtPreview ? `RT ${acc.rtPreview}` : '未命名账号');
  }

  function mAccInitial(acc) {
    const raw = String(acc?.label || acc?.name || acc?.email || '').trim();
    return raw ? (Array.from(raw)[0] || '?').toUpperCase() : '?';
  }

  function mAccAuthBadge(method) {
    const m = String(method || '').toLowerCase();
    if (m === 'enterprise') return '企业版';
    return '个人版';
  }

  function mAccTierPill(acc) {
    const tier = String(acc?.subscriptionTier || acc?.quota?.subscriptionTier || '').trim().toUpperCase();
    if (!tier) return '';
    const map = {
      ULTRA: { label: 'Ultra', cls: 'tier-ultra' },
      PRO: { label: 'Pro', cls: 'tier-pro' },
      FREE: { label: 'Free', cls: 'tier-free' },
      ENTERPRISE: { label: 'Enterprise', cls: 'tier-enterprise' }
    };
    const info = map[tier] || { label: tier, cls: '' };
    return `<span class="m-acc-pill ${info.cls}">${esc(info.label)}</span>`;
  }

  const M_GEM_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M12 2C12 7.5 7.5 12 2 12H12V2Z" fill="#ea4335"/><path d="M12 2C12 7.5 16.5 12 22 12H12V2Z" fill="#fbbc05"/><path d="M12 22C12 16.5 16.5 12 22 12H12V22Z" fill="#34a853"/><path d="M12 22C12 16.5 7.5 12 2 12H12V22Z" fill="#4285f4"/></svg>';
  const M_CLAUDE_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z"/></svg>';
  const M_CLOCK_SVG = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>';

  function mAccGroupShortName(rawName) {
    const s = String(rawName || '').trim();
    if (/gemini/i.test(s)) return 'Gemini';
    if (/claude/i.test(s)) return 'Claude';
    if (/gpt/i.test(s)) return 'GPT';
    return s.replace(/\s*(quota|配额)\s*$/i, '').trim().slice(0, 12) || '模型';
  }

  function mAccQuotaSummary(quota) {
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
      const shortName = mAccGroupShortName(rawName);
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
    const gem = groups.find((g) => /gemini/i.test(g.rawName)) || groups[0];
    const claude = groups.find((g) => /claude|gpt/i.test(g.rawName)) || null;
    return {
      groups,
      gem5h: gem?.b5h ? gem.b5h.pct : null,
      gemWk: gem?.bWk ? gem.bWk.pct : null,
      claude5h: claude?.b5h ? claude.b5h.pct : null,
      claudeWk: claude?.bWk ? claude.bWk.pct : null,
      credits: quota.credits ? Number(quota.credits.remaining || 0) : null,
      fetchedAt: quota.fetchedAt || 0
    };
  }

  function mSortAccounts(accounts, sortMode) {
    if (!Array.isArray(accounts) || sortMode === 'default') return accounts;
    const scoreOf = (a) => {
      const qs = mAccQuotaSummary(a.quota);
      if (!qs) return { p: -1, s: -1 };
      if (sortMode === 'claude_5h') {
        return { p: qs.claude5h !== null ? qs.claude5h : -1, s: qs.claudeWk !== null ? qs.claudeWk : -1 };
      }
      return { p: qs.gem5h !== null ? qs.gem5h : -1, s: qs.gemWk !== null ? qs.gemWk : -1 };
    };
    return accounts.slice().sort((a, b) => {
      const sa = scoreOf(a);
      const sb = scoreOf(b);
      if (sb.p !== sa.p) return sb.p - sa.p;
      if (sb.s !== sa.s) return sb.s - sa.s;
      return (b.isActive ? 1 : 0) - (a.isActive ? 1 : 0);
    });
  }

  function mRenderQuotaCardsForSummary(qs) {
    if (!qs || !Array.isArray(qs.groups) || qs.groups.length === 0) return [];
    const c5 = [];
    const cW = [];
    const cE = [];
    for (const g of qs.groups) {
      if (g.b5h) c5.push(mRenderQuotaBarCard(g.kind, `${g.shortName} 5H`, g.b5h.pct, g.b5h.resetTime, '5h'));
      if (g.bWk) cW.push(mRenderQuotaBarCard(g.kind, `${g.shortName} 周配额`, g.bWk.pct, g.bWk.resetTime, 'weekly'));
      for (const eb of g.extraBuckets || []) {
        cE.push(mRenderQuotaBarCard(g.kind, `${g.shortName} ${eb.window || eb.name || ''}`.trim(), eb.pct, eb.resetTime, '5h'));
      }
    }
    return [...c5, ...cW, ...cE].filter(Boolean);
  }

  function mAccResetShort(iso) {
    if (!iso || String(iso).startsWith('1970-')) return '';
    const diff = Date.parse(iso) - Date.now();
    if (!diff || Number.isNaN(diff) || diff <= 0) return '';
    const mins = Math.ceil(diff / 60000);
    if (mins >= 1440) return `${Math.floor(mins / 1440)}d ${Math.floor((mins % 1440) / 60)}h`;
    if (mins >= 60) return `${Math.floor(mins / 60)}h ${mins % 60}m`;
    return `${mins}m`;
  }

  function mRenderQuotaBarCard(kind, label, pct, resetIso, windowType) {
    if (pct === null || pct === undefined) return '';
    const lvl = pct < 20 ? 'q-low' : pct < 50 ? 'q-mid' : 'q-ok';
    const resetTxt = mAccResetShort(resetIso);
    const resetHtml = resetTxt
      ? `<span class="m-acc-q-reset ${windowType === 'weekly' ? 'is-weekly' : 'is-5h'}">${M_CLOCK_SVG}<span>${esc(resetTxt)}</span></span>`
      : '<span class="m-acc-q-reset is-na">N/A</span>';
    return `<div class="m-acc-q-card">
      <span class="m-acc-q-icon">${kind === 'claude' ? M_CLAUDE_SVG : M_GEM_SVG}</span>
      <span class="m-acc-q-name">${esc(label)}</span>
      ${resetHtml}
      <span class="m-acc-q-pct ${lvl}">${pct}%</span>
      <div class="m-acc-q-track"><div class="m-acc-q-fill ${lvl}" style="width:${pct}%"></div></div>
    </div>`;
  }

  function renderDrawerAccountCard() {
    const av = $('d-acc-avatar');
    const nameEl = $('d-acc-name');
    const subEl = $('d-acc-sub');
    const cntEl = $('d-acc-count');
    if (!av || !nameEl || !subEl) return;

    const st = state.accountsState;
    const cur = st?.current;
    const count = Array.isArray(st?.accounts) ? st.accounts.length : 0;

    if (cntEl) {
      if (count > 0) {
        cntEl.style.display = 'inline-flex';
        cntEl.textContent = String(count);
      } else {
        cntEl.style.display = 'none';
      }
    }

    if (!st && state.accountsLoading) {
      av.textContent = '…';
      av.classList.remove('logged-out');
      nameEl.textContent = '账号读取中…';
      subEl.textContent = '同步电脑端凭证状态';
      return;
    }

    if (state.accountsBusy) {
      nameEl.textContent = '正在切换账号…';
      subEl.textContent = '校验凭证并刷新额度中';
      return;
    }

    if (cur?.loggedIn) {
      av.textContent = mAccInitial(cur);
      av.style.background = mAccAvatarBg(cur.email || cur.label || cur.rtPreview);
      av.classList.remove('logged-out');
      nameEl.textContent = mAccTitle(cur);
      subEl.textContent = cur.label && cur.email ? cur.email : `${mAccAuthBadge(cur.authMethod)} · 点击切换账号`;
    } else {
      av.textContent = '!';
      av.style.background = '';
      av.classList.add('logged-out');
      nameEl.textContent = '未登录账号';
      subEl.textContent = count > 0 ? `账号库有 ${count} 个可切换` : '点击使用 RT 登录';
    }
  }

  async function refreshMobileAccounts(silent = true) {
    if (!state.host?.url || state.offlineMode) return null;
    if (!silent) {
      state.accountsLoading = true;
      renderDrawerAccountCard();
      if ($('m-accounts-modal')?.style.display === 'flex') renderMobileAccountsModal();
    }
    try {
      const res = await apiFetch('/api/accounts', { timeoutMs: 12000 });
      if (res && res.ok) {
        state.accountsState = res;
      }
      return res;
    } catch (err) {
      if (!silent) showToast(`读取账号列表失败：${err.message}`, true);
      return null;
    } finally {
      state.accountsLoading = false;
      renderDrawerAccountCard();
      if ($('m-accounts-modal')?.style.display === 'flex') renderMobileAccountsModal();
      if ($('m-sheet')?.classList.contains('open') && state.sheetTab === 'status') renderSheetContent();
    }
  }

  function openMobileAccountsModal() {
    closeDrawer();
    closeSheet();
    const modal = $('m-accounts-modal');
    if (!modal) return;
    modal.style.display = 'flex';
    renderMobileAccountsModal();
    refreshMobileAccounts(false);
  }

  function closeMobileAccountsModal() {
    const modal = $('m-accounts-modal');
    if (modal) modal.style.display = 'none';
  }

  function renderMobileAccountsModal() {
    const body = $('m-acc-body');
    const sub = $('m-acc-sub');
    if (!body) return;

    const st = state.accountsState;
    const cur = st?.current;
    const accounts = Array.isArray(st?.accounts) ? st.accounts : [];
    const busy = Boolean(state.accountsBusy);

    if (sub) {
      sub.textContent = cur?.loggedIn
        ? `当前：${mAccTitle(cur)} · 共 ${accounts.length} 个已保存账号`
        : `未登录 · 共 ${accounts.length} 个已保存账号`;
    }

    if (!st && state.accountsLoading) {
      body.innerHTML = '<div class="s-card" style="text-align:center;color:var(--text-muted)">正在从电脑端读取账号列表…</div>';
      return;
    }

    const bannerHtml = cur?.loggedIn
      ? `<div class="m-acc-banner">
          <div class="m-acc-banner-left">
            <div class="d-acc-avatar" style="background:${mAccAvatarBg(cur.email || cur.label || cur.rtPreview)}">${esc(mAccInitial(cur))}</div>
            <div class="m-acc-body">
              <div class="m-acc-title-row">
                <span class="m-acc-title">${esc(mAccTitle(cur))}</span>
                ${mAccTierPill(cur)}
                <span class="m-acc-pill ok">当前生效</span>
              </div>
              <div class="m-acc-meta">${esc((cur.email && cur.label ? cur.email + ' · ' : '') + mAccAuthBadge(cur.authMethod) + (cur.rtPreview ? ' · RT ' + cur.rtPreview : ''))}</div>
            </div>
          </div>
          ${!cur.savedInVault ? `<button class="m-acc-sw-btn" data-m-acc-import="1" type="button" ${busy ? 'disabled' : ''}>保存到库</button>` : ''}
        </div>`
      : `<div class="m-acc-banner">
          <div class="m-acc-banner-left">
            <div class="d-acc-avatar logged-out">!</div>
            <div class="m-acc-body">
              <div class="m-acc-title">当前未登录 Antigravity</div>
              <div class="m-acc-meta">点击下方账号一键切换，或粘贴 RT 登录</div>
            </div>
          </div>
        </div>`;

    const sortedAccounts = mSortAccounts(accounts, state.accountsSort || 'default');
    const listHtml =
      sortedAccounts.length === 0
        ? '<div class="s-card" style="color:var(--text-muted);font-size:12.5px">电脑端账号库暂无已保存账号。你可以在电脑端添加，或点击下方「使用 RT 登录」。</div>'
        : sortedAccounts
            .map((a) => {
              const title = mAccTitle(a);
              const subText = a.label && a.email ? a.email : (a.rtPreview ? `RT: ${a.rtPreview}` : mAccAuthBadge(a.authMethod));
              const qs = mAccQuotaSummary(a.quota);
              const metaPills = [];
              const tierHtml = mAccTierPill(a);
              if (tierHtml) metaPills.push(tierHtml);
              metaPills.push(`<span class="m-acc-pill">${esc(mAccAuthBadge(a.authMethod))}</span>`);
              if (qs && qs.credits !== null && qs.credits > 0) {
                metaPills.push(`<span class="m-acc-pill">积分 ${fmtNum(qs.credits)}</span>`);
              }
              if (a.status === 'error') {
                metaPills.push('<span class="m-acc-pill err">上次校验异常</span>');
              }
              const qCards = mRenderQuotaCardsForSummary(qs);
              const quotaGridHtml = qCards.length > 0
                ? `<div class="m-acc-q-grid">${qCards.join('')}</div>`
                : '<div style="font-size:11px;color:var(--text-muted)">暂无额度数据 · 点击上方或卡片右侧刷新</div>';
              const refreshOneBtn = `<button class="m-acc-mini-btn" data-m-acc-refresh-one="${esc(a.id)}" type="button" ${busy || !a.hasRt ? 'disabled' : ''}>刷新</button>`;
              const btnHtml = a.isActive
                ? `<div class="m-acc-card-btns"><span class="m-acc-pill ok">使用中</span>${refreshOneBtn}</div>`
                : `<div class="m-acc-card-btns">${refreshOneBtn}<button class="m-acc-sw-btn" data-m-acc-switch="${esc(a.id)}" type="button" ${busy ? 'disabled' : ''}>${busy ? '处理中…' : '切换'}</button></div>`;
              return `<div class="m-acc-card ${a.isActive ? 'active' : ''}">
                <div class="m-acc-card-top">
                  <div class="d-acc-avatar" style="background:${mAccAvatarBg(a.email || a.label || a.id)}">${esc(mAccInitial(a))}</div>
                  <div class="m-acc-body">
                    <div class="m-acc-title-row"><span class="m-acc-title">${esc(title)}</span>${metaPills.join('')}</div>
                    <div class="m-acc-meta">${esc(subText)}</div>
                  </div>
                  ${btnHtml}
                </div>
                ${quotaGridHtml}
              </div>`;
            })
            .join('');

    const prog = state.accountsRefreshProgress;
    const refreshAllBtnHtml =
      accounts.length > 0
        ? `<div class="m-acc-refresh-row">
            <button class="c-btn-primary" data-m-acc-refresh-all="1" type="button" ${busy ? 'disabled' : ''} style="flex:1;height:38px;font-size:13px">${
              prog ? `正在刷新全部额度 (${prog.current}/${prog.total})…` : '一键刷新所有账号额度'
            }</button>
            ${prog ? `<button class="c-btn-sec m-acc-cancel-btn" data-m-acc-cancel-refresh="1" type="button" ${state.accountsCancelling ? 'disabled' : ''}>${state.accountsCancelling ? '停止中…' : '停止'}</button>` : ''}
          </div>`
        : '';

    const sortRowHtml =
      accounts.length >= 2
        ? `<div class="m-acc-sort-row">
            <span class="m-acc-sort-lbl">排序：</span>
            <button class="m-acc-sort-pill${(state.accountsSort || 'default') === 'default' ? ' active' : ''}" data-m-acc-sort="default" type="button">默认</button>
            <button class="m-acc-sort-pill${state.accountsSort === 'gemini_5h' ? ' active' : ''}" data-m-acc-sort="gemini_5h" type="button">Gemini 5H</button>
            <button class="m-acc-sort-pill${state.accountsSort === 'claude_5h' ? ' active' : ''}" data-m-acc-sort="claude_5h" type="button">Claude 5H</button>
          </div>`
        : '';

    const rtSectionHtml = state.mobileAccRtOpen
      ? `<div class="m-acc-rt-card">
          <div class="s-row">
            <strong style="font-size:13px">🔑 使用 Refresh Token (RT) 登录</strong>
            <button class="d-link-btn" data-m-acc-toggle-rt="0" type="button">收起</button>
          </div>
          <textarea id="m-acc-rt-input" rows="3" placeholder="粘贴 1//... 或 邮箱----1//...">${esc(state.mobileAccRtDraftInput || '')}</textarea>
          <input class="s-input" id="m-acc-rt-label" type="text" placeholder="备注名称（可选，如：主号 / 备用号）" value="${esc(state.mobileAccRtDraftLabel || '')}" />
          <button class="c-btn-primary" id="btn-m-acc-rt-submit" type="button" ${busy ? 'disabled' : ''} style="height:38px;font-size:13px">${busy ? '登录校验中…' : 'RT 登录并切换'}</button>
        </div>`
      : `<button class="c-btn-sec" data-m-acc-toggle-rt="1" type="button" style="width:100%;height:40px;font-size:13px">🔑 使用 Refresh Token (RT) 登录新账号</button>`;

    body.innerHTML = `<div class="m-acc-wrap">
      ${bannerHtml}
      ${refreshAllBtnHtml}
      <div class="m-acc-list-head">
        <div class="s-sec-title" style="margin:0">已保存账号 (${accounts.length})</div>
        ${sortRowHtml}
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">${listHtml}</div>
      ${rtSectionHtml}
    </div>`;
  }

  async function switchMobileAccount(accountId, { verify = true, force = false } = {}) {
    if (!accountId || state.accountsBusy) return;
    state.accountsBusy = true;
    renderDrawerAccountCard();
    renderMobileAccountsModal();
    try {
      const res = await apiFetch('/api/accounts/switch', {
        method: 'POST',
        body: { accountId, verify, rollbackOnFail: verify, force },
        timeoutMs: 30000
      });
      if (res?.needConfirmRunning) {
        state.accountsBusy = false;
        renderDrawerAccountCard();
        renderMobileAccountsModal();
        const ok = await showConfirm('确认切换账号', res.error || '电脑端有任务正在运行，切换账号可能影响进行中的请求，确定继续吗？', '继续切换');
        if (ok) await switchMobileAccount(accountId, { verify, force: true });
        return;
      }
      if (res?.state) state.accountsState = res.state;
      if (!res?.ok) {
        const rb = res?.rolledBack ? '（已自动恢复原账号）' : '';
        showToast(`切换失败${rb}：${res?.error || '未知错误'}`, true);
        if (verify && res?.rolledBack) {
          state.accountsBusy = false;
          renderDrawerAccountCard();
          renderMobileAccountsModal();
          const forceOk = await showConfirm('在线校验未通过', `${res?.error || 'RT 校验失败'}\n\n是否跳过在线校验并强制写入凭证？`, '强制切换');
          if (forceOk) await switchMobileAccount(accountId, { verify: false, force: true });
        }
        return;
      }
      if (res.quota && res.quota.ok) {
        state.quota = res.quota;
        renderDrawerQuota();
      } else {
        refreshQuota();
      }
      showToast(`已切换账号：${mAccTitle(res.account)}`);
    } catch (err) {
      showToast(`切换账号失败：${err.message}`, true);
    } finally {
      state.accountsBusy = false;
      renderDrawerAccountCard();
      renderMobileAccountsModal();
      if ($('m-sheet')?.classList.contains('open') && state.sheetTab === 'status') renderSheetContent();
    }
  }

  async function refreshSingleMobileAccountQuota(accountId, force = false) {
    if (!accountId || state.accountsBusy) return;
    state.accountsBusy = true;
    renderDrawerAccountCard();
    renderMobileAccountsModal();
    try {
      const res = await apiFetch('/api/accounts/refresh-one-quota', {
        method: 'POST',
        body: { accountId, force },
        timeoutMs: 30000
      });
      if (res?.needConfirmRunning) {
        state.accountsBusy = false;
        renderDrawerAccountCard();
        renderMobileAccountsModal();
        const ok = await showConfirm('确认刷新该账号额度', res.error || '电脑端有任务正在运行，刷新非当前账号额度会短暂切换凭证，确定继续吗？', '继续刷新');
        if (ok) await refreshSingleMobileAccountQuota(accountId, true);
        return;
      }
      if (res?.state) state.accountsState = res.state;
      if (res?.activeQuota && res.activeQuota.ok) {
        state.quota = res.activeQuota;
        renderDrawerQuota();
      }
      if (!res?.ok) {
        showToast(res?.error || '刷新该账号额度失败', true);
        return;
      }
      showToast(`已刷新「${mAccTitle(res.account)}」的实时额度`);
    } catch (err) {
      showToast(`刷新额度失败：${err.message}`, true);
    } finally {
      state.accountsBusy = false;
      renderDrawerAccountCard();
      renderMobileAccountsModal();
      if ($('m-sheet')?.classList.contains('open') && state.sheetTab === 'status') renderSheetContent();
    }
  }

  async function cancelRefreshAllMobileAccountQuotas() {
    if (!state.accountsRefreshProgress || state.accountsCancelling) return;
    state.accountsCancelling = true;
    renderMobileAccountsModal();
    try {
      await apiFetch('/api/accounts/cancel-refresh-all', { method: 'POST', body: {}, timeoutMs: 8000 });
    } catch {}
  }

  async function refreshAllMobileAccountQuotas(force = false) {
    if (state.accountsBusy) return;
    const total = Array.isArray(state.accountsState?.accounts) ? state.accountsState.accounts.length : 0;
    if (total === 0) {
      showToast('账号库暂无可刷新的账号', true);
      return;
    }
    state.accountsBusy = true;
    state.accountsCancelling = false;
    state.accountsRefreshProgress = { current: 0, total };
    renderDrawerAccountCard();
    renderMobileAccountsModal();
    try {
      const res = await apiFetch('/api/accounts/refresh-all-quotas', {
        method: 'POST',
        body: { force },
        timeoutMs: Math.max(45000, total * 25000)
      });
      if (res?.needConfirmRunning) {
        state.accountsBusy = false;
        state.accountsCancelling = false;
        state.accountsRefreshProgress = null;
        renderDrawerAccountCard();
        renderMobileAccountsModal();
        const ok = await showConfirm('确认刷新全部账号额度', res.error || '电脑端有任务正在运行，刷新全部额度会短暂切换凭证，确定继续吗？', '继续刷新');
        if (ok) await refreshAllMobileAccountQuotas(true);
        return;
      }
      if (res?.state) state.accountsState = res.state;
      if (!res?.ok) {
        showToast(res?.error || '批量刷新额度失败', true);
        return;
      }
      if (res.activeQuota && res.activeQuota.ok) {
        state.quota = res.activeQuota;
        renderDrawerQuota();
      }
      const msg = res.cancelled
        ? `已停止刷新：已完成 ${res.completed}/${res.total} 个`
        : res.failed > 0
          ? `全部额度刷新完成：成功 ${res.succeeded} 个，失败 ${res.failed} 个`
          : `已刷新全部 ${res.succeeded} 个账号的实时额度`;
      showToast(msg, res.failed > 0 && res.succeeded === 0);
    } catch (err) {
      showToast(`刷新全部额度失败：${err.message}`, true);
    } finally {
      state.accountsBusy = false;
      state.accountsCancelling = false;
      state.accountsRefreshProgress = null;
      renderDrawerAccountCard();
      renderMobileAccountsModal();
      if ($('m-sheet')?.classList.contains('open') && state.sheetTab === 'status') renderSheetContent();
    }
  }

  async function importCurrentMobileAccount() {
    if (state.accountsBusy) return;
    state.accountsBusy = true;
    renderMobileAccountsModal();
    try {
      const res = await apiFetch('/api/accounts/import-current', { method: 'POST', body: {}, timeoutMs: 15000 });
      if (res?.state) state.accountsState = res.state;
      if (!res?.ok) {
        showToast(res?.error || '保存当前账号失败', true);
        return;
      }
      showToast(`已保存当前账号：${mAccTitle(res.account)}`);
    } catch (err) {
      showToast(`保存失败：${err.message}`, true);
    } finally {
      state.accountsBusy = false;
      renderDrawerAccountCard();
      renderMobileAccountsModal();
    }
  }

  async function submitMobileRtLogin(force = false, verify = true, draft = null) {
    const inp = $('m-acc-rt-input');
    const lblInp = $('m-acc-rt-label');
    const rawInput = String(draft?.rawInput ?? inp?.value ?? state.mobileAccRtDraftInput ?? '').trim();
    const label = String(draft?.label ?? lblInp?.value ?? state.mobileAccRtDraftLabel ?? '').trim();
    state.mobileAccRtDraftInput = rawInput;
    state.mobileAccRtDraftLabel = label;
    if (!rawInput) {
      showToast('请先粘贴有效的 Refresh Token', true);
      return;
    }
    state.accountsBusy = true;
    renderDrawerAccountCard();
    renderMobileAccountsModal();
    try {
      const res = await apiFetch('/api/accounts/login-rt', {
        method: 'POST',
        body: { input: rawInput, label, verify, rollbackOnFail: verify, force },
        timeoutMs: 35000
      });
      if (res?.needConfirmRunning) {
        state.accountsBusy = false;
        renderMobileAccountsModal();
        const ok = await showConfirm('确认 RT 登录并切换', res.error || '电脑端有任务正在运行，确定继续切换吗？', '继续登录');
        if (ok) await submitMobileRtLogin(true, verify, { rawInput, label });
        return;
      }
      if (res?.state) state.accountsState = res.state;
      if (!res?.ok) {
        showToast(`RT 登录失败：${res?.error || '未知错误'}`, true);
        return;
      }
      state.mobileAccRtOpen = false;
      state.mobileAccRtDraftInput = '';
      state.mobileAccRtDraftLabel = '';
      if (res.quota && res.quota.ok) {
        state.quota = res.quota;
        renderDrawerQuota();
      } else {
        refreshQuota();
      }
      showToast(`RT 登录成功：${mAccTitle(res.account)}`);
    } catch (err) {
      showToast(`RT 登录异常：${err.message}`, true);
    } finally {
      state.accountsBusy = false;
      renderDrawerAccountCard();
      renderMobileAccountsModal();
    }
  }

  function pickQuotaGroup() {
    const groups = state.quota?.groups || [];
    if (groups.length === 0) return null;
    const id = String(state.activeConv?.model || state.settings.model || '').toLowerCase();
    const want3p = id.includes('claude') || id.includes('gpt');
    return groups.find((g) => (want3p ? /claude|gpt/i.test(g.name) : /gemini/i.test(g.name))) || groups[0];
  }

  function renderDrawerQuota() {
    const g = pickQuotaGroup();
    if (!g) {
      $('d-quota-title').textContent = '额度暂不可用';
      $('d-quota-bars').innerHTML = '';
      return;
    }
    $('d-quota-title').textContent = /claude|gpt/i.test(g.name) ? 'Claude/GPT 额度' : 'Gemini 额度';
    const b5 = (g.buckets || []).find((b) => b.window === '5h');
    const bW = (g.buckets || []).find((b) => b.window === 'weekly');
    $('d-quota-bars').innerHTML = [['5h', b5], ['周', bW]]
      .filter(([, b]) => Boolean(b))
      .map(([lbl, b]) => {
        const pct = Math.max(0, Math.min(100, Math.round((b.remaining_fraction ?? 0) * 100)));
        const cls = pct < 15 ? 'low' : pct < 40 ? 'mid' : '';
        return `<div class="q-bar-row"><span class="q-bar-lbl">${lbl}</span><div class="q-track"><div class="q-fill ${cls}" style="width:${pct}%"></div></div><span class="q-val">${pct}%</span></div>`;
      })
      .join('');
  }

  // =========================================================================
  // Multi-Agent Orchestration / Swarm Sync (v1.6.0)
  // =========================================================================
  const M_ORCH_STATUS = {
    working: { label: '运行中', cls: 'working' },
    done: { label: '已完成', cls: 'done' },
    waiting: { label: '待命中', cls: 'waiting' },
    killed: { label: '已终止', cls: 'killed' },
    stopped: { label: '未唤醒', cls: 'stopped' }
  };

  function formatMobileBoardHtml(text) {
    let html = esc(text || '');
    html = html.replace(/\[\s*done\s*\]/gi, '<span class="m-orch-done-pill">[done]</span>');
    html = html.replace(/@([a-z0-9][a-z0-9_-]{0,23})/gi, '<span class="m-orch-mention">@$1</span>');
    return html.replace(/\n/g, '<br/>');
  }

  function getMobileWorkerModelOptionsHtml(selectedId = '') {
    const base = Array.isArray(state.models) && state.models.length > 0 ? [...state.models] : [...FALLBACK_MODELS];
    const cur = String(selectedId || '').trim();
    if (cur && !base.some((m) => m && m.id === cur)) {
      base.unshift({ id: cur, label: modelLabel(cur) });
    }
    const hydro = base.filter((m) => /hydrogen/i.test(m.id));
    const others = base.filter((m) => !/hydrogen/i.test(m.id));
    let html = `<option value="" ${!cur ? 'selected' : ''}>跟随主模型</option>`;
    if (hydro.length > 0) {
      html += `<optgroup label="推荐执行模型 (Hydrogen)">${hydro
        .map((m) => `<option value="${esc(m.id)}" ${m.id === cur ? 'selected' : ''}>${esc(m.label || m.id)}</option>`)
        .join('')}</optgroup>`;
    }
    if (others.length > 0) {
      html += `<optgroup label="其他可用模型">${others
        .map((m) => `<option value="${esc(m.id)}" ${m.id === cur ? 'selected' : ''}>${esc(m.label || m.id)}</option>`)
        .join('')}</optgroup>`;
    }
    return html;
  }

  function compactModelTag(modelId) {
    const lbl = modelLabel(modelId || '');
    return lbl.replace(/^Gemini\s+4\s+/i, '').replace(/\s*\((High|XHigh|Medium|Low)\)$/i, ' ($1)');
  }

  function getMemberWorkerKey(m) {
    return String(m?.name || m?.conversationId || '').trim();
  }

  function fmtMemberTokenUsage(usage) {
    if (!usage || typeof usage !== 'object') return '';
    const tot =
      (Number(usage.inputTokens) || 0) +
      (Number(usage.outputTokens) || 0) +
      (Number(usage.cacheReadTokens) || 0) +
      (Number(usage.thinkingTokens) || 0);
    if (tot <= 0) return '';
    return `${fmtNum(tot)} tok`;
  }

  function cleanWorkerSummaryText(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    s = s.replace(/^(?:@[a-z0-9][a-z0-9_-]*\s+)+/i, '');
    s = s.replace(/^\[done\]\s*/i, '');
    return s.replace(/\s+/g, ' ').trim();
  }

  function getWorkerPrimarySummary(m) {
    if (!m) return '';
    if (m.status === 'working') {
      return cleanWorkerSummaryText(m.currentAction || m.lastAction || m.task || '正在执行中…');
    }
    if (m.status === 'done') {
      const doneRaw = m.latestOutput || (m.lastBoardPost && m.lastBoardPost.text) || m.task || m.lastAction || '已完成任务';
      return cleanWorkerSummaryText(doneRaw) || '已完成任务';
    }
    return cleanWorkerSummaryText(m.task || m.latestOutput || '等待任务');
  }

  function computeMobileChatOrchSig() {
    const data = state.orchData;
    if (!data) return '';
    const { fetchedAt, ...rest } = data;
    return JSON.stringify({
      convId: state.activeConv?.id || '',
      collapsed: Boolean(state.chatSubagentsCollapsed),
      expanded: Array.from(state.expandedInlineWorkers).sort(),
      data: rest
    });
  }

  function buildInChatWorkerMainHtml(m, wKey, isExpanded) {
    const st = M_ORCH_STATUS[m.status] || M_ORCH_STATUS.waiting;
    const summaryText = getWorkerPrimarySummary(m);
    const indicatorHtml = m.status === 'done'
      ? '<span class="m-csa-done-check" aria-hidden="true">✓</span>'
      : `<span class="m-orch-dot ${st.cls}"></span>`;
    return `<div class="m-csa-card-main" data-csa-toggle="${esc(wKey)}" role="button" tabindex="0" aria-expanded="${isExpanded ? 'true' : 'false'}">
      <div class="m-csa-card-top">
        ${indicatorHtml}
        <span class="m-csa-name">@${esc(m.name)}</span>
        <span class="m-orch-st-txt ${st.cls}">${st.label}</span>
        <span class="m-csa-card-right"><span class="m-csa-chevron">▾</span></span>
      </div>
      <div class="m-csa-summary">${esc(summaryText)}</div>
    </div>`;
  }

  function buildInChatWorkerDetailLiveHtml(m) {
    const fullRaw = m.status === 'done'
      ? (m.latestOutput || (m.lastBoardPost && m.lastBoardPost.text) || m.task || m.lastAction || '已完成任务')
      : (m.latestOutput || m.currentAction || m.lastAction || m.task || '等待任务');
    const cleanFull = String(fullRaw || '')
      .replace(/^(?:@[a-z0-9][a-z0-9_-]*\s+)+/i, '')
      .replace(/^\[done\]\s*/i, '')
      .trim();
    const summaryHtml = cleanFull
      ? `<div class="m-csa-detail-summary">${esc(cleanFull)}</div>`
      : '';
    const filesHtml = Array.isArray(m.touchedFiles) && m.touchedFiles.length > 0
      ? `<div class="m-csa-files">${m.touchedFiles.slice(0, 6).map((f) => `<button class="m-csa-file-chip" data-preview-file="${esc(f)}" type="button" title="预览 ${esc(f)}">📄 ${esc(f)}</button>`).join('')}</div>`
      : '';
    return `${summaryHtml}${filesHtml}`;
  }

  function buildInChatWorkerCardHtml(m, dataMode) {
    const wKey = getMemberWorkerKey(m);
    const st = M_ORCH_STATUS[m.status] || M_ORCH_STATUS.waiting;
    const isExpanded = state.expandedInlineWorkers.has(wKey);
    const roleLbl = m.source === 'subagent' ? `子代理·${m.role}` : m.isRoleWorker ? `辅助·${m.role}` : 'Worker';
    let detailHtml = '';
    if (isExpanded) {
      const canSteer = dataMode === 'swarm';
      const canStop = (m.status === 'working' || m.status === 'waiting') && (dataMode === 'swarm' || Boolean(m.conversationId));
      const canView = Boolean(m.conversationId && m.hasTranscript);
      const draftVal = state.inlineSteerDrafts[wKey] || '';
      const steerHtml = (canSteer || canStop || canView)
        ? `<div class="m-csa-steer-row">
            ${canSteer ? `<input class="m-csa-steer-input" type="text" data-csa-steer-key="${esc(wKey)}" data-csa-steer-target="${esc(m.name)}" value="${esc(draftVal)}" placeholder="给 @${esc(m.name)} 发指令…" aria-label="向 @${esc(m.name)} 发送指令" autocomplete="off" />` : ''}
            ${canSteer ? `<button class="m-csa-btn send" data-csa-steer-send="${esc(wKey)}" data-csa-target="${esc(m.name)}" type="button">发送</button>` : ''}
            ${canStop ? `<button class="m-csa-btn stop" data-csa-stop="${esc(m.name)}" data-csa-conv="${esc(m.conversationId || '')}" type="button">停止</button>` : ''}
            ${canView ? `<button class="m-csa-full-link" data-open-worker="${esc(m.conversationId)}" data-worker-name="${esc(m.name)}" data-worker-role="${esc(roleLbl)}" type="button">完整记录 ›</button>` : ''}
          </div>`
        : '';
      detailHtml = `<div class="m-csa-card-detail">
        <div class="m-csa-detail-live">${buildInChatWorkerDetailLiveHtml(m)}</div>
        ${steerHtml}
      </div>`;
    }
    return `<div class="m-csa-card ${st.cls}${isExpanded ? ' expanded' : ''}" data-csa-worker="${esc(wKey)}">
      ${buildInChatWorkerMainHtml(m, wKey, isExpanded)}
      ${detailHtml}
    </div>`;
  }

  function buildInChatSubagentsHeaderHtml(data) {
    const sum = data.summary || { total: 0, working: 0, done: 0 };
    const total = sum.total || 0;
    const working = sum.working || 0;
    const done = sum.done || 0;
    const parts = [];
    if (working > 0) parts.push(`${working} 运行`);
    if (done > 0) parts.push(`${done} 完成`);
    if (parts.length === 0 && total > 0) parts.push(`${total} 项`);
    const summaryTxt = parts.length > 0 ? `⚡ 子代理进展 · ${parts.join(' / ')}` : '⚡ 子代理进展';
    const isCollapsed = Boolean(state.chatSubagentsCollapsed);
    return `<div class="m-csa-head">
      <div class="m-csa-head-left">
        <span class="m-csa-head-text">${esc(summaryTxt)}</span>
      </div>
      <button class="m-csa-toggle-btn" data-toggle-csa-list type="button" aria-expanded="${isCollapsed ? 'false' : 'true'}">${isCollapsed ? '展开' : '收起'}</button>
    </div>`;
  }

  function mobileMsgHasOrchTool(msg) {
    if (!msg) return false;
    const isOrchName = (name) => /(?:^|:)(?:swarm|invoke_subagent|run_workflow)$/i.test(String(name || '').trim());
    if (Array.isArray(msg.tools) && msg.tools.some((t) => isOrchName(t?.name))) return true;
    if (Array.isArray(msg.blocks) && msg.blocks.some((b) => b?.type === 'tool' && isOrchName(b.tool?.name))) return true;
    return false;
  }

  function renderInChatSubagents(stickIfNear = false, forceRender = false) {
    const inner = $('m-feed-inner');
    if (!inner) return false;
    const data = state.orchData;
    const existingGlobal = inner.querySelector('#m-chat-subagents');
    if (!data || !data.active) {
      if (existingGlobal) existingGlobal.remove();
      state.chatOrchSig = '';
      return false;
    }

    if (inner.querySelector('.m-welcome')) {
      if (existingGlobal) existingGlobal.remove();
      return false;
    }

    const members = Array.isArray(data.members) ? data.members : [];
    const workers = [
      ...members.filter((m) => m.role !== 'coordinator' && !m.isRoleWorker),
      ...members.filter((m) => m.role !== 'coordinator' && m.isRoleWorker)
    ];
    const workflows = Array.isArray(data.workflows) ? data.workflows : [];
    const hasLiveActivity =
      workers.some((m) => m.status === 'working') ||
      workflows.some((w) => /running|pending/i.test(String(w?.state || '')));

    const assistantRows = Array.from(inner.querySelectorAll('.msg-row.assistant'));
    const latestRow =
      assistantRows.slice().reverse().find((r) => r.querySelector(':scope > .m-streaming')) ||
      assistantRows[assistantRows.length - 1] ||
      null;
    const latestMsgId = latestRow?.dataset.msgId || '';
    const latestMsg = (state.activeConv?.messages || []).find((m, idx) => String(m?.id || `idx-${idx}`) === latestMsgId) || null;
    if (!hasLiveActivity && !state.orchestrationMode && !mobileMsgHasOrchTool(latestMsg)) {
      if (existingGlobal) existingGlobal.remove();
      state.chatOrchSig = '';
      return false;
    }

    let mountTarget = latestRow;
    let insertBeforeEl = null;
    if (mountTarget) {
      insertBeforeEl = mountTarget.querySelector(':scope > .m-streaming, :scope > .m-error-box, :scope > .msg-foot');
    } else {
      mountTarget = inner;
    }

    const nextSig = computeMobileChatOrchSig();
    if (!forceRender && existingGlobal && existingGlobal.parentElement === mountTarget && nextSig === state.chatOrchSig) {
      return true;
    }
    state.chatOrchSig = nextSig;

    const shouldStick = stickIfNear && isFeedNearBottom();

    let deck = existingGlobal;
    if (!deck) {
      deck = document.createElement('div');
      deck.id = 'm-chat-subagents';
      deck.className = 'm-chat-subagents';
    }
    deck.classList.toggle('collapsed', Boolean(state.chatSubagentsCollapsed));
    if (deck.parentElement !== mountTarget) {
      if (insertBeforeEl) mountTarget.insertBefore(deck, insertBeforeEl);
      else mountTarget.appendChild(deck);
    } else if (insertBeforeEl && deck.nextElementSibling !== insertBeforeEl) {
      mountTarget.insertBefore(deck, insertBeforeEl);
    }

    // Check if we can incrementally update existing deck without touching focused inline steer inputs
    const prevHead = deck.querySelector(':scope > .m-csa-head');
    const prevCardsWrap = deck.querySelector(':scope > .m-csa-cards');
    const wrap = document.createElement('div');
    wrap.innerHTML = buildInChatSubagentsHeaderHtml(data);
    const nextHead = wrap.firstElementChild;
    if (prevHead && nextHead) prevHead.replaceWith(nextHead);
    else if (!prevHead && nextHead) deck.prepend(nextHead);

    let cardsWrap = prevCardsWrap;
    if (!cardsWrap) {
      cardsWrap = document.createElement('div');
      cardsWrap.className = 'm-csa-cards';
      deck.appendChild(cardsWrap);
    }

    if (workers.length === 0 && workflows.length === 0) {
      cardsWrap.innerHTML = '<div class="m-csa-empty-wait"><span class="tool-spin"></span><span>协调者正在拆解并派发子 Agent…</span></div>';
    } else {
      const existingByKey = new Map();
      Array.from(cardsWrap.querySelectorAll(':scope > .m-csa-card[data-csa-worker]')).forEach((el) => {
        existingByKey.set(el.dataset.csaWorker, el);
      });
      const orderedCards = [];
      for (const m of workers) {
        const wKey = getMemberWorkerKey(m);
        const isExpanded = state.expandedInlineWorkers.has(wKey);
        const st = M_ORCH_STATUS[m.status] || M_ORCH_STATUS.waiting;
        const existingCard = existingByKey.get(wKey);
        const existingHasDetail = Boolean(existingCard && existingCard.querySelector(':scope > .m-csa-card-detail'));

        if (existingCard && isExpanded && existingHasDetail) {
          // Patch main & live detail in-place while preserving steer <input> DOM node, focus, and IME state!
          existingCard.className = `m-csa-card ${st.cls} expanded`;
          const mainEl = existingCard.querySelector(':scope > .m-csa-card-main');
          if (mainEl) {
            wrap.innerHTML = buildInChatWorkerMainHtml(m, wKey, true);
            if (wrap.firstElementChild) mainEl.replaceWith(wrap.firstElementChild);
          }
          const liveDetailEl = existingCard.querySelector('.m-csa-detail-live');
          if (liveDetailEl) {
            liveDetailEl.innerHTML = buildInChatWorkerDetailLiveHtml(m);
          }
          const steerRow = existingCard.querySelector('.m-csa-steer-row');
          if (steerRow) {
            const canStop = (m.status === 'working' || m.status === 'waiting') && (data.mode === 'swarm' || Boolean(m.conversationId));
            const oldStop = steerRow.querySelector('[data-csa-stop]');
            if (canStop && !oldStop) {
              wrap.innerHTML = `<button class="m-csa-btn stop" data-csa-stop="${esc(m.name)}" data-csa-conv="${esc(m.conversationId || '')}" type="button">停止</button>`;
              const fullLink = steerRow.querySelector('.m-csa-full-link');
              if (wrap.firstElementChild) steerRow.insertBefore(wrap.firstElementChild, fullLink || null);
            } else if (!canStop && oldStop) {
              oldStop.remove();
            }
          }
          orderedCards.push(existingCard);
        } else if (existingCard && !isExpanded && !existingHasDetail) {
          existingCard.className = `m-csa-card ${st.cls}`;
          const mainEl = existingCard.querySelector(':scope > .m-csa-card-main');
          if (mainEl) {
            wrap.innerHTML = buildInChatWorkerMainHtml(m, wKey, false);
            if (wrap.firstElementChild) mainEl.replaceWith(wrap.firstElementChild);
          }
          orderedCards.push(existingCard);
        } else {
          wrap.innerHTML = buildInChatWorkerCardHtml(m, data.mode);
          if (wrap.firstElementChild) orderedCards.push(wrap.firstElementChild);
        }
      }
      for (const wf of workflows) {
        const wfSum = wf.summary || wf.description || 'Workflow';
        wrap.innerHTML = `<div class="m-csa-card ${wf.state === 'RUNNING' ? 'working' : 'done'}">
          <div class="m-csa-card-main">
            <div class="m-csa-card-top">
              <span class="m-orch-dot ${wf.state === 'RUNNING' ? 'working' : 'done'}"></span>
              <span class="m-csa-name">Workflow</span>
              <span class="m-orch-st-txt ${wf.state === 'RUNNING' ? 'working' : 'done'}">${esc(wf.state || 'DONE')}</span>
            </div>
            <div class="m-csa-summary">${esc(wfSum)}</div>
          </div>
        </div>`;
        if (wrap.firstElementChild) orderedCards.push(wrap.firstElementChild);
      }

      // Sync children order cleanly without detaching preserved focused cards unnecessarily
      cardsWrap.querySelectorAll(':scope > .m-csa-empty-wait').forEach((n) => n.remove());
      const keepSet = new Set(orderedCards);
      Array.from(cardsWrap.children).forEach((ch) => {
        if (!keepSet.has(ch)) ch.remove();
      });
      for (let idx = 0; idx < orderedCards.length; idx++) {
        const card = orderedCards[idx];
        const curAt = cardsWrap.children[idx];
        if (curAt !== card) {
          cardsWrap.insertBefore(card, curAt || null);
        }
      }
    }

    if (shouldStick) scrollFeedToBottom();
    return true;
  }

  async function sendInlineWorkerSteer(workerKey, targetName, inputEl) {
    const convId = state.activeConv?.id;
    const msg = String(inputEl ? inputEl.value : (state.inlineSteerDrafts[workerKey] || '')).trim();
    if (!convId || !msg) {
      showToast('请输入要发送给子 Agent 的指令', true);
      inputEl?.focus();
      return;
    }
    try {
      const res = await apiFetch(`/api/orchestration/${encodeURIComponent(convId)}/steer`, {
        method: 'POST',
        timeoutMs: 12000,
        body: { action: 'post', target: targetName, message: msg }
      });
      delete state.inlineSteerDrafts[workerKey];
      if (inputEl) inputEl.value = '';
      if (res?.orchestration) {
        state.orchData = res.orchestration;
        updateOrchestrationUI();
      }
      showToast(`已向 @${targetName} 发送指令`);
    } catch (err) {
      showToast(`发送失败：${err.message}`, true);
    }
  }

  async function stopInlineWorker(targetName, workerConvId = '') {
    const convId = state.activeConv?.id;
    if (!convId || !targetName) return;
    try {
      const res = await apiFetch(`/api/orchestration/${encodeURIComponent(convId)}/steer`, {
        method: 'POST',
        timeoutMs: 12000,
        body: { action: 'stop', target: targetName, workerConvId }
      });
      if (res?.orchestration) {
        state.orchData = res.orchestration;
        updateOrchestrationUI();
      }
      showToast(`已向 @${targetName} 发送停止信号`);
    } catch (err) {
      showToast(`停止失败：${err.message}`, true);
    }
  }

  function updateOrchestrationUI() {
    const data = state.orchData;
    const isActive = Boolean(data?.active);
    const isSwarmActive = Boolean(isActive && data?.mode === 'swarm');
    const total = isActive ? (data.summary?.total || data.members?.length || 0) : 0;
    const working = isActive ? (data.summary?.working || 0) : 0;
    const isOn = Boolean(state.orchestrationMode);

    const chip = $('btn-m-orch-toggle');
    if (chip) {
      chip.classList.toggle('active', isOn);
      chip.classList.toggle('running', Boolean(working > 0));
      chip.setAttribute('aria-checked', isOn ? 'true' : 'false');
    }

    const sheetBody = $('m-sheet-body');
    const ctrlSwitch = sheetBody ? sheetBody.querySelector('#btn-s-ctrl-orch-toggle') : null;
    if (ctrlSwitch) {
      ctrlSwitch.classList.toggle('active', isOn);
      ctrlSwitch.setAttribute('aria-checked', isOn ? 'true' : 'false');
      const lbl = ctrlSwitch.querySelector('.s-orch-switch-text');
      if (lbl) lbl.textContent = isOn ? '已开启' : '已关闭';
    }
    const ctrlSel = sheetBody ? sheetBody.querySelector('#s-ctrl-orch-worker-model') : null;
    if (ctrlSel) {
      ctrlSel.value = String(state.settings.orchestrationWorkerModel || '').trim();
    }

    const badge = $('m-orch-tab-badge');
    if (badge) {
      if (total > 0) {
        badge.style.display = 'inline-flex';
        badge.textContent = String(total);
        badge.classList.toggle('working', working > 0);
      } else {
        badge.style.display = 'none';
        badge.textContent = '';
        badge.classList.remove('working');
      }
    }

    // Keep #m-orch-banner hidden to preserve mobile chat viewport height; settings live in Control sheet
    const banner = $('m-orch-banner');
    if (banner) banner.style.display = 'none';

    const renderedInChat = renderInChatSubagents(true);
    const workersStrip = $('m-orch-workers');
    if (workersStrip) {
      const workers = isActive && Array.isArray(data.members)
        ? data.members.filter((m) => m.role !== 'coordinator' && !m.isRoleWorker)
        : [];
      const hasLiveWorkers = workers.some((m) => m.status === 'working');
      if (workers.length === 0 || renderedInChat || (!hasLiveWorkers && !isOn)) {
        workersStrip.style.display = 'none';
        workersStrip.innerHTML = '';
      } else {
        workersStrip.style.display = 'block';
        const expanded = state.orchStripExpanded !== false;
        const rowsHtml = workers
          .map((m) => {
            const st = M_ORCH_STATUS[m.status] || M_ORCH_STATUS.waiting;
            const roleLbl = m.source === 'subagent' ? `子代理·${m.role}` : 'Worker';
            const canView = Boolean(m.conversationId && m.hasTranscript);
            const what = m.lastAction || m.latestOutput || m.task || '等待任务…';
            const filesHtml = Array.isArray(m.touchedFiles) && m.touchedFiles.length > 0
              ? `<div class="m-orch-files-row">${m.touchedFiles.slice(0, 4).map((f) => `<span class="m-orch-file-chip" data-preview-file="${esc(f)}">✏️ ${esc(f)}</span>`).join('')}</div>`
              : '';
            return `<div class="m-orch-w-row ${st.cls}" ${canView ? `data-open-worker="${esc(m.conversationId)}" data-worker-name="${esc(m.name)}" data-worker-role="${esc(roleLbl)}"` : ''}>
              <div class="m-orch-w-top">
                <span class="m-orch-dot ${st.cls}"></span>
                <strong>@${esc(m.name)}</strong>
                <span class="m-orch-st-txt ${st.cls}">${st.label}</span>
                ${m.toolCount > 0 ? `<span class="m-orch-tag">${m.toolCount}工具</span>` : ''}
                ${canView ? '<span class="m-orch-w-more">详情 ›</span>' : ''}
              </div>
              ${m.task ? `<div class="m-orch-w-task">分工：${esc(m.task)}</div>` : ''}
              <div class="m-orch-w-act">${esc(what)}</div>
              ${filesHtml}
            </div>`;
          })
          .join('');
        workersStrip.innerHTML = `<div class="m-orch-w-head" data-toggle-m-workers="1">
          <span>🧩 子 Agent 实时动态 (${workers.length})</span>
          <span class="m-orch-w-tog">${expanded ? '收起 ▾' : '展开 ▸'}</span>
        </div>${expanded ? `<div class="m-orch-w-list">${rowsHtml}</div>` : ''}`;
      }
    }
  }

  function stopOrchPolling() {
    if (state.orchPollTimer) {
      clearInterval(state.orchPollTimer);
      state.orchPollTimer = null;
    }
  }

  function syncOrchPolling() {
    const sheetOpen = $('m-sheet')?.classList.contains('open') && state.sheetTab === 'orch';
    const isRunning = hasActiveStreamingInCurrentConv();
    const hasWorking = Boolean(state.orchData?.summary?.working > 0);
    const orchActive = Boolean(state.orchData?.active);
    const shouldPoll = isRunning || hasWorking || (sheetOpen && orchActive);
    if (shouldPoll && !state.orchPollTimer) {
      state.orchPollTimer = setInterval(() => {
        const stillRunning = hasActiveStreamingInCurrentConv();
        const stillWorking = Boolean(state.orchData?.summary?.working > 0);
        const stillSheet = $('m-sheet')?.classList.contains('open') && state.sheetTab === 'orch';
        if (stillRunning || stillWorking || (stillSheet && state.orchData?.active)) {
          fetchOrchestrationState(true);
        } else {
          stopOrchPolling();
        }
      }, 2500);
    } else if (!shouldPoll && state.orchPollTimer) {
      stopOrchPolling();
    }
  }

  async function fetchOrchestrationState(silent = false) {
    const conv = state.activeConv;
    if (!conv?.id || !state.host?.url) {
      state.orchData = null;
      updateOrchestrationUI();
      return null;
    }
    const targetId = conv.id;
    if (!silent) state.orchLoading = true;
    try {
      const res = await apiFetch(`/api/orchestration/${encodeURIComponent(targetId)}`, { timeoutMs: 8000 });
      if (state.activeConv?.id !== targetId) return null;
      state.orchData = res?.orchestration || null;
      updateOrchestrationUI();
      if ($('m-sheet')?.classList.contains('open') && state.sheetTab === 'orch') {
        renderOrchSheetBody(silent);
        syncOrchPolling();
      }
      return state.orchData;
    } catch {
      return null;
    } finally {
      state.orchLoading = false;
    }
  }

  async function setMobileOrchestrationMode(enabled) {
    const val = Boolean(enabled);
    state.orchestrationMode = val;
    state.settings.orchestrationMode = val;
    updateOrchestrationUI();
    try {
      await apiFetch('/api/settings', { method: 'POST', body: { orchestrationMode: val } });
    } catch {}
  }

  async function setMobileOrchestrationWorkerModel(modelId) {
    const clean = String(modelId || '').trim();
    state.settings.orchestrationWorkerModel = clean;
    updateOrchestrationUI();
    await apiFetch('/api/settings', { method: 'POST', body: { orchestrationWorkerModel: clean } }).catch(() => {});
    if ($('m-sheet')?.classList.contains('open')) {
      if (state.sheetTab === 'orch') renderOrchSheetBody(true);
      else if (state.sheetTab === 'control') renderSheetContent(true);
    }
    showToast(clean ? `Worker 执行模型已设为：${modelLabel(clean)}` : 'Worker 执行模型已设为：跟随主模型');
  }

  async function applyMobileNeonHydrogenPreset() {
    const base = Array.isArray(state.models) && state.models.length > 0 ? state.models : FALLBACK_MODELS;
    const mainTarget =
      base.find((m) => m.id === 'gemini-4-neon-high') ||
      base.find((m) => m.id === 'gemini-4-neon-xhigh') ||
      base.find((m) => /neon/i.test(m.id) && !/orchestrator/i.test(m.id)) ||
      base.find((m) => /neon/i.test(m.id));
    const workerTarget =
      base.find((m) => m.id === 'gemini-4-hydrogen-high') ||
      base.find((m) => m.id === 'gemini-4-hydrogen-xhigh') ||
      base.find((m) => /hydrogen/i.test(m.id));
    if (!mainTarget || !workerTarget) {
      showToast('模型列表中缺少 Neon 或 Hydrogen 模型', true);
      return;
    }
    state.settings.orchestrationWorkerModel = workerTarget.id;
    state.settings.orchestrationMode = true;
    state.orchestrationMode = true;
    await Promise.all([
      selectActiveModel(mainTarget.id),
      apiFetch('/api/settings', { method: 'POST', body: { orchestrationMode: true, orchestrationWorkerModel: workerTarget.id } }).catch(() => {})
    ]);
    updateOrchestrationUI();
    if ($('m-sheet')?.classList.contains('open')) {
      if (state.sheetTab === 'orch') renderOrchSheetBody(true);
      else if (state.sheetTab === 'control') renderSheetContent(true);
    }
    showToast(`已应用双模型编排：主 ${compactModelTag(mainTarget.id)} → 执行 ${compactModelTag(workerTarget.id)}`);
  }

  function renderMobileOrchModelCard(data) {
    const base = Array.isArray(state.models) && state.models.length > 0 ? state.models : FALLBACK_MODELS;
    const mainId = state.activeConv?.model || state.settings.model || '';
    const workerId = String(state.settings.orchestrationWorkerModel || '').trim();
    const hasNeon = base.some((m) => /neon/i.test(m.id));
    const hasHydro = base.some((m) => /hydrogen/i.test(m.id));
    const alreadyNh = /neon/i.test(mainId) && /hydrogen/i.test(workerId);
    const isActiveSwarm = Boolean(data?.active && data.mode === 'swarm');

    return `<div class="s-card m-orch-model-card">
      <div class="s-row">
        <strong style="font-size:12.5px">双模型编排配置</strong>
        ${
          hasNeon && hasHydro
            ? `<button class="m-orch-preset-btn${alreadyNh ? ' applied' : ''}" id="btn-s-orch-preset-nh" type="button">${alreadyNh ? '✓ Neon + Hydrogen' : '✨ Neon + Hydrogen'}</button>`
            : ''
        }
      </div>
      <div class="m-orch-model-row">
        <span class="m-orch-model-lbl">主模型 (协调)</span>
        <button class="m-orch-worker-btn" id="btn-s-orch-pick-main" type="button">
          <span>${esc(modelLabel(mainId))}</span>
          <span class="m-orch-caret">▾</span>
        </button>
      </div>
      <div class="m-orch-model-row">
        <span class="m-orch-model-lbl">执行 (Worker)</span>
        <button class="m-orch-worker-btn" id="btn-s-orch-pick-worker" type="button">
          <span>${esc(workerId ? modelLabel(workerId) : '跟随主模型（与协调者一致）')}</span>
          <span class="m-orch-caret">▾</span>
        </button>
      </div>
      ${
        isActiveSwarm && workerId
          ? `<button class="c-btn-sec" id="btn-s-orch-apply-workers" type="button" style="height:34px;font-size:12px">同步切换在线 Workers → ${esc(compactModelTag(workerId))}</button>`
          : ''
      }
    </div>`;
  }

  async function pickMobileOrchestratorModel() {
    const base = Array.isArray(state.models) && state.models.length > 0 ? state.models : FALLBACK_MODELS;
    const target =
      base.find((m) => m.id === 'gemini-pro-orchestrator-neon') ||
      base.find((m) => /orchestrator/i.test(m.id));
    if (!target) {
      showToast('当前模型列表暂无 Orchestrator 模型', true);
      return;
    }
    await selectActiveModel(target.id);
    if ($('m-sheet')?.classList.contains('open') && state.sheetTab === 'orch') {
      renderOrchSheetBody(true);
    }
  }

  async function openWorkerTranscriptModal(workerConvId, memberName, memberRole) {
    if (!workerConvId) return;
    state.previewCopyText = '';
    $('btn-m-preview-copy').style.display = 'none';
    $('m-preview-title').textContent = `Agent 轨迹 · @${memberName || workerConvId.slice(0, 8)}`;
    $('m-preview-sub').textContent = `${memberRole || 'Worker'} · 正在加载执行记录…`;
    $('m-preview-body').innerHTML = '<div style="color:var(--text-muted);text-align:center;padding:24px">正在读取 Agent 执行轨迹…</div>';
    $('m-preview-modal').style.display = 'flex';
    try {
      const res = await apiFetch(`/api/orchestration/worker/${encodeURIComponent(workerConvId)}`, { timeoutMs: 12000 });
      const w = res?.worker || res;
      if (!w?.ok) throw new Error(w?.error || '该 Agent 暂无落盘记录');
      const msgs = Array.isArray(w.messages) ? w.messages : [];
      $('m-preview-sub').textContent = `${memberRole || 'Worker'}${w.model ? ` · ${w.model}` : ''} · 共 ${w.totalMessages || msgs.length} 条`;
      const dump = msgs.map((m) => `[${m.role === 'user' ? 'Task' : memberName}]\n${m.text || ''}`).join('\n\n---\n\n');
      state.previewCopyText = dump;
      if (dump) $('btn-m-preview-copy').style.display = 'inline-flex';
      const sum = w.summary || {};
      const sumFiles = Array.isArray(sum.touchedFiles) && sum.touchedFiles.length > 0
        ? `<div class="m-orch-files-row" style="margin-top:6px">${sum.touchedFiles.map((f) => `<span class="m-orch-file-chip" data-preview-file="${esc(f)}">✏️ ${esc(f)}</span>`).join('')}</div>`
        : '';
      const sumActs = Array.isArray(sum.recentActions) && sum.recentActions.length > 0
        ? `<div class="m-orch-acts-list" style="margin-top:6px">${sum.recentActions.map((a) => `<div class="m-orch-act-item"><span>${esc(a.icon || '•')}</span><span>${esc(a.label || '')}</span></div>`).join('')}</div>`
        : '';
      const sumCardHtml = `<div class="m-wt-summary-card">
        <div class="s-row">
          <strong style="font-size:12.5px">📋 执行概览（${sum.toolCount || 0} 次工具 · ${sum.touchedFiles?.length || 0} 个文件）</strong>
          <button class="d-link-btn" data-m-wt-refresh-id="${esc(workerConvId)}" data-m-wt-refresh-name="${esc(memberName || '')}" data-m-wt-refresh-role="${esc(memberRole || 'Worker')}" type="button">🔄 刷新</button>
        </div>
        ${sumFiles}
        ${sumActs}
      </div>`;
      if (msgs.length === 0) {
        $('m-preview-body').innerHTML = `${sumCardHtml}<div style="color:var(--text-muted);text-align:center;padding:24px">暂无输出内容</div>`;
        return;
      }
      $('m-preview-body').innerHTML = `${sumCardHtml}<div class="m-wt-list">${msgs
        .map((m) => {
          const isUser = m.role === 'user';
          const toolsHtml =
            Array.isArray(m.tools) && m.tools.length > 0
              ? `<div class="m-wt-tools">${m.tools
                  .map((t) => {
                    const p = t.parameters || {};
                    const tgt = p.Path || p.TargetFile || p.CommandLine || p.query || p.Query || '';
                    const brief = tgt ? ` ${String(tgt).slice(0, 44)}` : '';
                    return `<span class="m-wt-tool">${esc(t.name || 'tool')}${esc(brief)}</span>`;
                  })
                  .join('')}</div>`
              : '';
          const bodyHtml = m.text
            ? `<div class="md-body">${renderMarkdown(m.text)}</div>`
            : toolsHtml
            ? ''
            : '<div style="font-size:12px;color:var(--text-muted)">（仅工具调用）</div>';
          return `<div class="m-wt-msg ${isUser ? 'user' : 'assistant'}">
            <div class="m-wt-head">
              <strong>${esc(isUser ? '任务分配 / 指令' : `@${memberName || 'Agent'}`)}</strong>
              <span>${m.timestamp ? esc(fmtClock(m.timestamp)) : ''}</span>
            </div>
            ${toolsHtml}
            ${bodyHtml}
          </div>`;
        })
        .join('')}</div>`;
    } catch (err) {
      $('m-preview-body').innerHTML = `<div class="c-error">加载失败：${esc(err.message)}</div>`;
    }
  }

  function computeMobileOrchRenderSig() {
    const mainId = state.activeConv?.model || state.settings.model || '';
    const workerId = String(state.settings.orchestrationWorkerModel || '').trim();
    const { fetchedAt, ...rest } = state.orchData || {};
    return JSON.stringify({
      mainId,
      workerId,
      modeOn: Boolean(state.orchestrationMode),
      modelCount: (state.models || []).length,
      data: rest
    });
  }

  function renderOrchSheetBody(silent = false) {
    const body = $('m-sheet-body');
    if (!body || state.sheetTab !== 'orch') return;
    if (silent) {
      const ae = document.activeElement;
      if (ae && body.contains(ae) && /^(SELECT|INPUT|TEXTAREA)$/.test(ae.tagName)) {
        return;
      }
      if ($('m-model-modal')?.style.display === 'flex') {
        return;
      }
    }
    const nextSig = computeMobileOrchRenderSig();
    if (silent && nextSig === state.orchRenderSig) {
      return;
    }
    state.orchRenderSig = nextSig;

    const prevSteer = silent ? $('s-orch-steer-input') : null;
    const savedSteer = prevSteer ? prevSteer.value : '';
    const hadFocus = Boolean(prevSteer && document.activeElement === prevSteer);
    const savedScroll = silent ? body.scrollTop : 0;

    const data = state.orchData;
    const hasOrchModel = (state.models || []).some((m) => /orchestrator/i.test(m.id));
    const curModel = state.activeConv?.model || state.settings.model || '';
    const alreadyOrchModel = /orchestrator/i.test(curModel);
    const modelCardHtml = renderMobileOrchModelCard(data);

    if (!data || !data.active) {
      body.innerHTML = `
        <div class="s-card m-orch-empty">
          <div class="m-orch-empty-t">⚡ 多智能体编排模式 (Swarm)</div>
          <div class="m-orch-empty-d">支持<strong>主模型拆解调度（如 Neon）</strong> + <strong>独立执行模型并行落地（如 Hydrogen）</strong>，调用官方 <code>/swarm</code> 实时同步进展。</div>
          <div class="s-btn-row" style="margin-top:6px">
            <button class="c-btn-primary" id="btn-s-orch-enable" type="button" style="height:38px;font-size:13px">${state.orchestrationMode ? '✓ 已开启编排模式（去输入目标）' : '⚡ 开启 /swarm 编排模式'}</button>
          </div>
          ${
            hasOrchModel && !alreadyOrchModel
              ? `<button class="c-btn-sec" id="btn-s-orch-model" type="button" style="height:34px;font-size:12px">主模型切为 Orchestrator (Neon)</button>`
              : ''
          }
          <button class="d-link-btn" id="btn-s-orch-refresh" type="button" style="align-self:center;margin-top:2px">刷新编排状态</button>
        </div>
        ${modelCardHtml}
        <div>
          <div class="s-sec-title">一键发起 Swarm 编排模板</div>
          <div style="display:flex;flex-direction:column;gap:8px">
            <div class="s-card" style="gap:6px">
              <div class="s-row"><strong>并行实现 + 自动测试</strong><button class="d-link-btn" data-orch-tpl="请拆分为开发与测试两个并行 Worker，分别负责实现核心改动与编写自动化验证，最后汇总结果：" type="button">使用</button></div>
              <div style="font-size:12px;color:var(--text-muted)">开发与测试在独立 worktree 并行推进，互不阻塞。</div>
            </div>
            <div class="s-card" style="gap:6px">
              <div class="s-row"><strong>三视角代码深度审查</strong><button class="d-link-btn" data-orch-tpl="请派发 3 个并行审查 Worker，分别从【架构性能】【安全边界】【代码质量】全面审查项目并输出改进清单。" type="button">使用</button></div>
              <div style="font-size:12px;color:var(--text-muted)">多个代理并发巡检，快速汇总问题清单。</div>
            </div>
          </div>
        </div>`;
      return;
    }

    const sum = data.summary || { total: 0, working: 0, waiting: 0, done: 0 };
    const mainMembers = (data.members || []).filter((m) => !m.isRoleWorker);
    const roleMembers = (data.members || []).filter((m) => m.isRoleWorker);

    const threadsHtml =
      Array.isArray(data.threads) && data.threads.length > 0
        ? `<div>
            <div class="s-sec-title">任务分组进度 (${data.threads.length})</div>
            <div style="display:flex;flex-direction:column;gap:8px">
              ${data.threads
                .map(
                  (th) => `<div class="s-card m-orch-thread">
                    <div class="s-row"><strong>${esc(th.title)}</strong><span class="m-orch-mono">${th.tasks.filter((t) => t.status === 'done').length}/${th.tasks.length}</span></div>
                    ${th.goal ? `<div style="font-size:11.5px;color:var(--text-muted)">${esc(th.goal)}</div>` : ''}
                    <div class="m-orch-task-list">
                      ${th.tasks
                        .map((t) => {
                          const st = M_ORCH_STATUS[t.status] || M_ORCH_STATUS.waiting;
                          return `<div class="m-orch-task-row" ${t.conversationId ? `data-open-worker="${esc(t.conversationId)}" data-worker-name="${esc(t.name)}" data-worker-role="Worker"` : ''}>
                            <span class="m-orch-dot ${st.cls}"></span>
                            <span class="m-orch-task-name">@${esc(t.name)}</span>
                            <span class="m-orch-task-txt">${esc(t.task || st.label)}</span>
                          </div>`;
                        })
                        .join('')}
                    </div>
                  </div>`
                )
                .join('')}
            </div>
          </div>`
        : '';

    const renderMember = (m) => {
      const st = M_ORCH_STATUS[m.status] || M_ORCH_STATUS.waiting;
      const roleLbl = m.role === 'coordinator' ? '协调者' : m.source === 'subagent' ? `子代理·${m.role}` : m.isRoleWorker ? `辅助·${m.role}` : 'Worker';
      const canView = Boolean(m.conversationId && m.hasTranscript);
      const filesHtml = Array.isArray(m.touchedFiles) && m.touchedFiles.length > 0
        ? `<div class="m-orch-files-row">${m.touchedFiles.slice(0, 6).map((f) => `<span class="m-orch-file-chip" data-preview-file="${esc(f)}">✏️ ${esc(f)}</span>`).join('')}</div>`
        : '';
      const acts = Array.isArray(m.recentActions) ? m.recentActions.slice(-5) : [];
      const actsHtml = acts.length > 0
        ? `<div class="m-orch-acts-list">${acts.map((a) => `<div class="m-orch-act-item"><span>${esc(a.icon || '•')}</span><span>${esc(a.label || '')}</span></div>`).join('')}</div>`
        : m.lastAction
        ? `<div class="m-orch-last-act">${esc(m.lastAction)}</div>`
        : '';
      const outHtml = m.latestOutput
        ? `<div class="m-orch-output-box">${esc(m.latestOutput)}</div>`
        : '';
      return `<div class="s-card m-orch-member ${st.cls}" ${canView ? `data-open-worker="${esc(m.conversationId)}" data-worker-name="${esc(m.name)}" data-worker-role="${esc(roleLbl)}"` : ''}>
        <div class="s-row">
          <div style="display:flex;align-items:center;gap:6px;min-width:0">
            <span class="m-orch-dot ${st.cls}"></span>
            <strong style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(m.name)}</strong>
            <span class="m-orch-role${m.role === 'coordinator' ? ' coord' : ''}">${esc(roleLbl)}</span>
          </div>
          <span class="m-orch-st-txt ${st.cls}">${st.label}</span>
        </div>
        ${m.task ? `<div class="m-orch-task-brief"><strong>分工：</strong>${esc(m.task)}</div>` : ''}
        ${filesHtml}
        ${actsHtml}
        ${outHtml}
        <div class="s-row" style="margin-top:2px">
          <div style="display:flex;flex-wrap:wrap;gap:4px">
            ${m.model ? `<span class="m-orch-tag">${esc(m.model)}</span>` : ''}
            ${m.workspaceMode && m.workspaceMode !== 'inherit' ? `<span class="m-orch-tag">${esc(m.workspaceMode)}</span>` : ''}
            ${m.toolCount > 0 ? `<span class="m-orch-tag">${m.toolCount}工具</span>` : m.stepCount > 0 ? `<span class="m-orch-tag">${m.stepCount}步</span>` : ''}
          </div>
          <div style="display:flex;gap:6px;flex-shrink:0">
            ${m.role !== 'coordinator' && data.mode === 'swarm' ? `<button class="d-link-btn" data-orch-mention="${esc(m.name)}" type="button">@指挥</button>` : ''}
            ${canView ? `<button class="d-link-btn" data-open-worker="${esc(m.conversationId)}" data-worker-name="${esc(m.name)}" data-worker-role="${esc(roleLbl)}" type="button">详细轨迹</button>` : ''}
          </div>
        </div>
      </div>`;
    };

    const boardPosts = Array.isArray(data.board) ? data.board.slice(-25).reverse() : [];
    const boardHtml =
      data.mode === 'swarm'
        ? `<div>
            <div class="s-sec-title">共享协作板 (${data.totalBoardCount || boardPosts.length})</div>
            <div class="s-card" style="gap:8px">
              <div class="c-row">
                <input class="s-input" id="s-orch-steer-input" value="${esc(savedSteer)}" placeholder="向协调者或 @worker 下达指令…" autocomplete="off" />
                <button class="c-btn-primary" id="btn-s-orch-steer-send" type="button" style="width:auto;height:40px;padding:0 12px;font-size:12.5px">发送</button>
              </div>
              <div class="m-orch-board">
                ${
                  boardPosts.length > 0
                    ? boardPosts
                        .map(
                          (p) => `<div class="m-orch-post ${p.isDone ? 'done' : ''}">
                            <div class="m-orch-post-head">
                              <span class="m-orch-mono">#${p.seq}</span>
                              <strong>${esc(p.from)}</strong>
                              ${p.timestamp ? `<span class="m-orch-post-time">${esc(fmtClock(p.timestamp))}</span>` : ''}
                            </div>
                            <div class="m-orch-post-body">${formatMobileBoardHtml(p.text)}</div>
                          </div>`
                        )
                        .join('')
                    : '<div style="font-size:12px;color:var(--text-muted);text-align:center;padding:8px">协作板暂无消息</div>'
                }
              </div>
            </div>
          </div>`
        : '';

    body.innerHTML = `
      <div class="s-card m-orch-goal">
        <div class="s-row">
          <span class="m-orch-pill ${data.mode === 'swarm' ? 'swarm' : 'sub'}">${data.mode === 'swarm' ? 'SWARM 蜂群' : '子代理协同'}</span>
          <button class="d-link-btn" id="btn-s-orch-refresh" type="button">刷新</button>
        </div>
        <div style="font-size:14px;font-weight:700">${esc(data.title || '多智能体协作中')}</div>
        ${data.goal?.line ? `<div style="font-size:12px;color:var(--text-2);line-height:1.45">${esc(data.goal.line)}</div>` : ''}
        <div class="m-orch-metrics">
          <div class="m-orch-m"><b>${sum.total}</b><span>成员</span></div>
          <div class="m-orch-m working"><b>${sum.working}</b><span>运行中</span></div>
          <div class="m-orch-m done"><b>${sum.done}</b><span>已完成</span></div>
          <div class="m-orch-m"><b>${sum.waiting}</b><span>待命</span></div>
        </div>
      </div>
      ${modelCardHtml}
      ${threadsHtml}
      <div>
        <div class="s-sec-title">Agent 成员编队 (${mainMembers.length})</div>
        <div style="display:flex;flex-direction:column;gap:8px">${mainMembers.map(renderMember).join('')}</div>
      </div>
      ${
        roleMembers.length > 0
          ? `<div>
              <div class="s-sec-title">辅助角色 (${roleMembers.length})</div>
              <div style="display:flex;flex-direction:column;gap:8px">${roleMembers.map(renderMember).join('')}</div>
            </div>`
          : ''
      }
      ${boardHtml}`;

    if (silent) {
      body.scrollTop = savedScroll;
      if (hadFocus) {
        const inp = $('s-orch-steer-input');
        if (inp) {
          inp.focus();
          inp.setSelectionRange(inp.value.length, inp.value.length);
        }
      }
    }
  }

  // =========================================================================
  // Bottom Sheet Workbench
  // =========================================================================
  function openSheet(tab) {
    if (tab) state.sheetTab = tab;
    $('m-sheet-tabs').querySelectorAll('.sheet-tab').forEach((b) => {
      const act = b.dataset.tab === state.sheetTab;
      b.classList.toggle('active', act);
      b.setAttribute('aria-selected', act ? 'true' : 'false');
    });
    $('m-sheet-backdrop').style.display = 'block';
    $('m-sheet').classList.add('open');
    $('btn-open-sheet')?.setAttribute('aria-expanded', 'true');
    renderSheetContent();
  }
  function closeSheet() {
    $('m-sheet-backdrop').style.display = 'none';
    $('m-sheet').classList.remove('open');
    $('btn-open-sheet')?.setAttribute('aria-expanded', 'false');
    syncOrchPolling();
  }

  async function renderSheetContent(skipMetaHeal = false) {
    const body = $('m-sheet-body');
    const tab = state.sheetTab;
    if (tab !== 'orch') stopOrchPolling();

    if (tab === 'orch') {
      if (!state.orchData) {
        body.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:24px">正在读取编排状态…</div>';
      } else {
        renderOrchSheetBody(false);
      }
      await fetchOrchestrationState(false);
      renderOrchSheetBody(false);
      syncOrchPolling();
      return;
    }

    if (tab === 'control') {
      const activeModel = state.activeConv?.model || state.settings.model || '';
      const activeCwd = state.activeConv?.cwd || state.settings.cwd || '';
      const recents = Array.isArray(state.settings.recentWorkspaces) ? state.settings.recentWorkspaces : [];
      const baseModels = Array.isArray(state.models) && state.models.length > 0 ? [...state.models] : [...FALLBACK_MODELS];
      if (activeModel && !baseModels.some((m) => m && m.id === activeModel)) {
        baseModels.unshift({ id: activeModel, label: modelLabel(activeModel) });
      }
      if (!skipMetaHeal && (state.models.length <= 4 || Object.keys(state.settings || {}).length === 0)) {
        refreshBootstrapMeta(false);
      }
      const orchOn = Boolean(state.orchestrationMode);
      const workerId = String(state.settings.orchestrationWorkerModel || '').trim();
      const hasNeon = baseModels.some((m) => /neon/i.test(m.id));
      const hasHydro = baseModels.some((m) => /hydrogen/i.test(m.id));
      const alreadyNh = /neon/i.test(activeModel) && /hydrogen/i.test(workerId);
      const orchActive = Boolean(state.orchData?.active);
      body.innerHTML = `
        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
            <div class="s-sec-title" style="margin-bottom:0">当前模型</div>
            <button class="d-link-btn" id="btn-s-refresh-models" type="button">刷新列表 (${baseModels.length})</button>
          </div>
          <div class="s-card">
            <select class="s-select" id="s-model">
              ${baseModels
                .map((m) => `<option value="${esc(m.id)}" ${m.id === activeModel ? 'selected' : ''}>${esc(m.label || m.id)} (${fmtNum(modelCtxLimit(m.id))})</option>`)
                .join('')}
            </select>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
              <select class="s-select" id="s-mode">
                <option value="" ${!state.settings.mode ? 'selected' : ''}>默认模式</option>
                <option value="accept-edits" ${state.settings.mode === 'accept-edits' ? 'selected' : ''}>Accept Edits</option>
                <option value="plan" ${state.settings.mode === 'plan' ? 'selected' : ''}>Plan 规划</option>
                <option value="auto" ${state.settings.mode === 'auto' ? 'selected' : ''}>Auto 自动</option>
              </select>
              <select class="s-select" id="s-effort">
                <option value="" ${!state.settings.effort ? 'selected' : ''}>默认思考</option>
                <option value="low" ${state.settings.effort === 'low' ? 'selected' : ''}>Low</option>
                <option value="medium" ${state.settings.effort === 'medium' ? 'selected' : ''}>Medium</option>
                <option value="high" ${state.settings.effort === 'high' ? 'selected' : ''}>High</option>
                <option value="xhigh" ${state.settings.effort === 'xhigh' ? 'selected' : ''}>XHigh</option>
              </select>
            </div>
            <label class="s-row"><span>免确认自动执行工具</span><input type="checkbox" id="s-skip-perm" ${state.settings.skipPermissions ? 'checked' : ''} /></label>
            <label class="s-row"><span>终端沙箱模式 (--sandbox)</span><input type="checkbox" id="s-sandbox" ${state.settings.sandbox ? 'checked' : ''} /></label>
            <label class="s-row"><span>默认展开底层工具细节</span><input type="checkbox" id="s-show-tools" ${state.settings.showToolSteps ? 'checked' : ''} /></label>
          </div>
        </div>
        <div>
          <div class="s-sec-title">⚡ 编排模式设置</div>
          <div class="s-card">
            <div class="s-row">
              <span>多 Agent 并行编排 (/swarm)</span>
              <button class="s-orch-switch-btn${orchOn ? ' active' : ''}" id="btn-s-ctrl-orch-toggle" type="button" role="switch" aria-checked="${orchOn ? 'true' : 'false'}">
                <span class="m-orch-switch-track" aria-hidden="true"><span class="m-orch-switch-thumb"></span></span>
                <span class="s-orch-switch-text">${orchOn ? '已开启' : '已关闭'}</span>
              </button>
            </div>
            ${
              hasNeon && hasHydro
                ? `<div class="s-row">
                    <span style="font-size:12px;color:var(--text-2)">双模型编排预设（Neon 主控 → Hydrogen 执行）</span>
                    <button class="m-orch-preset-btn${alreadyNh ? ' applied' : ''}" id="btn-s-ctrl-orch-preset" type="button">${alreadyNh ? '✓ 已应用' : '✨ 一键配置'}</button>
                  </div>`
                : ''
            }
            <div style="display:flex;flex-direction:column;gap:4px">
              <label for="s-ctrl-orch-worker-model" style="font-size:12px;color:var(--text-2)">Worker 执行模型</label>
              <select class="s-select" id="s-ctrl-orch-worker-model">
                ${getMobileWorkerModelOptionsHtml(workerId)}
              </select>
            </div>
            ${
              orchActive
                ? `<button class="s-orch-link-btn" id="btn-s-ctrl-open-orch" type="button">
                    <span>查看编排详情与协作板</span>
                    <span>›</span>
                  </button>`
                : ''
            }
          </div>
        </div>
        <div>
          <div class="s-sec-title">电脑端工作区目录</div>
          <div class="s-card">
            <div class="c-row">
              <input class="s-input" id="s-cwd" value="${esc(activeCwd)}" />
              <button class="c-btn-sec" id="btn-s-apply-cwd" type="button">切换</button>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px">
              ${recents
                .slice(0, 6)
                .map((d) => `<button class="q-chip" data-pick-ws="${esc(d)}" type="button">${esc(shortName(d))}</button>`)
                .join('')}
            </div>
          </div>
        </div>
        <div>
          <div class="s-sec-title">通知与自动更新</div>
          <div class="s-card">
            ${
              Native && typeof Native.hasNotificationPermission === 'function' && !Native.hasNotificationPermission()
                ? `<div class="s-perm-warn"><span>系统通知权限未开启，无法弹出提醒</span><button class="c-btn-sec" id="btn-s-notif-perm" type="button" style="height:30px;padding:0 10px;font-size:12px">去开启</button></div>`
                : ''
            }
            <label class="s-row"><span>对话完成系统通知</span><input type="checkbox" id="s-notify" ${state.notifyEnabled ? 'checked' : ''} /></label>
            <label class="s-row"><span>前台界面也弹出通知横幅</span><input type="checkbox" id="s-notify-fg" ${state.notifyInForeground ? 'checked' : ''} /></label>
            ${
              Native
                ? `<label class="s-row"><span>后台保活（锁屏/切后台仍收通知）</span><input type="checkbox" id="s-keepalive" ${state.keepAlive ? 'checked' : ''} /></label>
                   <label class="s-row"><span>自动热更新最新手机界面</span><input type="checkbox" id="s-autoupdate" ${state.autoUpdate ? 'checked' : ''} /></label>
                   ${
                     typeof Native.getAppLockEnabled === 'function'
                       ? `<label class="s-row"><span>指纹 / 锁屏密码应用锁</span><input type="checkbox" id="s-app-lock" ${Native.getAppLockEnabled() ? 'checked' : ''} /></label>`
                       : ''
                   }`
                : ''
            }
            <div class="s-ver-meta">当前版本：${Native ? `v${esc(getLocalApkVersionName())} (#${getLocalApkVersionCode()})` : '网页版'}${getLocalWebHash() ? ` · UI ${esc(getLocalWebHash().slice(0, 6))}` : ''}</div>
            <div class="s-btn-row-3">
              <button class="c-btn-sec" id="btn-s-test-notify" type="button" style="height:36px;font-size:12.5px">测试通知</button>
              <button class="c-btn-sec" id="btn-s-check-update" type="button" style="height:36px;font-size:12.5px">检查更新</button>
              <button class="c-btn-sec" id="btn-s-crash-log" type="button" style="height:36px;font-size:12.5px">诊断日志</button>
            </div>
          </div>
        </div>
        <div>
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
            <div class="s-sec-title" style="margin-bottom:0">自定义快捷指令条</div>
            <button class="d-link-btn" id="btn-s-reset-chips" type="button">恢复默认</button>
          </div>
          <div class="s-card" style="gap:8px">
            <div style="display:flex;flex-wrap:wrap;gap:6px">
              ${getActiveQuickChips()
                .map(
                  (c, idx) => `<span class="s-chip-pill"><span>${esc(c.label)}</span><button data-del-chip="${idx}" type="button">&times;</button></span>`
                )
                .join('')}
            </div>
            <div style="display:flex;flex-direction:column;gap:6px">
              <input class="s-input" id="s-new-chip-label" placeholder="按钮短名（如：构建检查）" autocomplete="off" />
              <div class="c-row">
                <input class="s-input" id="s-new-chip-prompt" placeholder="发送的指令内容（结尾带空格则填入不直接发）" autocomplete="off" />
                <button class="c-btn-primary" id="btn-s-add-chip" type="button" style="width:auto;height:40px;padding:0 12px;font-size:12.5px">添加</button>
              </div>
            </div>
          </div>
        </div>
        ${
          state.activeConv && (state.activeConv.messages?.length > 0 || (state.conversations || []).some((c) => c.id === state.activeConv.id))
            ? `<div>
                <div class="s-sec-title">当前对话管理</div>
                <div class="s-card" style="gap:8px">
                  ${
                    state.activeConv.messages?.length > 0
                      ? `<button class="c-btn-sec" id="btn-s-handoff-chat" type="button" style="height:36px;font-size:12.5px">🧾 带摘要开新对话（交接续聊）</button>`
                      : ''
                  }
                  <div class="s-btn-row-3">
                    <button class="c-btn-sec" id="btn-s-find-chat" type="button" style="height:36px;font-size:12.5px">🔍 搜索</button>
                    <button class="c-btn-sec" id="btn-s-export-md" type="button" style="height:36px;font-size:12.5px">导出 MD</button>
                    <button class="m-btn-danger-outline" id="btn-s-delete-conv" type="button" style="height:36px;font-size:12.5px">删除</button>
                  </div>
                </div>
              </div>`
            : ''
        }`;
    } else if (tab === 'git') {
      body.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:20px">正在读取电脑 Git 状态…</div>';
      try {
        const cwd = state.activeConv?.cwd || state.settings.cwd || '';
        const res = await apiFetch(`/api/git/status?cwd=${encodeURIComponent(cwd)}`);
        const gs = res.status;
        if (!gs?.isRepo) {
          body.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:24px">当前工作区不是 Git 仓库</div>';
          return;
        }
        const totalCount =
          typeof gs.totalFiles === 'number' && gs.totalFiles >= gs.files.length ? gs.totalFiles : gs.files.length;
        const truncNote = gs.truncated
          ? `<div style="font-size:11.5px;color:var(--warn, #f59e0b);line-height:1.45">变更较多（共 ${totalCount} 个文件，列表仅展示前 ${gs.files.length} 个），上方按钮会提交全部 ${totalCount} 个变更；如需分批勾选请在电脑端操作。</div>`
          : '';
        const topCard = `<div class="s-card" style="gap:8px">
          <div class="s-row">
            <span>分支：<strong>${esc(gs.branch)}</strong> · ${totalCount > 0 ? `${totalCount} 个变更${gs.truncated ? `（展示前 ${gs.files.length}）` : ''}` : '<span style="color:var(--ok)">干净</span>'}</span>
            <button class="c-btn-sec" id="btn-s-git-pull" type="button" style="height:30px;padding:0 10px;font-size:12px">⬇ 拉取 Pull</button>
          </div>
          ${
            totalCount > 0
              ? `<div class="c-row">
                   <input class="s-input" id="s-git-commit-msg" placeholder="输入提交说明 (git commit -m)…" autocomplete="off" />
                   <button class="c-btn-primary" id="btn-s-git-commit" type="button" style="width:auto;height:40px;padding:0 12px;font-size:12.5px">提交全部 (${totalCount})</button>
                 </div>
                 <button class="c-btn-sec" id="btn-s-git-ai-commit" type="button" style="height:34px;font-size:12px">✨ 让 AI 总结 Diff 并提交全部 (${totalCount})</button>
                 ${truncNote}`
              : ''
          }
        </div>`;
        const filesHtml =
          gs.files.length > 0
            ? `<div>
                <div class="s-sec-title">${gs.truncated ? `未提交变更（展示前 ${gs.files.length} / 共 ${totalCount}，点击看 Diff）` : '未提交变更（点击看 Diff）'}</div>
                <div style="display:flex;flex-direction:column;gap:6px">
                  ${gs.files
                    .map(
                      (f) => `<div class="s-file-row" data-view-diff="${esc(f.relPath)}">
                        <span class="s-st ${f.status === '?' ? 'Q' : esc(f.status)}">${esc(f.status)}</span>
                        <div class="s-file-info">
                          <div class="s-file-name">${esc(shortName(f.relPath))}</div>
                          <div class="s-file-path">${esc(f.relPath)}</div>
                        </div>
                        <button class="d-link-btn" style="color:var(--danger)" data-git-discard="${esc(f.relPath)}" type="button">还原</button>
                      </div>`
                    )
                    .join('')}
                </div>
              </div>`
            : '';
        body.innerHTML = topCard + filesHtml;
      } catch (err) {
        body.innerHTML = `<div class="c-error">加载失败：${esc(err.message)}</div>`;
      }
    } else if (tab === 'files') {
      const cwd = state.activeConv?.cwd || state.settings.cwd || '';
      const convUuid = state.activeConv?.conversationId || '';
      const isTree = state.filesMode !== 'search';
      body.innerHTML = `
        <div id="s-artifacts-section" style="display:none">
          <div class="s-sec-title">当前对话产物 (Artifacts)</div>
          <div id="s-artifacts-list" style="display:flex;flex-direction:column;gap:6px"></div>
        </div>
        <div class="m-seg-bar">
          <button class="m-seg-btn${isTree ? ' active' : ''}" id="btn-s-files-tree" type="button">📂 目录浏览</button>
          <button class="m-seg-btn${!isTree ? ' active' : ''}" id="btn-s-files-search" type="button">🔍 文件搜索</button>
        </div>
        ${
          isTree
            ? `<div class="m-tree-crumb" id="s-tree-crumb">正在读取 ${esc(shortName(cwd) || '根目录')}…</div>`
            : `<div>
                 <div class="s-sec-title">搜索电脑工作区文件 · ${esc(shortName(cwd))}</div>
                 <input class="s-input" id="s-file-search" placeholder="输入文件名筛选，点击在线预览代码…" autocomplete="off" />
               </div>`
        }
        <div id="s-file-results" style="display:flex;flex-direction:column;gap:6px">
          <div style="text-align:center;color:var(--text-muted);padding:16px">加载文件列表中…</div>
        </div>`;

      const fmtSizeShort = (bytes) => {
        const b = Number(bytes) || 0;
        if (b < 1024) return `${b} B`;
        if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
        return `${(b / (1024 * 1024)).toFixed(1)} MB`;
      };

      const loadTree = async (relDir = '') => {
        const resEl = $('s-file-results');
        const crumbEl = $('s-tree-crumb');
        if (!resEl) return;
        state.filesRelDir = relDir;
        try {
          const r = await apiFetch(`/api/workspace/tree?cwd=${encodeURIComponent(cwd)}&dir=${encodeURIComponent(relDir)}`);
          if (!r?.ok) throw new Error(r?.error || '读取目录失败');
          if (crumbEl) {
            const parts = r.relDir ? r.relDir.split('/').filter(Boolean) : [];
            let acc = '';
            const crumbs = [`<button class="m-crumb-btn" data-tree-dir="" type="button">📁 ${esc(shortName(cwd) || '根目录')}</button>`];
            for (const p of parts) {
              acc = acc ? `${acc}/${p}` : p;
              crumbs.push(`<span class="m-crumb-sep">/</span><button class="m-crumb-btn" data-tree-dir="${esc(acc)}" type="button">${esc(p)}</button>`);
            }
            crumbEl.innerHTML = crumbs.join('');
          }
          const rows = [];
          if (r.parentRelDir !== null && r.parentRelDir !== undefined) {
            rows.push(`<div class="s-file-row" data-tree-dir="${esc(r.parentRelDir)}">
              <span class="s-st">..</span>
              <div class="s-file-info">
                <div class="s-file-name">返回上级目录</div>
                <div class="s-file-path">${esc(r.parentRelDir || '根目录')}</div>
              </div>
            </div>`);
          }
          for (const it of r.entries || []) {
            if (it.isDir) {
              rows.push(`<div class="s-file-row" data-tree-dir="${esc(it.relPath)}">
                <span class="s-st" style="color:var(--accent-text)">DIR</span>
                <div class="s-file-info">
                  <div class="s-file-name">📁 ${esc(it.name)}</div>
                  <div class="s-file-path">${esc(it.relPath)}</div>
                </div>
              </div>`);
            } else {
              const badge = it.isImage ? 'IMG' : (it.ext ? it.ext.replace(/^\./, '').slice(0, 3).toUpperCase() : 'F');
              rows.push(`<div class="s-file-row" data-preview-file="${esc(it.fullPath)}">
                <span class="s-st">${esc(badge)}</span>
                <div class="s-file-info">
                  <div class="s-file-name">${esc(it.name)}</div>
                  <div class="s-file-path">${esc(fmtSizeShort(it.size))} · ${esc(it.relPath)}</div>
                </div>
              </div>`);
            }
          }
          resEl.innerHTML = rows.length > 0
            ? rows.join('')
            : '<div style="text-align:center;color:var(--text-muted);padding:18px;font-size:12.5px">该目录为空</div>';
        } catch (err) {
          resEl.innerHTML = `<div class="c-error">${esc(err.message)}</div>`;
        }
      };

      const loadFiles = async (q = '') => {
        const resEl = $('s-file-results');
        if (!resEl) return;
        try {
          const r = await apiFetch(`/api/workspace/search?cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(q)}`);
          const items = r.items || [];
          if (items.length === 0) {
            resEl.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:18px;font-size:12.5px">没有找到匹配文件</div>';
            return;
          }
          resEl.innerHTML = items
            .map((it) => {
              const attr = it.isDir
                ? `data-tree-dir="${esc(it.relPath || '')}"`
                : `data-preview-file="${esc(it.fullPath || it.path || '')}"`;
              return `<div class="s-file-row" ${attr}>
                <span class="s-st">${it.isDir ? 'DIR' : esc((it.name || '').split('.').pop().slice(0, 3).toUpperCase() || 'F')}</span>
                <div class="s-file-info">
                  <div class="s-file-name">${it.isDir ? '📁 ' : ''}${esc(it.name || shortName(it.relPath || it.path))}</div>
                  <div class="s-file-path">${esc(it.relPath || it.path || '')}</div>
                </div>
              </div>`;
            })
            .join('');
        } catch (err) {
          resEl.innerHTML = `<div class="c-error">${esc(err.message)}</div>`;
        }
      };

      if (isTree) {
        loadTree(state.filesRelDir || '');
      } else {
        loadFiles('');
        let searchTimer = null;
        const searchInp = $('s-file-search');
        if (searchInp) {
          searchInp.oninput = (e) => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => loadFiles(e.target.value.trim()), 180);
          };
        }
      }

      if (convUuid) {
        apiFetch(`/api/artifacts/${encodeURIComponent(convUuid)}`)
          .then((ar) => {
            const arts = ar?.artifacts || [];
            const sec = $('s-artifacts-section');
            const listEl = $('s-artifacts-list');
            if (!sec || !listEl || arts.length === 0) return;
            sec.style.display = 'block';
            listEl.innerHTML = arts
              .map(
                (a) => `<div class="s-file-row" data-preview-file="${esc(a.path || '')}">
                  <span class="s-st A">MD</span>
                  <div class="s-file-info">
                    <div class="s-file-name">${esc(a.name || shortName(a.path))}</div>
                    <div class="s-file-path">${esc(a.summary || a.path || '')}</div>
                  </div>
                </div>`
              )
              .join('');
          })
          .catch(() => {});
      }
    } else if (tab === 'shell') {
      const cwd = state.activeConv?.cwd || state.settings.cwd || '';
      const r = state.shellResult;
      const outHtml = state.shellBusy
        ? '<div class="s-card" style="text-align:center;color:var(--text-muted);padding:18px"><span class="tool-spin"></span> 正在电脑端执行命令…</div>'
        : r
          ? `<div class="s-card">
              <div class="sh-meta-bar">
                <span class="${r.exitCode === 0 ? 'sh-code-ok' : 'sh-code-err'}">${r.timedOut ? '执行超时' : r.exitCode === 0 ? '退出码 0 (成功)' : `退出码 ${r.exitCode}`}</span>
                <span>${r.durationMs || 0}ms${r.truncated ? ' · 输出已截断' : ''}</span>
              </div>
              <div class="sh-out-box">${esc(r.stdout || (r.stderr ? '' : '（无标准输出）'))}${r.stderr ? `<div class="sh-stderr">${esc(r.stderr)}</div>` : ''}</div>
              <div class="s-btn-row">
                <button class="c-btn-sec" id="btn-s-shell-copy" type="button" style="height:34px;font-size:12.5px">复制输出</button>
                <button class="c-btn-primary" id="btn-s-shell-ask-ai" type="button" style="height:34px;font-size:12.5px">发给 AI 分析</button>
              </div>
            </div>`
          : '<div class="s-card" style="font-size:12.5px;color:var(--text-muted);line-height:1.5">直接在本机当前工作区执行轻量终端命令，<b>不消耗任何 AI 额度</b>；若命令报错可一键发给 AI 排查。</div>';

      body.innerHTML = `
        <div>
          <div class="s-sec-title">电脑端快捷终端 · ${esc(shortName(cwd) || '默认目录')}</div>
          <div class="s-card">
            <div class="c-row">
              <input class="s-input" id="s-shell-cmd" value="${esc(state.shellCmd)}" placeholder="输入命令，例如 git status / npm test" autocomplete="off" />
              <button class="c-btn-primary" id="btn-s-shell-run" type="button" style="width:auto;height:40px;padding:0 14px;font-size:13px" ${state.shellBusy ? 'disabled' : ''}>执行</button>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px">
              <button class="q-chip" data-shell-preset="git status -sb" type="button">git status</button>
              <button class="q-chip" data-shell-preset="git pull" type="button">git pull</button>
              <button class="q-chip" data-shell-preset="git log -n 5 --oneline" type="button">最近 5 条提交</button>
              <button class="q-chip" data-shell-preset="npm test" type="button">npm test</button>
              <button class="q-chip" data-shell-preset="nvidia-smi" type="button">GPU 显存</button>
              <button class="q-chip" data-shell-preset="node -v; python --version; git --version" type="button">环境版本</button>
            </div>
            ${
              (state.shellHistory || []).length > 0
                ? `<div style="display:flex;flex-direction:column;gap:6px;padding-top:4px;border-top:1px solid var(--border)">
                    <div class="sh-hist-head"><span>最近执行历史</span><button class="d-link-btn" id="btn-s-shell-clear-hist" type="button">清空</button></div>
                    <div style="display:flex;flex-wrap:wrap;gap:6px">
                      ${state.shellHistory
                        .map((h) => `<button class="q-chip" data-shell-preset="${esc(h)}" type="button" title="${esc(h)}">${esc(h.length > 26 ? `${h.slice(0, 26)}…` : h)}</button>`)
                        .join('')}
                    </div>
                  </div>`
                : ''
            }
          </div>
        </div>
        ${outHtml}`;
    } else if (tab === 'status') {
      if (!state.quota) refreshQuota();
      if (!state.accountsState) refreshMobileAccounts(true);
      const info = computeContextInfo();
      const hasCliSession = Boolean(state.activeConv?.conversationId && !/^local-/i.test(String(state.activeConv.conversationId)));
      const canCompact = Boolean(state.activeConv?.messages?.length > 0 && hasCliSession && !state.activeRuns[state.activeConv.id]);
      const ctxCls = info.pct >= 80 ? 'low' : info.pct >= 50 ? 'mid' : 'accent';
      const groupsHtml = (state.quota?.groups || [])
        .map(
          (g) => `<div class="s-card">
            <div style="font-size:13px;font-weight:700">${esc(g.name)}</div>
            ${(g.buckets || [])
              .map((b) => {
                const pct = Math.max(0, Math.min(100, Math.round((b.remaining_fraction ?? 0) * 100)));
                const cls = pct < 15 ? 'low' : pct < 40 ? 'mid' : '';
                return `<div style="display:flex;flex-direction:column;gap:4px">
                  <div class="s-row" style="font-size:12px"><span>${b.window === '5h' ? '5 小时额度' : '每周额度'}</span><strong>${pct}%</strong></div>
                  <div class="q-track" style="height:6px"><div class="q-fill ${cls}" style="width:${pct}%"></div></div>
                  ${fmtReset(b.reset_time) ? `<div style="font-size:11px;color:var(--text-muted)">${esc(fmtReset(b.reset_time))}</div>` : ''}
                </div>`;
              })
              .join('')}
          </div>`
        )
        .join('');

      const curAcc = state.accountsState?.current;
      const accCount = Array.isArray(state.accountsState?.accounts) ? state.accountsState.accounts.length : 0;
      const accTitle = curAcc?.loggedIn ? mAccTitle(curAcc) : '未登录账号';
      const accSub = curAcc?.loggedIn
        ? `${curAcc.label && curAcc.email ? `${curAcc.email} · ` : ''}${mAccAuthBadge(curAcc.authMethod)}${accCount > 0 ? ` · 共 ${accCount} 个账号` : ''}`
        : (accCount > 0 ? `账号库有 ${accCount} 个账号可一键切换` : '点击切换或使用 RT 登录');

      body.innerHTML = `
        <div>
          <div class="s-sec-title">当前账号</div>
          <div class="s-card">
            <div class="s-row" style="gap:10px">
              <div style="display:flex;align-items:center;gap:9px;min-width:0;flex:1">
                <div class="d-acc-avatar ${curAcc?.loggedIn ? '' : 'logged-out'}" style="${curAcc?.loggedIn ? `background:${mAccAvatarBg(curAcc.email || curAcc.label || curAcc.rtPreview)}` : ''}">${esc(curAcc?.loggedIn ? mAccInitial(curAcc) : '!')}</div>
                <div style="min-width:0;flex:1">
                  <div style="font-size:13px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(accTitle)}</div>
                  <div style="font-size:11px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(accSub)}</div>
                </div>
              </div>
              <button class="m-acc-sw-btn" id="btn-s-switch-account" type="button">切换账号</button>
            </div>
          </div>
        </div>
        <div>
          <div class="s-sec-title">当前上下文窗口</div>
          <div class="s-card">
            <div class="s-row"><strong>${fmtNum(info.latest)} / ${fmtNum(info.limit)}</strong><span>${info.pct.toFixed(1)}%</span></div>
            <div class="q-track" style="height:6px"><div class="q-fill ${ctxCls}" style="width:${Math.min(100, info.pct).toFixed(1)}%"></div></div>
            <div class="s-row" style="font-size:12px;color:var(--text-2)"><span>累计输入 / 输出</span><span>↑${fmtNum(info.totalIn)} ↓${fmtNum(info.totalOut)}</span></div>
            <button class="c-btn-primary" id="btn-s-compact" type="button" ${canCompact ? '' : 'disabled'} style="height:38px;font-size:13px">一键压缩上下文 (/compact)</button>
          </div>
        </div>
        <div>
          <div class="s-sec-title">账号实时额度</div>
          <div style="display:flex;flex-direction:column;gap:8px">${groupsHtml || '<div class="s-card">暂未获取到额度数据</div>'}</div>
        </div>`;
    }
  }

  const M_EFFORT_META = {
    max: { order: 0, label: 'Max', cn: '最高' },
    xhigh: { order: 1, label: 'XHigh', cn: '极高' },
    high: { order: 2, label: 'High', cn: '高' },
    medium: { order: 3, label: 'Medium', cn: '中' },
    low: { order: 4, label: 'Low', cn: '低' },
    minimal: { order: 5, label: 'Minimal', cn: '极简' },
    none: { order: 6, label: 'None', cn: '关闭' }
  };

  let mobileMainModelMap = new Map();

  function parseMobileModelBaseAndEffort(m) {
    const id = String(m?.id || '').trim();
    const label = String(m?.label || id).trim();
    const labelMatch = label.match(/^(.+?)\s*\((max|xhigh|high|medium|low|minimal|none)\)\s*$/i);
    const idMatch = id.match(/^(.+?)-(max|xhigh|high|medium|low|minimal|none)$/i);
    if (labelMatch) {
      const effortKey = labelMatch[2].toLowerCase();
      const meta = M_EFFORT_META[effortKey];
      const baseName = labelMatch[1].trim();
      const baseKey = idMatch ? idMatch[1].toLowerCase() : baseName.toLowerCase();
      return { baseKey, baseName, effortKey, effortLabel: meta.label, effortCn: meta.cn, effortOrder: meta.order };
    }
    if (idMatch) {
      const effortKey = idMatch[2].toLowerCase();
      const meta = M_EFFORT_META[effortKey];
      const baseName = label.replace(/\s*\([^)]+\)\s*$/, '').trim() || idMatch[1];
      return { baseKey: idMatch[1].toLowerCase(), baseName, effortKey, effortLabel: meta.label, effortCn: meta.cn, effortOrder: meta.order };
    }
    return { baseKey: id.toLowerCase(), baseName: label, effortKey: '', effortLabel: '', effortCn: '', effortOrder: 99 };
  }

  function classifyMobileModelGroup(entry) {
    const k = (entry.baseKey || '').toLowerCase();
    const n = (entry.baseName || '').toLowerCase();
    if (k.includes('orchestrator') || n.includes('orchestrator')) return 'Orchestrator 编排';
    if (k.startsWith('gemini-4') || n.startsWith('gemini 4')) return 'Gemini 4';
    if (k.includes('flash') || n.includes('flash')) return 'Gemini 3.8';
    if (k.includes('claude') || n.includes('claude')) return 'Claude 5.5';
    if (k.includes('gpt') || n.includes('gpt')) return 'GPT-OSS';
    return '其他模型';
  }

  function groupMobileMainModels(models, query = '', activeId = '', favSet = new Set()) {
    const q = String(query || '').trim().toLowerCase();
    const byBase = new Map();
    for (const m of models || []) {
      if (!m || !m.id) continue;
      const parsed = parseMobileModelBaseAndEffort(m);
      if (!byBase.has(parsed.baseKey)) {
        byBase.set(parsed.baseKey, { baseKey: parsed.baseKey, baseName: parsed.baseName, variants: [] });
      }
      byBase.get(parsed.baseKey).variants.push({
        id: m.id,
        label: m.label || m.id,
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
        const hitBase = entry.baseName.toLowerCase().includes(q) || entry.baseKey.includes(q);
        const hitVar = entry.variants.some(
          (v) =>
            v.id.toLowerCase().includes(q) ||
            v.label.toLowerCase().includes(q) ||
            v.effortLabel.toLowerCase().includes(q) ||
            (v.effortCn && v.effortCn.includes(q))
        );
        if (!hitBase && !hitVar) continue;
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
  }

  async function selectActiveModel(modelId) {
    if (!modelId) return;
    const hasEmbedded = Boolean(parseMobileModelBaseAndEffort({ id: modelId, label: modelLabel(modelId) }).effortKey);
    const settingsPatch = { model: modelId };
    if (hasEmbedded && state.settings.effort) {
      state.settings.effort = '';
      settingsPatch.effort = '';
    }
    if (state.activeConv) state.activeConv.model = modelId;
    state.settings.model = modelId;
    updateRunningIndicators();
    renderDrawerQuota();
    if ($('m-sheet').classList.contains('open') && (state.sheetTab === 'control' || state.sheetTab === 'orch')) {
      renderSheetContent(true);
    }
    updateOrchestrationUI();
    const tasks = [apiFetch('/api/settings', { method: 'POST', body: settingsPatch }).catch(() => {})];
    if (state.activeConv?.id) {
      tasks.push(
        apiFetch(`/api/conversations/${encodeURIComponent(state.activeConv.id)}`, {
          method: 'PATCH',
          body: { model: modelId }
        }).catch(() => {})
      );
    }
    await Promise.all(tasks);
    showToast(`已切换模型：${modelLabel(modelId)}`);
  }

  async function toggleFavoriteMainModel(baseKey) {
    const entry = mobileMainModelMap.get(baseKey);
    if (!entry) return;
    const cur = new Set(Array.isArray(state.settings.favoriteModels) ? state.settings.favoriteModels : []);
    const hasAny = entry.variants.some((v) => cur.has(v.id));
    if (hasAny) {
      for (const v of entry.variants) cur.delete(v.id);
    } else if (entry.defaultVariant?.id) {
      cur.add(entry.defaultVariant.id);
    }
    state.settings.favoriteModels = Array.from(cur).slice(0, 12);
    renderModelPickerList();
    await apiFetch('/api/settings', { method: 'POST', body: { favoriteModels: state.settings.favoriteModels } }).catch(() => {});
  }

  function openModelPicker(mode = 'main') {
    state.modelPickerMode = mode === 'worker' ? 'worker' : 'main';
    state.modelSearch = '';
    state.modelPickerExpandedBase = '';
    const inp = $('m-model-search');
    if (inp) inp.value = '';
    const titleEl = $('m-model-modal')?.querySelector('.m-modal-title');
    if (titleEl) titleEl.textContent = state.modelPickerMode === 'worker' ? '选择执行模型 (Worker)' : '快速切换主模型';
    $('m-model-modal').style.display = 'flex';
    renderModelPickerList();
    if (state.models.length <= 4) {
      refreshBootstrapMeta(false).then(() => {
        if ($('m-model-modal').style.display === 'flex') renderModelPickerList();
      });
    }
  }

  function closeModelPicker() {
    state.modelPickerExpandedBase = '';
    $('m-model-modal').style.display = 'none';
  }

  function renderModelPickerList() {
    const listEl = $('m-model-list');
    if (!listEl) return;
    const isWorker = state.modelPickerMode === 'worker';
    const activeModel = isWorker
      ? String(state.settings.orchestrationWorkerModel || '').trim()
      : (state.activeConv?.model || state.settings.model || '');
    const favs = new Set(Array.isArray(state.settings.favoriteModels) ? state.settings.favoriteModels : []);
    const baseModels = Array.isArray(state.models) && state.models.length > 0 ? [...state.models] : [...FALLBACK_MODELS];
    if (activeModel && !baseModels.some((m) => m && m.id === activeModel)) {
      baseModels.unshift({ id: activeModel, label: modelLabel(activeModel) });
    }
    const q = (state.modelSearch || '').trim().toLowerCase();
    const entries = groupMobileMainModels(baseModels, q, activeModel, favs);
    mobileMainModelMap = new Map(entries.map((e) => [e.baseKey, e]));

    const sub = $('m-model-sub');
    if (sub) {
      sub.textContent = isWorker
        ? `当前 Worker：${activeModel ? modelLabel(activeModel) : '跟随主模型'} · ${entries.length} 个主模型`
        : `当前主模型：${modelLabel(activeModel)} · ${entries.length} 个主模型（点击选思考强度）`;
    }

    const renderEntry = (entry) => {
      const hasMulti = entry.variants.length > 1;
      const isAct = Boolean(entry.activeVariant);
      const isExp = hasMulti && state.modelPickerExpandedBase === entry.baseKey;
      const actionAttr = hasMulti
        ? `data-expand-model-base="${esc(entry.baseKey)}"`
        : `data-pick-model="${esc(entry.variants[0].id)}"`;
      const activeBadge = isAct && entry.activeVariant.effortLabel
        ? `<span class="m-model-eff-tag">${esc(entry.activeVariant.effortLabel)}</span>`
        : '';
      const subTxt = hasMulti
        ? entry.variants.map((v) => v.effortLabel || v.label).join(' · ')
        : entry.variants[0].id;
      const chevHtml = hasMulti
        ? `<span class="m-model-chev${isExp ? ' open' : ''}">›</span>`
        : '';
      const effortPanel = isExp
        ? `<div class="m-model-efforts">
            <div class="m-model-efforts-lbl">选择思考强度以切换：</div>
            <div class="m-model-effort-chips">
              ${entry.variants
                .map((v) => {
                  const sel = v.id === activeModel;
                  return `<button type="button" class="m-model-effort-chip${sel ? ' active' : ''}" data-pick-model="${esc(v.id)}">
                    <span>${sel ? '✓ ' : ''}${esc(v.effortLabel || v.label)}</span>
                    ${v.effortCn ? `<span class="m-model-effort-cn">${esc(v.effortCn)}</span>` : ''}
                  </button>`;
                })
                .join('')}
            </div>
          </div>`
        : '';
      return `<div class="m-model-card${isAct ? ' active' : ''}${isExp ? ' expanded' : ''}">
        <div class="m-model-item${isAct ? ' active' : ''}" ${actionAttr}>
          <div class="m-model-main">
            <div class="m-model-name-row">
              <span class="m-model-name">${isAct ? '✓ ' : ''}${esc(entry.baseName)}</span>
              ${activeBadge}
            </div>
            <div class="m-model-id">${esc(subTxt)}</div>
          </div>
          <span class="m-model-badge">${fmtNum(modelCtxLimit(entry.defaultVariant.id))}</span>
          <button class="m-model-star${entry.isFav ? ' fav' : ''}" data-fav-base="${esc(entry.baseKey)}" type="button" title="收藏置顶">${entry.isFav ? '★' : '☆'}</button>
          ${chevHtml}
        </div>
        ${effortPanel}
      </div>`;
    };

    let html = '';
    if (isWorker) {
      if (!q || '跟随主模型 inherit default'.includes(q)) {
        html += `<div class="m-model-item${!activeModel ? ' active' : ''}" data-pick-model="">
          <div class="m-model-main">
            <div class="m-model-name">${!activeModel ? '✓ ' : ''}跟随主模型（与协调者一致）</div>
            <div class="m-model-id">inherit</div>
          </div>
          <span class="m-model-badge">默认</span>
        </div>`;
      }
      const hydroList = entries.filter((e) => /hydrogen/i.test(e.baseKey));
      const restList = entries.filter((e) => !/hydrogen/i.test(e.baseKey));
      if (hydroList.length > 0) {
        html += `<div class="m-model-sec">⚡ 推荐执行模型 · Hydrogen (${hydroList.length})</div>${hydroList.map(renderEntry).join('')}`;
      }
      if (restList.length > 0) {
        html += `<div class="m-model-sec">其他可用模型 (${restList.length})</div>${restList.map(renderEntry).join('')}`;
      }
    } else {
      const groups = new Map();
      const shownFavs = new Set();
      if (!q) {
        const favList = entries.filter((e) => e.isFav);
        if (favList.length > 0) {
          groups.set(`⭐ 常用收藏 (${favList.length})`, favList);
          for (const f of favList) shownFavs.add(f.baseKey);
        }
      }
      for (const entry of entries) {
        if (shownFavs.has(entry.baseKey)) continue;
        const fam = classifyMobileModelGroup(entry);
        if (!groups.has(fam)) groups.set(fam, []);
        groups.get(fam).push(entry);
      }
      for (const [gName, items] of groups.entries()) {
        html += `<div class="m-model-sec">${esc(gName)}</div>${items.map(renderEntry).join('')}`;
      }
    }
    if (!html) {
      html = '<div style="text-align:center;color:var(--text-muted);padding:24px">没有匹配的模型</div>';
    }
    listEl.innerHTML = html;
  }

  async function runQuickShellCommand(rawCmd) {
    const cmd = String(rawCmd ?? $('s-shell-cmd')?.value ?? '').trim();
    if (!cmd || state.shellBusy) return;
    pushShellHistory(cmd);
    state.shellCmd = cmd;
    state.shellBusy = true;
    renderSheetContent(true);
    try {
      const cwd = state.activeConv?.cwd || state.settings.cwd || '';
      const res = await apiFetch('/api/shell/exec', {
        method: 'POST',
        body: { command: cmd, cwd },
        timeoutMs: 32000
      });
      state.shellResult = res;
    } catch (err) {
      state.shellResult = { exitCode: -1, stdout: '', stderr: err.message || '执行失败', durationMs: 0 };
    } finally {
      state.shellBusy = false;
      if ($('m-sheet').classList.contains('open') && state.sheetTab === 'shell') {
        renderSheetContent(true);
      }
    }
  }

  async function openDiffModal(relPath) {
    const cwd = state.activeConv?.cwd || state.settings.cwd || '';
    state.previewCopyText = '';
    $('btn-m-preview-copy').style.display = 'none';
    $('m-preview-title').textContent = `Git Diff · ${shortName(relPath)}`;
    $('m-preview-sub').textContent = relPath;
    $('m-preview-body').innerHTML = '<div style="color:var(--text-muted);text-align:center;padding:24px">加载 Diff 中…</div>';
    $('m-preview-modal').style.display = 'flex';
    try {
      const res = await apiFetch(`/api/git/diff?cwd=${encodeURIComponent(cwd)}&file=${encodeURIComponent(relPath)}`);
      if (!res.diff) {
        $('m-preview-body').innerHTML = '<div style="color:var(--text-muted);text-align:center;padding:24px">暂无可显示的文本差异</div>';
        return;
      }
      state.previewCopyText = res.diff;
      $('btn-m-preview-copy').style.display = 'inline-flex';
      const lines = res.diff.split(/\r?\n/).map((l) => {
        const cls = l.startsWith('@@') ? 'diff-hunk' : l.startsWith('+') && !l.startsWith('+++') ? 'diff-add' : l.startsWith('-') && !l.startsWith('---') ? 'diff-del' : '';
        return `<div class="diff-l ${cls}">${esc(l)}</div>`;
      });
      $('m-preview-body').innerHTML = `<div class="diff-box">${lines.join('')}</div>`;
    } catch (err) {
      $('m-preview-body').innerHTML = `<div class="c-error">${esc(err.message)}</div>`;
    }
  }

  function buildRawImageUrl(filePath) {
    if (!filePath || !state.host?.token) return '';
    const base = getEffectiveHostUrl();
    if (!base) return '';
    const convParam = state.activeConv?.id ? `&convId=${encodeURIComponent(state.activeConv.id)}` : '';
    return `${base}/api/file/raw?path=${encodeURIComponent(filePath)}&token=${encodeURIComponent(state.host.token)}${convParam}`;
  }

  function applyLightboxTransform(animate = false) {
    const stage = $('m-lb-stage');
    const img = $('m-lb-img');
    if (!stage || !img) return;
    let s = Math.max(1, Math.min(4, Number(state.lb?.scale) || 1));
    let x = Number(state.lb?.x) || 0;
    let y = Number(state.lb?.y) || 0;
    if (s <= 1.02) {
      s = 1;
      x = 0;
      y = 0;
    } else {
      const rect = stage.getBoundingClientRect();
      const baseW = img.offsetWidth || rect.width;
      const baseH = img.offsetHeight || rect.height;
      const maxX = Math.max(0, (baseW * s - rect.width) / 2 + 40);
      const maxY = Math.max(0, (baseH * s - rect.height) / 2 + 40);
      x = Math.max(-maxX, Math.min(maxX, x));
      y = Math.max(-maxY, Math.min(maxY, y));
    }
    state.lb.scale = s;
    state.lb.x = x;
    state.lb.y = y;
    img.style.transition = animate ? 'transform 0.18s ease-out' : 'none';
    img.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${s.toFixed(3)})`;
    if ($('btn-m-lb-zoom')) {
      $('btn-m-lb-zoom').textContent = s > 1.05 ? '还原 1×' : '放大 2×';
    }
  }

  function lightboxFilename() {
    const raw = shortName(state.lb?.filePath || '') || String(state.lb?.title || '').trim() || `antigravity-${Date.now()}.png`;
    return /\.[a-z0-9]{2,5}$/i.test(raw) ? raw : `${raw}.png`;
  }

  window.onAndroidImageActionResult = function (ok, msg) {
    showToast(msg || (ok ? '图片操作成功' : '图片操作失败'), !ok);
  };

  function openMobileLightbox(src, title = '图片预览', filePath = '') {
    if (!src) return;
    const lb = $('m-lightbox');
    const stage = $('m-lb-stage');
    const img = $('m-lb-img');
    if (!lb || !stage || !img) return;
    state.lb = { scale: 1, x: 0, y: 0, src, title: title || shortName(filePath) || '图片预览', filePath: filePath || '' };
    $('m-lb-title').textContent = state.lb.title;
    $('m-lb-sub').textContent = filePath || '双指捏合 / 双击缩放 · 拖拽平移';

    const saveBtn = $('btn-m-lb-save');
    const shareBtn = $('btn-m-lb-share');
    const openLink = $('btn-m-lb-open');
    if (Native) {
      if (saveBtn) saveBtn.style.display = typeof Native.saveImageToGallery === 'function' ? 'inline-flex' : 'none';
      if (shareBtn) shareBtn.style.display = typeof Native.shareImage === 'function' ? 'inline-flex' : 'none';
      if (openLink) openLink.style.display = 'none';
    } else {
      if (saveBtn) saveBtn.style.display = 'none';
      if (shareBtn) shareBtn.style.display = navigator.share ? 'inline-flex' : 'none';
      if (openLink) {
        openLink.style.display = 'inline-flex';
        openLink.href = src;
        openLink.setAttribute('download', lightboxFilename());
      }
    }

    img.src = src;
    applyLightboxTransform(false);
    lb.style.display = 'flex';
  }

  function closeMobileLightbox() {
    const lb = $('m-lightbox');
    if (lb) lb.style.display = 'none';
    state.lb = { scale: 1, x: 0, y: 0, src: '', title: '', filePath: '' };
    const img = $('m-lb-img');
    if (img) {
      img.style.transform = '';
      img.src = '';
    }
  }

  function renderFilePreviewChunk() {
    const st = state._fpChunkState;
    const body = $('m-preview-body');
    if (!st || !body) return;
    const { rawLines, hlStart, hlEnd, startIdx, endIdx } = st;
    const total = rawLines.length;
    const rows = [];
    for (let i = startIdx; i < endIdx; i++) {
      const ln = i + 1;
      const isHl = hlStart > 0 && ln >= hlStart && ln <= hlEnd;
      rows.push(`<tr class="${isHl ? 'fp-hl' : ''}" data-ln="${ln}"><td class="fp-ln">${ln}</td><td class="fp-code">${rawLines[i] || ' '}</td></tr>`);
    }
    const prevBar = startIdx > 0
      ? `<div class="fp-more-bar"><button class="fp-more-btn" data-fp-prev="1" type="button">↑ 加载前 ${Math.min(400, startIdx)} 行（上方还有 ${startIdx} 行）</button></div>`
      : '';
    const remAfter = total - endIdx;
    const nextBar = remAfter > 0
      ? `<div class="fp-more-bar"><button class="fp-more-btn" data-fp-next="1" type="button">↓ 展开更多（已显示 ${endIdx} / ${total} 行）</button><button class="fp-more-btn" data-fp-all="1" type="button">全部显示</button></div>`
      : '';
    body.innerHTML = `<div class="fp-wrap">${prevBar}<table class="fp-table"><tbody>${rows.join('')}</tbody></table>${nextBar}</div>`;
  }

  async function resolvePreviewFilePath(filePath) {
    const raw = String(filePath || '').trim();
    if (!raw) return '';
    if (/^(?:[a-zA-Z]:[\\/]|\/|\\\\)/.test(raw)) return raw;
    const cwd = state.activeConv?.cwd || state.settings.cwd || '';
    try {
      const res = await apiFetch(`/api/workspace/search?cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(shortName(raw))}`, { timeoutMs: 4500 });
      const items = Array.isArray(res?.items) ? res.items : [];
      const exact = items.find((it) => !it.isDir && (it.relPath === raw || it.name === shortName(raw))) || items.find((it) => !it.isDir);
      if (exact && (exact.fullPath || exact.path)) return exact.fullPath || exact.path;
    } catch {}
    if (cwd) {
      return `${cwd.replace(/[\\/]+$/, '')}/${raw.replace(/^[\\/]+/, '')}`;
    }
    return raw;
  }

  async function openFilePreviewModal(filePath, lineRange = '') {
    if (!filePath) return;
    if (/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(filePath)) {
      const resolvedImg = await resolvePreviewFilePath(filePath);
      const rawUrl = buildRawImageUrl(resolvedImg || filePath);
      if (rawUrl) {
        openMobileLightbox(rawUrl, shortName(filePath), resolvedImg || filePath);
        return;
      }
    }
    state.previewCopyText = '';
    state._fpChunkState = null;
    $('btn-m-preview-copy').style.display = 'none';
    $('m-preview-title').textContent = shortName(filePath);
    $('m-preview-sub').textContent = lineRange ? `${filePath} (${lineRange})` : filePath;
    $('m-preview-body').innerHTML = '<div style="color:var(--text-muted);text-align:center;padding:24px">正在读取电脑端文件…</div>';
    $('m-preview-modal').style.display = 'flex';

    let hlStart = 0;
    let hlEnd = 0;
    const lm = String(lineRange || '').match(/L?(\d+)(?:-L?(\d+))?/i);
    if (lm) {
      hlStart = Number(lm[1]) || 0;
      hlEnd = Number(lm[2] || lm[1]) || hlStart;
    }

    try {
      const targetPath = await resolvePreviewFilePath(filePath);
      const convParam = state.activeConv?.id ? `&convId=${encodeURIComponent(state.activeConv.id)}` : '';
      const res = await apiFetch(`/api/file/preview?path=${encodeURIComponent(targetPath)}${convParam}`);
      if (!res?.ok) throw new Error(res?.error || '无法预览该文件');
      const dispPath = res.filePath || targetPath;
      $('m-preview-sub').textContent = `${lineRange ? `${dispPath} (${lineRange})` : dispPath}${res.truncated ? ' · 文件较大，已截断预览' : ''}`;
      if (res.isImage) {
        const imgSrc = res.dataUrl || buildRawImageUrl(res.rawPath || dispPath);
        $('m-preview-modal').style.display = 'none';
        if (imgSrc) {
          openMobileLightbox(imgSrc, res.name || shortName(dispPath), dispPath);
        } else {
          showToast('无法加载图片预览', true);
        }
        return;
      }
      state.previewCopyText = res.content || '';
      if (state.previewCopyText) $('btn-m-preview-copy').style.display = 'inline-flex';

      if (res.isMarkdown && !hlStart) {
        $('m-preview-body').innerHTML = `<div class="md-body">${renderMarkdown(res.content || '')}</div>`;
        return;
      }
      const rawLines = Array.isArray(res.highlightedLines)
        ? res.highlightedLines
        : highlightCode(res.content || '', res.ext || '').split(/\r?\n/);
      const CHUNK = 400;
      const startIdx = hlStart > 0 ? Math.max(0, hlStart - 160) : 0;
      const endIdx = hlStart > 0
        ? Math.min(rawLines.length, Math.max(hlEnd + 240, startIdx + CHUNK))
        : Math.min(rawLines.length, CHUNK);
      state._fpChunkState = { rawLines, hlStart, hlEnd, startIdx, endIdx };
      renderFilePreviewChunk();
      if (hlStart > 0) {
        const targetRow = $('m-preview-body').querySelector(`tr[data-ln="${hlStart}"]`);
        if (targetRow) setTimeout(() => targetRow.scrollIntoView({ block: 'center' }), 40);
      }
    } catch (err) {
      $('m-preview-body').innerHTML = `<div class="c-error">预览失败：${esc(err.message)}</div>`;
    }
  }

  function autoResizeInput() {
    const el = $('m-prompt-input');
    el.style.height = 'auto';
    el.style.height = `${Math.min(130, Math.max(36, el.scrollHeight))}px`;
  }

  function syncComposerTypingState() {
    const wrap = document.querySelector('.m-composer-wrap');
    if (!wrap) return;
    wrap.classList.toggle('typing', Boolean($('m-prompt-input')?.value?.trim()));
  }

  function hideSlashMenu() {
    const m = $('m-slash-menu');
    if (m) m.style.display = 'none';
  }

  function updateSlashMenu() {
    const menu = $('m-slash-menu');
    const val = $('m-prompt-input')?.value || '';
    if (!val.startsWith('/') || val.includes('\n') || val.includes(' ')) {
      hideSlashMenu();
      return;
    }
    const q = val.slice(1).toLowerCase();
    const builtins = [
      { cmd: '/plan ', name: '/plan', desc: '先制定详细步骤计划' },
      { cmd: '/compact', name: '/compact', desc: '压缩当前对话上下文' },
      { cmd: '/goal ', name: '/goal', desc: '自主持续推进直到彻底完成' },
      { cmd: '/boost ', name: '/boost', desc: '深度思考与严格验证模式' }
    ];
    const dyn = [
      ...(state.promptTemplates || []).map((t) => ({ cmd: t.prompt, name: `/${t.name}`, desc: t.desc || '自定义模板' })),
      ...(state.skills || []).map((s) => ({
        cmd: s.prompt || `/${s.name} `,
        name: s.command || `/${s.name}`,
        desc: s.desc || s.description || '电脑端技能'
      }))
    ];
    const seen = new Set();
    const items = [...builtins, ...dyn].filter((it) => {
      if (!it.name || seen.has(it.name)) return false;
      seen.add(it.name);
      if (!q) return true;
      return it.name.toLowerCase().includes(q) || (it.desc || '').toLowerCase().includes(q);
    }).slice(0, 12);

    if (items.length === 0) {
      hideSlashMenu();
      return;
    }
    menu.innerHTML = items
      .map((it, idx) => `<div class="m-slash-item" data-slash-idx="${idx}" data-slash-cmd="${esc(it.cmd)}"><span class="m-slash-name">${esc(it.name)}</span><span class="m-slash-desc">${esc(it.desc)}</span></div>`)
      .join('');
    menu.style.display = 'flex';
  }

  // =========================================================================
  // Native Android Callbacks (Voice / DeepLink / Back Button)
  // =========================================================================
  window.onAndroidVoiceResult = function (text) {
    if (!text) return;
    const input = $('m-prompt-input');
    input.value = input.value ? `${input.value} ${text}` : text;
    autoResizeInput();
    syncComposerTypingState();
    scheduleSaveDraft();
    input.focus();
  };

  async function processPendingSharePayload() {
    const payload = state.pendingSharePayload;
    if (!payload) return;
    if (!state.host?.url || !state.host?.token || state.offlineMode) return;
    state.pendingSharePayload = null;

    if (typeof payload.text === 'string' && payload.text.trim()) {
      const inp = $('m-prompt-input');
      if (inp) {
        const incoming = payload.text.trim();
        inp.value = inp.value.trim() ? `${inp.value.trim()}\n${incoming}` : incoming;
        autoResizeInput();
        syncComposerTypingState();
        saveCurrentDraft();
      }
    }

    const files = Array.isArray(payload.files) ? payload.files : [];
    let uploaded = 0;
    for (const f of files) {
      if (!f || !f.base64) continue;
      try {
        const res = await apiFetch('/api/upload-file', {
          method: 'POST',
          body: { filename: f.name || 'shared-file.bin', base64: f.base64 },
          timeoutMs: 30000
        });
        if (res?.attachment) {
          const previewUrl = res.attachment.isImage ? buildRawImageUrl(res.attachment.path) : '';
          state.attachedImages.push({
            path: res.attachment.path,
            name: res.attachment.name,
            size: res.attachment.size,
            isImage: Boolean(res.attachment.isImage),
            previewUrl
          });
          uploaded++;
        }
      } catch (err) {
        showToast(`接收分享文件 ${f.name || ''} 失败：${err.message}`, true);
      }
    }
    if (uploaded > 0) renderAttachments();
    if (uploaded > 0 && payload.text) {
      showToast(`已接收分享文字与 ${uploaded} 个文件，点发送即可分析`);
    } else if (uploaded > 0) {
      showToast(`已接收分享的 ${uploaded} 个文件，点发送即可分析`);
    } else if (payload.text) {
      showToast('已接收分享内容并填入输入框');
    }
  }

  window.onAndroidSharePayload = async function (payload) {
    if (!payload || typeof payload !== 'object') return;
    state.pendingSharePayload = payload;
    if ($('view-chat')?.style.display === 'flex' && state.host?.url && !state.offlineMode) {
      await processPendingSharePayload();
    } else {
      showToast('已收到分享内容，连接电脑后将自动载入');
    }
  };

  function triggerQrScan(purpose = 'pair') {
    state.pendingQrPurpose = purpose || 'pair';
    if (Native && typeof Native.startQrScan === 'function') {
      Native.startQrScan(state.pendingQrPurpose);
      return;
    }
    if ('BarcodeDetector' in window) {
      $('m-qr-file-input').click();
      return;
    }
    showToast('当前环境请使用 Antigravity 安卓 App 扫码，或直接粘贴配对链接', true);
  }

  async function importFleetBackupText(raw) {
    let jsonStr = String(raw || '').trim();
    if (jsonStr.startsWith('antigravity-fleet://v1/')) {
      const b64 = jsonStr.slice('antigravity-fleet://v1/'.length).trim();
      jsonStr = base64ToUtf8(b64);
    }
    const arr = JSON.parse(jsonStr);
    if (!Array.isArray(arr) || arr.length === 0) throw new Error('备份串内容为空');
    let added = 0;
    for (const item of arr) {
      if (!item || !item.url || !item.token) continue;
      const cleanUrl = String(item.url).trim().replace(/\/+$/, '');
      if (state.hosts.some((h) => h.url === cleanUrl)) continue;
      state.hosts.push(
        ensureHostId({
          label: item.label || '',
          url: cleanUrl,
          fallbackUrl: item.fallbackUrl || '',
          token: item.token,
          color: item.color || 'indigo'
        })
      );
      added++;
    }
    state.hosts = state.hosts.slice(0, 12);
    persistHostsState();
    syncNativeBackgroundConfig();
    renderSavedHosts();
    renderDrawerHostSwitcher();
    if ($('m-fleet-modal')?.style.display === 'flex') renderFleetDashboard();
    probeAllSavedHosts();
    showToast(added > 0 ? `成功导入 ${added} 台新电脑！` : '备份中的所有电脑均已存在');
  }

  async function handleScannedQrResult(rawText, purpose = 'pair') {
    const text = String(rawText || '').trim();
    if (!text) return;

    // 1. Multi-PC Fleet backup QR
    if (text.startsWith('antigravity-fleet://v1/')) {
      try {
        await importFleetBackupText(text);
      } catch (err) {
        showToast(`导入二维码失败：${err.message}`, true);
      }
      return;
    }

    const parsed = parsePairingInput(text);

    // 2. Scanning specifically for a Fallback / Backup URL on the edit/add form
    if (purpose === 'fallback') {
      const targetUrl = parsed?.url || (/^https?:\/\//i.test(text) ? text.replace(/\/+$/, '') : '');
      if (!targetUrl) {
        showToast('未识别到有效的备用电脑地址', true);
        return;
      }
      $('c-fallback-url').value = targetUrl;
      if (parsed?.token && !$('c-token').value.trim()) {
        $('c-token').value = parsed.token;
      }
      showToast('已扫码填入备用地址');
      return;
    }

    // 3. Pairing QR (either quick-add from drawer/fleet OR from connect view)
    if (parsed && parsed.url) {
      if (purpose === 'quick-add' && parsed.token) {
        showToast('扫码成功，正在连接新电脑…');
        try {
          const palette = ['indigo', 'emerald', 'sky', 'amber', 'rose', 'purple'];
          const existingHost = state.hosts.find((h) => h.url === parsed.url);
          const pickColor = existingHost?.color || palette[state.hosts.length % palette.length];
          await bootstrapAndEnter({ url: parsed.url, token: parsed.token, color: pickColor }, true, '');
          closeFleetModal();
          closeDrawer();
          showToast(`已扫码添加并连接「${state.host?.label || state.hostname}」`);
        } catch (err) {
          showConnectView(Boolean(state.host), 'add');
          $('c-url').value = parsed.url;
          $('c-token').value = parsed.token;
          $('c-error').textContent = `扫码连接失败：${err.message}`;
          $('c-error').style.display = 'block';
        }
        return;
      }

      $('c-paste-link').value = text;
      $('c-url').value = parsed.url;
      if (parsed.token) $('c-token').value = parsed.token;
      if (parsed.token) {
        showToast('扫码成功，正在自动连接…');
        $('btn-connect').click();
      } else {
        showToast('已扫码填入电脑地址，请补充配对码');
        $('c-token').focus();
      }
      return;
    }

    // 4. Plain token or unknown QR
    if (/^[0-9a-f]{16,64}$/i.test(text)) {
      $('c-token').value = text;
      showToast('已扫码填入安全配对码');
    } else {
      showToast(`已识别内容，但非 Antigravity 配对码：${text.slice(0, 40)}`, true);
    }
  }

  window.onAndroidQrResult = function (qrText, purpose) {
    handleScannedQrResult(qrText, purpose || state.pendingQrPurpose || 'pair');
  };

  window.onAndroidDeepLink = async function (uri) {
    const parsed = parsePairingInput(uri);
    if (!parsed) return;
    cancelPendingBoot();
    try {
      await bootstrapAndEnter(parsed, true);
      showToast('已通过配对链接连接电脑');
    } catch (err) {
      showConnectView(false);
      $('c-url').value = parsed.url;
      $('c-token').value = parsed.token;
      $('c-error').textContent = `自动配对失败：${err.message}`;
      $('c-error').style.display = 'block';
    }
  };

  window.onAndroidOpenConv = async function (convId, hostId) {
    if (!convId) return;
    cancelPendingBoot();
    state.pendingDeepLinkTarget = { convId, hostId: hostId || '' };
    if (state.hosts.length === 0) {
      loadSavedHosts();
    }
    const target = (hostId && state.hosts.find((h) => h.id === hostId)) || state.host || null;
    const needHostSwitch = Boolean(hostId && target && (!state.host || state.host.id !== hostId));
    const needBootstrap = needHostSwitch || $('view-chat')?.style.display !== 'flex' || !state.wsConnected;

    if (target && needBootstrap) {
      try {
        await bootstrapAndEnter(target, needHostSwitch, target.id, convId);
        state.pendingDeepLinkTarget = null;
        if (needHostSwitch) showToast(`已切换至「${target.label}」`);
        return;
      } catch {}
    }
    if (state.host) {
      state.pendingDeepLinkTarget = null;
      if (state.models.length === 0 || Object.keys(state.settings || {}).length === 0) {
        refreshBootstrapMeta(false);
      }
      openConversation(convId);
    }
  };

  window.onAndroidUpdateProgress = function (pct, message, isError) {
    const banner = $('m-update-banner');
    const txt = $('m-update-text');
    const track = $('m-update-track');
    const fill = $('m-update-fill');
    const btn = $('btn-m-update-go');
    if (isError) {
      state.updateBusy = false;
      track.style.display = 'none';
      btn.disabled = false;
      btn.textContent = '重试更新';
      txt.textContent = message || '更新下载失败';
      showToast(message || '更新下载失败', true);
      return;
    }
    banner.style.display = 'flex';
    txt.textContent = message || `正在下载更新 ${pct}%`;
    track.style.display = 'block';
    fill.style.width = `${Math.max(0, Math.min(100, Number(pct) || 0))}%`;
    if (pct >= 100) {
      state.updateBusy = false;
      btn.disabled = false;
      btn.textContent = '重新安装';
    }
  };

  window.onAndroidOtaResult = function (ok, targetHash, errMsg) {
    state.otaInFlightHash = '';
    if (!ok) {
      showToast(`界面热更新失败：${errMsg || '请稍后重试'}`, true);
      return;
    }
    const isTyping = Boolean($('m-prompt-input')?.value?.trim());
    const isBusy = hasActiveStreamingInCurrentConv();
    if (!isTyping && !isBusy && Native && typeof Native.reloadApp === 'function') {
      showToast('✨ 已自动更新至最新界面，正在刷新…');
      setTimeout(() => Native.reloadApp(), 900);
    } else {
      showUpdateBanner('ota-ready', '⚡ 最新手机界面已下载就绪，点击立即生效', '立即生效');
    }
  };

  function clearInChatFind() {
    $('m-feed-inner').querySelectorAll('mark.m-find-hl').forEach((mark) => {
      const p = mark.parentNode;
      if (p) {
        p.replaceChild(document.createTextNode(mark.textContent || ''), mark);
        p.normalize();
      }
    });
    state.findMatches = [];
    state.findIdx = -1;
    $('m-find-cnt').textContent = '0/0';
  }

  function messageContainsSearchQuery(m, lowerQ) {
    if (!m || !lowerQ) return false;
    if (String(m.displayText ?? m.text ?? '').toLowerCase().includes(lowerQ)) return true;
    if (Array.isArray(m.blocks)) {
      for (const b of m.blocks) {
        if ((b.type === 'text' || b.type === 'thinking') && b.text && String(b.text).toLowerCase().includes(lowerQ)) {
          return true;
        }
      }
    }
    return false;
  }

  function runInChatFind(q) {
    clearInChatFind();
    const query = String(q || '').trim();
    if (!query) return;
    const lowerQ = query.toLowerCase();

    // Auto-expand state.feedLimit to include the earliest matching turn in memory!
    const msgs = state.activeConv?.messages || [];
    if (msgs.length > 0) {
      let earliestIdx = -1;
      for (let i = 0; i < msgs.length; i++) {
        if (messageContainsSearchQuery(msgs[i], lowerQ)) {
          earliestIdx = i;
          break;
        }
      }
      const curStart = Math.max(0, msgs.length - (state.feedLimit || 25));
      if (earliestIdx >= 0 && earliestIdx < curStart) {
        state.feedLimit = msgs.length - earliestIdx;
        renderFeed(false);
      }
    }

    const targets = $('m-feed-inner').querySelectorAll('.msg-bubble-user, .md-body, .think-body');
    const matches = [];
    for (const root of targets) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const nodes = [];
      let n;
      while ((n = walker.nextNode())) {
        if (n.nodeValue && n.nodeValue.toLowerCase().includes(lowerQ)) nodes.push(n);
      }
      for (const tn of nodes) {
        const val = tn.nodeValue;
        const lv = val.toLowerCase();
        const frag = document.createDocumentFragment();
        let last = 0;
        let idx = lv.indexOf(lowerQ, last);
        while (idx !== -1) {
          if (idx > last) frag.appendChild(document.createTextNode(val.slice(last, idx)));
          const mk = document.createElement('mark');
          mk.className = 'm-find-hl';
          mk.textContent = val.slice(idx, idx + query.length);
          frag.appendChild(mk);
          matches.push(mk);
          last = idx + query.length;
          idx = lv.indexOf(lowerQ, last);
        }
        if (last < val.length) frag.appendChild(document.createTextNode(val.slice(last)));
        tn.parentNode.replaceChild(frag, tn);
      }
    }
    state.findMatches = matches;
    if (matches.length > 0) {
      state.findIdx = 0;
      stepInChatFind(0);
    }
  }

  function stepInChatFind(delta) {
    const arr = state.findMatches || [];
    if (arr.length === 0) {
      $('m-find-cnt').textContent = '0/0';
      return;
    }
    arr.forEach((m) => m.classList.remove('active'));
    state.findIdx = (state.findIdx + delta + arr.length) % arr.length;
    const cur = arr[state.findIdx];
    cur.classList.add('active');
    const thinkCard = cur.closest('.think-card');
    if (thinkCard && !thinkCard.classList.contains('open')) {
      thinkCard.classList.add('open');
    }
    const collapsedCode = cur.closest('.md-code.is-collapsed');
    if (collapsedCode) setMobileCodeCollapsed(collapsedCode, false);
    const collapsedUser = cur.closest('.msg-bubble-user.is-collapsed');
    if (collapsedUser) setMobileUserBubbleCollapsed(collapsedUser, false);
    $('m-find-cnt').textContent = `${state.findIdx + 1}/${arr.length}`;
    cur.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function setMobileCodeCollapsed(codeEl, collapsed) {
    if (!codeEl) return;
    codeEl.classList.toggle('is-collapsed', collapsed);
    const lines = Number(codeEl.dataset.lineCount) || 0;
    const headBtn = codeEl.querySelector('.md-code-head [data-m-toggle-code]');
    if (headBtn) headBtn.textContent = collapsed ? '展开' : '收起';
    const pill = codeEl.querySelector('.m-code-expand-pill');
    if (pill) pill.textContent = collapsed ? `展开全部 ${lines} 行 ↓` : '收起代码块 ↑';
  }

  function setMobileUserBubbleCollapsed(bubbleEl, collapsed) {
    if (!bubbleEl) return;
    bubbleEl.classList.toggle('is-collapsed', collapsed);
    const row = bubbleEl.closest('.msg-row.user');
    const btn = row?.querySelector('[data-m-toggle-user]');
    const meta = bubbleEl.dataset.collapseMeta || '';
    if (btn) btn.textContent = collapsed ? `展开全部 (${meta}) ↓` : '收起 ↑';
  }

  document.addEventListener('click', (e) => {
    const codeTog = e.target.closest('[data-m-toggle-code]');
    if (codeTog) {
      const block = codeTog.closest('.md-code.is-collapsible');
      if (block) {
        e.stopPropagation();
        setMobileCodeCollapsed(block, !block.classList.contains('is-collapsed'));
      }
      return;
    }
    const userTog = e.target.closest('[data-m-toggle-user]');
    if (userTog) {
      const bubble = userTog.closest('.msg-row.user')?.querySelector('.msg-bubble-user.is-collapsible');
      if (bubble) {
        e.stopPropagation();
        setMobileUserBubbleCollapsed(bubble, !bubble.classList.contains('is-collapsed'));
      }
    }
  });

  // On-demand Mobile Mermaid Diagram Renderer (lazy-fetched from PC bridge /vendor/mermaid.min.js)
  const mMermaidCache = new Map();
  let mMermaidLoadPromise = null;
  let mMermaidLastTheme = '';
  let mMermaidSeq = 0;
  let mMermaidChain = Promise.resolve();
  let mMermaidModalScale = 1;

  function ensureMobileMermaidLoaded() {
    if (window.mermaid && typeof window.mermaid.render === 'function') {
      return Promise.resolve(window.mermaid);
    }
    if (mMermaidLoadPromise) return mMermaidLoadPromise;
    const base = String(state.host?.url || (location.protocol.startsWith('http') ? location.origin : '')).replace(/\/+$/, '');
    if (!base) return Promise.reject(new Error('未连接电脑，无法加载图表引擎'));
    mMermaidLoadPromise = (async () => {
      const resp = await fetch(`${base}/vendor/mermaid.min.js`, { cache: 'force-cache' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const code = await resp.text();
      const blobUrl = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
      await new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = blobUrl;
        s.onload = () => {
          URL.revokeObjectURL(blobUrl);
          resolve();
        };
        s.onerror = () => {
          URL.revokeObjectURL(blobUrl);
          reject(new Error('mermaid script load failed'));
        };
        document.head.appendChild(s);
      });
      if (!window.mermaid || typeof window.mermaid.render !== 'function') {
        throw new Error('mermaid export missing');
      }
      return window.mermaid;
    })().catch((err) => {
      mMermaidLoadPromise = null;
      throw err;
    });
    return mMermaidLoadPromise;
  }

  function configureMobileMermaidTheme(lib, theme) {
    if (mMermaidLastTheme === theme) return;
    const isLight = theme === 'light';
    lib.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: isLight ? 'default' : 'dark',
      fontFamily: 'system-ui, -apple-system, "PingFang SC", sans-serif',
      flowchart: { useMaxWidth: true, htmlLabels: true, curve: 'basis', padding: 12 },
      sequence: { useMaxWidth: true, mirrorActors: false },
      themeVariables: isLight
        ? { background: '#ffffff', primaryColor: '#eef2ff', primaryTextColor: '#0f172a', primaryBorderColor: '#818cf8', lineColor: '#64748b' }
        : { background: '#0f1420', primaryColor: '#1b2338', primaryTextColor: '#e2e8f0', primaryBorderColor: '#6366f1', lineColor: '#94a3b8', clusterBkg: '#111726', clusterBorder: '#334155', edgeLabelBackground: '#131a2a' }
    });
    mMermaidLastTheme = theme;
  }

  function applyMobileMermaidBlockView(blockEl, svgHtml, theme, errorMsg = '') {
    if (!blockEl || !blockEl.isConnected) return;
    const canvasEl = blockEl.querySelector('.m-mermaid-canvas');
    const sourceEl = blockEl.querySelector('.m-mermaid-source');
    const statusEl = blockEl.querySelector('.m-mermaid-status');
    const toggleBtn = blockEl.querySelector('[data-m-mermaid-toggle]');
    const zoomBtn = blockEl.querySelector('[data-m-mermaid-zoom]');

    if (svgHtml) {
      blockEl.dataset.mMermaidState = 'rendered';
      blockEl.dataset.mMermaidTheme = theme;
      if (canvasEl) canvasEl.innerHTML = svgHtml;
      const showSource = blockEl.dataset.viewMode === 'source';
      if (canvasEl) canvasEl.style.display = showSource ? 'none' : 'flex';
      if (sourceEl) sourceEl.style.display = showSource ? 'block' : 'none';
      if (toggleBtn) {
        toggleBtn.style.display = 'inline-flex';
        toggleBtn.textContent = showSource ? '图表' : '源码';
      }
      if (zoomBtn) zoomBtn.style.display = 'inline-flex';
      if (statusEl) {
        statusEl.textContent = '';
        statusEl.classList.remove('is-error');
      }
    } else {
      blockEl.dataset.mMermaidState = 'error';
      blockEl.dataset.mMermaidTheme = theme;
      if (canvasEl) {
        canvasEl.innerHTML = '';
        canvasEl.style.display = 'none';
      }
      if (sourceEl) sourceEl.style.display = 'block';
      if (toggleBtn) toggleBtn.style.display = 'none';
      if (zoomBtn) zoomBtn.style.display = 'none';
      if (statusEl) {
        statusEl.textContent = ' · 渲染失败，已显示源码';
        statusEl.title = String(errorMsg || '');
        statusEl.classList.add('is-error');
      }
    }
  }

  function renderSingleMobileMermaid(source, b64, theme) {
    const cacheKey = `${theme}|${b64}`;
    if (mMermaidCache.has(cacheKey)) {
      const hit = mMermaidCache.get(cacheKey);
      mMermaidCache.delete(cacheKey);
      mMermaidCache.set(cacheKey, hit);
      return Promise.resolve({ ok: true, svg: hit });
    }
    const task = async () => {
      if (mMermaidCache.has(cacheKey)) return { ok: true, svg: mMermaidCache.get(cacheKey) };
      const lib = await ensureMobileMermaidLoaded();
      configureMobileMermaidTheme(lib, theme);
      const id = `ag-mmmd-${++mMermaidSeq}`;
      try {
        const res = await lib.render(id, source);
        const svg = typeof res === 'string' ? res : res?.svg || '';
        if (!svg || !svg.includes('<svg')) throw new Error('Empty SVG');
        while (mMermaidCache.size >= 60) {
          const oldest = mMermaidCache.keys().next().value;
          mMermaidCache.delete(oldest);
        }
        mMermaidCache.set(cacheKey, svg);
        return { ok: true, svg };
      } catch (err) {
        try {
          document.getElementById(`d${id}`)?.remove();
          document.getElementById(id)?.remove();
        } catch {}
        return { ok: false, error: err?.message || String(err) };
      }
    };
    const p = mMermaidChain.then(task, task);
    mMermaidChain = p.catch(() => {});
    return p;
  }

  async function renderMobileMermaidInContainer(rootEl, opts = {}) {
    if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return 0;
    const blocks = Array.from(rootEl.querySelectorAll('.m-mermaid-block[data-m-mermaid-b64]'));
    if (blocks.length === 0) return 0;
    const theme = state.theme === 'light' ? 'light' : 'dark';
    const force = Boolean(opts?.force);
    const wasNearBottom = rootEl === $('m-feed-inner') && isFeedNearBottom();
    let count = 0;

    for (const blockEl of blocks) {
      if (!blockEl.isConnected) continue;
      // Skip rendering partial streaming blocks until stream completes
      const row = blockEl.closest('.msg-row.assistant');
      if (row && row.querySelector(':scope > .m-streaming')) continue;
      if (!force && blockEl.dataset.mMermaidState === 'rendered' && blockEl.dataset.mMermaidTheme === theme) continue;
      const b64 = blockEl.dataset.mMermaidB64 || '';
      const source = base64ToUtf8(b64).trim();
      if (!source) continue;

      const statusEl = blockEl.querySelector('.m-mermaid-status');
      if (!mMermaidCache.has(`${theme}|${b64}`) && statusEl && blockEl.dataset.mMermaidState !== 'rendered') {
        statusEl.textContent = ' · 加载图表中…';
        statusEl.classList.remove('is-error');
      }
      try {
        const res = await renderSingleMobileMermaid(source, b64, theme);
        if (!blockEl.isConnected) continue;
        if (res.ok) {
          applyMobileMermaidBlockView(blockEl, res.svg, theme);
          count++;
        } else {
          applyMobileMermaidBlockView(blockEl, '', theme, res.error);
        }
      } catch (err) {
        if (blockEl.isConnected) applyMobileMermaidBlockView(blockEl, '', theme, err?.message || '');
      }
    }
    if (count > 0 && wasNearBottom) scrollFeedToBottom();
    return count;
  }

  function rerenderMobileMermaidForTheme() {
    const feed = $('m-feed-inner');
    const sc = $('m-sidechat-feed');
    if (feed) renderMobileMermaidInContainer(feed, { force: true });
    if (sc) renderMobileMermaidInContainer(sc, { force: true });
  }

  function openMobileMermaidModal(blockEl) {
    const svg = blockEl?.querySelector('.m-mermaid-canvas')?.innerHTML || '';
    if (!svg) return;
    let modal = document.getElementById('m-mermaid-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'm-mermaid-modal';
      modal.className = 'm-mermaid-modal';
      modal.style.display = 'none';
      modal.innerHTML = `<div class="m-modal-head">
        <div class="m-modal-title-wrap"><div class="m-modal-title">Mermaid 图表</div><div class="m-modal-sub" id="m-mmd-zoom-sub">100% · 可滑动浏览</div></div>
        <button class="c-btn-sec" data-m-mmd-act="out" type="button" style="height:34px;padding:0 10px">−</button>
        <button class="c-btn-sec" data-m-mmd-act="in" type="button" style="height:34px;padding:0 10px">+</button>
        <button class="c-btn-sec" data-m-mmd-act="reset" type="button" style="height:34px;padding:0 10px;font-size:12px">重置</button>
        <button class="m-icon-btn" data-m-mmd-act="close" type="button" aria-label="关闭">✕</button>
      </div>
      <div class="m-mermaid-modal-stage"><div class="m-mermaid-modal-canvas" id="m-mmd-modal-canvas"></div></div>`;
      document.body.appendChild(modal);
      modal.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-m-mmd-act]');
        if (!btn) return;
        const act = btn.dataset.mMmdAct;
        const canvas = $('m-mmd-modal-canvas');
        const sub = $('m-mmd-zoom-sub');
        if (act === 'close') {
          closeMobileMermaidModal();
          return;
        }
        if (act === 'in') mMermaidModalScale = Math.min(3.5, mMermaidModalScale * 1.25);
        else if (act === 'out') mMermaidModalScale = Math.max(0.4, mMermaidModalScale / 1.25);
        else if (act === 'reset') mMermaidModalScale = 1;
        if (canvas) canvas.style.transform = `scale(${mMermaidModalScale})`;
        if (sub) sub.textContent = `${Math.round(mMermaidModalScale * 100)}% · 可滑动浏览`;
      });
    }
    mMermaidModalScale = 1;
    const canvas = $('m-mmd-modal-canvas');
    const sub = $('m-mmd-zoom-sub');
    if (canvas) {
      canvas.innerHTML = svg;
      canvas.style.transform = 'scale(1)';
    }
    if (sub) sub.textContent = '100% · 可滑动浏览';
    modal.style.display = 'flex';
  }

  function closeMobileMermaidModal() {
    const modal = document.getElementById('m-mermaid-modal');
    if (modal) modal.style.display = 'none';
  }

  document.addEventListener('click', (e) => {
    const tog = e.target.closest('[data-m-mermaid-toggle]');
    if (tog) {
      const block = tog.closest('.m-mermaid-block');
      if (!block || block.dataset.mMermaidState !== 'rendered') return;
      e.stopPropagation();
      const showSource = block.dataset.viewMode !== 'source';
      block.dataset.viewMode = showSource ? 'source' : 'diagram';
      const canvasEl = block.querySelector('.m-mermaid-canvas');
      const sourceEl = block.querySelector('.m-mermaid-source');
      if (canvasEl) canvasEl.style.display = showSource ? 'none' : 'flex';
      if (sourceEl) sourceEl.style.display = showSource ? 'block' : 'none';
      tog.textContent = showSource ? '图表' : '源码';
      return;
    }
    const zoom = e.target.closest('[data-m-mermaid-zoom]');
    if (zoom) {
      const block = zoom.closest('.m-mermaid-block');
      if (block && block.dataset.mMermaidState === 'rendered') {
        e.stopPropagation();
        openMobileMermaidModal(block);
      }
    }
  });

  // Mobile Prompt Outline / Quick Jump Modal
  function buildMobileOutlineEntries() {
    const conv = state.activeConv;
    const msgs = Array.isArray(conv?.messages) ? conv.messages : [];
    const baseStart = Math.max(0, state.convStartIndex || 0);
    const localVisibleStart = baseStart + Math.max(0, msgs.length - (state.feedLimit || 30));
    const byMsgIdx = new Map();

    if (Array.isArray(state.convOutline) && state.convOutline.length > 0) {
      for (const it of state.convOutline) {
        if (!it || !Number.isInteger(it.msgIdx)) continue;
        byMsgIdx.set(it.msgIdx, {
          msgIdx: it.msgIdx,
          turnNum: it.turnNum || 0,
          preview: String(it.preview || '（空消息）'),
          timestamp: it.timestamp || 0,
          folded: it.msgIdx < localVisibleStart
        });
      }
    }
    // Also merge any newly sent local user messages not yet in server outline
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (!m || m.role !== 'user') continue;
      const gIdx = baseStart + i;
      if (byMsgIdx.has(gIdx)) {
        byMsgIdx.get(gIdx).folded = gIdx < localVisibleStart;
        continue;
      }
      const rawTxt = String(m.rawText ?? m.displayText ?? m.text ?? '')
        .replace(/^\[编排[^\]]*\]\s*/, '')
        .replace(/\s+/g, ' ')
        .trim();
      const attFallback = Array.isArray(m.attachments) && m.attachments.length > 0
        ? `[附件: ${m.attachments[0].name || m.attachments.length + ' 项'}]`
        : '（空消息）';
      const preview = rawTxt || attFallback;
      byMsgIdx.set(gIdx, {
        msgIdx: gIdx,
        turnNum: 0,
        preview: preview.length > 68 ? `${preview.slice(0, 68)}…` : preview,
        timestamp: m.timestamp || 0,
        folded: gIdx < localVisibleStart
      });
    }

    const sorted = Array.from(byMsgIdx.values()).sort((a, b) => a.msgIdx - b.msgIdx);
    for (let i = 0; i < sorted.length; i++) {
      sorted[i].turnNum = i + 1;
    }
    return sorted;
  }

  function renderOutlineModalList(query = '') {
    const listEl = $('m-outline-list');
    const subEl = $('m-outline-sub');
    const quickBar = $('m-outline-quick-bar');
    if (!listEl) return;
    const entries = buildMobileOutlineEntries();
    const q = String(query || '').trim().toLowerCase();
    const filtered = q
      ? entries.filter((it) => it.preview.toLowerCase().includes(q) || `#${it.turnNum}`.includes(q))
      : entries;

    if (subEl) {
      subEl.textContent = q
        ? `匹配 ${filtered.length} / 共 ${entries.length} 轮提问`
        : entries.length > 0
        ? `共 ${entries.length} 轮提问 · 点击快速跳转`
        : '当前对话暂无历史提问';
    }
    if (quickBar) quickBar.style.display = entries.length >= 3 ? 'flex' : 'none';

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="m-outline-empty">${entries.length === 0 ? '当前对话暂无历史提问' : '未找到匹配的提问'}</div>`;
      return;
    }
    listEl.innerHTML = filtered
      .map(
        (it) => `<button type="button" class="m-outline-item${it.folded ? ' is-folded' : ''}" data-m-outline-idx="${it.msgIdx}">
          <span class="m-outline-num">#${it.turnNum}</span>
          <span class="m-outline-text">${esc(it.preview)}</span>
          <span class="m-outline-meta">
            ${it.folded ? '<span class="m-outline-folded">历史</span>' : ''}
            ${it.timestamp ? `<span>${esc(fmtClock(it.timestamp))}</span>` : ''}
          </span>
        </button>`
      )
      .join('');
  }

  function openOutlineModal() {
    const modal = $('m-outline-modal');
    if (!modal) return;
    const search = $('m-outline-search');
    if (search) search.value = '';
    renderOutlineModalList('');
    modal.style.display = 'flex';
    const listEl = $('m-outline-list');
    if (listEl) listEl.scrollTop = listEl.scrollHeight;
  }

  function closeOutlineModal() {
    const modal = $('m-outline-modal');
    if (modal) modal.style.display = 'none';
  }

  async function jumpToMobileOutlineMsgIdx(targetGlobalIdx) {
    const conv = state.activeConv;
    if (!conv || !conv.id) return;
    const gIdx = Number(targetGlobalIdx);
    if (!Number.isInteger(gIdx) || gIdx < 0) return;

    closeOutlineModal();

    // If the target message is still folded on the server, page backwards until it's loaded locally
    if (gIdx < (state.convStartIndex || 0) && !state.offlineMode) {
      const targetConvId = conv.id;
      showToast('正在加载更早对话…');
      try {
        while (state.activeConv?.id === targetConvId && gIdx < (state.convStartIndex || 0)) {
          const curStart = state.convStartIndex || 0;
          const need = Math.min(200, Math.max(30, curStart - gIdx + 4));
          const res = await apiFetch(`/api/conversations/${encodeURIComponent(targetConvId)}?limit=${need}&before=${curStart}`);
          if (state.activeConv?.id !== targetConvId || !Array.isArray(res?.conversation?.messages)) break;
          const older = res.conversation.messages;
          if (older.length === 0) break;
          const existingIds = new Set((state.activeConv.messages || []).map((m) => m?.id).filter(Boolean));
          const uniqueOlder = older.filter((m) => !m?.id || !existingIds.has(m.id));
          state.activeConv.messages = [...uniqueOlder, ...(state.activeConv.messages || [])];
          state.convStartIndex = Number(res.pagination?.startIndex) || 0;
          state.convTotalMessages = Number(res.pagination?.totalMessages) || state.activeConv.messages.length;
          state.feedLimit = state.activeConv.messages.length;
          if (state.convStartIndex >= curStart) break;
        }
        renderFeed(false);
      } catch (err) {
        showToast(`加载历史消息失败：${err.message}`, true);
        return;
      }
    }

    const localIdx = gIdx - (state.convStartIndex || 0);
    const msgs = state.activeConv?.messages || [];
    if (localIdx < 0 || localIdx >= msgs.length) return;
    const localStart = Math.max(0, msgs.length - (state.feedLimit || 30));
    if (localIdx < localStart) {
      state.feedLimit = msgs.length - localIdx;
      renderFeed(false);
    }

    const row = $('m-feed-inner')?.querySelector(`.msg-row[data-msg-idx="${localIdx}"]`);
    if (row) {
      row.scrollIntoView({ behavior: 'smooth', block: 'start' });
      row.classList.remove('m-msg-jump-flash');
      void row.offsetWidth;
      row.classList.add('m-msg-jump-flash');
      setTimeout(() => row.classList.remove('m-msg-jump-flash'), 1500);
    }
  }

  function openInChatFind() {
    $('m-find-bar').style.display = 'flex';
    const inp = $('m-find-input');
    inp.focus();
    inp.select();
  }

  function closeInChatFind() {
    $('m-find-bar').style.display = 'none';
    $('m-find-input').value = '';
    clearInChatFind();
  }

  function bindTouchGestures() {
    let sx = 0;
    let sy = 0;
    let trackingEdge = false;
    let trackingDrawer = false;
    let trackingSideChat = false;
    let trackingSheet = false;

    document.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      sx = t.clientX;
      sy = t.clientY;
      const drawerOpen = $('m-drawer').classList.contains('open');
      const sideChatOpen = Boolean($('m-sidechat-drawer')?.classList.contains('open'));
      const sheetOpen = $('m-sheet').classList.contains('open');
      const modalOpen =
        $('m-preview-modal')?.style.display === 'flex' ||
        $('m-confirm-modal')?.style.display === 'flex' ||
        $('m-lightbox')?.style.display === 'flex' ||
        $('m-fleet-modal')?.style.display === 'flex' ||
        $('m-model-modal')?.style.display === 'flex' ||
        $('m-accounts-modal')?.style.display === 'flex' ||
        $('m-templates-modal')?.style.display === 'flex';
      const inHorizScroll = Boolean(e.target.closest('pre, .md-table-wrap, .m-quick-chips, .m-attach-strip'));
      // Avoid Android 10+ system back gesture zone (sx < 18) and horizontal code/table scrollers
      trackingEdge = !drawerOpen && !sideChatOpen && !sheetOpen && !modalOpen && !inHorizScroll && $('view-chat').style.display !== 'none' && sx >= 18 && sx <= 52;
      trackingDrawer = drawerOpen;
      trackingSideChat = sideChatOpen && !inHorizScroll;
      trackingSheet = sheetOpen && Boolean(e.target.closest('.sheet-handle-bar, .sheet-tabs'));
    }, { passive: true });

    document.addEventListener('touchend', (e) => {
      if (!trackingEdge && !trackingDrawer && !trackingSideChat && !trackingSheet) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - sx;
      const dy = t.clientY - sy;
      if (trackingEdge && dx > 64 && Math.abs(dy) < 44 && dx > Math.abs(dy) * 1.5) {
        openDrawer();
      } else if (trackingDrawer && dx < -64 && Math.abs(dy) < 44) {
        closeDrawer();
      } else if (trackingSideChat && dx > 64 && Math.abs(dy) < 44) {
        closeSideChatDrawer();
      } else if (trackingSheet && dy > 56 && Math.abs(dx) < 60) {
        closeSheet();
      }
      trackingEdge = false;
      trackingDrawer = false;
      trackingSideChat = false;
      trackingSheet = false;
    }, { passive: true });
  }

  window.onAndroidBack = function () {
    if ($('m-lightbox')?.style.display === 'flex') {
      closeMobileLightbox();
      return 'handled';
    }
    if (document.getElementById('m-mermaid-modal')?.style.display === 'flex') {
      closeMobileMermaidModal();
      return 'handled';
    }
    if ($('m-outline-modal')?.style.display === 'flex') {
      closeOutlineModal();
      return 'handled';
    }
    if ($('m-templates-modal')?.style.display === 'flex') {
      closeTemplatesModal();
      return 'handled';
    }
    if ($('m-confirm-modal').style.display === 'flex') {
      closeConfirm(false);
      return 'handled';
    }
    if ($('m-find-bar').style.display === 'flex') {
      closeInChatFind();
      return 'handled';
    }
    if ($('m-model-modal').style.display === 'flex') {
      closeModelPicker();
      return 'handled';
    }
    if ($('m-accounts-modal')?.style.display === 'flex') {
      closeMobileAccountsModal();
      return 'handled';
    }
    if ($('m-fleet-modal').style.display === 'flex') {
      closeFleetModal();
      return 'handled';
    }
    if ($('m-preview-modal').style.display === 'flex') {
      $('m-preview-modal').style.display = 'none';
      return 'handled';
    }
    if ($('m-sidechat-drawer')?.classList.contains('open')) {
      closeSideChatDrawer();
      return 'handled';
    }
    if ($('m-sheet').classList.contains('open')) {
      closeSheet();
      return 'handled';
    }
    if ($('m-drawer').classList.contains('open')) {
      closeDrawer();
      return 'handled';
    }
    return 'exit';
  };

  // =========================================================================
  // Event Binding & Boot
  // =========================================================================
  function bindEvents() {
    const SpeechRecCtor = window.SpeechRecognition || window.webkitSpeechRecognition || null;
    if (Native || SpeechRecCtor) {
      $('btn-m-voice').style.display = 'inline-flex';
    }

    // Startup splash escape buttons (never trapped waiting if PC is offline)
    if ($('btn-boot-switch')) {
      $('btn-boot-switch').onclick = () => {
        cancelPendingBoot();
        showConnectView(false, state.host ? 'reconnect' : 'add');
      };
    }
    if ($('btn-boot-fleet')) {
      $('btn-boot-fleet').onclick = () => {
        cancelPendingBoot();
        showConnectView(false, state.host ? 'reconnect' : 'add');
        openFleetModal();
      };
    }
    if ($('btn-boot-offline')) {
      $('btn-boot-offline').onclick = () => enterOfflineReadOnlyMode(state.host);
    }
    if ($('btn-connect-offline')) {
      $('btn-connect-offline').onclick = () => enterOfflineReadOnlyMode(state.host);
    }
    if ($('btn-m-offline-retry')) {
      $('btn-m-offline-retry').onclick = async () => {
        if (!state.host?.url) return;
        showToast('正在尝试重新连接电脑…');
        try {
          await bootstrapAndEnter(state.host, false, '', state.activeConv?.id || '', { isBoot: true, timeoutMs: 4500 });
          showToast(`✅ 已恢复连接「${state.host.label || state.hostname}」`);
        } catch (err) {
          showToast(`电脑仍处于离线状态：${err.message}`, true);
        }
      };
    }

    // Connect screen events
    $('btn-c-scan-qr').onclick = () => triggerQrScan('pair');
    $('btn-c-scan-fallback').onclick = () => triggerQrScan('fallback');
    $('btn-d-scan-host').onclick = () => {
      setHostSwitcherOpen(false);
      closeDrawer();
      triggerQrScan('quick-add');
    };
    $('m-qr-file-input').onchange = async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file || !('BarcodeDetector' in window)) return;
      try {
        const bmp = await createImageBitmap(file);
        const det = new window.BarcodeDetector({ formats: ['qr_code'] });
        const codes = await det.detect(bmp);
        if (codes && codes.length > 0 && codes[0].rawValue) {
          handleScannedQrResult(codes[0].rawValue, state.pendingQrPurpose || 'pair');
        } else {
          showToast('未在图片中识别到二维码', true);
        }
      } catch (err) {
        showToast(`识别二维码失败：${err.message}`, true);
      }
    };

    $('btn-parse-link').onclick = () => {
      const parsed = parsePairingInput($('c-paste-link').value);
      if (!parsed) {
        showToast('未能识别该链接，请粘贴完整配对链接', true);
        return;
      }
      $('c-url').value = parsed.url;
      if (parsed.token) $('c-token').value = parsed.token;
      showToast('已自动解析地址与配对码');
    };
    $('c-paste-link').addEventListener('input', (e) => {
      const parsed = parsePairingInput(e.target.value);
      if (parsed && parsed.token) {
        $('c-url').value = parsed.url;
        $('c-token').value = parsed.token;
      }
    });

    $('c-color-picker').onclick = (e) => {
      const dot = e.target.closest('[data-host-color]');
      if (dot) setFormColor(dot.dataset.hostColor);
    };

    $('btn-connect').onclick = async () => {
      const btn = $('btn-connect');
      const errEl = $('c-error');
      errEl.style.display = 'none';
      btn.disabled = true;
      btn.textContent = '正在连接电脑…';
      try {
        await bootstrapAndEnter(
          {
            id: state.editingHostId || undefined,
            url: $('c-url').value,
            fallbackUrl: $('c-fallback-url').value,
            token: $('c-token').value,
            label: $('c-label').value,
            color: state.selectedFormColor
          },
          true,
          state.editingHostId
        );
        state.editingHostId = '';
        showToast(`已连接到「${state.host?.label || state.hostname}」`);
      } catch (err) {
        errEl.textContent = `连接失败：${err.message}。请确认地址正确、电脑端服务已开启且网络可达。`;
        errEl.style.display = 'block';
      } finally {
        btn.disabled = false;
        btn.textContent = state.editingHostId ? '保存并连接' : '连接电脑';
      }
    };

    $('btn-back-chat').onclick = () => showChatView();
    $('btn-c-probe-hosts').onclick = () => probeAllSavedHosts();
    $('btn-c-import-fleet').onclick = () => importFleetConfigInteractive();
    $('btn-c-clear-form').onclick = () => showConnectView(Boolean(state.host), 'add');

    $('saved-hosts-list').onclick = async (e) => {
      const del = e.target.closest('[data-del-host]');
      if (del) {
        e.stopPropagation();
        await removeHostByIndex(Number(del.dataset.delHost));
        return;
      }
      const edit = e.target.closest('[data-edit-host]');
      if (edit) {
        e.stopPropagation();
        const h = state.hosts[Number(edit.dataset.editHost)];
        if (h) showConnectView(Boolean(state.host), 'edit', h);
        return;
      }
      const card = e.target.closest('[data-connect-host]');
      if (card) {
        const h = state.hosts[Number(card.dataset.connectHost)];
        if (h) {
          try {
            await switchToHost(h);
          } catch (err) {
            $('c-error').textContent = `连接「${h.label}」失败：${err.message}`;
            $('c-error').style.display = 'block';
          }
        }
      }
    };

    // Header & Drawer & Multi-PC Switcher & Sheet
    $('btn-open-drawer').onclick = openDrawer;
    $('m-drawer-backdrop').onclick = closeDrawer;
    $('d-head-host-toggle').onclick = (e) => {
      if (e.target.closest('#btn-switch-host')) return;
      setHostSwitcherOpen(!state.hostSwitcherOpen);
    };
    $('btn-switch-host').onclick = (e) => {
      e.stopPropagation();
      setHostSwitcherOpen(!state.hostSwitcherOpen);
    };
    $('btn-d-fleet').onclick = openFleetModal;
    $('btn-m-close-fleet').onclick = closeFleetModal;
    $('btn-m-fleet-refresh').onclick = () => probeAllSavedHosts();
    $('m-fleet-body').onclick = async (e) => {
      if (e.target.id === 'btn-fl-scan') {
        triggerQrScan('quick-add');
        return;
      }
      if (e.target.id === 'btn-fl-add') {
        closeFleetModal();
        showConnectView(Boolean(state.host), 'add');
        return;
      }
      if (e.target.id === 'btn-fl-broadcast') {
        state.fleetBroadcastOpen = !state.fleetBroadcastOpen;
        renderFleetDashboard();
        return;
      }
      if (e.target.id === 'btn-fl-bc-close') {
        state.fleetBroadcastOpen = false;
        renderFleetDashboard();
        return;
      }
      if (e.target.id === 'btn-fl-export') {
        exportFleetConfig();
        return;
      }
      if (e.target.id === 'btn-fl-import') {
        importFleetConfigInteractive();
        return;
      }
      const bcQuick = e.target.closest('[data-bc-quick]');
      if (bcQuick) {
        const ta = $('fl-bc-input');
        if (ta) {
          ta.value = bcQuick.dataset.bcQuick;
          ta.focus();
        }
        return;
      }
      if (e.target.id === 'btn-fl-bc-send') {
        const promptText = $('fl-bc-input')?.value || '';
        const checked = Array.from($('m-fleet-body').querySelectorAll('input[data-bc-host]:checked')).map(
          (el) => el.dataset.bcHost
        );
        runFleetBroadcast(promptText, checked);
        return;
      }
      const jump = e.target.closest('[data-fl-jump-host]');
      if (jump) {
        const h = state.hosts[Number(jump.dataset.flJumpHost)];
        const cid = jump.dataset.flJumpConv;
        if (h) {
          closeFleetModal();
          try {
            if (state.host && state.host.id === h.id) {
              await openConversation(cid);
            } else {
              await bootstrapAndEnter(h, true, h.id, cid);
              showToast(`已切换至「${h.label}」`);
            }
          } catch (err) {
            showToast(`切换失败：${err.message}`, true);
          }
        }
        return;
      }
      const enter = e.target.closest('[data-fl-enter]');
      if (enter) {
        const h = state.hosts[Number(enter.dataset.flEnter)];
        if (h) {
          closeFleetModal();
          switchToHost(h).catch(() => {});
        }
        return;
      }
      const edit = e.target.closest('[data-fl-edit]');
      if (edit) {
        const h = state.hosts[Number(edit.dataset.flEdit)];
        if (h) {
          closeFleetModal();
          showConnectView(Boolean(state.host), 'edit', h);
        }
      }
    };
    $('btn-d-probe-hosts').onclick = () => probeAllSavedHosts();
    $('btn-d-add-host').onclick = () => {
      setHostSwitcherOpen(false);
      closeDrawer();
      showConnectView(Boolean(state.host), 'add');
    };
    $('d-host-sw-list').onclick = async (e) => {
      const editBtn = e.target.closest('[data-sw-edit-host]');
      if (editBtn) {
        e.stopPropagation();
        const h = state.hosts[Number(editBtn.dataset.swEditHost)];
        if (h) {
          setHostSwitcherOpen(false);
          closeDrawer();
          showConnectView(Boolean(state.host), 'edit', h);
        }
        return;
      }
      const delBtn = e.target.closest('[data-sw-del-host]');
      if (delBtn) {
        e.stopPropagation();
        await removeHostByIndex(Number(delBtn.dataset.swDelHost));
        return;
      }
      const item = e.target.closest('[data-sw-host]');
      if (item) {
        const h = state.hosts[Number(item.dataset.swHost)];
        if (h) switchToHost(h).catch(() => {});
      }
    };
    $('btn-m-new-chat').onclick = () => createNewChat(false, { interactive: true });
    $('btn-d-new-chat').onclick = () => createNewChat(true, { interactive: true });
    $('btn-header-sheet').onclick = (e) => {
      if (e.target.closest('#m-host-pill') && state.hosts.length > 1) {
        openDrawer();
        setHostSwitcherOpen(true);
        return;
      }
      if (e.target.closest('#m-header-meta')) {
        openModelPicker();
        return;
      }
      openSheet('control');
    };
    $('btn-m-close-model').onclick = closeModelPicker;
    $('btn-m-model-refresh').onclick = async () => {
      showToast('正在刷新模型列表…');
      await refreshBootstrapMeta(true);
      renderModelPickerList();
      showToast(`已加载 ${state.models.length || FALLBACK_MODELS.length} 个模型`);
    };
    $('m-model-search').addEventListener('input', (e) => {
      state.modelSearch = e.target.value;
      renderModelPickerList();
    });
    $('m-model-list').onclick = async (e) => {
      const favBaseBtn = e.target.closest('[data-fav-base]');
      if (favBaseBtn) {
        e.stopPropagation();
        toggleFavoriteMainModel(favBaseBtn.dataset.favBase);
        return;
      }
      const expandRow = e.target.closest('[data-expand-model-base]');
      if (expandRow) {
        const baseKey = expandRow.dataset.expandModelBase || '';
        state.modelPickerExpandedBase = state.modelPickerExpandedBase === baseKey ? '' : baseKey;
        renderModelPickerList();
        return;
      }
      const row = e.target.closest('[data-pick-model]');
      if (row) {
        const picked = row.dataset.pickModel ?? '';
        const mode = state.modelPickerMode;
        closeModelPicker();
        if (mode === 'worker') {
          await setMobileOrchestrationWorkerModel(picked);
        } else {
          await selectActiveModel(picked);
        }
      }
    };
    $('btn-open-sheet').onclick = () => openSheet();
    $('btn-m-ctx').onclick = () => openSheet('status');
    if ($('btn-m-outline')) $('btn-m-outline').onclick = () => openOutlineModal();
    if ($('btn-m-close-outline')) $('btn-m-close-outline').onclick = () => closeOutlineModal();
    if ($('m-outline-search')) {
      $('m-outline-search').oninput = (e) => renderOutlineModalList(e.target.value);
    }
    if ($('btn-m-outline-top')) {
      $('btn-m-outline-top').onclick = () => {
        const entries = buildMobileOutlineEntries();
        if (entries.length > 0) jumpToMobileOutlineMsgIdx(entries[0].msgIdx);
      };
    }
    if ($('btn-m-outline-bottom')) {
      $('btn-m-outline-bottom').onclick = () => {
        const entries = buildMobileOutlineEntries();
        if (entries.length > 0) jumpToMobileOutlineMsgIdx(entries[entries.length - 1].msgIdx);
      };
    }
    if ($('m-outline-list')) {
      $('m-outline-list').addEventListener('click', (e) => {
        const item = e.target.closest('[data-m-outline-idx]');
        if (item) {
          jumpToMobileOutlineMsgIdx(Number(item.dataset.mOutlineIdx));
        }
      });
    }
    $('m-sheet-backdrop').onclick = closeSheet;
    $('btn-m-reconnect').onclick = () => {
      showToast('正在探测最佳链路重连…');
      healConnectionOnForeground(true);
    };
    $('btn-m-close-preview').onclick = () => ($('m-preview-modal').style.display = 'none');
    $('btn-m-preview-copy').onclick = () => {
      if (state.previewCopyText) copyText(state.previewCopyText);
    };
    $('m-preview-body').addEventListener('click', (e) => {
      if (e.target.id === 'btn-m-clear-crash' && Native && typeof Native.clearCrashLog === 'function') {
        try { Native.clearCrashLog(); } catch {}
        showToast('已清空崩溃日志');
        openDiagnosticLogModal();
        return;
      }
      if (state._fpChunkState) {
        const st = state._fpChunkState;
        if (e.target.closest('[data-fp-prev]')) {
          st.startIdx = Math.max(0, st.startIdx - 400);
          renderFilePreviewChunk();
          return;
        }
        if (e.target.closest('[data-fp-next]')) {
          st.endIdx = Math.min(st.rawLines.length, st.endIdx + 400);
          renderFilePreviewChunk();
          return;
        }
        if (e.target.closest('[data-fp-all]')) {
          st.startIdx = 0;
          st.endIdx = st.rawLines.length;
          renderFilePreviewChunk();
          return;
        }
      }
      const refBtn = e.target.closest('[data-m-wt-refresh-id]');
      if (refBtn && refBtn.dataset.mWtRefreshId) {
        openWorkerTranscriptModal(
          refBtn.dataset.mWtRefreshId,
          refBtn.dataset.mWtRefreshName || '',
          refBtn.dataset.mWtRefreshRole || 'Worker'
        );
        return;
      }
      const chip = e.target.closest('[data-preview-file]');
      if (chip && chip.dataset.previewFile) {
        e.stopPropagation();
        openFilePreviewModal(chip.dataset.previewFile, chip.dataset.previewLines || '');
      }
    });
    $('btn-m-update-dismiss').onclick = () => {
      if (state.updateMode === 'apk' && state.serverAppVersion?.apkVersionCode) {
        state.updateDismissedKey = `apk:${state.serverAppVersion.apkVersionCode}`;
      }
      hideUpdateBanner();
    };
    $('btn-m-update-go').onclick = () => {
      if (state.updateBusy) return;
      const effUrl = getEffectiveHostUrl();
      if (state.updateMode === 'apk' && Native && effUrl && state.host?.token) {
        const apkUrl = `${effUrl}/download/app.apk?token=${encodeURIComponent(state.host.token)}&v=${Date.now()}`;
        if (typeof Native.downloadAndInstallApk === 'function') {
          state.updateBusy = true;
          $('btn-m-update-go').disabled = true;
          $('btn-m-update-go').textContent = '下载中…';
          Native.downloadAndInstallApk(apkUrl, state.host.token);
        } else if (typeof Native.openExternalUrl === 'function') {
          Native.openExternalUrl(`${effUrl}/download/app.apk?token=${encodeURIComponent(state.host.token)}`);
        }
      } else if (state.updateMode === 'ota-ready' && Native && typeof Native.reloadApp === 'function') {
        Native.reloadApp();
      } else if (state.updateMode === 'ota-fetch' && Native && typeof Native.applyWebOta === 'function' && state.serverAppVersion?.webHash && effUrl) {
        $('btn-m-update-go').disabled = true;
        $('btn-m-update-go').textContent = '更新中…';
        Native.applyWebOta(effUrl, state.host.token, state.serverAppVersion.webHash);
      } else if (state.updateMode === 'browser-reload') {
        window.location.reload();
      }
    };

    let drawerSearchTimer = null;
    let drawerSearchGen = 0;
    $('d-search').oninput = (e) => {
      state.search = e.target.value;
      const q = state.search.trim();
      if (!q || q.length < 2 || state.offlineMode) {
        state.drawerContentHits = [];
        if (drawerSearchTimer) clearTimeout(drawerSearchTimer);
        renderDrawerList(true);
        return;
      }
      renderDrawerList(true);
      if (drawerSearchTimer) clearTimeout(drawerSearchTimer);
      const gen = ++drawerSearchGen;
      drawerSearchTimer = setTimeout(async () => {
        try {
          const r = await apiFetch(`/api/conversations/search?q=${encodeURIComponent(q)}&limit=20`);
          if (gen !== drawerSearchGen) return;
          state.drawerContentHits = Array.isArray(r?.results) ? r.results : [];
          renderDrawerList(false);
        } catch {}
      }, 220);
    };
    $('d-filters').onclick = (e) => {
      if (e.target.closest('#btn-d-batch')) {
        state.batchMode = !state.batchMode;
        if (!state.batchMode) state.batchSelected.clear();
        renderDrawerList();
        return;
      }
      const btn = e.target.closest('.d-filter');
      if (!btn || !btn.dataset.filter) return;
      state.filter = btn.dataset.filter;
      $('d-filters').querySelectorAll('.d-filter[data-filter]').forEach((b) => b.classList.toggle('active', b === btn));
      renderDrawerList(true);
    };
    $('btn-d-batch-all').onclick = () => {
      const ids = Array.from($('d-conv-list').querySelectorAll('.d-conv[data-open-conv]')).map((el) => el.dataset.openConv);
      const allSel = ids.length > 0 && ids.every((id) => state.batchSelected.has(id));
      if (allSel) state.batchSelected.clear();
      else ids.forEach((id) => state.batchSelected.add(id));
      renderDrawerList();
    };
    $('btn-d-batch-cancel').onclick = () => {
      state.batchMode = false;
      state.batchSelected.clear();
      renderDrawerList();
    };
    $('btn-d-batch-del').onclick = async () => {
      const ids = Array.from(state.batchSelected);
      if (ids.length === 0) return;
      const ok = await showConfirm('批量删除对话', `确定要一次性移除选中的 ${ids.length} 条对话记录吗？`, `删除 ${ids.length} 条`);
      if (!ok) return;
      try {
        await apiFetch('/api/conversations/batch-delete', { method: 'POST', body: { ids } });
        state.conversations = (state.conversations || []).filter((c) => !ids.includes(c.id));
        for (const id of ids) {
          delete state.activeRuns[id];
          delete state.queues[id];
          state.unreadIds.delete(id);
        }
        state.batchMode = false;
        state.batchSelected.clear();
        if (state.activeConv && ids.includes(state.activeConv.id)) createNewChat(false);
        renderDrawerList();
        updateRunningIndicators();
        showToast(`已批量删除 ${ids.length} 条对话`);
      } catch (err) {
        showToast(`批量删除失败：${err.message}`, true);
      }
    };
    $('d-conv-list').onclick = (e) => {
      if (state.batchMode) {
        const row = e.target.closest('[data-open-conv]');
        if (row) {
          const cid = row.dataset.openConv;
          if (state.batchSelected.has(cid)) state.batchSelected.delete(cid);
          else state.batchSelected.add(cid);
          renderDrawerList();
        }
        return;
      }
      const pinBtn = e.target.closest('[data-pin-conv]');
      if (pinBtn) {
        e.stopPropagation();
        togglePinConversation(pinBtn.dataset.pinConv, pinBtn.dataset.pinned === '1');
        return;
      }
      const renBtn = e.target.closest('[data-rename-conv]');
      if (renBtn) {
        e.stopPropagation();
        renameConversationById(renBtn.dataset.renameConv, renBtn.dataset.renameTitle);
        return;
      }
      const delBtn = e.target.closest('[data-del-conv]');
      if (delBtn) {
        e.stopPropagation();
        deleteConversationById(delBtn.dataset.delConv, delBtn.dataset.delTitle);
        return;
      }
      const row = e.target.closest('[data-open-conv]');
      if (row) {
        const findQ = row.dataset.findQ || '';
        openConversation(row.dataset.openConv).then(() => {
          if (findQ) {
            openInChatFind();
            $('m-find-input').value = findQ;
            runInChatFind(findQ);
          }
        });
      }
    };
    $('btn-m-confirm-cancel').onclick = () => closeConfirm(false);
    $('btn-m-confirm-ok').onclick = () => closeConfirm(true);
    $('m-confirm-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        closeConfirm(true);
      }
    });
    $('m-confirm-modal').onclick = (e) => {
      if (e.target === $('m-confirm-modal')) closeConfirm(false);
    };
    $('d-account-box')?.addEventListener('click', () => openMobileAccountsModal());
    $('btn-d-switch-account')?.addEventListener('click', (e) => {
      e.stopPropagation();
      openMobileAccountsModal();
    });
    $('btn-m-close-acc')?.addEventListener('click', closeMobileAccountsModal);
    $('btn-m-acc-refresh')?.addEventListener('click', () => refreshMobileAccounts(false));
    $('m-acc-body')?.addEventListener('input', (e) => {
      if (e.target.id === 'm-acc-rt-input') {
        state.mobileAccRtDraftInput = e.target.value;
      } else if (e.target.id === 'm-acc-rt-label') {
        state.mobileAccRtDraftLabel = e.target.value;
      }
    });
    $('m-acc-body')?.addEventListener('click', async (e) => {
      const sortBtn = e.target.closest('[data-m-acc-sort]');
      if (sortBtn) {
        state.accountsSort = sortBtn.dataset.mAccSort || 'default';
        renderMobileAccountsModal();
        return;
      }
      if (e.target.closest('[data-m-acc-cancel-refresh]')) {
        await cancelRefreshAllMobileAccountQuotas();
        return;
      }
      if (e.target.closest('[data-m-acc-refresh-all]')) {
        await refreshAllMobileAccountQuotas(false);
        return;
      }
      const refreshOneBtn = e.target.closest('[data-m-acc-refresh-one]');
      if (refreshOneBtn) {
        await refreshSingleMobileAccountQuota(refreshOneBtn.dataset.mAccRefreshOne, false);
        return;
      }
      const swBtn = e.target.closest('[data-m-acc-switch]');
      if (swBtn) {
        await switchMobileAccount(swBtn.dataset.mAccSwitch);
        return;
      }
      if (e.target.closest('[data-m-acc-import]')) {
        await importCurrentMobileAccount();
        return;
      }
      const toggleRt = e.target.closest('[data-m-acc-toggle-rt]');
      if (toggleRt) {
        state.mobileAccRtOpen = toggleRt.dataset.mAccToggleRt === '1';
        renderMobileAccountsModal();
        return;
      }
      if (e.target.closest('#btn-m-acc-rt-submit')) {
        await submitMobileRtLogin(false, true);
      }
    });
    $('btn-d-refresh-quota').onclick = () => refreshQuota();
    $('btn-d-theme').onclick = () => applyTheme(state.theme === 'dark' ? 'light' : 'dark');

    // Sheet tabs & actions
    $('m-sheet-tabs').onclick = (e) => {
      const t = e.target.closest('.sheet-tab');
      if (!t) return;
      state.sheetTab = t.dataset.tab;
      $('m-sheet-tabs').querySelectorAll('.sheet-tab').forEach((b) => {
        const act = b === t;
        b.classList.toggle('active', act);
        b.setAttribute('aria-selected', act ? 'true' : 'false');
      });
      renderSheetContent();
    };

    $('m-sheet-body').addEventListener('change', async (e) => {
      if (e.target.id === 's-orch-worker-model' || e.target.id === 's-ctrl-orch-worker-model') {
        await setMobileOrchestrationWorkerModel(e.target.value);
      } else if (e.target.id === 's-model') {
        await selectActiveModel(e.target.value);
      } else if (e.target.id === 's-mode') {
        state.settings.mode = e.target.value;
        await apiFetch('/api/settings', { method: 'POST', body: { mode: e.target.value } }).catch(() => {});
      } else if (e.target.id === 's-effort') {
        state.settings.effort = e.target.value;
        await apiFetch('/api/settings', { method: 'POST', body: { effort: e.target.value } }).catch(() => {});
      } else if (e.target.id === 's-skip-perm') {
        state.settings.skipPermissions = e.target.checked;
        await apiFetch('/api/settings', { method: 'POST', body: { skipPermissions: e.target.checked } }).catch(() => {});
      } else if (e.target.id === 's-sandbox') {
        state.settings.sandbox = e.target.checked;
        await apiFetch('/api/settings', { method: 'POST', body: { sandbox: e.target.checked } }).catch(() => {});
      } else if (e.target.id === 's-show-tools') {
        state.settings.showToolSteps = e.target.checked;
        state.userToggledStacks.clear();
        renderFeed(false);
        await apiFetch('/api/settings', { method: 'POST', body: { showToolSteps: e.target.checked } }).catch(() => {});
        showToast(e.target.checked ? '已改为默认展开工具步骤' : '已改为默认折叠隐藏工具步骤');
      } else if (e.target.id === 's-app-lock') {
        if (Native && typeof Native.setAppLockEnabled === 'function') {
          const want = e.target.checked;
          if (want && typeof Native.isDeviceSecure === 'function' && !Native.isDeviceSecure()) {
            e.target.checked = false;
            showToast('请先在手机系统设置中开启指纹或锁屏密码', true);
            return;
          }
          Native.setAppLockEnabled(want);
          showToast(want ? '已开启指纹 / 锁屏密码应用锁' : '已关闭应用锁');
        }
      } else if (e.target.id === 's-keepalive') {
        state.keepAlive = e.target.checked;
        prefSet(STORAGE_KEEPALIVE_KEY, state.keepAlive ? '1' : '0');
        if (Native && typeof Native.setKeepAlive === 'function') Native.setKeepAlive(state.keepAlive);
        showToast(state.keepAlive ? '已开启后台保活与锁屏通知' : '已关闭后台保活');
      } else if (e.target.id === 's-notify') {
        state.notifyEnabled = e.target.checked;
        prefSet(STORAGE_NOTIFY_KEY, state.notifyEnabled ? '1' : '0');
        syncNativeBackgroundConfig();
        if (state.notifyEnabled) {
          if (Native && typeof Native.hasNotificationPermission === 'function' && !Native.hasNotificationPermission()) {
            if (typeof Native.requestNotificationPermission === 'function') Native.requestNotificationPermission();
          } else if (!Native && 'Notification' in window && Notification.permission === 'default') {
            Notification.requestPermission().catch(() => {});
          }
        }
        showToast(state.notifyEnabled ? '已开启对话完成通知' : '已关闭对话完成通知');
      } else if (e.target.id === 's-notify-fg') {
        state.notifyInForeground = e.target.checked;
        prefSet(STORAGE_NOTIFY_FG_KEY, state.notifyInForeground ? '1' : '0');
        syncNativeBackgroundConfig();
        showToast(state.notifyInForeground ? '前台也将弹出顶部完成通知' : '已改为仅后台/切换对话时通知');
      } else if (e.target.id === 's-autoupdate') {
        state.autoUpdate = e.target.checked;
        prefSet(STORAGE_AUTO_UPDATE_KEY, state.autoUpdate ? '1' : '0');
        showToast(state.autoUpdate ? '已开启界面自动热更新' : '已关闭自动热更新');
      }
    });

    $('m-sheet-body').addEventListener('keydown', (e) => {
      if (e.target.id === 's-shell-cmd' && e.key === 'Enter') {
        e.preventDefault();
        runQuickShellCommand(e.target.value);
      } else if (e.target.id === 's-orch-steer-input' && e.key === 'Enter') {
        e.preventDefault();
        const val = e.target.value.trim();
        if (val) {
          e.target.value = '';
          closeSheet();
          sendPrompt(val);
        }
      }
    });

    $('m-sheet-body').addEventListener('click', async (e) => {
      if (e.target.id === 'btn-s-orch-refresh') {
        showToast('正在刷新编排状态…');
        await fetchOrchestrationState(false);
        return;
      }
      if (e.target.id === 'btn-s-orch-enable') {
        setMobileOrchestrationMode(true);
        closeSheet();
        $('m-prompt-input').focus();
        showToast('编排模式已开启并同步电脑端：发送任务将自动启动 /swarm');
        return;
      }
      if (e.target.closest('#btn-s-ctrl-orch-toggle')) {
        const nextVal = !state.orchestrationMode;
        setMobileOrchestrationMode(nextVal);
        showToast(nextVal ? '已开启编排模式（发送将触发多 Agent 协作）' : '已关闭编排模式');
        return;
      }
      if (e.target.closest('#btn-s-ctrl-open-orch')) {
        openSheet('orch');
        return;
      }
      if (e.target.id === 'btn-s-orch-model') {
        await pickMobileOrchestratorModel();
        return;
      }
      if (e.target.id === 'btn-s-orch-preset-nh' || e.target.closest('#btn-s-ctrl-orch-preset')) {
        await applyMobileNeonHydrogenPreset();
        return;
      }
      const pickMainBtn = e.target.closest('#btn-s-orch-pick-main');
      if (pickMainBtn) {
        openModelPicker('main');
        return;
      }
      const pickWorkerBtn = e.target.closest('#btn-s-orch-pick-worker');
      if (pickWorkerBtn) {
        openModelPicker('worker');
        return;
      }
      if (e.target.id === 'btn-s-orch-apply-workers') {
        const wm = String(state.settings.orchestrationWorkerModel || '').trim();
        if (wm) {
          closeSheet();
          sendPrompt(`请将当前所有待命中的 Worker 模型切换为 ${wm}（调用 swarm model），后续新派发的 Worker 也请统一使用 ${wm}。`);
        }
        return;
      }
      if (e.target.id === 'btn-s-orch-steer-send') {
        const inp = $('s-orch-steer-input');
        const val = inp ? inp.value.trim() : '';
        if (!val) {
          showToast('请输入要发给编排协调者的指令', true);
          return;
        }
        if (inp) inp.value = '';
        closeSheet();
        sendPrompt(val);
        return;
      }
      const orchTpl = e.target.closest('[data-orch-tpl]');
      if (orchTpl) {
        const val = orchTpl.dataset.orchTpl || '';
        setMobileOrchestrationMode(true);
        closeSheet();
        const inp = $('m-prompt-input');
        inp.value = val;
        autoResizeInput();
        syncComposerTypingState();
        inp.focus();
        showToast('已开启编排模式并填入模板（发送即按双模型配置启动）');
        return;
      }
      const orchMention = e.target.closest('[data-orch-mention]');
      if (orchMention) {
        e.stopPropagation();
        const name = orchMention.dataset.orchMention;
        closeSheet();
        const inp = $('m-prompt-input');
        const prefix = `@${name} `;
        inp.value = inp.value.startsWith(prefix) ? inp.value : `${prefix}${inp.value}`;
        autoResizeInput();
        syncComposerTypingState();
        inp.focus();
        showToast(`已填入 @${name} 指令`);
        return;
      }
      const workerRow = e.target.closest('[data-open-worker]');
      if (workerRow) {
        openWorkerTranscriptModal(
          workerRow.dataset.openWorker,
          workerRow.dataset.workerName || '',
          workerRow.dataset.workerRole || 'Worker'
        );
        return;
      }
      if (e.target.id === 'btn-s-switch-account') {
        openMobileAccountsModal();
        return;
      }
      if (e.target.id === 'btn-s-refresh-models') {
        showToast('正在刷新模型列表…');
        await refreshBootstrapMeta(true);
        showToast(`已加载 ${state.models.length || FALLBACK_MODELS.length} 个可用模型`);
        return;
      }
      if (e.target.id === 'btn-s-files-tree') {
        state.filesMode = 'tree';
        renderSheetContent(true);
        return;
      }
      if (e.target.id === 'btn-s-files-search') {
        state.filesMode = 'search';
        renderSheetContent(true);
        return;
      }
      const treeDirEl = e.target.closest('[data-tree-dir]');
      if (treeDirEl) {
        state.filesMode = 'tree';
        state.filesRelDir = treeDirEl.dataset.treeDir || '';
        renderSheetContent(true);
        return;
      }
      if (e.target.id === 'btn-s-shell-clear-hist') {
        clearShellHistory();
        renderSheetContent(true);
        showToast('已清空终端历史');
        return;
      }
      if (e.target.id === 'btn-s-shell-run') {
        runQuickShellCommand($('s-shell-cmd')?.value || '');
        return;
      }
      const presetBtn = e.target.closest('[data-shell-preset]');
      if (presetBtn) {
        const cmd = presetBtn.dataset.shellPreset || '';
        if ($('s-shell-cmd')) $('s-shell-cmd').value = cmd;
        runQuickShellCommand(cmd);
        return;
      }
      if (e.target.id === 'btn-s-shell-copy' && state.shellResult) {
        const out = [state.shellResult.stdout, state.shellResult.stderr].filter(Boolean).join('\n--- stderr ---\n');
        copyText(out || '（无输出）');
        return;
      }
      if (e.target.id === 'btn-s-shell-ask-ai' && state.shellResult) {
        const r = state.shellResult;
        const snippet = [r.stdout, r.stderr].filter(Boolean).join('\n').slice(0, 3500);
        const prompt = `我在电脑终端执行了 \`${state.shellCmd}\`（退出码 ${r.exitCode}），输出如下，请帮我分析并给出处理建议：\n\`\`\`\n${snippet}\n\`\`\``;
        closeSheet();
        const inp = $('m-prompt-input');
        inp.value = prompt;
        autoResizeInput();
        syncComposerTypingState();
        inp.focus();
        showToast('已将终端输出填入输入框，点发送即可让 AI 分析');
        return;
      }
      const wsChip = e.target.closest('[data-pick-ws]');
      if (wsChip) {
        const dir = wsChip.dataset.pickWs;
        $('s-cwd').value = dir;
        try {
          const res = await apiFetch('/api/settings', { method: 'POST', body: { cwd: dir } });
          state.settings = { ...state.settings, ...res.settings };
          if (state.activeConv) state.activeConv.cwd = res.settings.cwd;
          showToast(`已切换工作区：${shortName(dir)}`);
          renderFeed(false);
        } catch (err) {
          showToast(err.message, true);
        }
        return;
      }
      if (e.target.id === 'btn-s-apply-cwd') {
        const dir = ($('s-cwd')?.value || '').trim();
        if (!dir) return;
        try {
          const res = await apiFetch('/api/settings', { method: 'POST', body: { cwd: dir } });
          state.settings = { ...state.settings, ...res.settings };
          if (state.activeConv) state.activeConv.cwd = res.settings.cwd;
          showToast(`已切换工作区：${shortName(res.settings.cwd)}`);
          renderFeed(false);
        } catch (err) {
          showToast(err.message, true);
        }
        return;
      }
      const diffRow = e.target.closest('[data-view-diff]');
      if (diffRow) {
        openDiffModal(diffRow.dataset.viewDiff);
        return;
      }
      const prevRow = e.target.closest('[data-preview-file]');
      if (prevRow && prevRow.dataset.previewFile) {
        openFilePreviewModal(prevRow.dataset.previewFile);
        return;
      }
      if (e.target.id === 'btn-s-compact' && !e.target.disabled) {
        closeSheet();
        sendPrompt('/compact');
        return;
      }
      if (e.target.id === 'btn-s-notif-perm' && Native && typeof Native.openNotificationSettings === 'function') {
        Native.openNotificationSettings();
        return;
      }
      if (e.target.id === 'btn-s-test-notify') {
        if (Native) {
          if (typeof Native.hasNotificationPermission === 'function' && !Native.hasNotificationPermission()) {
            showToast('系统通知权限未开启，正在跳转系统设置…', true);
            if (typeof Native.openNotificationSettings === 'function') Native.openNotificationSettings();
            return;
          }
          const ok = typeof Native.notifyWithIdForHost === 'function'
            ? Native.notifyWithIdForHost('', 'Antigravity · 通知测试成功', '当电脑端对话完成时，你将在这里收到实时提醒和回复预览！', state.activeConv?.id || '', state.host?.id || '', true)
            : typeof Native.notifyWithId === 'function'
            ? Native.notifyWithId('', 'Antigravity · 通知测试成功', '当电脑端对话完成时，你将在这里收到实时提醒和回复预览！', state.activeConv?.id || '', true)
            : (Native.notify('Antigravity · 通知测试成功', '当电脑端对话完成时，你将收到实时提醒！', state.activeConv?.id || ''), true);
          if (typeof Native.vibrate === 'function') Native.vibrate(40);
          showToast(ok ? '已发送系统测试通知，请看手机状态栏' : '通知发送失败，请检查系统通知设置', !ok);
        } else if ('Notification' in window) {
          const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
          if (perm === 'granted') {
            new Notification('Antigravity · 通知测试成功', { body: '网页版通知已可用！' });
            showToast('已发送浏览器测试通知');
          } else {
            showToast('浏览器通知权限被拒绝', true);
          }
        } else {
          showToast('当前浏览器不支持系统通知，请使用安卓 App', true);
        }
        return;
      }
      if (e.target.id === 'btn-s-check-update') {
        checkForUpdates(true);
        return;
      }
      if (e.target.id === 'btn-s-crash-log') {
        openDiagnosticLogModal();
        return;
      }
      if (e.target.id === 'btn-s-reset-chips') {
        state.settings.mobileQuickChips = [];
        renderQuickChips();
        renderSheetContent(true);
        await apiFetch('/api/settings', { method: 'POST', body: { mobileQuickChips: [] } }).catch(() => {});
        showToast('已恢复默认快捷指令');
        return;
      }
      const delChipBtn = e.target.closest('[data-del-chip]');
      if (delChipBtn) {
        const cur = getActiveQuickChips().slice();
        cur.splice(Number(delChipBtn.dataset.delChip), 1);
        state.settings.mobileQuickChips = cur;
        renderQuickChips();
        renderSheetContent(true);
        await apiFetch('/api/settings', { method: 'POST', body: { mobileQuickChips: cur } }).catch(() => {});
        return;
      }
      if (e.target.id === 'btn-s-add-chip') {
        const lbl = ($('s-new-chip-label')?.value || '').trim();
        const prm = ($('s-new-chip-prompt')?.value || '');
        if (!lbl || !prm.trim()) {
          showToast('请填写按钮名称和指令内容', true);
          return;
        }
        const cur = getActiveQuickChips().slice();
        cur.push({ label: lbl.slice(0, 24), prompt: prm.slice(0, 500) });
        state.settings.mobileQuickChips = cur.slice(0, 16);
        renderQuickChips();
        renderSheetContent(true);
        await apiFetch('/api/settings', { method: 'POST', body: { mobileQuickChips: state.settings.mobileQuickChips } }).catch(() => {});
        showToast(`已添加快捷指令「${lbl}」`);
        return;
      }
      if (e.target.id === 'btn-s-git-pull') {
        const cwd = state.activeConv?.cwd || state.settings.cwd || '';
        const btn = e.target;
        btn.disabled = true;
        btn.textContent = '拉取中…';
        try {
          const r = await apiFetch('/api/git/pull', { method: 'POST', body: { cwd }, timeoutMs: 32000 });
          showToast(r.ok ? `拉取成功：${(r.message || '已是最新').slice(0, 50)}` : (r.error || '拉取失败'), !r.ok);
        } catch (err) {
          showToast(`拉取失败：${err.message}`, true);
        }
        renderSheetContent(true);
        return;
      }
      if (e.target.id === 'btn-s-git-commit') {
        const msg = ($('s-git-commit-msg')?.value || '').trim();
        if (!msg) {
          showToast('请先输入提交说明', true);
          $('s-git-commit-msg')?.focus();
          return;
        }
        const cwd = state.activeConv?.cwd || state.settings.cwd || '';
        const btn = e.target;
        btn.disabled = true;
        btn.textContent = '提交中…';
        try {
          const r = await apiFetch('/api/git/commit', { method: 'POST', body: { cwd, message: msg }, timeoutMs: 20000 });
          showToast(r.ok ? `已提交 ${r.hash || ''}` : (r.error || '提交失败'), !r.ok);
        } catch (err) {
          showToast(`提交失败：${err.message}`, true);
        }
        renderSheetContent(true);
        return;
      }
      if (e.target.id === 'btn-s-git-ai-commit') {
        const btn = e.target;
        if (state.aiCommitRunId) {
          const runToCancel = state.aiCommitRunId;
          btn.disabled = true;
          btn.textContent = '取消中…';
          apiFetch('/api/git/cancel-commit-msg', { method: 'POST', body: { runId: runToCancel }, timeoutMs: 8000 }).catch(() => {});
          return;
        }
        const cwd = state.activeConv?.cwd || state.settings.cwd || '';
        const commitBtn = $('btn-s-git-commit');
        const msgInp = $('s-git-commit-msg');
        const runId = `mgitmsg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        state.aiCommitRunId = runId;
        if (commitBtn) commitBtn.disabled = true;
        btn.textContent = '取消生成（AI 总结 Diff 中…）';
        try {
          const genRes = await apiFetch('/api/git/generate-commit-msg', {
            method: 'POST',
            body: { cwd, model: state.activeConv?.model || state.settings.model || '', runId },
            timeoutMs: 52000
          });
          if (state.aiCommitRunId === runId) state.aiCommitRunId = '';
          if (!genRes?.ok || !genRes.message) {
            showToast(genRes?.error || 'AI 生成提交说明失败', !genRes?.cancelled);
            renderSheetContent(true);
            return;
          }
          const generatedMsg = String(genRes.message).trim();
          if (msgInp) msgInp.value = generatedMsg;
          btn.disabled = true;
          btn.textContent = '提交中…';
          const r = await apiFetch('/api/git/commit', {
            method: 'POST',
            body: { cwd, message: generatedMsg },
            timeoutMs: 20000
          });
          showToast(r.ok ? `已提交 ${r.hash || ''}：${generatedMsg}` : (r.error || '提交失败（已保留说明）'), !r.ok);
        } catch (err) {
          showToast(`AI 提交失败：${err.message}`, true);
        } finally {
          if (state.aiCommitRunId === runId) state.aiCommitRunId = '';
          renderSheetContent(true);
        }
        return;
      }
      const discardBtn = e.target.closest('[data-git-discard]');
      if (discardBtn) {
        e.stopPropagation();
        const rel = discardBtn.dataset.gitDiscard;
        const ok = await showConfirm('放弃文件修改', `确定要还原「${rel}」的未提交修改吗？（未跟踪新文件会被删除，无法撤销）`, '确认还原');
        if (!ok) return;
        const cwd = state.activeConv?.cwd || state.settings.cwd || '';
        try {
          const r = await apiFetch('/api/git/discard', { method: 'POST', body: { cwd, file: rel } });
          showToast(r.ok ? (r.message || `已还原 ${rel}`) : (r.error || '还原失败'), !r.ok);
        } catch (err) {
          showToast(`还原失败：${err.message}`, true);
        }
        renderSheetContent(true);
        return;
      }
      if (e.target.id === 'btn-s-handoff-chat') {
        closeSheet();
        openMobileHandoffModal('create');
        return;
      }
      if (e.target.id === 'btn-s-find-chat') {
        closeSheet();
        openInChatFind();
        return;
      }
      if (e.target.id === 'btn-s-export-md') {
        closeSheet();
        exportActiveConversationMarkdown();
        return;
      }
      if (e.target.id === 'btn-s-delete-conv' && state.activeConv?.id) {
        const id = state.activeConv.id;
        const title = state.activeConv.title;
        closeSheet();
        deleteConversationById(id, title);
      }
    });

    // Feed delegation
    $('m-feed').addEventListener('scroll', () => {
      const away = !isFeedNearBottom() && $('m-feed').scrollHeight - $('m-feed').clientHeight > 160;
      $('btn-m-scroll-bottom').style.display = away ? 'inline-flex' : 'none';
    });
    $('btn-m-scroll-bottom').onclick = scrollFeedToBottom;

    $('m-feed-inner').onclick = (e) => {
      if (e.target.id === 'btn-m-load-older') {
        const feed = $('m-feed');
        const distFromBottom = feed.scrollHeight - feed.scrollTop;
        const conv = state.activeConv;
        const loadedCount = Array.isArray(conv?.messages) ? conv.messages.length : 0;
        const localHidden = Math.max(0, loadedCount - (state.feedLimit || 30));
        if (localHidden > 0) {
          state.feedLimit = (state.feedLimit || 30) + 30;
          renderFeed(false);
          feed.scrollTop = Math.max(0, feed.scrollHeight - distFromBottom);
          return;
        }
        if (state.convStartIndex > 0 && conv?.id && !state.offlineMode && !state.loadingOlderMsgs) {
          const targetConvId = conv.id;
          const beforeIdx = state.convStartIndex;
          state.loadingOlderMsgs = true;
          renderFeed(false);
          apiFetch(`/api/conversations/${encodeURIComponent(targetConvId)}?limit=30&before=${beforeIdx}`)
            .then((res) => {
              if (state.activeConv?.id !== targetConvId) return;
              state.loadingOlderMsgs = false;
              if (!Array.isArray(res?.conversation?.messages)) {
                renderFeed(false);
                return;
              }
              const older = res.conversation.messages;
              if (older.length > 0) {
                const existingIds = new Set((state.activeConv.messages || []).map((m) => m?.id).filter(Boolean));
                const uniqueOlder = older.filter((m) => !m?.id || !existingIds.has(m.id));
                state.activeConv.messages = [...uniqueOlder, ...(state.activeConv.messages || [])];
                state.feedLimit = state.activeConv.messages.length;
              }
              state.convStartIndex = Number(res.pagination?.startIndex) || 0;
              state.convTotalMessages = Number(res.pagination?.totalMessages) || state.activeConv.messages.length;
              renderFeed(false);
              feed.scrollTop = Math.max(0, feed.scrollHeight - distFromBottom);
            })
            .catch((err) => {
              state.loadingOlderMsgs = false;
              renderFeed(false);
              showToast(`加载历史消息失败：${err.message}`, true);
            });
        }
        return;
      }
      const wsPill = e.target.closest('.m-ws-pill');
      if (wsPill) {
        openSheet('control');
        return;
      }
      const lbImg = e.target.closest('.md-inline-img[data-lightbox-src]');
      if (lbImg) {
        e.stopPropagation();
        openMobileLightbox(lbImg.dataset.lightboxSrc, lbImg.dataset.lightboxTitle || lbImg.alt || '图片预览', lbImg.dataset.lightboxPath || '');
        return;
      }
      const fileLink = e.target.closest('[data-preview-file]');
      if (fileLink && fileLink.dataset.previewFile) {
        e.stopPropagation();
        openFilePreviewModal(fileLink.dataset.previewFile, fileLink.dataset.previewLines || '');
        return;
      }
      const csaSteerSend = e.target.closest('[data-csa-steer-send]');
      if (csaSteerSend) {
        e.stopPropagation();
        const wKey = csaSteerSend.dataset.csaSteerSend || '';
        const target = csaSteerSend.dataset.csaTarget || wKey;
        const card = csaSteerSend.closest('.m-csa-card');
        const inp = card ? card.querySelector('.m-csa-steer-input') : null;
        sendInlineWorkerSteer(wKey, target, inp);
        return;
      }
      const csaStop = e.target.closest('[data-csa-stop]');
      if (csaStop) {
        e.stopPropagation();
        stopInlineWorker(csaStop.dataset.csaStop, csaStop.dataset.csaConv || '');
        return;
      }
      const openWorkerBtn = e.target.closest('[data-open-worker]');
      if (openWorkerBtn && openWorkerBtn.dataset.openWorker) {
        e.stopPropagation();
        openWorkerTranscriptModal(
          openWorkerBtn.dataset.openWorker,
          openWorkerBtn.dataset.workerName || '',
          openWorkerBtn.dataset.workerRole || 'Worker'
        );
        return;
      }
      const csaListToggle = e.target.closest('[data-toggle-csa-list]');
      if (csaListToggle) {
        e.stopPropagation();
        state.chatSubagentsCollapsed = !state.chatSubagentsCollapsed;
        renderInChatSubagents(false, true);
        return;
      }
      const csaToggle = e.target.closest('[data-csa-toggle]');
      if (csaToggle) {
        const wKey = csaToggle.dataset.csaToggle || '';
        if (wKey) {
          if (state.expandedInlineWorkers.has(wKey)) state.expandedInlineWorkers.delete(wKey);
          else state.expandedInlineWorkers.add(wKey);
          renderInChatSubagents(false, true);
        }
        return;
      }
      const wrapBtn = e.target.closest('[data-wrap-code]');
      if (wrapBtn) {
        const box = wrapBtn.closest('.md-code');
        if (box) {
          const isWrap = box.classList.toggle('wrap');
          wrapBtn.textContent = isWrap ? '不换行' : '换行';
        }
        return;
      }
      const editHandoffBtn = e.target.closest('[data-m-edit-handoff]');
      if (editHandoffBtn) {
        openMobileHandoffModal('edit-seed');
        return;
      }
      const clearHandoffBtn = e.target.closest('[data-m-clear-handoff]');
      if (clearHandoffBtn) {
        const cur = state.activeConv;
        if (cur && !cur.conversationId) {
          apiFetch(`/api/conversations/${encodeURIComponent(cur.id)}/handoff-seed`, {
            method: 'POST',
            body: { summary: '' }
          })
            .then(async () => {
              delete cur.forkContextSeed;
              delete cur.handoffFrom;
              if (cur.title && /\s*·\s*续$/.test(cur.title)) cur.title = '新对话';
              renderFeed(false);
              await refreshConversationsList().catch(() => {});
              showToast('已移除继承摘要');
            })
            .catch((err) => showToast(`移除失败：${err.message}`, true));
        }
        return;
      }
      const starter = e.target.closest('[data-starter]');
      if (starter) {
        sendPrompt(starter.dataset.starter);
        return;
      }
      const copyCode = e.target.closest('[data-copy-b64]');
      if (copyCode) {
        try {
          const text = base64ToUtf8(copyCode.dataset.copyB64);
          copyText(text);
        } catch {}
        return;
      }
      const copyUser = e.target.closest('[data-copy-user]');
      if (copyUser) {
        const m = state.activeConv?.messages?.[Number(copyUser.dataset.copyUser)];
        if (m) copyText(m.displayText ?? m.text ?? '');
        return;
      }
      const editUser = e.target.closest('[data-edit-user]');
      if (editUser) {
        const m = state.activeConv?.messages?.[Number(editUser.dataset.editUser)];
        if (m) {
          const input = $('m-prompt-input');
          input.value = m.displayText ?? m.text ?? '';
          autoResizeInput();
          syncComposerTypingState();
          input.focus();
          showToast('已载入输入框，可直接修改重发');
        }
        return;
      }
      const sideChatAskBtn = e.target.closest('[data-m-sidechat-ask]');
      if (sideChatAskBtn) {
        openSideChatAskFromMessage(Number(sideChatAskBtn.dataset.mSidechatAsk));
        return;
      }
      const copyMsg = e.target.closest('[data-copy-msg]');
      if (copyMsg) {
        const m = state.activeConv?.messages?.[Number(copyMsg.dataset.copyMsg)];
        if (m) copyText(m.text || '');
        return;
      }
      const regenBtn = e.target.closest('[data-regen-msg]');
      if (regenBtn) {
        const idx = Number(regenBtn.dataset.regenMsg);
        const msgs = state.activeConv?.messages || [];
        for (let j = idx - 1; j >= 0; j--) {
          if (msgs[j].role === 'user') {
            sendPrompt(msgs[j].displayText || msgs[j].text);
            break;
          }
        }
        return;
      }
      const retryBtn = e.target.closest('[data-retry-idx]');
      if (retryBtn) {
        const idx = Number(retryBtn.dataset.retryIdx);
        const msgs = state.activeConv?.messages || [];
        for (let j = idx - 1; j >= 0; j--) {
          if (msgs[j].role === 'user') {
            sendPrompt(msgs[j].displayText || msgs[j].text);
            break;
          }
        }
        return;
      }
      const stepsBtn = e.target.closest('[data-toggle-steps]');
      if (stepsBtn) {
        const card = stepsBtn.closest('.m-task-steps-card');
        if (card) {
          const col = card.classList.toggle('collapsed');
          const key = card.dataset.stepsKey || '';
          if (key) {
            state.userCollapsedSteps.set(key, col);
          }
          const btn = card.querySelector('.m-ts-toggle');
          if (btn) btn.textContent = col ? '展开' : '收起';
        }
        return;
      }
      const stackBtn = e.target.closest('[data-toggle-stack]');
      if (stackBtn) {
        const st = stackBtn.closest('.tool-stack');
        if (st) {
          const col = st.classList.toggle('collapsed');
          if (st.dataset.stackKey) state.userToggledStacks.set(st.dataset.stackKey, !col);
          const cnt = st.querySelectorAll(':scope > .tool-card').length;
          const btn = st.querySelector('.tool-stack-btn');
          const isQuiet = st.classList.contains('is-quiet');
          if (btn) btn.textContent = col ? (isQuiet ? '查看细节' : `展开 ${cnt} 步`) : '收起';
        }
        return;
      }
      const toolHead = e.target.closest('.tool-head');
      if (toolHead) {
        toolHead.parentElement.classList.toggle('open');
        return;
      }
      const thinkHead = e.target.closest('.think-head');
      if (thinkHead) {
        thinkHead.parentElement.classList.toggle('open');
      }
    };

    $('m-feed-inner').addEventListener('input', (e) => {
      if (e.target.classList?.contains('m-csa-steer-input')) {
        const key = e.target.dataset.csaSteerKey || '';
        if (key) state.inlineSteerDrafts[key] = e.target.value;
      }
    });
    $('m-feed-inner').addEventListener('keydown', (e) => {
      if (e.target.classList?.contains('m-csa-steer-input') && e.key === 'Enter') {
        e.preventDefault();
        const key = e.target.dataset.csaSteerKey || '';
        const target = e.target.dataset.csaSteerTarget || key;
        sendInlineWorkerSteer(key, target, e.target);
      } else if (e.key === 'Enter' || e.key === ' ') {
        const tog = e.target.closest('[data-csa-toggle]');
        if (tog && e.target === tog) {
          e.preventDefault();
          tog.click();
        }
      }
    });

    if ($('m-outbox-bar')) {
      $('m-outbox-bar').onclick = (e) => {
        if (e.target.id === 'btn-m-outbox-flush') {
          flushOfflineOutbox();
          return;
        }
        const retryBtn = e.target.closest('[data-outbox-retry]');
        if (retryBtn) {
          if (state.offlineMode) {
            showToast('当前处于离线模式，请先恢复连接', true);
            return;
          }
          flushOfflineOutbox(retryBtn.dataset.outboxRetry);
          return;
        }
        const delBtn = e.target.closest('[data-outbox-del]');
        if (delBtn) {
          removeOutboxItem(delBtn.dataset.outboxDel);
        }
      };
    }

    // Orchestration banner controls (toggle chip is delegated via #m-quick-chips)
    $('btn-m-orch-open').onclick = () => openSheet('orch');
    $('btn-m-orch-exit').onclick = (e) => {
      e.stopPropagation();
      setMobileOrchestrationMode(false);
      showToast('已退出编排模式并同步电脑端');
    };
    $('m-orch-banner').onclick = (e) => {
      if (e.target.id === 'btn-m-orch-open' || e.target.id === 'btn-m-orch-exit') return;
      openSheet('orch');
    };
    if ($('m-orch-workers')) {
      $('m-orch-workers').onclick = (e) => {
        if (e.target.closest('[data-toggle-m-workers]')) {
          state.orchStripExpanded = state.orchStripExpanded === false ? true : false;
          updateOrchestrationUI();
          return;
        }
        const prevChip = e.target.closest('[data-preview-file]');
        if (prevChip && prevChip.dataset.previewFile) {
          e.stopPropagation();
          openFilePreviewModal(prevChip.dataset.previewFile, prevChip.dataset.previewLines || '');
          return;
        }
        const row = e.target.closest('[data-open-worker]');
        if (row && row.dataset.openWorker) {
          openWorkerTranscriptModal(row.dataset.openWorker, row.dataset.workerName || '', row.dataset.workerRole || 'Worker');
        }
      };
    }

    // Quick chips, Orchestration toggle (delegated because chips re-render dynamically), Queue, Attachments & Composer
    $('m-quick-chips').onclick = (e) => {
      if (e.target.closest('#btn-m-orch-toggle')) {
        const nextVal = !state.orchestrationMode;
        setMobileOrchestrationMode(nextVal);
        showToast(nextVal ? '已开启编排模式（发送将触发多 Agent 协作）' : '已关闭编排模式');
        return;
      }
      if (e.target.closest('#btn-m-open-tpl')) {
        openTemplatesModal();
        return;
      }
      if (e.target.closest('#btn-m-edit-chips')) {
        openSheet('control');
        setTimeout(() => $('s-new-chip-label')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
        return;
      }
      const chip = e.target.closest('[data-quick]');
      if (!chip) return;
      const val = chip.dataset.quick;
      if (val.endsWith(' ')) {
        const input = $('m-prompt-input');
        input.value = val;
        autoResizeInput();
        input.focus();
      } else {
        sendPrompt(val);
      }
    };

    $('m-queue-bar').onclick = async (e) => {
      const btn = e.target.closest('[data-del-q]');
      if (!btn || !state.activeConv) return;
      await apiFetch(`/api/chat/queue/${encodeURIComponent(state.activeConv.id)}/${btn.dataset.delQ}`, { method: 'DELETE' }).catch(() => {});
    };

    $('btn-m-photo').onclick = () => {
      if (state.offlineMode) {
        showToast('离线只读模式下无法上传文件', true);
        return;
      }
      $('m-file-input').click();
    };
    const readFileAsDataUrl = (file) =>
      new Promise((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => resolve(null);
        r.readAsDataURL(file);
      });

    const compressImageFileForUpload = async (file) => {
      const origName = file.name || `photo-${Date.now()}.jpg`;
      if (file.type === 'image/gif' || file.type === 'image/svg+xml' || /\.(gif|svg)$/i.test(origName)) {
        return { dataUrl: await readFileAsDataUrl(file), filename: origName };
      }
      if (typeof document === 'undefined' || typeof Image === 'undefined') {
        return { dataUrl: await readFileAsDataUrl(file), filename: origName };
      }
      return new Promise((resolve) => {
        let objUrl = '';
        let done = false;
        const finish = async (result) => {
          if (done) return;
          done = true;
          if (objUrl) {
            try { URL.revokeObjectURL(objUrl); } catch {}
          }
          if (result) resolve(result);
          else resolve({ dataUrl: await readFileAsDataUrl(file), filename: origName });
        };
        try {
          objUrl = URL.createObjectURL(file);
          const img = new Image();
          img.onload = () => {
            try {
              const w = img.naturalWidth || 0;
              const h = img.naturalHeight || 0;
              const maxEdge = 2048;
              if (!w || !h || (w <= maxEdge && h <= maxEdge && file.size <= 900 * 1024)) {
                finish(null);
                return;
              }
              const scale = Math.min(1, maxEdge / Math.max(w, h));
              const tw = Math.max(1, Math.round(w * scale));
              const th = Math.max(1, Math.round(h * scale));
              const canvas = document.createElement('canvas');
              canvas.width = tw;
              canvas.height = th;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                finish(null);
                return;
              }
              ctx.drawImage(img, 0, 0, tw, th);
              const jpegUrl = canvas.toDataURL('image/jpeg', 0.85);
              if (jpegUrl && jpegUrl.startsWith('data:image/jpeg')) {
                const jpgName = /\.[a-z0-9]+$/i.test(origName) ? origName.replace(/\.[a-z0-9]+$/i, '.jpg') : `${origName}.jpg`;
                finish({ dataUrl: jpegUrl, filename: jpgName });
              } else {
                finish(null);
              }
            } catch {
              finish(null);
            }
          };
          img.onerror = () => finish(null);
          img.src = objUrl;
        } catch {
          finish(null);
        }
      });
    };

    $('m-file-input').onchange = async (e) => {
      const files = Array.from(e.target.files || []).slice(0, 6);
      e.target.value = '';
      if (files.length === 0) return;
      showToast(files.length > 1 ? `正在处理并上传 ${files.length} 个文件…` : `正在上传 ${files[0].name} 到电脑…`);
      let uploaded = 0;
      for (const file of files) {
        const isImg = /^image\//i.test(file.type || '') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(file.name || '');
        let dataUrl = null;
        let uploadName = file.name;
        if (isImg) {
          const out = await compressImageFileForUpload(file);
          dataUrl = out?.dataUrl || null;
          uploadName = out?.filename || file.name;
        } else {
          dataUrl = await readFileAsDataUrl(file);
        }
        if (!dataUrl) continue;
        try {
          const res = await apiFetch(isImg ? '/api/upload-image' : '/api/upload-file', {
            method: 'POST',
            timeoutMs: 30000,
            body: { dataUrl, filename: uploadName }
          });
          if (res.attachment) {
            state.attachedImages.push({
              ...res.attachment,
              previewUrl: res.attachment.isImage ? dataUrl : null
            });
            uploaded++;
            renderAttachments();
          }
        } catch (err) {
          showToast(`上传 ${file.name} 失败：${err.message}`, true);
        }
      }
      if (uploaded > 0) {
        showToast(uploaded > 1 ? `已上传 ${uploaded} 个文件至电脑，发送即可分析` : '文件已上传至电脑，发送即可分析');
      }
    };
    $('m-attach-strip').onclick = (e) => {
      const rm = e.target.closest('[data-rm-att]');
      if (rm) {
        state.attachedImages.splice(Number(rm.dataset.rmAtt), 1);
        renderAttachments();
        return;
      }
      const img = e.target.closest('.m-att-thumb img');
      if (img && img.src) {
        openMobileLightbox(img.src, '图片预览', '');
      }
    };

    // Lightbox modal controls (pinch-to-zoom, pan, double-tap & native save/share)
    const toggleLbZoom = (tapX = null, tapY = null) => {
      if ((state.lb?.scale || 1) > 1.05) {
        state.lb.scale = 1;
        state.lb.x = 0;
        state.lb.y = 0;
      } else {
        const targetScale = 2.2;
        if (tapX != null && tapY != null) {
          const rect = $('m-lb-stage').getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          state.lb.x = (cx - tapX) * (targetScale - 1) * 0.6;
          state.lb.y = (cy - tapY) * (targetScale - 1) * 0.6;
        }
        state.lb.scale = targetScale;
      }
      applyLightboxTransform(true);
    };
    $('btn-m-close-lb').onclick = closeMobileLightbox;
    $('btn-m-lb-zoom').onclick = () => toggleLbZoom();
    if ($('btn-m-lb-save')) {
      $('btn-m-lb-save').onclick = () => {
        if (!state.lb?.src) return;
        if (Native && typeof Native.saveImageToGallery === 'function') {
          showToast('正在保存图片到相册…');
          Native.saveImageToGallery(state.lb.src, state.host?.token || '', lightboxFilename());
        } else {
          showToast('当前环境请长按图片或点击下载', true);
        }
      };
    }
    if ($('btn-m-lb-share')) {
      $('btn-m-lb-share').onclick = () => {
        if (!state.lb?.src) return;
        if (Native && typeof Native.shareImage === 'function') {
          Native.shareImage(state.lb.src, state.host?.token || '', lightboxFilename());
        } else if (navigator.share) {
          navigator.share({ title: state.lb.title || '图片预览', url: state.lb.src }).catch(() => {});
        }
      };
    }

    const lbStage = $('m-lb-stage');
    if (lbStage) {
      let lbGesture = null;
      let lbLastTapAt = 0;
      const touchDist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const touchMid = (a, b) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });

      lbStage.addEventListener('touchstart', (e) => {
        if (e.touches.length === 2) {
          e.preventDefault();
          const d = touchDist(e.touches[0], e.touches[1]);
          const m = touchMid(e.touches[0], e.touches[1]);
          lbGesture = {
            mode: 'pinch',
            startDist: Math.max(10, d),
            startScale: state.lb.scale || 1,
            startX: state.lb.x || 0,
            startY: state.lb.y || 0,
            startMid: m
          };
        } else if (e.touches.length === 1) {
          const t = e.touches[0];
          lbGesture = {
            mode: (state.lb.scale || 1) > 1.02 ? 'pan' : 'tap',
            startClientX: t.clientX,
            startClientY: t.clientY,
            startX: state.lb.x || 0,
            startY: state.lb.y || 0,
            moved: false
          };
        }
      }, { passive: false });

      lbStage.addEventListener('touchmove', (e) => {
        if (!lbGesture) return;
        if (e.touches.length === 2 && lbGesture.mode === 'pinch') {
          e.preventDefault();
          const d = touchDist(e.touches[0], e.touches[1]);
          const m = touchMid(e.touches[0], e.touches[1]);
          const ratio = d / lbGesture.startDist;
          state.lb.scale = Math.max(1, Math.min(4, lbGesture.startScale * ratio));
          state.lb.x = lbGesture.startX + (m.x - lbGesture.startMid.x);
          state.lb.y = lbGesture.startY + (m.y - lbGesture.startMid.y);
          applyLightboxTransform(false);
        } else if (e.touches.length === 1) {
          const t = e.touches[0];
          const dx = t.clientX - lbGesture.startClientX;
          const dy = t.clientY - lbGesture.startClientY;
          if (Math.hypot(dx, dy) > 6) lbGesture.moved = true;
          if (lbGesture.mode === 'pan') {
            e.preventDefault();
            state.lb.x = lbGesture.startX + dx;
            state.lb.y = lbGesture.startY + dy;
            applyLightboxTransform(false);
          }
        }
      }, { passive: false });

      lbStage.addEventListener('touchend', (e) => {
        if (e.touches.length === 1 && lbGesture?.mode === 'pinch') {
          const t = e.touches[0];
          lbGesture = {
            mode: (state.lb.scale || 1) > 1.02 ? 'pan' : 'tap',
            startClientX: t.clientX,
            startClientY: t.clientY,
            startX: state.lb.x || 0,
            startY: state.lb.y || 0,
            moved: true
          };
          return;
        }
        if (e.touches.length === 0) {
          if (lbGesture && !lbGesture.moved && e.changedTouches.length === 1) {
            const now = Date.now();
            const t = e.changedTouches[0];
            if (now - lbLastTapAt < 320) {
              toggleLbZoom(t.clientX, t.clientY);
              lbLastTapAt = 0;
            } else {
              lbLastTapAt = now;
            }
          } else {
            applyLightboxTransform(true);
          }
          lbGesture = null;
        }
      }, { passive: true });
    }
    let lbMouseLastClick = 0;
    $('m-lb-img').addEventListener('dblclick', (e) => {
      toggleLbZoom(e.clientX, e.clientY);
    });
    $('m-lb-img').addEventListener('click', (e) => {
      if ('ontouchstart' in window) return;
      const now = Date.now();
      if (now - lbMouseLastClick < 320) {
        toggleLbZoom(e.clientX, e.clientY);
        lbMouseLastClick = 0;
      } else {
        lbMouseLastClick = now;
      }
    });

    // Prompt Templates modal controls (synced with Desktop)
    $('btn-m-close-tpl').onclick = closeTemplatesModal;
    $('m-tpl-body').onclick = async (e) => {
      const fillBtn = e.target.closest('[data-tpl-fill]');
      if (fillBtn) {
        const tpl = (state.promptTemplates || [])[Number(fillBtn.dataset.tplFill)];
        if (tpl) {
          const inp = $('m-prompt-input');
          inp.value = tpl.prompt || '';
          autoResizeInput();
          syncComposerTypingState();
          closeTemplatesModal();
          inp.focus();
        }
        return;
      }
      const sendBtn = e.target.closest('[data-tpl-send]');
      if (sendBtn) {
        const tpl = (state.promptTemplates || [])[Number(sendBtn.dataset.tplSend)];
        if (tpl && tpl.prompt) {
          closeTemplatesModal();
          sendPrompt(tpl.prompt);
        }
        return;
      }
      const delBtn = e.target.closest('[data-tpl-del]');
      if (delBtn) {
        const next = (state.promptTemplates || []).slice();
        next.splice(Number(delBtn.dataset.tplDel), 1);
        try {
          const res = await apiFetch('/api/templates', { method: 'POST', body: { templates: next } });
          state.promptTemplates = res?.templates || next;
          renderTemplatesModalBody();
          showToast('已删除模板并同步至电脑端');
        } catch (err) {
          showToast(`删除失败：${err.message}`, true);
        }
        return;
      }
      if (e.target.id === 'btn-m-tpl-add') {
        const name = ($('m-tpl-new-name')?.value || '').trim();
        const desc = ($('m-tpl-new-desc')?.value || '').trim();
        const prompt = ($('m-tpl-new-prompt')?.value || '').trim();
        if (!name || !prompt) {
          showToast('请填写模板名称和 Prompt 内容', true);
          return;
        }
        const next = [
          ...(state.promptTemplates || []),
          { id: `tpl-${Date.now()}`, name, desc, prompt }
        ];
        try {
          const res = await apiFetch('/api/templates', { method: 'POST', body: { templates: next } });
          state.promptTemplates = res?.templates || next;
          renderTemplatesModalBody();
          showToast(`已保存模板「${name}」并同步电脑端`);
        } catch (err) {
          showToast(`保存失败：${err.message}`, true);
        }
      }
    };

    $('btn-m-voice').onclick = () => {
      if (Native && typeof Native.startVoiceInput === 'function') {
        Native.startVoiceInput();
        return;
      }
      if (!SpeechRecCtor) {
        showToast('当前浏览器不支持语音输入', true);
        return;
      }
      if (state.voiceRec) {
        try { state.voiceRec.stop(); } catch {}
        state.voiceRec = null;
        $('btn-m-voice').classList.remove('voice-listening');
        return;
      }
      try {
        const rec = new SpeechRecCtor();
        rec.lang = 'zh-CN';
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        state.voiceRec = rec;
        $('btn-m-voice').classList.add('voice-listening');
        showToast('正在聆听语音，说完自动转文字…');
        rec.onresult = (ev) => {
          const spoken = ev?.results?.[0]?.[0]?.transcript || '';
          if (spoken) window.onAndroidVoiceResult(spoken);
        };
        rec.onerror = (ev) => {
          showToast(`语音识别失败：${ev?.error || '请检查麦克风权限'}`, true);
        };
        rec.onend = () => {
          state.voiceRec = null;
          $('btn-m-voice').classList.remove('voice-listening');
        };
        rec.start();
      } catch (err) {
        state.voiceRec = null;
        $('btn-m-voice').classList.remove('voice-listening');
        showToast(`无法启动语音输入：${err.message}`, true);
      }
    };

    $('m-slash-menu').onclick = (e) => {
      const item = e.target.closest('[data-slash-cmd]');
      if (!item) return;
      const cmd = item.dataset.slashCmd || '';
      const input = $('m-prompt-input');
      if (cmd === '/compact') {
        input.value = '';
        autoResizeInput();
        syncComposerTypingState();
        hideSlashMenu();
        sendPrompt('/compact');
      } else {
        input.value = cmd;
        autoResizeInput();
        syncComposerTypingState();
        hideSlashMenu();
        input.focus();
      }
    };

    $('m-mention-menu').onclick = (e) => {
      const item = e.target.closest('[data-mention-idx]');
      if (item) applyMentionSelection(Number(item.dataset.mentionIdx));
    };

    $('m-prompt-input').addEventListener('input', () => {
      autoResizeInput();
      syncComposerTypingState();
      updateSlashMenu();
      updateMentionMenu();
      scheduleSaveDraft();
    });
    $('btn-m-send').onclick = () => sendPrompt();
    $('btn-m-stop').onclick = () => stopActiveRun();
    $('m-find-input').addEventListener('input', (e) => runInChatFind(e.target.value));
    $('btn-m-find-prev').onclick = () => stepInChatFind(-1);
    $('btn-m-find-next').onclick = () => stepInChatFind(1);
    $('btn-m-find-close').onclick = closeInChatFind;

    // Side Chat drawer events
    if ($('btn-m-sidechat')) {
      $('btn-m-sidechat').onclick = () => {
        if (state.sideChat.open) closeSideChatDrawer();
        else openSideChatDrawer({ focusInput: false });
      };
    }
    if ($('btn-m-sidechat-close')) $('btn-m-sidechat-close').onclick = () => closeSideChatDrawer();
    if ($('m-sidechat-backdrop')) $('m-sidechat-backdrop').onclick = () => closeSideChatDrawer();
    if ($('m-sc-scope-pills')) {
      $('m-sc-scope-pills').onclick = (e) => {
        const btn = e.target.closest('[data-sc-scope]');
        if (btn && !btn.disabled) setSideChatScope(btn.dataset.scScope);
      };
    }
    if ($('btn-m-sidechat-ctx')) $('btn-m-sidechat-ctx').onclick = () => toggleSideChatContext();
    if ($('m-sidechat-model')) {
      $('m-sidechat-model').onchange = (e) => setSideChatModel(e.target.value);
    }
    if ($('btn-m-sidechat-quote-clear')) {
      $('btn-m-sidechat-quote-clear').onclick = () => {
        state.sideChat.quoteText = '';
        renderSideChatControls();
      };
    }
    if ($('btn-m-sidechat-clear')) $('btn-m-sidechat-clear').onclick = () => clearSideChatThread();
    if ($('btn-m-sidechat-send')) $('btn-m-sidechat-send').onclick = () => sendSideChatPrompt();
    if ($('btn-m-sidechat-stop')) $('btn-m-sidechat-stop').onclick = () => stopSideChatRun();
    if ($('m-sidechat-input')) {
      $('m-sidechat-input').addEventListener('input', () => {
        autoResizeSideChatInput();
        saveSideChatDraft();
      });
      $('m-sidechat-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return;
          e.preventDefault();
          sendSideChatPrompt();
        }
      });
    }
    if ($('m-sidechat-feed')) {
      $('m-sidechat-feed').onclick = (e) => {
        const copySc = e.target.closest('[data-sc-copy]');
        if (copySc) {
          const m = getSideChatThread().messages?.[Number(copySc.dataset.scCopy)];
          const txt = getMsgPlainTextForQuote(m);
          if (txt) copyText(txt);
          return;
        }
        const insertSc = e.target.closest('[data-sc-insert]');
        if (insertSc) {
          const m = getSideChatThread().messages?.[Number(insertSc.dataset.scInsert)];
          const txt = getMsgPlainTextForQuote(m);
          const inp = $('m-prompt-input');
          if (txt && inp) {
            const cur = inp.value || '';
            inp.value = cur.trim() ? `${cur.replace(/\s+$/, '')}\n\n${txt}` : txt;
            autoResizeInput();
            syncComposerTypingState();
            saveCurrentDraft();
            closeSideChatDrawer();
            inp.focus();
            showToast('已填入主输入框');
          }
          return;
        }
        const copyCode = e.target.closest('[data-copy-b64]');
        if (copyCode) {
          try { copyText(base64ToUtf8(copyCode.dataset.copyB64)); } catch {}
          return;
        }
        const wrapBtn = e.target.closest('[data-wrap-code]');
        if (wrapBtn) {
          const box = wrapBtn.closest('.md-code');
          if (box) {
            const isWrap = box.classList.toggle('wrap');
            wrapBtn.textContent = isWrap ? '不换行' : '换行';
          }
          return;
        }
        const lbImg = e.target.closest('.md-inline-img[data-lightbox-src]');
        if (lbImg) {
          e.stopPropagation();
          openMobileLightbox(lbImg.dataset.lightboxSrc, lbImg.dataset.lightboxTitle || lbImg.alt || '图片预览', lbImg.dataset.lightboxPath || '');
          return;
        }
        const fileLink = e.target.closest('[data-preview-file]');
        if (fileLink && fileLink.dataset.previewFile) {
          e.stopPropagation();
          openFilePreviewModal(fileLink.dataset.previewFile, fileLink.dataset.previewLines || '');
        }
      };
    }

    bindTouchGestures();

    // Flush debounced draft on page hide / background, and deduplicate foreground resume probes
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        saveCurrentDraft();
        if (state.sideChat.open) saveSideChatDraft();
        return;
      }
      if (state.host?.url) {
        if (Date.now() - (state._lastResumeEventAt || 0) < 1500) return;
        healConnectionOnForeground(false);
      }
    });
    window.addEventListener('pagehide', () => saveCurrentDraft());
    window.addEventListener('online', () => {
      if (state.host?.url) {
        startOtherHostsForegroundWatcher();
        healConnectionOnForeground(true, true);
      }
    });
  }

  async function init() {
    applyTheme(prefGet(STORAGE_THEME_KEY) || 'dark');
    state.keepAlive = prefGet(STORAGE_KEEPALIVE_KEY) !== '0';
    state.notifyEnabled = prefGet(STORAGE_NOTIFY_KEY) !== '0';
    state.notifyInForeground = prefGet(STORAGE_NOTIFY_FG_KEY) !== '0';
    state.autoUpdate = prefGet(STORAGE_AUTO_UPDATE_KEY) !== '0';
    loadSavedHosts();
    loadPersistedDrafts();
    loadOutbox();
    loadShellHistory();
    bindEvents();
    await Promise.race([
      loadOfflineCacheSnapshot(),
      new Promise((r) => setTimeout(r, 260))
    ]);
    if (Native && typeof Native.consumePendingShare === 'function') {
      try {
        const rawShare = Native.consumePendingShare();
        if (rawShare) state.pendingSharePayload = JSON.parse(rawShare);
      } catch {}
    }

    // 1. Auto-pair if launched in mobile browser via QR URL (?token=xxx)
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('token');
    const urlTarget = params.get('url');
    if (urlToken && (window.location.protocol === 'http:' || window.location.protocol === 'https:' || urlTarget)) {
      const targetBase = urlTarget ? urlTarget.replace(/\/+$/, '') : window.location.origin;
      try {
        window.history.replaceState({}, '', window.location.pathname);
      } catch {}
      try {
        await bootstrapAndEnter({ url: targetBase, token: urlToken }, true);
        return;
      } catch (err) {
        showConnectView(false);
        $('c-url').value = targetBase;
        $('c-token').value = urlToken;
        $('c-error').textContent = `配对失败：${err.message}`;
        $('c-error').style.display = 'block';
        return;
      }
    }

    // 2. Auto-reconnect to last saved PC host (parallel LAN+Fallback race + realistic 4G TLS timeouts so cold boot connects in 1 shot)
    if (state.host?.url && state.host?.token && !state.pendingDeepLinkTarget) {
      const myBootGen = ++state.bootGen;
      const hostName = state.host.label || state.host.hostname || state.host.url;
      const initialDisplayUrl = state.host.lastGoodUrl || state.host.url;
      showBootSplash(`正在连接「${hostName}」`, '正在并行探测最佳链路…', initialDisplayUrl, true);

      let lastErr = null;
      const attemptPlans = [
        { delayMs: 0, timeoutMs: 8000 },
        { delayMs: 500, timeoutMs: 11000 }
      ];
      for (let attempt = 0; attempt < attemptPlans.length; attempt++) {
        if (myBootGen !== state.bootGen) return;
        const plan = attemptPlans[attempt];
        if (plan.delayMs > 0) {
          showBootSplash(`正在连接「${hostName}」`, `连接较慢，正在第 ${attempt + 1} 次重试…`, initialDisplayUrl, true);
          await new Promise((r) => setTimeout(r, plan.delayMs));
          if (myBootGen !== state.bootGen) return;
        }
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        state.bootAbortCtrl = ctrl;
        try {
          await bootstrapAndEnter(state.host, false, '', '', {
            isBoot: true,
            timeoutMs: plan.timeoutMs,
            signal: ctrl?.signal,
            onFallback: (fbUrl) => {
              if (myBootGen === state.bootGen) {
                showBootSplash(`正在连接「${hostName}」`, '正在并行连接备用公网链路…', fbUrl, true);
              }
            }
          });
          if (myBootGen !== state.bootGen) return;
          state.bootAbortCtrl = null;
          if (Native && state.keepAlive && typeof Native.setKeepAlive === 'function') {
            Native.setKeepAlive(true);
          }
          return;
        } catch (err) {
          if (myBootGen !== state.bootGen || ctrl?.signal?.aborted) return;
          lastErr = err;
          if (/配对码错误|未授权|401/.test(String(err?.message || ''))) break;
        } finally {
          if (state.bootAbortCtrl === ctrl) state.bootAbortCtrl = null;
        }
      }
      if (myBootGen !== state.bootGen) return;
      showConnectView(false, 'reconnect');
      const isQuickTunnel = /\.trycloudflare\.com/i.test(state.host.url || '');
      const tunnelTip = isQuickTunnel
        ? '（提示：Cloudflare 临时隧道在电脑端重启后会更换随机域名；建议在电脑端配置固定域名隧道或 Tailscale，即可永久免重扫）'
        : '';
      const errReason = lastErr?.name === 'AbortError' ? '连接超时（电脑可能已离线或休眠）' : (lastErr?.message || '无法连接');
      $('c-error').textContent = `上次连接的电脑 (${hostName}) 暂时离线：${errReason}${tunnelTip}`;
      $('c-error').style.display = 'block';
      return;
    }

    // 3. First launch -> show Connect / Pairing screen
    showConnectView(false, 'add');
  }

  init();
})();

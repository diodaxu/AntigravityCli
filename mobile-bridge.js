const http = require('http');
const crypto = require('crypto');
const zlib = require('zlib');
const util = require('util');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { pipeline } = require('stream');
const { spawn } = require('child_process');
const { URL } = require('url');
const {
  DEFAULT_MODELS,
  findAgyBinary,
  getBrainDir,
  getAgyVersion,
  fetchQuotaStatus,
  listModels,
  discoverSkills,
  getGitStatus,
  getGitDiff,
  generateGitCommitMessage,
  cancelGitCommitMessage,
  gitPull,
  gitCommitAll,
  gitDiscardFile,
  listConversationArtifacts,
  validatePreviewPath,
  readFilePreview,
  runQuickShell,
  searchWorkspaceFiles,
  listWorkspaceDirectory,
  searchConversationsFullText,
  searchConversationsFullTextAsync,
  scanCliConversations,
  loadCliTranscript,
  getOrchestrationState,
  getWorkerTranscript,
  steerOrchestration,
  AgyRunner
} = require('./agy-bridge');
const { StorageManager } = require('./storage');
const { SideChatManager } = require('./side-chat');
const { AccountManager, isAuthFailureText } = require('./account-manager');
const { generateQrSvg } = require('./qrcode-svg');

const gzipAsync = util.promisify(zlib.gzip);
const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WS_PAYLOAD = 2 * 1024 * 1024;
const WS_BACKPRESSURE_LIMIT = 512 * 1024;
const MOBILE_WEB_DIR = path.join(__dirname, 'mobile-web');
const MERMAID_DIST_PATH = path.join(__dirname, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js');
const APK_PATH = path.join(__dirname, 'dist', 'AntigravityMobile.apk');
const ANDROID_MANIFEST_PATH = path.join(__dirname, 'android-app', 'AndroidManifest.xml');
const OTA_WEB_FILES = ['index.html', 'mobile.css', 'mobile.js', 'manifest.json', 'icon.svg'];
const OTA_HASH_FILES = ['index.html', 'mobile.css', 'mobile.js'];

let _apkReleaseCache = { ts: 0, value: null };
const APK_RELEASE_CACHE_TTL_MS = 5000;

function computeMobileWebHash() {
  const hash = crypto.createHash('sha256');
  for (const name of OTA_HASH_FILES) {
    const fp = path.join(MOBILE_WEB_DIR, name);
    if (fs.existsSync(fp)) {
      hash.update(fs.readFileSync(fp));
    }
  }
  return hash.digest('hex').slice(0, 16);
}

function readApkReleaseInfo(force = false) {
  const now = Date.now();
  if (!force && _apkReleaseCache.value && now - _apkReleaseCache.ts < APK_RELEASE_CACHE_TTL_MS) {
    return _apkReleaseCache.value;
  }
  let apkVersionCode = 1;
  let apkVersionName = '1.0.0';
  try {
    if (fs.existsSync(ANDROID_MANIFEST_PATH)) {
      const xml = fs.readFileSync(ANDROID_MANIFEST_PATH, 'utf8');
      const codeM = xml.match(/android:versionCode="(\d+)"/);
      const nameM = xml.match(/android:versionName="([^"]+)"/);
      if (codeM) apkVersionCode = Number(codeM[1]) || 1;
      if (nameM) apkVersionName = nameM[1];
    }
  } catch {}
  let apkAvailable = false;
  let apkSize = 0;
  let apkMtimeMs = 0;
  try {
    if (fs.existsSync(APK_PATH)) {
      const st = fs.statSync(APK_PATH);
      apkAvailable = st.isFile() && st.size > 0;
      apkSize = st.size;
      apkMtimeMs = Math.round(st.mtimeMs);
    }
  } catch {}
  const info = {
    apkVersionCode,
    apkVersionName,
    apkAvailable,
    apkSize,
    apkMtimeMs,
    webHash: computeMobileWebHash(),
    webFiles: OTA_WEB_FILES.slice()
  };
  _apkReleaseCache = { ts: now, value: info };
  return info;
}

function buildReplyPreview(msg, maxLen = 120) {
  if (!msg) return '';
  if (msg.error) return `执行报错：${String(msg.error).replace(/\s+/g, ' ').trim().slice(0, maxLen)}`;
  const plain = getAssistantPlainText(msg).replace(/[`*_#>\[\]]+/g, '').replace(/\s+/g, ' ').trim();
  if (!plain) return '电脑端已执行完毕，点击查看结果';
  return plain.length > maxLen ? `${plain.slice(0, maxLen)}…` : plain;
}

function findCloudflaredBinary() {
  const candidates = [
    path.join(__dirname, 'bin', 'cloudflared.exe'),
    path.join(__dirname, 'bin', 'cloudflared')
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.apk': 'application/vnd.android.package-archive'
};

function uid(prefix = 'mob') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function safeTokenEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length === 0 || ba.length !== bb.length) return false;
  try {
    return crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

function getLanIpv4Addresses() {
  const nets = os.networkInterfaces();
  const list = [];
  for (const [ifaceName, addrs] of Object.entries(nets)) {
    if (!Array.isArray(addrs)) continue;
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (addr.address.startsWith('169.254.')) continue;
      const isTailscale = addr.address.startsWith('100.');
      const isLan192 = addr.address.startsWith('192.168.');
      const isLan10 = addr.address.startsWith('10.');
      const isVirtual = /vEthernet|Docker|VMware|VirtualBox|Hyper-V|WSL|tun|utun|Loopback/i.test(ifaceName);
      let priority = 50;
      if (isLan192 && !isVirtual) priority = 10;
      else if (isLan10 && !isVirtual) priority = 20;
      else if (isTailscale) priority = 25;
      else if (!isVirtual) priority = 30;
      list.push({
        name: ifaceName,
        ip: addr.address,
        isTailscale,
        isVirtual,
        priority
      });
    }
  }
  list.sort((a, b) => a.priority - b.priority || a.ip.localeCompare(b.ip));
  return list;
}

// RFC 6455 WebSocket Frame Encoder
function buildWsFrame(opcode, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(String(payloadBuf || ''), 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function getAssistantPlainText(msg) {
  if (!msg) return '';
  const blocks = Array.isArray(msg.blocks) ? msg.blocks : [];
  const parts = blocks.filter((b) => b.type === 'text' && b.text).map((b) => b.text.trim());
  return parts.length > 0 ? parts.join('\n\n') : (msg.text || '');
}

function recomputeMsgUsage(msg) {
  if (!msg._stepUsage) return;
  const sum = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, thinking_tokens: 0 };
  let any = false;
  for (const u of Object.values(msg._stepUsage)) {
    if (!u) continue;
    any = true;
    sum.input_tokens += u.input_tokens || 0;
    sum.output_tokens += u.output_tokens || 0;
    sum.cache_read_tokens += u.cache_read_tokens || 0;
    sum.thinking_tokens += u.thinking_tokens || 0;
  }
  if (any) msg.usage = sum;
}

function sanitizeMsgForWire(msg) {
  if (!msg) return null;
  if (msg.role === 'assistant' && Array.isArray(msg.blocks) && msg.blocks.length > 0) {
    const { tools, _stepUsage, _stderr, _lastHeaderSig, ...rest } = msg;
    return rest;
  }
  const { _stepUsage, _stderr, _lastHeaderSig, ...rest } = msg;
  return rest;
}

function isCompletedServerTool(tool) {
  if (!tool || typeof tool !== 'object') return false;
  if (tool.isError || tool.error) return false;
  const st = String(tool.state || tool.status || '').trim().toUpperCase();
  if (!st) return true;
  return !/^(CANCELLED|CANCELED|ERROR|FAILED|REJECTED|DENIED|ACTIVE|RUNNING|PENDING)$/.test(st);
}

function compactServerSnippet(raw, maxLen, keepTail = false) {
  const clean = String(raw || '')
    .replace(/```[\s\S]*?```/g, (m) => (m.length > 160 ? '[代码块已省略]' : m))
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  if (!keepTail || maxLen < 120) return `${clean.slice(0, maxLen).trimEnd()}…`;
  const headLen = Math.floor(maxLen * 0.44);
  const tailLen = maxLen - headLen - 4;
  return `${clean.slice(0, headLen).trimEnd()}\n…\n${clean.slice(-tailLen).trimStart()}`;
}

function buildServerHandoffSummary(conv) {
  if (!conv || !Array.isArray(conv.messages) || conv.messages.length === 0) return '';
  const MAX_SUMMARY_CHARS = 3800;
  const cwd = String(conv.cwd || '').trim();
  const cwdNorm = cwd.replace(/[\\/]+$/, '');
  const cwdLower = cwdNorm.toLowerCase();
  const relPath = (fp) => {
    const s = String(fp || '').trim();
    if (!s) return '';
    if (cwdLower && s.toLowerCase().startsWith(cwdLower)) {
      const rest = s.slice(cwdNorm.length).replace(/^[\\/]+/, '');
      if (rest) return rest;
    }
    return s;
  };

  const userTurns = conv.messages.filter((m) => m && m.role === 'user').length;
  const bgLines = ['## 交接背景', `- 原对话：${conv.title || '未命名对话'}（共 ${userTurns} 轮）`];
  if (cwd) bgLines.push(`- 工作区：${cwd}`);
  if (Array.isArray(conv.addDirs) && conv.addDirs.length > 0) {
    bgLines.push(`- 附加目录：${conv.addDirs.join('；')}`);
  }
  const bgSection = bgLines.join('\n');

  let latestSteps = null;
  const touchedMap = new Map();
  for (const m of conv.messages) {
    if (!m || m.role !== 'assistant') continue;
    const blocks = Array.isArray(m.blocks) && m.blocks.length > 0
      ? m.blocks
      : Array.isArray(m.tools)
      ? m.tools.map((tool) => ({ type: 'tool', tool }))
      : [];
    for (const b of blocks) {
      if (b.type !== 'tool' || !b.tool || !isCompletedServerTool(b.tool)) continue;
      const tName = String(b.tool.name || '');
      if (/update_steps/i.test(tName)) {
        const steps = b.tool.parameters?.steps;
        if (Array.isArray(steps) && steps.length > 0) latestSteps = steps;
        continue;
      }
      if (/write|edit|replace|patch|notebook_edit/i.test(tName)) {
        const p = b.tool.parameters && typeof b.tool.parameters === 'object' ? b.tool.parameters : {};
        const fp = String(p.Path || p.path || p.file_path || p.TargetFile || p.target_file || '').trim();
        if (!fp) continue;
        const prev = touchedMap.get(fp);
        touchedMap.set(fp, { path: fp, count: (prev?.count || 0) + 1 });
      }
    }
  }

  const normalizedSteps = Array.isArray(latestSteps)
    ? latestSteps
        .map((s) => {
          const st = String(s?.status || '').toLowerCase();
          const mark = st === 'done' ? 'x' : st === 'in_progress' ? '~' : st === 'failed' ? '!' : ' ';
          const rawTitle = String(s?.title || '').replace(/\s+/g, ' ').trim();
          if (!rawTitle) return null;
          const title = rawTitle.length > 140 ? `${rawTitle.slice(0, 139)}…` : rawTitle;
          return { status: st, line: `- [${mark}] ${title}` };
        })
        .filter(Boolean)
    : [];
  const unfinishedStepLines = normalizedSteps.filter((s) => s.status !== 'done').map((s) => s.line);
  const doneStepsCount = normalizedSteps.filter((s) => s.status === 'done').length;
  const touched = Array.from(touchedMap.values()).reverse().slice(0, 16);

  const rawTurns = [];
  for (const m of conv.messages) {
    if (!m) continue;
    if (m.role === 'user') {
      rawTurns.push({ userRaw: m.displayText || m.rawText || m.text || '', assistantRaw: '' });
    } else if (m.role === 'assistant') {
      const aRaw = getAssistantPlainText(m) || (m.error ? `[错误] ${m.error}` : '');
      if (rawTurns.length === 0) rawTurns.push({ userRaw: '', assistantRaw: aRaw });
      else if (aRaw) rawTurns[rawTurns.length - 1].assistantRaw = aRaw;
    }
  }
  const recentRawTurns = rawTurns.filter((t) => (t.userRaw || '').trim() || (t.assistantRaw || '').trim()).slice(-5);
  const recentTurns = recentRawTurns.map((t, i) => {
    const isLatest = i === recentRawTurns.length - 1;
    return {
      user: compactServerSnippet(t.userRaw, isLatest ? 300 : 210, false),
      assistant: compactServerSnippet(t.assistantRaw, isLatest ? 620 : 360, true)
    };
  });
  const formatTurnBlock = (t, num) => {
    const parts = [`${num}. **用户**：${t.user || '（附件/指令）'}`];
    if (t.assistant) parts.push(`   **结论**：${t.assistant.replace(/\n/g, '\n   ')}`);
    return parts.join('\n');
  };

  let remaining = Math.max(0, MAX_SUMMARY_CHARS - bgSection.length);
  const baseStepsHeader = '## 当前步骤进度';
  const turnsHeaderReserve = 2 + '## 近期对话要点（最近 5 轮）'.length + 1;
  const latestTurnIdealLen = recentTurns.length > 0
    ? turnsHeaderReserve + formatTurnBlock(recentTurns[recentTurns.length - 1], 1).length
    : 0;
  const latestTurnFloor = recentTurns.length > 0
    ? Math.min(latestTurnIdealLen, Math.max(220, Math.min(1000, Math.floor(remaining * 0.45))))
    : 0;

  const chosenUnfinishedLines = [];
  let reservedStepsLen = 0;
  let allUnfinishedIncluded = unfinishedStepLines.length === 0;
  if (unfinishedStepLines.length > 0) {
    const stepsBudget = Math.max(0, remaining - latestTurnFloor);
    const headerCost = 2 + baseStepsHeader.length;
    if (stepsBudget > headerCost + 16) {
      let usedLen = headerCost;
      for (let i = 0; i < unfinishedStepLines.length; i++) {
        const line = unfinishedStepLines[i];
        const moreAfter = unfinishedStepLines.length - i - 1;
        const tailNote = moreAfter > 0 ? `- …等其余 ${moreAfter} 项未完成步骤` : '';
        const tailReserve = tailNote ? 1 + tailNote.length : 0;
        if (usedLen + 1 + line.length + tailReserve <= stepsBudget) {
          chosenUnfinishedLines.push(line);
          usedLen += 1 + line.length;
        } else {
          const omitted = unfinishedStepLines.length - chosenUnfinishedLines.length;
          const omittedLine = `- …等其余 ${omitted} 项未完成步骤`;
          if (omitted > 0 && usedLen + 1 + omittedLine.length <= stepsBudget) {
            chosenUnfinishedLines.push(omittedLine);
            usedLen += 1 + omittedLine.length;
          }
          break;
        }
      }
      if (chosenUnfinishedLines.length > 0) {
        reservedStepsLen = usedLen;
        remaining -= reservedStepsLen;
      }
      allUnfinishedIncluded = chosenUnfinishedLines.length === unfinishedStepLines.length &&
        chosenUnfinishedLines.every((l, idx) => l === unfinishedStepLines[idx]);
    }
  }

  const chosenTurns = [];
  if (recentTurns.length > 0) {
    const latestTurn = recentTurns[recentTurns.length - 1];
    let latestText = formatTurnBlock(latestTurn, 1);
    const maxLatestBody = Math.max(0, remaining - turnsHeaderReserve);
    if (latestText.length > maxLatestBody && maxLatestBody > 40) {
      const avail = Math.max(40, maxLatestBody - 28);
      const uBudget = Math.min(180, Math.floor(avail * 0.34));
      const aBudget = Math.max(24, avail - uBudget);
      latestTurn.user = compactServerSnippet(recentRawTurns[recentRawTurns.length - 1].userRaw, uBudget, false);
      latestTurn.assistant = compactServerSnippet(recentRawTurns[recentRawTurns.length - 1].assistantRaw, aBudget, true);
      latestText = formatTurnBlock(latestTurn, 1);
    }
    if (turnsHeaderReserve + latestText.length <= remaining) {
      chosenTurns.push(latestTurn);
      remaining -= turnsHeaderReserve + latestText.length;
      for (let i = recentTurns.length - 2; i >= 0; i--) {
        const candidateLen = 1 + formatTurnBlock(recentTurns[i], i + 1).length;
        if (candidateLen <= remaining) {
          chosenTurns.unshift(recentTurns[i]);
          remaining -= candidateLen;
        } else {
          break;
        }
      }
    }
  }

  const chosenFileLines = [];
  if (touched.length > 0) {
    const filesHeader = '## 涉及改动文件';
    const headerCost = 2 + filesHeader.length;
    if (remaining > headerCost + 16) {
      let usedFilesLen = headerCost;
      for (let i = 0; i < touched.length; i++) {
        const f = touched[i];
        const suffix = f.count > 1 ? ` (${f.count}次)` : '';
        const line = `- ${relPath(f.path)}${suffix}`;
        const moreAfter = touched.length - i - 1;
        const tailNote = moreAfter > 0 ? `- …等其余 ${moreAfter} 个文件` : '';
        const tailNoteCost = tailNote ? 1 + tailNote.length : 0;
        if (usedFilesLen + 1 + line.length + tailNoteCost <= remaining) {
          chosenFileLines.push(line);
          usedFilesLen += 1 + line.length;
        } else {
          const omitted = touched.length - chosenFileLines.length;
          const omittedLine = `- …等其余 ${omitted} 个文件`;
          if (chosenFileLines.length > 0 && omitted > 0 && usedFilesLen + 1 + omittedLine.length <= remaining) {
            chosenFileLines.push(omittedLine);
            usedFilesLen += 1 + omittedLine.length;
          }
          break;
        }
      }
      if (chosenFileLines.length > 0) remaining -= usedFilesLen;
    }
  }

  let stepsSection = '';
  if (normalizedSteps.length > 0) {
    const fullStepLines = normalizedSteps.slice(0, 12).map((s) => s.line);
    const canShowFull = allUnfinishedIncluded && normalizedSteps.length <= 12;
    const fullStepsLen = canShowFull ? 2 + baseStepsHeader.length + 1 + fullStepLines.join('\n').length : Infinity;
    const extraCostForFull = fullStepsLen - reservedStepsLen;
    if (canShowFull && extraCostForFull <= remaining) {
      stepsSection = `${baseStepsHeader}\n${fullStepLines.join('\n')}`;
      remaining -= Math.max(0, extraCostForFull);
    } else {
      const compactStepLines = [];
      if (doneStepsCount > 0) {
        const doneSummaryLine = `- [x] 已完成 ${doneStepsCount} 项步骤`;
        const extraCost = reservedStepsLen > 0 ? 1 + doneSummaryLine.length : 2 + baseStepsHeader.length + 1 + doneSummaryLine.length;
        if (extraCost <= remaining) {
          compactStepLines.push(doneSummaryLine);
          remaining -= extraCost;
        }
      }
      compactStepLines.push(...chosenUnfinishedLines);
      if (compactStepLines.length > 0) stepsSection = `${baseStepsHeader}\n${compactStepLines.join('\n')}`;
    }
  }

  const filesSection = chosenFileLines.length > 0 ? `## 涉及改动文件\n${chosenFileLines.join('\n')}` : '';
  const turnsSection = chosenTurns.length > 0
    ? `## 近期对话要点（最近 ${chosenTurns.length} 轮）\n${chosenTurns.map((t, idx) => formatTurnBlock(t, idx + 1)).join('\n')}`
    : '';
  return [bgSection, stepsSection, filesSection, turnsSection].filter(Boolean).join('\n\n').trim();
}

class MobileBridgeServer {
  constructor(deps = {}) {
    this.storage = deps.storage || new StorageManager();
    this.runner = deps.runner || new AgyRunner();
    this.buildConversationList = deps.buildConversationList || (() => this._defaultBuildConversationList());
    this.getConversationFull = deps.getConversationFull || ((id) => this._defaultGetConversationFull(id));
    this.renderMarkdown = deps.renderMarkdown || ((t) => String(t || ''));
    this.highlightCodeLines = deps.highlightCodeLines || null;
    this.onDesktopSync = deps.onDesktopSync || (() => {});
    this.getExtraPreviewRoots = deps.getExtraPreviewRoots || null;
    this._getAccountManager = typeof deps.getAccountManager === 'function' ? deps.getAccountManager : null;
    this._fallbackAccountManager = null;
    this.sideChatManager =
      deps.sideChatManager ||
      new SideChatManager({
        storage: this.storage,
        runner: this.runner,
        getConversationFull: (id) => {
          const live = this._findLiveRun(id);
          if (live && live.conv) {
            if (live.origin === 'desktop') {
              const base = this.getConversationFull(live.convId) || live.conv;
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
          return this.getConversationFull(id);
        },
        onEvent: (evt) => {
          this.broadcastWs({ event: evt.type, ...evt });
        }
      });

    this.server = null;
    this.running = false;
    this.port = 3789;
    this.lastError = '';
    this.wsClients = new Map(); // clientId -> { id, socket, ip, ua, connectedAt, lastPongAt, buf, fragOpcode, fragChunks, fragLen }
    this.heartbeatTimer = null;

    // Live runs tracked centrally across Desktop + Mobile: Map<convId, RunState>
    this.liveRuns = new Map();
    this.runIdToConvId = new Map();
    this.queues = new Map(); // convId -> Array<{ id, text, attachments, options }>
    this.deletedConvIds = new Set();
    this.activeConvId = '';
    this.recentCompleted = []; // Ring buffer (max 20) for background mobile completion notifications

    // Warm metadata cache so mobile /api/bootstrap responds in <30ms
    this._cachedModels = null;
    this._cachedVersion = '';
    this._cachedQuota = null;
    this._cacheWarmedAt = 0;
    this._warmInFlight = null;
    this._qrCache = { key: '', qrSvg: '', apkQrSvg: '' };

    // Built-in Cloudflare Quick/Named Tunnel state & auto-heal watchdog
    this.tunnelProc = null;
    this.tunnelState = 'idle'; // 'idle' | 'starting' | 'running' | 'reconnecting' | 'error'
    this.tunnelUrl = '';
    this.tunnelError = '';
    this._tunnelDesired = false;
    this._tunnelRetryTimer = null;
    this._tunnelRetryCount = 0;
    this._resumeTimer = null;
    this.customLabel = deps.customLabel || process.env.AG_HOST_LABEL || '';
    this.brainDir = deps.brainDir || '';
    this.swarmWatchers = new Map();
    // Per-IP failed-auth brute-force protection (sliding 5-min window, 15 fails -> 10-min lockout)
    this.authFailures = new Map();
    this.authWindowMs = 5 * 60_000;
    this.authMaxFailures = 15;
    this.authLockoutMs = 10 * 60_000;
    this.authFailuresMaxEntries = 2000;
    this._authCleanupTimer = null;
  }

  _watchSwarmDir(convId, swarmId) {
    if (!swarmId || !/^[0-9a-f-]{8,80}$/i.test(swarmId)) return;
    const existing = this.swarmWatchers.get(swarmId);
    if (existing) {
      existing.convId = convId || existing.convId;
      existing.lastActiveAt = Date.now();
      return;
    }
    const baseBrain = this.brainDir || getBrainDir();
    const swarmDir = path.join(baseBrain, swarmId, '.system_generated', 'swarm');
    if (!fs.existsSync(swarmDir)) return;

    // Seed lastSeenSeq so historical [done] posts don't fire stale notifications
    const initial = getOrchestrationState(swarmId, [], this.brainDir);
    let maxSeq = 0;
    for (const p of initial?.board || []) {
      if (p.seq > maxSeq) maxSeq = p.seq;
    }

    const entry = {
      swarmId,
      convId: convId || swarmId,
      lastSeenSeq: maxSeq,
      debounceTimer: null,
      throttleTimer: null,
      idleTimer: null,
      lastActiveAt: Date.now(),
      watcher: null,
      workerWatchers: new Map() // workerConvId -> { watcher, transcriptPath }
    };

    const scheduleWorkerThrottle = () => {
      entry.lastActiveAt = Date.now();
      if (entry.throttleTimer) return;
      entry.throttleTimer = setTimeout(() => {
        entry.throttleTimer = null;
        emitRefresh();
      }, 450);
    };

    const syncWorkerWatchers = (orch) => {
      const workingIds = new Set();
      for (const m of orch?.members || []) {
        if (
          m &&
          m.status === 'working' &&
          m.conversationId &&
          m.conversationId !== swarmId &&
          /^[0-9a-f-]{8,80}$/i.test(m.conversationId)
        ) {
          workingIds.add(m.conversationId);
        }
      }
      // Clean up watchers for workers no longer actively working
      for (const [wCid, wObj] of entry.workerWatchers.entries()) {
        if (!workingIds.has(wCid)) {
          try { wObj.watcher?.close(); } catch {}
          entry.workerWatchers.delete(wCid);
        }
      }
      // Attach throttled fs.watch on active worker transcript.jsonl files
      for (const wCid of workingIds) {
        if (entry.workerWatchers.has(wCid)) continue;
        if (entry.workerWatchers.size >= 12) break;
        const transcriptPath = path.join(baseBrain, wCid, '.system_generated', 'logs', 'transcript.jsonl');
        if (!fs.existsSync(transcriptPath)) continue;
        try {
          const w = fs.watch(transcriptPath, { persistent: false }, () => {
            scheduleWorkerThrottle();
          });
          w.on('error', () => {
            try { w.close(); } catch {}
            entry.workerWatchers.delete(wCid);
          });
          entry.workerWatchers.set(wCid, { watcher: w, transcriptPath });
        } catch {}
      }
    };

    const emitRefresh = () => {
      entry.debounceTimer = null;
      if (!fs.existsSync(swarmDir)) {
        this._unwatchSwarm(swarmId);
        return;
      }
      const live = this._findLiveRun(entry.convId);
      const conv = live ? live.conv : this.getConversationFull(entry.convId);
      const orch = getOrchestrationState(swarmId, conv?.messages || [], this.brainDir);
      if (live && orch && Array.isArray(orch.members)) {
        const coord = orch.members.find((m) => m.role === 'coordinator');
        if (coord && coord.status === 'waiting') {
          coord.status = 'working';
          orch.summary.working += 1;
          orch.summary.waiting = Math.max(0, orch.summary.waiting - 1);
        }
      }
      syncWorkerWatchers(orch);

      this.broadcastWs({
        event: 'orchestration:updated',
        convId: entry.convId,
        swarmId,
        orchestration: orch
      });
      this.onDesktopSync({
        type: 'orchestration:updated',
        convId: entry.convId,
        swarmId,
        orchestration: orch
      });

      // Notify on newly arrived [done] posts from Workers!
      const newDonePosts = (orch?.board || []).filter((p) => p.seq > entry.lastSeenSeq && p.isDone && p.from !== 'coordinator');
      for (const p of orch?.board || []) {
        if (p.seq > entry.lastSeenSeq) entry.lastSeenSeq = p.seq;
      }
      if (newDonePosts.length > 0) {
        const regularWorkers = (orch?.members || []).filter((m) => !m.isRoleWorker && m.role !== 'coordinator');
        const allDone = regularWorkers.length > 0 && regularWorkers.every((w) => w.status === 'done' || w.status === 'killed');
        const latest = newDonePosts[newDonePosts.length - 1];
        const donePayload = {
          convId: entry.convId,
          swarmId,
          title: orch.title || 'Swarm 编排',
          from: latest.from,
          seq: latest.seq,
          text: String(latest.text || '').slice(0, 140),
          allDone
        };
        this.broadcastWs({ event: 'orchestration:worker-done', ...donePayload });
        this.onDesktopSync({ type: 'orchestration:worker-done', ...donePayload });
      }
    };

    try {
      entry.watcher = fs.watch(swarmDir, { persistent: false }, () => {
        entry.lastActiveAt = Date.now();
        if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
        entry.debounceTimer = setTimeout(emitRefresh, 220);
      });
      entry.watcher.on('error', () => this._unwatchSwarm(swarmId));
      syncWorkerWatchers(initial);
      entry.idleTimer = setInterval(() => {
        const hasWorking = entry.workerWatchers.size > 0;
        const hasLive = Boolean(this._findLiveRun(entry.convId));
        if (!hasWorking && !hasLive && Date.now() - entry.lastActiveAt > 5 * 60_000) {
          this._unwatchSwarm(swarmId);
        }
      }, 60_000);
      if (typeof entry.idleTimer.unref === 'function') entry.idleTimer.unref();

      this.swarmWatchers.set(swarmId, entry);
      // Cap total concurrent watchers to 8 (evict oldest)
      if (this.swarmWatchers.size > 8) {
        const oldestKey = this.swarmWatchers.keys().next().value;
        if (oldestKey && oldestKey !== swarmId) this._unwatchSwarm(oldestKey);
      }
    } catch {}
  }

  _unwatchSwarm(swarmId) {
    const entry = this.swarmWatchers.get(swarmId);
    if (!entry) return;
    if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
    if (entry.throttleTimer) clearTimeout(entry.throttleTimer);
    if (entry.idleTimer) clearInterval(entry.idleTimer);
    if (entry.workerWatchers) {
      for (const wObj of entry.workerWatchers.values()) {
        try { wObj.watcher?.close(); } catch {}
      }
      entry.workerWatchers.clear();
    }
    try { entry.watcher?.close(); } catch {}
    this.swarmWatchers.delete(swarmId);
  }

  _stopAllSwarmWatchers() {
    for (const id of Array.from(this.swarmWatchers.keys())) {
      this._unwatchSwarm(id);
    }
  }

  _buildSystemInfo() {
    const settings = this.storage.getSettings();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedPct = totalMem > 0 ? Math.round(((totalMem - freeMem) / totalMem) * 100) : 0;
    const activeRuns = [];
    for (const [cid, ctx] of this.liveRuns.entries()) {
      activeRuns.push({
        runId: ctx.runId,
        convId: cid,
        title: ctx.conv?.title || '新对话',
        startedAt: ctx.startedAt
      });
    }
    return {
      hostname: os.hostname(),
      label: this.customLabel || '',
      platform: process.platform,
      arch: process.arch,
      cpus: (os.cpus() || []).length || 1,
      memTotalGB: Number((totalMem / (1024 ** 3)).toFixed(1)),
      memFreeGB: Number((freeMem / (1024 ** 3)).toFixed(1)),
      memUsedPct: usedPct,
      uptimeSec: Math.floor(os.uptime()),
      agyVersion: this._cachedVersion || '',
      cwd: settings.cwd || '',
      port: this.port,
      tunnelUrl: this.tunnelState === 'running' ? this.tunnelUrl : '',
      lanIps: getLanIpv4Addresses().filter((x) => !x.isVirtual).slice(0, 3).map((x) => `http://${x.ip}:${this.port}`),
      activeRunCount: activeRuns.length,
      activeRuns
    };
  }

  async _warmMetadataCache(force = false) {
    if (!force && this._cachedModels && Date.now() - this._cacheWarmedAt < 5 * 60_000) return;
    if (this._warmInFlight) return this._warmInFlight;
    this._warmInFlight = (async () => {
      try {
        const settings = this.storage.getSettings();
        const am = this._getAccounts();
        const authCheck = await am.ensureActiveAuthReady().catch(() => ({ ok: true }));
        const canQueryAuthed = Boolean(authCheck && authCheck.ok);
        const [models, agyVersion, quota] = await Promise.all([
          canQueryAuthed ? listModels(settings.customAgyPath).catch(() => this._cachedModels || []) : Promise.resolve(this._cachedModels || []),
          getAgyVersion(settings.customAgyPath).catch(() => this._cachedVersion || ''),
          canQueryAuthed
            ? am.refreshActiveQuota({ forceKeyring: false, allowCliFallback: true }).catch(() => this._cachedQuota)
            : Promise.resolve(this._cachedQuota)
        ]);
        if (Array.isArray(models) && models.length > 0) {
          this._cachedModels = models;
          this.broadcastWs({ event: 'models:updated', models });
        }
        if (agyVersion) this._cachedVersion = agyVersion;
        if (quota) {
          this._cachedQuota = quota;
          this.broadcastWs({ event: 'quota:updated', quota });
        }
        this._cacheWarmedAt = Date.now();
      } finally {
        this._warmInFlight = null;
      }
    })();
    return this._warmInFlight;
  }

  _defaultBuildConversationList() {
    const merged = new Map();
    const hidden = this.storage.getHiddenCliIds();
    const sideCliIds = typeof this.storage.getSideChatCliIds === 'function' ? this.storage.getSideChatCliIds() : new Set();
    if (this.sideChatManager?.liveRuns) {
      for (const ctx of this.sideChatManager.liveRuns.values()) {
        const scid = ctx?.thread?.sideCliConvId;
        if (scid) sideCliIds.add(scid);
      }
    }
    const liveLocalToCli = new Map();
    for (const ctx of this.liveRuns.values()) {
      const localId = ctx?.convId || ctx?.conv?.id;
      const cliId = ctx?.conv?.conversationId;
      if (localId && cliId && localId !== cliId) {
        liveLocalToCli.set(localId, cliId);
      }
    }
    const settings = this.storage.getSettings();
    for (const c of scanCliConversations(80, '', { excludeIds: sideCliIds })) {
      if (!hidden.has(c.id) && !sideCliIds.has(c.id)) merged.set(c.id, c);
    }
    for (const [id, meta] of Object.entries(this.storage.getAllConversationMeta())) {
      const effectiveCliId = meta.conversationId || liveLocalToCli.get(id) || null;
      if (sideCliIds.has(id) || (effectiveCliId && sideCliIds.has(effectiveCliId))) continue;
      const existing = merged.get(id) || (effectiveCliId ? merged.get(effectiveCliId) : null);
      if (existing && effectiveCliId && effectiveCliId !== id) merged.delete(effectiveCliId);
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

  _defaultGetConversationFull(id) {
    const settings = this.storage.getSettings();
    const meta = this.storage.getConversationMeta(id);
    const saved = this.storage.loadConversationFile(id);
    const convId = saved?.conversationId || meta?.conversationId || id;
    if (
      saved &&
      !saved.conversationId &&
      Array.isArray(saved.messages) &&
      saved.messages.length === 0 &&
      (saved.forkContextSeed || saved.handoffFrom)
    ) {
      return {
        ...saved,
        ...(meta || {}),
        id,
        conversationId: null,
        messages: []
      };
    }
    const hasCliId = Boolean(convId && /^[0-9a-f-]{20,}$/i.test(convId));
    const cliData = hasCliId ? loadCliTranscript(convId) : null;
    if (saved && Array.isArray(saved.messages) && saved.messages.length > 0) {
      const cliIsNewer =
        cliData && cliData.messages.length > saved.messages.length && cliData.mtimeMs > (saved.updatedAt || 0) + 2000;
      if (cliIsNewer) {
        return { ...saved, ...(meta || {}), conversationId: convId, messages: cliData.messages, updatedAt: Math.max(saved.updatedAt || 0, cliData.mtimeMs) };
      }
      return { ...saved, ...(meta || {}), messages: saved.messages };
    }
    const messages = cliData ? cliData.messages : [];
    return {
      id,
      conversationId: hasCliId ? convId : null,
      title: meta?.title || (messages[0]?.text?.replace(/\s+/g, ' ').slice(0, 48) || (hasCliId ? 'CLI 对话' : '新对话')),
      model: meta?.model || cliData?.model || settings.model,
      cwd: meta?.cwd || cliData?.cwd || settings.cwd,
      addDirs: Array.isArray(meta?.addDirs) ? meta.addDirs : [],
      pinned: Boolean(meta?.pinned),
      source: meta?.source || (hasCliId ? 'cli' : 'desktop'),
      createdAt: meta?.createdAt || (cliData?.createdAt ? Date.parse(cliData.createdAt) || Date.now() : Date.now()),
      updatedAt: meta?.updatedAt || cliData?.mtimeMs || Date.now(),
      messages
    };
  }

  getToken() {
    const s = this.storage.getSettings();
    if (!s.remoteToken || s.remoteToken.length < 16) {
      const tok = crypto.randomBytes(16).toString('hex');
      this.storage.updateSettings({ remoteToken: tok });
      return tok;
    }
    return s.remoteToken;
  }

  resetToken() {
    const nextToken = crypto.randomBytes(16).toString('hex');
    this.storage.updateSettings({ remoteToken: nextToken });
    // Disconnect all existing WebSocket clients immediately
    for (const client of this.wsClients.values()) {
      try {
        client.socket.write(buildWsFrame(0x8, Buffer.alloc(0)));
        client.socket.destroy();
      } catch {}
    }
    this.wsClients.clear();
    this._emitStatusChanged();
    return nextToken;
  }

  _extractAuthToken(req, urlObj) {
    const auth = req.headers['authorization'] || '';
    if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
    if (req.headers['x-ag-token']) return String(req.headers['x-ag-token']).trim();
    const qTok = urlObj?.searchParams?.get('token');
    if (qTok) return qTok.trim();
    return '';
  }

  _isLoopbackAddress(addr) {
    const raw = String(addr || '').trim();
    return raw === '127.0.0.1' || raw === '::1' || raw === '::ffff:127.0.0.1';
  }

  _getClientIp(req) {
    const raw = String(req?.socket?.remoteAddress || 'unknown').trim();
    if (this._isLoopbackAddress(raw)) {
      const cfIp = String(req?.headers?.['cf-connecting-ip'] || '').trim();
      if (cfIp) return cfIp.replace(/^::ffff:/, '').slice(0, 64);
      const xff = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
      if (xff) return xff.replace(/^::ffff:/, '').slice(0, 64);
    }
    return raw.replace(/^::ffff:/, '') || 'unknown';
  }

  _cleanupAuthFailures(now = Date.now()) {
    for (const [ip, rec] of this.authFailures.entries()) {
      if (!rec) {
        this.authFailures.delete(ip);
        continue;
      }
      rec.timestamps = Array.isArray(rec.timestamps)
        ? rec.timestamps.filter((ts) => now - ts <= this.authWindowMs)
        : [];
      if (rec.blockedUntil > 0 && rec.blockedUntil <= now) {
        rec.blockedUntil = 0;
        rec.alerted = false;
      }
      if (rec.blockedUntil === 0 && rec.timestamps.length === 0) {
        this.authFailures.delete(ip);
      }
    }
    while (this.authFailures.size > this.authFailuresMaxEntries) {
      const oldestKey = this.authFailures.keys().next().value;
      if (oldestKey === undefined) break;
      this.authFailures.delete(oldestKey);
    }
  }

  _checkAuthRateLimit(req) {
    const ip = this._getClientIp(req);
    const rec = this.authFailures.get(ip);
    const now = Date.now();
    if (!rec) return { blocked: false, retryAfterSec: 0, ip };
    if (rec.blockedUntil > now) {
      return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((rec.blockedUntil - now) / 1000)), ip };
    }
    if (rec.blockedUntil > 0 && rec.blockedUntil <= now) {
      rec.blockedUntil = 0;
      rec.timestamps = [];
      rec.alerted = false;
      this.authFailures.delete(ip);
    }
    return { blocked: false, retryAfterSec: 0, ip };
  }

  _recordAuthFailure(req) {
    const now = Date.now();
    if (this.authFailures.size >= this.authFailuresMaxEntries) {
      this._cleanupAuthFailures(now);
    }
    const ip = this._getClientIp(req);
    const rec = this.authFailures.get(ip) || { timestamps: [], blockedUntil: 0, alerted: false };
    rec.timestamps = rec.timestamps.filter((ts) => now - ts <= this.authWindowMs);
    rec.timestamps.push(now);
    if (rec.timestamps.length >= this.authMaxFailures) {
      rec.blockedUntil = now + this.authLockoutMs;
      if (!rec.alerted) {
        rec.alerted = true;
        this.onDesktopSync({
          type: 'bridge:security-alert',
          ip,
          failures: rec.timestamps.length,
          retryAfterSec: Math.ceil(this.authLockoutMs / 1000)
        });
        this._emitStatusChanged();
      }
    }
    if (this.authFailures.has(ip)) this.authFailures.delete(ip);
    this.authFailures.set(ip, rec);
    if (this.authFailures.size > this.authFailuresMaxEntries) {
      this._cleanupAuthFailures(now);
    }
    return rec;
  }

  _clearAuthFailureForIp(ip) {
    if (ip && this.authFailures.has(ip)) {
      this.authFailures.delete(ip);
    }
  }

  getBlockedIps() {
    const now = Date.now();
    const list = [];
    for (const [ip, rec] of this.authFailures.entries()) {
      if (rec.blockedUntil > now) {
        list.push({ ip, retryAfterSec: Math.max(1, Math.ceil((rec.blockedUntil - now) / 1000)) });
      }
    }
    return list;
  }

  clearBlockedIps() {
    const count = this.getBlockedIps().length;
    this.authFailures.clear();
    this._emitStatusChanged();
    return { ok: true, cleared: count };
  }

  _isAuthorized(req, urlObj) {
    const ok = safeTokenEqual(this._extractAuthToken(req, urlObj), this.getToken());
    if (ok) this._clearAuthFailureForIp(this._getClientIp(req));
    return ok;
  }

  getStatus(preferredBaseUrl = '') {
    const s = this.storage.getSettings();
    const token = this.getToken();
    const port = Number(s.remotePort) || 3789;
    const lanIps = getLanIpv4Addresses();
    const primaryIp = lanIps[0]?.ip || '127.0.0.1';
    const publicUrl = String(s.remotePublicUrl || '').trim().replace(/\/+$/, '');
    const selectedBase = preferredBaseUrl
      ? preferredBaseUrl.replace(/\/+$/, '')
      : (this.tunnelUrl || publicUrl || `http://${primaryIp}:${port}`);
    const pairUrl = `${selectedBase}/?token=${encodeURIComponent(token)}`;
    const deepLinkUrl = `antigravity://pair?url=${encodeURIComponent(selectedBase)}&token=${encodeURIComponent(token)}`;
    const apkExists = fs.existsSync(APK_PATH);
    let apkSize = 0;
    if (apkExists) {
      try { apkSize = fs.statSync(APK_PATH).size; } catch {}
    }
    const apkDownloadUrl = `${selectedBase}/download/app.apk?token=${encodeURIComponent(token)}`;

    let qrSvg = '';
    let apkQrSvg = '';
    const qrKey = `${pairUrl}::${apkDownloadUrl}::${apkExists ? 1 : 0}`;
    if (this._qrCache && this._qrCache.key === qrKey) {
      qrSvg = this._qrCache.qrSvg;
      apkQrSvg = this._qrCache.apkQrSvg;
    } else {
      try {
        qrSvg = generateQrSvg(pairUrl, { quiet: 3 });
        if (apkExists) apkQrSvg = generateQrSvg(apkDownloadUrl, { quiet: 3 });
        this._qrCache = { key: qrKey, qrSvg, apkQrSvg };
      } catch {}
    }

    const clients = Array.from(this.wsClients.values()).map((c) => ({
      id: c.id,
      ip: c.ip,
      ua: c.ua,
      connectedAt: c.connectedAt
    }));

    return {
      running: this.running,
      enabled: s.remoteEnabled !== false,
      port: this.running ? this.port : port,
      token,
      hostname: os.hostname(),
      lanIps,
      publicUrl,
      tunnelToken: String(s.remoteTunnelToken || '').trim(),
      autoTunnel: Boolean(s.remoteAutoTunnel),
      tunnel: {
        state: this.tunnelState,
        url: this.tunnelUrl,
        error: this.tunnelError,
        isNamed: Boolean(String(s.remoteTunnelToken || '').trim()),
        binaryFound: Boolean(findCloudflaredBinary()),
        reconnecting: this.tunnelState === 'reconnecting',
        retryCount: this._tunnelRetryCount
      },
      selectedBase,
      pairUrl,
      deepLinkUrl,
      apkExists,
      apkPath: APK_PATH,
      apkSize,
      apkDownloadUrl,
      qrSvg,
      apkQrSvg,
      clientCount: clients.length,
      clients,
      blockedIps: this.getBlockedIps(),
      error: this.lastError
    };
  }

  _emitStatusChanged() {
    this.onDesktopSync({
      type: 'bridge:status',
      running: this.running,
      clientCount: this.wsClients.size,
      tunnelState: this.tunnelState,
      tunnelUrl: this.tunnelUrl
    });
  }

  _scheduleTunnelReconnect(reason = '') {
    if (!this._tunnelDesired || !this.running) return;
    if (this._tunnelRetryTimer) return;
    const maxRetries = 12;
    if (this._tunnelRetryCount >= maxRetries) {
      this.tunnelState = 'error';
      this.tunnelError = reason || '公网隧道多次重连失败，请检查网络后手动开启';
      this._emitStatusChanged();
      return;
    }
    const delays = [3000, 6000, 12000, 20000, 30000];
    const delayMs = delays[Math.min(this._tunnelRetryCount, delays.length - 1)];
    this._tunnelRetryCount += 1;
    this.tunnelState = 'reconnecting';
    this.tunnelUrl = '';
    this.tunnelError = `隧道意外断开，${Math.round(delayMs / 1000)}秒后自动重连（第 ${this._tunnelRetryCount} 次）…`;
    this._emitStatusChanged();
    this._tunnelRetryTimer = setTimeout(() => {
      this._tunnelRetryTimer = null;
      if (!this._tunnelDesired || !this.running) return;
      this.startTunnel({ isAutoRetry: true }).catch(() => {});
    }, delayMs);
  }

  handleSystemResume() {
    if (this._resumeTimer) clearTimeout(this._resumeTimer);
    this._resumeTimer = setTimeout(async () => {
      this._resumeTimer = null;
      const s = this.storage.getSettings();
      if (s.remoteEnabled !== false && !this.running) {
        await this.start(s.remotePort).catch(() => {});
      }
      if (this.running && (this._tunnelDesired || s.remoteAutoTunnel)) {
        if (!this.tunnelProc || this.tunnelState !== 'running') {
          this._tunnelRetryCount = 0;
          this.startTunnel({ isAutoRetry: true }).catch(() => {});
        }
      }
    }, 2500);
  }

  kickClient(clientId) {
    const cid = String(clientId || '').trim();
    const client = this.wsClients.get(cid);
    if (!client) return { ok: false, kicked: false, error: '设备已离线' };
    try {
      client.socket.write(buildWsFrame(0x8, Buffer.alloc(0)));
    } catch {}
    try {
      client.socket.destroy();
    } catch {}
    this.wsClients.delete(cid);
    this._emitStatusChanged();
    return { ok: true, kicked: true, clientCount: this.wsClients.size };
  }

  async startTunnel(opts = {}) {
    const isAutoRetry = Boolean(opts && opts.isAutoRetry);
    if (!this.running) {
      const started = await this.start();
      if (!started.ok) return { ok: false, error: started.error || '本地桥接服务启动失败' };
    }
    if (this.tunnelState === 'running' && this.tunnelUrl && this.tunnelProc) {
      return { ok: true, url: this.tunnelUrl };
    }
    const bin = findCloudflaredBinary();
    if (!bin) {
      this._tunnelDesired = false;
      this.tunnelState = 'error';
      this.tunnelError = '未找到 bin/cloudflared.exe，请先下载 cloudflared';
      this._emitStatusChanged();
      return { ok: false, error: this.tunnelError };
    }

    const s = this.storage.getSettings();
    const namedToken = String(s.remoteTunnelToken || '').trim();
    const namedPublicUrl = String(s.remotePublicUrl || '').trim().replace(/\/+$/, '');

    if (this._tunnelRetryTimer) {
      clearTimeout(this._tunnelRetryTimer);
      this._tunnelRetryTimer = null;
    }
    this.stopTunnel(false, false);
    this._tunnelDesired = true;
    if (!isAutoRetry) this._tunnelRetryCount = 0;
    this.tunnelState = isAutoRetry ? 'reconnecting' : 'starting';
    this.tunnelUrl = '';
    this.tunnelError = '';
    this._emitStatusChanged();

    return new Promise((resolve) => {
      let settled = false;
      let logTail = '';
      const args = namedToken
        ? ['tunnel', '--no-autoupdate', '--protocol', 'http2', 'run', '--token', namedToken]
        : ['tunnel', '--url', `http://127.0.0.1:${this.port}`, '--no-autoupdate', '--protocol', 'http2'];

      const child = spawn(bin, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      this.tunnelProc = child;

      const finish = (ok, errMsg = '') => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutTimer);
        if (ok) {
          this._tunnelRetryCount = 0;
          this.tunnelState = 'running';
          this.tunnelError = '';
          this._emitStatusChanged();
          resolve({ ok: true, url: this.tunnelUrl });
        } else {
          this.tunnelState = 'error';
          this.tunnelError = errMsg || '公网隧道建立失败';
          this._emitStatusChanged();
          if (this._tunnelDesired && this.running) {
            this._scheduleTunnelReconnect(this.tunnelError);
          }
          resolve({ ok: false, error: this.tunnelError });
        }
      };

      const timeoutTimer = setTimeout(() => {
        if (!settled) {
          this.stopTunnel(false, false);
          finish(false, '建立 Cloudflare 隧道超时，请检查电脑网络连接');
        }
      }, 28_000);

      const inspectChunk = (chunk) => {
        const text = chunk.toString('utf8');
        logTail = (logTail + text).slice(-1500);
        if (namedToken) {
          if (/Registered tunnel connection|Connection [a-f0-9-]+ registered/i.test(text) && !settled) {
            this.tunnelUrl = namedPublicUrl || '';
            finish(true);
          }
          return;
        }
        const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
        if (m && !this.tunnelUrl) {
          this.tunnelUrl = m[0].replace(/\/+$/, '');
          finish(true);
        }
      };

      child.stdout.on('data', inspectChunk);
      child.stderr.on('data', inspectChunk);

      child.on('error', (err) => {
        if (this.tunnelProc === child) this.tunnelProc = null;
        finish(false, `无法启动 cloudflared: ${err.message}`);
      });

      child.on('close', (code) => {
        if (this.tunnelProc === child) this.tunnelProc = null;
        if (!settled) {
          finish(false, `cloudflared 异常退出 (code ${code})`);
        } else if (this._tunnelDesired && this.running) {
          this._scheduleTunnelReconnect(`cloudflared 连接中断 (code ${code})`);
        } else if (this.tunnelState === 'running' || this.tunnelState === 'reconnecting') {
          this.tunnelState = 'idle';
          this.tunnelUrl = '';
          this._emitStatusChanged();
        }
      });
    });
  }

  stopTunnel(emit = true, userInitiated = true) {
    if (userInitiated) {
      this._tunnelDesired = false;
      this._tunnelRetryCount = 0;
    }
    if (this._tunnelRetryTimer) {
      clearTimeout(this._tunnelRetryTimer);
      this._tunnelRetryTimer = null;
    }
    const proc = this.tunnelProc;
    this.tunnelProc = null;
    if (proc) {
      try {
        if (process.platform === 'win32' && proc.pid) {
          const tk = spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
          tk.on('error', () => {});
        } else {
          proc.kill('SIGTERM');
        }
      } catch {
        try { proc.kill(); } catch {}
      }
    }
    this.tunnelState = 'idle';
    this.tunnelUrl = '';
    this.tunnelError = '';
    if (emit) this._emitStatusChanged();
  }

  async start(portOverride) {
    const s = this.storage.getSettings();
    const targetPort = Number(portOverride || s.remotePort) || 3789;
    if (this.running && this.port === targetPort) {
      return { ok: true, port: this.port };
    }
    if (this.running) {
      await this.stop();
    }

    this.lastError = '';
    return new Promise((resolve) => {
      const srv = http.createServer((req, res) => {
        this._handleHttp(req, res).catch((err) => {
          if (!res.headersSent) {
            this._sendJson(res, 500, { ok: false, error: err?.message || 'Internal Server Error' });
          }
        });
      });

      srv.on('upgrade', (req, socket, head) => {
        this._handleWsUpgrade(req, socket, head);
      });

      srv.on('error', (err) => {
        this.lastError = err.code === 'EADDRINUSE' ? `端口 ${targetPort} 已被占用，请更换端口` : err.message;
        this.running = false;
        this.server = null;
        this._emitStatusChanged();
        resolve({ ok: false, error: this.lastError });
      });

      srv.listen(targetPort, '0.0.0.0', () => {
        this.server = srv;
        this.port = targetPort;
        this.running = true;
        this.lastError = '';
        this._startHeartbeat();
        if (this._authCleanupTimer) clearInterval(this._authCleanupTimer);
        this._authCleanupTimer = setInterval(() => this._cleanupAuthFailures(), 60_000);
        if (typeof this._authCleanupTimer.unref === 'function') this._authCleanupTimer.unref();
        this._warmMetadataCache(false).catch(() => {});
        this._emitStatusChanged();
        resolve({ ok: true, port: targetPort });
      });
    });
  }

  async stop() {
    this._stopAllSwarmWatchers();
    if (this._authCleanupTimer) {
      clearInterval(this._authCleanupTimer);
      this._authCleanupTimer = null;
    }
    if (this._resumeTimer) {
      clearTimeout(this._resumeTimer);
      this._resumeTimer = null;
    }
    this.stopTunnel(false, true);
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of this.wsClients.values()) {
      try {
        client.socket.write(buildWsFrame(0x8, Buffer.alloc(0)));
        client.socket.destroy();
      } catch {}
    }
    this.wsClients.clear();
    if (!this.server) {
      this.running = false;
      this._emitStatusChanged();
      return;
    }
    const srv = this.server;
    this.server = null;
    this.running = false;
    await new Promise((resolve) => srv.close(() => resolve()));
    this._emitStatusChanged();
  }

  _startHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [cid, client] of this.wsClients.entries()) {
        if (now - client.lastPongAt > 70_000) {
          try { client.socket.destroy(); } catch {}
          this.wsClients.delete(cid);
          changed = true;
          continue;
        }
        try {
          client.socket.write(buildWsFrame(0x9, Buffer.alloc(0)));
        } catch {
          try { client.socket.destroy(); } catch {}
          this.wsClients.delete(cid);
          changed = true;
        }
      }
      if (changed) this._emitStatusChanged();
    }, 25_000);
  }

  // =========================================================================
  // WebSocket Server (RFC 6455)
  // =========================================================================
  _handleWsUpgrade(req, socket) {
    let urlObj;
    try {
      urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    if (urlObj.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    const rlWs = this._checkAuthRateLimit(req);
    if (rlWs.blocked) {
      socket.write(`HTTP/1.1 429 Too Many Requests\r\nRetry-After: ${rlWs.retryAfterSec}\r\n\r\n`);
      socket.destroy();
      return;
    }
    if (!this._isAuthorized(req, urlObj)) {
      this._recordAuthFailure(req);
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = crypto.createHash('sha1').update(key + WS_MAGIC_GUID).digest('base64');
    try {
      socket.setNoDelay(true);
      socket.setTimeout(0);
    } catch {}
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        ''
      ].join('\r\n')
    );

    const clientId = uid('ws');
    const ip = this._getClientIp(req);
    const ua = String(req.headers['user-agent'] || '').slice(0, 100);
    const client = {
      id: clientId,
      socket,
      ip,
      ua,
      connectedAt: Date.now(),
      lastPongAt: Date.now(),
      buf: Buffer.alloc(0),
      fragOpcode: 0,
      fragChunks: [],
      fragLen: 0
    };
    this.wsClients.set(clientId, client);
    this._emitStatusChanged();

    // Send hello with active live run snapshots immediately
    this._sendWs(client, {
      event: 'hello',
      hostname: os.hostname(),
      clientCount: this.wsClients.size,
      activeRuns: this._getActiveRunsSummary()
    });

    socket.on('data', (chunk) => {
      client.lastPongAt = Date.now();
      client.buf = client.buf.length === 0 ? chunk : Buffer.concat([client.buf, chunk]);
      this._drainWsFrames(client);
    });

    const cleanup = () => {
      client.buf = Buffer.alloc(0);
      client.fragChunks = [];
      client.fragLen = 0;
      if (this.wsClients.delete(clientId)) {
        this._emitStatusChanged();
      }
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  }

  _closeWsWithCode(client, code = 1009) {
    const closeBody = Buffer.alloc(2);
    closeBody.writeUInt16BE(code, 0);
    try {
      client.socket.write(buildWsFrame(0x8, closeBody));
      client.socket.end();
    } catch {}
    try {
      client.socket.destroy();
    } catch {}
    client.buf = Buffer.alloc(0);
    client.fragOpcode = 0;
    client.fragChunks = [];
    client.fragLen = 0;
    if (this.wsClients.delete(client.id)) {
      this._emitStatusChanged();
    }
  }

  _handleWsMessage(client, opcode, payload) {
    if (opcode !== 0x1) return;
    try {
      const msg = JSON.parse(payload.toString('utf8'));
      if (msg && msg.type === 'ping') {
        this._sendWs(client, { event: 'pong', ts: Date.now() });
      }
    } catch {}
  }

  _drainWsFrames(client) {
    while (client.buf.length >= 2) {
      const b0 = client.buf[0];
      const b1 = client.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (client.buf.length < 4) return;
        payloadLen = client.buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (client.buf.length < 10) return;
        const bigLen = client.buf.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_WS_PAYLOAD)) {
          this._closeWsWithCode(client, 1009);
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_WS_PAYLOAD) {
        this._closeWsWithCode(client, 1009);
        return;
      }

      const maskBytes = masked ? 4 : 0;
      if (client.buf.length < offset + maskBytes + payloadLen) return;

      const maskKey = masked ? client.buf.subarray(offset, offset + 4) : null;
      const payload = Buffer.from(client.buf.subarray(offset + maskBytes, offset + maskBytes + payloadLen));
      const nextOffset = offset + maskBytes + payloadLen;
      client.buf = nextOffset >= client.buf.length ? Buffer.alloc(0) : client.buf.subarray(nextOffset);

      if (masked && maskKey) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= maskKey[i % 4];
        }
      }

      // Control frames (Close=0x8, Ping=0x9, Pong=0xA) can interleave fragmented messages
      if (opcode === 0x8) {
        try {
          client.socket.write(buildWsFrame(0x8, Buffer.alloc(0)));
          client.socket.end();
        } catch {}
        return;
      }
      if (opcode === 0x9) {
        try { client.socket.write(buildWsFrame(0xA, payload)); } catch {}
        continue;
      }
      if (opcode === 0xA) {
        client.lastPongAt = Date.now();
        continue;
      }

      // Data frames (0x1 text, 0x2 binary, 0x0 continuation)
      if (opcode === 0x1 || opcode === 0x2) {
        if (!fin) {
          client.fragOpcode = opcode;
          client.fragChunks = [payload];
          client.fragLen = payload.length;
        } else {
          client.fragOpcode = 0;
          client.fragChunks = [];
          client.fragLen = 0;
          this._handleWsMessage(client, opcode, payload);
        }
      } else if (opcode === 0x0) {
        if (!client.fragOpcode) {
          // Unexpected continuation frame; drop safely
          continue;
        }
        if (client.fragLen + payload.length > MAX_WS_PAYLOAD) {
          this._closeWsWithCode(client, 1009);
          return;
        }
        client.fragChunks.push(payload);
        client.fragLen += payload.length;
        if (fin) {
          const fullOpcode = client.fragOpcode;
          const fullPayload = Buffer.concat(client.fragChunks, client.fragLen);
          client.fragOpcode = 0;
          client.fragChunks = [];
          client.fragLen = 0;
          this._handleWsMessage(client, fullOpcode, fullPayload);
        }
      }
    }
  }

  _sendWs(client, obj) {
    if (!client || client.socket.destroyed) return;
    try {
      client.socket.write(buildWsFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8')));
    } catch {
      try { client.socket.destroy(); } catch {}
      if (this.wsClients.delete(client.id)) {
        this._emitStatusChanged();
      }
    }
  }

  broadcastWs(obj) {
    if (this.wsClients.size === 0) return;
    const isNonCriticalStream = obj && (obj.event === 'run:event' || obj.event === 'sidechat:event');
    const frame = buildWsFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8'));
    let removed = false;
    for (const [cid, client] of this.wsClients.entries()) {
      if (client.socket.destroyed) {
        this.wsClients.delete(cid);
        removed = true;
        continue;
      }
      if (isNonCriticalStream && client.socket.writableLength > WS_BACKPRESSURE_LIMIT) {
        continue;
      }
      try {
        client.socket.write(frame);
      } catch {
        try { client.socket.destroy(); } catch {}
        this.wsClients.delete(cid);
        removed = true;
      }
    }
    if (removed) {
      this._emitStatusChanged();
    }
  }

  _findLiveRun(id) {
    if (!id) return null;
    const direct = this.liveRuns.get(id);
    if (direct) return direct;
    for (const ctx of this.liveRuns.values()) {
      if (ctx.conv?.conversationId && ctx.conv.conversationId === id) {
        return ctx;
      }
    }
    return null;
  }

  _recordCompletedRun(entry) {
    if (!entry || !entry.runId) return;
    this.recentCompleted = this.recentCompleted.filter((x) => x.runId !== entry.runId);
    this.recentCompleted.push({
      runId: entry.runId,
      convId: entry.convId,
      conversationId: entry.conversationId || null,
      origin: entry.origin || 'mobile',
      title: entry.title || '对话',
      preview: entry.preview || '电脑端已执行完毕，点击查看结果',
      error: entry.error || '',
      cancelled: Boolean(entry.cancelled),
      completedAt: Date.now()
    });
    if (this.recentCompleted.length > 20) {
      this.recentCompleted = this.recentCompleted.slice(-20);
    }
  }

  _getActiveRunsSummary() {
    const out = {};
    for (const [convId, ctx] of this.liveRuns.entries()) {
      out[convId] = {
        runId: ctx.runId,
        convId,
        conversationId: ctx.conv?.conversationId || null,
        origin: ctx.origin,
        startedAt: ctx.startedAt,
        title: ctx.conv?.title || '新对话',
        msg: sanitizeMsgForWire(ctx.msg)
      };
    }
    return out;
  }

  markConversationDeleted(id) {
    if (!id) return;
    const live = this._findLiveRun(id);
    if (live) {
      this.deletedConvIds.add(live.convId);
      if (live.conv?.conversationId) this.deletedConvIds.add(live.conv.conversationId);
      this.runner.stopRun(live.runId);
      if (live._broadcastTimer) {
        clearTimeout(live._broadcastTimer);
        live._broadcastTimer = null;
      }
      live._pendingBroadcast = false;
      this.liveRuns.delete(live.convId);
      this.runIdToConvId.delete(live.runId);
      this.queues.delete(live.convId);
    }
    this.deletedConvIds.add(id);
    this.queues.delete(id);
    while (this.deletedConvIds.size > 1000) {
      const oldest = this.deletedConvIds.values().next().value;
      if (oldest === undefined) break;
      this.deletedConvIds.delete(oldest);
    }
  }

  _isRunStillOwned(convId, runId, cliConvId = '') {
    if (this.deletedConvIds.has(convId)) return false;
    if (cliConvId && this.deletedConvIds.has(cliConvId)) return false;
    const current = this.liveRuns.get(convId);
    return Boolean(current && current.runId === runId);
  }

  _getAllowedPreviewRoots(convId = '') {
    const settings = this.storage.getSettings();
    const roots = [
      settings.cwd,
      this.storage.imagesDir,
      this.storage.uploadsDir,
      this.brainDir || getBrainDir()
    ];
    const addConvRoots = (c) => {
      if (!c || typeof c !== 'object') return;
      if (c.cwd) roots.push(c.cwd);
      if (Array.isArray(c.addDirs)) {
        for (const d of c.addDirs) roots.push(d);
      }
    };
    const lookupIds = [convId, this.activeConvId].filter((x, i, a) => x && a.indexOf(x) === i);
    for (const cid of lookupIds) {
      const live = this._findLiveRun(cid);
      if (live?.conv) {
        addConvRoots(live.conv);
      } else {
        const meta = this.storage.getConversationMeta(cid);
        if (meta) addConvRoots(meta);
        else {
          try {
            const full = this.getConversationFull(cid);
            if (full) addConvRoots(full);
          } catch {}
        }
      }
    }
    for (const ctx of this.liveRuns.values()) {
      addConvRoots(ctx.conv);
    }
    if (typeof this.getExtraPreviewRoots === 'function') {
      try {
        const extra = this.getExtraPreviewRoots();
        if (Array.isArray(extra)) {
          for (const r of extra) roots.push(r);
        }
      } catch {}
    }
    return roots.filter((r) => typeof r === 'string' && r.trim());
  }

  _getDenyPreviewRoots() {
    return [
      this.storage.stateFile,
      this.storage.convsDir,
      path.join(this.storage.dataDir, 'accounts.json'),
      path.join(os.homedir(), '.ssh'),
      path.join(os.homedir(), '.gnupg'),
      path.join(os.homedir(), '.aws'),
      path.join(os.homedir(), '.kube')
    ];
  }

  _drainQueue(convId, { cancelled = false, error = '' } = {}) {
    if (!convId || this.deletedConvIds.has(convId)) {
      if (convId) this.queues.delete(convId);
      return false;
    }
    if (cancelled || error) return false;
    if (this._findLiveRun(convId)) return false;
    const q = this.queues.get(convId);
    if (!Array.isArray(q) || q.length === 0) return false;

    const next = q.shift();
    if (q.length === 0) this.queues.delete(convId);
    this.broadcastWs({ event: 'queue:updated', convId, queue: q || [] });
    this.dispatchMobilePrompt({
      convId,
      prompt: next.text,
      displayText: next.displayText || '',
      attachments: next.attachments || [],
      ...(next.options || {})
    }).catch(() => {});
    return true;
  }

  // =========================================================================
  // Bidirectional Desktop <-> Mobile Run Mirroring
  // =========================================================================
  registerDesktopRun(payload) {
    const { runId, convId, conversationId, prompt, model, cwd } = payload || {};
    if (!runId || !convId) return { ok: false, error: '缺少 runId 或 convId' };
    if (this.deletedConvIds.has(convId) || (conversationId && this.deletedConvIds.has(conversationId))) {
      return { ok: false, error: '该对话已被删除' };
    }
    const existing = this._findLiveRun(convId) || (conversationId ? this._findLiveRun(conversationId) : null);
    if (existing) {
      return {
        ok: false,
        conflict: true,
        activeRunId: existing.runId,
        activeOrigin: existing.origin,
        error:
          existing.origin === 'mobile'
            ? '该对话正在手机端运行中，请等待完成或先停止当前任务'
            : '该对话已有任务正在运行中，请等待完成'
      };
    }

    this.activeConvId = convId;
    const existingConv = this.getConversationFull(convId) || {
      id: convId,
      conversationId: conversationId || null,
      title: String(prompt || '新对话').replace(/\s+/g, ' ').slice(0, 44),
      model,
      cwd,
      messages: []
    };
    if (conversationId && !existingConv.conversationId) {
      existingConv.conversationId = conversationId;
    }
    const existingMsgs = Array.isArray(existingConv.messages) ? existingConv.messages : [];
    const lastExistingUser = [...existingMsgs].reverse().find((m) => m && m.role === 'user');
    const userMsg =
      lastExistingUser && (!prompt || lastExistingUser.text === prompt || lastExistingUser.displayText === prompt)
        ? sanitizeMsgForWire(lastExistingUser)
        : {
            id: `desk-u-${runId}`,
            role: 'user',
            text: String(prompt || ''),
            displayText: String(prompt || ''),
            timestamp: Date.now()
          };
    const msg = {
      id: `desk-a-${runId}`,
      role: 'assistant',
      text: '',
      tools: [],
      blocks: [],
      model: model || existingConv.model || '',
      streaming: true,
      statusText: '电脑端正在执行...',
      usage: null,
      duration: null,
      error: null,
      timestamp: Date.now(),
      _stepUsage: {}
    };
    const ctx = {
      runId,
      convId,
      origin: 'desktop',
      conv: existingConv,
      userMsg,
      msg,
      startedAt: Date.now(),
      _broadcastTimer: null,
      _pendingBroadcast: false
    };
    this.liveRuns.set(convId, ctx);
    this.runIdToConvId.set(runId, convId);
    this.broadcastWs({
      event: 'run:started',
      convId,
      conversationId: existingConv.conversationId || null,
      runId,
      origin: 'desktop',
      title: existingConv.title,
      prompt: String(prompt || ''),
      userMsg,
      assistantMsg: sanitizeMsgForWire(msg)
    });
    return { ok: true };
  }

  mirrorDesktopEvent(runId, type, data) {
    const convId = this.runIdToConvId.get(runId);
    if (!convId) return;
    const ctx = this.liveRuns.get(convId);
    if (!ctx || ctx.origin !== 'desktop') return;

    if (this.deletedConvIds.has(convId) || (ctx.conv?.conversationId && this.deletedConvIds.has(ctx.conv.conversationId))) {
      if (ctx._broadcastTimer) {
        clearTimeout(ctx._broadcastTimer);
        ctx._broadcastTimer = null;
      }
      ctx._pendingBroadcast = false;
      this.liveRuns.delete(convId);
      this.runIdToConvId.delete(runId);
      return;
    }

    this._applyRunEventToMsg(ctx, type, data);
    if (type === 'done') {
      if (ctx._broadcastTimer) {
        clearTimeout(ctx._broadcastTimer);
        ctx._broadcastTimer = null;
      }
      ctx._pendingBroadcast = false;
      this.liveRuns.delete(convId);
      this.runIdToConvId.delete(runId);

      const cancelled = Boolean(data?.result?.cancelled ?? data?.cancelled);
      const snapMsg = sanitizeMsgForWire(ctx.msg);
      const preview = buildReplyPreview(ctx.msg);

      // Sync latest finished Desktop turn to disk before draining any queued Mobile prompts
      const queuedList = this.queues.get(convId);
      if (!cancelled && !ctx.msg.error && Array.isArray(queuedList) && queuedList.length > 0) {
        try {
          const latestConv = this.getConversationFull(convId) || ctx.conv;
          if (latestConv) {
            if (ctx.conv?.conversationId) latestConv.conversationId = ctx.conv.conversationId;
            const msgs = Array.isArray(latestConv.messages) ? latestConv.messages.map(sanitizeMsgForWire) : [];
            const idx = msgs.findIndex((m) => m && m.id === snapMsg.id);
            if (idx >= 0) {
              msgs[idx] = snapMsg;
            } else if (msgs.length > 0 && msgs[msgs.length - 1]?.role === 'assistant' && msgs[msgs.length - 1]?.streaming) {
              msgs[msgs.length - 1] = snapMsg;
            } else {
              if (ctx.userMsg && !msgs.some((m) => m && m.id === ctx.userMsg.id)) {
                msgs.push(sanitizeMsgForWire(ctx.userMsg));
              }
              msgs.push(snapMsg);
            }
            latestConv.messages = msgs;
            latestConv.updatedAt = Date.now();
            this.storage.saveConversation(latestConv);
          }
        } catch {}
      }

      this._recordCompletedRun({
        runId,
        convId,
        conversationId: ctx.conv?.conversationId || null,
        origin: 'desktop',
        title: ctx.conv?.title || '对话',
        preview,
        error: ctx.msg.error || '',
        cancelled
      });
      this.broadcastWs({
        event: 'run:done',
        convId,
        conversationId: ctx.conv?.conversationId || null,
        runId,
        origin: 'desktop',
        title: ctx.conv?.title || '对话',
        cancelled,
        error: ctx.msg.error || '',
        preview,
        userMsg: ctx.userMsg || null,
        msg: snapMsg
      });
      this.broadcastWs({ event: 'conversations:updated', reason: 'desktop-done', convId });

      this._drainQueue(convId, { cancelled, error: ctx.msg.error || '' });
    } else {
      ctx._pendingBroadcast = true;
      if (!ctx._broadcastTimer) {
        ctx._broadcastTimer = setTimeout(() => {
          ctx._broadcastTimer = null;
          if (!ctx._pendingBroadcast) return;
          if (!this._isRunStillOwned(convId, runId, ctx.conv?.conversationId)) return;
          ctx._pendingBroadcast = false;
          this.broadcastWs({
            event: 'run:event',
            convId,
            conversationId: ctx.conv?.conversationId || null,
            runId,
            origin: 'desktop',
            msgSnapshot: sanitizeMsgForWire(ctx.msg)
          });
        }, 120);
      }
    }
  }

  _applyRunEventToMsg(ctx, type, payload) {
    const { conv, msg } = ctx;
    if (!Array.isArray(msg.blocks)) msg.blocks = [];
    if (!Array.isArray(msg.tools)) msg.tools = [];
    const blocks = msg.blocks;

    if (type === 'agy' && payload?.event) {
      const event = payload.event;
      if (event.event === 'init') {
        if (event.conversation_id) conv.conversationId = event.conversation_id;
        if (event.init?.model) msg.model = event.init.model;
        if (event.init?.cwd && !conv.cwd) conv.cwd = event.init.cwd;
        msg.statusText = '模型思考中...';
      } else if (event.event === 'step_update' && event.step_update) {
        const su = event.step_update;
        if (su.conversation_id && !conv.conversationId) conv.conversationId = su.conversation_id;

        if (su.step_type === 'checkpoint') {
          if (!blocks.some((b) => b.type === 'checkpoint' && b.stepIndex === su.step_index)) {
            blocks.push({ type: 'checkpoint', stepIndex: su.step_index, text: '上下文已压缩并生成摘要检查点' });
          }
          if (su.usage) {
            msg._stepUsage[su.step_index ?? 'cp'] = su.usage;
            recomputeMsgUsage(msg);
          }
          msg.contextTokens = Math.max(8000, (su.usage?.output_tokens || 0) + 9000);
          msg.contextCompacted = true;
          msg.statusText = su.state === 'DONE' ? '上下文压缩完成' : '正在压缩上下文...';
        } else if (su.step_type === 'thinking' || su.thinking_delta) {
          let tb = blocks.find((b) => b.type === 'thinking' && b.stepIndex === su.step_index);
          if (!tb) {
            tb = { type: 'thinking', stepIndex: su.step_index, text: '' };
            blocks.push(tb);
          }
          tb.text += su.thinking_delta || su.text_delta || '';
          msg.statusText = '深度思考中...';
        } else if (su.step_type === 'agent_response') {
          if (su.text_delta) {
            let tb = blocks.find((b) => b.type === 'text' && b.stepIndex === su.step_index);
            if (!tb) {
              tb = { type: 'text', stepIndex: su.step_index, text: '' };
              blocks.push(tb);
            }
            tb.text += su.text_delta;
            msg.text = getAssistantPlainText(msg);
            msg.statusText = '正在输出...';
          }
          if (su.usage) {
            msg._stepUsage[su.step_index ?? 'step'] = su.usage;
            recomputeMsgUsage(msg);
            const stepCtx = (su.usage.input_tokens || 0) + (su.usage.cache_read_tokens || 0) + (su.usage.output_tokens || 0);
            if (stepCtx > 0) {
              msg.contextTokens = stepCtx;
              msg.contextCompacted = false;
            }
          }
        } else if (su.step_type === 'tool') {
          let tool = msg.tools.find((t) => t.stepIndex === su.step_index);
          if (!tool) {
            tool = {
              stepIndex: su.step_index,
              name: su.tool_name || su.tool_info?.name || 'tool',
              state: su.state || 'ACTIVE',
              parameters: su.tool_info?.parameters || null,
              output: su.tool_info?.output || '',
              duration: su.duration_seconds || null,
              startedAt: Date.now()
            };
            msg.tools.push(tool);
            blocks.push({ type: 'tool', stepIndex: su.step_index, tool });
          } else {
            tool.state = su.state || tool.state;
            if (su.tool_info?.parameters) tool.parameters = su.tool_info.parameters;
            if (su.tool_info?.output) tool.output = su.tool_info.output;
            if (su.duration_seconds) tool.duration = su.duration_seconds;
          }
          let nextStatus = su.state === 'ACTIVE' ? `正在执行 ${tool.name}...` : '整理结果中…';
          for (let bi = blocks.length - 1; bi >= 0; bi--) {
            const bt = blocks[bi]?.type === 'tool' ? blocks[bi].tool : null;
            if (!bt || !/^(?:[a-z0-9_]+:)?update_steps$/i.test(String(bt.name || '').trim())) continue;
            let p = bt.parameters;
            if (typeof p === 'string') { try { p = JSON.parse(p); } catch { p = null; } }
            let rawS = p && typeof p === 'object' ? p.steps : null;
            if (typeof rawS === 'string') { try { rawS = JSON.parse(rawS); } catch { rawS = null; } }
            if (Array.isArray(rawS) && rawS.length > 0) {
              const inProg = rawS.findIndex((s) => String(s?.status || '').toLowerCase() === 'in_progress');
              if (inProg >= 0 && rawS[inProg]?.title) {
                nextStatus = `步骤 ${inProg + 1}/${rawS.length}：${String(rawS[inProg].title).trim()}`;
              } else {
                const doneCnt = rawS.filter((s) => ['done', 'skipped'].includes(String(s?.status || '').toLowerCase())).length;
                nextStatus = doneCnt >= rawS.length ? `已完成全部 ${rawS.length} 个步骤，正在整理回复…` : `执行进度 ${doneCnt}/${rawS.length}…`;
              }
              break;
            }
          }
          msg.statusText = nextStatus;
        }
      } else if (event.event === 'result' && event.result) {
        const r = event.result;
        if (r.conversation_id) conv.conversationId = r.conversation_id;
        if (r.response && !getAssistantPlainText(msg)) {
          blocks.push({ type: 'text', stepIndex: 'result', text: r.response });
          msg.text = r.response;
        }
        const hasStepUsage = msg._stepUsage && Object.keys(msg._stepUsage).length > 0;
        const isFirstTurn = !r.num_turns || r.num_turns <= 1;
        if (r.usage && !hasStepUsage && isFirstTurn) msg.usage = r.usage;
        if (r.usage && !msg.contextTokens && !msg.contextCompacted && isFirstTurn) {
          const resCtx = (r.usage.input_tokens || 0) + (r.usage.cache_read_tokens || 0) + (r.usage.output_tokens || 0);
          if (resCtx > 0) msg.contextTokens = resCtx;
        }
        msg.duration = (Date.now() - ctx.startedAt) / 1000;
        if (r.status === 'ERROR' && r.error) msg.error = r.error;
      }
    } else if (type === 'stderr' && payload?.text) {
      const clean = String(payload.text).trim();
      if (clean && !clean.startsWith('Fetching ')) {
        msg._stderr = (msg._stderr || '') + payload.text;
        if (msg._stderr.length > 64 * 1024) {
          msg._stderr = msg._stderr.slice(-64 * 1024);
        }
      }
    } else if (type === 'done') {
      msg.streaming = false;
      msg.statusText = '';
      msg.duration = msg.duration || (Date.now() - ctx.startedAt) / 1000;
      const result = payload?.result || payload || {};
      if (result.cancelled) {
        for (const t of msg.tools) {
          if (t.state === 'ACTIVE') t.state = 'CANCELLED';
        }
        blocks.push({ type: 'text', stepIndex: 'cancel', text: '*（已手动停止生成）*' });
        msg.text = getAssistantPlainText(msg);
      } else if (!result.ok && result.error && !msg.error) {
        msg.error = result.error;
      } else if (!getAssistantPlainText(msg) && !msg.error && msg._stderr && !msg.contextCompacted) {
        msg.error = msg._stderr.trim();
      }
    }
  }

  async dispatchMobilePrompt(params) {
    const am = this._getAccounts();
    if (am && typeof am.isSwappingCredentials === 'function' && am.isSwappingCredentials()) {
      return { ok: false, busy: true, error: '电脑端正在切换账号或刷新账号额度，请稍候几秒后再发送' };
    }
    const authCheck = await am.ensureActiveAuthReady({ probeValidation: true }).catch(() => ({ ok: true }));
    if (authCheck && authCheck.ok && authCheck.recovered && authCheck.state) {
      this.broadcastWs({ event: 'accounts:updated', state: authCheck.state });
      if (authCheck.quota?.ok) {
        this._cachedQuota = authCheck.quota;
        this.broadcastWs({ event: 'quota:updated', quota: authCheck.quota });
      }
      this.onDesktopSync({ type: 'mobile:accounts-changed', state: authCheck.state, quota: authCheck.quota || null });
    }
    if (authCheck && !authCheck.ok && authCheck.authRequired) {
      if (authCheck.state) {
        this.broadcastWs({ event: 'accounts:updated', state: authCheck.state });
      }
      return {
        ok: false,
        authRequired: true,
        state: authCheck.state || null,
        error: authCheck.error || '当前电脑端账号未登录或已掉线，请在电脑端或账号弹窗重新登录/切换账号后重试'
      };
    }
    const settings = this.storage.getSettings();
    const convId = params.convId || uid('local');
    if (this.deletedConvIds.has(convId)) {
      return { ok: false, error: '该对话已被删除' };
    }
    this.activeConvId = convId;
    const trimmed = String(params.prompt || '').trim();
    const attachments = Array.isArray(params.attachments) ? params.attachments : [];
    if (!trimmed && attachments.length === 0) {
      return { ok: false, error: '消息内容不能为空' };
    }

    // Queue if this conversation is already running on PC (Desktop or Mobile)
    const activeCtx = this._findLiveRun(convId);
    if (activeCtx) {
      const targetKey = activeCtx.convId;
      const q = this.queues.get(targetKey) || [];
      q.push({
        id: uid('q'),
        text: trimmed,
        displayText: typeof params.displayText === 'string' && params.displayText.trim() ? params.displayText.trim() : '',
        attachments,
        options: {
          model: params.model,
          cwd: params.cwd,
          mode: params.mode,
          effort: params.effort,
          skipPermissions: params.skipPermissions,
          sandbox: params.sandbox
        }
      });
      this.queues.set(targetKey, q);
      this.broadcastWs({ event: 'queue:updated', convId: targetKey, queue: q });
      return { ok: true, queued: true, queueLength: q.length, convId: targetKey };
    }

    let conv = this.getConversationFull(convId);
    if (!conv || !Array.isArray(conv.messages)) {
      conv = {
        id: convId,
        conversationId: null,
        title: '新对话',
        source: 'desktop',
        model: params.model || settings.model,
        cwd: params.cwd || settings.cwd,
        addDirs: Array.isArray(params.addDirs) ? params.addDirs : [],
        pinned: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: []
      };
    }

    if (params.model) conv.model = params.model;
    if (params.cwd && fs.existsSync(params.cwd)) conv.cwd = params.cwd;
    let effectivePrompt = trimmed;
    let cleanDisplay = typeof params.displayText === 'string' && params.displayText.trim() ? params.displayText.trim() : trimmed;
    // Server-side safety net: if orchestrationMode is enabled (from Mobile or synced settings) and no Swarm is active yet,
    // ensure /swarm + explicit worker delegation instructions are always applied!
    const wantOrch = typeof params.orchestrationMode === 'boolean' ? params.orchestrationMode : Boolean(settings.orchestrationMode);
    if (wantOrch && effectivePrompt && !effectivePrompt.startsWith('/')) {
      const cliUuid = conv.conversationId || '';
      const orchNow = cliUuid ? getOrchestrationState(cliUuid, conv.messages || [], this.brainDir) : null;
      const swarmLive = Boolean(orchNow?.active && orchNow?.mode === 'swarm');
      if (!swarmLive) {
        const workerModelId = String(params.orchestrationWorkerModel ?? settings.orchestrationWorkerModel ?? '').trim();
        if (workerModelId) {
          effectivePrompt = `/swarm [编排模式指令：请作为协调者拆解任务，务必调用 swarm 工具（swarm title + swarm add）派发子 Worker 并行执行，不要单人直接包办；所有新派发的 Worker 请统一显式传入 model:"${workerModelId}"。]\n\n${trimmed}`;
          if (cleanDisplay === trimmed) cleanDisplay = `[编排 · Worker: ${workerModelId}]\n${trimmed}`;
        } else {
          effectivePrompt = `/swarm [编排模式指令：请作为协调者拆解任务，务必调用 swarm 工具（swarm title + swarm add）派发子 Worker 并行执行，不要单人直接包办。]\n\n${trimmed}`;
          if (cleanDisplay === trimmed) cleanDisplay = `[编排 /swarm]\n${trimmed}`;
        }
      }
    }

    if (conv.messages.length === 0 && !(conv.handoffFrom && conv.title && conv.title !== '新对话')) {
      const firstTitle = (cleanDisplay || attachments[0]?.name || '新对话').replace(/\s+/g, ' ');
      conv.title = firstTitle.length > 44 ? `${firstTitle.slice(0, 44)}…` : firstTitle;
    }

    let finalPrompt = effectivePrompt;
    if (attachments.length > 0) {
      const refLines = attachments.map((a) => {
        if (a.isImage) return `- [图片文件，可用 read_file 查看] ${a.path}`;
        const isVideo = Boolean(a.isVideo) || /\.(mp4|webm|mov|m4v|mkv|avi|ogv|flv|wmv|3gp|mpe?g)$/i.test(a.path || a.name || '');
        if (isVideo) return `- [视频文件，可用 read_file 查看] ${a.path}`;
        return `- [上传文件，可用 read_file 查看] ${a.path}`;
      });
      finalPrompt = `${effectivePrompt ? `${effectivePrompt}\n\n` : ''}参考文件：\n${refLines.join('\n')}`;
    }

    let cliPrompt = finalPrompt;
    if (!conv.conversationId && conv.forkContextSeed) {
      const seedHeader = conv.handoffFrom
        ? '[以下是从上一轮长对话交接继承的结构化上下文摘要，请直接在此基础上继续协助用户]'
        : '[以下是从先前对话分支继承的历史上下文摘要，请在此基础上继续回答用户新问题]';
      cliPrompt = `${seedHeader}\n${conv.forkContextSeed}\n\n[用户当前输入]\n${finalPrompt}`;
    }

    const userMsg = {
      id: uid('u'),
      role: 'user',
      text: finalPrompt,
      displayText: cleanDisplay || '（附件消息）',
      attachments,
      timestamp: Date.now(),
      fromMobile: true
    };
    const assistantMsg = {
      id: uid('a'),
      role: 'assistant',
      text: '',
      tools: [],
      blocks: [],
      model: conv.model || settings.model,
      streaming: true,
      statusText: '正在连接电脑端 Antigravity CLI...',
      usage: null,
      duration: null,
      error: null,
      timestamp: Date.now(),
      _stepUsage: {}
    };
    conv.messages.push(userMsg, assistantMsg);
    conv.updatedAt = Date.now();
    this.storage.saveConversation({
      ...conv,
      messages: conv.messages.map(sanitizeMsgForWire)
    });

    const runId = uid('mrun');
    const ctx = {
      runId,
      convId: conv.id,
      origin: 'mobile',
      conv,
      userMsg,
      msg: assistantMsg,
      startedAt: Date.now(),
      _broadcastTimer: null,
      _pendingBroadcast: false
    };
    this.liveRuns.set(conv.id, ctx);
    this.runIdToConvId.set(runId, conv.id);

    const flushStreamBroadcast = () => {
      ctx._broadcastTimer = null;
      if (!ctx._pendingBroadcast) return;
      if (!this._isRunStillOwned(conv.id, runId, conv.conversationId)) return;
      ctx._pendingBroadcast = false;
      const snap = sanitizeMsgForWire(assistantMsg);
      this.broadcastWs({ event: 'run:event', convId: conv.id, conversationId: conv.conversationId || null, runId, msgSnapshot: snap });
      this.onDesktopSync({ type: 'mobile:run-event', convId: conv.id, conversationId: conv.conversationId || null, runId, msg: snap });
    };

    const scheduleStreamBroadcast = () => {
      ctx._pendingBroadcast = true;
      if (ctx._broadcastTimer) return;
      ctx._broadcastTimer = setTimeout(flushStreamBroadcast, 120);
    };

    const startPayload = {
      event: 'run:started',
      convId: conv.id,
      conversationId: conv.conversationId || null,
      runId,
      origin: 'mobile',
      title: conv.title,
      userMsg,
      assistantMsg: sanitizeMsgForWire(assistantMsg)
    };
    this.broadcastWs(startPayload);
    this.onDesktopSync({
      type: 'mobile:run-started',
      convId: conv.id,
      conversationId: conv.conversationId || null,
      runId,
      conv: { ...conv, messages: conv.messages.map(sanitizeMsgForWire) }
    });

    let boundCliConvId = conv.conversationId || '';
    this.runner.runTurn(
      {
        runId,
        prompt: cliPrompt,
        conversationId: conv.conversationId || null,
        model: conv.model || settings.model,
        cwd: conv.cwd || settings.cwd,
        mode: params.mode ?? settings.mode,
        effort: params.effort ?? settings.effort,
        skipPermissions: params.skipPermissions ?? settings.skipPermissions,
        sandbox: params.sandbox ?? settings.sandbox,
        addDirs: conv.addDirs || [],
        customAgyPath: settings.customAgyPath
      },
      {
        onEvent: (evt) => {
          if (!this._isRunStillOwned(conv.id, runId, conv.conversationId)) return;
          this._applyRunEventToMsg(ctx, 'agy', { event: evt });
          if (conv.conversationId && conv.conversationId !== boundCliConvId && /^[0-9a-f-]{20,}$/i.test(conv.conversationId)) {
            boundCliConvId = conv.conversationId;
            try {
              if (this.storage.getConversationMeta(conv.id)) {
                this.storage.updateConversationMeta(conv.id, { conversationId: conv.conversationId });
              }
            } catch {}
          }
          scheduleStreamBroadcast();
        },
        onRawOutput: (text) => {
          if (!this._isRunStillOwned(conv.id, runId, conv.conversationId)) return;
          if (!getAssistantPlainText(assistantMsg)) {
            assistantMsg.statusText = String(text).slice(0, 80);
            scheduleStreamBroadcast();
          }
        },
        onStderr: (text) => {
          if (!this._isRunStillOwned(conv.id, runId, conv.conversationId)) return;
          this._applyRunEventToMsg(ctx, 'stderr', { text });
        },
        onAuthPrompt: (info) => {
          if (!this._isRunStillOwned(conv.id, runId, conv.conversationId)) return;
          const st = am.markAuthRequired(info?.excerpt || '账号登录已失效，请重新登录或切换账号', null, {
            validationUrl: info?.validationUrl || '',
            isValidationRequired: Boolean(info?.isValidationRequired)
          });
          this.broadcastWs({ event: 'accounts:updated', state: st });
          this.onDesktopSync({ type: 'mobile:accounts-changed', state: st, quota: null });
        },
        onDone: (result) => {
          if (ctx._broadcastTimer) {
            clearTimeout(ctx._broadcastTimer);
            ctx._broadcastTimer = null;
          }
          ctx._pendingBroadcast = false;

          const isDeleted =
            this.deletedConvIds.has(conv.id) ||
            (conv.conversationId && this.deletedConvIds.has(conv.conversationId));
          const current = this.liveRuns.get(conv.id);
          const ownsLiveRun = Boolean(current && current.runId === runId);
          if (ownsLiveRun) {
            this.liveRuns.delete(conv.id);
          }
          if (this.runIdToConvId.get(runId) === conv.id) {
            this.runIdToConvId.delete(runId);
          }
          if (isDeleted || !ownsLiveRun) {
            return;
          }

          this._applyRunEventToMsg(ctx, 'done', { result });
          delete assistantMsg._stepUsage;
          delete assistantMsg._stderr;
          if (assistantMsg.error && isAuthFailureText(assistantMsg.error)) {
            const st = am.markAuthRequired(assistantMsg.error);
            this.broadcastWs({ event: 'accounts:updated', state: st });
            this.onDesktopSync({ type: 'mobile:accounts-changed', state: st, quota: null });
          } else if (result?.ok) {
            am.markAuthenticated();
          }

          conv.updatedAt = Date.now();
          this.storage.saveConversation({
            ...conv,
            messages: conv.messages.map(sanitizeMsgForWire)
          });

          const snap = sanitizeMsgForWire(assistantMsg);
          const preview = buildReplyPreview(assistantMsg);
          this._recordCompletedRun({
            runId,
            convId: conv.id,
            conversationId: conv.conversationId || null,
            origin: 'mobile',
            title: conv.title,
            preview,
            error: assistantMsg.error || '',
            cancelled: Boolean(result?.cancelled)
          });
          this.broadcastWs({
            event: 'run:done',
            convId: conv.id,
            conversationId: conv.conversationId || null,
            runId,
            origin: 'mobile',
            title: conv.title,
            cancelled: Boolean(result?.cancelled),
            error: assistantMsg.error || '',
            preview,
            userMsg: ctx.userMsg || null,
            msg: snap
          });
          this.broadcastWs({ event: 'conversations:updated', reason: 'mobile-done', convId: conv.id });
          this.onDesktopSync({
            type: 'mobile:run-done',
            convId: conv.id,
            conversationId: conv.conversationId || null,
            runId,
            title: conv.title,
            cancelled: Boolean(result?.cancelled),
            msg: snap
          });

          // Auto-dispatch next queued follow-up
          this._drainQueue(conv.id, {
            cancelled: Boolean(result?.cancelled),
            error: assistantMsg.error || ''
          });
        }
      }
    );

    return { ok: true, queued: false, convId: conv.id, runId, userMsg, assistantMsg: sanitizeMsgForWire(assistantMsg) };
  }

  // =========================================================================
  // HTTP Router
  // =========================================================================
  _isSafeCorsOrigin(origin, req) {
    if (!origin || typeof origin !== 'string') return false;
    const trimmed = origin.trim();
    if (!trimmed || trimmed === 'null') return false;
    if (
      trimmed === 'file://' ||
      trimmed === 'capacitor://localhost' ||
      trimmed === 'ionic://localhost' ||
      trimmed === 'app://localhost'
    ) {
      return true;
    }
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return false;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const hostLower = parsed.hostname.toLowerCase();
    const reqHost = String(req?.headers?.host || '').split(':')[0].toLowerCase();
    if (reqHost && hostLower === reqHost) return true;
    if (hostLower === 'localhost' || hostLower === '127.0.0.1' || hostLower === '::1' || hostLower === '[::1]') return true;
    if (hostLower === os.hostname().toLowerCase() || hostLower.endsWith('.local')) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostLower)) return true;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostLower)) return true;
    if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(hostLower)) return true;
    if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(hostLower)) return true;
    if (hostLower.endsWith('.trycloudflare.com')) return true;
    const s = this.storage.getSettings();
    for (const u of [this.tunnelUrl, s.remotePublicUrl]) {
      if (!u) continue;
      try {
        if (new URL(u).origin.toLowerCase() === parsed.origin.toLowerCase()) return true;
      } catch {}
    }
    return false;
  }

  _setCors(res, req = res?.req) {
    if (!res || res.headersSent) return;
    const origin = String(req?.headers?.origin || '').trim();
    if (origin && this._isSafeCorsOrigin(origin, req)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    } else {
      try { res.removeHeader('Access-Control-Allow-Origin'); } catch {}
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-AG-Token');
  }

  async _sendJson(res, status, data) {
    if (!res || res.headersSent || res.writableEnded || res.destroyed) return;
    this._setCors(res, res.req);
    const raw = Buffer.from(JSON.stringify(data), 'utf8');
    const acceptEnc = String(res.req?.headers?.['accept-encoding'] || '').toLowerCase();
    if (raw.length >= 1024 && acceptEnc.includes('gzip')) {
      try {
        const gz = await gzipAsync(raw, { level: 6 });
        if (res.headersSent || res.writableEnded || res.destroyed) return;
        const prevVary = res.getHeader('Vary');
        const varyParts = prevVary ? String(prevVary).split(',').map((s) => s.trim()).filter(Boolean) : [];
        if (!varyParts.some((v) => v.toLowerCase() === 'accept-encoding')) varyParts.push('Accept-Encoding');
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Encoding': 'gzip',
          'Vary': varyParts.join(', '),
          'Content-Length': gz.length,
          'Cache-Control': 'no-store'
        });
        res.end(gz);
        return;
      } catch {}
    }
    if (res.headersSent || res.writableEnded || res.destroyed) return;
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': raw.length,
      'Cache-Control': 'no-store'
    });
    res.end(raw);
  }

  _streamFile(res, status, filePath, headers, streamOpts = undefined) {
    res.writeHead(status, headers);
    const rs = fs.createReadStream(filePath, streamOpts);
    pipeline(rs, res, (err) => {
      if (err && !res.destroyed) {
        try { res.destroy(); } catch {}
      }
    });
  }

  _readJsonBody(req, maxBytes = 16 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on('data', (c) => {
        total += c.length;
        if (total > maxBytes) {
          reject(new Error('请求体过大'));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        if (chunks.length === 0) return resolve({});
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(new Error('无效的 JSON 请求体'));
        }
      });
      req.on('error', reject);
    });
  }

  _serveStatic(res, filePath) {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    const stat = fs.statSync(filePath);
    this._setCors(res, res.req);
    const headers = {
      'Content-Type': mime,
      'Content-Length': stat.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    };
    if (ext === '.svg') {
      headers['Content-Security-Policy'] = 'sandbox';
    }
    this._streamFile(res, 200, filePath, headers);
  }

  async _handleHttp(req, res) {
    this._setCors(res, req);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    // Public endpoints: health ping & static mobile web shell
    if (req.method === 'GET' && pathname === '/api/ping') {
      return this._sendJson(res, 200, {
        ok: true,
        app: 'Antigravity Mobile Bridge',
        version: '2.0.0',
        hostname: os.hostname()
      });
    }

    if (req.method === 'GET' && pathname === '/vendor/mermaid.min.js') {
      if (!fs.existsSync(MERMAID_DIST_PATH)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('mermaid.min.js not installed');
        return;
      }
      try {
        const rawBuf = await fs.promises.readFile(MERMAID_DIST_PATH);
        const acceptEnc = String(req.headers['accept-encoding'] || '');
        const headers = {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'public, max-age=604800',
          'Vary': 'Accept-Encoding'
        };
        if (acceptEnc.includes('gzip')) {
          zlib.gzip(rawBuf, { level: 6 }, (err, gz) => {
            if (err || !gz) {
              res.writeHead(200, { ...headers, 'Content-Length': rawBuf.length });
              res.end(rawBuf);
              return;
            }
            res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': gz.length });
            res.end(gz);
          });
        } else {
          res.writeHead(200, { ...headers, 'Content-Length': rawBuf.length });
          res.end(rawBuf);
        }
      } catch {
        res.writeHead(500);
        res.end('Failed to load mermaid');
      }
      return;
    }

    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html' || pathname === '/mobile.css' || pathname === '/mobile.js' || pathname === '/manifest.json' || pathname === '/icon.svg')) {
      const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
      const safePath = path.join(MOBILE_WEB_DIR, rel);
      return this._serveStatic(res, safePath);
    }

    // Protected APK direct download (requires valid pairing token; supports HTTP Range resume)
    if (req.method === 'GET' && pathname === '/download/app.apk') {
      const rlApk = this._checkAuthRateLimit(req);
      if (rlApk.blocked) {
        return this._sendJson(res, 429, { ok: false, error: `鉴权失败次数过多，请在 ${rlApk.retryAfterSec} 秒后重试` });
      }
      if (!this._isAuthorized(req, urlObj)) {
        this._recordAuthFailure(req);
        return this._sendJson(res, 401, { ok: false, error: '配对码无效或已过期' });
      }
      if (!fs.existsSync(APK_PATH)) {
        return this._sendJson(res, 404, { ok: false, error: 'APK 尚未构建' });
      }
      const stat = fs.statSync(APK_PATH);
      const totalSize = stat.size;
      const rangeHeader = String(req.headers['range'] || '').trim();
      const baseHeaders = {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Disposition': 'attachment; filename="AntigravityMobile.apk"',
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store'
      };
      if (rangeHeader && rangeHeader.toLowerCase().startsWith('bytes=')) {
        const m = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i);
        if (!m || (m[1] === '' && m[2] === '') || totalSize <= 0) {
          res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${totalSize}` });
          res.end();
          return;
        }
        let start;
        let end;
        if (m[1] === '') {
          const suffix = Number(m[2]);
          start = Math.max(0, totalSize - suffix);
          end = totalSize - 1;
        } else {
          start = Number(m[1]);
          end = m[2] !== '' ? Math.min(totalSize - 1, Number(m[2])) : totalSize - 1;
        }
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
          res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${totalSize}` });
          res.end();
          return;
        }
        const chunkLen = end - start + 1;
        this._streamFile(
          res,
          206,
          APK_PATH,
          {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${end}/${totalSize}`,
            'Content-Length': chunkLen
          },
          { start, end }
        );
        return;
      }
      this._streamFile(res, 200, APK_PATH, {
        ...baseHeaders,
        'Content-Length': totalSize
      });
      return;
    }

    // All /api/* routes below require valid pairing token
    if (!pathname.startsWith('/api/')) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const rlApi = this._checkAuthRateLimit(req);
    if (rlApi.blocked) {
      return this._sendJson(res, 429, { ok: false, error: `鉴权失败次数过多，IP 已临时封禁（${rlApi.retryAfterSec} 秒后自动解除）` });
    }
    if (!this._isAuthorized(req, urlObj)) {
      this._recordAuthFailure(req);
      return this._sendJson(res, 401, { ok: false, error: '配对码无效，请重新扫码或检查 Token' });
    }

    const settings = this.storage.getSettings();

    // GET /api/system/info (fast hardware & fleet telemetry for Multi-PC Dashboard)
    if (req.method === 'GET' && pathname === '/api/system/info') {
      return this._sendJson(res, 200, {
        ok: true,
        ...this._buildSystemInfo()
      });
    }

    // GET /api/app-version (Android APK version + Mobile Web OTA hash)
    if (req.method === 'GET' && pathname === '/api/app-version') {
      return this._sendJson(res, 200, {
        ok: true,
        ...readApkReleaseInfo()
      });
    }

    // GET /api/runs/status (lightweight endpoint for Android background completion notifier)
    if (req.method === 'GET' && pathname === '/api/runs/status') {
      const since = Number(urlObj.searchParams.get('since') || 0);
      const activeRuns = {};
      for (const [cid, ctx] of this.liveRuns.entries()) {
        activeRuns[cid] = {
          runId: ctx.runId,
          convId: cid,
          title: ctx.conv?.title || '新对话',
          startedAt: ctx.startedAt
        };
      }
      const recentCompleted = since > 0
        ? this.recentCompleted.filter((x) => x.completedAt > since)
        : this.recentCompleted.slice(-8);
      return this._sendJson(res, 200, {
        ok: true,
        serverNow: Date.now(),
        activeRuns,
        recentCompleted
      });
    }

    // GET /api/bootstrap (instant via warm cache; refreshes lazily in background)
    if (req.method === 'GET' && pathname === '/api/bootstrap') {
      if (!this._cachedModels) {
        // Trigger background refresh while returning fast defaults if first hit is immediate
        this._warmMetadataCache(false).catch(() => {});
      } else if (Date.now() - this._cacheWarmedAt > 5 * 60_000) {
        this._warmMetadataCache(true).catch(() => {});
      }
      const models = this._cachedModels || DEFAULT_MODELS.map((m) => ({ ...m }));
      const { remoteToken, remoteTunnelToken, ...safeSettings } = settings;
      const conversations = this.buildConversationList();
      const templates = this.storage.getPromptTemplates();
      const skills = discoverSkills(settings.cwd, templates);
      const appVersion = readApkReleaseInfo();
      const lanIps = getLanIpv4Addresses();
      const tsIp = lanIps.find((x) => x.isTailscale);
      const endpoints = {
        lanUrls: lanIps.filter((x) => !x.isTailscale).map((x) => `http://${x.ip}:${this.port}`),
        tailscaleUrl: tsIp ? `http://${tsIp.ip}:${this.port}` : '',
        publicUrl: String(settings.remotePublicUrl || '').trim().replace(/\/+$/, ''),
        tunnelUrl: this.tunnelUrl || ''
      };
      return this._sendJson(res, 200, {
        ok: true,
        hostname: os.hostname(),
        agyVersion: this._cachedVersion || '',
        settings: safeSettings,
        models,
        skills,
        promptTemplates: templates,
        conversations,
        activeRuns: this._getActiveRunsSummary(),
        queues: Object.fromEntries(this.queues.entries()),
        quota: this._cachedQuota,
        apkAvailable: appVersion.apkAvailable,
        appVersion,
        endpoints,
        systemInfo: this._buildSystemInfo()
      });
    }

    // GET /api/models
    if (req.method === 'GET' && pathname === '/api/models') {
      const refresh = urlObj.searchParams.get('refresh') === '1';
      if (refresh || !this._cachedModels || this._cachedModels.length === 0) {
        await this._warmMetadataCache(true).catch(() => {});
      }
      const models = (Array.isArray(this._cachedModels) && this._cachedModels.length > 0)
        ? this._cachedModels
        : DEFAULT_MODELS.map((m) => ({ ...m }));
      return this._sendJson(res, 200, { ok: true, models });
    }

    // GET /api/conversations
    if (req.method === 'GET' && pathname === '/api/conversations') {
      return this._sendJson(res, 200, {
        ok: true,
        conversations: this.buildConversationList(),
        activeRuns: this._getActiveRunsSummary()
      });
    }

    // GET /api/conversations/search (full-text search across titles and message contents)
    if (req.method === 'GET' && pathname === '/api/conversations/search') {
      const q = String(urlObj.searchParams.get('q') || '').trim();
      const limit = Math.max(1, Math.min(50, Number(urlObj.searchParams.get('limit')) || 30));
      const getStatFn = (id) => (typeof this.storage?.getConversationFileStat === 'function' ? this.storage.getConversationFileStat(id) : null);
      const getFullAsync = async (id) => {
        if (typeof this.storage?.loadConversationFileAsync === 'function') {
          const saved = await this.storage.loadConversationFileAsync(id);
          if (saved && Array.isArray(saved.messages) && saved.messages.length > 0) return saved;
        }
        return this.getConversationFull(id);
      };
      const results = q ? await searchConversationsFullTextAsync(this.buildConversationList(), getFullAsync, q, limit, getStatFn) : [];
      return this._sendJson(res, 200, { ok: true, query: q, results });
    }

    // GET / POST /api/templates (synced Desktop prompt templates)
    if (req.method === 'GET' && pathname === '/api/templates') {
      return this._sendJson(res, 200, { ok: true, templates: this.storage.getPromptTemplates() });
    }
    if (req.method === 'POST' && pathname === '/api/templates') {
      const body = await this._readJsonBody(req);
      const saved = this.storage.savePromptTemplates(body.templates);
      this.broadcastWs({ event: 'templates:updated', templates: saved });
      this.onDesktopSync({ type: 'mobile:templates-changed', templates: saved });
      return this._sendJson(res, 200, { ok: true, templates: saved });
    }

    // POST /api/conversations/batch-delete
    if (req.method === 'POST' && pathname === '/api/conversations/batch-delete') {
      const body = await this._readJsonBody(req);
      const ids = Array.isArray(body.ids) ? body.ids.filter((x) => typeof x === 'string' && x.trim()) : [];
      for (const id of ids) {
        this.markConversationDeleted(id);
      }
      const deleted = typeof this.storage.deleteConversationsBatch === 'function'
        ? this.storage.deleteConversationsBatch(ids)
        : ids.reduce((acc, id) => acc + (this.storage.deleteConversation(id) ? 1 : 0), 0);
      this.broadcastWs({ event: 'conversations:updated', reason: 'batch-delete', ids });
      this.onDesktopSync({ type: 'mobile:conversations-changed', reason: 'batch-delete', ids });
      return this._sendJson(res, 200, { ok: true, deleted });
    }

    // GET / PATCH / DELETE /api/conversations/:id
    const convMatch = pathname.match(/^\/api\/conversations\/([^/]+)$/);
    if (convMatch) {
      const id = decodeURIComponent(convMatch[1]);
      if (req.method === 'GET') {
        this.activeConvId = id;
        const live = this._findLiveRun(id);
        let conv;
        if (live) {
          if (live.origin === 'desktop') {
            conv = this.getConversationFull(live.convId) || live.conv;
            const msgs = Array.isArray(conv.messages) ? conv.messages.slice() : [];
            const snap = sanitizeMsgForWire(live.msg);
            const existingIdx = msgs.findIndex((m) => m && m.id === snap.id);
            if (existingIdx >= 0) {
              msgs[existingIdx] = snap;
            } else if (msgs.length > 0 && msgs[msgs.length - 1]?.role === 'assistant' && msgs[msgs.length - 1]?.streaming) {
              // Replace Desktop's saved streaming placeholder with live bridge snapshot (avoid duplicate bubble)
              msgs[msgs.length - 1] = snap;
            } else {
              msgs.push(snap);
            }
            conv = { ...conv, messages: msgs };
          } else {
            conv = { ...live.conv, messages: Array.isArray(live.conv.messages) ? live.conv.messages.slice() : [] };
          }
        } else {
          conv = this.getConversationFull(id);
        }

        const rawMsgs = Array.isArray(conv?.messages) ? conv.messages : [];
        const totalMessages = rawMsgs.length;

        // Compute conversation-wide token/context summary + lightweight prompt outline once
        let latestContext = 0;
        let compacted = false;
        let totalIn = 0;
        let totalOut = 0;
        let totalCache = 0;
        const outline = [];
        let turnNum = 0;
        for (let i = 0; i < rawMsgs.length; i++) {
          const m = rawMsgs[i];
          if (!m) continue;
          if (m.role === 'user') {
            turnNum++;
            const rawTxt = String(m.rawText ?? m.displayText ?? m.text ?? '')
              .replace(/^\[编排[^\]]*\]\s*/, '')
              .replace(/\s+/g, ' ')
              .trim();
            const attFallback = Array.isArray(m.attachments) && m.attachments.length > 0
              ? `[附件: ${m.attachments[0].name || m.attachments.length + ' 项'}]`
              : '（空消息）';
            const preview = rawTxt || attFallback;
            outline.push({
              msgIdx: i,
              turnNum,
              preview: preview.length > 68 ? `${preview.slice(0, 68)}…` : preview,
              timestamp: m.timestamp || 0
            });
            continue;
          }
          if (m.role !== 'assistant') continue;
          if (m.usage) {
            totalIn += m.usage.input_tokens || 0;
            totalOut += m.usage.output_tokens || 0;
            totalCache += m.usage.cache_read_tokens || 0;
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

        const rawLimitParam = urlObj.searchParams.get('limit');
        const rawBeforeParam = urlObj.searchParams.get('before');
        const parsedLimit = rawLimitParam !== null ? Number(rawLimitParam) : NaN;
        let startIndex = 0;
        let endIndex = totalMessages;
        if (Number.isInteger(parsedLimit) && parsedLimit > 0) {
          const clampedLimit = Math.max(1, Math.min(200, parsedLimit));
          const parsedBefore = rawBeforeParam !== null ? Number(rawBeforeParam) : NaN;
          if (Number.isInteger(parsedBefore) && parsedBefore >= 0) {
            endIndex = Math.min(totalMessages, parsedBefore);
          }
          startIndex = Math.max(0, endIndex - clampedLimit);
        }

        const clearStale = !live;
        const wireMsgs = rawMsgs.slice(startIndex, endIndex).map((m) => {
          const base = sanitizeMsgForWire(m);
          if (!base) return base;
          if (clearStale && base.streaming) {
            base.streaming = false;
            base.statusText = '';
          }
          // Deduplicate redundant msg.tools when msg.blocks already carries all tool entries
          if (base.role === 'assistant' && Array.isArray(base.blocks) && base.blocks.length > 0 && Array.isArray(base.tools)) {
            delete base.tools;
          }
          return base;
        });

        const wireConv = conv
          ? {
              ...conv,
              messages: wireMsgs,
              totalMessages,
              _serverContextSummary: { latestContext, compacted, totalIn, totalOut, totalCache }
            }
          : conv;

        const queueKey = live?.convId || id;
        const payload = {
          ok: true,
          conversation: wireConv,
          pagination: {
            totalMessages,
            startIndex,
            endIndex,
            hasMore: startIndex > 0
          },
          isRunning: Boolean(live),
          queue: this.queues.get(queueKey) || []
        };
        if (rawBeforeParam === null) {
          payload.outline = outline;
        }
        return this._sendJson(res, 200, payload);
      }
      if (req.method === 'PATCH') {
        const patch = await this._readJsonBody(req);
        const allowed = {};
        if (typeof patch.title === 'string') allowed.title = patch.title.trim().slice(0, 80);
        if (typeof patch.pinned === 'boolean') allowed.pinned = patch.pinned;
        if (typeof patch.model === 'string') allowed.model = patch.model;
        if (typeof patch.cwd === 'string' && fs.existsSync(patch.cwd)) allowed.cwd = patch.cwd;
        const updated = this.storage.updateConversationMeta(id, allowed);
        this.broadcastWs({ event: 'conversations:updated', reason: 'meta', convId: id });
        this.onDesktopSync({ type: 'mobile:conversations-changed', convId: id });
        return this._sendJson(res, 200, { ok: true, meta: updated });
      }
      if (req.method === 'DELETE') {
        this.markConversationDeleted(id);
        this.storage.deleteConversation(id);
        this.broadcastWs({ event: 'conversations:updated', reason: 'delete', convId: id });
        this.onDesktopSync({ type: 'mobile:conversations-changed', reason: 'delete', convId: id });
        return this._sendJson(res, 200, { ok: true });
      }
    }

    // POST /api/conversations/:id/handoff (preview or create a lightweight new handoff conversation)
    const handoffMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/handoff$/);
    if (req.method === 'POST' && handoffMatch) {
      const srcId = decodeURIComponent(handoffMatch[1]);
      const body = await this._readJsonBody(req, 512 * 1024);
      const live = this._findLiveRun(srcId);
      const src = live?.conv || this.getConversationFull(srcId);
      if (!src || !Array.isArray(src.messages) || src.messages.length === 0) {
        return this._sendJson(res, 400, { ok: false, error: '当前对话暂无可提炼的内容' });
      }
      if (body.previewOnly) {
        return this._sendJson(res, 200, {
          ok: true,
          title: src.title || '新对话',
          msgCount: src.messages.length,
          summary: buildServerHandoffSummary(src)
        });
      }
      const summary = String(body.summary || '').trim() || buildServerHandoffSummary(src);
      if (!summary) {
        return this._sendJson(res, 400, { ok: false, error: '摘要内容不能为空' });
      }
      const baseTitle = String(src.title || '新对话').replace(/\s*(?:·\s*续|\(分支.*\))+$/g, '').trim() || '新对话';
      const nextConv = {
        id: uid('local'),
        conversationId: null,
        title: `${baseTitle} · 续`,
        source: 'desktop',
        model: src.model || settings.model,
        mode: src.mode ?? settings.mode ?? '',
        effort: src.effort ?? settings.effort ?? '',
        cwd: src.cwd || settings.cwd,
        addDirs: Array.isArray(src.addDirs) ? src.addDirs.slice() : [],
        orchestrationMode: Boolean(src.orchestrationMode),
        pinned: false,
        handoffFrom: { id: src.id || srcId, title: src.title || baseTitle },
        forkContextSeed: summary,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: []
      };
      this.storage.saveConversation(nextConv);
      this.broadcastWs({ event: 'conversations:updated', reason: 'handoff', convId: nextConv.id });
      this.onDesktopSync({ type: 'mobile:conversations-changed', reason: 'handoff', convId: nextConv.id });
      return this._sendJson(res, 200, { ok: true, conversation: nextConv });
    }

    // POST /api/conversations/:id/handoff-seed (edit or remove inherited summary on unsent handoff chat)
    const handoffSeedMatch = pathname.match(/^\/api\/conversations\/([^/]+)\/handoff-seed$/);
    if (req.method === 'POST' && handoffSeedMatch) {
      const convId = decodeURIComponent(handoffSeedMatch[1]);
      const body = await this._readJsonBody(req, 512 * 1024);
      const conv = this.getConversationFull(convId);
      if (!conv || conv.conversationId) {
        return this._sendJson(res, 400, { ok: false, error: '该会话已开始或不支持修改交接摘要' });
      }
      const nextSummary = String(body.summary || '').trim();
      if (nextSummary) {
        conv.forkContextSeed = nextSummary;
        conv.updatedAt = Date.now();
        this.storage.saveConversation(conv);
        this.broadcastWs({ event: 'conversations:updated', reason: 'handoff-seed', convId });
        this.onDesktopSync({ type: 'mobile:conversations-changed', reason: 'handoff-seed', convId });
        return this._sendJson(res, 200, { ok: true, conversation: conv });
      }
      delete conv.forkContextSeed;
      delete conv.handoffFrom;
      if (conv.title && /\s*·\s*续$/.test(conv.title)) conv.title = '新对话';
      if (!Array.isArray(conv.messages) || conv.messages.length === 0) {
        this.storage.deleteConversation(convId);
        this.broadcastWs({ event: 'conversations:updated', reason: 'delete', convId });
        this.onDesktopSync({ type: 'mobile:conversations-changed', reason: 'delete', convId });
        return this._sendJson(res, 200, { ok: true, deleted: true });
      }
      this.storage.saveConversation(conv);
      this.broadcastWs({ event: 'conversations:updated', reason: 'handoff-seed', convId });
      this.onDesktopSync({ type: 'mobile:conversations-changed', reason: 'handoff-seed', convId });
      return this._sendJson(res, 200, { ok: true, conversation: conv });
    }

    // POST /api/chat/send
    if (req.method === 'POST' && pathname === '/api/chat/send') {
      const body = await this._readJsonBody(req);
      const resData = await this.dispatchMobilePrompt(body);
      return this._sendJson(res, resData.ok ? 200 : 400, resData);
    }

    // POST /api/chat/stop
    if (req.method === 'POST' && pathname === '/api/chat/stop') {
      const body = await this._readJsonBody(req);
      const convId = body.convId;
      const live = this._findLiveRun(convId);
      if (live) {
        const stopped = this.runner.stopRun(live.runId);
        return this._sendJson(res, 200, { ok: true, stopped });
      }
      return this._sendJson(res, 200, { ok: true, stopped: false });
    }

    // DELETE /api/chat/queue/:convId/:idx
    const qMatch = pathname.match(/^\/api\/chat\/queue\/([^/]+)\/(\d+)$/);
    if (req.method === 'DELETE' && qMatch) {
      const convId = decodeURIComponent(qMatch[1]);
      const idx = Number(qMatch[2]);
      const q = this.queues.get(convId) || [];
      if (idx >= 0 && idx < q.length) {
        q.splice(idx, 1);
        if (q.length === 0) this.queues.delete(convId);
        this.broadcastWs({ event: 'queue:updated', convId, queue: q });
      }
      return this._sendJson(res, 200, { ok: true, queue: q });
    }

    // POST /api/upload-file (any document/log/code/image file -> PC uploaded-files / pasted-images)
    if (req.method === 'POST' && pathname === '/api/upload-file') {
      const body = await this._readJsonBody(req, 24 * 1024 * 1024);
      const filename = String(body.filename || 'upload.txt').trim() || 'upload.txt';
      let rawB64 = String(body.base64 || '');
      if (!rawB64 && typeof body.dataUrl === 'string') {
        const commaIdx = body.dataUrl.indexOf(',');
        if (commaIdx >= 0) rawB64 = body.dataUrl.slice(commaIdx + 1);
      }
      if (!rawB64) return this._sendJson(res, 400, { ok: false, error: '文件内容为空' });
      const buf = Buffer.from(rawB64, 'base64');
      if (buf.length > 20 * 1024 * 1024) {
        return this._sendJson(res, 400, { ok: false, error: '单个文件不能超过 20 MB' });
      }
      const saved = this.storage.saveUploadedFile(buf, filename);
      return this._sendJson(res, 200, {
        ok: true,
        attachment: {
          path: saved.filePath,
          name: saved.name,
          size: saved.size,
          isImage: saved.isImage,
          isVideo: Boolean(saved.isVideo)
        }
      });
    }

    // POST /api/upload-image (phone photo / screenshot -> PC pasted-images)
    if (req.method === 'POST' && pathname === '/api/upload-image') {
      const body = await this._readJsonBody(req, 16 * 1024 * 1024);
      const dataUrl = String(body.dataUrl || '');
      const m = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (!m) return this._sendJson(res, 400, { ok: false, error: '图片格式无效' });
      const ext = m[1] === 'jpeg' ? 'jpg' : m[1].replace(/[^a-z0-9]/gi, '') || 'png';
      const buf = Buffer.from(m[2], 'base64');
      const saved = this.storage.savePastedImage(buf, ext);
      return this._sendJson(res, 200, {
        ok: true,
        attachment: {
          path: saved.filePath,
          name: body.filename || saved.name,
          size: saved.size,
          isImage: true
        }
      });
    }

    // GET /api/quota
    if (req.method === 'GET' && pathname === '/api/quota') {
      const am = this._getAccounts();
      const quota = await am.refreshActiveQuota({ forceKeyring: false, allowCliFallback: true });
      if (quota && quota.ok) {
        this._cachedQuota = quota;
      }
      return this._sendJson(res, 200, { ok: true, quota });
    }

    // GET /api/accounts (safe account list + active keyring status, never returns raw RT)
    if (req.method === 'GET' && pathname === '/api/accounts') {
      const am = this._getAccounts();
      const state = await am.getState({ syncActive: true });
      return this._sendJson(res, 200, state);
    }

    // POST /api/accounts/switch
    if (req.method === 'POST' && pathname === '/api/accounts/switch') {
      const body = await this._readJsonBody(req);
      const accountId = String(body.accountId || '').trim();
      if (!accountId) {
        return this._sendJson(res, 400, { ok: false, error: '缺少 accountId' });
      }
      const am = this._getAccounts();
      const swRes = await am.switchAccount(accountId, {
        verify: body.verify !== false,
        rollbackOnFail: body.rollbackOnFail !== false,
        force: Boolean(body.force)
      });
      if (swRes && swRes.ok) {
        if (swRes.quota && swRes.quota.ok) {
          this._cachedQuota = swRes.quota;
          this.broadcastWs({ event: 'quota:updated', quota: swRes.quota });
        }
        this._warmMetadataCache(true).catch(() => {});
      }
      if (swRes?.state) {
        this.broadcastWs({ event: 'accounts:updated', state: swRes.state });
      }
      if (swRes && (swRes.ok || swRes.state)) {
        this.onDesktopSync({
          type: 'mobile:accounts-changed',
          state: swRes.state || null,
          quota: swRes.quota || null
        });
      }
      return this._sendJson(res, 200, swRes);
    }

    // POST /api/accounts/refresh-one-quota
    if (req.method === 'POST' && pathname === '/api/accounts/refresh-one-quota') {
      const body = await this._readJsonBody(req);
      const accountId = String(body.accountId || '').trim();
      if (!accountId) {
        return this._sendJson(res, 400, { ok: false, error: '缺少 accountId' });
      }
      const am = this._getAccounts();
      const oneRes = await am.refreshAccountQuota(accountId, { force: Boolean(body.force) });
      if (oneRes?.activeQuota && oneRes.activeQuota.ok) {
        this._cachedQuota = oneRes.activeQuota;
        this.broadcastWs({ event: 'quota:updated', quota: oneRes.activeQuota });
      }
      if (oneRes?.state) {
        this.broadcastWs({ event: 'accounts:updated', state: oneRes.state });
        this.onDesktopSync({
          type: 'mobile:accounts-changed',
          state: oneRes.state,
          quota: oneRes.activeQuota || null
        });
      }
      return this._sendJson(res, 200, oneRes);
    }

    // POST /api/accounts/refresh-all-quotas
    if (req.method === 'POST' && pathname === '/api/accounts/refresh-all-quotas') {
      const body = await this._readJsonBody(req);
      const am = this._getAccounts();
      const refRes = await am.refreshAllQuotas({
        force: Boolean(body.force),
        onProgress: (prog) => {
          this.broadcastWs({ event: 'accounts:refresh-progress', ...prog });
          this.onDesktopSync({ type: 'mobile:accounts-refresh-progress', progress: prog });
        }
      });
      if (refRes?.activeQuota && refRes.activeQuota.ok) {
        this._cachedQuota = refRes.activeQuota;
        this.broadcastWs({ event: 'quota:updated', quota: refRes.activeQuota });
      }
      if (refRes?.state) {
        this.broadcastWs({ event: 'accounts:updated', state: refRes.state });
        this.onDesktopSync({
          type: 'mobile:accounts-changed',
          state: refRes.state,
          quota: refRes.activeQuota || null
        });
      }
      return this._sendJson(res, 200, refRes);
    }

    // POST /api/accounts/cancel-refresh-all
    if (req.method === 'POST' && pathname === '/api/accounts/cancel-refresh-all') {
      const am = this._getAccounts();
      return this._sendJson(res, 200, am.cancelRefreshAllQuotas());
    }

    // POST /api/accounts/import-current
    if (req.method === 'POST' && pathname === '/api/accounts/import-current') {
      const am = this._getAccounts();
      const impRes = await am.importCurrentAccount({
        quota: this._cachedQuota?.ok ? this._cachedQuota : null
      });
      if (impRes?.state) {
        this.broadcastWs({ event: 'accounts:updated', state: impRes.state });
        this.onDesktopSync({ type: 'mobile:accounts-changed', state: impRes.state, quota: null });
      }
      return this._sendJson(res, 200, impRes);
    }

    // POST /api/accounts/login-rt
    if (req.method === 'POST' && pathname === '/api/accounts/login-rt') {
      const body = await this._readJsonBody(req);
      const input = String(body.input || '').trim();
      if (!input) {
        return this._sendJson(res, 400, { ok: false, error: '请输入 Refresh Token (RT)' });
      }
      const am = this._getAccounts();
      const loginRes = await am.loginWithRefreshToken({
        input,
        label: String(body.label || '').trim(),
        email: String(body.email || '').trim(),
        authMethod: String(body.authMethod || 'consumer').trim() || 'consumer',
        verify: body.verify !== false,
        rollbackOnFail: body.rollbackOnFail !== false,
        force: Boolean(body.force)
      });
      if (loginRes && loginRes.ok) {
        if (loginRes.quota && loginRes.quota.ok) {
          this._cachedQuota = loginRes.quota;
          this.broadcastWs({ event: 'quota:updated', quota: loginRes.quota });
        }
        this._warmMetadataCache(true).catch(() => {});
      }
      if (loginRes?.state) {
        this.broadcastWs({ event: 'accounts:updated', state: loginRes.state });
        this.onDesktopSync({
          type: 'mobile:accounts-changed',
          state: loginRes.state,
          quota: loginRes.quota || null
        });
      }
      return this._sendJson(res, 200, loginRes);
    }

    // GET /api/git/status
    if (req.method === 'GET' && pathname === '/api/git/status') {
      const cwd = urlObj.searchParams.get('cwd') || settings.cwd;
      const status = await getGitStatus(cwd);
      return this._sendJson(res, 200, { ok: true, status });
    }

    // GET /api/git/diff
    if (req.method === 'GET' && pathname === '/api/git/diff') {
      const cwd = urlObj.searchParams.get('cwd') || settings.cwd;
      const file = urlObj.searchParams.get('file') || '';
      const diff = await getGitDiff(cwd, file);
      return this._sendJson(res, 200, { ok: true, ...diff });
    }

    // POST /api/git/pull
    if (req.method === 'POST' && pathname === '/api/git/pull') {
      const body = await this._readJsonBody(req);
      const cwd = body.cwd || settings.cwd;
      const result = await gitPull(cwd);
      const status = await getGitStatus(cwd);
      return this._sendJson(res, result.ok ? 200 : 400, { ...result, status });
    }

    // POST /api/git/commit
    if (req.method === 'POST' && pathname === '/api/git/commit') {
      const body = await this._readJsonBody(req);
      const cwd = body.cwd || settings.cwd;
      const result = await gitCommitAll(cwd, body.message, body.files);
      const status = await getGitStatus(cwd);
      return this._sendJson(res, result.ok ? 200 : 400, { ...result, status });
    }

    // POST /api/git/generate-commit-msg
    if (req.method === 'POST' && pathname === '/api/git/generate-commit-msg') {
      const body = await this._readJsonBody(req);
      const cwd = body.cwd || settings.cwd;
      const am = this._getAccountManager ? this._getAccountManager() : this._fallbackAccountManager;
      const result = await generateGitCommitMessage({
        runner: this.runner,
        storage: this.storage,
        accountManager: am,
        cwd,
        files: Array.isArray(body.files) ? body.files : null,
        model: body.model || '',
        runId: body.runId || ''
      });
      return this._sendJson(res, result.ok ? 200 : (result.busy ? 409 : 400), result);
    }

    // POST /api/git/cancel-commit-msg
    if (req.method === 'POST' && pathname === '/api/git/cancel-commit-msg') {
      const body = await this._readJsonBody(req);
      const ok = cancelGitCommitMessage(this.runner, body.runId);
      return this._sendJson(res, 200, { ok });
    }

    // POST /api/git/discard
    if (req.method === 'POST' && pathname === '/api/git/discard') {
      const body = await this._readJsonBody(req);
      const cwd = body.cwd || settings.cwd;
      const result = await gitDiscardFile(cwd, body.file);
      const status = await getGitStatus(cwd);
      return this._sendJson(res, result.ok ? 200 : 400, { ...result, status });
    }

    // GET /api/artifacts/:conversationId
    const artMatch = pathname.match(/^\/api\/artifacts\/([^/]+)$/);
    if (req.method === 'GET' && artMatch) {
      const convId = decodeURIComponent(artMatch[1]);
      return this._sendJson(res, 200, { ok: true, artifacts: listConversationArtifacts(convId) });
    }

    // GET /api/orchestration/worker/:workerConvId
    const orchWorkerMatch = pathname.match(/^\/api\/orchestration\/worker\/([^/]+)$/);
    if (req.method === 'GET' && orchWorkerMatch) {
      const workerConvId = decodeURIComponent(orchWorkerMatch[1]);
      const worker = getWorkerTranscript(workerConvId, this.brainDir);
      return this._sendJson(res, worker.ok ? 200 : 404, { ...worker, worker });
    }

    // POST /api/orchestration/:id/steer (targeted @worker board post or graceful stop signal)
    const orchSteerMatch = pathname.match(/^\/api\/orchestration\/([^/]+)\/steer$/);
    if (req.method === 'POST' && orchSteerMatch) {
      const id = decodeURIComponent(orchSteerMatch[1]);
      this.activeConvId = id;
      const body = await this._readJsonBody(req, 256 * 1024);
      const live = this._findLiveRun(id);
      const conv = live ? live.conv : this.getConversationFull(id);
      const cliConvId = conv?.conversationId || id;
      const action = String(body.action || 'post').trim().toLowerCase();
      const target = String(body.target || body.member || '').trim();
      const message = String(body.message || body.prompt || body.text || '').trim();
      const workerConvId = String(body.workerConvId || '').trim();

      let stoppedRun = false;
      if (action === 'stop') {
        const workerLive = workerConvId ? this._findLiveRun(workerConvId) : null;
        if (workerLive) {
          stoppedRun = this.runner.stopRun(workerLive.runId);
        } else if ((!target || target.replace(/^@+/, '').toLowerCase() === 'coordinator') && live) {
          stoppedRun = this.runner.stopRun(live.runId);
        }
      }

      const steerRes = steerOrchestration({
        conversationId: cliConvId,
        action,
        target,
        message,
        customBrainDir: this.brainDir
      });
      if (!steerRes.ok && !stoppedRun) {
        return this._sendJson(res, steerRes.status || 400, steerRes);
      }

      const orchestration = getOrchestrationState(cliConvId, conv?.messages || [], this.brainDir);
      if (live && orchestration && Array.isArray(orchestration.members)) {
        const coord = orchestration.members.find((m) => m.role === 'coordinator');
        if (coord && coord.status === 'waiting') {
          coord.status = 'working';
          orchestration.summary.working += 1;
          orchestration.summary.waiting = Math.max(0, orchestration.summary.waiting - 1);
        }
      }
      if (orchestration?.active && orchestration.swarmId) {
        this._watchSwarmDir(id, orchestration.swarmId);
      }
      this.broadcastWs({
        event: 'orchestration:updated',
        convId: id,
        swarmId: orchestration?.swarmId || steerRes.swarmId || '',
        orchestration
      });
      this.onDesktopSync({
        type: 'orchestration:updated',
        convId: id,
        swarmId: orchestration?.swarmId || steerRes.swarmId || '',
        orchestration
      });
      return this._sendJson(res, 200, {
        ok: true,
        action,
        target: steerRes.target || target.replace(/^@+/, ''),
        seq: steerRes.seq || 0,
        text: steerRes.text || '',
        stoppedRun,
        orchestration
      });
    }

    // GET /api/orchestration/:id
    const orchMatch = pathname.match(/^\/api\/orchestration\/([^/]+)$/);
    if (req.method === 'GET' && orchMatch) {
      const id = decodeURIComponent(orchMatch[1]);
      this.activeConvId = id;
      const live = this._findLiveRun(id);
      let conv = null;
      if (live) {
        if (live.origin === 'desktop') {
          conv = this.getConversationFull(live.convId) || live.conv;
          const msgs = Array.isArray(conv?.messages) ? conv.messages.slice() : [];
          if (live.msg) {
            const idx = msgs.findIndex((m) => m && m.id === live.msg.id);
            if (idx >= 0) msgs[idx] = live.msg;
            else msgs.push(live.msg);
          }
          conv = { ...(conv || {}), messages: msgs };
        } else {
          conv = live.conv;
        }
      } else {
        conv = this.getConversationFull(id);
      }
      const cliConvId = conv?.conversationId || id;
      const orchestration = getOrchestrationState(cliConvId, conv?.messages || [], this.brainDir);
      if (live && orchestration && Array.isArray(orchestration.members)) {
        const coord = orchestration.members.find((m) => m.role === 'coordinator');
        if (coord && coord.status === 'waiting') {
          coord.status = 'working';
          orchestration.summary.working += 1;
          orchestration.summary.waiting = Math.max(0, orchestration.summary.waiting - 1);
        }
      }
      if (orchestration?.active && orchestration.swarmId) {
        this._watchSwarmDir(id, orchestration.swarmId);
      }
      return this._sendJson(res, 200, {
        ok: true,
        isRunning: Boolean(live),
        orchestration
      });
    }

    // GET /api/file/preview
    if (req.method === 'GET' && pathname === '/api/file/preview') {
      const filePath = urlObj.searchParams.get('path') || '';
      const convId = String(urlObj.searchParams.get('convId') || '').trim();
      const resFile = readFilePreview(filePath, {
        allowedRoots: this._getAllowedPreviewRoots(convId),
        denyRoots: this._getDenyPreviewRoots()
      });
      if (resFile && resFile.ok && resFile.isImage) {
        resFile.rawPath = resFile.filePath || filePath;
      } else if (resFile && resFile.ok && !resFile.isImage && !resFile.isMarkdown && this.highlightCodeLines) {
        resFile.highlightedLines = this.highlightCodeLines(resFile.content, resFile.ext);
      }
      return this._sendJson(res, resFile?.ok ? 200 : (resFile?.status || 404), resFile);
    }

    // GET /api/file/raw (image binary streaming for Mobile Lightbox & attachment zoom)
    if (req.method === 'GET' && pathname === '/api/file/raw') {
      const filePath = String(urlObj.searchParams.get('path') || '').trim();
      const convId = String(urlObj.searchParams.get('convId') || '').trim();
      const check = validatePreviewPath(filePath, {
        allowedRoots: this._getAllowedPreviewRoots(convId),
        denyRoots: this._getDenyPreviewRoots()
      });
      if (!check.ok) {
        return this._sendJson(res, check.status || 403, {
          ok: false,
          forbidden: Boolean(check.forbidden),
          error: check.error
        });
      }
      const safePath = check.realPath;
      const ext = path.extname(safePath).toLowerCase();
      if (!/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(ext)) {
        return this._sendJson(res, 403, { ok: false, error: '仅支持读取图片文件' });
      }
      try {
        const stat = fs.statSync(safePath);
        if (!stat.isFile() || stat.size > 25 * 1024 * 1024) {
          return this._sendJson(res, 400, { ok: false, error: '图片无效或超过 25MB 限制' });
        }
        const headers = {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Content-Length': stat.size,
          'Cache-Control': 'private, max-age=300',
          'X-Content-Type-Options': 'nosniff'
        };
        if (ext === '.svg') {
          headers['Content-Security-Policy'] = 'sandbox';
        }
        this._streamFile(res, 200, safePath, headers);
        return;
      } catch (err) {
        return this._sendJson(res, 500, { ok: false, error: err.message });
      }
    }

    // GET /api/workspace/search
    if (req.method === 'GET' && pathname === '/api/workspace/search') {
      const cwd = urlObj.searchParams.get('cwd') || settings.cwd;
      const q = urlObj.searchParams.get('q') || '';
      return this._sendJson(res, 200, { ok: true, items: searchWorkspaceFiles(cwd, q, 25) });
    }

    // GET /api/workspace/tree (directory browser for Mobile pocket file explorer)
    if (req.method === 'GET' && pathname === '/api/workspace/tree') {
      const cwd = urlObj.searchParams.get('cwd') || settings.cwd;
      const dir = urlObj.searchParams.get('dir') || '';
      const tree = listWorkspaceDirectory(cwd, dir, 200);
      return this._sendJson(res, tree.ok ? 200 : 400, tree);
    }

    // POST /api/qr (offline SVG QR generator for Fleet migration & quick sharing)
    if (req.method === 'POST' && pathname === '/api/qr') {
      const body = await this._readJsonBody(req, 64 * 1024);
      const text = String(body.text || '').trim();
      if (!text) return this._sendJson(res, 400, { ok: false, error: '二维码内容不能为空' });
      try {
        const svg = generateQrSvg(text, { quiet: 3 });
        return this._sendJson(res, 200, { ok: true, svg });
      } catch (err) {
        return this._sendJson(res, 400, { ok: false, error: `生成二维码失败：${err.message}` });
      }
    }

    // POST /api/shell/exec (lightweight zero-AI-quota shell quick command)
    if (req.method === 'POST' && pathname === '/api/shell/exec') {
      const body = await this._readJsonBody(req, 64 * 1024);
      const targetCwd = body.cwd && fs.existsSync(body.cwd) ? path.resolve(body.cwd) : (settings.cwd && fs.existsSync(settings.cwd) ? settings.cwd : os.homedir());
      const result = await runQuickShell({
        command: body.command,
        cwd: targetCwd,
        timeoutMs: body.timeoutMs
      });
      return this._sendJson(res, result.badInput ? 400 : 200, result);
    }

    // Side Chat endpoints (isolated companion chat synced across Desktop <-> Mobile)
    const sideSendMatch = pathname.match(/^\/api\/sidechat\/([^/]+)\/send$/);
    if (req.method === 'POST' && sideSendMatch) {
      const am = this._getAccounts();
      if (am && typeof am.isSwappingCredentials === 'function' && am.isSwappingCredentials()) {
        return this._sendJson(res, 409, { ok: false, busy: true, error: '电脑端正在切换账号或刷新账号额度，请稍候几秒后再发送' });
      }
      const authCheck = await am.ensureActiveAuthReady({ probeValidation: true }).catch(() => ({ ok: true }));
      if (authCheck && authCheck.ok && authCheck.recovered && authCheck.state) {
        this.broadcastWs({ event: 'accounts:updated', state: authCheck.state });
        this.onDesktopSync({ type: 'mobile:accounts-changed', state: authCheck.state, quota: authCheck.quota || null });
      }
      if (authCheck && !authCheck.ok && authCheck.authRequired) {
        return this._sendJson(res, 401, {
          ok: false,
          authRequired: true,
          state: authCheck.state || null,
          error: authCheck.error || '电脑端账号未登录或已掉线，请先重新登录或切换账号后重试'
        });
      }
      const scopeId = decodeURIComponent(sideSendMatch[1]);
      const body = await this._readJsonBody(req, 1024 * 1024);
      const resData = this.sideChatManager.send({
        scopeId,
        prompt: body.prompt,
        attachContext: body.attachContext,
        model: body.model,
        mainConvId: body.mainConvId,
        quoteText: body.quoteText,
        cwd: body.cwd,
        mode: body.mode,
        effort: body.effort,
        skipPermissions: body.skipPermissions,
        sandbox: body.sandbox,
        origin: 'mobile'
      });
      return this._sendJson(res, resData.ok ? 200 : (resData.busy ? 409 : 400), resData);
    }

    const sideStopMatch = pathname.match(/^\/api\/sidechat\/([^/]+)\/stop$/);
    if (req.method === 'POST' && sideStopMatch) {
      const scopeId = decodeURIComponent(sideStopMatch[1]);
      const resData = this.sideChatManager.stop(scopeId);
      return this._sendJson(res, 200, resData);
    }

    const sideScopeMatch = pathname.match(/^\/api\/sidechat\/([^/]+)$/);
    if (sideScopeMatch) {
      const scopeId = decodeURIComponent(sideScopeMatch[1]);
      if (req.method === 'GET') {
        return this._sendJson(res, 200, this.sideChatManager.getThread(scopeId));
      }
      if (req.method === 'DELETE') {
        return this._sendJson(res, 200, this.sideChatManager.clear(scopeId));
      }
    }

    // POST /api/settings
    if (req.method === 'POST' && pathname === '/api/settings') {
      const patch = await this._readJsonBody(req);
      const safePatch = {};
      if (typeof patch.model === 'string') safePatch.model = patch.model;
      if (typeof patch.orchestrationMode === 'boolean') safePatch.orchestrationMode = patch.orchestrationMode;
      if (typeof patch.orchestrationWorkerModel === 'string') safePatch.orchestrationWorkerModel = patch.orchestrationWorkerModel.trim();
      if (typeof patch.sideChatModel === 'string') safePatch.sideChatModel = patch.sideChatModel.trim().slice(0, 120);
      if (typeof patch.sideChatAttachContext === 'boolean') safePatch.sideChatAttachContext = patch.sideChatAttachContext;
      if (typeof patch.mode === 'string') safePatch.mode = patch.mode;
      if (typeof patch.effort === 'string') safePatch.effort = patch.effort;
      if (typeof patch.skipPermissions === 'boolean') safePatch.skipPermissions = patch.skipPermissions;
      if (typeof patch.sandbox === 'boolean') safePatch.sandbox = patch.sandbox;
      if (typeof patch.minimizeToTray === 'boolean') safePatch.minimizeToTray = patch.minimizeToTray;
      if (typeof patch.launchAtLogin === 'boolean') safePatch.launchAtLogin = patch.launchAtLogin;
      if (typeof patch.showToolSteps === 'boolean') safePatch.showToolSteps = patch.showToolSteps;
      if (Array.isArray(patch.mobileQuickChips)) {
        safePatch.mobileQuickChips = patch.mobileQuickChips
          .filter((x) => x && typeof x.label === 'string' && typeof x.prompt === 'string' && x.label.trim() && x.prompt.trim())
          .slice(0, 16)
          .map((x) => ({ label: x.label.trim().slice(0, 24), prompt: x.prompt.slice(0, 500) }));
      }
      if (Array.isArray(patch.favoriteModels)) {
        safePatch.favoriteModels = patch.favoriteModels.filter((x) => typeof x === 'string' && x.trim()).slice(0, 20);
      }
      if (typeof patch.cwd === 'string') {
        const resolved = path.resolve(patch.cwd.trim());
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
          return this._sendJson(res, 400, { ok: false, error: `目录不存在：${patch.cwd}` });
        }
        safePatch.cwd = resolved;
      }
      const next = this.storage.updateSettings(safePatch);
      const { remoteToken, remoteTunnelToken, ...safeSettings } = next;
      this.broadcastWs({ event: 'settings:updated', settings: safeSettings });
      this.onDesktopSync({ type: 'mobile:settings-changed', settings: safeSettings });
      return this._sendJson(res, 200, { ok: true, settings: safeSettings });
    }

    return this._sendJson(res, 404, { ok: false, error: '未知 API 路径' });
  }

  _getAccounts() {
    if (this._getAccountManager) {
      return this._getAccountManager();
    }
    if (!this._fallbackAccountManager) {
      this._fallbackAccountManager = new AccountManager({
        dataDir: this.storage.dataDir,
        fetchQuota: (customPath) => fetchQuotaStatus(customPath),
        getCustomAgyPath: () => this.storage.getSettings().customAgyPath,
        getRunningCount: () => this.runner?.activeProcesses?.size || 0
      });
    }
    return this._fallbackAccountManager;
  }
}

module.exports = {
  MobileBridgeServer,
  getLanIpv4Addresses,
  APK_PATH
};

// Allow standalone headless execution: `node mobile-bridge.js --name GPU-01 --port 3789 --tunnel`
if (require.main === module) {
  const getArg = (flag, envKey = '') => {
    const idx = process.argv.indexOf(flag);
    if (idx >= 0 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
      return String(process.argv[idx + 1]).trim();
    }
    return envKey && process.env[envKey] ? String(process.env[envKey]).trim() : '';
  };
  const customLabel = getArg('--name', 'AG_HOST_LABEL');
  const dataDir = getArg('--data-dir', 'AG_DATA_DIR');
  const portStr = getArg('--port', 'AG_PORT');
  const portOverride = portStr ? Number(portStr) : undefined;
  const publicUrlArg = getArg('--public-url', 'AG_PUBLIC_URL');
  const tunnelTokenArg = getArg('--tunnel-token', 'AG_TUNNEL_TOKEN');
  const storage = new StorageManager(dataDir);
  const initPatch = {};
  if (publicUrlArg) initPatch.remotePublicUrl = publicUrlArg.replace(/\/+$/, '');
  if (tunnelTokenArg) initPatch.remoteTunnelToken = tunnelTokenArg;
  if (Object.keys(initPatch).length > 0) storage.updateSettings(initPatch);

  const bridge = new MobileBridgeServer({ storage, customLabel });
  bridge.start(portOverride).then((res) => {
    if (!res.ok) {
      console.error('[Antigravity Mobile Bridge] 启动失败:', res.error);
      process.exit(1);
    }
    const st = bridge.getStatus();
    console.log('');
    console.log('=======================================================');
    console.log('  Antigravity Mobile Bridge 已启动（无窗口后台模式）');
    console.log('=======================================================');
    console.log(`  机器标识 : ${customLabel || st.hostname}`);
    console.log(`  监听端口 : 0.0.0.0:${st.port}`);
    console.log(`  配对码   : ${st.token}`);
    console.log(`  局域网地址:`);
    for (const item of st.lanIps) {
      console.log(`    - [${item.name}] http://${item.ip}:${st.port}/?token=${st.token}`);
    }
    if (st.publicUrl) {
      console.log(`  固定公网 : ${st.publicUrl}/?token=${st.token}`);
    }
    if (st.apkExists) {
      console.log(`  APK 下载 : ${st.apkDownloadUrl}`);
    }
    const wantTunnel =
      process.argv.includes('--tunnel') ||
      process.env.AG_TUNNEL === '1' ||
      Boolean(tunnelTokenArg) ||
      Boolean(storage.getSettings().remoteAutoTunnel);
    if (wantTunnel) {
      console.log(tunnelTokenArg ? '  正在启动 Cloudflare 固定域名隧道...' : '  正在启动 Cloudflare 一键公网隧道...');
      bridge.startTunnel().then((tr) => {
        if (tr.ok) {
          const finalUrl = tr.url || st.publicUrl;
          console.log(`  公网配对 : ${finalUrl}/?token=${st.token}`);
          console.log(`  公网APK  : ${finalUrl}/download/app.apk?token=${st.token}`);
        } else {
          console.error('  公网隧道失败:', tr.error);
        }
      });
    }
    console.log('=======================================================');
  });
}

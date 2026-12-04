const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_KEYRING_SERVICE = 'gemini';
const DEFAULT_KEYRING_USER = 'antigravity';
const EXPIRED_SENTINEL_ACCESS = 'pending_refresh';
const EXPIRED_SENTINEL_EXPIRY = '2000-01-01T00:00:00Z';

// Direct Google OAuth & Antigravity Cloud Code endpoints (same upstream path as agy CLI / Antigravity-Manager)
const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const TOKEN_REFRESH_SKEW_MS = 10 * 60 * 1000; // Refresh access_token when <10m remaining
const DIRECT_HTTP_TIMEOUT_MS = 15_000;
const OAUTH_USER_AGENT = 'vscode/1.X.X (Antigravity/4.3.0)';
const ANTIGRAVITY_EGRESS_USER_AGENT =
  'antigravity/hub/2.33.0 (aidev_client; os_type=windows; arch=amd64; cl=1023160026)';

// OAuth client credentials are NEVER hardcoded in source; load from local private config
// (~/.antigravity-desktop/oauth-clients.json) or environment variables (ANTIGRAVITY_OAUTH_CLIENTS).
const OAUTH_CLIENTS_ENV_KEY = 'ANTIGRAVITY_OAUTH_CLIENTS';
const OAUTH_CLIENT_ID_ENV_KEY = 'ANTIGRAVITY_OAUTH_CLIENT_ID';
const OAUTH_CLIENT_SECRET_ENV_KEY = 'ANTIGRAVITY_OAUTH_CLIENT_SECRET';

function normalizeOAuthClientEntry(entry, fallbackKey = 'consumer') {
  if (!entry || typeof entry !== 'object') return null;
  const clientId = String(entry.clientId || entry.client_id || '').trim();
  const clientSecret = String(entry.clientSecret || entry.client_secret || '').trim();
  if (!clientId || !clientSecret) return null;
  const key = String(entry.key || entry.name || fallbackKey || 'consumer').trim().toLowerCase() || 'consumer';
  return { key, clientId, clientSecret };
}

function parseOAuthClientsInput(raw) {
  const list = [];
  const push = (item, fallbackKey) => {
    const norm = normalizeOAuthClientEntry(item, fallbackKey);
    if (!norm) return;
    if (!list.some((x) => x.key === norm.key && x.clientId === norm.clientId)) {
      list.push(norm);
    }
  };

  if (Array.isArray(raw)) {
    raw.forEach((item, idx) => push(item, idx === 0 ? 'consumer' : `client_${idx}`));
    return list;
  }
  if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.clients)) {
      raw.clients.forEach((item, idx) => push(item, idx === 0 ? 'consumer' : `client_${idx}`));
    } else {
      push(raw, 'consumer');
    }
    return list;
  }

  const text = String(raw || '').trim();
  if (!text) return list;
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      return parseOAuthClientsInput(JSON.parse(text));
    } catch {}
  }

  // Pipe-delimited format: key|client_id|client_secret;key2|client_id2|client_secret2
  for (const part of text.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const cols = trimmed.split('|').map((s) => s.trim());
    if (cols.length >= 3) {
      push({ key: cols[0], clientId: cols[1], clientSecret: cols[2] }, cols[0]);
    } else if (cols.length === 2) {
      push({ key: 'consumer', clientId: cols[0], clientSecret: cols[1] }, 'consumer');
    }
  }
  return list;
}

function loadConfiguredOAuthClients({ explicitClients = null, oauthClientsFile = '', env = process.env } = {}) {
  const merged = [];
  const seen = new Set();
  const addList = (items) => {
    for (const item of parseOAuthClientsInput(items)) {
      const sig = `${item.key}:${item.clientId}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      merged.push(item);
    }
  };

  if (explicitClients) {
    addList(explicitClients);
  }
  if (env && env[OAUTH_CLIENTS_ENV_KEY]) {
    addList(env[OAUTH_CLIENTS_ENV_KEY]);
  }
  if (env && env[OAUTH_CLIENT_ID_ENV_KEY] && env[OAUTH_CLIENT_SECRET_ENV_KEY]) {
    addList([
      {
        key: 'consumer',
        clientId: env[OAUTH_CLIENT_ID_ENV_KEY],
        clientSecret: env[OAUTH_CLIENT_SECRET_ENV_KEY]
      }
    ]);
  }
  if (oauthClientsFile) {
    try {
      if (fs.existsSync(oauthClientsFile)) {
        const raw = fs.readFileSync(oauthClientsFile, 'utf8');
        addList(raw);
      }
    } catch {}
  }
  return merged;
}

// Quota summary must use inference-aligned hosts (Daily -> Sandbox); never Prod (Prod diverges on Gemini quota)
const QUOTA_SUMMARY_ENDPOINTS = [
  'https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary',
  'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:retrieveUserQuotaSummary'
];

// Subscription tier & project_id control plane (Daily -> Sandbox -> Prod)
const LOAD_CODE_ASSIST_ENDPOINTS = [
  'https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
  'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:loadCodeAssist',
  'https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist'
];

function extractEndpointHost(url) {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return String(url || '').toLowerCase();
  }
}

class EndpointHealthTracker {
  constructor(cooldownMs = 60_000, sandboxCooldownMs = 300_000) {
    this.cooldownMs = cooldownMs;
    this.sandboxCooldownMs = sandboxCooldownMs;
    this.failures = new Map();
  }

  _isSandbox(host) {
    return host.includes('.sandbox.');
  }

  markFailure(url) {
    const host = extractEndpointHost(url);
    if (host) this.failures.set(host, Date.now());
  }

  markSuccess(url) {
    const host = extractEndpointHost(url);
    if (host) this.failures.delete(host);
  }

  isHealthy(url) {
    const host = extractEndpointHost(url);
    const failedAt = this.failures.get(host);
    if (!failedAt) return true;
    const cd = this._isSandbox(host) ? this.sandboxCooldownMs : this.cooldownMs;
    if (Date.now() - failedAt >= cd) {
      this.failures.delete(host);
      return true;
    }
    return false;
  }

  // Never promote sandbox endpoints ahead of non-sandbox primary endpoints
  getOrderedEndpoints(endpoints) {
    const healthyPrimary = [];
    const coolingPrimary = [];
    const healthySandbox = [];
    const coolingSandbox = [];
    for (const ep of endpoints) {
      const host = extractEndpointHost(ep);
      const isSb = this._isSandbox(host);
      const ok = this.isHealthy(ep);
      if (!isSb) {
        if (ok) healthyPrimary.push(ep);
        else coolingPrimary.push(ep);
      } else {
        if (ok) healthySandbox.push(ep);
        else coolingSandbox.push(ep);
      }
    }
    return [...healthyPrimary, ...coolingPrimary, ...healthySandbox, ...coolingSandbox];
  }
}

function normalizeSubscriptionTier(rawTier) {
  const raw = String(rawTier || '').trim();
  const lower = raw.toLowerCase();
  if (!lower) return '';
  if (lower.includes('ultra') || lower.includes('helium')) return 'ULTRA';
  if (lower.includes('free') || lower.includes('starter')) return 'FREE';
  if (lower.includes('pro') || lower.includes('premium') || lower.includes('advanced')) return 'PRO';
  if (
    lower.includes('enterprise') ||
    lower.includes('standard') ||
    lower.includes('business') ||
    lower.startsWith('gcp_') ||
    lower.includes('vertex')
  ) {
    return 'ENTERPRISE';
  }
  return '';
}

function normalizeQuotaWindow(rawWindow, bucketId = '') {
  const w = String(rawWindow || '').trim().toLowerCase();
  const id = String(bucketId || '').trim().toLowerCase();
  if (/5h|five.?hour|hour/.test(w)) return '5h';
  if (/week|7d/.test(w)) return 'weekly';
  if (w) return w;
  if (/5h|five.?hour|hour/.test(id)) return '5h';
  if (/week|7d/.test(id)) return 'weekly';
  return '';
}

function normalizeQuotaSummaryPayload(data, { existingQuota = null, subscriptionTier = '', rawTier = '' } = {}) {
  const rawGroups = Array.isArray(data?.groups) ? data.groups : [];
  const groups = [];
  for (const g of rawGroups) {
    if (!g || typeof g !== 'object') continue;
    const name = String(g.displayName || g.name || '').trim() || '模型';
    const description = String(g.description || '').trim();
    const rawBuckets = Array.isArray(g.buckets) ? g.buckets : [];
    const buckets = [];
    for (const b of rawBuckets) {
      if (!b || typeof b !== 'object') continue;
      const id = String(b.bucketId || b.id || '').trim();
      const win = normalizeQuotaWindow(b.window, id);
      const resetTime = String(b.resetTime || b.reset_time || '').trim();
      const rawFrac = b.remainingFraction !== undefined ? b.remainingFraction : b.remaining_fraction;
      let frac = null;
      if (typeof rawFrac === 'number' && Number.isFinite(rawFrac)) {
        frac = Math.max(0, Math.min(1, rawFrac));
      } else if (resetTime && !resetTime.startsWith('1970-')) {
        // Proto3 JSON omits 0-value floats: missing remainingFraction with active resetTime means 0% exhausted
        frac = 0;
      }
      if (frac === null) continue;
      buckets.push({
        id,
        name: String(b.displayName || b.name || (win === '5h' ? 'Five Hour Limit Remaining' : win === 'weekly' ? 'Weekly Limit Remaining' : id)).trim(),
        description: String(b.description || '').trim(),
        window: win,
        remaining_fraction: frac,
        reset_time: resetTime
      });
    }
    if (buckets.length > 0) {
      groups.push({ name, description, buckets });
    }
  }

  const tier = subscriptionTier || existingQuota?.subscriptionTier || '';
  const rTier = rawTier || existingQuota?.rawTier || '';
  return {
    ok: groups.length > 0,
    fetchedAt: Date.now(),
    source: 'direct-http',
    description: String(data?.description || existingQuota?.description || '').trim(),
    groups,
    credits: existingQuota?.credits || null,
    subscriptionTier: tier,
    rawTier: rTier,
    error: groups.length > 0 ? '' : '未返回有效的配额分组数据'
  };
}

function decodeJwtPayload(jwtToken) {
  try {
    const parts = String(jwtToken || '').split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const json = Buffer.from(b64 + pad, 'base64').toString('utf8');
    const obj = JSON.parse(json);
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

function sleepCancelable(ms, signal = null) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function createLinkedSignal(parentSignal, timeoutMs) {
  if (typeof AbortController !== 'function') {
    return { signal: undefined, cleanup: () => {} };
  }
  const ctrl = new AbortController();
  const onParentAbort = () => ctrl.abort(parentSignal.reason || new Error('Aborted'));
  if (parentSignal) {
    if (parentSignal.aborted) {
      ctrl.abort(parentSignal.reason || new Error('Aborted'));
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  const timer = timeoutMs > 0 ? setTimeout(() => ctrl.abort(new Error('Request timeout')), timeoutMs) : null;
  return {
    signal: ctrl.signal,
    cleanup: () => {
      if (timer) clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
    }
  };
}

function isValidationRequiredText(text) {
  const lower = String(text || '').toLowerCase();
  return (
    lower.includes('validation_required') ||
    lower.includes('validation_url') ||
    lower.includes('verify your account') ||
    lower.includes('further action is required') ||
    lower.includes('eligibility check failed') ||
    lower.includes('not eligible for antigravity') ||
    lower.includes('accounts.google.com/v3/signin/continue')
  );
}

function extractValidationUrl(rawText) {
  const raw = String(rawText || '').trim();
  if (!raw) return '';
  if (raw.startsWith('{') || raw.includes('"validation_url"')) {
    try {
      const parsed = JSON.parse(raw);
      const details = parsed?.error?.details;
      if (Array.isArray(details)) {
        for (const d of details) {
          const vUrl = d?.metadata?.validation_url;
          if (typeof vUrl === 'string' && /^https:\/\//i.test(vUrl.trim())) {
            return vUrl.trim();
          }
          if (Array.isArray(d?.links)) {
            for (const lnk of d.links) {
              if (typeof lnk?.url === 'string' && /^https:\/\/accounts\.google\.com\//i.test(lnk.url.trim())) {
                return lnk.url.trim();
              }
            }
          }
        }
      }
    } catch {}
  }
  const m = raw.match(/https:\/\/accounts\.google\.com\/(?:v3\/signin\/continue|signin\/continue)[^\s"'<>\\]+/i);
  return m ? m[0].replace(/[),.;]+$/, '') : '';
}

function sha256Hex(str) {
  return crypto.createHash('sha256').update(String(str || ''), 'utf8').digest('hex');
}

function maskRefreshToken(rt) {
  const s = String(rt || '').trim();
  if (!s) return '';
  if (s.length <= 14) return `${s.slice(0, 4)}…${s.slice(-3)}`;
  return `${s.slice(0, 8)}…${s.slice(-6)}`;
}

function atomicWriteJson(filePath, data, mode = 0o600) {
  const parent = path.dirname(filePath);
  if (!fs.existsSync(parent)) {
    fs.mkdirSync(parent, { recursive: true });
  }
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode });
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fs.copyFileSync(tmpPath, filePath);
      fs.unlinkSync(tmpPath);
    } catch {
      try { fs.unlinkSync(tmpPath); } catch {}
      throw err;
    }
  }
  try {
    if (process.platform !== 'win32') fs.chmodSync(filePath, mode);
  } catch {}
}

function runCommandWithStdin(bin, args, stdinText = null, timeoutMs = 12000) {
  return new Promise((resolve) => {
    let stdoutBufs = [];
    let stderrBufs = [];
    let settled = false;
    let child;
    try {
      child = spawn(bin, args, {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });
    } catch (err) {
      resolve({ ok: false, code: -1, stdout: '', stderr: err.message || String(err) });
      return;
    }

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      resolve({ ok: false, code: -1, stdout: '', stderr: '操作超时' });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => stdoutBufs.push(chunk));
    child.stderr.on('data', (chunk) => stderrBufs.push(chunk));

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, code: -1, stdout: '', stderr: err.message || String(err) });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        code: typeof code === 'number' ? code : -1,
        stdout: Buffer.concat(stdoutBufs).toString('utf8'),
        stderr: Buffer.concat(stderrBufs).toString('utf8')
      });
    });

    try {
      if (stdinText !== null && stdinText !== undefined) {
        child.stdin.write(String(stdinText), 'utf8');
      }
      child.stdin.end();
    } catch {}
  });
}

function buildWindowsCredPsScript(action, targetName, userName) {
  const safeTarget = String(targetName || '').replace(/'/g, "''");
  const safeUser = String(userName || '').replace(/'/g, "''");
  const safeAction = String(action || 'read').replace(/'/g, "''");

  return `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$code = @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

public static class AgWinCred {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL {
        public uint Flags;
        public uint Type;
        public string TargetName;
        public string Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }

    [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredRead(string target, uint type, uint flags, out IntPtr credPtr);

    [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredWrite(ref CREDENTIAL cred, uint flags);

    [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredDelete(string target, uint type, uint flags);

    [DllImport("advapi32.dll", EntryPoint = "CredFree", SetLastError = true)]
    public static extern void CredFree(IntPtr cred);

    public static int Read(string target) {
        IntPtr ptr;
        if (!CredRead(target, 1, 0, out ptr)) {
            int err = Marshal.GetLastWin32Error();
            if (err == 1168) return 0; // ERROR_NOT_FOUND
            Console.Error.Write("CredReadW failed: " + err);
            return 2;
        }
        try {
            CREDENTIAL cred = (CREDENTIAL)Marshal.PtrToStructure(ptr, typeof(CREDENTIAL));
            byte[] bytes = new byte[cred.CredentialBlobSize];
            if (cred.CredentialBlobSize > 0) {
                Marshal.Copy(cred.CredentialBlob, bytes, 0, (int)cred.CredentialBlobSize);
            }
            int zeroCount = 0;
            for (int i = 1; i < Math.Min(bytes.Length, 40); i += 2) {
                if (bytes[i] == 0) zeroCount++;
            }
            bool likelyUtf16 = bytes.Length >= 4 && (bytes.Length % 2 == 0) && zeroCount > 8;
            byte[] outBytes = likelyUtf16 ? Encoding.UTF8.GetBytes(Encoding.Unicode.GetString(bytes)) : bytes;
            using (Stream stdout = Console.OpenStandardOutput()) {
                stdout.Write(outBytes, 0, outBytes.Length);
                stdout.Flush();
            }
            return 0;
        } finally {
            CredFree(ptr);
        }
    }

    public static int Write(string target, string user) {
        byte[] blob;
        using (Stream stdin = Console.OpenStandardInput())
        using (MemoryStream ms = new MemoryStream()) {
            stdin.CopyTo(ms);
            blob = ms.ToArray();
        }
        if (blob.Length > 2560) {
            Console.Error.Write("Credential blob exceeds Windows limit (2560 bytes): " + blob.Length);
            return 3;
        }
        IntPtr blobPtr = blob.Length > 0 ? Marshal.AllocHGlobal(blob.Length) : IntPtr.Zero;
        try {
            if (blob.Length > 0) Marshal.Copy(blob, 0, blobPtr, blob.Length);
            CREDENTIAL cred = new CREDENTIAL();
            cred.Flags = 0;
            cred.Type = 1; // CRED_TYPE_GENERIC
            cred.TargetName = target;
            cred.Comment = null;
            cred.CredentialBlobSize = (uint)blob.Length;
            cred.CredentialBlob = blobPtr;
            cred.Persist = 2; // CRED_PERSIST_LOCAL_MACHINE
            cred.AttributeCount = 0;
            cred.Attributes = IntPtr.Zero;
            cred.TargetAlias = null;
            cred.UserName = user;
            if (!CredWrite(ref cred, 0)) {
                int err = Marshal.GetLastWin32Error();
                Console.Error.Write("CredWriteW failed: " + err);
                return 2;
            }
            return 0;
        } finally {
            if (blobPtr != IntPtr.Zero) Marshal.FreeHGlobal(blobPtr);
        }
    }

    public static int Delete(string target) {
        if (!CredDelete(target, 1, 0)) {
            int err = Marshal.GetLastWin32Error();
            if (err == 1168) return 0; // ERROR_NOT_FOUND
            Console.Error.Write("CredDeleteW failed: " + err);
            return 2;
        }
        return 0;
    }
}
'@

if (-not ('AgWinCred' -as [type])) {
    Add-Type -TypeDefinition $code
}

$act = '${safeAction}'
$tgt = '${safeTarget}'
$usr = '${safeUser}'

if ($act -eq 'read') {
    exit ([AgWinCred]::Read($tgt))
} elseif ($act -eq 'write') {
    exit ([AgWinCred]::Write($tgt, $usr))
} elseif ($act -eq 'delete') {
    exit ([AgWinCred]::Delete($tgt))
} else {
    [Console]::Error.Write("Unknown action: " + $act)
    exit 1
}
`;
}

class KeyringAdapter {
  constructor(options = {}) {
    this.service = options.service || DEFAULT_KEYRING_SERVICE;
    this.user = options.user || DEFAULT_KEYRING_USER;
    this.targetName = options.targetName || `${this.service}:${this.user}`;
    this.fallbackFile =
      options.fallbackFile !== undefined
        ? options.fallbackFile
        : path.join(os.homedir(), '.gemini', 'antigravity-cli', 'antigravity-oauth-token');
  }

  _readFallbackFile() {
    try {
      if (this.fallbackFile && fs.existsSync(this.fallbackFile)) {
        const txt = fs.readFileSync(this.fallbackFile, 'utf8').trim();
        return txt || null;
      }
    } catch {}
    return null;
  }

  _writeFallbackFile(raw) {
    if (!this.fallbackFile) return false;
    const parent = path.dirname(this.fallbackFile);
    if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
    fs.writeFileSync(this.fallbackFile, String(raw || ''), { encoding: 'utf8', mode: 0o600 });
    try {
      if (process.platform !== 'win32') fs.chmodSync(this.fallbackFile, 0o600);
    } catch {}
    return true;
  }

  _deleteFallbackFile() {
    try {
      if (this.fallbackFile && fs.existsSync(this.fallbackFile)) {
        fs.unlinkSync(this.fallbackFile);
      }
    } catch {}
  }

  async readRaw() {
    if (process.platform === 'win32') {
      const script = buildWindowsCredPsScript('read', this.targetName, this.user);
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      const res = await runCommandWithStdin(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
        null,
        15000
      );
      if (!res.ok) {
        const fb = this._readFallbackFile();
        if (fb) return fb;
        throw new Error(res.stderr.trim() || '无法读取 Windows 凭证管理器');
      }
      const txt = res.stdout.trim();
      return txt || this._readFallbackFile();
    }

    if (process.platform === 'darwin') {
      const res = await runCommandWithStdin(
        'security',
        ['find-generic-password', '-s', this.service, '-a', this.user, '-w'],
        null,
        10000
      );
      if (res.ok && res.stdout.trim()) return res.stdout.trim();
      return this._readFallbackFile();
    }

    // Linux: secret-tool with file fallback
    const res = await runCommandWithStdin(
      'secret-tool',
      ['lookup', 'service', this.service, 'username', this.user],
      null,
      8000
    );
    if (res.ok && res.stdout.trim()) return res.stdout.trim();
    return this._readFallbackFile();
  }

  async writeRaw(rawText) {
    const payload = String(rawText || '');
    if (!payload) throw new Error('凭证内容为空');

    if (process.platform === 'win32') {
      const script = buildWindowsCredPsScript('write', this.targetName, this.user);
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      const res = await runCommandWithStdin(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
        payload,
        15000
      );
      if (!res.ok) {
        throw new Error(res.stderr.trim() || '写入 Windows 凭证管理器失败');
      }
      return true;
    }

    if (process.platform === 'darwin') {
      const hex = Buffer.from(payload, 'utf8').toString('hex');
      const safeSvc = this.service.replace(/"/g, '\\"');
      const safeUsr = this.user.replace(/"/g, '\\"');
      const cmdLine = `add-generic-password -U -s "${safeSvc}" -a "${safeUsr}" -X ${hex}\n`;
      const res = await runCommandWithStdin('security', ['-i'], cmdLine, 10000);
      if (!res.ok) {
        throw new Error(res.stderr.trim() || '写入 macOS Keychain 失败');
      }
      return true;
    }

    // Linux: try secret-tool, fall back to 0600 file
    const res = await runCommandWithStdin(
      'secret-tool',
      ['store', `--label=${this.targetName}`, 'service', this.service, 'username', this.user],
      payload,
      8000
    );
    if (res.ok) return true;
    this._writeFallbackFile(payload);
    return true;
  }

  async deleteRaw() {
    this._deleteFallbackFile();

    if (process.platform === 'win32') {
      const script = buildWindowsCredPsScript('delete', this.targetName, this.user);
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      const res = await runCommandWithStdin(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
        null,
        15000
      );
      if (!res.ok) {
        throw new Error(res.stderr.trim() || '清除 Windows 凭证管理器条目失败');
      }
      return true;
    }

    if (process.platform === 'darwin') {
      await runCommandWithStdin(
        'security',
        ['delete-generic-password', '-s', this.service, '-a', this.user],
        null,
        10000
      );
      return true;
    }

    await runCommandWithStdin(
      'secret-tool',
      ['clear', 'service', this.service, 'username', this.user],
      null,
      8000
    );
    return true;
  }
}

function decodeKeyringText(rawText) {
  let txt = String(rawText || '').trim();
  if (!txt) return '';
  if (txt.startsWith('go-keyring-base64:')) {
    try {
      txt = Buffer.from(txt.slice('go-keyring-base64:'.length), 'base64').toString('utf8').trim();
    } catch {}
  }
  return txt;
}

function parseKeyringBlob(rawText) {
  const decoded = decodeKeyringText(rawText);
  if (!decoded) return null;
  let obj;
  try {
    obj = JSON.parse(decoded);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object') return null;

  const tok = obj.token && typeof obj.token === 'object' ? obj.token : obj;
  const refreshToken = String(tok.refresh_token || tok.refreshToken || '').trim();
  const accessToken = String(tok.access_token || tok.accessToken || '').trim();
  const tokenType = String(tok.token_type || tok.tokenType || 'Bearer').trim() || 'Bearer';
  const expiry = String(tok.expiry || '').trim();
  const expiresIn = Number(tok.expires_in || tok.expiresIn || 0) || 0;
  const authMethod = String(obj.auth_method || obj.authMethod || 'consumer').trim() || 'consumer';
  const email = String(obj.id_token_email || obj.email || '').trim();

  if (!refreshToken && !accessToken) return null;

  return {
    raw: decoded,
    accessToken,
    refreshToken,
    tokenType,
    expiry,
    expiresIn,
    authMethod,
    email
  };
}

function isAccessTokenFresh(accessToken, expiryIso, marginMs = 120_000) {
  const tok = String(accessToken || '').trim();
  if (!tok || tok === EXPIRED_SENTINEL_ACCESS) return false;
  const expMs = Date.parse(String(expiryIso || ''));
  if (!expMs || Number.isNaN(expMs)) return false;
  return expMs - Date.now() > marginMs;
}

function buildKeyringPayload({
  accessToken = '',
  refreshToken = '',
  tokenType = 'Bearer',
  expiry = '',
  expiresIn = 3599,
  authMethod = 'consumer',
  email = '',
  forceRefresh = false
} = {}) {
  const rt = String(refreshToken || '').trim();
  if (!rt) throw new Error('缺少有效的 Refresh Token');
  const keepAccess = !forceRefresh && isAccessTokenFresh(accessToken, expiry);

  const payload = {
    token: {
      access_token: keepAccess ? String(accessToken).trim() : EXPIRED_SENTINEL_ACCESS,
      token_type: String(tokenType || 'Bearer').trim() || 'Bearer',
      refresh_token: rt,
      expiry: keepAccess ? String(expiry).trim() : EXPIRED_SENTINEL_EXPIRY,
      expires_in: keepAccess ? (Number(expiresIn) || 3599) : 0
    },
    auth_method: String(authMethod || 'consumer').trim() || 'consumer',
    id_token_email: String(email || '').trim()
  };

  return JSON.stringify(payload);
}

function normalizeEmail(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return m ? m[0].toLowerCase() : '';
}

function parseRtImportInput(rawInput, defaults = {}) {
  const text = String(rawInput || '').trim();
  if (!text) return [];

  const defaultAuth = String(defaults.authMethod || 'consumer').trim() || 'consumer';
  const defaultLabel = String(defaults.label || '').trim();
  const defaultEmail = normalizeEmail(defaults.email || '');

  const results = [];
  const seenRt = new Set();

  const pushEntry = (entry) => {
    const rt = String(entry?.refreshToken || '').trim();
    if (!rt || rt.length < 16 || /\s/.test(rt)) return;
    if (seenRt.has(rt)) return;
    seenRt.add(rt);
    results.push({
      refreshToken: rt,
      accessToken: String(entry.accessToken || '').trim(),
      expiry: String(entry.expiry || '').trim(),
      expiresIn: Number(entry.expiresIn || 0) || 0,
      email: normalizeEmail(entry.email) || defaultEmail,
      label: String(entry.label || '').trim().slice(0, 60) || defaultLabel,
      name: String(entry.name || '').trim().slice(0, 80),
      picture: String(entry.picture || '').trim(),
      authMethod: String(entry.authMethod || defaultAuth).trim() || 'consumer',
      defaultProjectId: String(entry.defaultProjectId || '').trim(),
      onboardingJson: String(entry.onboardingJson || '').trim()
    });
  };

  // 1. Try JSON (single object, array, or { accounts: [...] })
  const maybeJson = decodeKeyringText(text);
  if (maybeJson.startsWith('{') || maybeJson.startsWith('[')) {
    try {
      const parsed = JSON.parse(maybeJson);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.accounts)
        ? parsed.accounts
        : [parsed];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const tok = item.token && typeof item.token === 'object' ? item.token : item;
        const rt = tok.refresh_token || tok.refreshToken || item.rt || item.refresh_token || item.refreshToken || '';
        if (!rt) continue;
        pushEntry({
          refreshToken: rt,
          accessToken: tok.access_token || tok.accessToken || '',
          expiry: tok.expiry || item.tokenExpiry || '',
          expiresIn: tok.expires_in || item.expiresIn || 0,
          email: item.id_token_email || item.email || item.account || '',
          label: item.label || item.alias || item.note || item.name || '',
          name: item.name || '',
          picture: item.picture || '',
          authMethod: item.auth_method || item.authMethod || defaultAuth,
          defaultProjectId: item.defaultProjectId || '',
          onboardingJson: item.onboardingJson || ''
        });
      }
      if (results.length > 0) return results;
    } catch {}
  }

  // 2. Line-by-line parser: supports raw "1//...", "email----1//...", "label|email|1//...", "email:1//...", "email\t1//..."
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;

    // Look for standard Google OAuth refresh token pattern "1//..."
    const rtMatch = line.match(/(1\/\/[A-Za-z0-9._~+/=-]{20,})/);
    if (rtMatch) {
      const rt = rtMatch[1].trim();
      const rest = line.replace(rt, ' ').trim();
      const email = normalizeEmail(rest);
      let label = '';
      // Try to extract optional label from remaining tokens (not email, not separators)
      const cleaned = rest
        .replace(email || '\0', ' ')
        .replace(/refresh_token\s*[:=]/gi, ' ')
        .replace(/^[-:|,\t\s]+|[-:|,\t\s]+$/g, '')
        .trim();
      if (cleaned && cleaned.length <= 48 && !/^[-:|,\s]+$/.test(cleaned)) {
        const firstPart = cleaned.split(/----|[|\t,]/)[0].trim();
        if (firstPart && firstPart !== email) label = firstPart;
      }
      pushEntry({
        refreshToken: rt,
        email,
        label,
        authMethod: defaultAuth
      });
      continue;
    }

    // Fallback for single-line non-standard refresh token pasted alone
    if (lines.length === 1 && !/\s/.test(line) && line.length >= 24) {
      pushEntry({
        refreshToken: line,
        email: defaultEmail,
        label: defaultLabel,
        authMethod: defaultAuth
      });
    }
  }

  return results;
}

class AccountManager {
  constructor(options = {}) {
    this.dataDir = options.dataDir ? path.resolve(options.dataDir) : path.join(os.homedir(), '.antigravity-desktop');
    this.accountsFile = path.join(this.dataDir, 'accounts.json');
    this.oauthClientsFile = options.oauthClientsFile
      ? path.resolve(options.oauthClientsFile)
      : path.join(this.dataDir, 'oauth-clients.json');
    this._explicitOAuthClients = Array.isArray(options.oauthClients) ? options.oauthClients : null;
    this.cliCacheDir = options.cliCacheDir
      ? path.resolve(options.cliCacheDir)
      : path.join(os.homedir(), '.gemini', 'antigravity-cli', 'cache');
    this.keyring = options.keyring || new KeyringAdapter();
    this.crypto = options.crypto || null; // optional { isAvailable(), encrypt(str), decrypt(str) }
    this.fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.fetchQuota = options.fetchQuota || null;
    this.getCustomAgyPath = options.getCustomAgyPath || (() => '');
    this.getRunningCount = options.getRunningCount || (() => 0);
    this._lock = Promise.resolve();
    this._swappingDepth = 0;
    this._swapReason = '';
    this._cancelRefreshAllRequested = false;
    this._refreshAllRunning = false;
    this._refreshAllAbortController = null;
    this._endpointHealth = new EndpointHealthTracker();
    this._lastActiveCred = null;
    this._lastActiveCredAt = 0;
    this._authFailure = null;
    this._accounts = this._loadVault();
  }

  _withLock(fn) {
    const run = this._lock.then(() => fn(), () => fn());
    this._lock = run.catch(() => {});
    return run;
  }

  isSwappingCredentials() {
    return this._swappingDepth > 0;
  }

  getSwapStatus() {
    return {
      swapping: this._swappingDepth > 0,
      reason: this._swapReason || ''
    };
  }

  async _runWithSwapGuard(reason, fn) {
    this._swappingDepth++;
    this._swapReason = reason || 'swap';
    try {
      return await fn();
    } finally {
      this._swappingDepth = Math.max(0, this._swappingDepth - 1);
      if (this._swappingDepth === 0) this._swapReason = '';
    }
  }

  cancelRefreshAllQuotas() {
    if (this._refreshAllRunning || (this._swappingDepth > 0 && this._swapReason === 'refresh-all-quotas')) {
      this._cancelRefreshAllRequested = true;
      try {
        this._refreshAllAbortController?.abort(new Error('Cancelled by user'));
      } catch {}
      return { ok: true, cancelling: true };
    }
    return { ok: true, cancelling: false };
  }

  _canEncrypt() {
    try {
      return Boolean(this.crypto && typeof this.crypto.isAvailable === 'function' && this.crypto.isAvailable());
    } catch {
      return false;
    }
  }

  _encryptSecret(plain) {
    const str = String(plain || '');
    if (!str) return '';
    if (this._canEncrypt()) {
      try {
        return `enc:${this.crypto.encrypt(str)}`;
      } catch {}
    }
    return str;
  }

  _decryptSecret(stored) {
    const str = String(stored || '');
    if (!str) return '';
    if (str.startsWith('enc:')) {
      if (!this.crypto || typeof this.crypto.decrypt !== 'function') return '';
      try {
        return this.crypto.decrypt(str.slice(4));
      } catch {
        return '';
      }
    }
    return str;
  }

  _loadVault() {
    if (!fs.existsSync(this.accountsFile)) return [];
    try {
      const raw = JSON.parse(fs.readFileSync(this.accountsFile, 'utf8'));
      const list = Array.isArray(raw?.accounts) ? raw.accounts : [];
      return list
        .filter((a) => a && typeof a === 'object' && a.id)
        .map((a) => {
          const rt = this._decryptSecret(a.refreshToken);
          const at = this._decryptSecret(a.accessToken);
          return {
            id: String(a.id),
            label: String(a.label || '').trim(),
            email: normalizeEmail(a.email) || String(a.email || '').trim(),
            name: String(a.name || '').trim(),
            picture: String(a.picture || '').trim(),
            authMethod: String(a.authMethod || 'consumer').trim() || 'consumer',
            oauthClientKey: String(a.oauthClientKey || '').trim(),
            subscriptionTier: String(a.subscriptionTier || a.quota?.subscriptionTier || '').trim(),
            rawTier: String(a.rawTier || a.quota?.rawTier || '').trim(),
            rtHash: String(a.rtHash || (rt ? sha256Hex(rt) : '')),
            rtPreview: String(a.rtPreview || (rt ? maskRefreshToken(rt) : '')),
            refreshToken: rt,
            accessToken: at,
            tokenExpiry: String(a.tokenExpiry || '').trim(),
            expiresIn: Number(a.expiresIn || 0) || 0,
            defaultProjectId: String(a.defaultProjectId || '').trim(),
            onboardingJson: String(a.onboardingJson || '').trim(),
            quota: a.quota && typeof a.quota === 'object' ? a.quota : null,
            status: String(a.status || 'unverified'),
            lastError: String(a.lastError || ''),
            createdAt: Number(a.createdAt || 0) || Date.now(),
            updatedAt: Number(a.updatedAt || 0) || Date.now(),
            lastUsedAt: Number(a.lastUsedAt || 0) || 0
          };
        });
    } catch {
      return [];
    }
  }

  _saveVault() {
    const encrypted = this._canEncrypt();
    const serialized = {
      version: 1,
      encrypted,
      updatedAt: Date.now(),
      accounts: this._accounts.map((a) => ({
        id: a.id,
        label: a.label || '',
        email: a.email || '',
        name: a.name || '',
        picture: a.picture || '',
        authMethod: a.authMethod || 'consumer',
        oauthClientKey: a.oauthClientKey || '',
        subscriptionTier: a.subscriptionTier || a.quota?.subscriptionTier || '',
        rawTier: a.rawTier || a.quota?.rawTier || '',
        rtHash: a.rtHash || (a.refreshToken ? sha256Hex(a.refreshToken) : ''),
        rtPreview: a.rtPreview || (a.refreshToken ? maskRefreshToken(a.refreshToken) : ''),
        refreshToken: this._encryptSecret(a.refreshToken),
        accessToken: this._encryptSecret(a.accessToken),
        tokenExpiry: a.tokenExpiry || '',
        expiresIn: Number(a.expiresIn || 0) || 0,
        defaultProjectId: a.defaultProjectId || '',
        onboardingJson: a.onboardingJson || '',
        quota: a.quota || null,
        status: a.status || 'unverified',
        lastError: a.lastError || '',
        createdAt: a.createdAt || Date.now(),
        updatedAt: a.updatedAt || Date.now(),
        lastUsedAt: a.lastUsedAt || 0
      }))
    };
    atomicWriteJson(this.accountsFile, serialized, 0o600);
  }

  _readCliCacheFiles() {
    const projectFile = path.join(this.cliCacheDir, 'default_project_id.txt');
    const onboardingFile = path.join(this.cliCacheDir, 'onboarding.json');
    let defaultProjectId = null;
    let onboardingJson = null;
    try {
      if (fs.existsSync(projectFile)) {
        defaultProjectId = fs.readFileSync(projectFile, 'utf8');
      }
    } catch {}
    try {
      if (fs.existsSync(onboardingFile)) {
        onboardingJson = fs.readFileSync(onboardingFile, 'utf8');
      }
    } catch {}
    return { defaultProjectId, onboardingJson };
  }

  _writeCliCacheFiles({ defaultProjectId = null, onboardingJson = null } = {}) {
    const projectFile = path.join(this.cliCacheDir, 'default_project_id.txt');
    const onboardingFile = path.join(this.cliCacheDir, 'onboarding.json');
    try {
      if (!fs.existsSync(this.cliCacheDir)) fs.mkdirSync(this.cliCacheDir, { recursive: true });
    } catch {}

    try {
      if (typeof defaultProjectId === 'string' && defaultProjectId.trim()) {
        fs.writeFileSync(projectFile, defaultProjectId, 'utf8');
      } else if (fs.existsSync(projectFile)) {
        fs.unlinkSync(projectFile);
      }
    } catch {}

    try {
      if (typeof onboardingJson === 'string' && onboardingJson.trim()) {
        fs.writeFileSync(onboardingFile, onboardingJson, 'utf8');
      } else if (fs.existsSync(onboardingFile)) {
        fs.unlinkSync(onboardingFile);
      }
    } catch {}
  }

  _getCandidateOAuthClients(preferredKey = '') {
    const configured = loadConfiguredOAuthClients({
      explicitClients: this._explicitOAuthClients,
      oauthClientsFile: this.oauthClientsFile
    });
    if (configured.length === 0) return [];

    const key = String(preferredKey || '').trim().toLowerCase();
    const ordered = [];
    const pushMatch = (pred) => {
      for (const c of configured) {
        if (pred(c) && !ordered.includes(c)) ordered.push(c);
      }
    };
    if (key === 'enterprise' || key === 'gcp' || key.includes('vertex')) {
      pushMatch((c) => c.key === 'enterprise' || c.key.includes('gcp') || c.key.includes('vertex'));
      pushMatch((c) => c.key === 'consumer' || c.key.includes('personal'));
    } else if (key) {
      pushMatch((c) => c.key === key);
      pushMatch((c) => c.key === 'consumer' || c.key.includes('personal'));
      pushMatch((c) => c.key === 'enterprise' || c.key.includes('gcp') || c.key.includes('vertex'));
    } else {
      pushMatch((c) => c.key === 'consumer' || c.key.includes('personal'));
      pushMatch((c) => c.key === 'enterprise' || c.key.includes('gcp') || c.key.includes('vertex'));
    }
    pushMatch(() => true);
    return ordered;
  }

  async _refreshAccessTokenOnce(refreshToken, clientCfg, signal = null) {
    if (!this.fetchImpl) {
      return { ok: false, status: 0, isNetworkError: true, error: '当前运行环境不支持 fetch' };
    }
    const { signal: reqSignal, cleanup } = createLinkedSignal(signal, DIRECT_HTTP_TIMEOUT_MS);
    try {
      const body = new URLSearchParams({
        client_id: clientCfg.clientId,
        client_secret: clientCfg.clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token'
      }).toString();

      const resp = await this.fetchImpl(GOOGLE_OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': OAUTH_USER_AGENT
        },
        body,
        signal: reqSignal
      });

      const status = Number(resp?.status || 0);
      const rawText = await resp.text().catch(() => '');
      if (resp?.ok) {
        let data = null;
        try {
          data = JSON.parse(rawText);
        } catch {}
        const accessToken = String(data?.access_token || '').trim();
        if (!accessToken) {
          return { ok: false, status, isNetworkError: false, error: 'OAuth 响应缺少 access_token' };
        }
        const expiresIn = Math.max(60, Number(data?.expires_in || 3599) || 3599);
        const expiry = new Date(Date.now() + expiresIn * 1000).toISOString();
        return {
          ok: true,
          status,
          accessToken,
          expiresIn,
          expiry,
          idToken: String(data?.id_token || '').trim(),
          oauthClientKey: clientCfg.key
        };
      }

      const lower = rawText.toLowerCase();
      return {
        ok: false,
        status,
        isNetworkError: false,
        isInvalidGrant: lower.includes('invalid_grant'),
        isClientMismatch:
          status === 400 ||
          status === 401 ||
          status === 403 ||
          lower.includes('unauthorized_client') ||
          lower.includes('invalid_client'),
        error: rawText.trim() || `HTTP ${status}`
      };
    } catch (err) {
      const aborted = Boolean(signal?.aborted);
      return {
        ok: false,
        status: 0,
        aborted,
        isNetworkError: !aborted,
        error: err?.message || String(err)
      };
    } finally {
      cleanup();
    }
  }

  async refreshAccessTokenDirect(refreshToken, { preferredClientKey = '', signal = null } = {}) {
    const rt = String(refreshToken || '').trim();
    if (!rt) {
      return { ok: false, authFatal: true, error: '缺少有效的 Refresh Token' };
    }
    const candidates = this._getCandidateOAuthClients(preferredClientKey);
    if (candidates.length === 0) {
      return {
        ok: false,
        authFatal: false,
        missingOAuthClient: true,
        error: `未配置本机 OAuth 客户端（请在 ${this.oauthClientsFile} 或环境变量 ${OAUTH_CLIENTS_ENV_KEY} 中配置）`
      };
    }
    const errors = [];
    let sawInvalidGrant = false;

    for (const clientCfg of candidates) {
      if (signal?.aborted) {
        return { ok: false, aborted: true, error: '已取消' };
      }

      let res = null;
      // Confirm transient invalid_grant once after 500ms backoff before failing/falling back
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) {
          await sleepCancelable(500, signal);
          if (signal?.aborted) return { ok: false, aborted: true, error: '已取消' };
        }
        res = await this._refreshAccessTokenOnce(rt, clientCfg, signal);
        if (res.ok || res.aborted) return res;
        if (res.isInvalidGrant && attempt === 0) continue;
        break;
      }

      if (res.isInvalidGrant) sawInvalidGrant = true;
      errors.push(`[${clientCfg.key}] ${res.error}`);
      if (res.isNetworkError) {
        return { ok: false, isNetworkError: true, authFatal: false, error: res.error };
      }
      if (!res.isClientMismatch) {
        return {
          ok: false,
          authFatal: Boolean(res.isInvalidGrant || res.status === 401 || res.status === 403),
          isInvalidGrant: Boolean(res.isInvalidGrant),
          status: res.status,
          error: res.error
        };
      }
    }

    return {
      ok: false,
      authFatal: sawInvalidGrant,
      isInvalidGrant: sawInvalidGrant,
      error: errors.join(' | ') || 'Refresh Token 刷新失败'
    };
  }

  async _ensureFreshAccessTokenDirect(acc, { force = false, signal = null } = {}) {
    if (!force && isAccessTokenFresh(acc.accessToken, acc.tokenExpiry, TOKEN_REFRESH_SKEW_MS)) {
      return { ok: true, accessToken: acc.accessToken, refreshed: false };
    }
    if (!acc.refreshToken) {
      if (!force && isAccessTokenFresh(acc.accessToken, acc.tokenExpiry, 15_000)) {
        return { ok: true, accessToken: acc.accessToken, refreshed: false };
      }
      return { ok: false, authFatal: true, error: '该账号缺少 Refresh Token' };
    }

    const res = await this.refreshAccessTokenDirect(acc.refreshToken, {
      preferredClientKey: acc.oauthClientKey || acc.authMethod,
      signal
    });
    if (!res.ok) return res;

    acc.accessToken = res.accessToken;
    acc.tokenExpiry = res.expiry;
    acc.expiresIn = res.expiresIn;
    if (res.oauthClientKey) acc.oauthClientKey = res.oauthClientKey;
    if (res.idToken) {
      const jwt = decodeJwtPayload(res.idToken);
      if (jwt) {
        const jwtEmail = normalizeEmail(jwt.email || '');
        if (jwtEmail && !acc.email) acc.email = jwtEmail;
        if (jwt.name && !acc.name) acc.name = String(jwt.name).trim().slice(0, 80);
        if (jwt.picture && !acc.picture) acc.picture = String(jwt.picture).trim();
      }
    }
    return { ok: true, accessToken: res.accessToken, refreshed: true };
  }

  async _fetchQuotaSummaryDirect(accessToken, { projectId = '', signal = null } = {}) {
    if (!this.fetchImpl) {
      return { ok: false, isNetworkError: true, error: '当前运行环境不支持 fetch' };
    }
    const endpoints = this._endpointHealth.getOrderedEndpoints(QUOTA_SUMMARY_ENDPOINTS);
    const payload = projectId ? JSON.stringify({ project: projectId }) : '{}';
    let lastErr = null;

    for (let i = 0; i < endpoints.length; i++) {
      if (signal?.aborted) return { ok: false, aborted: true, error: '已取消' };
      const epUrl = endpoints[i];
      const hasNext = i + 1 < endpoints.length;
      const { signal: reqSignal, cleanup } = createLinkedSignal(signal, DIRECT_HTTP_TIMEOUT_MS);

      try {
        const resp = await this.fetchImpl(epUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'User-Agent': ANTIGRAVITY_EGRESS_USER_AGENT
          },
          body: payload,
          signal: reqSignal
        });
        const status = Number(resp?.status || 0);
        const text = await resp.text().catch(() => '');

        if (resp?.ok) {
          this._endpointHealth.markSuccess(epUrl);
          try {
            const data = JSON.parse(text);
            return { ok: true, status, data };
          } catch (parseErr) {
            lastErr = { ok: false, status, isNetworkError: false, error: `解析配额响应失败: ${parseErr.message}` };
            continue;
          }
        }

        if (status === 401) {
          return { ok: false, status: 401, error: text.trim() || '401 Unauthorized' };
        }
        if (status === 403) {
          const validationUrl = extractValidationUrl(text);
          return {
            ok: false,
            status: 403,
            authFatal: true,
            isValidationRequired: Boolean(validationUrl) || isValidationRequiredText(text),
            validationUrl,
            error: text.trim() || '403 Forbidden'
          };
        }

        if (status === 429 || status >= 500) {
          this._endpointHealth.markFailure(epUrl);
          lastErr = { ok: false, status, isNetworkError: false, error: `HTTP ${status}: ${text.slice(0, 180)}` };
          if (hasNext) {
            await sleepCancelable(300, signal);
            continue;
          }
          return lastErr;
        }

        return { ok: false, status, isNetworkError: false, error: `HTTP ${status}: ${text.slice(0, 180)}` };
      } catch (err) {
        if (signal?.aborted) return { ok: false, aborted: true, error: '已取消' };
        this._endpointHealth.markFailure(epUrl);
        lastErr = { ok: false, status: 0, isNetworkError: true, error: err?.message || String(err) };
        if (hasNext) continue;
        return lastErr;
      } finally {
        cleanup();
      }
    }

    return lastErr || { ok: false, isNetworkError: true, error: '所有配额端点均请求失败' };
  }

  async _fetchCodeAssistDirect(accessToken, { signal = null } = {}) {
    if (!this.fetchImpl) return null;
    const endpoints = this._endpointHealth.getOrderedEndpoints(LOAD_CODE_ASSIST_ENDPOINTS);
    const body = JSON.stringify({ metadata: { ideType: 'ANTIGRAVITY' } });

    for (const epUrl of endpoints) {
      if (signal?.aborted) return null;
      const { signal: reqSignal, cleanup } = createLinkedSignal(signal, DIRECT_HTTP_TIMEOUT_MS);
      try {
        const resp = await this.fetchImpl(epUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'User-Agent': ANTIGRAVITY_EGRESS_USER_AGENT
          },
          body,
          signal: reqSignal
        });
        const status = Number(resp?.status || 0);
        if (resp?.ok) {
          this._endpointHealth.markSuccess(epUrl);
          const data = await resp.json().catch(() => null);
          if (!data || typeof data !== 'object') return null;

          const projectId = String(data.cloudaicompanionProject || '').trim();
          const paidTier = data.paidTier && typeof data.paidTier === 'object' ? data.paidTier : null;
          const currentTier = data.currentTier && typeof data.currentTier === 'object' ? data.currentTier : null;
          const allowedTiers = Array.isArray(data.allowedTiers) ? data.allowedTiers : [];
          const defaultAllowed = allowedTiers.find((t) => t && (t.id === 'free-tier' || t.isDefault === true)) || null;

          const rawTier = String(
            paidTier?.id ||
              paidTier?.name ||
              currentTier?.id ||
              currentTier?.name ||
              defaultAllowed?.id ||
              defaultAllowed?.name ||
              'free-tier'
          ).trim();
          const subscriptionTier = normalizeSubscriptionTier(rawTier) || 'FREE';

          return { projectId, subscriptionTier, rawTier };
        }
        if (status === 401 || status === 403) return null;
        if (status === 429 || status >= 500) {
          this._endpointHealth.markFailure(epUrl);
        }
      } catch {
        if (signal?.aborted) return null;
        this._endpointHealth.markFailure(epUrl);
      } finally {
        cleanup();
      }
    }
    return null;
  }

  async _fetchAccountQuotaDirect(acc, { signal = null, existingQuota = null } = {}) {
    if (!this.fetchImpl) {
      return { ok: false, isNetworkError: true, authFatal: false, error: '当前运行环境不支持直连 HTTP' };
    }

    let tokenRes = await this._ensureFreshAccessTokenDirect(acc, { force: false, signal });
    if (!tokenRes.ok) {
      return {
        ok: false,
        aborted: Boolean(tokenRes.aborted),
        authFatal: Boolean(tokenRes.authFatal),
        isNetworkError: Boolean(tokenRes.isNetworkError),
        error: tokenRes.error
      };
    }

    const runQuery = async (accessToken) => {
      const needUserInfo = !acc.email || !acc.name || !acc.picture;
      const [summaryRes, assistInfo, userInfo] = await Promise.all([
        this._fetchQuotaSummaryDirect(accessToken, { projectId: acc.defaultProjectId, signal }),
        this._fetchCodeAssistDirect(accessToken, { signal }),
        needUserInfo ? this.fetchGoogleUserInfo(accessToken) : Promise.resolve(null)
      ]);
      return { summaryRes, assistInfo, userInfo };
    };

    let { summaryRes, assistInfo, userInfo } = await runQuery(tokenRes.accessToken);

    // Retry once on 401 by forcing a fresh access_token from refresh_token
    if (!summaryRes.ok && summaryRes.status === 401 && !tokenRes.refreshed && acc.refreshToken && !signal?.aborted) {
      tokenRes = await this._ensureFreshAccessTokenDirect(acc, { force: true, signal });
      if (!tokenRes.ok) {
        return {
          ok: false,
          aborted: Boolean(tokenRes.aborted),
          authFatal: Boolean(tokenRes.authFatal),
          isNetworkError: Boolean(tokenRes.isNetworkError),
          error: tokenRes.error
        };
      }
      ({ summaryRes, assistInfo, userInfo } = await runQuery(tokenRes.accessToken));
    }

    if (userInfo) {
      if (userInfo.email && !acc.email) acc.email = userInfo.email;
      if (userInfo.name && !acc.name) acc.name = userInfo.name;
      if (userInfo.picture && !acc.picture) acc.picture = userInfo.picture;
    }

    if (assistInfo) {
      if (assistInfo.projectId) acc.defaultProjectId = assistInfo.projectId;
      if (assistInfo.subscriptionTier) acc.subscriptionTier = assistInfo.subscriptionTier;
      if (assistInfo.rawTier) acc.rawTier = assistInfo.rawTier;
    }

    if (!summaryRes.ok) {
      return {
        ok: false,
        aborted: Boolean(summaryRes.aborted),
        status: summaryRes.status || 0,
        authFatal: Boolean(summaryRes.authFatal || summaryRes.status === 401 || summaryRes.status === 403),
        isValidationRequired: Boolean(summaryRes.isValidationRequired),
        validationUrl: summaryRes.validationUrl || '',
        isNetworkError: Boolean(summaryRes.isNetworkError),
        error: summaryRes.error || '直连获取配额失败'
      };
    }

    const normalized = normalizeQuotaSummaryPayload(summaryRes.data, {
      existingQuota: existingQuota || acc.quota,
      subscriptionTier: assistInfo?.subscriptionTier || acc.subscriptionTier || '',
      rawTier: assistInfo?.rawTier || acc.rawTier || ''
    });

    if (!normalized.ok) {
      return {
        ok: false,
        authFatal: false,
        isNetworkError: false,
        error: normalized.error || '配额接口未返回有效分组'
      };
    }

    return { ok: true, quota: normalized, error: '' };
  }

  _buildStateSnapshot(activeCred = null, keyringError = '') {
    const matched = this._findAccountByCred(activeCred);
    const sorted = this._accounts.slice().sort((a, b) => {
      const aAct = matched && a.id === matched.id ? 1 : 0;
      const bAct = matched && b.id === matched.id ? 1 : 0;
      if (aAct !== bAct) return bAct - aAct;
      return (b.lastUsedAt || b.updatedAt || 0) - (a.lastUsedAt || a.updatedAt || 0);
    });
    return {
      ok: true,
      encrypted: this._canEncrypt(),
      keyringTarget: this.keyring.targetName,
      keyringError,
      current: this._buildCurrentPublic(activeCred, matched),
      accounts: sorted.map((a) => this._toPublicAccount(a, activeCred))
    };
  }

  async fetchGoogleUserInfo(accessToken) {
    const tok = String(accessToken || '').trim();
    if (!tok || tok === EXPIRED_SENTINEL_ACCESS || !this.fetchImpl) return null;

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
      const resp = await this.fetchImpl('https://www.googleapis.com/oauth2/v2/userinfo', {
        method: 'GET',
        headers: { Authorization: `Bearer ${tok}` },
        signal: controller ? controller.signal : undefined
      });
      if (!resp || !resp.ok) return null;
      const data = await resp.json();
      if (!data || typeof data !== 'object') return null;
      return {
        email: normalizeEmail(data.email || ''),
        name: String(data.name || '').trim(),
        picture: String(data.picture || '').trim()
      };
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  _findAccountByCred(cred) {
    if (!cred) return null;
    if (cred.refreshToken) {
      const h = sha256Hex(cred.refreshToken);
      const byHash = this._accounts.find((a) => a.rtHash === h);
      if (byHash) return byHash;
    }
    if (cred.email) {
      const em = normalizeEmail(cred.email);
      if (em) {
        const byEmail = this._accounts.find((a) => a.email && a.email.toLowerCase() === em);
        if (byEmail) return byEmail;
      }
    }
    return null;
  }

  _toPublicAccount(acc, activeCred = null) {
    const activeHash = activeCred?.refreshToken ? sha256Hex(activeCred.refreshToken) : '';
    const activeEmail = normalizeEmail(activeCred?.email || '');
    const isActive = Boolean(
      activeCred &&
        ((activeHash && acc.rtHash && acc.rtHash === activeHash) ||
          (!activeHash && activeEmail && acc.email && acc.email.toLowerCase() === activeEmail))
    );
    const expMs = Date.parse(isActive && activeCred?.expiry ? activeCred.expiry : acc.tokenExpiry || '');
    const remainingMin = expMs && !Number.isNaN(expMs) ? Math.round((expMs - Date.now()) / 60_000) : null;
    const tokenFresh = isActive
      ? isAccessTokenFresh(activeCred?.accessToken, activeCred?.expiry, 30_000)
      : isAccessTokenFresh(acc.accessToken, acc.tokenExpiry, 30_000);

    return {
      id: acc.id,
      label: acc.label || '',
      email: acc.email || '',
      name: acc.name || '',
      picture: acc.picture || '',
      authMethod: acc.authMethod || 'consumer',
      subscriptionTier: acc.subscriptionTier || acc.quota?.subscriptionTier || '',
      rawTier: acc.rawTier || acc.quota?.rawTier || '',
      rtPreview: acc.rtPreview || maskRefreshToken(acc.refreshToken),
      hasRt: Boolean(acc.refreshToken),
      isActive,
      tokenFresh,
      tokenExpiry: isActive && activeCred?.expiry ? activeCred.expiry : acc.tokenExpiry || '',
      tokenRemainingMin: remainingMin,
      quota: acc.quota || null,
      status: acc.status || 'unverified',
      lastError: acc.lastError || '',
      createdAt: acc.createdAt,
      updatedAt: acc.updatedAt,
      lastUsedAt: acc.lastUsedAt || 0
    };
  }

  _buildCurrentPublic(activeCred, matchedAccount) {
    if (!activeCred) {
      return {
        loggedIn: false,
        savedInVault: false,
        accountId: '',
        email: '',
        label: '',
        name: '',
        picture: '',
        authMethod: '',
        rtPreview: '',
        tokenFresh: false,
        tokenExpiry: '',
        tokenRemainingMin: null
      };
    }
    const expMs = Date.parse(activeCred.expiry || '');
    const remainingMin = expMs && !Number.isNaN(expMs) ? Math.round((expMs - Date.now()) / 60_000) : null;
    const credKey = this._credKey(activeCred);
    const activeIssue =
      this._authFailure && (!this._authFailure.credKey || !credKey || this._authFailure.credKey === credKey)
        ? {
            reason: this._authFailure.reason || 'expired',
            error: this._authFailure.error || '',
            validationUrl: this._authFailure.validationUrl || '',
            at: this._authFailure.at || 0
          }
        : null;
    return {
      loggedIn: true,
      savedInVault: Boolean(matchedAccount),
      accountId: matchedAccount ? matchedAccount.id : '',
      email: activeCred.email || matchedAccount?.email || '',
      label: matchedAccount?.label || '',
      name: matchedAccount?.name || '',
      picture: matchedAccount?.picture || '',
      authMethod: activeCred.authMethod || matchedAccount?.authMethod || 'consumer',
      subscriptionTier: matchedAccount?.subscriptionTier || matchedAccount?.quota?.subscriptionTier || '',
      rawTier: matchedAccount?.rawTier || matchedAccount?.quota?.rawTier || '',
      rtPreview: maskRefreshToken(activeCred.refreshToken),
      hasRt: Boolean(activeCred.refreshToken),
      tokenFresh: isAccessTokenFresh(activeCred.accessToken, activeCred.expiry, 30_000),
      tokenExpiry: activeCred.expiry || '',
      tokenRemainingMin: remainingMin,
      authIssue: activeIssue
    };
  }

  async readActiveCredential() {
    try {
      const raw = await this.keyring.readRaw();
      const cred = raw ? parseKeyringBlob(raw) : null;
      this._lastActiveCred = cred;
      this._lastActiveCredAt = Date.now();
      return cred;
    } catch {
      return null;
    }
  }

  _credKey(cred) {
    if (!cred) return '';
    if (cred.refreshToken) return sha256Hex(cred.refreshToken);
    if (cred.accessToken && cred.accessToken !== EXPIRED_SENTINEL_ACCESS) return sha256Hex(cred.accessToken);
    return '';
  }

  markAuthRequired(rawErr, cred = null, opts = {}) {
    const targetCred = cred || this._lastActiveCred;
    const credKey = this._credKey(targetCred);
    const extractedUrl = String(opts?.validationUrl || '').trim() || extractValidationUrl(rawErr);
    const isValidation =
      opts?.reason === 'validation_required' ||
      Boolean(opts?.isValidationRequired) ||
      Boolean(extractedUrl) ||
      isValidationRequiredText(rawErr);
    const prevSame =
      this._authFailure && (!this._authFailure.credKey || !credKey || this._authFailure.credKey === credKey)
        ? this._authFailure
        : null;
    const validationUrl = extractedUrl || (isValidation && prevSame ? prevSame.validationUrl || '' : '');
    const errMsg = formatAuthError(rawErr || '当前账号登录已失效或已掉线，请重新登录或切换账号');
    this._authFailure = {
      error: errMsg,
      at: Date.now(),
      credKey,
      reason: isValidation ? 'validation_required' : (opts?.reason || 'expired'),
      validationUrl
    };
    const matched = this._findAccountByCred(targetCred);
    if (matched && this._accounts.includes(matched)) {
      matched.status = 'error';
      matched.lastError = errMsg;
      matched.updatedAt = Date.now();
      try { this._saveVault(); } catch {}
    }
    return this._buildStateSnapshot(targetCred);
  }

  markAuthenticated(cred = null) {
    const targetCred = cred || this._lastActiveCred;
    this._authFailure = null;
    const matched = this._findAccountByCred(targetCred);
    if (matched && this._accounts.includes(matched) && matched.status === 'error') {
      matched.status = 'ok';
      matched.lastError = '';
      matched.updatedAt = Date.now();
      try { this._saveVault(); } catch {}
    }
  }

  getAuthFailure() {
    return this._authFailure ? { ...this._authFailure } : null;
  }

  async probeActiveAuthRecovery({ forceKeyring = true, syncVault = true } = {}) {
    const activeCred = forceKeyring || !this._lastActiveCred
      ? await this.readActiveCredential()
      : this._lastActiveCred;

    if (!activeCred || (!activeCred.accessToken && !activeCred.refreshToken)) {
      return {
        ok: false,
        authRequired: true,
        reason: 'not_logged_in',
        validationUrl: '',
        error: '当前未登录 Antigravity 账号，请先网页登录或切换账号',
        state: this._buildStateSnapshot(null)
      };
    }

    if (!this.fetchImpl) {
      return {
        ok: false,
        isNetworkError: true,
        error: '当前环境不支持直连验证',
        state: this._buildStateSnapshot(activeCred)
      };
    }

    const matched = this._findAccountByCred(activeCred);
    const target = matched
      ? {
          ...matched,
          refreshToken: activeCred.refreshToken || matched.refreshToken || '',
          accessToken:
            activeCred.accessToken && activeCred.accessToken !== EXPIRED_SENTINEL_ACCESS
              ? activeCred.accessToken
              : matched.accessToken || '',
          tokenExpiry: activeCred.expiry || matched.tokenExpiry || '',
          expiresIn: activeCred.expiresIn || matched.expiresIn || 0,
          authMethod: activeCred.authMethod || matched.authMethod || 'consumer',
          email: normalizeEmail(activeCred.email || matched.email || '')
        }
      : {
          refreshToken: activeCred.refreshToken || '',
          accessToken:
            activeCred.accessToken && activeCred.accessToken !== EXPIRED_SENTINEL_ACCESS ? activeCred.accessToken : '',
          tokenExpiry: activeCred.expiry || '',
          expiresIn: activeCred.expiresIn || 0,
          authMethod: activeCred.authMethod || 'consumer',
          oauthClientKey: '',
          email: normalizeEmail(activeCred.email || ''),
          name: '',
          picture: '',
          defaultProjectId: '',
          subscriptionTier: '',
          rawTier: '',
          quota: null
        };

    const directRes = await this._fetchAccountQuotaDirect(target);
    if (directRes.ok) {
      const hadFailure = Boolean(this._authFailure) || Boolean(matched && matched.status === 'error');
      this._authFailure = null;
      if (syncVault && activeCred.refreshToken) {
        const cache = this._readCliCacheFiles();
        this._upsertAccountInternal({
          refreshToken: activeCred.refreshToken,
          accessToken: target.accessToken || activeCred.accessToken || '',
          expiry: target.tokenExpiry || activeCred.expiry || '',
          expiresIn: target.expiresIn || activeCred.expiresIn || 0,
          email: target.email || activeCred.email || '',
          label: matched?.label || '',
          name: target.name || matched?.name || '',
          picture: target.picture || matched?.picture || '',
          authMethod: target.authMethod || activeCred.authMethod || 'consumer',
          oauthClientKey: target.oauthClientKey || matched?.oauthClientKey || '',
          subscriptionTier: target.subscriptionTier || directRes.quota?.subscriptionTier || matched?.subscriptionTier || '',
          rawTier: target.rawTier || directRes.quota?.rawTier || matched?.rawTier || '',
          defaultProjectId: target.defaultProjectId || cache.defaultProjectId || matched?.defaultProjectId || '',
          onboardingJson: cache.onboardingJson || matched?.onboardingJson || '',
          quota: directRes.quota,
          status: 'ok',
          lastError: '',
          lastUsedAt: Date.now()
        });
        try { this._saveVault(); } catch {}
      } else if (matched && this._accounts.includes(matched)) {
        matched.quota = directRes.quota;
        matched.status = 'ok';
        matched.lastError = '';
        matched.updatedAt = Date.now();
        try { this._saveVault(); } catch {}
      }
      const state = this._buildStateSnapshot(activeCred);
      return {
        ok: true,
        recovered: hadFailure,
        quota: directRes.quota,
        state
      };
    }

    if (directRes.authFatal) {
      const reason = directRes.isValidationRequired ? 'validation_required' : 'expired';
      const state = this.markAuthRequired(directRes.error, activeCred, {
        validationUrl: directRes.validationUrl || '',
        isValidationRequired: directRes.isValidationRequired,
        reason
      });
      return {
        ok: false,
        authRequired: true,
        reason,
        validationUrl: this._authFailure?.validationUrl || directRes.validationUrl || '',
        accountId: matched?.id || '',
        email: matched?.email || activeCred.email || '',
        label: matched?.label || '',
        authMethod: activeCred.authMethod || matched?.authMethod || 'consumer',
        error: this._authFailure?.error || formatAuthError(directRes.error),
        state
      };
    }

    return {
      ok: false,
      isNetworkError: Boolean(directRes.isNetworkError),
      error: directRes.error || '暂时无法连接服务端验证账号状态',
      state: this._buildStateSnapshot(activeCred)
    };
  }

  async ensureActiveAuthReady({ allowCache = true, probeValidation = false } = {}) {
    let activeCred = null;
    // Never serve stale cached credential while a previous auth failure is active so external re-login is detected immediately.
    if (allowCache && !this._authFailure && this._lastActiveCred && Date.now() - this._lastActiveCredAt < 15_000) {
      activeCred = this._lastActiveCred;
    } else {
      activeCred = await this.readActiveCredential();
    }

    if (!activeCred || (!activeCred.accessToken && !activeCred.refreshToken)) {
      return {
        ok: false,
        authRequired: true,
        reason: 'not_logged_in',
        validationUrl: '',
        error: '当前未登录 Antigravity 账号，请先网页登录或切换账号',
        state: this._buildStateSnapshot(null)
      };
    }

    const credKey = this._credKey(activeCred);
    const matched = this._findAccountByCred(activeCred);
    const activeRtHash = activeCred.refreshToken ? sha256Hex(activeCred.refreshToken) : '';

    if (this._authFailure) {
      if (this._authFailure.credKey && credKey && this._authFailure.credKey !== credKey) {
        // User signed into a different credential externally; clear stale failure immediately.
        this.markAuthenticated(activeCred);
      } else if (this._authFailure.reason === 'validation_required' && probeValidation && Date.now() - (this._authFailure.at || 0) >= 3000) {
        // After Google web security verification, keyring RT stays identical while server unblocks the account.
        // Run a single lightweight direct check (never spawns agy) to detect completion immediately.
        const probeRes = await this.probeActiveAuthRecovery({ forceKeyring: false, syncVault: true });
        if (probeRes.ok) {
          return { ok: true, recovered: true, quota: probeRes.quota, state: probeRes.state, activeCred };
        }
        if (probeRes.authRequired) {
          return probeRes;
        }
      } else {
        return {
          ok: false,
          authRequired: true,
          reason: this._authFailure.reason || 'expired',
          validationUrl: this._authFailure.validationUrl || '',
          accountId: matched?.id || '',
          email: matched?.email || activeCred.email || '',
          label: matched?.label || '',
          authMethod: activeCred.authMethod || matched?.authMethod || 'consumer',
          error: this._authFailure.error,
          state: this._buildStateSnapshot(activeCred)
        };
      }
    }

    if (matched && matched.status === 'error') {
      // Only honor persisted error if it belongs to the exact same RT (not an older RT of the same email)
      const sameRt = !activeRtHash || !matched.rtHash || matched.rtHash === activeRtHash;
      if (!sameRt) {
        matched.status = 'ok';
        matched.lastError = '';
        matched.updatedAt = Date.now();
        try { this._saveVault(); } catch {}
      } else if (isValidationRequiredText(matched.lastError)) {
        if (probeValidation) {
          const probeRes = await this.probeActiveAuthRecovery({ forceKeyring: false, syncVault: true });
          if (probeRes.ok) {
            return { ok: true, recovered: true, quota: probeRes.quota, state: probeRes.state, activeCred };
          }
          if (probeRes.authRequired) return probeRes;
        }
        return {
          ok: false,
          authRequired: true,
          reason: 'validation_required',
          validationUrl: this._authFailure?.validationUrl || extractValidationUrl(matched.lastError),
          accountId: matched.id,
          email: matched.email || activeCred.email || '',
          label: matched.label || '',
          authMethod: activeCred.authMethod || matched.authMethod || 'consumer',
          error: matched.lastError,
          state: this._buildStateSnapshot(activeCred)
        };
      } else if (/invalid_grant|expired or revoked|revoked/i.test(String(matched.lastError || ''))) {
        return {
          ok: false,
          authRequired: true,
          reason: 'expired',
          validationUrl: '',
          accountId: matched.id,
          email: matched.email || activeCred.email || '',
          label: matched.label || '',
          authMethod: activeCred.authMethod || matched.authMethod || 'consumer',
          error: matched.lastError,
          state: this._buildStateSnapshot(activeCred)
        };
      }
    }

    return { ok: true, activeCred };
  }

  async getState({ syncActive = true } = {}) {
    let activeCred = null;
    let keyringError = '';
    try {
      const raw = await this.keyring.readRaw();
      if (raw) activeCred = parseKeyringBlob(raw);
      this._lastActiveCred = activeCred;
      this._lastActiveCredAt = Date.now();
    } catch (err) {
      keyringError = err?.message || '读取系统凭证失败';
    }

    const matched = this._findAccountByCred(activeCred);
    if (syncActive && activeCred && matched) {
      let dirty = false;
      if (activeCred.accessToken && activeCred.accessToken !== EXPIRED_SENTINEL_ACCESS && activeCred.accessToken !== matched.accessToken) {
        matched.accessToken = activeCred.accessToken;
        matched.tokenExpiry = activeCred.expiry || matched.tokenExpiry;
        matched.expiresIn = activeCred.expiresIn || matched.expiresIn;
        dirty = true;
      }
      if (activeCred.email && !matched.email) {
        matched.email = normalizeEmail(activeCred.email) || activeCred.email;
        dirty = true;
      }
      if (activeCred.authMethod && activeCred.authMethod !== matched.authMethod) {
        matched.authMethod = activeCred.authMethod;
        dirty = true;
      }
      if (dirty) {
        matched.updatedAt = Date.now();
        try { this._saveVault(); } catch {}
      }
    }

    return this._buildStateSnapshot(activeCred, keyringError);
  }

  _upsertAccountInternal(entry) {
    const rt = String(entry.refreshToken || '').trim();
    if (!rt) throw new Error('Refresh Token 不能为空');
    const rtHash = sha256Hex(rt);
    const email = normalizeEmail(entry.email || '');
    const now = Date.now();

    let existing = this._accounts.find((a) => a.rtHash === rtHash);
    if (!existing && email) {
      existing = this._accounts.find((a) => a.email && a.email.toLowerCase() === email);
    }

    if (existing) {
      existing.refreshToken = rt;
      existing.rtHash = rtHash;
      existing.rtPreview = maskRefreshToken(rt);
      if (entry.accessToken && entry.accessToken !== EXPIRED_SENTINEL_ACCESS) {
        existing.accessToken = entry.accessToken;
        existing.tokenExpiry = entry.expiry || existing.tokenExpiry;
        existing.expiresIn = entry.expiresIn || existing.expiresIn;
      }
      if (email) existing.email = email;
      if (entry.label) existing.label = String(entry.label).trim().slice(0, 60);
      if (entry.name) existing.name = String(entry.name).trim().slice(0, 80);
      if (entry.picture) existing.picture = String(entry.picture).trim();
      if (entry.authMethod) existing.authMethod = String(entry.authMethod).trim();
      if (entry.oauthClientKey) existing.oauthClientKey = String(entry.oauthClientKey).trim();
      if (entry.subscriptionTier) existing.subscriptionTier = String(entry.subscriptionTier).trim();
      if (entry.rawTier) existing.rawTier = String(entry.rawTier).trim();
      if (typeof entry.defaultProjectId === 'string' && entry.defaultProjectId.trim()) {
        existing.defaultProjectId = entry.defaultProjectId.trim();
      }
      if (typeof entry.onboardingJson === 'string' && entry.onboardingJson.trim()) {
        existing.onboardingJson = entry.onboardingJson.trim();
      }
      if (entry.quota) existing.quota = entry.quota;
      if (entry.status) existing.status = entry.status;
      if (entry.lastError !== undefined) existing.lastError = String(entry.lastError || '');
      if (entry.lastUsedAt) existing.lastUsedAt = entry.lastUsedAt;
      existing.updatedAt = now;
      return { account: existing, created: false };
    }

    const created = {
      id: `acc-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      label: String(entry.label || '').trim().slice(0, 60),
      email,
      name: String(entry.name || '').trim().slice(0, 80),
      picture: String(entry.picture || '').trim(),
      authMethod: String(entry.authMethod || 'consumer').trim() || 'consumer',
      oauthClientKey: String(entry.oauthClientKey || '').trim(),
      subscriptionTier: String(entry.subscriptionTier || entry.quota?.subscriptionTier || '').trim(),
      rawTier: String(entry.rawTier || entry.quota?.rawTier || '').trim(),
      rtHash,
      rtPreview: maskRefreshToken(rt),
      refreshToken: rt,
      accessToken: entry.accessToken && entry.accessToken !== EXPIRED_SENTINEL_ACCESS ? entry.accessToken : '',
      tokenExpiry: entry.expiry || '',
      expiresIn: Number(entry.expiresIn || 0) || 0,
      defaultProjectId: String(entry.defaultProjectId || '').trim(),
      onboardingJson: String(entry.onboardingJson || '').trim(),
      quota: entry.quota || null,
      status: entry.status || 'unverified',
      lastError: String(entry.lastError || ''),
      createdAt: now,
      updatedAt: now,
      lastUsedAt: entry.lastUsedAt || 0
    };
    this._accounts.push(created);
    return { account: created, created: true };
  }

  async importCurrentAccount({ label = '', quota = null } = {}) {
    return this._withLock(async () => {
      const raw = await this.keyring.readRaw();
      const cred = parseKeyringBlob(raw);
      if (!cred || !cred.refreshToken) {
        return { ok: false, error: '未检测到当前已登录的 Antigravity CLI 账号（或缺少 Refresh Token）' };
      }

      const cache = this._readCliCacheFiles();
      let email = normalizeEmail(cred.email);
      let name = '';
      let picture = '';

      if (isAccessTokenFresh(cred.accessToken, cred.expiry, 15_000)) {
        const info = await this.fetchGoogleUserInfo(cred.accessToken);
        if (info) {
          if (info.email && !email) email = info.email;
          name = info.name || '';
          picture = info.picture || '';
        }
      }

      let liveQuota = quota;
      let directTier = '';
      let directRawTier = '';
      let directProjectId = cache.defaultProjectId || '';

      if (!liveQuota && this.fetchImpl) {
        const probeAcc = {
          refreshToken: cred.refreshToken,
          accessToken: cred.accessToken && cred.accessToken !== EXPIRED_SENTINEL_ACCESS ? cred.accessToken : '',
          tokenExpiry: cred.expiry || '',
          expiresIn: cred.expiresIn || 0,
          authMethod: cred.authMethod || 'consumer',
          oauthClientKey: '',
          email,
          name,
          picture,
          defaultProjectId: directProjectId,
          subscriptionTier: '',
          rawTier: '',
          quota: null
        };
        const directRes = await this._fetchAccountQuotaDirect(probeAcc);
        if (directRes.ok) {
          liveQuota = directRes.quota;
          if (probeAcc.email && !email) email = probeAcc.email;
          if (probeAcc.name && !name) name = probeAcc.name;
          if (probeAcc.picture && !picture) picture = probeAcc.picture;
          if (probeAcc.defaultProjectId) directProjectId = probeAcc.defaultProjectId;
          directTier = probeAcc.subscriptionTier || directRes.quota?.subscriptionTier || '';
          directRawTier = probeAcc.rawTier || directRes.quota?.rawTier || '';
          if (probeAcc.accessToken && probeAcc.accessToken !== cred.accessToken) {
            cred.accessToken = probeAcc.accessToken;
            cred.expiry = probeAcc.tokenExpiry || cred.expiry;
            cred.expiresIn = probeAcc.expiresIn || cred.expiresIn;
          }
        }
      }

      if (!liveQuota && typeof this.fetchQuota === 'function') {
        try {
          const q = await this.fetchQuota(this.getCustomAgyPath());
          if (q && q.ok) liveQuota = q;
        } catch {}
      }

      const { account, created } = this._upsertAccountInternal({
        refreshToken: cred.refreshToken,
        accessToken: cred.accessToken,
        expiry: cred.expiry,
        expiresIn: cred.expiresIn,
        email,
        label: String(label || '').trim(),
        name,
        picture,
        authMethod: cred.authMethod,
        subscriptionTier: directTier || liveQuota?.subscriptionTier || '',
        rawTier: directRawTier || liveQuota?.rawTier || '',
        defaultProjectId: directProjectId,
        onboardingJson: cache.onboardingJson || '',
        quota: liveQuota || undefined,
        status: 'ok',
        lastError: '',
        lastUsedAt: Date.now()
      });
      this._saveVault();
      this._authFailure = null;

      const state = await this.getState({ syncActive: false });
      return {
        ok: true,
        created,
        account: this._toPublicAccount(account, cred),
        state
      };
    });
  }

  async addAccountsFromInput({ input = '', label = '', email = '', authMethod = 'consumer' } = {}) {
    return this._withLock(async () => {
      const entries = parseRtImportInput(input, { label, email, authMethod });
      if (entries.length === 0) {
        return {
          ok: false,
          error: '未能识别有效的 Refresh Token（通常以 1// 开头，也支持「邮箱----RT」或 JSON 格式）'
        };
      }

      let added = 0;
      let updated = 0;
      const savedIds = [];
      for (const entry of entries) {
        const res = this._upsertAccountInternal(entry);
        if (res.created) added++;
        else updated++;
        savedIds.push(res.account.id);
      }
      this._saveVault();

      const state = await this.getState({ syncActive: false });
      return {
        ok: true,
        total: entries.length,
        added,
        updated,
        accountIds: savedIds,
        state
      };
    });
  }

  async _activateAccountLocked(targetAccount, { verify = true, rollbackOnFail = true, force = false } = {}) {
    const runningCount = Number(this.getRunningCount() || 0);
    if (runningCount > 0 && !force) {
      return {
        ok: false,
        needConfirmRunning: true,
        runningCount,
        error: `当前有 ${runningCount} 个对话正在运行，切换账号可能影响正在进行的请求，请确认是否继续切换。`
      };
    }

    return await this._runWithSwapGuard('switch-account', async () => {
    // 1. Snapshot current live keyring & CLI cache files before touching anything
    let prevRaw = null;
    try {
      prevRaw = await this.keyring.readRaw();
    } catch {}
    const prevCred = prevRaw ? parseKeyringBlob(prevRaw) : null;
    const prevCache = this._readCliCacheFiles();

    // Auto-preserve outgoing logged-in account into vault so user never loses it
    let autoBackedUp = false;
    if (prevCred && prevCred.refreshToken) {
      const outgoing = this._findAccountByCred(prevCred);
      if (outgoing) {
        if (prevCred.accessToken && prevCred.accessToken !== EXPIRED_SENTINEL_ACCESS) {
          outgoing.accessToken = prevCred.accessToken;
          outgoing.tokenExpiry = prevCred.expiry || outgoing.tokenExpiry;
          outgoing.expiresIn = prevCred.expiresIn || outgoing.expiresIn;
        }
        if (prevCred.email && !outgoing.email) outgoing.email = normalizeEmail(prevCred.email) || prevCred.email;
        if (prevCache.defaultProjectId) outgoing.defaultProjectId = prevCache.defaultProjectId.trim();
        if (prevCache.onboardingJson) outgoing.onboardingJson = prevCache.onboardingJson.trim();
        outgoing.updatedAt = Date.now();
      } else if (prevCred.refreshToken !== targetAccount.refreshToken) {
        this._upsertAccountInternal({
          refreshToken: prevCred.refreshToken,
          accessToken: prevCred.accessToken,
          expiry: prevCred.expiry,
          expiresIn: prevCred.expiresIn,
          email: prevCred.email,
          label: prevCred.email ? '' : '原登录账号',
          authMethod: prevCred.authMethod,
          defaultProjectId: prevCache.defaultProjectId || '',
          onboardingJson: prevCache.onboardingJson || '',
          status: 'ok',
          lastUsedAt: Date.now()
        });
        autoBackedUp = true;
      }
      this._saveVault();
    }

    const rollback = async () => {
      try {
        if (prevRaw) {
          await this.keyring.writeRaw(prevRaw);
        } else {
          await this.keyring.deleteRaw();
        }
      } catch {}
      this._writeCliCacheFiles(prevCache);
    };

    // Fast path: when verify is requested and direct HTTP is available, validate RT & fetch fresh
    // access_token + quota BEFORE mutating the OS keyring (~1s instead of ~15s agy subprocess).
    let directVerified = false;
    let quotaRes = null;
    if (verify && this.fetchImpl) {
      const directRes = await this._fetchAccountQuotaDirect(targetAccount);
      if (directRes.ok) {
        directVerified = true;
        quotaRes = directRes.quota;
      } else if (directRes.authFatal) {
        const errMsg = formatAuthError(directRes.error || 'Refresh Token 无效、已过期或账号受限');
        targetAccount.status = 'error';
        targetAccount.lastError = errMsg;
        targetAccount.updatedAt = Date.now();
        this._saveVault();
        const state = this._buildStateSnapshot(prevCred);
        return {
          ok: false,
          rolledBack: Boolean(rollbackOnFail),
          error: errMsg,
          state
        };
      }
    }

    // 2. Write target credential & restore/reset per-account CLI cache files
    const payloadStr = buildKeyringPayload({
      accessToken: targetAccount.accessToken,
      refreshToken: targetAccount.refreshToken,
      expiry: targetAccount.tokenExpiry,
      expiresIn: targetAccount.expiresIn,
      authMethod: targetAccount.authMethod,
      email: targetAccount.email,
      forceRefresh: verify && !directVerified && !isAccessTokenFresh(targetAccount.accessToken, targetAccount.tokenExpiry)
    });

    try {
      await this.keyring.writeRaw(payloadStr);
    } catch (err) {
      await rollback();
      return {
        ok: false,
        rolledBack: true,
        error: `写入系统凭证管理器失败：${err?.message || err}`
      };
    }

    const writtenCred = parseKeyringBlob(payloadStr);
    if (writtenCred) {
      this._lastActiveCred = writtenCred;
      this._lastActiveCredAt = Date.now();
    }

    this._writeCliCacheFiles({
      defaultProjectId: targetAccount.defaultProjectId || null,
      onboardingJson: targetAccount.onboardingJson || null
    });

    // 3. Optional live verification: if direct HTTP already succeeded, skip slow agy CLI probe;
    // otherwise fall back to `agy /usage` + `/credits` + Google userinfo.
    if (verify && directVerified) {
      if (quotaRes?.ok) {
        targetAccount.quota = quotaRes;
      }
      targetAccount.status = 'ok';
      targetAccount.lastError = '';
      targetAccount.lastUsedAt = Date.now();
      targetAccount.updatedAt = Date.now();
      this._saveVault();
    } else if (verify && typeof this.fetchQuota === 'function') {
      try {
        quotaRes = await this.fetchQuota(this.getCustomAgyPath());
      } catch (err) {
        quotaRes = { ok: false, error: err?.message || '验证账号失败' };
      }

      let afterRaw = null;
      try {
        afterRaw = await this.keyring.readRaw();
      } catch {}
      const afterCred = afterRaw ? parseKeyringBlob(afterRaw) : null;
      const afterCache = this._readCliCacheFiles();

      const accessRefreshed = Boolean(
        afterCred &&
          afterCred.accessToken &&
          afterCred.accessToken !== EXPIRED_SENTINEL_ACCESS &&
          isAccessTokenFresh(afterCred.accessToken, afterCred.expiry, 15_000)
      );

      if (!quotaRes?.ok && !accessRefreshed) {
        const errMsg = formatAuthError(quotaRes?.error || 'Refresh Token 无效、已过期或网络无法连接 Google 认证服务');
        targetAccount.status = 'error';
        targetAccount.lastError = errMsg;
        targetAccount.updatedAt = Date.now();
        this._saveVault();

        if (rollbackOnFail) {
          await rollback();
          const state = await this.getState({ syncActive: false });
          return {
            ok: false,
            rolledBack: true,
            error: errMsg,
            state
          };
        }
        const state = await this.getState({ syncActive: false });
        return {
          ok: false,
          rolledBack: false,
          error: errMsg,
          state
        };
      }

      // Sync refreshed tokens & cache back into vault
      if (afterCred) {
        if (afterCred.accessToken && afterCred.accessToken !== EXPIRED_SENTINEL_ACCESS) {
          targetAccount.accessToken = afterCred.accessToken;
          targetAccount.tokenExpiry = afterCred.expiry || targetAccount.tokenExpiry;
          targetAccount.expiresIn = afterCred.expiresIn || targetAccount.expiresIn;
        }
        if (afterCred.refreshToken && afterCred.refreshToken !== targetAccount.refreshToken) {
          targetAccount.refreshToken = afterCred.refreshToken;
          targetAccount.rtHash = sha256Hex(afterCred.refreshToken);
          targetAccount.rtPreview = maskRefreshToken(afterCred.refreshToken);
        }
        if (afterCred.email) {
          targetAccount.email = normalizeEmail(afterCred.email) || afterCred.email;
        }
        if (afterCred.authMethod) {
          targetAccount.authMethod = afterCred.authMethod;
        }
      }
      if (afterCache.defaultProjectId) targetAccount.defaultProjectId = afterCache.defaultProjectId.trim();
      if (afterCache.onboardingJson) targetAccount.onboardingJson = afterCache.onboardingJson.trim();

      // Best-effort Google userinfo fetch to populate email / name / avatar
      if (accessRefreshed && (!targetAccount.email || !targetAccount.name || !targetAccount.picture)) {
        const info = await this.fetchGoogleUserInfo(afterCred.accessToken);
        if (info) {
          if (info.email) targetAccount.email = info.email;
          if (info.name) targetAccount.name = info.name;
          if (info.picture) targetAccount.picture = info.picture;
          // Backfill id_token_email in keyring if it was blank
          if (info.email && afterCred && !afterCred.email) {
            try {
              const patched = buildKeyringPayload({
                accessToken: afterCred.accessToken,
                refreshToken: afterCred.refreshToken || targetAccount.refreshToken,
                tokenType: afterCred.tokenType,
                expiry: afterCred.expiry,
                expiresIn: afterCred.expiresIn,
                authMethod: afterCred.authMethod || targetAccount.authMethod,
                email: info.email,
                forceRefresh: false
              });
              await this.keyring.writeRaw(patched);
            } catch {}
          }
        }
      }

      if (quotaRes?.ok) {
        targetAccount.quota = quotaRes;
      }
      targetAccount.status = 'ok';
      targetAccount.lastError = '';
      targetAccount.lastUsedAt = Date.now();
      targetAccount.updatedAt = Date.now();
      this._saveVault();
    } else {
      targetAccount.lastUsedAt = Date.now();
      targetAccount.updatedAt = Date.now();
      if (targetAccount.status === 'error') targetAccount.status = 'unverified';
      targetAccount.lastError = '';
      this._saveVault();
    }

    this._authFailure = null;
    const state = directVerified && writtenCred
      ? this._buildStateSnapshot(writtenCred)
      : await this.getState({ syncActive: false });
    return {
      ok: true,
      autoBackedUp,
      account: state.accounts.find((a) => a.id === targetAccount.id) || null,
      quota: quotaRes,
      state
    };
    });
  }

  async loginWithRefreshToken({
    input = '',
    label = '',
    email = '',
    authMethod = 'consumer',
    verify = true,
    rollbackOnFail = true,
    force = false
  } = {}) {
    return this._withLock(async () => {
      const entries = parseRtImportInput(input, { label, email, authMethod });
      if (entries.length === 0) {
        return {
          ok: false,
          error: '未能识别有效的 Refresh Token（通常以 1// 开头，也支持「邮箱----RT」或 JSON 格式）'
        };
      }

      const first = entries[0];
      const existingBefore = this._accounts.find((a) => a.rtHash === sha256Hex(first.refreshToken));
      const { account, created } = this._upsertAccountInternal(first);
      this._saveVault();

      const res = await this._activateAccountLocked(account, { verify, rollbackOnFail, force });
      if (!res.ok && created && !existingBefore && res.rolledBack) {
        // Remove newly created invalid RT entry if it failed initial login verification & was rolled back
        this._accounts = this._accounts.filter((a) => a.id !== account.id);
        this._saveVault();
        res.state = await this.getState({ syncActive: false });
      }
      return res;
    });
  }

  async switchAccount(accountId, { verify = true, rollbackOnFail = true, force = false } = {}) {
    return this._withLock(async () => {
      const target = this._accounts.find((a) => a.id === accountId);
      if (!target) {
        return { ok: false, error: '未找到指定账号' };
      }
      if (!target.refreshToken) {
        return { ok: false, error: '该账号缺少 Refresh Token，无法切换' };
      }
      return await this._activateAccountLocked(target, { verify, rollbackOnFail, force });
    });
  }

  async updateAccountMeta(accountId, patch = {}) {
    return this._withLock(async () => {
      const acc = this._accounts.find((a) => a.id === accountId);
      if (!acc) return { ok: false, error: '未找到指定账号' };
      if (typeof patch.label === 'string') acc.label = patch.label.trim().slice(0, 60);
      if (typeof patch.email === 'string') {
        const em = normalizeEmail(patch.email);
        if (em || !patch.email.trim()) acc.email = em;
      }
      if (typeof patch.authMethod === 'string' && patch.authMethod.trim()) {
        acc.authMethod = patch.authMethod.trim();
      }
      acc.updatedAt = Date.now();
      this._saveVault();
      const state = await this.getState({ syncActive: false });
      return { ok: true, state };
    });
  }

  async deleteAccount(accountId) {
    return this._withLock(async () => {
      const idx = this._accounts.findIndex((a) => a.id === accountId);
      if (idx < 0) return { ok: false, error: '未找到指定账号' };
      this._accounts.splice(idx, 1);
      this._saveVault();
      const state = await this.getState({ syncActive: false });
      return { ok: true, state };
    });
  }

  async logoutCurrent({ force = false, autoBackup = true, autoBackupNew = false } = {}) {
    return this._withLock(async () => {
      const runningCount = Number(this.getRunningCount() || 0);
      if (runningCount > 0 && !force) {
        return {
          ok: false,
          needConfirmRunning: true,
          runningCount,
          error: `当前有 ${runningCount} 个对话正在运行，退出登录可能中断进行中的请求，是否继续？`
        };
      }

      return await this._runWithSwapGuard('logout', async () => {
        let autoBackedUp = false;
        if (autoBackup) {
          try {
            const raw = await this.keyring.readRaw();
            const cred = raw ? parseKeyringBlob(raw) : null;
            if (cred && cred.refreshToken) {
              const cache = this._readCliCacheFiles();
              const matched = this._findAccountByCred(cred);
              if (matched) {
                if (cred.accessToken && cred.accessToken !== EXPIRED_SENTINEL_ACCESS) {
                  matched.accessToken = cred.accessToken;
                  matched.tokenExpiry = cred.expiry || matched.tokenExpiry;
                  matched.expiresIn = cred.expiresIn || matched.expiresIn;
                }
                if (cred.email && !matched.email) matched.email = normalizeEmail(cred.email) || cred.email;
                if (cache.defaultProjectId) matched.defaultProjectId = cache.defaultProjectId.trim();
                if (cache.onboardingJson) matched.onboardingJson = cache.onboardingJson.trim();
                matched.updatedAt = Date.now();
                this._saveVault();
              } else if (autoBackupNew) {
                this._upsertAccountInternal({
                  refreshToken: cred.refreshToken,
                  accessToken: cred.accessToken,
                  expiry: cred.expiry,
                  expiresIn: cred.expiresIn,
                  email: cred.email,
                  label: cred.email ? '' : '原登录账号',
                  authMethod: cred.authMethod,
                  defaultProjectId: cache.defaultProjectId || '',
                  onboardingJson: cache.onboardingJson || '',
                  status: 'ok',
                  lastUsedAt: Date.now()
                });
                this._saveVault();
                autoBackedUp = true;
              }
            }
          } catch {}
        }

        await this.keyring.deleteRaw();
        this._lastActiveCred = null;
        this._lastActiveCredAt = Date.now();
        this._authFailure = null;
        this._writeCliCacheFiles({ defaultProjectId: null, onboardingJson: null });
        const state = this._buildStateSnapshot(null);
        return { ok: true, autoBackedUp, state };
      });
    });
  }

  async recordActiveQuota(quotaRes) {
    if (!quotaRes || !quotaRes.ok) return false;
    try {
      const cred =
        this._lastActiveCred && Date.now() - this._lastActiveCredAt < 15_000
          ? this._lastActiveCred
          : await this.readActiveCredential();
      if (!cred) return false;
      const matched = this._findAccountByCred(cred);
      if (!matched) return false;
      matched.quota = quotaRes;
      if (quotaRes.subscriptionTier) matched.subscriptionTier = quotaRes.subscriptionTier;
      if (quotaRes.rawTier) matched.rawTier = quotaRes.rawTier;
      matched.status = 'ok';
      matched.lastError = '';
      if (cred.accessToken && cred.accessToken !== EXPIRED_SENTINEL_ACCESS) {
        matched.accessToken = cred.accessToken;
        matched.tokenExpiry = cred.expiry || matched.tokenExpiry;
      }
      if (cred.email && !matched.email) matched.email = normalizeEmail(cred.email) || cred.email;
      matched.updatedAt = Date.now();
      this._saveVault();
      return true;
    } catch {
      return false;
    }
  }

  // Fast direct-HTTP quota refresh for the currently active CLI account (<1s vs ~14s agy subprocess).
  // Falls back cleanly to `this.fetchQuota` (agy CLI) only when direct HTTP is unavailable or hits a transport error.
  async refreshActiveQuota({ forceKeyring = false, allowCliFallback = true } = {}) {
    let activeCred = null;
    if (!forceKeyring && this._lastActiveCred && Date.now() - this._lastActiveCredAt < 15_000) {
      activeCred = this._lastActiveCred;
    } else {
      activeCred = await this.readActiveCredential();
    }

    if (!activeCred || (!activeCred.accessToken && !activeCred.refreshToken)) {
      return {
        ok: false,
        authRequired: true,
        fetchedAt: Date.now(),
        groups: [],
        credits: null,
        error: '当前未登录 Antigravity 账号'
      };
    }

    const activeCredKey = this._credKey(activeCred);
    if (
      !forceKeyring &&
      this._authFailure &&
      (!this._authFailure.credKey || !activeCredKey || this._authFailure.credKey === activeCredKey)
    ) {
      return {
        ok: false,
        authRequired: true,
        reason: this._authFailure.reason || 'expired',
        validationUrl: this._authFailure.validationUrl || '',
        fetchedAt: Date.now(),
        groups: [],
        credits: null,
        error: this._authFailure.error
      };
    }

    if (activeCred && (activeCred.accessToken || activeCred.refreshToken) && this.fetchImpl) {
      const matched = this._findAccountByCred(activeCred);
      const target = matched || {
        refreshToken: activeCred.refreshToken || '',
        accessToken: activeCred.accessToken && activeCred.accessToken !== EXPIRED_SENTINEL_ACCESS ? activeCred.accessToken : '',
        tokenExpiry: activeCred.expiry || '',
        expiresIn: activeCred.expiresIn || 0,
        authMethod: activeCred.authMethod || 'consumer',
        oauthClientKey: '',
        email: normalizeEmail(activeCred.email || ''),
        name: '',
        picture: '',
        defaultProjectId: '',
        subscriptionTier: '',
        rawTier: '',
        quota: null
      };

      // Sync fresher access token from live keyring if available
      if (
        matched &&
        activeCred.accessToken &&
        activeCred.accessToken !== EXPIRED_SENTINEL_ACCESS &&
        isAccessTokenFresh(activeCred.accessToken, activeCred.expiry, 60_000) &&
        !isAccessTokenFresh(matched.accessToken, matched.tokenExpiry, 60_000)
      ) {
        matched.accessToken = activeCred.accessToken;
        matched.tokenExpiry = activeCred.expiry || matched.tokenExpiry;
        matched.expiresIn = activeCred.expiresIn || matched.expiresIn;
      }

      const directRes = await this._fetchAccountQuotaDirect(target);
      if (directRes.ok) {
        this.markAuthenticated();
        if (matched && this._accounts.includes(matched)) {
          matched.quota = directRes.quota;
          matched.status = 'ok';
          matched.lastError = '';
          matched.updatedAt = Date.now();
          try { this._saveVault(); } catch {}
        }
        return directRes.quota;
      }
      if (directRes.authFatal) {
        const errMsg = formatAuthError(directRes.error);
        const reason = directRes.isValidationRequired ? 'validation_required' : 'expired';
        this.markAuthRequired(directRes.error, activeCred, {
          validationUrl: directRes.validationUrl || '',
          isValidationRequired: directRes.isValidationRequired,
          reason
        });
        return {
          ok: false,
          authRequired: true,
          reason,
          validationUrl: this._authFailure?.validationUrl || directRes.validationUrl || '',
          fetchedAt: Date.now(),
          source: 'direct-http',
          groups: [],
          credits: null,
          error: errMsg
        };
      }
    }

    if (allowCliFallback && typeof this.fetchQuota === 'function') {
      const cliQuota = await this.fetchQuota(this.getCustomAgyPath());
      if (cliQuota && cliQuota.ok) {
        this.markAuthenticated();
        this.recordActiveQuota(cliQuota).catch(() => {});
        return cliQuota;
      }
      if (isAuthFailureText(cliQuota?.error || '')) {
        const errMsg = formatAuthError(cliQuota.error);
        const extractedUrl = extractValidationUrl(cliQuota.error);
        const reason = extractedUrl || isValidationRequiredText(cliQuota.error) ? 'validation_required' : 'expired';
        this.markAuthRequired(cliQuota.error, activeCred, { validationUrl: extractedUrl, reason });
        return {
          ...(cliQuota || {}),
          ok: false,
          authRequired: true,
          reason,
          validationUrl: this._authFailure?.validationUrl || extractedUrl,
          error: errMsg
        };
      }
      return cliQuota;
    }

    return {
      ok: false,
      fetchedAt: Date.now(),
      groups: [],
      credits: null,
      error: activeCred ? '无法连接配额服务，请检查网络或代理设置' : '当前未登录 Antigravity 账号'
    };
  }

  async _probeAccountQuotaLocked(acc, { isOrigActive = false, onSwapped = null, onOrigUpdated = null } = {}) {
    try {
      if (!isOrigActive) {
        const payloadStr = buildKeyringPayload({
          accessToken: acc.accessToken,
          refreshToken: acc.refreshToken,
          expiry: acc.tokenExpiry,
          expiresIn: acc.expiresIn,
          authMethod: acc.authMethod,
          email: acc.email,
          forceRefresh: !isAccessTokenFresh(acc.accessToken, acc.tokenExpiry)
        });
        await this.keyring.writeRaw(payloadStr);
        if (typeof onSwapped === 'function') onSwapped();
        this._writeCliCacheFiles({
          defaultProjectId: acc.defaultProjectId || null,
          onboardingJson: acc.onboardingJson || null
        });
      }

      const qRes = await this.fetchQuota(this.getCustomAgyPath());
      let afterRaw = null;
      try {
        afterRaw = await this.keyring.readRaw();
      } catch {}
      const afterCred = afterRaw ? parseKeyringBlob(afterRaw) : null;
      const afterCache = this._readCliCacheFiles();

      if (isOrigActive && typeof onOrigUpdated === 'function') {
        onOrigUpdated(afterRaw, afterCache);
      }

      if (afterCred) {
        if (afterCred.accessToken && afterCred.accessToken !== EXPIRED_SENTINEL_ACCESS) {
          acc.accessToken = afterCred.accessToken;
          acc.tokenExpiry = afterCred.expiry || acc.tokenExpiry;
          acc.expiresIn = afterCred.expiresIn || acc.expiresIn;
        }
        if (afterCred.refreshToken && afterCred.refreshToken !== acc.refreshToken) {
          acc.refreshToken = afterCred.refreshToken;
          acc.rtHash = sha256Hex(afterCred.refreshToken);
          acc.rtPreview = maskRefreshToken(afterCred.refreshToken);
        }
        if (afterCred.email && !acc.email) {
          acc.email = normalizeEmail(afterCred.email) || afterCred.email;
        }
        if (afterCred.authMethod) {
          acc.authMethod = afterCred.authMethod;
        }
      }
      if (afterCache.defaultProjectId) acc.defaultProjectId = afterCache.defaultProjectId.trim();
      if (afterCache.onboardingJson) acc.onboardingJson = afterCache.onboardingJson.trim();

      if (qRes && qRes.ok) {
        acc.quota = qRes;
        acc.status = 'ok';
        acc.lastError = '';
        acc.updatedAt = Date.now();

        if (
          afterCred &&
          isAccessTokenFresh(afterCred.accessToken, afterCred.expiry, 15_000) &&
          (!acc.email || !acc.name || !acc.picture)
        ) {
          const info = await this.fetchGoogleUserInfo(afterCred.accessToken);
          if (info) {
            if (info.email && !acc.email) acc.email = info.email;
            if (info.name && !acc.name) acc.name = info.name;
            if (info.picture && !acc.picture) acc.picture = info.picture;
          }
        }

        this._saveVault();
        return { ok: true, quota: qRes, error: '' };
      }

      const errMsg = formatAuthError(qRes?.error || '获取额度失败');
      acc.status = 'error';
      acc.lastError = errMsg;
      acc.updatedAt = Date.now();
      this._saveVault();
      return { ok: false, quota: null, error: errMsg };
    } catch (err) {
      const errMsg = formatAuthError(err?.message || String(err));
      acc.status = 'error';
      acc.lastError = errMsg;
      acc.updatedAt = Date.now();
      this._saveVault();
      return { ok: false, quota: null, error: errMsg };
    }
  }

  async refreshAccountQuota(accountId, { force = false } = {}) {
    const target = this._accounts.find((a) => a.id === accountId);
    if (!target) {
      return { ok: false, error: '未找到指定账号' };
    }
    if (!target.refreshToken && !isAccessTokenFresh(target.accessToken, target.tokenExpiry, 15_000)) {
      return { ok: false, error: '该账号缺少 Refresh Token，无法刷新额度' };
    }

    // Fast path: Direct HTTP quota refresh without touching OS keyring or interrupting active chats
    if (this.fetchImpl) {
      const activeCredPromise =
        this._lastActiveCred && Date.now() - this._lastActiveCredAt < 15_000
          ? Promise.resolve(this._lastActiveCred)
          : this.readActiveCredential().catch(() => null);

      const [directRes, activeCred] = await Promise.all([
        this._fetchAccountQuotaDirect(target),
        activeCredPromise
      ]);

      const activeMatched = this._findAccountByCred(activeCred);
      const isOrigActive = Boolean(activeMatched && target.id === activeMatched.id);

      let finalRes = directRes;
      // Only fall back to agy CLI when it's already the active account (zero keyring swap) and error wasn't auth-fatal
      if (!finalRes.ok && !finalRes.authFatal && isOrigActive && typeof this.fetchQuota === 'function') {
        try {
          const cliQ = await this.fetchQuota(this.getCustomAgyPath());
          if (cliQ && cliQ.ok) {
            finalRes = { ok: true, quota: cliQ, error: '' };
          }
        } catch {}
      }

      if (this._accounts.includes(target)) {
        if (finalRes.ok) {
          target.quota = finalRes.quota;
          if (finalRes.quota?.subscriptionTier) target.subscriptionTier = finalRes.quota.subscriptionTier;
          if (finalRes.quota?.rawTier) target.rawTier = finalRes.quota.rawTier;
          target.status = 'ok';
          target.lastError = '';
          target.updatedAt = Date.now();
        } else {
          target.status = 'error';
          target.lastError = formatAuthError(finalRes.error || '获取额度失败');
          target.updatedAt = Date.now();
        }
        try { this._saveVault(); } catch {}
      }

      const state = this._buildStateSnapshot(activeCred);
      const errMsg = finalRes.ok ? '' : formatAuthError(finalRes.error || '获取额度失败');
      return {
        ok: Boolean(finalRes.ok),
        error: errMsg,
        isActive: isOrigActive,
        account: state.accounts.find((a) => a.id === target.id) || null,
        quota: finalRes.ok ? finalRes.quota : null,
        activeQuota: isOrigActive && finalRes.ok ? finalRes.quota : null,
        state
      };
    }

    // Legacy fallback when fetchImpl is unavailable: swap OS keyring and invoke agy CLI
    return this._withLock(async () => {
      if (typeof this.fetchQuota !== 'function') {
        return { ok: false, error: '当前环境未配置额度查询接口' };
      }

      let origRaw = null;
      try {
        origRaw = await this.keyring.readRaw();
      } catch {}
      const origCred = origRaw ? parseKeyringBlob(origRaw) : null;
      const origCache = this._readCliCacheFiles();
      const origMatched = this._findAccountByCred(origCred);
      const isOrigActive = Boolean(origMatched && target.id === origMatched.id);

      if (!isOrigActive) {
        const runningCount = Number(this.getRunningCount() || 0);
        if (runningCount > 0 && !force) {
          return {
            ok: false,
            needConfirmRunning: true,
            runningCount,
            error: `当前有 ${runningCount} 个对话正在运行，刷新非当前账号的额度会短暂切换凭证，可能影响进行中的请求，是否继续？`
          };
        }
      }

      let keyringSwapped = false;
      const probeRes = await this._runWithSwapGuard('refresh-one-quota', async () => {
        try {
          return await this._probeAccountQuotaLocked(target, {
            isOrigActive,
            onSwapped: () => {
              keyringSwapped = true;
            }
          });
        } finally {
          if (keyringSwapped) {
            try {
              if (origRaw) {
                await this.keyring.writeRaw(origRaw);
              } else {
                await this.keyring.deleteRaw();
              }
            } catch {}
            this._writeCliCacheFiles(origCache);
          }
        }
      });

      const state = await this.getState({ syncActive: false });
      return {
        ok: probeRes.ok,
        error: probeRes.error,
        isActive: isOrigActive,
        account: state.accounts.find((a) => a.id === target.id) || null,
        quota: probeRes.quota,
        activeQuota: isOrigActive && probeRes.ok ? probeRes.quota : null,
        state
      };
    });
  }

  async refreshAllQuotas({ force = false, onProgress = null, concurrency = 5, slideDelayMs = 150 } = {}) {
    if (this._refreshAllRunning) {
      return { ok: false, error: '已有全量刷新任务正在执行，请稍候…' };
    }

    const eligible = this._accounts.filter((a) => Boolean(a.refreshToken));
    if (eligible.length === 0) {
      return { ok: false, error: '账号库暂无可刷新的已保存账号（请先导入或添加账号）' };
    }

    // Fast path: Sliding-window concurrent direct HTTP refresh (zero keyring swap, safe while chats are running)
    if (this.fetchImpl) {
      this._refreshAllRunning = true;
      this._cancelRefreshAllRequested = false;
      const abortCtrl = typeof AbortController === 'function' ? new AbortController() : null;
      this._refreshAllAbortController = abortCtrl;

      const maxConc = Math.max(1, Math.min(12, Number(concurrency) || 5));
      const slotDelay = Math.max(0, Math.min(2000, Number.isFinite(slideDelayMs) ? Number(slideDelayMs) : 150));

      // Read live keyring in parallel with HTTP requests so we don't pay PowerShell startup latency up front
      const cachedCred = this._lastActiveCred;
      const activeCredPromise =
        cachedCred && Date.now() - this._lastActiveCredAt < 15_000
          ? Promise.resolve(cachedCred)
          : this.readActiveCredential().catch(() => cachedCred || null);
      const hintMatched = this._findAccountByCred(cachedCred);

      const ordered = eligible.slice().sort((a, b) => {
        const aAct = hintMatched && a.id === hintMatched.id ? 1 : 0;
        const bAct = hintMatched && b.id === hintMatched.id ? 1 : 0;
        return bAct - aAct;
      });

      const results = [];
      let succeeded = 0;
      let failed = 0;
      let completed = 0;
      let cancelled = false;
      let nextIdx = 0;
      const quotaByAccountId = new Map();

      const emitProgress = (acc, ok, errMsg = '') => {
        if (typeof onProgress !== 'function') return;
        try {
          const pubAccounts = this._accounts.map((x) => this._toPublicAccount(x, this._lastActiveCred));
          onProgress({
            current: completed,
            total: ordered.length,
            accountId: acc.id,
            label: acc.label || acc.email || acc.rtPreview || acc.id,
            ok,
            error: errMsg,
            accounts: pubAccounts
          });
        } catch {}
      };

      const runWorker = async () => {
        while (true) {
          if (this._cancelRefreshAllRequested || abortCtrl?.signal?.aborted) {
            cancelled = true;
            return;
          }
          const idx = nextIdx++;
          if (idx >= ordered.length) return;
          const acc = ordered[idx];

          const res = await this._fetchAccountQuotaDirect(acc, { signal: abortCtrl?.signal || null });

          // If cancelled while in flight, do not poison account status with a false error
          if (res.aborted || this._cancelRefreshAllRequested) {
            cancelled = true;
            return;
          }

          if (res.ok) {
            if (this._accounts.includes(acc)) {
              acc.quota = res.quota;
              if (res.quota?.subscriptionTier) acc.subscriptionTier = res.quota.subscriptionTier;
              if (res.quota?.rawTier) acc.rawTier = res.quota.rawTier;
              acc.status = 'ok';
              acc.lastError = '';
              acc.updatedAt = Date.now();
            }
            quotaByAccountId.set(acc.id, res.quota);
            succeeded++;
            completed++;
            results.push({ id: acc.id, ok: true, error: '' });
            emitProgress(acc, true, '');
          } else {
            const errMsg = formatAuthError(res.error || '获取额度失败');
            if (this._accounts.includes(acc)) {
              acc.status = 'error';
              acc.lastError = errMsg;
              acc.updatedAt = Date.now();
            }
            failed++;
            completed++;
            results.push({ id: acc.id, ok: false, error: errMsg });
            emitProgress(acc, false, errMsg);
          }

          if (slotDelay > 0 && nextIdx < ordered.length && !this._cancelRefreshAllRequested) {
            await sleepCancelable(slotDelay, abortCtrl?.signal || null);
          }
        }
      };

      try {
        const workerCount = Math.min(maxConc, ordered.length);
        const workers = Array.from({ length: workerCount }, () => runWorker());
        await Promise.all(workers);
      } finally {
        this._refreshAllRunning = false;
        this._refreshAllAbortController = null;
        this._cancelRefreshAllRequested = false;
      }

      // Single atomic disk flush after the entire concurrent batch finishes
      if (results.length > 0) {
        try { this._saveVault(); } catch {}
      }

      const liveActiveCred = await activeCredPromise;
      const activeMatched = this._findAccountByCred(liveActiveCred);
      const activeQuota = activeMatched ? quotaByAccountId.get(activeMatched.id) || null : null;
      const state = this._buildStateSnapshot(liveActiveCred);

      return {
        ok: true,
        cancelled,
        total: ordered.length,
        completed: results.length,
        succeeded,
        failed,
        results,
        activeQuota,
        state
      };
    }

    // Legacy fallback when fetchImpl is unavailable: serial keyring-swap + agy CLI
    return this._withLock(async () => {
      if (typeof this.fetchQuota !== 'function') {
        return { ok: false, error: '当前环境未配置额度查询接口' };
      }

      const runningCount = Number(this.getRunningCount() || 0);
      if (runningCount > 0 && !force) {
        return {
          ok: false,
          needConfirmRunning: true,
          runningCount,
          error: `当前有 ${runningCount} 个对话正在运行，一键刷新所有账号额度会短暂切换凭证，可能影响进行中的请求，是否继续？`
        };
      }

      let origRaw = null;
      try {
        origRaw = await this.keyring.readRaw();
      } catch {}
      const origCred = origRaw ? parseKeyringBlob(origRaw) : null;
      const origCache = this._readCliCacheFiles();
      const origMatched = this._findAccountByCred(origCred);

      const ordered = eligible.slice().sort((a, b) => {
        const aAct = origMatched && a.id === origMatched.id ? 1 : 0;
        const bAct = origMatched && b.id === origMatched.id ? 1 : 0;
        return bAct - aAct;
      });

      const results = [];
      let succeeded = 0;
      let failed = 0;
      let cancelled = false;
      let activeQuota = null;
      let latestOrigRaw = origRaw;
      let latestOrigCache = { ...origCache };
      let keyringSwapped = false;
      this._cancelRefreshAllRequested = false;

      const emitProgress = async (current, acc, ok, errMsg = '') => {
        if (typeof onProgress !== 'function') return;
        try {
          const pubAccounts = this._accounts.map((x) => this._toPublicAccount(x, origCred));
          onProgress({
            current,
            total: ordered.length,
            accountId: acc.id,
            label: acc.label || acc.email || acc.rtPreview || acc.id,
            ok,
            error: errMsg,
            accounts: pubAccounts
          });
        } catch {}
      };

      await this._runWithSwapGuard('refresh-all-quotas', async () => {
        try {
          for (let i = 0; i < ordered.length; i++) {
            if (this._cancelRefreshAllRequested) {
              cancelled = true;
              break;
            }
            const acc = ordered[i];
            const isOrigActive = Boolean(origMatched && acc.id === origMatched.id);
            const probeRes = await this._probeAccountQuotaLocked(acc, {
              isOrigActive,
              onSwapped: () => {
                keyringSwapped = true;
              },
              onOrigUpdated: (afterRaw, afterCache) => {
                if (afterRaw) latestOrigRaw = afterRaw;
                if (afterCache.defaultProjectId || afterCache.onboardingJson) {
                  latestOrigCache = afterCache;
                }
              }
            });

            if (probeRes.ok) {
              if (isOrigActive) activeQuota = probeRes.quota;
              succeeded++;
              results.push({ id: acc.id, ok: true, error: '' });
              await emitProgress(i + 1, acc, true, '');
            } else {
              failed++;
              results.push({ id: acc.id, ok: false, error: probeRes.error });
              await emitProgress(i + 1, acc, false, probeRes.error);
            }
          }
        } finally {
          this._cancelRefreshAllRequested = false;
          if (keyringSwapped) {
            try {
              if (latestOrigRaw) {
                await this.keyring.writeRaw(latestOrigRaw);
              } else {
                await this.keyring.deleteRaw();
              }
            } catch {}
            this._writeCliCacheFiles(latestOrigCache);
          }
        }
      });

      const state = await this.getState({ syncActive: false });
      return {
        ok: true,
        cancelled,
        total: ordered.length,
        completed: results.length,
        succeeded,
        failed,
        results,
        activeQuota,
        state
      };
    });
  }

  getRawRefreshToken(accountId) {
    const acc = this._accounts.find((a) => a.id === accountId);
    return acc?.refreshToken || '';
  }

  exportBackupPayload() {
    return this._formatExportPayload(this._accounts, null);
  }

  _extractExportQuotaSummary(quota) {
    if (!quota || !quota.ok || !Array.isArray(quota.groups) || quota.groups.length === 0) return null;
    const gem = quota.groups.find((g) => /gemini/i.test(g.name || '')) || quota.groups[0];
    const claude = quota.groups.find((g) => /claude|gpt/i.test(g.name || '')) || null;
    const pct = (group, win) => {
      const b = group?.buckets?.find((x) => x.window === win);
      return b && typeof b.remaining_fraction === 'number'
        ? Math.max(0, Math.min(100, Math.round(b.remaining_fraction * 100)))
        : null;
    };
    return {
      gemini_5h_pct: pct(gem, '5h'),
      gemini_weekly_pct: pct(gem, 'weekly'),
      claude_5h_pct: claude ? pct(claude, '5h') : null,
      claude_weekly_pct: claude ? pct(claude, 'weekly') : null,
      credits: quota.credits ? Number(quota.credits.remaining || 0) : null,
      fetched_at: quota.fetchedAt ? new Date(quota.fetchedAt).toISOString() : ''
    };
  }

  _formatExportPayload(accountsList, activeId = null) {
    return {
      format: 'antigravity-desktop-accounts-v2',
      exportedAt: new Date().toISOString(),
      accounts: accountsList.map((a) => ({
        id: a.id || '',
        label: a.label || '',
        email: a.email || '',
        name: a.name || '',
        auth_method: a.authMethod || 'consumer',
        refresh_token: a.refreshToken || '',
        status: a.status || 'unverified',
        is_active: Boolean(activeId && a.id === activeId),
        created_at: a.createdAt ? new Date(a.createdAt).toISOString() : '',
        last_used_at: a.lastUsedAt ? new Date(a.lastUsedAt).toISOString() : '',
        quota: this._extractExportQuotaSummary(a.quota)
      }))
    };
  }

  async buildExportData() {
    let activeId = null;
    const list = this._accounts.map((a) => ({ ...a }));
    try {
      const raw = await this.keyring.readRaw();
      const cred = raw ? parseKeyringBlob(raw) : null;
      if (cred && cred.refreshToken) {
        const matched = this._findAccountByCred(cred);
        if (matched) {
          activeId = matched.id;
          const copy = list.find((x) => x.id === matched.id);
          if (copy) {
            if (!copy.refreshToken) copy.refreshToken = cred.refreshToken;
            if (!copy.email && cred.email) copy.email = normalizeEmail(cred.email) || cred.email;
          }
        } else {
          const liveId = 'active-live-account';
          activeId = liveId;
          list.unshift({
            id: liveId,
            label: '当前登录账号',
            email: normalizeEmail(cred.email) || cred.email || '',
            name: '',
            authMethod: cred.authMethod || 'consumer',
            refreshToken: cred.refreshToken,
            status: 'ok',
            createdAt: Date.now(),
            lastUsedAt: Date.now(),
            quota: null
          });
        }
      }
    } catch {}
    return this._formatExportPayload(list, activeId);
  }

  formatExportAsText(payload) {
    const data = payload || this.exportBackupPayload();
    const lines = [
      '# Antigravity 账号信息导出备份（含明文 Refresh Token，请妥善保管）',
      `# 导出时间: ${data.exportedAt || new Date().toISOString()}`,
      `# 账号数量: ${(data.accounts || []).length}`,
      '# 每行格式: [备注|]邮箱----RefreshToken（可直接粘贴到「批量导入」或「从文件导入」）',
      ''
    ];
    for (const a of data.accounts || []) {
      const rt = String(a.refresh_token || '').trim();
      if (!rt) continue;
      const prefixParts = [];
      if (a.label) prefixParts.push(String(a.label).replace(/[|\r\n]/g, ' ').trim());
      if (a.email) prefixParts.push(String(a.email).trim());
      const line = prefixParts.length > 0 ? `${prefixParts.join('|')}----${rt}` : rt;
      lines.push(line);
    }
    return `${lines.join('\r\n')}\r\n`;
  }
}

function isAuthFailureText(rawText) {
  const s = String(rawText || '').trim();
  if (!s) return false;
  if (isValidationRequiredText(s)) return true;
  return /(?:invalid_grant|expired\s+or\s+revoked|unauthenticated|unauthorized|not\s+logged\s+in|login\s+required|sign\s*in\s+required|re-?authenticate|authentication\s+(?:failed|required|expired)|token\s*(?:has\s*)?(?:expired|revoked|invalid)|HTTP\s*401\b|\bstatus\s*[:=]?\s*401\b|accounts\.google\.com\/o\/oauth2|paste\s+(?:the\s+|this\s+)?(?:authorization\s+)?code|请将此代码粘贴|完成身份认证|当前未登录|登录已失效)/i.test(
    s
  );
}

function formatAuthError(rawErr) {
  const msg = String(rawErr || '').trim();
  if (!msg) return 'RT 验证失败，请检查 Refresh Token 是否有效以及网络/代理连接';
  if (/invalid_grant|expired or revoked|revoked/i.test(msg)) {
    return `Refresh Token 已失效或已被撤销 (invalid_grant)：${msg.slice(0, 180)}`;
  }
  if (isValidationRequiredText(msg)) {
    return `账号需要完成 Google 安全验证后方可使用：${msg.slice(0, 180)}`;
  }
  if (/tos_violation|terms of service|403|forbidden/i.test(msg)) {
    return `账号权限受限或被禁用 (403)：${msg.slice(0, 180)}`;
  }
  if (/not logged in|unauthenticated|unauthorized|401/i.test(msg)) {
    return `认证未通过（RT 可能不匹配 Antigravity 客户端或已过期）：${msg.slice(0, 180)}`;
  }
  if (/timeout|timed out|eof|connectex|enotfound|econnrefused|proxy|abort|fetch failed/i.test(msg)) {
    return `连接 Google 认证服务超时或网络异常（请检查代理设置）：${msg.slice(0, 180)}`;
  }
  return msg.length > 220 ? `${msg.slice(0, 220)}…` : msg;
}

module.exports = {
  DEFAULT_KEYRING_SERVICE,
  DEFAULT_KEYRING_USER,
  KeyringAdapter,
  AccountManager,
  EndpointHealthTracker,
  parseKeyringBlob,
  buildKeyringPayload,
  parseRtImportInput,
  maskRefreshToken,
  isAccessTokenFresh,
  normalizeSubscriptionTier,
  normalizeQuotaSummaryPayload,
  parseOAuthClientsInput,
  loadConfiguredOAuthClients,
  isAuthFailureText,
  extractValidationUrl
};

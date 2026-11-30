const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_KEYRING_SERVICE = 'gemini';
const DEFAULT_KEYRING_USER = 'antigravity';
const EXPIRED_SENTINEL_ACCESS = 'pending_refresh';
const EXPIRED_SENTINEL_EXPIRY = '2000-01-01T00:00:00Z';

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
    if (this._swappingDepth > 0 && this._swapReason === 'refresh-all-quotas') {
      this._cancelRefreshAllRequested = true;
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
    return {
      loggedIn: true,
      savedInVault: Boolean(matchedAccount),
      accountId: matchedAccount ? matchedAccount.id : '',
      email: activeCred.email || matchedAccount?.email || '',
      label: matchedAccount?.label || '',
      name: matchedAccount?.name || '',
      picture: matchedAccount?.picture || '',
      authMethod: activeCred.authMethod || matchedAccount?.authMethod || 'consumer',
      rtPreview: maskRefreshToken(activeCred.refreshToken),
      hasRt: Boolean(activeCred.refreshToken),
      tokenFresh: isAccessTokenFresh(activeCred.accessToken, activeCred.expiry, 30_000),
      tokenExpiry: activeCred.expiry || '',
      tokenRemainingMin: remainingMin
    };
  }

  async readActiveCredential() {
    try {
      const raw = await this.keyring.readRaw();
      if (!raw) return null;
      return parseKeyringBlob(raw);
    } catch {
      return null;
    }
  }

  async getState({ syncActive = true } = {}) {
    let activeCred = null;
    let keyringError = '';
    try {
      const raw = await this.keyring.readRaw();
      if (raw) activeCred = parseKeyringBlob(raw);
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
        defaultProjectId: cache.defaultProjectId || '',
        onboardingJson: cache.onboardingJson || '',
        quota: liveQuota || undefined,
        status: 'ok',
        lastError: '',
        lastUsedAt: Date.now()
      });
      this._saveVault();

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

    // 2. Write target credential & restore/reset per-account CLI cache files
    const payloadStr = buildKeyringPayload({
      accessToken: targetAccount.accessToken,
      refreshToken: targetAccount.refreshToken,
      expiry: targetAccount.tokenExpiry,
      expiresIn: targetAccount.expiresIn,
      authMethod: targetAccount.authMethod,
      email: targetAccount.email,
      forceRefresh: verify && !isAccessTokenFresh(targetAccount.accessToken, targetAccount.tokenExpiry)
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

    this._writeCliCacheFiles({
      defaultProjectId: targetAccount.defaultProjectId || null,
      onboardingJson: targetAccount.onboardingJson || null
    });

    // 3. Optional live verification via `agy /usage` + `/credits` + Google userinfo
    let quotaRes = null;
    if (verify && typeof this.fetchQuota === 'function') {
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

    const state = await this.getState({ syncActive: false });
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
        this._writeCliCacheFiles({ defaultProjectId: null, onboardingJson: null });
        const state = await this.getState({ syncActive: false });
        return { ok: true, autoBackedUp, state };
      });
    });
  }

  async recordActiveQuota(quotaRes) {
    if (!quotaRes || !quotaRes.ok) return false;
    try {
      const raw = await this.keyring.readRaw();
      const cred = raw ? parseKeyringBlob(raw) : null;
      if (!cred) return false;
      const matched = this._findAccountByCred(cred);
      if (!matched) return false;
      matched.quota = quotaRes;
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
    return this._withLock(async () => {
      if (typeof this.fetchQuota !== 'function') {
        return { ok: false, error: '当前环境未配置额度查询接口' };
      }
      const target = this._accounts.find((a) => a.id === accountId);
      if (!target) {
        return { ok: false, error: '未找到指定账号' };
      }
      if (!target.refreshToken) {
        return { ok: false, error: '该账号缺少 Refresh Token，无法刷新额度' };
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

  async refreshAllQuotas({ force = false, onProgress = null } = {}) {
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

      const eligible = this._accounts.filter((a) => Boolean(a.refreshToken));
      if (eligible.length === 0) {
        return { ok: false, error: '账号库暂无可刷新的已保存账号（请先导入或添加账号）' };
      }

      // Refresh the currently active account first (avoids an unnecessary keyring swap before reading it)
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

function formatAuthError(rawErr) {
  const msg = String(rawErr || '').trim();
  if (!msg) return 'RT 验证失败，请检查 Refresh Token 是否有效以及网络/代理连接';
  if (/invalid_grant|expired or revoked|revoked/i.test(msg)) {
    return `Refresh Token 已失效或已被撤销 (invalid_grant)：${msg.slice(0, 180)}`;
  }
  if (/not logged in|unauthenticated|unauthorized|401/i.test(msg)) {
    return `认证未通过（RT 可能不匹配 Antigravity 客户端或已过期）：${msg.slice(0, 180)}`;
  }
  if (/timeout|timed out|eof|connectex|enotfound|econnrefused|proxy/i.test(msg)) {
    return `连接 Google 认证服务超时或网络异常（请检查代理设置）：${msg.slice(0, 180)}`;
  }
  return msg.length > 220 ? `${msg.slice(0, 220)}…` : msg;
}

module.exports = {
  DEFAULT_KEYRING_SERVICE,
  DEFAULT_KEYRING_USER,
  KeyringAdapter,
  AccountManager,
  parseKeyringBlob,
  buildKeyringPayload,
  parseRtImportInput,
  maskRefreshToken,
  isAccessTokenFresh
};

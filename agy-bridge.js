const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');

function findAgyBinary(customPath) {
  if (customPath && fs.existsSync(customPath)) {
    return customPath;
  }
  const candidates = [
    path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe'),
    path.join(os.homedir(), '.local', 'bin', 'agy.exe'),
    path.join(os.homedir(), '.local', 'bin', 'agy'),
    'agy.exe',
    'agy'
  ];
  for (const candidate of candidates) {
    if (path.isAbsolute(candidate) && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return process.platform === 'win32' ? 'agy.exe' : 'agy';
}

function getBrainDir() {
  return path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain');
}

function execText(bin, args, options = {}) {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      {
        windowsHide: true,
        timeout: options.timeout || 8000,
        maxBuffer: 2 * 1024 * 1024,
        cwd: options.cwd,
        env: {
          ...process.env,
          BROWSER: 'none',
          NO_BROWSER: '1',
          ...(options.env || {})
        }
      },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          error: err ? err.message : ''
        });
      }
    );
  });
}

async function getAgyVersion(customAgyPath) {
  const res = await execText(findAgyBinary(customAgyPath), ['--version'], { timeout: 6000 });
  return res.ok ? res.stdout.trim().split(/\r?\n/)[0] || '' : '';
}

function parseJsonLoose(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    // Handle possible leading log lines before JSON object
    const idx = raw.indexOf('{');
    if (idx >= 0) {
      try {
        return JSON.parse(raw.slice(idx));
      } catch {}
    }
    return null;
  }
}

async function fetchQuotaStatus(customAgyPath) {
  const bin = findAgyBinary(customAgyPath);
  const [usageRes, creditsRes] = await Promise.all([
    execText(bin, ['--output-format', 'json', '-p', '/usage'], { timeout: 12000 }),
    execText(bin, ['--output-format', 'json', '-p', '/credits'], { timeout: 12000 })
  ]);

  const usageJson = parseJsonLoose(usageRes.stdout);
  const creditsJson = parseJsonLoose(creditsRes.stdout);

  const groups = usageJson?.command?.data?.groups || [];
  const description = usageJson?.command?.data?.description || '';
  const creditsData = creditsJson?.command?.data || null;

  const ok = groups.length > 0 || creditsData !== null;
  return {
    ok,
    fetchedAt: Date.now(),
    description,
    groups,
    credits: creditsData
      ? {
          remaining: Number(creditsData.remaining_credits || 0),
          upgradeUri: creditsData.upgrade_uri || ''
        }
      : null,
    error: ok ? '' : (usageRes.stderr || usageRes.error || '无法获取额度信息').trim()
  };
}

async function getCliDiagnostics(customAgyPath, cwd) {
  const bin = findAgyBinary(customAgyPath);
  const [verRes, mcpRes, pluginRes, agentRes] = await Promise.all([
    execText(bin, ['--version'], { timeout: 6000 }),
    execText(bin, ['mcp', 'list'], { timeout: 8000, cwd }),
    execText(bin, ['plugin', 'list'], { timeout: 8000, cwd }),
    execText(bin, ['agents'], { timeout: 8000, cwd })
  ]);

  const parseLines = (raw) =>
    raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !/^no\s+.+(configured|installed|found)/i.test(l));

  return {
    binaryPath: bin,
    version: verRes.ok ? verRes.stdout.trim().split(/\r?\n/)[0] : '',
    mcpRaw: (mcpRes.stdout || mcpRes.stderr || '').trim(),
    mcpItems: parseLines(mcpRes.stdout),
    pluginRaw: (pluginRes.stdout || pluginRes.stderr || '').trim(),
    pluginItems: parseLines(pluginRes.stdout),
    agentItems: parseLines(agentRes.stdout),
    activeRules: discoverActiveRules(cwd)
  };
}

const DEFAULT_MODELS = [
  { id: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)' },
  { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
  { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
  { id: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)' },
  { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini 4 Hydrogen (XHigh)' },
  { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
  { id: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' },
  { id: 'gemini-3.8-flash-medium', label: 'Gemini 3.8 Flash (Medium)' },
  { id: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Low)' },
  { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' },
  { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' }
];

function listModels(customAgyPath) {
  return new Promise((resolve) => {
    const bin = findAgyBinary(customAgyPath);
    execFile(
      bin,
      ['models'],
      {
        windowsHide: true,
        timeout: 15000,
        maxBuffer: 2 * 1024 * 1024,
        env: { ...process.env, BROWSER: 'none', NO_BROWSER: '1' }
      },
      (_err, stdout, stderr) => {
      const models = [];
      const text = `${stdout || ''}\n${stderr || ''}`;
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('Fetching ')) continue;
        const tabParts = trimmed.split('\t');
        if (tabParts.length >= 2) {
          models.push({ id: tabParts[0].trim(), label: tabParts[1].trim() });
        } else {
          const m = trimmed.match(/^([a-z0-9][a-z0-9._-]+)\s{2,}(.+)$/i);
          if (m) {
            models.push({ id: m[1].trim(), label: m[2].trim() });
          }
        }
      }
      if (models.length === 0) {
        resolve(DEFAULT_MODELS.map((m) => ({ ...m })));
        return;
      }
      resolve(models);
    });
  });
}

// Parse simple YAML frontmatter from SKILL.md
function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const yaml = match[1];
  const result = {};
  const lines = yaml.split(/\r?\n/);
  let currentKey = null;
  let multiline = false;

  for (const line of lines) {
    if (multiline && /^\s+/.test(line)) {
      result[currentKey] = `${result[currentKey] ? `${result[currentKey]} ` : ''}${line.trim()}`;
      continue;
    }
    multiline = false;
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].trim();
    let val = kv[2].trim();
    if (val === '>' || val === '>-' || val === '|' || val === '|-') {
      currentKey = key;
      result[key] = '';
      multiline = true;
      continue;
    }
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    result[key] = val;
    currentKey = key;
  }
  return result;
}

function getWorkspaceHierarchyDirs(cwd) {
  if (!cwd || !fs.existsSync(cwd)) return [];
  const dirs = [];
  const homeNorm = path.resolve(os.homedir()).toLowerCase();
  let cur = path.resolve(cwd);
  for (let depth = 0; depth < 8; depth++) {
    dirs.push(cur);
    if (fs.existsSync(path.join(cur, '.git'))) break;
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    if (parent.toLowerCase() === homeNorm) break;
    cur = parent;
  }
  return dirs;
}

const WORKSPACE_RULE_FILES = ['GEMINI.md', 'AGENTS.md'];
const WORKSPACE_RULE_DIRS = [
  ['.agents', 'rules'],
  ['.agent', 'rules']
];
const WORKSPACE_SKILL_DIRS = [
  ['.agents', 'skills'],
  ['.agent', 'skills'],
  ['.antigravity', 'skills']
];

function getWorkspaceRuleAndSkillPreviewRoots(cwd) {
  const roots = [];
  const hierarchy = getWorkspaceHierarchyDirs(cwd);
  for (let i = 1; i < hierarchy.length; i++) {
    const anc = hierarchy[i];
    for (const file of WORKSPACE_RULE_FILES) roots.push(path.join(anc, file));
    for (const segs of WORKSPACE_RULE_DIRS) roots.push(path.join(anc, ...segs));
    for (const segs of WORKSPACE_SKILL_DIRS) roots.push(path.join(anc, ...segs));
  }
  return roots;
}

function discoverActiveRules(cwd) {
  const rules = [];
  const seen = new Set();
  const pushRuleFile = (filePath, scope, label) => {
    try {
      if (!filePath || !fs.existsSync(filePath)) return;
      const resolved = path.resolve(filePath);
      const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
      if (seen.has(key)) return;
      const st = fs.statSync(resolved);
      if (!st.isFile()) return;
      seen.add(key);
      rules.push({
        name: path.basename(resolved),
        path: resolved,
        scope,
        label: label || path.basename(resolved),
        size: st.size || 0
      });
    } catch {}
  };

  const scanRulesDir = (dirPath, scope) => {
    try {
      if (!fs.existsSync(dirPath)) return;
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      for (const ent of entries) {
        if (ent.isFile() && /\.md$/i.test(ent.name)) {
          pushRuleFile(path.join(dirPath, ent.name), scope, ent.name);
        }
      }
    } catch {}
  };

  const hierarchy = getWorkspaceHierarchyDirs(cwd);
  for (let i = 0; i < hierarchy.length; i++) {
    const dir = hierarchy[i];
    const scope = i === 0 ? '项目规则' : '父级规则';
    for (const file of WORKSPACE_RULE_FILES) {
      pushRuleFile(path.join(dir, file), scope, file);
    }
    for (const segs of WORKSPACE_RULE_DIRS) {
      scanRulesDir(path.join(dir, ...segs), scope);
    }
  }

  const globalCfgDir = path.join(os.homedir(), '.gemini', 'config');
  for (const file of WORKSPACE_RULE_FILES) {
    pushRuleFile(path.join(globalCfgDir, file), '全局规则', `${file} (全局)`);
  }
  scanRulesDir(path.join(globalCfgDir, 'rules'), '全局规则');

  return rules;
}

function getEnabledPluginSkillRoots() {
  const cfgDir = path.join(os.homedir(), '.gemini', 'config');
  const pluginsDir = path.join(cfgDir, 'plugins');
  if (!fs.existsSync(pluginsDir)) return [];

  let pluginCfg = {};
  try {
    const cfgPath = path.join(cfgDir, 'config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (parsed && parsed.plugins && typeof parsed.plugins === 'object') {
        pluginCfg = parsed.plugins;
      }
    }
  } catch {}

  const roots = [];
  try {
    const entries = fs.readdirSync(pluginsDir, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const pName = ent.name;
      if (pluginCfg[pName] && pluginCfg[pName].enabled === false) continue;
      const skillsDir = path.join(pluginsDir, pName, 'skills');
      if (fs.existsSync(skillsDir)) {
        roots.push({ dir: skillsDir, category: `插件 Skill (${pName})`, pluginName: pName });
      }
    }
  } catch {}
  return roots;
}

function discoverSkills(cwd, userTemplates = []) {
  const builtinSlash = [
    { cmd: '/plan ', name: 'plan', desc: '先制定详细步骤方案，确认后再执行', category: 'CLI' },
    { cmd: '/boost ', name: 'boost', desc: '深度思考、多角度分析与严谨验证', category: 'CLI' },
    { cmd: '/goal ', name: 'goal', desc: '持续推进复杂目标直至完全完成', category: 'CLI' },
    { cmd: '/grill-me ', name: 'grill-me', desc: '通过交互问答帮你理清设计决策', category: 'CLI' },
    { cmd: '/compact', name: 'compact', desc: '压缩并总结当前对话上下文', category: 'CLI' },
    { cmd: '/learn ', name: 'learn', desc: '将本次经验或规则沉淀下来', category: 'CLI' },
    { cmd: '/schedule ', name: 'schedule', desc: '设置一次性定时提醒或周期任务', category: 'CLI' },
    { cmd: '/teamwork ', name: 'teamwork', desc: '多代理协同推进大型复杂任务', category: 'CLI' },
    { cmd: '/browser ', name: 'browser', desc: '使用浏览器搜索网页或交互测试', category: 'CLI' }
  ];

  const skillRoots = [];
  const hierarchy = getWorkspaceHierarchyDirs(cwd);
  for (const dir of hierarchy) {
    for (const segs of WORKSPACE_SKILL_DIRS) {
      skillRoots.push({ dir: path.join(dir, ...segs), category: '工作区 Skill' });
    }
  }
  skillRoots.push({ dir: path.join(os.homedir(), '.gemini', 'config', 'skills'), category: '全局 Skill' });
  for (const pr of getEnabledPluginSkillRoots()) {
    skillRoots.push(pr);
  }
  skillRoots.push({ dir: path.join(os.homedir(), '.agents', 'skills'), category: '全局 Skill' });
  skillRoots.push({ dir: path.join(os.homedir(), '.gemini', 'antigravity-cli', 'skills'), category: '全局 Skill' });

  const seen = new Set(builtinSlash.map((s) => s.name));
  const dynamicSkills = [];

  for (const root of skillRoots) {
    if (!fs.existsSync(root.dir)) continue;
    let entries;
    try {
      entries = fs.readdirSync(root.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const dirent of entries) {
      if (!dirent.isDirectory()) continue;
      const skillFile = path.join(root.dir, dirent.name, 'SKILL.md');
      if (!fs.existsSync(skillFile)) continue;
      try {
        const content = fs.readFileSync(skillFile, 'utf8').slice(0, 4096);
        const fm = parseFrontmatter(content);
        if (String(fm['disable-slash-command']).toLowerCase() === 'true') continue;
        const name = (fm.name || dirent.name).trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        const rawDesc = (fm.description || '').replace(/\s+/g, ' ').trim();
        const desc = rawDesc.length > 76 ? `${rawDesc.slice(0, 76)}…` : (rawDesc || '本地已安装的技能');
        dynamicSkills.push({
          cmd: `/${name} `,
          name,
          desc,
          category: root.category,
          pluginName: root.pluginName || '',
          skillPath: skillFile
        });
      } catch {}
    }
  }

  const templates = (Array.isArray(userTemplates) ? userTemplates : []).map((t) => ({
    cmd: t.prompt,
    name: t.name,
    desc: t.desc || t.prompt.slice(0, 60),
    category: '模板',
    templateId: t.id
  }));

  return [...builtinSlash, ...dynamicSkills, ...templates];
}

function unquoteGitPath(p) {
  let relPath = String(p || '').trim();
  if (relPath.startsWith('"') && relPath.endsWith('"')) {
    relPath = relPath.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  return relPath;
}

// Git working tree status & diff for the Right Workbench Inspector
async function getGitStatus(cwd) {
  if (!cwd || !fs.existsSync(cwd)) {
    return { isRepo: false, branch: '', files: [], truncated: false };
  }
  const topRes = await execText('git', ['rev-parse', '--show-toplevel'], { cwd, timeout: 4000 });
  if (!topRes.ok || !topRes.stdout.trim()) {
    return { isRepo: false, branch: '', files: [], truncated: false };
  }
  const repoRoot = topRes.stdout.trim();
  const [branchRes, statusRes] = await Promise.all([
    execText('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoRoot, timeout: 4000 }),
    execText('git', ['-c', 'core.quotePath=false', 'status', '--porcelain=v1', '-uall'], { cwd: repoRoot, timeout: 5000 })
  ]);

  const files = [];
  for (const line of statusRes.stdout.split(/\r?\n/)) {
    if (!line || line.length < 4) continue;
    const xy = line.slice(0, 2);
    let rawPathPart = line.slice(3);
    let oldRelPath = '';
    let relPath = unquoteGitPath(rawPathPart);
    if (rawPathPart.includes(' -> ')) {
      const parts = rawPathPart.split(' -> ');
      oldRelPath = unquoteGitPath(parts[0]);
      relPath = unquoteGitPath(parts[parts.length - 1]);
    }
    let status = 'M';
    if (xy.includes('?')) status = '?';
    else if (xy.includes('A')) status = 'A';
    else if (xy.includes('D')) status = 'D';
    else if (xy.includes('R')) status = 'R';
    const item = {
      status,
      xy: xy.trim() || status,
      relPath,
      fullPath: path.join(repoRoot, relPath)
    };
    if (oldRelPath && oldRelPath !== relPath) item.oldRelPath = oldRelPath;
    files.push(item);
  }

  return {
    isRepo: true,
    repoRoot,
    branch: branchRes.stdout.trim() || 'HEAD',
    totalFiles: files.length,
    truncated: files.length > 120,
    files: files.slice(0, 120)
  };
}

async function gitPull(cwd) {
  if (!cwd || !fs.existsSync(cwd)) return { ok: false, error: '工作区目录不存在' };
  const topRes = await execText('git', ['rev-parse', '--show-toplevel'], { cwd, timeout: 4000 });
  if (!topRes.ok || !topRes.stdout.trim()) return { ok: false, error: '当前目录不是 Git 仓库' };
  const repoRoot = topRes.stdout.trim();
  const res = await execText('git', ['pull', '--rebase', '--autostash'], { cwd: repoRoot, timeout: 30000 });
  const out = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  if (!res.ok) {
    return { ok: false, error: out || res.error || 'git pull 失败', stdout: res.stdout, stderr: res.stderr };
  }
  return { ok: true, message: out || '已是最新代码', stdout: res.stdout, stderr: res.stderr };
}

function normalizeRepoRelFiles(repoRoot, files) {
  const seen = new Set();
  const safeFiles = [];
  for (const rawFile of files.slice(0, 1000)) {
    const f = String(rawFile || '').trim();
    if (!f) continue;
    const absTarget = path.resolve(repoRoot, f);
    const relCheck = path.relative(repoRoot, absTarget);
    if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) continue;
    const norm = relCheck.replace(/\\/g, '/');
    if (seen.has(norm)) continue;
    seen.add(norm);
    safeFiles.push(norm);
  }
  return safeFiles;
}

async function gitCommitAll(cwd, message, files = null) {
  const msg = String(message || '').trim();
  if (!msg) return { ok: false, error: '提交说明不能为空' };
  if (!cwd || !fs.existsSync(cwd)) return { ok: false, error: '工作区目录不存在' };
  const topRes = await execText('git', ['rev-parse', '--show-toplevel'], { cwd, timeout: 4000 });
  if (!topRes.ok || !topRes.stdout.trim()) return { ok: false, error: '当前目录不是 Git 仓库' };
  const repoRoot = path.resolve(topRes.stdout.trim());

  const hasExplicitFiles = Array.isArray(files);
  let safeFiles = null;
  if (hasExplicitFiles) {
    if (files.length === 0) {
      return { ok: false, error: '请至少选择一个要提交的文件' };
    }
    safeFiles = normalizeRepoRelFiles(repoRoot, files);
    if (safeFiles.length === 0) {
      return { ok: false, error: '没有有效的文件路径可供暂存' };
    }
  }

  if (safeFiles) {
    // Only pass paths that still exist on disk OR still exist in the Git index to `git add`.
    // Paths already deleted from both worktree and index (e.g. `git rm` or old path of `git mv`)
    // would cause `git add` to fail with `did not match any files`, yet must remain in `safeFiles`
    // for `git diff --cached` and `git commit --`.
    const toStage = [];
    const missingOnDisk = [];
    for (const rel of safeFiles) {
      if (fs.existsSync(path.join(repoRoot, rel))) {
        toStage.push(rel);
      } else {
        missingOnDisk.push(rel);
      }
    }
    if (missingOnDisk.length > 0) {
      const idxRes = await execText(
        'git',
        ['-c', 'core.quotePath=false', 'ls-files', '-z', '--', ...missingOnDisk],
        { cwd: repoRoot, timeout: 5000 }
      );
      if (idxRes.ok && idxRes.stdout) {
        const stillInIndex = idxRes.stdout
          .split('\0')
          .map((s) => s.trim())
          .filter(Boolean);
        for (const rel of stillInIndex) {
          toStage.push(rel);
        }
      }
    }
    if (toStage.length > 0) {
      const addRes = await execText('git', ['add', '--', ...toStage], { cwd: repoRoot, timeout: 10000 });
      if (!addRes.ok) {
        return { ok: false, error: (addRes.stderr || addRes.error || 'git add 失败').trim() };
      }
    }
  } else {
    const addRes = await execText('git', ['add', '-A'], { cwd: repoRoot, timeout: 10000 });
    if (!addRes.ok) {
      return { ok: false, error: (addRes.stderr || addRes.error || 'git add 失败').trim() };
    }
  }

  const diffCheckArgs = safeFiles
    ? ['diff', '--cached', '--quiet', '--', ...safeFiles]
    : ['diff', '--cached', '--quiet'];
  const diffCheck = await execText('git', diffCheckArgs, { cwd: repoRoot, timeout: 5000 });
  if (diffCheck.ok) {
    return { ok: false, error: safeFiles ? '所选文件没有可提交的变更' : '当前工作区没有可提交的变更' };
  }
  const commitArgs = safeFiles ? ['commit', '-m', msg, '--', ...safeFiles] : ['commit', '-m', msg];
  const commitRes = await execText('git', commitArgs, { cwd: repoRoot, timeout: 15000 });
  const out = `${commitRes.stdout || ''}\n${commitRes.stderr || ''}`.trim();
  if (!commitRes.ok) {
    return { ok: false, error: out || commitRes.error || 'git commit 失败' };
  }
  const hashRes = await execText('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoRoot, timeout: 4000 });
  return {
    ok: true,
    hash: hashRes.ok ? hashRes.stdout.trim() : '',
    message: out || '提交成功'
  };
}

async function getGitDiffSummaryForFiles(cwd, files = null) {
  if (!cwd || !fs.existsSync(cwd)) return { ok: false, error: '工作区目录不存在' };
  const topRes = await execText('git', ['rev-parse', '--show-toplevel'], { cwd, timeout: 4000 });
  if (!topRes.ok || !topRes.stdout.trim()) return { ok: false, error: '当前目录不是 Git 仓库' };
  const repoRoot = path.resolve(topRes.stdout.trim());

  const hasExplicitFiles = Array.isArray(files);
  let safeFiles = null;
  if (hasExplicitFiles) {
    if (files.length === 0) {
      return { ok: false, error: '请至少选择一个要提交的文件' };
    }
    safeFiles = normalizeRepoRelFiles(repoRoot, files);
    if (safeFiles.length === 0) return { ok: false, error: '没有有效的文件路径' };
  }

  const statusArgs = ['-c', 'core.quotePath=false', 'status', '--porcelain=v1', '-uall'];
  const cachedArgs = ['-c', 'core.quotePath=false', 'diff', '--cached', '--no-color', '-U2'];
  const workArgs = ['-c', 'core.quotePath=false', 'diff', '--no-color', '-U2'];
  if (safeFiles) {
    statusArgs.push('--', ...safeFiles);
    cachedArgs.push('--', ...safeFiles);
    workArgs.push('--', ...safeFiles);
  }

  const [statusRes, cachedDiffRes, workDiffRes] = await Promise.all([
    execText('git', statusArgs, { cwd: repoRoot, timeout: 5000 }),
    execText('git', cachedArgs, { cwd: repoRoot, timeout: 6000 }),
    execText('git', workArgs, { cwd: repoRoot, timeout: 6000 })
  ]);

  const statusText = (statusRes.stdout || '').trim();
  const cachedDiff = (cachedDiffRes.stdout || '').trim();
  const workDiff = (workDiffRes.stdout || '').trim();
  const untrackedPreviews = [];
  for (const line of statusText.split(/\r?\n/)) {
    if (!line.startsWith('?? ')) continue;
    const rel = unquoteGitPath(line.slice(3));
    const abs = path.join(repoRoot, rel);
    try {
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        const snippet = fs.readFileSync(abs, 'utf8').slice(0, 1200);
        untrackedPreviews.push(`--- /dev/null\n+++ b/${rel}\n${snippet}`);
      }
    } catch {}
    if (untrackedPreviews.length >= 4) break;
  }

  if (!statusText && !cachedDiff && !workDiff) {
    return { ok: false, error: safeFiles ? '所选文件没有可提交的变更' : '当前工作区没有可提交的变更' };
  }

  const sections = [`文件状态:\n${statusText || (safeFiles ? safeFiles.join('\n') : '')}`];
  if (cachedDiff) sections.push(`已暂存 Diff:\n${cachedDiff.slice(0, 3800)}`);
  if (workDiff) sections.push(`工作区 Diff:\n${workDiff.slice(0, 3800)}`);
  if (untrackedPreviews.length > 0) sections.push(`新增未跟踪文件预览:\n${untrackedPreviews.join('\n\n').slice(0, 2400)}`);
  return {
    ok: true,
    repoRoot,
    files: safeFiles,
    summary: sections.join('\n\n').slice(0, 9000)
  };
}

const cancelledCommitMsgRuns = new Set();

function cancelGitCommitMessage(runner, runId) {
  const id = String(runId || '').trim();
  if (!id) return false;
  cancelledCommitMsgRuns.add(id);
  setTimeout(() => cancelledCommitMsgRuns.delete(id), 60000).unref?.();
  return Boolean(runner && typeof runner.stopRun === 'function' && runner.stopRun(id));
}

async function generateGitCommitMessage({ runner, storage, accountManager, cwd, files = null, model = '', runId = '' } = {}) {
  const effectiveRunId = String(runId || '').trim() || `gitmsg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  if (cancelledCommitMsgRuns.delete(effectiveRunId)) {
    return { ok: false, cancelled: true, error: '已取消 AI 生成提交说明' };
  }
  if (accountManager && typeof accountManager.isSwappingCredentials === 'function' && accountManager.isSwappingCredentials()) {
    return { ok: false, busy: true, error: '当前正在切换账号或刷新额度，请稍候几秒后再试' };
  }
  if (accountManager && typeof accountManager.ensureActiveAuthReady === 'function') {
    const authCheck = await accountManager.ensureActiveAuthReady().catch(() => ({ ok: true }));
    if (authCheck && !authCheck.ok && authCheck.authRequired) {
      return {
        ok: false,
        authRequired: true,
        error: authCheck.error || '当前账号已掉线或未登录，请先重新登录或切换账号'
      };
    }
  }
  const settings = storage && typeof storage.getSettings === 'function' ? storage.getSettings() : {};
  const targetCwd = cwd || settings.cwd;
  const diffInfo = await getGitDiffSummaryForFiles(targetCwd, files);
  if (cancelledCommitMsgRuns.delete(effectiveRunId)) {
    return { ok: false, cancelled: true, error: '已取消 AI 生成提交说明' };
  }
  if (!diffInfo.ok) return diffInfo;

  const scopeHint = Array.isArray(files)
    ? '请仅根据以下本次勾选文件的 Git 变更摘要'
    : '请仅根据以下当前工作区的 Git 变更摘要';
  const prompt = [
    `${scopeHint}，生成一条简洁规范的中文或 Conventional Commits 风格提交说明（如 feat: ... / fix: ...）。`,
    '严格要求：',
    '1. 禁止调用任何工具、禁止执行任何命令；',
    '2. 只输出最终那一行提交说明，不要代码块、不要引号、不要前后解释。',
    '',
    diffInfo.summary
  ].join('\n');

  let finalText = '';
  let streamedText = '';
  let tempCliId = '';
  let errText = '';
  let hasResultError = false;

  return await new Promise((resolve) => {
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (tempCliId && storage && typeof storage.deleteConversation === 'function') {
        try {
          storage.deleteConversation(tempCliId);
        } catch {}
      }
      resolve(res);
    };
    const timer = setTimeout(() => {
      try {
        runner?.stopRun?.(effectiveRunId);
      } catch {}
      finish({ ok: false, error: 'AI 生成提交说明超时，请稍后重试或手动填写' });
    }, 45000);

    runner.runTurn(
      {
        runId: effectiveRunId,
        prompt,
        conversationId: null,
        model: model || settings.model || '',
        cwd: diffInfo.repoRoot || targetCwd,
        mode: 'plan',
        effort: '',
        skipPermissions: false,
        sandbox: false,
        addDirs: [],
        customAgyPath: settings.customAgyPath
      },
      {
        onEvent: (evt) => {
          if (evt?.conversation_id) tempCliId = evt.conversation_id;
          if (evt?.event === 'step_update' && evt.step_update) {
            const su = evt.step_update;
            if (su.step_type === 'agent_response' && typeof su.text_delta === 'string') {
              streamedText += su.text_delta;
            } else if (su.step_type === 'text' && typeof su.text === 'string') {
              streamedText = su.text;
            }
          } else if (evt?.event === 'result' && evt.result) {
            if (evt.result.conversation_id) tempCliId = evt.result.conversation_id;
            if (evt.result.status === 'ERROR') {
              hasResultError = true;
              if (evt.result.error) errText = String(evt.result.error);
            } else if (typeof evt.result.response === 'string' && evt.result.response.trim()) {
              finalText = evt.result.response;
            }
          }
        },
        onRawOutput: () => {},
        onStderr: (t) => {
          if (!errText && t) errText = String(t).trim().slice(0, 200);
        },
        onDone: (r) => {
          if (r?.cancelled) {
            finish({ ok: false, cancelled: true, error: '已取消 AI 生成提交说明' });
            return;
          }
          if (hasResultError || r?.ok === false) {
            finish({ ok: false, error: errText || r?.error || r?.stderr || 'AI 生成提交说明失败' });
            return;
          }
          const raw = (finalText || streamedText || '').trim();
          const cleaned = raw
            .replace(/^```[^\n]*\n?/, '')
            .replace(/\n?```$/, '')
            .split(/\r?\n/)
            .map((l) => l.trim().replace(/^[-*•]\s+/, '').replace(/^["'`]+|["'`]+$/g, '').trim())
            .find((l) => l.length > 0) || '';
          if (!cleaned) {
            finish({ ok: false, error: errText || r?.stderr || 'AI 未返回有效的提交说明' });
            return;
          }
          finish({ ok: true, message: cleaned.slice(0, 120) });
        }
      }
    );
  });
}

async function gitDiscardFile(cwd, relPath) {
  const cleanRel = String(relPath || '').trim();
  if (!cleanRel) return { ok: false, error: '缺少文件路径' };
  if (!cwd || !fs.existsSync(cwd)) return { ok: false, error: '工作区目录不存在' };
  const topRes = await execText('git', ['rev-parse', '--show-toplevel'], { cwd, timeout: 4000 });
  if (!topRes.ok || !topRes.stdout.trim()) return { ok: false, error: '当前目录不是 Git 仓库' };
  const repoRoot = path.resolve(topRes.stdout.trim());
  const absTarget = path.resolve(repoRoot, cleanRel);
  const relCheck = path.relative(repoRoot, absTarget);
  if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    return { ok: false, error: '文件路径越界，已拒绝还原操作' };
  }

  const stRes = await execText('git', ['-c', 'core.quotePath=false', 'status', '--porcelain=v1', '--', cleanRel], { cwd: repoRoot, timeout: 5000 });
  const statusLine = (stRes.stdout || '').split(/\r?\n/).find((l) => l.trim()) || '';
  if (statusLine.startsWith('??')) {
    try {
      if (fs.existsSync(absTarget)) fs.rmSync(absTarget, { recursive: true, force: true });
      return { ok: true, message: `已删除未跟踪文件 ${cleanRel}` };
    } catch (err) {
      return { ok: false, error: `删除文件失败：${err.message}` };
    }
  }

  let res = await execText('git', ['restore', '--staged', '--worktree', '--', cleanRel], { cwd: repoRoot, timeout: 8000 });
  if (!res.ok) {
    await execText('git', ['reset', 'HEAD', '--', cleanRel], { cwd: repoRoot, timeout: 5000 });
    res = await execText('git', ['checkout', '--', cleanRel], { cwd: repoRoot, timeout: 8000 });
  }
  if (!res.ok) {
    return { ok: false, error: (res.stderr || res.error || '还原文件失败').trim() };
  }
  return { ok: true, message: `已还原 ${cleanRel}` };
}

async function getGitDiff(cwd, targetFile) {
  if (!cwd || !fs.existsSync(cwd)) return { ok: false, diff: '' };
  const topRes = await execText('git', ['rev-parse', '--show-toplevel'], { cwd, timeout: 4000 });
  const baseDir = topRes.ok && topRes.stdout.trim() ? path.resolve(topRes.stdout.trim()) : path.resolve(cwd);
  const unstagedArgs = ['-c', 'core.quotePath=false', 'diff', '--no-color', '-U3'];
  const stagedArgs = ['-c', 'core.quotePath=false', 'diff', '--cached', '--no-color', '-U3'];
  if (targetFile) {
    unstagedArgs.push('--', targetFile);
    stagedArgs.push('--', targetFile);
  }
  const [unstagedRes, stagedRes] = await Promise.all([
    execText('git', unstagedArgs, { cwd: baseDir, timeout: 6000 }),
    execText('git', stagedArgs, { cwd: baseDir, timeout: 6000 })
  ]);
  const unstagedDiff = unstagedRes.ok ? unstagedRes.stdout : '';
  const stagedDiff = stagedRes.ok ? stagedRes.stdout : '';
  const hasUnstaged = Boolean(unstagedDiff.trim());
  const hasStaged = Boolean(stagedDiff.trim());

  // When a file has BOTH staged and unstaged changes, show combined diff against HEAD so preview matches what commit will include
  if (hasUnstaged && hasStaged) {
    const headArgs = ['-c', 'core.quotePath=false', 'diff', 'HEAD', '--no-color', '-U3'];
    if (targetFile) headArgs.push('--', targetFile);
    const headRes = await execText('git', headArgs, { cwd: baseDir, timeout: 6000 });
    if (headRes.ok && headRes.stdout.trim()) {
      return { ok: true, diff: headRes.stdout.slice(0, 60000), mode: 'staged+unstaged' };
    }
    // Unborn HEAD fallback: include both staged and unstaged diffs so neither part is hidden
    const combined = `${stagedDiff.trimEnd()}\n${unstagedDiff.trimStart()}`;
    return { ok: true, diff: combined.slice(0, 60000), mode: 'staged+unstaged' };
  }
  if (hasUnstaged) {
    return { ok: true, diff: unstagedDiff.slice(0, 60000), mode: 'unstaged' };
  }
  if (hasStaged) {
    return { ok: true, diff: stagedDiff.slice(0, 60000), mode: 'staged' };
  }
  // Only return full-file + preview if Git explicitly reports this target as untracked (??)
  if (targetFile) {
    const stRes = await execText(
      'git',
      ['-c', 'core.quotePath=false', 'status', '--porcelain=v1', '-uall', '--', targetFile],
      { cwd: baseDir, timeout: 5000 }
    );
    const isUntracked = Boolean(
      stRes.ok &&
      stRes.stdout
        .split(/\r?\n/)
        .some((l) => l.startsWith('?? '))
    );
    if (isUntracked) {
      const abs = path.isAbsolute(targetFile) ? targetFile : path.join(baseDir, targetFile);
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        try {
          const raw = fs.readFileSync(abs, 'utf8').slice(0, 30000);
          const lines = raw.split(/\r?\n/).slice(0, 220).map((l) => `+${l}`).join('\n');
          return { ok: true, diff: `--- /dev/null\n+++ b/${path.basename(abs)}\n@@ -0,0 +1 @@\n${lines}`, mode: 'untracked' };
        } catch {}
      }
    }
  }
  return { ok: true, diff: '', mode: 'clean' };
}

// Scan generated Artifacts in ~/.gemini/antigravity-cli/brain/<conversationId>/
function listConversationArtifacts(conversationId) {
  if (!conversationId || !/^[0-9a-f-]{20,}$/i.test(conversationId)) return [];
  const convDir = path.join(getBrainDir(), conversationId);
  if (!fs.existsSync(convDir)) return [];

  const artifacts = [];
  const walk = (dir, depth = 0) => {
    if (depth > 3) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of entries) {
      if (d.name === '.system_generated' || d.name === 'scratch') continue;
      const fullPath = path.join(dir, d.name);
      if (d.isDirectory()) {
        walk(fullPath, depth + 1);
      } else {
        try {
          const stat = fs.statSync(fullPath);
          const ext = path.extname(d.name).toLowerCase();
          artifacts.push({
            name: d.name,
            relPath: path.relative(convDir, fullPath).replace(/\\/g, '/'),
            fullPath,
            ext,
            isMarkdown: ext === '.md' || ext === '.markdown',
            isImage: /\.(png|jpe?g|gif|webp|svg)$/i.test(ext),
            isVideo: /\.(mp4|webm|mov|m4v|mkv|avi|ogv|flv|wmv|3gp|mpe?g)$/i.test(ext),
            size: stat.size,
            updatedAt: stat.mtimeMs
          });
        } catch {}
      }
    }
  };
  walk(convDir);
  artifacts.sort((a, b) => b.updatedAt - a.updatedAt);
  return artifacts;
}

function isSubPath(targetReal, rootReal) {
  if (!targetReal || !rootReal) return false;
  const t = process.platform === 'win32' ? targetReal.toLowerCase() : targetReal;
  const r = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal;
  const rel = path.relative(r, t);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveRealPathOrAncestor(targetPath) {
  const abs = path.resolve(String(targetPath || '').trim());
  try {
    return { realPath: fs.realpathSync(abs), exists: true };
  } catch {
    // Walk up to nearest existing ancestor to catch symlink/outside-root probes even when leaf does not exist
    const tail = [];
    let cur = abs;
    while (true) {
      const parent = path.dirname(cur);
      if (fs.existsSync(cur)) {
        try {
          const baseReal = fs.realpathSync(cur);
          return {
            realPath: tail.length > 0 ? path.join(baseReal, ...tail.reverse()) : baseReal,
            exists: false
          };
        } catch {
          return { realPath: abs, exists: false };
        }
      }
      if (!parent || parent === cur) {
        return { realPath: abs, exists: false };
      }
      tail.push(path.basename(cur));
      cur = parent;
    }
  }
}

function resolveExistingRealRoots(dirs) {
  const roots = [];
  const seen = new Set();
  for (const d of dirs || []) {
    if (!d || typeof d !== 'string' || !d.trim()) continue;
    try {
      const abs = path.resolve(d.trim());
      if (!fs.existsSync(abs)) continue;
      const real = fs.realpathSync(abs);
      const key = process.platform === 'win32' ? real.toLowerCase() : real;
      if (!seen.has(key)) {
        seen.add(key);
        roots.push(real);
      }
    } catch {}
  }
  return roots;
}

function getDefaultDenyRoots() {
  const home = os.homedir();
  const desktopDir = path.join(home, '.antigravity-desktop');
  return [
    path.join(desktopDir, 'state.json'),
    path.join(desktopDir, 'conversations'),
    path.join(home, '.ssh'),
    path.join(home, '.gnupg'),
    path.join(home, '.aws'),
    path.join(home, '.kube')
  ];
}

function validatePreviewPath(filePath, opts = {}) {
  if (!filePath || typeof filePath !== 'string' || !filePath.trim()) {
    return { ok: false, status: 400, forbidden: false, error: '缺少文件路径' };
  }
  const hasExplicitRoots = Array.isArray(opts.allowedRoots);
  const rawAllowed = hasExplicitRoots
    ? opts.allowedRoots
    : [
        getBrainDir(),
        path.join(os.homedir(), '.antigravity-desktop', 'pasted-images'),
        path.join(os.homedir(), '.antigravity-desktop', 'uploaded-files')
      ];
  const allowedRealRoots = resolveExistingRealRoots(rawAllowed);
  const { realPath, exists } = resolveRealPathOrAncestor(filePath);

  const rawDenies = Array.isArray(opts.denyRoots) ? opts.denyRoots : getDefaultDenyRoots();
  const denyRealRoots = resolveExistingRealRoots(rawDenies);
  for (const denyRoot of denyRealRoots) {
    if (isSubPath(realPath, denyRoot)) {
      // Only allow if an allowed root is equal to or deeper inside this denyRoot
      const overriddenBySpecificAllowed = allowedRealRoots.some((ar) => isSubPath(ar, denyRoot) && isSubPath(realPath, ar));
      if (!overriddenBySpecificAllowed) {
        return { ok: false, status: 403, forbidden: true, error: '禁止访问敏感系统或配置路径' };
      }
    }
  }

  const allowed = allowedRealRoots.some((rootReal) => isSubPath(realPath, rootReal));
  if (!allowed) {
    return { ok: false, status: 403, forbidden: true, error: '禁止访问工作区以外的文件' };
  }
  if (!exists) {
    return { ok: false, status: 404, forbidden: false, error: '文件不存在' };
  }
  return { ok: true, realPath };
}

function readFilePreview(filePath, maxBytesOrOpts = 64000, extraOpts = {}) {
  let maxBytes = 64000;
  let opts = extraOpts || {};
  if (maxBytesOrOpts && typeof maxBytesOrOpts === 'object') {
    opts = maxBytesOrOpts;
    maxBytes = Number(opts.maxBytes) || 64000;
  } else if (typeof maxBytesOrOpts === 'number' && maxBytesOrOpts > 0) {
    maxBytes = maxBytesOrOpts;
  }

  const check = validatePreviewPath(filePath, opts);
  if (!check.ok) {
    return { ok: false, status: check.status, forbidden: Boolean(check.forbidden), error: check.error };
  }
  const safePath = check.realPath;
  try {
    const stat = fs.statSync(safePath);
    if (!stat.isFile()) return { ok: false, status: 400, error: '目标不是文件' };
    const ext = path.extname(safePath).toLowerCase();
    const isImage = /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(ext);
    if (isImage) {
      return {
        ok: true,
        isImage: true,
        isVideo: false,
        filePath: safePath,
        name: path.basename(safePath),
        size: stat.size,
        previewUrl: `file:///${safePath.replace(/\\/g, '/')}`
      };
    }
    const isVideo = /\.(mp4|webm|mov|m4v|mkv|avi|ogv|flv|wmv|3gp|mpe?g)$/i.test(ext);
    if (isVideo) {
      return {
        ok: true,
        isImage: false,
        isVideo: true,
        filePath: safePath,
        name: path.basename(safePath),
        ext,
        size: stat.size,
        previewUrl: `file:///${safePath.replace(/\\/g, '/')}`
      };
    }
    const fd = fs.openSync(safePath, 'r');
    let buf;
    try {
      const len = Math.min(stat.size, maxBytes);
      buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, 0);
    } finally {
      fs.closeSync(fd);
    }
    return {
      ok: true,
      isImage: false,
      isMarkdown: ext === '.md' || ext === '.markdown',
      filePath: safePath,
      name: path.basename(safePath),
      ext,
      size: stat.size,
      truncated: stat.size > maxBytes,
      content: buf.toString('utf8')
    };
  } catch (err) {
    return { ok: false, status: 500, error: err.message };
  }
}

function runQuickShell({ command, cwd, timeoutMs } = {}) {
  const cmd = String(command || '').trim();
  if (!cmd) {
    return Promise.resolve({ ok: false, badInput: true, error: '请输入要执行的命令' });
  }
  const targetCwd = cwd && fs.existsSync(cwd) ? path.resolve(cwd) : os.homedir();
  const clampedTimeout = Math.max(2000, Math.min(30000, Number(timeoutMs) || 25000));
  const t0 = Date.now();
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const shellExe = isWin ? 'powershell.exe' : '/bin/sh';
    const shellArgs = isWin
      ? ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${cmd}`]
      : ['-c', cmd];
    const child = spawn(shellExe, shellArgs, {
      cwd: targetCwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const maxBytes = 256 * 1024;
    let stdout = '';
    let stderr = '';
    let truncated = false;
    let timedOut = false;
    let settled = false;
    const finish = (exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: true,
        exitCode: typeof exitCode === 'number' ? exitCode : -1,
        timedOut,
        truncated,
        stdout,
        stderr,
        cwd: targetCwd,
        durationMs: Date.now() - t0
      });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (isWin && child.pid) {
          const tk = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
          tk.on('error', () => {});
        } else {
          child.kill('SIGKILL');
        }
      } catch {}
      finish(-1);
    }, clampedTimeout);
    child.stdout.on('data', (chunk) => {
      if (stdout.length < maxBytes) stdout += chunk.toString('utf8');
      else truncated = true;
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < maxBytes) stderr += chunk.toString('utf8');
      else truncated = true;
    });
    child.on('error', (err) => {
      stderr += `\n${err.message}`;
      finish(-1);
    });
    child.on('close', (code) => finish(code));
  });
}

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'release',
  'target', '.next', '.nuxt', '__pycache__', '.venv', 'venv', 'bin', 'obj',
  'Library', 'Temp', 'Logs', '.idea', '.vscode', 'coverage'
]);

function searchWorkspaceFiles(cwd, query = '', limit = 30) {
  if (!cwd || !fs.existsSync(cwd)) return [];
  const q = String(query || '').trim().toLowerCase();
  const results = [];
  const maxScanned = 2500;
  let scanned = 0;

  const queue = [{ dir: cwd, depth: 0 }];
  while (queue.length > 0 && scanned < maxScanned) {
    const { dir, depth } = queue.shift();
    if (depth > 6) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const dirent of entries) {
      if (scanned >= maxScanned) break;
      const name = dirent.name;
      if (dirent.isDirectory()) {
        if (SKIP_DIRS.has(name) || (name.startsWith('.') && name !== '.agents' && name !== '.github')) continue;
        const fullPath = path.join(dir, name);
        const relPath = path.relative(cwd, fullPath).replace(/\\/g, '/');
        if (!q || relPath.toLowerCase().includes(q)) {
          results.push({ name, relPath, fullPath, isDir: true, score: scoreMatch(name, relPath, q) });
        }
        queue.push({ dir: fullPath, depth: depth + 1 });
      } else {
        scanned++;
        const fullPath = path.join(dir, name);
        const relPath = path.relative(cwd, fullPath).replace(/\\/g, '/');
        if (!q || relPath.toLowerCase().includes(q)) {
          results.push({ name, relPath, fullPath, isDir: false, score: scoreMatch(name, relPath, q) });
        }
      }
    }
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.isDir !== b.isDir) return a.isDir ? 1 : -1;
    return a.relPath.length - b.relPath.length;
  });

  return results.slice(0, limit).map(({ name, relPath, fullPath, isDir }) => ({
    name,
    relPath,
    fullPath,
    isDir
  }));
}

function listWorkspaceDirectory(cwd, relDir = '', limit = 200) {
  if (!cwd || !fs.existsSync(cwd)) {
    return { ok: false, error: '工作区目录不存在' };
  }
  const rootDir = path.resolve(cwd);
  const cleanRel = String(relDir || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const targetDir = cleanRel ? path.resolve(rootDir, cleanRel) : rootDir;
  const relCheck = path.relative(rootDir, targetDir);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    return { ok: false, error: '禁止访问工作区以外的目录' };
  }
  if (!fs.existsSync(targetDir)) {
    return { ok: false, error: '目标目录不存在' };
  }
  let stat;
  try {
    stat = fs.statSync(targetDir);
  } catch (err) {
    return { ok: false, error: err.message };
  }
  if (!stat.isDirectory()) {
    return { ok: false, error: '目标路径不是目录' };
  }

  let dirents;
  try {
    dirents = fs.readdirSync(targetDir, { withFileTypes: true });
  } catch (err) {
    return { ok: false, error: `读取目录失败：${err.message}` };
  }

  const TREE_SKIP = new Set(['node_modules', '.git', '__pycache__', '.next', '.nuxt', '.venv', 'venv']);
  const entries = [];
  for (const d of dirents) {
    const name = d.name;
    if (d.isDirectory() && TREE_SKIP.has(name)) continue;
    const fullPath = path.join(targetDir, name);
    const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
    const isDir = d.isDirectory();
    let size = 0;
    if (!isDir) {
      try {
        size = fs.statSync(fullPath).size;
      } catch {}
    }
    const ext = isDir ? '' : path.extname(name).toLowerCase();
    const isImage = !isDir && /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(ext);
    entries.push({ name, relPath, fullPath, isDir, size, ext, isImage });
  }

  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });

  const normalizedRel = path.relative(rootDir, targetDir).replace(/\\/g, '/');
  const parentRelDir = normalizedRel
    ? (normalizedRel.includes('/') ? normalizedRel.slice(0, normalizedRel.lastIndexOf('/')) : '')
    : null;

  return {
    ok: true,
    cwd: rootDir,
    relDir: normalizedRel,
    parentRelDir,
    truncated: entries.length > limit,
    entries: entries.slice(0, limit)
  };
}

function extractMessageSearchText(m) {
  if (!m || typeof m !== 'object') return '';
  const parts = [];
  if (typeof m.displayText === 'string' && m.displayText) parts.push(m.displayText);
  else if (typeof m.text === 'string' && m.text) parts.push(m.text);
  if (Array.isArray(m.blocks)) {
    for (const b of m.blocks) {
      if (b && b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
    }
  }
  return parts.join('\n');
}

function buildSearchSnippet(text, qLower, radius = 44) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  const idx = flat.toLowerCase().indexOf(qLower);
  if (idx < 0) return flat.slice(0, radius * 2);
  const start = Math.max(0, idx - radius);
  const end = Math.min(flat.length, idx + qLower.length + radius);
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`;
}

const searchTextIndexCache = new Map();
const MAX_SEARCH_INDEX_ENTRIES = 160;

function invalidateSearchIndex(id) {
  if (!id) {
    searchTextIndexCache.clear();
    return;
  }
  searchTextIndexCache.delete(id);
}

function getSearchIndexSig(meta, getStatFn = null) {
  const base = `${meta?.updatedAt || 0}:${meta?.messageCount || 0}`;
  if (typeof getStatFn === 'function') {
    try {
      const st = getStatFn(meta.id, meta);
      if (st) return `${base}|${st.mtimeMs || 0}:${st.size || 0}`;
    } catch {}
  }
  return base;
}

function buildSearchIndexEntry(full, sig) {
  const msgs = Array.isArray(full?.messages) ? full.messages : [];
  const entries = [];
  for (let i = 0; i < msgs.length; i++) {
    const txt = extractMessageSearchText(msgs[i]);
    if (!txt) continue;
    entries.push({
      msgIdx: i,
      role: msgs[i].role || 'assistant',
      text: txt,
      lower: txt.toLowerCase()
    });
  }
  return { sig, entries };
}

function setSearchIndexCache(id, entry) {
  if (searchTextIndexCache.has(id)) searchTextIndexCache.delete(id);
  searchTextIndexCache.set(id, entry);
  while (searchTextIndexCache.size > MAX_SEARCH_INDEX_ENTRIES) {
    const oldest = searchTextIndexCache.keys().next().value;
    searchTextIndexCache.delete(oldest);
  }
}

function matchConversationFromIndex(meta, indexEntry, qLower) {
  const title = String(meta.title || '新对话');
  const titleMatch = title.toLowerCase().includes(qLower);
  let msgMatch = null;
  let matchCount = titleMatch ? 1 : 0;

  const entries = Array.isArray(indexEntry?.entries) ? indexEntry.entries : [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const item = entries[i];
    if (item.lower.includes(qLower)) {
      matchCount++;
      if (!msgMatch) {
        msgMatch = {
          msgIdx: item.msgIdx,
          msgRole: item.role,
          snippet: buildSearchSnippet(item.text, qLower)
        };
      }
    }
  }

  if (!titleMatch && !msgMatch) return null;
  return {
    convId: meta.id,
    title,
    cwd: meta.cwd || '',
    pinned: Boolean(meta.pinned),
    updatedAt: meta.updatedAt || 0,
    matchIn: titleMatch && msgMatch ? 'both' : titleMatch ? 'title' : 'content',
    matchCount,
    msgIdx: msgMatch ? msgMatch.msgIdx : -1,
    msgRole: msgMatch ? msgMatch.msgRole : '',
    snippet: msgMatch ? msgMatch.snippet : ''
  };
}

function sortAndSliceSearchHits(hits, limit) {
  hits.sort((a, b) => {
    const score = (x) => (x.matchIn === 'both' ? 3 : x.matchIn === 'title' ? 2 : 1);
    if (score(b) !== score(a)) return score(b) - score(a);
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
  return hits.slice(0, limit);
}

function searchConversationsFullText(convList, getConvFullFn, query, limit = 30, getStatFn = null) {
  const q = String(query || '').trim();
  if (!q) return [];
  const qLower = q.toLowerCase();
  const list = Array.isArray(convList) ? convList.slice(0, 120) : [];
  const hits = [];

  for (const meta of list) {
    if (!meta || !meta.id) continue;
    const sig = getSearchIndexSig(meta, getStatFn);
    let idxEntry = searchTextIndexCache.get(meta.id);
    if (!idxEntry || idxEntry.sig !== sig) {
      try {
        const full = getConvFullFn(meta.id);
        idxEntry = buildSearchIndexEntry(full, sig);
        setSearchIndexCache(meta.id, idxEntry);
      } catch {
        idxEntry = { sig, entries: [] };
      }
    } else {
      setSearchIndexCache(meta.id, idxEntry);
    }

    const hit = matchConversationFromIndex(meta, idxEntry, qLower);
    if (hit) hits.push(hit);
  }

  return sortAndSliceSearchHits(hits, limit);
}

async function searchConversationsFullTextAsync(convList, getConvFullAsyncFn, query, limit = 30, getStatFn = null) {
  const q = String(query || '').trim();
  if (!q) return [];
  const qLower = q.toLowerCase();
  const list = Array.isArray(convList) ? convList.slice(0, 120) : [];
  const hits = [];
  let coldLoads = 0;

  for (const meta of list) {
    if (!meta || !meta.id) continue;
    const sig = getSearchIndexSig(meta, getStatFn);
    let idxEntry = searchTextIndexCache.get(meta.id);
    if (!idxEntry || idxEntry.sig !== sig) {
      // Yield to event loop between cold disk reads so Electron main process & mobile bridge stay responsive
      if (coldLoads > 0) {
        await new Promise((r) => setImmediate(r));
      }
      coldLoads++;
      try {
        const full = await getConvFullAsyncFn(meta.id);
        idxEntry = buildSearchIndexEntry(full, sig);
        setSearchIndexCache(meta.id, idxEntry);
      } catch {
        idxEntry = { sig, entries: [] };
      }
    } else {
      setSearchIndexCache(meta.id, idxEntry);
    }

    const hit = matchConversationFromIndex(meta, idxEntry, qLower);
    if (hit) hits.push(hit);
  }

  return sortAndSliceSearchHits(hits, limit);
}

function scoreMatch(name, relPath, q) {
  if (!q) return 1;
  const ln = name.toLowerCase();
  const lr = relPath.toLowerCase();
  if (ln === q) return 100;
  if (ln.startsWith(q)) return 80;
  if (ln.includes(q)) return 60;
  if (lr.startsWith(q)) return 40;
  if (lr.includes(q)) return 20;
  return 0;
}

function extractUserPromptText(rawContent) {
  if (!rawContent || typeof rawContent !== 'string') return '';
  const match = rawContent.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  if (match) return match[1].trim();
  return rawContent.trim();
}

function unwrapToolArgs(args) {
  if (!args || typeof args !== 'object') return args || null;
  const out = {};
  for (const [k, v] of Object.entries(args)) {
    if (typeof v === 'string') {
      try {
        out[k] = JSON.parse(v);
      } catch {
        out[k] = v;
      }
    } else {
      out[k] = v;
    }
  }
  return out;
}

function addUsage(target, entry) {
  const inp = entry.input_tokens || 0;
  const out = entry.output_tokens || 0;
  const cache = entry.cache_read_tokens || 0;
  const think = entry.thinking_tokens || 0;
  if (!inp && !out && !cache && !think) return target;
  const base = target || { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, thinking_tokens: 0 };
  base.input_tokens += inp;
  base.output_tokens += out;
  base.cache_read_tokens += cache;
  base.thinking_tokens += think;
  return base;
}

function inferCwdFromTextOrTools(firstUserRaw, toolPaths) {
  // 1. Check standard CLI working directory metadata if present in transcript
  if (firstUserRaw) {
    const m = firstUserRaw.match(/Command Working Directory:\s*([^\r\n]+)/i);
    if (m && m[1]) {
      const dir = m[1].trim();
      if (fs.existsSync(dir)) return dir;
    }
  }
  // 2. Fallback: find most frequent existing workspace folder among absolute tool paths (skipping ~/.gemini)
  if (Array.isArray(toolPaths) && toolPaths.length > 0) {
    const counts = new Map();
    for (const raw of toolPaths) {
      if (!raw || typeof raw !== 'string') continue;
      if (/\.gemini[\\/]/i.test(raw) || /\.antigravity-desktop[\\/]/i.test(raw)) continue;
      const parts = raw.replace(/\//g, '\\').split('\\').filter(Boolean);
      if (parts.length < 2) continue;
      // Use top-level project dir (e.g., D:\Projects\app or C:\Users\X\repo)
      const rootDir = /^[a-zA-Z]:$/.test(parts[0])
        ? parts[1].toLowerCase() === 'users' && parts.length >= 4
          ? parts.slice(0, 4).join('\\')
          : parts.slice(0, 2).join('\\')
        : `/${parts.slice(0, 2).join('/')}`;
      if (fs.existsSync(rootDir)) {
        counts.set(rootDir, (counts.get(rootDir) || 0) + 1);
      }
    }
    let bestDir = '';
    let bestCount = 0;
    for (const [d, c] of counts.entries()) {
      if (c > bestCount) {
        bestCount = c;
        bestDir = d;
      }
    }
    if (bestDir) return bestDir;
  }
  return '';
}

function readTranscriptFile(transcriptPath, opts = {}) {
  const includeAllUserInputs = Boolean(opts && opts.includeAllUserInputs);
  const messages = [];
  let model = '';
  let createdAt = null;
  let updatedAt = null;
  let firstUserRaw = '';
  const toolPaths = [];

  if (!fs.existsSync(transcriptPath)) {
    return { messages, model, cwd: '', createdAt, updatedAt, mtimeMs: 0 };
  }

  let content = '';
  let mtimeMs = 0;
  try {
    mtimeMs = fs.statSync(transcriptPath).mtimeMs;
    content = fs.readFileSync(transcriptPath, 'utf8');
  } catch {
    return { messages, model, cwd: '', createdAt, updatedAt, mtimeMs: 0 };
  }

  const lines = content.split(/\r?\n/);
  let currentAssistant = null;
  const pendingToolsQueue = [];

  const ensureAssistant = (entry) => {
    if (!currentAssistant) {
      currentAssistant = {
        id: `step-${entry.step_index ?? messages.length}`,
        role: 'assistant',
        text: '',
        tools: [],
        blocks: [],
        model: entry.model || model || '',
        timestamp: entry.created_at ? Date.parse(entry.created_at) || Date.now() : Date.now(),
        usage: null
      };
      messages.push(currentAssistant);
    }
    return currentAssistant;
  };

  for (const line of lines) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    if (entry.created_at) {
      if (!createdAt) createdAt = entry.created_at;
      updatedAt = entry.created_at;
    }
    if (entry.model) model = entry.model;

    if (entry.type === 'USER_INPUT' && (entry.source === 'USER_EXPLICIT' || includeAllUserInputs)) {
      currentAssistant = null;
      pendingToolsQueue.length = 0;
      if (!firstUserRaw && typeof entry.content === 'string') {
        firstUserRaw = entry.content;
      }
      const text = extractUserPromptText(entry.content);
      if (text) {
        messages.push({
          id: `step-${entry.step_index ?? messages.length}`,
          role: 'user',
          text,
          timestamp: entry.created_at ? Date.parse(entry.created_at) || Date.now() : Date.now()
        });
      }
    } else if (entry.type === 'CHECKPOINT') {
      const assistant = ensureAssistant(entry);
      assistant.blocks.push({
        type: 'checkpoint',
        stepIndex: entry.step_index,
        text: '上下文已压缩并生成摘要检查点'
      });
      // After compaction, context resets to compacted summary + system base
      assistant.contextTokens = Math.max(8000, (entry.output_tokens || 0) + 9000);
      assistant.contextCompacted = true;
    } else if (entry.type === 'PLANNER_RESPONSE' || entry.type === 'AGENT_RESPONSE') {
      const assistant = ensureAssistant(entry);
      if (entry.model) assistant.model = entry.model;
      assistant.usage = addUsage(assistant.usage, entry);
      const stepCtx = (entry.input_tokens || 0) + (entry.cache_read_tokens || 0) + (entry.output_tokens || 0);
      if (stepCtx > 0) {
        assistant.contextTokens = stepCtx;
        assistant.contextCompacted = false;
      }

      if (typeof entry.thinking === 'string' && entry.thinking.trim()) {
        assistant.blocks.push({
          type: 'thinking',
          stepIndex: entry.step_index,
          text: entry.thinking.trim()
        });
      }

      if (typeof entry.content === 'string' && entry.content.trim()) {
        const text = entry.content;
        assistant.text = assistant.text ? `${assistant.text}\n\n${text}` : text;
        assistant.blocks.push({
          type: 'text',
          stepIndex: entry.step_index,
          text
        });
      }

      if (Array.isArray(entry.tool_calls)) {
        for (let ci = 0; ci < entry.tool_calls.length; ci++) {
          const tc = entry.tool_calls[ci];
          const params = unwrapToolArgs(tc.args || tc.arguments || tc.parameters);
          const candidatePath = params?.Path || params?.TargetFile || params?.AbsolutePath || params?.DirectoryPath;
          if (typeof candidatePath === 'string' && toolPaths.length < 40) {
            toolPaths.push(candidatePath);
          }
          const toolObj = {
            stepIndex: `${entry.step_index ?? 'x'}-${ci}`,
            name: tc.name || 'tool',
            state: 'DONE',
            parameters: params,
            output: ''
          };
          assistant.tools.push(toolObj);
          assistant.blocks.push({ type: 'tool', stepIndex: toolObj.stepIndex, tool: toolObj });
          pendingToolsQueue.push(toolObj);
        }
      }
    } else if (entry.type === 'GENERIC' && entry.source === 'MODEL') {
      const output = typeof entry.content === 'string' ? entry.content.slice(0, 8000) : '';
      if (pendingToolsQueue.length > 0) {
        const toolObj = pendingToolsQueue.shift();
        toolObj.output = output;
      }
    } else if (entry.type && /TOOL|COMMAND|FILE|SEARCH/i.test(entry.type) && entry.source !== 'USER_EXPLICIT') {
      const assistant = ensureAssistant(entry);
      const toolObj = {
        stepIndex: entry.step_index,
        name: entry.tool_name || entry.type,
        state: entry.status || 'DONE',
        parameters: unwrapToolArgs(entry.arguments || entry.parameters),
        output: typeof entry.content === 'string' ? entry.content.slice(0, 8000) : ''
      };
      assistant.tools.push(toolObj);
      assistant.blocks.push({ type: 'tool', stepIndex: toolObj.stepIndex, tool: toolObj });
    }
  }

  const cwd = inferCwdFromTextOrTools(firstUserRaw, toolPaths);
  return { messages, model, cwd, createdAt, updatedAt, mtimeMs };
}

// Bounded in-memory caches (invalidated on TTL and/or mtimeMs + size change)
const cliSummaryCache = new Map();
const membersJsonCache = new Map();
const workerSummaryCache = new Map();
const workerToSwarmIndexCache = new Map();
const swarmDirLookupCache = new Map();

const SWARM_LOOKUP_TTL_MS = 5000;
const MAX_CACHE_ENTRIES = 500;

function setBoundedCache(map, key, val, maxEntries = MAX_CACHE_ENTRIES) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  if (map.size > maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

function normalizeMembersEntries(data) {
  const rawMembers = data?.members;
  if (Array.isArray(rawMembers)) {
    return rawMembers.map((m, idx) => [String(m?.name || `worker-${idx + 1}`), m]);
  }
  if (rawMembers && typeof rawMembers === 'object') {
    return Object.entries(rawMembers);
  }
  return [];
}

function readMembersFileCached(membersPath) {
  if (!membersPath || !fs.existsSync(membersPath)) return null;
  let stat;
  try {
    stat = fs.statSync(membersPath);
  } catch {
    return null;
  }
  const cached = membersJsonCache.get(membersPath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached;
  }
  const data = safeReadJsonFile(membersPath);
  if (!data) return null;
  const parsed = {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    data,
    entries: normalizeMembersEntries(data)
  };
  setBoundedCache(membersJsonCache, membersPath, parsed);
  return parsed;
}

function collectSwarmWorkerConvIds(brainDir, dirs) {
  const workerIds = new Set();
  for (const item of dirs) {
    const membersPath = path.join(brainDir, item.id, '.system_generated', 'swarm', 'members.json');
    const parsed = readMembersFileCached(membersPath);
    if (!parsed) continue;
    for (const [name, info] of parsed.entries) {
      if (!info || typeof info !== 'object') continue;
      const role = String(info.role || (name === 'coordinator' ? 'coordinator' : 'worker')).toLowerCase();
      const cid = String(info.conversation_id || info.conversationId || '').trim();
      if (cid && cid !== item.id && role !== 'coordinator') {
        workerIds.add(cid);
      }
    }
  }
  return workerIds;
}

function getExistingConversationDbIds(brainDir) {
  const convDir = path.join(path.dirname(path.resolve(brainDir)), 'conversations');
  if (!fs.existsSync(convDir)) return null;
  try {
    const ids = new Set();
    for (const file of fs.readdirSync(convDir)) {
      if (/\.db$/i.test(file)) {
        ids.add(file.slice(0, -3).toLowerCase());
      }
    }
    return ids;
  } catch {
    return null;
  }
}

function scanCliConversations(limit = 80, customBrainDir = '', opts = {}) {
  const brainDir = customBrainDir || getBrainDir();
  if (!fs.existsSync(brainDir)) return [];

  let entries;
  try {
    entries = fs.readdirSync(brainDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const rawExclude = opts instanceof Set || Array.isArray(opts) ? opts : opts?.excludeIds;
  const excludeSet = rawExclude instanceof Set
    ? rawExclude
    : new Set(Array.isArray(rawExclude) ? rawExclude : []);
  // agy conversations clean removes conversations/<id>.db but leaves brain/<id> logs behind.
  // When sibling conversations/ exists, ignore orphan brain dirs without an active .db file.
  const existingDbIds = getExistingConversationDbIds(brainDir);

  const dirs = [];
  for (const dirent of entries) {
    if (!dirent.isDirectory()) continue;
    const id = dirent.name;
    if (!/^[0-9a-f-]{20,}$/i.test(id)) continue;
    if (excludeSet.has(id)) continue;
    if (existingDbIds && !existingDbIds.has(id.toLowerCase())) continue;
    const transcriptPath = path.join(brainDir, id, '.system_generated', 'logs', 'transcript.jsonl');
    if (!fs.existsSync(transcriptPath)) continue;
    try {
      const stat = fs.statSync(transcriptPath);
      if (stat.size === 0) continue;
      dirs.push({ id, transcriptPath, mtimeMs: stat.mtimeMs, size: stat.size });
    } catch {
      continue;
    }
  }

  dirs.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const swarmWorkerIds = collectSwarmWorkerConvIds(brainDir, dirs);
  // Filter out swarm workers and excluded IDs BEFORE applying limit so user receives full limit count
  const visibleDirs = dirs.filter((item) => !swarmWorkerIds.has(item.id) && !excludeSet.has(item.id));
  const results = [];

  for (const item of visibleDirs) {
    if (results.length >= limit) break;
    const cached = cliSummaryCache.get(item.id);
    if (cached && cached.mtimeMs === item.mtimeMs && cached.size === item.size) {
      setBoundedCache(cliSummaryCache, item.id, cached);
      if (cached.summary) results.push(cached.summary);
      continue;
    }

    const parsed = readTranscriptFile(item.transcriptPath);
    if (parsed.messages.length === 0) {
      setBoundedCache(cliSummaryCache, item.id, { mtimeMs: item.mtimeMs, size: item.size, summary: null });
      continue;
    }
    const firstUser = parsed.messages.find((m) => m.role === 'user');
    const titleRaw = firstUser ? firstUser.text.replace(/\s+/g, ' ').trim() : `CLI 会话 ${item.id.slice(0, 8)}`;
    const title = titleRaw.length > 48 ? `${titleRaw.slice(0, 48)}…` : titleRaw;
    const summary = {
      id: item.id,
      conversationId: item.id,
      title,
      source: 'cli',
      model: parsed.model || '',
      cwd: parsed.cwd || '',
      updatedAt: item.mtimeMs,
      createdAt: parsed.createdAt ? Date.parse(parsed.createdAt) || item.mtimeMs : item.mtimeMs,
      messageCount: parsed.messages.length
    };
    setBoundedCache(cliSummaryCache, item.id, { mtimeMs: item.mtimeMs, size: item.size, summary });
    results.push(summary);
  }

  return results;
}

function loadCliTranscript(conversationId) {
  const transcriptPath = path.join(getBrainDir(), conversationId, '.system_generated', 'logs', 'transcript.jsonl');
  return readTranscriptFile(transcriptPath);
}

// ============================================================================
// Swarm / Multi-Agent Orchestration Parser (Official agy /swarm + Subagents)
// ============================================================================
function safeReadJsonFile(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function summarizeToolAction(name, params) {
  const toolName = String(name || 'tool');
  if (!params || typeof params !== 'object') return toolName;
  const target =
    params.Path ||
    params.TargetFile ||
    params.CommandLine ||
    params.Query ||
    params.query ||
    params.Role ||
    params.name ||
    params.action ||
    params.Description ||
    '';
  if (!target) return toolName;
  const clean = String(target).replace(/\s+/g, ' ').trim();
  const short = clean.length > 64 ? `${clean.slice(0, 64)}…` : clean;
  return `${toolName}: ${short}`;
}

function shortBaseName(p) {
  const s = String(p || '').trim();
  if (!s) return '';
  const parts = s.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : s;
}

function formatWorkerActionItem(name, params) {
  const raw = String(name || 'tool');
  const low = raw.toLowerCase();
  const p = params && typeof params === 'object' ? params : {};
  const filePath = p.Path || p.TargetFile || p.AbsolutePath || p.path || p.file_path || '';
  const fileName = shortBaseName(filePath);
  const clip = (s, n = 54) => {
    const c = String(s || '').replace(/\s+/g, ' ').trim();
    return c.length > n ? `${c.slice(0, n)}…` : c;
  };

  if (/edit|write|replace|patch/.test(low)) {
    const verb = /write/.test(low) ? '写入' : '修改';
    return {
      kind: 'edit',
      icon: '✏️',
      label: fileName ? `${verb} ${fileName}` : `${verb}文件`,
      file: fileName,
      fullPath: filePath
    };
  }
  if (/read|view|list_dir|find_by_name/.test(low)) {
    const verb = /list|find/.test(low) ? '浏览' : '读取';
    const tgt = fileName || shortBaseName(p.DirectoryPath || p.SearchDirectory || '');
    return { kind: 'read', icon: '📄', label: tgt ? `${verb} ${tgt}` : `${verb}文件` };
  }
  if (/command|terminal|bash|shell|exec/.test(low)) {
    const cmd = clip(p.toolSummary || p.CommandLine || p.command || '', 48);
    return { kind: 'cmd', icon: '💻', label: cmd ? `运行: ${cmd}` : '执行命令' };
  }
  if (/search|grep|web/.test(low)) {
    const q = clip(p.Query || p.query || p.Pattern || '', 42);
    return { kind: 'search', icon: '🔍', label: q ? `搜索: ${q}` : '检索代码' };
  }
  if (/swarm|board|send_message|subagent/.test(low)) {
    const msg = clip(p.brief || p.Message || p.Prompt || p.action || '', 46);
    return { kind: 'coord', icon: '💬', label: msg ? `协作: ${msg}` : raw };
  }
  return { kind: 'tool', icon: '🔧', label: summarizeToolAction(raw, p) };
}

function emptyWorkerSummary(hasTranscript = false, updatedAt = 0) {
  return {
    hasTranscript,
    model: '',
    lastAction: '',
    latestOutput: '',
    firstTask: '',
    recentActions: [],
    recentMessages: [],
    touchedFiles: [],
    toolCount: 0,
    stepCount: 0,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      thinkingTokens: 0,
      contextTokens: 0
    },
    updatedAt
  };
}

function inspectWorkerTranscriptSummary(workerConvId, brainDir) {
  if (!workerConvId || !/^[0-9a-f-]{8,80}$/i.test(workerConvId)) return emptyWorkerSummary();
  const transcriptPath = path.join(brainDir, workerConvId, '.system_generated', 'logs', 'transcript.jsonl');
  if (!fs.existsSync(transcriptPath)) return emptyWorkerSummary();

  let stat;
  try {
    stat = fs.statSync(transcriptPath);
  } catch {
    return emptyWorkerSummary();
  }
  if (!stat.isFile() || stat.size === 0) {
    return emptyWorkerSummary(true, stat.mtimeMs);
  }

  const cacheKey = `${brainDir}::${workerConvId}`;
  const cached = workerSummaryCache.get(cacheKey);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    setBoundedCache(workerSummaryCache, cacheKey, cached);
    return cached.summary;
  }

  let headText = '';
  let tailText = '';
  const tailWindow = 96 * 1024;
  try {
    const fd = fs.openSync(transcriptPath, 'r');
    try {
      if (stat.size > tailWindow) {
        const hBuf = Buffer.alloc(Math.min(stat.size, 6 * 1024));
        fs.readSync(fd, hBuf, 0, hBuf.length, 0);
        headText = hBuf.toString('utf8');
      }
      const readBytes = Math.min(stat.size, tailWindow);
      const tBuf = Buffer.alloc(readBytes);
      fs.readSync(fd, tBuf, 0, readBytes, stat.size - readBytes);
      tailText = tBuf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return emptyWorkerSummary(true, stat.mtimeMs);
  }

  let firstTask = '';
  if (headText) {
    for (const hl of headText.split(/\r?\n/)) {
      const t = hl.trim();
      if (!t || t[0] !== '{') continue;
      try {
        const e = JSON.parse(t);
        if (e.type === 'USER_INPUT' && typeof e.content === 'string') {
          const clean = extractUserPromptText(e.content).replace(/\s+/g, ' ').trim();
          if (clean) {
            firstTask = clean.slice(0, 200);
            break;
          }
        }
      } catch {}
    }
  }

  let lines = tailText.split(/\r?\n/).filter((l) => l.trim());
  if (stat.size > tailWindow && lines.length > 1) {
    // Only discard potentially sliced first fragment when there are other lines AND line[0] is invalid JSON
    let firstValid = false;
    const firstTrim = lines[0].trim();
    if (firstTrim.startsWith('{') && firstTrim.endsWith('}')) {
      try {
        JSON.parse(firstTrim);
        firstValid = true;
      } catch {}
    }
    if (!firstValid) lines.shift();
  } else if (stat.size > tailWindow && lines.length === 1 && stat.size <= 4 * 1024 * 1024) {
    // Fallback for a single >96KB JSONL line that got sliced in the tail window
    try {
      JSON.parse(lines[0]);
    } catch {
      try {
        lines = fs.readFileSync(transcriptPath, 'utf8').split(/\r?\n/).filter((l) => l.trim());
      } catch {}
    }
  }

  let model = '';
  let lastAction = '';
  let latestOutput = '';
  let stepCount = 0;
  let toolCount = 0;
  const actions = [];
  const recentMessages = [];
  const touchedSet = new Set();
  const usage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    thinkingTokens: 0,
    contextTokens: 0
  };

  const pushAction = (item) => {
    if (!item || !item.label) return;
    if (item.file && item.kind === 'edit') touchedSet.add(item.file);
    const prev = actions[actions.length - 1];
    if (prev && prev.label === item.label) return;
    actions.push({ kind: item.kind, icon: item.icon, label: item.label });
  };

  const pushRecentMessage = (role, kind, icon, text, timestamp) => {
    let clean = String(text || '').trim();
    if (icon && clean.startsWith(icon)) {
      clean = clean.slice(icon.length).trim();
    }
    if (!clean) return;
    const clipped = clean.length > 120 ? `${clean.slice(0, 120)}…` : clean;
    const prev = recentMessages[recentMessages.length - 1];
    if (prev && prev.text === clipped && prev.role === role) return;
    recentMessages.push({
      role,
      kind,
      icon,
      text: clipped,
      timestamp: timestamp || 0
    });
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed[0] !== '{') continue;
    let entry;
    try {
      entry = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (entry.model) model = entry.model;
    if (typeof entry.step_index === 'number' && entry.step_index > stepCount) {
      stepCount = entry.step_index;
    }
    const entryTs = entry.created_at ? Date.parse(entry.created_at) || 0 : 0;

    const inp = Number(entry.input_tokens || 0);
    const out = Number(entry.output_tokens || 0);
    const cache = Number(entry.cache_read_tokens || 0);
    const think = Number(entry.thinking_tokens || 0);
    if (inp || out || cache || think) {
      usage.inputTokens += inp;
      usage.outputTokens += out;
      usage.cacheReadTokens += cache;
      usage.thinkingTokens += think;
      const stepCtx = inp + cache + out;
      if (stepCtx > 0) usage.contextTokens = stepCtx;
    }
    if (entry.type === 'CHECKPOINT') {
      usage.contextTokens = Math.max(8000, out + 9000);
    }

    if (!firstTask && entry.type === 'USER_INPUT' && typeof entry.content === 'string') {
      const clean = extractUserPromptText(entry.content).replace(/\s+/g, ' ').trim();
      if (clean) firstTask = clean.slice(0, 200);
    }
    if (Array.isArray(entry.tool_calls) && entry.tool_calls.length > 0) {
      for (const tc of entry.tool_calls) {
        toolCount++;
        const params = unwrapToolArgs(tc.args || tc.arguments || tc.parameters);
        const item = formatWorkerActionItem(tc.name, params);
        pushAction(item);
        lastAction = `${item.icon} ${item.label}`;
        pushRecentMessage('tool', item.kind, item.icon, item.label, entryTs);
      }
    }
    if ((entry.type === 'PLANNER_RESPONSE' || entry.type === 'AGENT_RESPONSE') && typeof entry.content === 'string' && entry.content.trim()) {
      const clean = entry.content.replace(/```[\s\S]*?```/g, '[代码块]').replace(/\s+/g, ' ').trim();
      if (clean) {
        latestOutput = clean.length > 240 ? `${clean.slice(0, 240)}…` : clean;
        const shortReply = clean.length > 60 ? `${clean.slice(0, 60)}…` : clean;
        pushAction({ kind: 'reply', icon: '💬', label: shortReply });
        pushRecentMessage('assistant', 'text', '💬', clean, entryTs);
        if (!Array.isArray(entry.tool_calls) || entry.tool_calls.length === 0) {
          lastAction = `💬 ${shortReply}`;
        }
      }
    } else if (entry.type && /TOOL|COMMAND|FILE|SEARCH/i.test(entry.type) && entry.tool_name) {
      toolCount++;
      const params = unwrapToolArgs(entry.arguments || entry.parameters);
      const item = formatWorkerActionItem(entry.tool_name, params);
      pushAction(item);
      lastAction = `${item.icon} ${item.label}`;
      pushRecentMessage('tool', item.kind, item.icon, item.label, entryTs);
    }
  }

  const summary = {
    hasTranscript: true,
    model,
    lastAction: lastAction || (latestOutput ? `💬 ${latestOutput.slice(0, 72)}` : ''),
    latestOutput,
    firstTask,
    recentActions: actions.slice(-6),
    recentMessages: recentMessages.slice(-3),
    touchedFiles: Array.from(touchedSet).slice(0, 8),
    toolCount,
    stepCount,
    usage,
    updatedAt: stat.mtimeMs
  };
  setBoundedCache(workerSummaryCache, cacheKey, { mtimeMs: stat.mtimeMs, size: stat.size, summary });
  return summary;
}

function getWorkerToSwarmMap(brainDir) {
  const now = Date.now();
  const cachedIdx = workerToSwarmIndexCache.get(brainDir);
  if (cachedIdx && now - cachedIdx.builtAt < SWARM_LOOKUP_TTL_MS) {
    return cachedIdx.workerMap;
  }

  const workerMap = new Map();
  let entries;
  try {
    entries = fs.readdirSync(brainDir, { withFileTypes: true });
  } catch {
    return workerMap;
  }

  const candidates = [];
  for (const dirent of entries) {
    if (!dirent.isDirectory()) continue;
    const id = dirent.name;
    if (!/^[0-9a-f-]{8,80}$/i.test(id)) continue;
    const swarmDir = path.join(brainDir, id, '.system_generated', 'swarm');
    const membersPath = path.join(swarmDir, 'members.json');
    if (!fs.existsSync(membersPath)) continue;
    try {
      const st = fs.statSync(membersPath);
      candidates.push({ id, swarmDir, membersPath, mtimeMs: st.mtimeMs });
    } catch {}
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const cand of candidates.slice(0, 60)) {
    const parsed = readMembersFileCached(cand.membersPath);
    if (!parsed) continue;
    for (const [name, info] of parsed.entries) {
      if (!info || typeof info !== 'object') continue;
      const cid = String(info.conversation_id || info.conversationId || '').trim();
      if (cid && !workerMap.has(cid)) {
        workerMap.set(cid, {
          swarmId: cand.id,
          swarmDir: cand.swarmDir,
          viewingAsMember: name === 'coordinator' ? '' : name
        });
      }
    }
  }

  setBoundedCache(workerToSwarmIndexCache, brainDir, { builtAt: now, workerMap }, 16);
  return workerMap;
}

function findSwarmDirForConversation(conversationId, brainDir) {
  if (!conversationId || !brainDir || !fs.existsSync(brainDir)) return null;
  if (!/^[0-9a-f-]{8,80}$/i.test(conversationId)) return null;

  // 1. Direct coordinator match (O(1) stat so newly started swarms are detected immediately)
  const directSwarmDir = path.join(brainDir, conversationId, '.system_generated', 'swarm');
  const directMembers = path.join(directSwarmDir, 'members.json');
  if (fs.existsSync(directMembers)) {
    const res = { swarmId: conversationId, swarmDir: directSwarmDir, viewingAsMember: '' };
    setBoundedCache(swarmDirLookupCache, `${brainDir}::${conversationId}`, {
      value: res,
      expiresAt: Date.now() + SWARM_LOOKUP_TTL_MS
    });
    return res;
  }

  // 2. TTL cache check (includes negative hits)
  const lookupKey = `${brainDir}::${conversationId}`;
  const cached = swarmDirLookupCache.get(lookupKey);
  if (cached && Date.now() < cached.expiresAt) {
    if (!cached.value || fs.existsSync(path.join(cached.value.swarmDir, 'members.json'))) {
      return cached.value;
    }
  }

  // 3. Reverse lookup via cached worker -> swarm map (supports both object & array members.json)
  const workerMap = getWorkerToSwarmMap(brainDir);
  const found = workerMap.get(conversationId) || null;
  setBoundedCache(swarmDirLookupCache, lookupKey, {
    value: found,
    expiresAt: Date.now() + SWARM_LOOKUP_TTL_MS
  });
  return found;
}

function parseBoardJsonl(boardPath, maxEntries = 120) {
  if (!fs.existsSync(boardPath)) return { board: [], totalBoardCount: 0, coordBriefByMember: {} };
  let raw = '';
  try {
    raw = fs.readFileSync(boardPath, 'utf8');
  } catch {
    return { board: [], totalBoardCount: 0, coordBriefByMember: {} };
  }
  const lines = raw.split(/\r?\n/).filter((l) => l.trim());
  const parsed = [];
  const coordBriefByMember = {};
  for (let i = 0; i < lines.length; i++) {
    let row;
    try {
      row = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    const text = String(row.text ?? row.body ?? row.content ?? row.message ?? '').trim();
    const from = String(row.from ?? row.agent ?? row.sender ?? row.author ?? row.member ?? 'unknown').trim();
    const seq = Number(row.seq || row.id || i + 1);
    const tsRaw = row.timestamp ?? row.ts ?? row.at ?? row.created_at ?? row.time ?? null;
    let timestamp = 0;
    if (typeof tsRaw === 'number') {
      timestamp = tsRaw > 1e12 ? tsRaw : tsRaw * 1000;
    } else if (typeof tsRaw === 'string' && tsRaw) {
      timestamp = Date.parse(tsRaw) || 0;
    }
    const mentions = [];
    const mentionRe = /@([a-z0-9][a-z0-9_-]{0,23})/gi;
    let mm;
    while ((mm = mentionRe.exec(text)) !== null) {
      const handle = mm[1].toLowerCase();
      if (!mentions.includes(handle)) mentions.push(handle);
    }
    const isDone = /^(?:@[a-z0-9][a-z0-9_-]*\s+)*\[\s*done\s*\]/im.test(text);
    const post = {
      seq,
      from,
      text,
      channel: String(row.channel || 'board'),
      timestamp,
      mentions,
      isDone
    };
    parsed.push(post);

    // Preserve earliest coordinator brief per member across ALL lines even when total > maxEntries
    if (from.toLowerCase() === 'coordinator' && mentions.length > 0) {
      for (const mHandle of mentions) {
        if (!Object.prototype.hasOwnProperty.call(coordBriefByMember, mHandle)) {
          const cleanBrief = text.replace(new RegExp(`^@${mHandle}\\b[:：\\s]*`, 'i'), '').replace(/\s+/g, ' ').trim();
          if (cleanBrief) coordBriefByMember[mHandle] = cleanBrief.slice(0, 200);
        }
      }
    }
  }
  return {
    totalBoardCount: parsed.length,
    board: parsed.length > maxEntries ? parsed.slice(-maxEntries) : parsed,
    coordBriefByMember
  };
}

function collectToolsFromMessages(convMessages) {
  const tools = [];
  if (!Array.isArray(convMessages)) return tools;
  for (const msg of convMessages) {
    if (!msg || msg.role !== 'assistant') continue;
    const seen = new Set();
    if (Array.isArray(msg.blocks)) {
      for (const b of msg.blocks) {
        if (b && b.type === 'tool' && b.tool) {
          seen.add(b.tool);
          tools.push(b.tool);
        }
      }
    }
    if (Array.isArray(msg.tools)) {
      for (const t of msg.tools) {
        if (t && !seen.has(t)) tools.push(t);
      }
    }
  }
  return tools;
}

function getOrchestrationState(conversationId, convMessages = [], customBrainDir = '') {
  const brainDir = customBrainDir || getBrainDir();
  const now = Date.now();
  const swarmLoc = findSwarmDirForConversation(conversationId, brainDir);

  let mode = 'none';
  let swarmId = '';
  let viewingAsMember = '';
  let title = '';
  let goal = null;
  let planTasks = {};
  let rawThreads = [];
  let board = [];
  let totalBoardCount = 0;
  const membersMap = new Map();
  const workflows = [];

  // 1. Parse official agy /swarm on-disk state if present
  if (swarmLoc) {
    mode = 'swarm';
    swarmId = swarmLoc.swarmId;
    viewingAsMember = swarmLoc.viewingAsMember;

    const membersJson = safeReadJsonFile(path.join(swarmLoc.swarmDir, 'members.json'));
    const planJson = safeReadJsonFile(path.join(swarmLoc.swarmDir, 'plan.json'));
    const boardRes = parseBoardJsonl(path.join(swarmLoc.swarmDir, 'board.jsonl'), 120);
    board = boardRes.board;
    totalBoardCount = boardRes.totalBoardCount;

    if (membersJson?.title) title = String(membersJson.title).trim();

    if (planJson) {
      if (typeof planJson.goal === 'string' && planJson.goal.trim()) {
        goal = { title: planJson.goal.trim(), line: '' };
      } else if (planJson.goal && typeof planJson.goal === 'object') {
        goal = {
          title: String(planJson.goal.title || '').trim(),
          line: String(planJson.goal.line || planJson.goal.description || '').trim()
        };
      }
      if (planJson.tasks && typeof planJson.tasks === 'object' && !Array.isArray(planJson.tasks)) {
        planTasks = planJson.tasks;
      }
      if (Array.isArray(planJson.threads)) {
        rawThreads = planJson.threads;
      }
    }

    // Track each member's latest board post & coordinator assignment brief
    const lastBoardByMember = new Map();
    const coordBriefByMember = new Map(Object.entries(boardRes.coordBriefByMember || {}));
    for (const post of board) {
      lastBoardByMember.set(post.from.toLowerCase(), post);
      if (post.from.toLowerCase() === 'coordinator' && Array.isArray(post.mentions)) {
        for (const mHandle of post.mentions) {
          if (!coordBriefByMember.has(mHandle)) {
            const cleanBrief = post.text.replace(new RegExp(`^@${mHandle}\\b[:：\\s]*`, 'i'), '').replace(/\s+/g, ' ').trim();
            if (cleanBrief) coordBriefByMember.set(mHandle, cleanBrief.slice(0, 200));
          }
        }
      }
    }

    const rawMembers = membersJson?.members;
    const entries = Array.isArray(rawMembers)
      ? rawMembers.map((m, idx) => [String(m.name || `worker-${idx + 1}`), m])
      : (rawMembers && typeof rawMembers === 'object' ? Object.entries(rawMembers) : []);

    for (const [name, info] of entries) {
      if (!info || typeof info !== 'object') continue;
      const memberConvId = String(info.conversation_id || info.conversationId || (name === 'coordinator' ? swarmId : '')).trim();
      const role = String(info.role || (name === 'coordinator' ? 'coordinator' : 'worker')).toLowerCase();
      const isRoleWorker = role !== 'coordinator' && role !== 'worker' || name === 'narrator' || name === 'monitor';
      const killed = Boolean(info.killed || info.desired_state === 'KILLED');
      const summary = inspectWorkerTranscriptSummary(memberConvId, brainDir);
      const lastPost = lastBoardByMember.get(name.toLowerCase()) || null;

      let status = 'waiting';
      if (killed) {
        status = 'killed';
      } else if (role !== 'coordinator' && lastPost && lastPost.isDone && (!summary.updatedAt || now - summary.updatedAt > 8000)) {
        status = 'done';
      } else if ((summary.updatedAt && now - summary.updatedAt < 15000) || (info.wake_mode === 'working' && info.phase === 'RUNNING')) {
        status = 'working';
      } else if (summary.hasTranscript || lastPost) {
        status = 'waiting';
      } else {
        status = 'stopped';
      }

      const memberTask = String(
        planTasks[name] ||
          info.task ||
          info.brief ||
          coordBriefByMember.get(name.toLowerCase()) ||
          summary.firstTask ||
          ''
      ).trim();

      const latestOutput =
        summary.latestOutput ||
        (lastPost && lastPost.text ? lastPost.text.replace(/\s+/g, ' ').trim().slice(0, 240) : '');

      membersMap.set(name, {
        name,
        conversationId: memberConvId,
        role,
        isRoleWorker,
        source: 'swarm',
        model: String(info.model || summary.model || ''),
        status,
        task: memberTask.slice(0, 220),
        workspaceMode: String(info.workspace_mode || info.workspaceMode || 'inherit'),
        workspace: String(info.workspace || ''),
        lastAction: summary.lastAction || (lastPost ? lastPost.text.slice(0, 100) : ''),
        latestOutput,
        recentActions: summary.recentActions || [],
        recentMessages: summary.recentMessages || [],
        touchedFiles: summary.touchedFiles || [],
        toolCount: summary.toolCount || 0,
        stepCount: summary.stepCount,
        usage: summary.usage || emptyWorkerSummary().usage,
        updatedAt: Math.max(summary.updatedAt || 0, lastPost?.timestamp || 0),
        hasTranscript: summary.hasTranscript
      });
    }
  }

  // 2. Also inspect convMessages for invoke_subagent / swarm / run_workflow tool calls
  const tools = collectToolsFromMessages(convMessages);
  let subagentIdx = 0;
  let workflowIdx = 0;

  for (const tool of tools) {
    const tName = String(tool.name || '').toLowerCase();
    const params = tool.parameters && typeof tool.parameters === 'object' ? tool.parameters : {};
    const outStr = typeof tool.output === 'string' ? tool.output : '';

    if (tName === 'swarm') {
      if (params.action === 'title' && params.title && !title) {
        title = String(params.title).trim();
      }
      if (params.action === 'add' && params.name) {
        const wName = String(params.name);
        if (membersMap.has(wName)) {
          const existing = membersMap.get(wName);
          if (existing && !existing.task && params.brief) {
            existing.task = String(params.brief).replace(/\s+/g, ' ').trim().slice(0, 220);
          }
        } else {
          if (mode === 'none') mode = 'swarm';
          membersMap.set(wName, {
            name: wName,
            conversationId: '',
            role: 'worker',
            isRoleWorker: false,
            source: 'swarm',
            model: String(params.model || ''),
            status: /running|pending/i.test(String(tool.state || '')) ? 'working' : 'waiting',
            task: String(params.brief || '').replace(/\s+/g, ' ').trim().slice(0, 220),
            workspaceMode: String(params.workspace || 'inherit'),
            workspace: '',
            lastAction: summarizeToolAction('swarm:add', params),
            latestOutput: '',
            recentActions: [],
            recentMessages: [],
            touchedFiles: [],
            toolCount: 0,
            stepCount: 0,
            usage: emptyWorkerSummary().usage,
            updatedAt: 0,
            hasTranscript: false
          });
        }
      }
    } else if (tName === 'invoke_subagent') {
      subagentIdx += 1;
      const roleLabel = String(params.Role || params.TypeName || `subagent-${subagentIdx}`).trim();
      const uuidMatch = outStr.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      const subConvId = uuidMatch ? uuidMatch[0] : '';
      const alreadyTracked = subConvId && Array.from(membersMap.values()).some((m) => m.conversationId === subConvId);
      if (!alreadyTracked) {
        if (mode === 'none') mode = 'subagent';
        const key = membersMap.has(roleLabel) ? `${roleLabel} #${subagentIdx}` : roleLabel;
        const summary = subConvId
          ? inspectWorkerTranscriptSummary(subConvId, brainDir)
          : emptyWorkerSummary();
        const stateStr = String(tool.state || 'DONE').toUpperCase();
        let status = 'done';
        if (stateStr === 'RUNNING' || stateStr === 'PENDING' || (summary.updatedAt && now - summary.updatedAt < 15000)) {
          status = 'working';
        } else if (stateStr === 'ERROR') {
          status = 'killed';
        }
        membersMap.set(key, {
          name: key,
          conversationId: subConvId,
          role: String(params.TypeName || 'subagent'),
          isRoleWorker: false,
          source: 'subagent',
          model: String(params.Model && params.Model !== 'inherit' ? params.Model : summary.model || ''),
          status,
          task: String(params.Prompt || '').replace(/\s+/g, ' ').trim().slice(0, 220),
          workspaceMode: String(params.Workspace || 'inherit'),
          workspace: '',
          lastAction: summary.lastAction || (outStr ? outStr.replace(/\s+/g, ' ').trim().slice(0, 100) : ''),
          latestOutput: summary.latestOutput || (outStr ? outStr.replace(/\s+/g, ' ').trim().slice(0, 240) : ''),
          recentActions: summary.recentActions || [],
          recentMessages: summary.recentMessages || [],
          touchedFiles: summary.touchedFiles || [],
          toolCount: summary.toolCount || 0,
          stepCount: summary.stepCount,
          usage: summary.usage || emptyWorkerSummary().usage,
          updatedAt: summary.updatedAt,
          hasTranscript: summary.hasTranscript
        });
      }
    } else if (tName === 'run_workflow') {
      workflowIdx += 1;
      if (mode === 'none') mode = 'subagent';
      workflows.push({
        id: `wf-${workflowIdx}`,
        description: String(params.Description || params.ScriptPath || `Workflow #${workflowIdx}`).trim(),
        scriptPath: String(params.ScriptPath || ''),
        state: String(tool.state || 'DONE').toUpperCase(),
        summary: outStr ? outStr.replace(/\s+/g, ' ').trim().slice(0, 180) : ''
      });
    }
  }

  // Sort members: coordinator first, then working -> waiting -> done -> stopped -> killed, role workers after regular workers
  const statusRank = { working: 0, waiting: 1, done: 2, stopped: 3, killed: 4 };
  const members = Array.from(membersMap.values()).sort((a, b) => {
    if (a.role === 'coordinator' && b.role !== 'coordinator') return -1;
    if (b.role === 'coordinator' && a.role !== 'coordinator') return 1;
    if (a.isRoleWorker !== b.isRoleWorker) return a.isRoleWorker ? 1 : -1;
    const ra = statusRank[a.status] ?? 9;
    const rb = statusRank[b.status] ?? 9;
    if (ra !== rb) return ra - rb;
    return a.name.localeCompare(b.name);
  });

  // Hydrate threads with task descriptions & live worker status
  const threads = rawThreads.map((th, idx) => {
    const taskNames = Array.isArray(th.tasks) ? th.tasks : [];
    return {
      id: String(th.id || `thread-${idx + 1}`),
      title: String(th.title || `任务组 ${idx + 1}`).trim(),
      goal: String(th.goal || '').trim(),
      tasks: taskNames.map((wName) => {
        const key = String(wName);
        const member = membersMap.get(key);
        return {
          name: key,
          task: String(planTasks[key] || member?.task || '').trim(),
          status: member?.status || 'waiting',
          conversationId: member?.conversationId || ''
        };
      })
    };
  });

  const summary = { total: 0, working: 0, waiting: 0, done: 0, killed: 0, stopped: 0 };
  const totalTokens = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    thinkingTokens: 0,
    total: 0
  };
  const seenUsageConvIds = new Set();
  for (const m of members) {
    if (m.usage) {
      const uidKey = m.conversationId || m.name;
      if (!seenUsageConvIds.has(uidKey)) {
        seenUsageConvIds.add(uidKey);
        totalTokens.inputTokens += m.usage.inputTokens || 0;
        totalTokens.outputTokens += m.usage.outputTokens || 0;
        totalTokens.cacheReadTokens += m.usage.cacheReadTokens || 0;
        totalTokens.thinkingTokens += m.usage.thinkingTokens || 0;
      }
    }
    if (m.isRoleWorker) continue;
    summary.total += 1;
    if (m.status === 'working') summary.working += 1;
    else if (m.status === 'done') summary.done += 1;
    else if (m.status === 'killed') summary.killed += 1;
    else if (m.status === 'stopped') summary.stopped += 1;
    else summary.waiting += 1;
  }
  totalTokens.total =
    totalTokens.inputTokens +
    totalTokens.outputTokens +
    totalTokens.cacheReadTokens +
    totalTokens.thinkingTokens;

  const active = mode !== 'none' || members.length > 0 || workflows.length > 0 || board.length > 0;
  return {
    active,
    mode,
    swarmId,
    viewingAsMember,
    title: title || goal?.title || (mode === 'subagent' ? '子代理协同任务' : ''),
    goal,
    threads,
    members,
    board,
    totalBoardCount,
    workflows,
    summary,
    totalTokens,
    fetchedAt: now
  };
}

function getWorkerTranscript(workerConvId, customBrainDir = '') {
  const id = String(workerConvId || '').trim();
  if (!id || !/^[0-9a-f-]{8,80}$/i.test(id)) {
    return { ok: false, error: '无效的 Agent 会话 ID', conversationId: id, messages: [] };
  }
  const brainDir = customBrainDir || getBrainDir();
  const transcriptPath = path.join(brainDir, id, '.system_generated', 'logs', 'transcript.jsonl');
  if (!fs.existsSync(transcriptPath)) {
    return { ok: false, error: '该 Agent 暂无落盘执行记录', conversationId: id, messages: [] };
  }
  const parsed = readTranscriptFile(transcriptPath, { includeAllUserInputs: true });
  const summary = inspectWorkerTranscriptSummary(id, brainDir);
  const total = parsed.messages.length;
  return {
    ok: true,
    conversationId: id,
    model: parsed.model || '',
    cwd: parsed.cwd || '',
    updatedAt: parsed.mtimeMs || 0,
    totalMessages: total,
    summary: {
      touchedFiles: summary.touchedFiles || [],
      recentActions: summary.recentActions || [],
      recentMessages: summary.recentMessages || [],
      toolCount: summary.toolCount || 0,
      latestOutput: summary.latestOutput || '',
      usage: summary.usage || emptyWorkerSummary().usage
    },
    messages: total > 60 ? parsed.messages.slice(-60) : parsed.messages
  };
}

function steerOrchestration({ conversationId, action = 'post', target = '', message = '', customBrainDir = '' } = {}) {
  const brainDir = customBrainDir || getBrainDir();
  const swarmLoc = findSwarmDirForConversation(conversationId, brainDir);
  if (!swarmLoc) {
    return { ok: false, status: 404, error: '当前对话没有活跃的 Swarm 编排目录' };
  }
  const cleanAction = String(action || 'post').trim().toLowerCase();
  const cleanTarget = String(target || '').trim().replace(/^@+/, '');
  let bodyText = String(message || '').trim();

  if (cleanAction === 'stop') {
    const targetPrefix = cleanTarget ? `@${cleanTarget} ` : '';
    const note = bodyText || '用户请求停止当前任务，请立即汇总进度并停止后续修改。';
    bodyText = `${targetPrefix}[stop] ${note}`.trim();
  } else {
    if (!bodyText) {
      return { ok: false, status: 400, error: '请输入要发送给 Swarm 的指令内容' };
    }
    if (cleanTarget && !new RegExp(`^@${cleanTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(bodyText)) {
      bodyText = `@${cleanTarget} ${bodyText}`;
    }
  }

  const boardPath = path.join(swarmLoc.swarmDir, 'board.jsonl');
  let nextSeq = 1;
  try {
    const existing = parseBoardJsonl(boardPath, 10);
    if (existing.board.length > 0) {
      nextSeq = Math.max(existing.totalBoardCount + 1, existing.board[existing.board.length - 1].seq + 1);
    }
  } catch {}

  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const timeStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  const entry = {
    seq: nextSeq,
    agent: 'user',
    from: 'user',
    text: bodyText,
    time: timeStr,
    timestamp: Date.now(),
    kind: cleanAction === 'stop' ? 'stop' : 'steer'
  };
  try {
    fs.appendFileSync(boardPath, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch (err) {
    return { ok: false, status: 500, error: `写入协作板失败：${err.message}` };
  }

  return {
    ok: true,
    swarmId: swarmLoc.swarmId,
    action: cleanAction,
    target: cleanTarget,
    seq: nextSeq,
    text: bodyText
  };
}

const CLI_LOCAL_SLASH_COMMANDS = new Set([
  'agents',
  'changelog',
  'config',
  'settings',
  'credits',
  'effort',
  'help',
  'hooks',
  'model',
  'permissions',
  'plugin',
  'plugins',
  'skills',
  'usage',
  'quota'
]);

function extractSlashCommandName(prompt) {
  const trimmed = String(prompt || '').trimStart();
  const m = trimmed.match(/^\/([a-zA-Z][a-zA-Z0-9_-]*)(?:\s|$)/);
  return m ? m[1].toLowerCase() : '';
}

function isSlashCommandPrompt(prompt) {
  return Boolean(extractSlashCommandName(prompt));
}

function isCliLocalSlashCommand(prompt) {
  const name = extractSlashCommandName(prompt);
  return Boolean(name && CLI_LOCAL_SLASH_COMMANDS.has(name));
}

class AgyRunner {
  constructor() {
    this.activeProcesses = new Map();
  }

  runTurn(options, callbacks) {
    const {
      runId,
      prompt,
      conversationId,
      model,
      cwd,
      mode,
      effort,
      skipPermissions,
      sandbox,
      addDirs,
      customAgyPath
    } = options;

    const bin = findAgyBinary(customAgyPath);
    const rawPrompt = String(prompt || '');
    const slashCmd = extractSlashCommandName(rawPrompt);
    // 1. CLI-local read-only commands (/help, /usage, /credits, /skills...) are unavailable under stream-json,
    //    so they run in --input-format text mode.
    // 2. System/agent slash commands (/compact, /plan, /goal, /swarm...) run on stream-json, but agy loads
    //    experiment-gated system slash commands asynchronously after silent auth; waiting briefly after `init`
    //    before writing stdin avoids the startup race that otherwise forwards `/compact` to the model as plain text.
    // 3. Regular prompts write immediately on stream-json with zero extra delay.
    const useTextInput = Boolean(slashCmd && CLI_LOCAL_SLASH_COMMANDS.has(slashCmd));
    const deferStreamPromptAfterInit = Boolean(slashCmd && !useTextInput);
    const args = ['--input-format', useTextInput ? 'text' : 'stream-json', '--output-format', 'stream-json'];

    if (conversationId && !/^local-/i.test(String(conversationId))) {
      args.push('-r', conversationId);
    }
    if (model) {
      args.push('--model', model);
    }
    if (mode && ['accept-edits', 'auto', 'plan'].includes(mode)) {
      args.push('--mode', mode);
    }
    if (effort && ['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) {
      args.push('--effort', effort);
    }
    if (skipPermissions) {
      args.push('--dangerously-skip-permissions');
    }
    if (sandbox) {
      args.push('--sandbox');
    }
    if (Array.isArray(addDirs)) {
      for (const dir of addDirs) {
        if (dir && fs.existsSync(dir)) {
          args.push('--add-dir', dir);
        }
      }
    }

    const workingDir = cwd && fs.existsSync(cwd) ? cwd : os.homedir();
    const child = spawn(bin, args, {
      cwd: workingDir,
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        NO_COLOR: '1',
        FORCE_COLOR: '0',
        BROWSER: 'none',
        NO_BROWSER: '1'
      }
    });

    this.activeProcesses.set(runId, child);

    const MAX_STDERR_BUF = 64 * 1024;
    let stderrBuf = '';
    const appendStderr = (str) => {
      if (!str) return;
      stderrBuf += str;
      if (stderrBuf.length > MAX_STDERR_BUF) {
        stderrBuf = stderrBuf.slice(-MAX_STDERR_BUF);
      }
    };
    let gotResult = false;
    let settled = false;
    child._wasCancelled = false;

    let stdinSent = false;
    let deferInitTimer = null;
    let deferFallbackTimer = null;
    const clearDeferTimers = () => {
      if (deferInitTimer) {
        clearTimeout(deferInitTimer);
        deferInitTimer = null;
      }
      if (deferFallbackTimer) {
        clearTimeout(deferFallbackTimer);
        deferFallbackTimer = null;
      }
    };
    const writeStreamJsonPrompt = () => {
      if (stdinSent || settled || child._wasCancelled) return;
      stdinSent = true;
      clearDeferTimers();
      try {
        const payload = JSON.stringify({ event: 'user', message: { content: rawPrompt } });
        child.stdin.write(`${payload}\n`);
        child.stdin.end();
      } catch (err) {
        appendStderr(`Failed to write prompt to stdin: ${err.message}\n`);
      }
    };

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    let lastAuthSig = '';
    const maybeNotifyAuthPrompt = (chunkText, isErr = false) => {
      if (settled) return;
      const sig = detectAuthSignal(chunkText);
      if (!sig.matched) return;
      // If agy dropped into an interactive OAuth prompt while we are deferring stdin (e.g. /compact),
      // stop waiting and close stdin so it exits cleanly instead of hanging until fallback timeout.
      if (!stdinSent && (sig.authUrl || sig.needsCode)) {
        stdinSent = true;
        clearDeferTimers();
        try { child.stdin.end(); } catch {}
      }
      if (typeof callbacks.onAuthPrompt !== 'function') return;
      const key = `${sig.authUrl}|${sig.validationUrl}|${sig.needsCode ? 1 : 0}|${sig.isValidationRequired ? 1 : 0}|${sig.isAuthError ? 1 : 0}`;
      if (key === lastAuthSig) return;
      lastAuthSig = key;
      try {
        callbacks.onAuthPrompt({
          runId,
          authUrl: sig.authUrl,
          validationUrl: sig.validationUrl,
          needsCode: sig.needsCode,
          isValidationRequired: sig.isValidationRequired,
          isAuthError: sig.isAuthError || isErr,
          excerpt: sig.excerpt
        });
      } catch {}
    };

    const finishTurn = (result) => {
      if (settled) return;
      settled = true;
      clearDeferTimers();
      this.activeProcesses.delete(runId);
      try { rl.close(); } catch {}
      callbacks.onDone(result);
    };

    child.stdin.on('error', () => {});
    if (useTextInput) {
      stdinSent = true;
      try {
        child.stdin.write(rawPrompt.trimStart(), 'utf8');
        child.stdin.end();
      } catch (err) {
        appendStderr(`Failed to write prompt to stdin: ${err.message}\n`);
      }
    } else if (deferStreamPromptAfterInit) {
      // Fallback in case a future CLI build waits for stdin before emitting `init`
      deferFallbackTimer = setTimeout(writeStreamJsonPrompt, 12000);
    } else {
      writeStreamJsonPrompt();
    }

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const evt = JSON.parse(trimmed);
        if (evt.event === 'init' && deferStreamPromptAfterInit && !stdinSent && !deferInitTimer) {
          if (deferFallbackTimer) {
            clearTimeout(deferFallbackTimer);
            deferFallbackTimer = null;
          }
          deferInitTimer = setTimeout(writeStreamJsonPrompt, 2800);
        }
        if (evt.event === 'result') {
          gotResult = true;
          if (evt.result?.status === 'ERROR' && evt.result?.error) {
            maybeNotifyAuthPrompt(evt.result.error, true);
          }
        }
        callbacks.onEvent(evt);
      } catch {
        maybeNotifyAuthPrompt(trimmed, false);
        callbacks.onRawOutput(trimmed);
      }
    });

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      appendStderr(text);
      maybeNotifyAuthPrompt(text, true);
      callbacks.onStderr(text);
    });

    child.on('error', (err) => {
      finishTurn({
        ok: false,
        cancelled: child._wasCancelled,
        error: `无法启动 agy CLI (${bin}): ${err.message}`
      });
    });

    child.on('close', (code) => {
      if (child._wasCancelled) {
        finishTurn({ ok: false, cancelled: true, exitCode: code });
        return;
      }
      if (code === 0 || gotResult) {
        finishTurn({ ok: code === 0, cancelled: false, exitCode: code, stderr: stderrBuf.trim() });
      } else {
        finishTurn({
          ok: false,
          cancelled: false,
          exitCode: code,
          error: stderrBuf.trim() || `agy 进程异常退出 (exit code ${code})`
        });
      }
    });

    return { pid: child.pid };
  }

  stopRun(runId) {
    const child = this.activeProcesses.get(runId);
    if (!child) return false;
    child._wasCancelled = true;
    try {
      if (process.platform === 'win32' && child.pid) {
        const tk = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
        tk.on('error', () => {});
      } else {
        child.kill('SIGTERM');
      }
    } catch {
      try { child.kill(); } catch {}
    }
    this.activeProcesses.delete(runId);
    return true;
  }

  stopAll() {
    for (const runId of Array.from(this.activeProcesses.keys())) {
      this.stopRun(runId);
    }
  }
}

function stripAnsi(str) {
  return String(str || '').replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
}

function detectAuthSignal(rawText) {
  const clean = stripAnsi(rawText).trim();
  if (!clean) {
    return {
      matched: false,
      authUrl: '',
      validationUrl: '',
      needsCode: false,
      isValidationRequired: false,
      isAuthError: false,
      excerpt: ''
    };
  }
  const urlMatch = clean.match(/https:\/\/(?:accounts\.google\.com\/o\/oauth2[^\s"'<>]+|antigravity\.google\/[^\s"'<>]*auth[^\s"'<>]*)/i);
  const authUrl = urlMatch ? urlMatch[0].replace(/[),.;]+$/, '') : '';
  const valUrlMatch = clean.match(/https:\/\/accounts\.google\.com\/(?:v3\/signin\/continue|signin\/continue|AccountChooser)[^\s"'<>]+/i);
  const validationUrl = valUrlMatch ? valUrlMatch[0].replace(/[),.;]+$/, '') : '';
  const isValidationRequired = Boolean(
    validationUrl ||
      /(?:validation_required|validation_url|verify\s+your\s+account|eligibility\s+check\s+failed|not\s+eligible\s+for\s+antigravity|further\s+action\s+is\s+required)/i.test(
        clean
      )
  );
  const needsCode = /(?:paste\s+(?:the\s+|this\s+)?(?:authorization\s+)?code|enter\s+(?:the\s+|your\s+)?(?:authorization\s+|verification\s+)?code|authorization\s+code|请将此代码粘贴|粘贴.*(?:授权码|代码)|完成身份认证|open.*browser.*sign\s*in)/i.test(
    clean
  );
  const isAuthError =
    isValidationRequired ||
    /(?:invalid_grant|unauthenticated|unauthorized|token\s*(?:has\s*)?(?:expired|revoked|invalid)|not\s+logged\s+in|login\s+required|sign\s*in\s+required|re-?authenticate|authentication\s+(?:failed|required|expired)|HTTP\s*401\b|\bstatus\s*[:=]?\s*401\b)/i.test(
      clean
    );
  const matched = Boolean(authUrl || validationUrl || needsCode || isValidationRequired || isAuthError);
  return {
    matched,
    authUrl,
    validationUrl,
    needsCode,
    isValidationRequired,
    isAuthError,
    excerpt: clean.slice(0, 320)
  };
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
  const { _stepUsage, _stderr, ...rest } = msg;
  return rest;
}

function applyStreamEventToMsg(ctx, type, payload, targetCliContainer = null) {
  const { msg } = ctx;
  const cliTarget = targetCliContainer || ctx.conv;
  if (!Array.isArray(msg.blocks)) msg.blocks = [];
  if (!Array.isArray(msg.tools)) msg.tools = [];
  if (!msg._stepUsage) msg._stepUsage = {};
  const blocks = msg.blocks;

  if (type === 'agy' && payload?.event) {
    const event = payload.event;
    if (event.event === 'init') {
      if (event.conversation_id && cliTarget) {
        if (typeof cliTarget.onCliConvId === 'function') cliTarget.onCliConvId(event.conversation_id);
        else cliTarget.conversationId = event.conversation_id;
      }
      if (event.init?.model) msg.model = event.init.model;
      if (event.init?.cwd && cliTarget && !cliTarget.cwd) cliTarget.cwd = event.init.cwd;
      msg.statusText = '模型思考中...';
    } else if (event.event === 'step_update' && event.step_update) {
      const su = event.step_update;
      if (su.conversation_id && cliTarget) {
        if (typeof cliTarget.onCliConvId === 'function') cliTarget.onCliConvId(su.conversation_id);
        else if (!cliTarget.conversationId) cliTarget.conversationId = su.conversation_id;
      }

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
        msg.statusText = su.state === 'ACTIVE' ? `正在执行 ${tool.name}...` : '分析工具结果...';
      }
    } else if (event.event === 'result' && event.result) {
      const r = event.result;
      if (r.conversation_id && cliTarget) {
        if (typeof cliTarget.onCliConvId === 'function') cliTarget.onCliConvId(r.conversation_id);
        else cliTarget.conversationId = r.conversation_id;
      }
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

module.exports = {
  DEFAULT_MODELS,
  findAgyBinary,
  getBrainDir,
  getAgyVersion,
  fetchQuotaStatus,
  getCliDiagnostics,
  listModels,
  discoverSkills,
  discoverActiveRules,
  getWorkspaceHierarchyDirs,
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
  validatePreviewPath,
  readFilePreview,
  runQuickShell,
  searchWorkspaceFiles,
  listWorkspaceDirectory,
  searchConversationsFullText,
  searchConversationsFullTextAsync,
  invalidateSearchIndex,
  scanCliConversations,
  loadCliTranscript,
  findSwarmDirForConversation,
  inspectWorkerTranscriptSummary,
  parseBoardJsonl,
  getOrchestrationState,
  getWorkerTranscript,
  steerOrchestration,
  getAssistantPlainText,
  recomputeMsgUsage,
  sanitizeMsgForWire,
  applyStreamEventToMsg,
  extractSlashCommandName,
  isSlashCommandPrompt,
  isCliLocalSlashCommand,
  stripAnsi,
  detectAuthSignal,
  AgyRunner
};

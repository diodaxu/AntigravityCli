const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawn, spawnSync } = require('child_process');

const ROOT_DIR = __dirname;
const IS_WIN = process.platform === 'win32';

function readPackageJson() {
  const pkgPath = path.join(ROOT_DIR, 'package.json');
  return JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
}

function getElectronBinaryPath() {
  const electronDir = path.join(ROOT_DIR, 'node_modules', 'electron');
  const pathFile = path.join(electronDir, 'path.txt');
  if (!fs.existsSync(pathFile)) {
    return null;
  }
  const relExec = fs.readFileSync(pathFile, 'utf8').trim();
  if (!relExec) {
    return null;
  }
  const distDir = process.env.ELECTRON_OVERRIDE_DIST_PATH || path.join(electronDir, 'dist');
  const execPath = path.join(distDir, relExec);
  return fs.existsSync(execPath) ? execPath : null;
}

function getMissingDependencies(pkg) {
  const missing = [];
  if (!getElectronBinaryPath()) {
    const hasElectronPkg = fs.existsSync(path.join(ROOT_DIR, 'node_modules', 'electron', 'package.json'));
    missing.push(hasElectronPkg ? 'electron (缺少可执行文件，可能未完成安装脚本)' : 'electron');
  }
  const deps = Object.keys(pkg.dependencies || {});
  for (const name of deps) {
    const depPkg = path.join(ROOT_DIR, 'node_modules', ...name.split('/'), 'package.json');
    if (!fs.existsSync(depPkg)) {
      missing.push(name);
    }
  }
  return missing;
}

function runNpm(args, stdio = 'inherit') {
  if (IS_WIN) {
    return spawnSync('cmd.exe', ['/d', '/s', '/c', `npm ${args.join(' ')}`], {
      cwd: ROOT_DIR,
      stdio
    });
  }
  return spawnSync('npm', args, {
    cwd: ROOT_DIR,
    stdio
  });
}

function isNpmAvailable() {
  const res = runNpm(['--version'], 'ignore');
  return !res.error && res.status === 0;
}

function askYesNo(promptText) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });
    let answered = false;

    const ask = () => {
      rl.question(promptText, (input) => {
        const val = input.trim().toLowerCase();
        if (val === '' || val === 'y' || val === 'yes') {
          answered = true;
          rl.close();
          resolve(true);
        } else if (val === 'n' || val === 'no') {
          answered = true;
          rl.close();
          resolve(false);
        } else {
          console.log('请输入 Y（自动安装）或 N（取消）。');
          ask();
        }
      });
    };

    rl.on('close', () => {
      if (!answered) {
        resolve(false);
      }
    });

    ask();
  });
}

function launchElectron(electronBin, extraArgs, detached) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;

  if (detached) {
    const child = spawn(electronBin, ['.', ...extraArgs], {
      cwd: ROOT_DIR,
      env,
      detached: true,
      stdio: 'ignore'
    });
    child.unref();
    return 0;
  }

  const res = spawnSync(electronBin, ['.', ...extraArgs], {
    cwd: ROOT_DIR,
    env,
    stdio: 'inherit'
  });
  if (res.error) {
    console.error(`[错误] 启动 Electron 失败: ${res.error.message}`);
    return 1;
  }
  return typeof res.status === 'number' ? res.status : 0;
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const detached = rawArgs.includes('--detached');
  const electronArgs = rawArgs.filter((arg) => arg !== '--detached');

  let pkg;
  try {
    pkg = readPackageJson();
  } catch (err) {
    console.error(`[错误] 无法读取 package.json: ${err.message}`);
    process.exitCode = 1;
    return;
  }

  let missing = getMissingDependencies(pkg);
  if (missing.length > 0) {
    const hasLockFile = fs.existsSync(path.join(ROOT_DIR, 'package-lock.json'));
    const installCmd = hasLockFile ? 'npm ci' : 'npm install';

    console.log('==================================================');
    console.log('  Antigravity Desktop - 缺少运行依赖');
    console.log('==================================================');
    console.log('');
    console.log('检测到以下依赖尚未安装完整，程序暂时无法启动:');
    for (const item of missing) {
      console.log(`  - ${item}`);
    }
    console.log('');

    if (!isNpmAvailable()) {
      console.error('[错误] 未检测到 npm，无法自动安装依赖。');
      console.error(`请先安装 Node.js 18+ (https://nodejs.org/)，再在此目录执行: ${installCmd}`);
      process.exitCode = 1;
      return;
    }

    const shouldInstall = await askYesNo(`是否立即自动安装依赖 (${installCmd})？[Y/n]: `);
    if (!shouldInstall) {
      console.log('');
      console.log(`已取消自动安装。如需手动安装，请在此目录执行: ${installCmd}`);
      process.exitCode = 2;
      return;
    }

    console.log('');
    console.log(`正在执行 ${installCmd}，请稍候...`);
    console.log('');

    const installRes = runNpm([hasLockFile ? 'ci' : 'install'], 'inherit');
    if (installRes.error || installRes.status !== 0) {
      console.error('');
      console.error(`[错误] 依赖安装失败 (退出码: ${installRes.status ?? 'unknown'})。`);
      console.error(`请检查网络连接后重试，或在命令行手动执行: ${installCmd}`);
      process.exitCode = 1;
      return;
    }

    missing = getMissingDependencies(pkg);
    if (missing.length > 0) {
      console.error('');
      console.error('[错误] 安装命令已结束，但仍缺少以下依赖:');
      for (const item of missing) {
        console.error(`  - ${item}`);
      }
      if (missing.some((item) => item.startsWith('electron'))) {
        console.error('提示: 若 Electron 下载脚本被拦截，可尝试手动执行: node node_modules/electron/install.js');
      }
      process.exitCode = 1;
      return;
    }

    console.log('');
    console.log('依赖安装完成，正在启动 Antigravity Desktop...');
  }

  const electronBin = getElectronBinaryPath();
  if (!electronBin) {
    console.error('[错误] 未找到 Electron 可执行文件。');
    process.exitCode = 1;
    return;
  }

  process.exitCode = launchElectron(electronBin, electronArgs, detached);
}

main().catch((err) => {
  console.error(`[错误] 启动失败: ${err && err.message ? err.message : err}`);
  process.exitCode = 1;
});

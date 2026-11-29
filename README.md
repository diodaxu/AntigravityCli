# Antigravity Desktop & Mobile Workbench (`v2.0.0`)

基于 Electron 与 Node.js 构建的 **Antigravity CLI (`agy`)** 全功能桌面工作台与原生安卓手机遥控套件，支持多会话后台并发、`/swarm` 多智能体编排、旁路侧边聊天（Side Chat）、工作区目录树与 Git 分批提交审阅、手机端原生 Android APK + Web OTA 热更新，以及局域网 / Cloudflare 隧道并发容灾重连。

---

## 核心功能特性

### 1. Electron 桌面工作台
- **多会话后台并发与排队续发**：每个对话独立维护进程状态，切换或新建对话不中断后台任务；运行期间支持继续输入并自动加入发送队列，上一轮完成后无缝续发，并触发桌面系统通知。
- **块级增量流式渲染 & 富 Markdown**：按真实时间顺序渲染「思考过程 → 回复文本 → 工具调用 → 后续回复」，流式更新仅刷新当前活跃块；内置 `highlight.js` 代码高亮、GitHub Callout（`[!NOTE]` / `[!TIP]` / `[!IMPORTANT]` / `[!WARNING]` / `[!CAUTION]`）、横向滚动表格与严格 HTML 消毒。
- **模型、上下文与额度监测**：
  - 分组可搜索模型选择器（支持 `★` 收藏常用模型），独立配置执行模式（`accept-edits` / `plan` / `auto`）与思考强度（`low` ~ `max`）。
  - 左下角常驻模型分组额度与 AI Credits 状态条（基于 `agy /usage` 与 `/credits`）；发送按钮左侧内置环形上下文占用仪表盘，支持点击查看缓存命中率并一键执行 `/compact`。
- **高效交互与全局检索**：`Ctrl+K` 打开全局命令面板与跨会话全文搜索，`Ctrl+F` 会话内高亮查找，`/` 调用 CLI 指令、本地 Skills 与 Prompt 模板，`@` 补全工作区文件，`Ctrl+V` 直接粘贴截图/文件并支持灯箱放大查看。

### 2. `/swarm` 多智能体编排 & 对话内极简子代理进度列表
- **一键开启编排模式**：底部工具栏支持开启「编排」，可自定义主协调模型与 Worker 执行模型（内置推荐 `Neon + Hydrogen` 预设），首条消息自动触发 `/swarm` 蜂群协作。
- **低噪音紧凑列表展示**：桌面端与手机端对话流内均嵌入极简子代理进度列表——默认折叠以保持主对话阅读连贯性，单行清晰展示每个子代理当前正在做什么（`working`）以及完成后做了什么（`done`）；按需点击任意一行即可展开详情、查看触达文件或直接向该子代理 `@name` 下发指令 / 停止任务。
- **全景拓扑面板**：可在右侧工作台「编排」Tab 或手机端「编排」抽屉查看完整成员状态、消息板动态与单个 Worker 完整执行轨迹。

### 3. 伴随侧边聊天（Side Chat）
- 点击顶部「侧边聊」或按 `Ctrl+Shift+L`（手机端点击顶栏气泡图标）即可打开独立旁路问答面板，**不中断主对话执行、不占用主队列、不污染主对话历史**。
- 支持「当前旁路 / 全局独立」作用域切换、自动摘录主对话近期上下文要点、独立模型选择，以及选中正文内容一键引用追问。

### 4. 工作区目录树、快捷终端与 Git 分批提交 / Diff 审阅
- **变更与 Git 工作区**（`Ctrl+J` 打开右侧面板）：自动汇总本会话修改的文件与实时 Git 状态，支持点击查看内联 Unified Diff、勾选部分文件暂存并分批 `git commit`、一键让 AI 审阅 Diff 生成提交说明（`AI 提交`）、执行 `git pull --rebase --autostash` 或单文件丢弃改动。
- **工作区目录树**：支持按目录层级浏览工作区文件、文件名实时搜索与文本/图片内容预览。
- **内置快捷终端**：无需消耗模型额度即可在当前工作区直接执行 `git status`、`npm test` 等命令，保留命令历史并支持将输出一键发给 AI 诊断。
- **Artifacts 与工具箱**：自动提取 `update_steps` 任务清单并扫描会话 `brain` 目录下的 Artifacts；集中查看 `agy` CLI 版本、MCP 服务、已安装插件、本地 Skills（支持查阅 `SKILL.md`）与自定义模板。

### 5. 原生 Android 客户端、Web OTA 热更新与并发容灾重连
- **原生 Android APK**（`android-app/`，构建产物位于 `dist/AntigravityMobile.apk`）：
  - 原生 Camera2 + ZXing 扫码与相册识码配对，支持 `antigravity://pair` 深度链接与局域网/公网二维码一键配对。
  - 支持多电脑主机集群切换与颜色标识、前台保活服务与后台完成通知、生物识别/锁屏应用锁、Android 系统分享菜单直传文件到电脑以及语音输入。
- **Web OTA 静默热更新**：Bridge 服务自动计算 `mobile-web/` 核心文件 SHA-256 指纹并与 APK 内置 `bundled-web-hash.txt` 比对；前端代码更新后，手机端无需重装 APK 即可在应用内完成界面热更新。
- **局域网 / Cloudflare 并发容灾重连**：每台主机可同时绑定「主地址（局域网 IP / Tailscale）」与「备用地址（Cloudflare Tunnel HTTPS）」，启动与断线时自动竞速探测与故障转移，离线期间保留本地缓存供只读浏览。

### 6. 安全防护机制
- **常量时间鉴权与防爆破**：使用 `crypto.timingSafeEqual` 校验配对 Token（支持桌面端一键重置作废旧会话）；针对同一来源 IP 实施滑动窗口限流（5 分钟内连续失败 15 次自动锁定 10 分钟）。
- **沙箱与路径隔离**：严格的 CORS Origin 白名单检查、文件预览/下载接口强制附加 `Content-Security-Policy: sandbox` 响应头，并通过 `validatePreviewPath` 阻止工作区目录穿越访问。
- **仓库敏感文件隔离**：`.gitignore` 严格排除 `node_modules/`、`dist/`、`bin/*.exe`、`bin/cloudflared*`、`*.keystore` / `*.pem` / `*.key`、`.env*` 与本地运行状态 `state.json`，避免二进制与密钥误入版本库。

---

## 快速开始

### 环境前置要求
- **Node.js 18+**（推荐 LTS）
- 已安装并登录 **Antigravity CLI (`agy`)**，确保命令行可直接执行 `agy --version`

### 1. 克隆仓库并安装依赖
```bash
git clone https://github.com/diodaxu/AntigravityCli.git
cd AntigravityCli
npm ci
```

### 2. 启动桌面工作台
- **命令行启动**：
  ```powershell
  npm start
  ```
- **Windows 双击启动**：
  - 无黑窗后台启动（推荐）：双击 `启动 Antigravity Desktop.vbs`
  - 批处理启动：双击 `start.bat`
- **仅启动手机遥控后台服务（无桌面窗口）**：
  ```powershell
  npm run mobile-server
  # 或同时开启 Cloudflare 临时公网隧道：
  npm run mobile-tunnel
  ```
  也可在 Windows 下直接双击 `start-mobile-bridge.bat` 或 `start-mobile-tunnel.bat`。

### 3. 可选：放置本地 `cloudflared`（公网隧道所需）
如需使用 Cloudflare 临时公网隧道（`--tunnel`）或固定 Named Tunnel，请从 Cloudflare 官方下载对应平台的 `cloudflared` 可执行文件并放到仓库 `bin/` 目录：
- Windows：`bin/cloudflared.exe`
- Linux / macOS：`bin/cloudflared`（需赋予可执行权限 `chmod +x bin/cloudflared`）

> [!NOTE]
> `bin/*.exe` 与 `bin/cloudflared*` 已被 `.gitignore` 严格忽略，仅保留在本地运行使用，不会被提交到 Git 仓库。

---

## 本地构建 Android APK

仓库已包含完整 Java 原生源码（`android-app/src/`）、资源（`android-app/res/`）以及 Apache-2.0 协议的 ZXing 依赖库（`android-app/libs/zxing-core-3.5.3.jar`）。

### 构建依赖
- **JDK 11+**（`javac.exe`、`jar.exe`、`keytool.exe`）
- **Android SDK API 34**（`platforms/android-34/android.jar` 及 `build-tools/34.0.0` 或更高版本）

构建脚本 `android-app/build-apk.ps1` 会按以下顺序自动探测工具链：
1. `JAVA_HOME` / `PATH` 中的 `javac` / `ANDROID_HOME` / `ANDROID_SDK_ROOT`
2. Android Studio 默认 SDK 路径（`%LOCALAPPDATA%\Android\Sdk`）
3. 本机已安装的 Unity Hub `AndroidPlayer` 内置 OpenJDK 与 Android SDK

### 执行构建
```powershell
npm run build:apk
# 或直接执行：
powershell -ExecutionPolicy Bypass -File .\android-app\build-apk.ps1
```
构建完成后会在 `dist/AntigravityMobile.apk` 生成已签名且通过 `apksigner verify` 校验的安装包（`dist/` 已被 `.gitignore` 忽略）。

### Android Keystore 签名说明
- 签名密钥位于本地 `android-app/antigravity-mobile.keystore`（**已被 `.gitignore` 严格忽略**，不会进入 Git 历史）。
- 如果本地不存在 `antigravity-mobile.keystore`，`build-apk.ps1` 会在首次构建时自动通过 `keytool` 生成一套新的本地签名密钥，以便后续在同一设备上进行版本升级覆盖安装。
- 如需保留固定签名或使用自定义口令，可通过环境变量 `AG_KEY_ALIAS`、`AG_KEYSTORE_PASS`、`AG_KEY_PASS` 覆盖默认值，并请自行备份妥善保管本地 `.keystore` 文件。

---

## 多机纯命令行无头部署

无需安装 Electron 桌面窗口，仅需 Node.js 18+ 即可将任意主机接入手机端统一管理：

- **Windows 开机自启后台任务**：
  ```powershell
  # 搭配 Tailscale 或 Cloudflare 固定域名隧道（重启不换地址）
  powershell -ExecutionPolicy Bypass -File .\deploy\install-windows-autostart.ps1 -Name "GPU-Workstation" -Port 3789 -PublicUrl "https://gpu1.yourdomain.com" -TunnelToken "<cf-token>"
  ```
- **Linux / GPU 服务器 `systemd` 常驻服务**：
  ```bash
  chmod +x deploy/start-headless.sh deploy/install-linux-systemd.sh
  ./deploy/install-linux-systemd.sh --name "Linux-GPU-01" --port 3789 --public-url "https://gpu1.yourdomain.com" --tunnel-token "<cf-token>"
  ```

---

## 常用快捷键（桌面端）

| 快捷键 | 功能 |
| :--- | :--- |
| `Enter` / `Shift+Enter` | 发送消息 / 换行（可在设置中改为 `Ctrl+Enter` 发送） |
| `Ctrl + N` | 新建对话（不中断后台任务） |
| `Ctrl + K` | 打开全局命令面板 & 跨会话全文搜索 |
| `Ctrl + F` | 在当前对话内查找关键词 |
| `Ctrl + B` | 收起 / 展开左侧对话列表 |
| `Ctrl + J` | 打开 / 收起右侧工作台面板（Git / 目录树 / Artifacts / 编排 / 工具箱） |
| `Ctrl + Shift + L` | 打开 / 收起右侧伴随侧边聊天（Side Chat） |
| `Ctrl + ,` | 打开设置弹窗 |
| `Ctrl + /` | 查看快捷键说明 |
| `Esc` | 关闭弹窗 / 双击停止当前对话生成 |

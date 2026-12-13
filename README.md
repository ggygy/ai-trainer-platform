# 训练师备考平台 · AI Trainer Prep

人工智能训练师（三级）备考：官方真实题库（理论 900 题 + 官方模拟卷 190 题 + 实操 40 题）、
全真模考加权判分、实操答案核对。有桌面应用和网页版两种形态，内容与数据相同。

## 网页版（手机 / 电脑浏览器）

不需要安装，打开网址就能用。部署后的地址：<https://ggygy.github.io/ai-trainer-platform/>
（`.github/workflows/pages.yml` 在推送到 `main` 后自动部署，见下方「部署」）。

- 理论刷题、模拟考试、实操作答与答案核对都有；学习数据保存在当前浏览器里，换设备前先到「成绩错题」导出，在新设备上导入。
- 代码题直接在浏览器里运行 Python，不用装 Python 和 Jupyter：在下划线处填空（括号引号自动配对、粘贴进来的多行代码并成一行、
  「下一个没填的」直接跳空；手机上点空位，从底部输入条里填），点「从头运行」看输出，再点「检查答案」
  逐空核对（填错、没填、运行报错会定位到具体的空）。也可以把在自己电脑的 Jupyter 里做完的 `.ipynb` 交进来核对。
- 第一次做代码题要下载 Python 运行环境和这道题的素材（每题 20～142MB，下载过一次就留在浏览器里，之后不再下载）。
  电脑端打开题目会自动准备（超过 100MB 的 3.2.1、3.2.4 要自己点）；手机端点「运行验证」才开始下载。
- 3.2.1、3.2.4（约 142MB 的模型）和 2.2.1（15 万行数据）建议用电脑做；手机上能跑，只是慢。
- 网页托管在 GitHub Pages，大陆网络下可能打开很慢或一时打不开；能打开但资源下载很慢或失败时，在「运行资源地址」里
  （电脑端在左侧栏底部，手机端在右上角）换成能访问的资源目录地址，也可以直接打开带参数的地址：`…/?assets=https://你的资源目录/`。
- 手机上可以从浏览器菜单「添加到主屏幕」，像 App 一样全屏使用。

### 部署（维护者）

- 网页：推送到 `main` 后由 `.github/workflows/pages.yml` 只构建 `web/` 并发布到 GitHub Pages。
  部署在子路径（`/<仓库名>/`），仓库变量 `BASE_PATH` 可覆盖；换一个仓库部署时，首次要在它的 Settings → Pages 里
  把 Source 选为 **GitHub Actions**。
- 运行时资源（Pyodide、库、各题素材与模型，约 340MB）不在仓库里，存在 GitHub Release `web-assets-v1`，由维护者在本机生成并上传一次：

  ```bash
  node scripts/web-assets.mjs sync --materials "<人工智能训练师三级上网素材 目录>"
  node scripts/web-assets.mjs publish        # 传到 GitHub Release web-assets-v1；--dry-run 先看会传什么
  ```

  上传后素材与模型就是公开可下载的（仓库是 public），所以由维护者决定何时上传。资源内容变了（题目素材、Pyodide 版本）
  重跑这两步并推送代码（清单 `web/src/data/web-assets.json` 随代码提交）：Release 里的文件名带着内容哈希，重复上传只传变过的文件。
- Release 只是存放的地方，它的附件不带跨域头，浏览器不能直接下载。所以每次部署时 `pages.yml` 会用
  `node scripts/web-assets.mjs fetch` 把资源取回来放进站点的 `assets/` 目录，随网页一起发布（站点因此约 330MB）。
  Release 里缺文件时部署会失败，不会发布一个取不到资源的站点。
- 想把网页放到别的静态空间（国内访问更快）：`BASE_PATH=/ npm run build:web`，再 `node scripts/web-assets.mjs fetch --to dist-web/assets`
  （本地有 `.web-assets/` 时用 `WEB_ASSETS=1 npm run build:web` 也可以），把整个 `dist-web/` 上传过去。
  只想换资源地址的话，把 `.web-assets/` 原样的目录结构放到任意静态空间，在界面里填上它的地址。

## 桌面应用：下载安装

Tauri 2 桌面应用：内置 Python 环境检测 / 安装辅助与应用内 Jupyter，适合在自己电脑上完整地跑实操题。
每次推送到 `main` 会自动构建并发布新版本，到 [Releases](../../releases) 页面下载最新的安装包。

**macOS**：按芯片选包——Apple Silicon（M 系列）用 `*_aarch64.dmg`，Intel 芯片用
`*_x64.dmg`（终端 `uname -m` 输出 `arm64` → aarch64，`x86_64` → x64）。配置了 Apple 签名
Secrets 的构建已做 Developer ID 签名 + 公证，下载后可直接打开。早期/未签名的版本会被
Gatekeeper 拦截并提示
「已损坏，无法打开」——把 App 拖入「应用程序」后，在终端执行一次：

```bash
xattr -cr "/Applications/AI Trainer Prep.app"
```

之后即可正常打开（只需一次）。注意：新版 macOS 上「右键 → 打开」已不能绕过该拦截。

**Windows**（`*_x64-setup.exe`）：未做代码签名，SmartScreen 弹出时点「更多信息 → 仍要运行」。

## 应用内更新

v0.4.0 起支持应用内自更新：侧边栏底部「检查更新」可自动下载并安装新版本
（下载 → 验签 → 安装 → 重启，全程无需浏览器），启动时也会静默检查并在发现新版时提示。
更新源为 GitHub Releases（minisign 签名校验）；网络不佳或下载失败时可在更新弹窗里
直达 Releases 页手动下载。v0.4.0 之前的版本需要手动安装一次 v0.4.0+，此后即可应用内更新。

## 发版流程（桌面应用）

- **日常快照**：push 到 `main` 自动构建 Pre-release（tag `v版本-日期-sha`），用于随时尝鲜；
- **正式发版**：GitHub → Actions → 「发布版本」→ 输入版本号（如 `0.2.0`）→ 自动写入
  package.json / tauri.conf.json / Cargo.toml、打 tag `v0.2.0`、构建 macOS 双架构
  （aarch64 / x64）+ Windows 安装包，并发布
  **正式 Release（Latest 标记，非预发布）**——安装包文件名与产物的版本号随之真正更新。

## 开发

项目结构、常用命令、领域要点与约定见 [AGENTS.md](AGENTS.md)；
关键技术选型的「为什么」见 [docs/adr/](docs/adr)。

```bash
npm install
npm run tauri dev   # 桌面应用开发调试
npm run dev:web     # 网页版开发调试（http://localhost:5173，手机同一局域网访问加 -- --host）
npm run test:ui     # 桌面应用 10 场景 E2E（需 npm run dev 在 1420）
npm run test:full   # 全真模考完整回归（190 题全卷）
npm run test:web    # 网页版 E2E（电脑 8 场景；-- --mobile 手机 5 场景）
npm run test:grade  # 实操核对逻辑的自动检查
```

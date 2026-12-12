# 0019 · 纯网页版：第二个构建目标 + 浏览器 Python 运行时

- 状态：已接受
- 日期：2026-12-08

## 背景

桌面应用（[0001](0001-tauri-react-stack.md)、[0005](0005-jupyter-iframe-embed.md)、[0014](0014-uv-managed-python.md)）
依赖本机的 Python / Jupyter，换一台电脑或用手机就没法练。需求是「去除本地依赖、纯网页运行、手机 H5 与电脑都能用」，
同时明确**桌面应用原样保留**（已有用户、应用内更新链路、离线可用的 Jupyter 都不能动）。

难点在 20 道实操代码题：要在浏览器里跑 pandas / scikit-learn / xgboost / matplotlib / onnxruntime / opencv，
还要读各题的素材与模型（最大的 98MB），并按官方口径核对输出。

## 决策

- **同一个 npm 包的第二个构建目标**：`web/` 作为 Vite 的另一个 root，别名 `@app/*` 指向 `src/*`，
  对 Tauri 模块的引用指向空实现（`isTauri()` 恒为 false）。页面、数据、store、核对逻辑全部共用，不复制代码。
- **Python 用 Pyodide（314.0.8，CPython 3.14.2）**，跑在模块 Worker 里；整个应用只有一个运行时实例，换题不换线程。
  桌面版的兼容垫片 `runtime-prelude.py` 两边共用（可重复执行）。
- **onnxruntime 用桥接**：Python 侧放一个同名的垫片模块，`run()` 按「模型 + 输入的 sha256」查缓存，未命中就抛
  `_NeedInference`，由另一个 Worker 用 onnxruntime-web（单线程 wasm）算完放进缓存，再把这一格从头重放。
  模型文件只下载到推理线程，不写进虚拟文件系统。
- **核对内核只有一套**（[0021](0021-practical-check-model.md)）：静态逐空比对不依赖 Python，任何设备即时可得；
  运行结果整理成与导入 .ipynb 相同的结构后走同一个 `mergeRun`。
- **静态资源不进仓库**：Pyodide、库、素材、模型约 340MB，由 `scripts/web-assets.mjs sync` 在本机整理成资源目录，
  `publish` 传到 GitHub Release `web-assets-v1` 存放。运行时按固定优先级取：本机缓存 → 与应用放在一起的资源目录
  （或用户自己填的地址）→ 公开镜像（Pyodide 核心与库、onnxruntime-web）。每个文件核对大小与 sha256，
  15 秒卡住即换来源。地址可在界面里换（`?assets=` 也可）。
- **来源顺序不交给探测**：启动时的探测只用来给同级的几个镜像排先后、把完全连不上的来源往后放。
- 纯 Python 包（openpyxl、imbalanced-learn 等）把 wheel 解包到 `sys.path`，不用 micropip。
- 部署：`.github/workflows/pages.yml` 只构建 `web/` 发到 GitHub Pages；资源由人手动 `publish` 到 Release `web-assets-v1`，
  部署时再由 `fetch` 取回来，随站点一起发布到 `assets/` 下（与页面同源）。

放弃的方案：

- 自建 Python 服务（JupyterHub / Binder 之类）：要服务器与持续费用，不能离线，数据要出本地设备。
- Brython / Skulpt：没有科学计算栈，题目跑不起来。
- 把运行时和素材打进仓库或安装包：体积太大，且素材与运行时的更新节奏和代码不同。
- micropip 装包：要联网解析依赖，慢（0.1–4.7 秒），且发行版里没有的包照样要自己带。
- 让运行时直接从 GitHub Release 下载素材：Release 的附件不带跨域头，浏览器读不了（上线后实测，见「修订」）。

## 后果

- 正面：手机与电脑打开网址就能做代码题并核对，无需安装；核对口径与桌面版、离线脚本完全一致；
  桌面应用零改动（只增了共享的核对卡片与可选的 store 字段）。
- 负面：首次打开每题要下载 20～142MB（缓存后不再下载），手机上内存吃紧——超过 100MB 的题不自动下载，
  重的题提示建议用电脑；大陆访问 GitHub 与 jsDelivr 不稳定（实测 github.com 连接超时、jsDelivr 时快时慢），
  所以资源地址必须可换，最稳的是把资源目录放到国内能直连的静态空间；浏览器里的库版本由 Pyodide 发行版决定，
  与桌面环境的版本不同，模型指标会有小出入（核对项因此区分「官方」与「参考实跑值」）；此后要同时维护
  桌面版（Jupyter 内核）与网页版（Pyodide）两套执行环境，靠同一份核对项兜底。

## 修订

- 2026-12-12（上线当天）：最初把发布资源的 GitHub Release 当作运行时的最后一个来源（构建时用 `VITE_ASSETS_RELEASE` 指定地址），
  本机连不上 github.com，发布前没能实测。上线后用无头浏览器实测：Release 附件的响应**不带跨域头**，`fetch` 读不了
  （同一地址 `no-cors` 能通，说明是跨域被拒而不是网络不通）；GitHub Pages 自身的响应带 `access-control-allow-origin: *`。
  于是把 Release 降为单纯的存储：`pages.yml` 部署时用 `web-assets.mjs fetch` 把资源取回来、还原成目录结构，
  放进站点的 `assets/` 随网页一起发布，运行时不再有 Release 这个来源。代价是站点从几 MB 变成约 330MB、
  每次部署多取回一次资源，换来的是不依赖任何跨域配置。同日实测本机到 github.io 只有约 1KB/s，
  大陆网络的可达性问题仍在，所以「运行资源地址」必须一直可换。

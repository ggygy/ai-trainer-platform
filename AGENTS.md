# AGENTS.md — 人工智能训练师（三级）备考平台

面向在本仓库工作的 AI 编码代理（与人类协作者）的项目说明。

## 项目是什么

人工智能训练师（三级）职业技能考试的学习 + 模拟考试桌面应用，Tauri 2 形态。
核心特色：官方真实题库（理论 900 题 + 官方模拟卷 190 题含官方答案 + 实操 40 题）、
实操参考答案对照、Python 依赖环境检测/安装辅助、应用内 Jupyter Notebook 运行实操题。
另有纯网页版（`web/`，手机 H5 与电脑浏览器都能用）：不带任何本地依赖，复用同一套页面、数据与 store；
桌面应用原样保留，两者是同一个 npm 包的两个构建目标。

## 常用命令

```bash
source ~/.cargo/env && export PATH="$HOME/.nvm/versions/node/v22.12.0/bin:$PATH"  # 本机需要
npm run dev            # 仅前端（vite，端口 1420，浏览器可用，Tauri API 走 mock）
npm run tauri dev      # 完整桌面应用（首次编译较慢，rsproxy 镜像已配置在 ~/.cargo/config.toml）
npm run build          # tsc（严格模式）+ vite 生产构建 —— 交付前必跑
npm run test:ui        # playwright-core + 系统 Edge 无头 E2E（10 场景，需 vite dev 已在 1420 运行；T5 含实操核对，T8 含导出 / 导入）
npm run test:full      # 全真模考完整回归：导入答案→官方卷 190 题全答→判分 100→落库（同样需 vite dev）
npm run grade -- <文件>  # 实操答案离线核对：.ipynb / Jupyter 导出的 HTML / 简答 .txt / 桌面版导出的 JSON（--help 看全部选项）
npm run test:grade     # 实操核对逻辑的自动检查（84 项，含学习数据导入导出；纯静态，-- --run 另在本机环境实跑 1.1.1 的两个样例）
npm run dev:web        # 纯网页版 dev（vite，端口 5173；手机在同一局域网访问加 -- --host）
npm run build:web      # 网页版类型检查 + 生产构建 → dist-web/（部署在子路径时 BASE_PATH=/repo/ npm run build:web）
npm run preview:web    # 预览 dist-web（端口 4173）
npm run test:web       # 网页版 E2E（电脑 1440×900，8 场景，需 dev:web 已在 5173 运行）；npm run test:web -- --mobile 跑手机 390×844 的 5 个场景
cd src-tauri && cargo check   # Rust 侧类型检查
```

注意：`npm run dev` / `npm outdated` 等所有 node 命令都必须先把 nvm 的 node 加入 PATH（见上）。

## 代码地图

```
src/
  data/                  # 全部内容数据（JSON），改动后无需改组件
    theory.json          # 理论 900 题 {judge[300], single[300], multi[300]}；single/multi options 为 [字母,文本] 对
    mock190.json         # 官方模拟卷 190 题（第5部分），含官方答案；options 是纯文本数组（字母按序号生成）
    aiAnswers.json       # AI 生成的 900 题参考答案 {a: 答案, c: high|medium|low 置信度}
    practicalAnswers.json# 实操 40 题官方参考答案，键 "2.2.1"；3.2.5 的代码取自官方题干，第（2）部分官方未给
    content.ts           # 题组/依赖清单/考试信息/文案常量；理论学习树与课程由下列三个文件组装
    syllabus.json        # 官方《认定要素细目表》：5 大项/21 章节/300 细目点带分值（scripts/build-syllabus.mjs 生成）
    questionTags.json    # 900 题的章节标签（scripts/tag-questions.mjs 关键词+细目点名匹配）
    lessons.json         # 21 篇章节讲义（每章 2500+ 字：本章定位/逐细目点讲解/易考点/对比记忆，均为提炼编写非官方原文；细目点清单用官方原文渲染）
    practicalNotebooks.json # 实操核对规格（scripts/practical/ 生成后入库）：20 道代码题的模板单元格、所需包与素材
    practicalBlanks.json  # 每个空的参考写法与等价写法
    practicalExpected.json# 参考答案的实跑输出 + 应生成的结果文件 + 运行核对项（取值即官方预期）
    practicalPoints.json  # 简答评分要点：按答题卷栏目分组，带官方评分口径（答对 N 点即可 / 小数点后 N 位正确）
    practicalDocs.json    # 4.x 填空模板（每空的参考写法、识别关键词、区分词）与其余题的答题卷字段
    datasets/             # 3.1.x 的 Excel 数据集（列式 JSON，3.1.3 约 860KB）
  lib/
    api.ts               # Tauri invoke 封装；isTauri() 为 false 时全部走浏览器 mock；Store 数据模型类型
    store.ts             # zustand + persist 全局状态（localStorage "atp.store.v1"，信封格式）；写状态必须走 action；practice[key].check 与 practicalFills 存实操核对结果与填空
    backup.ts            # 学习数据的导出 / 导入（成绩报告页）：parseBackup 读文件、mergeBackup 并进现有数据（不清空）
    answers.ts           # 答案源合并：用户导入 > AI 参考（refAnswer，纯函数）
    questions.ts         # 按错题 key（j/s/m/oj/os/om+序号）反查题干/选项/答案/考点（答题回顾与错题展开共用）
    updater.ts           # 应用内更新封装（plugin-updater）：检查/下载进度/重启；APP_VERSION 取自 package.json
    text.ts              # 文本归一化（norm / plain），题库比对与实操核对共用
    notebook/            # 代码题核对：template 解析模板 → cloze 逐空提取 → compare 逐空比对 → grade 判分并与运行结果合并；import 读 .ipynb / 导出的 HTML；expected 运行核对项
    shortanswer/         # 简答 / 填空核对：keys 提取关键词、match 要点对照（要点名、数值、关键词、相似度、区分词）、score 按官方口径估分
    practical/specs.ts   # 实操核对规格数据的唯一入口（判分逻辑是纯函数，不 import JSON，规格由调用方传入）
    practical/records.ts # 核对结果在 store 里的类型（practice[qKey].check：short / fills / code 三种，可并存）
  pages/                 # 8 个页面组件；深链接 ?page=<id>&paper=official&group=2.2&idx=0&ref=1
                         # 共享页面是手机优先 + lg:（≥1024px）电脑布局；Dashboard / Guide / PracticalTrain 带 web 可选属性，网页版里隐藏本机环境相关入口
  components/            # ui.tsx 基础件、exam-ui.tsx 考试件、ExamReview 答题回顾（考后逐题对照/错题展开/场次回看共用）、Sidebar（底部含检查更新入口）、UpdateModal 更新弹窗
    practical/           # 实操页的核对卡片：ShortAnswerCheck 要点核对（含 AnswerPrompt 答题卷要求）、OutlineFill 填空、NotebookImportCheck 导入 .ipynb / HTML、DatasetTable 数据集（按需加载）、check-ui 共用小件
src-tauri/src/commands/  # mod.rs 平台原语（shell_command：mac=zsh 登录壳 / win=cmd /C + CREATE_NO_WINDOW）
                         # env.rs 环境检测/安装（Python 优先 uv 托管：~/.local/bin/uv → uv python 3.13 → 应用专属 venv（mac ~/Library/Application Support/AI Trainer Prep/venv），检测/安装/Jupyter 一律 venv 优先，uv 失败回退系统 pip；（Python 候选探测：mac=python3，win=python→py -3→常见安装目录全路径回落；PEP 668 失败自动加 --break-system-packages；install_python 可应用内装 Python：win=winget/python.org 静默装、mac=下载官方 pkg 开图形安装器）
                         # jupyter.rs 子进程起停（端口 8889，stderr 流式解析 token；win 停止用 taskkill /T 杀进程树）
scripts/ui-test.mjs      # E2E 测试（选择器若因 UI 改动失效需同步更新）
scripts/mock-full.mjs    # 全真模考完整回归（190 题全卷）
scripts/grade-practical.ts      # 实操答案离线核对 CLI（--run 用应用环境实跑并核对输出）
scripts/practical/              # 规格生成脚本（build-*.ts/py）、人工维护的覆盖项（*-overrides.json、expected-checks.json）、run-notebook.py、grade-fixtures.ts
scripts/fixtures/               # 核对逻辑的夹具（来源与预期见其中 README.md）
scripts/tsconfig.json   # scripts/ 下 TS 的类型检查配置（npm run test:grade 会跑 tsc -p scripts）
web/                     # 纯网页版（第二个构建目标，不带 Tauri 运行时）；对桌面应用只增不改
  vite.config.ts         # root=web/；别名 @app/* → src/*、@tauri-apps/* → web/src/lib/tauri/*（空实现）；产物在 dist-web/
  tsconfig.json          # 继承根配置，paths 只多 @app/*
  src/App.tsx            # 外壳与路由：地址栏参数 = 页面状态（pushState / popstate），页面组件原样复用 src/pages
  src/lib/route.ts       # Route 与 parseRoute / toSearch（参数含义同桌面深链，网页版另加 ?chapter=）
  src/components/WebNav.tsx # 电脑端侧栏（没有环境助手与更新入口）+ 手机顶栏与底部 tab
  src/pages/PracticalWeb.tsx # 实操作答页：题目要求 + 简答 + 核对卡片 + 代码模板（只读）+ 上/下一题
  src/lib/tauri/         # Tauri 各模块在网页里的空实现（isTauri() 恒为 false，正常走不到）
  scripts/ui-test.mjs    # 网页版 E2E（电脑 / --mobile），夹具与桌面版共用 scripts/fixtures/
```

## 架构决策记录（ADR）

重大技术选型的「为什么」见 `docs/adr/`（README.md 有索引）：技术栈、数据层无数据库、
答案三级分层判分、Rust 子进程策略、Jupyter iframe、查询参数路由、E2E 方案、PEP 668 处理。
改架构前先读对应 ADR；推翻某条决策时新增编号 ADR 并在旧文件标注「已被取代」，不删除旧文件。

## 领域要点（改内容前必读）

- 真实考试：理论 90 分钟 190 题（140 单选/10 多选/40 判断）；实操 120 分钟 8 题组 40 题抽题；双科 60 分及格。
- 官方分值权重在 mock190.meta.scores（判断/单选 0.5、多选 1），官方全真卷按此计百分制。
- 判分优先级：用户粘贴导入（answerKey）> AI 参考答案（aiAnswers）；AI 置信度 low 的判分仅供参考。
- 答案导入格式是全真卷连续编号 1-190（判断 1-40 填 √/×、单选 41-180、多选 181-190），解析器按区间拆节存入 answerKey.judge/single/multi；官方全真卷判分始终用卷内官方答案，不受导入影响。
- 刷题统计口径（store.theoryDone）：非官方卷中**实际作答过**的题 + 理论学习页例题；官方卷 190 题不属于 900 题库，不计入。首页统计卡/今日任务/连续学习均由 store 真实推导，勿再硬编码演示数据。
- 实操素材目录：`~/Desktop/codeing/AI/人工智能训练师三级上网素材`（Store.materialDir，可在环境助手更改）。
- 源资料在上层目录 `../`（题库 docx、认定要素细目表、实操答案 PDF 等），不属于本仓库。
- 实操核对：简答只按参考答案里写明的官方口径估分，没写口径的只统计覆盖了几条；换了说法的由本人手动改判，参考原文始终可展开。
  3.2.5 第（2）部分官方没给参考答案，要点清单里那一栏标了 `unofficial`。4.x 填空各空的句式几乎一样，
  靠「区分词」区分，答案里一个区分词都没有时至多算「可能已覆盖」。判分逻辑不 import JSON，规格数据只从 `lib/practical/specs.ts` 取。

## 约定与坑

- **React.StrictMode 下 effect 会跑两遍**：任何写状态 / 发请求的 mount-effect 必须加 ref 守卫（见 TheoryExam ResultScreen）；zustand 不解决双跑，守卫仍必需。
- **状态读写只走 `lib/store.ts`**：组件用 `useStore()` 订阅、`useStore.getState().action()` 写入，禁止直接读写 localStorage；E2E 读 localStorage 时注意 persist 信封（`parsed.state ?? parsed`）。
- **不要嵌套 button**（Btn 里再套 button 会触发 React DOM 告警），卡片可点击区域用 div + onClick。
- **TS 严格模式 + noUnusedLocals**：未使用的 import 会直接构建失败；theory.json 需要 `as unknown as` 类型断言（JSON 推导出 string[][]）。
- **样式只用 index.css @theme 里的 token**（bg/surface/ink1-3/accent/ok/warn/bad 及 -soft 变体、radius-card），不要硬编码色值（inkwell 深色终端区除外）。
- UI 文案全部中文；数字用等宽字体（font-mono）。
- 深链接参数是正式功能，改动页面初始状态逻辑时保持兼容。
- 浏览器 mock 与 Tauri 真机行为有差异（安装/Jupyter 是假数据）；涉及 Rust 命令的改动需在 `npm run tauri dev` 真机里人工验证。
- **实操页加卡片**：核对卡片（`components/practical/`）都挂在同一处，不是对应题型的要自己返回 null，否则别的题也会渲染出空卡片。
  同一父节点下的 key 不能重复（切题时靠 key 重置内部状态，所以 key 带种类前缀）。E2E 的 T5 用
  `page.locator("textarea")` / `page.locator("select").first()` 定位简答区和切题下拉，实操页上不要再加 `<textarea>`；
  新加的 `<select>` 只能出现在特定题型里（数据集卡片只在 3.1.x）。
- 考试交卷写历史的 effect 有 savedRef 守卫，重构时不要丢。
- **整页不滚动**：`html/body/#root` 都是 100% 高，每个页面在自己的区域里滚动（`h-full overflow-y-auto`）。
  给会滚动的卡片再包一层容器时，容器必须是 flex（`lg:flex`）—— 普通块级 div 不会把行高传给卡片，
  卡片会撑破整页，而功能断言发现不了（两套 E2E 的 `noScroll` 就是防这个）。
- **响应式断点**：共享页面写手机优先的默认样式，电脑布局一律用 `lg:`（≥1024px）。桌面应用窗口下限是 1180px，
  所以 `lg:` 以下的样式只影响网页版；桌面版表现不变靠 `npm run test:ui` 回归。手机端只在特定尺寸出现的元素
  用 `lg:hidden` / `hidden lg:flex`，Playwright 的 getByRole 会忽略隐藏元素，桌面版选择器不受影响。
- **网页版不新增对 Tauri 的依赖**：共享代码里新引用一个 `@tauri-apps/*` 模块，要在 `web/vite.config.ts` 里补别名
  指向 `web/src/lib/tauri/` 下的空实现；`isTauri()` 为 false 的分支就是网页版的分支。网页版自己的文件用 `@app/` 引用 `src/`。
- **手机端文本输入字号 ≥16px**：iOS Safari / 微信内核聚焦小字号输入框会放大整个页面。`web/src/index.css` 里有一条
  小屏下的媒体查询统一兜底，不要再给输入框写 `!text-xs` 之类去覆盖它。
- **应用内更新（ADR-0016）**：端点 `releases/latest/download/latest.json` 只命中非预发布 Release，
  快照上的清单不会推给用户；latest.json 由 build.yml 的 publish job 生成（版本号取 package.json）。
  Windows 上 `downloadAndInstall` 拉起安装器后进程退出、Promise 不 resolve，别在其后写关键逻辑。
  签名私钥在 GitHub Secret `TAURI_SIGNING_PRIVATE_KEY`，本地备份 `~/Documents/ai-trainer-prep-updater.key`，
  丢失=更新链路报废。本地验证 updater 产物用 `npx tauri build --bundles app`（dmg 的 AppleScript 在本机会卡死，
  且失败会中止后续 updater 产物生成）。
- **macOS 双架构构建（ADR-0018）**：build.yml matrix 在同一台 arm64 runner 上交叉编译出
  aarch64/x64 两个 dmg，latest.json 含 darwin-aarch64 / darwin-x86_64 / windows-x86_64 三个
  平台键；校验清单统一为 publish job 生成的 `checksums.txt`（构建 job 各自生成会在 download
  汇合时同名冲突）。本地验证 Intel 包：`rustup target add x86_64-apple-darwin` 后
  `npx tauri build --target x86_64-apple-darwin --bundles app`（rustup 下载超时用 rsproxy 镜像：
  `RUSTUP_DIST_SERVER=https://rsproxy.cn`）。

## 验证流程（改动的最低验收标准）

1. `npm run build` 通过（tsc 严格 + vite）。
2. Rust 有改动时 `cargo check` 零警告。
3. `npm run dev` 起服务后 `npm run test:ui` 10/10 通过、无页面 JS 报错（脚本会自动输出失败截图到 /tmp）。
4. 数据文件（src/data/*.json）改动时，抽查界面渲染 + 相关测试场景。
5. 改了实操核对（`src/lib/notebook/`、`src/lib/shortanswer/`、`src/lib/practical/`、`scripts/practical/`）后 `npm run test:grade` 全过；
   核对项或实跑基线改了要重跑 `build-expected.ts`（它自带「每条核对项在基线上通过」的自检）。
6. 动了共享页面（`src/pages/`、`src/components/`）或网页版（`web/`）：`npm run build:web` 通过；`npm run dev:web` 起服务后
   `npm run test:web` 与 `npm run test:web -- --mobile` 全过、无页面 JS 报错；同时第 1、3 项照常（桌面版不能被带坏）。

# AGENTS.md — 人工智能训练师（三级）备考平台

面向在本仓库工作的 AI 编码代理（与人类协作者）的项目说明。

## 项目是什么

人工智能训练师（三级）职业技能考试的学习 + 模拟考试桌面应用，Tauri 2 形态。
核心特色：官方真实题库（理论 900 题 + 官方模拟卷 190 题含官方答案 + 实操 40 题）、
实操参考答案对照、Python 依赖环境检测/安装辅助、应用内 Jupyter Notebook 运行实操题。
另有纯网页版（`web/`，手机 H5 与电脑浏览器都能用）：不带任何本地依赖，复用同一套页面、数据与 store，
代码题可以直接在浏览器里运行 Python 并核对输出；桌面应用原样保留，两者是同一个 npm 包的两个构建目标。

## 常用命令

```bash
source ~/.cargo/env && export PATH="$HOME/.nvm/versions/node/v22.12.0/bin:$PATH"  # 本机需要
npm run dev            # 仅前端（vite，端口 1420，浏览器可用，Tauri API 走 mock）
npm run tauri dev      # 完整桌面应用（首次编译较慢，rsproxy 镜像已配置在 ~/.cargo/config.toml）
npm run build          # tsc（严格模式）+ vite 生产构建 —— 交付前必跑
npm run test:ui        # playwright-core + 系统 Edge 无头 E2E（11 场景，需 vite dev 已在 1420 运行；T5 含实操核对，T8 含导出 / 导入，T11 模考体验）
npm run test:full      # 全真模考完整回归：导入答案→官方卷 190 题全答→判分 100→落库（同样需 vite dev）
npm run grade -- <文件>  # 实操答案离线核对：.ipynb / Jupyter 导出的 HTML / 简答 .txt / 桌面版导出的 JSON（--help 看全部选项）
npm run test:grade     # 实操核对逻辑的自动检查（162 项，含学习数据导入导出、语法高亮的分词、空位输入的按键规则、题目背景与参考答案的排版；纯静态，-- --run 另在本机环境实跑 1.1.1 的两个样例）
npm run dev:web        # 纯网页版 dev（vite，端口 5173；手机在同一局域网访问加 -- --host）
npm run build:web      # 网页版类型检查 + 生产构建 → dist-web/（部署在子路径时 BASE_PATH=/repo/ npm run build:web）
npm run preview:web    # 预览 dist-web（端口 4173）
npm run test:web       # 网页版 E2E（电脑 1440×900，8 场景，需 dev:web 已在 5173 运行）；npm run test:web -- --mobile 跑手机 390×844 的 5 个场景（触屏：代码题的空位靠底部输入条填）
                       #   只测界面与静态核对：资源请求全部拦截，不需要资源目录
npm run test:runtime   # 网页版浏览器运行时 E2E：20 道代码题填入参考答案、在浏览器里跑完并核对（71 项），再走正式界面的填空 / 运行 / 报错定位
                       #   需要 dev:web 已运行 + 本地资源目录（node scripts/web-assets.mjs sync，见脚本头部；约 340MB，不进仓库）；-- --cold 每题用空缓存
                       #   -- --ui-only --base=<地址> --self-only：对着生产构建的静态服务跑界面部分，并拦掉全部公开镜像——
                       #     所有资源只能来自站点自己的 assets/（GitHub Pages 的部署形态）
node scripts/web-assets.mjs publish [--dry-run]   # 把资源目录传到 GitHub Release web-assets-v1 当存储（需要 gh 登录）。素材会因此公开，由人决定何时跑
node scripts/web-assets.mjs fetch [--to dist-web/assets]   # 从 Release 把资源取回来、还原成目录结构，逐个核对 sha256（pages.yml 部署时自动跑）
node scripts/web-icons.mjs                        # 网页版图标：从 web/public/favicon.svg 生成 web/public/icons/（产物已入库，改了图标才重跑）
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
    theoryExplain.json   # 理论 900 题的解析 {why: 解析正文, opts?: 逐项分析（字母→一句）}，AI 生成、只做展示不参与判分
                         #   （scripts/explain-prep.mjs 分批 → 子代理撰写 → explain-merge.mjs 校验合并；--check 校验已入库的文件）
    practicalAnswers.json# 实操 40 题官方参考答案，键 "2.2.1"；3.2.5 的代码取自官方题干，第（2）部分官方未给
    content.ts           # 题组/依赖清单/考试信息/文案常量；理论学习树与课程由下列三个文件组装
    syllabus.json        # 官方《认定要素细目表》：5 大项/21 章节/300 细目点带分值（scripts/build-syllabus.mjs 生成）
    questionTags.json    # 900 题的章节标签（scripts/tag-questions.mjs 关键词+细目点名匹配）
    lessons.json         # 21 篇章节讲义（每章 2500+ 字：本章定位/逐细目点讲解/易考点/对比记忆，均为提炼编写非官方原文；细目点清单用官方原文渲染）
    practicalNotebooks.json # 实操核对规格（scripts/practical/ 生成后入库）：20 道代码题的模板单元格、所需包与素材
    practicalBlanks.json  # 每个空的参考写法与等价写法
    practicalExpected.json# 参考答案的实跑输出 + 应生成的结果文件 + 运行核对项（official = 参考答案原文写明的数值与口径；其余取参考代码的实跑值，模型指标的容差按实测的版本 / 平台出入放宽，依据在 tolNote）
    practicalPoints.json  # 简答评分要点：按答题卷栏目分组，带官方评分口径（答对 N 点即可 / 小数点后 N 位正确）
    practicalDocs.json    # 4.x 填空模板（每空的参考写法、识别关键词、区分词）与其余题的答题卷字段
    datasets/             # 3.1.x 的 Excel 数据集（列式 JSON，3.1.3 约 860KB）
  lib/
    api.ts               # Tauri invoke 封装；isTauri() 为 false 时全部走浏览器 mock；Store 数据模型类型
    store.ts             # zustand + persist 全局状态（localStorage "atp.store.v1"，信封格式）；写状态必须走 action；practice[key].check 与 practicalFills 存实操核对结果与填空
                         # practicalCodeFills（代码作答器的填写内容）与 assetBases（资源根地址）只有网页版用，桌面版旧数据里没有，所以是可选字段
    backup.ts            # 学习数据的导出 / 导入（成绩报告页）：parseBackup 读文件、mergeBackup 并进现有数据（不清空）
    answers.ts           # 答案源合并：用户导入 > AI 参考（refAnswer，纯函数）
    explain.ts           # 理论题解析的取数：explainOf（题型 + 题库题号）、remapOpts（官方卷题的选项顺序与题库不同时，按选项文本换字母）
    questions.ts         # 按错题 key（j/s/m/oj/os/om+序号）反查题干/选项/答案/考点/解析（答题回顾与错题展开共用）
    updater.ts           # 应用内更新封装（plugin-updater）：检查/下载进度/重启；APP_VERSION 取自 package.json
    text.ts              # 文本归一化（norm / plain），题库比对与实操核对共用
    highlight.ts         # Python 语法高亮的分词（纯函数，桌面版不引用）：tokenizePython 整篇分词（关键字 / 字符串与数值 / 注释 / 函数名，偏移是 UTF-16 下标），
                         # sliceTokens 把跨过空位的 token 裁开
    notebook/            # 代码题核对：template 解析模板 → cloze 逐空提取 → compare 逐空比对 → grade 判分并与运行结果合并；import 读 .ipynb / 导出的 HTML；expected 运行核对项
                         # runtime-prelude.py：执行模板代码前先跑的兼容垫片（桌面版 Jupyter 内核与网页版共用），必须可重复执行（每个补丁都有 _atp_patched 守卫）
                         # blank-edit.ts：空位输入的按键规则（纯函数）：括号引号自动配对、退格删掉空的一对、粘贴的多行并成一行、显示宽度（中文算 2）
    shortanswer/         # 简答 / 填空核对：keys 提取关键词、match 要点对照（要点名、数值、关键词、相似度、区分词）、score 按官方口径估分
    practical/specs.ts   # 实操核对规格数据的唯一入口（判分逻辑是纯函数，不 import JSON，规格由调用方传入）
    practical/background.ts # 题目背景的排版：把 PDF 提取时压成一段的文字还原成段落、字段表（1.1.x）、条目列表（3.2.x 的步骤、4.2.x 的目标 / 需求）；只调空白与分组，逐字不改
    practical/reference.ts  # 参考答案的排版：接回被 PDF 折断的行（正文一句写到页边就断；代码里引号断成两半、行尾注释的后半截掉到下一行），认出小问 / 标题 /
                         #   编号条目 /「标签：说明」/ 代码块 / 程序输出；同样只调空白与分组，逐字不改
    practical/records.ts # 核对结果在 store 里的类型（practice[qKey].check：short / fills / code 三种，可并存）
  pages/                 # 8 个页面组件；深链接 ?page=<id>&paper=official&group=2.2&idx=0&ref=1
                         # 共享页面是手机优先 + lg:（≥1024px）电脑布局；Dashboard / Guide / PracticalTrain 带 web 可选属性，网页版里隐藏本机环境相关入口
  components/            # ui.tsx 基础件、exam-ui.tsx 考试件、ExamReview 答题回顾（考后逐题对照/错题展开/场次回看共用）、Sidebar（底部含检查更新入口）、UpdateModal 更新弹窗、
                         # py-tokens.tsx 把分词结果拆成带颜色的片段（代码格、空位镜像、输入条、参考答案共用）
                         # AnswerExplain 理论题解析：ExplainPanel 面板（解析 + 逐项分析）与 ExplainToggle 开关，理论学习页 / 答题回顾 / 错题本共用——
                         #   学习页答完即展开（不放开关）；答题回顾默认展开答错 / 未答的题、答对的收起，顶部可一键全部展开 / 收起；测试标识 explain-panel / explain-toggle
                         # WrongFeedback 错题重练「即刻出答案」的反馈框：结论 + 你的答案 / 正确答案 + 解析 +「去看讲义」；
                         #   有逐题解析的题直接放 ExplainPanel，没有时退回讲义【易考点】的出处句，再没有就列章节要点；测试标识 wrong-feedback
    practical/           # 实操页的核对卡片：ShortAnswerCheck 要点核对（含 AnswerPrompt 答题卷要求）、OutlineFill 填空、NotebookImportCheck 导入 .ipynb / HTML、DatasetTable 数据集（按需加载，失败时给提示和重试）、check-ui 共用小件
                         # QuestionBackground 题目背景（桌面版与网页版共用）：默认只露出开头 4 行、底部渐隐，量出来放不下才给「展开全文」；内容按 lib/practical/background.ts 排版
                         # ReferenceAnswer 参考答案（桌面版与网页版共用）：整张卡片，默认收起（?ref=1 展开右上角的开关），展开后正文用正文字体、代码块上色，没有框内滚动；
                         #   内容按 lib/practical/reference.ts 排版。代码块用 .code-font（index.css）：等宽字体里的中文回落到正文字体，免得行距忽大忽小。
                         #   测试标识：reference-toggle / reference-answer / reference-code
src-tauri/src/commands/  # mod.rs 平台原语（shell_command：mac=zsh 登录壳 / win=cmd /C + CREATE_NO_WINDOW）
                         # env.rs 环境检测/安装（Python 优先 uv 托管：~/.local/bin/uv → uv python 3.13 → 应用专属 venv（mac ~/Library/Application Support/AI Trainer Prep/venv），检测/安装/Jupyter 一律 venv 优先，uv 失败回退系统 pip；（Python 候选探测：mac=python3，win=python→py -3→常见安装目录全路径回落；PEP 668 失败自动加 --break-system-packages；install_python 可应用内装 Python：win=winget/python.org 静默装、mac=下载官方 pkg 开图形安装器）
                         # jupyter.rs 子进程起停（端口 8889，stderr 流式解析 token；win 停止用 taskkill /T 杀进程树）
scripts/ui-test.mjs      # E2E 测试（选择器若因 UI 改动失效需同步更新）
scripts/mock-full.mjs    # 全真模考完整回归（190 题全卷）
scripts/explain-prep.mjs     # 理论题解析分批：900 题按章节切块（每批 ≤64 题）导出到 /tmp/atp-explain/in/，每批带本章讲义与官方细目点；撰写规范在脚本里的 PROMPT
scripts/explain-merge.mjs    # 解析合并：校验 /tmp/atp-explain/out/batch-*.json 后写入 src/data/theoryExplain.json（缺漏 / 非法 / doubt 逐条打印）；--check 只校验已入库的文件
scripts/explain-check.mjs    # 撰写子代理的自检（node scripts/explain-check.mjs <批号>）：口径同 merge，规范里的软要求作为提醒
scripts/explain-overrides.json # 解析的人工修订（合并时最后生效）：子代理标 doubt 的题按现行参考答案理顺；改不改答案另行决定
scripts/grade-practical.ts      # 实操答案离线核对 CLI（--run 用应用环境实跑并核对输出）
scripts/practical/              # 规格生成脚本（build-*.ts/py）、人工维护的覆盖项（*-overrides.json、expected-checks.json）、run-notebook.py、grade-fixtures.ts
scripts/fixtures/               # 核对逻辑的夹具（来源与预期见其中 README.md）
scripts/web-assets.mjs    # 网页版运行时的静态资源：建本地资源目录 .web-assets/（Pyodide、onnxruntime-web、纯 Python 包、各题素材与模型，约 340MB，不进仓库）
                          #   并生成应用用的清单 web/src/data/web-assets.json；check 校验、manifest 只重生成清单、publish 传到 Release（存储）、
                          #   fetch 从 Release 取回。sync 要带 --materials <素材目录>
scripts/web-assets-font.py # 画图用的中文字体：把思源黑体子集化成 1.6MB 的 web/public/assets/fonts/atp-sans-sc.otf（已入库，平时不用重跑）
scripts/web-icons.mjs    # 网页版的图标与 PWA 用图（playwright 渲染 favicon.svg → web/public/icons/*.png，已入库）
.github/workflows/pages.yml # 网页版部署：推送到 main 时只构建 web/，再用 fetch 把资源放进 dist-web/assets/，一起发到 GitHub Pages（BASE_PATH 按仓库名）
scripts/tsconfig.json   # scripts/ 下 TS 的类型检查配置（npm run test:grade 会跑 tsc -p scripts）
web/                     # 纯网页版（第二个构建目标，不带 Tauri 运行时）；对桌面应用只增不改
  vite.config.ts         # root=web/；别名 @app/* → src/*、@tauri-apps/* → web/src/lib/tauri/*（空实现）；产物在 dist-web/
  tsconfig.json          # 继承根配置，paths 只多 @app/*
  src/App.tsx            # 外壳与路由：地址栏参数 = 页面状态（pushState / popstate），页面组件原样复用 src/pages；?assets=地址1,地址2 直接指定资源根地址
  src/lib/route.ts       # Route 与 parseRoute / toSearch（参数含义同桌面深链，网页版另加 ?chapter=）
  src/components/WebNav.tsx # 电脑端侧栏（没有环境助手与更新入口）+ 手机顶栏与底部 tab；两处都有「运行资源地址」设置入口
  src/components/AssetSettings.tsx # 运行资源地址设置弹窗（填自己的资源目录、看缓存占用、清缓存）
  src/pages/PracticalWeb.tsx # 实操作答页：题目要求 + 简答 + 代码作答器 + 核对卡片 + 填空 + 数据集 + 参考答案 + 上/下一题
  src/lib/tauri/         # Tauri 各模块在网页里的空实现（isTauri() 恒为 false，正常走不到）
  src/lib/useMediaQuery.ts   # useIsMobile()：（max-width: 1023.98px），与样式里的 lg: 断点一致；useIsTouch()：(hover: none) and (pointer: coarse)，代码题的空位在触屏上换成底部输入条
  src/index.css          # 复用桌面版样式；另登记源码目录给 Tailwind 扫描；小屏下把文本输入统一提到 16px（防 iOS 聚焦放大，例外见文件里的注释）
  src/lib/notebook-export.ts # 作答器的纯函数：运行结果 → 核对输入、导出 .ipynb（nbformat 4.4）、下载文件、数据行数
  src/components/notebook/   # 代码作答器（只网页版用）
    NotebookRunner.tsx   #   填空 / 检查答案 / 从头运行 / 停止 / 重启内核 / 导出；填写内容落 practicalCodeFills，核对结果落 practice[key].check.code（source = "runner"）
                         #   空位导航（上一个 / 第 N 个 / 下一个 / 下一个没填的）：电脑上把焦点挪过去，触屏上打开输入条
    ClozeCode.tsx        #   单元格源码：官方模板只读，下划线处是空位（BlankSlot）；模板代码有语法高亮；太长的行折行（续行与行号后的代码对齐）；下划线颜色 = 逐空结论，报错行高亮
    BlankSlot.tsx        #   一个空位：电脑上是代码行里的内联输入框（宽度以原卷下划线长度为底线，填写内容透明显色、上面盖一层着色镜像）；触屏上是点按目标
    BlankSheet.tsx       #   触屏的底部输入条：点空位弹出，16px 输入框 + 一排符号键 + 上一个 / 下一个 / 完成
    useBlankEdit.ts      #   两种输入框共用的按键处理（配对、退格、粘贴），写回内容后把光标放回该在的位置
                         #   （着色的片段在 src/components/py-tokens.tsx，桌面版的参考答案也用）
    CellOutput.tsx       #   输出区：运行中 / 标准输出 / 图 / 标准错误 / 报错与回溯 / 「内容已过时」
  src/lib/runtime/      # 浏览器 Python 运行时
    protocol.ts         #   页面 ↔ Python 线程 ↔ 推理线程的消息类型，以及单元格跑完的结果（CellRun，与导入 .ipynb 的结构对齐）
    client.ts            #   页面侧入口（模块级单例 NotebookRuntime）：管理 Python 线程的启停，把进度汇总成状态；useRuntime() 订阅
    py-worker.ts         #   Python 线程：装 fetch 替身 → 加载 Pyodide → 按题装包、写素材、建模型会话 → 顺序执行单元格
    ort-worker.ts        #   推理线程：onnxruntime-web（单线程 wasm）。Python 侧的 onnxruntime 是个垫片，查不到缓存就请这个线程算
    python/              #   runner.py（单元格执行器：捕获输出与图、最后一个表达式的 repr）、onnxruntime.py（垫片）、support.py（解包 wheel、重置工作目录）
    assets.ts            #   资源下载与缓存：Cache Storage → 多个来源轮试（自己的资源目录优先）→ 15 秒卡住检测、断点续传 → 核对大小与 sha256
    packages.ts          #   每道题要装什么、要下载多少；资源根地址的规范化（parseBases / assetBases）
    asset-cache.ts       #   Cache Storage 的键与清空（页面与两个线程共用）
  src/data/web-assets.json # 资源清单（scripts/web-assets.mjs 生成后入库）：每个文件的大小、sha256 与发布到 Release 时的文件名，纯 Python 包，每题首次打开要下载的文件
  public/                # 网页版的静态文件：index 图标、manifest.webmanifest（添加到主屏幕；不做 Service Worker）、assets/fonts 中文字体
  dev/harness.html + src/dev/harness.ts # 调试页（不进构建产物）：不经过界面直接准备一道题、运行、核对，给 runtime-test 驱动
  scripts/ui-test.mjs    # 网页版 E2E（电脑 / --mobile），夹具与桌面版共用 scripts/fixtures/
  scripts/runtime-test.mjs # 浏览器运行时 E2E：调试页连跑 20 题 + 正式界面的填空 / 运行 / 报错定位；scripts/browser.mjs 是两个脚本共用的浏览器启动与填空辅助（fillBlanks：电脑直接填、触屏走输入条）
```

## 架构决策记录（ADR）

重大技术选型的「为什么」见 `docs/adr/`（README.md 有索引）：技术栈、数据层无数据库、
答案三级分层判分、Rust 子进程策略、Jupyter iframe、查询参数路由、E2E 方案、PEP 668 处理、
纯网页版与浏览器运行时（0019）、网页版外壳（0020）、实操核对模型（0021）。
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
- 理论解析（`theoryExplain.json`）是 AI 生成的，界面标「AI 生成，仅供参考」，只做展示、不参与判分（判分仍只看 `refAnswer`）。官方卷 190 题不单独存，
  按归一化题干反查到题库题号后取（`questions.ts`）。解析里点到的答案字母必须与参考答案一致、不能用 Markdown / 换行（`explain-merge.mjs` 校验）；
  撰写子代理标了 doubt 的题只在合并时列出来，不自动改 `aiAnswers.json`，由人定夺。
- **题库的判断 / 单选 / 多选按题号对齐，同号是同一考点**（如 judge#137 / single#137 / multi#137 都考数据白化）。官方卷 190 题只落在判断与单选里，
  所以某道多选题的答案拿不准时，先看同号（或同题干）的单选题是不是官方卷题、官方答案是什么：第三轮复核改的两道多选（#294 ABCD→ABC、#137 B→D）
  都是官方单选题给的硬证据，来历记在 `aiAnswers.json` 的 `meta.review3Note`。反过来，单选题干是否定式（「不是」「不包括」）时它的「干扰项」其实就是
  正确项，拿它去核多选答案会误报。改答案要一并改解析（`scripts/explain-overrides.json`）和讲义里写到该答案的句子（`lessons.json`，第二轮复核改答案时漏了这一步）。

## 约定与坑

- **React.StrictMode 下 effect 会跑两遍**：任何写状态 / 发请求的 mount-effect 必须加 ref 守卫（见 TheoryExam ResultScreen）；zustand 不解决双跑，守卫仍必需。
- **钩子的依赖里不能放「每次渲染都是新对象」的值**：`codeSpec(qid)` 每次调用都返回新的外层对象（`spec` 本身有缓存）。作答器里直接写
  `const got = codeSpec(qid)` 时，依赖它的 `refreshEstimate` 每次渲染都是新的，它的副作用每次渲染后重跑（查缓存 → `setEstimate(新对象)` →
  再渲染），打开代码题就空转掉大半个核心，页面上却看不出任何异常（2026-12-19 用户反馈手机上 CPU 异常才发现）。作答器里用
  `useMemo(() => codeSpec(qid), [qid])`；两套网页版 E2E 的 `quiet` 会量页面静止时主线程忙了多久（代码题页面）。
- **状态读写只走 `lib/store.ts`**：组件用 `useStore()` 订阅、`useStore.getState().action()` 写入，禁止直接读写 localStorage；E2E 读 localStorage 时注意 persist 信封（`parsed.state ?? parsed`）。
- **不要嵌套 button**（Btn 里再套 button 会触发 React DOM 告警），卡片可点击区域用 div + onClick。
- **TS 严格模式 + noUnusedLocals**：未使用的 import 会直接构建失败；theory.json 需要 `as unknown as` 类型断言（JSON 推导出 string[][]）。
- **样式只用 index.css @theme 里的 token**（bg/surface/ink1-3/accent/ok/warn/bad 及 -soft 变体、radius-card），不要硬编码色值（inkwell 深色终端区除外）。
- UI 文案全部中文；数字用等宽字体（font-mono）。
- 深链接参数是正式功能，改动页面初始状态逻辑时保持兼容。
- 浏览器 mock 与 Tauri 真机行为有差异（安装/Jupyter 是假数据）；涉及 Rust 命令的改动需在 `npm run tauri dev` 真机里人工验证。
- **两个 dev 服务不要同时起**：桌面版（`npm run dev`）和网页版（`npm run dev:web`）共用 `node_modules/.vite` 这份依赖缓存，后起的会把先起的顶掉，
  先起的那个页面上依赖请求全变成 `504 (Outdated Optimize Dep)`，E2E 整套全挂（2026-12-25 实测 0/10，停掉另一个、单独重起后 10/10）。
  `test:ui` / `test:full` 与 `test:web` 分别起各自的服务跑，跑完一个再起下一个。
- **实操页加卡片**：核对卡片（`components/practical/`）都挂在同一处，不是对应题型的要自己返回 null，否则别的题也会渲染出空卡片。
  同一父节点下的 key 不能重复（切题时靠 key 重置内部状态，所以 key 带种类前缀）。E2E 的 T5 用
  `page.locator("textarea")` / `page.locator("select").first()` 定位简答区和切题下拉，实操页上不要再加 `<textarea>`；
  新加的 `<select>` 只能出现在特定题型里（数据集卡片只在 3.1.x）。
- 考试交卷写历史的 effect 有 savedRef 守卫，重构时不要丢。
- **整页不滚动**：`html/body/#root` 都是 100% 高，每个页面在自己的区域里滚动（`h-full overflow-y-auto`）。
  给会滚动的卡片再包一层容器时，容器必须是 flex（`lg:flex`）—— 普通块级 div 不会把行高传给卡片，
  卡片会撑破整页，而功能断言发现不了（两套 E2E 的 `noScroll` 就是防这个）。
- **滚动容器不能横向溢出**：`overflow-y-auto` 的元素 `overflow-x` 也成了 auto，一段换不了行的长文字会把整列撑宽——手机上多出一条横向滚动条，
  电脑上盖到右栏上，而文档本身量不出来（内容都在这个容器里）。典型的是带引号的英文列名 `'a'、'b'、…`：引号和顿号之间按断行规则不能换行。
  flex 子项里的正文要 `min-w-0 break-words`。两套网页版 E2E 的 `noScroll` 会查每个滚动容器（自己就是滚动区的 `overflow-x-auto` / `overflow-auto` 不算）。
- **响应式断点**：共享页面写手机优先的默认样式，电脑布局一律用 `lg:`（≥1024px）。桌面应用窗口下限是 1180px，
  所以 `lg:` 以下的样式只影响网页版；桌面版表现不变靠 `npm run test:ui` 回归。手机端只在特定尺寸出现的元素
  用 `lg:hidden` / `hidden lg:flex`，Playwright 的 getByRole 会忽略隐藏元素，桌面版选择器不受影响。
- **网页版不新增对 Tauri 的依赖**：共享代码里新引用一个 `@tauri-apps/*` 模块，要在 `web/vite.config.ts` 里补别名
  指向 `web/src/lib/tauri/` 下的空实现；`isTauri()` 为 false 的分支就是网页版的分支。网页版自己的文件用 `@app/` 引用 `src/`。
- **手机端文本输入字号 ≥16px**：iOS Safari / 微信内核聚焦小字号输入框会放大整个页面。`web/src/index.css` 里有一条
  小屏下的媒体查询统一兜底，不要再给输入框写 `!text-xs` 之类去覆盖它。唯一的例外是鼠标环境下的窄窗口（`(hover: hover) and (pointer: fine)`）：
  聚焦不会放大页面，代码格里的空位（`.blank-field`）与代码同字号。
- **题目背景是「官方原文」**：卡片标题这么写，所以 `lib/practical/background.ts` 的排版只调整空白和分组，不能丢字、加字、改字
  （`test:grade` 把 40 道题排完版逐字核对一遍）。它靠几条很窄的规则认结构（「包含以下字段：」后面的「字段名: 说明」、
  「……包括：」后面凑够三条的条目、`1)` `2)` 编号），认不出来的原样成段——宁可不好看，也不乱断；加规则要同时在那组检查里补用例。
  显示上默认只露出开头 4 行（底部渐隐 + 「展开全文」），别再给整段文字套一个固定高度的小滚动框。
- **参考答案同样一个字都不改**：卡片上写着「官方」，所以 `lib/practical/reference.ts` 只调整空白与分组——接回被 PDF 折断的行、
  把认得出的小问 / 标题 / 编号条目 /「标签：说明」/ 代码块 / 程序输出排成各自的样子（`test:grade` 把 40 道题排完版逐字核对一遍）。
  它靠几条很窄的规则认结构，加规则要同时在那组检查里补用例：
  - 正文：上一行（的最后一个物理行）写满了（宽度 ≥ 34）又没以句末标点或冒号收尾，这一行也不是明显另起的一块（`（N）`、编号、`一、`、
    至少两个字的「标签：」），才算同一句的后半截。
  - 代码：只接回**能确定**的折断——引号没闭合就换了行、行尾注释的后半截掉到下一行、括号都配平了却以逗号 / 等号 / 运算符收尾。
    括号里换行的（`pipeline = Pipeline([` 后面另起一行）分不清是原作者的写法还是被折断的，照原样留着。中文只会出现在代码的字符串和注释里，
    所以字符串和注释之外还有中文的行就是说明文字；`f'…'`、`r"…"` 的前缀不会被当成英文撇号。
  - 展开后排满整张卡片，不要再套固定高度的小滚动框。
  - 数据本身的毛病显示上没有修，也没法只靠调整空白修好：PDF 提取时丢了缩进（`with … as f:`、`def f():` 下面的行顶格），
    3.2.4 有一个引号被换成了弯引号，个别字符串里的中文被撑开了空格（`' 高 风 险 患 者'`）。所以卡片里的参考代码是拿来对照的，不能直接照着运行；
    干净、能跑的那份是官方模板 + 每个空的参考写法（`practicalNotebooks.json` + `practicalBlanks.json`，作答器用的就是它）。
- **代码题的空位（作答器）**：
  - 测试标识 `blank-<序号>` 只给空位用——E2E 按 `[data-testid^="blank-"]` 数空位（1.1.1 是 22 个），别的东西（输入条、导航上的位置）
    要换前缀（现在是 `slot-sheet` / `slot-context` / `slot-pos`）。空位的 `id` 也是 `blank-<序号>`（导航靠 `getElementById` 聚焦）。
  - 触屏上（`useIsTouch()`）空位是 `<button>`，只用来显示和点按；编辑一律在底部输入条（`BlankSheet`）里，不要去聚焦代码行里的小输入框——
    手机上点不准，聚焦还会让页面放大。电脑上空位是内联输入框，Tab / Shift+Tab / 回车在空位间跳。E2E 里往空位填内容用 `fillBlanks`，两种形态都能走。
  - 触屏空位的 `<button>` 只有 1.5em 高，里面的行却继承代码行的行距：要 `items-center` + `leading-normal` 让那一行居中，否则字从按钮顶上排起，
    下沿（和空着时的下划线）被下边框盖住。E2E（手机）会量文字有没有被切。
  - 结论色挂在空位元素上（`border-ok` / `border-warn` / `border-bad` …，E2E 靠它断言）；空位不能嵌在别的 button 里。
  - 代码格不横向滚动：太长的行折行，续行与行号后的代码对齐（`ClozeCode`）。
- **语法高亮只用 `code-*` 颜色**（`--color-code-keyword / string / comment / def`）：作答器里的蓝 / 绿 / 黄 / 红表示核对结论，不要再拿它们给代码上色。
  分词是容错的手写扫描器（`lib/highlight.ts`），不追求完整语法；新增用到它的地方先在 `scripts/practical/grade-fixtures.ts` 里补几条分词检查。
- **没运行就不能放行「写法不同」**：`applyRuntime` 的 `outputsOk = null` 意思是「输出无从判断、放行成 ok」，只能在跑完之后（`mergeRun`）传。
  没跑完全部格就点「检查答案」只能标报错行（有报错时 `applyRuntime(spec, grade, error, false)`，否则原样用静态结论），否则填错的空会变绿、白得分
  （ok = 写法不同但运行通过，ADR-0021）。两套网页版 E2E 都有一条「静态核对后填错的空是黄色」的断言。
- **浏览器运行时是单例、内核状态靠「前 prefix 格」追踪**（`NotebookRunner`）：换题不换 Python 线程（已加载的库留着复用），
  所以只有当前题已经就绪时才保留内核状态；`prepare` 真正执行（首次、被停掉后重试、切题回来）一定会重置内核，
  之前的输出要标成过时。`runtime.run(cells, 0, k)` 的 from = 0 才会恢复干净的素材目录并清空变量——中途接续着跑时别传 0。
  运行环境被停掉或出错后（phase 变 idle / error）同样要作废之前的输出。
- **资源来源的优先级不能交给探测**：自己的资源目录（或用户填的地址）永远排在公开镜像前面，启动时的探测只用来给同级的几个
  镜像排先后、以及把完全连不上的来源往后放。探测结果并不准（页面正忙时本站地址会被量得很慢，浏览器缓存里的响应只要 1 毫秒），
  按它排会让本来几毫秒就能拿到的文件改从境外 CDN 慢慢下。改 `assets.ts` 的排序逻辑后用 `npm run test:runtime -- --cold` 复验。
- **纯 Python 包要解包，不能 zipimport**：Pyodide 发行版里没有的包（openpyxl、imbalanced-learn 等）由 `python/support.py` 解到
  sys.path 上的目录里再导入（imbalanced-learn 会 `open(包目录/VERSION.txt)`，zip 导入会报 NotADirectoryError）；没有依赖解析，
  依赖要在 `scripts/web-assets.mjs` 的 PURE 里一起列上。
- **ONNX 走异步桥**：Python 侧的 `onnxruntime` 是垫片，`run()` 按输入的 sha256 查缓存，未命中就抛 `_NeedInference`，由推理线程
  （ort-worker）算完放进缓存，再把该单元格从头重放——所以单元格代码必须是可重放的（参考代码都是）。缓存用的 Map 只能 `.clear()`，
  不能换成新对象（垫片持有它的引用）。
- **模块线程的坑**：脚本语法错误不会回包、只触发 `error` 事件，每个 worker 都必须挂 `onerror` 并把未完成的请求全部 reject；
  开发模式下线程脚本会引 `/@vite/client`，测试里不能屏蔽它；`configureServer` 钩子不能有返回值（返回了就变成 post 钩子）。
  FS 删不掉当前工作目录（EBUSY），要先 chdir 走。Pyodide 的 `plt.show()` 不关图，垫片里把它换成「显示后关闭」（Jupyter 的语义）。
- **`runner.py` 的 `_figures()` 不自己导入 matplotlib**：只从 `sys.modules` 里取题目代码已经导入过的 pyplot，没导入过就当作没有图。
  20 道代码题里有 13 道不声明 matplotlib（1.1.1、2.1.1、2.1.2、全部 2.2.x 与 3.2.x），在这里 import 会失败，失败再被记成
  「图没能生成」，每一格都凭空多一行报错（2026-12-13 线上就是这样）。`runtime-test` 现在把「标准错误里出现『图没能生成』」判为失败。
- **垫片里不要用子类替换 matplotlib 的 `FontProperties`**（现在是包一层原来的 `__init__`）：3.10 的 `font_manager` 在运行时按模块里的名字
  去找这个类（`_find_fonts_by_props` → `FontProperties._from_any`），换成子类之后，text / legend 按原类造出来的对象不再被认作字体属性，
  被当成字典解包，凡是带文字的图（刻度、标题、图例、饼图标签）全部画不出来。3.11 没有这个问题，本机（应用环境 3.11.2）复现不出来，
  只有 `npm run test:runtime` 能发现（浏览器里就是 3.10.8）。给第三方库打补丁一律改方法、不换类；`runtime-test` 现在会数图
  （模板里每个 `plt.show()` 至少收到一张），图悄悄丢了也算失败。要在本机复现浏览器里的行为，临时建一个环境装同版本的库
  （`uv venv /tmp/x --python 3.13 && uv pip install --python /tmp/x/bin/python matplotlib==3.10.8 --index-url https://mirrors.aliyun.com/pypi/simple/`），
  执行垫片后画一张带文字的图。
- **网页版的资源从哪来**：优先级是「与应用放在一起的资源目录（或用户填的地址）→ 公开镜像」。GitHub Pages 上资源目录随网页
  一起发布（`pages.yml` 构建后跑 `web-assets.mjs fetch`，与页面同源）；本地开发时 dev 服务器把 `.web-assets/` 挂在 `/assets/`。
  **GitHub Release 只能当存储，不能当来源**：它的附件不带跨域头，浏览器的 `fetch` 读不了（2026-12-12 无头浏览器实测：
  `cors` 方式报 `Failed to fetch`，同一地址 `no-cors` 能通；GitHub Pages 自身的响应带 `access-control-allow-origin: *`）。
  所以别再设计「运行时直接去 Release 下载」。Release 里的文件名是平铺的 ASCII 名 + 内容哈希（清单里的 `release` 字段），
  publish 按它起名、fetch 按它认回来。本机到 github.com / github.io 经常很慢甚至连不上，别把「默认地址一定能通」当前提，
  换地址的入口（设置弹窗、`?assets=`）和 `test:runtime -- --self-only` 要一直保持可用。
- **发布资源 = 素材公开**：`web-assets.mjs publish` 会把各题的素材与模型传到公开仓库的 Release，这一步必须由用户决定；
  写代码、写文档时不要顺手执行。Release 建成预发布且不当「最新版」，免得顶掉桌面版的应用内更新（它跟着最新正式版走）。
- **模型指标随库版本与平台变**：xgboost / 随机森林的 R²、MSE 在不同版本、浏览器与本地之间有小出入，所以核对项分「官方」
  （参考答案原文写明的数值，`official: true`）与「参考实跑值」（容差按实测放宽，依据写在 `tolNote`），见 `practical/expected-checks.json`。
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
3. `npm run dev` 起服务后 `npm run test:ui` 11/11 通过、无页面 JS 报错（脚本会自动输出失败截图到 /tmp）。
4. 数据文件（src/data/*.json）改动时，抽查界面渲染 + 相关测试场景；`theoryExplain.json` 另跑 `node scripts/explain-merge.mjs --check`（900/900、无非法）。
5. 改了实操核对（`src/lib/notebook/`、`src/lib/shortanswer/`、`src/lib/practical/`、`scripts/practical/`）后 `npm run test:grade` 全过；
   核对项或实跑基线改了要重跑 `build-expected.ts`（它自带「每条核对项在基线上通过」的自检）。
6. 动了共享页面（`src/pages/`、`src/components/`）或网页版（`web/`）：`npm run build:web` 通过；`npm run dev:web` 起服务后
   `npm run test:web` 与 `npm run test:web -- --mobile` 全过、无页面 JS 报错；同时第 1、3 项照常（桌面版不能被带坏）。
7. 动了浏览器运行时（`web/src/lib/runtime/`、`web/src/components/notebook/`、`src/lib/notebook/runtime-prelude.py`、`scripts/web-assets*.mjs`）
   或核对项数据：`npm run test:runtime` 全过（20 题、71 项核对，无 JS 报错）；资源清单算法改了还要 `node scripts/web-assets.mjs check`。
   `runtime-prelude.py` 桌面版也在用，改完照常跑第 3 项与 `npm run test:grade -- --run`。
8. 动了资源来源、构建配置或部署（`web/src/lib/runtime/assets.ts`、`web/vite.config.ts`、`pages.yml`、`scripts/web-assets.mjs`
   的 publish / fetch）：按子路径构建一次（例：`BASE_PATH=/repo/ npm run build:web`），`node scripts/web-assets.mjs fetch --to dist-web/assets`
   后用任意静态服务托管 dist-web，跑 `npm run test:runtime -- --ui-only --base=<地址> --self-only`，确认所有资源都能从站点自己的目录取到。

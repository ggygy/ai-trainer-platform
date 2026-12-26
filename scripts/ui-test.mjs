// 自动化 UI 测试：playwright-core + 系统 Edge（无头）
// 运行：node scripts/ui-test.mjs   （需 vite dev server 在 1420 端口）
import { chromium } from "playwright-core";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const aiAnswers = require("../src/data/aiAnswers.json");
const mock190 = require("../src/data/mock190.json");
const practicalAnswers = require("../src/data/practicalAnswers.json");
const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url)); // 实操核对的夹具（来源见 scripts/fixtures/README.md）

const EDGE =
  process.platform === "win32"
    ? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
    : "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";
const BASE = "http://localhost:1420";
const results = [];
const jsErrors = [];

async function run() {
// 先试系统 Edge；Edge 自动更新后无头模式可能整体停帧（rAF 不触发 → 点击判稳定永远超时），
// 用 2.5s rAF 探针检测，失败回落 Playwright 内置 headless shell（ADR-0007 修订）
async function launchBrowser() {
  try {
    const b = await chromium.launch({ executablePath: EDGE, headless: true });
    const probe = await (await b.newContext()).newPage();
    const ok = await probe.evaluate(
      () =>
        new Promise((res) => {
          let n = 0;
          const f = () => (++n >= 2 ? res(true) : requestAnimationFrame(f));
          requestAnimationFrame(f);
          setTimeout(() => res(false), 2500);
        }),
    );
    await probe.close().catch(() => {});
    if (ok) return b;
    await b.close().catch(() => {});
    console.log("⚠ 系统 Edge 无头模式 rAF 不触发（Edge 自动更新已知问题），回退内置 Chromium");
  } catch {
    /* 未装 Edge 或启动失败，直接用内置 */
  }
  return chromium.launch({ headless: true });
}

  const browser = await launchBrowser();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on("pageerror", (e) => jsErrors.push("pageerror: " + e.message));
  page.on("console", (m) => m.type() === "error" && jsErrors.push("console: " + m.text().slice(0, 160)));

  const step = async (name, fn) => {
    try {
      await fn();
      results.push(["PASS", name, ""]);
    } catch (e) {
      results.push(["FAIL", name, String(e.message ?? e).slice(0, 220)]);
      await page.screenshot({ path: `/tmp/atp-impl/fail-${results.length}.png` }).catch(() => {});
    }
  };
  const nav = (name) => page.getByRole("navigation").getByRole("button", { name });
  const store = () => page.evaluate(() => { const p = JSON.parse(localStorage.getItem("atp.store.v1") ?? "{}"); return p.state ?? p; }); // zustand persist 信封
  const see = (text, timeout = 6000) =>
    page.getByText(text, { exact: false }).first().waitFor({ timeout, state: "visible" });
  // 每个页面都在自己的区域里滚动，整份文档不该出现滚动条：共享页面加了手机断点后，
  // 某个包裹层把高度约束弄丢（比如给滚动卡片外面套一层普通 div）就会撑破整页，而功能断言发现不了
  const noScroll = async (label) => {
    const m = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
      sh: document.documentElement.scrollHeight,
      ch: document.documentElement.clientHeight,
    }));
    assert.ok(m.sw <= m.cw && m.sh <= m.ch, `${label}：整页不应出现滚动（文档 ${m.sw}×${m.sh}，视口 ${m.cw}×${m.ch}）`);
  };
  // 一块内容展开之后不该再有框内滚动（应该全部看得见）
  const noInnerScroll = (locator, label) =>
    locator
      .evaluate((el) => [...el.querySelectorAll("*")].filter((c) => c.scrollHeight > c.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(c).overflowY)).length)
      .then((n) => assert.equal(n, 0, `${label}：不应有框内滚动`));
  const squash = (s) => s.replace(/\s+/g, "");
  // T5 与 T8 共用的实操夹具内容（T5 里作答，T8 里核对导出）
  const table = readFileSync(join(FIXTURES, "short-2.2.1-table.txt"), "utf8");
  const fills = readFileSync(join(FIXTURES, "fills-4.1.1.txt"), "utf8").trimEnd().split("\n");

  await page.goto(BASE + "/", { waitUntil: "networkidle" });

  // T1 侧边栏导航
  await step("T1 侧边栏可进入全部 7 个主页面", async () => {
    for (const [item, hint] of [
      ["报考指南", "报名条件"],
      ["理论学习", "知识体系"],
      ["模拟考试", "理论模拟考试"],
      ["实操训练", "官方 40 题"],
      ["环境助手", "环境助手"],
      ["成绩错题", "成绩报告"],
      ["首页", "备考总览"],
    ]) {
      await nav(item).click();
      await see(hint);
      await noScroll(item);
    }
  });

  // T2 首页快捷入口
  await step("T2 首页快捷入口跳转（开始模拟考试 / 打开环境助手）", async () => {
    await page.getByRole("button", { name: "开始模拟考试", exact: true }).first().click();
    await see("理论模拟考试");
    await nav("首页").click();
    await page.getByRole("button", { name: "打开环境助手" }).click();
    await see("依赖清单");
    await nav("首页").click();
    await see("备考总览");
  });

  // T3 快速刷题全流程 + StrictMode 不重复记录
  await step("T3 快速刷题：开考→交卷→计分→历史恰好 1 条", async () => {
    await nav("模拟考试").click();
    const cards = page.locator("div.cursor-pointer");
    await cards.nth(3).getByRole("button", { name: "开始考试", exact: true }).click();
    await see("第 1 / 45 题");
    await noScroll("快速刷题答题页");
    for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "下一题" }).click();
    await page.getByRole("button", { name: "交卷" }).click();
    await see("考试结束");
    await see("综合得分");
    await noScroll("考试结果页");
    // 答题回顾：45 题全部未作答 → 筛选 chip「未答 45」，逐题块与答题卡都应渲染
    await see("答题回顾");
    await see("未答 45");
    assert.equal(await page.locator('[id^="rv-"]').count(), 45, "答题回顾应逐题渲染 45 道");
    await page.waitForTimeout(300);
    const s = await store();
    assert.equal(s.history?.length, 1, `history 应为 1 条（StrictMode 重复写入?），实际 ${s.history?.length}`);
    assert.equal(s.wrongBook?.length, 20, `错题应收录 20 条，实际 ${s.wrongBook?.length}`);
    assert.equal(Object.keys(s.theoryDone ?? {}).length, 0, "未作答的快速刷题不应计入 theoryDone");
    const d = s.history[0].detail;
    assert.ok(d && d.mode === "normal" && d.total === 45 && d.keys.length === 45, `history.detail 应落库 45 题逐题数据，实际 ${JSON.stringify(d && { mode: d.mode, total: d.total, keys: d.keys.length })}`);
    assert.equal(Object.keys(d.answers).length, 0, "未作答时 detail.answers 应为空");
    await page.getByRole("button", { name: "返回首页" }).click();
    await see("备考总览");
  });

  // T4 官方全真卷深链 + 答题 + 判分 + 答题回顾筛选 + 返回首页不复发考试
  await step("T4 官方全真卷：深链自动开考→答题→官方判分→答题回顾→返回首页", async () => {
    await page.goto(BASE + "/?page=exam&paper=official", { waitUntil: "networkidle" });
    await see("第 1 / 190 题");
    await see("官方全真卷");
    await page.getByRole("button", { name: "错误 ×" }).click(); // 第 1 判断题官方答案为 √，此处故意答错以产生一道错题
    await page.getByRole("button", { name: "41", exact: true }).click(); // 答题卡跳到单选第 1 题
    await see("在浏览器中，要打开一个新的标签页");
    await page.getByRole("button", { name: /Ctrl \+ T/ }).click(); // 单选第 1 题官方答案 A = Ctrl + T
    await page.getByRole("button", { name: "交卷" }).click();
    await see("考试结束");
    await see("官方答案判定");
    const s = await store();
    assert.equal(s.history?.length, 2, `官方卷应记 1 次历史，实际累计 ${s.history?.length}`);
    // 逐题数据按数据侧校验：作答 2 题，答对数 = 两题与官方答案比对的结果
    const d = s.history[1].detail;
    assert.ok(d && d.mode === "official" && d.total === 190 && d.keys.length === 190, "官方卷 detail 应为 190 题");
    assert.deepEqual(d.answers, { oj1: ["×"], os1: ["A"] }, `detail.answers 应只含作答的 2 题，实际 ${JSON.stringify(d.answers)}`);
    const expectCorrect =
      (mock190.judge.find((x) => x.n === 1).answer === "×" ? 1 : 0) + (mock190.single.find((x) => x.n === 1).answer === "A" ? 1 : 0);
    assert.equal(d.correct, expectCorrect, `答对数应与官方答案比对一致：期望 ${expectCorrect}，实际 ${d.correct}`);
    // 答题回顾筛选：「答错 N」只显示答错的题，且逐题块展示正确答案与来源
    await see("答题回顾");
    // 解析：答错 / 未答的默认展开，答对的收起；顶部开关全部展开 / 收起；单题开关也能单独展开（官方卷 190 题都有解析）
    assert.equal(await page.getByTestId("explain-toggle").count(), 190, "官方卷每题都应有解析开关");
    assert.equal(await page.getByTestId("explain-panel").count(), 190 - expectCorrect, "默认只展开答错 / 未答的题");
    assert.equal(await page.locator("#rv-os1").getByTestId("explain-toggle").getAttribute("aria-expanded"), "false", "答对的题默认收起");
    await page.getByRole("button", { name: "展开全部解析" }).click();
    assert.equal(await page.getByTestId("explain-panel").count(), 190, "「展开全部解析」后应全部展开");
    await page.getByRole("button", { name: "收起全部解析" }).click();
    assert.equal(await page.getByTestId("explain-panel").count(), 0, "「收起全部解析」后应全部收起");
    await page.locator("#rv-oj1").getByTestId("explain-toggle").click();
    assert.equal(await page.locator("#rv-oj1").getByTestId("explain-panel").count(), 1, "单题开关应能展开");
    const wrongN = 2 - expectCorrect;
    await page.getByRole("button", { name: `答错 ${wrongN}`, exact: true }).click();
    assert.equal(await page.locator('[id^="rv-"]').count(), wrongN, `筛选「答错」后应只显示 ${wrongN} 题`);
    if (wrongN > 0) {
      await see("正确答案");
      await see("官方答案");
    }
    await page.getByRole("button", { name: "全部 190", exact: true }).click();
    assert.equal(await page.locator('[id^="rv-"]').count(), 190, "切回「全部」应显示 190 题");
    await page.getByRole("button", { name: "返回首页" }).click();
    await page.waitForTimeout(400);
    await see("备考总览");
    assert.ok(!page.url().includes("paper=official"), "返回首页应清除深链参数");
  });

  // T5 实操：入口/参考答案/切题/标记完成 + 简答草稿落库 + 核对功能（要点核对 / 导入 notebook / 填空 / 数据集）
  await step("T5 实操训练：草稿切题保留→标记完成→要点核对→导入 notebook 逐空判定→填空核对→数据集", async () => {
    await nav("实操训练").click();
    await page.locator("button", { hasText: "开始练习" }).nth(3).click();
    await see("2.2.1");
    await noScroll("实操题页");
    // 题目背景：长的默认只露出开头几行，点「展开全文」全部可见（不再有框内滚动），再点收起
    const bgBox = page.getByTestId("question-background");
    const bgHidden = () => bgBox.evaluate((el) => { const body = el.querySelector("[id]"); return body.scrollHeight - body.clientHeight; });
    const bgToggle = page.getByTestId("background-toggle");
    assert.equal(await bgToggle.getAttribute("aria-expanded"), "false", "长背景默认应收起");
    assert.ok((await bgHidden()) > 0, "收起时应只露出开头几行");
    await bgToggle.click();
    assert.equal(await bgToggle.getAttribute("aria-expanded"), "true", "点「展开全文」应展开");
    assert.ok((await bgHidden()) <= 1, "展开后应全部可见");
    await noScroll("展开题目背景");
    await bgToggle.click();
    assert.equal(await bgToggle.getAttribute("aria-expanded"), "false", "再点一下应收起");
    // 参考答案：默认收起（不透露内容）；展开后排满整张卡片、没有框内滚动，说明文字接回整段、代码单独成块并上色，与原文逐字相同；再收起
    const refToggle = page.getByTestId("reference-toggle");
    const refBody = page.getByTestId("reference-answer");
    assert.equal(await refToggle.getAttribute("aria-expanded"), "false", "参考答案默认应收起");
    assert.equal(await refBody.count(), 0, "收起时不应展示参考答案原文");
    await refToggle.click();
    await see("2.2.1.ipynb");
    assert.equal(squash(await refBody.innerText()), squash(practicalAnswers.answers["2.2.1"]), "页面上的参考答案应与原文逐字相同（不计空白）");
    assert.ok((await refBody.innerText()).includes("被错误预测为有严重逾期。"), "说明文字里被 PDF 折断的行应接回成整段");
    const refCode = refBody.getByTestId("reference-code");
    assert.equal(await refCode.count(), 1, "参考代码应单独成块");
    assert.ok((await refCode.innerText()).startsWith("import pandas as pd") && (await refCode.locator('[data-token="keyword"]').count()) > 0, "参考代码在代码块里，并且上了色");
    await noInnerScroll(refBody, "展开的参考答案");
    await noScroll("展开参考答案");
    await refToggle.click();
    assert.equal(await refBody.count(), 0, "收起后不应保留参考答案原文");
    // 简答草稿：输入 → 切题 → 切回，内容与 store 均应保留
    await page.locator("textarea").fill("SMOTE 后少数类召回从 0.15 提升到 0.75");
    await page.waitForTimeout(900); // 防抖 600ms 落库
    await page.locator("select").selectOption("2.2-2");
    await see("2.2.3");
    await page.locator("select").selectOption("2.2-0");
    await see("2.2.1");
    assert.equal(
      await page.locator("textarea").inputValue(),
      "SMOTE 后少数类召回从 0.15 提升到 0.75",
      "切题再切回，简答草稿应保留",
    );
    let s = await store();
    assert.equal(s.practicalAnswers?.["2.2-0"], "SMOTE 后少数类召回从 0.15 提升到 0.75", "简答草稿应落库 practicalAnswers");
    await page.getByRole("button", { name: "标记完成", exact: true }).click();
    await page.waitForTimeout(300);
    s = await store();
    assert.ok(s.practice?.["2.2-0"]?.done, "practice[2.2-0].done 应为 true（切回后标记当前题）");

    // ── 要点核对：检查前只列栏目与要求（不泄露要点）；检查后结论落库，改答案后提示重新检查 ──
    await page.locator("textarea").fill(table);
    assert.equal(await page.locator("textarea").count(), 1, "实操页应只有简答区这一个 textarea");
    await see("模型性能");
    assert.ok(!(await page.locator(".rounded-\\[14px\\]", { hasText: "要点核对" }).first().innerText()).includes("precision"), "检查前不应展示要点内容");
    await page.getByRole("button", { name: "对照要点检查" }).click();
    await see("已覆盖 14 / 15");
    s = await store();
    const short0 = s.practice?.["2.2-0"]?.check?.short;
    assert.ok(short0 && short0.result.sections.length === 3, "要点核对结果应落库 practice[2.2-0].check.short（3 栏）");
    assert.equal(short0.result.sections[0].hits, 8, "贴一张 sklearn 分类报告表格，模型性能 8 条应全部命中");
    assert.ok(s.practice?.["2.2-0"]?.done, "核对后不应冲掉已标记的完成状态");
    // 手动改判一条未覆盖的 → 记为已覆盖并计入；再点一下恢复自动
    const missMark = page.locator('[title^="自动判定：未覆盖"]');
    assert.equal(await missMark.count(), 15 - 14, "应恰有 1 条未覆盖");
    await missMark.first().click();
    await see("已覆盖 15 / 15");
    s = await store();
    assert.equal(Object.keys(s.practice["2.2-0"].check.short.manual).length, 1, "手动改判应记入 manual");
    await page.locator('[title^="已手动改判为「已覆盖」"]').first().click();
    await see("已覆盖 14 / 15");
    await page.locator("textarea").fill(`${table}\n补充一句`);
    await see("答案改过了");

    // ── 导入核对：Jupyter 导出的 HTML（带输出）→ 逐空全部与参考一致；填错的样例 → 指出问题 ──
    await page.locator("select").first().selectOption("2.2-1");
    await see("2.2.2");
    await page.setInputFiles('[data-testid="notebook-file"]', join(FIXTURES, "2.2.2-ran-lab.html"));
    await see("与参考一致 21");
    await see("21 / 21 空");
    s = await store();
    const code0 = s.practice?.["2.2-1"]?.check?.code;
    assert.ok(code0 && Object.values(code0.grade.verdicts).every((v) => v === "same"), "导入的 notebook 逐空结论应落库 practice[2.2-1].check.code");
    assert.ok(code0.run.ran && code0.run.failed === 0 && code0.run.unknown === 4, "HTML 里的输出应参与核对；结果文件里的数无从判断");
    await page.locator("select").first().selectOption("1.1-0");
    await see("1.1.1");
    await page.setInputFiles('[data-testid="notebook-file"]', join(FIXTURES, "1.1.1-sample-wrong.ipynb"));
    await see("17 / 22 分");
    await see("模板代码被改动 3");
    await see("1 处模板自带的代码被改动");
    await page.setInputFiles('[data-testid="notebook-file"]', join(FIXTURES, "2.2.2-ref.ipynb"));
    await see("是第 2.2.2 题的文件");

    // ── 填空题（4.x）：模板里的空位是输入框，草稿落库；填错位置的空只算「可能已覆盖」 ──
    await page.locator("select").first().selectOption("4.1-0");
    await see("4.1.1");
    assert.equal(await page.locator('[data-testid^="fill-"]').count(), 5, "4.x 应有 5 个空位输入框");
    assert.equal(await page.getByText("要点核对", { exact: true }).count(), 0, "没有简答要点的题不渲染要点核对");
    for (let i = 0; i < fills.length; i++) await page.getByTestId(`fill-${i + 1}`).fill(fills[i]);
    await page.getByRole("button", { name: "对照检查" }).click();
    await see("约 4.5 / 5 分");
    await see("没看到这一空特有的词：图像");
    s = await store();
    assert.deepEqual(s.practicalFills?.["4.1-0"], fills, "填空内容应落库 practicalFills[4.1-0]");
    assert.deepEqual(s.practice?.["4.1-0"]?.check?.fills?.result?.map((r) => r.state), ["hit", "hit", "hit", "maybe", "hit"], "填空核对结论应符合预期");

    // ── Excel 分析题（3.1.x）：数据集可看，默认按小时分组看均值 ──
    await page.locator("select").first().selectOption("3.1-2");
    await see("3.1.3");
    await page.getByTestId("dataset").waitFor();
    await see("16800 行 × 3 列");
    await see("07 时");
    await noScroll("Excel 分析题");
    s = await store();
    assert.equal(s.practicalFills?.["3.1-2"], undefined, "不是填空题的题不应写入 practicalFills");
  });

  // T6 环境助手：默认未检测（避免切页卡顿）→ 手动重新检测 + mock 安装 + mock Jupyter
  await step("T6 环境助手：按需检测→重新检测→一键安装(mock 日志)→启动 Jupyter(mock)", async () => {
    await nav("环境助手").click();
    await see("尚未检测本机环境");
    await page.getByRole("button", { name: /重新检测/ }).click();
    await see("已安装", 8000);
    await page.getByRole("button", { name: /一键安装缺失依赖/ }).click();
    await see("(mock) pip install");
    await see("安装完成 ✓", 10000);
    await page.getByRole("button", { name: "启动 Jupyter" }).click();
    await see("✓ Jupyter 已就绪");
    await page.getByRole("button", { name: /打开 Lab/ }).click(); // 浏览器预览模式应打日志而非开窗
    await see("浏览器预览模式");
  });

  // T7 理论学习：本章例题池（3.1.1 共 41 道，首三题固定为 单选 s70 → 判断 j153 → 多选 m70）
  await step("T7 理论学习：本章真题池→单选/判断/多选判分→掌握标记持久化", async () => {
    await nav("理论学习").click();
    await see("配套例题");
    await see("例题 1/41");
    const card = page.locator("div.bg-surface.border", { hasText: "配套例题" });
    // 第 1 题单选 s70：点最后一个选项按钮判分
    await card.locator("button").last().click();
    await see("正确答案");
    // 解析：答完即展开（学习页不放开关），单选题带逐项分析，整页不滚动
    assert.equal(await card.getByTestId("explain-panel").count(), 1, "答完应展开解析");
    assert.ok((await card.getByTestId("explain-panel").innerText()).includes("逐项分析"), "单选题的解析应带逐项分析");
    assert.equal(await card.getByTestId("explain-toggle").count(), 0, "学习页的解析答完即展开，不应有开关");
    await noScroll("展开解析");
    await page.getByRole("button", { name: "标记已掌握" }).click();
    await page.waitForTimeout(200);
    let s = await store();
    assert.equal(s.mastered?.["3.1.1"], true, "mastered[3.1.1] 应为 true");
    assert.ok(s.theoryDone?.["s70"], `单选作答应计入 theoryDone[s70]，实际 ${JSON.stringify(s.theoryDone ?? {})}`);
    // 第 2 题判断 j153：正确/错误 两按钮
    await page.getByRole("button", { name: "下一题" }).click();
    await see("例题 2/41");
    await page.getByRole("button", { name: "正确" }).click();
    await see("正确答案");
    assert.ok(!(await card.getByTestId("explain-panel").innerText()).includes("逐项分析"), "判断题的解析没有逐项分析");
    // 第 3 题多选 m70：勾选一个选项后提交
    await page.getByRole("button", { name: "下一题" }).click();
    await see("例题 3/41");
    await card.locator("button").filter({ hasText: /^A/ }).first().click(); // 勾选选项 A
    await page.getByRole("button", { name: "提交答案" }).click();
    await see("正确答案");
    assert.equal(await card.getByTestId("explain-panel").locator("li").count(), 5, "多选题的逐项分析应每项都有");
    // 第 4 题起继续轮换
    await page.getByRole("button", { name: "下一题" }).click();
    await see("例题 4/41");
    // 上一题回看：作答状态应保留（第 3 题多选已提交，正确答案仍在）
    await page.getByRole("button", { name: "上一题" }).click();
    await see("例题 3/41");
    await see("正确答案");
    // 答题卡网格跳题：点格 1 回第 1 题
    await page.locator("button[title^='单选']").first().click();
    await see("例题 1/41");
    await see("正确答案"); // 第 1 题已作答，状态保留
    // 筛选：只刷未做
    await page.getByRole("button", { name: /只刷未做/ }).click();
    await see("例题");
    // 「本题考点」弹层：打开→显示出处/讲义→Esc 关闭
    await page.getByRole("button", { name: "查看本题考点" }).click();
    await see("本题考点");
    await see("3.1");
    await page.keyboard.press("Escape");
    await page.getByText("本题考点", { exact: true }).waitFor({ state: "hidden", timeout: 4000 });
    await page.getByRole("button", { name: /^全部 41/ }).click(); // 切回全部
    s = await store();
    assert.ok(s.theoryDone?.["j153"], `判断作答应计入 theoryDone[j153]`);
    assert.ok(s.theoryDone?.["m70"], `多选作答应计入 theoryDone[m70]`);
    const wrongKeys = (s.wrongBook ?? []).map((w) => w.id);
    // 错题本键家族：刷题/练习 j|s|m+题库id，官方全真卷 oj|os|om+卷内序号
    assert.ok(wrongKeys.every((k) => /^[ojsm]{1,2}\d+$/.test(k)), `错题本键格式异常，实际 ${JSON.stringify(wrongKeys.slice(0, 8))}…`);
    // 题型筛选（可多选）：本章 41 题 = 单选 16 / 判断 12 / 多选 13。下面「状态 × 题型」的断言要求错题本里本章只有 m70 做错，
    // 可 T3 快速刷题的 45 道未答题是随机抽的（最多 20 条进错题本），时不时会落在本章（2026-12-26 实测「只刷错题 2」）——
    // 所以另开一份干净的学习数据（新的浏览器上下文，localStorage 是空的）来跑，只在本章做错 m70 这一道；本页的数据不动，T8 照常用
    const fresh = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p2 = await fresh.newPage();
    p2.on("pageerror", (e) => jsErrors.push("pageerror: " + e.message));
    p2.on("console", (m) => m.type() === "error" && jsErrors.push("console: " + m.text().slice(0, 160)));
    try {
      await p2.goto(BASE + "/", { waitUntil: "networkidle" });
      const see2 = (text, timeout = 6000) => p2.getByText(text, { exact: false }).first().waitFor({ timeout, state: "visible" });
      const btn = (name, exact = false) => p2.getByRole("button", { name, exact });
      const card2 = p2.locator("div.bg-surface.border", { hasText: "配套例题" });
      const grid = card2.locator("button[title^='单选'], button[title^='判断'], button[title^='多选']");
      await p2.getByRole("navigation").getByRole("button", { name: "理论学习" }).click();
      await see2("例题 1/41");
      // 第 3 题多选 m70：只勾 A 提交 → 做错，是本章唯一的一道错题
      await btn("下一题").click();
      await see2("例题 2/41");
      await btn("下一题").click();
      await see2("例题 3/41");
      await card2.locator("button").filter({ hasText: /^A/ }).first().click();
      await btn("提交答案").click();
      await see2("正确答案");
      await card2.locator("button[title^='单选']").first().click(); // 回第 1 题（单选 s70，未做）
      await see2("例题 1/41");
      // 只看多选 → 当前题被滤掉，直接落到首道多选 m70；上一题/下一题与答题卡只在多选里走
      await btn("多选 13", true).click();
      await see2("例题 3/41");
      assert.equal(await grid.count(), 13, "只看多选时答题卡应只有 13 格");
      assert.equal(await card2.locator("button[title^='多选']").count(), 13, "答题卡应全是多选格");
      await btn("下一题").click();
      await see2("例题 6/41"); // 下一道多选 m196，跳过中间的单选 s110 / 判断 j194
      // 再点「单选」叠加成两类；两组 chip 的计数互以对方的选择为范围
      await btn("单选 16", true).click();
      assert.equal(await grid.count(), 29, "多选 + 单选应共 29 格");
      assert.equal(await btn("全部 29", true).count(), 1, "「全部」的计数应是所选题型之和");
      await btn("上一题").click();
      await see2("例题 4/41"); // 单选 + 多选池里 m196 的上一题是 s110（跳过判断 j194）
      // 状态 × 题型叠加：「只刷错题」落到 m70，题型 chip 改按错题计数（单选 0 / 判断 0 / 多选 1）
      await btn("只刷错题 1", true).click();
      await see2("例题 3/41");
      await btn("多选 1", true).click(); // 取消多选，只剩单选 → 空池
      await see2("单选暂无错题记录。");
      assert.ok(await btn("下一题").isDisabled(), "空池时「下一题」应禁用");
      assert.equal(await grid.count(), 0, "空池时不应有答题卡格子");
      await btn("单选 0", true).click(); // 再取消单选 → 回到「全部题型」
      await see2("例题 3/41");
      await btn(/^全部 41/).click(); // 切回全部状态
      assert.equal(await grid.count(), 41, "还原后答题卡应回到 41 格");
      // 三种题型全选 = 不筛：归一成「全部题型」高亮
      for (const name of ["单选 16", "判断 12", "多选 13"]) await btn(name, true).click();
      assert.equal(await grid.count(), 41, "三种题型全选应等同不筛");
      assert.ok(await btn("全部题型", true).evaluate((el) => el.classList.contains("bg-accent")), "三种全选后「全部题型」应高亮");
    } catch (e) {
      // step 的失败截图拍的是本页；题型筛选跑在另一个页面上，这里补一张
      await p2.screenshot({ path: "/tmp/atp-impl/fail-7-type-filter.png" }).catch(() => {});
      throw e;
    } finally {
      await fresh.close().catch(() => {});
    }
  });

  // T8 成绩报告：历史场次回看 + 错题本展开看答案 + 导出下载 + 错题重练闭环（答对移出/未答保留）
  await step("T8 成绩报告：场次回看 + 错题展开答案 + 导出 / 导入 + 重练闭环", async () => {
    await nav("成绩错题").click();
    await see("错题本");
    // 模拟考记录：最近一场（T4 官方卷）可回看，弹层内复用答题回顾
    await see("模拟考记录");
    await page.getByRole("button", { name: "查看回顾" }).first().click();
    await see("答题回顾");
    await see("官方全真卷");
    assert.equal(await page.locator('[id^="rv-"]').count(), 190, "官方卷回看应还原 190 题");
    await page.getByRole("button", { name: /关闭/ }).click();
    await page.waitForTimeout(200);
    assert.equal(await page.locator('[id^="rv-"]').count(), 0, "关闭弹层后逐题块应消失");
    // 错题本：点一条展开 → 完整题干 + 正确答案（之前只能重做看不到答案）
    await page.getByRole("button", { name: /错 \d+ 次/ }).first().click();
    await see("正确答案");
    assert.equal(await page.locator('[id^="rv-"]').count(), 1, "展开一条错题应渲染一个题目详情块");
    // 错题本展开即带解析（默认展开），开关能收起
    assert.equal(await page.locator('[id^="rv-"]').getByTestId("explain-panel").count(), 1, "错题本展开后应显示解析");
    await page.locator('[id^="rv-"]').getByTestId("explain-toggle").click();
    assert.equal(await page.getByTestId("explain-panel").count(), 0, "点开关应能收起解析");
    await page.getByRole("button", { name: /错 \d+ 次/ }).first().click(); // 再点收起
    await page.waitForTimeout(150);
    assert.equal(await page.locator('[id^="rv-"]').count(), 0, "收起后详情块应消失");
    const dlP = page.waitForEvent("download", { timeout: 8000 });
    await page.getByRole("button", { name: /导出报告/ }).click();
    const dl = await dlP;
    assert.ok(dl.suggestedFilename().includes("备考报告"), "导出文件名应含 备考报告");
    // 导出的 JSON 应含实操数据（简答草稿、填空、核对结果）；别处的导出可通过「导入」合并回来，不清空现有内容
    const exported = JSON.parse(readFileSync(await dl.path(), "utf8"));
    assert.equal(exported.practicalAnswers?.["2.2-0"]?.slice(0, 20), table.slice(0, 20), "导出应包含实操简答草稿 practicalAnswers");
    assert.deepEqual(exported.practicalFills?.["4.1-0"], fills, "导出应包含填空内容 practicalFills");
    assert.equal(exported.practice?.["2.2-1"]?.check?.code?.file, "2.2.2-ran-lab.html", "导出应包含核对结果 practice[*].check");
    const imported = JSON.stringify({
      practice: { "3.2-3": { done: true, lastAt: "2026-12-01" } },
      practicalAnswers: { "2.2-3": "从别处导进来的一份草稿" },
    });
    const wrongBefore = (await store()).wrongBook?.length ?? 0;
    await page.getByTestId("import-file").setInputFiles({ name: "备考报告-2026-12-01.json", mimeType: "application/json", buffer: Buffer.from(imported) });
    await see("即将合并进本机数据");
    await page.getByRole("button", { name: "确认导入" }).click();
    await see("导入完成");
    const si = await store();
    assert.ok(si.practice?.["3.2-3"]?.done && si.practicalAnswers?.["2.2-3"] === "从别处导进来的一份草稿", "导入的实操进度与简答草稿应合并进 store");
    assert.equal(si.wrongBook?.length, wrongBefore, "导入不应清空现有数据");
    await page.getByTestId("import-file").setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from("{oops") });
    await see("不是有效的 JSON 文件");
    const before = (await store()).wrongBook?.length ?? 0;
    assert.ok(before > 0, "前置错题应非空");
    // 重练全部错题 → 自动开错题卷（无倒计时 + 默认「即刻出答案」）
    await page.getByRole("button", { name: /重练全部错题/ }).click();
    await see("错题重练");
    assert.equal(await page.locator(".font-mono.font-bold.text-bad").count(), 0, "错题重练不应显示倒计时");
    assert.equal(await page.getByTestId("instant-feedback-toggle").getAttribute("aria-pressed"), "true", "错题重练应默认开启即刻出答案");
    // 答对第一题（数据侧查答案：错题 key j/s/m+id → aiAnswers，oj/os/om+序号 → 官方卷）→ 交卷后该题应移出错题本
    const wb0 = (await store()).wrongBook[0];
    const mo = wb0.id.match(/^(o?)([jsm])(\d+)$/);
    assert.ok(mo, `错题 key 格式异常：${wb0.id}`);
    const qType = mo[2] === "j" ? "judge" : mo[2] === "s" ? "single" : "multi";
    const answer = mo[1]
      ? (qType === "judge" ? mock190.judge : qType === "single" ? mock190.single : mock190.multi).find(
          (x) => x.n === parseInt(mo[3]),
        )?.answer
      : aiAnswers[qType][mo[3]]?.a;
    assert.ok(answer, `未查到第一题答案：${wb0.id}`);
    if (qType === "judge") {
      await page.getByRole("button", { name: answer === "√" ? "正确 √" : "错误 ×" }).click();
    } else {
      for (const letter of answer.split("")) {
        await page
          .locator("div.bg-surface.border", { hasText: "标记疑问" })
          .first()
          .locator("button")
          .filter({ hasText: new RegExp(`^${letter}\\b`) })
          .first()
          .click();
      }
      if (qType === "multi") await page.getByRole("button", { name: "确认答案" }).click();
    }
    const fb = page.getByTestId("wrong-feedback");
    await fb.waitFor({ state: "visible", timeout: 4000 });
    const fbText = await fb.innerText();
    assert.ok(fbText.includes("回答正确") && fbText.includes("正确答案"), `即刻解析框应展示回答正确与正确答案，实际：${fbText}`);
    // 反馈框里的解析：有逐题解析的题放解析面板（900 题都有），没有时才退回讲义出处句
    assert.equal(await fb.getByTestId("explain-panel").count(), 1, "即刻出答案的反馈框应带逐题解析");
    await noScroll("展开即刻解析");
    const lessonBtn = fb.getByRole("button", { name: "去看讲义" });
    if ((await lessonBtn.count()) > 0) {
      await lessonBtn.click();
      await see("返回模拟考试");
      await page.getByRole("button", { name: "返回模拟考试" }).click();
      await fb.waitFor({ state: "visible", timeout: 4000 });
    }
    await page.getByRole("button", { name: "交卷" }).click();
    await see("考试结束");
    await page.waitForTimeout(300);
    const s = await store();
    const after = s.wrongBook?.length ?? 0;
    assert.equal(after, before - 1, `第一题已答对（${wb0.id}=${answer}），应移出错题本：${before}→${after}`);
    assert.ok(!s.wrongBook.some((w) => w.id === wb0.id), "答对的题不应残留在错题本");
    assert.ok(s.wrongBook.every((w) => w.count >= 1), "其余未作答题应原样保留");
  });

  // T9 应用内更新入口：侧边栏入口可见，浏览器预览模式弹窗降级提示（桌面应用才会真正检查）
  await step("T9 检查更新：侧边栏入口 + 弹窗预览模式降级", async () => {
    await nav("首页").click();
    await see("备考总览");
    await page.getByRole("button", { name: /检查更新 · v/ }).click();
    await see("无法完成检查");
    await see("浏览器预览模式不支持更新检查");
    await page.keyboard.press("Escape"); // 错误态允许 Esc 关闭
    await page.getByText("浏览器预览模式不支持更新检查").waitFor({ state: "hidden", timeout: 4000 });
  });

  // T10 官网链接入口：首页考试信息卡两入口 + 报考指南模拟平台行/本机凭据输入框
  await step("T10 官网链接：首页两入口 + 指南页模拟平台行与输入框", async () => {
    await see("官方网站（交大）");
    await see("在线模拟考试平台");
    await nav("报考指南").click();
    await see("官方在线模拟平台");
    await see("打开官方模拟平台");
    const ticket = page.getByPlaceholder("准考证号（仅存本机）");
    const idTail = page.getByPlaceholder("身份证后 6 位（仅存本机）");
    await ticket.fill("2612345678");
    await idTail.fill("ABC123");
    await page.waitForTimeout(200);
    const s = await store();
    assert.equal(s.mockProfile?.ticket, "2612345678", "准考证号应仅存本机 store");
    assert.equal(s.mockProfile?.idTail, "ABC123", "证件后 6 位应仅存本机 store");
  });

  // T11 倒计时递减 + 自动切下一题 + 切页保活 + 去看讲义无损返回
  await step("T11 模考体验：倒计时递减→自动下一题(末题不越界)→切页保活→去看讲义返回", async () => {
    const histBefore = (await store()).history?.length ?? 0;
    await nav("模拟考试").click();
    // 上一个场景（T8）的错题卷交卷后成绩页留在会话里（切页保活），切回来恢复的是成绩页而不是开考首页：
    // 先从成绩页「返回首页」退场（清掉会话，不新增历史），再进来才是开考首页
    const backHome = page.getByRole("button", { name: "返回首页" });
    await Promise.race([see("理论模拟考试").catch(() => {}), backHome.waitFor({ timeout: 6000 }).catch(() => {})]);
    if (await backHome.isVisible()) {
      await backHome.click();
      await see("备考总览");
      await nav("模拟考试").click();
    }
    await see("理论模拟考试");
    await page.locator("div.cursor-pointer").nth(3).getByRole("button", { name: "开始考试", exact: true }).click();
    await see("第 1 / 45 题");
    // 1. 倒计时递减
    const timerText = () => page.locator(".font-mono.font-bold.text-bad").first().innerText();
    const toSec = (t) => {
      const [m, s] = t.trim().split(":").map(Number);
      return m * 60 + s;
    };
    const t0 = toSec(await timerText());
    await page.waitForTimeout(1300);
    const t1 = toSec(await timerText());
    assert.ok(t1 < t0, `倒计时应正常递减：${t0}s -> ${t1}s`);
    // 2. 自动切换下一题（判断题点选后自动跳到第 2 题）
    await page.getByRole("button", { name: "正确 √" }).click();
    await see("第 2 / 45 题", 3000);
    // 3. 切页保活（切到理论学习，再点模拟考试，题号与已答状态保留）
    await nav("理论学习").click();
    await see("配套例题");
    await page.waitForTimeout(1100);
    await nav("模拟考试").click();
    await see("第 2 / 45 题");
    await see("已答 1/45");
    const t2 = toSec(await timerText());
    assert.ok(t2 < t1, `切走期间倒计时应继续走：${t1}s -> ${t2}s`);
    // 4. 最后一题（多选题）不越界、也不误跳
    await page.getByRole("button", { name: "45", exact: true }).click();
    await see("第 45 / 45 题");
    // 5. 交卷后在答题回顾中点「去看讲义」→ 理论学习显示「返回模拟考试」→ 返回后历史记录不重复增加
    await page.getByRole("button", { name: "交卷" }).click();
    await see("考试结束");
    const goLesson = page.getByRole("button", { name: "去看讲义" }).first();
    await goLesson.waitFor({ state: "visible", timeout: 4000 });
    await goLesson.click();
    await see("返回模拟考试");
    await page.getByRole("button", { name: "返回模拟考试" }).click();
    await see("考试结束");
    await page.waitForTimeout(300);
    assert.equal((await store()).history?.length, histBefore + 1, "从讲义返回答题回顾不应重复记录考试历史");
    await page.getByRole("button", { name: "返回首页" }).click();
    await see("备考总览");
  });

  await browser.close();
}

run()
  .catch((e) => results.push(["FAIL", "测试执行中断", String(e).slice(0, 200)]))
  .finally(() => {
    console.log("\n===== 自动化 UI 测试结果 =====");
    for (const [st, name, msg] of results)
      console.log(`${st === "PASS" ? "✅" : "❌"} ${name}${msg ? `\n   └ ${msg}` : ""}`);
    const fails = results.filter((r) => r[0] === "FAIL").length;
    if (jsErrors.length) {
      console.log(`\n⚠️ 页面 JS 报错 ${jsErrors.length} 条：`);
      for (const e of [...new Set(jsErrors)].slice(0, 8)) console.log("   · " + e);
    } else console.log("\n页面无 JS 报错");
    console.log(`\n${results.length - fails}/${results.length} 通过`);
    process.exit(fails ? 1 : 0);
  });

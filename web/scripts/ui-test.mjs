// 网页版（H5 / PC）的自动化 UI 测试：playwright-core + 系统 Edge（无头）
// 运行：node web/scripts/ui-test.mjs             电脑 1440×900（侧栏）
//       node web/scripts/ui-test.mjs --mobile    手机 390×844（顶栏 + 底部 tab，触屏：代码题的空位靠底部输入条填）
// 需先起网页版 dev server：npm run dev:web（端口 5173）
// 代码题在浏览器里真正运行 Python 的部分不在这里（要下载运行时和素材，见 npm run test:runtime）；这里把资源请求全部拦掉。
import assert from "node:assert";
import { fillBlanks, launchBrowser, trackJsErrors } from "./browser.mjs";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const lessons = require("../../src/data/lessons.json");
const practicalAnswers = require("../../src/data/practicalAnswers.json");
const blanks = require("../../src/data/practicalBlanks.json").blanks;
const FIXTURES = fileURLToPath(new URL("../../scripts/fixtures/", import.meta.url)); // 与桌面版 E2E 共用夹具

const BASE = "http://localhost:5173";
const MOBILE = process.argv.includes("--mobile");
const NAV_NAME = MOBILE ? "底部导航" : "主导航";
const TAB = MOBILE
  ? { home: "首页", learn: "理论", exam: "模考", practical: "实操", report: "成绩" }
  : { home: "首页", learn: "理论学习", exam: "模拟考试", practical: "实操训练", report: "成绩错题" };
const results = [];
const jsErrors = [];

async function run() {
  const browser = await launchBrowser();
  const context = await browser.newContext(
    MOBILE
      ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
      : { viewport: { width: 1440, height: 900 } },
  );
  // 代码题的运行环境要下载 Python 运行时、库和素材，不在这份界面测试的范围里（见 npm run test:runtime）。
  // 把资源请求（本站 /assets/ 与公开镜像）全部拦掉：电脑端打开代码题会自动准备，这里让它立刻失败，正好验证失败后的提示与「更换资源地址」入口
  await context.route(/\/assets\/|registry\.npmmirror\.com\/|jsdelivr\.net\//, (route) => route.abort());
  const page = await context.newPage();
  trackJsErrors(page, jsErrors);

  mkdirSync("/tmp/atp-web", { recursive: true });
  const step = async (name, fn) => {
    try {
      await fn();
      results.push(["PASS", name, ""]);
    } catch (e) {
      results.push(["FAIL", name, String(e.message ?? e).slice(0, 260)]);
      await page.screenshot({ path: `/tmp/atp-web/fail-${MOBILE ? "mobile" : "desktop"}-${results.length}.png` }).catch(() => {});
    }
  };
  const tabbar = page.getByRole("navigation", { name: NAV_NAME });
  const nav = (label) => tabbar.getByRole("button", { name: label }).click();
  const guideBtn = () => page.getByRole("banner").getByRole("button", { name: "报考指南" });
  const store = () => page.evaluate(() => { const p = JSON.parse(localStorage.getItem("atp.store.v1") ?? "{}"); return p.state ?? p; }); // zustand persist 信封
  const see = (text, timeout = 6000) =>
    page.getByText(text, { exact: false }).first().waitFor({ timeout, state: "visible" });
  // 每个页面都在自己的区域里滚动，整份文档不该出现滚动条：某个包裹层把高度约束弄丢就会撑破整页
  const noScroll = async (label) => {
    const m = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
      sh: document.documentElement.scrollHeight,
      ch: document.documentElement.clientHeight,
    }));
    assert.ok(m.sw <= m.cw && m.sh <= m.ch, `${label}：整页不应出现滚动（文档 ${m.sw}×${m.sh}，视口 ${m.cw}×${m.ch}）`);
    // 各区域自己的滚动容器也不该横向溢出：overflow-y 是 auto 时 overflow-x 跟着成了 auto，一段换不了行的长文字会把整列撑宽，
    // 手机上多出一条横向滚动条——内容都在这个容器里，文档本身量不出来。自己就是滚动区的（overflow-x-auto / overflow-auto，如数据表）不算
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll("*")]
        .filter((el) => {
          const name = String(el.className?.baseVal ?? el.className);
          return /(auto|scroll)/.test(getComputedStyle(el).overflowY) && !/\boverflow-(x-)?auto\b|\boverflow-x-scroll\b/.test(name) && el.scrollWidth > el.clientWidth + 1;
        })
        .map((el) => `${el.scrollWidth}>${el.clientWidth} ${String(el.className?.baseVal ?? el.className).slice(0, 60)}`),
    );
    assert.deepEqual(wide, [], `${label}：滚动容器不应横向溢出`);
  };
  // 页面静止时不该一直重渲染：量一小段时间内主线程忙了多久。曾经作答器每渲染一次就去查一遍缓存、又触发渲染，
  // 打开代码题后空转掉大半个核心——页面上看不出任何异常，只有手机发烫、耗电
  const quiet = async (label, ms = 1500) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const busy = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration")?.value ?? 0;
    const before = await busy();
    await page.waitForTimeout(ms);
    const task = (await busy()) - before;
    await cdp.detach().catch(() => {});
    assert.ok(task < 0.4, `${label}：页面静止时不该持续重渲染（${ms} 毫秒内主线程忙了 ${Math.round(task * 1000)} 毫秒）`);
  };
  const fontSize = (locator) => locator.evaluate((el) => getComputedStyle(el).fontSize);
  // 一块内容展开之后不该再有框内滚动（应该全部看得见）
  const noInnerScroll = (locator, label) =>
    locator
      .evaluate((el) => [...el.querySelectorAll("*")].filter((c) => c.scrollHeight > c.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(c).overflowY)).length)
      .then((n) => assert.equal(n, 0, `${label}：不应有框内滚动`));
  const squash = (s) => s.replace(/\s+/g, "");
  // T5 与 T8 共用的实操夹具内容（作答后核对，再在成绩页核对导出）
  const table = readFileSync(join(FIXTURES, "short-2.2.1-table.txt"), "utf8");
  const fills = readFileSync(join(FIXTURES, "fills-4.1.1.txt"), "utf8").trimEnd().split("\n");

  await page.goto(BASE + "/", { waitUntil: "networkidle" });

  if (!MOBILE) {
    // W1 侧栏导航 + 网页版没有本机环境相关入口
    await step("W1 侧栏可进入全部 6 个页面，且没有环境助手相关入口", async () => {
      assert.equal(await tabbar.getByRole("button", { name: "环境助手" }).count(), 0, "网页版不应有环境助手入口");
      for (const [item, hint] of [
        ["报考指南", "报名条件"],
        ["理论学习", "配套例题"],
        ["模拟考试", "理论模拟考试"],
        ["实操训练", "官方 40 题"],
        ["成绩错题", "成绩报告"],
        ["首页", "备考总览"],
      ]) {
        await nav(item);
        await see(hint);
        await noScroll(item);
      }
      assert.equal(await page.getByText("环境检测", { exact: true }).count(), 0, "网页版首页不应有「环境检测」");
      assert.equal(await page.getByRole("button", { name: "打开环境助手" }).count(), 0, "网页版首页不应有「打开环境助手」");
      assert.equal(page.url().includes("page="), false, "首页地址应保持干净");
    });

    // W2 地址栏路由：导航写地址、返回键还原、刷新停在当前页
    await step("W2 地址栏路由：导航写入地址 → 返回键还原页面 → 刷新停在当前页", async () => {
      await nav("理论学习");
      await see("配套例题");
      assert.ok(page.url().includes("page=learn"), `地址栏应带 page=learn，实际 ${page.url()}`);
      await nav("模拟考试");
      await see("理论模拟考试");
      await page.goBack();
      await see("配套例题");
      assert.ok(page.url().includes("page=learn"), `返回后应回到 page=learn，实际 ${page.url()}`);
      await page.reload({ waitUntil: "networkidle" });
      await see("配套例题");
      assert.equal(await page.title(), "理论学习 · AI Trainer Prep 网页版");
    });

    // W3 快速刷题：StrictMode 不重复记录；「返回首页」顶掉考试地址
    await step("W3 快速刷题：开考→交卷→计分→历史恰好 1 条→返回首页顶掉考试地址", async () => {
      await nav("模拟考试");
      await page.locator("div.cursor-pointer").nth(3).getByRole("button", { name: "开始考试", exact: true }).click();
      await see("第 1 / 45 题");
      await noScroll("答题页");
      for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "下一题" }).click();
      const len = await page.evaluate(() => history.length);
      await page.getByRole("button", { name: "交卷" }).click();
      await see("考试结束");
      await see("综合得分");
      await noScroll("考试结果页");
      const s = await store();
      assert.equal(s.history?.length, 1, `history 应为 1 条（StrictMode 重复写入?），实际 ${s.history?.length}`);
      assert.equal(s.wrongBook?.length, 20, `错题应收录 20 条，实际 ${s.wrongBook?.length}`);
      await page.getByRole("button", { name: "返回首页" }).click();
      await see("备考总览");
      assert.equal(await page.evaluate(() => history.length), len, "返回首页应顶掉当前地址，而不是新增一条历史");
      assert.equal(page.url().includes("page="), false, "返回首页后地址应干净");
      // 返回键回到的是进考试前的页面，而不是再次进考试
      await page.goBack();
      await see("配套例题");
    });

    // W4 官方全真卷深链
    await step("W4 官方全真卷深链：自动开考→作答→官方判分→返回首页后刷新不复发考试", async () => {
      await page.goto(BASE + "/?page=exam&paper=official", { waitUntil: "networkidle" });
      await see("第 1 / 190 题");
      await see("官方全真卷");
      await page.getByRole("button", { name: "错误 ×" }).click(); // 第 1 判断题官方答案为 √，故意答错以产生一道错题
      await page.getByRole("button", { name: "41", exact: true }).click(); // 答题卡跳到单选第 1 题
      await see("在浏览器中，要打开一个新的标签页");
      await page.getByRole("button", { name: /Ctrl \+ T/ }).click(); // 单选第 1 题官方答案 A = Ctrl + T
      await page.getByRole("button", { name: "交卷" }).click();
      await see("考试结束");
      await see("官方答案判定");
      await see("答题回顾");
      // 解析：默认只展开答错 / 未答的题（oj1 答错、os1 答对、其余未答），顶部开关全部展开 / 收起；190 块都展开时页面也不出滚动条
      assert.equal(await page.getByTestId("explain-toggle").count(), 190, "官方卷每题都应有解析开关");
      assert.equal(await page.getByTestId("explain-panel").count(), 189, "默认只展开答错 / 未答的题");
      await page.getByRole("button", { name: "展开全部解析" }).click();
      assert.equal(await page.getByTestId("explain-panel").count(), 190, "「展开全部解析」后应全部展开");
      await noScroll("全部展开解析");
      await page.getByRole("button", { name: "收起全部解析" }).click();
      assert.equal(await page.getByTestId("explain-panel").count(), 0, "「收起全部解析」后应全部收起");
      assert.equal((await store()).history?.length, 2, `官方卷应记 1 次历史，实际累计 ${(await store()).history?.length}`);
      await page.getByRole("button", { name: "返回首页" }).click();
      await see("备考总览");
      assert.equal(page.url().includes("paper=official"), false, "返回首页应清除深链参数");
      await page.reload({ waitUntil: "networkidle" });
      await see("备考总览");
      assert.equal(await page.getByText("第 1 / 190 题").count(), 0, "刷新后不应重新进入考试");
    });

    // W5 实操作答全流程
    await step("W5 实操作答：列表进入→切题改地址→要点核对→导入 notebook→代码作答器→填空→数据集→上/下一题", async () => {
      await nav("实操训练");
      await page.locator("button", { hasText: "开始练习" }).nth(0).click();
      await see("1.1.1");
      assert.ok(/page=practical-exam/.test(page.url()) && /group=1\.1/.test(page.url()) && /idx=0/.test(page.url()), `应进入 1.1.1 并落到地址栏，实际 ${page.url()}`);
      const sel = page.locator("select").first();
      // 题目背景：长的默认只露出开头几行（不再有框内滚动条），点「展开全文」看到全部——1.1.1 带字段表；再点收起
      const bgBox = page.getByTestId("question-background");
      const bgState = () =>
        bgBox.evaluate((el) => {
          const body = el.querySelector("[id]");
          return { hidden: body.scrollHeight - body.clientHeight, expanded: el.querySelector('[data-testid="background-toggle"]')?.getAttribute("aria-expanded") ?? null };
        });
      let bg = await bgState();
      assert.deepEqual([bg.expanded, bg.hidden > 0], ["false", true], `长背景默认应收起、且内容比露出的多，实际 ${JSON.stringify(bg)}`);
      await page.getByTestId("background-toggle").click();
      bg = await bgState();
      assert.deepEqual([bg.expanded, bg.hidden <= 1], ["true", true], `展开后应全部可见、没有框内滚动，实际 ${JSON.stringify(bg)}`);
      const bgText = await bgBox.innerText();
      assert.ok(bgText.includes("包含以下字段") && bgText.includes("PatientID"), "展开后应看到字段表");
      await noScroll("展开题目背景");
      await page.getByTestId("background-toggle").click();
      assert.equal((await bgState()).expanded, "false", "再点一下应收起");
      // 切题后回到收起状态；不到四行的背景不需要「展开全文」
      await sel.selectOption("1.2-1");
      await see("1.2.2");
      assert.equal(await page.getByTestId("background-toggle").count(), 0, "短背景不需要「展开全文」");
      await sel.selectOption("1.1-0");
      await see("1.1.1");
      assert.equal((await bgState()).expanded, "false", "切走再切回，题目背景应回到收起状态");
      const len = await page.evaluate(() => history.length);
      await sel.selectOption("2.2-0");
      await see("2.2.1");
      assert.ok(/group=2\.2/.test(page.url()), "切题应同步到地址栏");
      assert.equal(await page.evaluate(() => history.length), len, "切题应顶掉当前地址（返回键回到题目列表，而不是上一题）");

      // 要点核对
      await page.locator("textarea").fill(table);
      assert.equal(await page.locator("textarea").count(), 1, "作答页应只有简答区这一个 textarea");
      await page.getByRole("button", { name: "对照要点检查" }).click();
      await see("已覆盖 14 / 15");
      let s = await store();
      assert.equal(s.practice?.["2.2-0"]?.check?.short?.result.sections.length, 3, "要点核对结果应落库 practice[2.2-0].check.short（3 栏）");
      await noScroll("简答题");
      await page.getByRole("button", { name: "标记完成", exact: true }).click();
      await see("已完成");
      s = await store();
      assert.ok(s.practice?.["2.2-0"]?.done, "标记完成后 practice[2.2-0].done 应为 true");

      // 导入核对 + 代码模板
      await sel.selectOption("2.2-1");
      await page.setInputFiles('[data-testid="notebook-file"]', join(FIXTURES, "2.2.2-ran-lab.html"));
      await see("与参考一致 21");
      await sel.selectOption("1.1-0");
      await page.setInputFiles('[data-testid="notebook-file"]', join(FIXTURES, "1.1.1-sample-wrong.ipynb"));
      await see("17 / 22 分");

      // 代码作答器：官方模板只读，下划线处是输入框；导入的填写内容可以带回作答器，填写内容自动落库，「检查答案」用同一套判分
      assert.equal(await page.locator('[data-testid^="blank-"]').count(), 22, "1.1.1 应有 22 个空位输入框");
      assert.equal(await page.getByText("展开模板", { exact: false }).count(), 0, "只读的代码模板卡已被作答器取代");
      // 模板代码有语法高亮；空着的空位不窄于原卷这段下划线
      const code = page.locator('[data-testid="code-1"]');
      assert.ok((await code.locator('[data-token="keyword"]').count()) >= 2, "代码格里的关键字（import / as）应有着色标记");
      assert.ok((await code.locator('[data-token="string"]').count()) >= 2, "代码格里的字符串应有着色标记");
      const slotBox = await page.getByTestId("blank-0").evaluate((el) => {
        const probe = document.createElement("span");
        probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre";
        probe.style.font = getComputedStyle(el).font;
        probe.textContent = "0".repeat(50);
        el.parentElement.appendChild(probe);
        const ch = probe.getBoundingClientRect().width / 50;
        probe.remove();
        return { w: el.getBoundingClientRect().width, ch, run: el.nextElementSibling.textContent.length };
      });
      assert.ok(slotBox.run >= 5 && slotBox.w >= slotBox.run * slotBox.ch, `空着时空位宽度（${slotBox.w.toFixed(0)}px）不应小于下划线长度（${slotBox.run} 字符 ≈ ${(slotBox.run * slotBox.ch).toFixed(0)}px）`);
      await page.getByRole("button", { name: "填入作答器" }).click();
      const v0 = await page.getByTestId("blank-0").inputValue();
      assert.ok(v0.trim(), "「填入作答器」应把导入文件里的填写内容放进空位");
      await page.waitForFunction((v) => JSON.parse(localStorage.getItem("atp.store.v1") ?? "{}").state?.practicalCodeFills?.["1.1-0"]?.[0] === v, v0, { timeout: 5000 });
      await page.getByRole("button", { name: "检查答案" }).click();
      await page.getByTestId("check-summary").waitFor();
      await see("来源：网页版逐空比对");
      // 电脑端自动准备运行环境：资源请求被拦，应给出明确的失败提示和「更换资源地址」入口（弹窗用 Esc 关闭）
      await page.getByTestId("runtime-error").waitFor({ timeout: 20000 });
      await page.getByRole("button", { name: "更换资源地址" }).click();
      await page.getByTestId("asset-settings").waitFor();
      await noScroll("资源地址设置");
      await page.keyboard.press("Escape");
      await page.getByTestId("asset-settings").waitFor({ state: "hidden", timeout: 5000 });
      await noScroll("代码题");
      await quiet("代码题");
      // 空位输入的辅助：括号自动配对（光标落在中间）、粘贴的多行并成一行、一键跳到没填的空
      const slot = page.getByTestId("blank-21");
      await page.getByTestId("blank-20").fill("");
      await slot.fill("");
      await slot.click();
      await page.keyboard.type("np.where(");
      assert.equal(await slot.inputValue(), "np.where()", "输入左括号应自动补上右括号");
      assert.equal(await slot.evaluate((el) => el.selectionStart), 9, "配对之后光标应落在括号中间（np.where 共 8 个字符，光标在第 9 位）");
      await slot.evaluate((el) => {
        const dt = new DataTransfer();
        dt.setData("text/plain", "  a,\n        b \n");
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      });
      assert.equal(await slot.inputValue(), "np.where(a, b)", "粘贴进来的多行代码应并成一行、去掉多余的空白");
      // 只做了静态比对、没有运行：与参考写法不同的空是黄色待验证，不能标成通过、也不得分（ok 只表示「写法不同但运行通过」）
      await page.getByRole("button", { name: "检查答案" }).click();
      await page.waitForFunction(() => /border-warn/.test(document.getElementById("blank-21")?.className ?? ""), null, { timeout: 5000 });
      assert.match(await page.getByTestId("check-summary").innerText(), /写法不同/, "核对摘要应写明还有待运行验证的空");
      // 「下一个没填的」：落在当前空位之后第一个还空着的空，后面没有了就绕回第一个（空白或只有下划线都算没填）
      const emptiesNow = () =>
        page.evaluate(() =>
          [...document.querySelectorAll('[data-testid^="blank-"]')]
            .filter((el) => {
              const v = el.value.trim();
              return !v || /^_+$/.test(v);
            })
            .map((el) => Number(el.dataset.testid.slice(6))),
        );
      const empties = await emptiesNow();
      assert.ok(empties.includes(20) && !empties.includes(21), `清空过的空位应算没填（现在没填的是 ${JSON.stringify(empties)}）`);
      const focusedBlank = () => page.evaluate(() => document.activeElement?.id ?? "");
      await page.getByTestId("next-empty").click();
      await page.waitForFunction((id) => document.activeElement?.id === id, `blank-${empties[0]}`, { timeout: 3000 });
      assert.match(await page.getByTestId("slot-pos").innerText(), new RegExp(`第 ${empties[0] + 1} / 22 空`), "导航上应显示当前是第几个空");
      await page.getByTestId("next-empty").click();
      const second = empties.find((id) => id > empties[0]) ?? empties[0];
      await page.waitForFunction((id) => document.activeElement?.id === id, `blank-${second}`, { timeout: 3000 });
      await noScroll("空位输入");

      // 填空
      await sel.selectOption("4.1-0");
      await see("4.1.1");
      assert.equal(await page.locator('[data-testid^="fill-"]').count(), 5, "4.x 应有 5 个空位输入框");
      for (let i = 0; i < fills.length; i++) await page.getByTestId(`fill-${i + 1}`).fill(fills[i]);
      await page.getByRole("button", { name: "对照检查" }).click();
      await see("约 4.5 / 5 分");

      // 2.1.1 第 5 步是一长串带引号的英文列名（'a'、'b'、…），按断行规则中间换不了行：曾把左栏撑宽、盖到右栏上
      await sel.selectOption("2.1-0");
      await see("2.1.1");
      await noScroll("2.1.1 题目要求");

      // 数据集 + 上/下一题。数据集是按需加载的分包：下载失败时要给出提示、能重试（先拦一次，再放开）
      const datasetReq = /\/src\/data\/datasets\/3\.1\.3\.json/;
      const errsBefore = jsErrors.length;
      await page.route(datasetReq, (route) => route.abort());
      await sel.selectOption("3.1-2");
      await page.getByTestId("dataset-failed").waitFor();
      assert.equal(await page.getByTestId("dataset").count(), 0, "数据集没加载出来时不应显示空的表格");
      await page.unroute(datasetReq);
      await page.getByTestId("dataset-failed").getByRole("button", { name: "重试" }).click();
      await page.getByTestId("dataset").waitFor();
      await see("16800 行 × 3 列");
      // 被拦掉的那一次加载会在控制台留一条「加载失败」，是测试自己制造的，不算页面报错
      for (let i = jsErrors.length - 1; i >= errsBefore; i--) if (/datasets\/3\.1\.3\.json/.test(jsErrors[i])) jsErrors.splice(i, 1);
      await noScroll("Excel 分析题");
      await page.getByRole("button", { name: "下一题" }).click();
      await see("3.1.4");
      assert.ok(/idx=3/.test(page.url()), `下一题应落到地址栏 idx=3，实际 ${page.url()}`);
      await page.getByRole("button", { name: "上一题" }).click();
      await see("3.1.3");
    });

    // W6 ?ref=1 深链
    await step("W6 ?ref=1 深链：进入实操题即展开参考答案（排满卡片、没有框内滚动、与原文逐字相同）", async () => {
      const ref = practicalAnswers.answers["2.2.1"];
      await page.goto(BASE + "/?page=practical-exam&group=2.2&idx=0&ref=1", { waitUntil: "networkidle" });
      const toggle = page.getByTestId("reference-toggle");
      const body = page.getByTestId("reference-answer");
      await see("收起答案");
      assert.equal(await toggle.getAttribute("aria-expanded"), "true", "?ref=1 进来就应是展开的");
      assert.equal(await body.count(), 1, "参考答案应已展开");
      assert.equal(squash(await body.innerText()), squash(ref), "页面上的参考答案应与原文逐字相同（不计空白）");
      assert.ok((await body.innerText()).includes("被错误预测为有严重逾期。"), "说明文字里被 PDF 折断的行应接回成整段");
      const code = body.getByTestId("reference-code");
      assert.equal(await code.count(), 1, "参考代码应单独成块");
      assert.ok((await code.innerText()).startsWith("import pandas as pd") && (await code.locator('[data-token="keyword"]').count()) > 0, "参考代码在代码块里，并且上了色");
      await noInnerScroll(body, "展开的参考答案");
      await noScroll("展开参考答案");
      await toggle.click();
      await see("展开参考答案");
      await see("先自己作答，做完再展开对照");
      assert.equal(await body.count(), 0, "收起后不应保留参考答案原文");
    });

    // W7 看讲义深链
    await step("W7 「去看讲义」深链：错题→理论学习落到对应章节，返回键回到成绩页", async () => {
      await page.goto(BASE + "/?page=report", { waitUntil: "networkidle" });
      await see("错题本");
      // 错题展开是手风琴式（一次只开一条）；题库里约 15% 的题没有章节标签、不显示「去看讲义」，所以逐条展开直到找到带考点的
      const rows = page.getByRole("button", { name: /错 \d+ 次/ });
      const n = await rows.count();
      let found = false;
      for (let i = 0; i < n && !found; i++) {
        await rows.nth(i).click();
        found = await page
          .getByRole("button", { name: "去看讲义" })
          .first()
          .waitFor({ state: "visible", timeout: 1500 })
          .then(() => true, () => false);
      }
      assert.ok(found, `展开 ${n} 条错题都没找到「去看讲义」（题库 900 题里不应有这么多无章节标签的题）`);
      assert.equal(await page.getByTestId("explain-panel").count(), 1, "错题本展开后应带解析（默认展开）");
      await page.getByRole("button", { name: "去看讲义" }).first().click();
      const code = new URL(page.url()).searchParams.get("chapter");
      assert.ok(code && lessons.lessons[code], `地址栏应带 chapter=章节代码，实际 ${page.url()}`);
      await see(lessons.lessons[code].title);
      await page.goBack();
      await see("成绩报告");
      assert.ok(page.url().includes("page=report"), `返回应回到成绩页，实际 ${page.url()}`);
    });

    // W8 成绩页导出 / 导入
    await step("W8 成绩页：导出含实操数据 → 导入合并 → 坏文件提示", async () => {
      await nav("成绩错题");
      await see("错题本");
      const dlP = page.waitForEvent("download", { timeout: 8000 });
      await page.getByRole("button", { name: /导出报告/ }).click();
      const dl = await dlP;
      const exported = JSON.parse(readFileSync(await dl.path(), "utf8"));
      assert.equal(exported.practicalAnswers?.["2.2-0"]?.slice(0, 20), table.slice(0, 20), "导出应包含实操简答草稿 practicalAnswers");
      assert.deepEqual(exported.practicalFills?.["4.1-0"], fills, "导出应包含填空内容 practicalFills");
      assert.equal(exported.practice?.["2.2-1"]?.check?.code?.file, "2.2.2-ran-lab.html", "导出应包含核对结果 practice[*].check");
      assert.ok(exported.practicalCodeFills?.["1.1-0"]?.[0]?.trim(), "导出应包含代码作答器的填写内容 practicalCodeFills");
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
      await noScroll("成绩页");
    });
  } else {
    // M1 手机外壳：底部 tab + 顶栏
    await step("M1 手机外壳：底部 5 个 tab 与顶栏「报考指南」都能进入，页面不出现整页滚动", async () => {
      assert.equal(await page.getByRole("navigation", { name: "主导航" }).isVisible(), false, "手机上不显示侧栏");
      for (const [tab, hint] of [
        ["home", "备考总览"],
        ["learn", "配套例题"],
        ["exam", "理论模拟考试"],
        ["practical", "官方 40 题"],
        ["report", "成绩报告"],
      ]) {
        await nav(TAB[tab]);
        await see(hint);
        await noScroll(TAB[tab]);
        assert.equal(await tabbar.getByRole("button", { name: TAB[tab] }).getAttribute("aria-current"), "page", `「${TAB[tab]}」应高亮`);
      }
      assert.equal(await page.getByRole("button", { name: "打开环境助手" }).count(), 0, "网页版不应有「打开环境助手」");
      await guideBtn().click();
      await see("报名条件");
      await see("网页版说明");
      assert.equal(await page.getByRole("button", { name: "去导入素材" }).count(), 0, "网页版报考指南不应有「去导入素材」");
      await noScroll("报考指南");
      await page.getByRole("button", { name: "去实操核对" }).click();
      await see("官方 40 题");
      assert.ok(page.url().includes("page=practical"), `应进入实操训练，实际 ${page.url()}`);
    });

    // M2 理论学习目录抽屉
    await step("M2 理论学习：目录抽屉选章 → 页头跟随 → 作答例题", async () => {
      await nav(TAB.learn);
      await see("配套例题");
      await page.getByRole("button", { name: "目录" }).click();
      await see("选择章节");
      await page.getByRole("button", { name: /数据分析高阶方法/ }).click();
      await page.getByText("选择章节", { exact: true }).waitFor({ state: "hidden", timeout: 4000 });
      await see("数据分析高阶方法");
      const card = page.locator("div.bg-surface.border", { hasText: "配套例题" });
      await card.locator("button").last().click();
      await see("正确答案");
      assert.equal(await card.getByTestId("explain-panel").count(), 1, "答完应展开解析");
      // 题型筛选 chip 行：手机宽度下换行显示；点一个有题的题型后答题卡只剩该题型
      const typeChip = card.getByRole("button", { name: /^(单选|判断|多选) [1-9]\d*$/ }).first();
      const picked = (await typeChip.innerText()).split(" ")[0];
      await typeChip.click();
      const grid = card.locator("button[title^='单选'], button[title^='判断'], button[title^='多选']");
      assert.ok((await grid.count()) > 0 && (await grid.evaluateAll((els, p) => els.every((el) => el.title.startsWith(p)), picked)), `点「${picked}」后答题卡应只剩该题型`);
      await page.getByRole("button", { name: "全部题型", exact: true }).click();
      await noScroll("理论学习"); // 含解析面板 + 两行筛选 chip：手机宽度下长文本不能把滚动容器撑宽
    });

    // M3 模考底部操作栏
    await step("M3 模考：底部操作栏翻题 → 答题卡抽屉 → 交卷 → 返回首页", async () => {
      await nav(TAB.exam);
      await page.locator("div.cursor-pointer").nth(3).getByRole("button", { name: "开始考试", exact: true }).click();
      await see("第 1 / 45 题");
      await noScroll("答题页");
      assert.equal(await page.getByRole("button", { name: "交卷" }).count(), 1, "手机上「交卷」只在底部操作栏出现一次");
      await page.getByRole("button", { name: "答题卡", exact: true }).click();
      await see("已答 0/45");
      await page.getByRole("button", { name: "5", exact: true }).click();
      await see("第 5 / 45 题");
      await page.getByText("已答 0/45").waitFor({ state: "hidden", timeout: 4000 }); // 跳题后抽屉收起
      await page.getByRole("button", { name: "正确 √" }).click();
      await see("第 6 / 45 题", 3000); // 判断题选完自动切换下一题
      await page.getByRole("button", { name: "答题卡", exact: true }).click();
      await see("已答 1/45");
      await page.getByRole("button", { name: "关闭答题卡" }).click();
      await page.getByText("已答 1/45").waitFor({ state: "hidden", timeout: 4000 });
      await page.getByRole("button", { name: "上一题" }).click();
      await see("第 5 / 45 题");
      await page.getByRole("button", { name: "下一题" }).click();
      await see("第 6 / 45 题");
      await page.getByRole("button", { name: "交卷" }).click();
      await see("考试结束");
      await see("综合得分");
      await noScroll("考试结果页");
      const s = await store();
      assert.equal(s.history?.length, 1, `history 应为 1 条，实际 ${s.history?.length}`);
      await page.getByRole("button", { name: "返回首页" }).click();
      await see("备考总览");
      assert.equal(page.url().includes("page="), false, "返回首页后地址应干净");
    });

    // M4 实操作答（手机）
    await step("M4 实操作答（手机）：输入框 16px → 填空核对 → 要点核对 → 代码作答器（点空位弹输入条，静态核对，不自动下载）→ 标记完成", async () => {
      await nav(TAB.practical);
      await page.locator("button", { hasText: "开始练习" }).nth(0).click();
      await see("1.1.1");
      const sel = page.locator("select").first();
      await sel.selectOption("4.1-0");
      await see("4.1.1");
      // iOS Safari / 微信内核聚焦字号小于 16px 的输入框会放大整个页面
      assert.equal(await fontSize(page.getByTestId("fill-1")), "16px", "手机上输入框字号应为 16px");
      for (let i = 0; i < fills.length; i++) await page.getByTestId(`fill-${i + 1}`).fill(fills[i]);
      await page.getByRole("button", { name: "对照检查" }).click();
      await see("约 4.5 / 5 分");
      await noScroll("填空题");
      await sel.selectOption("2.2-0");
      await see("2.2.1");
      assert.equal(await fontSize(page.locator("textarea")), "16px", "手机上简答区字号应为 16px");
      await page.locator("textarea").fill(table);
      await page.getByRole("button", { name: "对照要点检查" }).click();
      await see("已覆盖 14 / 15");
      await noScroll("要点核对");
      await page.getByRole("button", { name: "标记完成", exact: true }).click();
      await see("已完成");
      // 参考答案（手机）：点右上角展开后排满页面、不横向溢出；简答题的说明文字是整段（PDF 的硬换行已接回），没有代码块
      await sel.selectOption("1.2-0");
      await see("1.2.1");
      const refBody = page.getByTestId("reference-answer");
      assert.equal(await refBody.count(), 0, "参考答案默认应收起");
      await page.getByTestId("reference-toggle").tap();
      await refBody.waitFor();
      assert.equal(squash(await refBody.innerText()), squash(practicalAnswers.answers["1.2.1"]), "页面上的参考答案应与原文逐字相同（不计空白）");
      assert.ok((await refBody.innerText()).includes("导致分析结果与实际情况存在偏差。这会让用户感到不满"), "说明文字里被 PDF 折断的行应接回成整段");
      assert.equal(await refBody.getByTestId("reference-code").count(), 0, "简答题没有代码块");
      await noInnerScroll(refBody, "展开的参考答案");
      await noScroll("展开参考答案");
      await page.getByTestId("reference-toggle").tap();
      assert.equal(await refBody.count(), 0, "收起后不应保留参考答案原文");
      await sel.selectOption("1.1-0");
      await see("1.1.1");
      // 代码作答器（触屏）：空位是点按目标，点一下从底部输入条里填——代码行里的小输入框在手机上点不准，聚焦还会让页面放大。
      // 手机上不自动下载运行环境；有空没填就点运行会提示并打开第一个没填的空；填完后「检查答案」即时出逐空结论
      assert.equal(await page.locator('[data-testid^="blank-"]').count(), 22, "1.1.1 应有 22 个空位");
      assert.equal(await page.getByTestId("blank-0").evaluate((el) => el.tagName), "BUTTON", "触屏上空位应是点按目标，不是输入框");
      const sheet = page.getByTestId("slot-sheet");
      await page.getByTestId("blank-0").tap();
      await sheet.waitFor();
      assert.equal(await fontSize(page.getByTestId("fill-editor")), "16px", "输入条里的输入框字号应为 16px");
      await page.getByTestId("fill-editor").fill("pd.read_csv");
      await sheet.getByRole("button", { name: "(", exact: true }).tap();
      assert.equal(await page.getByTestId("fill-editor").inputValue(), "pd.read_csv()", "点符号键应插入并自动配对");
      await noScroll("输入条打开时");
      await sheet.getByRole("button", { name: "完成", exact: true }).tap();
      await sheet.waitFor({ state: "hidden" });
      assert.equal(await page.getByTestId("blank-0").innerText(), "pd.read_csv()", "填完点「完成」后空位应显示填写内容");
      // 空位里的字要完整：按钮只有 1.5em 高，里面那一行要是按代码行的行距从按钮顶上排起，字的下沿会落到下边框底下被盖住
      const clipped = await page.evaluate(() =>
        [...document.querySelectorAll("button[data-testid^='blank-']")]
          .filter((b) => b.textContent.trim() && !/^_+$/.test(b.textContent.trim()))
          .filter((b) => {
            const inner = b.firstElementChild.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(b.firstElementChild);
            return range.getBoundingClientRect().bottom - Math.max(inner.bottom, b.getBoundingClientRect().bottom - 2) > 0.05;
          })
          .map((b) => b.dataset.testid),
      );
      assert.deepEqual(clipped, [], "空位里的字不应被下边框切掉");
      await see("已填 1 / 22 空");
      // 只做了静态比对、没有运行：与参考写法不同的空是黄色待验证，不能标成通过、也不得分（ok 只表示「写法不同但运行通过」）
      await page.getByRole("button", { name: "检查答案" }).click();
      await page.waitForFunction(() => /border-warn/.test(document.getElementById("blank-0")?.className ?? ""), null, { timeout: 5000 });
      await see("得分 0 / 22 分");
      await page.getByRole("button", { name: "运行验证" }).waitFor();
      assert.equal(await page.getByTestId("runtime-loading").count(), 0, "手机上不应自动下载运行环境");
      await page.getByRole("button", { name: "从头运行" }).click();
      await see("个空没填");
      await sheet.waitFor();
      assert.match(await sheet.innerText(), /第 2 \/ 22 空/, "没填完就运行：应打开第一个没填的空的输入条");
      await fillBlanks(page, blanks["1.1.1"].ref);
      assert.equal(await sheet.count(), 0, "填完后输入条应已收起");
      await page.getByRole("button", { name: "检查答案" }).click();
      await see("得分 22 / 22 分");
      await see("来源：网页版逐空比对");
      await noScroll("代码作答器");
      await quiet("代码作答器");
      // 顶栏的设置入口
      await page.getByRole("banner").getByRole("button", { name: "运行资源地址" }).click();
      await page.getByTestId("asset-settings").waitFor();
      await noScroll("资源地址设置");
      await page.getByTestId("asset-settings").getByRole("button", { name: "关闭" }).click();
      await page.getByTestId("asset-settings").waitFor({ state: "hidden", timeout: 5000 });
      // 2.1.1 第 5 步是一长串带引号的英文列名（'a'、'b'、…），按断行规则中间换不了行：曾把整列撑宽，手机上多出一条横向滚动条
      await sel.selectOption("2.1-0");
      await see("2.1.1");
      await noScroll("2.1.1 题目要求");
      await nav(TAB.practical);
      await see("总进度 1/40 题");
      await noScroll("实操训练");
    });

    // M5 手机返回键
    await step("M5 手机返回键：题目页 → 题目列表（切题不产生历史）", async () => {
      await page.locator("button", { hasText: "开始练习" }).nth(0).click();
      await see("1.1.1");
      const len = await page.evaluate(() => history.length);
      await page.locator("select").first().selectOption("3.2-4");
      await see("3.2.5");
      assert.ok(/group=3\.2/.test(page.url()) && /idx=4/.test(page.url()), `切题应同步到地址栏，实际 ${page.url()}`);
      assert.equal(await page.evaluate(() => history.length), len, "切题应顶掉当前地址，不新增历史");
      await page.goBack();
      await see("官方 40 题");
      assert.ok(page.url().includes("page=practical") && !page.url().includes("practical-exam"), `返回应回到题目列表，实际 ${page.url()}`);
    });
  }

  await browser.close();
}

run()
  .catch((e) => results.push(["FAIL", "测试执行中断", String(e).slice(0, 200)]))
  .finally(() => {
    console.log(`\n===== 网页版自动化 UI 测试结果（${MOBILE ? "手机 390×844" : "电脑 1440×900"}）=====`);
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

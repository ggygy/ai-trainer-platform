// 网页版浏览器 Python 运行时的端到端测试：无头浏览器里把 20 道代码题填入参考答案、在浏览器里从头运行，按核对项评判。
// 运行：npm run test:runtime [-- --cold] [--only=1.1.1,2.2.3] [--no-ui] [--ui-only] [--base=地址] [--self-only]
// 前提：① 开发服务器已起（npm run dev:web，端口 5173）；② 资源目录已生成（node scripts/web-assets.mjs sync，参数见脚本头部）。
// 内容：① 调试页 dev/harness.html 连跑 20 题（同一个页面、同一个运行时，换题不换线程）；
//       ② 正式界面走一遍：填空 → 检查答案 → 从头运行 → 输出与核对结论落库；填错一处 → 报错定位到行；手机尺寸下「运行验证」。
// --cold：每道题新开一个浏览器上下文（缓存是空的），量到的是这道题第一次打开的真实开销（走开发服务器本地的资源目录）。
// --base=地址：正式界面从别的地址打开（比如生产构建的预览服务，部署在子路径时带全路径）；只能配合 --ui-only（调试页不进构建产物）。
// --self-only：把公开镜像全部拦掉，所有资源（含模块脚本）都必须由站点自己的 assets/ 目录提供——GitHub Pages 就是这样部署的
//   （资源随网页一起发布，与页面同源）。对着生产构建测之前先 node scripts/web-assets.mjs fetch --to dist-web/assets。
import assert from "node:assert";
import { createRequire } from "node:module";
import { fillBlanks, launchBrowser, trackJsErrors } from "./browser.mjs";
const require = createRequire(import.meta.url);
const notebooks = require("../../src/data/practicalNotebooks.json").notebooks;
const expected = require("../../src/data/practicalExpected.json").expected;
const blanks = require("../../src/data/practicalBlanks.json").blanks;

const args = process.argv.slice(2);
const BASE = (args.find((a) => a.startsWith("--base="))?.slice(7) ?? "http://localhost:5173").replace(/\/?$/, "/");
const SELF_ONLY = args.includes("--self-only");
const COLD = args.includes("--cold");
const NO_UI = args.includes("--no-ui");
const UI_ONLY = args.includes("--ui-only");
const ONLY = args
  .find((a) => a.startsWith("--only="))
  ?.slice(7)
  .split(",")
  .filter(Boolean);
const QUESTIONS = UI_ONLY ? [] : (ONLY ?? Object.keys(notebooks));
const PER_QUESTION_MS = 10 * 60 * 1000;
const results = []; // [是否通过, 名称, 说明]

const withTimeout = (p, ms, label) =>
  Promise.race([
    p,
    new Promise((_, rej) => {
      setTimeout(() => rej(new Error(`${label}：超过 ${Math.round(ms / 60000)} 分钟`)), ms).unref();
    }),
  ]);

const step = async (name, fn) => {
  try {
    await fn();
    results.push([true, name, ""]);
    console.log(`✅ ${name}`);
  } catch (e) {
    results.push([false, name, String(e.message ?? e).slice(0, 500)]);
    console.log(`❌ ${name}\n   └ ${String(e.message ?? e).slice(0, 500)}`);
  }
};

/** 这个地址能不能打开。开发服务器可能只监听 IPv6 的 ::1 或 IPv4 的 127.0.0.1 之一，而 Node 解析 localhost 的先后不固定：两个都试 */
async function reachable(url) {
  const u = new URL(url);
  const list = u.hostname === "localhost" ? ["127.0.0.1", "[::1]"] : [u.host];
  for (const host of list) {
    try {
      if ((await fetch(`${u.protocol}//${host}${u.port ? `:${u.port}` : ""}${u.pathname}${u.search}`, { signal: AbortSignal.timeout(5000) })).ok) return true;
    } catch {
      /* 换下一个地址再试 */
    }
  }
  return false;
}

async function precheck() {
  if (!(await reachable(BASE))) {
    console.log(`${BASE} 打不开：先起服务（开发用 npm run dev:web；生产构建用 npm run preview:web 或任意静态服务器）`);
    process.exit(2);
  }
  if (!(await reachable(BASE + "assets/manifest.json"))) {
    console.log("✗ /assets/ 下没有资源目录：开发时先运行 node scripts/web-assets.mjs sync 生成 .web-assets/（参数见脚本头部），开发服务器会自动把它挂到 /assets/；\n  对着生产构建测时先 node scripts/web-assets.mjs fetch --to dist-web/assets");
    process.exit(2);
  }
}

/** 开发服务器刚启动或改过文件后，热更新客户端会让第一次加载的页面整页刷新；先加载一次，别让它打断后面的运行 */
async function warmup(page, url) {
  await page.goto(url, { waitUntil: "load" });
  await page.waitForTimeout(2500);
  await page.goto(url, { waitUntil: "load" });
}

async function main() {
  await precheck();
  const browser = await launchBrowser();
  const jsErrors = [];
  try {
    // ① 调试页连跑
    let ctx = null;
    let page = null;
    let total = { passed: 0, failed: 0, unknown: 0 };
    const rows = [];
    for (const qid of QUESTIONS) {
      if (!notebooks[qid]) {
        results.push([false, qid, "不是代码题"]);
        continue;
      }
      if (COLD || !page) {
        await ctx?.close();
        ctx = await browser.newContext();
        page = await ctx.newPage();
        trackJsErrors(page, jsErrors);
        await warmup(page, `${BASE}dev/harness.html`);
      }
      await page.waitForFunction(() => window.harness, null, { timeout: 60000 });
      const started = Date.now();
      let r;
      try {
        r = await withTimeout(
          page.evaluate((q) => window.harness.run(q).then((x) => x, (e) => ({ threw: String(e?.message ?? e).slice(0, 800) })), qid),
          PER_QUESTION_MS,
          `${qid} 运行`,
        );
      } catch (e) {
        r = { threw: e.message };
        await page.evaluate(() => window.harness.stop()).catch(() => {});
        // 运行时已经乱了：换一个干净的页面接着跑
        await ctx.close().catch(() => {});
        page = null;
      }
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      if (r.threw) {
        rows.push(`✗ ${qid.padEnd(6)} ${secs}s  ${r.threw}`);
        results.push([false, `运行时 ${qid}`, r.threw]);
        continue;
      }
      const c = r.checks;
      total.passed += c.passed;
      total.failed += c.failed;
      total.unknown += c.unknown;
      // 参考答案是能跑通的：哪一格的标准错误里出现「图没能生成」，就是运行时自己出错了——
      // 可能是没导入 matplotlib 却去收图（假报错），也可能是图真的没画出来（垫片的字体补丁曾让带文字的图全部失败）
      const bogus = r.cells.map((x, i) => (x.stderr.includes("图没能生成") ? i : -1)).filter((i) => i >= 0);
      // 画图题（模板里有 plt.show()）：每显示一次就该收到一张图。harness 的 ok 不看图，图悄悄丢了也算过，所以要单独数
      const shows = notebooks[qid].cells.join("\n").split("plt.show(").length - 1;
      const images = r.cells.reduce((n, x) => n + x.images, 0);
      const problems = [
        bogus.length ? `运行时收图出错（第 ${bogus.map((i) => i + 1).join("、")} 格）：${r.cells[bogus[0]].stderr.trim().split("\n")[0]}` : "",
        shows > 0 && images < shows ? `图丢了：显示了 ${shows} 次，只收到 ${images} 张` : "",
      ].filter(Boolean);
      const line = `${r.ok && !problems.length ? "✓" : "✗"} ${qid.padEnd(6)} 准备 ${r.prepMs}ms  运行 ${r.runMs}ms  核对 ${c.passed} 通过 / ${c.failed} 未通过 / ${c.unknown} 无从判断${r.missing?.length ? `  缺文件 ${r.missing.join("、")}` : ""}${r.error ? `  报错 第 ${r.error.line0} 行 ${r.error.ename}: ${r.error.evalue.slice(0, 120)}` : ""}${problems.length ? `  ✗ ${problems.join("；")}` : ""}`;
      rows.push(line);
      if (!r.ok || problems.length) {
        for (const f of c.failedItems) rows.push(`      ${f.status === "fail" ? "✗" : "?"} ${f.label}  期望 ${JSON.stringify(f.expected)}  实际 ${JSON.stringify(f.actual)}`);
        if (r.error) rows.push(r.error.trace.join("\n"));
        results.push([false, `运行时 ${qid}`, line]);
      }
    }
    console.log(rows.join("\n"));
    const allOk = QUESTIONS.every((q) => notebooks[q]) && total.failed === 0 && total.unknown === 0 && results.every((r) => r[0]);
    console.log(`\n运行时：${allOk ? "✓" : "✗"} ${QUESTIONS.length} 道题，核对项通过 ${total.passed} / 未通过 ${total.failed} / 无从判断 ${total.unknown}`);

    // ② 正式界面
    if (!NO_UI) {
      await uiFlow(browser, jsErrors);
    }
  } finally {
    await browser.close().catch(() => {});
  }

  if (jsErrors.length) {
    results.push([false, "JS 报错", ""]);
    console.log(`\n⚠️ 页面 JS 报错 ${jsErrors.length} 条：`);
    for (const e of [...new Set(jsErrors)].slice(0, 10)) console.log("   · " + e);
  }
  const fails = results.filter((r) => !r[0]).length;
  console.log(`\n${results.length - fails}/${results.length} 通过`);
  process.exit(fails ? 1 : 0);
}

/** 正式界面：电脑端自动准备 + 从头运行 + 报错定位；手机端「运行验证」 */
async function uiFlow(browser, jsErrors) {
  const url = (qid) => {
    const [a, b, c] = qid.split(".");
    return `${BASE}?page=practical-exam&group=${a}.${b}&idx=${Number(c) - 1}`;
  };
  const QID = "2.1.4"; // 画图题：有图、有数值输出、有结果文件，跑得快（1.1.x 的模板代码不导入 pyplot，是把图存成文件，单元格输出里没有图）
  /** 镜像一律当作不存在：所有资源只能来自站点自己的 assets/ 目录（Pages 的部署形态） */
  const blockMirrors = (ctx) =>
    SELF_ONLY ? ctx.route((u) => /npmmirror\.com|jsdelivr\.net/.test(u.hostname), (route) => route.abort()) : Promise.resolve();
  const refs = blanks[QID].ref;
  /** 等运行环境就绪（电脑端自动准备，手机端点了才准备） */
  const waitReady = async (page, label) => {
    for (let i = 0; i < 600; i++) {
      const st = await page.evaluate(() => ({
        ready: !!document.querySelector('[data-testid="runtime-ready"]'),
        error: document.querySelector('[data-testid="runtime-error"]')?.innerText ?? null,
      }));
      if (st.error) throw new Error(`${label}：运行环境报错 ${st.error.slice(0, 200)}`);
      if (st.ready) return;
      await page.waitForTimeout(1000);
    }
    throw new Error(`${label}：运行环境 10 分钟没就绪`);
  };
  /** 点了运行之后：等这次运行结束（中途报错时后面的格不会跑）。点下去到真正开始执行之间可能要准备环境，所以以「出现过已运行的格」为准 */
  const waitRun = async (page) => {
    await page.waitForTimeout(400);
    for (let i = 0; i < 600; i++) {
      const st = await page.evaluate(() => ({
        ready: !!document.querySelector('[data-testid="runtime-ready"]'),
        error: document.querySelector('[data-testid="runtime-error"]')?.innerText ?? null,
        running: !!document.querySelector('[data-testid="cell-running"]'),
        stop: [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "停止"),
        heads: [...document.querySelectorAll('[data-testid^="cell-"]')]
          .filter((e) => /^\d+$/.test(e.dataset.testid.slice(5)))
          .map((c) => c.querySelector("div > div")?.textContent ?? ""),
      }));
      if (st.error) throw new Error(`运行环境报错 ${st.error.slice(0, 200)}`);
      if (st.ready && !st.running && !st.stop && st.heads.some((h) => /已运行|运行报错/.test(h))) return st.heads;
      await page.waitForTimeout(1000);
    }
    throw new Error("运行 10 分钟没结束");
  };
  const fill = fillBlanks;
  const summary = (page) => page.getByTestId("check-summary").innerText();
  const store = (page) =>
    page.evaluate(() => {
      const p = JSON.parse(localStorage.getItem("atp.store.v1") ?? "{}");
      return p.state ?? p;
    });

  await step("界面（电脑）：打开代码题自动准备 → 填入参考答案 → 检查答案 → 从头运行 → 输出与核对结论落库", async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    trackJsErrors(page, jsErrors);
    page.setDefaultTimeout(30000);
    await blockMirrors(ctx);
    await warmup(page, url(QID));
    await page.getByTestId("runtime-status").waitFor();
    assert.equal(await page.locator('[data-testid^="blank-"]').count(), refs.length, "空位输入框数应等于参考写法数");
    await waitReady(page, "电脑端");
    await fill(page, refs);
    await page.getByRole("button", { name: "检查答案" }).click();
    await page.getByTestId("check-summary").waitFor();
    assert.match(await summary(page), /网页版逐空比对/, "没运行时只能做逐空比对");
    await page.getByRole("button", { name: "从头运行" }).click();
    const heads = await waitRun(page);
    assert.ok(heads.every((h) => /已运行/.test(h)), `各格都应跑完，实际 ${JSON.stringify(heads)}`);
    const text = await summary(page);
    assert.match(text, /网页版运行/, text);
    assert.match(text, /输出与结果文件都符合预期/, text);
    assert.ok((await page.locator('[data-testid^="cell-"] img').count()) >= 1, "画图题应有图");
    const s = await store(page);
    const key = `${QID.slice(0, 3)}-${Number(QID.slice(4)) - 1}`;
    assert.deepEqual(s.practicalCodeFills?.[key], refs.map((r) => r ?? ""), "填写内容应落库 practicalCodeFills");
    assert.equal(s.practice?.[key]?.check?.code?.source, "runner", "核对结果应落库 practice[key].check.code（source = runner）");
    assert.equal(s.practice[key].check.code.run.failed, 0, "落库的运行核对不应有未通过项");
    await ctx.close();
  });

  await step("界面（电脑）：改错一个空再运行 → 报错定位到行、结论标为报错", async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    trackJsErrors(page, jsErrors);
    page.setDefaultTimeout(30000);
    await blockMirrors(ctx);
    await warmup(page, url(QID));
    await page.getByTestId("runtime-status").waitFor();
    await fill(page, refs);
    await page.getByTestId("blank-0").fill("1/0");
    await waitReady(page, "电脑端");
    await page.getByRole("button", { name: "从头运行" }).click();
    const heads = await waitRun(page);
    assert.ok(heads.some((h) => /运行报错/.test(h)), `应有一格报错，实际 ${JSON.stringify(heads)}`);
    assert.ok((await page.getByTestId("cell-error").count()) >= 1, "应显示报错信息");
    assert.match(await summary(page), /报错/, "核对结论应标明运行到第几格报错");
    assert.match(await page.getByTestId("blank-0").getAttribute("class"), /border-bad/, "报错的空位下划线应为红色");
    await ctx.close();
  });

  await step("界面（手机）：不自动下载 → 没填完点运行会提示 → 填完点「运行验证」→ 跑完并核对", async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    trackJsErrors(page, jsErrors);
    page.setDefaultTimeout(30000);
    await blockMirrors(ctx);
    await warmup(page, url(QID));
    await page.getByTestId("runtime-status").waitFor();
    await page.getByRole("button", { name: "运行验证" }).waitFor();
    assert.equal(await page.getByTestId("runtime-loading").count(), 0, "手机上不应自动下载运行环境");
    await page.getByRole("button", { name: "从头运行" }).click();
    await page.getByTestId("runner-notice").waitFor();
    assert.match(await page.getByTestId("runner-notice").innerText(), /空没填/);
    await fill(page, refs);
    await page.getByRole("button", { name: "运行验证" }).click();
    const heads = await waitRun(page);
    assert.ok(heads.every((h) => /已运行/.test(h)), `各格都应跑完，实际 ${JSON.stringify(heads)}`);
    assert.match(await summary(page), /输出与结果文件都符合预期/);
    const m = await page.evaluate(() => ({ sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight }));
    assert.ok(m.sh <= m.ch, `整页不应出现滚动（文档高 ${m.sh}，视口 ${m.ch}）`);
    await ctx.close();
  });
}

const watchdog = setTimeout(() => {
  console.log("!! 看门狗触发：45 分钟没跑完");
  process.exit(3);
}, 45 * 60 * 1000);
watchdog.unref();

main()
  .catch((e) => {
    results.push([false, "测试执行中断", String(e?.stack ?? e).slice(0, 600)]);
    console.error("测试执行中断：", String(e?.stack ?? e).slice(0, 600));
    process.exit(1);
  })
  .finally(() => clearTimeout(watchdog));

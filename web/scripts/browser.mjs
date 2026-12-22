// 网页版测试脚本共用：启动浏览器。先用系统 Edge（无头），它的 rAF 不触发（Edge 自动更新后的已知问题）或没装时回落内置 headless shell。
import { chromium } from "playwright-core";

export const EDGE =
  process.platform === "win32"
    ? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
    : "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";

export async function launchBrowser() {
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

/**
 * 往代码题的空位里填内容。电脑上空位是代码行里的输入框，直接填；
 * 触屏上空位只用来点按，要点开底部输入条逐个填（输入条里点「下一个」切到下一个空，不用关了再点）。
 * list 里为空的项跳过。
 */
export async function fillBlanks(page, list) {
  const first = page.getByTestId("blank-0");
  if ((await first.evaluate((el) => el.tagName)) === "INPUT") {
    for (let i = 0; i < list.length; i++) if (list[i]) await page.getByTestId(`blank-${i}`).fill(list[i]);
    return;
  }
  const sheet = page.getByTestId("slot-sheet");
  if (await sheet.isVisible()) {
    await sheet.getByRole("button", { name: "关闭" }).tap();
    await sheet.waitFor({ state: "hidden" });
  }
  await first.tap();
  await sheet.waitFor();
  for (let i = 0; i < list.length; i++) {
    if (list[i]) await page.getByTestId("fill-editor").fill(list[i]);
    if (i < list.length - 1) await sheet.getByRole("button", { name: "下一个", exact: true }).tap();
  }
  await sheet.getByRole("button", { name: "完成", exact: true }).tap();
  await sheet.waitFor({ state: "hidden" });
}

/** 收集页面（含它起的线程）的 JS 报错；favicon 之类的噪音不算（浏览器请求默认图标失败时，报错文字里不带地址，要看 location） */
export function trackJsErrors(page, sink) {
  page.on("pageerror", (e) => sink.push("pageerror: " + e.message.slice(0, 200)));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const where = m.location()?.url ?? "";
    if (/favicon/.test(where) || /favicon/.test(m.text())) return;
    sink.push("console: " + m.text().slice(0, 200) + (where ? ` @ ${where.slice(-60)}` : ""));
  });
}

// 网页版测试脚本共用：启动浏览器。先用系统 Edge（无头），它的 rAF 不触发（Edge 自动更新后的已知问题）或没装时回落内置 headless shell。
import { chromium } from "playwright-core";

export const EDGE = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge";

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

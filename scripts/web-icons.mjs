#!/usr/bin/env node
// 网页版的图标与 PWA 用图：从 web/public/favicon.svg 渲染出各尺寸的 PNG（playwright-core + 系统 Edge 无头，与 E2E 同一套启动）。
//   node scripts/web-icons.mjs     生成 web/public/icons/ 下的 PNG
// 产物已入库，只有改了 favicon.svg 才需要重跑。普通图标沿用 SVG 里的圆角底；maskable 图标是满底的方块
// （系统会按自己的形状裁切），图案缩到中间的安全区里。
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "../web/scripts/browser.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "web/public/icons");
const svg = readFileSync(join(ROOT, "web/public/favicon.svg"), "utf8").trim();

/** 满底、图案缩到中间的版本：给 maskable 图标和 iOS 主屏图标用 */
const solid = svg
  .replace(' rx="16"', "")
  .replace(/(<path[\s\S]*)/, '<g transform="translate(32 32) scale(0.64) translate(-32 -32)">$1</g>');

const ICONS = [
  { name: "icon-192.png", size: 192, svg },
  { name: "icon-512.png", size: 512, svg },
  { name: "maskable-512.png", size: 512, svg: solid },
  { name: "apple-touch-icon.png", size: 180, svg: solid }, // iOS 不支持透明，给满底的
];

const browser = await launchBrowser();
try {
  mkdirSync(OUT, { recursive: true });
  for (const { name, size, svg: art } of ICONS) {
    // 每个尺寸各开一个上下文：视口一开始就是成品大小，省得缩放时截到半截的画面
    const ctx = await browser.newContext({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.setContent(
      `<!doctype html><html><head><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style></head><body>${art}</body></html>`,
    );
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.screenshot({ path: join(OUT, name), omitBackground: true });
    await ctx.close();
    console.log(`✓ ${name}  ${size}×${size}`);
  }
} finally {
  await browser.close();
}

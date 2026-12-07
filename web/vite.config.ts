// 纯网页版（H5 / PC）的构建配置。与桌面应用共用 src/ 里的页面、组件、数据和 store，只是换了外壳，
// 并且把对 Tauri 的引用指向空实现（web/src/lib/tauri/），不带 Tauri 运行时。
// 运行：npm run dev:web / build:web / preview:web（见 package.json）；部署在子路径时用环境变量 BASE_PATH 指定（如 /repo/）。
// 网页版代码题要下载 Pyodide、素材、模型等静态资源（scripts/web-assets.mjs sync 生成的 .web-assets/）：开发与预览时
// 挂到 <base>assets/ 下；设 WEB_ASSETS=1 构建时把它们一并拷进产物，方便应用与资源整包部署。
// @ts-expect-error 类型来自 @types/node，scripts 之外的配置文件不单独做类型检查
import process from "node:process";
import { cpSync, createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url)).replaceAll("\\", "/");
const src = here("../src");
const stub = (m: string) => here(`./src/lib/tauri/${m}.ts`); // 各 Tauri 模块的空实现
// 部署在子路径时形如 /repo/；写成 /repo 也补上结尾的斜杠（Vite 会自己补，但下面挂资源目录用的前缀要和它一致）
const base = (process.env.BASE_PATH || "/").replace(/\/?$/, "/");
const outDir = here("../dist-web");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".zip": "application/zip",
  ".whl": "application/zip",
  ".onnx": "application/octet-stream",
  ".csv": "text/csv; charset=utf-8",
  ".xlsx": "application/octet-stream",
  ".txt": "text/plain; charset=utf-8",
  ".py": "text/plain; charset=utf-8",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".otf": "font/otf",
  ".ttf": "font/ttf",
};

/**
 * 把资源目录挂到 <base>assets/ 下：先看已入库的 web/public/assets/（字体），再看本地的 .web-assets/。
 * 不设缓存头（no-store）：运行时自己把资源存进 Cache Storage，开发时每次都走完整的下载流程，行为与首次使用一致。
 */
function localAssets(): Plugin {
  const local = here("../.web-assets");
  const committed = here("./public/assets");
  const prefix = `${base}assets/`.replace(/\/{2,}/g, "/");
  const handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    if (!pathname.startsWith(prefix) || (req.method && req.method !== "GET" && req.method !== "HEAD")) return next();
    let rel: string;
    try {
      rel = decodeURIComponent(pathname.slice(prefix.length));
    } catch {
      return next();
    }
    if (!rel || rel.includes("..")) return next();
    const file = [join(committed, rel), join(local, rel)].find((f) => existsSync(f) && statSync(f).isFile());
    // 没有这个文件：交给 Vite 按常规处理（最后是 404），运行时会自动换镜像
    if (!file) return next();
    res.setHeader("Content-Type", MIME[extname(file).toLowerCase()] ?? "application/octet-stream");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Length", String(statSync(file).size));
    if (req.method === "HEAD") return res.end();
    createReadStream(file).pipe(res);
  };
  // 注意不要 return：configureServer 的返回值会被 Vite 当成「内部中间件装完后再调用」的函数
  const mount = (server: ViteDevServer | PreviewServer) => {
    server.middlewares.use(handler);
  };
  return {
    name: "atp-local-assets",
    configureServer: mount,
    configurePreviewServer: mount,
    closeBundle() {
      if (process.env.WEB_ASSETS !== "1" || !existsSync(local)) return;
      cpSync(local, join(outDir, "assets"), { recursive: true });
    },
  };
}

export default defineConfig({
  root: here("."),
  base,
  plugins: [react(), tailwindcss(), localAssets()],
  resolve: {
    alias: [
      // @app/… → 桌面应用的 src/…
      { find: /^@app\/(.*)$/, replacement: `${src}/$1` },
      // 共享代码里对 Tauri 的引用（api.ts / updater.ts / materials.ts 等）全部指向空实现；一个模块一个文件，
      // 动态引入的（plugin-opener 等）不会和静态引入的并成同一个模块
      { find: /^@tauri-apps\/api\/core$/, replacement: stub("core") },
      { find: /^@tauri-apps\/api\/event$/, replacement: stub("event") },
      { find: /^@tauri-apps\/api\/webviewWindow$/, replacement: stub("webview-window") },
      { find: /^@tauri-apps\/plugin-opener$/, replacement: stub("opener") },
      { find: /^@tauri-apps\/plugin-updater$/, replacement: stub("updater") },
      { find: /^@tauri-apps\/plugin-process$/, replacement: stub("process") },
      { find: /^@tauri-apps\/plugin-dialog$/, replacement: stub("dialog") },
    ],
  },
  server: { port: 5173 },
  preview: { port: 4173 },
  build: {
    outDir,
    emptyOutDir: true,
    // 题库 JSON（900 题 + 讲义）本来就超过 500KB，与桌面版一致，不拆
    chunkSizeWarningLimit: 1800,
  },
});

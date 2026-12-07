// 纯网页版（H5 / PC）的构建配置。与桌面应用共用 src/ 里的页面、组件、数据和 store，只是换了外壳，
// 并且把对 Tauri 的引用指向空实现（web/src/lib/tauri/），不带 Tauri 运行时。
// 运行：npm run dev:web / build:web / preview:web（见 package.json）；部署在子路径时用环境变量 BASE_PATH 指定（如 /repo/）。
// @ts-expect-error 类型来自 @types/node，scripts 之外的配置文件不单独做类型检查
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url)).replaceAll("\\", "/");
const src = here("../src");
const stub = (m: string) => here(`./src/lib/tauri/${m}.ts`); // 各 Tauri 模块的空实现
const base = process.env.BASE_PATH || "/";

export default defineConfig({
  root: here("."),
  base,
  plugins: [react(), tailwindcss()],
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
    outDir: here("../dist-web"),
    emptyOutDir: true,
    // 题库 JSON（900 题 + 讲义）本来就超过 500KB，与桌面版一致，不拆
    chunkSizeWarningLimit: 1800,
  },
});

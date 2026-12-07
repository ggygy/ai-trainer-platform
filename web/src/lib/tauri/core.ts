// 网页版里对应 Tauri 模块的空实现。共享代码（lib/api.ts、materials.ts 等）在网页构建里把 `@tauri-apps/*` 的引用指向这里
// （见 web/vite.config.ts），isTauri() 恒为 false，各处自然走浏览器分支；下面这些函数只在桌面分支里才会被调用。
import { unavailable } from "./unavailable";

export type InvokeArgs = Record<string, unknown>;

/** 调用 Rust 命令。网页里没有后端 */
export async function invoke<T>(): Promise<T> {
  throw unavailable("调用本机能力");
}

// 网页版里对应 Tauri 模块的空实现。共享代码（lib/api.ts、materials.ts 等）在网页构建里把 `@tauri-apps/*` 的引用指向这里
// （见 web/vite.config.ts），isTauri() 恒为 false，各处自然走浏览器分支；下面这些函数只在桌面分支里才会被调用。

/** 订阅后端事件。返回一个空的取消函数，调用方的清理逻辑照常执行 */
export async function listen(): Promise<() => void> {
  return () => {};
}

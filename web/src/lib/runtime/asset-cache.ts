// 资源缓存的公共部分：页面与两个线程都会用。
// 缓存放在 Cache Storage 里（浏览器端的持久存储，按源保存，换网络也还在）；键用一个人为的地址，只当主键，不会真的去请求。
// 非安全源（http + 局域网地址）下没有 Cache Storage，调用方自己退回不缓存。
export const CACHE_NAME = "atp-assets-v1";

export const keyOf = (path: string) => `https://atp-assets.invalid/${path}`;

export async function openAssetCache(): Promise<Cache | null> {
  try {
    return typeof caches === "undefined" ? null : await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

/** 这些资源里哪些已经在本地缓存里（用于算「还要下载多少」） */
export async function cachedSet(paths: readonly string[]): Promise<Set<string>> {
  const cache = await openAssetCache();
  const hit = new Set<string>();
  if (!cache) return hit;
  const flags = await Promise.all(paths.map((p) => cache.match(keyOf(p)).then((r) => r !== undefined, () => false)));
  paths.forEach((p, i) => {
    if (flags[i]) hit.add(p);
  });
  return hit;
}

/** 清空资源缓存 */
export async function clearAssetCache(): Promise<void> {
  try {
    if (typeof caches !== "undefined") await caches.delete(CACHE_NAME);
  } catch {
    /* 没有缓存可用，本来就没什么可清 */
  }
}

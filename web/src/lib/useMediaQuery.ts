// 媒体查询：窗口宽度落在 query 范围内时为 true（断点与样式的 lg: 一致：1024px）
import { useEffect, useState } from "react";

export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const update = () => setMatch(mql.matches);
    update();
    mql.addEventListener("change", update);
    return () => mql.removeEventListener("change", update);
  }, [query]);
  return match;
}

/** 手机 / 平板竖屏（宽度不到 1024px）：顶栏 + 底部 tab 的那套外壳 */
export const useIsMobile = () => useMediaQuery("(max-width: 1023.98px)");

/** 触屏（手指操作、没有鼠标）：与窗口宽度无关——窄窗口里的鼠标不算，横屏的平板算 */
export const useIsTouch = () => useMediaQuery("(hover: none) and (pointer: coarse)");

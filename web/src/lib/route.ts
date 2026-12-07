// 网页版路由：地址栏参数 ↔ 页面状态。
// 参数含义与桌面应用的深链一致（?page= &paper= &group= &idx= &ref=），网页版多了 ?chapter=（理论学习落到某一章），
// 并且改用 pushState / popstate：手机返回键、手势返回都能用，刷新后停在当前页面。
import { QUESTION_GROUPS } from "@app/data/content";
import type { PageId } from "@app/components/Sidebar";

/** 网页版没有环境助手（网页里管不了本机环境） */
export type WebPage = Exclude<PageId, "env">;
const PAGES: readonly WebPage[] = ["home", "guide", "learn", "exam", "practical", "practical-exam", "report"];

export type Route = {
  page: WebPage;
  /** ?paper=official|wrong：进考试页直接开卷（错题重练、外部深链） */
  paper?: "official" | "wrong";
  /** 实操题：题组号与组内下标 */
  group?: string;
  idx?: number;
  /** ?chapter=3.1.1：理论学习直接落到某一章（答题回顾「去看讲义」） */
  chapter?: string;
  /** ?ref=1：进入实操题即展开参考答案 */
  ref?: boolean;
};

/** 从地址栏的查询串还原页面状态；不认识的参数一律回落到首页 / 默认题 */
export function parseRoute(search: string): Route {
  const sp = new URLSearchParams(search);
  const page = sp.get("page") as WebPage | null;
  const cur: WebPage = page && PAGES.includes(page) ? page : "home";
  const r: Route = { page: cur };
  if (cur === "exam") {
    const paper = sp.get("paper");
    if (paper === "official" || paper === "wrong") r.paper = paper;
  }
  if (cur === "practical-exam") {
    const group = sp.get("group");
    if (group && QUESTION_GROUPS.some((g) => g.id === group)) {
      r.group = group;
      r.idx = Math.min(Math.max(parseInt(sp.get("idx") ?? "0") || 0, 0), 4);
    }
    if (sp.get("ref") === "1") r.ref = true;
  }
  if (cur === "learn") {
    const chapter = sp.get("chapter");
    if (chapter) r.chapter = chapter;
  }
  return r;
}

/** 页面状态 → 查询串（不含 ?）。首页且没有其它参数时返回空串，地址保持干净的站点根路径 */
export function toSearch(r: Route): string {
  const sp = new URLSearchParams();
  sp.set("page", r.page);
  if (r.paper) sp.set("paper", r.paper);
  if (r.group) {
    sp.set("group", r.group);
    sp.set("idx", String(r.idx ?? 0));
  }
  if (r.chapter) sp.set("chapter", r.chapter);
  if (r.ref) sp.set("ref", "1");
  return r.page === "home" && sp.size === 1 ? "" : `?${sp}`;
}

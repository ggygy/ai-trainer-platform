// 网页版外壳的导航：电脑端是左侧栏（与桌面应用的侧栏一致，少了环境助手和更新入口）；
// 手机端（1024px 以下）换成顶栏 + 底部 tab。
import { BookOpen, ChartColumn, ClipboardList, Code, GraduationCap, House, Settings2, Timer } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { WebPage } from "../lib/route";
import { openAssetSettings } from "./AssetSettings";

const ITEMS: { id: WebPage; icon: LucideIcon; label: string }[] = [
  { id: "home", icon: House, label: "首页" },
  { id: "guide", icon: ClipboardList, label: "报考指南" },
  { id: "learn", icon: BookOpen, label: "理论学习" },
  { id: "exam", icon: Timer, label: "模拟考试" },
  { id: "practical", icon: Code, label: "实操训练" },
  { id: "report", icon: ChartColumn, label: "成绩错题" },
];

/** 手机底部 tab：报考指南挪到顶栏，其余四项用短名 */
const TABS: { id: WebPage; icon: LucideIcon; label: string }[] = [
  { id: "home", icon: House, label: "首页" },
  { id: "learn", icon: BookOpen, label: "理论" },
  { id: "exam", icon: Timer, label: "模考" },
  { id: "practical", icon: Code, label: "实操" },
  { id: "report", icon: ChartColumn, label: "成绩" },
];

export default function WebNav({ page, onNavigate }: { page: WebPage; onNavigate: (p: WebPage) => void }) {
  // 实操题作答页也算停在「实操」上
  const active = (id: WebPage) => page === id || (id === "practical" && page === "practical-exam");
  const brand = (
    <>
      <span className="w-[34px] h-[34px] rounded-[9px] bg-accent flex items-center justify-center shrink-0">
        <GraduationCap size={19} className="text-white" />
      </span>
      <span className="leading-tight text-left">
        <span className="block text-[13px] font-bold text-ink1">AI Trainer Prep</span>
        <span className="block text-[10px] text-ink3">人工智能训练师 · 三级 · 网页版</span>
      </span>
    </>
  );

  return (
    <>
      {/* 电脑端侧栏 */}
      <aside className="hidden lg:flex w-[232px] shrink-0 h-full bg-surface border-r border-line flex-col px-3.5 py-4.5 gap-2">
        <button onClick={() => onNavigate("home")} className="flex items-center gap-2.5 px-1.5 pb-3 text-left">
          {brand}
        </button>
        <div className="h-px bg-line mx-0.5" />
        <nav aria-label="主导航" className="flex flex-col gap-1 mt-1">
          {ITEMS.map(({ id, icon: Icon, label }) => (
            <button
              key={id}
              onClick={() => onNavigate(id)}
              aria-current={active(id) ? "page" : undefined}
              className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-[13px] transition-colors ${
                active(id) ? "bg-accent-soft text-accent-deep font-medium" : "text-ink2 hover:bg-surface2"
              }`}
            >
              <Icon size={18} className={active(id) ? "text-accent" : "text-ink3"} />
              {label}
            </button>
          ))}
        </nav>
        <div className="flex-1" />
        <div className="h-px bg-line mx-0.5" />
        <div className="px-1 mt-1.5 text-[11px] text-ink3 leading-relaxed">
          网页版：学习数据保存在当前浏览器里，换设备前先到「成绩错题」导出。
        </div>
        <button onClick={openAssetSettings} className="self-start px-1 mt-0.5 text-[11px] text-ink3 hover:text-accent text-left">
          运行资源地址
        </button>
      </aside>

      {/* 手机顶栏 */}
      <header className="lg:hidden h-12 shrink-0 bg-surface border-b border-line flex items-center justify-between gap-3 pl-3 pr-1.5">
        <button onClick={() => onNavigate("home")} className="flex items-center gap-2 min-w-0 text-left">
          {brand}
        </button>
        <button
          onClick={() => onNavigate("guide")}
          aria-current={page === "guide" ? "page" : undefined}
          className={`flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-[13px] shrink-0 ${
            page === "guide" ? "bg-accent-soft text-accent-deep font-medium" : "text-ink2"
          }`}
        >
          <ClipboardList size={16} /> 报考指南
        </button>
        <button onClick={openAssetSettings} aria-label="运行资源地址" title="运行资源地址" className="p-2 rounded-lg text-ink2 hover:bg-surface2 shrink-0">
          <Settings2 size={17} />
        </button>
      </header>

      {/* 手机底部 tab（底部留出全面屏手势区） */}
      <nav aria-label="底部导航" className="lg:hidden fixed inset-x-0 bottom-0 z-30 bg-surface border-t border-line pb-[env(safe-area-inset-bottom)]">
        <div className="grid grid-cols-5 h-14">
          {TABS.map(({ id, icon: Icon, label }) => (
            <button
              key={id}
              onClick={() => onNavigate(id)}
              aria-current={active(id) ? "page" : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] ${
                active(id) ? "text-accent font-semibold" : "text-ink3"
              }`}
            >
              <Icon size={20} />
              {label}
            </button>
          ))}
        </div>
      </nav>
    </>
  );
}

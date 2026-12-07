// 实操核对组件共用的小件：结论标记（点击改判）、判为这个结论的依据
import type { PointResult, PointState } from "../../lib/shortanswer/match";

export const STATE: Record<PointState, { icon: string; tone: "ok" | "warn" | "bad"; label: string }> = {
  hit: { icon: "✔", tone: "ok", label: "已覆盖" },
  maybe: { icon: "~", tone: "warn", label: "可能已覆盖" },
  miss: { icon: "✘", tone: "bad", label: "未覆盖" },
};

export const TONE_TEXT: Record<"ok" | "warn" | "bad", string> = { ok: "text-ok", warn: "text-warn", bad: "text-bad" };

/** 结论标记：自动判定的点一下改判（已覆盖 ↔ 未覆盖），手动改判过的点一下恢复自动 */
export function StateMark({ state, manual, onFlip }: { state: PointState; manual: boolean; onFlip: () => void }) {
  const s = STATE[state];
  const title = manual ? `已手动改判为「${s.label}」，点击恢复自动判定` : `自动判定：${s.label}。点击改判为「${state === "hit" ? "未覆盖" : "已覆盖"}」`;
  return (
    <button
      onClick={onFlip}
      title={title}
      className={`w-5 h-5 shrink-0 rounded-md text-[13px] font-bold leading-none flex items-center justify-center mt-0.5 ${TONE_TEXT[s.tone]} ${manual ? "bg-surface ring-1 border border-line" : "hover:bg-surface"}`}
    >
      {s.icon}
    </button>
  );
}

/** 为什么判成这个结论；按要点名直接认出来的不解释 */
export function reasonOf(p: PointResult): string | null {
  switch (p.by) {
    case "manual":
      return "手动改判";
    case "label":
      return null;
    case "parts":
      return "参考里的用词都写到了";
    case "number":
      return p.number?.ok ? "数值在官方口径内" : "数值对不上";
    case "keys":
      return `关键词命中：${(p.hitKeys ?? []).join("、")}`;
    case "containment":
      return "说法与参考一致";
    case "similarity":
      return "与参考原文相近";
    default:
      return null;
  }
}

const fmt = (v: number) => String(Math.round(v * 1000) / 1000);

/** 数值型结论的一行说明（模型性能按官方口径；分析报告里的参考数值是提示性的） */
export function numberLine(p: PointResult): string | null {
  const n = p.number;
  if (!n) return null;
  const mine = n.actual.length ? `你写的 ${n.actual.slice(0, 6).map(fmt).join("、")}` : "答案里没看到数字";
  return `参考数值 ${n.expected.map(fmt).join(" / ")}：${mine}，${n.ok ? "吻合" : "对不上"}`;
}

// 理论题的解析面板与开关（桌面版与网页版共用）。解析是 AI 生成的，只做展示、不参与判分。
// 学习页答完即展开、不放开关；答题回顾 / 错题本把 ExplainToggle 放在自己的答案行末尾。
// 测试标识：explain-panel（展开时才挂载的面板）/ explain-toggle（开关）
import { ChevronDown } from "lucide-react";
import type { Explanation } from "../lib/explain";
import type { QType } from "../lib/questions";

export default function ExplainPanel({
  ex,
  type,
  options,
  answer,
  className = "",
}: {
  ex: Explanation;
  type: QType;
  options: [string, string][];
  /** 参考答案字母串（判断为 √/×），用来标出逐项分析里哪些选项是对的 */
  answer: string | null;
  className?: string;
}) {
  // 逐项分析只列写到的选项：单选题正确项可省（界面上已高亮），错误项必写；多选题每项都有
  const rows = options.filter(([letter]) => ex.opts?.[letter] !== undefined);
  return (
    <div data-testid="explain-panel" className={`rounded-[10px] bg-surface2 p-3.5 flex flex-col gap-2.5 min-w-0 ${className}`}>
      <div className="min-w-0">
        <div className="text-[11px] font-semibold text-ink3 mb-1">
          解析<span className="font-normal"> · AI 生成，仅供参考</span>
        </div>
        <p className="text-[13px] leading-relaxed text-ink1 selectable break-words">{ex.why}</p>
      </div>
      {type !== "judge" && rows.length > 0 && (
        <div className="min-w-0">
          <div className="text-[11px] font-semibold text-ink3 mb-1">逐项分析</div>
          <ul className="flex flex-col gap-1">
            {rows.map(([letter, text]) => {
              // 红色只留给「你选错的」：这里错误的选项用灰色的 ×，对得上参考答案的用绿色的 ✓
              const right = !!answer?.includes(letter);
              return (
                <li key={letter} className="flex gap-1.5 text-xs leading-relaxed min-w-0">
                  <span className={`w-3.5 shrink-0 text-center font-mono ${right ? "text-ok" : "text-ink3"}`}>{right ? "✓" : "×"}</span>
                  <span className="font-mono text-ink2 shrink-0">{letter}</span>
                  <span className="text-ink1 selectable break-words min-w-0">{text}</span>
                  <span className="text-ink2 selectable break-words min-w-0 flex-1">{ex.opts?.[letter]}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

export function ExplainToggle({ open, onClick, className = "" }: { open: boolean; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      data-testid="explain-toggle"
      className={`inline-flex items-center gap-0.5 font-medium text-accent hover:text-accent-deep ${className}`}
    >
      解析
      <ChevronDown size={13} className={`transition-transform ${open ? "rotate-180" : ""}`} />
    </button>
  );
}

// 填空题（4.x）的「大纲填空」：把官方模板搬进应用，下划线处是输入框；填完可对照检查（每空 1 分）。
import { useEffect, useRef, useState } from "react";
import { ListChecks } from "lucide-react";
import { Badge, Btn, Card, CardHead } from "../ui";
import { StateMark } from "./check-ui";
import { docOf } from "../../lib/practical/specs";
import { matchFill, type PointResult } from "../../lib/shortanswer/match";
import { fillScore } from "../../lib/shortanswer/score";
import { useStore } from "../../lib/store";

/** 模板行里的空位标记 ⟦n⟧ 拆成交替的「文字 / 空位序号」 */
function splitLine(x: string): { text?: string; blank?: number }[] {
  return x
    .split(/(⟦\d+⟧)/)
    .filter(Boolean)
    .map((part) => {
      const m = /^⟦(\d+)⟧$/.exec(part);
      return m ? { blank: Number(m[1]) } : { text: part };
    });
}

/** 检查过之后，输入框的边框按结论着色 */
const BORDER: Record<PointResult["state"], string> = { hit: "border-ok", maybe: "border-warn", miss: "border-bad" };

export default function OutlineFill({ qKey, qid }: { qKey: string; qid: string }) {
  const doc = docOf(qid);
  const stored = useStore((s) => s.practicalFills[qKey]);
  const check = useStore((s) => s.practice[qKey]?.check?.fills);
  const savePracticalFills = useStore((s) => s.savePracticalFills);
  const setPracticeCheck = useStore((s) => s.setPracticeCheck);
  const [fills, setFills] = useState<string[]>(() => (doc?.kind === "template" ? doc.fills.map((_, i) => stored?.[i] ?? "") : []));
  const latest = useRef(fills);
  latest.current = fills;
  // 没输入过不落库：不是填空题的题（组件自己不渲染）和还没动的空都不该在 store 里留下空记录
  const dirty = useRef(false);

  // 草稿落库：输入停顿 600ms 或离开输入框时保存
  useEffect(() => {
    if (!dirty.current) return;
    const t = setTimeout(() => savePracticalFills(qKey, latest.current), 600);
    return () => clearTimeout(t);
  }, [fills, qKey, savePracticalFills]);

  if (doc?.kind !== "template") return null;
  const flush = () => {
    if (dirty.current) savePracticalFills(qKey, latest.current);
  };
  const result = check?.result ?? [];
  const stale = !!check && check.fills.join("\u0000") !== fills.join("\u0000");
  const score = fillScore(result);
  const run = (manual: Record<string, boolean>, text: string[]) =>
    setPracticeCheck(qKey, {
      fills: { at: new Date().toISOString(), fills: text, manual, result: doc.fills.map((f, i) => matchFill(f, text[i] ?? "", String(i), manual[String(i)])) },
    });
  // 改判只动这一空：沿用核对当时填的内容
  const flip = (i: number) => {
    if (!check) return;
    const manual = { ...check.manual };
    if (check.result[i]?.by === "manual") delete manual[String(i)];
    else manual[String(i)] = check.result[i]?.state !== "hit";
    run(manual, check.fills);
  };
  const badge = !result.length ? (
    <Badge tone="muted">
      每空 {doc.score.per} 分 · 共 {doc.score.total} 分
    </Badge>
  ) : stale ? (
    <Badge tone="warn">填的内容改过了</Badge>
  ) : (
    <Badge tone={score.hits === score.max ? "ok" : "accent"}>
      约 {score.score} / {score.max} 分
    </Badge>
  );

  return (
    <Card>
      <CardHead title="大纲填空" right={badge} />
      <div className="text-[11px] text-ink3 leading-relaxed mb-2">
        {doc.intro}内容自动保存；填完点「对照检查」。可能已覆盖的空按一半计，请对照参考确认。
      </div>

      <div className="rounded-lg bg-surface2 p-3 mb-3 max-h-72 overflow-y-auto">
        {doc.blocks.map((b, i) =>
          b.t === "h" ? (
            <div key={i} className="text-xs font-semibold text-ink1 mt-2 first:mt-0">
              {b.x}
            </div>
          ) : (
            <div key={i} className="flex flex-wrap items-center gap-x-1 gap-y-1.5 mt-1 text-xs leading-relaxed text-ink2 selectable">
              {splitLine(b.x).map((part, j) =>
                part.blank === undefined ? (
                  <span key={j}>{part.text}</span>
                ) : (
                  <input
                    key={j}
                    value={fills[part.blank - 1] ?? ""}
                    onChange={(e) => {
                      dirty.current = true;
                      setFills((f) => f.map((v, k) => (k === part.blank! - 1 ? e.target.value : v)));
                    }}
                    onBlur={flush}
                    placeholder={`第 ${part.blank} 空`}
                    data-testid={`fill-${part.blank}`}
                    className={`flex-1 min-w-[120px] px-2 py-1 rounded-md bg-surface border text-xs text-ink1 outline-none focus:ring-1 focus:ring-accent ${
                      result[part.blank - 1] ? BORDER[result[part.blank - 1].state] : "border-line"
                    }`}
                  />
                ),
              )}
            </div>
          ),
        )}
      </div>

      {result.length > 0 && (
        <div className="flex flex-col gap-1 mb-3">
          {result.map((p, i) => {
            // 句式跟别的空太像、只差区分词的：把区分词点出来
            const alike = p.state === "maybe" && !!doc.fills[i].must?.length && p.score >= 0.5;
            return (
              <div key={i} className="flex items-start gap-2 rounded-lg px-2 py-1.5 bg-surface2">
                <StateMark state={p.state} manual={p.by === "manual"} onFlip={() => flip(i)} />
                <div className="flex-1 min-w-0">
                  <div className="text-xs leading-relaxed text-ink1 selectable">
                    第 {i + 1} 空：{check?.fills[i]?.trim() || <span className="text-ink3">（未填）</span>}
                  </div>
                  {p.state !== "hit" && <div className="text-[11px] text-ink2 leading-relaxed selectable">参考：{doc.fills[i].ref}</div>}
                  {alike && <div className="text-[10px] text-warn leading-relaxed">这句话跟别的空太像了，没看到这一空特有的词：{doc.fills[i].must!.slice(0, 4).join(" / ")}</div>}
                  {!alike && p.state === "maybe" && <div className="text-[10px] text-warn">请对照参考确认</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Btn
        primary={!result.length}
        onClick={() => {
          flush(); // 核对时填的内容可能还没到落库的停顿时间，先存下来
          run(check?.manual ?? {}, fills);
        }}
        disabled={!fills.some((f) => f.trim())}
      >
        <ListChecks size={14} /> {result.length ? "重新检查" : "对照检查"}
      </Btn>
    </Card>
  );
}

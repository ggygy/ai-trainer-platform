// 简答「要点核对」：把本人写的答案与评分要点逐条比对，只按参考答案里写明的官方口径估分；换了说法、没被认出来的可手动改判。
// 点「对照要点检查」之前只给答题卷的栏目与要求（AnswerPrompt），不透露要点内容（与「参考答案」默认折叠一致）。
import { useState } from "react";
import { ListChecks } from "lucide-react";
import { Badge, Btn, Card, CardHead, Ghost } from "../ui";
import { numberLine, reasonOf, StateMark } from "./check-ui";
import { pointsOf } from "../../lib/practical/specs";
import { gradeShortAnswer, type PointResult, type Section } from "../../lib/shortanswer/match";
import { estimate } from "../../lib/shortanswer/score";
import { useStore } from "../../lib/store";

/** 栏目标题去掉开头的序号（界面另行编号）和结尾的评分口径括注（口径另行展示） */
const shortTitle = (t: string) =>
  t
    .replace(/^[\d一二三四五六七八九十]+\s*[、.．)）]\s*/, "")
    .replace(/[（(][^（）()]*[）)]\s*$/, "")
    .trim();
const countOf = (s: Section) => s.groups.reduce((n, g) => n + g.points.length, 0);

/** 简答区上方：答题卷要写哪几栏、各有什么要求（不透露要点内容） */
export function AnswerPrompt({ qid }: { qid: string }) {
  const spec = pointsOf(qid);
  if (!spec) return null;
  const intros = spec.sections.map((s) => s.intro);
  return (
    <div className="mb-2 px-2.5 py-2 rounded-lg bg-surface2 text-[11px] leading-relaxed" data-testid="answer-prompt">
      <div className="text-ink3 mb-0.5">答题卷要求</div>
      {spec.sections.map((s, i) => {
        const title = shortTitle(s.title);
        // 好几栏共用一句要求（2.1.x 的「数据清洗和标注规范」）时只写栏目标题，不重复；
        // 要求只是栏目标题去掉序号后的原文（2.2.x 的「1、模型性能」）时也不重复
        const prompt =
          s.intro && s.intro !== title && !title.includes(s.intro) && intros.filter((x) => x === s.intro).length === 1 ? `：${s.intro}` : "";
        const basis = estimate(s.rule, 0).basis;
        return (
          <div key={s.id} className="text-ink2">
            <span className="text-ink1 font-semibold">
              {i + 1}. {title}
            </span>
            {prompt}
            {basis && <span className="text-ink3">（{basis}）</span>}
            {s.unofficial && <span className="text-warn">（非官方参考思路）</span>}
          </div>
        );
      })}
    </div>
  );
}

export default function ShortAnswerCheck({ qKey, qid, draft }: { qKey: string; qid: string; draft: string }) {
  const spec = pointsOf(qid);
  const check = useStore((s) => s.practice[qKey]?.check?.short);
  const setPracticeCheck = useStore((s) => s.setPracticeCheck);
  const [open, setOpen] = useState<string | null>(null); // 展开参考原文的要点

  if (!spec) return null;
  const result = check?.result;
  const stale = !!check && check.draft !== draft;
  const run = (manual: Record<string, boolean>, text: string) =>
    setPracticeCheck(qKey, { short: { at: new Date().toISOString(), draft: text, manual, result: gradeShortAnswer(spec, text, manual) } });
  // 改判只动这一条：沿用核对当时的答案，不掺入之后的新输入
  const flip = (p: PointResult) => {
    if (!check) return;
    const manual = { ...check.manual };
    if (p.by === "manual") delete manual[p.key];
    else manual[p.key] = p.state !== "hit";
    run(manual, check.draft);
  };

  const total = spec.sections.reduce((n, s) => n + countOf(s), 0);
  const scored = result?.sections.filter((s) => s.score !== null) ?? [];
  const score = scored.reduce((n, s) => n + (s.score ?? 0), 0);
  const max = scored.reduce((n, s) => n + (s.max ?? 0), 0);
  const hits = result?.sections.reduce((n, s) => n + s.hits, 0) ?? 0;
  const badge = !result ? (
    <Badge tone="muted">{total} 条要点</Badge>
  ) : stale ? (
    <Badge tone="warn">答案改过了</Badge>
  ) : scored.length ? (
    <Badge tone={score >= max ? "ok" : "accent"}>
      估分 {score} / {max}
    </Badge>
  ) : (
    <Badge tone={hits === total ? "ok" : "accent"}>
      已覆盖 {hits} / {total}
    </Badge>
  );

  return (
    <Card>
      <CardHead title="要点核对" right={badge} />
      <div className="text-[11px] text-ink3 leading-relaxed mb-3">
        {spec.note && <div className="mb-1">说明：{spec.note}</div>}
        只按参考答案里写明的官方口径估分；换了说法没被认出来的，点每条前面的标记手动改判。
      </div>

      {stale && (
        <div className="mb-3 px-2.5 py-2 rounded-lg bg-warn-soft text-[11px] text-ink2 leading-relaxed">
          答案在上次核对之后又改过，下面的结论对应的是改动前的内容。重新检查会带上新的答案，手动改判保留。
        </div>
      )}

      {!result ? (
        <div className="text-xs text-ink2 leading-relaxed mb-3">
          按 <b className="text-ink1">答题卷要求</b>（简答区上方）写完再检查：共 {spec.sections.length} 栏、{total} 条要点，要求与评分口径见上方。
          {spec.sections.some((s) => s.unofficial) ? " 标了「非官方参考思路」的栏目官方没给参考答案。" : ""}
        </div>
      ) : (
        <div className="flex flex-col gap-3 mb-3">
          {result.sections.map((sec, si) => {
            const src = spec.sections[si];
            return (
              <div key={sec.key}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-ink1">
                    {shortTitle(src.title)}
                    {src.unofficial && <span className="ml-1.5 text-[10px] font-normal text-warn">非官方参考思路</span>}
                  </span>
                  <span className="font-mono text-xs font-bold text-ink1 shrink-0">{sec.score !== null ? `${sec.score} / ${sec.max} 分` : `${sec.hits}/${sec.total}`}</span>
                </div>
                <div className="text-[10px] text-ink3 mb-1.5">
                  覆盖 {sec.hits}/{sec.total}
                  {sec.maybes ? `，可能已覆盖 ${sec.maybes}` : ""} · {sec.basis ?? "官方未写评分口径，只统计覆盖了几条"}
                </div>
                <div className="flex flex-col gap-1">
                  {sec.points.map((p) => {
                    const [gi, pi] = p.key.split(".").map(Number);
                    const pt = src.groups[gi]?.points[pi];
                    if (!pt) return null;
                    const numeric = !!pt.number; // 模型性能这类：数值那一行已经是参考与结论，不再重复列参考原文
                    const reason = numeric ? null : reasonOf(p);
                    const number = numberLine(p);
                    const expanded = open === `${sec.key}.${p.key}`;
                    return (
                      <div key={p.key} className={`flex items-start gap-2 rounded-lg px-2 py-1.5 ${p.state === "hit" ? "" : "bg-surface2"}`}>
                        <StateMark state={p.state} manual={p.by === "manual"} onFlip={() => flip(p)} />
                        <div className="flex-1 min-w-0">
                          {/* 没有要点名的要点（改进建议这类），标题就是参考原文本身 */}
                          <div className="text-xs leading-relaxed text-ink1 selectable">{pt.label ?? pt.ref}</div>
                          {p.state === "maybe" && <div className="text-[10px] text-warn">请对照参考，确认是不是写到了</div>}
                          {reason && <div className="text-[10px] text-ink3">{reason}</div>}
                          {p.excerpt && p.state !== "miss" && <div className="text-[11px] text-ink2 leading-relaxed selectable">你的答案：{p.excerpt}</div>}
                          {number && <div className="text-[11px] text-ink2 font-mono leading-relaxed">{number}</div>}
                          {pt.label && !numeric && (p.state === "miss" || expanded) && (
                            <div className="text-[11px] text-ink2 leading-relaxed mt-1 pl-2 border-l-2 border-line whitespace-pre-wrap selectable">
                              参考：{pt.ref}
                            </div>
                          )}
                        </div>
                        {pt.label && !numeric && p.state !== "miss" && (
                          <Ghost onClick={() => setOpen(expanded ? null : `${sec.key}.${p.key}`)}>{expanded ? "收起" : "参考"}</Ghost>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex items-center gap-2.5">
        <Btn primary={!result} onClick={() => run(check?.manual ?? {}, draft)} disabled={!draft.trim()}>
          <ListChecks size={14} /> {result ? "重新检查" : "对照要点检查"}
        </Btn>
        {!draft.trim() && <span className="text-[11px] text-ink3">先在上方写出答案</span>}
      </div>
    </Card>
  );
}

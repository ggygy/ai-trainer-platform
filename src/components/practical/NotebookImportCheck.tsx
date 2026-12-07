// 代码题「导入核对」：把在 Jupyter 里做完的 .ipynb（或导出的 HTML）交给判分内核，逐空与参考写法比对；
// 文件里带输出时顺带核对输出。纯静态比对，不需要在应用里运行 Python。
// 网页版作答器核对出来的结果（check.source = "runner"）也存进同一个位置、在这里展示逐空明细，这时标题和提示语换成对应的说法。
import { useRef, useState, type ReactNode } from "react";
import { FileUp, TriangleAlert } from "lucide-react";
import { Badge, Btn, Card, CardHead, Ghost } from "../ui";
import { TONE_TEXT } from "./check-ui";
import { checkNotebook } from "../../lib/notebook/check";
import { extractFills } from "../../lib/notebook/cloze";
import { VERDICT_LABEL, type FinalVerdict } from "../../lib/notebook/grade";
import { parseNotebookFile } from "../../lib/notebook/import";
import { codeSpec, expectedOf } from "../../lib/practical/specs";
import { useStore } from "../../lib/store";

const SHOW_UNITS = 3;

function Warn({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 px-2.5 py-2 rounded-lg bg-warn-soft text-[11px] text-ink2 leading-relaxed">
      <TriangleAlert size={13} className="text-warn shrink-0 mt-0.5" />
      <span>{children}</span>
    </div>
  );
}

export default function NotebookImportCheck({ qKey, qid }: { qKey: string; qid: string }) {
  const got = codeSpec(qid);
  const check = useStore((s) => s.practice[qKey]?.check?.code);
  const setPracticeCheck = useStore((s) => s.setPracticeCheck);
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  if (!got) return null;
  const { spec, refs } = got;
  const expected = expectedOf(qid);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    // 文件名里带着别的题号：多半是没切题就导入了，逐空比对会张冠李戴
    const own = /^(\d\.\d\.\d)(?![\d.])/.exec(file.name)?.[1];
    if (own && own !== qid) {
      setError(`「${file.name}」是第 ${own} 题的文件，当前题是 ${qid}。请先在右上角切到对应题目再导入。`);
      return;
    }
    try {
      const submitted = parseNotebookFile(await file.text(), file.name);
      if (!submitted.cells.length) {
        setError("这个文件里没有代码单元格。");
        return;
      }
      const result = checkNotebook(spec, refs, expected, submitted);
      setPracticeCheck(qKey, {
        code: {
          at: new Date().toISOString(),
          file: file.name,
          cells: submitted.cells.length,
          fills: extractFills(spec, submitted.cells.map((c) => c.code)).fills,
          grade: result.grade,
          run: result.run,
        },
      });
      setShowAll(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const fromRunner = check?.source === "runner";
  const g = check?.grade;
  const verdicts: Record<number, FinalVerdict> = g?.verdicts ?? {};
  const count = (v: FinalVerdict) => Object.values(verdicts).filter((x) => x === v).length;
  const blanks = spec.blanks.length;
  const sure = count("same") + count("alt") + count("ok");
  const badge = !check || !g ? (
    <Badge tone="muted">{blanks} 个空</Badge>
  ) : (
    <Badge tone={sure === blanks ? "ok" : "accent"}>{g.scoreMax !== null ? `${g.earned} / ${g.scoreMax} 分` : `${sure} / ${blanks} 空`}</Badge>
  );
  // 只列有问题的计分单元
  const units = spec.units
    .filter((u) => u.blanks.some((id) => verdicts[id] !== "same"))
    .map((u) => ({
      unit: u,
      rows: u.blanks
        .map((id) => ({ id, at: spec.blanks.find((b) => b.id === id)!, v: verdicts[id] }))
        .filter((r) => r.v !== "same"),
    }));
  const visible = showAll ? units : units.slice(0, SHOW_UNITS);
  const reference = (id: number) => [refs.ref[id], ...(refs.alts?.[id] ?? [])].filter(Boolean).join("  或  ");
  const mine = (id: number) => (check?.fills[id] ?? "").replace(/\s+/g, " ").trim();
  // 标题是「说明 2分（左闭右开）」这样的注释原文时不再重复标分值
  const scoreText = (score: number | null, label: string) => (score !== null && !new RegExp(`(^|[^\\d.])${score}\\s*分`).test(label) ? `（${score} 分）` : "");

  return (
    <Card>
      <CardHead title={fromRunner ? "核对明细" : "导入核对"} right={badge} />
      <div className="text-[11px] text-ink3 leading-relaxed mb-2">
        在 Jupyter 里做完后，把这道题的 <span className="font-mono">.ipynb</span>（Jupyter 左侧文件列表里右键 → Download）或导出的 HTML 交进来，逐空与参考写法比对。
      </div>
      <input
        ref={inputRef}
        type="file"
        accept=".ipynb,.html,.htm"
        className="hidden"
        data-testid="notebook-file"
        onChange={(e) => {
          void onFile(e.target.files?.[0]);
          e.target.value = ""; // 同一个文件再选一次也要能触发
        }}
      />
      <div className="flex items-center gap-2.5 mb-2">
        <Btn primary={!check} onClick={() => inputRef.current?.click()}>
          <FileUp size={14} /> {check ? "重新导入" : "选择 .ipynb / HTML 文件"}
        </Btn>
        {check && <Ghost onClick={() => setPracticeCheck(qKey, { code: undefined })}>清除结果</Ghost>}
      </div>

      {error && (
        <div className="mb-2 px-2.5 py-2 rounded-lg bg-bad-soft text-[11px] text-bad leading-relaxed selectable" data-testid="import-error">
          {error}
        </div>
      )}

      {check && g && (
        <div className="flex flex-col gap-2" data-testid="import-result">
          <div className="text-[10px] text-ink3 truncate selectable" title={check.file}>
            来源：{check.file}
          </div>
          {check.cells !== spec.cells.length && <Warn>文件里有 {check.cells} 个代码单元格，模板是 {spec.cells.length} 个。中间加过单元格的话请删掉再导出，否则空位对不上。</Warn>}
          {g.changed.length > 0 && (
            <Warn>
              有 {g.changed.length} 处模板自带的代码被改动（{g.changed.slice(0, 3).map((c) => `第 ${c.cell + 1} 格第 ${c.line + 1} 行`).join("、")}
              {g.changed.length > 3 ? " 等" : ""}）。考试要求只在下划线处填写，不能改动模板代码。
            </Warn>
          )}
          {g.lowConfidence && <Warn>有单元格的行数与模板对不上，这些空是按整格匹配的，结论仅供参考。</Warn>}

          <div className="text-[11px] text-ink2 leading-relaxed">
            与参考一致 {count("same")} · 等价写法 {count("alt")} · 写法不同 {count("close") + count("diff")} · 未填 {count("empty")} · 模板代码被改动 {count("lost")}
            {g.verified ? ` · 结果正确 ${count("ok")} · 运行报错 ${count("error")}` : ""}
          </div>
          {g.scoreMax !== null ? (
            <div className="text-xs text-ink1">
              得分 <b className="font-mono">{g.earned}</b> / {g.scoreMax} 分
              {g.fixedScore ? `（模板已给的代码另含 ${g.fixedScore} 分）` : ""}
              {g.pending ? <span className="text-ink3">；还有 {g.pending} 分的空写法不同，{g.verified ? "请对照下面的输出确认" : "需要运行验证"}</span> : null}
            </div>
          ) : (
            <div className="text-xs text-ink1">
              {blanks} 个空里 <b className="font-mono">{sure}</b> 个确定没问题（这道题的模板没有逐空标分值）
            </div>
          )}

          {units.length > 0 && (
            <div className="flex flex-col gap-2">
              {visible.map(({ unit, rows }) => (
                <div key={unit.id}>
                  <div className="text-[11px] font-semibold text-ink1 leading-relaxed selectable">
                    ▸ {unit.label}
                    {scoreText(unit.score, unit.label)}
                  </div>
                  {rows.map(({ id, at, v }) => (
                    <div key={id} className="pl-3 py-1">
                      <div className="text-[11px] leading-relaxed">
                        <span className={`font-bold mr-1.5 ${v === "alt" || v === "ok" ? TONE_TEXT.ok : v === "close" ? TONE_TEXT.warn : TONE_TEXT.bad}`}>
                          {v === "alt" || v === "ok" ? "✔" : v === "close" ? "~" : "✘"}
                        </span>
                        <span className="font-mono text-ink3">
                          第 {at.cell + 1} 格第 {at.line + 1} 行
                        </span>{" "}
                        {VERDICT_LABEL[v]}
                      </div>
                      {v !== "empty" && v !== "lost" && mine(id) && (
                        <div className="text-[11px] text-ink1 leading-relaxed pl-5 font-mono break-all selectable">你写：{mine(id)}</div>
                      )}
                      {v !== "alt" && v !== "ok" && (
                        <div className="text-[11px] text-ink2 leading-relaxed pl-5 font-mono break-all selectable">参考：{reference(id)}</div>
                      )}
                    </div>
                  ))}
                </div>
              ))}
              {units.length > SHOW_UNITS && (
                <Ghost onClick={() => setShowAll((v) => !v)}>{showAll ? "收起" : `展开全部 ${units.length} 个计分单元`}</Ghost>
              )}
            </div>
          )}

          {check.run.ran ? (
            <div className="pt-2 border-t border-line text-[11px] leading-relaxed">
              <div className={check.run.outputsOk === false ? "text-bad" : "text-ink1"}>
                {check.run.outputsOk === null ? "文件里带的输出：能核对的都一致" : check.run.outputsOk ? "文件里带的输出与预期一致" : "文件里带的输出与预期不一致"}
                （核对项通过 {check.run.passed}
                {check.run.failed ? ` · 未通过 ${check.run.failed}` : ""}
                {check.run.unknown ? ` · 无从判断 ${check.run.unknown}` : ""}）
              </div>
              {g.runtimeError && (
                <div className="text-bad">
                  运行报错：第 {g.runtimeError.cell + 1} 格{g.runtimeError.line >= 0 ? `第 ${g.runtimeError.line + 1} 行` : ""} {g.runtimeError.message}
                </div>
              )}
              {check.run.missingFiles?.length ? <div className="text-bad">缺少结果文件：{check.run.missingFiles.join("、")}</div> : null}
              {check.run.outcomes
                .filter((o) => o.status === "fail")
                .slice(0, 8)
                .map((o, i) => (
                  <div key={i} className="text-ink2">
                    ✗ {o.check.label ?? o.check.text ?? o.check.pattern}：{o.check.official ? "官方" : "参考"} {Array.isArray(o.check.value) ? o.check.value.join(" / ") : String(o.check.value ?? "—")}，
                    {o.result.found ? `实际 ${(o.result.actual ?? []).join("、")}` : "输出里没找到"}
                    {!o.check.official && o.check.tolNote && <div className="pl-4 text-ink3">{o.check.tolNote}</div>}
                  </div>
                ))}
              {check.run.unknown > 0 && (
                <div className="text-ink3">
                  {fromRunner ? "有核对项从运行输出里无从判断。" : "结果文件（.csv / .txt）不在导入的文件里，这部分无从核对；需要的话用命令行 npm run grade -- 文件 --run 在电脑上实跑。"}
                </div>
              )}
            </div>
          ) : (
            <div className="pt-2 border-t border-line text-[11px] text-ink3 leading-relaxed">
              {fromRunner
                ? "还没有在浏览器里运行全部单元格，目前只做了逐空比对。在上面的作答器里点「从头运行」会一并核对输出。"
                : "文件里没有运行输出，这里只做了逐空比对。要核对运行输出：在 Jupyter 里从头运行一遍后「File → Save and Export Notebook As → HTML」，再导入。"}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

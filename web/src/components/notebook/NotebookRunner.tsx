// 代码题作答器（网页版）：在浏览器里填空、运行、看输出与结果文件、核对、导出。
// 模板原文只读，下划线处是空位：电脑上是代码行里的内联输入框，触屏上点一下从底部输入条里填。「从头运行」在 Python 线程里按顺序执行各格（同一个内核，状态延续）。
// 核对结果写进 store 的 practice[qKey].check.code（source = "runner"），逐空明细由下方的「导入核对」卡展示。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Play, RotateCcw, Square, TriangleAlert, X } from "lucide-react";
import { Badge, Btn, Card, CardHead, Ghost, Progress } from "@app/components/ui";
import { mergeRun } from "@app/lib/notebook/check";
import { fillCode } from "@app/lib/notebook/cloze";
import type { BlankEdit } from "@app/lib/notebook/blank-edit";
import { applyRuntime, gradeFills } from "@app/lib/notebook/grade";
import { codeSpec, expectedOf } from "@app/lib/practical/specs";
import { useStore } from "@app/lib/store";
import { runtime, useRuntime } from "../../lib/runtime/client";
import { assetBases, downloadEstimate, heavyReason, mb, questionAssets } from "../../lib/runtime/packages";
import type { CellRun, RunFile } from "../../lib/runtime/protocol";
import { useIsMobile, useIsTouch } from "../../lib/useMediaQuery";
import { dataRows, downloadBlob, downloadRunFile, emptyBlanks, filledCount, NOT_RUN, sizeText, toNotebook, toRunOutput, toRuntimeError } from "../../lib/notebook-export";
import { openAssetSettings } from "../AssetSettings";
import BlankSheet from "./BlankSheet";
import CellOutput from "./CellOutput";
import ClozeCode from "./ClozeCode";

/** 电脑上打开代码题会自动准备运行环境；要下载的超过这个数就等用户自己点 */
const AUTO_MAX = 100 * 1048576;

export default function NotebookRunner({ qKey, qid }: { qKey: string; qid: string }) {
  // 按题号记住：codeSpec 每次调用都返回新对象，直接用在渲染里的话 refreshEstimate 每次渲染都是新的，
  // 它的副作用就每次渲染后重跑——查一遍缓存、setEstimate(新对象)、再渲染，页面静止时也空转掉大半个核心
  const got = useMemo(() => codeSpec(qid), [qid]);
  const state = useRuntime();
  const mobile = useIsMobile();
  /** 触屏：空位只用来显示和点按，编辑在底部输入条里 */
  const touch = useIsTouch();
  const stored = useStore((s) => s.practicalCodeFills?.[qKey]);
  const saveCodeFills = useStore((s) => s.saveCodeFills);
  const setPracticeCheck = useStore((s) => s.setPracticeCheck);
  const customBases = useStore((s) => s.assetBases);
  const checked = useStore((s) => s.practice[qKey]?.check?.code);
  // 导入 .ipynb 核对出来的结果与作答器无关，这里只认作答器自己核对出来的
  const last = checked?.source === "runner" ? checked : null;

  const blankCount = got?.spec.blanks.length ?? 0;
  const [fills, setFills] = useState<string[]>(() => (stored?.length === blankCount ? stored : Array(blankCount).fill("")));
  const [outputs, setOutputs] = useState<Record<number, CellRun>>({});
  const [files, setFiles] = useState<RunFile[]>([]);
  /** 结果文件是跑到第几格时生成的：之后又改过前面的格，它们就算过时 */
  const [filesAt, setFilesAt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<{ total: number; remaining: number } | null>(null);
  const [tick, setTick] = useState(0);
  const [showFiles, setShowFiles] = useState<Record<string, boolean>>({});
  /** 正在填的空（触屏输入条打开时） */
  const [editing, setEditing] = useState<number | null>(null);
  /** 当前空位：上一个 / 下一个从它出发，没点过任何空位时是 -1 */
  const [active, setActive] = useState(-1);
  /** 前 prefix 格的输出是「当前」的（内核状态与它们一致）；改了某一格的空，它和后面的格都算过时 */
  const [prefix, setPrefixState] = useState(0);
  const prefixRef = useRef(0);
  const fillsRef = useRef(fills);
  const outputsRef = useRef(outputs);
  const mounted = useRef(true);
  /** 用户取消过之后不再自动准备（否则一取消又马上开始下载） */
  const cancelled = useRef(false);
  const setPrefix = (n: number) => {
    prefixRef.current = n;
    setPrefixState(n);
  };

  const ready = state.phase === "ready" && state.readyFor === qid;
  const busy = state.phase === "loading" || state.phase === "running";
  const bases = assetBases(customBases);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // 等 async 的地方要读「此刻」的填写内容与输出
  useEffect(() => {
    fillsRef.current = fills;
  }, [fills]);
  useEffect(() => {
    outputsRef.current = outputs;
  }, [outputs]);

  // 填写内容落库（防抖，与简答区一致）
  useEffect(() => {
    if (!got || stored?.join("\u0000") === fills.join("\u0000")) return;
    const timer = setTimeout(() => saveCodeFills(qKey, fills), 600);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fills, qKey]);

  const refreshEstimate = useCallback(() => {
    if (!got) return;
    void downloadEstimate(questionAssets(qid, got.meta).expected).then((e) => {
      if (mounted.current) setEstimate(e);
    });
  }, [got, qid]);
  useEffect(() => {
    refreshEstimate();
  }, [refreshEstimate, ready]);

  /** 准备运行环境；返回现在是否就绪。被取消、准备失败时为 false */
  const start = async (): Promise<boolean> => {
    if (!got) return false;
    // 已经就绪的题再调用不会动内核；否则内核会被重置，之前各格的输出就不算数了
    const keep = ready;
    try {
      await runtime.prepare(qid, questionAssets(qid, got.meta), bases);
    } catch {
      // 失败的原因已经写在运行时状态里；被停掉的不算故障
    }
    if (!mounted.current) return false;
    if (!keep) setPrefix(0);
    refreshEstimate();
    const now = runtime.getState();
    return now.phase === "ready" && now.readyFor === qid;
  };

  // 电脑上打开代码题就自动准备运行环境（要下载的太多时等用户点，免得一打开就在后台拉上百兆）；
  // 手机上等用户点「运行验证」再下载
  useEffect(() => {
    if (mobile || cancelled.current || !estimate || state.phase !== "idle") return;
    if (estimate.remaining <= AUTO_MAX) void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estimate, mobile, state.phase]);

  // 运行环境被停掉或出错后内核状态就没了：之前的输出不能再当作「当前」的
  useEffect(() => {
    if (state.phase === "idle" || state.phase === "error") setPrefix(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.phase]);

  // 运行中的计时
  useEffect(() => {
    if (state.phase !== "running") return;
    const timer = setInterval(() => setTick((x) => x + 0.1), 100);
    return () => {
      clearInterval(timer);
      setTick(0);
    };
  }, [state.phase]);

  /** 核对并落库：逐空静态比对；所有格的输出都是当前的就再合并运行输出与结果文件 */
  const saveCheck = (nowFills: readonly string[], nowOutputs: Record<number, CellRun>, nowFiles: readonly RunFile[], nowPrefix: number) => {
    if (!got) return;
    const { spec, refs } = got;
    const current = spec.cells.map((_, i) => (i < nowPrefix ? nowOutputs[i] : undefined));
    const error = toRuntimeError(current);
    const grade = gradeFills(spec, [...nowFills], refs);
    // 只有一格的题，最后一格报错时也算「跑到了头」：报错要优先于「运行」说
    const complete = nowPrefix === spec.cells.length;
    // 没跑完全部格：只把报错行上「写法不同」的空标成报错，其余保持待验证（黄）。不能给 applyRuntime 传 outputsOk = null——
    // 那会把这些空全部放行成 ok，而 ok 的含义是「写法不同但运行通过」（ADR-0021），没运行不能算通过、也不能得分
    const result = complete ? mergeRun(spec, grade, expectedOf(qid), toRunOutput(current, nowFiles), error) : { grade: error ? applyRuntime(spec, grade, error, false) : grade, run: NOT_RUN };
    const at = new Date();
    setPracticeCheck(qKey, {
      code: {
        at: at.toISOString(),
        file: `${error ? `网页版运行到第 ${error.cell + 1} 格报错` : complete ? "网页版运行" : "网页版逐空比对"} ${at.toTimeString().slice(0, 5)}`,
        source: "runner",
        cells: spec.cells.length,
        fills: [...nowFills],
        grade: result.grade,
        run: result.run,
      },
    });
  };
  const check = () => saveCheck(fills, outputs, files, prefixRef.current);

  /** 执行第 from 到第 k 格（含）；from = 0 是从头运行，内核会先清空 */
  const runFrom = async (from: number, k: number) => {
    if (!got || busy) return;
    const { spec } = got;
    const empty = emptyBlanks(spec, fills, from, k);
    if (empty.length) {
      setNotice(`第 ${from + 1}${from === k ? "" : ` 到 ${k + 1}`} 格还有 ${empty.length} 个空没填，填完再运行。`);
      gotoBlank(empty[0]);
      return;
    }
    setNotice(null);
    if (!(await start()) || !mounted.current) return;
    // 准备环境可能要等很久，期间也许还改过：以真正开始执行时的内容为准
    const nowFills = fillsRef.current;
    if (from === 0) {
      setOutputs({});
      setFiles([]);
    }
    try {
      const result = await runtime.run(fillCode(spec, nowFills), from, k, (i, out) => {
        if (mounted.current) setOutputs((o) => ({ ...o, [i]: out }));
      });
      if (!mounted.current) return;
      // 停在报错的那一格；它后面的格没有执行
      const errored = Object.keys(result.cells).find((i) => result.cells[Number(i)]?.error);
      const done = errored !== undefined ? Number(errored) : k;
      const merged = { ...outputsRef.current, ...result.cells };
      setOutputs(merged);
      setFiles(result.files);
      setFilesAt(done + 1);
      setPrefix(done + 1);
      saveCheck(nowFills, merged, result.files, done + 1);
    } catch (e) {
      // 主动停止（取消、停止、换资源地址）时状态已经由 stop 收拾好了
      if (!mounted.current || (e as Error).name === "Stopped") return;
      setPrefix(0);
      setNotice(`运行中断：${(e as Error).message}`);
    }
  };

  const stop = () => {
    cancelled.current = true;
    runtime.stop("已停止");
    setOutputs({});
    setFiles([]);
    setPrefix(0);
  };

  const restartKernel = async () => {
    if (busy || !ready) return;
    await runtime.resetKernel();
    if (!mounted.current) return;
    setOutputs({});
    setFiles([]);
    setPrefix(0);
    setNotice("内核已重启，变量已清空。请从第一格重新运行。");
  };

  const onEdit = (id: number, edit: BlankEdit) => {
    setFills((f) => {
      if (f[id] === edit.value) return f;
      const next = [...f];
      next[id] = edit.value;
      return next;
    });
    const cell = got?.spec.blanks[id]?.cell ?? 0;
    if (prefixRef.current > cell) setPrefix(cell);
  };

  if (!got) return null;
  const { spec, meta } = got;
  const assets = questionAssets(qid, meta);
  const heavy = heavyReason(qid, assets.bytes);
  const big = assets.bytes > AUTO_MAX;
  const scored = spec.units.filter((u) => u.score !== null);
  const max = scored.length ? scored.reduce((n, u) => n + (u.score ?? 0), 0) : null;
  /** 导入的文件里带的填写内容，且与作答器里的不一样 */
  const importFills = checked && checked.source !== "runner" && checked.fills.length === spec.blanks.length && checked.fills.join("\u0000") !== fills.join("\u0000") ? checked.fills : null;
  const expectedFiles = expectedOf(qid)?.files ?? [];
  const defects = meta.defects ?? [];
  /** 上次核对之后又改过填写内容：结论与下划线颜色都可能过时 */
  const checkStale = !!last && last.fills.join("\u0000") !== fills.join("\u0000");
  const filesStale = files.length > 0 && prefix < filesAt;
  const sizeNote = !estimate ? "" : estimate.remaining > 0 ? `首次要下载约 ${mb(estimate.remaining)}` : "所需文件已在本机";
  const lastCell = spec.cells.length - 1;

  // 空位导航：电脑上把焦点挪到那个空位；触屏上打开底部输入条
  const gotoBlank = (id: number) => {
    const next = Math.min(spec.blanks.length - 1, Math.max(0, id));
    setActive(next);
    if (touch) {
      setEditing(next);
      return;
    }
    const el = document.getElementById(`blank-${next}`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus({ preventScroll: true });
  };
  /** 上一个 / 下一个：从当前空位出发；还没点过空位时，下一个从第一个开始、上一个从最后一个开始 */
  const jumpBlank = (delta: number) => gotoBlank((active < 0 ? (delta > 0 ? -1 : spec.blanks.length) : active) + delta);
  const empties = emptyBlanks(spec, fills, 0, lastCell);
  /** 当前空位之后第一个还空着的空，没有就绕回第一个 */
  const nextEmpty = () => {
    if (empties.length) gotoBlank(empties.find((id) => id > active) ?? empties[0]);
  };

  return (
    <Card>
      <CardHead
        title="代码作答"
        right={
          <Badge tone="muted">
            {spec.blanks.length} 个空{max !== null ? ` · 可作答 ${max} 分` : ""}
          </Badge>
        }
      />
      <div className="text-[11px] text-ink3 leading-relaxed mb-2.5">
        {touch ? "点代码里的空位填写" : "在下划线的空位里填写，Tab / 回车跳到下一个空"}，其余代码是官方模板、不能改；括号和引号会自动配对，粘贴进来的多行代码会并成一行。
        {mobile
          ? "填完后点「检查答案」逐空比对；点「运行验证」会在浏览器里运行并核对输出。"
          : big
            ? "本题文件较大，没有自动下载：填完后点「启动运行环境」，再点「从头运行」。"
            : "打开这道题时会自动准备运行环境，填完后点「从头运行」。"}
        {max === null ? "这道题的模板没有逐空标分值。" : spec.fixedScore > 0 ? `模板已给的代码另含 ${spec.fixedScore} 分。` : ""}
        {defects.length > 0 && <span className="block">模板说明：{defects.join("；")}。</span>}
      </div>

      {/* 运行环境状态 */}
      <div className="rounded-lg bg-surface2 px-3 py-2.5 mb-3" data-testid="runtime-status">
        {state.phase === "idle" && (
          <div className="flex flex-col gap-2">
            {mobile && heavy && (
              <div className="flex items-start gap-2 text-[11px] text-warn leading-relaxed">
                <TriangleAlert size={13} className="shrink-0 mt-0.5" />
                <span>本题建议用电脑做：{heavy}。手机上也能运行，只是慢。</span>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-ink2">
                {state.message ? `${state.message}。` : "运行环境未启动。"}
                {sizeNote && `${sizeNote}。`}
              </span>
              <Btn primary onClick={() => (mobile ? void runFrom(0, lastCell) : void start())}>
                <Play size={13} /> {mobile ? "运行验证" : "启动运行环境"}
              </Btn>
            </div>
          </div>
        )}
        {state.phase === "loading" && (
          <div className="flex flex-col gap-1.5" data-testid="runtime-loading">
            <div className="flex items-center justify-between gap-2 text-xs text-ink2">
              <span className="min-w-0 truncate">{state.message || "正在准备…"}</span>
              <span className="flex items-center gap-3 shrink-0">
                {state.download && state.download.total > 0 && (
                  <span className="font-mono text-[11px] text-ink3">
                    {mb(state.download.loaded)} / {mb(state.download.total)}
                  </span>
                )}
                <Ghost onClick={stop} className="text-[12px]">
                  取消
                </Ghost>
              </span>
            </div>
            <Progress value={state.download && state.download.total > 0 ? (state.download.loaded / state.download.total) * 100 : 4} />
          </div>
        )}
        {state.phase === "error" && (
          <div className="flex flex-col gap-2" data-testid="runtime-error">
            <div className="text-xs text-bad leading-relaxed selectable">{state.error}</div>
            <div className="flex items-center gap-3">
              <Btn primary onClick={() => void start()}>
                重试
              </Btn>
              <Ghost onClick={openAssetSettings} className="text-[12px]">
                更换资源地址
              </Ghost>
            </div>
          </div>
        )}
        {(state.phase === "ready" || state.phase === "running") && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink3" data-testid="runtime-ready">
            <span className="text-ok">● 运行环境就绪</span>
            {state.versions && (
              <span title={Object.entries(state.versions).map(([k, v]) => `${k} ${v}`).join(" · ")} className="min-w-0 truncate max-w-[46ch]">
                Python {state.versions.python}
                {meta.packages.some((p) => state.versions?.[p] && state.versions[p] !== "缺失") && <> · {meta.packages.map((p) => `${p} ${state.versions?.[p] ?? ""}`).join(" · ")}</>}
              </span>
            )}
            {state.phase === "running" && (
              <span className="font-mono ml-auto shrink-0">
                已运行 {tick.toFixed(1)}s
              </span>
            )}
          </div>
        )}
      </div>

      {notice && (
        <div className="mb-3 flex items-start gap-2 px-3 py-2 rounded-lg bg-warn-soft text-[11px] text-ink2 leading-relaxed" data-testid="runner-notice">
          <TriangleAlert size={13} className="text-warn shrink-0 mt-0.5" />
          <span className="flex-1 selectable">{notice}</span>
          <button onClick={() => setNotice(null)} aria-label="关闭提示" className="shrink-0 text-ink3 hover:text-ink1">
            <X size={13} />
          </button>
        </div>
      )}

      {/* 工具栏 */}
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <Btn primary={ready} disabled={busy} onClick={() => void runFrom(0, lastCell)}>
          <Play size={13} /> 从头运行
        </Btn>
        {state.phase === "running" && (
          <Btn onClick={stop}>
            <Square size={12} /> 停止
          </Btn>
        )}
        <Btn onClick={() => void restartKernel()} disabled={busy || !ready} title="清空所有变量，之后要从第一格重新运行">
          <RotateCcw size={13} /> 重启内核
        </Btn>
        <Btn onClick={check}>检查答案</Btn>
        <Btn onClick={() => downloadBlob(`${qid}.ipynb`, [toNotebook(fillCode(spec, fills), spec.cells.map((_, i) => (i < prefix ? outputs[i] : undefined)))], "application/json")}>
          导出 .ipynb
        </Btn>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-[11px] text-ink3 leading-relaxed">
        <span className="min-w-0">
          已填 <b className="font-mono text-ink1">{filledCount(fills)}</b> / {spec.blanks.length} 空 · 核对后下划线会着色：
          <span className="text-ok">绿</span> = 与参考一致或等价写法，<span className="text-warn">黄</span> = 写法不同（运行通过才算对），<span className="text-bad">红</span> = 运行报错，
          <span className="text-accent">蓝</span> = 没填
        </span>
        <span className="flex items-center gap-1 shrink-0">
          <button onClick={() => jumpBlank(-1)} aria-label="上一个空" className="p-1.5 rounded hover:bg-surface2">
            <ChevronLeft size={13} />
          </button>
          <span className="min-w-[6.5em] text-center font-mono text-ink2" data-testid="slot-pos">
            {active < 0 ? `${spec.blanks.length} 个空` : `第 ${active + 1} / ${spec.blanks.length} 空`}
          </span>
          <button onClick={() => jumpBlank(1)} aria-label="下一个空" className="p-1.5 rounded hover:bg-surface2">
            <ChevronRight size={13} />
          </button>
          <button
            onClick={nextEmpty}
            disabled={!empties.length}
            data-testid="next-empty"
            className="ml-1 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-accent hover:bg-accent-soft disabled:text-ink3 disabled:hover:bg-transparent disabled:cursor-not-allowed"
          >
            {empties.length ? `下一个没填的（${empties.length}）` : "都填了"} <ChevronRight size={12} />
          </button>
        </span>
      </div>
      {importFills && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] text-ink2">
          导入的文件里有填写内容。
          <Ghost
            onClick={() => {
              setFills([...importFills]);
              setFiles([]);
              setPrefix(0);
            }}
            className="text-[12px]"
          >
            填入作答器
          </Ghost>
        </div>
      )}

      {/* 单元格 */}
      <div className="flex flex-col gap-3">
        {spec.cells.map((_, i) => {
          const current = i < prefix;
          const out = outputs[i];
          const running = state.phase === "running" && state.runningCell === i;
          const failed = current && !!out?.error;
          const status = running ? "运行中…" : failed ? "运行报错" : current ? `已运行 · ${(out?.ms ?? 0) < 1000 ? `${out?.ms ?? 0} 毫秒` : `${((out?.ms ?? 0) / 1000).toFixed(1)} 秒`}` : out ? "已过时" : "未运行";
          return (
            <div key={i} className={`rounded-xl border overflow-hidden ${failed ? "border-bad/60" : "border-line"}`} data-testid={`cell-${i}`}>
              <div className="flex items-center justify-between gap-2 pl-3 pr-1.5 py-1 bg-surface2/60 border-b border-line">
                <div className={`text-[11px] ${failed ? "text-bad" : "text-ink3"}`}>
                  <span className="font-semibold text-ink2">第 {i + 1} 格</span> · {status}
                </div>
                <button
                  onClick={() => void runFrom(i < prefix ? i : prefix, i)}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium text-accent hover:bg-accent-soft disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Play size={12} /> {i < prefix ? "重新运行此格" : i > prefix ? "运行到此格" : "运行此格"}
                </button>
              </div>
              <ClozeCode spec={spec} cell={i} fills={fills} touch={touch} onEdit={onEdit} onTap={gotoBlank} onFocusBlank={setActive} verdicts={last?.grade.verdicts} errorLine={failed ? out?.error?.line0 ?? null : null} readOnly={state.phase === "running"} />
              <CellOutput output={out ?? null} running={running} elapsed={tick} stale={!current && !!out} />
            </div>
          );
        })}
      </div>

      {/* 核对摘要 */}
      {last && (
        <div className="mt-3 rounded-lg bg-surface2 px-3 py-2.5 text-[11.5px] text-ink2 leading-relaxed" data-testid="check-summary">
          <div className="text-xs text-ink1 mb-0.5">最近一次核对（{last.file}）</div>
          {last.grade.scoreMax !== null && (
            <div>
              得分 <b className="font-mono text-ink1">{last.grade.earned}</b> / {last.grade.scoreMax} 分
              {last.grade.pending > 0 && <span className="text-ink3">（还有 {last.grade.pending} 分的空写法不同，运行通过才算）</span>}
            </div>
          )}
          {last.grade.runtimeError && (
            <div className="text-bad">
              运行报错：第 {last.grade.runtimeError.cell + 1} 格{last.grade.runtimeError.line >= 0 ? `第 ${last.grade.runtimeError.line + 1} 行` : ""} {last.grade.runtimeError.message}
            </div>
          )}
          {last.run.ran && (
            <div className={last.run.failed || last.run.missingFiles?.length ? "text-bad" : "text-ok"}>
              运行核对：
              {last.run.failed
                ? last.grade.runtimeError
                  ? `报错后中断，有 ${last.run.failed} 项未通过`
                  : `有 ${last.run.failed} 项未通过`
                : last.run.missingFiles?.length
                  ? `缺少结果文件 ${last.run.missingFiles.join("、")}`
                  : "输出与结果文件都符合预期"}
              （核对项通过 {last.run.passed}
              {last.run.failed ? `，未通过 ${last.run.failed}` : ""}
              {last.run.unknown ? `，无从判断 ${last.run.unknown}` : ""}）
            </div>
          )}
          {checkStale && <div className="text-warn">核对之后改过填写内容，点「检查答案」更新。</div>}
          <div className="text-ink3">逐空明细与未通过的核对项见下方「核对明细」。</div>
        </div>
      )}

      {/* 结果文件 */}
      {files.length > 0 && (
        <div className="mt-4" data-testid="result-files">
          <div className="text-[13px] font-semibold text-ink1 mb-1.5">
            运行生成的文件（{files.length} 个）
            {filesStale && <span className="ml-2 text-[11px] font-normal text-warn">这些是上一次运行留下的，重新运行后才会更新</span>}
          </div>
          {expectedFiles.length > 0 && <div className="text-[11px] text-ink3 mb-1.5">题目要求生成的结果文件：</div>}
          <div className="flex flex-col gap-1.5">
            {expectedFiles.map((f) => (
              <FileRow
                key={f.name}
                file={files.find((x) => x.name === f.name) ?? null}
                name={f.name}
                expectedRows={f.rows}
                shown={!!showFiles[f.name]}
                onToggle={() => setShowFiles((s) => ({ ...s, [f.name]: !s[f.name] }))}
              />
            ))}
            {files
              .filter((f) => !expectedFiles.some((e) => e.name === f.name))
              .map((f) => (
                <FileRow key={f.name} file={f} name={f.name} shown={!!showFiles[f.name]} onToggle={() => setShowFiles((s) => ({ ...s, [f.name]: !s[f.name] }))} />
              ))}
          </div>
        </div>
      )}

      {/* 触屏：填写空位的底部输入条 */}
      {editing !== null && (
        <BlankSheet
          spec={spec}
          id={editing}
          value={fills[editing] ?? ""}
          onEdit={onEdit}
          onClose={() => setEditing(null)}
          onMove={(delta) => {
            const next = editing + delta;
            if (next >= 0 && next < spec.blanks.length) gotoBlank(next);
          }}
        />
      )}
    </Card>
  );
}

function FileRow({ file, name, expectedRows, shown, onToggle }: { file: RunFile | null; name: string; expectedRows?: number; shown: boolean; onToggle: () => void }) {
  const text = file?.text ?? null;
  const rows = text !== null ? dataRows(text) : null;
  return (
    <div className="rounded-lg border border-line px-3 py-2" data-testid={`file-${name}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
        <span className="font-mono text-ink1 break-all selectable min-w-0">
          {file ? <span className="text-ok mr-1.5">✓</span> : <span className="text-bad mr-1.5">✗</span>}
          {name}
          {file && <span className="text-ink3 ml-2">{sizeText(file.size)}</span>}
          {rows !== null && <span className="text-ink3 ml-2">{rows} 行数据</span>}
          {file && rows !== null && expectedRows !== undefined && <span className={rows === expectedRows ? "text-ok" : "text-warn"}>（参考 {expectedRows} 行）</span>}
        </span>
        <span className="flex items-center gap-3 shrink-0">
          {!file && <span className="text-bad">没有生成</span>}
          {text !== null && (
            <Ghost onClick={onToggle} className="text-[12px]">
              {shown ? "收起内容" : "查看内容"}
            </Ghost>
          )}
          {file && (
            <Ghost onClick={() => downloadRunFile(file)} className="text-[12px]">
              下载
            </Ghost>
          )}
        </span>
      </div>
      {shown && text !== null && <pre className="mt-2 font-mono text-[11px] leading-relaxed text-ink2 whitespace-pre-wrap break-words selectable max-h-64 overflow-y-auto">{text}</pre>}
    </div>
  );
}

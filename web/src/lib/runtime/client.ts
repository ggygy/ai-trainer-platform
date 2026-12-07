// 浏览器 Python 运行时在页面这一侧的入口：管理 Python 线程的启停，把线程报告的进度汇总成状态给界面。
// 整个应用只有一个运行时（模块级单例）：换题不换线程，已加载的 Python 库留着复用。
import { useSyncExternalStore } from "react";
import manifest from "../../data/web-assets.json";
import { assetLabel, downloadEstimate, type QuestionAssets } from "./packages";
import type { CellRun, PyCommand, PyReply, PyRequest, RunResult, RuntimeEvent, RuntimeState } from "./protocol";

export type Prepared = { models: string[]; versions: Record<string, string> };

/** 线程被主动停掉（取消下载、停止卡住的单元格、切题）时，未完成的请求都以这个错误结束——不算故障 */
class Stopped extends Error {
  constructor() {
    super("已停止");
    this.name = "Stopped";
  }
}

const IDLE: RuntimeState = { phase: "idle", question: null, readyFor: null, runningCell: null, message: "", download: null, error: null, versions: null };

export class NotebookRuntime {
  private state: RuntimeState = IDLE;
  private listeners = new Set<() => void>();
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private booted: Promise<void> | null = null;
  private prepared: Prepared | null = null;
  private prepareJobs = new Map<string, Promise<Prepared>>();
  private downloads = new Map<string, number>();
  private sizes = manifest.files as Record<string, { size: number }>;
  private onCell: ((index: number, output: CellRun) => void) | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  /** 准备阶段的预计下载量（已扣除本地缓存里已有的） */
  private expectedBytes = 0;
  /** 线程最近报告的阶段性说明（装包日志），没有文件在下载时显示它 */
  private logMessage = "";

  readonly getState = (): RuntimeState => this.state;
  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  private set(patch: Partial<RuntimeState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  private spawn(): Worker {
    const worker = new Worker(new URL("./py-worker.ts", import.meta.url), { type: "module", name: "atp-python" });
    worker.onmessage = (e: MessageEvent<PyReply | RuntimeEvent>) => this.receive(e.data);
    // 线程脚本自身出错（语法错误、导入失败）或崩溃（内存不足）时只有 error 事件、没有回包
    worker.onerror = (e) => this.fail(new Error(e.message ? `Python 运行环境出错：${e.message}` : "Python 运行环境意外退出（通常是内存不足，手机上建议换电脑做这道题）"));
    return worker;
  }

  private receive = (m: PyReply | RuntimeEvent) => {
    if ("id" in m) {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.ok) p.resolve(m.value);
      else p.reject(new Error(m.error));
      return;
    }
    if (m.type === "download") {
      // 预计之外的大文件（比如清单没登记的）不计入总量，免得进度条倒退
      if (this.sizes[m.path]) this.downloads.set(m.path, Math.min(m.loaded, this.sizes[m.path].size));
      this.scheduleFlush();
    } else if (m.type === "log") {
      const loading = /^Loading (.+)$/.exec(m.message.trim());
      if (loading) this.logMessage = `正在加载 ${loading[1].split(", ").join("、")}…`;
      else if (m.message.startsWith("⚠")) this.logMessage = m.message.slice(1).trim();
      else return;
      if (!this.flushTimer) this.set({ message: this.logMessage });
    } else if (m.type === "cell-start") {
      this.set({ runningCell: m.index });
    } else if (m.type === "cell-end") {
      this.onCell?.(m.index, m.output);
    }
  };

  /** 下载事件很密：攒一小会儿再更新状态，免得界面跟着每个数据包重绘 */
  private scheduleFlush() {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      if (this.state.phase !== "loading") return;
      let loaded = 0;
      let current: string | null = null;
      for (const [path, got] of this.downloads) {
        loaded += got;
        const size = this.sizes[path]?.size ?? 0;
        if (got < size) current = assetLabel(path);
      }
      this.set({
        download: { loaded, total: Math.max(this.expectedBytes, loaded) },
        message: current ? `正在下载 ${current}` : this.logMessage || "正在准备…",
      });
    }, 120);
  }

  private call<T>(msg: PyCommand): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (!this.worker) return reject(new Stopped());
      const id = ++this.seq;
      this.pending.set(id, { resolve: (v) => resolve(v as T), reject });
      this.worker.postMessage({ id, ...msg } as PyRequest);
    });
  }

  /** 结束线程：未完成的请求一律按「已停止」结束 */
  private kill() {
    this.worker?.terminate();
    this.worker = null;
    this.booted = null;
    this.prepared = null;
    const stopped = new Stopped();
    for (const p of this.pending.values()) p.reject(stopped);
    this.pending.clear();
    this.prepareJobs.clear();
    this.onCell = null;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
  }

  private fail(err: Error) {
    this.kill();
    this.set({ phase: "error", readyFor: null, runningCell: null, download: null, message: "", error: err.message });
  }

  /** 用户主动停止：取消下载或停掉卡住的单元格 */
  stop(message = "已停止") {
    this.kill();
    this.set({ phase: "idle", readyFor: null, runningCell: null, download: null, message, error: null });
  }

  private boot(bases: string[]): Promise<void> {
    if (this.booted) return this.booted;
    this.worker = this.spawn();
    const booting = this.call<{ version: string }>({ type: "init", bases }).then(
      () => undefined,
      (e: Error) => {
        if (!(e instanceof Stopped)) this.fail(new Error(`Python 运行环境加载失败：${e.message}`));
        throw e;
      },
    );
    this.booted = booting;
    return booting;
  }

  /**
   * 准备一道题（加载 Python 环境、装包、下载素材与模型）。同一道题重复调用只做一次；已经 ready 的题直接返回。
   * 上一道题还在准备中就切了题：直接停掉重来（已下载的都在缓存里，不浪费），不用等大模型下完。
   */
  prepare(qid: string, assets: QuestionAssets, bases: string[]): Promise<Prepared> {
    const running = this.prepareJobs.get(qid);
    if (running) return running;
    if (this.booted && this.state.readyFor === qid && this.prepared) return Promise.resolve(this.prepared);
    const job = this.doPrepare(qid, assets, bases).finally(() => this.prepareJobs.delete(qid));
    this.prepareJobs.set(qid, job);
    return job;
  }

  private async doPrepare(qid: string, assets: QuestionAssets, bases: string[]): Promise<Prepared> {
    // 别的题还在准备或运行：直接停掉重来（已下载的都在缓存里，不浪费），不用等大模型下完
    const busy = this.state.phase === "loading" || this.state.phase === "running";
    if (busy && this.state.question !== qid) this.kill();
    this.downloads.clear();
    this.logMessage = "";
    const { remaining } = await downloadEstimate(assets.expected);
    this.expectedBytes = remaining;
    const first = !this.booted;
    this.set({
      phase: "loading",
      question: qid,
      readyFor: null,
      runningCell: null,
      message: first ? "正在加载 Python 运行环境…" : "正在准备题目环境…",
      download: { loaded: 0, total: remaining },
      error: null,
    });
    try {
      await this.boot(bases);
      const info = await this.call<Prepared>({
        type: "prepare",
        question: qid,
        packages: assets.packages,
        wheels: assets.wheels,
        files: assets.files,
        models: assets.models,
        font: assets.font,
      });
      // 准备期间切了题（没被停掉的极短窗口）：这个结果不要覆盖当前题的状态
      if (this.state.question !== qid) return info;
      this.prepared = info;
      this.set({ phase: "ready", readyFor: qid, message: "", download: null, versions: info.versions });
      return info;
    } catch (e) {
      if (e instanceof Stopped) throw e;
      this.fail(new Error(`题目环境准备失败：${(e as Error).message}`));
      throw e;
    }
  }

  /** 执行第 from 到第 to 格（含）。from = 0 时从头运行：恢复干净的素材目录并清空内核状态。每格跑完通过 onCell 回调 */
  run(cells: string[], from: number, to: number, onCell?: (index: number, output: CellRun) => void): Promise<RunResult> {
    this.onCell = onCell ?? null;
    this.set({ phase: "running", runningCell: from, message: "", error: null });
    const done = (): RuntimeState => ({ ...this.state, phase: this.worker ? "ready" : "idle", runningCell: null });
    return this.call<RunResult>({ type: "run", cells, from, to }).then(
      (r) => {
        this.onCell = null;
        this.set(done());
        return r;
      },
      (e: Error) => {
        this.onCell = null;
        this.set(done());
        throw e;
      },
    );
  }

  /** 重启内核：清空所有变量，之后要从第一格重新运行 */
  resetKernel(): Promise<void> {
    return this.call<null>({ type: "reset" }).then(
      () => undefined,
      () => undefined,
    );
  }
}

export const runtime = new NotebookRuntime();

export function useRuntime(): RuntimeState {
  return useSyncExternalStore(runtime.subscribe, runtime.getState, runtime.getState);
}

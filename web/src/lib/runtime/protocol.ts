// 浏览器 Python 运行时的内部协议：页面、Python 线程、推理线程之间传的消息，以及单元格跑完后的结果。
// 结果类型与导入 .ipynb 得到的结构对齐（stdout / images / error），这样核对逻辑（src/lib/notebook/）可以原样复用。

/** 一个单元格跑完后的输出 */
export type CellRun = {
  /** 标准输出与最后一个表达式的文本表示 */
  stdout: string;
  /** 图：PNG 的 base64，按出现的先后顺序 */
  images: string[];
  /** 标准错误（警告、库自己的日志）。不计入核对，只在界面上提示 */
  stderr: string;
  /** stdout 超过上限，只保留了前面一段 */
  truncated: boolean;
  /** null = 没报错 */
  error: { ename: string; evalue: string; /** 报错行在本单元格源码里的序号（0 起），取不到为 null */ line0: number | null; /** 给人看的回溯（已去掉执行器自身的调用栈） */ trace: string[] } | null;
  /** 这一格跑了多久（毫秒） */
  ms: number;
};

/** 运行后工作目录里新生成的文件 */
export type RunFile = {
  /** 相对工作目录的路径 */
  name: string;
  size: number;
  /** 文本文件的内容；二进制文件为 null */
  text: string | null;
  /** 二进制文件的内容（base64）；文本文件没有 */
  b64?: string;
};

export type RunResult = {
  /** 这次执行到的单元格：序号 → 输出 */
  cells: Record<number, CellRun>;
  files: RunFile[];
  ms: number;
};

/** 运行时向外报告的进度 */
export type RuntimeEvent =
  /** 下载某个文件的进度（已节流） */
  | { type: "download"; path: string; loaded: number; total: number | null }
  /** 装包日志（Pyodide 的一行文字） */
  | { type: "log"; message: string }
  /** 某个单元格开始执行 */
  | { type: "cell-start"; index: number }
  /** 某个单元格执行完，带上输出 */
  | { type: "cell-end"; index: number; output: CellRun };

/** 运行环境的状态 */
export type RuntimePhase = "idle" | "loading" | "ready" | "running" | "error";
export type RuntimeState = {
  phase: RuntimePhase;
  /** 正在准备的题号 */
  question: string | null;
  /** 已经准备好的题号（可以直接运行） */
  readyFor: string | null;
  /** 正在跑的单元格序号 */
  runningCell: number | null;
  /** 最近一条进度说明 */
  message: string;
  /** 准备阶段的下载进度：已收到的字节数 / 这道题预计要下载的字节数；不在下载时为 null */
  download: { loaded: number; total: number } | null;
  error: string | null;
  /** Python 与库的版本 */
  versions: Record<string, string> | null;
};

/** 一个素材文件：path 是资源目录里的路径，name 是写进虚拟文件系统时相对工作目录的名字 */
export type FileSpec = { name: string; path: string };
export type ModelSpec = { name: string; path: string };

/** 页面 → Python 线程 */
export type PyRequest =
  | { id: number; type: "init"; bases: string[] }
  | {
      id: number;
      type: "prepare";
      question: string;
      packages: string[];
      /** 纯 Python 包的 wheel 在资源目录里的路径（如 pypi/openpyxl-3.1.5-py2.py3-none-any.whl） */
      wheels: string[];
      files: FileSpec[];
      models: ModelSpec[];
      /** 中文字体在资源目录里的路径；这道题画图要用中文时才给 */
      font: string | null;
    }
  | { id: number; type: "run"; cells: string[]; from: number; to: number }
  | { id: number; type: "reset" };

/** 去掉 id 的请求：调用方只填内容，序号由发送方统一分配 */
type WithoutId<T> = T extends unknown ? Omit<T, "id"> : never;
export type PyCommand = WithoutId<PyRequest>;
export type OrtCommand = WithoutId<OrtRequest>;

/** 资源的完整字节（基于普通 ArrayBuffer，不是 SharedArrayBuffer） */
export type Bytes = Uint8Array<ArrayBuffer>;

export type PyReply<T = unknown> = { id: number; ok: true; value: T } | { id: number; ok: false; error: string };

/** 推理桥：Python 侧查不到缓存时抛出的请求 */
export type InferenceRequest = { key: string; model: string; feeds: { name: string; dtype: string; shape: number[]; data: Uint8Array }[] };
export type InferenceOutput = { dtype: string; shape: number[]; data: Uint8Array };
export type OrtModelInfo = { inputs: { name: string; type: string; shape: number[] }[]; outputs: { name: string; type: string; shape: number[] }[] };

/** Python 线程 → 推理线程 */
export type OrtRequest =
  | { id: number; type: "init"; bases: string[] }
  | { id: number; type: "load"; name: string; path: string }
  | { id: number; type: "run"; model: string; feeds: InferenceRequest["feeds"] }
  /** 释放这道题用不到的模型（切题后别让上百兆的模型一直占着内存） */
  | { id: number; type: "release"; keep: string[] };

export type OrtReply<T = unknown> = { id: number; ok: true; value: T } | { id: number; ok: false; error: string };

/** Python 执行器跑一格后的返回：有 need 表示模型推理没命中缓存，需要先算；否则 done 是这一格的输出 */
export type BeginResult = { need?: InferenceRequest; done: Omit<CellRun, "ms"> };

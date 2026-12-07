// 导入已作答的 notebook：.ipynb JSON，或 Jupyter「Download as / Export as HTML」导出的网页（classic 与 lab 两种模板）。
// 只取代码单元格的源码和输出（stdout、图片数、报错位置），交给 cloze / grade / expected 做核对。

export type CellOutput = {
  code: string;
  /** 运行输出（stdout 与文本形式的执行结果）；导入的文件里没有输出时为空串 */
  stdout: string;
  images: number;
  error: { ename: string; evalue: string; /** 报错行在本单元格源码里的序号（0 起），取不到为 null */ line0: number | null } | null;
};
export type SubmittedNotebook = { cells: CellOutput[]; /** 文件里带有运行输出 */ ran: boolean };

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const ARROW = /---->\s*(\d+)/;

/** 从 traceback 里取异常类型、说明和出错的行号 */
export function errorFromTraceback(traceback: readonly string[]): NonNullable<CellOutput["error"]> {
  const lines = traceback.map((l) => l.replace(ANSI, ""));
  const last = lines[lines.length - 1] ?? "";
  const m = /^([A-Za-z_][\w.]*)\s*:\s*(.*)$/.exec(last.trim());
  const arrow = lines.find((l) => ARROW.test(l));
  const at = arrow ? ARROW.exec(arrow) : null;
  return { ename: m?.[1] ?? "Error", evalue: m?.[2] ?? last.trim(), line0: at ? Number(at[1]) - 1 : null };
}

const asText = (v: unknown): string => (Array.isArray(v) ? v.join("") : typeof v === "string" ? v : "");

/** .ipynb 文件内容 */
export function parseIpynb(text: string): SubmittedNotebook {
  let nb: unknown;
  try {
    nb = JSON.parse(text);
  } catch {
    throw new Error("不是有效的 .ipynb 文件（JSON 解析失败）");
  }
  const cells = (nb as { cells?: unknown[] }).cells ?? [];
  const out: CellOutput[] = [];
  let ran = false;
  for (const raw of cells) {
    const c = raw as { cell_type?: string; source?: unknown; outputs?: unknown[]; execution_count?: number | null };
    if (c.cell_type !== "code" || !asText(c.source).trim()) continue;
    let stdout = "";
    let images = 0;
    let error: CellOutput["error"] = null;
    for (const o of c.outputs ?? []) {
      const op = o as { output_type?: string; name?: string; text?: unknown; data?: Record<string, unknown>; ename?: string; evalue?: string; traceback?: unknown };
      ran = true;
      if (op.output_type === "stream" && op.name !== "stderr") stdout += asText(op.text);
      else if (op.output_type === "display_data" || op.output_type === "execute_result") {
        if (op.data?.["image/png"]) images++;
        else if (op.data?.["text/plain"]) stdout += asText(op.data["text/plain"]) + "\n";
      } else if (op.output_type === "error") {
        const tb = Array.isArray(op.traceback) ? (op.traceback as string[]) : asText(op.traceback) ? [asText(op.traceback)] : [];
        error = errorFromTraceback(tb.length ? tb : [`${op.ename ?? "Error"}: ${op.evalue ?? ""}`]);
      }
    }
    out.push({ code: asText(c.source), stdout, images, error });
  }
  return { cells: out, ran };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
  });

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const TAG = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>]*>|<\?[\s\S]*?\?>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/g;
/** 输出区 / Markdown 单元格容器的 class：「output_area」「jp-OutputArea」这一类；jp-mod-outputsScrolled、jp-mod-noOutputs 是状态标记，不算 */
const isOutputClass = (cls: string) =>
  cls.split(/\s+/).some((c) => /text_cell|markdown|rendered_html/i.test(c) || (!/^jp-mod-/i.test(c) && /(^|-)output/i.test(c)));
const TRACEBACK = /Traceback \(most recent call last\)/;

/**
 * Jupyter 导出的 HTML。两种模板的结构不同，但都是「代码单元格的源码在一个 <pre> 里、输出在带 output 字样 class 的容器里」，
 * 所以用一个带栈的标签扫描：遇到 <pre> 时看它外面的容器——是输出区或 Markdown 单元格就跳过，否则当作源码。
 */
export function parseNotebookHtml(html: string): SubmittedNotebook {
  const cells: CellOutput[] = [];
  let current: CellOutput | null = null;
  let collecting: { kind: "code" | "stdout"; text: string } | null = null;
  const stack: { tag: string; cls: string }[] = [];
  const inOutput = () => stack.some((s) => isOutputClass(s.cls));
  let ran = false;

  const lower = html.toLowerCase();
  const RAW_TEXT = new Set(["script", "style", "textarea", "title"]);
  TAG.lastIndex = 0;
  for (let m = TAG.exec(html); m; m = TAG.exec(html)) {
    // 注释、doctype、处理指令：没有分组，直接跳过
    if (m[0].startsWith("<!") || m[0].startsWith("<?")) continue;
    if (m[4] !== undefined) {
      if (collecting) collecting.text += decode(m[4]);
      continue;
    }
    if (m[1] !== undefined) {
      // 闭合标签：弹到同名标签为止（导出的 HTML 偶有不配对，不能死板地只弹一个）
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === m[1].toLowerCase()) {
          stack.length = i;
          break;
        }
      }
      if (m[1].toLowerCase() === "pre" && collecting) {
        if (collecting.kind === "code") {
          // 空白单元格不算（与 .ipynb 的处理一致）
          if (!collecting.text.trim()) current = null;
          else {
            current = { code: collecting.text, stdout: "", images: 0, error: null };
            cells.push(current);
          }
        } else if (current) {
          ran = true;
          const text = collecting.text;
          current.stdout += text.endsWith("\n") ? text : text + "\n";
          if (TRACEBACK.test(text)) current.error = errorFromTraceback(text.split("\n"));
        }
        collecting = null;
      }
      continue;
    }
    const tag = m[2].toLowerCase();
    const attrs = m[3] ?? "";
    // <script> / <style> 里的文本（CSS、JS）不是标签：整段跳到对应的闭合标签之后，否则里面出现的小于号会把栈搞乱
    if (RAW_TEXT.has(tag)) {
      const close = lower.indexOf(`</${tag}`, TAG.lastIndex);
      TAG.lastIndex = close < 0 ? html.length : lower.indexOf(">", close) + 1;
      continue;
    }
    const cls = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs)?.slice(1).find(Boolean) ?? "";
    if (tag === "img" && collecting === null && inOutput() && current) current.images++;
    if (tag === "pre" && collecting === null) collecting = { kind: inOutput() ? "stdout" : "code", text: "" };
    if (!VOID.has(tag) && !/\/\s*$/.test(attrs)) stack.push({ tag, cls });
  }
  return { cells, ran };
}

/** 按扩展名 / 内容判断是 .ipynb 还是导出的 HTML */
export function parseNotebookFile(text: string, name = ""): SubmittedNotebook {
  const head = text.slice(0, 200).trimStart();
  if (/\.ipynb$/i.test(name) || head.startsWith("{")) return parseIpynb(text);
  if (/\.html?$/i.test(name) || /^<(?:!doctype|html)/i.test(head)) return parseNotebookHtml(text);
  throw new Error("无法识别的文件：请选择 .ipynb 或 Jupyter 导出的 HTML");
}

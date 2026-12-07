// 代码题核对规格：素材目录里的 20 个 .ipynb 模板 → 空位表、计分单元、每空参考写法。
// 运行：npx tsx scripts/practical/build-notebooks.ts [--materials <素材目录>] [--notes <笔记目录>] [--out <参考答案 notebook 输出目录>]
//  - src/data/practicalNotebooks.json：单元格源码 + 每题所需运行时包/素材文件（空位与计分单元由 parseTemplate 在运行时推导，不落盘）
//  - src/data/practicalBlanks.json：每个空位的参考写法（按模板行对齐官方参考代码自动提取，人工复核后可按行覆盖）
//  - --out 目录：写入「参考答案填好的 notebook」，供 capture-expected.py 实跑取基线
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bracketDelta, parseTemplate, splitTrailingComment, type NotebookSpec } from "../../src/lib/notebook/template";
import { fillCode, matchTemplateLine, matchTemplateCell, squashCode } from "../../src/lib/notebook/cloze";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const argv = process.argv.slice(2);
const arg = (name: string, fallback: string) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const MATERIALS = arg("--materials", join(ROOT, "../人工智能训练师三级上网素材"));
const NOTES = arg("--notes", join(ROOT, "../人工智能训练师三级笔记"));
const OUT = argv.includes("--out") ? arg("--out", "") : null;

/** 参考代码的出处：file = 代码运行成功预期结果/*题干*（代码干净）；json = practicalAnswers.json（PDF 提取，有断行） */
const REF_SOURCE: Record<string, { file?: string }> = {
  "1.1.1": {}, "1.1.2": {}, "1.1.3": {}, "1.1.4": {}, "1.1.5": {},
  "2.1.1": { file: "2.1.1题干.1" }, "2.1.2": { file: "2.1.2题干" }, "2.1.3": { file: "2.1.3题干" }, "2.1.4": { file: "2.1.4题干" }, "2.1.5": { file: "2.1.5题干" },
  "2.2.1": { file: "2.2.1题干.1" }, "2.2.2": { file: "2.2.2题干" }, "2.2.3": { file: "2.2.3题干" }, "2.2.4": { file: "2.2.4题干" }, "2.2.5": { file: "2.2.5题干" },
  "3.2.1": {}, "3.2.2": {}, "3.2.3": {}, "3.2.4": {}, "3.2.5": { file: "3.2.5题干" },
};

/** 运行时需要的包：packages 为 Pyodide 自带的编译包，pure 为纯 Python 包（micropip 装），onnx 表示走 onnxruntime-web 桥 */
const RUNTIME: Record<string, { packages: string[]; pure?: string[]; onnx?: boolean; cjkFont?: boolean; gbk?: boolean }> = {
  "1.1.1": { packages: ["pandas"] },
  "1.1.2": { packages: ["pandas", "matplotlib"] },
  "1.1.3": { packages: ["pandas", "matplotlib"] },
  "1.1.4": { packages: ["pandas", "matplotlib"] },
  "1.1.5": { packages: ["pandas", "matplotlib"] },
  "2.1.1": { packages: ["pandas", "scikit-learn"] },
  "2.1.2": { packages: ["pandas", "scikit-learn"], pure: ["openpyxl"] },
  "2.1.3": { packages: ["pandas", "matplotlib", "scikit-learn"], pure: ["seaborn"] },
  "2.1.4": { packages: ["pandas", "matplotlib", "scikit-learn"], cjkFont: true, gbk: true },
  "2.1.5": { packages: ["pandas", "matplotlib", "scikit-learn"] },
  "2.2.1": { packages: ["pandas", "scikit-learn"], pure: ["imbalanced-learn"] },
  "2.2.2": { packages: ["pandas", "scikit-learn"] },
  "2.2.3": { packages: ["pandas", "scikit-learn", "xgboost"] },
  "2.2.4": { packages: ["pandas", "scikit-learn", "xgboost"], pure: ["openpyxl"] },
  "2.2.5": { packages: ["pandas", "scikit-learn"] },
  "3.2.1": { packages: ["numpy", "scipy", "pillow"], onnx: true },
  "3.2.2": { packages: ["numpy", "pillow"], onnx: true },
  "3.2.3": { packages: ["numpy", "pillow"], onnx: true },
  "3.2.4": { packages: ["numpy", "scipy", "pillow"], onnx: true },
  "3.2.5": { packages: ["numpy", "opencv-python"], onnx: true },
};

/** 人工复核后的按行覆盖（ref-overrides.json）：键为「单元格:行号（0 起）」，值为该行各空位的参考写法；加 @alts 后缀的是可接受的等价写法（每个空位一个数组） */
const OVERRIDES_FILE = join(ROOT, "scripts/practical/ref-overrides.json");
const overrides: Record<string, Record<string, string[] | string[][]>> = existsSync(OVERRIDES_FILE) ? JSON.parse(readFileSync(OVERRIDES_FILE, "utf8")) : {};

/** 官方模板自身的笔误：按「查找串 → 替换串」修正该行（修正后界面会提示原题此处有笔误） */
const PATCHES: Record<string, Record<string, { find: string; replace: string; note: string }>> = {
  "2.2.3": {
    "0:69": { find: "{__________)}", replace: "{__________}", note: "模板这一行的花括号里多了一个右括号，照原样填写会语法报错，已修正" },
  },
};

/** 模板写法在新版库里已失效、由运行环境自动兼容的地方（不改模板，只提示） */
const COMPAT: Record<string, string[]> = {
  "1.1.2": ["fillna(method=…) 写法在 pandas 3 已移除，运行环境会自动兼容"],
  "2.1.4": ["模板写死了 Windows 的中文字体路径 C:/Windows/Fonts/simhei.ttf，运行环境会自动映射到内置中文字体"],
  "2.1.5": ["data_cleaned.loc[:, 'Your age'] = pd.to_numeric(…) 这种整列改类型的写法在 pandas 3 会报错，运行环境会自动兼容"],
  "2.2.3": ["DataFrame.applymap 在 pandas 3 已移除，运行环境会自动兼容"],
  "3.2.2": ["官方答案里「也可以为 np.stack」的备选写法得不到 4 维输入，会报 Invalid rank，以 np.expand_dims 为准"],
  "3.2.3": ["Image.ANTIALIAS 在 Pillow 10 起已移除，运行环境会自动兼容"],
};

const ANSWERS = JSON.parse(readFileSync(join(ROOT, "src/data/practicalAnswers.json"), "utf8")).answers as Record<string, string>;

function loadTemplate(q: string): { cells: string[]; patches: string[] } {
  const nb = JSON.parse(readFileSync(join(MATERIALS, q, `${q}.ipynb`), "utf8"));
  const cells: string[] = nb.cells
    .filter((c: { cell_type: string }) => c.cell_type === "code")
    .map((c: { source: unknown }) => (Array.isArray(c.source) ? c.source.join("") : String(c.source ?? "")))
    .filter((s: string) => s.trim() !== "")
    .map((s: string) => s.replace(/\r\n?/g, "\n"));
  // 修正官方模板自身的笔误（只动指定的那一行）
  const patches: string[] = [];
  for (const [key, p] of Object.entries(PATCHES[q] ?? {})) {
    const [ci, li] = key.split(":").map(Number);
    const lines = cells[ci].split("\n");
    if (!lines[li]?.includes(p.find)) throw new Error(`${q} 模板补丁 ${key} 未命中：${p.find}`);
    lines[li] = lines[li].replace(p.find, p.replace);
    cells[ci] = lines.join("\n");
    patches.push(p.note);
  }
  return { cells, patches };
}

/** 从参考答案文本里截出代码段：自第一条 import / # 导入 起，到「人机交互… /（2）/ 第2题」等说明文字前 */
function codeLines(text: string): string[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const start = lines.findIndex((l) => /^\s*(import\s|from\s|#\s*导入)/.test(l));
  if (start < 0) return [];
  const out: string[] = [];
  for (let i = start; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*(第\s*2\s*题|[（(]\s*2\s*[)）]|人机交互|数据清洗和标注规范|数据清洗规范|数据标注规范|特征工程规范)/.test(l)) break;
    out.push(l);
  }
  return out;
}

function loadReference(q: string): string[] {
  const src = REF_SOURCE[q];
  const text = src.file ? readFileSync(join(NOTES, "代码运行成功预期结果", src.file), "utf8") : (ANSWERS[q] ?? "");
  return codeLines(text);
}

/** PDF 提取把字符串定界符变成了弯引号：把「充当定界符」的弯引号拉直，字符串内容（含中文引号）原样保留 */
function straightenQuotes(code: string): string {
  let out = "";
  let quote: string | null = null;
  for (const raw of code) {
    const straight = /[\u2018\u2019\u201b]/.test(raw) ? "'" : /[\u201c\u201d]/.test(raw) ? '"' : raw;
    if (quote) {
      out += straight === quote ? straight : raw;
      if (straight === quote) quote = null;
    } else {
      out += straight;
      if (straight === "'" || straight === '"') quote = straight;
    }
  }
  return out;
}

const sq = (line: string) => squashCode(splitTrailingComment(line).code).text;

/** 参考代码行是否没写完（括号未闭合或行尾是运算符）——PDF 提取断行时要把下一行接上再匹配 */
const incomplete = (line: string) => {
  const code = splitTrailingComment(line).code.trim();
  return bracketDelta(code) > 0 || /[&|,=\\+\-*/]$/.test(code);
};

/**
 * 用模板里「没挖空的固定代码行」当锚点，确定每条空位行在参考代码里的查找区间，再逐个候选行试匹配。
 * 全部单元格一起对齐：游标跨单元格单调推进，参考答案里靠后的代码不会被前面的空位行误领。
 * 返回 Map：「单元格:行号」→ 该行各空位的参考写法。
 */
function alignAll(cells: string[], refLines: string[]): Map<string, string[]> {
  const tAll = cells.flatMap((cell, ci) => cell.split("\n").map((text, line) => ({ ci, line, text })));
  const rSq = refLines.map(sq);
  const result = new Map<string, string[]>();
  const anchors: { t: number; r: number }[] = [];
  let last = -1;
  tAll.forEach((l, i) => {
    const s = sq(l.text);
    if (!s || /_{4,}/.test(splitTrailingComment(l.text).code)) return;
    const r = rSq.findIndex((x, idx) => idx > last && x === s);
    if (r >= 0) {
      anchors.push({ t: i, r });
      last = r;
    }
  });
  // anchors 按 t 递增，r 也递增：二分出 i 之前 / 之后最近的锚点
  const bound = (i: number): [number, number] => {
    let lo = -1;
    let hi = refLines.length;
    for (const a of anchors) {
      if (a.t < i) lo = a.r;
      else {
        hi = a.r;
        break;
      }
    }
    return [lo, hi];
  };
  let cursor = -1; // 单调推进：后一条空位行只在前面已用过的参考行之后找
  tAll.forEach((l, i) => {
    if (!/_{4,}/.test(splitTrailingComment(l.text).code)) return;
    const [a, b] = bound(i);
    const lo = Math.max(a, cursor);
    // 参考写法不可能是空串：某个空位捕获为空说明只是前半截对上了（PDF 断行），换拼接行再试
    const tryMatch = (cand: string): string[] | null => {
      const r = matchTemplateLine(l.text, cand);
      return r && r.every((x) => x.trim()) ? r : null;
    };
    // 参考行必须写完（括号闭合）：防止断行的半截先被匹配上。
    // 模板行自己没写完时，空位里可能把闭合括号一并吸收，所以兜底再允许一次「没写完」的参考行
    let hit: string[] | null = null;
    let used = -1;
    for (const allowOpen of incomplete(l.text) ? [false, true] : [false]) {
      for (let c = lo + 1; c < b && !hit; c++) {
        if (!rSq[c]) continue;
        // PDF 提取断行：没写完的行依次和后面几行拼起来（拼到括号闭合为止），从短到长逐个试
        let cand = refLines[c];
        for (let span = 0; span < 12 && c + span < b; span++) {
          hit = tryMatch(cand);
          if (hit && incomplete(cand) && !allowOpen) hit = null;
          if (hit) {
            used = c + span;
            break;
          }
          if (!incomplete(cand) || !rSq[c + span + 1]) break;
          cand += " " + refLines[c + span + 1];
        }
      }
      if (hit) break;
    }
    if (hit) {
      result.set(`${l.ci}:${l.line}`, hit.map((h) => tidy(h.replace(/;\s*$/, ""))));
      cursor = used;
    }
  });
  return result;
}

/** 压掉字符串之外的换行与多余缩进（拼接参考行时带进来的），字符串内容不动 */
function tidy(code: string): string {
  let out = "";
  let quote: string | null = null;
  let pendingSpace = false;
  for (let i = 0; i < code.length; i++) {
    const raw = code[i];
    if (quote) {
      out += raw;
      if (raw === "\\" && i + 1 < code.length) out += code[++i];
      else if (raw === quote) quote = null;
      pendingSpace = false;
    } else if (/\s/.test(raw)) {
      pendingSpace = out !== "";
    } else {
      if (pendingSpace) out += " ";
      pendingSpace = false;
      out += raw;
      if (raw === "'" || raw === '"') quote = raw;
    }
  }
  return out.trim();
}

function materialsOf(q: string): { files: string[]; models: string[]; py: string[] } {
  const walk = (rel: string): string[] =>
    readdirSync(join(MATERIALS, q, rel), { withFileTypes: true }).flatMap((e) => {
      if (e.name.startsWith(".") || e.name === "__pycache__") return [];
      const r = rel ? `${rel}/${e.name}` : e.name;
      return e.isDirectory() ? walk(r) : [r];
    });
  const all = walk("").filter((f) => !/\.(ipynb|docx)$/.test(f));
  return {
    files: all.filter((f) => !/\.(onnx|py)$/.test(f)),
    models: all.filter((f) => f.endsWith(".onnx")),
    py: all.filter((f) => f.endsWith(".py")),
  };
}

const notebooks: Record<string, object> = {};
const blanksOut: Record<string, { ref: string[]; alts?: Record<string, string[]> }> = {};
const report: string[] = [];
let totalBlanks = 0;
let unresolved = 0;

for (const q of Object.keys(REF_SOURCE)) {
  const { cells, patches } = loadTemplate(q);
  const spec: NotebookSpec = parseTemplate(cells);
  const refLines = loadReference(q).map(straightenQuotes);
  const fills: string[] = Array(spec.blanks.length).fill("");
  const alts: Record<number, string[]> = {};
  const aligned = alignAll(cells, refLines);

  cells.forEach((cell, ci) => {
    const mine = spec.blanks.filter((b) => b.cell === ci);
    const byLine = new Map<number, typeof mine>();
    for (const b of mine) byLine.set(b.line, [...(byLine.get(b.line) ?? []), b]);
    for (const [line, bs] of byLine) {
      const key = `${ci}:${line}`;
      const ov = overrides[q]?.[key] as string[] | undefined;
      const got = ov ?? aligned.get(key);
      if (got) bs.forEach((b, i) => (fills[b.id] = got[i] ?? ""));
      else unresolved++;
      const alt = overrides[q]?.[`${key}@alts`] as string[][] | undefined;
      if (alt) bs.forEach((b, i) => alt[i]?.length && (alts[b.id] = alt[i]));
    }
    // 整格兜底：行对齐失败的空位再用整格匹配补一次
    if (fills.some((f) => !f) && !Object.keys(overrides[q] ?? {}).some((k) => k.startsWith(`${ci}:`))) {
      const got = matchTemplateCell(cell, refLines.join("\n"));
      if (got && got.length === mine.length) mine.forEach((b, i) => (fills[b.id] ||= got[i]));
    }
  });

  const scored = spec.units.filter((u) => u.score !== null);
  const scoreMax = scored.reduce((n, u) => n + (u.score ?? 0), 0);
  totalBlanks += spec.blanks.length;
  report.push(`\n# ${q}  空位 ${spec.blanks.length} · 计分单元 ${spec.units.length} · 可作答 ${scoreMax} 分 · 已给代码 ${spec.fixedScore} 分`);
  spec.units.forEach((u) => {
    report.push(`  [${u.score === null ? "—" : u.score + "分"}] ${u.label}`);
    const byLine = new Map<number, number[]>();
    for (const id of u.blanks) {
      const b = spec.blanks[id];
      byLine.set(b.line, [...(byLine.get(b.line) ?? []), id]);
    }
    for (const [line, ids] of byLine) {
      const t = spec.cells[u.lines[0].cell].split("\n")[line].trim();
      const ok = ids.every((id) => fills[id]);
      report.push(`    ${ok ? "✓" : "✗"} ${spec.blanks[ids[0]].cell}:${line}  ${t}`);
      ids.forEach((id) => report.push(`        → ${fills[id] || "（未解析）"}`));
      if (!ok) unresolved++;
    }
  });

  const { files, models, py } = materialsOf(q);
  const defects = [...patches, ...(COMPAT[q] ?? [])];
  notebooks[q] = { cells, ...RUNTIME[q], files, models, py, ...(defects.length ? { defects } : {}) };
  blanksOut[q] = { ref: fills, ...(Object.keys(alts).length ? { alts } : {}) };

  if (OUT) {
    const dir = join(OUT, q);
    mkdirSync(dir, { recursive: true });
    const nb = JSON.parse(readFileSync(join(MATERIALS, q, `${q}.ipynb`), "utf8"));
    const filled = fillCode(spec, fills);
    let k = 0;
    nb.cells = nb.cells.map((c: { cell_type: string; source: unknown; outputs?: unknown[]; execution_count?: number }) =>
      c.cell_type === "code" && (Array.isArray(c.source) ? c.source.join("") : String(c.source ?? "")).trim() !== ""
        ? { ...c, source: filled[k++], outputs: [], execution_count: null }
        : c,
    );
    writeFileSync(join(dir, `${q}.ipynb`), JSON.stringify(nb, null, 1));
  }
}

writeFileSync(
  join(ROOT, "src/data/practicalNotebooks.json"),
  JSON.stringify(
    {
      meta: {
        source: "人工智能训练师三级上网素材/<题号>/<题号>.ipynb（官方实操模板）",
        generatedBy: "scripts/practical/build-notebooks.ts",
        note: "cells 为官方模板的代码单元格源码；空位（连续 4 个及以上下划线）与计分单元由 src/lib/notebook/template.ts 的 parseTemplate 在运行时推导",
      },
      notebooks,
    },
    null,
    1,
  ) + "\n",
);
writeFileSync(
  join(ROOT, "src/data/practicalBlanks.json"),
  JSON.stringify(
    {
      meta: {
        source: "官方参考答案（代码运行成功预期结果/*题干* 与 实操题目参考答案.pdf），按模板行自动对齐提取，已人工复核",
        generatedBy: "scripts/practical/build-notebooks.ts",
      },
      blanks: blanksOut,
    },
    null,
    1,
  ) + "\n",
);

console.log(`✓ practicalNotebooks.json / practicalBlanks.json：${Object.keys(notebooks).length} 题 / ${totalBlanks} 个空位 / 未解析或未填 ${unresolved}`);
console.log(report.join("\n"));

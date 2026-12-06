// 复核用：把每道代码题的空位连同当前参考写法打印出来（模板行 + 【参考写法】），供人工逐空过目。
// 运行：npx tsx scripts/practical/review-fills.ts [题号,题号]
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseTemplate } from "../../src/lib/notebook/template.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const only = new Set(filter((process.argv[2] ?? "").split(",")));
function filter(a: string[]): string[] {
  return a.filter(Boolean);
}
const nb = JSON.parse(readFileSync(join(ROOT, "src/data/practicalNotebooks.json"), "utf8")).notebooks as Record<string, { cells: string[] }>;
const bl = JSON.parse(readFileSync(join(ROOT, "src/data/practicalBlanks.json"), "utf8")).blanks as Record<string, { ref: string[]; alts?: Record<string, string[]> }>;

for (const q of Object.keys(nb).sort()) {
  if (only.size && !only.has(q)) continue;
  const spec = parseTemplate(nb[q].cells);
  console.log(`## ${q}`);
  spec.cells.forEach((cell, ci) => {
    cell.split("\n").forEach((line, li) => {
      const runs = [...line.matchAll(/_{4,}/g)];
      if (!runs.length) return;
      const ids = spec.blanks.filter((b) => b.cell === ci && b.line === li).map((b) => b.id);
      let out = "";
      let pos = 0;
      runs.forEach((r, i) => {
        out += `${line.slice(pos, r.index)}【${bl[q].ref[ids[i]]}】`;
        pos = r.index + r[0].length;
      });
      out += line.slice(pos);
      console.log(`  ${ci}:${li}  ${out.replace(/\s+$/, "")}`);
    });
  });
}

# Excel 分析题（3.1.x）的数据集：素材目录里的 5 个 xlsx → 界面可直接渲染的列式 JSON。
# 运行（用应用 venv 的解释器，带 openpyxl）：
#   "$HOME/Library/Application Support/AI Trainer Prep/venv/bin/python" scripts/practical/build-datasets.py [--materials <素材目录>]
# 输出：src/data/datasets/<题号>.json —— { meta, sheets: [{ name, columns, rows }] }，行是数组，能转成数字的单元格存数字，空单元格存 null
import argparse
import glob
import json
import os
import re
from datetime import date, datetime
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "src/data/datasets"
NUMBER = re.compile(r"^-?\d+(?:\.\d+)?$")

ap = argparse.ArgumentParser()
ap.add_argument("--materials", default=str(ROOT.parent / "人工智能训练师三级上网素材"))
args = ap.parse_args()

OUT.mkdir(parents=True, exist_ok=True)
for src in sorted(glob.glob(os.path.join(args.materials, "3.1.*", "*.xlsx"))):
    q = Path(src).parent.name
    sheets = []
    for ws in openpyxl.load_workbook(src, read_only=True, data_only=True).worksheets:
        rows = [r for r in ws.iter_rows(values_only=True) if any(v is not None and str(v).strip() for v in r)]
        columns = [str(c).strip() if c is not None else "" for c in rows[0]]
        # 表头之后偶尔有空列（只有表头没有数据）：丢掉整列为空的列
        keep = [i for i in range(len(columns)) if any(r[i] is not None and str(r[i]).strip() != "" for r in rows[1:])]
        columns = [columns[i] for i in keep]
        data = []
        for r in rows[1:]:
            cells = []
            for i in keep:
                v = r[i] if i < len(r) else None
                if v is None or (isinstance(v, str) and not v.strip()):
                    cells.append(None)
                elif isinstance(v, bool):
                    cells.append(v)
                elif isinstance(v, (int, float)):
                    cells.append(int(v) if float(v).is_integer() else v)
                elif isinstance(v, str) and NUMBER.match(v.strip()):
                    f = float(v)
                    cells.append(int(f) if f.is_integer() else f)
                elif isinstance(v, datetime):
                    cells.append(v.isoformat(sep=" ", timespec="seconds"))
                elif isinstance(v, date):
                    cells.append(v.isoformat())
                else:
                    cells.append(str(v).strip())
            data.append(cells)
        sheets.append({"name": ws.title, "columns": columns, "rows": data})
        print(f"  {q} / {ws.title}: {len(data)} 行 × {len(columns)} 列")
    target = OUT / f"{q}.json"
    target.write_text(json.dumps({"meta": {"source": f"人工智能训练师三级上网素材/{q}/{Path(src).name}", "generatedBy": "scripts/practical/build-datasets.py"}, "sheets": sheets}, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"✓ {target.relative_to(ROOT)}  {target.stat().st_size // 1024} KB")

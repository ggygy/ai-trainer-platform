# 代码题预期输出基线：把「参考答案填好的 notebook」在隔离目录里真实跑一遍，收集输出与产物文件。
# 运行（用应用 venv 的解释器，依赖齐全）：
#   "$HOME/Library/Application Support/AI Trainer Prep/venv/bin/python" scripts/practical/capture-expected.py [--only 1.1.1,2.2.1]
# 输入：/tmp/atp-ref/<题号>/<题号>.ipynb（build-notebooks.ts --out 生成）+ 素材目录里的数据文件
# 输出：scripts/practical/expected.raw.json —— 每题各单元格的 stdout / stderr / 图片数 / 报错位置，以及运行后新生成的文件
import argparse
import json
import platform
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import nbrun  # noqa: E402

OUT = nbrun.ROOT / "scripts/practical/expected.raw.json"

ap = argparse.ArgumentParser()
ap.add_argument("--ref", default="/tmp/atp-ref")
ap.add_argument("--only", default="")
args = ap.parse_args()
REF = Path(args.ref)
only = set(filter(None, args.only.split(",")))

questions = sorted(p.name for p in REF.iterdir() if p.is_dir() and (not only or p.name in only))
runs = {}
for q in questions:
    print(f"▶ {q} …", flush=True)
    r = nbrun.run_notebook(q, REF / q / f"{q}.ipynb", nbrun.RUN_ROOT / q)
    runs[q] = r
    err = r.get("error")
    print(f"  {'✓' if r['ok'] else '✗ ' + (err or {}).get('ename', '') + ': ' + (err or {}).get('evalue', '')[:160]}  {r['seconds']}s  产物 {r['files']}", flush=True)

raw = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() and only else {"meta": {}, "runs": {}}
raw["meta"] = {"source": "scripts/practical/capture-expected.py：参考答案填好的官方模板在本机 Python 的实跑结果", "python": platform.python_version(), "packages": nbrun.package_versions(), "capturedAt": time.strftime("%Y-%m-%d %H:%M")}
raw["runs"].update(runs)
OUT.write_text(json.dumps(raw, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print(f"✓ {OUT.relative_to(nbrun.ROOT)}：{len(raw['runs'])} 题，失败 {sum(1 for r in raw['runs'].values() if not r['ok'])} 题")

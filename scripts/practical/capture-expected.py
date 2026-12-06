# 代码题预期输出基线：把「参考答案填好的 notebook」在隔离目录里真实跑一遍，收集输出与产物文件。
# 运行（用应用 venv 的解释器，依赖齐全）：
#   "$HOME/Library/Application Support/AI Trainer Prep/venv/bin/python" scripts/practical/capture-expected.py [--only 1.1.1,2.2.1]
# 输入：/tmp/atp-ref/<题号>/<题号>.ipynb（build-notebooks.ts --out 生成）+ 素材目录里的数据文件
# 输出：scripts/practical/expected.raw.json —— 每题各单元格的 stdout / stderr / 图片数 / 报错位置，以及运行后新生成的文件
import argparse
import json
import platform
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MATERIALS = ROOT.parent / "人工智能训练师三级上网素材"
PRELUDE = ROOT / "src/lib/notebook/runtime-prelude.py"
OUT = ROOT / "scripts/practical/expected.raw.json"
RUN_ROOT = Path("/tmp/atp-run")
ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")

ap = argparse.ArgumentParser()
ap.add_argument("--ref", default="/tmp/atp-ref")
ap.add_argument("--only", default="")
args = ap.parse_args()
REF = Path(args.ref)
only = set(filter(None, args.only.split(",")))

try:
    import importlib

    packages = {}
    for m in ["pandas", "numpy", "sklearn", "matplotlib", "scipy", "joblib", "PIL", "cv2", "xgboost", "seaborn", "imblearn", "openpyxl", "onnxruntime"]:
        try:
            packages[m] = importlib.import_module(m).__version__
        except Exception as e:  # noqa: BLE001
            packages[m] = f"缺失（{e.__class__.__name__}）"
except Exception:
    packages = {}


def strip_ansi(s):
    return ANSI.sub("", s)


def run_one(q):
    src = MATERIALS / q
    run = RUN_ROOT / q
    shutil.rmtree(run, ignore_errors=True)
    run.mkdir(parents=True)
    inputs = set()
    for p in src.rglob("*"):
        if not p.is_file() or ".ipynb_checkpoints" in p.parts or "__pycache__" in p.parts or p.suffix in (".ipynb", ".docx"):
            continue
        rel = p.relative_to(src)
        (run / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(p, run / rel)
        inputs.add(str(rel))
    nb_path = run / f"{q}.ipynb"
    nb = json.loads((REF / q / f"{q}.ipynb").read_text(encoding="utf-8"))
    # 兼容垫片作为第 0 个单元格注入（元数据打标记，收集输出时再剔除）
    nb["cells"].insert(0, {"cell_type": "code", "execution_count": None, "metadata": {"atp_prelude": True}, "outputs": [], "source": PRELUDE.read_text(encoding="utf-8").splitlines(keepends=True)})
    nb_path.write_text(json.dumps(nb, ensure_ascii=False), encoding="utf-8")

    t0 = time.time()
    proc = subprocess.run(
        [sys.executable, "-m", "jupyter", "nbconvert", "--execute", "--to", "notebook", "--inplace", "--allow-errors", "--ExecutePreprocessor.timeout=1800", nb_path.name],
        cwd=run, capture_output=True, text=True, timeout=2400,
    )
    seconds = round(time.time() - t0, 1)
    if not nb_path.exists():
        return {"ok": False, "seconds": seconds, "cells": [], "files": [], "fileHeads": {}, "fileRows": {}, "error": {"ename": "nbconvert", "evalue": (proc.stderr or proc.stdout)[-800:], "line0": None}}

    nb = json.loads(nb_path.read_text(encoding="utf-8"))
    cells = []
    for c in nb["cells"]:
        if c.get("cell_type") != "code" or c.get("metadata", {}).get("atp_prelude"):
            continue
        if not "".join(c.get("source", [])).strip():
            continue
        out = {"stdout": "", "stderr": "", "images": 0, "error": None}
        buf = []
        for o in c.get("outputs", []):
            if o.get("output_type") == "stream":
                text = "".join(o.get("text", []))
                if o.get("name") == "stdout":
                    buf.append(text)
                else:
                    out["stderr"] += text
            elif o.get("output_type") in ("display_data", "execute_result"):
                data = o.get("data", {})
                if "image/png" in data:
                    out["images"] += 1
                elif "text/plain" in data:
                    buf.append("".join(data["text/plain"]) + "\n")
            elif o.get("output_type") == "error":
                tb = [strip_ansi(x) for x in o.get("traceback", [])]
                m = next((re.search(r"---->\s*(\d+)", x) for x in tb if re.search(r"---->\s*(\d+)", x)), None)
                out["error"] = {"ename": o.get("ename"), "evalue": o.get("evalue"), "line0": int(m.group(1)) - 1 if m else None, "tail": tb[-3:]}
        out["stdout"] = "".join(buf)[:8000]
        cells.append(out)

    produced = {}
    for p in run.rglob("*"):
        if not p.is_file() or "__pycache__" in p.parts or p.name.startswith(".ipynb_checkpoints"):
            continue
        if p.name != f"{q}.ipynb" and str(p.relative_to(run)) not in inputs:
            produced[str(p.relative_to(run))] = p
    heads, rows = {}, {}
    for rel, p in produced.items():
        if p.suffix in (".txt", ".csv", ".json", "") and p.stat().st_size < 60_000_000:
            try:
                text = p.read_text(encoding="utf-8", errors="replace")
            except Exception:  # noqa: BLE001
                continue
            if p.suffix != ".csv":
                heads[rel] = text[:1200]
            # 结果文件的数据行数（首行是表头，如「预测结果」「实际值\t预测值」）
            lines = [x for x in text.splitlines() if x.strip()]
            rows[rel] = max(0, len(lines) - 1)
    # onnxruntime 的图优化告警动辄上万字，留开头足够定位问题
    for c in cells:
        c["stderr"] = c["stderr"][:1500]
    error = next((c["error"] for c in cells if c["error"]), None)
    return {"ok": error is None, "seconds": seconds, "cells": cells, "files": sorted(produced), "fileHeads": heads, "fileRows": rows, "error": error}


questions = sorted(p.name for p in REF.iterdir() if p.is_dir() and (not only or p.name in only))
runs = {}
for q in questions:
    print(f"▶ {q} …", flush=True)
    try:
        r = run_one(q)
    except Exception as e:  # noqa: BLE001
        r = {"ok": False, "seconds": 0, "cells": [], "files": [], "fileHeads": {}, "fileRows": {}, "error": {"ename": e.__class__.__name__, "evalue": str(e)[:500], "line0": None}}
    runs[q] = r
    err = r.get("error")
    print(f"  {'✓' if r['ok'] else '✗ ' + (err or {}).get('ename', '') + ': ' + (err or {}).get('evalue', '')[:160]}  {r['seconds']}s  产物 {r['files']}", flush=True)

raw = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() and only else {"meta": {}, "runs": {}}
raw["meta"] = {"source": "scripts/practical/capture-expected.py：参考答案填好的官方模板在本机 Python 的实跑结果", "python": platform.python_version(), "packages": packages, "capturedAt": time.strftime("%Y-%m-%d %H:%M")}
raw["runs"].update(runs)
OUT.write_text(json.dumps(raw, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print(f"✓ {OUT.relative_to(ROOT)}：{len(raw['runs'])} 题，失败 {sum(1 for r in raw['runs'].values() if not r['ok'])} 题")

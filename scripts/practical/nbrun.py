# 在隔离目录里跑一个 notebook（参考答案的，或本人作答的），收集各单元格输出与生成的文件。
# capture-expected.py（生成基线）与 run-notebook.py（离线核对 --run）共用；网页版运行时走的是同一份兼容垫片。
import json
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MATERIALS = ROOT.parent / "人工智能训练师三级上网素材"
PRELUDE = ROOT / "src/lib/notebook/runtime-prelude.py"
RUN_ROOT = Path("/tmp/atp-run")
ANSI = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
SKIP_PARTS = (".ipynb_checkpoints", "__pycache__")
SKIP_SUFFIX = (".ipynb", ".docx")
TEXT_SUFFIX = (".txt", ".csv", ".json", "")


def strip_ansi(s):
    return ANSI.sub("", s)


def package_versions():
    import importlib

    out = {}
    for m in ["pandas", "numpy", "sklearn", "matplotlib", "scipy", "joblib", "PIL", "cv2", "xgboost", "seaborn", "imblearn", "openpyxl", "onnxruntime"]:
        try:
            out[m] = importlib.import_module(m).__version__
        except Exception as e:  # noqa: BLE001
            out[m] = f"缺失（{e.__class__.__name__}）"
    return out


def prepare(question, notebook, work, with_prelude=True):
    """把素材拷进工作目录，放入要跑的 notebook（改名 <题号>.ipynb），需要时把兼容垫片插成第 0 个单元格。返回素材文件相对路径集合。"""
    src = MATERIALS / question
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True)
    inputs = set()
    for p in src.rglob("*"):
        if not p.is_file() or any(part in SKIP_PARTS for part in p.parts) or p.suffix in SKIP_SUFFIX:
            continue
        rel = p.relative_to(src)
        (work / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(p, work / rel)
        inputs.add(str(rel))
    nb = json.loads(Path(notebook).read_text(encoding="utf-8"))
    if with_prelude and not any(c.get("metadata", {}).get("atp_prelude") for c in nb["cells"]):
        nb["cells"].insert(0, {"cell_type": "code", "execution_count": None, "metadata": {"atp_prelude": True}, "outputs": [], "source": PRELUDE.read_text(encoding="utf-8").splitlines(keepends=True)})
    target = work / f"{question}.ipynb"
    target.write_text(json.dumps(nb, ensure_ascii=False), encoding="utf-8")
    return inputs


def execute(target, timeout=1800):
    """原地执行 notebook。返回 (耗时秒, 进程)。"""
    t0 = time.time()
    proc = subprocess.run(
        [sys.executable, "-m", "jupyter", "nbconvert", "--execute", "--to", "notebook", "--inplace", "--allow-errors", f"--ExecutePreprocessor.timeout={timeout}", target.name],
        cwd=target.parent, capture_output=True, text=True, timeout=timeout + 600,
    )
    return round(time.time() - t0, 1), proc


def collect(target, inputs):
    """从执行后的 notebook 里取各单元格输出，并列出运行后新生成的文件。"""
    if not target.exists():
        return {"ok": False, "seconds": 0, "cells": [], "files": [], "fileHeads": {}, "fileRows": {}, "error": {"ename": "nbconvert", "evalue": "", "line0": None}}
    nb = json.loads(target.read_text(encoding="utf-8"))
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
    for p in target.parent.rglob("*"):
        if not p.is_file() or any(part in SKIP_PARTS for part in p.parts):
            continue
        if p.name != target.name and str(p.relative_to(target.parent)) not in inputs:
            produced[str(p.relative_to(target.parent))] = p
    heads, rows = {}, {}
    for rel, p in produced.items():
        if p.suffix in TEXT_SUFFIX and p.stat().st_size < 60_000_000:
            try:
                text = p.read_text(encoding="utf-8", errors="replace")
            except Exception:  # noqa: BLE001
                continue
            if p.suffix != ".csv":
                heads[rel] = text[:1200]
            lines = [x for x in text.splitlines() if x.strip()]
            rows[rel] = max(0, len(lines) - 1)
    # onnxruntime 的图优化告警动辄上万字，留开头足够定位问题
    for c in cells:
        c["stderr"] = c["stderr"][:1500]
    error = next((c["error"] for c in cells if c["error"]), None)
    return {"ok": error is None, "cells": cells, "files": sorted(produced), "fileHeads": heads, "fileRows": rows, "error": error}


def run_notebook(question, notebook, work, with_prelude=True, timeout=1800):
    """准备 → 执行 → 收集。任何一步抛异常都归成一条失败记录，调用方不必逐层兜底。"""
    try:
        inputs = prepare(question, notebook, work, with_prelude)
        target = work / f"{question}.ipynb"
        seconds, proc = execute(target, timeout)
        result = collect(target, inputs)
        if not result["ok"] and result["error"]["ename"] == "nbconvert":
            result["error"]["evalue"] = (proc.stderr or proc.stdout)[-800:]
        return {"seconds": seconds, **result}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "seconds": 0, "cells": [], "files": [], "fileHeads": {}, "fileRows": {}, "error": {"ename": e.__class__.__name__, "evalue": str(e)[:500], "line0": None}}

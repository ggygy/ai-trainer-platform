# 离线核对的 --run：在本机 Python 里跑本人作答的 notebook，把输出与生成的文件交给 grade-practical.ts 核对。
# 由 grade-practical.ts 调用，不单独使用：
#   python scripts/practical/run-notebook.py <题号> <notebook 路径>
# 标准输出是一个 JSON（cells / files / fileHeads / fileRows / error），与 capture-expected.py 的单题结果同构。
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import nbrun  # noqa: E402

if len(sys.argv) < 3:
    print(json.dumps({"fatal": "用法：run-notebook.py <题号> <notebook 路径>"}))
    sys.exit(2)
question, notebook = sys.argv[1], Path(sys.argv[2])
if not (nbrun.MATERIALS / question).is_dir():
    print(json.dumps({"fatal": f"找不到题号 {question} 的素材目录：{nbrun.MATERIALS / question}"}, ensure_ascii=False))
    sys.exit(2)
if not notebook.is_file():
    print(json.dumps({"fatal": f"找不到 notebook：{notebook}"}, ensure_ascii=False))
    sys.exit(2)
result = nbrun.run_notebook(question, notebook, nbrun.RUN_ROOT / question)
print(json.dumps(result, ensure_ascii=False))

# 核对逻辑的夹具

`npm run test:grade` 用这些样例过一遍判分内核（`src/lib/notebook/`、`src/lib/shortanswer/`），
断言结论符合预期。桌面应用、网页版、离线脚本 `npm run grade` 共用同一套内核，改了判分逻辑先跑它。

全部是构造出来的样例，不含任何人的真实作答。

## 代码题

| 文件 | 来源 | 预期 |
| --- | --- | --- |
| `1.1.1-ref.ipynb` | `build-notebooks.ts --out` 生成的「参考答案填好」的 1.1.1 | 22 个空全部「与参考一致」，满分 |
| `1.1.1-sample-wrong.ipynb` | `make-fixtures.ts` 在上一份的基础上：第 2 格第 7 行填错（分母写成 900）、第 3 格第 10 行留空、第 3 格第 6 行换等价写法（`bins=bmi_bins`）、第 2 格第 3 行改动了空位之外的模板代码 | 「写法不同」1、「未填」1、「等价写法」1、「模板代码被改动」3，得分 17 / 22 |
| `2.2.2-ref.ipynb` | 同上，2.2.2 | 21 个空全部「与参考一致」 |
| `2.2.2-ran-lab.html` | 在应用环境里跑完 `2.2.2-ref.ipynb`，`jupyter nbconvert --to html --template lab` 导出 | 读出的代码、输出与下面的经典模板一致 |
| `2.2.2-ran-classic.html` | 同上，`--template classic` | 同上 |

两个 HTML 里的 `<style>`、`<script>` 内容换成了占位文字，其余保持导出原样。
2.2.2 的 4 条核对项取的都是结果文件里的数，所以只导入 HTML 时是「无从判断」，要补上运行目录里的文件才会核对。

## 简答题

| 文件 | 内容 | 预期 |
| --- | --- | --- |
| `short-2.1.1-ref.txt` | 官方参考答案 2.1.1 的第（2）部分原文（`make-fixtures.ts` 从 `practicalAnswers.json` 截取） | 12 条要点全部命中，估分 2 / 2、3 / 3 |
| `short-2.1.1-paraphrase.txt` | 同样 12 点换一种说法，其中两点写得很含糊 | 没有「未覆盖」；含糊的标「可能已覆盖」，不计分 |
| `short-2.1.1-unrelated.txt` | 答非所问的一段话 | 全部「未覆盖」，估分 0 |
| `short-2.2.2-numbers-ok.txt` | 模型性能四舍五入到 3 位小数（0.826 / 0.790） | 命中（官方口径：小数点后 3 位正确） |
| `short-2.2.2-numbers-off.txt` | 同上，数字写错（0.862 / 0.709） | 「未覆盖」，并给出参考数值 |
| `short-2.2.1-table.txt` | 直接贴 sklearn 的分类报告表格 | 8 条全部命中（官方口径：小数点后第 1 位正确） |
| `short-2.2.1-table-off.txt` | 同上，类别 1 的 recall 从 0.14 写成 0.41 | 只有这一条「未覆盖」 |
| `short-3.1.3-ref.txt` | 官方参考答案 3.1.3 原文 | 分析报告 7/7、优化方向 6/6 |
| `short-3.1.3-paraphrase.txt` | 分析报告换说法，优化方向只写 3 条 | 分析报告基本都认出来，优化方向 3 条 |

## 填空题

| 文件 | 内容 | 预期 |
| --- | --- | --- |
| `fills-4.1.1.txt` | 5 行 = 5 空：照参考、换说法、把「视频」那空的答案填到「图像」那一空 | 4 空「已覆盖」；填错位置的那空「可能已覆盖」并点出缺的区分词「图像」，约 4.5 / 5 |

## 重新生成

```bash
npx tsx scripts/practical/make-fixtures.ts   # 1.1.1-sample-wrong.ipynb 与各 short-*-ref.txt
```

`1.1.1-ref.ipynb`、`2.2.2-ref.ipynb` 来自 `npx tsx scripts/practical/build-notebooks.ts --out <目录>`；
两个 HTML 需要在装好依赖的环境里实跑后再用 nbconvert 导出，一般不用重新生成。

## 顺带在本机实跑

```bash
npm run test:grade -- --run
```

多出 4 项：把 1.1.1 的两个样例交给 `scripts/practical/run-notebook.py` 真跑一遍，核对输出与结果文件。
需要应用装好的 Python 环境（或用环境变量 `ATP_PYTHON` 指定解释器），CI 里没有，所以默认不跑。

// 从参考答案里提取「识别关键词」：生成脚本用它产出初稿（入库前人工复核），界面用它做要点命中提示。
// 不依赖分词库：用一张领域词表做最长匹配，剩下的连续汉字当作未知词；虚词与过于宽泛的词不进关键词。
import { plain } from "../text";

/** 领域词表（最长匹配切词用）。只影响自动提取的初稿，匹配时用的是提取出来的关键词本身 */
const LEXICON = `
数据 数据集 数据源 数据量 数据质量 数据类型 数据格式 数据结构 数据清洗 数据标注 数据采集 数据来源 数据描述 数据划分 数据加载 数据导入 数据导出
数据存储 数据传输 数据加密 数据脱敏 数据整合 数据融合 数据预处理 数据处理 数据分析 数据可视化 数据标准 数据规范 数据校验 数据比对 数据备份 数据增强
缺失值 重复值 重复行 异常值 离群点 噪声 冗余 去重 填充 插值 异常检测 异常处理 异常预警 一致性 完整性 准确性 时效性 唯一性 合理性 有效性
标准化 归一化 规范化 量纲 格式转换 类型转换 精度 阈值 分箱 离散化 独热编码 标签编码 类别型 数值型 分类型 文本型 时间序列 日期格式 时间格式
标注规范 标注标准 标注规则 标注工具 标注人员 标注员 标注团队 标注质量 标注效率 标注格式 标注类型 标注对象 标注样本 标注指南 标注文档 人工标注 自动标注
复核 抽检 质检 质量检查 质量评估 边界框 多边形 关键点 语义分割 实例分割 目标检测 图像分类 命名实体 实体识别 关系标注 属性标注 情感分析
特征 特征工程 特征选择 特征提取 特征构造 特征缩放 目标变量 标签列 训练集 测试集 验证集 训练数据 测试数据 训练 测试 验证 模型 算法 参数 超参数 调参
过拟合 欠拟合 泛化 泛化能力 交叉验证 评估 评价指标 准确率 精确率 精确度 召回率 均方误差 绝对误差 决定系数 得分 性能 误差 损失 偏差 方差 正则化 降维
回归 分类 聚类 预测 推理 部署 上线 迭代 机器学习 深度学习 神经网络 随机森林 线性回归 逻辑回归 决策树 重采样 过采样 欠采样 样本不均衡 类别不均衡 混淆矩阵
用户界面 界面 交互 交互方式 交互设计 交互流程 语音 语音识别 语音交互 手势 触控 触摸 视觉 文字 文本 图像 视频 音频 多模态 响应 响应时间 响应速度 实时性 延迟
速度 效率 体验 用户体验 个性化 定制化 可靠性 稳定性 安全性 隐私 隐私保护 反馈 引导 提示 提醒 容错 纠错 多轮 对话 上下文 自然语言 意图 需求 满意度 信任 成本
资源 硬件 服务器 网络 带宽 缓存 并发 负载 可解释性 可解释 鲁棒性 鲁棒 场景 案例 示例 规则 文档 报告 记录 日报 周期 频率 趋势 分布 占比 比例 平均值
加载 导入 导出 上传 下载 启动 集中 人工智能 小时 耗时 认为 因为 本地 网页爬虫 爬虫 爬取 解析 网页 绘图 交互式 大规模 常用 潜在 在于 正在 能力 可视化 可能性 可访问性 机会 社会 途径 之后 以后 随后
推出 不符 特性 卡顿 收到 易用性 交互记录 个人 数智人 流畅度 诊断 准确 不精确 误判 漏判
体脂 血糖 血压 温控 调度 可再生能源 太阳能 参与度 性能优化 调试 问卷 访谈 调查 渠道 字段 负值 整数 列名 计算列 不合理 健身频率 饮食习惯
饼图 柱状图 箱线图 交互项 衍生指标 区分力 对数变换 多项式 网格搜索 随机搜索 模型复杂度 评估指标 特征重要性 影响力 历史数据 社区建设 电源管理
灵敏度 固件 个性化设置 目标市场 客户群体 竞争力 迭代计划 反馈渠道 改进点 吸引力 针对性 转化率 信任度 口碑 上市 市场机会 学习成本 操作复杂
布局 指令 能源消耗 预警 智能控制 响应准确性 个性化交互 交互流畅度 界面设计 语音控制
时间 时长 时段 实时 行为 及时 并行 内部 外部 后续 对齐 在线 卖点 业务 平台 产品 功能 模块 服务 客户 病人 患者 医生 老年人 手环 设备 传感器 摄像头 雷达 车辆 驾驶 金融 影像 医院 康复 项目 团队 人员 培训 沟通 协作 分配 计划
评价 导致 实际 深度 模糊不清 曝光不当 判断 倾向 决策 等待 期望 实例 质量 低质量 高质量 图片 清晰 锐化 亮度 色彩 色温 光照 温度 湿度 步数 心率 睡眠 运动 健康指标 风险
时间段 使用习惯 活动模式 偏好 环境 天气 路段 道路 里程 油耗 驾驶员 车主 商品 销量 销售额 库存 会员 积分 营销 促销 推荐 复购 流失 转化 客流 客流量 坪效 陈列
删除 去除 移除 剔除 补全 替换 转换 统一 校验 检查 检测 识别 发现 统计 计算 保存 存储 记录 划分 拆分 筛选 过滤 排序 分组 聚合 合并 拼接 平衡 增强 对比 比较
监控 追踪 更新 升级 调整 实现 集成 发布 维护 增加 减少 降低 避免 消除 防止 控制 管理 限制 约束 推荐 构建 制定 开发 定义 明确 执行 实施 创建 生成 读取 写入 采用 利用
`.split(/\s+/).filter(Boolean);

/** 过于宽泛的词：几乎每道题都会出现，留着会把命中比例虚高。切词时也当作分隔词 */
const STOP = new Set(`
数据 进行 使用 可以 能够 需要 应该 方法 问题 系统 用户 处理 分析 设计 实现 确保 提高 提升 优化 改进 提供 支持 相关 各种 以及 或者 包括 例如 方面 情况 内容
结果 效果 作用 功能 方式 过程 步骤 目的 原因 影响 机制 策略 方案 措施 手段 技术 同时 通过 针对 从而 进而 显著 有效 合理 全面 充分 必要 重要 关键 主要 基本
一般 相应 适当 良好 更好 更加 具有 具备 存在 出现 作为 成为 形成 达到 满足 符合 考虑 关注 重视 加强 完善 丰富 清晰 直观 简洁 友好 准确 快速 高效 稳定 安全
灵活 强大 先进 最新 多种 多个 每个 所有 其他 其余 部分 整体 局部 当前 现有 不同 相同 对应 匹配 结合 根据 依据 按照 基于 运用 应用 采取 建立 建设 搭建 设置 确定
选择 选取 挑选 评价 衡量 审核 审查 备份 规范 标准 要求 原则 阶段 环节 分为 通常 现象 明显 实际 特定 进一步 迅速 重新 深度 始终 不断 可能 常常 允许 有时 较为
过于 优化方向 解决方案 一个 这些 他们 左右 较少 每列 详细 自动 文件 正确 平均 完成 等待 较长 较低 较高 较小 尝试 导致 表明 创建 控制 环境 时间 流程 均值
最优 最有 解释 简单 起来 所选 原始 描述 审视 了解 获取 得到 保持 避免 各个 各项 每个 之一
期望效果 用户反馈实例 用户不满原因 实施步骤
模型 识别 特征 反馈 性能 界面 增加 减少 调整 服务 检查 预测 记录 交互 加载 保存 开发 增强 响应 生成 集成 降低 产品 删除
体验 标注 文档 训练 升级 硬件 能力 质量 平台 行为 结构 类型 评估 得分 参数 数量 消除 清洗 来源 名称 日期 含义 单位 路径
网络 设备 选项 场景 实例 变化 包含 设定 定义 比例 展示 计算 执行 速度 操作 显示 更新 途径 监控 输入 成本 计划 信息 探索
存储 教育 简化 客户 活动 无法 水平 后续 需求 算法 图片 图像 资源 个人
错误 复杂 组合 大小 程序 工具 区域 模式 软件 历史 实时 实施 发现 因为 收集 学习 理解 建议
how you your is to do the a an of and what
`.split(/\s+/).filter(Boolean));

/** 虚词与连接字：只用来切断汉字串，本身不进关键词 */
const GLUE = new Set("地的得了与和上下及或并而以等其该此至到从被把将由是于为之则且也都更很非就才只还再另在可能要会即因后对着过时");

/** 分句开头的引导字（「掌握……」「对现有的……」「如模糊不清的图片」）：不承载要点内容 */
const HEAD = /^(?:掌握|了解|熟悉|理解|旨在|可以|需要|应该|应当|必须|例如|比如|最常被|最常|现有|同时|通常|对|将|把|由|通过|基于|采用|利用|使用|运用|进行|如|可|并|为|是|以|所|被|的|有|在)+/;

const LEX = new Set(LEXICON);
const ALL = new Set([...LEXICON, ...STOP]);
const MAX_LEN = Math.max(...[...ALL].map((w) => w.length));

export type Term = { text: string; lex: boolean };

/** 最长匹配切词：词表词留下，宽泛词只当分隔；未命中的连续汉字串在虚词处断开。withStop = 宽泛词也留下 */
function segment(run: string, withStop = false): Term[] {
  const out: Term[] = [];
  let buf = "";
  const flush = () => {
    if (buf) out.push({ text: buf, lex: false });
    buf = "";
  };
  let i = 0;
  while (i < run.length) {
    let hit = "";
    for (let len = Math.min(MAX_LEN, run.length - i); len >= 2; len--) {
      const cand = run.slice(i, i + len);
      if (ALL.has(cand)) {
        hit = cand;
        break;
      }
    }
    if (hit) {
      flush();
      if (withStop ? ALL.has(hit) : LEX.has(hit) && !STOP.has(hit)) out.push({ text: hit, lex: !STOP.has(hit) });
      i += hit.length;
    } else {
      if (GLUE.has(run[i])) flush();
      else buf += run[i];
      i++;
    }
  }
  flush();
  return out;
}

/** 参考答案开头的小标题（「情感识别准确性不高：……」的「情感识别准确性不高」），没有则返回 null */
export function labelOf(text: string): string | null {
  const m = /^\s*(?:[（(][一二三四五六七八九十\d]+[)）]|[一二三四五六七八九十]+[、.）)]|\d+[.、）)]|[•\-·])*\s*([^，。；：:,.\n]{2,24})[：:]/.exec(plain(text));
  // 「优化方案包括：……」里的「优化方案包括」只是引语，不是要点名；带着时间括注的（「上午（6」）是被时间里的冒号截断的
  return m && !/(包括|如下|为)$/.test(m[1]) && !/[（(]\d/.test(m[1]) ? m[1].trim() : null;
}

/**
 * 参考答案里的全部候选词：小标题 + 各分句里的实义词（词表词 / 未知词 / 英文数字词），顺序同原文。
 * 未知词（lex = false）没有词表背书，由调用方决定留不留——生成脚本按它在整套参考答案里出现的题数筛。
 */
export function rawTerms(ref: string): Term[] {
  const text = plain(ref);
  const terms: Term[] = [];
  const label = labelOf(text);
  if (label && !STOP.has(label)) terms.push({ text: label, lex: true });
  for (const clause of text.split(/[，。；、：:,;!！?？（）()\n「」“”"'·]/)) {
    const body = clause.replace(HEAD, "");
    // 英文 / 数字词（pandas、CSV、F1-score）；纯数字（80、20）不算关键词
    for (const m of body.matchAll(/[A-Za-z][A-Za-z0-9_./+#-]*|\d+(?:\.\d+)?%?/g)) if (/[A-Za-z]/.test(m[0]) && m[0].length >= 2 && !STOP.has(m[0])) terms.push({ text: m[0], lex: true });
    for (const run of body.matchAll(/[\u4e00-\u9fa5]+/g)) {
      for (const tok of segment(run[0])) if (tok.text.length >= 2 && tok.text.length <= 6) terms.push(tok);
    }
  }
  return terms;
}

/** 未知词在几篇文本里出现过。生成脚本用它筛掉只出现一次的切词碎片（没有词表背书的词多半是碰巧连在一起） */
export function unknownCounts(texts: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const t of texts) {
    const seen = new Set(rawTerms(t).filter((term) => !term.lex).map((term) => term.text));
    for (const term of seen) counts.set(term, (counts.get(term) ?? 0) + 1);
  }
  return counts;
}

/**
 * 一段文字里的全部词（宽泛词、未知词都要，不处理小标题和引导字），去重、保持出现顺序。
 * 填空题用它找「这一空独有的区分词」：「图像数据标注」与「视频数据标注」两句只差一个词，靠词表关键词分不开。
 */
export function allTerms(text: string): string[] {
  const out = new Set<string>();
  for (const part of plain(text).split(/[，。；、：:,;!！?？（）()\n「」“”"'·]/)) {
    for (const m of part.matchAll(/[A-Za-z][A-Za-z0-9_./+#-]*|\d+(?:\.\d+)?/g)) out.add(m[0]);
    for (const run of part.matchAll(/[\u4e00-\u9fa5]+/g)) for (const tok of segment(run[0], true)) if (tok.text.length >= 2) out.add(tok.text);
  }
  return [...out];
}

/** 提取识别关键词：去重后最多 max 个。keep 用来过滤没有词表背书的未知词（默认都留） */
export function keyTerms(ref: string, max = 8, keep: (term: string) => boolean = () => true): string[] {
  const keys = new Set<string>();
  for (const t of rawTerms(ref)) if (t.lex || keep(t.text)) keys.add(t.text);
  return [...keys].slice(0, max);
}

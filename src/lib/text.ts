// 文本归一化（理论题题干反查、简答要点对照、填空对照共用）。

/** NFKC 统一全半角 → 去空白 → 去中英文标点 */
export function norm(s: string): string {
  return s.normalize("NFKC").replace(/\s+/g, "").replace(/[，。；：？！（）【】「」《》、,.;:?!()[\]<>"']/g, "");
}

/** NFKC 统一全半角 + 弯引号转直引号，其余原样（切句、提取关键词前的整理） */
export function plain(s: string): string {
  return s.normalize("NFKC").replace(/[\u2018\u2019\u201b]/g, "'").replace(/[\u201c\u201d]/g, '"');
}

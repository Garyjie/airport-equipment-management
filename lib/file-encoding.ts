/**
 * 智能 CSV 文件解码：选中文本数量最多的编码结果
 * 避免 includes 启发式检查失败时 content 留在乱码状态
 */

/** 统计字符串中合法 CJK 汉字的数量 */
function countChinese(text: string): number {
  const matches = text.match(/[\u4e00-\u9fff]/g)
  return matches ? matches.length : 0
}

/** 所有 CSV header 中常见的中文关键词，用于启发式打分 */
const HEADER_KEYWORDS = [
  '设备名称', '设备类型', '序列号', '状态',
  '站点名称', '站点代码', '站点类型',
  '用户名', '密码', '姓名', '角色',
  '柜台', '操作时间', '描述', '备注',
]

/**
 * 从 ArrayBuffer 解码出最佳中文字符串
 * 优先选中文数量多的结果，如果数量接近再看是否包含已知 CSV header 关键词
 */
export function decodeFileContent(arrayBuffer: ArrayBuffer): string {
  const encodings = ['UTF-8', 'GBK', 'GB2312']
  let bestContent = ''
  let bestScore = -1

  for (const encoding of encodings) {
    try {
      const content = new TextDecoder(encoding).decode(arrayBuffer)
      let score = countChinese(content)

      // 如果中文数量较多，额外加分（命中 header 关键词）
      if (score > 0) {
        const bonus = HEADER_KEYWORDS.filter(kw => content.includes(kw)).length * 5
        score += bonus
      }

      if (score > bestScore) {
        bestScore = score
        bestContent = content
      }
    } catch {
      continue
    }
  }

  return bestContent
}

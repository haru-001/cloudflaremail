/** 邮箱标签的规则和工具（和后端 src/api/labels.js 保持一致） */

export const MAX_TAG_LENGTH = 12
export const MAX_TAGS_PER_MAILBOX = 8
export const MAX_NOTE_LENGTH = 200

/** 和后端一致：去空白和 #、英文转大写、只留字母数字中文和 - _ . */
export function normalizeTag(value: string) {
  return value
    .trim()
    .replace(/^#+/, "")
    .toUpperCase()
    .replace(/[^0-9A-Z\u4e00-\u9fff._-]/g, "")
    .slice(0, MAX_TAG_LENGTH)
}

/** 一段输入里可能有多个标签："gpt, twtr x" → ["GPT","TWTR","X"] */
export function splitTags(value: string) {
  const out: string[] = []
  for (const piece of value.split(/[\s,，;；、]+/)) {
    const tag = normalizeTag(piece)
    if (tag && !out.includes(tag)) out.push(tag)
  }
  return out
}

/** 同一个标签永远是同一个颜色 */
export function tagHue(tag: string) {
  let hash = 0
  for (let i = 0; i < tag.length; i += 1)
    hash = (hash * 31 + tag.charCodeAt(i)) >>> 0
  // 避开和「危险 / 警告」太像的红黄区间，挑 12 个间隔明显的色相
  const hues = [200, 230, 255, 280, 305, 330, 150, 170, 185, 120, 95, 60]
  return hues[hash % hues.length]
}

/** 首页搜索「在哪些邮箱里」跳到我的邮箱页时，带过去的关键字 */
export const MAIL_SEARCH_HANDOFF_KEY = "cfm:mailbox-mail-q"

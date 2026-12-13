/**
 * 邮件展示相关的纯函数工具：时间格式化、身份头像、HTML 预览安全包装
 */

/**
 * D1 的 CURRENT_TIMESTAMP 存的是 UTC 且不带时区（"2026-12-12 09:30:00"），
 * 直接 slice 会把 UTC 时间当本地时间显示。这里统一按 UTC 解析。
 */
export function parseServerDate(value?: string | null): Date | null {
  if (!value) return null
  const raw = value.trim()
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(raw)
  const iso = raw.includes("T") ? raw : raw.replace(" ", "T")
  const date = new Date(hasZone ? iso : `${iso}Z`)
  return Number.isNaN(date.getTime()) ? null : date
}

function pad(n: number) {
  return String(n).padStart(2, "0")
}

/** 列表用的短时间：今天显示 HH:mm，昨天显示「昨天」，今年显示 M月D日，更早显示 YYYY/M/D */
export function formatListTime(value?: string | null) {
  const date = parseServerDate(value)
  if (!date) return ""
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const t = date.getTime()
  if (t >= startOfToday) return `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (t >= startOfToday - 86_400_000) return "昨天"
  if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日`
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
}

/** 详情用的完整时间 + 相对时间 */
export function formatDetailTime(value?: string | null) {
  const date = parseServerDate(value)
  if (!date) return ""
  const full = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
  const diff = Math.round((Date.now() - date.getTime()) / 1000)
  let relative = ""
  if (diff < 60) relative = "刚刚"
  else if (diff < 3600) relative = `${Math.floor(diff / 60)} 分钟前`
  else if (diff < 86_400) relative = `${Math.floor(diff / 3600)} 小时前`
  return relative ? `${full} · ${relative}` : full
}

/** 从 "Name <a@b.com>" 中取出显示名与地址 */
export function splitIdentity(identity?: string | null) {
  const raw = (identity ?? "").trim()
  const match = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/)
  if (match) {
    return { name: match[1].trim() || match[2].trim(), address: match[2].trim() }
  }
  return { name: raw.split("@")[0] || raw, address: raw }
}

/** 头像文字：取显示名/地址前缀的前两个字符 */
export function identityInitials(identity?: string | null) {
  const { name } = splitIdentity(identity)
  const cleaned = Array.from(name.replace(/[\s._+-]+/g, "")).slice(0, 2).join("")
  return cleaned ? cleaned.toUpperCase() : "@"
}

const AVATAR_HUES = [221, 262, 199, 160, 32, 340, 280, 12, 190, 140]

/** 按发件域名稳定地分配一种颜色，同一来源颜色一致，便于在列表中一眼区分 */
export function identityHue(identity?: string | null) {
  const { address } = splitIdentity(identity)
  const key = (address.split("@")[1] || address).toLowerCase()
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  return AVATAR_HUES[hash % AVATAR_HUES.length]
}

/**
 * 包装邮件 HTML 用于 iframe srcDoc：
 * - 配合 iframe 的 sandbox（不含 allow-scripts / allow-same-origin），邮件里的脚本不会执行，也拿不到本站的 Cookie 与接口权限
 * - 所有链接默认新窗口打开，不会把控制台页面替换掉
 * - 给裸 HTML 一个干净的默认排版
 */
export function buildEmailSrcDoc(html: string) {
  const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank"><meta name="referrer" content="no-referrer"><style>html,body{margin:0;padding:0;background:#fff;color:#0f172a;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;word-break:break-word}body{padding:20px}img{max-width:100%;height:auto}table{max-width:100%}a{color:#2563eb}pre{white-space:pre-wrap}</style>`
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}${head}`)
  }
  return `<!doctype html><html><head>${head}</head><body>${html}</body></html>`
}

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
/** 统计邮件里的远程资源：远程图片、追踪像素（1×1 / 隐藏图片）、外链样式 */
export function analyzeRemoteContent(html: string) {
  const imgs = html.match(/<img\b[^>]*>/gi) ?? []
  let remoteImages = 0
  let trackers = 0
  for (const tag of imgs) {
    if (!/\bsrc\s*=\s*["']?\s*(https?:)?\/\//i.test(tag)) continue
    remoteImages += 1
    if (isTrackingPixel(tag)) trackers += 1
  }
  const cssUrls = (html.match(/url\(\s*["']?\s*(https?:)?\/\//gi) ?? []).length
  const links = (html.match(/<link\b[^>]*href\s*=\s*["']?\s*(https?:)?\/\//gi) ?? []).length
  return { remoteImages, trackers, total: remoteImages + cssUrls + links }
}

function isTrackingPixel(tag: string) {
  const size = (name: string) => {
    const attr = tag.match(new RegExp(`\\b${name}\\s*=\\s*["']?(\\d+)`, "i"))
    const style = tag.match(new RegExp(`${name}\\s*:\\s*(\\d+)px`, "i"))
    return Number(attr?.[1] ?? style?.[1] ?? NaN)
  }
  const w = size("width")
  const h = size("height")
  return (w <= 2 && h <= 2) || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(tag) || /\/(open|track|pixel|beacon)[^"'\s>]*\.(gif|png)/i.test(tag)
}

/**
 * 生成邮件 iframe 的 srcdoc。
 * blockRemote=true 时用 CSP 禁止加载任何远程资源（图片、CSS 背景、字体、外链样式），防止打开邮件即被追踪；
 * 无论是否拦截，1×1 追踪像素都会被直接移除。
 */
export function buildEmailSrcDoc(html: string, options: { blockRemote?: boolean } = {}) {
  html = html.replace(/<img\b[^>]*>/gi, (tag) =>
    /\bsrc\s*=\s*["']?\s*(https?:)?\/\//i.test(tag) && isTrackingPixel(tag) ? "" : tag,
  )
  const csp = options.blockRemote
    ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: cid:; style-src 'unsafe-inline'; font-src data:">`
    : `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data: cid:; style-src 'unsafe-inline' https:; font-src https: data:">`
  const head = `${csp}<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank"><meta name="referrer" content="no-referrer"><style>html,body{margin:0;padding:0;background:#fff;color:#0f172a;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;word-break:break-word}body{padding:20px}img{max-width:100%;height:auto}table{max-width:100%}a{color:#2563eb}pre{white-space:pre-wrap}</style>`
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}${head}`)
  }
  return `<!doctype html><html><head>${head}</head><body>${html}</body></html>`
}

const CODE_KEYWORDS =
  "(?:验证码|校验码|驗證碼|动态码|動態碼|确认码|確認碼|激活码|安全码|登录码|登入碼|口令|一次性密码|verification code|security code|login code|sign[- ]?in code|one[- ]?time (?:code|password|passcode)|otp|passcode|pin|code)"
const CODE_SEP = "\\s*(?:is|是|为|為|:|：)?[\\s:：#=\"'“”「」【】\\[\\]()（）]{0,8}"
const CODE_TOKEN = "([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){3,11})"

function isPlausibleCode(token: string, directlyAfterColon: boolean) {
  const clean = token.replace(/-/g, "")
  if (clean.length < 4 || clean.length > 10) return false
  const hasDigit = /\d/.test(clean)
  const isNumeric = /^\d+$/.test(clean)
  if (isNumeric && clean.length === 4 && /^(19|20)\d{2}$/.test(clean) && !directlyAfterColon) return false
  if (isNumeric) return true
  if (hasDigit) {
    // 字母数字混合：必须紧跟「是 / 为 / is / 冒号」且为大写，避免把「Use code SAVE20」这类优惠码当成验证码
    return directlyAfterColon && clean === clean.toUpperCase()
  }
  // 纯字母验证码（如 KDJFHE）只接受紧跟在冒号后、全大写的
  return directlyAfterColon && /^[A-Z]{4,8}$/.test(clean)
}

/**
 * 前端兜底的验证码提取：后端只识别纯数字验证码，这里补上「关键字 + 字母数字混合」的情况，
 * 例如「Steam 令牌验证码为 9KX2P」「Your code: AB12-CD34」。后端已识别的值优先。
 */
export function extractCodeFromText(...parts: Array<string | undefined | null>) {
  const text = parts
    .filter(Boolean)
    .join(" \n ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, " ")
    .slice(0, 6000)
  if (!text.trim()) return ""
  const forward = new RegExp(`(?<![A-Za-z])${CODE_KEYWORDS}(?![A-Za-z])(${CODE_SEP})${CODE_TOKEN}`, "gi")
  for (const match of text.matchAll(forward)) {
    const sep = match[1] ?? ""
    const token = match[2] ?? ""
    if (isPlausibleCode(token, /[:：是为為]|\bis\b/i.test(sep))) return token
  }
  // 「123456 是你的验证码」「482913 is your code」
  const backward = new RegExp(`(?<![A-Za-z0-9])(\\d{4,8})(?![A-Za-z0-9])[\\s,，]{0,3}(?:是|为|is|為)?[^\\n]{0,12}?${CODE_KEYWORDS}`, "i")
  const m = text.match(backward)
  if (m && isPlausibleCode(m[1], false)) return m[1]
  return ""
}

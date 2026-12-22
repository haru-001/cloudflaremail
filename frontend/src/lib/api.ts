import type { MailMessage, MailboxRecord, UserRecord } from "@/lib/mock-mail"
import { htmlToText, isStoredCodePlausible } from "@/lib/code-extractor"
import { extractCodeFromText } from "@/lib/mail-format"

// 模拟数据按需动态加载，生产包不会在首屏加载它
const loadMock = () => import("@/lib/mock-mail")
const fetchMockDomains = async () => (await loadMock()).fetchDomains()
const fetchMockInbox = async (mailbox: string) => (await loadMock()).fetchInbox(mailbox)
const fetchMockMailboxes = async () => (await loadMock()).fetchMailboxes()
const fetchMockQuota = async () => (await loadMock()).fetchQuota()
const fetchMockSent = async (mailbox: string) => (await loadMock()).fetchSent(mailbox)
const fetchMockUsers = async () => (await loadMock()).fetchUsers()

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = "ApiError"
    this.status = status
  }
}

export type ApiSession = {
  authenticated: boolean
  role?: "admin" | "user" | "mailbox" | "guest"
  username?: string
  strictAdmin?: boolean
  can_send?: number
  mailbox_limit?: number
  expired_grace_hours?: number
}

type ApiMailbox = {
  id: number | string
  address: string
  created_at?: string
  createdAt?: string
  is_favorite?: number | boolean
  isFavorite?: boolean
  is_pinned?: number | boolean
  isPinned?: boolean
  can_login?: number | boolean
  canLogin?: boolean
  forward_to?: string | null
  forwardTo?: string | null
  category?: "personal" | "team" | "campaign"
  expires_at?: string | null
  tags?: string | null
  note?: string | null
  hit_count?: number
  hit_subject?: string | null
  hit_latest?: string | null
}

type ApiEmailListItem = {
  id: number
  sender: string
  to_addrs?: string
  recipients?: string
  subject: string
  preview?: string
  received_at?: string
  created_at?: string
  verification_code?: string
  is_read?: number
  content?: string
  html_content?: string
  text_content?: string
  status?: "delivered" | "queued" | "canceled"
  download?: string
  mailbox?: string
}

type ApiUser = {
  id: number
  username: string
  role: "admin" | "user"
  mailbox_limit?: number
  mailbox_count?: number
  can_send?: number | boolean
  created_at?: string
}

type MailboxesQuery = {
  page?: number
  size?: number
  q?: string
  domain?: string
  favorite?: boolean
  forward?: boolean
  /** 有效期筛选：expired 已过期（宽限期内）· expiring 24 小时内到期 · permanent 永久 */
  expiry?: "expired" | "expiring" | "permanent"
  /** 按标签筛选；"__none__" = 没有标签 */
  tag?: string
  /** 按邮件内容找邮箱：关键字 */
  mailQ?: string
  mailField?: MailSearchField
}

export type MailSearchField = "all" | "subject" | "sender" | "content" | "code"

type UsersQuery = {
  page?: number
  size?: number
  sort?: "asc" | "desc"
}

type MailboxesResponse = ApiMailbox[] | { list?: ApiMailbox[]; total?: number }
type UsersResponse = ApiUser[] | { list?: ApiUser[]; total?: number }

/**
 * 管理员「总览」：打开后邮箱列表、全部收件、搜索、未读统计、一键已读、清理都带上 scope=all（全站范围）；
 * 关闭（默认）时管理员和普通用户一样只看自己名下的邮箱和邮件。由 app-state 设置。
 */
let overviewScope = false
export function setOverviewScope(value: boolean) {
  overviewScope = value
}
function scoped(path: string) {
  if (!overviewScope) return path
  return `${path}${path.includes("?") ? "&" : "?"}scope=all`
}

function withCacheHeaders(init?: RequestInit): RequestInit {
  return {
    credentials: "include",
    ...init,
    headers: {
      "Cache-Control": "no-cache",
      ...(init?.headers ?? {}),
    },
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, withCacheHeaders(init))
  if (!response.ok) {
    const text = await response.text()
    let message = text || `Request failed: ${response.status}`

    try {
      const data = JSON.parse(text) as { error?: string; message?: string }
      message = data.error || data.message || message
    } catch {
      // keep raw text
    }

    // 会话过期：除登录/会话探测外，任何接口返回 401 都直接回到登录页
    if (
      response.status === 401 &&
      path !== "/api/session" &&
      path !== "/api/login" &&
      typeof window !== "undefined" &&
      window.location.pathname !== "/login"
    ) {
      window.location.assign("/login")
    }

    throw new ApiError(message, response.status)
  }

  return response.json() as Promise<T>
}

export function getErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) {
    return error.message
  }

  return fallback
}

/** ",GPT,TWTR," → ["GPT", "TWTR"] */
function parseTags(value?: string | null) {
  return String(value || "")
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean)
}

function mapMailbox(item: ApiMailbox): MailboxRecord {
  const address = item.address
  return {
    id: String(item.id),
    address,
    createdAt: item.created_at ?? item.createdAt ?? "",
    isFavorite: Boolean(item.is_favorite ?? item.isFavorite),
    isPinned: Boolean(item.is_pinned ?? item.isPinned),
    canLogin: Boolean(item.can_login ?? item.canLogin),
    forwardTo: item.forward_to ?? item.forwardTo ?? null,
    expiresAt: item.expires_at ?? null,
    tags: parseTags(item.tags),
    note: item.note ?? null,
    hitCount: item.hit_count,
    hitSubject: item.hit_subject ?? null,
    hitLatest: item.hit_latest ?? null,
    category:
      item.category ??
      (address.includes("icloud")
        ? "personal"
        : address.includes("relay")
          ? "campaign"
          : "team"),
  }
}

function mapEmail(item: ApiEmailListItem, mailbox: string, mode: "inbox" | "sent"): MailMessage {
  return {
    id: item.id,
    sender: mode === "sent" ? mailbox : item.sender,
    recipients: mode === "sent" ? item.recipients ?? item.to_addrs ?? "" : item.to_addrs,
    subject: item.subject,
    preview: item.preview ?? "",
    receivedAt: item.received_at ?? item.created_at ?? "",
    content: item.content ?? item.text_content ?? item.html_content ?? item.preview ?? "",
    htmlContent: item.html_content ?? undefined,
    verificationCode: mode === "inbox" ? resolveVerificationCode(item) : undefined,
    status: item.status === "delivered" || item.status === "queued" ? item.status : undefined,
    downloadUrl: item.download || undefined,
    isRead: mode === "sent" ? true : Boolean(item.is_read),
    mailbox: item.mailbox ?? mailbox,
  }
}

/**
 * 验证码识别：
 * - 有完整正文（详情）时以本地识别为准：先用纯文本，纯文本里没有再用 HTML（很多邮件纯文本只有「在浏览器中查看」）；
 *   旧规则写进库的误判（年份、邮编等）会被纠正。
 * - 只有摘要（列表）时优先用库里的值：它是收信时按完整正文识别的；摘要只有前 120 个字，
 *   在被截断的摘要上重新识别可能得到半截验证码（例如把 123456 截成 1234）。
 *   库里没有值时，只在摘要完整（没被截断）的情况下才用本地识别补一次。
 */
function resolveVerificationCode(item: ApiEmailListItem) {
  const plain = item.content ?? item.text_content ?? ""
  const htmlText = item.html_content ? htmlToText(item.html_content) : ""
  if (plain || htmlText) {
    const fromPlain = plain ? extractCodeFromText(item.subject, plain) : ""
    const local = fromPlain || (htmlText ? extractCodeFromText(item.subject, htmlText) : "")
    return local || undefined
  }
  if (isStoredCodePlausible(item.verification_code)) return item.verification_code ?? undefined
  const preview = item.preview ?? ""
  const previewComplete = preview.length < 120
  return extractCodeFromText(item.subject, previewComplete ? preview : "") || undefined
}

function mapUser(item: ApiUser): UserRecord {
  return {
    id: item.id,
    username: item.username,
    role: item.role,
    mailboxCount: item.mailbox_count ?? 0,
    mailboxLimit: item.mailbox_limit ?? 10,
    canSend: Boolean(item.can_send),
    createdAt: item.created_at ?? "",
  }
}

function normalizeMailboxResponse(response: MailboxesResponse) {
  if (Array.isArray(response)) {
    return {
      list: response,
      total: response.length,
    }
  }

  return {
    list: Array.isArray(response.list) ? response.list : [],
    total: typeof response.total === "number" ? response.total : 0,
  }
}

function normalizeUsersResponse(response: UsersResponse) {
  if (Array.isArray(response)) {
    return {
      list: response,
      total: response.length,
    }
  }

  return {
    list: Array.isArray(response.list) ? response.list : [],
    total: typeof response.total === "number" ? response.total : 0,
  }
}

export async function fetchSession() {
  try {
    return await requestJson<ApiSession>("/api/session")
  } catch {
    return null
  }
}

export async function login(username: string, password: string) {
  return requestJson<ApiSession>("/api/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ username, password }),
  })
}

export async function logoutRequest() {
  try {
    await requestJson<{ success: boolean }>("/api/logout", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    })
  } catch {
    // noop
  }
}

export async function fetchDomains() {
  try {
    return await requestJson<string[]>("/api/domains")
  } catch (error) {
    // 模拟数据仅用于本地开发；生产环境把真实错误交给 React Query，避免把假邮件当成真实数据展示
    if (!import.meta.env.DEV) throw error
    return fetchMockDomains()
  }
}

export async function fetchQuota() {
  try {
    return await requestJson<{ limit: number; used: number; remaining: number }>("/api/user/quota")
  } catch (error) {
    // 模拟数据仅用于本地开发；生产环境把真实错误交给 React Query，避免把假邮件当成真实数据展示
    if (!import.meta.env.DEV) throw error
    return fetchMockQuota()
  }
}

export async function fetchMailboxes() {
  try {
    const data = await requestJson<MailboxesResponse>(scoped("/api/mailboxes?limit=1000&offset=0"))
    return normalizeMailboxResponse(data).list.map(mapMailbox)
  } catch (error) {
    // 模拟数据仅用于本地开发；生产环境把真实错误交给 React Query，避免把假邮件当成真实数据展示
    if (!import.meta.env.DEV) throw error
    return fetchMockMailboxes()
  }
}

export async function fetchMailboxesPage(query: MailboxesQuery = {}) {
  const params = new URLSearchParams()
  if (query.page) {
    params.set("page", String(query.page))
  }
  if (query.size) {
    params.set("size", String(query.size))
  }
  if (query.q) {
    params.set("q", query.q)
  }
  if (query.domain) {
    params.set("domain", query.domain)
  }
  if (typeof query.favorite === "boolean") {
    params.set("favorite", String(query.favorite))
  }
  if (typeof query.forward === "boolean") {
    params.set("forward", String(query.forward))
  }
  if (query.expiry) {
    params.set("expiry", query.expiry)
  }
  if (query.tag) {
    params.set("tag", query.tag)
  }
  if (query.mailQ) {
    params.set("mail_q", query.mailQ)
    if (query.mailField && query.mailField !== "all") params.set("mail_field", query.mailField)
  }

  const path = `/api/mailboxes${params.size ? `?${params.toString()}` : ""}`

  try {
    const data = normalizeMailboxResponse(await requestJson<MailboxesResponse>(scoped(path)))
    const currentPage = query.page ?? 1
    const pageSize = query.size ?? (data.list.length || 1)
    return {
      list: data.list.map(mapMailbox),
      hitTotal: (data as { hit_total?: number }).hit_total,
      total: data.total || data.list.length,
      page: currentPage,
      size: pageSize,
      hasMore: currentPage * pageSize < (data.total || data.list.length),
    }
  } catch (error) {
    // 模拟数据仅用于本地开发；生产环境把真实错误交给 React Query，避免把假邮件当成真实数据展示
    if (!import.meta.env.DEV) throw error
    const all = await fetchMockMailboxes()
    const keyword = query.q?.trim().toLowerCase() ?? ""
    const filtered = keyword
      ? all.filter((mailbox) => mailbox.address.toLowerCase().includes(keyword))
      : all
    const pageSize = query.size ?? 12
    const currentPage = query.page ?? 1
    const start = (currentPage - 1) * pageSize
    return {
      list: filtered.slice(start, start + pageSize),
      total: filtered.length,
      page: currentPage,
      size: pageSize,
      hasMore: start + pageSize < filtered.length,
    }
  }
}

type CreatedMailboxResponse = { email: string; expires: number | null; expires_at?: string | null }

/** expiresIn：有效期秒数，0 = 永久 */
export async function generateMailbox(length: number, domainIndex: number, expiresIn = 0) {
  const params = new URLSearchParams({ length: String(length), domainIndex: String(domainIndex) })
  if (expiresIn > 0) params.set("expiresIn", String(expiresIn))
  return requestJson<CreatedMailboxResponse>(`/api/generate?${params.toString()}`)
}

export async function createMailbox(local: string, domainIndex: number, expiresIn = 0) {
  return requestJson<CreatedMailboxResponse>("/api/create", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      local,
      domainIndex,
      ...(expiresIn > 0 ? { expiresIn } : {}),
    }),
  })
}

export async function saveMailboxForward(mailboxId: string, forwardTo: string | null) {
  return requestJson<{ success: boolean }>("/api/mailbox/forward", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      mailbox_id: Number(mailboxId),
      forward_to: forwardTo,
    }),
  })
}

export async function toggleMailboxFavorite(mailboxId: string, isFavorite: boolean) {
  return requestJson<{ success: boolean }>("/api/mailbox/favorite", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      mailbox_id: Number(mailboxId),
      is_favorite: isFavorite,
    }),
  })
}

export async function fetchInbox(mailbox: string) {
  try {
    const list = await requestJson<ApiEmailListItem[]>(
      `/api/emails?mailbox=${encodeURIComponent(mailbox)}&limit=50`,
    )
    return list.map((item) => mapEmail(item, mailbox, "inbox"))
  } catch (error) {
    // 模拟数据仅用于本地开发；生产环境把真实错误交给 React Query，避免把假邮件当成真实数据展示
    if (!import.meta.env.DEV) throw error
    return fetchMockInbox(mailbox)
  }
}

/** 全部收件：当前账号名下所有邮箱的最新邮件，每封带收件邮箱地址 */
export async function fetchRecentInbox(fallbackMailboxes: string[] = [], limit = 60) {
  try {
    const list = await requestJson<ApiEmailListItem[]>(scoped(`/api/emails/recent?limit=${limit}`))
    return list.map((item) => mapEmail(item, item.mailbox ?? "", "inbox"))
  } catch (error) {
    if (!import.meta.env.DEV) throw error
    const groups = await Promise.all(
      fallbackMailboxes.slice(0, 4).map(async (mailbox, index) =>
        (await fetchMockInbox(mailbox)).map((message) => ({
          ...message,
          id: message.id + index * 10000,
          mailbox,
        })),
      ),
    )
    return groups
      .flat()
      .sort((a, b) => String(b.receivedAt).localeCompare(String(a.receivedAt)))
  }
}

export async function fetchInboxDetail(id: number, mailbox: string): Promise<MailMessage | null> {
  try {
    const item = await requestJson<ApiEmailListItem>(`/api/email/${id}`)
    return mapEmail(item, mailbox, "inbox")
  } catch (error) {
    // 模拟数据仅用于本地开发；生产环境把真实错误交给 React Query，避免把假邮件当成真实数据展示
    if (!import.meta.env.DEV) throw error
    const items = await fetchMockInbox(mailbox)
    return items.find((entry) => entry.id === id) ?? null
  }
}

export async function fetchSent(mailbox: string) {
  try {
    const list = await requestJson<ApiEmailListItem[]>(
      `/api/sent?from=${encodeURIComponent(mailbox)}&limit=50`,
    )
    return list.map((item) => mapEmail(item, mailbox, "sent"))
  } catch (error) {
    // 模拟数据仅用于本地开发；生产环境把真实错误交给 React Query，避免把假邮件当成真实数据展示
    if (!import.meta.env.DEV) throw error
    return fetchMockSent(mailbox)
  }
}

export async function fetchSentDetail(id: number, mailbox: string): Promise<MailMessage | null> {
  try {
    const item = await requestJson<ApiEmailListItem>(`/api/sent/${id}`)
    return mapEmail(item, mailbox, "sent")
  } catch (error) {
    // 模拟数据仅用于本地开发；生产环境把真实错误交给 React Query，避免把假邮件当成真实数据展示
    if (!import.meta.env.DEV) throw error
    const items = await fetchMockSent(mailbox)
    return items.find((entry) => entry.id === id) ?? null
  }
}

export async function sendEmail(payload: {
  from: string
  to: string
  subject: string
  text: string
  html?: string
}) {
  return requestJson<{ success: boolean; id?: string }>("/api/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  })
}

export async function seedSampleEmails(mailbox: string) {
  return requestJson<{
    success: boolean
    mailbox: string
    inboxCreated: number
    sentCreated: number
  }>("/api/emails/seed-samples", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ mailbox }),
  })
}

export async function deleteInboxEmail(id: number) {
  try {
    return await requestJson<{ success: boolean; deleted?: boolean }>(`/api/email/${id}`, {
      method: "DELETE",
    })
  } catch {
    return { success: true, deleted: true }
  }
}

export async function clearInboxEmails(mailbox: string) {
  try {
    return await requestJson<{ success: boolean; deletedCount?: number }>(
      `/api/emails?mailbox=${encodeURIComponent(mailbox)}`,
      {
        method: "DELETE",
      },
    )
  } catch {
    return { success: true, deletedCount: 0 }
  }
}

export async function deleteSentEmail(id: number) {
  try {
    return await requestJson<{ success: boolean }>(`/api/sent/${id}`, {
      method: "DELETE",
    })
  } catch {
    return { success: true }
  }
}

export type EmailHeader = { name: string; value: string }
export type UnsubscribeInfo = { oneClick: boolean; url: string; mailto: string } | null

/** 原始邮件头（后端只读取 .eml 的前 64KB），附带解析好的退订方式 */
export async function fetchEmailHeaders(id: number) {
  return requestJson<{ headers: EmailHeader[]; raw?: string; unsubscribe?: UnsubscribeInfo }>(`/api/email/${id}/headers`)
}

/** 一键退订：服务端按 RFC 8058 代为请求；不支持一键时返回退订链接或 mailto */
export async function unsubscribeEmail(id: number) {
  return requestJson<{ method: "one-click" | "url" | "mailto" | "none"; ok?: boolean; url?: string; mailto?: string }>(
    `/api/email/${id}/unsubscribe`,
    { method: "POST" },
  )
}

/** 跨邮箱搜索（主题 / 发件人 / 摘要 / 正文 / 验证码 / 收件地址） */
export async function searchInbox(q: string, limit = 100, field: MailSearchField = "all") {
  const params = new URLSearchParams({ q, limit: String(limit) })
  if (field !== "all") params.set("field", field)
  const items = await requestJson<ApiEmailListItem[]>(scoped(`/api/emails/search?${params.toString()}`))
  return (items ?? []).map((item) => mapEmail(item, item.mailbox ?? "", "inbox"))
}

/** 名下每个邮箱的未读数（只含有未读的邮箱） */
export async function fetchUnreadCounts() {
  const rows = await requestJson<Array<{ mailbox: string; unread: number }>>(scoped("/api/emails/unread-counts"))
  return new Map((rows ?? []).map((row) => [String(row.mailbox).toLowerCase(), Number(row.unread) || 0]))
}

/** 一键已读：mailbox 为空时处理名下全部邮箱 */
export async function markAllRead(mailbox?: string) {
  return requestJson<{ success: boolean; updated: number }>(scoped("/api/emails/mark-read"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(mailbox ? { mailbox } : {}),
  })
}

export type MailboxShare = { url: string; token: string; mailbox: string; expires_at: string }

/** 生成邮箱只读分享链接，expiresIn 为秒数（10 分钟 ~ 7 天） */
export async function createMailboxShare(address: string, expiresIn: number) {
  return requestJson<MailboxShare>("/api/mailboxes/share", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ address, expiresIn }),
  })
}

/** 分享页：公开接口，不带登录态，不触发 401 跳转 */
async function requestShareJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { credentials: "omit", headers: { "Cache-Control": "no-cache" } })
  if (!response.ok) {
    let message = "分享链接无效或已过期"
    try {
      const data = (await response.json()) as { error?: string }
      message = data.error || message
    } catch {
      // keep default
    }
    throw new ApiError(message, response.status)
  }
  return response.json() as Promise<T>
}

export async function fetchShare(token: string) {
  const data = await requestShareJson<{ mailbox: string; expires_at: string; emails: ApiEmailListItem[] }>(
    `/api/share/${encodeURIComponent(token)}`,
  )
  return {
    mailbox: data.mailbox,
    expiresAt: data.expires_at,
    emails: (data.emails ?? []).map((item) => ({ ...mapEmail(item, data.mailbox, "inbox"), isRead: true })),
  }
}

export async function fetchShareDetail(token: string, id: number, mailbox: string) {
  const item = await requestShareJson<ApiEmailListItem>(`/api/share/${encodeURIComponent(token)}/email/${id}`)
  return mapEmail(item, mailbox, "inbox")
}

export function getInboxEmailDownloadUrl(id: number) {
  return `/api/email/${id}/download`
}

export async function fetchUsers() {
  try {
    const data = await requestJson<UsersResponse>("/api/users?limit=100&offset=0")
    return normalizeUsersResponse(data).list.map(mapUser)
  } catch (error) {
    // 模拟数据仅用于本地开发；生产环境把真实错误交给 React Query，避免把假邮件当成真实数据展示
    if (!import.meta.env.DEV) throw error
    return fetchMockUsers()
  }
}

export async function fetchUsersPage(query: UsersQuery = {}) {
  const params = new URLSearchParams()
  if (query.page) {
    params.set("page", String(query.page))
  }
  if (query.size) {
    params.set("size", String(query.size))
  }
  if (query.sort) {
    params.set("sort", query.sort)
  }

  const path = `/api/users${params.size ? `?${params.toString()}` : ""}`

  try {
    const data = normalizeUsersResponse(await requestJson<UsersResponse>(path))
    const currentPage = query.page ?? 1
    const pageSize = query.size ?? (data.list.length || 1)
    return {
      list: data.list.map(mapUser),
      total: data.total || data.list.length,
      page: currentPage,
      size: pageSize,
      hasMore: currentPage * pageSize < (data.total || data.list.length),
    }
  } catch (error) {
    // 模拟数据仅用于本地开发；生产环境把真实错误交给 React Query，避免把假邮件当成真实数据展示
    if (!import.meta.env.DEV) throw error
    const all = await fetchMockUsers()
    const pageSize = query.size ?? 10
    const currentPage = query.page ?? 1
    const ordered = [...all].sort((a, b) =>
      query.sort === "asc"
        ? a.createdAt.localeCompare(b.createdAt)
        : b.createdAt.localeCompare(a.createdAt),
    )
    const start = (currentPage - 1) * pageSize
    return {
      list: ordered.slice(start, start + pageSize),
      total: ordered.length,
      page: currentPage,
      size: pageSize,
      hasMore: start + pageSize < ordered.length,
    }
  }
}

export async function fetchUserMailboxes(userId: number) {
  try {
    const data = await requestJson<ApiMailbox[]>(`/api/users/${userId}/mailboxes`)
    return data.map(mapMailbox)
  } catch (error) {
    // 模拟数据仅用于本地开发；生产环境把真实错误交给 React Query，避免把假邮件当成真实数据展示
    if (!import.meta.env.DEV) throw error
    const all = await fetchMockMailboxes()
    return all.filter((_, index) => index % 2 === userId % 2)
  }
}

export async function createUser(payload: {
  username: string
  password: string
  role: "admin" | "user"
  mailboxLimit: number
}) {
  return requestJson<ApiUser>("/api/users", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  })
}

export async function updateUser(
  id: number,
  payload: {
    role?: "admin" | "user"
    can_send?: boolean
    mailboxLimit?: number
    password?: string
  },
) {
  return requestJson<{ success: boolean }>(`/api/users/${id}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      role: payload.role,
      // 只提交传入的字段：原实现总是带上 can_send，单独修改邮箱上限时会把发件权限清零
      can_send: typeof payload.can_send === "boolean" ? (payload.can_send ? 1 : 0) : undefined,
      mailboxLimit: payload.mailboxLimit,
      password: payload.password || undefined,
    }),
  })
}

export async function deleteUser(id: number) {
  return requestJson<{ success: boolean }>(`/api/users/${id}`, {
    method: "DELETE",
  })
}

export async function assignUserMailbox(username: string, address: string) {
  return requestJson<{ success: boolean }>("/api/users/assign", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ username, address }),
  })
}

export async function unassignUserMailbox(username: string, address: string) {
  return requestJson<{ success: boolean }>("/api/users/unassign", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ username, address }),
  })
}

export async function deleteMailbox(address: string) {
  return requestJson<{ success: boolean; deleted?: boolean }>(
    `/api/mailboxes?address=${encodeURIComponent(address)}`,
    {
      method: "DELETE",
    },
  )
}

export async function toggleMailboxLogin(address: string, canLogin: boolean) {
  return requestJson<{ success: boolean; can_login?: boolean }>("/api/mailboxes/toggle-login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      address,
      can_login: canLogin ? 1 : 0,
    }),
  })
}

export async function pinMailbox(address: string) {
  return requestJson<{ success: boolean; pinned?: boolean }>(
    `/api/mailboxes/pin?address=${encodeURIComponent(address)}`,
    {
      method: "POST",
    },
  )
}

export async function resetMailboxPassword(address: string) {
  return requestJson<{ success: boolean }>(
    `/api/mailboxes/reset-password?address=${encodeURIComponent(address)}`,
    {
      method: "POST",
    },
  )
}

export async function changeMailboxPassword(address: string, newPassword: string) {
  return requestJson<{ success: boolean }>("/api/mailboxes/change-password", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      address,
      new_password: newPassword,
    }),
  })
}

export async function batchToggleMailboxLogin(addresses: string[], canLogin: boolean) {
  return requestJson<{
    success: boolean
    success_count?: number
    fail_count?: number
    total?: number
  }>("/api/mailboxes/batch-toggle-login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      addresses,
      can_login: canLogin ? 1 : 0,
    }),
  })
}

/** 续期邮箱：expiresIn 为延长的秒数，0 = 改为永久；单次最多 100 个 */
export async function renewMailboxes(addresses: string[], expiresIn: number) {
  return requestJson<{
    success: boolean
    success_count: number
    fail_count: number
    results: Array<{ address: string; success: boolean; error?: string; expires_at?: string | null }>
  }>("/api/mailboxes/renew", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ addresses, expiresIn }),
  })
}

/** 批量删除邮箱（含邮件），单次最多 100 个 */
export async function batchDeleteMailboxes(addresses: string[]) {
  return requestJson<{
    success: boolean
    success_count: number
    fail_count: number
    results: Array<{ address: string; success: boolean; error?: string }>
  }>("/api/mailboxes/batch-delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ addresses }),
  })
}

export async function batchFavoriteMailboxesByAddress(addresses: string[], isFavorite: boolean) {
  return requestJson<{ success: boolean }>("/api/mailboxes/batch-favorite-by-address", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      addresses,
      is_favorite: isFavorite ? 1 : 0,
    }),
  })
}

export async function batchForwardMailboxesByAddress(addresses: string[], forwardTo: string | null) {
  return requestJson<{ success: boolean }>("/api/mailboxes/batch-forward-by-address", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      addresses,
      forward_to: forwardTo,
    }),
  })
}

export type AccountMail = {
  id: number
  subject: string
  sender: string
  mailbox: string
  received_at: string
  /** 为什么像账号信息：「密码」「API Key / 密钥」「注册 / 开通成功」等 */
  reason: string
}

export type CleanupPreview = {
  total: number
  accountCount: number
  accountMails: AccountMail[]
  truncated?: boolean
}

export type CleanupOptions = {
  /** 清理多少天前的，0 = 不限时间 */
  days: number
  /** codes 只处理验证码邮件；all 所有邮件 */
  target: "codes" | "all"
  /** delete 删除邮件；clear 只清掉验证码标记（仅 target=codes） */
  mode?: "delete" | "clear"
  mailbox?: string
}

/** 批量清理预览：要删多少封，其中哪些像账号信息（范围：名下邮箱 + 授权域名；管理员总览时为全站） */
export async function previewCleanup(options: CleanupOptions) {
  return requestJson<CleanupPreview>(scoped("/api/emails/cleanup"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...options, preview: true }),
  })
}

/**
 * 执行批量清理：账号信息邮件默认保留，alsoDeleteIds 里的是用户确认要删的。
 * 后端每次最多处理约 3000 封，这里带着游标循环调用直到清完
 */
export async function runCleanup(options: CleanupOptions & { alsoDeleteIds?: number[] }) {
  let deleted = 0
  let cleared = 0
  let kept = 0
  let cursor = 0
  for (let round = 0; round < 100; round += 1) {
    const result = await requestJson<{ deleted: number; cleared: number; kept: number; hasMore: boolean; cursor?: number }>(
      scoped("/api/emails/cleanup"),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...options, keepAccount: true, cursor }),
      },
    )
    deleted += result.deleted || 0
    cleared += result.cleared || 0
    kept += result.kept || 0
    if (!result.hasMore) break
    cursor = result.cursor ?? cursor
  }
  return { deleted, cleared, kept }
}

export type ClearUsersOptions = { userIds: number[]; days?: number; onlyCodes?: boolean; includeDomains?: boolean }

/** 管理员：清空用户邮件前的预览（总数 + 账号信息邮件） */
export async function previewClearUsersEmails(payload: ClearUsersOptions) {
  return requestJson<CleanupPreview>("/api/users/clear-emails", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, preview: true }),
  })
}

/** 管理员：批量清空指定用户名下邮箱里的邮件（保留邮箱；账号信息邮件默认保留），循环直到清完 */
export async function clearUsersEmails(payload: ClearUsersOptions & { alsoDeleteIds?: number[] }) {
  let deleted = 0
  let kept = 0
  let cursor = 0
  for (let round = 0; round < 100; round += 1) {
    const result = await requestJson<{ deleted: number; kept: number; hasMore: boolean; cursor?: number }>("/api/users/clear-emails", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, keepAccount: true, cursor }),
    })
    deleted += result.deleted || 0
    kept += result.kept || 0
    if (!result.hasMore) break
    cursor = result.cursor ?? cursor
  }
  return { deleted, kept }
}

export type DomainOverview = {
  domain: string
  is_private: boolean
  mailbox_count: number
  users: Array<{ user_id: number; username: string; created_at?: string }>
}

/** 管理员：所有域名的私有状态和授权情况 */
export async function fetchDomainOverview() {
  return requestJson<DomainOverview[]>("/api/admin/domains")
}

export async function setDomainPrivate(domain: string, isPrivate: boolean) {
  return requestJson<{ success: boolean }>("/api/admin/domains/private", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ domain, is_private: isPrivate }),
  })
}

/** 管理员：把整个根域名授权给用户 / 取消授权 */
export async function grantUserDomain(username: string, domain: string) {
  return requestJson<{ success: boolean }>("/api/admin/domains/grant", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, domain }),
  })
}

export async function revokeUserDomain(username: string, domain: string) {
  return requestJson<{ success: boolean }>("/api/admin/domains/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, domain }),
  })
}

/** 当前用户被授权的域名（普通用户在创建页上标出来） */
export async function fetchDomainDetail() {
  return requestJson<{ domains: string[]; granted: string[] }>("/api/domains?detail=1")
}

/** 管理员：在全站邮箱里搜索（分配邮箱用），不受「总览」开关影响 */
export async function searchAllMailboxes(q: string, size = 50) {
  const params = new URLSearchParams({ scope: "all", page: "1", size: String(size) })
  if (q.trim()) params.set("q", q.trim())
  const data = normalizeMailboxResponse(await requestJson<MailboxesResponse>(`/api/mailboxes?${params.toString()}`))
  return data.list.map(mapMailbox)
}

/** 用户被授权的根域名 */
export async function fetchUserDomains(userId: number) {
  return requestJson<string[]>(`/api/users/${userId}/domains`)
}

/** 当前范围内用到的标签和使用数 */
export async function fetchMailboxTags() {
  const data = await requestJson<{ tags: Array<{ tag: string; count: number }> }>(scoped("/api/mailboxes/tags"))
  return data?.tags ?? []
}

export type LabelUpdate = {
  addresses: string[]
  addTags?: string[]
  removeTags?: string[]
  /** 直接替换成这组标签 */
  setTags?: string[]
  note?: string
  /** keep 不改备注；set 覆盖；append 追加一行 */
  noteMode?: "keep" | "set" | "append"
}

/** 批量修改邮箱标签和备注 */
export async function updateMailboxLabels(payload: LabelUpdate) {
  return requestJson<{ success: boolean; updated: number; skipped: string[]; truncated: number }>("/api/mailboxes/labels", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
}

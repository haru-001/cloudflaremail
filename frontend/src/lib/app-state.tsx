/* eslint-disable react-hooks/set-state-in-effect */
/* eslint-disable react-refresh/only-export-components */
import { copyText } from "@/lib/utils"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { createContext, useContext, useEffect, useState } from "react"

import {
  fetchDomains,
  fetchMailboxes,
  fetchQuota,
  fetchSession,
  fetchUsers,
  createMailbox as createMailboxRequest,
  generateMailbox as generateMailboxRequest,
  logoutRequest,
  saveMailboxForward,
  setOverviewScope,
  toggleMailboxFavorite,
  type ApiSession,
} from "@/lib/api"
import { type MailboxRecord, type UserRecord } from "@/lib/mock-mail"

export type SessionUser = {
  username: string
  role: "admin" | "guest" | "user" | "mailbox"
  canSend?: boolean
  mailboxLimit?: number
  /** 过期邮箱保留多少小时后清空（后端 EXPIRED_MAILBOX_GRACE_HOURS，默认 72） */
  expiredGraceHours?: number
}

type AppStateValue = {
  session: SessionUser | null
  sessionReady: boolean
  setSession: (session: SessionUser | null) => void
  refreshSession: () => Promise<void>
  domains: string[]
  domainsLoading: boolean
  quota:
    | {
        limit: number
        used: number
        remaining: number
      }
    | undefined
  quotaLoading: boolean
  users: UserRecord[]
  mailboxes: MailboxRecord[]
  mailboxesLoading: boolean
  /** 邮箱列表请求成功后的数量；还没拿到结果时为 null */
  mailboxCount: number | null
  currentMailbox: string
  selectedDomain: string
  mailboxLength: number[]
  forwardAddress: string
  search: string
  setSearch: (value: string) => void
  setSelectedDomain: (value: string) => void
  setMailboxLength: (value: number[]) => void
  setComposeForwardAddress: (value: string) => void
  selectMailbox: (address: string) => void
  /** 生成随机邮箱，返回新地址；domain 不传则用当前选中的域名 */
  generateMailbox: (domain?: string) => Promise<string | undefined>
  createMailbox: (local: string, domain?: string) => Promise<string | undefined>
  toggleFavorite: () => Promise<void>
  saveForward: () => Promise<void>
  copyMailbox: () => Promise<void>
  logout: () => Promise<void>
  /** 管理员「总览」：打开后看全站的邮箱和邮件；默认关闭，只看自己名下 */
  overview: boolean
  setOverview: (value: boolean) => void
  /** 刚创建的邮箱立即放进本地列表（批量创建时逐个出现，不用等列表重新拉取） */
  addLocalMailboxes: (addresses: Array<{ address: string; expiresAt?: string | null }>) => void
}

const OVERVIEW_KEY = "cfm:admin-overview"
function readOverview() {
  try {
    return localStorage.getItem(OVERVIEW_KEY) === "1"
  } catch {
    return false
  }
}

const AppStateContext = createContext<AppStateValue | undefined>(undefined)

function mapSession(session: ApiSession | null): SessionUser | null {
  if (!session?.authenticated || !session.username || !session.role) {
    return null
  }

  const role =
    session.role === "guest" || session.role === "admin" || session.role === "mailbox"
      ? session.role
      : "user"

  return {
    username: session.username,
    role,
    canSend: Boolean(session.can_send),
    mailboxLimit: session.mailbox_limit,
    expiredGraceHours: session.expired_grace_hours,
  }
}

function findDomainIndex(domains: string[], selectedDomain: string) {
  const index = domains.findIndex((domain) => domain === selectedDomain)
  return index >= 0 ? index : 0
}

function createLocalMailboxRecord(email: string): MailboxRecord {
  return {
    id: email,
    address: email,
    createdAt: new Date().toISOString(),
    isFavorite: false,
    isPinned: false,
    canLogin: false,
    forwardTo: null,
    category: "personal",
  }
}

export function AppStateProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const queryClient = useQueryClient()
  const [session, setSessionState] = useState<SessionUser | null>(null)
  const [sessionReady, setSessionReady] = useState(false)
  const [mailboxes, setMailboxes] = useState<MailboxRecord[]>([])
  const [currentMailbox, setCurrentMailbox] = useState("")
  const [selectedDomain, setSelectedDomain] = useState("")
  // 快速随机生成的默认长度（创建页有完整的长度区间设置）
  const [mailboxLength, setMailboxLength] = useState([5])
  const [forwardAddress, setForwardAddress] = useState("")
  const [search, setSearch] = useState("")

  const [overview, setOverviewState] = useState(false)
  const isAdmin = session?.role === "admin"
  // 总览只对管理员生效；刷新页面后保持上次的选择
  const effectiveOverview = isAdmin && overview
  setOverviewScope(effectiveOverview)
  useEffect(() => {
    if (isAdmin) setOverviewState(readOverview())
  }, [isAdmin])

  const setOverview = (value: boolean) => {
    try {
      localStorage.setItem(OVERVIEW_KEY, value ? "1" : "0")
    } catch {
      // ignore
    }
    setOverviewScope(isAdmin && value)
    setOverviewState(value)
    // 范围变了：清掉按旧范围缓存的列表 / 收件 / 统计，重新拉取
    for (const key of ["mailboxes", "mailboxes-page", "recent-inbox", "unread-counts", "search-inbox", "inbox", "quota"]) {
      void queryClient.resetQueries({ queryKey: [key] })
    }
  }

  const domainsQuery = useQuery({
    queryKey: ["domains"],
    queryFn: fetchDomains,
    enabled: session !== null,
  })
  const quotaQuery = useQuery({
    queryKey: ["quota"],
    queryFn: fetchQuota,
    enabled: session !== null,
  })
  const usersQuery = useQuery({
    queryKey: ["users"],
    queryFn: fetchUsers,
    enabled: session !== null && session.role === "admin",
  })
  const mailboxesQuery = useQuery({
    queryKey: ["mailboxes", effectiveOverview],
    queryFn: fetchMailboxes,
    enabled: session !== null,
    // 其它标签页 / API 脚本批量创建的邮箱也要及时出现：页面可见时每 30 秒、切回页面时同步一次
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  })

  const refreshSession = async () => {
    const next = mapSession(await fetchSession())
    setSessionState(next)
    setSessionReady(true)
  }

  useEffect(() => {
    void refreshSession()
  }, [])

  useEffect(() => {
    if (!selectedDomain && domainsQuery.data?.length) {
      setSelectedDomain(domainsQuery.data[0])
    }
  }, [domainsQuery.data, selectedDomain])

  useEffect(() => {
    if (mailboxesQuery.data?.length) {
      setMailboxes(mailboxesQuery.data)
      const preferredAddress = currentMailbox || mailboxesQuery.data[0].address
      const current =
        mailboxesQuery.data.find((item) => item.address === preferredAddress) ??
        mailboxesQuery.data[0]
      setCurrentMailbox(current.address)
      setForwardAddress(current.forwardTo ?? "")
      return
    }

    if (session) {
      setMailboxes([])
      setCurrentMailbox("")
      setForwardAddress("")
    }
  }, [currentMailbox, mailboxesQuery.data, session])

  const setSession = (next: SessionUser | null) => {
    setSessionState(next)
    setSessionReady(true)
    if (!next) {
      setMailboxes([])
      setCurrentMailbox("")
      setForwardAddress("")
      setSearch("")
      queryClient.clear()
    }
  }

  const selectMailbox = (address: string) => {
    setCurrentMailbox(address)
    const mailbox = mailboxes.find((item) => item.address === address)
    setForwardAddress(mailbox?.forwardTo ?? "")
  }

  const generateMailbox = async (domain?: string) => {
    const targetDomain = domain || selectedDomain
    if (!targetDomain || !domainsQuery.data?.length) {
      return undefined
    }

    const created = await generateMailboxRequest(
      mailboxLength[0],
      findDomainIndex(domainsQuery.data, targetDomain),
    )
    setMailboxes((current) => {
      const exists = current.some((item) => item.address === created.email)
      if (exists) {
        return current
      }

      return [createLocalMailboxRecord(created.email), ...current]
    })
    setCurrentMailbox(created.email)
    setForwardAddress("")
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["mailboxes"] }),
      queryClient.invalidateQueries({ queryKey: ["mailboxes-page"] }),
      queryClient.invalidateQueries({ queryKey: ["quota"] }),
    ])
    return created.email
  }

  const createMailbox = async (local: string, domain?: string) => {
    const nextLocal = local.trim().toLowerCase()
    const targetDomain = domain || selectedDomain
    if (!nextLocal || !targetDomain || !domainsQuery.data?.length) {
      return undefined
    }

    const created = await createMailboxRequest(
      nextLocal,
      findDomainIndex(domainsQuery.data, targetDomain),
    )
    setMailboxes((current) => {
      const exists = current.some((item) => item.address === created.email)
      if (exists) {
        return current
      }

      return [createLocalMailboxRecord(created.email), ...current]
    })
    setCurrentMailbox(created.email)
    setForwardAddress("")
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["mailboxes"] }),
      queryClient.invalidateQueries({ queryKey: ["mailboxes-page"] }),
      queryClient.invalidateQueries({ queryKey: ["quota"] }),
    ])
    return created.email
  }

  const addLocalMailboxes = (items: Array<{ address: string; expiresAt?: string | null }>) => {
    if (!items.length) return
    const prepend = (current: MailboxRecord[] = []) => {
      const known = new Set(current.map((item) => item.address))
      const fresh = items
        .filter((item) => !known.has(item.address))
        .map((item) => ({ ...createLocalMailboxRecord(item.address), expiresAt: item.expiresAt ?? null }))
      return fresh.length ? [...fresh, ...current] : current
    }
    setMailboxes((current) => prepend(current))
    queryClient.setQueryData<MailboxRecord[]>(["mailboxes", effectiveOverview], (current) => prepend(current ?? []))
  }

  const toggleFavorite = async () => {
    const mailbox = mailboxes.find((item) => item.address === currentMailbox)
    if (!mailbox) {
      return
    }

    // 失败时抛出，由调用方提示错误；不再在失败时也翻转本地状态
    await toggleMailboxFavorite(mailbox.id, !mailbox.isFavorite)
    setMailboxes((current) =>
      current.map((item) =>
        item.address === mailbox.address ? { ...item, isFavorite: !item.isFavorite } : item,
      ),
    )
  }

  const saveForward = async () => {
    const mailbox = mailboxes.find((item) => item.address === currentMailbox)
    if (!mailbox) {
      return
    }

    const nextValue = forwardAddress.trim() || null
    await saveMailboxForward(mailbox.id, nextValue)

    setMailboxes((current) =>
      current.map((item) =>
        item.address === mailbox.address ? { ...item, forwardTo: nextValue } : item,
      ),
    )
  }

  const copyMailbox = async () => {
    if (!currentMailbox) {
      return
    }

    await copyText(currentMailbox)
  }

  const logout = async () => {
    await logoutRequest()
    setSession(null)
  }

  const value: AppStateValue = {
    session,
    sessionReady,
    setSession,
    refreshSession,
    domains: domainsQuery.data ?? [],
    domainsLoading: domainsQuery.isLoading,
    quota: quotaQuery.data,
    quotaLoading: quotaQuery.isLoading,
    users: usersQuery.data ?? [],
    mailboxes,
    mailboxesLoading: mailboxesQuery.isLoading,
    mailboxCount: mailboxesQuery.isSuccess ? mailboxesQuery.data?.length ?? 0 : null,
    currentMailbox,
    selectedDomain,
    mailboxLength,
    forwardAddress,
    search,
    setSearch,
    setSelectedDomain,
    setMailboxLength,
    setComposeForwardAddress: setForwardAddress,
    selectMailbox,
    generateMailbox,
    createMailbox,
    toggleFavorite,
    saveForward,
    copyMailbox,
    logout,
    overview: effectiveOverview,
    setOverview,
    addLocalMailboxes,
  }

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>
}

export function useAppState() {
  const context = useContext(AppStateContext)
  if (!context) {
    throw new Error("useAppState must be used within AppStateProvider")
  }

  return context
}

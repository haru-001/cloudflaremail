import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ArrowRight,
  AtSign,
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronRight,
  Download,
  Eraser,
  Copy,
  FileCode2,
  Forward,
  ImageOff,
  Inbox,
  KeyRound,
  Layers,
  List,
  MailMinus,
  Link2,
  Loader2,
  Mail,
  MailOpen,
  MenuIcon,
  PictureInPicture2,
  Plus,
  RefreshCw,
  Reply,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Volume2,
  ClipboardCheck,
  MessageSquareDot,
  Star,
  Trash2,
  X,
} from "lucide-react"
import type React from "react"
import { useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { toast } from "sonner"

import { AppShell } from "@/components/app-shell"
import { ShareMailboxDialog } from "@/components/share-mailbox-dialog"
import { AccountMenuToggle } from "@/components/account-menu"
import { MailboxPicker } from "@/components/mailbox-picker"
import { MiniMailWindow } from "@/components/mini-mail-window"
import { NewMailPopups, type MailPopupItem } from "@/components/new-mail-popups"
import { TagChip } from "@/components/tag-chip"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  clearInboxEmails,
  deleteInboxEmail,
  deleteSentEmail,
  fetchInbox,
  fetchEmailHeaders,
  fetchInboxDetail,
  fetchRecentInbox,
  fetchSent,
  fetchSentDetail,
  fetchUnreadCounts,
  getErrorMessage,
  markAllRead,
  searchInbox,
  unsubscribeEmail,
  getInboxEmailDownloadUrl,
  sendEmail,
} from "@/lib/api"
import {
  analyzeRemoteContent,
  buildEmailSrcDoc,
  formatDetailTime,
  formatListTime,
  identityHue,
  identityInitials,
  parseServerDate,
  splitIdentity,
} from "@/lib/mail-format"
import { useMailNotifications, useUnreadTitle } from "@/lib/notify"
import {
  playMailChime,
  useMailAlertSettings,
  useMiniWindow,
} from "@/lib/mail-alerts"
import { MAIL_SEARCH_HANDOFF_KEY } from "@/lib/tags"
import { useAppState } from "@/lib/app-state"
import { copyText } from "@/lib/utils"
import { consumeDashboardTab, navigate, type MailTab } from "@/lib/navigation"
import { type MailMessage } from "@/lib/mock-mail"

function panelClassName() {
  return "workspace-panel rounded-2xl border border-border text-card-foreground shadow-[0_8px_30px_color-mix(in_oklab,var(--color-foreground)_6%,transparent)]"
}

function getMailIdentity(message: MailMessage, tab: "inbox" | "sent") {
  return tab === "inbox"
    ? message.sender
    : (message.recipients ?? message.sender)
}

/**
 * 发件人头像：按来源域名稳定着色的首字母头像。
 * 不再请求 Google favicon 服务——那会把每封邮件的发件域名泄露给第三方，且每行都多一次外部请求。
 */
function MailIdentityAvatar({
  identity,
  active,
  size = "md",
}: {
  identity?: string
  active?: boolean
  size?: "sm" | "md" | "lg"
}) {
  const hue = identityHue(identity)
  const sizeClass =
    size === "lg"
      ? "size-11 text-sm"
      : size === "sm"
        ? "size-8 text-[11px]"
        : "size-10 text-xs"
  return (
    <div
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold tracking-wide ring-1 transition ${sizeClass} ${
        active ? "ring-primary/40" : "ring-black/5 dark:ring-white/10"
      }`}
      style={{
        background: `linear-gradient(135deg, hsl(${hue} 85% 62%), hsl(${(hue + 28) % 360} 80% 52%))`,
        color: "white",
      }}
    >
      {identityInitials(identity)}
    </div>
  )
}

/** 收件邮箱标签：按邮箱地址配色，聚合视图里一眼区分邮件进了哪个邮箱 */
function MailboxChip({ address }: { address: string }) {
  const [local, domain] = address.split("@")
  const hue = identityHue(address || "-")
  return (
    <span
      className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md bg-[oklch(0.68_0.14_var(--chip-hue)/0.12)] px-1.5 py-0.5 text-[11px] leading-4 text-[oklch(0.5_0.14_var(--chip-hue))] dark:bg-[oklch(0.68_0.14_var(--chip-hue)/0.18)] dark:text-[oklch(0.82_0.11_var(--chip-hue))]"
      style={{ "--chip-hue": hue } as React.CSSProperties}
      title={address}
    >
      <AtSign className="h-3 w-3 shrink-0 opacity-70" />
      <span className="truncate font-medium">{local}</span>
      {domain ? (
        <span className="hidden shrink truncate opacity-60 sm:inline">
          @{domain}
        </span>
      ) : null}
    </span>
  )
}

function MessageListSkeleton() {
  return (
    <div className="flex flex-col gap-1 p-2">
      {Array.from({ length: 6 }).map((_, index) => (
        <div
          key={index}
          className="flex items-start gap-3 rounded-xl px-3 py-3"
        >
          <div className="size-9 shrink-0 animate-pulse rounded-full bg-muted" />
          <div className="flex-1 space-y-2">
            <div className="h-3 w-2/5 animate-pulse rounded bg-muted" />
            <div className="h-3 w-4/5 animate-pulse rounded bg-muted" />
            <div className="h-3 w-3/5 animate-pulse rounded bg-muted/70" />
          </div>
        </div>
      ))}
    </div>
  )
}

function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode
  title: string
  description?: string
  action?: React.ReactNode
}) {
  return (
    <div className="flex h-full min-h-[220px] flex-col items-center justify-center px-6 py-10 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl bg-primary/8 text-primary ring-1 ring-primary/15">
        {icon}
      </div>
      <div className="mt-4 text-sm font-medium text-foreground">{title}</div>
      {description ? (
        <p className="mt-1.5 max-w-[260px] text-xs leading-5 text-muted-foreground">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}

type ConfirmState = {
  open: boolean
  title: string
  description: string
  confirmLabel: string
  confirmVariant: "default" | "destructive"
  action: null | (() => Promise<void> | void)
}

type ConfirmActionConfig = {
  title: string
  description: string
  confirmLabel: string
  confirmVariant?: "default" | "destructive"
  action: () => Promise<void> | void
}

type CollapsedPreviewState = {
  visible: boolean
  top: number
  left: number
  identity: string
  subject: string
  preview: string
}

export function DashboardPage() {
  const queryClient = useQueryClient()
  const {
    session,
    quota,
    quotaLoading,
    mailboxes,
    mailboxesLoading,
    mailboxCount,
    currentMailbox,
    forwardAddress,
    search,
    setSearch,
    setComposeForwardAddress,
    selectMailbox,
    toggleFavorite,
    saveForward,
    copyMailbox,
    domains,
    generateMailbox,
    createMailbox,
  } = useAppState()
  // 置顶小窗：打开时主页面即使在后台也继续收信
  const mini = useMiniWindow()
  const { settings: alertSettings, update: updateAlertSettings } =
    useMailAlertSettings()
  const [popups, setPopups] = useState<MailPopupItem[]>([])
  // 收件邮箱的标签和备注，新邮件小窗里一起显示
  const mailboxLabels = useMemo(() => {
    const map = new Map<string, { tags?: string[]; note?: string | null }>()
    for (const mailbox of mailboxes) {
      if (mailbox.tags?.length || mailbox.note)
        map.set(mailbox.address, { tags: mailbox.tags, note: mailbox.note })
    }
    return map
  }, [mailboxes])
  const [activeTab, setActiveTab] = useState<MailTab>(
    () => consumeDashboardTab() ?? "all"
  )
  // 「全部收件」和「当前邮箱」都是收件视图，只有发件箱走发件逻辑
  const isInbox = activeTab !== "sent"
  const mailKind: "inbox" | "sent" = isInbox ? "inbox" : "sent"
  const [selectedEmailId, setSelectedEmailId] = useState<number | null>(null)
  const [composeOpen, setComposeOpen] = useState(false)
  const [mailboxDialogOpen, setMailboxDialogOpen] = useState(false)
  const [mobileListOpen, setMobileListOpen] = useState(false)
  const [desktopListCollapsed, setDesktopListCollapsed] = useState(false)
  // null = 自动：有 HTML 时默认展示 HTML，否则展示纯文本
  const [detailViewPreference, setDetailView] = useState<
    "text" | "html" | null
  >(null)
  const [composeSending, setComposeSending] = useState(false)
  const [composeTo, setComposeTo] = useState("")
  const [composeSubject, setComposeSubject] = useState("")
  const [composeBody, setComposeBody] = useState("")
  // 发件邮箱：默认当前邮箱；回复/转发时用这封邮件所在的邮箱
  const [composeFrom, setComposeFrom] = useState("")
  const [headersOpen, setHeadersOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [shareAddress, setShareAddress] = useState("")
  // 网页邮件预览宽度：桌面 / 手机（390px）
  const [previewWidth, setPreviewWidth] = useState<"full" | "mobile">("full")
  const [mailboxAction, setMailboxAction] = useState<
    null | "copy" | "favorite" | "forward"
  >(null)
  const [collapsedPreview, setCollapsedPreview] =
    useState<CollapsedPreviewState | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [confirmState, setConfirmState] = useState<ConfirmState>({
    open: false,
    title: "",
    description: "",
    confirmLabel: "确认",
    confirmVariant: "default",
    action: null,
  })

  const inboxQuery = useQuery<MailMessage[]>({
    queryKey: ["inbox", currentMailbox],
    queryFn: () => fetchInbox(currentMailbox),
    enabled: currentMailbox.length > 0,
    // 自动收信：页面可见时每 10 秒刷新收件箱（切到后台自动暂停，不额外消耗请求）
    refetchInterval: activeTab === "inbox" ? 10_000 : false,
  })
  // 全部收件：一次请求拿到名下所有邮箱的最新邮件，每封带收件邮箱地址
  const recentQuery = useQuery<MailMessage[]>({
    queryKey: ["recent-inbox"],
    queryFn: () =>
      fetchRecentInbox(mailboxes.map((mailbox) => mailbox.address)),
    enabled: !mailboxesLoading,
    // 始终轮询：新邮件通知、标签页未读数和「最新验证码」都依赖它，不管当前在哪个视图
    refetchInterval: 10_000,
    // 开着置顶小窗时，主页面切到后台也继续收信
    refetchIntervalInBackground: mini.isOpen,
  })
  const sentQuery = useQuery<MailMessage[]>({
    queryKey: ["sent", currentMailbox],
    queryFn: () => fetchSent(currentMailbox),
    enabled: currentMailbox.length > 0,
  })
  // 「全部」视图的邮箱筛选（可多选，空 = 不筛选）
  const [mailboxFilter, setMailboxFilter] = useState<string[]>([])
  const mailboxFilterOptions = useMemo(() => {
    const counts = new Map<string, { total: number; unread: number }>()
    for (const message of recentQuery.data ?? []) {
      if (!message.mailbox) continue
      const entry = counts.get(message.mailbox) ?? { total: 0, unread: 0 }
      entry.total += 1
      if (!message.isRead) entry.unread += 1
      counts.set(message.mailbox, entry)
    }
    // 按未读数排序，其次按邮件数
    return [...counts.entries()]
      .map(([address, value]) => ({ address, ...value }))
      .sort(
        (a, b) =>
          b.unread - a.unread ||
          b.total - a.total ||
          a.address.localeCompare(b.address)
      )
  }, [recentQuery.data])
  const localUnreadByMailbox = useMemo(
    () =>
      new Map(
        mailboxFilterOptions.map((option) => [option.address, option.unread])
      ),
    [mailboxFilterOptions]
  )

  // 搜索：收件视图走服务端跨邮箱搜索（不止最近 60 封），输入停顿 300ms 后请求
  const [debouncedSearch, setDebouncedSearch] = useState("")
  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedSearch(search.trim()),
      300
    )
    return () => window.clearTimeout(timer)
  }, [search])
  const searchKeyword = search.trim()
  const searchQuery = useQuery({
    queryKey: ["search-inbox", debouncedSearch],
    queryFn: () => searchInbox(debouncedSearch, 200),
    enabled: debouncedSearch.length > 0 && activeTab !== "sent",
    staleTime: 15_000,
  })
  const isSearching = searchKeyword.length > 0
  const searchMailboxCount = useMemo(
    () =>
      new Set(
        (searchQuery.data ?? [])
          .map((message) => message.mailbox)
          .filter(Boolean)
      ).size,
    [searchQuery.data]
  )

  // 「全部」视图的展示方式：时间线 / 按邮箱分组折叠
  const [listMode, setListMode] = useState<"timeline" | "grouped">(() => {
    try {
      return localStorage.getItem("cfm:list-mode") === "grouped"
        ? "grouped"
        : "timeline"
    } catch {
      return "timeline"
    }
  })
  const changeListMode = (mode: "timeline" | "grouped") => {
    setListMode(mode)
    try {
      localStorage.setItem("cfm:list-mode", mode)
    } catch {
      // ignore
    }
  }
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([])
  const toggleGroup = (address: string) =>
    setCollapsedGroups((current) =>
      current.includes(address)
        ? current.filter((item) => item !== address)
        : [...current, address]
    )
  const visibleMessages = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    // 收件视图搜索：优先用服务端结果；请求返回前先用本地已加载的邮件过滤
    if (
      keyword &&
      activeTab !== "sent" &&
      searchQuery.data &&
      debouncedSearch.toLowerCase() === keyword
    ) {
      return activeTab === "inbox"
        ? searchQuery.data.filter(
            (message) => message.mailbox === currentMailbox
          )
        : searchQuery.data.filter(
            (message) =>
              mailboxFilter.length === 0 ||
              mailboxFilter.includes(message.mailbox ?? "")
          )
    }
    const source =
      activeTab === "all"
        ? (recentQuery.data ?? []).filter(
            (message) =>
              mailboxFilter.length === 0 ||
              mailboxFilter.includes(message.mailbox ?? "")
          )
        : activeTab === "inbox"
          ? (inboxQuery.data ?? [])
          : (sentQuery.data ?? [])
    if (!keyword) {
      return source
    }

    return source.filter((message) =>
      [
        message.subject,
        message.sender,
        message.preview,
        message.recipients,
        message.mailbox,
      ]
        .filter(Boolean)
        .some((value) => value?.toLowerCase().includes(keyword))
    )
  }, [
    activeTab,
    currentMailbox,
    debouncedSearch,
    inboxQuery.data,
    mailboxFilter,
    recentQuery.data,
    search,
    searchQuery.data,
    sentQuery.data,
  ])

  // 分组视图：按收件邮箱分组，组按未读数、最新时间排序
  const groupedMessages = useMemo(() => {
    const map = new Map<string, MailMessage[]>()
    for (const message of visibleMessages) {
      const key = message.mailbox || "未知邮箱"
      map.set(key, [...(map.get(key) ?? []), message])
    }
    return [...map.entries()]
      .map(([address, items]) => ({
        address,
        items,
        unread: items.filter((item) => !item.isRead).length,
      }))
      .sort((a, b) => b.unread - a.unread || b.items[0].id - a.items[0].id)
  }, [visibleMessages])
  const showGrouped =
    activeTab === "all" && listMode === "grouped" && !isSearching
  // 分组视图的第一层：按邮箱尾缀（域名）分组，组按未读数、最新时间排序
  const domainGroups = useMemo(() => {
    const map = new Map<string, typeof groupedMessages>()
    for (const group of groupedMessages) {
      const domain = group.address.includes("@")
        ? group.address.split("@")[1]
        : "其他"
      map.set(domain, [...(map.get(domain) ?? []), group])
    }
    return [...map.entries()]
      .map(([domain, groups]) => ({
        domain,
        groups,
        unread: groups.reduce((sum, group) => sum + group.unread, 0),
        count: groups.reduce((sum, group) => sum + group.items.length, 0),
        latest: Math.max(...groups.map((group) => group.items[0]?.id ?? 0)),
      }))
      .sort((a, b) => b.unread - a.unread || b.latest - a.latest)
  }, [groupedMessages])
  // 折叠的尾缀记在本地，下次打开保持
  const [collapsedDomains, setCollapsedDomains] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem("cfm:collapsed-domains") || "[]"
      )
      return Array.isArray(saved)
        ? saved.filter((item): item is string => typeof item === "string")
        : []
    } catch {
      return []
    }
  })
  const saveCollapsedDomains = (next: string[]) => {
    setCollapsedDomains(next)
    try {
      localStorage.setItem("cfm:collapsed-domains", JSON.stringify(next))
    } catch {
      // ignore
    }
  }
  const toggleDomain = (domain: string) =>
    saveCollapsedDomains(
      collapsedDomains.includes(domain)
        ? collapsedDomains.filter((item) => item !== domain)
        : [...collapsedDomains, domain]
    )
  const allDomainsCollapsed =
    domainGroups.length > 0 &&
    domainGroups.every((group) => collapsedDomains.includes(group.domain))
  // 一键按尾缀折叠 / 展开
  const toggleAllDomains = () =>
    saveCollapsedDomains(
      allDomainsCollapsed ? [] : domainGroups.map((group) => group.domain)
    )

  const selectedEmail =
    visibleMessages.find((message) => message.id === selectedEmailId) ??
    visibleMessages[0] ??
    null
  // 未手动选择时默认选中第一封，并且同样拉取它的详情（原实现只显示列表摘要）
  const effectiveEmailId = selectedEmail?.id ?? null
  // 邮件所属邮箱：聚合视图里每封邮件自带，单邮箱视图就是当前邮箱
  const detailMailbox =
    (isInbox ? selectedEmail?.mailbox : "") || currentMailbox
  const selectedInboxDetailQuery = useQuery({
    queryKey: ["email-detail", effectiveEmailId],
    queryFn: () => fetchInboxDetail(effectiveEmailId as number, detailMailbox),
    enabled: isInbox && effectiveEmailId !== null && detailMailbox.length > 0,
  })
  const selectedSentDetailQuery = useQuery({
    queryKey: ["sent-detail", effectiveEmailId, currentMailbox],
    queryFn: () => fetchSentDetail(effectiveEmailId as number, currentMailbox),
    enabled:
      activeTab === "sent" &&
      effectiveEmailId !== null &&
      currentMailbox.length > 0,
  })

  const detailLoading = isInbox
    ? selectedInboxDetailQuery.isLoading
    : selectedSentDetailQuery.isLoading
  const listQuery =
    activeTab === "all"
      ? recentQuery
      : activeTab === "inbox"
        ? inboxQuery
        : sentQuery
  const localInboxUnread = useMemo(
    () => (inboxQuery.data ?? []).filter((message) => !message.isRead).length,
    [inboxQuery.data]
  )
  const localRecentUnread = useMemo(
    () => (recentQuery.data ?? []).filter((message) => !message.isRead).length,
    [recentQuery.data]
  )
  // 每个邮箱的真实未读数（服务端统计，不受「最近 60 封」限制）；列表有变化时自动重新统计
  const unreadCountsQuery = useQuery({
    queryKey: [
      "unread-counts",
      localRecentUnread,
      recentQuery.data?.[0]?.id ?? 0,
    ],
    queryFn: fetchUnreadCounts,
    enabled: session?.role !== "guest",
    placeholderData: (previous) => previous,
    staleTime: 10_000,
    retry: false,
  })
  const unreadByMailbox = unreadCountsQuery.data ?? localUnreadByMailbox
  const recentUnreadCount = unreadCountsQuery.data
    ? [...unreadCountsQuery.data.values()].reduce(
        (sum, value) => sum + value,
        0
      )
    : localRecentUnread
  const inboxUnreadCount = unreadCountsQuery.data
    ? (unreadCountsQuery.data.get(currentMailbox) ?? 0)
    : localInboxUnread
  // 未读分布：有未读的邮箱按未读数排序，点击跳到对应邮箱
  const unreadMailboxes = useMemo(
    () =>
      [...unreadByMailbox.entries()]
        .filter(([, count]) => count > 0)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    [unreadByMailbox]
  )
  const [markingRead, setMarkingRead] = useState(false)
  const [showAllUnreadChips, setShowAllUnreadChips] = useState(false)
  const handleMarkAllRead = async (mailbox?: string) => {
    try {
      setMarkingRead(true)
      const result = await markAllRead(mailbox)
      const markRead = (messages?: MailMessage[]) =>
        messages?.map((message) =>
          !mailbox || message.mailbox === mailbox
            ? { ...message, isRead: true }
            : message
        )
      queryClient.setQueryData<MailMessage[]>(["recent-inbox"], markRead)
      if (mailbox)
        queryClient.setQueryData<MailMessage[]>(["inbox", mailbox], markRead)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["unread-counts"] }),
        queryClient.invalidateQueries({ queryKey: ["inbox"] }),
        queryClient.invalidateQueries({ queryKey: ["recent-inbox"] }),
      ])
      toast.success(
        result.updated > 0
          ? `已将 ${result.updated} 封邮件标为已读`
          : "没有未读邮件"
      )
    } catch (error) {
      toast.error(getErrorMessage(error, "操作失败，请稍后再试"))
    } finally {
      setMarkingRead(false)
    }
  }
  const unreadCount =
    activeTab === "inbox" ? inboxUnreadCount : recentUnreadCount

  // 新邮件到达时给出提示和系统通知，并把新到的邮件标成「新」（仅在已加载过一次之后）
  // 统一以「全部收件」为准：不管当前看的是哪个视图，任何邮箱来信都能提醒
  const {
    state: notifyState,
    enable: enableNotify,
    disable: disableNotify,
    notify,
  } = useMailNotifications()
  useUnreadTitle(recentUnreadCount)
  const liveInbox = recentQuery.data
  const [knownTopId, setKnownTopId] = useState<number | null>(null)
  // 只提醒打开页面之后收到的邮件（首次加载、切换范围时列表里的旧邮件不弹）
  const [alertSince] = useState(() => Date.now() - 2 * 60 * 1000)
  const [freshIds, setFreshIds] = useState<number[]>([])
  const latestInboxId = liveInbox?.[0]?.id ?? null
  useEffect(() => {
    if (latestInboxId === null || !liveInbox) return
    const arrived =
      knownTopId !== null && latestInboxId > knownTopId
        ? liveInbox.filter(
            (message) => message.id > knownTopId && (parseServerDate(message.receivedAt)?.getTime() ?? Date.now()) >= alertSince,
          )
        : []
    if (arrived.length) {
      setFreshIds((current) => [
        ...new Set([...current, ...arrived.map((message) => message.id)]),
      ])
      const latest = arrived[0]
      if (latest) {
        const sender = splitIdentity(latest.sender).name
        notify(
          arrived.length > 1
            ? `收到 ${arrived.length} 封新邮件`
            : `新邮件 · ${sender}`,
          latest.verificationCode
            ? `验证码 ${latest.verificationCode} · ${latest.subject}`
            : `${latest.subject}${latest.mailbox ? ` → ${latest.mailbox}` : ""}`,
          `cfm-mail-${latest.id}`,
          () => {
            setActiveTab("all")
            setMailboxFilter([])
            setSelectedEmailId(latest.id)
          }
        )
      }
      if (alertSettings.popup) {
        // 小窗：最旧的在上、最新的在下；同一封不重复弹
        const incoming = [...arrived].reverse().map((message) => ({
          ...message,
          ...(message.mailbox ? mailboxLabels.get(message.mailbox) : undefined),
        }))
        setPopups((current) => {
          const known = new Set(current.map((item) => item.id))
          return [
            ...current,
            ...incoming.filter((item) => !known.has(item.id)),
          ].slice(-20)
        })
      } else {
        toast.message(
          arrived.length > 1 ? `收到 ${arrived.length} 封新邮件` : "收到新邮件",
          {
            description: latest
              ? `${splitIdentity(latest.sender).name} · ${latest.subject}${latest.mailbox ? ` → ${latest.mailbox}` : ""}`
              : undefined,
          }
        )
      }
      const latestCode = arrived.find((message) => message.verificationCode)
      if (alertSettings.sound) playMailChime(!!latestCode)
      // 自动复制：只在页面（或置顶小窗）在前台时复制，避免覆盖用户正在别处复制的内容
      if (alertSettings.autoCopy && latestCode?.verificationCode) {
        const target =
          mini.win && mini.win.document.hasFocus()
            ? mini.win
            : document.hasFocus()
              ? window
              : null
        if (target) {
          void copyText(latestCode.verificationCode, target)
            .then(() =>
              toast.success(`验证码 ${latestCode.verificationCode} 已复制`)
            )
            .catch(() => undefined)
        }
      }
    }
    setKnownTopId(latestInboxId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestInboxId])

  // 打开详情后后端会把邮件标记为已读：同步更新本地列表缓存，未读标记立即消失，无需重新请求列表
  const openedInboxId = selectedInboxDetailQuery.data?.id ?? null
  useEffect(() => {
    if (openedInboxId === null) return
    const markRead = (current: MailMessage[] | undefined) =>
      current?.map((message) =>
        message.id === openedInboxId && !message.isRead
          ? { ...message, isRead: true }
          : message
      )
    queryClient.setQueryData<MailMessage[]>(["inbox", detailMailbox], markRead)
    queryClient.setQueryData<MailMessage[]>(["recent-inbox"], markRead)
    setFreshIds((current) => current.filter((id) => id !== openedInboxId))
  }, [openedInboxId, detailMailbox, queryClient])

  // 新用户还没有任何邮箱时，首次进入控制台直接引导到创建邮箱页（每个会话只引导一次）
  useEffect(() => {
    if (mailboxCount !== 0) return
    if (session?.role === "mailbox" || session?.role === "guest") return
    try {
      if (sessionStorage.getItem("cfm:onboarded")) return
      sessionStorage.setItem("cfm:onboarded", "1")
    } catch {
      return
    }
    navigate("/create")
  }, [mailboxCount, session?.role])

  // 切换邮箱时清空选中项与查看方式（全部收件视图不受当前邮箱影响）
  useEffect(() => {
    if (activeTab === "all") return
    setSelectedEmailId(null)
    setDetailView(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentMailbox])

  // 「全部」和「收件」都是收件视图，详情都走收件接口（原先「全部」视图只显示列表摘要）
  const selectedEmailDetail =
    (isInbox ? selectedInboxDetailQuery.data : selectedSentDetailQuery.data) ??
    selectedEmail
  const canShowHtml = Boolean(selectedEmailDetail?.htmlContent?.trim())
  const detailView = detailViewPreference ?? (canShowHtml ? "html" : "text")
  // 防追踪：默认拦截远程图片 / 外链资源，追踪像素始终移除；可对单封邮件放行，或永久信任发件人
  const [trustedSenders, setTrustedSenders] = useState<string[]>(() => {
    try {
      const value = JSON.parse(
        localStorage.getItem("cfm:trusted-senders") || "[]"
      )
      return Array.isArray(value) ? value : []
    } catch {
      return []
    }
  })
  const [allowImagesFor, setAllowImagesFor] = useState<number | null>(null)
  const detailHtml = selectedEmailDetail?.htmlContent ?? ""
  const senderAddress = splitIdentity(
    selectedEmailDetail?.sender ?? ""
  ).address.toLowerCase()
  const remoteInfo = useMemo(
    () => analyzeRemoteContent(detailHtml),
    [detailHtml]
  )
  const imagesAllowed =
    allowImagesFor === selectedEmailDetail?.id ||
    (senderAddress !== "" && trustedSenders.includes(senderAddress))
  const blockRemote = isInbox && !imagesAllowed
  const emailSrcDoc = useMemo(
    () => (canShowHtml ? buildEmailSrcDoc(detailHtml, { blockRemote }) : ""),
    [blockRemote, canShowHtml, detailHtml]
  )
  const trustSender = () => {
    if (!senderAddress) return
    const next = [...new Set([...trustedSenders, senderAddress])]
    setTrustedSenders(next)
    try {
      localStorage.setItem("cfm:trusted-senders", JSON.stringify(next))
    } catch {
      // ignore
    }
    toast.success(`以后自动显示 ${senderAddress} 的图片`)
  }

  const currentMailboxRecord =
    mailboxes.find((mailbox) => mailbox.address === currentMailbox) ?? null
  const isMailboxActionBusy = mailboxAction !== null

  const changeTab = (tab: MailTab) => {
    setActiveTab(tab)
    setSelectedEmailId(null)
    setDetailView(null)
  }

  // 从聚合视图跳到某个邮箱的单独收件箱
  const focusMailbox = (address: string) => {
    if (!address) return
    selectMailbox(address)
    changeTab("inbox")
  }
  // 邮箱选择器：选了某个邮箱就只看这个邮箱（发件视图保持发件），选「全部邮箱」回到聚合视图
  const pickMailbox = (address: string) => {
    if (!address) return
    selectMailbox(address)
    if (activeTab === "sent") return
    changeTab("inbox")
  }
  const pickerAllOption = {
    selected: activeTab === "all",
    unread: recentUnreadCount,
    onSelect: () => changeTab("all"),
  }

  const selectEmail = (id: number) => {
    setSelectedEmailId(id)
    setDetailView(null)
  }

  const openConfirmDialog = ({
    title,
    description,
    confirmLabel,
    confirmVariant = "default",
    action,
  }: ConfirmActionConfig) => {
    setConfirmState({
      open: true,
      title,
      description,
      confirmLabel,
      confirmVariant,
      action,
    })
  }

  const handleConfirmAction = async () => {
    if (!confirmState.action) {
      return
    }

    try {
      setConfirmBusy(true)
      await confirmState.action()
      setConfirmState((current) => ({
        ...current,
        open: false,
        action: null,
      }))
    } finally {
      setConfirmBusy(false)
    }
  }

  const collapsedRail = (
    <div className="flex h-full min-h-0 flex-col items-center py-3">
      <div className="grid gap-2 px-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant={activeTab === "all" ? "default" : "outline"}
              size="icon"
              className="rounded-xl"
              onClick={() => changeTab("all")}
            >
              <Layers className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={10}>
            全部收件
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant={activeTab === "inbox" ? "default" : "outline"}
              size="icon"
              className="rounded-xl"
              onClick={() => changeTab("inbox")}
            >
              <Inbox className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={10}>
            当前邮箱
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant={activeTab === "sent" ? "default" : "outline"}
              size="icon"
              className="rounded-xl"
              onClick={() => changeTab("sent")}
            >
              <Send className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={10}>
            发件箱
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              className="rounded-xl"
              onClick={() => setMailboxDialogOpen(true)}
            >
              <Settings2 className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={10}>
            邮箱设置
          </TooltipContent>
        </Tooltip>
      </div>

      <div className="mt-3 h-px w-9 bg-border" />

      <div
        className="relative min-h-0 flex-1 overflow-x-visible overflow-y-auto px-2 py-3"
        onMouseLeave={() =>
          setCollapsedPreview((current) =>
            current
              ? {
                  ...current,
                  visible: false,
                }
              : null
          )
        }
      >
        <div className="grid gap-2">
          {visibleMessages.map((message) => {
            const active = selectedEmail?.id === message.id
            const identity = getMailIdentity(message, mailKind)
            return (
              <div key={message.id} className="flex justify-center">
                <button
                  type="button"
                  onClick={() => selectEmail(message.id)}
                  onMouseEnter={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect()
                    setCollapsedPreview({
                      visible: true,
                      top: rect.top + rect.height / 2,
                      left: Math.min(rect.right + 12, window.innerWidth - 304),
                      identity,
                      subject: message.subject,
                      preview:
                        message.preview || message.content || "暂无邮件摘要",
                    })
                  }}
                  className={`flex size-12 items-center justify-center rounded-full p-0 transition-all duration-200 ease-out ${
                    active
                      ? "rounded-full bg-accent shadow-sm ring-1 ring-border"
                      : "hover:bg-muted"
                  }`}
                >
                  <MailIdentityAvatar identity={identity} active={active} />
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )

  const composeToValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(composeTo.trim())
  const composeSender = composeFrom || currentMailbox
  const canCompose =
    Boolean(composeSender) &&
    composeToValid &&
    composeSubject.trim().length > 0 &&
    !composeSending

  const handleCompose = async () => {
    if (!composeSender) {
      toast.error("请先选择发件邮箱")
      return
    }
    if (!composeToValid) {
      toast.error("请输入有效的收件人邮箱")
      return
    }
    if (!composeSubject.trim()) {
      toast.error("请填写邮件标题")
      return
    }

    try {
      setComposeSending(true)
      await sendEmail({
        from: composeSender,
        to: composeTo.trim(),
        subject: composeSubject.trim(),
        text: composeBody.trim(),
      })
      setComposeOpen(false)
      setComposeTo("")
      setComposeSubject("")
      setComposeBody("")
      setComposeFrom("")
      toast.success("邮件已发送")
      if (composeSender !== currentMailbox) selectMailbox(composeSender)
      await queryClient.invalidateQueries({ queryKey: ["sent", composeSender] })
      changeTab("sent")
    } catch (error) {
      // 保留草稿，展示服务端返回的具体原因（如未授权发件、未配置 Resend）
      toast.error(getErrorMessage(error, "发送失败，请重试"))
    } finally {
      setComposeSending(false)
    }
  }

  const handleOpenCompose = () => {
    setComposeFrom(currentMailbox)
    setComposeOpen(true)
  }

  const canSendMail = session?.role !== "mailbox" && session?.canSend !== false

  // 回复 / 转发：自动带上收件人、主题和原文，发件邮箱用这封邮件所在的邮箱
  const openReplyOrForward = (mode: "reply" | "forward") => {
    if (!selectedEmailDetail) return
    const subject = selectedEmailDetail.subject || ""
    const original = (
      selectedEmailDetail.content ||
      selectedEmailDetail.preview ||
      ""
    ).trim()
    // 只取绝对时间，去掉「· 2 分钟前」这类相对时间
    const when = selectedEmailDetail.receivedAt
      ? formatDetailTime(selectedEmailDetail.receivedAt).split(" · ")[0]
      : ""
    setComposeFrom(detailMailbox)
    if (mode === "reply") {
      setComposeTo(
        splitIdentity(selectedEmailDetail.sender).address ||
          selectedEmailDetail.sender
      )
      setComposeSubject(/^re:/i.test(subject) ? subject : `Re: ${subject}`)
      setComposeBody(
        `\n\n在 ${when}，${selectedEmailDetail.sender} 写道：\n${original
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n")}`
      )
    } else {
      setComposeTo("")
      setComposeSubject(
        /^(fwd?|转发):/i.test(subject) ? subject : `Fwd: ${subject}`
      )
      setComposeBody(
        [
          "",
          "",
          "---------- 转发的邮件 ----------",
          `发件人：${selectedEmailDetail.sender}`,
          `日期：${when}`,
          `主题：${subject}`,
          `收件人：${detailMailbox}`,
          "",
          original,
        ].join("\n")
      )
    }
    setComposeOpen(true)
  }

  const headersQuery = useQuery({
    queryKey: ["email-headers", effectiveEmailId],
    queryFn: () => fetchEmailHeaders(effectiveEmailId as number),
    // 打开邮件时就读取邮件头（只读 R2 前 64KB），用于判断能否一键退订
    enabled: isInbox && effectiveEmailId !== null,
    staleTime: Infinity,
    retry: false,
  })
  const unsubscribe = isInbox ? (headersQuery.data?.unsubscribe ?? null) : null
  const [unsubscribing, setUnsubscribing] = useState(false)
  const handleUnsubscribe = () => {
    if (!selectedEmailDetail || !unsubscribe) return
    const sender = splitIdentity(selectedEmailDetail.sender).name
    openConfirmDialog({
      title: `退订 ${sender}`,
      description: unsubscribe.oneClick
        ? "发件方支持一键退订，确认后由服务器代你提交退订请求（不会暴露你的 IP）。"
        : "发件方没有提供一键退订，确认后会打开它的退订页面，按页面提示完成。",
      confirmLabel: "确认退订",
      action: async () => {
        try {
          setUnsubscribing(true)
          const result = await unsubscribeEmail(selectedEmailDetail.id)
          if (result.method === "one-click" && result.ok) {
            toast.success("已退订，之后一般不会再收到这类邮件")
          } else if (result.url) {
            window.open(result.url, "_blank", "noopener,noreferrer")
            toast.message("已打开退订页面", {
              description: "请在新页面里完成退订",
            })
          } else if (result.mailto) {
            window.location.href = result.mailto
          } else {
            toast.error("这封邮件没有提供退订方式")
          }
        } catch (error) {
          toast.error(getErrorMessage(error, "退订失败，请稍后再试"))
        } finally {
          setUnsubscribing(false)
        }
      },
    })
  }

  const openShare = (address: string) => {
    if (!address) return
    setShareAddress(address)
    setShareOpen(true)
  }

  const toggleMiniWindow = async () => {
    if (mini.isOpen) {
      mini.close()
      return
    }
    const result = await mini.open()
    if (result === "blocked")
      toast.error("浏览器拦截了弹出窗口，请在地址栏右侧允许弹窗")
    else if (result === "popup")
      toast.message(
        "当前浏览器不支持置顶，已打开普通小窗口（Chrome / Edge 可置顶）"
      )
  }

  const openPopupMessage = (message: MailMessage) => {
    window.focus()
    setActiveTab("all")
    setMailboxFilter([])
    setSelectedEmailId(message.id)
  }

  const toggleNotify = async () => {
    if (notifyState === "on") {
      disableNotify()
      toast.success("已关闭新邮件通知")
      return
    }
    const result = await enableNotify()
    if (result === "on")
      toast.success("已开启：页面在后台时，新邮件会弹出系统通知")
    else if (result === "denied")
      toast.error("浏览器已拒绝通知权限，请在地址栏左侧的网站设置里允许通知")
    else if (result === "unsupported") toast.error("当前浏览器不支持系统通知")
  }

  // 最新验证码：10 分钟内最新一封带验证码的邮件，任何视图都显示在列表顶部
  const [nowTick, setNowTick] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const [dismissedCodeId, setDismissedCodeId] = useState<number | null>(null)
  const latestCodeMessage = useMemo(() => {
    // 选了单个邮箱时只看这个邮箱的验证码；「全部」视图看所有邮箱
    const source =
      activeTab === "all"
        ? (recentQuery.data ?? [])
        : [
            ...(recentQuery.data ?? []).filter(
              (message) => message.mailbox === currentMailbox
            ),
            ...(inboxQuery.data ?? []),
          ]
    const found = source.find((message) => message.verificationCode)
    if (!found) return null
    const time = parseServerDate(found.receivedAt)?.getTime() ?? 0
    return nowTick - time <= 10 * 60_000 ? found : null
  }, [activeTab, currentMailbox, inboxQuery.data, recentQuery.data, nowTick])
  const latestCodeMinutes = latestCodeMessage
    ? Math.max(
        0,
        Math.floor(
          (nowTick -
            (parseServerDate(latestCodeMessage.receivedAt)?.getTime() ??
              nowTick)) /
            60_000
        )
      )
    : 0

  // 顶部搜索框兼做快速创建：输入前缀后可直接创建 前缀@域名，或随机生成一个
  const searchInputRef = useRef<HTMLInputElement>(null)
  const [searchFocused, setSearchFocused] = useState(false)
  const [quickIndex, setQuickIndex] = useState(0)
  const [quickBusy, setQuickBusy] = useState(false)
  const canQuickCreate =
    session?.role !== "mailbox" &&
    session?.role !== "guest" &&
    domains.length > 0
  const quickActions = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    if (!canQuickCreate || !keyword) return []
    const actions: {
      key: string
      kind: "search" | "create" | "random"
      label: string
      local?: string
      domain?: string
    }[] = []
    actions.push({ key: "search", kind: "search", label: keyword })
    const [localPart, domainPart] = keyword.split("@")
    if (/^[a-z0-9][a-z0-9._-]{0,31}$/.test(localPart)) {
      const targets = domainPart
        ? domains.filter((domain) => domain.startsWith(domainPart))
        : domains
      for (const domain of targets.slice(0, 3)) {
        actions.push({
          key: `create-${domain}`,
          kind: "create",
          label: `${localPart}@${domain}`,
          local: localPart,
          domain,
        })
      }
    }
    actions.push({
      key: "random",
      kind: "random",
      label: `随机生成 @${domains[0]}`,
      domain: domains[0],
    })
    return actions
  }, [canQuickCreate, domains, search])
  const quickMenuOpen = searchFocused && quickActions.length > 0
  // 有匹配的邮件时回车默认只搜索；没有匹配时回车默认创建
  const defaultQuickIndex =
    visibleMessages.length > 0 ? 0 : Math.min(1, quickActions.length - 1)
  const activeQuickIndex =
    quickIndex >= 0 && quickIndex < quickActions.length
      ? quickIndex
      : defaultQuickIndex

  const runQuickAction = async (index: number) => {
    const action = quickActions[index]
    if (!action) return
    if (action.kind === "search") {
      searchInputRef.current?.blur()
      return
    }
    try {
      setQuickBusy(true)
      const address =
        action.kind === "create"
          ? await createMailbox(action.local ?? "", action.domain)
          : await generateMailbox(action.domain)
      if (!address) throw new Error("创建失败")
      setSearch("")
      setQuickIndex(-1)
      searchInputRef.current?.blur()
      focusMailbox(address)
      try {
        await copyText(address)
        toast.success(`已创建并复制 ${address}`)
      } catch {
        toast.success(`已创建 ${address}`)
      }
    } catch (error) {
      toast.error(getErrorMessage(error, "创建失败，请换一个名称"))
    } finally {
      setQuickBusy(false)
    }
  }

  // 按 / 聚焦搜索框（输入框内不触发）
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey)
        return
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      )
        return
      event.preventDefault()
      searchInputRef.current?.focus()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const handleCopyMailbox = async () => {
    try {
      setMailboxAction("copy")
      await copyMailbox()
      if (currentMailbox) {
        toast.success("邮箱地址已复制")
      } else {
        toast.error("请先选择邮箱")
      }
    } catch {
      toast.error("复制失败，请重试")
    } finally {
      setMailboxAction(null)
    }
  }

  const handleToggleFavorite = async () => {
    if (!currentMailboxRecord) {
      toast.error("请先选择邮箱")
      return
    }

    try {
      setMailboxAction("favorite")
      await toggleFavorite()
      toast.success(
        currentMailboxRecord.isFavorite ? "已取消收藏" : "已收藏该邮箱"
      )
    } catch (error) {
      toast.error(getErrorMessage(error, "操作失败，请重试"))
    } finally {
      setMailboxAction(null)
    }
  }

  const handleSaveForward = async () => {
    if (!currentMailboxRecord) {
      toast.error("请先选择邮箱")
      return
    }

    try {
      setMailboxAction("forward")
      await saveForward()
      toast.success(forwardAddress.trim() ? "转发设置已保存" : "已清除转发地址")
    } catch (error) {
      toast.error(getErrorMessage(error, "保存失败，请重试"))
    } finally {
      setMailboxAction(null)
    }
  }

  const handleDeleteCurrentMessage = async () => {
    if (!selectedEmailDetail?.id) {
      toast.error("请先选择邮件")
      return
    }

    openConfirmDialog({
      title: isInbox ? "删除当前邮件" : "删除发送记录",
      description: isInbox
        ? "确认后会删除这封收件邮件。"
        : "确认后会删除这条发件记录。",
      confirmLabel: "确认删除",
      confirmVariant: "destructive",
      action: async () => {
        try {
          if (isInbox) {
            await deleteInboxEmail(selectedEmailDetail.id)
          } else {
            await deleteSentEmail(selectedEmailDetail.id)
          }

          setSelectedEmailId(null)
          if (isInbox) {
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ["recent-inbox"] }),
              queryClient.invalidateQueries({
                queryKey: ["inbox", detailMailbox],
              }),
            ])
          } else {
            await queryClient.invalidateQueries({
              queryKey: ["sent", currentMailbox],
            })
          }
          toast.success(isInbox ? "邮件已删除" : "发送记录已删除")
        } catch {
          toast.error("删除失败，请重试")
        }
      },
    })
  }

  const handleClearInbox = async () => {
    if (!currentMailbox) {
      toast.error("请先选择邮箱")
      return
    }

    openConfirmDialog({
      title: "清空当前收件箱",
      description: "确认后会删除当前邮箱中的所有收件邮件。",
      confirmLabel: "确认清空",
      confirmVariant: "destructive",
      action: async () => {
        try {
          await clearInboxEmails(currentMailbox)
          setSelectedEmailId(null)
          await Promise.all([
            queryClient.invalidateQueries({
              queryKey: ["inbox", currentMailbox],
            }),
            queryClient.invalidateQueries({ queryKey: ["recent-inbox"] }),
          ])
          toast.success("收件箱已清空")
        } catch {
          toast.error("清空失败，请重试")
        }
      },
    })
  }

  const handleDownloadCurrent = () => {
    if (!isInbox || !selectedEmailDetail?.id) {
      toast.error("当前邮件不支持下载")
      return
    }

    window.open(
      selectedEmailDetail.downloadUrl ??
        getInboxEmailDownloadUrl(selectedEmailDetail.id),
      "_blank",
      "noopener,noreferrer"
    )
    toast.success("已开始下载原始邮件")
  }

  const handleCopyVerificationCode = async () => {
    if (!selectedEmailDetail?.verificationCode) {
      toast.error("当前邮件没有验证码")
      return
    }

    try {
      await copyText(selectedEmailDetail.verificationCode)
      toast.success(`验证码 ${selectedEmailDetail.verificationCode} 已复制`)
    } catch {
      toast.error("复制失败，请重试")
    }
  }

  const [copiedCode, setCopiedCode] = useState<string | null>(null)
  const copyCode = async (code: string) => {
    if (!code) return
    try {
      await copyText(code)
      setCopiedCode(code)
      window.setTimeout(
        () => setCopiedCode((current) => (current === code ? null : current)),
        1500
      )
      toast.success(`验证码 ${code} 已复制`)
    } catch {
      toast.error("复制失败，请重试")
    }
  }

  const handleCopyAddress = async (address: string) => {
    if (!address) return
    try {
      await copyText(address)
      toast.success("邮箱地址已复制")
    } catch {
      toast.error("复制失败，请重试")
    }
  }

  const handleRefreshCurrentMailbox = async () => {
    if (activeTab !== "all" && !currentMailbox) {
      toast.error("请先选择邮箱")
      return
    }

    try {
      await queryClient.invalidateQueries({
        queryKey:
          activeTab === "all" ? ["recent-inbox"] : [activeTab, currentMailbox],
      })
      if (effectiveEmailId !== null) {
        await queryClient.invalidateQueries({
          queryKey: [
            isInbox ? "email-detail" : "sent-detail",
            effectiveEmailId,
          ],
        })
      }
      toast.success(
        activeTab === "all"
          ? "全部收件已刷新"
          : activeTab === "inbox"
            ? "收件箱已刷新"
            : "发件箱已刷新"
      )
    } catch {
      toast.error("刷新失败，请重试")
    }
  }

  // 搜索关键词高亮
  const highlight = (text: string) => {
    if (!searchKeyword) return text
    const lower = text.toLowerCase()
    const kw = searchKeyword.toLowerCase()
    const parts: React.ReactNode[] = []
    let from = 0
    let index = lower.indexOf(kw)
    while (index >= 0 && parts.length < 20) {
      if (index > from) parts.push(text.slice(from, index))
      parts.push(
        <mark
          key={index}
          className="rounded-sm bg-amber-300/60 px-0.5 text-foreground dark:bg-amber-400/40"
        >
          {text.slice(index, index + kw.length)}
        </mark>
      )
      from = index + kw.length
      index = lower.indexOf(kw, from)
    }
    if (from < text.length) parts.push(text.slice(from))
    return parts.length ? parts : text
  }

  const renderMessageRow = (message: MailMessage, inGroup = false) => {
    const active = selectedEmail?.id === message.id
    const identity = getMailIdentity(message, mailKind)
    const { name, address } = splitIdentity(identity)
    const unread = isInbox && !message.isRead && !active
    const fresh = isInbox && freshIds.includes(message.id) && !active
    const showMailbox =
      activeTab === "all" && !inGroup && Boolean(message.mailbox)
    return (
      <button
        key={message.id}
        type="button"
        onClick={() => {
          selectEmail(message.id)
          setMobileListOpen(false)
        }}
        className={`group relative flex w-full min-w-0 items-start gap-3 overflow-hidden rounded-xl px-3 py-2.5 text-left transition-colors ${
          active
            ? "bg-primary/10 ring-1 ring-primary/20"
            : fresh
              ? "bg-primary/[0.05] ring-1 ring-primary/15 hover:bg-primary/[0.08]"
              : "hover:bg-foreground/[0.04]"
        }`}
      >
        {active ? (
          <span className="absolute inset-y-2.5 left-0 w-[3px] rounded-r-full bg-primary" />
        ) : null}
        <MailIdentityAvatar identity={identity} active={active} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span
              className={`min-w-0 flex-1 truncate text-sm ${
                unread
                  ? "font-semibold text-foreground"
                  : "font-medium text-foreground/85"
              }`}
              title={address}
            >
              {highlight(name)}
            </span>
            {fresh ? (
              <span className="shrink-0 rounded-full bg-primary px-1.5 py-px text-[10px] leading-4 font-semibold text-primary-foreground">
                新
              </span>
            ) : null}
            <span
              className={`shrink-0 text-[11px] tabular-nums ${unread ? "font-medium text-primary" : "text-muted-foreground"}`}
            >
              {formatListTime(message.receivedAt)}
            </span>
          </div>
          <div className="mt-0.5 flex items-center gap-1.5">
            {unread ? (
              <span className="size-1.5 shrink-0 rounded-full bg-primary" />
            ) : null}
            <span
              className={`truncate text-[13px] ${unread ? "font-medium text-foreground" : "text-foreground/75"}`}
            >
              {highlight(message.subject || "(无主题)")}
            </span>
          </div>
          {showMailbox ? (
            <div className="mt-1 flex min-w-0 items-center gap-1">
              <MailboxChip address={message.mailbox ?? ""} />
              {mailboxLabels
                .get(message.mailbox ?? "")
                ?.tags?.slice(0, 1)
                .map((tag) => <TagChip key={tag} tag={tag} />)}
            </div>
          ) : null}
          <div className="mt-1 flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {highlight(message.preview || "暂无摘要")}
            </span>
            {message.verificationCode ? (
              // 列表里直接点验证码即可复制，不用打开邮件（不触发选中邮件）
              <span
                role="button"
                tabIndex={0}
                title="点击复制验证码"
                onClick={(event) => {
                  event.stopPropagation()
                  void copyCode(message.verificationCode ?? "")
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault()
                    event.stopPropagation()
                    void copyCode(message.verificationCode ?? "")
                  }
                }}
                className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold transition ${
                  copiedCode === message.verificationCode
                    ? "bg-emerald-500 text-white"
                    : "bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/25 hover:ring-1 hover:ring-emerald-500/40 dark:text-emerald-300"
                }`}
              >
                {copiedCode === message.verificationCode ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <KeyRound className="h-3 w-3" />
                )}
                {copiedCode === message.verificationCode
                  ? "已复制"
                  : message.verificationCode}
              </span>
            ) : null}
          </div>
        </div>
      </button>
    )
  }

  const listPane = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="border-b border-border p-3">
        <div className="grid gap-2">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <MailboxPicker
              mailboxes={mailboxes}
              value={currentMailbox}
              onChange={pickMailbox}
              unreadByMailbox={unreadByMailbox}
              allOption={pickerAllOption}
              placeholder={mailboxesLoading ? "邮箱加载中..." : "选择邮箱"}
            />
            <div className="flex items-center gap-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    className="rounded-xl"
                    onClick={handleCopyMailbox}
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={8}>
                  复制当前邮箱地址
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    className="rounded-xl"
                    onClick={() => void handleRefreshCurrentMailbox()}
                  >
                    <RefreshCw className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={8}>
                  刷新
                  {activeTab === "all"
                    ? "全部收件"
                    : activeTab === "inbox"
                      ? "当前收件箱"
                      : "发件箱"}
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="outline"
                    size="icon"
                    className="rounded-xl"
                    onClick={() => setMailboxDialogOpen(true)}
                  >
                    <Settings2 className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={8}>
                  打开邮箱设置
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>
        <Tabs
          className="mt-3"
          value={activeTab}
          onValueChange={(value) => changeTab(value as MailTab)}
        >
          <TabsList className="grid w-full grid-cols-3 rounded-xl bg-secondary">
            <TabsTrigger value="all" className="gap-1.5 rounded-lg">
              全部
              {recentUnreadCount > 0 ? (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-foreground">
                  {recentUnreadCount > 99 ? "99+" : recentUnreadCount}
                </span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="inbox" className="gap-1.5 rounded-lg">
              收件
              {inboxUnreadCount > 0 ? (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary/80 px-1 text-[10px] leading-none font-semibold text-primary-foreground">
                  {inboxUnreadCount > 99 ? "99+" : inboxUnreadCount}
                </span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="sent" className="rounded-lg">
              发件
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {activeTab !== "sent" ? (
          <div className="mt-2.5 flex items-center gap-1.5">
            {activeTab === "all" && mailboxes.length > 1 ? (
              <div className="inline-flex shrink-0 rounded-lg bg-secondary p-0.5">
                {(
                  [
                    {
                      mode: "timeline",
                      icon: <List className="h-3.5 w-3.5" />,
                      label: "按时间",
                    },
                    {
                      mode: "grouped",
                      icon: <Layers className="h-3.5 w-3.5" />,
                      label: "按邮箱分组",
                    },
                  ] as const
                ).map((item) => (
                  <Tooltip key={item.mode}>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={() => changeListMode(item.mode)}
                        aria-label={item.label}
                        className={`flex size-6 items-center justify-center rounded-md transition ${
                          listMode === item.mode
                            ? "bg-background text-foreground shadow-sm"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {item.icon}
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={6}>
                      {item.label}
                    </TooltipContent>
                  </Tooltip>
                ))}
              </div>
            ) : null}
            {showGrouped && domainGroups.length > 0 ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={toggleAllDomains}
                    aria-label={
                      allDomainsCollapsed ? "全部展开" : "按尾缀全部折叠"
                    }
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-border px-1.5 text-[11px] text-muted-foreground transition hover:bg-muted hover:text-foreground"
                  >
                    {allDomainsCollapsed ? (
                      <ChevronsUpDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronsDownUp className="h-3.5 w-3.5" />
                    )}
                    {allDomainsCollapsed ? "展开" : "折叠"}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  {allDomainsCollapsed ? "展开全部尾缀" : "按邮箱尾缀一键折叠"}
                </TooltipContent>
              </Tooltip>
            ) : null}
            <span className="min-w-0 flex-1 truncate px-1 text-[11px] text-muted-foreground">
              {activeTab === "all"
                ? recentUnreadCount > 0
                  ? `${unreadMailboxes.length} 个邮箱共 ${recentUnreadCount} 封未读`
                  : "所有邮箱都已读"
                : inboxUnreadCount > 0
                  ? `这个邮箱有 ${inboxUnreadCount} 封未读`
                  : "这个邮箱没有未读邮件"}
            </span>
            {(activeTab === "all" ? recentUnreadCount : inboxUnreadCount) >
            0 ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 gap-1 rounded-lg px-2 text-[11px]"
                    disabled={markingRead}
                    onClick={() =>
                      void handleMarkAllRead(
                        activeTab === "all" ? undefined : currentMailbox
                      )
                    }
                  >
                    {markingRead ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCheck className="h-3.5 w-3.5" />
                    )}
                    全部已读
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  {activeTab === "all"
                    ? "把所有邮箱的未读邮件标为已读"
                    : "把这个邮箱的未读邮件标为已读"}
                </TooltipContent>
              </Tooltip>
            ) : null}
          </div>
        ) : null}
        {activeTab === "all" && unreadMailboxes.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(showAllUnreadChips
              ? unreadMailboxes
              : unreadMailboxes.slice(0, 5)
            ).map(([address, count]) => {
              const hue = identityHue(address)
              return (
                <button
                  key={address}
                  type="button"
                  title={`${address} · ${count} 封未读，点击查看`}
                  onClick={() => focusMailbox(address)}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-[11px] font-medium text-foreground/85 transition hover:border-primary/40 hover:bg-primary/5"
                >
                  <span
                    className="size-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: `oklch(0.66 0.15 ${hue})` }}
                  />
                  <span className="max-w-[120px] truncate">
                    {address.split("@")[0]}
                  </span>
                  <span className="shrink-0 font-semibold text-primary">
                    {count}
                  </span>
                </button>
              )
            })}
            {unreadMailboxes.length > 5 ? (
              <button
                type="button"
                onClick={() => setShowAllUnreadChips((value) => !value)}
                className="rounded-full px-2 py-0.5 text-[11px] text-muted-foreground transition hover:bg-muted hover:text-foreground"
              >
                {showAllUnreadChips
                  ? "收起"
                  : `+${unreadMailboxes.length - 5} 个`}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {latestCodeMessage && dismissedCodeId !== latestCodeMessage.id ? (
        <div className="border-b border-border px-3 py-2">
          <div className="group flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-gradient-to-r from-emerald-500/12 to-emerald-500/[0.03] py-1.5 pr-1 pl-2">
            <button
              type="button"
              onClick={() =>
                void copyCode(latestCodeMessage.verificationCode ?? "")
              }
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
              title="点击复制最新验证码"
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                {copiedCode === latestCodeMessage.verificationCode ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <KeyRound className="h-3.5 w-3.5" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-mono text-base leading-5 font-semibold tracking-[0.18em] text-emerald-700 dark:text-emerald-200">
                  {copiedCode === latestCodeMessage.verificationCode
                    ? "已复制"
                    : latestCodeMessage.verificationCode}
                </span>
                <span className="block truncate text-[10px] leading-4 text-muted-foreground">
                  {splitIdentity(latestCodeMessage.sender).name}
                  {latestCodeMessage.mailbox
                    ? ` → ${latestCodeMessage.mailbox.split("@")[0]}`
                    : ""}{" "}
                  ·{" "}
                  {latestCodeMinutes === 0
                    ? "刚刚"
                    : `${latestCodeMinutes} 分钟前`}
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => setDismissedCodeId(latestCodeMessage.id)}
              className="rounded-md p-1 text-muted-foreground opacity-60 transition hover:bg-muted hover:opacity-100"
              aria-label="隐藏最新验证码"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      <div className="min-h-0 w-full min-w-0 flex-1 overflow-x-hidden overflow-y-auto">
        {(
          activeTab === "all"
            ? !mailboxesLoading && mailboxes.length === 0
            : !currentMailbox
        ) ? (
          <EmptyState
            icon={<Mail className="h-6 w-6" />}
            title={activeTab === "all" ? "还没有邮箱" : "还没有选择邮箱"}
            description="先创建一个邮箱地址，新邮件会自动出现在这里。"
            action={
              <Button
                size="sm"
                className="rounded-xl"
                onClick={() => navigate("/create")}
              >
                <Sparkles className="h-4 w-4" />
                创建邮箱
              </Button>
            }
          />
        ) : listQuery.isLoading ? (
          <MessageListSkeleton />
        ) : listQuery.isError ? (
          <EmptyState
            icon={<RefreshCw className="h-6 w-6" />}
            title="加载失败"
            description={getErrorMessage(listQuery.error, "请稍后重试")}
            action={
              <Button
                size="sm"
                variant="outline"
                className="rounded-xl"
                onClick={() => void listQuery.refetch()}
              >
                重新加载
              </Button>
            }
          />
        ) : visibleMessages.length === 0 ? (
          <EmptyState
            icon={
              search.trim() ? (
                <Search className="h-6 w-6" />
              ) : isInbox ? (
                <Inbox className="h-6 w-6" />
              ) : (
                <Send className="h-6 w-6" />
              )
            }
            title={
              search.trim()
                ? "没有匹配的邮件"
                : activeTab === "all"
                  ? "还没有收到邮件"
                  : activeTab === "inbox"
                    ? "收件箱是空的"
                    : "还没有发出过邮件"
            }
            description={
              search.trim()
                ? `没有找到包含「${search.trim()}」的邮件`
                : isInbox
                  ? activeTab === "all"
                    ? "名下所有邮箱的新邮件都会汇总在这里，每 10 秒刷新一次。"
                    : "新邮件会自动出现在这里，每 10 秒刷新一次。"
                  : undefined
            }
            action={
              activeTab === "inbox" && !search.trim() ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="rounded-xl"
                  onClick={handleCopyMailbox}
                >
                  <Copy className="h-4 w-4" />
                  复制邮箱地址
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="flex w-full max-w-full min-w-0 flex-col gap-0.5 p-2">
            {isSearching && activeTab !== "sent" ? (
              <div className="flex items-center gap-2 px-2 pt-0.5 pb-1.5 text-[11px] text-muted-foreground">
                {searchQuery.isFetching ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Search className="h-3 w-3" />
                )}
                <span className="min-w-0 flex-1 truncate">
                  {activeTab === "all" ? "在全部邮箱中" : "在当前邮箱中"}找到{" "}
                  <span className="font-semibold text-foreground">
                    {visibleMessages.length}
                  </span>{" "}
                  封含「{searchKeyword}」的邮件
                  {searchMailboxCount > 1 ? (
                    <>
                      ，分布在{" "}
                      <span className="font-semibold text-foreground">
                        {searchMailboxCount}
                      </span>{" "}
                      个邮箱
                    </>
                  ) : null}
                </span>
                {activeTab !== "inbox" && searchMailboxCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        sessionStorage.setItem(
                          MAIL_SEARCH_HANDOFF_KEY,
                          searchKeyword
                        )
                      } catch {
                        // ignore
                      }
                      navigate("/mailboxes")
                    }}
                    className="shrink-0 rounded px-1 font-medium text-primary hover:underline"
                    title="列出所有收到过包含这个关键字的邮件的邮箱，可批量复制、打标签"
                  >
                    按邮箱查看
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="shrink-0 rounded px-1 text-primary hover:underline"
                >
                  清除
                </button>
              </div>
            ) : null}
            {showGrouped
              ? domainGroups.map((domainGroup) => {
                  const domainCollapsed = collapsedDomains.includes(
                    domainGroup.domain
                  )
                  return (
                    <div key={domainGroup.domain} className="mb-1.5">
                      <button
                        type="button"
                        onClick={() => toggleDomain(domainGroup.domain)}
                        className="sticky top-0 z-10 flex w-full items-center gap-2 rounded-lg border border-border/70 bg-[color-mix(in_oklab,var(--color-muted)_70%,var(--color-background))] px-2 py-1.5 text-left backdrop-blur"
                        title={
                          domainCollapsed
                            ? "展开这个尾缀下的邮箱"
                            : "折叠这个尾缀下的邮箱"
                        }
                      >
                        {domainCollapsed ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        )}
                        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground">
                          @{domainGroup.domain}
                        </span>
                        <span className="shrink-0 text-[10px] text-muted-foreground">
                          {domainGroup.groups.length} 个邮箱
                        </span>
                        {domainGroup.unread > 0 ? (
                          <span className="shrink-0 rounded-full bg-primary px-1.5 text-[10px] leading-4 font-semibold text-primary-foreground">
                            {domainGroup.unread}
                          </span>
                        ) : null}
                        <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                          {domainGroup.count}
                        </span>
                      </button>
                      {domainCollapsed
                        ? null
                        : domainGroup.groups.map((group) => {
                            const isCollapsed = collapsedGroups.includes(
                              group.address
                            )
                            const groupLocal = group.address.split("@")[0]
                            return (
                              <div
                                key={group.address}
                                className="mt-0.5 ml-2 border-l border-border/70 pl-1.5"
                              >
                                <button
                                  type="button"
                                  onClick={() => toggleGroup(group.address)}
                                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-muted/60"
                                >
                                  {isCollapsed ? (
                                    <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                                  ) : (
                                    <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
                                  )}
                                  <span
                                    className="size-2 shrink-0 rounded-full"
                                    style={{
                                      backgroundColor: `oklch(0.66 0.15 ${identityHue(group.address)})`,
                                    }}
                                  />
                                  <span
                                    className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground"
                                    title={group.address}
                                  >
                                    {groupLocal}
                                  </span>
                                  {group.unread > 0 ? (
                                    <span className="shrink-0 rounded-full bg-primary/12 px-1.5 text-[10px] leading-4 font-semibold text-primary">
                                      {group.unread}
                                    </span>
                                  ) : null}
                                  <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                                    {group.items.length}
                                  </span>
                                </button>
                                {isCollapsed
                                  ? null
                                  : group.items.map((message) =>
                                      renderMessageRow(message, true)
                                    )}
                              </div>
                            )
                          })}
                    </div>
                  )
                })
              : visibleMessages.map((message) => renderMessageRow(message))}
          </div>
        )}
      </div>

      <div className="border-t border-border px-4 py-3">
        <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
          <span className="truncate">
            {quota
              ? quota.limit < 0
                ? `已启用 ${quota.used} 个邮箱 · 不限量`
                : `${quota.used}/${quota.limit} 个邮箱已启用`
              : quotaLoading
                ? "邮箱配额加载中..."
                : "暂无配额信息"}
          </span>
          <span className="shrink-0">
            {activeTab === "all"
              ? `最近 ${visibleMessages.length} 封`
              : `${visibleMessages.length} 封`}
          </span>
        </div>
      </div>
    </div>
  )

  return (
    <AppShell
      currentRoute="/app"
      headerLeading={
        <>
          <Button
            variant="outline"
            size="icon"
            className="hidden rounded-xl md:inline-flex"
            onClick={() => setDesktopListCollapsed((value) => !value)}
          >
            <MenuIcon className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="relative rounded-xl md:hidden"
            onClick={() => setMobileListOpen(true)}
            aria-label="打开邮件列表"
          >
            <Inbox className="h-4 w-4" />
            {unreadCount > 0 ? (
              <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            ) : null}
          </Button>
        </>
      }
      headerContent={
        <div className="flex w-full items-center gap-2 md:max-w-[660px]">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchInputRef}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
                setQuickIndex(-1)
              }}
              onFocus={() => setSearchFocused(true)}
              onBlur={() =>
                window.setTimeout(() => setSearchFocused(false), 120)
              }
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  if (search) setSearch("")
                  else event.currentTarget.blur()
                  return
                }
                if (!quickMenuOpen) return
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault()
                  const step = event.key === "ArrowDown" ? 1 : -1
                  setQuickIndex(
                    (activeQuickIndex + step + quickActions.length) %
                      quickActions.length
                  )
                } else if (event.key === "Enter") {
                  event.preventDefault()
                  void runQuickAction(activeQuickIndex)
                }
              }}
              placeholder={
                canQuickCreate ? "搜索邮件，或输入名称快速创建邮箱" : "搜索邮件"
              }
              className="workspace-search h-10 rounded-2xl border-border pr-10 pl-9"
            />
            <kbd className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded-md border border-border bg-muted px-1.5 font-mono text-[10px] text-muted-foreground md:block">
              /
            </kbd>
            {quickMenuOpen ? (
              <div className="absolute inset-x-0 top-[calc(100%+6px)] z-[70] animate-in overflow-hidden rounded-2xl border border-border bg-popover p-1.5 text-popover-foreground shadow-[0_18px_40px_color-mix(in_oklab,var(--color-foreground)_14%,transparent)] duration-150 fade-in-0 slide-in-from-top-1">
                {quickActions.map((action, index) => {
                  const active = index === activeQuickIndex
                  return (
                    <button
                      key={action.key}
                      type="button"
                      disabled={quickBusy}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setQuickIndex(index)}
                      onClick={() => void runQuickAction(index)}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm transition ${
                        active
                          ? "bg-primary/10 text-foreground"
                          : "text-foreground/85"
                      }`}
                    >
                      <span
                        className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${
                          action.kind === "search"
                            ? "bg-muted text-muted-foreground"
                            : "bg-primary/12 text-primary"
                        }`}
                      >
                        {action.kind === "search" ? (
                          <Search className="h-3.5 w-3.5" />
                        ) : action.kind === "create" ? (
                          <Plus className="h-3.5 w-3.5" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {action.kind === "search" ? (
                          <>
                            搜索「
                            <span className="font-medium">{action.label}</span>
                            」
                            <span className="ml-1.5 text-xs text-muted-foreground">
                              {visibleMessages.length} 封匹配
                            </span>
                          </>
                        ) : action.kind === "create" ? (
                          <>
                            创建{" "}
                            <span className="font-mono font-medium">
                              {action.label}
                            </span>
                          </>
                        ) : (
                          action.label
                        )}
                      </span>
                      {active ? (
                        quickBusy && action.kind !== "search" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                        ) : (
                          <kbd className="rounded-md border border-border bg-muted px-1.5 font-mono text-[10px] text-muted-foreground">
                            Enter
                          </kbd>
                        )
                      ) : null}
                    </button>
                  )
                })}
                <div className="mt-1 border-t border-border px-3 pt-2 pb-1 text-[11px] text-muted-foreground">
                  ↑↓ 选择 · Enter 执行 · 创建后自动复制地址
                </div>
              </div>
            ) : null}
          </div>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant={mini.isOpen ? "default" : "outline"}
                size="icon"
                className="size-10 shrink-0 rounded-2xl"
                onClick={() => void toggleMiniWindow()}
                aria-label="置顶小窗"
              >
                <PictureInPicture2 className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {mini.isOpen
                ? "关闭置顶小窗"
                : mini.pinned
                  ? "弹出置顶小窗：浮在所有窗口上面，验证码一点就复制"
                  : "弹出收件小窗口"}
            </TooltipContent>
          </Tooltip>
        </div>
      }
      accountMenuExtra={
        <>
          <AccountMenuToggle
            icon={<MessageSquareDot />}
            label="新邮件小窗"
            description="右下角弹出收件邮箱和验证码"
            checked={alertSettings.popup}
            onToggle={() =>
              updateAlertSettings({ popup: !alertSettings.popup })
            }
          />
          <AccountMenuToggle
            icon={<ClipboardCheck />}
            label="自动复制验证码"
            description="页面在前台时收到验证码直接复制"
            checked={alertSettings.autoCopy}
            onToggle={() =>
              updateAlertSettings({ autoCopy: !alertSettings.autoCopy })
            }
          />
          <AccountMenuToggle
            icon={<Volume2 />}
            label="提示音"
            description="收到新邮件时响一声"
            checked={alertSettings.sound}
            onToggle={() => {
              const next = !alertSettings.sound
              updateAlertSettings({ sound: next })
              if (next) playMailChime(true)
            }}
          />
          <AccountMenuToggle
            icon={<Bell />}
            label="系统通知"
            description={
              notifyState === "denied"
                ? "浏览器已拒绝，需在网站设置里允许"
                : notifyState === "unsupported"
                  ? "当前浏览器不支持"
                  : "页面在后台时弹出系统通知"
            }
            checked={notifyState === "on"}
            onToggle={() => void toggleNotify()}
          />
        </>
      }
    >
      <NewMailPopups
        items={popups}
        onOpen={openPopupMessage}
        onDismiss={(id) =>
          setPopups((current) => current.filter((item) => item.id !== id))
        }
        onDismissAll={() => setPopups([])}
      />
      {mini.container && mini.win ? (
        <MiniMailWindow
          container={mini.container}
          win={mini.win}
          messages={(liveInbox ?? []).map((message) => ({
            ...message,
            tags: message.mailbox
              ? mailboxLabels.get(message.mailbox)?.tags
              : undefined,
          }))}
          freshIds={freshIds}
          onOpen={openPopupMessage}
        />
      ) : null}
      {collapsedPreview && typeof document !== "undefined"
        ? createPortal(
            <div
              className={`pointer-events-none fixed z-[90] w-72 -translate-y-1/2 rounded-2xl border border-border bg-popover/96 p-3 text-popover-foreground shadow-[0_18px_40px_color-mix(in_oklab,var(--color-foreground)_14%,transparent)] backdrop-blur-xl transition-[top,left,opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[top,left,opacity,transform] ${
                collapsedPreview.visible
                  ? "translate-x-0 opacity-100"
                  : "translate-x-2 opacity-0"
              }`}
              style={{
                top: `${collapsedPreview.top}px`,
                left: `${collapsedPreview.left}px`,
              }}
            >
              <div className="space-y-1.5">
                <p className="truncate text-sm leading-6 text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {isInbox ? "发件人：" : "收件人："}
                  </span>
                  <span className="text-foreground">
                    {collapsedPreview.identity}
                  </span>
                </p>
                <p className="truncate text-sm leading-6 text-muted-foreground">
                  <span className="font-medium text-foreground">主题：</span>
                  <span className="text-foreground">
                    {collapsedPreview.subject}
                  </span>
                </p>
                <p className="truncate text-sm leading-6 text-muted-foreground">
                  <span className="font-medium text-foreground">正文：</span>
                  <span className="text-foreground">
                    {collapsedPreview.preview}
                  </span>
                </p>
              </div>
            </div>,
            document.body
          )
        : null}
      {composeOpen && typeof document !== "undefined"
        ? createPortal(
            <div className="pointer-events-none fixed inset-0 z-[85]">
              <div
                role="dialog"
                aria-modal="false"
                aria-labelledby="compose-panel-title"
                onKeyDown={(event) => {
                  if (
                    (event.metaKey || event.ctrlKey) &&
                    event.key === "Enter"
                  ) {
                    event.preventDefault()
                    if (canCompose) void handleCompose()
                  }
                  if (event.key === "Escape") setComposeOpen(false)
                }}
                className="pointer-events-auto absolute inset-x-3 bottom-3 flex max-h-[78vh] animate-in flex-col overflow-hidden rounded-2xl border border-border bg-popover text-card-foreground shadow-[0_24px_80px_color-mix(in_oklab,var(--color-foreground)_16%,transparent)] duration-300 fade-in-0 slide-in-from-bottom-6 md:inset-x-auto md:right-6 md:bottom-24 md:w-[min(34rem,calc(100vw-3rem))] md:rounded-2xl md:slide-in-from-bottom-5 md:slide-in-from-right-5"
              >
                <div className="flex items-center justify-between border-b border-border px-4 py-3">
                  <div className="min-w-0">
                    <div
                      id="compose-panel-title"
                      className="truncate text-sm font-semibold text-foreground"
                    >
                      新建邮件
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      Ctrl / ⌘ + Enter 快速发送
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="rounded-xl text-muted-foreground"
                      onClick={() => setComposeOpen(false)}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <div className="grid gap-3 border-b border-border px-4 py-4">
                  <div className="grid gap-1.5">
                    <div className="text-xs font-medium text-muted-foreground">
                      收件人
                    </div>
                    <Input
                      value={composeTo}
                      onChange={(event) => setComposeTo(event.target.value)}
                      placeholder="name@example.com"
                      autoFocus
                      aria-invalid={
                        composeTo.trim().length > 0 && !composeToValid
                      }
                      className="h-10 rounded-xl"
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <div className="text-xs font-medium text-muted-foreground">
                      标题
                    </div>
                    <Input
                      value={composeSubject}
                      onChange={(event) =>
                        setComposeSubject(event.target.value)
                      }
                      placeholder="输入邮件标题"
                      className="h-10 rounded-xl"
                    />
                  </div>
                </div>

                <div className="min-h-0 flex-1 px-4 py-4">
                  <div className="mb-1.5 text-xs font-medium text-muted-foreground">
                    正文
                  </div>
                  <Textarea
                    value={composeBody}
                    onChange={(event) => setComposeBody(event.target.value)}
                    placeholder="输入邮件正文..."
                    className="h-full min-h-[220px] resize-none rounded-xl"
                  />
                </div>

                <div className="flex items-center justify-between border-t border-border px-4 py-3">
                  <div className="min-w-0 truncate text-xs text-muted-foreground">
                    发件人{" "}
                    <span className="font-medium text-foreground">
                      {composeSender || "未选择邮箱"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="rounded-xl"
                      onClick={() => setComposeOpen(false)}
                    >
                      关闭
                    </Button>
                    <Button
                      type="button"
                      className="rounded-xl"
                      onClick={handleCompose}
                      disabled={!canCompose}
                    >
                      {composeSending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                      {composeSending ? "发送中..." : "发送"}
                    </Button>
                  </div>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div
            className={`workspace-panel-soft relative z-20 hidden min-h-0 min-w-0 shrink-0 border-r border-border transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:block ${
              desktopListCollapsed ? "w-[76px]" : "w-[320px]"
            } ${desktopListCollapsed ? "overflow-visible" : "overflow-hidden"}`}
          >
            {desktopListCollapsed ? (
              collapsedRail
            ) : (
              <div className="flex h-full min-h-0 min-w-0 animate-in flex-col duration-300 fade-in-0 slide-in-from-left-2">
                {listPane}
              </div>
            )}
          </div>

          <div className="relative z-0 min-w-0 flex-1 overflow-hidden p-2 md:p-3">
            <div className={`${panelClassName()} flex h-full min-h-0 flex-col`}>
              {!selectedEmailDetail ? (
                <EmptyState
                  icon={<MailOpen className="h-6 w-6" />}
                  title={
                    currentMailbox ? "选择一封邮件开始阅读" : "先创建一个邮箱"
                  }
                  description={
                    currentMailbox
                      ? `当前邮箱：${currentMailbox}`
                      : "生成后即可用这个地址接收验证码和通知邮件。"
                  }
                  action={
                    currentMailbox ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="rounded-xl"
                        onClick={handleCopyMailbox}
                      >
                        <Copy className="h-4 w-4" />
                        复制邮箱地址
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        className="rounded-xl"
                        onClick={() => navigate("/create")}
                      >
                        <Sparkles className="h-4 w-4" />
                        创建邮箱
                      </Button>
                    )
                  }
                />
              ) : (
                <>
                  {/* 头部：主题 + 发件人 + 操作 */}
                  <div className="border-b border-border px-4 pt-4 pb-4 md:px-6 md:pt-5">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                      <h2 className="min-w-0 flex-1 text-lg leading-snug font-semibold tracking-tight text-foreground md:text-xl">
                        {selectedEmailDetail.subject || "(无主题)"}
                      </h2>
                      <div className="-ml-2 flex shrink-0 flex-wrap items-center gap-1 sm:ml-0">
                        {isInbox && canSendMail ? (
                          <>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="rounded-xl"
                                  onClick={() => openReplyOrForward("reply")}
                                  aria-label="回复"
                                >
                                  <Reply className="h-4 w-4" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent side="bottom" sideOffset={8}>
                                回复
                              </TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="rounded-xl"
                                  onClick={() => openReplyOrForward("forward")}
                                  aria-label="转发"
                                >
                                  <Forward className="h-4 w-4" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent side="bottom" sideOffset={8}>
                                转发
                              </TooltipContent>
                            </Tooltip>
                          </>
                        ) : null}
                        {unsubscribe ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 rounded-xl px-2.5 text-xs"
                                disabled={unsubscribing}
                                onClick={handleUnsubscribe}
                                aria-label="退订"
                              >
                                {unsubscribing ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <MailMinus className="h-3.5 w-3.5" />
                                )}
                                退订
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" sideOffset={8}>
                              {unsubscribe.oneClick
                                ? "一键退订"
                                : "退订（打开退订页面）"}
                            </TooltipContent>
                          </Tooltip>
                        ) : null}
                        {isInbox ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="rounded-xl"
                                onClick={() => setHeadersOpen(true)}
                                aria-label="查看邮件头"
                              >
                                <FileCode2 className="h-4 w-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" sideOffset={8}>
                              查看邮件头
                            </TooltipContent>
                          </Tooltip>
                        ) : null}
                        {isInbox ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="rounded-xl"
                                onClick={handleDownloadCurrent}
                              >
                                <Download className="h-4 w-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" sideOffset={8}>
                              下载原始邮件 (.eml)
                            </TooltipContent>
                          </Tooltip>
                        ) : null}
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="rounded-xl text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              onClick={handleDeleteCurrentMessage}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent side="bottom" sideOffset={8}>
                            {isInbox ? "删除邮件" : "删除发送记录"}
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center gap-3">
                      <MailIdentityAvatar
                        identity={
                          (isInbox
                            ? selectedEmailDetail?.sender
                            : selectedEmailDetail?.recipients) ?? ""
                        }
                        size="lg"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="truncate text-sm font-semibold text-foreground">
                            {splitIdentity(
                              (isInbox
                                ? selectedEmailDetail?.sender
                                : selectedEmailDetail?.recipients) ?? ""
                            ).name || "未知"}
                          </span>
                          <span className="truncate text-xs text-muted-foreground">
                            {
                              splitIdentity(
                                (isInbox
                                  ? selectedEmailDetail?.sender
                                  : selectedEmailDetail?.recipients) ?? ""
                              ).address
                            }
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-xs text-muted-foreground">
                          {selectedEmailDetail.receivedAt
                            ? formatDetailTime(selectedEmailDetail.receivedAt)
                            : "--"}
                        </div>
                      </div>
                      {canShowHtml && detailView === "html" ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant={
                                previewWidth === "mobile"
                                  ? "secondary"
                                  : "ghost"
                              }
                              size="icon"
                              className="size-8 shrink-0 rounded-lg"
                              onClick={() =>
                                setPreviewWidth((value) =>
                                  value === "mobile" ? "full" : "mobile"
                                )
                              }
                              aria-label="切换手机宽度预览"
                            >
                              <Smartphone
                                className={`h-4 w-4 ${previewWidth === "mobile" ? "text-primary" : ""}`}
                              />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent side="bottom" sideOffset={8}>
                            {previewWidth === "mobile"
                              ? "恢复桌面宽度"
                              : "按手机宽度预览"}
                          </TooltipContent>
                        </Tooltip>
                      ) : null}
                      {canShowHtml ? (
                        <Tabs
                          value={detailView}
                          onValueChange={(value) =>
                            setDetailView(value as "text" | "html")
                          }
                        >
                          <TabsList className="h-8 rounded-lg bg-secondary">
                            <TabsTrigger
                              value="html"
                              className="rounded-md px-2.5 text-xs"
                            >
                              网页
                            </TabsTrigger>
                            <TabsTrigger
                              value="text"
                              className="rounded-md px-2.5 text-xs"
                            >
                              纯文本
                            </TabsTrigger>
                          </TabsList>
                        </Tabs>
                      ) : null}
                    </div>

                    {/* 收件 / 发件邮箱地址：聚合视图下尤其需要知道这封信是发到哪个邮箱的 */}
                    <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-border bg-secondary/50 px-3 py-2">
                      <span className="shrink-0 text-[11px] font-medium text-muted-foreground">
                        {isInbox ? "收件邮箱" : "发件邮箱"}
                      </span>
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{
                          backgroundColor: `oklch(0.68 0.14 ${identityHue(detailMailbox || "-")})`,
                        }}
                      />
                      <span
                        className="min-w-0 flex-1 truncate font-mono text-[13px] font-medium text-foreground"
                        title={detailMailbox}
                      >
                        {detailMailbox || "--"}
                      </span>
                      {mailboxLabels.get(detailMailbox)?.tags?.map((tag) => <TagChip key={tag} tag={tag} />)}
                      {mailboxLabels.get(detailMailbox)?.note ? (
                        <span
                          className="hidden max-w-[220px] truncate text-[11.5px] text-muted-foreground lg:inline"
                          title={mailboxLabels.get(detailMailbox)?.note ?? ""}
                        >
                          {mailboxLabels.get(detailMailbox)?.note?.split("\n")[0]}
                        </span>
                      ) : null}
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 rounded-lg px-2 text-xs"
                          disabled={!detailMailbox}
                          onClick={() => void handleCopyAddress(detailMailbox)}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">复制</span>
                        </Button>
                        {isInbox &&
                        detailMailbox &&
                        session?.role !== "mailbox" &&
                        session?.role !== "guest" ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 rounded-lg px-2 text-xs"
                            onClick={() => openShare(detailMailbox)}
                          >
                            <Link2 className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">分享</span>
                          </Button>
                        ) : null}
                        {activeTab === "all" && detailMailbox ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 rounded-lg px-2 text-xs"
                            onClick={() => focusMailbox(detailMailbox)}
                          >
                            <Inbox className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">只看此邮箱</span>
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    {selectedEmailDetail.verificationCode ? (
                      <button
                        type="button"
                        onClick={handleCopyVerificationCode}
                        className="group mt-4 flex w-full items-center justify-between gap-3 rounded-2xl border border-emerald-500/25 bg-gradient-to-r from-emerald-500/10 via-emerald-500/5 to-transparent px-4 py-3 text-left transition hover:border-emerald-500/40 hover:from-emerald-500/15"
                      >
                        <div className="flex items-center gap-3">
                          <div className="flex size-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                            <KeyRound className="h-4 w-4" />
                          </div>
                          <div>
                            <div className="text-[11px] font-medium tracking-[0.14em] text-emerald-700/80 uppercase dark:text-emerald-300/80">
                              验证码
                            </div>
                            <div
                              className={`font-mono font-semibold break-all text-emerald-700 dark:text-emerald-200 ${
                                selectedEmailDetail.verificationCode.length > 8
                                  ? "text-xl tracking-[0.12em]"
                                  : "text-2xl tracking-[0.28em]"
                              }`}
                            >
                              {selectedEmailDetail.verificationCode}
                            </div>
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1.5 rounded-lg bg-background/70 px-2.5 py-1.5 text-xs font-medium text-foreground shadow-sm ring-1 ring-border transition group-hover:bg-background">
                          <Copy className="h-3.5 w-3.5" />
                          点击复制
                        </span>
                      </button>
                    ) : null}
                  </div>

                  {/* 防追踪提示：默认拦截远程图片，追踪像素始终移除 */}
                  {isInbox &&
                  canShowHtml &&
                  detailView === "html" &&
                  remoteInfo.total > 0 ? (
                    imagesAllowed ? (
                      remoteInfo.trackers > 0 ? (
                        <div className="flex items-center gap-2 border-b border-border bg-emerald-500/[0.06] px-4 py-1.5 text-[11px] text-emerald-700 md:px-6 dark:text-emerald-300">
                          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                          已显示图片，{remoteInfo.trackers} 个追踪像素仍被移除
                        </div>
                      ) : null
                    ) : (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-amber-500/[0.07] px-4 py-2 text-xs md:px-6">
                        <span className="flex min-w-0 flex-1 items-center gap-2 text-amber-800 dark:text-amber-200">
                          <ImageOff className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            已拦截 {remoteInfo.total} 个远程资源
                            {remoteInfo.trackers > 0
                              ? `（含 ${remoteInfo.trackers} 个追踪像素）`
                              : ""}
                            ，防止发件人知道你已打开邮件
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 rounded-lg px-2 text-xs"
                            onClick={() =>
                              setAllowImagesFor(selectedEmailDetail.id)
                            }
                          >
                            显示图片
                          </Button>
                          {senderAddress ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 rounded-lg px-2 text-xs"
                              onClick={trustSender}
                            >
                              总是信任此发件人
                            </Button>
                          ) : null}
                        </span>
                      </div>
                    )
                  ) : null}

                  {/* 正文 */}
                  <div className="relative min-h-0 flex-1">
                    {detailLoading ? (
                      <div className="absolute inset-x-0 top-0 z-10 h-0.5 overflow-hidden bg-primary/10">
                        <div className="h-full w-1/3 animate-[loading-bar_1s_ease-in-out_infinite] bg-primary" />
                      </div>
                    ) : null}
                    {detailView === "html" && canShowHtml ? (
                      <div
                        className={`h-full min-h-0 ${
                          previewWidth === "mobile"
                            ? "flex justify-center overflow-hidden rounded-b-2xl bg-muted/60 p-3"
                            : ""
                        }`}
                      >
                        <iframe
                          title={selectedEmailDetail.subject || "email-preview"}
                          srcDoc={emailSrcDoc}
                          // 不给 allow-scripts / allow-same-origin：邮件中的脚本无法执行，也无法以本站身份调用接口
                          sandbox="allow-popups allow-popups-to-escape-sandbox"
                          referrerPolicy="no-referrer"
                          className={
                            previewWidth === "mobile"
                              ? "h-full w-[390px] max-w-full rounded-[28px] border-[6px] border-foreground/80 bg-white shadow-xl"
                              : "h-full min-h-0 w-full rounded-b-2xl bg-white"
                          }
                        />
                      </div>
                    ) : (
                      <ScrollArea className="h-full">
                        <div className="px-4 py-5 text-[14px] leading-7 break-words whitespace-pre-wrap text-foreground/85 md:px-6">
                          {selectedEmailDetail.content?.trim() ||
                            (detailLoading
                              ? "正在加载邮件内容..."
                              : "这封邮件没有纯文本内容。")}
                        </div>
                      </ScrollArea>
                    )}
                  </div>
                </>
              )}

              {/* 底部操作条 */}
              <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2.5 md:px-6">
                <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  {isInbox ? (
                    <span className="inline-flex items-center gap-1.5 truncate">
                      {listQuery.isFetching && !listQuery.isLoading ? (
                        <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                      ) : (
                        <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" />
                      )}
                      <span className="truncate">每 10 秒自动收信</span>
                    </span>
                  ) : null}
                  <span className="hidden truncate lg:inline">
                    · 按 / 搜索或新建邮箱
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {canSendMail ? (
                    <Button
                      size="sm"
                      className="rounded-xl"
                      onClick={handleOpenCompose}
                      disabled={!currentMailbox}
                    >
                      <Plus className="h-4 w-4" />
                      写邮件
                    </Button>
                  ) : null}
                  {activeTab === "inbox" ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="rounded-xl text-muted-foreground hover:text-destructive"
                      onClick={handleClearInbox}
                      disabled={
                        !currentMailbox || (inboxQuery.data?.length ?? 0) === 0
                      }
                    >
                      <Eraser className="h-4 w-4" />
                      清空
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <Dialog open={mailboxDialogOpen} onOpenChange={setMailboxDialogOpen}>
        <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>邮箱管理</DialogTitle>
            <DialogDescription>
              这里集中处理切换、生成、转发和收藏。
            </DialogDescription>
          </DialogHeader>
          <div className="grid flex-1 gap-5 overflow-y-auto pr-1">
            <section className="grid gap-2">
              <div className="text-xs font-medium text-muted-foreground">
                当前邮箱
              </div>
              <div className="flex gap-2">
                <MailboxPicker
                  mailboxes={mailboxes}
                  value={currentMailbox}
                  onChange={pickMailbox}
                  unreadByMailbox={unreadByMailbox}
                  allOption={pickerAllOption}
                  placeholder={mailboxesLoading ? "邮箱加载中..." : "选择邮箱"}
                />
                <Button
                  variant="outline"
                  size="icon"
                  className="shrink-0 rounded-xl"
                  disabled={isMailboxActionBusy || !currentMailbox}
                  onClick={handleCopyMailbox}
                  aria-label="复制地址"
                >
                  <Copy className="h-4 w-4" />
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  className="shrink-0 rounded-xl"
                  disabled={isMailboxActionBusy || !currentMailbox}
                  onClick={handleToggleFavorite}
                  aria-label={
                    currentMailboxRecord?.isFavorite ? "取消收藏" : "收藏邮箱"
                  }
                >
                  <Star
                    className={`h-4 w-4 ${currentMailboxRecord?.isFavorite ? "fill-amber-400 text-amber-500" : ""}`}
                  />
                </Button>
              </div>
            </section>

            <button
              type="button"
              onClick={() => {
                setMailboxDialogOpen(false)
                navigate("/create")
              }}
              className="group flex items-center gap-3 rounded-2xl border border-dashed border-primary/30 bg-primary/[0.04] px-4 py-3 text-left transition hover:border-primary/50 hover:bg-primary/[0.08]"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
                <Sparkles className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-foreground">
                  创建新邮箱
                </span>
                <span className="block text-xs text-muted-foreground">
                  随机（3 位起）、批量或自定义前缀，在独立页面完成
                </span>
              </span>
              <ArrowRight className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary" />
            </button>

            {session?.role !== "mailbox" && session?.role !== "guest" ? (
              <section className="grid gap-2">
                <div className="text-xs font-medium text-muted-foreground">
                  只读分享
                </div>
                <Button
                  variant="outline"
                  className="justify-start rounded-xl"
                  disabled={!currentMailbox}
                  onClick={() => {
                    setMailboxDialogOpen(false)
                    openShare(currentMailbox)
                  }}
                >
                  <Link2 className="h-4 w-4" />
                  生成分享链接（对方无需登录即可查看邮件）
                </Button>
              </section>
            ) : null}

            <section className="grid gap-2">
              <div className="text-xs font-medium text-muted-foreground">
                自动转发
              </div>
              <div className="flex gap-2">
                <Input
                  value={forwardAddress}
                  onChange={(event) =>
                    setComposeForwardAddress(event.target.value)
                  }
                  placeholder="转发到的邮箱（留空则关闭转发）"
                  className="h-10 rounded-xl"
                  disabled={!currentMailbox}
                />
                <Button
                  variant="outline"
                  className="shrink-0 rounded-xl"
                  disabled={isMailboxActionBusy || !currentMailbox}
                  onClick={handleSaveForward}
                >
                  {mailboxAction === "forward" ? "保存中..." : "保存"}
                </Button>
              </div>
              <p className="text-[11px] leading-5 text-muted-foreground">
                转发目标需先在 Cloudflare Email Routing
                的「目标地址」中完成验证。
              </p>
            </section>
          </div>
        </DialogContent>
      </Dialog>
      <Sheet open={mobileListOpen} onOpenChange={setMobileListOpen}>
        <SheetContent
          side="left"
          className="w-[320px] border-r bg-popover p-0 text-popover-foreground"
        >
          <SheetHeader className="border-b border-border">
            <SheetTitle>收发件箱</SheetTitle>
            <SheetDescription>
              移动端通过抽屉查看收件箱与发件箱
            </SheetDescription>
          </SheetHeader>
          {listPane}
        </SheetContent>
      </Sheet>

      <ShareMailboxDialog
        address={shareAddress}
        open={shareOpen}
        onOpenChange={setShareOpen}
      />

      <Dialog open={headersOpen} onOpenChange={setHeadersOpen}>
        <DialogContent className="flex max-h-[85vh] flex-col overflow-hidden sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>邮件头</DialogTitle>
            <DialogDescription className="truncate">
              {selectedEmailDetail?.subject || "(无主题)"}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-border">
            {headersQuery.isLoading ? (
              <div className="p-6 text-center text-sm text-muted-foreground">
                读取中...
              </div>
            ) : headersQuery.isError ? (
              <div className="p-6 text-center text-sm text-destructive">
                {getErrorMessage(headersQuery.error, "读取失败")}
              </div>
            ) : (headersQuery.data?.headers.length ?? 0) === 0 ? (
              <div className="p-6 text-center text-sm text-muted-foreground">
                这封邮件没有保存原始文件，无法查看邮件头。
              </div>
            ) : (
              <table className="w-full table-fixed text-left text-xs">
                <tbody>
                  {headersQuery.data?.headers.map((header, index) => {
                    const important =
                      /^(from|to|subject|date|reply-to|return-path|message-id|authentication-results)$/i.test(
                        header.name
                      )
                    return (
                      <tr
                        key={`${header.name}-${index}`}
                        className="border-b border-border/70 align-top last:border-0"
                      >
                        <td
                          className={`w-40 px-3 py-1.5 font-mono ${important ? "font-semibold text-primary" : "text-muted-foreground"}`}
                        >
                          {header.name}
                        </td>
                        <td className="px-3 py-1.5 font-mono break-all text-foreground/85">
                          {header.value}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </div>
          {headersQuery.data?.raw ? (
            <div className="flex justify-end">
              <Button
                variant="outline"
                size="sm"
                className="rounded-xl"
                onClick={() => {
                  void copyText(headersQuery.data?.raw ?? "")
                    .then(() => toast.success("原始邮件头已复制"))
                    .catch(() => toast.error("复制失败"))
                }}
              >
                <Copy className="h-3.5 w-3.5" />
                复制原始邮件头
              </Button>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmState.open}
        onOpenChange={(open) =>
          setConfirmState((current) => ({
            ...current,
            open,
            action: open ? current.action : null,
          }))
        }
        title={confirmState.title}
        description={confirmState.description}
        confirmLabel={confirmState.confirmLabel}
        confirmVariant={confirmState.confirmVariant}
        loading={confirmBusy}
        onConfirm={handleConfirmAction}
      />
    </AppShell>
  )
}

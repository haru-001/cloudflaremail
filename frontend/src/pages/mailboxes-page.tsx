import { useEffect, useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ArrowLeft,
  ArrowRight,
  AtSign,
  Check,
  Clock,
  Copy,
  Eraser,
  FileSearch,
  Forward,
  Inbox,
  KeyRound,
  Link2,
  LogIn,
  MoreHorizontal,
  Pin,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  StickyNote,
  Tag,
  Trash2,
  X,
} from "lucide-react"
import type React from "react"
import { toast } from "sonner"

import { AppShell } from "@/components/app-shell"
import { CleanupCodesDialog } from "@/components/cleanup-codes-dialog"
import { MailboxLabelDialog } from "@/components/mailbox-label-dialog"
import { TagChip } from "@/components/tag-chip"
import { ShareMailboxDialog } from "@/components/share-mailbox-dialog"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  batchDeleteMailboxes,
  renewMailboxes,
  batchFavoriteMailboxesByAddress,
  batchForwardMailboxesByAddress,
  batchToggleMailboxLogin,
  changeMailboxPassword,
  deleteMailbox,
  fetchMailboxesPage,
  fetchMailboxTags,
  getErrorMessage,
  type MailSearchField,
  pinMailbox,
  resetMailboxPassword,
  toggleMailboxLogin,
} from "@/lib/api"
import { useAppState } from "@/lib/app-state"
import { MAIL_SEARCH_HANDOFF_KEY } from "@/lib/tags"
import { identityHue, parseServerDate } from "@/lib/mail-format"
import { navigate, openDashboardTab } from "@/lib/navigation"
import { type MailboxRecord } from "@/lib/mock-mail"
import { copyText } from "@/lib/utils"

const PAGE_SIZE = 12

const SEARCH_MODE_KEY = "cfm:mailbox-search-mode"

const MAIL_FIELDS: { key: MailSearchField; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "subject", label: "主题" },
  { key: "sender", label: "发件人" },
  { key: "content", label: "正文" },
  { key: "code", label: "验证码" },
]

type FilterKey = "all" | "favorite" | "forward" | "expired"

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

function panelClassName() {
  return "workspace-panel rounded-2xl border border-border shadow-[0_8px_30px_color-mix(in_oklab,var(--color-foreground)_6%,transparent)]"
}

function formatCreated(value: string) {
  const date = parseServerDate(value)
  if (!date) return value || "--"
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const RENEW_OPTIONS = [
  { seconds: 3600, label: "1 小时" },
  { seconds: 86400, label: "1 天" },
  { seconds: 3 * 86400, label: "3 天" },
  { seconds: 7 * 86400, label: "7 天" },
  { seconds: 30 * 86400, label: "30 天" },
  { seconds: 0, label: "永久" },
]

function formatSpan(ms: number) {
  const hours = Math.floor(ms / 3_600_000)
  if (hours >= 48) return `${Math.floor(hours / 24)} 天`
  if (hours >= 1) return `${hours} 小时`
  return `${Math.max(1, Math.floor(ms / 60_000))} 分钟`
}

/**
 * 有效期剩余：返回文案、是否快到期（24 小时内）、是否已过期。
 * 已过期的邮箱在宽限期内保留（可续期），之后由定时任务清空。
 */
function describeExpiry(
  expiresAt: string | null | undefined,
  graceHours: number
) {
  if (!expiresAt) return null
  const date = parseServerDate(expiresAt)
  if (!date) return null
  const diff = date.getTime() - Date.now()
  if (diff <= 0) {
    const purgeIn = date.getTime() + graceHours * 3_600_000 - Date.now()
    return {
      label:
        purgeIn > 0
          ? `已过期·${formatSpan(purgeIn).replace(" ", "")}后清空`
          : "已过期·即将清空",
      urgent: true,
      expired: true,
    }
  }
  const hours = Math.floor(diff / 3_600_000)
  return {
    label: `${formatSpan(diff)}后到期`,
    urgent: hours < 24,
    expired: false,
  }
}

function StatusPill({
  icon,
  children,
  tone = "muted",
  title,
}: {
  icon: React.ReactNode
  children: React.ReactNode
  tone?: "muted" | "primary" | "amber" | "emerald" | "rose"
  title?: string
}) {
  const toneClass = {
    muted: "bg-muted text-muted-foreground",
    primary: "bg-primary/10 text-primary",
    amber: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
    emerald: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
    rose: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
  }[tone]
  return (
    <span
      title={title}
      className={`inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] leading-4 ${toneClass}`}
    >
      <span className="shrink-0 [&_svg]:h-3 [&_svg]:w-3">{icon}</span>
      <span className="truncate">{children}</span>
    </span>
  )
}

export function MailboxesPage() {
  const queryClient = useQueryClient()
  const { search, setSearch, selectMailbox, session, domains, overview } =
    useAppState()
  const [cleanupOpen, setCleanupOpen] = useState(false)
  const [page, setPage] = useState(1)
  const [filter, setFilter] = useState<FilterKey>("all")
  const [domainFilter, setDomainFilter] = useState("")
  const [selectedAddresses, setSelectedAddresses] = useState<string[]>([])
  const [tagFilter, setTagFilter] = useState("")
  const [labelTargets, setLabelTargets] = useState<string[]>([])
  const [labelOpen, setLabelOpen] = useState(false)
  // 搜索方式：address = 地址 / 标签 / 备注；mail = 按邮件内容（主题、发件人、正文、验证码）找邮箱
  const [searchMode, setSearchMode] = useState<"address" | "mail">(() => {
    try {
      if (sessionStorage.getItem(MAIL_SEARCH_HANDOFF_KEY) !== null)
        return "mail"
      return localStorage.getItem(SEARCH_MODE_KEY) === "mail"
        ? "mail"
        : "address"
    } catch {
      return "address"
    }
  })
  const [mailField, setMailField] = useState<MailSearchField>("all")
  const [selectingAll, setSelectingAll] = useState(false)
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false)
  const [passwordTarget, setPasswordTarget] = useState<MailboxRecord | null>(
    null
  )
  const [newPassword, setNewPassword] = useState("")
  const [forwardDialogOpen, setForwardDialogOpen] = useState(false)
  const [batchForwardAddress, setBatchForwardAddress] = useState("")
  const [shareAddress, setShareAddress] = useState("")
  const [shareOpen, setShareOpen] = useState(false)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [renewTargets, setRenewTargets] = useState<string[]>([])
  const [renewOpen, setRenewOpen] = useState(false)
  const [renewBusy, setRenewBusy] = useState(false)
  const [copiedAddress, setCopiedAddress] = useState<string | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [confirmState, setConfirmState] = useState<ConfirmState>({
    open: false,
    title: "",
    description: "",
    confirmLabel: "确认",
    confirmVariant: "default",
    action: null,
  })

  // 从首页搜索「在哪些邮箱里」跳过来：带上关键字
  useEffect(() => {
    try {
      const handoff = sessionStorage.getItem(MAIL_SEARCH_HANDOFF_KEY)
      if (handoff !== null) {
        sessionStorage.removeItem(MAIL_SEARCH_HANDOFF_KEY)
        setSearch(handoff)
      }
    } catch {
      // ignore
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const changeSearchMode = (mode: "address" | "mail") => {
    setSearchMode(mode)
    setPage(1)
    try {
      localStorage.setItem(SEARCH_MODE_KEY, mode)
    } catch {
      // ignore
    }
  }

  // 输入停 350ms 再查，按内容搜索比较重
  const [debouncedSearch, setDebouncedSearch] = useState(search.trim())
  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedSearch(search.trim()),
      350
    )
    return () => window.clearTimeout(timer)
  }, [search])
  const mailQ = searchMode === "mail" ? debouncedSearch : ""

  const tagsQuery = useQuery({
    queryKey: ["mailbox-tags"],
    queryFn: fetchMailboxTags,
    staleTime: 30_000,
  })
  const allTags = tagsQuery.data ?? []

  const mailboxesQuery = useQuery({
    queryKey: [
      "mailboxes-page",
      page,
      searchMode === "address" ? debouncedSearch : "",
      mailQ,
      mailField,
      tagFilter,
      filter,
      domainFilter,
    ],
    queryFn: () =>
      fetchMailboxesPage({
        page,
        size: PAGE_SIZE,
        q: searchMode === "address" ? debouncedSearch || undefined : undefined,
        mailQ: mailQ || undefined,
        mailField,
        tag: tagFilter || undefined,
        domain: domainFilter || undefined,
        favorite: filter === "favorite" ? true : undefined,
        forward: filter === "forward" ? true : undefined,
        expiry: filter === "expired" ? "expired" : undefined,
      }),
  })

  // 点击菜单外部时关闭「更多」菜单
  useEffect(() => {
    if (!menuFor) return
    const onDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node))
        setMenuFor(null)
    }
    window.addEventListener("mousedown", onDown)
    return () => window.removeEventListener("mousedown", onDown)
  }, [menuFor])

  const rows = useMemo(
    () => mailboxesQuery.data?.list ?? [],
    [mailboxesQuery.data]
  )
  const total = mailboxesQuery.data?.total ?? 0
  const hitTotal =
    mailboxesQuery.data && "hitTotal" in mailboxesQuery.data
      ? mailboxesQuery.data.hitTotal
      : undefined
  const mailSearching = searchMode === "mail" && !!mailQ
  const hasMore = mailboxesQuery.data?.hasMore ?? false
  const totalPages = Math.max(
    1,
    hasMore ? page + 1 : Math.ceil(Math.max(total, 1) / PAGE_SIZE)
  )
  const allPageSelected =
    rows.length > 0 &&
    rows.every((mailbox) => selectedAddresses.includes(mailbox.address))
  const canManageMailboxes = session?.role === "admin"
  // 标签和备注：管理员和普通用户都能改（名下邮箱 + 授权域名下的邮箱）
  const canLabel = session?.role === "admin" || session?.role === "user"
  const canSelect = canManageMailboxes || canLabel
  const canShare = session?.role === "admin" || session?.role === "user"
  const canCreate = session?.role !== "mailbox" && session?.role !== "guest"
  const canRenew = session?.role === "admin" || session?.role === "user"
  const graceHours = session?.expiredGraceHours ?? 72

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
    if (!confirmState.action) return
    try {
      setConfirmBusy(true)
      await confirmState.action()
      setConfirmState((current) => ({ ...current, open: false, action: null }))
    } finally {
      setConfirmBusy(false)
    }
  }

  const refreshMailboxQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["mailboxes-page"] }),
      queryClient.invalidateQueries({ queryKey: ["mailboxes"] }),
      queryClient.invalidateQueries({ queryKey: ["quota"] }),
    ])
  }

  const handleToggleLogin = async (mailbox: MailboxRecord) => {
    try {
      await toggleMailboxLogin(mailbox.address, !mailbox.canLogin)
      await refreshMailboxQueries()
      toast.success(mailbox.canLogin ? "已关闭邮箱登录" : "已开启邮箱登录")
    } catch (error) {
      toast.error(getErrorMessage(error, "切换登录状态失败"))
    }
  }

  const handlePinMailbox = async (mailbox: MailboxRecord) => {
    try {
      await pinMailbox(mailbox.address)
      await refreshMailboxQueries()
      toast.success(mailbox.isPinned ? "已取消置顶" : "已置顶邮箱")
    } catch (error) {
      toast.error(getErrorMessage(error, "置顶邮箱失败"))
    }
  }

  const handleDeleteMailbox = (mailbox: MailboxRecord) => {
    openConfirmDialog({
      title: "删除邮箱",
      description: `确认后将删除 ${mailbox.address} 以及它的所有邮件，无法恢复。`,
      confirmLabel: "确认删除",
      confirmVariant: "destructive",
      action: async () => {
        try {
          await deleteMailbox(mailbox.address)
          await refreshMailboxQueries()
          setSelectedAddresses((current) =>
            current.filter((address) => address !== mailbox.address)
          )
          toast.success("邮箱已删除")
        } catch (error) {
          toast.error(getErrorMessage(error, "删除邮箱失败"))
        }
      },
    })
  }

  const toggleSelectOne = (address: string) => {
    setSelectedAddresses((current) =>
      current.includes(address)
        ? current.filter((item) => item !== address)
        : [...current, address]
    )
  }

  const toggleSelectAll = () => {
    setSelectedAddresses((current) =>
      allPageSelected
        ? current.filter(
            (address) => !rows.some((mailbox) => mailbox.address === address)
          )
        : Array.from(
            new Set([...current, ...rows.map((mailbox) => mailbox.address)])
          )
    )
  }

  const handleFavoriteMailbox = async (mailbox: MailboxRecord) => {
    try {
      await batchFavoriteMailboxesByAddress(
        [mailbox.address],
        !mailbox.isFavorite
      )
      await refreshMailboxQueries()
      toast.success(mailbox.isFavorite ? "已取消收藏" : "已加入收藏")
    } catch (error) {
      toast.error(getErrorMessage(error, "更新收藏状态失败"))
    }
  }

  const handleResetPassword = (mailbox: MailboxRecord) => {
    openConfirmDialog({
      title: "重置邮箱密码",
      description: `确认后将把 ${mailbox.address} 的登录密码重置为默认值。`,
      confirmLabel: "确认重置",
      action: async () => {
        try {
          await resetMailboxPassword(mailbox.address)
          toast.success("密码已重置")
        } catch (error) {
          toast.error(getErrorMessage(error, "重置密码失败"))
        }
      },
    })
  }

  const handleOpenPasswordDialog = (mailbox: MailboxRecord) => {
    setPasswordTarget(mailbox)
    setNewPassword("")
    setPasswordDialogOpen(true)
  }

  const handleChangePassword = async () => {
    if (!passwordTarget || !newPassword.trim()) return
    try {
      await changeMailboxPassword(passwordTarget.address, newPassword.trim())
      setPasswordDialogOpen(false)
      setPasswordTarget(null)
      setNewPassword("")
      toast.success("密码已更新")
    } catch (error) {
      toast.error(getErrorMessage(error, "修改密码失败"))
    }
  }

  const handleBatchToggleLogin = async (canLogin: boolean) => {
    if (selectedAddresses.length === 0) return
    try {
      await batchToggleMailboxLogin(selectedAddresses, canLogin)
      await refreshMailboxQueries()
      toast.success(canLogin ? "已批量开启登录" : "已批量关闭登录")
    } catch (error) {
      toast.error(getErrorMessage(error, "批量切换登录失败"))
    }
  }

  const handleBatchFavorite = async (isFavorite: boolean) => {
    if (selectedAddresses.length === 0) return
    try {
      await batchFavoriteMailboxesByAddress(selectedAddresses, isFavorite)
      await refreshMailboxQueries()
      toast.success(isFavorite ? "已批量收藏邮箱" : "已批量取消收藏")
    } catch (error) {
      toast.error(getErrorMessage(error, "批量收藏失败"))
    }
  }

  const handleBatchForward = async () => {
    if (selectedAddresses.length === 0) return
    try {
      await batchForwardMailboxesByAddress(
        selectedAddresses,
        batchForwardAddress.trim() || null
      )
      setForwardDialogOpen(false)
      setBatchForwardAddress("")
      await refreshMailboxQueries()
      toast.success(
        batchForwardAddress.trim() ? "已批量保存转发" : "已批量清除转发"
      )
    } catch (error) {
      toast.error(getErrorMessage(error, "批量转发失败"))
    }
  }

  const handleBatchDelete = () => {
    const targets = [...selectedAddresses]
    if (targets.length === 0) return
    openConfirmDialog({
      title: `删除 ${targets.length} 个邮箱`,
      description:
        targets.length <= 3
          ? `确认后将删除 ${targets.join("、")} 以及它们的所有邮件，无法恢复。`
          : `确认后将删除 ${targets.slice(0, 3).join("、")} 等 ${targets.length} 个邮箱以及它们的所有邮件，无法恢复。`,
      confirmLabel: `删除 ${targets.length} 个`,
      confirmVariant: "destructive",
      action: async () => {
        try {
          let ok = 0
          const failed: string[] = []
          // 接口单次最多 100 个，超出时分批
          for (let i = 0; i < targets.length; i += 100) {
            const result = await batchDeleteMailboxes(targets.slice(i, i + 100))
            ok += result.success_count
            failed.push(
              ...result.results
                .filter((item) => !item.success)
                .map((item) => item.address)
            )
          }
          await refreshMailboxQueries()
          setSelectedAddresses(failed)
          if (failed.length === 0) toast.success(`已删除 ${ok} 个邮箱`)
          else
            toast.warning(
              `已删除 ${ok} 个，${failed.length} 个未删除（无权限或不存在），仍保持选中`
            )
        } catch (error) {
          toast.error(getErrorMessage(error, "批量删除失败"))
        }
      },
    })
  }

  const openRenewDialog = (addresses: string[]) => {
    if (addresses.length === 0) return
    setRenewTargets([...addresses])
    setRenewOpen(true)
  }

  const handleRenew = async (seconds: number) => {
    const targets = renewTargets
    if (targets.length === 0) return
    setRenewBusy(true)
    try {
      let ok = 0
      const failed: string[] = []
      for (let i = 0; i < targets.length; i += 100) {
        const result = await renewMailboxes(targets.slice(i, i + 100), seconds)
        ok += result.success_count
        failed.push(
          ...result.results
            .filter((item) => !item.success)
            .map((item) => item.address)
        )
      }
      await refreshMailboxQueries()
      setRenewOpen(false)
      const what =
        seconds === 0
          ? "改为永久"
          : `续期 ${RENEW_OPTIONS.find((option) => option.seconds === seconds)?.label ?? ""}`
      if (failed.length === 0)
        toast.success(
          targets.length > 1 ? `已为 ${ok} 个邮箱${what}` : `已${what}`
        )
      else
        toast.warning(
          `${ok} 个已${what}，${failed.length} 个失败（无权限或不存在）`
        )
      if (targets.length > 1) setSelectedAddresses(failed)
    } catch (error) {
      toast.error(getErrorMessage(error, "续期失败"))
    } finally {
      setRenewBusy(false)
    }
  }

  const openLabelDialog = (targets: string[]) => {
    if (!targets.length) return
    setLabelTargets(targets)
    setLabelOpen(true)
  }

  // 「全选结果」：把当前筛选 / 搜索命中的所有邮箱都选上（不止当前页，最多 1000 个）
  const selectAllResults = async () => {
    setSelectingAll(true)
    try {
      const collected: string[] = []
      for (let p = 1; p <= 2; p += 1) {
        const data = await fetchMailboxesPage({
          page: p,
          size: 500,
          q:
            searchMode === "address" ? debouncedSearch || undefined : undefined,
          mailQ: mailQ || undefined,
          mailField,
          tag: tagFilter || undefined,
          domain: domainFilter || undefined,
          favorite: filter === "favorite" ? true : undefined,
          forward: filter === "forward" ? true : undefined,
          expiry: filter === "expired" ? "expired" : undefined,
        })
        collected.push(...data.list.map((item) => item.address))
        if (!data.hasMore) break
      }
      setSelectedAddresses(Array.from(new Set(collected)))
      toast.success(`已选中 ${collected.length} 个邮箱`)
    } catch (error) {
      toast.error(getErrorMessage(error, "选择失败"))
    } finally {
      setSelectingAll(false)
    }
  }

  const handleBatchCopy = async () => {
    if (selectedAddresses.length === 0) return
    try {
      await copyText(selectedAddresses.join("\n"))
      toast.success(`已复制 ${selectedAddresses.length} 个地址`)
    } catch {
      toast.error("复制失败")
    }
  }

  const handleCopy = async (address: string) => {
    try {
      await copyText(address)
      setCopiedAddress(address)
      window.setTimeout(
        () =>
          setCopiedAddress((current) => (current === address ? null : current)),
        1500
      )
      toast.success("邮箱地址已复制")
    } catch {
      toast.error("复制失败")
    }
  }

  const openInbox = (address: string) => {
    selectMailbox(address)
    openDashboardTab("inbox")
  }

  const changeFilter = (next: FilterKey) => {
    setFilter(next)
    setPage(1)
  }

  const filterTabs: { key: FilterKey; label: string; icon: React.ReactNode }[] =
    [
      { key: "all", label: "全部", icon: <Inbox className="h-3.5 w-3.5" /> },
      {
        key: "favorite",
        label: "已收藏",
        icon: <Star className="h-3.5 w-3.5" />,
      },
      {
        key: "forward",
        label: "已设转发",
        icon: <Forward className="h-3.5 w-3.5" />,
      },
      {
        key: "expired",
        label: "已过期",
        icon: <Clock className="h-3.5 w-3.5" />,
      },
    ]

  return (
    <AppShell
      currentRoute="/mailboxes"
      headerContent={
        <div className="flex w-full items-center justify-end">
          <div className="relative flex w-full items-center md:max-w-[440px]">
            {searchMode === "mail" ? (
              <FileSearch className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-primary" />
            ) : (
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            )}
            <Input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
                setPage(1)
              }}
              className="workspace-search h-10 rounded-2xl border-border pr-[132px] pl-9"
              placeholder={
                searchMode === "mail"
                  ? "搜邮件内容，找出所有包含它的邮箱"
                  : "搜索地址、标签或备注"
              }
            />
            <div className="absolute top-1/2 right-1.5 inline-flex -translate-y-1/2 rounded-xl bg-secondary p-0.5">
              {(
                [
                  ["address", "地址"],
                  ["mail", "邮件内容"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => changeSearchMode(key)}
                  className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                    searchMode === key
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      }
    >
      <div className="flex h-full min-h-0 flex-col overflow-y-auto">
        <div className="mx-auto grid w-full max-w-5xl grid-cols-[minmax(0,1fr)] gap-3 p-3 md:p-4">
          {/* 标题 + 筛选 */}
          <section className={`${panelClassName()} p-4`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-lg font-semibold tracking-tight text-foreground">
                  {overview ? "全站邮箱（总览）" : "我的邮箱"}
                </h1>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  共{" "}
                  <span className="font-semibold text-foreground">{total}</span>{" "}
                  个邮箱 · 点击地址查看收件
                </p>
              </div>
              <div className="flex items-center gap-2">
                {canCreate ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-xl"
                    onClick={() => setCleanupOpen(true)}
                  >
                    <Eraser className="h-4 w-4" />
                    批量清理
                  </Button>
                ) : null}
                {canCreate ? (
                  <Button
                    size="sm"
                    className="rounded-xl"
                    onClick={() => navigate("/create")}
                  >
                    <Sparkles className="h-4 w-4" />
                    创建邮箱
                  </Button>
                ) : null}
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl bg-secondary p-1">
                {filterTabs.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => changeFilter(tab.key)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                      filter === tab.key
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {tab.icon}
                    {tab.label}
                  </button>
                ))}
              </div>
              {domains.length > 1 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setDomainFilter("")
                      setPage(1)
                    }}
                    className={`rounded-full border px-2.5 py-1 text-[11px] transition ${
                      domainFilter === ""
                        ? "border-primary/30 bg-primary/10 text-primary"
                        : "border-border text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    所有域名
                  </button>
                  {domains.map((domain) => (
                    <button
                      key={domain}
                      type="button"
                      onClick={() => {
                        setDomainFilter(domain)
                        setPage(1)
                      }}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition ${
                        domainFilter === domain
                          ? "border-primary/30 bg-primary/10 text-primary"
                          : "border-border text-muted-foreground hover:bg-muted"
                      }`}
                    >
                      <AtSign className="h-3 w-3" />
                      {domain}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            {allTags.length ? (
              <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-3">
                <span className="mr-0.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Tag className="h-3 w-3" />
                  标签
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setTagFilter("")
                    setPage(1)
                  }}
                  className={`h-[22px] rounded-md px-2 text-[11px] transition ${
                    tagFilter === ""
                      ? "bg-foreground text-background"
                      : "text-muted-foreground hover:bg-muted"
                  }`}
                >
                  全部
                </button>
                {allTags.slice(0, 30).map((item) => (
                  <TagChip
                    key={item.tag}
                    tag={item.tag}
                    size="md"
                    count={item.count}
                    active={tagFilter === item.tag}
                    onClick={() => {
                      setTagFilter((current) =>
                        current === item.tag ? "" : item.tag
                      )
                      setPage(1)
                    }}
                  />
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setTagFilter((current) =>
                      current === "__none__" ? "" : "__none__"
                    )
                    setPage(1)
                  }}
                  className={`h-[22px] rounded-md border border-dashed px-2 text-[11px] transition ${
                    tagFilter === "__none__"
                      ? "border-foreground text-foreground"
                      : "border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  无标签
                </button>
              </div>
            ) : null}
          </section>

          {/* 按邮件内容找邮箱：结果摘要 */}
          {searchMode === "mail" ? (
            <section
              className={`${panelClassName()} flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <FileSearch className="h-4 w-4" />
                </span>
                {mailSearching ? (
                  <span className="min-w-0 text-foreground">
                    {mailboxesQuery.isFetching && !mailboxesQuery.data ? (
                      "搜索中…"
                    ) : (
                      <>
                        「<b className="break-all">{mailQ}</b>」出现在{" "}
                        <b className="tabular-nums">{total}</b> 个邮箱
                        {typeof hitTotal === "number" ? (
                          <>
                            的 <b className="tabular-nums">{hitTotal}</b> 封邮件
                          </>
                        ) : null}
                        里
                      </>
                    )}
                  </span>
                ) : (
                  <span className="text-muted-foreground">
                    输入关键字，列出所有收到过包含它的邮件的邮箱
                  </span>
                )}
              </div>
              <div className="inline-flex rounded-lg bg-secondary p-0.5">
                {MAIL_FIELDS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setMailField(item.key)
                      setPage(1)
                    }}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                      mailField === item.key
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {mailSearching && total > 0 && canSelect ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 rounded-lg"
                  disabled={selectingAll}
                  onClick={() => void selectAllResults()}
                >
                  {selectingAll ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  全选这 {total} 个
                </Button>
              ) : null}
            </section>
          ) : null}

          {/* 列表 */}
          <section className={`${panelClassName()} overflow-visible`}>
            <div className="flex items-center gap-3 border-b border-border px-4 py-2.5 text-xs text-muted-foreground">
              {canSelect ? (
                <input
                  type="checkbox"
                  className="size-4 rounded border-border accent-[var(--color-primary)]"
                  checked={allPageSelected}
                  onChange={toggleSelectAll}
                  aria-label="选择当前页全部邮箱"
                />
              ) : null}
              <span className="flex-1">邮箱地址</span>
              <span className="hidden w-40 md:block">创建时间</span>
              <span className="w-auto text-right sm:w-[164px]">操作</span>
            </div>

            {rows.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                <div className="flex size-12 items-center justify-center rounded-2xl bg-primary/8 text-primary ring-1 ring-primary/15">
                  <Inbox className="h-5 w-5" />
                </div>
                <div className="mt-3 text-sm font-medium text-foreground">
                  {mailboxesQuery.isLoading
                    ? "邮箱加载中..."
                    : mailSearching
                      ? `没有邮箱收到过包含「${mailQ}」的邮件`
                      : searchMode === "mail"
                        ? "在上面输入要找的邮件内容"
                        : search.trim() ||
                            filter !== "all" ||
                            domainFilter ||
                            tagFilter
                          ? "没有符合条件的邮箱"
                          : "还没有邮箱"}
                </div>
                {!mailboxesQuery.isLoading &&
                canCreate &&
                !search.trim() &&
                filter === "all" ? (
                  <Button
                    size="sm"
                    className="mt-4 rounded-xl"
                    onClick={() => navigate("/create")}
                  >
                    <Sparkles className="h-4 w-4" />
                    创建第一个邮箱
                  </Button>
                ) : null}
              </div>
            ) : (
              <ul className="divide-y divide-border/70">
                {rows.map((mailbox) => {
                  const [local, domain] = mailbox.address.split("@")
                  const hue = identityHue(mailbox.address)
                  const selected = selectedAddresses.includes(mailbox.address)
                  const expiry = describeExpiry(mailbox.expiresAt, graceHours)
                  return (
                    <li
                      key={mailbox.id}
                      className={`group relative flex items-center gap-3 px-4 py-3 transition ${
                        selected
                          ? "bg-primary/[0.05]"
                          : "hover:bg-foreground/[0.025]"
                      }`}
                    >
                      {canSelect ? (
                        <input
                          type="checkbox"
                          className="size-4 shrink-0 rounded border-border accent-[var(--color-primary)]"
                          checked={selected}
                          onChange={() => toggleSelectOne(mailbox.address)}
                          aria-label={`选择邮箱 ${mailbox.address}`}
                        />
                      ) : null}
                      <span
                        aria-hidden
                        className="flex size-9 shrink-0 items-center justify-center rounded-xl text-xs font-semibold text-white uppercase"
                        style={{
                          background: `linear-gradient(135deg, oklch(0.7 0.14 ${hue}), oklch(0.58 0.15 ${(hue + 30) % 360}))`,
                        }}
                      >
                        {local.slice(0, 2)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => openInbox(mailbox.address)}
                          className="flex max-w-full items-center gap-1.5 text-left"
                          title="查看这个邮箱的收件"
                        >
                          <span className="truncate font-mono text-[14px] font-medium text-foreground group-hover:text-primary">
                            {local}
                            <span className="text-muted-foreground">
                              @{domain}
                            </span>
                          </span>
                          {mailbox.isFavorite ? (
                            <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-500" />
                          ) : null}
                        </button>
                        {mailbox.tags?.length || mailbox.note ? (
                          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1">
                            {mailbox.tags?.map((tag) => (
                              <TagChip
                                key={tag}
                                tag={tag}
                                active={tagFilter === tag}
                                title={`只看 ${tag}`}
                                onClick={() => {
                                  setTagFilter((current) =>
                                    current === tag ? "" : tag
                                  )
                                  setPage(1)
                                }}
                              />
                            ))}
                            {mailbox.note ? (
                              <button
                                type="button"
                                disabled={!canLabel}
                                onClick={() =>
                                  openLabelDialog([mailbox.address])
                                }
                                title={mailbox.note}
                                className="inline-flex max-w-full min-w-0 items-center gap-1 text-[11.5px] text-muted-foreground hover:text-foreground disabled:hover:text-muted-foreground"
                              >
                                <StickyNote className="h-3 w-3 shrink-0" />
                                <span className="truncate">
                                  {mailbox.note.split("\n").join(" · ")}
                                </span>
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                        {mailSearching && mailbox.hitCount ? (
                          <button
                            type="button"
                            onClick={() => openInbox(mailbox.address)}
                            className="mt-1 flex max-w-full items-center gap-1.5 rounded-md bg-primary/[0.06] px-1.5 py-0.5 text-left text-[11.5px] text-foreground hover:bg-primary/10"
                            title="查看这个邮箱的收件"
                          >
                            <span className="shrink-0 font-semibold text-primary tabular-nums">
                              命中 {mailbox.hitCount} 封
                            </span>
                            {mailbox.hitSubject ? (
                              <span className="truncate text-muted-foreground">
                                {mailbox.hitSubject}
                              </span>
                            ) : null}
                          </button>
                        ) : null}
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {mailbox.isPinned ? (
                            <StatusPill icon={<Pin />} tone="primary">
                              置顶
                            </StatusPill>
                          ) : null}
                          {mailbox.canLogin ? (
                            <StatusPill icon={<LogIn />} tone="emerald">
                              可单独登录
                            </StatusPill>
                          ) : null}
                          {mailbox.forwardTo ? (
                            <StatusPill
                              icon={<Forward />}
                              title={mailbox.forwardTo}
                            >
                              转发到 {mailbox.forwardTo}
                            </StatusPill>
                          ) : null}
                          {expiry ? (
                            <StatusPill
                              icon={<Clock />}
                              tone={expiry.urgent ? "rose" : "amber"}
                            >
                              {expiry.label}
                            </StatusPill>
                          ) : null}
                          {expiry &&
                          canRenew &&
                          (expiry.expired || expiry.urgent) ? (
                            <button
                              type="button"
                              onClick={() => openRenewDialog([mailbox.address])}
                              className="inline-flex items-center gap-1 rounded-md border border-primary/30 px-1.5 py-0.5 text-[11px] leading-4 font-medium text-primary transition hover:bg-primary/10"
                            >
                              <RefreshCw className="h-3 w-3" />
                              续期
                            </button>
                          ) : null}
                          <span className="text-[11px] text-muted-foreground md:hidden">
                            {formatCreated(mailbox.createdAt)}
                          </span>
                        </div>
                      </div>
                      <span className="hidden w-40 shrink-0 text-xs text-muted-foreground tabular-nums md:block">
                        {formatCreated(mailbox.createdAt)}
                      </span>
                      <div className="flex shrink-0 items-center justify-end gap-0.5 sm:w-[164px]">
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-8 rounded-lg"
                              onClick={() => void handleCopy(mailbox.address)}
                            >
                              {copiedAddress === mailbox.address ? (
                                <Check className="h-4 w-4 text-emerald-600" />
                              ) : (
                                <Copy className="h-4 w-4" />
                              )}
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent side="bottom" sideOffset={6}>
                            复制地址
                          </TooltipContent>
                        </Tooltip>
                        {canLabel ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className={`size-8 rounded-lg ${canManageMailboxes ? "hidden sm:inline-flex" : ""}`}
                                onClick={() =>
                                  openLabelDialog([mailbox.address])
                                }
                              >
                                <Tag className="h-4 w-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" sideOffset={6}>
                              标签和备注
                            </TooltipContent>
                          </Tooltip>
                        ) : null}
                        {canShare ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className={`size-8 rounded-lg ${canManageMailboxes ? "hidden sm:inline-flex" : ""}`}
                                onClick={() => {
                                  setShareAddress(mailbox.address)
                                  setShareOpen(true)
                                }}
                              >
                                <Link2 className="h-4 w-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" sideOffset={6}>
                              分享只读链接
                            </TooltipContent>
                          </Tooltip>
                        ) : null}
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-8 rounded-lg"
                              onClick={() => openInbox(mailbox.address)}
                            >
                              <ArrowRight className="h-4 w-4" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent side="bottom" sideOffset={6}>
                            查看收件
                          </TooltipContent>
                        </Tooltip>
                        {canManageMailboxes ? (
                          <div
                            className="relative"
                            ref={
                              menuFor === mailbox.address ? menuRef : undefined
                            }
                          >
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-8 rounded-lg"
                              onClick={() =>
                                setMenuFor((current) =>
                                  current === mailbox.address
                                    ? null
                                    : mailbox.address
                                )
                              }
                              aria-label="更多操作"
                            >
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                            {menuFor === mailbox.address ? (
                              <div className="absolute top-9 right-0 z-30 w-44 animate-in overflow-hidden rounded-xl border border-border bg-popover p-1 text-sm text-popover-foreground shadow-[0_18px_40px_color-mix(in_oklab,var(--color-foreground)_14%,transparent)] duration-100 fade-in-0 zoom-in-95">
                                {[
                                  {
                                    label: "标签和备注",
                                    icon: <Tag className="h-3.5 w-3.5" />,
                                    run: () => openLabelDialog([mailbox.address]),
                                    mobileOnly: true,
                                  },
                                  {
                                    label: "分享只读链接",
                                    icon: <Link2 className="h-3.5 w-3.5" />,
                                    run: () => {
                                      setShareAddress(mailbox.address)
                                      setShareOpen(true)
                                    },
                                    mobileOnly: true,
                                  },
                                  {
                                    label: mailbox.isFavorite
                                      ? "取消收藏"
                                      : "收藏",
                                    icon: <Star className="h-3.5 w-3.5" />,
                                    run: () => handleFavoriteMailbox(mailbox),
                                  },
                                  {
                                    label: mailbox.isPinned
                                      ? "取消置顶"
                                      : "置顶",
                                    icon: <Pin className="h-3.5 w-3.5" />,
                                    run: () => handlePinMailbox(mailbox),
                                  },
                                  {
                                    label: mailbox.canLogin
                                      ? "禁止单独登录"
                                      : "允许单独登录",
                                    icon: <LogIn className="h-3.5 w-3.5" />,
                                    run: () => handleToggleLogin(mailbox),
                                  },
                                  {
                                    label: mailbox.expiresAt
                                      ? "续期"
                                      : "设置有效期",
                                    icon: <RefreshCw className="h-3.5 w-3.5" />,
                                    run: () =>
                                      openRenewDialog([mailbox.address]),
                                  },
                                  {
                                    label: "修改登录密码",
                                    icon: <KeyRound className="h-3.5 w-3.5" />,
                                    run: () =>
                                      handleOpenPasswordDialog(mailbox),
                                  },
                                  {
                                    label: "重置登录密码",
                                    icon: <KeyRound className="h-3.5 w-3.5" />,
                                    run: () => handleResetPassword(mailbox),
                                  },
                                ].map((item) => (
                                  <button
                                    key={item.label}
                                    type="button"
                                    onClick={() => {
                                      setMenuFor(null)
                                      void item.run()
                                    }}
                                    className={`${"mobileOnly" in item && item.mobileOnly ? "sm:hidden" : ""} flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] hover:bg-muted`}
                                  >
                                    {item.icon}
                                    {item.label}
                                  </button>
                                ))}
                                <div className="my-1 h-px bg-border" />
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuFor(null)
                                    handleDeleteMailbox(mailbox)
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-destructive hover:bg-destructive/10"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  删除邮箱
                                </button>
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}

            <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
              <span>
                第 {rows.length ? (page - 1) * PAGE_SIZE + 1 : 0}–
                {Math.min(page * PAGE_SIZE, total || rows.length)} 个，共{" "}
                {Math.max(total, rows.length)} 个
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="icon"
                  className="size-8 rounded-lg"
                  disabled={page <= 1}
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                >
                  <ArrowLeft className="h-4 w-4" />
                </Button>
                <span className="tabular-nums">
                  {page} / {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="icon"
                  className="size-8 rounded-lg"
                  disabled={!hasMore && page >= totalPages}
                  onClick={() =>
                    setPage((value) => Math.min(totalPages, value + 1))
                  }
                >
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </section>
          <div className="h-20" />
        </div>

        {/* 批量操作条：选中邮箱后浮在底部 */}
        {canSelect && selectedAddresses.length > 0 ? (
          <div className="pointer-events-none fixed inset-x-0 bottom-24 z-40 flex justify-center px-3">
            <div className="pointer-events-auto flex max-w-full animate-in flex-wrap items-center justify-center gap-1 rounded-2xl border border-border bg-popover/95 p-1.5 pl-3 text-sm shadow-[0_18px_50px_color-mix(in_oklab,var(--color-foreground)_18%,transparent)] backdrop-blur-xl duration-200 fade-in-0 slide-in-from-bottom-3">
              <span className="shrink-0 pr-1 text-xs text-muted-foreground">
                已选{" "}
                <span className="font-semibold text-foreground">
                  {selectedAddresses.length}
                </span>{" "}
                个
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 shrink-0 rounded-lg"
                onClick={() => void handleBatchCopy()}
              >
                <Copy className="h-3.5 w-3.5" />
                复制
              </Button>
              {canLabel ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 shrink-0 rounded-lg"
                  onClick={() => openLabelDialog(selectedAddresses)}
                >
                  <Tag className="h-3.5 w-3.5" />
                  标签 / 备注
                </Button>
              ) : null}
              {canManageMailboxes ? (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 shrink-0 rounded-lg"
                    onClick={() => void handleBatchFavorite(true)}
                  >
                    <Star className="h-3.5 w-3.5" />
                    收藏
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 shrink-0 rounded-lg"
                    onClick={() => void handleBatchToggleLogin(true)}
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    允许登录
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 shrink-0 rounded-lg"
                    onClick={() => void handleBatchToggleLogin(false)}
                  >
                    禁止登录
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 shrink-0 rounded-lg"
                    onClick={() => openRenewDialog(selectedAddresses)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    续期
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 shrink-0 rounded-lg"
                    onClick={() => setForwardDialogOpen(true)}
                  >
                    <Forward className="h-3.5 w-3.5" />
                    转发
                  </Button>
                  <div className="mx-0.5 h-5 w-px shrink-0 bg-border" />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 shrink-0 rounded-lg text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={handleBatchDelete}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    删除
                  </Button>
                </>
              ) : canRenew ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 shrink-0 rounded-lg"
                  onClick={() => openRenewDialog(selectedAddresses)}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  续期
                </Button>
              ) : null}
              <Button
                variant="ghost"
                size="icon"
                className="size-8 shrink-0 rounded-lg text-muted-foreground"
                onClick={() => setSelectedAddresses([])}
                aria-label="取消选择"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>
        ) : null}

        <Dialog open={passwordDialogOpen} onOpenChange={setPasswordDialogOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>修改邮箱登录密码</DialogTitle>
              <DialogDescription>
                {passwordTarget?.address ?? "请选择邮箱"}
              </DialogDescription>
            </DialogHeader>
            <Input
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              placeholder="输入新密码"
              type="password"
              className="h-10 rounded-xl"
            />
            <DialogFooter>
              <Button
                variant="outline"
                className="rounded-xl"
                onClick={() => setPasswordDialogOpen(false)}
              >
                取消
              </Button>
              <Button
                className="rounded-xl"
                onClick={() => void handleChangePassword()}
                disabled={!newPassword.trim()}
              >
                保存密码
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={forwardDialogOpen} onOpenChange={setForwardDialogOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>批量设置转发</DialogTitle>
              <DialogDescription>
                对选中的 {selectedAddresses.length}{" "}
                个邮箱生效。留空则清除转发。转发目标需先在 Email Routing
                中验证。
              </DialogDescription>
            </DialogHeader>
            <Input
              value={batchForwardAddress}
              onChange={(event) => setBatchForwardAddress(event.target.value)}
              placeholder="转发到的邮箱地址"
              className="h-10 rounded-xl"
            />
            <DialogFooter>
              <Button
                variant="outline"
                className="rounded-xl"
                onClick={() => setForwardDialogOpen(false)}
              >
                取消
              </Button>
              <Button
                className="rounded-xl"
                onClick={() => void handleBatchForward()}
              >
                保存
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog
          open={renewOpen}
          onOpenChange={(open) => !renewBusy && setRenewOpen(open)}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>
                {renewTargets.length > 1
                  ? `续期 ${renewTargets.length} 个邮箱`
                  : "续期邮箱"}
              </DialogTitle>
              <DialogDescription className="break-all">
                {renewTargets.length === 1 ? `${renewTargets[0]}。` : ""}
                未过期的从原到期时间往后延长，已过期的从现在算起。过期超过{" "}
                {graceHours} 小时的邮箱会被自动清空全部数据。
              </DialogDescription>
            </DialogHeader>
            <div className="grid grid-cols-3 gap-2">
              {RENEW_OPTIONS.map((option) => (
                <Button
                  key={option.seconds}
                  variant={option.seconds === 0 ? "default" : "outline"}
                  className="h-11 rounded-xl"
                  disabled={renewBusy}
                  onClick={() => void handleRenew(option.seconds)}
                >
                  {option.seconds === 0 ? "永久" : `+${option.label}`}
                </Button>
              ))}
            </div>
          </DialogContent>
        </Dialog>

        <ShareMailboxDialog
          address={shareAddress}
          open={shareOpen}
          onOpenChange={setShareOpen}
        />
        <CleanupCodesDialog open={cleanupOpen} onOpenChange={setCleanupOpen} />
        <MailboxLabelDialog
          open={labelOpen}
          onOpenChange={setLabelOpen}
          addresses={labelTargets}
          records={rows}
          onSaved={() => labelTargets.length > 1 && setSelectedAddresses([])}
        />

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
      </div>
    </AppShell>
  )
}

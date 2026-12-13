import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Download,
  Eraser,
  Copy,
  Inbox,
  KeyRound,
  Loader2,
  Mail,
  MailOpen,
  MenuIcon,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react"
import type React from "react"
import { useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import { toast } from "sonner"

import { AppShell } from "@/components/app-shell"
import { Badge } from "@/components/ui/badge"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  clearInboxEmails,
  deleteInboxEmail,
  deleteSentEmail,
  fetchInbox,
  fetchInboxDetail,
  fetchSent,
  fetchSentDetail,
  getErrorMessage,
  getInboxEmailDownloadUrl,
  sendEmail,
} from "@/lib/api"
import {
  buildEmailSrcDoc,
  formatDetailTime,
  formatListTime,
  identityHue,
  identityInitials,
  splitIdentity,
} from "@/lib/mail-format"
import { useAppState } from "@/lib/app-state"
import { type MailMessage } from "@/lib/mock-mail"

function panelClassName() {
  return "workspace-panel rounded-2xl border border-border text-card-foreground shadow-[0_8px_30px_color-mix(in_oklab,var(--color-foreground)_6%,transparent)]"
}

function getMailIdentity(message: MailMessage, tab: "inbox" | "sent") {
  return tab === "inbox" ? message.sender : (message.recipients ?? message.sender)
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
  const sizeClass = size === "lg" ? "size-11 text-sm" : size === "sm" ? "size-8 text-[11px]" : "size-10 text-xs"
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

function MessageListSkeleton() {
  return (
    <div className="flex flex-col gap-1 p-2">
      {Array.from({ length: 6 }).map((_, index) => (
        <div key={index} className="flex items-start gap-3 rounded-xl px-3 py-3">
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
        <p className="mt-1.5 max-w-[260px] text-xs leading-5 text-muted-foreground">{description}</p>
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
    domains,
    domainsLoading,
    mailboxes,
    mailboxesLoading,
    currentMailbox,
    selectedDomain,
    mailboxLength,
    forwardAddress,
    search,
    setSearch,
    setSelectedDomain,
    setMailboxLength,
    setComposeForwardAddress,
    selectMailbox,
    generateMailbox,
    createMailbox,
    toggleFavorite,
    saveForward,
    copyMailbox,
  } = useAppState()
  const [activeTab, setActiveTab] = useState<"inbox" | "sent">("inbox")
  const [selectedEmailId, setSelectedEmailId] = useState<number | null>(null)
  const [composeOpen, setComposeOpen] = useState(false)
  const [mailboxDialogOpen, setMailboxDialogOpen] = useState(false)
  const [mobileListOpen, setMobileListOpen] = useState(false)
  const [desktopListCollapsed, setDesktopListCollapsed] = useState(false)
  // null = 自动：有 HTML 时默认展示 HTML，否则展示纯文本
  const [detailViewPreference, setDetailView] = useState<"text" | "html" | null>(null)
  const [composeSending, setComposeSending] = useState(false)
  const [composeTo, setComposeTo] = useState("")
  const [composeSubject, setComposeSubject] = useState("")
  const [composeBody, setComposeBody] = useState("")
  const [customLocalPart, setCustomLocalPart] = useState("")
  const [mailboxAction, setMailboxAction] = useState<
    null | "generate" | "create" | "copy" | "favorite" | "forward"
  >(null)
  const [collapsedPreview, setCollapsedPreview] = useState<CollapsedPreviewState | null>(null)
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
  const sentQuery = useQuery<MailMessage[]>({
    queryKey: ["sent", currentMailbox],
    queryFn: () => fetchSent(currentMailbox),
    enabled: currentMailbox.length > 0,
  })
  const visibleMessages = useMemo(() => {
    const source = activeTab === "inbox" ? inboxQuery.data ?? [] : sentQuery.data ?? []
    const keyword = search.trim().toLowerCase()
    if (!keyword) {
      return source
    }

    return source.filter((message) =>
      [message.subject, message.sender, message.preview, message.recipients]
        .filter(Boolean)
        .some((value) => value?.toLowerCase().includes(keyword)),
    )
  }, [activeTab, inboxQuery.data, search, sentQuery.data])

  const selectedEmail =
    visibleMessages.find((message) => message.id === selectedEmailId) ??
    visibleMessages[0] ??
    null
  // 未手动选择时默认选中第一封，并且同样拉取它的详情（原实现只显示列表摘要）
  const effectiveEmailId = selectedEmail?.id ?? null
  const selectedInboxDetailQuery = useQuery({
    queryKey: ["email-detail", effectiveEmailId, currentMailbox],
    queryFn: () => fetchInboxDetail(effectiveEmailId as number, currentMailbox),
    enabled: activeTab === "inbox" && effectiveEmailId !== null && currentMailbox.length > 0,
  })
  const selectedSentDetailQuery = useQuery({
    queryKey: ["sent-detail", effectiveEmailId, currentMailbox],
    queryFn: () => fetchSentDetail(effectiveEmailId as number, currentMailbox),
    enabled: activeTab === "sent" && effectiveEmailId !== null && currentMailbox.length > 0,
  })

  const detailLoading =
    activeTab === "inbox" ? selectedInboxDetailQuery.isLoading : selectedSentDetailQuery.isLoading
  const listQuery = activeTab === "inbox" ? inboxQuery : sentQuery
  const unreadCount = useMemo(
    () => (inboxQuery.data ?? []).filter((message) => !message.isRead).length,
    [inboxQuery.data],
  )

  // 新邮件到达时给出提示（仅在已加载过一次之后）
  const [knownTopId, setKnownTopId] = useState<number | null>(null)
  const latestInboxId = inboxQuery.data?.[0]?.id ?? null
  useEffect(() => {
    if (latestInboxId === null) return
    if (knownTopId !== null && latestInboxId > knownTopId) {
      const latest = inboxQuery.data?.[0]
      toast.message("收到新邮件", {
        description: latest ? `${splitIdentity(latest.sender).name} · ${latest.subject}` : undefined,
      })
    }
    setKnownTopId(latestInboxId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestInboxId])

  // 打开详情后后端会把邮件标记为已读：同步更新本地列表缓存，未读标记立即消失，无需重新请求列表
  const openedInboxId = selectedInboxDetailQuery.data?.id ?? null
  useEffect(() => {
    if (openedInboxId === null) return
    queryClient.setQueryData<MailMessage[]>(["inbox", currentMailbox], (current) =>
      current?.map((message) =>
        message.id === openedInboxId && !message.isRead ? { ...message, isRead: true } : message,
      ),
    )
  }, [openedInboxId, currentMailbox, queryClient])

  // 切换邮箱时清空选中项与查看方式
  useEffect(() => {
    setSelectedEmailId(null)
    setDetailView(null)
    setKnownTopId(null)
  }, [currentMailbox])

  const selectedEmailDetail =
    (activeTab === "inbox"
      ? selectedInboxDetailQuery.data
      : selectedSentDetailQuery.data) ?? selectedEmail
  const canShowHtml = Boolean(selectedEmailDetail?.htmlContent?.trim())
  const detailView = detailViewPreference ?? (canShowHtml ? "html" : "text")
  const emailSrcDoc = useMemo(
    () => (canShowHtml ? buildEmailSrcDoc(selectedEmailDetail?.htmlContent ?? "") : ""),
    [canShowHtml, selectedEmailDetail?.htmlContent],
  )

  const currentMailboxRecord =
    mailboxes.find((mailbox) => mailbox.address === currentMailbox) ?? null
  const isMailboxActionBusy = mailboxAction !== null

  const changeTab = (tab: "inbox" | "sent") => {
    setActiveTab(tab)
    setSelectedEmailId(null)
    setDetailView(null)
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
              variant={activeTab === "inbox" ? "default" : "outline"}
              size="icon"
              className="rounded-xl"
              onClick={() => changeTab("inbox")}
            >
              <Inbox className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={10}>
            收件箱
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
        className="relative min-h-0 flex-1 overflow-y-auto overflow-x-visible px-2 py-3"
        onMouseLeave={() =>
          setCollapsedPreview((current) =>
            current
              ? {
                  ...current,
                  visible: false,
                }
              : null,
          )
        }
      >
        <div className="grid gap-2">
          {visibleMessages.map((message) => {
            const active = selectedEmail?.id === message.id
            const identity = getMailIdentity(message, activeTab)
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
                      preview: message.preview || message.content || "暂无邮件摘要",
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
  const canCompose =
    Boolean(currentMailbox) && composeToValid && composeSubject.trim().length > 0 && !composeSending

  const handleCompose = async () => {
    if (!currentMailbox) {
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
        from: currentMailbox,
        to: composeTo.trim(),
        subject: composeSubject.trim(),
        text: composeBody.trim(),
      })
      setComposeOpen(false)
      setComposeTo("")
      setComposeSubject("")
      setComposeBody("")
      toast.success("邮件已发送")
      await queryClient.invalidateQueries({ queryKey: ["sent", currentMailbox] })
      changeTab("sent")
    } catch (error) {
      // 保留草稿，展示服务端返回的具体原因（如未授权发件、未配置 Resend）
      toast.error(getErrorMessage(error, "发送失败，请重试"))
    } finally {
      setComposeSending(false)
    }
  }

  const handleOpenCompose = () => {
    setComposeOpen(true)
  }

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
      toast.success(currentMailboxRecord.isFavorite ? "已取消收藏" : "已收藏该邮箱")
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
      title: activeTab === "inbox" ? "删除当前邮件" : "删除发送记录",
      description:
        activeTab === "inbox"
          ? "确认后会删除这封收件邮件。"
          : "确认后会删除这条发件记录。",
      confirmLabel: "确认删除",
      confirmVariant: "destructive",
      action: async () => {
        try {
          if (activeTab === "inbox") {
            await deleteInboxEmail(selectedEmailDetail.id)
          } else {
            await deleteSentEmail(selectedEmailDetail.id)
          }

          setSelectedEmailId(null)
          await queryClient.invalidateQueries({ queryKey: [activeTab, currentMailbox] })
          toast.success(activeTab === "inbox" ? "邮件已删除" : "发送记录已删除")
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
          await queryClient.invalidateQueries({ queryKey: ["inbox", currentMailbox] })
          toast.success("收件箱已清空")
        } catch {
          toast.error("清空失败，请重试")
        }
      },
    })
  }

  const handleDownloadCurrent = () => {
    if (activeTab !== "inbox" || !selectedEmailDetail?.id) {
      toast.error("当前邮件不支持下载")
      return
    }

    window.open(
      selectedEmailDetail.downloadUrl ?? getInboxEmailDownloadUrl(selectedEmailDetail.id),
      "_blank",
      "noopener,noreferrer",
    )
    toast.success("已开始下载原始邮件")
  }

  const handleCopyVerificationCode = async () => {
    if (!selectedEmailDetail?.verificationCode) {
      toast.error("当前邮件没有验证码")
      return
    }

    try {
      await navigator.clipboard.writeText(selectedEmailDetail.verificationCode)
      toast.success(`验证码 ${selectedEmailDetail.verificationCode} 已复制`)
    } catch {
      toast.error("复制失败，请重试")
    }
  }

  const handleCreateCustomMailbox = async () => {
    if (!customLocalPart.trim()) {
      toast.error("请输入自定义邮箱名前缀")
      return
    }

    try {
      setMailboxAction("create")
      await createMailbox(customLocalPart)
      setCustomLocalPart("")
      toast.success("自定义邮箱已创建")
    } catch (error) {
      toast.error(getErrorMessage(error, "创建失败，请检查格式或权限"))
    } finally {
      setMailboxAction(null)
    }
  }

  const handleGenerateMailbox = async () => {
    try {
      setMailboxAction("generate")
      await generateMailbox()
      toast.success("已生成新邮箱")
    } catch (error) {
      toast.error(getErrorMessage(error, "生成失败，请重试"))
    } finally {
      setMailboxAction(null)
    }
  }

  const handleRefreshCurrentMailbox = async () => {
    if (!currentMailbox) {
      toast.error("请先选择邮箱")
      return
    }

    try {
      await queryClient.invalidateQueries({ queryKey: [activeTab, currentMailbox] })
      if (effectiveEmailId !== null) {
        await queryClient.invalidateQueries({
          queryKey: [activeTab === "inbox" ? "email-detail" : "sent-detail", effectiveEmailId, currentMailbox],
        })
      }
      toast.success(activeTab === "inbox" ? "收件箱已刷新" : "发件箱已刷新")
    } catch {
      toast.error("刷新失败，请重试")
    }
  }

  const listPane = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="border-b border-border p-3">
        <div className="grid gap-2">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <Select value={currentMailbox || undefined} onValueChange={selectMailbox}>
              <SelectTrigger className="h-10 w-full min-w-0 rounded-xl">
                <SelectValue
                  placeholder={
                    mailboxesLoading
                      ? "邮箱加载中..."
                      : activeTab === "inbox"
                        ? "选择邮箱"
                        : "选择发件邮箱"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {mailboxes.map((mailbox) => (
                  <SelectItem key={mailbox.id} value={mailbox.address}>
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="truncate">{mailbox.address}</span>
                      {mailbox.isFavorite ? (
                        <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                      ) : null}
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
                  刷新当前{activeTab === "inbox" ? "收件箱" : "发件箱"}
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
          onValueChange={(value) => changeTab(value as "inbox" | "sent")}
        >
          <TabsList className="grid w-full grid-cols-2 rounded-xl bg-secondary">
            <TabsTrigger value="inbox" className="gap-1.5 rounded-lg">
              收件箱
              {unreadCount > 0 ? (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-none text-primary-foreground">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="sent" className="rounded-lg">
              发件箱
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <div className="min-h-0 w-full min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
        {!currentMailbox ? (
          <EmptyState
            icon={<Mail className="h-6 w-6" />}
            title="还没有选择邮箱"
            description="选择一个已有邮箱，或随机生成一个新地址开始收信。"
            action={
              <Button size="sm" className="rounded-xl" onClick={() => setMailboxDialogOpen(true)}>
                <Sparkles className="h-4 w-4" />
                生成邮箱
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
              <Button size="sm" variant="outline" className="rounded-xl" onClick={() => void listQuery.refetch()}>
                重新加载
              </Button>
            }
          />
        ) : visibleMessages.length === 0 ? (
          <EmptyState
            icon={search.trim() ? <Search className="h-6 w-6" /> : activeTab === "inbox" ? <Inbox className="h-6 w-6" /> : <Send className="h-6 w-6" />}
            title={search.trim() ? "没有匹配的邮件" : activeTab === "inbox" ? "收件箱是空的" : "还没有发出过邮件"}
            description={
              search.trim()
                ? `没有找到包含「${search.trim()}」的邮件`
                : activeTab === "inbox"
                  ? "新邮件会自动出现在这里，每 10 秒刷新一次。"
                  : undefined
            }
            action={
              activeTab === "inbox" && !search.trim() ? (
                <Button size="sm" variant="outline" className="rounded-xl" onClick={handleCopyMailbox}>
                  <Copy className="h-4 w-4" />
                  复制邮箱地址
                </Button>
              ) : undefined
            }
          />
        ) : (
        <div className="flex w-full min-w-0 max-w-full flex-col gap-0.5 p-2">
          {visibleMessages.map((message) => {
            const active = selectedEmail?.id === message.id
            const identity = getMailIdentity(message, activeTab)
            const { name, address } = splitIdentity(identity)
            const unread = activeTab === "inbox" && !message.isRead && !active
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
                        unread ? "font-semibold text-foreground" : "font-medium text-foreground/85"
                      }`}
                      title={address}
                    >
                      {name}
                    </span>
                    <span className={`shrink-0 text-[11px] tabular-nums ${unread ? "font-medium text-primary" : "text-muted-foreground"}`}>
                      {formatListTime(message.receivedAt)}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    {unread ? <span className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
                    <span className={`truncate text-[13px] ${unread ? "font-medium text-foreground" : "text-foreground/75"}`}>
                      {message.subject || "(无主题)"}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                      {message.preview || "暂无摘要"}
                    </span>
                    {message.verificationCode ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        <KeyRound className="h-3 w-3" />
                        {message.verificationCode}
                      </span>
                    ) : null}
                  </div>
                </div>
              </button>
            )
          })}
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
          <span className="shrink-0">{visibleMessages.length} 封</span>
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
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            ) : null}
          </Button>
        </>
      }
      headerContent={
        <div className="relative w-full md:max-w-[560px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索邮件"
            className="workspace-search h-10 rounded-2xl border-border pl-9"
          />
        </div>
      }
    >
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
                    {activeTab === "inbox" ? "发件人：" : "收件人："}
                  </span>
                  <span className="text-foreground">{collapsedPreview.identity}</span>
                </p>
                <p className="truncate text-sm leading-6 text-muted-foreground">
                  <span className="font-medium text-foreground">主题：</span>
                  <span className="text-foreground">{collapsedPreview.subject}</span>
                </p>
                <p className="truncate text-sm leading-6 text-muted-foreground">
                  <span className="font-medium text-foreground">正文：</span>
                  <span className="text-foreground">{collapsedPreview.preview}</span>
                </p>
              </div>
            </div>,
            document.body,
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
                  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                    event.preventDefault()
                    if (canCompose) void handleCompose()
                  }
                  if (event.key === "Escape") setComposeOpen(false)
                }}
            className="pointer-events-auto absolute inset-x-3 bg-popover bottom-3 flex max-h-[78vh] flex-col overflow-hidden rounded-2xl border border-border text-card-foreground shadow-[0_24px_80px_color-mix(in_oklab,var(--color-foreground)_16%,transparent)] animate-in fade-in-0 slide-in-from-bottom-6 duration-300 md:inset-x-auto md:bottom-24 md:right-6 md:w-[min(34rem,calc(100vw-3rem))] md:rounded-2xl md:slide-in-from-bottom-5 md:slide-in-from-right-5"
              >
                <div className="flex items-center justify-between border-b border-border px-4 py-3">
                  <div className="min-w-0">
                    <div id="compose-panel-title" className="truncate text-sm font-semibold text-foreground">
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
                    <div className="text-xs font-medium text-muted-foreground">收件人</div>
                    <Input
                      value={composeTo}
                      onChange={(event) => setComposeTo(event.target.value)}
                      placeholder="name@example.com"
                      autoFocus
                      aria-invalid={composeTo.trim().length > 0 && !composeToValid}
                      className="h-10 rounded-xl"
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <div className="text-xs font-medium text-muted-foreground">标题</div>
                    <Input
                      value={composeSubject}
                      onChange={(event) => setComposeSubject(event.target.value)}
                      placeholder="输入邮件标题"
                      className="h-10 rounded-xl"
                    />
                  </div>
                </div>

                <div className="min-h-0 flex-1 px-4 py-4">
                  <div className="mb-1.5 text-xs font-medium text-muted-foreground">正文</div>
                  <Textarea
                    value={composeBody}
                    onChange={(event) => setComposeBody(event.target.value)}
                    placeholder="输入邮件正文..."
                    className="h-full min-h-[220px] resize-none rounded-xl"
                  />
                </div>

                <div className="flex items-center justify-between border-t border-border px-4 py-3">
                  <div className="min-w-0 truncate text-xs text-muted-foreground">
                    发件人 <span className="font-medium text-foreground">{currentMailbox || "未选择邮箱"}</span>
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
            document.body,
          )
        : null}
      <div className="flex h-full min-h-0 flex-col overflow-hidden">
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div
            className={`workspace-panel-soft relative z-20 hidden min-h-0 min-w-0 shrink-0 border-r border-border transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:block ${
              desktopListCollapsed ? "w-[76px]" : "w-[300px]"
            } ${
              desktopListCollapsed ? "overflow-visible" : "overflow-hidden"
            }`}
          >
            {desktopListCollapsed ? (
              collapsedRail
            ) : (
              <div className="flex h-full min-h-0 min-w-0 flex-col animate-in fade-in-0 slide-in-from-left-2 duration-300">
                {listPane}
              </div>
            )}
          </div>

          <div className="relative z-0 min-w-0 flex-1 overflow-hidden p-2 md:p-3">
            <div className={`${panelClassName()} flex h-full min-h-0 flex-col`}>
              {!selectedEmailDetail ? (
                <EmptyState
                  icon={<MailOpen className="h-6 w-6" />}
                  title={currentMailbox ? "选择一封邮件开始阅读" : "先选择或生成一个邮箱"}
                  description={
                    currentMailbox
                      ? `当前邮箱：${currentMailbox}`
                      : "生成后即可用这个地址接收验证码和通知邮件。"
                  }
                  action={
                    currentMailbox ? (
                      <Button size="sm" variant="outline" className="rounded-xl" onClick={handleCopyMailbox}>
                        <Copy className="h-4 w-4" />
                        复制邮箱地址
                      </Button>
                    ) : (
                      <Button size="sm" className="rounded-xl" onClick={() => setMailboxDialogOpen(true)}>
                        <Sparkles className="h-4 w-4" />
                        生成邮箱
                      </Button>
                    )
                  }
                />
              ) : (
                <>
                  {/* 头部：主题 + 发件人 + 操作 */}
                  <div className="border-b border-border px-4 pb-4 pt-4 md:px-6 md:pt-5">
                    <div className="flex items-start justify-between gap-3">
                      <h2 className="min-w-0 flex-1 text-lg font-semibold leading-snug tracking-tight text-foreground md:text-xl">
                        {selectedEmailDetail.subject || "(无主题)"}
                      </h2>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {activeTab === "inbox" ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button variant="ghost" size="icon" className="rounded-xl" onClick={handleDownloadCurrent}>
                                <Download className="h-4 w-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" sideOffset={8}>下载原始邮件 (.eml)</TooltipContent>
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
                            {activeTab === "inbox" ? "删除邮件" : "删除发送记录"}
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center gap-3">
                      <MailIdentityAvatar identity={(activeTab === "inbox" ? selectedEmailDetail?.sender : selectedEmailDetail?.recipients) ?? ""} size="lg" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <span className="truncate text-sm font-semibold text-foreground">
                            {splitIdentity((activeTab === "inbox" ? selectedEmailDetail?.sender : selectedEmailDetail?.recipients) ?? "").name || "未知"}
                          </span>
                          <span className="truncate text-xs text-muted-foreground">
                            {splitIdentity((activeTab === "inbox" ? selectedEmailDetail?.sender : selectedEmailDetail?.recipients) ?? "").address}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-xs text-muted-foreground">
                          {activeTab === "inbox" ? "发送至 " : "来自 "}
                          {currentMailbox || "--"}
                          {selectedEmailDetail.receivedAt ? ` · ${formatDetailTime(selectedEmailDetail.receivedAt)}` : ""}
                        </div>
                      </div>
                      {canShowHtml ? (
                        <Tabs value={detailView} onValueChange={(value) => setDetailView(value as "text" | "html")}>
                          <TabsList className="h-8 rounded-lg bg-secondary">
                            <TabsTrigger value="html" className="rounded-md px-2.5 text-xs">
                              网页
                            </TabsTrigger>
                            <TabsTrigger value="text" className="rounded-md px-2.5 text-xs">
                              纯文本
                            </TabsTrigger>
                          </TabsList>
                        </Tabs>
                      ) : null}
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
                            <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-emerald-700/80 dark:text-emerald-300/80">
                              验证码
                            </div>
                            <div className="font-mono text-2xl font-semibold tracking-[0.28em] text-emerald-700 dark:text-emerald-200">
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

                  {/* 正文 */}
                  <div className="relative min-h-0 flex-1">
                    {detailLoading ? (
                      <div className="absolute inset-x-0 top-0 z-10 h-0.5 overflow-hidden bg-primary/10">
                        <div className="h-full w-1/3 animate-[loading-bar_1s_ease-in-out_infinite] bg-primary" />
                      </div>
                    ) : null}
                    {detailView === "html" && canShowHtml ? (
                      <iframe
                        title={selectedEmailDetail.subject || "email-preview"}
                        srcDoc={emailSrcDoc}
                        // 不给 allow-scripts / allow-same-origin：邮件中的脚本无法执行，也无法以本站身份调用接口
                        sandbox="allow-popups allow-popups-to-escape-sandbox"
                        referrerPolicy="no-referrer"
                        className="h-full min-h-0 w-full rounded-b-2xl bg-white"
                      />
                    ) : (
                      <ScrollArea className="h-full">
                        <div className="whitespace-pre-wrap break-words px-4 py-5 text-[14px] leading-7 text-foreground/85 md:px-6">
                          {selectedEmailDetail.content?.trim() ||
                            (detailLoading ? "正在加载邮件内容..." : "这封邮件没有纯文本内容。")}
                        </div>
                      </ScrollArea>
                    )}
                  </div>
                </>
              )}

              {/* 底部操作条 */}
              <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2.5 md:px-6">
                <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="secondary" className="rounded-full">
                    {activeTab === "inbox" ? "收件箱" : "发件箱"}
                  </Badge>
                  {currentMailboxRecord?.isFavorite ? (
                    <Badge variant="secondary" className="gap-1 rounded-full">
                      <Star className="h-3 w-3 fill-amber-400 text-amber-500" />
                      已收藏
                    </Badge>
                  ) : null}
                  {activeTab === "inbox" && inboxQuery.isFetching && !inboxQuery.isLoading ? (
                    <span className="inline-flex items-center gap-1">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      同步中
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  {session?.role !== "mailbox" ? (
                    <Button size="sm" className="rounded-xl" onClick={handleOpenCompose} disabled={!currentMailbox}>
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
                      disabled={!currentMailbox || (inboxQuery.data?.length ?? 0) === 0}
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
            <DialogDescription>这里集中处理切换、生成、转发和收藏。</DialogDescription>
          </DialogHeader>
          <div className="grid flex-1 gap-5 overflow-y-auto pr-1">
            <section className="grid gap-2">
              <div className="text-xs font-medium text-muted-foreground">当前邮箱</div>
              <div className="flex gap-2">
                <Select value={currentMailbox || undefined} onValueChange={selectMailbox}>
                  <SelectTrigger className="h-10 w-full min-w-0 rounded-xl">
                    <SelectValue placeholder={mailboxesLoading ? "邮箱加载中..." : "选择邮箱"} />
                  </SelectTrigger>
                  <SelectContent>
                    {mailboxes.map((mailbox) => (
                      <SelectItem key={mailbox.id} value={mailbox.address}>
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="truncate">{mailbox.address}</span>
                          {mailbox.isFavorite ? (
                            <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                          ) : null}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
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
                  aria-label={currentMailboxRecord?.isFavorite ? "取消收藏" : "收藏邮箱"}
                >
                  <Star
                    className={`h-4 w-4 ${currentMailboxRecord?.isFavorite ? "fill-amber-400 text-amber-500" : ""}`}
                  />
                </Button>
              </div>
            </section>

            <section className="grid gap-3 rounded-2xl border border-border p-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-medium text-foreground">新建邮箱</div>
                <Select value={selectedDomain} onValueChange={setSelectedDomain}>
                  <SelectTrigger className="h-8 w-auto min-w-[140px] rounded-lg text-xs">
                    <SelectValue placeholder={domainsLoading ? "域名加载中..." : "选择域名"} />
                  </SelectTrigger>
                  <SelectContent>
                    {domains.map((domain) => (
                      <SelectItem key={domain} value={domain}>
                        @{domain}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="rounded-xl bg-secondary/60 px-3 py-3">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>随机名称长度</span>
                  <span className="font-mono font-medium text-foreground">{mailboxLength[0]} 位</span>
                </div>
                <Slider
                  className="mt-3"
                  value={mailboxLength}
                  min={8}
                  max={16}
                  step={1}
                  onValueChange={setMailboxLength}
                />
              </div>
              <Button
                className="rounded-xl"
                disabled={isMailboxActionBusy || domainsLoading}
                onClick={() => void handleGenerateMailbox()}
              >
                {mailboxAction === "generate" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {mailboxAction === "generate" ? "生成中..." : "随机生成"}
              </Button>
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <div className="h-px flex-1 bg-border" />
                或自定义前缀
                <div className="h-px flex-1 bg-border" />
              </div>
              <div className="flex gap-2">
                <div className="relative min-w-0 flex-1">
                  <Input
                    value={customLocalPart}
                    onChange={(event) => setCustomLocalPart(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void handleCreateCustomMailbox()
                    }}
                    placeholder="例如 hello"
                    className="h-10 rounded-xl pr-28"
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 max-w-[104px] -translate-y-1/2 truncate text-xs text-muted-foreground">
                    @{selectedDomain || "domain"}
                  </span>
                </div>
                <Button
                  variant="outline"
                  className="shrink-0 rounded-xl"
                  disabled={isMailboxActionBusy || domainsLoading || !customLocalPart.trim()}
                  onClick={handleCreateCustomMailbox}
                >
                  {mailboxAction === "create" ? "创建中..." : "创建"}
                </Button>
              </div>
            </section>

            <section className="grid gap-2">
              <div className="text-xs font-medium text-muted-foreground">自动转发</div>
              <div className="flex gap-2">
                <Input
                  value={forwardAddress}
                  onChange={(event) => setComposeForwardAddress(event.target.value)}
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
                转发目标需先在 Cloudflare Email Routing 的「目标地址」中完成验证。
              </p>
            </section>
          </div>
        </DialogContent>
      </Dialog>
      <Sheet open={mobileListOpen} onOpenChange={setMobileListOpen}>
        <SheetContent side="left" className="w-[320px] border-r bg-popover p-0 text-popover-foreground">
          <SheetHeader className="border-b border-border">
            <SheetTitle>收发件箱</SheetTitle>
            <SheetDescription>移动端通过抽屉查看收件箱与发件箱</SheetDescription>
          </SheetHeader>
          {listPane}
        </SheetContent>
      </Sheet>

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

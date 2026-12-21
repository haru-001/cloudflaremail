import { useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eraser,
  Globe,
  KeyRound,
  Lock,
  LockOpen,
  Loader2,
  Mailbox,
  Minus,
  Plus,
  Search,
  Send,
  Shield,
  ShieldCheck,
  Trash2,
  UserRound,
  Users,
  X,
} from "lucide-react"
import type React from "react"
import { toast } from "sonner"

import { AccountMailReview } from "@/components/account-mail-review"
import { AppShell } from "@/components/app-shell"
import {
  assignUserMailbox,
  clearUsersEmails,
  previewClearUsersEmails,
  type CleanupPreview,
  createUser,
  deleteUser,
  fetchDomainOverview,
  fetchUserDomains,
  fetchUserMailboxes,
  fetchUsersPage,
  getErrorMessage,
  grantUserDomain,
  revokeUserDomain,
  searchAllMailboxes,
  setDomainPrivate,
  unassignUserMailbox,
  updateUser,
} from "@/lib/api"
import { useAppState } from "@/lib/app-state"
import { identityHue, parseServerDate } from "@/lib/mail-format"
import { type UserRecord } from "@/lib/mock-mail"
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

function panelClassName() {
  return "workspace-panel rounded-2xl border border-border text-card-foreground shadow-[0_8px_30px_color-mix(in_oklab,var(--color-foreground)_6%,transparent)]"
}

const PAGE_SIZE = 10

function formatDate(value: string) {
  const date = parseServerDate(value)
  if (!date) return value || "--"
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function UserAvatar({
  name,
  size = "md",
}: {
  name: string
  size?: "md" | "lg"
}) {
  const hue = identityHue(name || "-")
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-xl font-semibold text-white uppercase ${
        size === "lg" ? "size-12 text-base" : "size-9 text-xs"
      }`}
      style={{
        background: `linear-gradient(135deg, oklch(0.7 0.14 ${hue}), oklch(0.56 0.15 ${(hue + 35) % 360}))`,
      }}
    >
      {name.slice(0, 2)}
    </span>
  )
}

function StatCard({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode
  label: string
  value: React.ReactNode
  tone: string
}) {
  return (
    <div className={`${panelClassName()} flex items-center gap-3 p-4`}>
      <div
        className={`flex size-10 items-center justify-center rounded-xl ${tone}`}
      >
        {icon}
      </div>
      <div>
        <div className="text-[11px] text-muted-foreground">{label}</div>
        <div className="text-xl font-semibold tracking-tight text-foreground tabular-nums">
          {value}
        </div>
      </div>
    </div>
  )
}

/** 开关：发件权限等布尔设置 */
function Switch({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean
  disabled?: boolean
  onChange: () => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:opacity-50 ${
        checked ? "bg-primary" : "bg-muted-foreground/25"
      }`}
    >
      <span
        className={`inline-block size-5 rounded-full bg-white shadow transition ${checked ? "translate-x-[22px]" : "translate-x-0.5"}`}
      />
    </button>
  )
}

export function AdminPage() {
  const queryClient = useQueryClient()
  const { session, users } = useAppState()
  const [page, setPage] = useState(1)
  const [userKeyword, setUserKeyword] = useState("")
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [newUsername, setNewUsername] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [newRole, setNewRole] = useState<"admin" | "user">("user")
  const [newMailboxLimit, setNewMailboxLimit] = useState("10")
  const [newCanSend, setNewCanSend] = useState(false)
  const [limitDraft, setLimitDraft] = useState<string | null>(null)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [passwordDraft, setPasswordDraft] = useState("")
  const [mailboxKeyword, setMailboxKeyword] = useState("")
  const [deleteTarget, setDeleteTarget] = useState<UserRecord | null>(null)
  // 批量清空邮件：勾选的用户 + 清空选项
  const [checkedUserIds, setCheckedUserIds] = useState<number[]>([])
  const [clearTargets, setClearTargets] = useState<UserRecord[]>([])
  const [clearDays, setClearDays] = useState("0")
  const [clearOnlyCodes, setClearOnlyCodes] = useState(false)
  const [clearIncludeDomains, setClearIncludeDomains] = useState(false)
  const [clearPreview, setClearPreview] = useState<CleanupPreview | null>(null)
  const [clearDeleteIds, setClearDeleteIds] = useState<number[]>([])
  const activeSenders = users.filter((user) => user.canSend).length

  // 域名授权总览：每个域名是否私有、授权给了谁
  const domainsQuery = useQuery({
    queryKey: ["admin-domains"],
    queryFn: fetchDomainOverview,
    enabled: session?.role === "admin",
  })
  const domainRows = domainsQuery.data ?? []
  const totalMailboxes = domainRows.reduce(
    (sum, row) => sum + row.mailbox_count,
    0
  )

  const usersQuery = useQuery({
    queryKey: ["users-page", page],
    queryFn: () => fetchUsersPage({ page, size: PAGE_SIZE, sort: "desc" }),
  })
  const userRows = useMemo(() => usersQuery.data?.list ?? [], [usersQuery.data])
  const filteredUsers = useMemo(() => {
    const keyword = userKeyword.trim().toLowerCase()
    return keyword
      ? userRows.filter((user) => user.username.toLowerCase().includes(keyword))
      : userRows
  }, [userKeyword, userRows])
  // 默认选中第一个用户，右侧直接展示详情
  const selectedUser =
    userRows.find((user) => user.id === selectedUserId) ??
    filteredUsers[0] ??
    null
  const userMailboxesQuery = useQuery({
    queryKey: ["user-mailboxes", selectedUser?.id ?? null],
    queryFn: () => fetchUserMailboxes(selectedUser?.id as number),
    enabled: Boolean(selectedUser),
  })

  const total = usersQuery.data?.total ?? 0
  const hasMore = usersQuery.data?.hasMore ?? false
  const totalPages = Math.max(
    1,
    hasMore ? page + 1 : Math.ceil(Math.max(total, 1) / PAGE_SIZE)
  )
  const assigned = userMailboxesQuery.data ?? []
  const assignedAddresses = new Set(assigned.map((item) => item.address))
  const keyword = mailboxKeyword.trim().toLowerCase()
  // 分配邮箱要能搜到全站的邮箱（管理员自己的列表默认只有自己名下的）
  const assignSearchQuery = useQuery({
    queryKey: ["admin-assign-search", keyword],
    queryFn: () => searchAllMailboxes(keyword, 60),
    enabled: Boolean(selectedUser),
    staleTime: 10_000,
  })
  const assignable = (assignSearchQuery.data ?? [])
    .filter((mailbox) => !assignedAddresses.has(mailbox.address))
    .slice(0, 50)
  const userDomainsQuery = useQuery({
    queryKey: ["user-domains", selectedUser?.id ?? null],
    queryFn: () => fetchUserDomains(selectedUser?.id as number),
    enabled: Boolean(selectedUser),
  })
  const grantedDomains = new Set(userDomainsQuery.data ?? [])
  const limit = selectedUser?.mailboxLimit ?? 10
  const usage = selectedUser
    ? Math.min(
        100,
        Math.round(
          ((assigned.length || selectedUser.mailboxCount) /
            Math.max(limit, 1)) *
            100
        )
      )
    : 0

  const refreshAdminData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["users"] }),
      queryClient.invalidateQueries({ queryKey: ["users-page"] }),
      queryClient.invalidateQueries({ queryKey: ["user-mailboxes"] }),
      queryClient.invalidateQueries({ queryKey: ["mailboxes"] }),
      queryClient.invalidateQueries({ queryKey: ["mailboxes-page"] }),
      queryClient.invalidateQueries({ queryKey: ["quota"] }),
      queryClient.invalidateQueries({ queryKey: ["admin-domains"] }),
      queryClient.invalidateQueries({ queryKey: ["user-domains"] }),
      queryClient.invalidateQueries({ queryKey: ["admin-assign-search"] }),
    ])
  }

  const toggleUserDomain = async (user: UserRecord, domain: string) => {
    const granted = grantedDomains.has(domain)
    setBusy(`domain:${domain}`)
    try {
      if (granted) await revokeUserDomain(user.username, domain)
      else await grantUserDomain(user.username, domain)
      await refreshAdminData()
      toast.success(
        granted
          ? `已取消 ${user.username} 的 ${domain} 授权`
          : `已把 ${domain} 授权给 ${user.username}`
      )
    } catch (error) {
      toast.error(getErrorMessage(error, "更新域名授权失败"))
    } finally {
      setBusy(null)
    }
  }

  const toggleDomainPrivate = async (domain: string, isPrivate: boolean) => {
    setBusy(`private:${domain}`)
    try {
      await setDomainPrivate(domain, isPrivate)
      await refreshAdminData()
      toast.success(
        isPrivate
          ? `${domain} 已设为私有，只有被授权的用户能用`
          : `${domain} 已设为公开`
      )
    } catch (error) {
      toast.error(getErrorMessage(error, "更新域名设置失败"))
    } finally {
      setBusy(null)
    }
  }

  const toggleChecked = (id: number) =>
    setCheckedUserIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id]
    )

  const openClearDialog = (targets: UserRecord[]) => {
    if (!targets.length) return
    setClearDays("0")
    setClearOnlyCodes(false)
    setClearIncludeDomains(false)
    setClearPreview(null)
    setClearDeleteIds([])
    setClearTargets(targets)
  }

  const clearPayload = () => ({
    userIds: clearTargets.map((user) => user.id),
    days: Number(clearDays) || 0,
    onlyCodes: clearOnlyCodes,
    includeDomains: clearIncludeDomains,
  })

  // 先检查：列出要删的数量和包含账号信息的邮件
  const handleCheckClear = async () => {
    if (!clearTargets.length) return
    setBusy("clear")
    try {
      setClearDeleteIds([])
      setClearPreview(await previewClearUsersEmails(clearPayload()))
    } catch (error) {
      toast.error(getErrorMessage(error, "检查失败"))
    } finally {
      setBusy(null)
    }
  }

  const handleClearEmails = async () => {
    if (!clearTargets.length) return
    setBusy("clear")
    try {
      const result = await clearUsersEmails({
        ...clearPayload(),
        alsoDeleteIds: clearDeleteIds,
      })
      await Promise.all(
        [
          "recent-inbox",
          "inbox",
          "unread-counts",
          "search-inbox",
          "email-detail",
        ].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))
      )
      toast.success(
        `已删除 ${result.deleted} 封邮件${result.kept ? `，保留 ${result.kept} 封含账号信息的邮件` : ""}`
      )
      setClearPreview(null)
      setClearTargets([])
      setCheckedUserIds([])
    } catch (error) {
      toast.error(getErrorMessage(error, "清空邮件失败"))
    } finally {
      setBusy(null)
    }
  }

  const selectUser = (id: number) => {
    setSelectedUserId(id)
    setLimitDraft(null)
    setMailboxKeyword("")
  }

  const handleToggleSend = async (user: UserRecord) => {
    setBusy("send")
    try {
      await updateUser(user.id, { can_send: !user.canSend })
      await refreshAdminData()
      toast.success(user.canSend ? "已关闭发件权限" : "已开启发件权限")
    } catch (error) {
      toast.error(getErrorMessage(error, "更新发件权限失败"))
    } finally {
      setBusy(null)
    }
  }

  const handleToggleRole = async (user: UserRecord) => {
    setBusy("role")
    try {
      await updateUser(user.id, {
        role: user.role === "admin" ? "user" : "admin",
      })
      await refreshAdminData()
      toast.success(user.role === "admin" ? "已改为普通用户" : "已设为管理员")
    } catch (error) {
      toast.error(getErrorMessage(error, "更新角色失败"))
    } finally {
      setBusy(null)
    }
  }

  const handleSaveLimit = async (user: UserRecord) => {
    const value = Number(limitDraft)
    if (!Number.isFinite(value) || value < 0) {
      toast.error("请输入有效的数字")
      return
    }
    setBusy("limit")
    try {
      await updateUser(user.id, { mailboxLimit: Math.floor(value) })
      setLimitDraft(null)
      await refreshAdminData()
      toast.success("邮箱上限已更新")
    } catch (error) {
      toast.error(getErrorMessage(error, "更新上限失败"))
    } finally {
      setBusy(null)
    }
  }

  const handleSavePassword = async () => {
    if (!selectedUser || !passwordDraft.trim()) return
    setBusy("password")
    try {
      await updateUser(selectedUser.id, { password: passwordDraft.trim() })
      setPasswordOpen(false)
      setPasswordDraft("")
      toast.success("密码已更新")
    } catch (error) {
      toast.error(getErrorMessage(error, "修改密码失败"))
    } finally {
      setBusy(null)
    }
  }

  const handleCreateUser = async () => {
    if (!newUsername.trim() || !newPassword.trim()) return
    setBusy("create")
    try {
      const created = await createUser({
        username: newUsername.trim(),
        password: newPassword.trim(),
        role: newRole,
        mailboxLimit: Number(newMailboxLimit) || 0,
      })
      if (newCanSend && created?.id) {
        await updateUser(created.id, { can_send: true })
      }
      setCreateOpen(false)
      setNewUsername("")
      setNewPassword("")
      setNewRole("user")
      setNewMailboxLimit("10")
      setNewCanSend(false)
      await refreshAdminData()
      if (created?.id) setSelectedUserId(created.id)
      toast.success("用户已创建")
    } catch (error) {
      toast.error(getErrorMessage(error, "创建用户失败"))
    } finally {
      setBusy(null)
    }
  }

  const handleDeleteUser = async () => {
    if (!deleteTarget) return
    try {
      await deleteUser(deleteTarget.id)
      if (selectedUserId === deleteTarget.id) setSelectedUserId(null)
      await refreshAdminData()
      toast.success("用户已删除")
      setDeleteTarget(null)
    } catch (error) {
      toast.error(getErrorMessage(error, "删除用户失败"))
    }
  }

  const handleAssign = async (address: string) => {
    if (!selectedUser) return
    setBusy(`assign:${address}`)
    try {
      await assignUserMailbox(selectedUser.username, address)
      await refreshAdminData()
      toast.success(`已分配 ${address}`)
    } catch (error) {
      toast.error(getErrorMessage(error, "分配邮箱失败"))
    } finally {
      setBusy(null)
    }
  }

  const handleUnassign = async (address: string) => {
    if (!selectedUser) return
    setBusy(`unassign:${address}`)
    try {
      await unassignUserMailbox(selectedUser.username, address)
      await refreshAdminData()
      toast.success(`已移除 ${address}`)
    } catch (error) {
      toast.error(getErrorMessage(error, "取消分配失败"))
    } finally {
      setBusy(null)
    }
  }

  return (
    <AppShell
      currentRoute="/admin"
      headerContent={
        <div className="flex w-full items-center justify-end">
          <Button className="rounded-xl" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            新建用户
          </Button>
        </div>
      }
    >
      <div className="flex h-full min-h-0 flex-col overflow-y-auto">
        <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-3 p-3 md:p-4">
          <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard
              icon={<Shield className="h-5 w-5" />}
              label="当前身份"
              value={
                <span className="text-base">
                  {session?.role === "admin" ? "管理员" : "访客"}
                </span>
              }
              tone="bg-primary/12 text-primary"
            />
            <StatCard
              icon={<Users className="h-5 w-5" />}
              label="用户"
              value={total || users.length}
              tone="bg-sky-500/12 text-sky-600 dark:text-sky-300"
            />
            <StatCard
              icon={<Send className="h-5 w-5" />}
              label="可发件用户"
              value={activeSenders}
              tone="bg-emerald-500/12 text-emerald-600 dark:text-emerald-300"
            />
            <StatCard
              icon={<Mailbox className="h-5 w-5" />}
              label="全站邮箱"
              value={totalMailboxes}
              tone="bg-amber-500/12 text-amber-600 dark:text-amber-300"
            />
          </section>

          <section className="grid min-h-[520px] gap-3 lg:grid-cols-[320px_minmax(0,1fr)]">
            {/* 用户列表 */}
            <div
              className={`${panelClassName()} flex min-h-0 flex-col overflow-hidden`}
            >
              <div className="border-b border-border p-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={userKeyword}
                    onChange={(event) => setUserKeyword(event.target.value)}
                    placeholder="筛选本页用户"
                    className="h-9 rounded-xl pl-9"
                  />
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-2">
                {filteredUsers.length === 0 ? (
                  <div className="px-3 py-10 text-center text-sm text-muted-foreground">
                    {usersQuery.isLoading ? "用户加载中..." : "暂无用户"}
                  </div>
                ) : (
                  filteredUsers.map((user) => {
                    const active = selectedUser?.id === user.id
                    const checked = checkedUserIds.includes(user.id)
                    return (
                      <div
                        key={user.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => selectUser(user.id)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") selectUser(user.id)
                        }}
                        className={`relative flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                          active
                            ? "bg-primary/10 ring-1 ring-primary/20"
                            : "hover:bg-foreground/[0.04]"
                        }`}
                      >
                        {active ? (
                          <span className="absolute inset-y-2.5 left-0 w-[3px] rounded-r-full bg-primary" />
                        ) : null}
                        <input
                          type="checkbox"
                          checked={checked}
                          onClick={(event) => event.stopPropagation()}
                          onChange={() => toggleChecked(user.id)}
                          aria-label={`选择 ${user.username}`}
                          className="size-3.5 shrink-0 accent-[var(--color-primary)]"
                        />
                        <UserAvatar name={user.username} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-medium text-foreground">
                              {user.username}
                            </span>
                            {user.role === "admin" ? (
                              <span className="rounded bg-primary/12 px-1 text-[10px] font-medium text-primary">
                                管理员
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                            <span>
                              {user.mailboxCount}/{user.mailboxLimit ?? 10}{" "}
                              个邮箱
                            </span>
                            {user.canSend ? (
                              <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                                <Send className="h-3 w-3" />
                                可发件
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
              {checkedUserIds.length > 0 ? (
                <div className="flex items-center gap-2 border-t border-border bg-primary/5 px-3 py-2">
                  <span className="min-w-0 flex-1 text-xs text-foreground">
                    已选 {checkedUserIds.length} 个用户
                  </span>
                  <Button
                    variant="destructive"
                    size="sm"
                    className="h-7 rounded-lg px-2 text-xs"
                    onClick={() =>
                      openClearDialog(
                        userRows.filter((user) =>
                          checkedUserIds.includes(user.id)
                        )
                      )
                    }
                  >
                    <Eraser className="h-3.5 w-3.5" />
                    清空邮件
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 rounded-lg px-2 text-xs"
                    onClick={() => setCheckedUserIds([])}
                  >
                    取消
                  </Button>
                </div>
              ) : null}
              <div className="flex items-center justify-between border-t border-border px-3 py-2.5 text-xs text-muted-foreground">
                <span className="tabular-nums">
                  {page} / {totalPages} 页 · 共{" "}
                  {Math.max(total, userRows.length)} 人
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-7 rounded-lg"
                    disabled={page <= 1}
                    onClick={() => setPage((value) => Math.max(1, value - 1))}
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-7 rounded-lg"
                    disabled={!hasMore && page >= totalPages}
                    onClick={() =>
                      setPage((value) => Math.min(totalPages, value + 1))
                    }
                  >
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </div>

            {/* 用户详情 */}
            <div
              className={`${panelClassName()} flex min-h-0 flex-col overflow-hidden`}
            >
              {!selectedUser ? (
                <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
                  <div className="flex size-14 items-center justify-center rounded-2xl bg-primary/8 text-primary ring-1 ring-primary/15">
                    <UserRound className="h-6 w-6" />
                  </div>
                  <div className="mt-4 text-sm font-medium text-foreground">
                    还没有用户
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    新建用户后，可以在这里分配邮箱和设置权限。
                  </p>
                  <Button
                    size="sm"
                    className="mt-4 rounded-xl"
                    onClick={() => setCreateOpen(true)}
                  >
                    <Plus className="h-4 w-4" />
                    新建用户
                  </Button>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-4 border-b border-border p-4 md:p-5">
                    <UserAvatar name={selectedUser.username} size="lg" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <h2 className="truncate text-lg font-semibold tracking-tight text-foreground">
                          {selectedUser.username}
                        </h2>
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
                            selectedUser.role === "admin"
                              ? "bg-primary/12 text-primary"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {selectedUser.role === "admin"
                            ? "管理员"
                            : "普通用户"}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        创建于 {formatDate(selectedUser.createdAt)} · ID{" "}
                        {selectedUser.id}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="rounded-xl"
                        onClick={() => openClearDialog([selectedUser])}
                      >
                        <Eraser className="h-3.5 w-3.5" />
                        清空邮件
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="rounded-xl"
                        onClick={() => setPasswordOpen(true)}
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        改密码
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="rounded-xl text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => setDeleteTarget(selectedUser)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        删除
                      </Button>
                    </div>
                  </div>

                  <div className="grid min-h-0 flex-1 gap-0 overflow-y-auto md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
                    {/* 权限与配额 */}
                    <div className="grid content-start gap-3 border-b border-border p-4 md:border-r md:border-b-0 md:p-5">
                      <div className="text-xs font-medium tracking-[0.12em] text-muted-foreground uppercase">
                        权限与配额
                      </div>
                      <div className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
                        <div>
                          <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                            <Send className="h-3.5 w-3.5 text-emerald-600" />
                            发件权限
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            关闭后只能收信，界面不显示写邮件
                          </div>
                        </div>
                        <Switch
                          checked={selectedUser.canSend}
                          disabled={busy === "send"}
                          onChange={() => void handleToggleSend(selectedUser)}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-3 rounded-xl border border-border p-3">
                        <div>
                          <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                            <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                            管理员
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            可以管理所有邮箱；默认只看自己的，点顶部「总览」看全站
                          </div>
                        </div>
                        <Switch
                          checked={selectedUser.role === "admin"}
                          disabled={busy === "role"}
                          onChange={() => void handleToggleRole(selectedUser)}
                        />
                      </div>
                      <div className="rounded-xl border border-border p-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                            <Mailbox className="h-3.5 w-3.5 text-amber-600" />
                            邮箱上限
                          </div>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            已用 {assigned.length || selectedUser.mailboxCount}{" "}
                            / {limit}
                          </span>
                        </div>
                        <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-muted">
                          <div
                            className={`h-full rounded-full transition-all ${usage >= 90 ? "bg-rose-500" : usage >= 70 ? "bg-amber-500" : "bg-primary"}`}
                            style={{ width: `${usage}%` }}
                          />
                        </div>
                        <div className="mt-3 flex items-center gap-2">
                          <Button
                            variant="outline"
                            size="icon"
                            className="size-8 rounded-lg"
                            onClick={() =>
                              setLimitDraft(
                                String(
                                  Math.max(0, Number(limitDraft ?? limit) - 5)
                                )
                              )
                            }
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </Button>
                          <Input
                            value={limitDraft ?? String(limit)}
                            onChange={(event) =>
                              setLimitDraft(
                                event.target.value.replace(/[^\d]/g, "")
                              )
                            }
                            className="h-8 w-20 rounded-lg text-center tabular-nums"
                          />
                          <Button
                            variant="outline"
                            size="icon"
                            className="size-8 rounded-lg"
                            onClick={() =>
                              setLimitDraft(
                                String(Number(limitDraft ?? limit) + 5)
                              )
                            }
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </Button>
                          {limitDraft !== null &&
                          Number(limitDraft) !== limit ? (
                            <Button
                              size="sm"
                              className="h-8 rounded-lg"
                              disabled={busy === "limit"}
                              onClick={() => void handleSaveLimit(selectedUser)}
                            >
                              {busy === "limit" ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Check className="h-3.5 w-3.5" />
                              )}
                              保存
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {/* 根域名授权 */}
                    <div className="grid content-start gap-2 border-t border-border p-4 md:order-last md:col-span-2 md:p-5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5 text-xs font-medium tracking-[0.12em] text-muted-foreground uppercase">
                          <Globe className="h-3.5 w-3.5" />
                          根域名授权
                        </div>
                        <span className="text-[11px] text-muted-foreground">
                          授权后可在该域名下任意创建邮箱（不占上限），并看到该域名下的全部邮件
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {domainRows.length === 0 ? (
                          <span className="text-xs text-muted-foreground">
                            {domainsQuery.isLoading
                              ? "加载中..."
                              : "没有配置域名"}
                          </span>
                        ) : (
                          domainRows.map((row) => {
                            const granted = grantedDomains.has(row.domain)
                            return (
                              <button
                                key={row.domain}
                                type="button"
                                disabled={
                                  busy === `domain:${row.domain}` ||
                                  userDomainsQuery.isLoading
                                }
                                onClick={() =>
                                  void toggleUserDomain(
                                    selectedUser,
                                    row.domain
                                  )
                                }
                                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-xs transition disabled:opacity-60 ${
                                  granted
                                    ? "border-primary/40 bg-primary/10 text-primary"
                                    : "border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                                }`}
                                title={granted ? "点击取消授权" : "点击授权"}
                              >
                                {busy === `domain:${row.domain}` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : granted ? (
                                  <Check className="h-3 w-3" />
                                ) : (
                                  <Plus className="h-3 w-3" />
                                )}
                                @{row.domain}
                                {row.is_private ? (
                                  <Lock className="h-3 w-3 opacity-70" />
                                ) : null}
                              </button>
                            )
                          })
                        )}
                      </div>
                    </div>

                    {/* 邮箱分配 */}
                    <div className="grid min-h-0 content-start gap-3 p-4 md:p-5">
                      <div className="flex items-center justify-between">
                        <div className="text-xs font-medium tracking-[0.12em] text-muted-foreground uppercase">
                          已分配邮箱
                        </div>
                        <span className="text-xs text-muted-foreground">
                          {assigned.length} 个
                        </span>
                      </div>
                      <div className="flex max-h-[200px] flex-wrap content-start gap-1.5 overflow-y-auto">
                        {userMailboxesQuery.isLoading ? (
                          <span className="text-xs text-muted-foreground">
                            加载中...
                          </span>
                        ) : assigned.length === 0 ? (
                          <span className="rounded-xl border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                            还没有分配邮箱，从下方列表添加
                          </span>
                        ) : (
                          assigned.map((mailbox) => (
                            <span
                              key={mailbox.id}
                              className="group inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-secondary/60 py-1 pr-1 pl-2 font-mono text-xs text-foreground"
                            >
                              <span
                                className="size-1.5 shrink-0 rounded-full"
                                style={{
                                  backgroundColor: `oklch(0.66 0.15 ${identityHue(mailbox.address)})`,
                                }}
                              />
                              <span className="truncate">
                                {mailbox.address}
                              </span>
                              <button
                                type="button"
                                disabled={
                                  busy === `unassign:${mailbox.address}`
                                }
                                onClick={() =>
                                  void handleUnassign(mailbox.address)
                                }
                                className="rounded p-0.5 text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
                                aria-label={`移除 ${mailbox.address}`}
                              >
                                {busy === `unassign:${mailbox.address}` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <X className="h-3 w-3" />
                                )}
                              </button>
                            </span>
                          ))
                        )}
                      </div>

                      <div className="mt-2 text-xs font-medium tracking-[0.12em] text-muted-foreground uppercase">
                        添加邮箱
                      </div>
                      <div className="relative">
                        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          value={mailboxKeyword}
                          onChange={(event) =>
                            setMailboxKeyword(event.target.value)
                          }
                          placeholder="搜索邮箱地址"
                          className="h-9 rounded-xl pl-9"
                        />
                      </div>
                      <div className="max-h-[240px] overflow-y-auto rounded-xl border border-border">
                        {assignable.length === 0 ? (
                          <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                            没有可添加的邮箱
                          </div>
                        ) : (
                          assignable.map((mailbox) => (
                            <div
                              key={mailbox.id}
                              className="flex items-center gap-2 border-b border-border/60 px-3 py-1.5 last:border-0"
                            >
                              <span
                                className="size-1.5 shrink-0 rounded-full"
                                style={{
                                  backgroundColor: `oklch(0.66 0.15 ${identityHue(mailbox.address)})`,
                                }}
                              />
                              <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
                                {mailbox.address}
                              </span>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 rounded-lg px-2 text-xs"
                                disabled={busy === `assign:${mailbox.address}`}
                                onClick={() =>
                                  void handleAssign(mailbox.address)
                                }
                              >
                                {busy === `assign:${mailbox.address}` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Plus className="h-3 w-3" />
                                )}
                                分配
                              </Button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </section>

          {/* 域名设置：私有 / 公开，以及授权给了谁 */}
          <section className={`${panelClassName()} p-4 md:p-5`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <Globe className="h-4 w-4 text-primary" />
                  域名
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  公开域名所有用户都能创建邮箱；设为私有后，只有被授权的用户能看到和使用。把域名授权给用户请在上方用户详情里操作。
                </p>
              </div>
            </div>
            <div className="mt-3 grid gap-2">
              {domainRows.map((row) => (
                <div
                  key={row.domain}
                  className="flex flex-wrap items-center gap-3 rounded-xl border border-border px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 font-mono text-sm text-foreground">
                      {row.is_private ? (
                        <Lock className="h-3.5 w-3.5 text-amber-600" />
                      ) : (
                        <LockOpen className="h-3.5 w-3.5 text-emerald-600" />
                      )}
                      @{row.domain}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {row.mailbox_count} 个邮箱 ·{" "}
                      {row.users.length
                        ? `已授权：${row.users.map((user) => user.username).join("、")}`
                        : "未授权给任何用户"}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    {row.is_private ? "私有" : "公开"}
                    <Switch
                      checked={row.is_private}
                      disabled={busy === `private:${row.domain}`}
                      onChange={() =>
                        void toggleDomainPrivate(row.domain, !row.is_private)
                      }
                    />
                  </div>
                </div>
              ))}
              {domainRows.length === 0 ? (
                <div className="py-4 text-center text-xs text-muted-foreground">
                  {domainsQuery.isLoading
                    ? "加载中..."
                    : "没有配置域名（MAIL_DOMAIN）"}
                </div>
              ) : null}
            </div>
          </section>
          <div className="h-20" />
        </div>

        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>新建用户</DialogTitle>
              <DialogDescription>
                用户登录后只能看到分配给自己或自己创建的邮箱。
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <div className="text-xs font-medium text-muted-foreground">
                  用户名
                </div>
                <Input
                  value={newUsername}
                  onChange={(event) => setNewUsername(event.target.value)}
                  placeholder="例如 alice"
                  className="h-10 rounded-xl"
                />
              </div>
              <div className="grid gap-1.5">
                <div className="text-xs font-medium text-muted-foreground">
                  密码
                </div>
                <Input
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  placeholder="至少 6 位"
                  type="password"
                  className="h-10 rounded-xl"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1.5">
                  <div className="text-xs font-medium text-muted-foreground">
                    角色
                  </div>
                  <div className="inline-flex rounded-xl bg-secondary p-1">
                    {(["user", "admin"] as const).map((role) => (
                      <button
                        key={role}
                        type="button"
                        onClick={() => setNewRole(role)}
                        className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-medium transition ${
                          newRole === role
                            ? "bg-background text-foreground shadow-sm"
                            : "text-muted-foreground"
                        }`}
                      >
                        {role === "user" ? "普通用户" : "管理员"}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <div className="text-xs font-medium text-muted-foreground">
                    邮箱上限
                  </div>
                  <Input
                    value={newMailboxLimit}
                    onChange={(event) =>
                      setNewMailboxLimit(
                        event.target.value.replace(/[^\d]/g, "")
                      )
                    }
                    className="h-10 rounded-xl"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between rounded-xl border border-border px-3 py-2.5">
                <span className="text-sm text-foreground">允许发件</span>
                <Switch
                  checked={newCanSend}
                  onChange={() => setNewCanSend((value) => !value)}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                className="rounded-xl"
                onClick={() => setCreateOpen(false)}
              >
                取消
              </Button>
              <Button
                className="rounded-xl"
                disabled={
                  !newUsername.trim() ||
                  !newPassword.trim() ||
                  busy === "create"
                }
                onClick={() => void handleCreateUser()}
              >
                {busy === "create" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                创建
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={passwordOpen} onOpenChange={setPasswordOpen}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>修改密码</DialogTitle>
              <DialogDescription>{selectedUser?.username}</DialogDescription>
            </DialogHeader>
            <Input
              value={passwordDraft}
              onChange={(event) => setPasswordDraft(event.target.value)}
              placeholder="新密码"
              type="password"
              className="h-10 rounded-xl"
            />
            <DialogFooter>
              <Button
                variant="outline"
                className="rounded-xl"
                onClick={() => setPasswordOpen(false)}
              >
                取消
              </Button>
              <Button
                className="rounded-xl"
                disabled={!passwordDraft.trim() || busy === "password"}
                onClick={() => void handleSavePassword()}
              >
                保存
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog
          open={clearTargets.length > 0}
          onOpenChange={(open) =>
            !open && busy !== "clear" && setClearTargets([])
          }
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>清空用户邮件</DialogTitle>
              <DialogDescription className="break-all">
                {clearTargets.map((user) => user.username).join("、")}{" "}
                名下邮箱里的邮件会被删除（含原始文件），邮箱本身保留，删除不可撤销。删除前会先列出含账号信息的邮件，默认保留。
              </DialogDescription>
            </DialogHeader>
            {clearPreview ? (
              <AccountMailReview
                preview={clearPreview}
                deleteIds={clearDeleteIds}
                onToggle={(id) =>
                  setClearDeleteIds((current) =>
                    current.includes(id)
                      ? current.filter((item) => item !== id)
                      : [...current, id]
                  )
                }
                onSetAll={(deleteAll) =>
                  setClearDeleteIds(
                    deleteAll
                      ? clearPreview.accountMails.map((mail) => mail.id)
                      : []
                  )
                }
              />
            ) : (
              <div className="grid gap-3">
                <div className="grid gap-1.5">
                  <div className="text-xs font-medium text-muted-foreground">
                    只删除多少天前的（0 = 全部）
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {["0", "1", "7", "30"].map((value) => (
                      <Button
                        key={value}
                        type="button"
                        size="sm"
                        variant={clearDays === value ? "default" : "outline"}
                        className="h-8 rounded-lg"
                        onClick={() => setClearDays(value)}
                      >
                        {value === "0" ? "全部" : `${value} 天前`}
                      </Button>
                    ))}
                    <Input
                      value={clearDays}
                      onChange={(event) =>
                        setClearDays(event.target.value.replace(/[^\d]/g, ""))
                      }
                      className="h-8 w-20 rounded-lg text-center tabular-nums"
                    />
                  </div>
                </div>
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5 text-sm text-foreground">
                  只删除验证码邮件
                  <Switch
                    checked={clearOnlyCodes}
                    onChange={() => setClearOnlyCodes((value) => !value)}
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5 text-sm text-foreground">
                  <span>
                    连同授权域名下的邮件
                    <span className="block text-[11px] text-muted-foreground">
                      授权给这些用户的整个域名下所有邮箱的邮件
                    </span>
                  </span>
                  <Switch
                    checked={clearIncludeDomains}
                    onChange={() => setClearIncludeDomains((value) => !value)}
                  />
                </label>
              </div>
            )}
            <DialogFooter>
              {clearPreview ? (
                <Button
                  variant="outline"
                  className="rounded-xl"
                  disabled={busy === "clear"}
                  onClick={() => setClearPreview(null)}
                >
                  <ArrowLeft className="h-4 w-4" />
                  返回修改
                </Button>
              ) : (
                <Button
                  variant="outline"
                  className="rounded-xl"
                  disabled={busy === "clear"}
                  onClick={() => setClearTargets([])}
                >
                  取消
                </Button>
              )}
              {clearPreview ? (
                <Button
                  variant="destructive"
                  className="rounded-xl"
                  disabled={busy === "clear" || clearPreview.total === 0}
                  onClick={() => void handleClearEmails()}
                >
                  {busy === "clear" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Eraser className="h-4 w-4" />
                  )}
                  {clearPreview.total === 0
                    ? "没有符合条件的邮件"
                    : `删除 ${clearPreview.total - clearPreview.accountCount + clearDeleteIds.length} 封`}
                </Button>
              ) : (
                <Button
                  className="rounded-xl"
                  disabled={busy === "clear"}
                  onClick={() => void handleCheckClear()}
                >
                  {busy === "clear" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="h-4 w-4" />
                  )}
                  检查
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <ConfirmDialog
          open={deleteTarget !== null}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null)
          }}
          title="删除用户"
          description={`确认删除 ${deleteTarget?.username ?? ""}？用户的邮箱分配关系会一并移除，邮箱本身和邮件不会删除。`}
          confirmLabel="确认删除"
          confirmVariant="destructive"
          onConfirm={handleDeleteUser}
        />
      </div>
    </AppShell>
  )
}

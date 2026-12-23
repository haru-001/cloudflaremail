import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  AtSign,
  Check,
  Copy,
  Dices,
  Inbox,
  Loader2,
  PenLine,
  RotateCcw,
  Sparkles,
  Star,
  StickyNote,
  Tag,
} from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { AppShell } from "@/components/app-shell"
import { TagChip } from "@/components/tag-chip"
import { TagInput } from "@/components/tag-input"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Slider } from "@/components/ui/slider"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  createMailbox as createMailboxRequest,
  fetchMailboxTags,
  updateMailboxLabels,
  generateMailbox as generateMailboxRequest,
  getErrorMessage,
} from "@/lib/api"
import { useAppState } from "@/lib/app-state"
import { copyText } from "@/lib/utils"
import { formatListTime, identityHue } from "@/lib/mail-format"
import { openDashboardTab } from "@/lib/navigation"

const LENGTH_MIN = 3
const LENGTH_MAX = 16
const COUNT_OPTIONS = [1, 3, 5, 10]
// 有效期：到期后由每天的定时任务回收邮箱及其邮件
const TTL_OPTIONS: Array<{ label: string; seconds: number }> = [
  { label: "永久", seconds: 0 },
  { label: "1 小时", seconds: 3600 },
  { label: "1 天", seconds: 86400 },
  { label: "7 天", seconds: 7 * 86400 },
  { label: "30 天", seconds: 30 * 86400 },
]
const LENGTH_PRESETS: Array<{ label: string; value: [number, number] }> = [
  { label: "3-5 位", value: [3, 5] },
  { label: "6-8 位", value: [6, 8] },
  { label: "8-12 位", value: [8, 12] },
  { label: "固定 10 位", value: [10, 10] },
]
// 与后端 /api/create 的校验保持一致
const LOCAL_PART_PATTERN = /^[a-z0-9._-]{1,64}$/

type CreatedItem = {
  address: string
  createdAt: number
  mode: "random" | "custom"
  expiresAt?: string | null
  tags?: string[]
}

function panelClassName() {
  return "workspace-panel rounded-2xl border border-border text-card-foreground shadow-[0_8px_30px_color-mix(in_oklab,var(--color-foreground)_6%,transparent)]"
}

function randomBetween(min: number, max: number) {
  const span = max - min + 1
  const bytes = new Uint32Array(1)
  crypto.getRandomValues(bytes)
  return min + (bytes[0] % span)
}

function sampleLocal(length: number) {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789"
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => chars[byte % chars.length]).join("")
}

function formatExpiry(expiresAt?: string | null) {
  if (!expiresAt) return ""
  const diff = Date.parse(expiresAt) - Date.now()
  if (!Number.isFinite(diff)) return ""
  if (diff <= 0) return "已过期"
  const hours = diff / 3600000
  if (hours < 1) return `${Math.max(1, Math.round(diff / 60000))} 分钟后过期`
  if (hours < 48) return `${Math.round(hours)} 小时后过期`
  return `${Math.round(hours / 24)} 天后过期`
}

function AddressDot({ address }: { address: string }) {
  return (
    <span
      className="size-2 shrink-0 rounded-full"
      style={{
        backgroundColor: `oklch(0.68 0.14 ${identityHue(address || "-")})`,
      }}
    />
  )
}

export function CreatePage() {
  const queryClient = useQueryClient()
  const {
    session,
    domains,
    domainsLoading,
    selectedDomain,
    setSelectedDomain,
    mailboxes,
    mailboxesLoading,
    quota,
    selectMailbox,
    addLocalMailboxes,
  } = useAppState()

  const [mode, setMode] = useState<"random" | "custom">("random")
  const [lengthRange, setLengthRange] = useState<number[]>([3, 5])
  const [count, setCount] = useState(1)
  const [localPart, setLocalPart] = useState("")
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [created, setCreated] = useState<CreatedItem[]>([])
  const [copied, setCopied] = useState<string | null>(null)
  const [sampleSeed, setSampleSeed] = useState(0)
  const [ttl, setTtl] = useState(0)
  // 创建时直接打上的标签和备注（可选）
  const [newTags, setNewTags] = useState<string[]>([])
  const [newNote, setNewNote] = useState("")
  const tagsQuery = useQuery({
    queryKey: ["mailbox-tags"],
    queryFn: fetchMailboxTags,
    staleTime: 60_000,
  })

  const domainIndex = Math.max(0, domains.indexOf(selectedDomain))
  const [minLength, maxLength] = [
    lengthRange[0],
    lengthRange[1] ?? lengthRange[0],
  ]
  const normalizedLocal = localPart.trim().toLowerCase()
  const localValid = LOCAL_PART_PATTERN.test(normalizedLocal)
  const unlimited = !quota || quota.limit < 0
  const remaining = unlimited ? Infinity : Math.max(0, quota.limit - quota.used)
  const quotaPercent =
    unlimited || !quota?.limit
      ? 0
      : Math.min(100, (quota.used / quota.limit) * 100)
  const effectiveCount = Math.min(
    count,
    remaining === Infinity ? count : remaining
  )
  const readOnly = session?.role === "guest"

  // 仅用于展示长度效果的示例，真正的随机名由后端生成
  const sample = useMemo(
    () => sampleLocal(randomBetween(minLength, maxLength)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [minLength, maxLength, sampleSeed]
  )

  const refreshLists = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["mailboxes"] }),
      queryClient.invalidateQueries({ queryKey: ["mailboxes-page"] }),
      queryClient.invalidateQueries({ queryKey: ["quota"] }),
      queryClient.invalidateQueries({ queryKey: ["recent-inbox"] }),
    ])

  /** 新建完成后统一打标签 / 写备注；失败不影响创建结果 */
  const applyLabels = async (addresses: string[]) => {
    const note = newNote.trim()
    if (!addresses.length || (!newTags.length && !note)) return []
    try {
      await updateMailboxLabels({
        addresses,
        addTags: newTags,
        note,
        noteMode: note ? "set" : "keep",
      })
      void queryClient.invalidateQueries({ queryKey: ["mailbox-tags"] })
      return newTags
    } catch (error) {
      toast.error(getErrorMessage(error, "邮箱已创建，但标签 / 备注保存失败"))
      return []
    }
  }

  const pushCreated = (items: CreatedItem[]) => {
    setCreated((current) => {
      const seen = new Set(items.map((item) => item.address))
      return [
        ...items,
        ...current.filter((item) => !seen.has(item.address)),
      ].slice(0, 50)
    })
  }

  const handleGenerate = async () => {
    if (!domains.length) {
      toast.error("还没有可用域名")
      return
    }
    if (effectiveCount <= 0) {
      toast.error("邮箱配额已用完")
      return
    }

    setBusy(true)
    setProgress(0)
    const results: CreatedItem[] = []
    let lastError = ""
    try {
      for (let i = 0; i < effectiveCount; i += 1) {
        // 短名称容易撞上已被占用的地址：每个最多重试 3 次
        let done = false
        for (let attempt = 0; attempt < 3 && !done; attempt += 1) {
          try {
            const length = randomBetween(minLength, maxLength)
            const response = await generateMailboxRequest(
              length,
              domainIndex,
              ttl
            )
            results.push({
              address: response.email,
              createdAt: Date.now(),
              mode: "random",
              expiresAt: response.expires_at,
            })
            // 建一个就放进本地列表一个：控制台的邮箱选择器和「全部」视图立刻能看到，不用等整批建完再重新拉取
            addLocalMailboxes([
              { address: response.email, expiresAt: response.expires_at },
            ])
            done = true
          } catch (error) {
            lastError = getErrorMessage(error, "生成失败")
            if (/配额|上限|limit/i.test(lastError)) break
          }
        }
        setProgress(i + 1)
        if (!done && /配额|上限|limit/i.test(lastError)) break
      }
    } finally {
      setBusy(false)
    }

    if (results.length) {
      const tags = await applyLabels(results.map((item) => item.address))
      pushCreated(results.map((item) => ({ ...item, tags })))
      selectMailbox(results[0].address)
      await refreshLists()
      toast.success(
        results.length > 1
          ? `已生成 ${results.length} 个邮箱`
          : `已生成 ${results[0].address}`
      )
    }
    if (results.length < effectiveCount) {
      toast.error(
        `${effectiveCount - results.length} 个生成失败：${lastError || "请稍后重试"}`
      )
    }
  }

  const handleCreateCustom = async () => {
    if (!localValid) {
      toast.error("前缀只能包含小写字母、数字、点、下划线和短横线")
      return
    }
    try {
      setBusy(true)
      const response = await createMailboxRequest(
        normalizedLocal,
        domainIndex,
        ttl
      )
      const tags = await applyLabels([response.email])
      pushCreated([
        {
          address: response.email,
          createdAt: Date.now(),
          mode: "custom",
          expiresAt: response.expires_at,
          tags,
        },
      ])
      addLocalMailboxes([
        { address: response.email, expiresAt: response.expires_at },
      ])
      selectMailbox(response.email)
      setLocalPart("")
      await refreshLists()
      toast.success(`已创建 ${response.email}`)
    } catch (error) {
      toast.error(getErrorMessage(error, "创建失败，地址可能已被占用"))
    } finally {
      setBusy(false)
    }
  }

  const copyWithToast = async (text: string, label = "已复制") => {
    try {
      await copyText(text)
      setCopied(text)
      window.setTimeout(
        () => setCopied((current) => (current === text ? null : current)),
        1500
      )
      toast.success(label)
    } catch {
      toast.error("复制失败，请重试")
    }
  }

  const openInbox = (address: string) => {
    selectMailbox(address)
    openDashboardTab("inbox")
  }

  const recentMailboxes = useMemo(
    () =>
      [...mailboxes]
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
        .slice(0, 8),
    [mailboxes]
  )

  return (
    <AppShell
      currentRoute="/create"
      headerContent={
        <div className="flex w-full items-center gap-2 text-sm text-muted-foreground">
          <Sparkles className="h-4 w-4 text-primary" />
          <span className="font-medium text-foreground">创建邮箱</span>
          <span className="hidden sm:inline">· 随机、批量或自定义前缀</span>
        </div>
      }
    >
      <div className="h-full overflow-y-auto">
        <div className="mx-auto grid w-full max-w-6xl gap-3 p-3 md:p-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
          {/* 左：创建表单 */}
          <section className={`${panelClassName()} flex flex-col`}>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
              <div>
                <h1 className="text-lg font-semibold tracking-tight text-foreground">
                  新建邮箱地址
                </h1>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  创建后立即可以收信，新邮件会出现在控制台的「全部」里。
                </p>
              </div>
              <Tabs
                value={mode}
                onValueChange={(value) => setMode(value as "random" | "custom")}
              >
                <TabsList className="h-9 rounded-xl bg-secondary">
                  <TabsTrigger
                    value="random"
                    className="gap-1.5 rounded-lg px-3"
                  >
                    <Dices className="h-3.5 w-3.5" />
                    随机
                  </TabsTrigger>
                  <TabsTrigger
                    value="custom"
                    className="gap-1.5 rounded-lg px-3"
                  >
                    <PenLine className="h-3.5 w-3.5" />
                    自定义
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            <div className="grid gap-5 px-5 py-5">
              {/* 域名 */}
              <div className="grid gap-2">
                <div className="text-xs font-medium text-muted-foreground">
                  域名
                </div>
                {domains.length > 1 ? (
                  <div className="flex flex-wrap gap-2">
                    {domains.map((domain) => (
                      <button
                        key={domain}
                        type="button"
                        onClick={() => setSelectedDomain(domain)}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-sm transition ${
                          domain === selectedDomain
                            ? "border-primary/40 bg-primary/10 font-medium text-primary"
                            : "border-border text-foreground/80 hover:bg-foreground/[0.04]"
                        }`}
                      >
                        <AtSign className="h-3.5 w-3.5 opacity-70" />
                        {domain}
                      </button>
                    ))}
                  </div>
                ) : (
                  <Select
                    value={selectedDomain || undefined}
                    onValueChange={setSelectedDomain}
                  >
                    <SelectTrigger className="h-10 w-full rounded-xl">
                      <SelectValue
                        placeholder={
                          domainsLoading ? "域名加载中..." : "暂无可用域名"
                        }
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {domains.map((domain) => (
                        <SelectItem key={domain} value={domain}>
                          @{domain}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>

              {/* 有效期（随机和自定义共用） */}
              <div className="grid gap-2">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-medium text-muted-foreground">
                    有效期
                  </div>
                  {ttl > 0 ? (
                    <div className="text-[11px] text-muted-foreground">
                      到期后邮箱和邮件会在当天的清理任务中删除
                    </div>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {TTL_OPTIONS.map((option) => (
                    <button
                      key={option.seconds}
                      type="button"
                      onClick={() => setTtl(option.seconds)}
                      className={`rounded-lg px-3 py-1.5 text-xs transition ${
                        ttl === option.seconds
                          ? "bg-primary text-primary-foreground"
                          : "bg-secondary text-foreground/80 hover:bg-secondary/70"
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 标签和备注（可选）：建好后自动打上，批量注册时方便区分用途 */}
              <div className="grid gap-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Tag className="h-3.5 w-3.5" />
                    标签和备注
                    <span className="font-normal">（可选）</span>
                  </div>
                  {newTags.length || newNote.trim() ? (
                    <button
                      type="button"
                      className="text-[11px] text-muted-foreground hover:text-foreground"
                      onClick={() => {
                        setNewTags([])
                        setNewNote("")
                      }}
                    >
                      清空
                    </button>
                  ) : null}
                </div>
                <TagInput
                  value={newTags}
                  onChange={setNewTags}
                  suggestions={(tagsQuery.data ?? []).map((item) => item.tag)}
                />
                <div className="relative">
                  <StickyNote className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={newNote}
                    onChange={(event) =>
                      setNewNote(event.target.value.slice(0, 200))
                    }
                    placeholder="备注，例如：ChatGPT 批量注册 12/22"
                    className="h-10 rounded-xl pl-8 text-sm"
                  />
                </div>
              </div>

              {mode === "random" ? (
                <>
                  {/* 长度区间 */}
                  <div className="grid gap-3">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-medium text-muted-foreground">
                        随机名称长度
                      </div>
                      <div className="font-mono text-sm font-semibold text-foreground">
                        {minLength === maxLength
                          ? `${minLength} 位`
                          : `${minLength} – ${maxLength} 位`}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {LENGTH_PRESETS.map((preset) => {
                        const active =
                          preset.value[0] === minLength &&
                          preset.value[1] === maxLength
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => setLengthRange([...preset.value])}
                            className={`rounded-lg px-2.5 py-1 text-xs transition ${
                              active
                                ? "bg-primary text-primary-foreground"
                                : "bg-secondary text-foreground/80 hover:bg-secondary/70"
                            }`}
                          >
                            {preset.label}
                          </button>
                        )
                      })}
                    </div>
                    <div className="rounded-xl bg-secondary/60 px-4 pt-4 pb-3">
                      <Slider
                        value={lengthRange}
                        min={LENGTH_MIN}
                        max={LENGTH_MAX}
                        step={1}
                        minStepsBetweenThumbs={0}
                        onValueChange={setLengthRange}
                      />
                      <div className="mt-2 flex justify-between text-[10px] text-muted-foreground tabular-nums">
                        <span>{LENGTH_MIN}</span>
                        <span>{LENGTH_MAX}</span>
                      </div>
                    </div>
                    {minLength <= 4 ? (
                      <p className="text-[11px] leading-5 text-muted-foreground">
                        3–4
                        位地址组合较少，可能撞上已被占用的地址，会自动重试换一个。
                      </p>
                    ) : null}
                  </div>

                  {/* 数量 */}
                  <div className="grid gap-2">
                    <div className="text-xs font-medium text-muted-foreground">
                      一次生成
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                      {COUNT_OPTIONS.map((option) => (
                        <button
                          key={option}
                          type="button"
                          onClick={() => setCount(option)}
                          className={`rounded-xl border py-2 text-sm transition ${
                            count === option
                              ? "border-primary/40 bg-primary/10 font-semibold text-primary"
                              : "border-border text-foreground/80 hover:bg-foreground/[0.04]"
                          }`}
                        >
                          {option} 个
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 预览 + 按钮 */}
                  <div className="flex items-center gap-3 rounded-2xl border border-dashed border-border px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] text-muted-foreground">
                        示例效果
                      </div>
                      <div className="truncate font-mono text-base text-foreground">
                        <span className="font-semibold">{sample}</span>
                        <span className="text-muted-foreground">
                          @{selectedDomain || "domain"}
                        </span>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="rounded-xl"
                      onClick={() => setSampleSeed((value) => value + 1)}
                      aria-label="换一个示例"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </Button>
                  </div>
                  <Button
                    size="lg"
                    className="h-11 rounded-xl text-[15px]"
                    disabled={
                      busy ||
                      readOnly ||
                      domainsLoading ||
                      !domains.length ||
                      effectiveCount <= 0
                    }
                    onClick={() => void handleGenerate()}
                  >
                    {busy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {busy
                      ? `生成中 ${progress}/${effectiveCount}`
                      : effectiveCount <= 0
                        ? "配额已用完"
                        : `随机生成 ${effectiveCount} 个邮箱`}
                  </Button>
                  {count > effectiveCount && effectiveCount > 0 ? (
                    <p className="-mt-3 text-center text-[11px] text-muted-foreground">
                      剩余配额只够 {effectiveCount} 个
                    </p>
                  ) : null}
                </>
              ) : (
                <>
                  <div className="grid gap-2">
                    <div className="text-xs font-medium text-muted-foreground">
                      邮箱前缀
                    </div>
                    <div className="flex items-stretch overflow-hidden rounded-xl border border-input bg-background focus-within:ring-2 focus-within:ring-ring/40">
                      <Input
                        value={localPart}
                        onChange={(event) => setLocalPart(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && localValid && !busy)
                            void handleCreateCustom()
                        }}
                        placeholder="例如 hello"
                        autoFocus
                        aria-invalid={localPart.length > 0 && !localValid}
                        className="h-11 flex-1 rounded-none border-0 font-mono text-base shadow-none focus-visible:ring-0"
                      />
                      <span className="flex max-w-[45%] items-center truncate border-l border-border bg-secondary/60 px-3 font-mono text-sm text-muted-foreground">
                        @{selectedDomain || "domain"}
                      </span>
                    </div>
                    <p
                      className={`text-[11px] leading-5 ${
                        localPart.length > 0 && !localValid
                          ? "text-destructive"
                          : "text-muted-foreground"
                      }`}
                    >
                      小写字母、数字、点 . 下划线 _ 短横线 -，最长 64 位。
                    </p>
                  </div>
                  <Button
                    size="lg"
                    className="h-11 rounded-xl text-[15px]"
                    disabled={
                      busy ||
                      readOnly ||
                      !localValid ||
                      domainsLoading ||
                      remaining <= 0
                    }
                    onClick={() => void handleCreateCustom()}
                  >
                    {busy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <PenLine className="h-4 w-4" />
                    )}
                    {busy
                      ? "创建中..."
                      : normalizedLocal
                        ? `创建 ${normalizedLocal}@${selectedDomain}`
                        : "创建邮箱"}
                  </Button>
                </>
              )}

              {/* 配额 */}
              <div className="grid gap-1.5 border-t border-border pt-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>邮箱配额</span>
                  <span className="tabular-nums">
                    {quota
                      ? unlimited
                        ? `已用 ${quota.used} · 不限量`
                        : `${quota.used} / ${quota.limit}`
                      : "--"}
                  </span>
                </div>
                {!unlimited ? (
                  <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                    <div
                      className={`h-full rounded-full transition-all ${quotaPercent >= 90 ? "bg-destructive" : "bg-primary"}`}
                      style={{ width: `${quotaPercent}%` }}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </section>

          {/* 右：本次创建 + 我的邮箱 */}
          <div className="grid content-start gap-3">
            <section className={panelClassName()}>
              <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
                <div className="text-sm font-semibold text-foreground">
                  本次创建
                  {created.length ? (
                    <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                      {created.length} 个
                    </span>
                  ) : null}
                </div>
                {created.length > 1 ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 rounded-lg px-2 text-xs"
                    onClick={() =>
                      void copyWithToast(
                        created.map((item) => item.address).join("\n"),
                        `已复制 ${created.length} 个地址`
                      )
                    }
                  >
                    <Copy className="h-3.5 w-3.5" />
                    全部复制
                  </Button>
                ) : null}
              </div>
              {created.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
                  <div className="flex size-11 items-center justify-center rounded-2xl bg-secondary text-muted-foreground">
                    <Sparkles className="h-5 w-5" />
                  </div>
                  <div className="text-sm text-muted-foreground">
                    新建的地址会出现在这里，一键复制或查看收件
                  </div>
                </div>
              ) : (
                <ul className="max-h-[360px] divide-y divide-border overflow-y-auto">
                  {created.map((item) => (
                    <li
                      key={item.address}
                      className="flex animate-in items-center gap-2 px-4 py-2.5 duration-300 fade-in-0 slide-in-from-top-1"
                    >
                      <AddressDot address={item.address} />
                      <span
                        className="min-w-0 flex-1 truncate font-mono text-sm text-foreground"
                        title={item.address}
                      >
                        {item.address}
                      </span>
                      {item.tags?.slice(0, 2).map((tag) => (
                        <TagChip key={tag} tag={tag} />
                      ))}
                      {item.expiresAt ? (
                        <span className="shrink-0 rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                          {formatExpiry(item.expiresAt)}
                        </span>
                      ) : null}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8 rounded-lg"
                        onClick={() =>
                          void copyWithToast(item.address, "邮箱地址已复制")
                        }
                        aria-label="复制地址"
                      >
                        {copied === item.address ? (
                          <Check className="h-4 w-4 text-emerald-500" />
                        ) : (
                          <Copy className="h-4 w-4" />
                        )}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 rounded-lg px-2.5 text-xs"
                        onClick={() => openInbox(item.address)}
                      >
                        <Inbox className="h-3.5 w-3.5" />
                        收件
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className={panelClassName()}>
              <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
                <div className="text-sm font-semibold text-foreground">
                  我的邮箱
                </div>
                <span className="text-xs text-muted-foreground">
                  {mailboxes.length} 个
                </span>
              </div>
              {mailboxesLoading ? (
                <div className="grid gap-2 p-4">
                  {Array.from({ length: 4 }, (_, index) => (
                    <div
                      key={index}
                      className="h-5 animate-pulse rounded bg-secondary"
                    />
                  ))}
                </div>
              ) : recentMailboxes.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                  还没有邮箱
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {recentMailboxes.map((mailbox) => (
                    <li
                      key={mailbox.id}
                      className="group flex items-center gap-2 px-4 py-2"
                    >
                      <AddressDot address={mailbox.address} />
                      <button
                        type="button"
                        onClick={() => openInbox(mailbox.address)}
                        className="min-w-0 flex-1 truncate text-left font-mono text-[13px] text-foreground/85 hover:text-primary"
                        title={`查看 ${mailbox.address} 的收件`}
                      >
                        {mailbox.address}
                      </button>
                      {mailbox.tags?.slice(0, 2).map((tag) => (
                        <TagChip key={tag} tag={tag} />
                      ))}
                      {mailbox.isFavorite ? (
                        <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-500" />
                      ) : null}
                      <span
                        className={`shrink-0 text-[11px] tabular-nums ${
                          mailbox.expiresAt
                            ? "text-amber-600 dark:text-amber-300"
                            : "text-muted-foreground"
                        }`}
                      >
                        {mailbox.expiresAt
                          ? formatExpiry(mailbox.expiresAt)
                          : mailbox.createdAt
                            ? formatListTime(mailbox.createdAt)
                            : ""}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7 rounded-lg opacity-60 group-hover:opacity-100"
                        onClick={() =>
                          void copyWithToast(mailbox.address, "邮箱地址已复制")
                        }
                        aria-label="复制地址"
                      >
                        {copied === mailbox.address ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      </div>
    </AppShell>
  )
}

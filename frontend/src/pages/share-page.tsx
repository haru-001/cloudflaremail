import { useQuery } from "@tanstack/react-query"
import { ArrowLeft, Check, Clock, Copy, Eye, Inbox, KeyRound, Link2Off, Mail, RefreshCw } from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { fetchShare, fetchShareDetail, getErrorMessage } from "@/lib/api"
import {
  analyzeRemoteContent,
  buildEmailSrcDoc,
  formatDetailTime,
  formatListTime,
  identityHue,
  identityInitials,
  splitIdentity,
} from "@/lib/mail-format"
import { copyText } from "@/lib/utils"

function Avatar({ identity }: { identity: string }) {
  const hue = identityHue(identity)
  return (
    <div
      aria-hidden
      className="flex size-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white"
      style={{ background: `linear-gradient(135deg, hsl(${hue} 85% 62%), hsl(${(hue + 28) % 360} 80% 52%))` }}
    >
      {identityInitials(identity)}
    </div>
  )
}

function formatExpiry(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  const diff = date.getTime() - Date.now()
  if (diff <= 0) return "已过期"
  const hours = Math.floor(diff / 3_600_000)
  if (hours >= 24) return `${Math.floor(hours / 24)} 天后过期`
  if (hours >= 1) return `${hours} 小时后过期`
  return `${Math.max(1, Math.floor(diff / 60_000))} 分钟后过期`
}

/**
 * 邮箱只读分享页：/share/<token>，不需要登录
 */
export function SharePage({ token }: { token: string }) {
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  const shareQuery = useQuery({
    queryKey: ["share", token],
    queryFn: () => fetchShare(token),
    refetchInterval: (query) => (query.state.status === "error" ? false : 10_000),
    retry: false,
  })
  const emails = useMemo(() => shareQuery.data?.emails ?? [], [shareQuery.data])
  const mailbox = shareQuery.data?.mailbox ?? ""
  const selected = emails.find((item) => item.id === selectedId) ?? null

  const detailQuery = useQuery({
    queryKey: ["share-detail", token, selectedId],
    queryFn: () => fetchShareDetail(token, selectedId as number, mailbox),
    enabled: selectedId !== null && Boolean(mailbox),
  })
  const detail = detailQuery.data ?? selected
  const detailHtml = detail?.htmlContent ?? ""
  // 防追踪：默认拦截远程图片，点「显示图片」后才加载
  const [imagesFor, setImagesFor] = useState<number | null>(null)
  const blockRemote = imagesFor !== selectedId
  const remoteCount = useMemo(() => analyzeRemoteContent(detailHtml).total, [detailHtml])
  const srcDoc = useMemo(
    () => (detailHtml.trim() ? buildEmailSrcDoc(detailHtml, { blockRemote }) : ""),
    [blockRemote, detailHtml],
  )

  const copy = async (value: string, label: string) => {
    try {
      await copyText(value)
      setCopied(value)
      window.setTimeout(() => setCopied((current) => (current === value ? null : current)), 1500)
      toast.success(label)
    } catch {
      toast.error("复制失败")
    }
  }

  if (shareQuery.isError) {
    return (
      <div className="workspace-root flex min-h-svh items-center justify-center p-4">
        <div className="workspace-panel w-full max-w-sm rounded-3xl border border-border p-6 text-center shadow-sm">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
            <Link2Off className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-lg font-semibold text-foreground">链接无效或已过期</h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {getErrorMessage(shareQuery.error, "请向分享者重新索取链接。")}
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="workspace-root min-h-svh p-2 md:p-4">
      <div className="workspace-panel mx-auto flex h-[calc(100svh-1rem)] max-w-6xl flex-col overflow-hidden rounded-3xl border border-border shadow-[0_8px_30px_color-mix(in_oklab,var(--color-foreground)_6%,transparent)] md:h-[calc(100svh-2rem)]">
        {/* 顶栏 */}
        <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 md:px-5">
          <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Mail className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate font-mono text-sm font-semibold text-foreground">{mailbox || "加载中..."}</span>
              {mailbox ? (
                <button
                  type="button"
                  onClick={() => void copy(mailbox, "邮箱地址已复制")}
                  className="rounded-md p-1 text-muted-foreground transition hover:bg-muted hover:text-foreground"
                  aria-label="复制邮箱地址"
                >
                  {copied === mailbox ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              ) : null}
            </div>
            <div className="mt-0.5 flex items-center gap-3 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Eye className="h-3 w-3" />
                只读分享
              </span>
              {shareQuery.data?.expiresAt ? (
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  {formatExpiry(shareQuery.data.expiresAt)}
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1">
                <RefreshCw className={`h-3 w-3 ${shareQuery.isFetching ? "animate-spin" : ""}`} />
                每 10 秒自动刷新
              </span>
            </div>
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          {/* 列表 */}
          <div className={`min-h-0 w-full shrink-0 overflow-y-auto border-r border-border md:block md:w-[340px] ${selectedId !== null ? "hidden" : "block"}`}>
            {shareQuery.isLoading ? (
              <div className="p-6 text-center text-sm text-muted-foreground">加载中...</div>
            ) : emails.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                <div className="flex size-12 items-center justify-center rounded-2xl bg-primary/8 text-primary">
                  <Inbox className="h-5 w-5" />
                </div>
                <div className="mt-3 text-sm font-medium text-foreground">还没有邮件</div>
                <p className="mt-1 text-xs text-muted-foreground">新邮件到达后会自动出现在这里。</p>
              </div>
            ) : (
              <div className="flex flex-col gap-0.5 p-2">
                {emails.map((item) => {
                  const active = item.id === selectedId
                  const { name } = splitIdentity(item.sender)
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                        active ? "bg-primary/10 ring-1 ring-primary/20" : "hover:bg-foreground/[0.04]"
                      }`}
                    >
                      <Avatar identity={item.sender} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{name}</span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">{formatListTime(item.receivedAt)}</span>
                        </div>
                        <div className="truncate text-[13px] text-foreground/75">{item.subject || "(无主题)"}</div>
                        <div className="mt-1 flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{item.preview}</span>
                          {item.verificationCode ? (
                            <span
                              role="button"
                              tabIndex={0}
                              title="点击复制验证码"
                              onClick={(event) => {
                                event.stopPropagation()
                                void copy(item.verificationCode ?? "", `验证码 ${item.verificationCode} 已复制`)
                              }}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.stopPropagation()
                                  void copy(item.verificationCode ?? "", `验证码 ${item.verificationCode} 已复制`)
                                }
                              }}
                              className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold transition ${
                                copied === item.verificationCode
                                  ? "bg-emerald-500 text-white"
                                  : "bg-emerald-500/12 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                              }`}
                            >
                              {copied === item.verificationCode ? <Check className="h-3 w-3" /> : <KeyRound className="h-3 w-3" />}
                              {copied === item.verificationCode ? "已复制" : item.verificationCode}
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

          {/* 详情 */}
          <div className={`min-h-0 min-w-0 flex-1 flex-col md:flex ${selectedId !== null ? "flex" : "hidden"}`}>
            {!detail ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">选择一封邮件查看</div>
            ) : (
              <>
                <div className="border-b border-border px-4 py-4 md:px-6">
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground md:hidden"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    返回列表
                  </button>
                  <h2 className="text-lg font-semibold leading-snug text-foreground">{detail.subject || "(无主题)"}</h2>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="min-w-0 truncate">
                      {detail.sender} · {formatDetailTime(detail.receivedAt)}
                    </span>
                    {srcDoc && blockRemote && remoteCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setImagesFor(selectedId)}
                        className="rounded-md bg-amber-500/12 px-1.5 py-0.5 text-amber-800 hover:bg-amber-500/20 dark:text-amber-200"
                      >
                        已拦截 {remoteCount} 个远程图片 · 显示
                      </button>
                    ) : null}
                  </div>
                  {detail.verificationCode ? (
                    <button
                      type="button"
                      onClick={() => void copy(detail.verificationCode ?? "", `验证码 ${detail.verificationCode} 已复制`)}
                      className="mt-3 flex w-full items-center justify-between gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.07] px-4 py-3 text-left transition hover:border-emerald-500/40"
                    >
                      <span className="font-mono text-2xl font-semibold tracking-[0.28em] text-emerald-700 dark:text-emerald-200">
                        {detail.verificationCode}
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-lg bg-background/70 px-2.5 py-1.5 text-xs font-medium ring-1 ring-border">
                        {copied === detail.verificationCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        {copied === detail.verificationCode ? "已复制" : "点击复制"}
                      </span>
                    </button>
                  ) : null}
                </div>
                <div className="relative min-h-0 flex-1">
                  {srcDoc ? (
                    <iframe
                      title={detail.subject || "email"}
                      srcDoc={srcDoc}
                      sandbox="allow-popups allow-popups-to-escape-sandbox"
                      referrerPolicy="no-referrer"
                      className="h-full w-full bg-white"
                    />
                  ) : (
                    <div className="h-full overflow-y-auto whitespace-pre-wrap break-words px-4 py-5 text-[14px] leading-7 text-foreground/85 md:px-6">
                      {detail.content?.trim() || (detailQuery.isLoading ? "正在加载..." : "这封邮件没有纯文本内容。")}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        <footer className="flex items-center justify-between border-t border-border px-4 py-2 text-[11px] text-muted-foreground md:px-5">
          <span>最近 {emails.length} 封</span>
          <Button variant="ghost" size="sm" className="h-7 rounded-lg px-2 text-xs" onClick={() => void shareQuery.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </Button>
        </footer>
      </div>
    </div>
  )
}

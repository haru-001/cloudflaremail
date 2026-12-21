import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { ArrowLeft, Loader2, ScanSearch } from "lucide-react"
import { toast } from "sonner"

import { AccountMailReview } from "@/components/account-mail-review"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { getErrorMessage, previewCleanup, runCleanup, type CleanupPreview } from "@/lib/api"
import { useAppState } from "@/lib/app-state"

const DAY_PRESETS = [
  { value: 1, label: "1 天前" },
  { value: 3, label: "3 天前" },
  { value: 7, label: "7 天前" },
  { value: 30, label: "30 天前" },
  { value: 0, label: "不限时间" },
]

/**
 * 批量清理邮件和验证码：先选范围检查，列出包含账号信息的邮件（默认保留）让用户确认，再删除。
 * 范围：名下邮箱 + 被授权域名；管理员打开「总览」时为全站。
 */
export function CleanupCodesDialog({
  open,
  onOpenChange,
  mailbox,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 只清理这一个邮箱；不传 = 范围内全部邮箱 */
  mailbox?: string
}) {
  const queryClient = useQueryClient()
  const { overview } = useAppState()
  const [days, setDays] = useState(7)
  const [target, setTarget] = useState<"codes" | "all">("codes")
  const [mode, setMode] = useState<"delete" | "clear">("delete")
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<CleanupPreview | null>(null)
  const [deleteIds, setDeleteIds] = useState<number[]>([])

  const scopeText = mailbox ? mailbox : overview ? "全站所有邮箱（总览模式）" : "你名下的所有邮箱"
  const validDays = Number.isFinite(days) && days >= 0 && days <= 3650
  const effectiveMode = target === "all" ? "delete" : mode
  const timeText = days > 0 ? `${days} 天前` : "所有时间"

  const close = (next: boolean) => {
    if (busy) return
    onOpenChange(next)
    if (!next) {
      setPreview(null)
      setDeleteIds([])
    }
  }

  const check = async () => {
    if (!validDays) return
    setBusy(true)
    try {
      const result = await previewCleanup({ days, target, mode: effectiveMode, mailbox })
      setDeleteIds([])
      setPreview(result)
    } catch (error) {
      toast.error(getErrorMessage(error, "检查失败"))
    } finally {
      setBusy(false)
    }
  }

  const run = async () => {
    setBusy(true)
    try {
      const result = await runCleanup({ days, target, mode: effectiveMode, mailbox, alsoDeleteIds: deleteIds })
      await Promise.all(
        ["recent-inbox", "inbox", "unread-counts", "search-inbox", "email-detail"].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      )
      if (effectiveMode === "clear") {
        toast.success(result.cleared ? `已清除 ${result.cleared} 封邮件的验证码` : "没有需要清理的验证码")
      } else {
        toast.success(
          result.deleted || result.kept
            ? `已删除 ${result.deleted} 封${result.kept ? `，保留 ${result.kept} 封含账号信息的邮件` : ""}`
            : "没有需要清理的邮件",
        )
      }
      setBusy(false)
      close(false)
    } catch (error) {
      toast.error(getErrorMessage(error, "清理失败"))
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>批量清理邮件和验证码</DialogTitle>
          <DialogDescription className="break-all">范围：{scopeText}</DialogDescription>
        </DialogHeader>

        {!preview ? (
          <div className="grid gap-4">
            <div className="grid gap-2">
              <div className="text-xs font-medium text-muted-foreground">清理什么</div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { key: "codes-delete", title: "验证码邮件", hint: "删除识别出验证码的邮件" },
                    { key: "codes-clear", title: "只清验证码", hint: "邮件保留，不再显示验证码" },
                    { key: "all-delete", title: "所有邮件", hint: "删除这段时间前的全部邮件" },
                  ] as const
                ).map((item) => {
                  const active = `${target}-${effectiveMode}` === item.key
                  return (
                    <button
                      key={item.key}
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const [nextTarget, nextMode] = item.key.split("-") as ["codes" | "all", "delete" | "clear"]
                        setTarget(nextTarget)
                        setMode(nextMode)
                      }}
                      className={`rounded-xl border p-3 text-left transition disabled:opacity-50 ${
                        active ? "border-primary bg-primary/5" : "border-border hover:bg-muted"
                      }`}
                    >
                      <div className="text-sm font-medium text-foreground">{item.title}</div>
                      <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{item.hint}</div>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="grid gap-2">
              <div className="text-xs font-medium text-muted-foreground">收到时间</div>
              <div className="flex flex-wrap items-center gap-2">
                {DAY_PRESETS.map((item) => (
                  <Button
                    key={item.value}
                    type="button"
                    size="sm"
                    variant={days === item.value ? "default" : "outline"}
                    className="h-8 rounded-lg"
                    onClick={() => setDays(item.value)}
                    disabled={busy}
                  >
                    {item.label}
                  </Button>
                ))}
                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    min={0}
                    max={3650}
                    value={days}
                    onChange={(event) => setDays(Math.floor(Number(event.target.value)))}
                    className="h-8 w-20 rounded-lg"
                    disabled={busy}
                  />
                  <span className="text-xs text-muted-foreground">天前</span>
                </div>
              </div>
            </div>
            {effectiveMode === "delete" ? (
              <p className="text-[11px] text-muted-foreground">
                删除前会先检查一遍：包含密码、用户名、API Key、恢复码、注册成功、付款收据等账号信息的邮件会列出来提醒你，默认保留。
              </p>
            ) : null}
          </div>
        ) : effectiveMode === "clear" ? (
          <div className="rounded-xl border border-border bg-secondary/50 px-3 py-2.5 text-sm text-foreground">
            {timeText}收到的 <b className="tabular-nums">{preview.total}</b> 封验证码邮件会清除验证码标记，邮件本身保留。
          </div>
        ) : (
          <AccountMailReview
            preview={preview}
            deleteIds={deleteIds}
            onToggle={(id) =>
              setDeleteIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
            }
            onSetAll={(deleteAll) => setDeleteIds(deleteAll ? preview.accountMails.map((mail) => mail.id) : [])}
          />
        )}

        <DialogFooter>
          {preview ? (
            <Button variant="outline" className="rounded-xl" onClick={() => setPreview(null)} disabled={busy}>
              <ArrowLeft className="h-4 w-4" />
              返回修改
            </Button>
          ) : (
            <Button variant="outline" className="rounded-xl" onClick={() => close(false)} disabled={busy}>
              取消
            </Button>
          )}
          {!preview ? (
            <Button className="rounded-xl" onClick={() => void check()} disabled={busy || !validDays}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanSearch className="h-4 w-4" />}
              检查
            </Button>
          ) : (
            <Button
              variant={effectiveMode === "delete" ? "destructive" : "default"}
              className="rounded-xl"
              onClick={() => void run()}
              disabled={busy || preview.total === 0}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {preview.total === 0
                ? "没有符合条件的邮件"
                : effectiveMode === "clear"
                  ? `清除 ${preview.total} 个验证码`
                  : `删除 ${preview.total - preview.accountCount + deleteIds.length} 封`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

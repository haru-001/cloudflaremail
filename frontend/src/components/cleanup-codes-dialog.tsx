import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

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
import { cleanupOldCodes, getErrorMessage } from "@/lib/api"
import { useAppState } from "@/lib/app-state"

const DAY_PRESETS = [1, 3, 7, 30]

/**
 * 批量清理旧验证码：删除 N 天前收到的验证码邮件（默认 7 天），或只清掉验证码标记保留邮件。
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
  const [mode, setMode] = useState<"delete" | "clear">("delete")
  const [allMail, setAllMail] = useState(false)
  const [busy, setBusy] = useState(false)

  const scopeText = mailbox ? mailbox : overview ? "全站所有邮箱（总览模式）" : "你名下的所有邮箱"
  const validDays = Number.isFinite(days) && days >= 0 && days <= 3650

  const run = async () => {
    if (!validDays) return
    setBusy(true)
    try {
      const result = await cleanupOldCodes({ days, mode: allMail ? "delete" : mode, mailbox, all: allMail })
      await Promise.all(
        ["recent-inbox", "inbox", "unread-counts", "search-inbox", "email-detail"].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      )
      if (mode === "clear" && !allMail) {
        toast.success(result.cleared ? `已清除 ${result.cleared} 封邮件的验证码标记` : "没有需要清理的验证码")
      } else {
        toast.success(result.deleted ? `已删除 ${result.deleted} 封邮件` : "没有需要清理的邮件")
      }
      onOpenChange(false)
    } catch (error) {
      toast.error(getErrorMessage(error, "清理失败"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>清理旧验证码</DialogTitle>
          <DialogDescription className="break-all">范围：{scopeText}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-2">
            <div className="text-xs font-medium text-muted-foreground">清理多少天前收到的</div>
            <div className="flex flex-wrap items-center gap-2">
              {DAY_PRESETS.map((value) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant={days === value ? "default" : "outline"}
                  className="h-8 rounded-lg"
                  onClick={() => setDays(value)}
                  disabled={busy}
                >
                  {value} 天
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
                <span className="text-xs text-muted-foreground">天</span>
              </div>
            </div>
          </div>

          <div className="grid gap-2">
            <div className="text-xs font-medium text-muted-foreground">怎么清理</div>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { key: "delete", title: "删除验证码邮件", hint: "邮件和原始文件一起删除" },
                  { key: "clear", title: "只清除验证码", hint: "邮件保留，不再显示验证码" },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  disabled={busy || allMail}
                  onClick={() => setMode(item.key)}
                  className={`rounded-xl border p-3 text-left transition disabled:opacity-50 ${
                    mode === item.key && !allMail ? "border-primary bg-primary/5" : "border-border hover:bg-muted"
                  }`}
                >
                  <div className="text-sm font-medium text-foreground">{item.title}</div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">{item.hint}</div>
                </button>
              ))}
            </div>
            <label className="mt-1 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={allMail}
                onChange={(event) => setAllMail(event.target.checked)}
                disabled={busy}
                className="size-3.5 accent-[var(--color-primary)]"
              />
              不只验证码邮件，删除这段时间之前的所有邮件
            </label>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" className="rounded-xl" onClick={() => onOpenChange(false)} disabled={busy}>
            取消
          </Button>
          <Button
            variant={mode === "delete" || allMail ? "destructive" : "default"}
            className="rounded-xl"
            onClick={() => void run()}
            disabled={busy || !validDays}
          >
            {busy ? "清理中..." : allMail ? `删除 ${days} 天前的所有邮件` : mode === "delete" ? `删除 ${days} 天前的验证码邮件` : "清除验证码"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

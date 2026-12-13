import { Check, Copy, Link2, Loader2, ShieldCheck } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { createMailboxShare, getErrorMessage, type MailboxShare } from "@/lib/api"
import { copyText } from "@/lib/utils"

const SHARE_OPTIONS = [
  { label: "1 小时", seconds: 3600 },
  { label: "1 天", seconds: 86_400 },
  { label: "3 天", seconds: 3 * 86_400 },
  { label: "7 天", seconds: 7 * 86_400 },
]

function formatExpiry(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 生成邮箱只读分享链接：对方打开链接无需登录，只能查看最近 30 封邮件，到期自动失效
 */
export function ShareMailboxDialog({
  address,
  open,
  onOpenChange,
}: {
  address: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [seconds, setSeconds] = useState(86_400)
  const [busy, setBusy] = useState(false)
  const [share, setShare] = useState<MailboxShare | null>(null)
  const [copied, setCopied] = useState(false)

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setShare(null)
      setCopied(false)
    }
    onOpenChange(next)
  }

  const generate = async () => {
    if (!address) return
    try {
      setBusy(true)
      const result = await createMailboxShare(address, seconds)
      setShare(result)
      setCopied(false)
      try {
        await copyText(result.url)
        setCopied(true)
        toast.success("分享链接已生成并复制")
      } catch {
        toast.success("分享链接已生成")
      }
    } catch (error) {
      toast.error(getErrorMessage(error, "生成失败，请重试"))
    } finally {
      setBusy(false)
    }
  }

  const copyLink = async () => {
    if (!share) return
    try {
      await copyText(share.url)
      setCopied(true)
      toast.success("链接已复制")
    } catch {
      toast.error("复制失败，请手动选择链接复制")
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-primary" />
            分享邮箱
          </DialogTitle>
          <DialogDescription>
            生成一个只读链接，对方不用登录就能查看这个邮箱最近的邮件和验证码。
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="rounded-xl border border-border bg-secondary/50 px-3 py-2 font-mono text-[13px] text-foreground">
            {address || "--"}
          </div>

          <div className="grid gap-2">
            <div className="text-xs font-medium text-muted-foreground">链接有效期</div>
            <div className="grid grid-cols-4 gap-2">
              {SHARE_OPTIONS.map((option) => (
                <button
                  key={option.seconds}
                  type="button"
                  onClick={() => {
                    setSeconds(option.seconds)
                    setShare(null)
                  }}
                  className={`h-9 rounded-xl border text-sm transition ${
                    seconds === option.seconds
                      ? "border-primary/40 bg-primary/10 font-medium text-primary"
                      : "border-border hover:bg-muted"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {share ? (
            <div className="grid gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3">
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={share.url}
                  onFocus={(event) => event.currentTarget.select()}
                  className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 font-mono text-xs text-foreground outline-none"
                />
                <Button size="sm" variant={copied ? "secondary" : "default"} className="shrink-0 rounded-lg" onClick={() => void copyLink()}>
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? "已复制" : "复制"}
                </Button>
              </div>
              <div className="text-[11px] text-muted-foreground">
                {formatExpiry(share.expires_at)} 前有效
              </div>
            </div>
          ) : (
            <Button className="rounded-xl" onClick={() => void generate()} disabled={busy || !address}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
              生成分享链接
            </Button>
          )}

          <div className="flex gap-2 rounded-xl bg-muted/60 px-3 py-2.5 text-[11px] leading-5 text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              链接只能查看，不能删除邮件或发信。到期、删除邮箱后会自动失效；如需立即作废所有链接，可以更换 JWT_TOKEN（所有人需要重新登录）。
            </span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

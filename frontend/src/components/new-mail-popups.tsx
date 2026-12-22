import { useState } from "react"
import { createPortal } from "react-dom"
import { ArrowUpRight, Check, Copy, KeyRound, Mail, X } from "lucide-react"
import { toast } from "sonner"

import { TagChip } from "@/components/tag-chip"
import { formatListTime, identityHue, splitIdentity } from "@/lib/mail-format"
import { type MailMessage } from "@/lib/mock-mail"
import { copyText } from "@/lib/utils"

export type MailPopupItem = MailMessage & {
  /** 收件邮箱的标签 / 备注，方便一眼认出是哪个账号 */
  tags?: string[]
  note?: string | null
}

/** 验证码小窗停留 90 秒，普通邮件 15 秒；鼠标放上去暂停 */
const CODE_TTL = 90
const MAIL_TTL = 15
const MAX_VISIBLE = 3

/**
 * 新邮件小窗：右下角堆叠，最新的在最下面最显眼。
 * 每张卡片：收件邮箱（+ 标签）、发件人和主题、大号验证码（点击即复制）、查看邮件。
 */
export function NewMailPopups({
  items,
  onOpen,
  onDismiss,
  onDismissAll,
}: {
  items: MailPopupItem[]
  onOpen: (item: MailPopupItem) => void
  onDismiss: (id: number) => void
  onDismissAll: () => void
}) {
  if (!items.length || typeof document === "undefined") return null
  const visible = items.slice(-MAX_VISIBLE)
  const hidden = items.length - visible.length
  return createPortal(
    <div className="pointer-events-none fixed inset-x-3 top-3 z-[80] flex flex-col items-stretch gap-2 sm:inset-x-auto sm:top-auto sm:right-5 sm:bottom-5 sm:w-[360px]">
      {hidden > 0 || items.length > 1 ? (
        <div className="pointer-events-auto flex items-center justify-between rounded-xl border border-border bg-popover/90 px-3 py-1.5 text-[11px] text-muted-foreground shadow-sm backdrop-blur-xl">
          <span>
            {hidden > 0
              ? `还有 ${hidden} 封新邮件`
              : `${items.length} 封新邮件`}
          </span>
          <button
            type="button"
            onClick={onDismissAll}
            className="font-medium hover:text-foreground"
          >
            全部关闭
          </button>
        </div>
      ) : null}
      {visible.map((item) => (
        <PopupCard
          key={item.id}
          item={item}
          onOpen={() => onOpen(item)}
          onDismiss={() => onDismiss(item.id)}
        />
      ))}
    </div>,
    document.body
  )
}

function PopupCard({
  item,
  onOpen,
  onDismiss,
}: {
  item: MailPopupItem
  onOpen: () => void
  onDismiss: () => void
}) {
  const [copied, setCopied] = useState<"code" | "address" | null>(null)
  const code = item.verificationCode
  const mailbox = item.mailbox ?? ""
  const [local, domain] = mailbox.split("@")
  const hue = identityHue(mailbox)
  const sender = splitIdentity(item.sender).name

  const copy = async (text: string, what: "code" | "address") => {
    try {
      await copyText(text)
      setCopied(what)
      window.setTimeout(
        () => setCopied((current) => (current === what ? null : current)),
        1600
      )
      if (what === "address") toast.success("邮箱地址已复制")
    } catch {
      toast.error("复制失败")
    }
  }

  return (
    <div
      role="alert"
      className="group pointer-events-auto relative [animation:cfm-popup-in_.28s_cubic-bezier(0.22,1,0.36,1)] overflow-hidden rounded-2xl border border-border bg-popover/97 text-popover-foreground shadow-[0_22px_60px_-12px_color-mix(in_oklab,var(--color-foreground)_28%,transparent)] backdrop-blur-xl"
    >
      {/* 左侧色条：按收件邮箱固定配色，多个邮箱同时来信也能分清 */}
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 w-1"
        style={{ background: `oklch(0.65 0.15 ${hue})` }}
      />

      <div className="flex items-start gap-2 px-3.5 pt-3 pb-2 pl-4">
        <span
          aria-hidden
          className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl text-white"
          style={{
            background: `linear-gradient(135deg, oklch(0.7 0.14 ${hue}), oklch(0.58 0.15 ${(hue + 30) % 360}))`,
          }}
        >
          {code ? (
            <KeyRound className="h-4 w-4" />
          ) : (
            <Mail className="h-4 w-4" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => void copy(mailbox, "address")}
            title="复制邮箱地址"
            className="flex max-w-full items-center gap-1 text-left"
          >
            <span className="truncate font-mono text-[13px] font-semibold text-foreground">
              {local}
              <span className="font-normal text-muted-foreground">
                @{domain}
              </span>
            </span>
            {copied === "address" ? (
              <Check className="h-3 w-3 shrink-0 text-emerald-600" />
            ) : (
              <Copy className="h-3 w-3 shrink-0 text-muted-foreground opacity-0 transition group-hover:opacity-100" />
            )}
          </button>
          {item.tags?.length || item.note ? (
            <div className="mt-0.5 flex min-w-0 items-center gap-1">
              {item.tags?.slice(0, 3).map((tag) => (
                <TagChip key={tag} tag={tag} />
              ))}
              {item.note ? (
                <span className="truncate text-[11px] text-muted-foreground">
                  {item.note.split("\n")[0]}
                </span>
              ) : null}
            </div>
          ) : null}
          <div className="mt-1 truncate text-[12px] text-muted-foreground">
            <span className="font-medium text-foreground/80">{sender}</span> ·{" "}
            {item.subject || "(无主题)"}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className="text-[10.5px] text-muted-foreground">
            {formatListTime(item.receivedAt) || "刚刚"}
          </span>
          <button
            type="button"
            onClick={onDismiss}
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="关闭"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {code ? (
        <div className="px-3.5 pb-3 pl-4">
          <button
            type="button"
            onClick={() => void copy(code, "code")}
            title="点击复制验证码"
            className="flex w-full [animation:cfm-code-flash_1.6s_ease-out_forwards] items-center justify-between gap-3 rounded-xl border border-primary/25 px-3 py-2 text-left hover:border-primary/50"
          >
            <span className="min-w-0 truncate font-mono text-[28px] leading-none font-bold tracking-[0.18em] text-foreground tabular-nums">
              {code}
            </span>
            <span
              className={`flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                copied === "code"
                  ? "bg-emerald-500 text-white"
                  : "bg-primary text-primary-foreground"
              }`}
            >
              {copied === "code" ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied === "code" ? "已复制" : "复制"}
            </span>
          </button>
        </div>
      ) : item.preview ? (
        <div className="line-clamp-2 px-3.5 pb-2.5 pl-4 text-[12px] leading-[1.45] text-muted-foreground">
          {item.preview}
        </div>
      ) : null}

      <div className="flex items-center justify-end border-t border-border/70 px-2 py-1">
        <button
          type="button"
          onClick={() => {
            onOpen()
            onDismiss()
          }}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium text-primary hover:bg-primary/10"
        >
          查看邮件
          <ArrowUpRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 倒计时条：走完自动关闭，鼠标放上去暂停 */}
      <span
        aria-hidden
        onAnimationEnd={onDismiss}
        className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-primary/50 group-hover:[animation-play-state:paused]"
        style={{
          animation: `cfm-countdown ${code ? CODE_TTL : MAIL_TTL}s linear forwards`,
        }}
      />
    </div>
  )
}

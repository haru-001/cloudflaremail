import { useState } from "react"
import { createPortal } from "react-dom"
import { Check, Copy, KeyRound, Mail } from "lucide-react"

import { TagChip } from "@/components/tag-chip"
import { formatListTime, identityHue, splitIdentity } from "@/lib/mail-format"
import { type MailMessage } from "@/lib/mock-mail"
import { copyText } from "@/lib/utils"

type MiniItem = MailMessage & { tags?: string[] }

/**
 * 置顶小窗里的内容：最近几封邮件，验证码放大显示，点一下复制。
 * 注册别的网站时把它挂在屏幕角落，不用来回切标签页。
 */
export function MiniMailWindow({
  container,
  win,
  messages,
  freshIds,
  onOpen,
}: {
  container: HTMLElement
  win: Window
  messages: MiniItem[]
  freshIds: number[]
  onOpen: (message: MiniItem) => void
}) {
  const [copiedId, setCopiedId] = useState<number | null>(null)
  const [onlyCodes, setOnlyCodes] = useState(true)
  const list = (
    onlyCodes
      ? messages.filter((message) => message.verificationCode)
      : messages
  ).slice(0, 12)

  const copy = async (message: MiniItem) => {
    if (!message.verificationCode) return
    try {
      await copyText(message.verificationCode, win)
      setCopiedId(message.id)
      win.setTimeout(
        () =>
          setCopiedId((current) => (current === message.id ? null : current)),
        1500
      )
    } catch {
      // ignore
    }
  }

  return createPortal(
    <div className="flex h-screen flex-col bg-background text-foreground">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <span className="relative flex size-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
          <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
        </span>
        <span className="flex-1 text-xs font-semibold">实时收件</span>
        <div className="inline-flex rounded-lg bg-secondary p-0.5">
          {(
            [
              [true, "验证码"],
              [false, "全部"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={label}
              type="button"
              onClick={() => setOnlyCodes(value)}
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                onlyCodes === value
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center text-xs text-muted-foreground">
            <KeyRound className="h-5 w-5" />
            {onlyCodes ? "新验证码会出现在这里，点一下就复制" : "还没有邮件"}
          </div>
        ) : (
          <ul className="divide-y divide-border/70">
            {list.map((message) => {
              const mailbox = message.mailbox ?? ""
              const [local, domain] = mailbox.split("@")
              const hue = identityHue(mailbox)
              const fresh = freshIds.includes(message.id)
              const code = message.verificationCode
              return (
                <li
                  key={message.id}
                  className={`relative px-3 py-2.5 ${fresh ? "bg-primary/[0.06]" : ""}`}
                >
                  <span
                    aria-hidden
                    className="absolute inset-y-2 left-0 w-[3px] rounded-r"
                    style={{ background: `oklch(0.65 0.15 ${hue})` }}
                  />
                  <div className="flex items-center gap-1.5">
                    <span
                      className="min-w-0 flex-1 truncate font-mono text-[12px] font-semibold"
                      title={mailbox}
                    >
                      {local}
                      <span className="font-normal text-muted-foreground">
                        @{domain}
                      </span>
                    </span>
                    {message.tags?.slice(0, 2).map((tag) => (
                      <TagChip key={tag} tag={tag} />
                    ))}
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {formatListTime(message.receivedAt)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpen(message)}
                    className="mt-0.5 block w-full truncate text-left text-[11px] text-muted-foreground hover:text-foreground"
                    title="在主窗口打开这封邮件"
                  >
                    {splitIdentity(message.sender).name} ·{" "}
                    {message.subject || "(无主题)"}
                  </button>
                  {code ? (
                    <button
                      type="button"
                      onClick={() => void copy(message)}
                      className="mt-1.5 flex w-full items-center justify-between rounded-lg border border-primary/25 bg-primary/[0.06] px-2.5 py-1.5 hover:border-primary/50"
                    >
                      <span className="font-mono text-[22px] leading-none font-bold tracking-[0.16em] tabular-nums">
                        {code}
                      </span>
                      <span
                        className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold ${
                          copiedId === message.id
                            ? "bg-emerald-500 text-white"
                            : "bg-primary text-primary-foreground"
                        }`}
                      >
                        {copiedId === message.id ? (
                          <Check className="h-3 w-3" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        {copiedId === message.id ? "已复制" : "复制"}
                      </span>
                    </button>
                  ) : (
                    <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Mail className="h-3 w-3" />
                      <span className="truncate">{message.preview}</span>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
      <div className="shrink-0 border-t border-border px-3 py-1.5 text-center text-[10px] text-muted-foreground">
        每 10 秒自动刷新 · 主页面保持打开
      </div>
    </div>,
    container
  )
}

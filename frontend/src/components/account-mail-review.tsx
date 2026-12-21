import { ShieldAlert } from "lucide-react"

import { type CleanupPreview } from "@/lib/api"
import { formatListTime, splitIdentity } from "@/lib/mail-format"

/**
 * 清理前的提醒：列出像「包含账号信息」的邮件（密码、用户名、API Key、恢复码、注册成功、收据等）。
 * 勾选 = 保留（默认全部保留）；取消勾选的会和其它邮件一起删除。
 */
export function AccountMailReview({
  preview,
  deleteIds,
  onToggle,
  onSetAll,
}: {
  preview: CleanupPreview
  /** 用户确认要删的账号信息邮件 id */
  deleteIds: number[]
  onToggle: (id: number) => void
  onSetAll: (deleteAll: boolean) => void
}) {
  const { total, accountCount, accountMails, truncated } = preview
  const willDelete = total - accountCount + deleteIds.length

  if (!accountCount) {
    return (
      <div className="rounded-xl border border-border bg-secondary/50 px-3 py-2.5 text-sm text-foreground">
        共 <b className="tabular-nums">{total}</b> 封符合条件，没有发现包含账号信息的邮件。
      </div>
    )
  }

  return (
    <div className="grid gap-2">
      <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-sm text-foreground">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        <div className="min-w-0">
          共 {total} 封符合条件，其中 <b className="tabular-nums">{accountCount}</b> 封可能包含账号信息，默认<b>保留</b>。
          取消勾选的会一起删除。
          {truncated ? <span className="block text-[11px] text-muted-foreground">邮件较多，只扫描了前一部分；没扫到的执行时也会逐封判断并默认保留。</span> : null}
        </div>
      </div>
      <div className="flex items-center justify-between px-0.5 text-[11px] text-muted-foreground">
        <span>
          将删除 <b className="tabular-nums text-foreground">{willDelete}</b> 封 · 保留 {accountCount - deleteIds.length} 封账号邮件
        </span>
        <span className="flex gap-2">
          <button type="button" className="hover:text-foreground" onClick={() => onSetAll(false)}>
            全部保留
          </button>
          <button type="button" className="hover:text-destructive" onClick={() => onSetAll(true)}>
            全部删除
          </button>
        </span>
      </div>
      <div className="max-h-[240px] overflow-y-auto rounded-xl border border-border">
        {accountMails.map((mail) => {
          const keep = !deleteIds.includes(mail.id)
          return (
            <label
              key={mail.id}
              className="flex cursor-pointer items-start gap-2.5 border-b border-border/60 px-3 py-2 last:border-0 hover:bg-muted/50"
            >
              <input
                type="checkbox"
                checked={keep}
                onChange={() => onToggle(mail.id)}
                className="mt-0.5 size-3.5 shrink-0 accent-[var(--color-primary)]"
                aria-label={keep ? "保留" : "删除"}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="shrink-0 rounded bg-amber-500/15 px-1 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                    {mail.reason}
                  </span>
                  <span className={`truncate text-xs font-medium ${keep ? "text-foreground" : "text-muted-foreground line-through"}`}>
                    {mail.subject || "(无主题)"}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                  {splitIdentity(mail.sender).name} → {mail.mailbox} · {formatListTime(mail.received_at)}
                </div>
              </div>
            </label>
          )
        })}
        {accountCount > accountMails.length ? (
          <div className="px-3 py-2 text-center text-[11px] text-muted-foreground">
            还有 {accountCount - accountMails.length} 封未列出，执行时默认保留
          </div>
        ) : null}
      </div>
    </div>
  )
}

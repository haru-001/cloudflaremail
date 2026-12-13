import { Check, ChevronDown, ChevronRight, Layers, Search, Star } from "lucide-react"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"

import { identityHue } from "@/lib/mail-format"
import { type MailboxRecord } from "@/lib/mock-mail"

const COLLAPSE_KEY = "cfm:picker-collapsed"

function readCollapsed(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(COLLAPSE_KEY) || "[]")
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : []
  } catch {
    return []
  }
}

/**
 * 邮箱选择器：按域名（尾缀）分组、可折叠；组内按未读数、收藏、地址排序，组之间按未读总数排序。
 * 替代原来一长串的下拉框，邮箱多的时候也好找。
 */
export function MailboxPicker({
  mailboxes,
  value,
  onChange,
  unreadByMailbox,
  placeholder = "选择邮箱",
  className = "",
  allOption,
}: {
  mailboxes: MailboxRecord[]
  value: string
  onChange: (address: string) => void
  unreadByMailbox?: Map<string, number>
  placeholder?: string
  /** 顶部「全部邮箱」选项：selected 时按钮显示「全部邮箱」 */
  allOption?: { selected: boolean; unread: number; onSelect: () => void }
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [keyword, setKeyword] = useState("")
  const [collapsed, setCollapsed] = useState<string[]>(readCollapsed)
  const ref = useRef<HTMLDivElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  // 弹层挂到 body 上并按按钮位置定位，避免被左侧窄栏的 overflow 裁掉
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null)
  // 在弹窗 / 抽屉里时不挂到 body（否则会被弹窗的焦点锁定拦住），直接在原位展开
  const [inDialog, setInDialog] = useState(false)

  useLayoutEffect(() => {
    if (!open) return
    const update = () => {
      const rect = ref.current?.getBoundingClientRect()
      if (!rect) return
      setInDialog(Boolean(ref.current?.closest('[role="dialog"]')))
      const width = Math.min(Math.max(rect.width, 300), window.innerWidth - 16)
      const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8)
      const top = rect.bottom + 6
      setPos({ top, left, width, maxHeight: Math.max(220, Math.min(460, window.innerHeight - top - 16)) })
    }
    update()
    window.addEventListener("resize", update)
    window.addEventListener("scroll", update, true)
    return () => {
      window.removeEventListener("resize", update)
      window.removeEventListener("scroll", update, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (ref.current?.contains(target) || popRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false)
    }
    window.addEventListener("mousedown", onDown)
    window.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("mousedown", onDown)
      window.removeEventListener("keydown", onKey)
    }
  }, [open])

  const groups = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    const unread = (address: string) => unreadByMailbox?.get(address) ?? 0
    const map = new Map<string, MailboxRecord[]>()
    for (const mailbox of mailboxes) {
      if (kw && !mailbox.address.toLowerCase().includes(kw)) continue
      const domain = mailbox.address.split("@")[1] || "其他"
      map.set(domain, [...(map.get(domain) ?? []), mailbox])
    }
    return [...map.entries()]
      .map(([domain, items]) => ({
        domain,
        unread: items.reduce((sum, item) => sum + unread(item.address), 0),
        items: [...items].sort(
          (a, b) =>
            unread(b.address) - unread(a.address) ||
            Number(b.isFavorite) - Number(a.isFavorite) ||
            a.address.localeCompare(b.address),
        ),
      }))
      .sort((a, b) => b.unread - a.unread || b.items.length - a.items.length || a.domain.localeCompare(b.domain))
  }, [keyword, mailboxes, unreadByMailbox])

  const toggleGroup = (domain: string) => {
    setCollapsed((current) => {
      const next = current.includes(domain) ? current.filter((item) => item !== domain) : [...current, domain]
      try {
        localStorage.setItem(COLLAPSE_KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
      return next
    })
  }

  const [local, domain] = value ? value.split("@") : ["", ""]
  const current = mailboxes.find((item) => item.address === value)
  const searching = keyword.trim().length > 0

  return (
    <div className={`relative min-w-0 ${className}`} ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-10 w-full min-w-0 items-center gap-2 rounded-xl border border-border bg-background px-3 text-left text-sm transition hover:bg-muted/60"
        aria-haspopup="listbox"
        aria-expanded={open}
        title={value}
      >
        {allOption?.selected ? (
          <>
            <Layers className="h-4 w-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 truncate font-medium text-foreground">全部邮箱</span>
            {allOption.unread > 0 ? (
              <span className="shrink-0 rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground">
                {allOption.unread > 99 ? "99+" : allOption.unread}
              </span>
            ) : null}
          </>
        ) : value ? (
          <>
            <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: `oklch(0.66 0.15 ${identityHue(value)})` }} />
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium text-foreground">{local}</span>
              <span className="text-muted-foreground">@{domain}</span>
            </span>
            {current?.isFavorite ? <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-500" /> : null}
          </>
        ) : (
          <span className="flex-1 truncate text-muted-foreground">{placeholder}</span>
        )}
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition ${open ? "rotate-180" : ""}`} />
      </button>

      {open && pos
        ? (() => {
            const popover = (
        <div
          ref={popRef}
          style={inDialog ? { maxHeight: pos.maxHeight } : { top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
          className={`pointer-events-auto z-[95] flex ${inDialog ? "absolute left-0 top-[calc(100%+6px)] w-full" : "fixed"} flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-[0_18px_40px_color-mix(in_oklab,var(--color-foreground)_14%,transparent)] animate-in fade-in-0 zoom-in-95 duration-100`}>
          <div className="border-b border-border p-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                autoFocus
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder={`在 ${mailboxes.length} 个邮箱中查找`}
                className="h-8 w-full rounded-lg border border-border bg-background pl-8 pr-2 text-xs outline-none focus:border-primary/50"
              />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5" role="listbox">
            {allOption && !searching ? (
              <button
                type="button"
                role="option"
                aria-selected={allOption.selected}
                onClick={() => {
                  allOption.onSelect()
                  setOpen(false)
                }}
                className={`mb-1 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[13px] transition ${
                  allOption.selected ? "bg-primary/10 text-foreground" : "text-foreground/85 hover:bg-muted"
                }`}
              >
                <Layers className="h-3.5 w-3.5 shrink-0 text-primary" />
                <span className="min-w-0 flex-1 font-medium">全部邮箱</span>
                {allOption.unread > 0 ? (
                  <span className="shrink-0 rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground">
                    {allOption.unread} 未读
                  </span>
                ) : null}
                {allOption.selected ? <Check className="h-3.5 w-3.5 shrink-0 text-primary" /> : null}
              </button>
            ) : null}
            {groups.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-muted-foreground">没有匹配的邮箱</div>
            ) : (
              groups.map((group) => {
                const isCollapsed = !searching && collapsed.includes(group.domain)
                return (
                  <div key={group.domain} className="mb-1 last:mb-0">
                    <button
                      type="button"
                      onClick={() => toggleGroup(group.domain)}
                      className="sticky top-0 z-10 flex w-full items-center gap-1.5 rounded-lg bg-popover px-2 py-1.5 text-left text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    >
                      {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      <span className="min-w-0 flex-1 truncate">@{group.domain}</span>
                      {group.unread > 0 ? (
                        <span className="rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground">
                          {group.unread}
                        </span>
                      ) : null}
                      <span className="tabular-nums opacity-70">{group.items.length}</span>
                    </button>
                    {isCollapsed
                      ? null
                      : group.items.map((mailbox) => {
                          const active = !allOption?.selected && mailbox.address === value
                          const count = unreadByMailbox?.get(mailbox.address) ?? 0
                          return (
                            <button
                              key={mailbox.id}
                              type="button"
                              role="option"
                              aria-selected={active}
                              onClick={() => {
                                onChange(mailbox.address)
                                setOpen(false)
                                setKeyword("")
                              }}
                              className={`flex w-full items-center gap-2 rounded-lg py-1.5 pl-7 pr-2 text-left text-[13px] transition ${
                                active ? "bg-primary/10 text-foreground" : "text-foreground/85 hover:bg-muted"
                              }`}
                              title={mailbox.address}
                            >
                              <span
                                className="size-1.5 shrink-0 rounded-full"
                                style={{ backgroundColor: `oklch(0.66 0.15 ${identityHue(mailbox.address)})` }}
                              />
                              <span className={`min-w-0 flex-1 truncate ${count > 0 ? "font-semibold" : ""}`}>
                                {mailbox.address.split("@")[0]}
                              </span>
                              {mailbox.isFavorite ? <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-500" /> : null}
                              {count > 0 ? (
                                <span className="shrink-0 rounded-full bg-primary/12 px-1.5 text-[10px] font-semibold leading-4 text-primary">
                                  {count}
                                </span>
                              ) : null}
                              {active ? <Check className="h-3.5 w-3.5 shrink-0 text-primary" /> : null}
                            </button>
                          )
                        })}
                  </div>
                )
              })
            )}
          </div>
        </div>
            )
            return inDialog || typeof document === "undefined" ? popover : createPortal(popover, document.body)
          })()
        : null}
    </div>
  )
}

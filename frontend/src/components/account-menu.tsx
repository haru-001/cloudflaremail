import { Check, LogOut, Monitor, MoonStar, SunMedium } from "lucide-react"
import type { ReactNode } from "react"
import { useEffect, useRef, useState } from "react"

import { useTheme } from "@/components/theme-provider"
import { useAppState } from "@/lib/app-state"
import { identityHue } from "@/lib/mail-format"

const ROLE_LABEL: Record<string, string> = {
  admin: "管理员",
  user: "用户",
  mailbox: "邮箱账号",
  guest: "访客（演示）",
}

/**
 * 右上角账户菜单：外观（浅色 / 深色 / 跟随系统）、页面附加设置（如新邮件通知）、退出登录。
 * 原先深浅模式和退出登录占用了底部 Dock 的两个按钮。
 */
export function AccountMenu({ extra }: { extra?: ReactNode }) {
  const { session, logout } = useAppState()
  const { theme, setTheme } = useTheme()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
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

  const name = session?.username || "未登录"
  const hue = identityHue(name)
  const themes = [
    { value: "light" as const, label: "浅色", icon: <SunMedium className="h-3.5 w-3.5" /> },
    { value: "dark" as const, label: "深色", icon: <MoonStar className="h-3.5 w-3.5" /> },
    { value: "system" as const, label: "跟随系统", icon: <Monitor className="h-3.5 w-3.5" /> },
  ]

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-2 rounded-xl border border-border bg-background/60 p-1 pr-1 transition hover:bg-muted md:pr-2.5"
        aria-label="账户与设置"
        aria-expanded={open}
      >
        <span
          className="flex size-7 items-center justify-center rounded-lg text-[11px] font-semibold uppercase text-white"
          style={{ background: `linear-gradient(135deg, oklch(0.7 0.14 ${hue}), oklch(0.56 0.15 ${(hue + 35) % 360}))` }}
        >
          {name.slice(0, 2)}
        </span>
        <span className="hidden max-w-[120px] truncate text-xs font-medium text-foreground md:block">{name}</span>
      </button>

      {open ? (
        <div className="absolute right-0 top-[calc(100%+8px)] z-[80] w-64 overflow-hidden rounded-2xl border border-border bg-popover p-1.5 text-popover-foreground shadow-[0_18px_40px_color-mix(in_oklab,var(--color-foreground)_14%,transparent)] animate-in fade-in-0 zoom-in-95 duration-100">
          <div className="px-3 pb-2.5 pt-2">
            <div className="truncate text-sm font-semibold text-foreground">{name}</div>
            <div className="text-[11px] text-muted-foreground">{ROLE_LABEL[session?.role ?? ""] ?? session?.role}</div>
          </div>

          <div className="border-t border-border px-3 py-2.5">
            <div className="mb-2 text-[11px] font-medium text-muted-foreground">外观</div>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-secondary p-1">
              {themes.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setTheme(item.value)}
                  className={`flex flex-col items-center gap-1 rounded-lg py-1.5 text-[11px] transition ${
                    theme === item.value ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {extra ? <div className="border-t border-border px-1.5 py-1.5">{extra}</div> : null}

          <div className="border-t border-border p-1.5">
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                void logout()
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
            >
              <LogOut className="h-4 w-4" />
              退出登录
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** 菜单里的一行开关 */
export function AccountMenuToggle({
  icon,
  label,
  description,
  checked,
  onToggle,
}: {
  icon: ReactNode
  label: string
  description?: string
  checked: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-muted"
    >
      <span className="text-muted-foreground [&_svg]:h-4 [&_svg]:w-4">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-foreground">{label}</span>
        {description ? <span className="block text-[11px] leading-4 text-muted-foreground">{description}</span> : null}
      </span>
      <span
        className={`flex size-5 items-center justify-center rounded-md border transition ${
          checked ? "border-primary bg-primary text-primary-foreground" : "border-border"
        }`}
      >
        {checked ? <Check className="h-3.5 w-3.5" /> : null}
      </span>
    </button>
  )
}

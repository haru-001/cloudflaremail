import type { ReactNode } from "react"
import { useState } from "react"
import {
  BookOpen,
  Eye,
  EyeOff,
  LayoutGrid,
  Mail,
  Menu,
  Shield,
  Sparkles,
} from "lucide-react"

import { AccountMenu } from "@/components/account-menu"
import { Button } from "@/components/ui/button"
import { FloatingDock } from "@/components/ui/floating-dock"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { useAppState } from "@/lib/app-state"
import { type AppRoute, navigate } from "@/lib/navigation"

type AppShellProps = {
  currentRoute: AppRoute
  children: ReactNode
  headerLeading?: ReactNode
  headerContent?: ReactNode
  /** 页面专属的设置项，显示在右上角账户菜单里（例如新邮件通知开关） */
  accountMenuExtra?: ReactNode
}

const navItems = [
  { label: "控制台", route: "/app" as const, icon: LayoutGrid },
  { label: "创建邮箱", route: "/create" as const, icon: Sparkles },
  { label: "邮箱页", route: "/mailboxes" as const, icon: Mail },
  { label: "管理页", route: "/admin" as const, icon: Shield },
  { label: "API 说明", route: "/docs" as const, icon: BookOpen },
]

export function AppShell({
  currentRoute,
  children,
  headerLeading,
  headerContent,
  accountMenuExtra,
}: AppShellProps) {
  const { session, overview, setOverview } = useAppState()
  const isAdmin = session?.role === "admin"
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const visibleNavItems = navItems.filter((item) =>
    item.route === "/admin"
      ? session?.role === "admin"
      : item.route === "/create" || item.route === "/mailboxes"
        ? session?.role !== "mailbox"
        : true,
  )
  // Dock 只放页面导航；外观和退出登录移到右上角账户菜单
  const dockItems = visibleNavItems.map((item) => {
    const Icon = item.icon
    return {
      title: item.label,
      active: currentRoute === item.route,
      onClick: () => navigate(item.route),
      icon: <Icon className="h-full w-full text-current" />,
    }
  })

  return (
    <div className="workspace-root relative flex h-svh overflow-hidden text-foreground">
      <div className="flex h-svh w-full overflow-hidden p-0 lg:p-4 lg:pb-22">
        <div className="workspace-shell mx-auto flex h-full w-full max-w-[1480px] overflow-hidden lg:rounded-[28px] lg:border lg:shadow-[0_18px_60px_color-mix(in_oklab,var(--color-foreground)_10%,transparent)]">
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <header className="workspace-header border-b border-border">
              <div className="flex items-center gap-3 px-3 py-3 md:px-4">
                <div className="flex min-w-0 items-center gap-2 md:w-[280px] md:gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-sm ring-1 ring-black/5 dark:ring-white/10">
                      <Mail className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 leading-tight">
                      <div className="truncate text-sm font-semibold text-foreground">
                        CloudflareMail
                      </div>
                      <div className="text-[11px] text-muted-foreground">Workspace</div>
                    </div>
                  </div>
                  {headerLeading}
                </div>

                {headerContent ? (
                  <div className="hidden min-w-0 flex-1 md:flex">{headerContent}</div>
                ) : (
                  <div className="hidden flex-1 md:block" />
                )}

                <div className="ml-auto flex items-center gap-2">
                  {isAdmin ? (
                    <Button
                      variant={overview ? "default" : "outline"}
                      size="sm"
                      className="h-9 gap-1.5 rounded-xl px-3"
                      onClick={() => setOverview(!overview)}
                      aria-pressed={overview}
                      title={overview ? "正在查看全站所有用户的邮箱和邮件，点击回到只看自己" : "默认只看自己名下的邮箱和邮件，点击查看全站"}
                    >
                      {overview ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                      <span className="hidden sm:inline">{overview ? "总览中" : "总览"}</span>
                    </Button>
                  ) : null}
                  <AccountMenu extra={accountMenuExtra} />
                  <Button
                    variant="outline"
                    size="icon"
                    className="rounded-xl md:hidden"
                    onClick={() => setMobileMenuOpen((value) => !value)}
                    aria-label="打开导航"
                  >
                    <Menu className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              {headerContent ? (
                <div className="border-t border-border px-3 pb-3 pt-3 md:hidden">
                  {headerContent}
                </div>
              ) : null}
            </header>

            <main className="workspace-main min-w-0 flex-1 overflow-hidden">
              {children}
            </main>
          </div>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 hidden justify-center px-4 md:flex">
        <FloatingDock
          items={dockItems}
          showMobile={false}
          desktopClassName="workspace-dock pointer-events-auto"
        />
      </div>

      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent side="right" className="w-[260px] border-l bg-popover p-0 text-popover-foreground">
          <SheetHeader className="border-b border-border">
            <SheetTitle>Workspace</SheetTitle>
            <SheetDescription>页面导航</SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-2 p-3">
            {visibleNavItems.map((item) => {
              const Icon = item.icon
              return (
                <button
                  key={item.route}
                  type="button"
                  onClick={() => {
                    navigate(item.route)
                    setMobileMenuOpen(false)
                  }}
                  className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm transition ${
                    currentRoute === item.route
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </button>
              )
            })}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}

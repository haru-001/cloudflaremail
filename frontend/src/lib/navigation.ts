import { useEffect, useState } from "react"

export type AppRoute = "/login" | "/app" | "/create" | "/mailboxes" | "/admin" | "/docs"

/** 控制台的三个视图：全部收件 / 当前邮箱收件 / 发件箱 */
export type MailTab = "all" | "inbox" | "sent"

const DASHBOARD_TAB_KEY = "cfm:dashboard-tab"

/** 跨页面跳转时指定控制台打开哪个视图（例如创建邮箱后直接查看该邮箱收件） */
export function openDashboardTab(tab: MailTab) {
  try {
    sessionStorage.setItem(DASHBOARD_TAB_KEY, tab)
  } catch {
    // 隐私模式下 sessionStorage 不可用时忽略
  }
  navigate("/app")
}

export function consumeDashboardTab(): MailTab | null {
  try {
    const value = sessionStorage.getItem(DASHBOARD_TAB_KEY)
    sessionStorage.removeItem(DASHBOARD_TAB_KEY)
    return value === "all" || value === "inbox" || value === "sent" ? value : null
  } catch {
    return null
  }
}

export function navigate(to: AppRoute) {
  if (window.location.pathname === to) {
    return
  }

  window.history.pushState({}, "", to)
  window.dispatchEvent(new PopStateEvent("popstate"))
}

export function usePathname() {
  const [pathname, setPathname] = useState(window.location.pathname)

  useEffect(() => {
    const handlePopState = () => setPathname(window.location.pathname)
    window.addEventListener("popstate", handlePopState)
    return () => window.removeEventListener("popstate", handlePopState)
  }, [])

  return pathname as AppRoute | string
}

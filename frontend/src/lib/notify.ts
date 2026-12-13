/**
 * 浏览器新邮件通知 + 标签页未读数
 * 开关保存在 localStorage，权限由浏览器管理（拒绝后只能在浏览器的网站设置里重新允许）
 */
import { useCallback, useEffect, useState } from "react"

const NOTIFY_KEY = "cfm:notify"
const BASE_TITLE = "CloudflareMail"

export type NotifyState = "unsupported" | "denied" | "off" | "on"

function supported() {
  return typeof window !== "undefined" && "Notification" in window
}

function readState(): NotifyState {
  if (!supported()) return "unsupported"
  if (Notification.permission === "denied") return "denied"
  let enabled = false
  try {
    enabled = localStorage.getItem(NOTIFY_KEY) === "1"
  } catch {
    enabled = false
  }
  return enabled && Notification.permission === "granted" ? "on" : "off"
}

export function useMailNotifications() {
  const [state, setState] = useState<NotifyState>(readState)

  const enable = useCallback(async () => {
    if (!supported()) return "unsupported" as const
    let permission = Notification.permission
    if (permission === "default") permission = await Notification.requestPermission()
    if (permission !== "granted") {
      setState(permission === "denied" ? "denied" : "off")
      return permission === "denied" ? ("denied" as const) : ("off" as const)
    }
    try {
      localStorage.setItem(NOTIFY_KEY, "1")
    } catch {
      // ignore
    }
    setState("on")
    return "on" as const
  }, [])

  const disable = useCallback(() => {
    try {
      localStorage.removeItem(NOTIFY_KEY)
    } catch {
      // ignore
    }
    setState(readState())
  }, [])

  /** 页面不在前台时弹系统通知；点击通知回到页面并执行 onClick */
  const notify = useCallback(
    (title: string, body: string, tag: string, onClick?: () => void) => {
      if (readState() !== "on") return
      if (document.visibilityState === "visible" && document.hasFocus()) return
      try {
        const notification = new Notification(title, { body, tag, icon: "/favicon.svg" })
        notification.onclick = () => {
          window.focus()
          onClick?.()
          notification.close()
        }
      } catch {
        // 部分移动端浏览器只允许 Service Worker 发通知，这里静默忽略
      }
    },
    [],
  )

  return { state, enable, disable, notify }
}

/** 把未读数写到标签页标题上，例如「(3) CloudflareMail」 */
export function useUnreadTitle(unread: number) {
  useEffect(() => {
    document.title = unread > 0 ? `(${unread > 99 ? "99+" : unread}) ${BASE_TITLE}` : BASE_TITLE
    return () => {
      document.title = BASE_TITLE
    }
  }, [unread])
}

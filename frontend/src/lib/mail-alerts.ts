/**
 * 新邮件提醒：小窗设置、提示音、置顶小窗（Document Picture-in-Picture）
 */
import { useCallback, useEffect, useRef, useState } from "react"

const SETTINGS_KEY = "cfm:mail-alerts"

export type MailAlertSettings = {
  /** 页面内右下角弹出新邮件小窗 */
  popup: boolean
  /** 收到验证码自动复制（页面在前台时） */
  autoCopy: boolean
  /** 提示音 */
  sound: boolean
}

const DEFAULTS: MailAlertSettings = {
  popup: true,
  autoCopy: false,
  sound: false,
}

function readSettings(): MailAlertSettings {
  try {
    return {
      ...DEFAULTS,
      ...(JSON.parse(
        localStorage.getItem(SETTINGS_KEY) || "{}"
      ) as Partial<MailAlertSettings>),
    }
  } catch {
    return DEFAULTS
  }
}

export function useMailAlertSettings() {
  const [settings, setSettings] = useState<MailAlertSettings>(readSettings)
  const update = useCallback((patch: Partial<MailAlertSettings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch }
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
      return next
    })
  }, [])
  return { settings, update }
}

let audioContext: AudioContext | null = null

/** 两声短促的提示音（不需要音频文件）；有验证码时音调更高 */
export function playMailChime(hasCode: boolean) {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext
    if (!Ctx) return
    audioContext ??= new Ctx()
    const ctx = audioContext
    if (ctx.state === "suspended") void ctx.resume()
    const notes = hasCode ? [880, 1320] : [660, 880]
    notes.forEach((frequency, index) => {
      const start = ctx.currentTime + index * 0.13
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = "sine"
      osc.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22)
      osc.connect(gain).connect(ctx.destination)
      osc.start(start)
      osc.stop(start + 0.25)
    })
  } catch {
    // 浏览器不允许自动播放时静默
  }
}

type PipApi = {
  requestWindow: (options?: {
    width?: number
    height?: number
  }) => Promise<Window>
}

function getPipApi(): PipApi | null {
  return (
    (window as unknown as { documentPictureInPicture?: PipApi })
      .documentPictureInPicture ?? null
  )
}

/** 把当前页面的样式和主题带进小窗 */
function cloneStyles(target: Window) {
  const doc = target.document
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const css = Array.from(sheet.cssRules)
        .map((rule) => rule.cssText)
        .join("\n")
      const style = doc.createElement("style")
      style.textContent = css
      doc.head.appendChild(style)
    } catch {
      if (sheet.href) {
        const link = doc.createElement("link")
        link.rel = "stylesheet"
        link.href = sheet.href
        doc.head.appendChild(link)
      }
    }
  }
  doc.documentElement.className = document.documentElement.className
  doc.documentElement.style.colorScheme =
    document.documentElement.style.colorScheme
  doc.title = "新邮件 · CloudflareMail"
  doc.body.className = "bg-background text-foreground antialiased"
}

/**
 * 置顶小窗：Chrome / Edge 116+ 用 Document Picture-in-Picture，窗口始终浮在其它程序上面；
 * 其它浏览器退回普通弹出小窗口。必须在点击事件里调用 open()。
 */
export function useMiniWindow() {
  const [win, setWin] = useState<Window | null>(null)
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const pinned = !!getPipApi()
  const winRef = useRef<Window | null>(null)
  useEffect(() => {
    winRef.current = win
  }, [win])

  // 离开收件页（组件卸载）时关掉小窗，否则会留下一个空窗口
  useEffect(() => () => winRef.current?.close(), [])

  const close = useCallback(() => {
    win?.close()
    setWin(null)
    setContainer(null)
  }, [win])

  const open = useCallback(async () => {
    if (win && !win.closed) {
      win.focus()
      return "already" as const
    }
    let next: Window | null = null
    const pip = getPipApi()
    try {
      if (pip) next = await pip.requestWindow({ width: 340, height: 460 })
    } catch {
      next = null
    }
    if (!next)
      next = window.open("", "cfm-mini-mail", "popup,width=360,height=520")
    if (!next) return "blocked" as const
    cloneStyles(next)
    next.document.body.innerHTML = ""
    const root = next.document.createElement("div")
    root.className = "h-full"
    next.document.body.appendChild(root)
    const onClose = () => {
      setWin(null)
      setContainer(null)
    }
    next.addEventListener("pagehide", onClose)
    next.addEventListener("beforeunload", onClose)
    setWin(next)
    setContainer(root)
    return pip ? ("pinned" as const) : ("popup" as const)
  }, [win])

  // 主题切换时同步到小窗
  useEffect(() => {
    if (!win) return
    const observer = new MutationObserver(() => {
      win.document.documentElement.className =
        document.documentElement.className
    })
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    })
    return () => observer.disconnect()
  }, [win])

  // 页面关闭时一起关掉
  useEffect(() => {
    if (!win) return
    const onUnload = () => win.close()
    window.addEventListener("beforeunload", onUnload)
    return () => window.removeEventListener("beforeunload", onUnload)
  }, [win])

  return { win, container, isOpen: !!container, pinned, open, close }
}

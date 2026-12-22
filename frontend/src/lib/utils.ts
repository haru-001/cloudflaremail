import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * 复制文本：优先用 Clipboard API；在非 HTTPS 或浏览器拒绝权限时退回 execCommand
 */
/** 复制文字；win 用于在置顶小窗（另一个 window）里复制 */
export async function copyText(text: string, win: Window = window) {
  try {
    await win.navigator.clipboard.writeText(text)
    return
  } catch {
    const doc = win.document
    const textarea = doc.createElement("textarea")
    textarea.value = text
    textarea.setAttribute("readonly", "")
    textarea.style.position = "fixed"
    textarea.style.opacity = "0"
    doc.body.appendChild(textarea)
    textarea.select()
    const ok = doc.execCommand("copy")
    doc.body.removeChild(textarea)
    if (!ok) throw new Error("copy failed")
  }
}

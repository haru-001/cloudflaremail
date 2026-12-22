import { X } from "lucide-react"
import type React from "react"

import { tagHue } from "@/lib/tags"

/**
 * 标签小块：等宽大写、按标签固定配色，4-5 个字母刚好一个紧凑的胶囊。
 * size="sm" 用在列表行里，size="md" 用在编辑框里
 */
export function TagChip({
  tag,
  size = "sm",
  active,
  count,
  onClick,
  onRemove,
  title,
  muted,
}: {
  tag: string
  size?: "sm" | "md"
  active?: boolean
  count?: number
  onClick?: () => void
  onRemove?: () => void
  title?: string
  /** 半透明 + 删除线：表示将被移除 */
  muted?: boolean
}) {
  const hue = tagHue(tag)
  const style = {
    "--tag-fg": `oklch(0.5 0.15 ${hue})`,
    "--tag-fg-dark": `oklch(0.82 0.11 ${hue})`,
    "--tag-bg": `oklch(0.94 0.045 ${hue})`,
    "--tag-bg-dark": `oklch(0.33 0.06 ${hue})`,
    "--tag-ring": `oklch(0.6 0.13 ${hue})`,
  } as React.CSSProperties
  const sizeClass =
    size === "md"
      ? "h-6 px-2 text-[12px] gap-1"
      : "h-[18px] px-1.5 text-[10.5px] gap-0.5"
  const Tag = onClick ? "button" : "span"
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      title={title ?? tag}
      style={style}
      className={`inline-flex shrink-0 items-center rounded-md bg-[var(--tag-bg)] font-mono leading-none font-semibold tracking-wide text-[var(--tag-fg)] uppercase transition dark:bg-[var(--tag-bg-dark)] dark:text-[var(--tag-fg-dark)] ${sizeClass} ${active ? "ring-[1.5px] ring-[var(--tag-ring)]" : ""} ${onClick ? "hover:brightness-95 dark:hover:brightness-110" : ""} ${muted ? "line-through opacity-45" : ""}`}
    >
      {tag}
      {typeof count === "number" ? (
        <span className="font-sans font-medium opacity-60">{count}</span>
      ) : null}
      {onRemove ? (
        <span
          role="button"
          tabIndex={0}
          aria-label={`移除 ${tag}`}
          onClick={(event) => {
            event.stopPropagation()
            onRemove()
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault()
              onRemove()
            }
          }}
          className="-mr-0.5 ml-0.5 inline-flex size-3.5 cursor-pointer items-center justify-center rounded opacity-60 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/15"
        >
          <X className="size-3" />
        </span>
      ) : null}
    </Tag>
  )
}

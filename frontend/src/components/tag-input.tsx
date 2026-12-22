import { useRef, useState } from "react"
import { Plus } from "lucide-react"

import { TagChip } from "@/components/tag-chip"
import { MAX_TAGS_PER_MAILBOX, splitTags } from "@/lib/tags"

/** 紧凑的标签输入：回车 / 空格 / 逗号确认，退格删最后一个，下面给常用标签 */
export function TagInput({
  value,
  onChange,
  suggestions = [],
  placeholder = "输入标签回车，如 GPT",
}: {
  value: string[]
  onChange: (tags: string[]) => void
  suggestions?: string[]
  placeholder?: string
}) {
  const [input, setInput] = useState("")
  const inputRef = useRef<HTMLInputElement>(null)

  const commit = (text = input) => {
    const tags = splitTags(text).filter((tag) => !value.includes(tag))
    if (tags.length)
      onChange([...value, ...tags].slice(0, MAX_TAGS_PER_MAILBOX))
    setInput("")
  }
  const rest = suggestions.filter((tag) => !value.includes(tag)).slice(0, 8)

  return (
    <div className="grid gap-1.5">
      <div
        className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-xl border border-input bg-background px-2.5 py-1.5 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/30"
        onClick={() => inputRef.current?.focus()}
      >
        {value.map((tag) => (
          <TagChip
            key={tag}
            tag={tag}
            size="md"
            onRemove={() => onChange(value.filter((item) => item !== tag))}
          />
        ))}
        <input
          ref={inputRef}
          value={input}
          onChange={(event) => {
            const next = event.target.value
            if (/[\s,，;；、]$/.test(next)) commit(next)
            else setInput(next)
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              commit()
            } else if (event.key === "Backspace" && !input && value.length) {
              onChange(value.slice(0, -1))
            }
          }}
          onBlur={() => input.trim() && commit()}
          placeholder={value.length ? "" : placeholder}
          maxLength={60}
          className="min-w-[90px] flex-1 bg-transparent font-mono text-sm uppercase outline-none placeholder:font-sans placeholder:text-muted-foreground placeholder:normal-case"
        />
      </div>
      {rest.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {rest.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => commit(tag)}
              className="group inline-flex items-center gap-0.5"
            >
              <Plus className="h-3 w-3 text-muted-foreground group-hover:text-foreground" />
              <TagChip tag={tag} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

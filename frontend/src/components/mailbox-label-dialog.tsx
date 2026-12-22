import { useEffect, useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Loader2, Plus, StickyNote, Tag } from "lucide-react"
import { toast } from "sonner"

import { TagChip } from "@/components/tag-chip"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import {
  fetchMailboxTags,
  getErrorMessage,
  updateMailboxLabels,
} from "@/lib/api"
import { type MailboxRecord } from "@/lib/mock-mail"
import { MAX_NOTE_LENGTH, MAX_TAGS_PER_MAILBOX, splitTags } from "@/lib/tags"

type NoteMode = "keep" | "set" | "append"

/**
 * 标签和备注（单个 / 批量）
 * - 上面是这些邮箱现在已有的标签（带「几个邮箱有」），点 × 标记移除，再点一次撤销
 * - 输入框回车 / 空格 / 逗号添加新标签，下面列出常用标签可一键加
 * - 备注：单个邮箱直接编辑；批量时可选 不修改 / 覆盖 / 追加一行
 */
export function MailboxLabelDialog({
  open,
  onOpenChange,
  addresses,
  records,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 要修改的邮箱地址 */
  addresses: string[]
  /** 这些邮箱里当前页能拿到的记录（用来显示已有标签和备注） */
  records: MailboxRecord[]
  onSaved?: () => void
}) {
  const queryClient = useQueryClient()
  const single = addresses.length === 1
  const singleRecord = single
    ? records.find((item) => item.address === addresses[0])
    : undefined
  const [addTags, setAddTags] = useState<string[]>([])
  const [removeTags, setRemoveTags] = useState<string[]>([])
  const [input, setInput] = useState("")
  const [noteMode, setNoteMode] = useState<NoteMode>("keep")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const tagsQuery = useQuery({
    queryKey: ["mailbox-tags"],
    queryFn: fetchMailboxTags,
    enabled: open,
    staleTime: 30_000,
  })

  // 打开时重置；单个邮箱时备注默认就是「覆盖」并带上原备注
  useEffect(() => {
    if (!open) return
    setAddTags([])
    setRemoveTags([])
    setInput("")
    setNoteMode(single ? "set" : "keep")
    setNote(single ? (singleRecord?.note ?? "") : "")
    window.setTimeout(() => inputRef.current?.focus(), 50)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // 已有标签：在选中的邮箱里各出现几次
  const existing = useMemo(() => {
    const counts = new Map<string, number>()
    const set = new Set(addresses)
    for (const record of records) {
      if (!set.has(record.address)) continue
      for (const tag of record.tags ?? [])
        counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
    return [...counts.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    )
  }, [addresses, records])
  const existingSet = new Set(existing.map(([tag]) => tag))
  const suggestions = (tagsQuery.data ?? [])
    .filter(
      (item) =>
        !addTags.includes(item.tag) &&
        !(single && existingSet.has(item.tag) && !removeTags.includes(item.tag))
    )
    .slice(0, 14)

  const commitInput = (value = input) => {
    const tags = splitTags(value)
    if (tags.length) {
      setAddTags((current) => [
        ...current,
        ...tags.filter((tag) => !current.includes(tag)),
      ])
      setRemoveTags((current) => current.filter((tag) => !tags.includes(tag)))
    }
    setInput("")
  }

  const toggleRemove = (tag: string) =>
    setRemoveTags((current) =>
      current.includes(tag)
        ? current.filter((item) => item !== tag)
        : [...current, tag]
    )

  const pendingInput = splitTags(input)
  const finalAdd = [
    ...addTags,
    ...pendingInput.filter((tag) => !addTags.includes(tag)),
  ]
  const noteChanged =
    noteMode === "set"
      ? note.trim() !== (single ? (singleRecord?.note ?? "").trim() : "") ||
        !single
      : noteMode === "append" && note.trim().length > 0
  const changed = finalAdd.length > 0 || removeTags.length > 0 || noteChanged
  const singleTagCount = single
    ? (singleRecord?.tags ?? []).filter((tag) => !removeTags.includes(tag))
        .length + finalAdd.filter((tag) => !existingSet.has(tag)).length
    : 0

  const save = async () => {
    if (!changed) return
    setBusy(true)
    try {
      const result = await updateMailboxLabels({
        addresses,
        addTags: finalAdd,
        removeTags,
        note: noteMode === "keep" ? undefined : note.trim(),
        noteMode,
      })
      await Promise.all(
        [["mailboxes-page"], ["mailboxes"], ["mailbox-tags"]].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey })
        )
      )
      if (result.skipped?.length)
        toast.warning(
          `已更新 ${result.updated} 个，${result.skipped.length} 个无权限或不存在`
        )
      else toast.success(single ? "已保存" : `已更新 ${result.updated} 个邮箱`)
      if (result.truncated)
        toast.message(
          `${result.truncated} 个邮箱标签超过 ${MAX_TAGS_PER_MAILBOX} 个，多出的没有保存`
        )
      onSaved?.()
      onOpenChange(false)
    } catch (error) {
      toast.error(getErrorMessage(error, "保存失败"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {single ? "标签和备注" : `给 ${addresses.length} 个邮箱打标签`}
          </DialogTitle>
          <DialogDescription className="font-mono text-xs break-all">
            {single
              ? addresses[0]
              : `${addresses.slice(0, 2).join("、")}${addresses.length > 2 ? ` 等 ${addresses.length} 个` : ""}`}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          {/* 标签 */}
          <div className="grid gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Tag className="h-3.5 w-3.5" />
              标签
              <span className="ml-auto font-normal">
                英文自动大写，最多 {MAX_TAGS_PER_MAILBOX} 个
              </span>
            </div>
            <div
              className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-xl border border-input bg-background px-2.5 py-2 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/30"
              onClick={() => inputRef.current?.focus()}
            >
              {existing.map(([tag, count]) => (
                <TagChip
                  key={`e-${tag}`}
                  tag={tag}
                  size="md"
                  count={single ? undefined : count}
                  title={
                    single
                      ? tag
                      : `${count} / ${addresses.length} 个邮箱有这个标签`
                  }
                  muted={removeTags.includes(tag)}
                  onRemove={() => toggleRemove(tag)}
                />
              ))}
              {addTags
                .filter(
                  (tag) =>
                    !existingSet.has(tag) || removeTags.includes(tag) || !single
                )
                .map((tag) => (
                  <span
                    key={`a-${tag}`}
                    className="ring-dashed inline-flex items-center rounded-md ring-1 ring-primary/50"
                  >
                    <TagChip
                      tag={tag}
                      size="md"
                      onRemove={() =>
                        setAddTags((current) =>
                          current.filter((item) => item !== tag)
                        )
                      }
                    />
                  </span>
                ))}
              <input
                ref={inputRef}
                value={input}
                onChange={(event) => {
                  const value = event.target.value
                  if (/[\s,，;；、]$/.test(value)) commitInput(value)
                  else setInput(value)
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault()
                    if (input.trim()) commitInput()
                    else if (changed) void save()
                  } else if (
                    event.key === "Backspace" &&
                    !input &&
                    addTags.length
                  ) {
                    setAddTags((current) => current.slice(0, -1))
                  }
                }}
                onBlur={() => input.trim() && commitInput()}
                placeholder={
                  existing.length || addTags.length
                    ? "继续添加…"
                    : "输入标签回车，如 GPT"
                }
                className="min-w-[110px] flex-1 bg-transparent font-mono text-sm uppercase outline-none placeholder:font-sans placeholder:text-muted-foreground placeholder:normal-case"
                maxLength={60}
              />
            </div>
            {!single && (addTags.length > 0 || removeTags.length > 0) ? (
              <div className="text-[11px] text-muted-foreground">
                {addTags.length ? (
                  <>
                    给全部 {addresses.length} 个邮箱加上 {addTags.join("、")}
                  </>
                ) : null}
                {addTags.length && removeTags.length ? "；" : ""}
                {removeTags.length ? (
                  <>从所有邮箱移除 {removeTags.join("、")}</>
                ) : null}
              </div>
            ) : null}
            {single && singleTagCount > MAX_TAGS_PER_MAILBOX ? (
              <div className="text-[11px] text-destructive">
                最多 {MAX_TAGS_PER_MAILBOX} 个标签，多出的不会保存
              </div>
            ) : null}
            {suggestions.length ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-muted-foreground">常用</span>
                {suggestions.map((item) => (
                  <button
                    key={item.tag}
                    type="button"
                    onClick={() => commitInput(item.tag)}
                    className="group inline-flex items-center gap-0.5 rounded-md"
                    title={`${item.count} 个邮箱在用`}
                  >
                    <Plus className="h-3 w-3 text-muted-foreground group-hover:text-foreground" />
                    <TagChip tag={item.tag} />
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {/* 备注 */}
          <div className="grid gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <StickyNote className="h-3.5 w-3.5" />
              备注
              {!single ? (
                <div className="ml-auto inline-flex rounded-lg bg-secondary p-0.5">
                  {(
                    [
                      ["keep", "不修改"],
                      ["set", "覆盖"],
                      ["append", "追加一行"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setNoteMode(key)}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                        noteMode === key
                          ? "bg-background text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            {noteMode !== "keep" ? (
              <div className="relative">
                <Textarea
                  value={note}
                  onChange={(event) =>
                    setNote(event.target.value.slice(0, MAX_NOTE_LENGTH))
                  }
                  placeholder={
                    noteMode === "append"
                      ? "追加到原备注下面一行"
                      : single
                        ? "例如：ChatGPT Plus，已绑卡，12 月到期"
                        : "留空 = 清空这些邮箱的备注"
                  }
                  className="min-h-[76px] resize-none rounded-xl pb-5 text-sm"
                />
                <span className="pointer-events-none absolute right-2.5 bottom-1.5 text-[10px] text-muted-foreground tabular-nums">
                  {note.length}/{MAX_NOTE_LENGTH}
                </span>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground">
                保留每个邮箱原来的备注
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            className="rounded-xl"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            取消
          </Button>
          <Button
            className="rounded-xl"
            onClick={() => void save()}
            disabled={busy || !changed}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

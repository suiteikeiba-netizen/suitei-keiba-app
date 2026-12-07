"use client"

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { GOJUON_TABS, classifyName, matchesQuery, type GojuonId } from "@/lib/gojuon"
import type { NameCount } from "@/lib/name-rank"
import { cn } from "@/lib/utils"

const PAGE = 100

export function NameSuggest({
  field,
  label,
  placeholder,
  stats,
  include,
  excluded,
  loading = false,
  onOpen,
  onOpenChange,
  onPick,
}: {
  field: "sires" | "jockeys" | "stakes"
  label: string
  placeholder: string
  stats: readonly NameCount[]
  include: readonly string[]
  excluded: readonly string[]
  loading?: boolean
  onOpen?: () => void
  onOpenChange?: (open: boolean) => void
  onPick: (name: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [row, setRow] = useState<GojuonId>("all")
  const [limit, setLimit] = useState(PAGE)
  const listRef = useRef<HTMLDivElement>(null)
  const filterKey = `${row}:${query}`
  const [seenFilter, setSeenFilter] = useState(filterKey)
  if (seenFilter !== filterKey) {
    setSeenFilter(filterKey)
    setLimit(PAGE)
  }

  const indexed = useMemo(
    () => stats.map((item) => ({ item, ...classifyName(item.name) })),
    [stats]
  )
  const matches = useMemo(() => {
    const found = indexed.filter((entry) => (row === "all" || entry.row === row) && matchesQuery(entry.hay, query))
    if (field !== "jockeys") return found
    return found.sort((a, b) => b.item.starts - a.item.starts || a.item.name.localeCompare(b.item.name, "ja"))
  }, [field, indexed, query, row])
  const shown = matches.slice(0, limit)

  useLayoutEffect(() => {
    if (!open) return
    listRef.current?.scrollTo(0, 0)
  }, [open, filterKey])

  useEffect(() => {
    onOpenChange?.(open)
  }, [open, onOpenChange])

  useEffect(() => {
    return () => {
      onOpenChange?.(false)
    }
  }, [onOpenChange])

  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false)
    }
    document.addEventListener("keydown", onKey)
    return () => {
      document.body.style.overflow = previous
      document.removeEventListener("keydown", onKey)
    }
  }, [open])

  function openPanel() {
    onOpen?.()
    setQuery("")
    setRow("all")
    setLimit(PAGE)
    setOpen(true)
  }

  function choose(name: string) {
    onPick(name)
    setOpen(false)
  }

  return (
    <div className="space-y-1">
      {include.length > 0 || excluded.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {include.map((name) => (
            <PickChip key={`in-${name}`} tone="include" onClick={() => onPick(name)}>
              {name}
            </PickChip>
          ))}
          {excluded.map((name) => (
            <PickChip key={`out-${name}`} tone="exclude" onClick={() => onPick(name)}>
              {name}
            </PickChip>
          ))}
        </div>
      ) : null}
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-field={field}
        aria-label={`${label}を選ぶ`}
        onClick={openPanel}
        className="flex h-11 w-full items-center rounded-lg border border-[#CBD5CE] bg-[#F8F9F6] px-3 text-left text-base text-[#4A5568] transition-colors hover:border-[#1B4332]/40 hover:bg-white"
        style={{ fontSize: "16px" }}
      >
        候補をタップ
      </button>
      {open
        ? createPortal(
            <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center">
              <button type="button" aria-label="閉じる" className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
              <div
                role="dialog"
                aria-modal="true"
                aria-label={`${label}を選ぶ`}
                className="relative flex max-h-[min(82dvh,40rem)] w-full flex-col overflow-hidden rounded-t-2xl bg-card pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl sm:m-4 sm:max-w-lg sm:rounded-2xl"
              >
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-foreground/10 px-3 pt-3 pb-2">
                  <p className="text-sm font-semibold text-foreground">{label}を選ぶ</p>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="cursor-pointer rounded-full border border-[#1B4332]/25 bg-[#F4F6F3] px-3 py-1.5 text-xs font-bold text-[#1B4332] hover:bg-[#E8F1EC]"
                  >
                    × 閉じる
                  </button>
                </div>
                <div className="px-3 pb-2">
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={placeholder}
                    aria-label={`${label}を検索`}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="search"
                    className="h-12 w-full rounded-lg border border-[#CBD5CE] bg-[#F8F9F6] px-3 text-base leading-6 text-[#1A202C] outline-none placeholder:text-[#718096] focus-visible:border-[#1B4332] focus-visible:bg-white focus-visible:ring-3 focus-visible:ring-[#1B4332]/20"
                    style={{ fontSize: "16px" }}
                  />
                </div>
                <div className="grid grid-cols-6 gap-1 px-3 pb-2" role="tablist" aria-label="五十音">
                  {GOJUON_TABS.map((tab) => {
                    const selected = row === tab.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => setRow(tab.id)}
                        className={cn(
                          "min-h-10 rounded-lg text-sm font-medium",
                          tab.id === "all" && "col-span-2",
                          selected ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"
                        )}
                      >
                        {tab.label}
                      </button>
                    )
                  })}
                </div>
                <div
                  ref={listRef}
                  className="min-h-0 max-h-[min(52dvh,28rem)] flex-1 overflow-y-auto overscroll-contain"
                  onScroll={(event) => {
                    if (limit >= matches.length) return
                    const el = event.currentTarget
                    if (el.scrollTop + el.clientHeight < el.scrollHeight - 48) return
                    setLimit((current) => Math.min(matches.length, current + PAGE))
                  }}
                >
                  {shown.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 px-3 py-6 text-center text-sm text-muted-foreground">
                      {loading ? (
                        <>
                          <span aria-hidden className="inline-block size-4 animate-spin rounded-full border-2 border-[#DCE4DE] border-t-[#1B4332]" />
                          <span>読み込み中…</span>
                        </>
                      ) : (
                        <span>該当する候補がありません</span>
                      )}
                    </div>
                  ) : (
                    <ul aria-label={label}>
                      {shown.map(({ item }) => {
                        const selected = include.includes(item.name)
                        const rejected = excluded.includes(item.name)
                        return (
                          <li key={item.name}>
                            <button
                              type="button"
                              onClick={() => choose(item.name)}
                              className={cn(
                                "flex min-h-11 w-full items-center gap-3 px-3 py-2.5 text-left",
                                selected || rejected ? "bg-accent" : "hover:bg-accent"
                              )}
                            >
                              <span
                                className={cn(
                                  "min-w-0 flex-1 text-base leading-snug font-medium break-words",
                                  selected && "text-primary",
                                  rejected && "text-destructive"
                                )}
                              >
                                {item.name}
                              </span>
                              {field === "jockeys" && item.starts > 0 ? (
                                <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{item.starts}走</span>
                              ) : null}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  )
}

function PickChip({
  tone,
  onClick,
  children,
}: {
  tone: "include" | "exclude"
  onClick: () => void
  children: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-full border px-2 py-0.5 text-[11px] font-medium",
        tone === "include"
          ? "border-primary bg-primary text-primary-foreground shadow-sm"
          : "border-destructive bg-destructive text-white shadow-sm"
      )}
    >
      {children}
    </button>
  )
}

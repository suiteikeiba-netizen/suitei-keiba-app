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
  stats,
  include,
  excluded,
  onPick,
}: {
  field: "sires" | "jockeys"
  label: string
  stats: readonly NameCount[]
  include: readonly string[]
  excluded: readonly string[]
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
  const matches = useMemo(
    () => indexed.filter((entry) => (row === "all" || entry.row === row) && matchesQuery(entry.hay, query)),
    [indexed, query, row]
  )
  const shown = matches.slice(0, limit)

  useLayoutEffect(() => {
    if (!open) return
    listRef.current?.scrollTo(0, 0)
  }, [open, filterKey])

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
        className="flex h-11 w-full items-center rounded-lg border border-input bg-[#10241C] px-2.5 text-left text-base text-muted-foreground"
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
                <div className="flex items-center justify-between gap-3 px-3 pt-3 pb-2">
                  <p className="text-sm font-semibold text-foreground">{label}を選ぶ</p>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="rounded-full px-3 py-1.5 text-sm font-medium text-primary"
                  >
                    閉じる
                  </button>
                </div>
                <div className="px-3 pb-2">
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="名前の一部（ルメ、川田、キズナ）"
                    aria-label={`${label}を検索`}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="search"
                    className="h-12 w-full rounded-lg border border-input bg-[#10241C] px-3 text-base leading-6 text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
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
                <p className="px-3 pb-1 text-[11px] text-muted-foreground">
                  {matches.length.toLocaleString("ja-JP")}件
                  {query.trim() || row !== "all" ? "" : " · 勝利数順"}
                </p>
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
                    <p className="px-3 py-6 text-center text-sm text-muted-foreground">該当する候補がありません</p>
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
                              <span className="shrink-0 text-sm whitespace-nowrap text-muted-foreground tabular-nums">
                                {item.wins}勝 {item.starts}走
                              </span>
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

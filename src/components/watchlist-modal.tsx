"use client"

import { useEffect, useMemo, useState } from "react"
import type { UpcomingRace } from "@/lib/upcoming"
import { cn } from "@/lib/utils"
import {
  MAX_WATCHLIST_MEMO,
  removeWatchlistEntry,
  upsertWatchlistEntry,
  watchlistKey,
  type WatchlistEntry,
} from "@/lib/watchlist"

export type WatchlistRunMatch = {
  raceId: string
  label: string
  dateLabel: string
  horseNumber: number
}

export function WatchlistModal({
  entries,
  races,
  onSelectRace,
  onClose,
}: {
  entries: WatchlistEntry[]
  races: UpcomingRace[]
  onSelectRace?: (raceId: string) => void
  onClose: () => void
}) {
  const [newName, setNewName] = useState("")
  const [newMemo, setNewMemo] = useState("")
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [editingMemo, setEditingMemo] = useState("")
  const [savedToast, setSavedToast] = useState("")

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onClose])

  const upcomingMatches = useMemo(() => {
    const map = new Map<string, WatchlistRunMatch[]>()
    for (const race of races) {
      const mmdd = race.meetingDate ? race.meetingDate.slice(5).replace("-", "/") : ""
      for (const horse of race.horses) {
        const key = watchlistKey(horse.name)
        if (!key) continue
        const item: WatchlistRunMatch = {
          raceId: race.id,
          label: `${race.venue}${race.raceNo}R ${race.raceName}`,
          dateLabel: mmdd,
          horseNumber: horse.number,
        }
        const list = map.get(key)
        if (list) list.push(item)
        else map.set(key, [item])
      }
    }
    return map
  }, [races])

  const runningCount = useMemo(
    () => entries.filter((item) => (upcomingMatches.get(item.key)?.length ?? 0) > 0).length,
    [entries, upcomingMatches]
  )

  function handleAdd(event: React.FormEvent) {
    event.preventDefault()
    const trimmed = newName.trim()
    if (!trimmed) return
    upsertWatchlistEntry(trimmed, newMemo)
    setNewName("")
    setNewMemo("")
    setSavedToast(`「${trimmed}」を注目馬に登録しました`)
    window.setTimeout(() => setSavedToast(""), 2400)
  }

  function startEdit(entry: WatchlistEntry) {
    setEditingKey(entry.key)
    setEditingMemo(entry.memo)
  }

  function saveEdit(entry: WatchlistEntry) {
    upsertWatchlistEntry(entry.name, editingMemo)
    setEditingKey(null)
    setEditingMemo("")
    setSavedToast(`「${entry.name}」のメモを保存しました`)
    window.setTimeout(() => setSavedToast(""), 2400)
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="watchlist-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-[#E2E8E4] bg-white text-[#1A202C] shadow-2xl shadow-black/20 sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#E2E8E4] bg-[#F8F9F6] px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 id="watchlist-modal-title" className="font-heading text-base font-bold text-[#1B4332] sm:text-lg">
                ★ My注目馬メモ一覧
              </h3>
              <span className="rounded-full border border-[#B7791F]/40 bg-[#FDF6E7] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[#975A16]">
                {entries.length}頭登録
              </span>
              {runningCount > 0 ? (
                <span className="rounded-full bg-[#1B4332] px-2 py-0.5 text-[11px] font-bold tabular-nums text-white">
                  今週出走 {runningCount}頭
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#4A5568]">
              この端末のブラウザ内に保存されます（ログイン不要）。今週の出走表に登場すると [注目] バッジとメモが自動で表示されます。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="My注目馬一覧を閉じる"
            className="shrink-0 cursor-pointer rounded-lg border border-[#DCE4DE] bg-white px-3 py-1.5 text-xs font-bold text-[#1B4332] hover:bg-[#E7EFEA]"
          >
            × 閉じる
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          <form onSubmit={handleAdd} className="rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] p-3">
            <p className="text-xs font-bold text-[#1B4332]">馬名を指定して直接登録</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]">
              <input
                type="text"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                placeholder="馬名（例：ドウデュース）"
                maxLength={24}
                aria-label="登録する馬名"
                className="h-9 w-full rounded-lg border border-[#CBD5CE] bg-white px-2.5 text-xs text-[#1A202C] placeholder:text-[#718096] focus:border-[#1B4332] focus:outline-none"
              />
              <input
                type="text"
                value={newMemo}
                onChange={(event) => setNewMemo(event.target.value)}
                placeholder="1行メモ（最大50文字・任意）"
                maxLength={MAX_WATCHLIST_MEMO}
                aria-label="注目馬メモ"
                className="h-9 w-full rounded-lg border border-[#CBD5CE] bg-white px-2.5 text-xs text-[#1A202C] placeholder:text-[#718096] focus:border-[#1B4332] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!newName.trim()}
                className="h-9 shrink-0 cursor-pointer rounded-lg bg-[#1B4332] px-3.5 text-xs font-bold text-white transition-colors hover:bg-[#143527] disabled:cursor-not-allowed disabled:opacity-45"
              >
                ★ 登録
              </button>
            </div>
            {savedToast ? (
              <p className="mt-2 text-xs font-semibold text-[#15803D]">{savedToast}</p>
            ) : null}
          </form>

          {entries.length === 0 ? (
            <div className="rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-4 py-8 text-center">
              <p className="text-sm font-bold text-[#1B4332]">まだ注目馬は登録されていません</p>
              <p className="mt-1.5 text-xs leading-relaxed text-[#4A5568]">
                出走表の各馬行や馬名タップ時の詳細画面から「★ 注目馬に登録」を押すと、次走以降の出走表に自動でアラート表示されます。
              </p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {entries.map((entry) => {
                const matches = upcomingMatches.get(entry.key) ?? []
                const isEditing = editingKey === entry.key
                return (
                  <li
                    key={entry.key}
                    className={cn(
                      "rounded-xl border p-3 transition-colors",
                      matches.length > 0
                        ? "border-[#B7791F]/50 bg-[#FDF6E7]/55"
                        : "border-[#E2E8E4] bg-white"
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center rounded border border-[#B7791F]/50 bg-[#FDF6E7] px-1.5 py-0.5 text-[10px] leading-none font-bold text-[#975A16]">
                          ★ 注目
                        </span>
                        <span className="text-sm font-bold text-[#1B4332]">{entry.name}</span>
                        {matches.map((match) => (
                          <button
                            key={match.raceId}
                            type="button"
                            onClick={() => {
                              onSelectRace?.(match.raceId)
                              onClose()
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[#1B4332] px-2 py-0.5 text-[10px] font-bold text-white hover:bg-[#143527]"
                          >
                            <span>
                              今週出走 {match.dateLabel ? `${match.dateLabel} ` : ""}
                              {match.label}
                              {match.horseNumber > 0 ? ` (${match.horseNumber}番)` : ""}
                            </span>
                            <span aria-hidden>→</span>
                          </button>
                        ))}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {!isEditing ? (
                          <button
                            type="button"
                            onClick={() => startEdit(entry)}
                            className="cursor-pointer rounded-md border border-[#CBD5CE] bg-white px-2 py-1 text-[11px] font-semibold text-[#1B4332] hover:bg-[#EDF2EE]"
                          >
                            メモ編集
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => {
                            if (editingKey === entry.key) setEditingKey(null)
                            removeWatchlistEntry(entry.key)
                          }}
                          className="cursor-pointer rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          解除
                        </button>
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="mt-2.5 space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={editingMemo}
                            onChange={(event) => setEditingMemo(event.target.value)}
                            placeholder="例：前走直線詰まり、東京なら買い"
                            maxLength={MAX_WATCHLIST_MEMO}
                            aria-label={`${entry.name}のメモを編集`}
                            className="h-9 min-w-0 flex-1 rounded-lg border border-[#B7791F]/60 bg-white px-2.5 text-xs text-[#1A202C] focus:border-[#1B4332] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => saveEdit(entry)}
                            className="h-9 shrink-0 cursor-pointer rounded-lg bg-[#1B4332] px-3 text-xs font-bold text-white hover:bg-[#143527]"
                          >
                            保存
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingKey(null)}
                            className="h-9 shrink-0 cursor-pointer rounded-lg border border-[#CBD5CE] bg-white px-2.5 text-xs font-medium text-[#4A5568] hover:bg-[#F4F6F3]"
                          >
                            戻す
                          </button>
                        </div>
                        <p className="text-right text-[10px] tabular-nums text-[#718096]">
                          {editingMemo.length} / {MAX_WATCHLIST_MEMO}文字
                        </p>
                      </div>
                    ) : (
                      <p className="mt-1.5 text-xs leading-relaxed text-[#4A5568]">
                        {entry.memo ? entry.memo : <span className="text-[#718096]">メモ未入力（「メモ編集」から50文字まで残せます）</span>}
                      </p>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

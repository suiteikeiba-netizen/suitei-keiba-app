"use client"

import { useMemo, useSyncExternalStore } from "react"
import { normalizeHorseName } from "@/lib/horse-form"

export const WATCHLIST_STORAGE_KEY = "suitei-watchlist-v1"
export const MAX_WATCHLIST_MEMO = 50

export type WatchlistEntry = {
  key: string
  name: string
  memo: string
  updatedAt: string
}

export type WatchlistMap = Record<string, WatchlistEntry>

const watchlistListeners = new Set<() => void>()

function subscribeWatchlist(onStoreChange: () => void) {
  watchlistListeners.add(onStoreChange)
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === WATCHLIST_STORAGE_KEY) onStoreChange()
  }
  window.addEventListener("storage", onStorage)
  return () => {
    watchlistListeners.delete(onStoreChange)
    window.removeEventListener("storage", onStorage)
  }
}

function notifyWatchlist() {
  for (const listener of watchlistListeners) listener()
}

function readWatchlistRaw(): string {
  try {
    return localStorage.getItem(WATCHLIST_STORAGE_KEY) ?? ""
  } catch {
    return ""
  }
}

export function watchlistKey(horseName: string): string {
  return normalizeHorseName(horseName)
}

export function clampWatchlistMemo(memo: string): string {
  return memo.replace(/[\r\n]+/g, " ").trim().slice(0, MAX_WATCHLIST_MEMO)
}

export function parseWatchlist(raw: string): WatchlistMap {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
    const next: WatchlistMap = {}
    for (const [rawKey, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue
      const obj = value as Record<string, unknown>
      const name = typeof obj.name === "string" ? obj.name.trim() : ""
      const key = watchlistKey(name || rawKey)
      if (!key || !name) continue
      const memo = typeof obj.memo === "string" ? clampWatchlistMemo(obj.memo) : ""
      const updatedAt = typeof obj.updatedAt === "string" ? obj.updatedAt : ""
      next[key] = { key, name, memo, updatedAt }
    }
    return next
  } catch {
    return {}
  }
}

function writeWatchlist(map: WatchlistMap) {
  try {
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(WATCHLIST_STORAGE_KEY)
    } else {
      localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(map))
    }
  } catch {
    // プライベートブラウズ等で保存できない場合は黙って無視する
  }
  notifyWatchlist()
}

export function upsertWatchlistEntry(horseName: string, memo: string) {
  const name = horseName.trim()
  const key = watchlistKey(name)
  if (!key) return
  const current = parseWatchlist(readWatchlistRaw())
  current[key] = {
    key,
    name,
    memo: clampWatchlistMemo(memo),
    updatedAt: new Date().toISOString(),
  }
  writeWatchlist(current)
}

export function removeWatchlistEntry(horseNameOrKey: string) {
  const key = watchlistKey(horseNameOrKey)
  if (!key) return
  const current = parseWatchlist(readWatchlistRaw())
  if (!Object.prototype.hasOwnProperty.call(current, key)) return
  delete current[key]
  writeWatchlist(current)
}

export function toggleWatchlistEntry(horseName: string): boolean {
  const name = horseName.trim()
  const key = watchlistKey(name)
  if (!key) return false
  const current = parseWatchlist(readWatchlistRaw())
  if (Object.prototype.hasOwnProperty.call(current, key)) {
    delete current[key]
    writeWatchlist(current)
    return false
  }
  current[key] = {
    key,
    name,
    memo: "",
    updatedAt: new Date().toISOString(),
  }
  writeWatchlist(current)
  return true
}

export function useWatchlist() {
  const raw = useSyncExternalStore(subscribeWatchlist, readWatchlistRaw, () => "")
  const map = useMemo(() => parseWatchlist(raw), [raw])
  const list = useMemo(
    () =>
      Object.values(map).sort(
        (a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name, "ja")
      ),
    [map]
  )
  return {
    map,
    list,
    count: list.length,
    get: (horseName: string): WatchlistEntry | undefined => map[watchlistKey(horseName)],
  }
}

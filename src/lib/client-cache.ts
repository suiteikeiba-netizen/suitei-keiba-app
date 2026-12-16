type CacheEntry = { at: number; data: unknown }

const memory = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<unknown>>()

// 【変更厳禁】当日の速報馬体重・最新オッズ・確定払い戻しのリアルタイム反映を維持するため、120秒を超えるキャッシュ延長は禁止。
const LIVE_TTL_MS = 120 * 1000
if (LIVE_TTL_MS > 120 * 1000) {
  throw new Error("出走表の画面側キャッシュは120秒を超えられません。当日の馬体重・オッズ・払い戻しが古いままになります。")
}
const CARD_LIVE_CACHE_VERSION = "3"
const STATIC_TTL_MS = 15 * 60 * 1000
const FAST_FETCH_TIMEOUT_MS = 15_000
const DEFAULT_FETCH_TIMEOUT_MS = 25_000
const SESSION_CACHE_PREFIX = "suitei_cc_v1:"
const SESSION_FALLBACK_MAX_AGE_MS = 30 * 60 * 1000
const SESSION_CACHE_MAX_CHARS = 350_000

function isSessionPersistable(url: string): boolean {
  return (
    url.startsWith("/api/card?part=board") ||
    url.startsWith("/api/card?part=spotlight") ||
    url.startsWith("/api/card?part=roi")
  )
}

function readSessionCache(requestUrl: string): CacheEntry | undefined {
  if (typeof window === "undefined" || !isSessionPersistable(requestUrl)) return undefined
  try {
    const raw = window.sessionStorage.getItem(`${SESSION_CACHE_PREFIX}${requestUrl}`)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<CacheEntry>
    if (typeof parsed.at !== "number" || parsed.data === undefined) return undefined
    if (Date.now() - parsed.at > SESSION_FALLBACK_MAX_AGE_MS) return undefined
    return { at: parsed.at, data: parsed.data }
  } catch {
    return undefined
  }
}

function writeSessionCache(requestUrl: string, entry: CacheEntry): void {
  if (typeof window === "undefined" || !isSessionPersistable(requestUrl)) return
  try {
    const serialized = JSON.stringify(entry)
    if (serialized.length > SESSION_CACHE_MAX_CHARS) return
    window.sessionStorage.setItem(`${SESSION_CACHE_PREFIX}${requestUrl}`, serialized)
  } catch {
    // ストレージ上限やプライベートブラウズ時は無視
  }
}

function defaultTtlFor(url: string): number {
  if (url.startsWith("/api/card") || url.startsWith("/api/ai-predictions")) {
    return LIVE_TTL_MS
  }
  return STATIC_TTL_MS
}

function defaultTimeoutFor(url: string): number {
  if (url.includes("fast=1") || url.startsWith("/api/card?part=board")) {
    return FAST_FETCH_TIMEOUT_MS
  }
  return DEFAULT_FETCH_TIMEOUT_MS
}

/**
 * 同じURLの取得結果を一時保存して再利用する。
 * 当日更新される出走表・オッズ・AI予測は120秒で自動更新し、過去集計は15分間再利用する。
 * すべての取得に厳格なタイムアウト（6秒〜8秒）を設け、無限読み込みフリーズを防止する。
 */
function liveCardUrl(url: string): string {
  if (!url.startsWith("/api/card") || /[?&]lv=/.test(url)) return url
  return `${url}${url.includes("?") ? "&" : "?"}lv=${CARD_LIVE_CACHE_VERSION}`
}

/** 期限切れでも直前の応答を返す。画面はこれを先に描き、cachedJson の更新で差し替える。 */
export function peekCachedJson<T>(url: string): T | undefined {
  const requestUrl = liveCardUrl(url)
  const stored = memory.get(requestUrl) ?? readSessionCache(requestUrl)
  if (stored && !memory.has(requestUrl)) {
    memory.set(requestUrl, stored)
  }
  return stored ? (stored.data as T) : undefined
}

export function cachedJson<T>(
  url: string,
  priority?: "high" | "low" | "auto",
  ttlMs?: number,
  timeoutMs?: number,
  shouldCache?: (data: T) => boolean
): Promise<T> {
  const requestUrl = liveCardUrl(url)
  const ttl = ttlMs ?? defaultTtlFor(url)
  const stored = memory.get(requestUrl)
  if (stored !== undefined && Date.now() - stored.at < ttl) {
    return Promise.resolve(stored.data as T)
  }
  const pending = inflight.get(requestUrl)
  if (pending) return pending as Promise<T>

  const limitMs = timeoutMs ?? defaultTimeoutFor(url)
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null
  const timer =
    controller && typeof globalThis.setTimeout === "function"
      ? globalThis.setTimeout(() => controller.abort(), limitMs)
      : null

  const task = fetch(requestUrl, {
    headers: { Accept: "application/json" },
    priority,
    signal: controller?.signal,
  })
    .then(async (response) => {
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null
        const detail = body && typeof body.error === "string" ? body.error : `リクエストに失敗しました (${response.status})`
        throw new Error(detail)
      }
      return (await response.json()) as T
    })
    .then((data) => {
      if (!shouldCache || shouldCache(data)) {
        const entry = { at: Date.now(), data }
        memory.set(requestUrl, entry)
        writeSessionCache(requestUrl, entry)
      }
      return data
    })
    .catch((error) => {
      const fallback = memory.get(requestUrl) ?? readSessionCache(requestUrl)
      if (fallback !== undefined) {
        return fallback.data as T
      }
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error("読み込みがタイムアウトしました。時間をおいて再度お試しください。")
      }
      throw error
    })
    .finally(() => {
      if (timer !== null) globalThis.clearTimeout(timer)
      inflight.delete(requestUrl)
    })
  inflight.set(requestUrl, task)
  return task
}

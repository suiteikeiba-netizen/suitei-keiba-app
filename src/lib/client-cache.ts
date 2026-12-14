type CacheEntry = { at: number; data: unknown }

const memory = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<unknown>>()

// 【変更厳禁】当日の速報馬体重・最新オッズ・確定払い戻しのリアルタイム反映を維持するため、120秒を超えるキャッシュ延長は禁止。
const LIVE_TTL_MS = 60 * 1000
if (LIVE_TTL_MS > 120 * 1000) {
  throw new Error("出走表の画面側キャッシュは120秒を超えられません。当日の馬体重・オッズ・払い戻しが古いままになります。")
}
const CARD_LIVE_CACHE_VERSION = "3"
const STATIC_TTL_MS = 15 * 60 * 1000
const FAST_FETCH_TIMEOUT_MS = 12_000
const DEFAULT_FETCH_TIMEOUT_MS = 25_000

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
 * 当日更新される出走表・オッズ・AI予測は60秒で自動更新し、過去集計は15分間再利用する。
 * すべての取得に厳格なタイムアウト（6秒〜8秒）を設け、無限読み込みフリーズを防止する。
 */
function liveCardUrl(url: string): string {
  if (!url.startsWith("/api/card") || /[?&]lv=/.test(url)) return url
  return `${url}${url.includes("?") ? "&" : "?"}lv=${CARD_LIVE_CACHE_VERSION}`
}

/** 期限切れでも直前の応答を返す。画面はこれを先に描き、cachedJson の更新で差し替える。 */
export function peekCachedJson<T>(url: string): T | undefined {
  const stored = memory.get(liveCardUrl(url))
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
    cache: url.startsWith("/api/card") ? "no-store" : undefined,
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
        memory.set(requestUrl, { at: Date.now(), data })
      }
      return data
    })
    .catch((error) => {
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

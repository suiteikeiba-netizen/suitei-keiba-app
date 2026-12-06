type CacheEntry = { at: number; data: unknown }

const memory = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<unknown>>()

const LIVE_TTL_MS = 60 * 1000
const STATIC_TTL_MS = 15 * 60 * 1000

function defaultTtlFor(url: string): number {
  if (url.startsWith("/api/card") || url.startsWith("/api/ai-predictions")) {
    return LIVE_TTL_MS
  }
  return STATIC_TTL_MS
}

/**
 * 同じURLの取得結果を一時保存して再利用する。
 * 当日更新される出走表・オッズ・AI予測は60秒で自動更新し、過去集計は15分間再利用する。
 */
export function cachedJson<T>(url: string, priority?: "high" | "low" | "auto", ttlMs?: number): Promise<T> {
  const ttl = ttlMs ?? defaultTtlFor(url)
  const stored = memory.get(url)
  if (stored !== undefined && Date.now() - stored.at < ttl) {
    return Promise.resolve(stored.data as T)
  }
  const pending = inflight.get(url)
  if (pending) return pending as Promise<T>
  const task = fetch(url, { headers: { Accept: "application/json" }, priority })
    .then(async (response) => {
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null
        const detail = body && typeof body.error === "string" ? body.error : `リクエストに失敗しました (${response.status})`
        throw new Error(detail)
      }
      return (await response.json()) as T
    })
    .then((data) => {
      memory.set(url, { at: Date.now(), data })
      inflight.delete(url)
      return data
    })
    .catch((error) => {
      inflight.delete(url)
      throw error
    })
  inflight.set(url, task)
  return task
}

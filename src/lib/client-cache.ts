const memory = new Map<string, unknown>()
const inflight = new Map<string, Promise<unknown>>()

/** 同じURLの検索結果・名簿・開催データを、その画面を開いているあいだ保持する。 */
export function cachedJson<T>(url: string, priority?: "high" | "low" | "auto"): Promise<T> {
  const stored = memory.get(url)
  if (stored !== undefined) return Promise.resolve(stored as T)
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
      memory.set(url, data)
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

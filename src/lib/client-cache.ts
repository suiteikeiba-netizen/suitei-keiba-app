const memory = new Map<string, unknown>()
const inflight = new Map<string, Promise<unknown>>()

/** 同じURLの検索結果・名簿・開催データを、その画面を開いているあいだ保持する。 */
export function cachedJson<T>(url: string): Promise<T> {
  const stored = memory.get(url)
  if (stored !== undefined) return Promise.resolve(stored as T)
  const pending = inflight.get(url)
  if (pending) return pending as Promise<T>
  const task = fetch(url, { headers: { Accept: "application/json" } })
    .then(async (response) => {
      if (!response.ok) throw new Error(`リクエストに失敗しました (${response.status})`)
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

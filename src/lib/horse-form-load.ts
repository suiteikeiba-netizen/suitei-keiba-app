import { createServerSupabase as createSupabase } from "@/lib/supabase-server"
import {
  applyHorseForm,
  dedupeStarts,
  formKey,
  normalizeHorseName,
  priorFromRow,
  type FormTarget,
  type PriorStart,
} from "@/lib/horse-form"
import { addIsoDays } from "@/lib/window"
import type { UpcomingRace } from "@/lib/upcoming"

const CACHE_MS = 15 * 60 * 1000
const LOOKBACK_DAYS = 380
const COLUMNS = [
  "date",
  "horse",
  "jockey",
  "finish",
  "distance",
  "venue",
  "surface",
  "running_style",
  "finish_time_sec",
  "speed_index",
  "track_condition",
  "interval",
  "pci",
].join(",")

const cache = new Map<string, { at: number; starts: PriorStart[]; known: boolean }>()
const pendingGroups = new Map<string, Promise<void>>()

async function mapPool<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length)
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await task(items[index] as T)
    }
  }
  const workers = Math.min(limit, items.length)
  if (workers <= 0) return results
  await Promise.all(Array.from({ length: workers }, () => worker()))
  return results
}

/** 対象馬の直近過去走をインデックス (horse, date) 直撃の並列クエリで高速取得する。41,512走の全件スキャンや多重クエリを排除。 */
async function fetchDirectPriors(date: string, names: string[]): Promise<Record<string, unknown>[]> {
  if (names.length === 0) return []
  const supabase = createSupabase()
  const from = addIsoDays(date, -LOOKBACK_DAYS)
  const CHUNK_SIZE = 50
  const chunks: string[][] = []
  for (let i = 0; i < names.length; i += CHUNK_SIZE) {
    chunks.push(names.slice(i, i + CHUNK_SIZE))
  }
  const pages = await mapPool(chunks, 6, async (chunk) => {
    const { data, error } = await supabase
      .from("race_entries")
      .select(COLUMNS)
      .in("horse", chunk)
      .gte("date", from)
      .lt("date", date)
      .gt("finish", 0)
      .limit(1000)
    return !error && data ? (data as unknown as Record<string, unknown>[]) : []
  })
  return pages.flat()
}

function targetsOf(races: UpcomingRace[]) {
  const targets: FormTarget[] = []
  const seen = new Set<string>()
  for (const race of races) {
    for (const horse of race.horses) {
      if (!race.meetingDate || !horse.name || horse.name === "不明") continue
      const key = formKey(race.meetingDate, horse.name)
      if (seen.has(key)) continue
      seen.add(key)
      targets.push({ date: race.meetingDate, name: horse.name, jockey: horse.jockey })
    }
  }
  return targets
}

/** 出馬表の初期値（テン乗り・休み明け・前走なし）を、成績テーブルの直近走で上書きする。 */
export async function attachHorseForm(races: UpcomingRace[]) {
  if (races.length === 0) return races
  const now = Date.now()
  const targets = targetsOf(races)
  const missing = targets.filter((target) => {
    const hit = cache.get(formKey(target.date, target.name))
    return !hit || now - hit.at >= CACHE_MS
  })

  if (missing.length > 0) {
    const groups = new Map<string, string[]>()
    for (const t of missing) {
      const list = groups.get(t.date) ?? []
      if (!list.includes(t.name)) list.push(t.name)
      groups.set(t.date, list)
    }

    try {
      await Promise.all(
        [...groups.entries()].map(async ([date, names]) => {
          const groupKey = `${date}|${[...names].sort().join(",")}`
          const inflight = pendingGroups.get(groupKey)
          if (inflight) {
            await inflight
            return
          }
          const task = (async () => {
            const rows = await fetchDirectPriors(date, names)
            const priorsByHorse = new Map<string, PriorStart[]>()
            for (const row of rows) {
              const start = priorFromRow(row)
              if (!start) continue
              const norm = normalizeHorseName(start.horse)
              const list = priorsByHorse.get(norm) ?? []
              list.push(start)
              priorsByHorse.set(norm, list)
            }

            const stamped = Date.now()
            for (const name of names) {
              const key = formKey(date, name)
              const starts = dedupeStarts(priorsByHorse.get(normalizeHorseName(name)) ?? [])
              cache.set(key, { at: stamped, starts, known: starts.length > 0 })
            }
          })().finally(() => {
            pendingGroups.delete(groupKey)
          })
          pendingGroups.set(groupKey, task)
          await task
        })
      )
    } catch {
      // 過去走が取れないときも出馬表自体は出す。継続・間隔は保存値のまま。
    }
  }

  const priors = new Map<string, PriorStart[]>()
  const complete = new Set<string>()
  for (const target of targets) {
    const hit = cache.get(formKey(target.date, target.name))
    if (!hit || now - hit.at >= CACHE_MS) continue
    const key = formKey(target.date, target.name)
    priors.set(key, hit.starts)
    if (hit.known) complete.add(key)
  }
  return applyHorseForm(races, priors, complete)
}

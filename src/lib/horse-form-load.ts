import { unstable_cache } from "next/cache"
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

const FORM_REVALIDATE_SECONDS = 6 * 60 * 60
const cache = new Map<string, { at: number; starts: PriorStart[]; known: boolean; priorJockeys?: string[] }>()
const dateFormInflight = new Map<string, Promise<void>>()

type FormBundle = Record<string, { starts: PriorStart[]; known: boolean; priorJockeys: string[] | null }>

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
async function fetchDirectPriors(date: string, names: string[], throwOnError = false): Promise<Record<string, unknown>[]> {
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
    if (error || !data) {
      if (throwOnError) throw new Error(error?.message || "prior form failed")
      return [] as Record<string, unknown>[]
    }
    return data as unknown as Record<string, unknown>[]
  })
  return pages.flat()
}

async function fetchJockeyHistoryPage(date: string, from: string, chunk: string[], page: number, throwOnError = false) {
  const start = page * 1000
  const supabase = createSupabase()
  const { data, error } = await supabase
    .from("race_entries")
    .select("date,horse,jockey")
    .in("horse", chunk)
    .gte("date", from)
    .lt("date", date)
    .gt("finish", 0)
    .order("date", { ascending: false })
    .range(start, start + 999)
  if (error || !data) {
    if (throwOnError) throw new Error(error?.message || "jockey history failed")
    return [] as Record<string, unknown>[]
  }
  return data as Record<string, unknown>[]
}

/** 直近5年の騎乗歴。新しい順。フォーム用の直近8走とは別に、リターンと完全初騎乗を分ける。 */
async function fetchPriorJockeyNames(date: string, names: string[], throwOnError = false): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>()
  if (names.length === 0) return found
  const from = addIsoDays(date, -1825)
  const chunks: string[][] = []
  for (let i = 0; i < names.length; i += 40) chunks.push(names.slice(i, i + 40))
  await mapPool(chunks, 6, async (chunk) => {
    const pages: Record<string, unknown>[][] = []
    const first = await fetchJockeyHistoryPage(date, from, chunk, 0, throwOnError)
    pages.push(first)
    if (first.length >= 1000) {
      for (let page = 1; page < 8; ) {
        const count = Math.min(4, 8 - page)
        const wave = await Promise.all(
          Array.from({ length: count }, (_, index) => fetchJockeyHistoryPage(date, from, chunk, page + index, throwOnError))
        )
        let done = false
        for (const rows of wave) {
          pages.push(rows)
          if (rows.length < 1000) {
            done = true
            break
          }
        }
        if (done) break
        page += count
      }
    }
    for (const data of pages) {
      for (const row of data) {
        const horse = String(row.horse ?? "").trim()
        const jockey = String(row.jockey ?? "").trim()
        if (!horse || !jockey) continue
        const norm = normalizeHorseName(horse)
        const list = found.get(norm) ?? []
        list.push(jockey)
        found.set(norm, list)
      }
    }
  })
  return found
}

const readFormBundle = unstable_cache(
  async (date: string, namesKey: string): Promise<FormBundle> => {
    const names = namesKey.split("\n").filter(Boolean)
    const rows = await fetchDirectPriors(date, names, true)
    const priorsByHorse = new Map<string, PriorStart[]>()
    for (const row of rows) {
      const start = priorFromRow(row)
      if (!start) continue
      const norm = normalizeHorseName(start.horse)
      const list = priorsByHorse.get(norm) ?? []
      list.push(start)
      priorsByHorse.set(norm, list)
    }
    const history = await fetchPriorJockeyNames(date, names, true)
    const bundle: FormBundle = {}
    for (const name of names) {
      const norm = normalizeHorseName(name)
      const starts = dedupeStarts(priorsByHorse.get(norm) ?? [])
      const formJockeys = jockeysFromStarts(starts)
      const priorJockeys = history ? (history.get(norm) ?? formJockeys) : formJockeys.length > 0 ? formJockeys : null
      bundle[norm] = { starts, known: starts.length > 0, priorJockeys }
    }
    return bundle
  },
  ["horse-form-bundle-v1"],
  { revalidate: FORM_REVALIDATE_SECONDS }
)

function rememberFormBundle(date: string, names: string[], bundle: FormBundle) {
  const stamped = Date.now()
  for (const name of names) {
    const norm = normalizeHorseName(name)
    const row = bundle[norm]
    cache.set(formKey(date, name), {
      at: stamped,
      starts: row?.starts ?? [],
      known: row?.known ?? false,
      priorJockeys: row && row.priorJockeys !== null ? row.priorJockeys : undefined,
    })
  }
}

/** 同じ開催日の馬は1本の取得にまとめ、同時リクエストはそれを待つ。 */
async function ensureDateForm(date: string, names: string[]): Promise<void> {
  const now = Date.now()
  const missing = names.filter((name) => {
    const hit = cache.get(formKey(date, name))
    return !hit || now - hit.at >= CACHE_MS
  })
  if (missing.length === 0) return
  const inflight = dateFormInflight.get(date)
  if (inflight) {
    await inflight
    return ensureDateForm(date, names)
  }
  const namesKey = [...missing].sort().join("\n")
  const task = (async () => {
    const bundle = await readFormBundle(date, namesKey)
    rememberFormBundle(date, missing, bundle)
  })().finally(() => {
    if (dateFormInflight.get(date) === task) dateFormInflight.delete(date)
  })
  dateFormInflight.set(date, task)
  await task
}

function formFromCache(races: UpcomingRace[], now: number) {
  const targets = targetsOf(races)
  const priors = new Map<string, PriorStart[]>()
  const complete = new Set<string>()
  for (const target of targets) {
    const hit = cache.get(formKey(target.date, target.name))
    if (!hit || now - hit.at >= CACHE_MS) continue
    const key = formKey(target.date, target.name)
    priors.set(key, hit.starts)
    if (hit.known) complete.add(key)
  }
  return applyHorseForm(races, priors, complete).map((race) => ({
    ...race,
    horses: race.horses.map((horse) => {
      const hit = cache.get(formKey(race.meetingDate, horse.name))
      if (!hit || now - hit.at >= CACHE_MS || hit.priorJockeys === undefined) return horse
      return { ...horse, priorJockeys: hit.priorJockeys }
    }),
  }))
}

/** ロック済みレース用。メモリにある過去走だけ使い、無い馬のためにDBへは行かない。 */
export function attachCachedHorseForm(races: UpcomingRace[]) {
  return formFromCache(races, Date.now())
}

function jockeysFromStarts(starts: PriorStart[]) {
  return [...starts]
    .sort((a, b) => b.date.localeCompare(a.date) || b.finish - a.finish)
    .map((start) => start.jockey)
    .filter(Boolean)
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
    for (const target of missing) {
      const list = groups.get(target.date) ?? []
      if (!list.includes(target.name)) list.push(target.name)
      groups.set(target.date, list)
    }
    try {
      await Promise.all([...groups.entries()].map(([date, names]) => ensureDateForm(date, names)))
    } catch {
      // 過去走が取れないときも出馬表自体は出す。継続・間隔は保存値のまま。
    }
  }

  return formFromCache(races, now)
}

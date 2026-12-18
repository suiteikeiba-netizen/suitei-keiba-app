import { unstable_cache } from "next/cache"
import { createServerSupabase as createSupabase } from "@/lib/supabase-server"
import {
  applyHorseForm,
  dedupeStarts,
  formKey,
  normalizeHorseName,
  priorFromRow,
  recentStartViews,
  type FormTarget,
  type PriorStart,
} from "@/lib/horse-form"
import { addIsoDays } from "@/lib/window"
import type { HorseCareerHistory, UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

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
  "track_condition",
  "interval",
  "pci",
].join(",")

const FORM_REVALIDATE_SECONDS = 6 * 60 * 60
const cache = new Map<
  string,
  { at: number; starts: PriorStart[]; known: boolean; priorJockeys?: string[]; careerHistory?: HorseCareerHistory }
>()
const dateFormInflight = new Map<string, Promise<void>>()

type FormBundle = Record<
  string,
  { starts: PriorStart[]; known: boolean; priorJockeys: string[] | null; careerHistory: HorseCareerHistory | null }
>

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
    .select("date,horse,jockey,venue,distance,surface,direction")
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

/** 直近5年のキャリア履歴（騎乗歴・開催場・回り・平地距離・前走条件）。追加クエリなしで一括構築する。 */
async function fetchPriorCareerHistory(
  date: string,
  names: string[],
  throwOnError = false
): Promise<{ jockeys: Map<string, string[]>; careers: Map<string, HorseCareerHistory> }> {
  const foundJockeys = new Map<string, string[]>()
  const accum = new Map<
    string,
    {
      venues: Set<string>
      directions: Set<string>
      flatDistances: Set<number>
      jockeys: string[]
      prev: HorseCareerHistory["prev"]
      prevDate: string
    }
  >()
  if (names.length === 0) return { jockeys: foundJockeys, careers: new Map() }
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
        if (!horse) continue
        const norm = normalizeHorseName(horse)
        const jockey = String(row.jockey ?? "").trim()
        const venue = String(row.venue ?? "").trim()
        const surface = String(row.surface ?? "").trim()
        const direction = String(row.direction ?? "").trim()
        const distance = Number(row.distance ?? 0)
        const rowDate = String(row.date ?? "").slice(0, 10)

        if (jockey) {
          const jList = foundJockeys.get(norm) ?? []
          jList.push(jockey)
          foundJockeys.set(norm, jList)
        }

        let item = accum.get(norm)
        if (!item) {
          item = {
            venues: new Set<string>(),
            directions: new Set<string>(),
            flatDistances: new Set<number>(),
            jockeys: [],
            prev: null,
            prevDate: "",
          }
          accum.set(norm, item)
        }
        if (venue) item.venues.add(venue)
        if (jockey) item.jockeys.push(jockey)
        if (surface !== "障害") {
          if (direction === "右" || direction === "左") item.directions.add(direction)
          if (Number.isFinite(distance) && distance > 0) item.flatDistances.add(distance)
        }
        if (rowDate && (!item.prev || rowDate > item.prevDate)) {
          item.prevDate = rowDate
          item.prev = {
            venue,
            surface,
            distance: Number.isFinite(distance) ? distance : 0,
            jockey,
          }
        }
      }
    }
  })
  const careers = new Map<string, HorseCareerHistory>()
  for (const [norm, item] of accum.entries()) {
    careers.set(norm, {
      venues: [...item.venues],
      directions: [...item.directions],
      flatDistances: [...item.flatDistances],
      jockeys: item.jockeys,
      prev: item.prev,
    })
  }
  return { jockeys: foundJockeys, careers }
}

const readFormBundle = unstable_cache(
  async (date: string, namesKey: string): Promise<FormBundle> => {
    const names = namesKey.split("\n").filter(Boolean)
    const [rows, { jockeys: history, careers }] = await Promise.all([
      fetchDirectPriors(date, names, true),
      fetchPriorCareerHistory(date, names, true),
    ])
    const priorsByHorse = new Map<string, PriorStart[]>()
    for (const row of rows) {
      const start = priorFromRow(row)
      if (!start) continue
      const norm = normalizeHorseName(start.horse)
      const list = priorsByHorse.get(norm) ?? []
      list.push(start)
      priorsByHorse.set(norm, list)
    }
    const bundle: FormBundle = {}
    for (const name of names) {
      const norm = normalizeHorseName(name)
      const starts = dedupeStarts(priorsByHorse.get(norm) ?? [])
      const formJockeys = jockeysFromStarts(starts)
      const priorJockeys = history ? (history.get(norm) ?? formJockeys) : formJockeys.length > 0 ? formJockeys : null
      const careerHistory = careers.get(norm) ?? null
      bundle[norm] = { starts, known: starts.length > 0, priorJockeys, careerHistory }
    }
    return bundle
  },
  ["horse-form-bundle-v3-csi15"],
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
      careerHistory: row && row.careerHistory !== null ? row.careerHistory : undefined,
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
      if (!hit || now - hit.at >= CACHE_MS) return horse
      const base = withRecentStarts(horse, hit.starts)
      if (hit.priorJockeys === undefined && hit.careerHistory === undefined) return base
      return {
        ...base,
        ...(hit.priorJockeys !== undefined ? { priorJockeys: hit.priorJockeys } : {}),
        ...(hit.careerHistory !== undefined ? { careerHistory: hit.careerHistory } : {}),
      }
    }),
  }))
}

function withRecentStarts(horse: UpcomingHorse, starts: PriorStart[]): UpcomingHorse {
  if (starts.length === 0) return horse
  const recentStarts = recentStartViews(starts)
  if (recentStarts.length === 0) return horse
  return { ...horse, recentStarts }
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

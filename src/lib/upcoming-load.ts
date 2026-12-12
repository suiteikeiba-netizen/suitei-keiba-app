import { attachHorseForm } from "@/lib/horse-form-load"
import { attachNextWatch } from "@/lib/next-watch-load"
import { createServerSupabase as createSupabase } from "@/lib/supabase-server"
import { isGradedRace } from "@/lib/stakes"
import {
  isPreDrawRace,
  raceMeta,
  racesFromRows,
  type UpcomingRace,
} from "@/lib/upcoming"
import { addIsoDays, todayInTokyo } from "@/lib/window"

const UPCOMING_BASE = [
  "id",
  "race_id",
  "race_label",
  "venue",
  "race_no",
  "surface",
  "distance",
  "direction",
  "track_condition",
  "gate",
  "horse_number",
  "horse",
  "sex",
  "age",
  "impost",
  "jockey",
  "trainer",
  "sire",
  "prev_finish",
  "running_style",
  "interval",
  "ride_streak",
  "prev_speed_index",
  "distance_change",
  "popularity",
  "win_odds",
  "best_course_time_sec",
  "best_course_going",
  "prev_margin_sec",
  "prev_margin_label",
] as const

/** 実テーブルに存在するオプショナル列のみ（未存在列への無駄なリトライ往復を防ぐ） */
const UPCOMING_OPTIONAL = [
  "body_weight",
  "body_weight_diff",
  "cushion_value",
  "is_scratched",
  "moisture_content",
  "payouts",
] as const

const PAGE_SIZE = 1000
const MAX_PAGES = 8
const PAGE_WAVE = 4
const LIVE_CARD_FROM = "2026-12-01"
const LOOKAHEAD_DAYS = 14
const SERVER_CACHE_MS = 60 * 1000

let resolvedUpcomingColumns: string[] | null = null

const raceServerCache = new Map<string, { at: number; race: UpcomingRace | null }>()
const raceServerPending = new Map<string, Promise<UpcomingRace | null>>()
const venueRacesCache = new Map<string, { at: number; races: UpcomingRace[] }>()
const venueRacesPending = new Map<string, Promise<UpcomingRace[]>>()

type WeekRawCache = {
  at: number
  racesById: Map<string, UpcomingRace>
  summaries: UpcomingRace[]
  rawRaces: UpcomingRace[]
  source: "database" | "sample"
}
let weekRawCache: WeekRawCache | null = null
let weekRawPending: Promise<WeekRawCache> | null = null

type MeetingWindow = { meetingDate: string; weekEnd: string }
let windowCache: { at: number; window: MeetingWindow } | null = null
let windowPending: Promise<MeetingWindow | null> | null = null

let fullRacesServerCache: { at: number; races: UpcomingRace[]; source: "database" | "sample" } | null = null
let fullRacesServerPending: Promise<{ races: UpcomingRace[]; source: "database" | "sample" }> | null = null

function meetingDateOf(raceId: string) {
  return /^(\d{4}-\d{2}-\d{2})\|/.exec(raceId)?.[1] ?? ""
}

function missingColumn(message: string) {
  return (
    /Could not find the '([^']+)' column/.exec(message)?.[1] ??
    /column [\w.]+\.([a-z0-9_]+) does not exist/i.exec(message)?.[1] ??
    ""
  )
}

const RACE_ID = /^(\d{4}-\d{2}-\d{2})\|[^|]+\|\d{1,2}$/

/**
 * レース一覧・タブ表示用の超軽量サマリーを生成する。
 * ダミーの空馬配列は入れず horseCount のみを持たせることで転送量を大幅に削減する。
 */
function summariesFromFullRaces(fullRaces: UpcomingRace[]): UpcomingRace[] {
  return fullRaces.map((race) => ({
    ...race,
    payouts: null,
    results: null,
    horseCount: race.horses.length,
    preDraw: isPreDrawRace(race),
    horses: [],
  }))
}

async function queryUpcomingRows(
  buildQuery: (columns: string) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>
): Promise<Record<string, unknown>[] | null> {
  let columns = resolvedUpcomingColumns ? [...resolvedUpcomingColumns] : [...UPCOMING_BASE, ...UPCOMING_OPTIONAL]
  for (let attempt = 0; attempt < UPCOMING_OPTIONAL.length + 1; attempt += 1) {
    const result = await buildQuery(columns.join(","))
    if (!result.error) {
      resolvedUpcomingColumns = columns
      return (result.data ?? []) as Record<string, unknown>[]
    }
    const missing = missingColumn(result.error.message)
    if (!missing || !columns.includes(missing)) return null
    columns = columns.filter((col) => col !== missing)
  }
  return null
}

/** 先頭ページのあと、続きのページをまとめて取る。短いページ以降は結果に含めない。 */
async function readPages<T>(fetchPage: (page: number) => Promise<T[] | null>): Promise<T[] | null> {
  const first = await fetchPage(0)
  if (!first) return null
  if (first.length < PAGE_SIZE) return first
  const rows = [...first]
  for (let page = 1; page < MAX_PAGES; ) {
    const count = Math.min(PAGE_WAVE, MAX_PAGES - page)
    const chunks = await Promise.all(Array.from({ length: count }, (_, index) => fetchPage(page + index)))
    let done = false
    for (const chunk of chunks) {
      if (!chunk) return null
      rows.push(...chunk)
      if (chunk.length < PAGE_SIZE) {
        done = true
        break
      }
    }
    if (done) break
    page += count
  }
  return rows
}

/** 直近の開催週の開始日。出走表の全件取得と初期レース特定で1回だけ共有する。 */
async function resolveMeetingWindow(): Promise<MeetingWindow | null> {
  const now = Date.now()
  if (windowCache && now - windowCache.at < SERVER_CACHE_MS) return windowCache.window
  if (windowPending) return windowPending

  windowPending = (async () => {
    const supabase = createSupabase()
    const today = todayInTokyo()
    const fromDate = today < LIVE_CARD_FROM ? LIVE_CARD_FROM : today
    const nearest = await supabase
      .from("upcoming_races")
      .select("race_id")
      .gte("race_id", fromDate)
      .lt("race_id", addIsoDays(fromDate, LOOKAHEAD_DAYS))
      .order("race_id", { ascending: true })
      .limit(1)
      .maybeSingle()
    if (nearest.error || !nearest.data?.race_id) return null
    const meetingDate = meetingDateOf(String(nearest.data.race_id))
    if (!meetingDate) return null
    const window = { meetingDate, weekEnd: addIsoDays(meetingDate, 7) }
    windowCache = { at: Date.now(), window }
    return window
  })().finally(() => {
    windowPending = null
  })

  return windowPending
}

function featuredIdFromLabels(rows: { race_id?: unknown; race_label?: unknown }[]) {
  let first = ""
  let graded = ""
  const seen = new Set<string>()
  for (const row of rows) {
    const id = row.race_id == null ? "" : String(row.race_id)
    if (!id || seen.has(id)) continue
    seen.add(id)
    if (!first) first = id
    const label = row.race_label == null ? "" : String(row.race_label)
    if (!graded && isGradedRace(raceMeta(id, label).raceName)) graded = id
  }
  return graded || first
}

/** 開催週の upcoming_races をページ並列で一括取得し、サマリーと各レース取得の両方で共有キャッシュする。 */
async function loadWeekRaw(): Promise<WeekRawCache> {
  const now = Date.now()
  if (weekRawCache && now - weekRawCache.at < SERVER_CACHE_MS) {
    return weekRawCache
  }
  if (weekRawPending) return weekRawPending

  weekRawPending = (async (): Promise<WeekRawCache> => {
    const empty: WeekRawCache = {
      at: Date.now(),
      racesById: new Map(),
      summaries: [],
      rawRaces: [],
      source: "database",
    }
    try {
      const window = await resolveMeetingWindow()
      if (!window) return empty
      const supabase = createSupabase()
      const rows = await readPages((page) => {
        const from = page * PAGE_SIZE
        return queryUpcomingRows((cols) =>
          supabase
            .from("upcoming_races")
            .select(cols)
            .gte("race_id", window.meetingDate)
            .lt("race_id", window.weekEnd)
            .order("race_id", { ascending: true })
            .order("horse_number", { ascending: true })
            .range(from, from + PAGE_SIZE - 1)
        )
      })
      if (!rows) return empty

      const rawRaces = await attachNextWatch(
        racesFromRows(rows).map((race) => ({
          ...race,
          horseCount: race.horses.length,
        }))
      )
      const racesById = new Map<string, UpcomingRace>()
      for (const r of rawRaces) racesById.set(r.id, r)
      const built: WeekRawCache = {
        at: Date.now(),
        racesById,
        summaries: summariesFromFullRaces(rawRaces),
        rawRaces,
        source: "database",
      }
      weekRawCache = built
      return built
    } catch {
      return empty
    }
  })().finally(() => {
    weekRawPending = null
  })

  return weekRawPending
}

/**
 * 初期表示するレース id（指定が無ければ重賞、無ければ先頭）。
 * 開催週の全列取得を待たず、レース名だけを先に読んでスコア計算と重ねる。
 */
export async function loadFeaturedUpcomingRaceId(): Promise<string> {
  if (weekRawCache && Date.now() - weekRawCache.at < SERVER_CACHE_MS && weekRawCache.summaries.length > 0) {
    const graded = weekRawCache.summaries.find((race) => isGradedRace(race.raceName))
    return graded?.id ?? weekRawCache.summaries[0]?.id ?? ""
  }
  try {
    const window = await resolveMeetingWindow()
    if (!window) return ""
    const supabase = createSupabase()
    const rows = await readPages(async (page) => {
      const from = page * PAGE_SIZE
      const { data, error } = await supabase
        .from("upcoming_races")
        .select("race_id, race_label")
        .gte("race_id", window.meetingDate)
        .lt("race_id", window.weekEnd)
        .order("race_id", { ascending: true })
        .order("horse_number", { ascending: true })
        .range(from, from + PAGE_SIZE - 1)
      if (error || !data) return null
      return data as { race_id: string; race_label: string }[]
    })
    if (!rows) return ""
    return featuredIdFromLabels(rows)
  } catch {
    return ""
  }
}

/** 1レース分の生データを取得（過去走補完は呼び出し元でスコア取得と並列実行できるように分離）。 */
export async function loadUpcomingRaceRaw(raceId: string): Promise<UpcomingRace | null> {
  if (!RACE_ID.test(raceId)) return null
  if (weekRawCache && Date.now() - weekRawCache.at < SERVER_CACHE_MS) {
    const cached = weekRawCache.racesById.get(raceId)
    if (cached) return cached
  }
  try {
    const supabase = createSupabase()
    const rows = await queryUpcomingRows((cols) =>
      supabase
        .from("upcoming_races")
        .select(cols)
        .eq("race_id", raceId)
        .order("horse_number", { ascending: true })
        .limit(80)
    )
    if (!rows) return null
    const race = racesFromRows(rows)[0] ?? null
    if (!race) return null
    const [annotated] = await attachNextWatch([{ ...race, horseCount: race.horses.length }])
    return annotated ?? null
  } catch {
    return null
  }
}

/** 指定した開催日・競馬場の全レース生データを取得（過去走補完とスコア取得を並列実行するため）。 */
export async function loadUpcomingVenueRacesRaw(meetingDate: string, venue: string): Promise<UpcomingRace[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meetingDate) || !venue) return []
  try {
    const week = await loadWeekRaw()
    let targets = week.rawRaces.filter((r) => r.meetingDate === meetingDate && r.venue === venue)
    if (targets.length === 0) {
      const supabase = createSupabase()
      const rows = await queryUpcomingRows((cols) =>
        supabase
          .from("upcoming_races")
          .select(cols)
          .like("race_id", `${meetingDate}|${venue}|%`)
          .order("race_id", { ascending: true })
          .order("horse_number", { ascending: true })
          .limit(500)
      )
      targets = rows ? await attachNextWatch(racesFromRows(rows)) : []
    }
    return targets
      .map((race) => ({ ...race, horseCount: race.horses.length }))
      .sort((a, b) => a.raceNo - b.raceNo)
  } catch {
    return []
  }
}

/** 開催週の全レース生データを取得（注目馬10選で過去走補完とスコア取得を並列実行するため）。 */
export async function loadUpcomingWeekRaw(): Promise<{
  summaries: UpcomingRace[]
  rawRaces: UpcomingRace[]
  racesById: Map<string, UpcomingRace>
  source: "database" | "sample"
}> {
  const week = await loadWeekRaw()
  return {
    summaries: week.summaries,
    rawRaces: week.rawRaces,
    racesById: week.racesById,
    source: week.source,
  }
}

/** 1レース分だけ読む。週次キャッシュにあれば upcoming_races へのDB問い合わせを省略し、対象馬の過去走のみを補完する。 */
export async function loadUpcomingRace(raceId: string): Promise<UpcomingRace | null> {
  if (!RACE_ID.test(raceId)) return null
  const now = Date.now()
  const hit = raceServerCache.get(raceId)
  if (hit && now - hit.at < SERVER_CACHE_MS) return hit.race
  const inflight = raceServerPending.get(raceId)
  if (inflight) return inflight

  const task = (async (): Promise<UpcomingRace | null> => {
    try {
      let baseRace: UpcomingRace | null = null
      if (weekRawCache && Date.now() - weekRawCache.at < SERVER_CACHE_MS) {
        baseRace = weekRawCache.racesById.get(raceId) ?? null
      }
      if (!baseRace) {
        const supabase = createSupabase()
        const rows = await queryUpcomingRows((cols) =>
          supabase
            .from("upcoming_races")
            .select(cols)
            .eq("race_id", raceId)
            .order("horse_number", { ascending: true })
            .limit(80)
        )
        if (!rows) return null
        baseRace = racesFromRows(rows)[0] ?? null
      }
      if (!baseRace) return null
      const races = await attachHorseForm([baseRace])
      const race = races[0] ? { ...races[0], horseCount: races[0].horses.length } : null
      raceServerCache.set(raceId, { at: Date.now(), race })
      return race
    } catch {
      return null
    }
  })().finally(() => {
    raceServerPending.delete(raceId)
  })

  raceServerPending.set(raceId, task)
  return task
}

/** 指定した開催日・競馬場の全レース（1R〜12R）を一括で取得し、過去走をまとめて補完・キャッシュする。 */
export async function loadUpcomingVenueRaces(meetingDate: string, venue: string): Promise<UpcomingRace[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meetingDate) || !venue) return []
  const cacheKey = `${meetingDate}|${venue}`
  const now = Date.now()
  const hit = venueRacesCache.get(cacheKey)
  if (hit && now - hit.at < SERVER_CACHE_MS) return hit.races
  const inflight = venueRacesPending.get(cacheKey)
  if (inflight) return inflight

  const task = (async (): Promise<UpcomingRace[]> => {
    try {
      const week = await loadWeekRaw()
      let targets = week.rawRaces.filter((r) => r.meetingDate === meetingDate && r.venue === venue)
      if (targets.length === 0) {
        const supabase = createSupabase()
        const rows = await queryUpcomingRows((cols) =>
          supabase
            .from("upcoming_races")
            .select(cols)
            .like("race_id", `${meetingDate}|${venue}|%`)
            .order("race_id", { ascending: true })
            .order("horse_number", { ascending: true })
            .limit(500)
        )
        targets = rows ? racesFromRows(rows) : []
      }
      if (targets.length === 0) return []
      const enriched = (await attachHorseForm(targets))
        .map((race) => ({ ...race, horseCount: race.horses.length }))
        .sort((a, b) => a.raceNo - b.raceNo)
      const stamped = Date.now()
      for (const r of enriched) {
        raceServerCache.set(r.id, { at: stamped, race: r })
      }
      venueRacesCache.set(cacheKey, { at: stamped, races: enriched })
      return enriched
    } catch {
      return []
    }
  })().finally(() => {
    venueRacesPending.delete(cacheKey)
  })

  venueRacesPending.set(cacheKey, task)
  return task
}

/** 開催週の全レースのタブ・ナビ用軽量メタデータを取得。 */
export async function loadUpcomingRaceSummaries(): Promise<{ races: UpcomingRace[]; source: "database" | "sample" }> {
  const week = await loadWeekRaw()
  return { races: week.summaries, source: week.source }
}

/** 初回アクセス用：全レースの超軽量メタデータと、最初に開く1レース（対象16頭前後）の詳細をまとめて返す。 */
export async function loadUpcomingInitialBundle(targetRaceId?: string | null): Promise<{
  races: UpcomingRace[]
  initialRace: UpcomingRace | null
  source: "database" | "sample"
  error: string | null
}> {
  const week = await loadWeekRaw()
  if (week.summaries.length === 0) {
    return { races: [], initialRace: null, source: week.source, error: null }
  }

  let targetId = ""
  if (targetRaceId && week.racesById.has(targetRaceId)) {
    targetId = targetRaceId
  } else {
    const graded = week.summaries.find((r) => isGradedRace(r.raceName))
    targetId = graded ? graded.id : (week.summaries[0]?.id ?? "")
  }

  const initialRace = targetId ? await loadUpcomingRace(targetId) : null

  return {
    races: week.summaries,
    initialRace,
    source: week.source,
    error: null,
  }
}

/** 開催週の全レース・全頭詳細＋最新過去走を取得（注目馬10選用）。 */
export async function loadUpcomingFullRaces(): Promise<{ races: UpcomingRace[]; source: "database" | "sample" }> {
  const now = Date.now()
  if (fullRacesServerCache && now - fullRacesServerCache.at < SERVER_CACHE_MS) {
    return fullRacesServerCache
  }
  if (fullRacesServerPending) return fullRacesServerPending

  fullRacesServerPending = (async () => {
    try {
      const week = await loadWeekRaw()
      if (week.rawRaces.length === 0) return { races: [], source: week.source }
      const races = await attachHorseForm(week.rawRaces)
      const result = { races, source: week.source }
      fullRacesServerCache = { at: Date.now(), ...result }
      return result
    } catch {
      return { races: [], source: "database" as const }
    }
  })().finally(() => {
    fullRacesServerPending = null
  })

  return fullRacesServerPending
}

/** 後方互換性用 */
export async function loadUpcomingRaces(): Promise<{ races: UpcomingRace[]; source: "database" | "sample" }> {
  return loadUpcomingRaceSummaries()
}

/** キャッシュ済みの開催週生レースから出走騎手名を取得（追加DB通信なし） */
export function getCachedUpcomingJockeys(): { venue: string; jockey: string }[] {
  if (!weekRawCache) return []
  const list: { venue: string; jockey: string }[] = []
  for (const race of weekRawCache.rawRaces) {
    for (const horse of race.horses) {
      if (horse.jockey) list.push({ venue: race.venue, jockey: horse.jockey })
    }
  }
  return list
}

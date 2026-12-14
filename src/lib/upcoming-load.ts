import { attachHorseForm } from "@/lib/horse-form-load"
import { createServerSupabase as createSupabase } from "@/lib/supabase-server"
import { isGradedRace } from "@/lib/stakes"
import {
  confirmedPayoutsOf,
  confirmedResultsOf,
  isPreDrawRace,
  raceMeta,
  racesFromRows,
  type ConfirmedPayout,
  type ConfirmedResult,
  type UpcomingRace,
} from "@/lib/upcoming"
import { canonicalGoing, type Direction, type Surface, type TrackCondition, type Venue } from "@/lib/types"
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

const WEEK_INDEX_COLUMNS = [
  "race_id",
  "race_label",
  "venue",
  "race_no",
  "surface",
  "distance",
  "direction",
  "track_condition",
  "horse_number",
] as const

type WeekIndexCache = {
  at: number
  summaries: UpcomingRace[]
  source: "database" | "sample"
}
let weekIndexCache: WeekIndexCache | null = null
let weekIndexPending: Promise<WeekIndexCache> | null = null

type MeetingWindow = { meetingDate: string; weekEnd: string; isFallbackPast: boolean }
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

/**
 * 直近の開催週ウィンドウ。
 * 1) 当日（JST）以降の未来開催日が存在すれば、従来通り当日または直近未来開催日を優先する。
 * 2) 当日以降がまだ未登録の場合（月〜木曜の枠順確定前等）は、DB上の直近過去開催週（前週末の土・日等）へ自動フォールバックする。
 */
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
    if (!nearest.error && nearest.data?.race_id) {
      const meetingDate = meetingDateOf(String(nearest.data.race_id))
      if (meetingDate) {
        const window: MeetingWindow = {
          meetingDate,
          weekEnd: addIsoDays(meetingDate, 7),
          isFallbackPast: false,
        }
        windowCache = { at: Date.now(), window }
        return window
      }
    }

    // 当日以降の開催日が未登録の場合は、DBに保存されている直近の確定開催日（前週末の土日等）を継続表示する
    const latestPast = await supabase
      .from("upcoming_races")
      .select("race_id")
      .lt("race_id", fromDate)
      .order("race_id", { ascending: false })
      .limit(1)
      .maybeSingle()
    if (latestPast.error || !latestPast.data?.race_id) return null
    const latestDate = meetingDateOf(String(latestPast.data.race_id))
    if (!latestDate) return null
    const window: MeetingWindow = {
      meetingDate: addIsoDays(latestDate, -3),
      weekEnd: addIsoDays(latestDate, 1),
      isFallbackPast: true,
    }
    windowCache = { at: Date.now(), window }
    return window
  })().finally(() => {
    windowPending = null
  })

  return windowPending
}

function featuredIdFromLabels(rows: { race_id?: unknown; race_label?: unknown }[], preferLatestDate = false) {
  const unique: { id: string; label: string; date: string }[] = []
  const seen = new Set<string>()
  let latestDate = ""
  for (const row of rows) {
    const id = row.race_id == null ? "" : String(row.race_id)
    if (!id || seen.has(id)) continue
    seen.add(id)
    const date = meetingDateOf(id)
    if (date > latestDate) latestDate = date
    unique.push({ id, label: row.race_label == null ? "" : String(row.race_label), date })
  }
  const pool = preferLatestDate && latestDate ? unique.filter((item) => item.date === latestDate) : unique
  const graded = pool.find((item) => isGradedRace(raceMeta(item.id, item.label).raceName))
  return graded?.id ?? pool[0]?.id ?? ""
}

/**
 * デフォルト表示レースIDを選択する。
 * 当日以降の開催があれば従来通り重賞優先・先頭レースを返し、
 * 過去開催へのフォールバック時は最新確定開催日（例：日曜）をデフォルト選択する。
 */
export function defaultFeaturedRaceId(summaries: UpcomingRace[], asOf = todayInTokyo()): string {
  if (summaries.length === 0) return ""
  const latestDate = summaries.reduce((max, race) => (race.meetingDate > max ? race.meetingDate : max), "")
  const pool =
    latestDate && latestDate < asOf
      ? summaries.filter((race) => race.meetingDate === latestDate)
      : summaries
  const graded = pool.find((race) => isGradedRace(race.raceName))
  return graded?.id ?? pool[0]?.id ?? ""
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

      const rawRaces = racesFromRows(rows).map((race) => ({
        ...race,
        horseCount: race.horses.length,
      }))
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
    return defaultFeaturedRaceId(weekRawCache.summaries)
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
    return featuredIdFromLabels(rows, window.isFallbackPast)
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
    return { ...race, horseCount: race.horses.length }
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
      targets = rows ? racesFromRows(rows) : []
    }
    return targets
      .map((race) => ({ ...race, horseCount: race.horses.length }))
      .sort((a, b) => a.raceNo - b.raceNo)
  } catch {
    return []
  }
}

function summariesFromIndexRows(rows: Record<string, unknown>[]): UpcomingRace[] {
  const groups = new Map<string, UpcomingRace & { horseCount: number; preDraw: boolean }>()
  for (const row of rows) {
    const id = String(row.race_id ?? "")
    if (!RACE_ID.test(id)) continue
    const number = Number(row.horse_number ?? 0)
    let race = groups.get(id)
    if (!race) {
      const label = String(row.race_label ?? "")
      const meta = raceMeta(id, label)
      race = {
        id,
        label,
        meetingDate: meta.meetingDate,
        postTime: meta.postTime,
        raceName: meta.raceName,
        raceCondition: meta.raceCondition || undefined,
        courseLoop: meta.courseLoop,
        weather: meta.weather,
        gradeCode: meta.gradeCode || undefined,
        venue: String(row.venue ?? "") as Venue,
        raceNo: Number(row.race_no ?? 0),
        surface: String(row.surface ?? "") as Surface,
        distance: Number(row.distance ?? 0),
        direction: String(row.direction ?? "") as Direction,
        trackCondition: canonicalGoing(String(row.track_condition ?? "")),
        goingTurf: null,
        goingDirt: null,
        cushionValue: null,
        moisture: null,
        payouts: null,
        results: null,
        horses: [],
        horseCount: 0,
        preDraw: false,
      }
      groups.set(id, race)
    }
    race.horseCount = (race.horseCount ?? 0) + 1
    if (!Number.isFinite(number) || number <= 0) race.preDraw = true
  }
  return [...groups.values()].sort(
    (a, b) => a.meetingDate.localeCompare(b.meetingDate) || a.venue.localeCompare(b.venue, "ja") || a.raceNo - b.raceNo
  )
}

const BOARD_INDEX_LIMIT = 1000
let boardIndexCache: WeekIndexCache | null = null
let boardIndexPending: Promise<WeekIndexCache> | null = null

/** 上限ちょうどで終わった末尾の開催日は頭数が欠けているので、一覧に混ぜない。 */
function rowsForCompleteDays(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  if (rows.length < BOARD_INDEX_LIMIT) return rows
  const dates: string[] = []
  for (const row of rows) {
    const date = meetingDateOf(String(row.race_id ?? ""))
    if (!date || dates[dates.length - 1] === date) continue
    dates.push(date)
  }
  if (dates.length <= 1) return rows
  const partial = dates[dates.length - 1] ?? ""
  return rows.filter((row) => meetingDateOf(String(row.race_id ?? "")) !== partial)
}

/**
 * 開催一覧の初回表示。保存済みインデックスがあればそれを使い、無ければ今日以降の出走を1クエリだけ読む。
 * 週全体のページ走査と過去走の補完はしない。
 */
export async function loadBoardMeetingIndex(): Promise<{ summaries: UpcomingRace[]; source: "database" | "sample" }> {
  const now = Date.now()
  if (weekRawCache && now - weekRawCache.at < SERVER_CACHE_MS && weekRawCache.summaries.length > 0) {
    return { summaries: weekRawCache.summaries, source: weekRawCache.source }
  }
  if (weekIndexCache && now - weekIndexCache.at < SERVER_CACHE_MS && weekIndexCache.summaries.length > 0) {
    return { summaries: weekIndexCache.summaries, source: weekIndexCache.source }
  }
  if (boardIndexCache && now - boardIndexCache.at < SERVER_CACHE_MS) {
    return { summaries: boardIndexCache.summaries, source: boardIndexCache.source }
  }
  if (boardIndexPending) return boardIndexPending

  boardIndexPending = (async (): Promise<WeekIndexCache> => {
    const empty: WeekIndexCache = { at: Date.now(), summaries: [], source: "database" }
    try {
      const today = todayInTokyo()
      const fromDate = today < LIVE_CARD_FROM ? LIVE_CARD_FROM : today
      const supabase = createSupabase()
      const { data, error } = await supabase
        .from("upcoming_races")
        .select(WEEK_INDEX_COLUMNS.join(","))
        .gte("race_id", fromDate)
        .lt("race_id", addIsoDays(fromDate, LOOKAHEAD_DAYS))
        .order("race_id", { ascending: true })
        .order("horse_number", { ascending: true })
        .limit(BOARD_INDEX_LIMIT)
      if (error || !data) return empty
      let rows = data as unknown as Record<string, unknown>[]
      let usedFullPages = false
      // 当日以降の開催が未登録なら、直近過去開催週（前週末の土・日等）を直接1クエリで特定して自動フォールバックする
      if (rows.length === 0) {
        let fallbackWindow: MeetingWindow | null =
          windowCache && Date.now() - windowCache.at < SERVER_CACHE_MS && windowCache.window.isFallbackPast
            ? windowCache.window
            : null
        if (!fallbackWindow) {
          const latestPast = await supabase
            .from("upcoming_races")
            .select("race_id")
            .lt("race_id", fromDate)
            .order("race_id", { ascending: false })
            .limit(1)
            .maybeSingle()
          const latestDate =
            !latestPast.error && latestPast.data?.race_id ? meetingDateOf(String(latestPast.data.race_id)) : ""
          if (latestDate) {
            fallbackWindow = {
              meetingDate: addIsoDays(latestDate, -3),
              weekEnd: addIsoDays(latestDate, 1),
              isFallbackPast: true,
            }
            windowCache = { at: Date.now(), window: fallbackWindow }
          }
        }
        if (fallbackWindow) {
          const pastRows = await readPages(async (page) => {
            const from = page * PAGE_SIZE
            const pastRes = await supabase
              .from("upcoming_races")
              .select(WEEK_INDEX_COLUMNS.join(","))
              .gte("race_id", fallbackWindow.meetingDate)
              .lt("race_id", fallbackWindow.weekEnd)
              .order("race_id", { ascending: true })
              .order("horse_number", { ascending: true })
              .range(from, from + PAGE_SIZE - 1)
            if (pastRes.error || !pastRes.data) return null
            return pastRes.data as unknown as Record<string, unknown>[]
          })
          if (pastRows) {
            rows = pastRows
            usedFullPages = true
          }
        }
      }
      const built: WeekIndexCache = {
        at: Date.now(),
        summaries: summariesFromIndexRows(usedFullPages ? rows : rowsForCompleteDays(rows)),
        source: "database",
      }
      boardIndexCache = built
      return built
    } catch {
      return empty
    }
  })().finally(() => {
    boardIndexPending = null
  })

  const loaded = await boardIndexPending
  return { summaries: loaded.summaries, source: loaded.source }
}

/**
 * 開催週のレース一覧だけを返す。馬名・過去走・オッズ列は読まない。
 * 全頭が既にメモリにあれば、そのサマリーをそのまま使う。
 */
export async function loadUpcomingWeekIndex(): Promise<{ summaries: UpcomingRace[]; source: "database" | "sample" }> {
  const now = Date.now()
  if (weekRawCache && now - weekRawCache.at < SERVER_CACHE_MS && weekRawCache.summaries.length > 0) {
    return { summaries: weekRawCache.summaries, source: weekRawCache.source }
  }
  if (weekIndexCache && now - weekIndexCache.at < SERVER_CACHE_MS) {
    return { summaries: weekIndexCache.summaries, source: weekIndexCache.source }
  }
  if (weekIndexPending) return weekIndexPending

  weekIndexPending = (async (): Promise<WeekIndexCache> => {
    const empty: WeekIndexCache = { at: Date.now(), summaries: [], source: "database" }
    try {
      const window = await resolveMeetingWindow()
      if (!window) return empty
      const supabase = createSupabase()
      const rows = await readPages(async (page) => {
        const from = page * PAGE_SIZE
        const { data, error } = await supabase
          .from("upcoming_races")
          .select(WEEK_INDEX_COLUMNS.join(","))
          .gte("race_id", window.meetingDate)
          .lt("race_id", window.weekEnd)
          .order("race_id", { ascending: true })
          .order("horse_number", { ascending: true })
          .range(from, from + PAGE_SIZE - 1)
        if (error || !data) return null
        return data as unknown as Record<string, unknown>[]
      })
      if (!rows) {
        const full = await loadWeekRaw()
        return { at: Date.now(), summaries: full.summaries, source: full.source }
      }
      const built: WeekIndexCache = {
        at: Date.now(),
        summaries: summariesFromIndexRows(rows),
        source: "database",
      }
      weekIndexCache = built
      return built
    } catch {
      return empty
    }
  })().finally(() => {
    weekIndexPending = null
  })

  const loaded = await weekIndexPending
  return { summaries: loaded.summaries, source: loaded.source }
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
    targetId = defaultFeaturedRaceId(week.summaries)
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

const LIVE_BASE = ["race_id", "horse_number", "horse", "win_odds", "popularity", "track_condition"] as const
const LIVE_OPTIONAL = ["body_weight", "body_weight_diff", "is_scratched", "payouts", "going_turf", "going_dirt", "cushion_value", "moisture_content"] as const
let resolvedLiveColumns: string[] | null = null
const liveInflight = new Map<string, Promise<Map<string, LiveRacePatch>>>()

export type LiveHorsePatch = {
  number: number
  winOdds: number
  popularity: number
  bodyWeight: number | null
  bodyWeightDiff: number | null
  scratched: boolean
}

export type LiveRacePatch = {
  horses: LiveHorsePatch[]
  payouts: ConfirmedPayout[] | null
  results: ConfirmedResult[] | null
  hasBodyWeight: boolean
  hasScratched: boolean
  hasPayouts: boolean
  hasTrack: boolean
  trackCondition: TrackCondition | null
  hasGoingTurf: boolean
  goingTurf: TrackCondition | null
  hasGoingDirt: boolean
  goingDirt: TrackCondition | null
  hasCushion: boolean
  cushionValue: number | null
  hasMoisture: boolean
  moisture: number | null
}

function liveNumber(row: Record<string, unknown>, key: string) {
  const value = row[key]
  const num = typeof value === "number" ? value : Number(value)
  return Number.isFinite(num) ? num : 0
}

function liveOptionalNumber(row: Record<string, unknown>, key: string) {
  const value = row[key]
  if (value === null || value === undefined || value === "") return null
  const num = typeof value === "number" ? value : Number(value)
  return Number.isFinite(num) ? num : null
}

function liveGoing(value: unknown): TrackCondition | null {
  if (value === null || value === undefined || value === "") return null
  const going = canonicalGoing(String(value))
  if (going === "良" || going === "稍重" || going === "重" || going === "不良") return going
  return null
}

/**
 * 馬体重・オッズ・人気・確定払戻だけを取り直す。結果はキャッシュしない。
 * 評価や過去走の計算結果へは混ぜず、呼び出し側で上書きする。
 */
export async function loadLiveRacePatches(raceIds: string[]): Promise<Map<string, LiveRacePatch>> {
  const ids = [...new Set(raceIds.filter((id) => RACE_ID.test(id)))].sort()
  if (ids.length === 0) return new Map()
  const key = ids.join(",")
  const pending = liveInflight.get(key)
  if (pending) return pending
  const task = fetchLiveRacePatches(ids).finally(() => {
    if (liveInflight.get(key) === task) liveInflight.delete(key)
  })
  liveInflight.set(key, task)
  return task
}

async function fetchLiveRacePatches(ids: string[]): Promise<Map<string, LiveRacePatch>> {
  const chunks: string[][] = []
  for (let index = 0; index < ids.length; index += 12) chunks.push(ids.slice(index, index + 12))
  const parts = await Promise.all(chunks.map((chunk) => fetchLiveRows(chunk)))
  const columns = parts.find((part) => part.columns.length > 0)?.columns ?? [...LIVE_BASE]
  const hasBodyWeight = columns.includes("body_weight")
  const hasScratched = columns.includes("is_scratched")
  const hasPayouts = columns.includes("payouts")
  const hasTrack = columns.includes("track_condition")
  const hasGoingTurf = columns.includes("going_turf")
  const hasGoingDirt = columns.includes("going_dirt")
  const hasCushion = columns.includes("cushion_value")
  const hasMoisture = columns.includes("moisture_content")
  const map = new Map<string, LiveRacePatch>()
  for (const part of parts) {
    for (const row of part.rows) {
      const raceId = String(row.race_id ?? "")
      if (!raceId) continue
      const patch = map.get(raceId) ?? {
        horses: [],
        payouts: null as ConfirmedPayout[] | null,
        results: null as ConfirmedResult[] | null,
        hasBodyWeight,
        hasScratched,
        hasPayouts,
        hasTrack,
        trackCondition: null,
        hasGoingTurf,
        goingTurf: null,
        hasGoingDirt,
        goingDirt: null,
        hasCushion,
        cushionValue: null,
        hasMoisture,
        moisture: null,
      }
      if (hasPayouts && !patch.payouts) {
        patch.payouts = confirmedPayoutsOf(row.payouts)
        patch.results = confirmedResultsOf(row.payouts)
      }
      if (hasTrack && !patch.trackCondition) patch.trackCondition = liveGoing(row.track_condition)
      if (hasGoingTurf && !patch.goingTurf) patch.goingTurf = liveGoing(row.going_turf)
      if (hasGoingDirt && !patch.goingDirt) patch.goingDirt = liveGoing(row.going_dirt)
      if (hasCushion && patch.cushionValue === null) patch.cushionValue = liveOptionalNumber(row, "cushion_value")
      if (hasMoisture && patch.moisture === null) patch.moisture = liveOptionalNumber(row, "moisture_content")
      patch.horses.push({
        number: liveNumber(row, "horse_number"),
        winOdds: liveNumber(row, "win_odds"),
        popularity: liveNumber(row, "popularity"),
        bodyWeight: hasBodyWeight ? liveOptionalNumber(row, "body_weight") : null,
        bodyWeightDiff: hasBodyWeight ? liveOptionalNumber(row, "body_weight_diff") : null,
        scratched: hasScratched ? row.is_scratched === true : false,
      })
      map.set(raceId, patch)
    }
  }
  return map
}

async function fetchLiveRows(ids: string[]): Promise<{ rows: Record<string, unknown>[]; columns: string[] }> {
  let columns = resolvedLiveColumns ? [...resolvedLiveColumns] : [...LIVE_BASE, ...LIVE_OPTIONAL]
  const supabase = createSupabase()
  for (let attempt = 0; attempt < LIVE_OPTIONAL.length + 1; attempt += 1) {
    const { data, error } = await supabase
      .from("upcoming_races")
      .select(columns.join(","))
      .in("race_id", ids)
      .order("horse_number", { ascending: true })
      .limit(800)
    if (!error) {
      resolvedLiveColumns = columns
      return { rows: (data ?? []) as unknown as Record<string, unknown>[], columns }
    }
    const missing = missingColumn(error.message)
    if (!missing || !columns.includes(missing)) return { rows: [], columns: [] }
    columns = columns.filter((column) => column !== missing)
  }
  return { rows: [], columns: [] }
}

/**
 * キャッシュ済み評価は残し、馬体重・オッズ・人気・払戻・着順だけを最新行で差し替える。
 * ロック後に入った単勝オッズ・人気だけを載せる。0 は未取得なので、既にある正の値は消さない。
 * 印・AI勝率・14項目はここへ書かない。
 */
export function applyLiveRacePatch(race: UpcomingRace, patch: LiveRacePatch | undefined): UpcomingRace {
  if (!patch) return race
  const byNumber = new Map(patch.horses.map((horse) => [horse.number, horse]))
  return {
    ...race,
    payouts: patch.hasPayouts ? patch.payouts : race.payouts,
    results: patch.hasPayouts ? patch.results : race.results,
    ...(patch.hasTrack && patch.trackCondition ? { trackCondition: patch.trackCondition } : {}),
    ...(patch.hasGoingTurf ? { goingTurf: patch.goingTurf } : {}),
    ...(patch.hasGoingDirt ? { goingDirt: patch.goingDirt } : {}),
    ...(patch.hasCushion ? { cushionValue: patch.cushionValue } : {}),
    ...(patch.hasMoisture ? { moisture: patch.moisture } : {}),
    horses: race.horses.map((horse) => {
      const live = byNumber.get(horse.number)
      if (!live) return horse
      const winOdds = live.winOdds > 0 ? live.winOdds : horse.winOdds
      const popularity = live.popularity > 0 ? live.popularity : horse.popularity
      return {
        ...horse,
        winOdds,
        popularity,
        ...(patch.hasBodyWeight ? { bodyWeight: live.bodyWeight, bodyWeightDiff: live.bodyWeightDiff } : {}),
        ...(patch.hasScratched ? { scratched: live.scratched } : {}),
      }
    }),
  }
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

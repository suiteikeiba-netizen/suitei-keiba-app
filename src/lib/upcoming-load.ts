import { isFastRaceCardFetch, loadAiPredictionsForRace, type RaceAiPredictionBundle } from "@/lib/ai-predictions"
import { isOpenMeetingCalendarDate } from "@/lib/locked-history-through"
import { attachHorseForm } from "@/lib/horse-form-load"
import { buildRaceLockStatus } from "@/lib/race-lock"
import { loadFrozenRaceSnapshot, type FrozenRaceSnapshot } from "@/lib/race-lock-server"
import { raceAiBundleHasUsableProbs } from "@/lib/ai-bundle"
import { computeRaceAnalysis, type ComputedRaceAnalysis } from "@/lib/race-analysis"
import { createServerSupabase as createSupabase, createServerSupabaseClient } from "@/lib/supabase-server"
import { supabaseEnv } from "@/lib/supabase"
import { isGradedRace } from "@/lib/stakes"
import {
  confirmedPayoutsOf,
  confirmedResultsOf,
  isPreDrawRace,
  raceMeta,
  racesFromRows,
  type ConfirmedPayout,
  type ConfirmedResult,
  type LiveRacePatch,
  type UpcomingRace,
} from "@/lib/upcoming"
import { canonicalGoing, type Direction, type Surface, type TrackCondition, type Venue } from "@/lib/types"
import { readBoardMeetingIndexSnapshot } from "@/lib/board-index-snapshot"
import { readFastRaceCardSnapshot } from "@/lib/fast-race-snapshot"
import { readCardCacheEntry, readWarmIndex } from "@/lib/card-warmup"
import { addIsoDays, todayInTokyo } from "@/lib/window"

export { applyLiveRacePatch, type LiveHorsePatch, type LiveRacePatch } from "@/lib/upcoming"

/** 当日・翌日開催で枠順未確定のレースは、週次・メモリ・同梱JSONの古い下書きを使わない。 */
export function isStaleOpenDrawRace(race: UpcomingRace | null | undefined): boolean {
  return Boolean(race && isOpenMeetingCalendarDate(race.meetingDate) && isPreDrawRace(race))
}

/** 枠番・馬番の鮮度確認専用。週次キャッシュを経由せず upcoming_races を1往復で読む。 */
export async function reloadUpcomingRaceDrawFromDatabase(raceId: string): Promise<UpcomingRace | null> {
  if (!RACE_ID.test(raceId)) return null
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
    const body = { ...race, horseCount: race.horses.length }
    raceRawLeanCache.set(raceId, { at: Date.now(), race: body })
    return body
  } catch {
    return null
  }
}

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
  "impost",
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
/** 出走表タブ一覧のみ。全馬行の14日横断は遅いため開催週＋数日内に限定する。 */
const BOARD_INDEX_LOOKAHEAD_DAYS = 3
const BOARD_WARM_RACE_CHUNK = 35
/** 空出走表の共有キャッシュ固着を避けるため、タグ変更時は必ず世代を上げる。 */
export const BOARD_MEETING_INDEX_CACHE_TAG = "card-board-index-v5-csi15-empty-guard"
const SERVER_CACHE_MS = 60 * 1000
/** 同梱スナップショットのサーバー側保持。開催一覧はDB再検証が遅れても即時返す。 */
export const BOARD_INDEX_SNAPSHOT_HOLD_MS = 60 * 60 * 1000

let resolvedUpcomingColumns: string[] | null = null

const raceServerCache = new Map<string, { at: number; race: UpcomingRace | null }>()
const raceServerPending = new Map<string, Promise<UpcomingRace | null>>()
const raceRawLeanCache = new Map<string, { at: number; race: UpcomingRace | null }>()
const raceRawLeanPending = new Map<string, Promise<UpcomingRace | null>>()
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

const FAST_CARD_TTL_MS = 600 * 1000
const FAST_CARD_PARTIAL_NO_AI_TTL_MS = 45 * 1000
const FAST_CARD_LOCKED_TTL_MS = 6 * 60 * 60 * 1000
/** 初回 fast=1 専用。巨大JSON(payouts等)を1頭ごとに重複転送しない。 */
const FAST_RACE_UPCOMING_COLUMNS = [...UPCOMING_BASE, "impost", "is_scratched"] as const
const FAST_RACE_DB_TIMEOUT_MS = 6_000
const FAST_RACE_DB_TIMEOUT_FAST_MS = 1_500
const FAST_RACE_DB_ULTRA_TIMEOUT_FAST_MS = 1_000
const FAST_RACE_CARD_CACHE_TIMEOUT_FAST_MS = 1_500
const FAST_RACE_ULTRA_COLUMNS =
  "race_id,race_label,venue,race_no,surface,distance,direction,track_condition,gate,horse_number,horse,jockey,win_odds,popularity,is_scratched" as const

type WeekIndexCache = {
  at: number
  holdMs?: number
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

function withQueryTimeout<T>(task: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`upcoming_races timeout ${ms}ms`)), ms)
    task.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

function fastReadSupabase() {
  return createServerSupabaseClient(supabaseEnv("SUPABASE_SERVICE_ROLE_KEY")) ?? createSupabase()
}

async function fetchLeanRaceRowsFromDb(raceId: string, columns: string, timeoutMs: number): Promise<UpcomingRace | null> {
  try {
    const supabase = fastReadSupabase()
    const result = await withQueryTimeout(
      (async () =>
        supabase
          .from("upcoming_races")
          .select(columns)
          .eq("race_id", raceId)
          .order("horse_number", { ascending: true })
          .limit(80))(),
      timeoutMs
    )
    if (result.error || !result.data) return null
    const race = racesFromRows((result.data ?? []) as unknown as Record<string, unknown>[])[0] ?? null
    if (!race) return null
    return { ...race, horseCount: race.horses.length }
  } catch {
    return null
  }
}

function raceFromCardCachePayload(payload: unknown): UpcomingRace | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null
  const candidate = (payload as { race?: UpcomingRace }).race
  if (!candidate?.id || !Array.isArray(candidate.horses)) return null
  if (!candidate.horses.some((horse) => String(horse.name ?? "").trim() !== "")) return null
  return { ...candidate, horseCount: candidate.horses.length }
}

async function queryUpcomingRows(
  buildQuery: (columns: string) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>
): Promise<Record<string, unknown>[] | null> {
  let columns = resolvedUpcomingColumns
    ? [...resolvedUpcomingColumns]
    : [...UPCOMING_BASE, ...UPCOMING_OPTIONAL.filter((col) => col !== "payouts")]
  if (!columns.includes("impost")) columns.push("impost")
  for (let attempt = 0; attempt < UPCOMING_OPTIONAL.length + 2; attempt += 1) {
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
    const lookaheadEnd = addIsoDays(fromDate, LOOKAHEAD_DAYS)
    const [nearest, latest] = await Promise.all([
      supabase
        .from("upcoming_races")
        .select("race_id")
        .gte("race_id", fromDate)
        .lt("race_id", lookaheadEnd)
        .order("race_id", { ascending: true })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("upcoming_races")
        .select("race_id")
        .gte("race_id", fromDate)
        .lt("race_id", lookaheadEnd)
        .order("race_id", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ])
    if (!nearest.error && nearest.data?.race_id) {
      const firstMeeting = meetingDateOf(String(nearest.data.race_id))
      const lastMeeting =
        !latest.error && latest.data?.race_id
          ? meetingDateOf(String(latest.data.race_id))
          : firstMeeting
      if (firstMeeting && lastMeeting) {
        const rawStart = addIsoDays(firstMeeting, -3)
        const windowStart = rawStart < LIVE_CARD_FROM ? LIVE_CARD_FROM : rawStart
        const window: MeetingWindow = {
          meetingDate: windowStart,
          weekEnd: addIsoDays(lastMeeting, 1),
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
 * 当日開催があれば当日、未開催の未来開催があれば直近未来開催、
 * 過去開催へのフォールバック時は最新確定開催日（例：日曜）をデフォルト選択する。
 */
export function defaultFeaturedRaceId(summaries: UpcomingRace[], asOf = todayInTokyo()): string {
  if (summaries.length === 0) return ""
  const upcoming = summaries.filter((race) => race.meetingDate >= asOf)
  let pool: UpcomingRace[]
  if (upcoming.length > 0) {
    const todayPool = upcoming.filter((race) => race.meetingDate === asOf)
    pool = todayPool.length > 0 ? todayPool : upcoming
  } else {
    const latestDate = summaries.reduce((max, race) => (race.meetingDate > max ? race.meetingDate : max), "")
    pool = latestDate ? summaries.filter((race) => race.meetingDate === latestDate) : summaries
  }
  const graded = pool.find((race) => isGradedRace(race.raceName))
  return graded?.id ?? pool[0]?.id ?? ""
}

/** Vercel 起動直後のコールドスタート緩和。初回アクセス前に開催一覧インデックスだけ温める。 */
export function primeServerCardCaches(): void {
  void loadBoardMeetingIndex().catch(() => {})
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
      return commitWeekRawCache(built)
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

/**
 * fast=1 初回表示用の軽量取得。card-cache・週次キャッシュ優先、DBは payouts なし1往復＋短タイムアウト。
 */
export async function loadUpcomingRaceRawLean(raceId: string): Promise<UpcomingRace | null> {
  if (!RACE_ID.test(raceId)) return null
  const now = Date.now()
  const hit = raceRawLeanCache.get(raceId)
  if (hit && now - hit.at < FAST_CARD_TTL_MS && !isStaleOpenDrawRace(hit.race)) return hit.race
  const inflight = raceRawLeanPending.get(raceId)
  if (inflight) return inflight

  const task = (async (): Promise<UpcomingRace | null> => {
    const fromBundled = readFastRaceCardSnapshot(raceId)
    if (fromBundled && !isStaleOpenDrawRace(fromBundled)) {
      raceRawLeanCache.set(raceId, { at: Date.now(), race: fromBundled })
      return fromBundled
    }
    if (weekRawCache && Date.now() - weekRawCache.at < SERVER_CACHE_MS) {
      const fromWeek = weekRawCache.racesById.get(raceId) ?? null
      if (fromWeek && !isStaleOpenDrawRace(fromWeek)) {
        return { ...fromWeek, horseCount: fromWeek.horses.length }
      }
    }
    const serverHit = raceServerCache.get(raceId)
    if (serverHit && now - serverHit.at < SERVER_CACHE_MS && serverHit.race && !isStaleOpenDrawRace(serverHit.race)) {
      return { ...serverHit.race, horseCount: serverHit.race.horses.length }
    }
    const fastLean = isFastRaceCardFetch()
    const leanColumns = FAST_RACE_UPCOMING_COLUMNS.join(",")
    const leanTimeoutMs = fastLean ? FAST_RACE_DB_TIMEOUT_FAST_MS : FAST_RACE_DB_TIMEOUT_MS
    const cardTimeoutMs = fastLean ? FAST_RACE_CARD_CACHE_TIMEOUT_FAST_MS : 5_000
    const ultraTimeoutMs = fastLean ? FAST_RACE_DB_ULTRA_TIMEOUT_FAST_MS : 4_000
    const [fromCard, fromLeanDb] = await Promise.all([
      (async () => {
        if (fastLean) return null
        try {
          const cached = await withQueryTimeout(readCardCacheEntry(raceId), cardTimeoutMs)
          return cached ? raceFromCardCachePayload(cached.payload) : null
        } catch {
          return null
        }
      })(),
      fetchLeanRaceRowsFromDb(raceId, leanColumns, leanTimeoutMs),
    ])
    const preferFreshDraw = (candidate: UpcomingRace | null) =>
      candidate && !isStaleOpenDrawRace(candidate) ? candidate : null
    let body = preferFreshDraw(fromCard) ?? preferFreshDraw(fromLeanDb) ?? fromLeanDb ?? fromCard
    if (!body) {
      body = await fetchLeanRaceRowsFromDb(raceId, FAST_RACE_ULTRA_COLUMNS, ultraTimeoutMs)
    } else if (isStaleOpenDrawRace(body)) {
      const fresher = await fetchLeanRaceRowsFromDb(raceId, FAST_RACE_ULTRA_COLUMNS, ultraTimeoutMs)
      if (fresher) body = fresher
    }
    if (!body?.horses?.some((horse) => String(horse.name ?? "").trim() !== "")) return null
    if (!isStaleOpenDrawRace(body)) {
      raceRawLeanCache.set(raceId, { at: Date.now(), race: body })
    }
    return body
  })().finally(() => {
    if (raceRawLeanPending.get(raceId) === task) raceRawLeanPending.delete(raceId)
  })

  raceRawLeanPending.set(raceId, task)
  return task
}

/** 1レース分の生データを取得（過去走補完は呼び出し元でスコア取得と並列実行できるように分離）。 */
export async function loadUpcomingRaceRaw(raceId: string): Promise<UpcomingRace | null> {
  if (!RACE_ID.test(raceId)) return null
  if (weekRawCache && Date.now() - weekRawCache.at < SERVER_CACHE_MS) {
    const cached = weekRawCache.racesById.get(raceId)
    if (cached && !isStaleOpenDrawRace(cached)) return cached
  }
  const leanHit = raceRawLeanCache.get(raceId)
  if (leanHit && Date.now() - leanHit.at < FAST_CARD_TTL_MS && leanHit.race && !isStaleOpenDrawRace(leanHit.race)) {
    return leanHit.race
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
    const body = { ...race, horseCount: race.horses.length }
    raceRawLeanCache.set(raceId, { at: Date.now(), race: body })
    return body
  } catch {
    return null
  }
}

export type FastRaceCard = {
  race: UpcomingRace | null
  analysis: ComputedRaceAnalysis | null
  aiPrediction: RaceAiPredictionBundle | null
  partial?: boolean
}

const fastCardCache = new Map<string, { at: number; ttl: number; body: FastRaceCard }>()
const fastCardPending = new Map<string, Promise<FastRaceCard>>()

function snapshotCovers(race: UpcomingRace, snap: NonNullable<FrozenRaceSnapshot["analysis"]> | null) {
  if (!snap || race.horses.length === 0) return false
  return race.horses.every((horse) =>
    snap.evaluated.some((item) => horse.number > 0 && item.horseNumber === horse.number)
  )
}

/** 保存済みスナップショットを表示用に組み立てる。印・15軸の再計算はしない。 */
function analysisFromSnapshot(
  race: UpcomingRace,
  frozen: FrozenRaceSnapshot,
  ai: RaceAiPredictionBundle | null
): ComputedRaceAnalysis {
  const snap = frozen.analysis!
  const hasConfirmedResult = Boolean((race.payouts && race.payouts.length > 0) || (race.results && race.results.length > 0))
  const lockStatus = isPreDrawRace(race)
    ? {
        locked: false,
        pastCutoff: false,
        hasVerifiedSnapshot: false,
        lockCutoffAt: null,
        timestampAt: null,
        timeLabel: "",
        statusText: "枠順確定前（AI暫定評価）※金曜の枠順確定後に最終評価へ自動更新されます",
      }
    : buildRaceLockStatus({
        meetingDate: race.meetingDate,
        postTime: race.postTime,
        hasConfirmedResult,
        lockedFromDb: frozen.locked === true,
        hasVerifiedSnapshot: true,
        lockedAt: frozen.locked ? frozen.lockedAt : null,
        updatedAt: frozen.updatedAt ?? frozen.frozenAt,
      })
  return {
    evaluated: snap.evaluated,
    diagnosis: snap.diagnosis,
    forecast: snap.forecast,
    referenceCount: snap.referenceCount,
    lockStatus,
    aiPrediction: lockStatus.locked ? (snap.aiPrediction ?? ai) : (ai ?? snap.aiPrediction ?? null),
    lockedOddsByNumber: lockStatus.locked ? (snap.oddsByNumber ?? null) : null,
    alertsByNumber: snap.alertsByNumber ?? null,
  }
}

/**
 * 開いた1レースの初回表示用。upcoming_races と当該レースの ai_horse_predictions を並列取得する。
 * AI 勝率が取れた場合は過去走なしでも evaluateRace 済み analysis を同梱（stat・過去走スライスは part=stat/race へ）。
 * 12/13以降の未ロックで AI 欠損のみの応答はメモリキャッシュに載せない。
 */
export async function loadFastRaceCard(raceId: string): Promise<FastRaceCard> {
  const empty: FastRaceCard = { race: null, analysis: null, aiPrediction: null }
  if (!RACE_ID.test(raceId)) return empty
  const now = Date.now()
  const hit = fastCardCache.get(raceId)
  if (hit && now - hit.at < hit.ttl && !isStaleOpenDrawRace(hit.body.race)) return hit.body
  const pending = fastCardPending.get(raceId)
  if (pending) return pending

  const task = (async (): Promise<FastRaceCard> => {
    const [leanRaw, aiPrediction] = await Promise.all([
      loadUpcomingRaceRawLean(raceId),
      loadAiPredictionsForRace(raceId, { includeModels: false }).catch(() => ({
        racePrediction: null,
        horses: [],
        models: [],
        source: "error" as const,
      })),
    ])
    const raw =
      leanRaw ??
      (await reloadUpcomingRaceDrawFromDatabase(raceId)) ??
      (await loadUpcomingRaceRaw(raceId))
    if (!raw?.horses?.some((horse) => String(horse.name ?? "").trim() !== "")) return empty
    const race = { ...raw, horseCount: raw.horses.length }
    const usableAi = raceAiBundleHasUsableProbs(aiPrediction) ? aiPrediction : null
    const asOf = todayInTokyo()
    const analysis =
      usableAi !== null ? computeRaceAnalysis(race, [], asOf, usableAi, null) : null
    const body: FastRaceCard = {
      race,
      analysis,
      aiPrediction: usableAi,
      partial: true,
    }
    const openWithoutAi = isOpenMeetingCalendarDate(race.meetingDate) && !usableAi
    const ttl = openWithoutAi ? FAST_CARD_PARTIAL_NO_AI_TTL_MS : FAST_CARD_TTL_MS
    fastCardCache.set(raceId, { at: Date.now(), ttl, body })
    return body
  })().finally(() => {
    if (fastCardPending.get(raceId) === task) fastCardPending.delete(raceId)
  })

  fastCardPending.set(raceId, task)
  return task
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

/** ウォーム索引が「前週末だけ」で今週末未登録のときに誤採用しない。過去開催フォールバック表示時のみ許可する。 */
function shouldPreferWarmSummaries(
  summaries: UpcomingRace[],
  today: string,
  window: MeetingWindow | null
): boolean {
  if (summaries.length === 0) return false
  const newest = summaries.reduce((max, race) => (race.meetingDate > max ? race.meetingDate : max), "")
  if (newest >= today) return true
  if (!window?.isFallbackPast) return false
  const oldest = summaries.reduce((min, race) => (race.meetingDate < min ? race.meetingDate : min), newest)
  return oldest >= window.meetingDate && newest < today
}

function commitBoardIndexCache(built: WeekIndexCache): WeekIndexCache {
  if (built.summaries.length > 0) boardIndexCache = built
  return built
}

function commitWeekRawCache(built: WeekRawCache): WeekRawCache {
  if (built.rawRaces.length > 0) weekRawCache = built
  return built
}

async function readBoardIndexWithFallbacks(today: string, window: MeetingWindow | null): Promise<UpcomingRace[] | null> {
  let fromDate = today < LIVE_CARD_FROM ? LIVE_CARD_FROM : today
  let toDate = addIsoDays(fromDate, BOARD_INDEX_LOOKAHEAD_DAYS)
  if (window) {
    fromDate = window.meetingDate
    toDate = window.weekEnd
  }
  let summaries = await readBoardIndexRows(fromDate, toDate)
  if (summaries === null) {
    summaries = await readBoardIndexRows(fromDate < LIVE_CARD_FROM ? LIVE_CARD_FROM : today, addIsoDays(today, LOOKAHEAD_DAYS))
  }
  if (summaries && summaries.length === 0) {
    const wideFrom = today < LIVE_CARD_FROM ? LIVE_CARD_FROM : today
    const wide = await readBoardIndexRows(wideFrom, addIsoDays(wideFrom, LOOKAHEAD_DAYS))
    if (wide && wide.length > 0) summaries = wide
  }
  if (summaries && summaries.length === 0 && window?.isFallbackPast) {
    const past = await readBoardIndexRows(window.meetingDate, window.weekEnd)
    if (past && past.length > 0) summaries = past
  }
  return summaries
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

let boardIndexCache: WeekIndexCache | null = null
let boardIndexPending: Promise<WeekIndexCache> | null = null
let boardIndexRefreshPending = false

function builtBoardIndexFromSnapshot(asOf: string = todayInTokyo()): WeekIndexCache | null {
  const summaries = readBoardMeetingIndexSnapshot()
  if (summaries.length === 0) return null
  const newest = summaries.reduce((max, race) => (race.meetingDate > max ? race.meetingDate : max), "")
  // 同梱スナップショットの最新開催日が基準日より過去なら期限切れとし、優先採用せず DB 取得へ進む。
  if (!newest || newest < asOf) return null
  return {
    at: Date.now(),
    holdMs: BOARD_INDEX_SNAPSHOT_HOLD_MS,
    summaries,
    source: "database",
  }
}

/** ウォーム索引が DB の対象日・開催場・全レースを欠損なく網羅しているか照合する。 */
function warmSummariesCoverDb(warmSummaries: UpcomingRace[], dbSummaries: UpcomingRace[]): boolean {
  if (warmSummaries.length === 0 || dbSummaries.length === 0) return false
  const warmIds = new Set(warmSummaries.map((race) => race.id))
  for (const race of dbSummaries) {
    if (!warmIds.has(race.id)) return false
  }
  const warmMeetings = new Set(warmSummaries.map((race) => `${race.meetingDate}|${race.venue}`))
  for (const race of dbSummaries) {
    if (!warmMeetings.has(`${race.meetingDate}|${race.venue}`)) return false
  }
  return true
}

function scheduleBoardIndexDatabaseRefresh(): void {
  if (boardIndexRefreshPending || boardIndexPending) return
  boardIndexRefreshPending = true
  void loadBoardMeetingIndexFromDatabase()
    .then((built) => {
      if (built.summaries.length > 0) commitBoardIndexCache(built)
    })
    .catch(() => {})
    .finally(() => {
      boardIndexRefreshPending = false
    })
}

/**
 * 事前ウォームアップ索引（ai_mark_logs 1行）からレースIDを得て、
 * in() 限定で最小列だけまとめて読む。14日レンジの全馬スキャンを避ける。
 */
async function loadSummariesFromWarmIndex(): Promise<UpcomingRace[] | null> {
  const warm = await readWarmIndex()
  if (!warm) return null
  const raceIds = [...new Set(Object.values(warm.meetings).flat())].filter((id) => RACE_ID.test(id))
  if (raceIds.length === 0) return null
  const supabase = createSupabase()
  const columns = WEEK_INDEX_COLUMNS.join(",")
  const chunks: string[][] = []
  for (let i = 0; i < raceIds.length; i += BOARD_WARM_RACE_CHUNK) {
    chunks.push(raceIds.slice(i, i + BOARD_WARM_RACE_CHUNK))
  }
  const parts = await Promise.all(
    chunks.map((ids) =>
      supabase
        .from("upcoming_races")
        .select(columns)
        .in("race_id", ids)
        .order("race_id", { ascending: true })
        .order("horse_number", { ascending: true })
        .limit(Math.max(ids.length * 24, 80))
    )
  )
  if (parts.some((part) => part.error)) return null
  const rows = parts.flatMap((part) => (part.data ?? []) as unknown as Record<string, unknown>[])
  if (rows.length === 0) return null
  return summariesFromIndexRows(rows)
}

/**
 * 開催週の最小列だけをページ並列で読む（馬名・オッズ・過去成績は除外）。
 */
async function readBoardIndexRows(fromDate: string, toDate: string): Promise<UpcomingRace[] | null> {
  const supabase = createSupabase()
  const columns = WEEK_INDEX_COLUMNS.join(",")
  const rows = await readPages(async (page) => {
    const from = page * PAGE_SIZE
    const { data, error } = await supabase
      .from("upcoming_races")
      .select(columns)
      .gte("race_id", fromDate)
      .lt("race_id", toDate)
      .order("race_id", { ascending: true })
      .order("horse_number", { ascending: true })
      .range(from, from + PAGE_SIZE - 1)
    if (error || !data) return null
    return data as unknown as Record<string, unknown>[]
  })
  if (!rows) return null
  return summariesFromIndexRows(rows)
}

async function loadBoardMeetingIndexFromDatabase(): Promise<WeekIndexCache> {
  boardIndexPending = (async (): Promise<WeekIndexCache> => {
    const empty: WeekIndexCache = { at: Date.now(), summaries: [], source: "database" }
    try {
      const today = todayInTokyo()
      const meetingWindow = await resolveMeetingWindow()
      const [fromWarm, dbSummaries] = await Promise.all([
        loadSummariesFromWarmIndex(),
        readBoardIndexWithFallbacks(today, meetingWindow),
      ])
      const warmUsable = Boolean(fromWarm && fromWarm.length > 0 && shouldPreferWarmSummaries(fromWarm, today, meetingWindow))
      // DB の upcoming_races と照合し、一部会場・レースでも欠損しているウォーム索引は採用しない。
      if (dbSummaries && dbSummaries.length > 0) {
        const chosen = warmUsable && fromWarm && warmSummariesCoverDb(fromWarm, dbSummaries) ? fromWarm : dbSummaries
        const newest = chosen.reduce((max, race) => (race.meetingDate > max ? race.meetingDate : max), "")
        const built: WeekIndexCache = {
          at: Date.now(),
          holdMs: newest && newest < today ? FAST_CARD_LOCKED_TTL_MS : SERVER_CACHE_MS,
          summaries: chosen,
          source: "database",
        }
        return commitBoardIndexCache(built)
      }
      if (warmUsable && fromWarm) {
        const newestWarm = fromWarm.reduce((max, race) => (race.meetingDate > max ? race.meetingDate : max), "")
        const builtWarm: WeekIndexCache = {
          at: Date.now(),
          holdMs: newestWarm && newestWarm < today ? FAST_CARD_LOCKED_TTL_MS : SERVER_CACHE_MS,
          summaries: fromWarm,
          source: "database",
        }
        return commitBoardIndexCache(builtWarm)
      }
      return empty
    } catch {
      return empty
    }
  })().finally(() => {
    boardIndexPending = null
  })

  return boardIndexPending
}

/**
 * 出走表の初回表示。枠順と出馬表の基本列だけを一括で返す。
 * 馬名ごとの過去成績・成績表・スコア集計はここでは読まない。
 */
export async function loadBoardMeetingIndex(): Promise<{ summaries: UpcomingRace[]; source: "database" | "sample" }> {
  const now = Date.now()
  if (
    boardIndexCache &&
    now - boardIndexCache.at < (boardIndexCache.holdMs ?? SERVER_CACHE_MS) &&
    boardIndexCache.summaries.length > 0
  ) {
    return { summaries: boardIndexCache.summaries, source: boardIndexCache.source }
  }

  const fromSnapshot = builtBoardIndexFromSnapshot()
  if (fromSnapshot) {
    scheduleBoardIndexDatabaseRefresh()
    if (!boardIndexCache || boardIndexCache.summaries.length === 0) commitBoardIndexCache(fromSnapshot)
    const cached = boardIndexCache ?? fromSnapshot
    return { summaries: cached.summaries, source: cached.source }
  }

  if (boardIndexPending) {
    const loaded = await boardIndexPending
    return { summaries: loaded.summaries, source: loaded.source }
  }

  const loaded = await loadBoardMeetingIndexFromDatabase()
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
      if (built.summaries.length > 0) weekIndexCache = built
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

const LIVE_BASE = ["race_id", "horse_number", "horse", "gate", "win_odds", "popularity", "track_condition"] as const
const LIVE_OPTIONAL = ["body_weight", "body_weight_diff", "is_scratched", "payouts", "going_turf", "going_dirt", "cushion_value", "moisture_content"] as const
let resolvedLiveColumns: string[] | null = null
const liveInflight = new Map<string, Promise<Map<string, LiveRacePatch>>>()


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
        name: String(row.horse ?? "").trim(),
        gate: liveNumber(row, "gate"),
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

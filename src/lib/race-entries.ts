import { unstable_cache } from "next/cache"
import { type ComboPayout, type RacePayout } from "@/lib/expectancy-roi"
import { jockeyCanonicalKey, jockeyQueryVariants } from "@/lib/jockey-name"
import { createServerSupabase as createSupabase } from "@/lib/supabase-server"
import { supabaseFailureDetail } from "@/lib/supabase"
import { summarize, type Summary } from "@/lib/stats"
import { isPlausibleClock, speedIndexFromClock } from "@/lib/time"
import { canonicalGoing, canonicalSex, RIDE_STREAKS, type CourseLoop, type RaceEntry, type RideStreak } from "@/lib/types"
import { addIsoDays, recentMeetingSpan, yearsAgo } from "@/lib/window"

type RaceRow = Record<string, unknown>

function text(row: RaceRow, key: string) {
  const value = row[key]
  return value === null || value === undefined ? "" : String(value)
}

function number(row: RaceRow, key: string) {
  const value = row[key]
  return typeof value === "number" ? value : Number(value)
}

function optionalNumber(row: RaceRow, key: string) {
  const value = row[key]
  if (value === null || value === undefined || value === "") return null
  return typeof value === "number" ? value : Number(value)
}

export function raceEntryFromRow(row: RaceRow): RaceEntry {
  const loop = text(row, "loop")
  const surface = text(row, "surface") as RaceEntry["surface"]
  const distance = number(row, "distance")
  const finishTimeSec = optionalNumber(row, "finish_time_sec")
  const impost = optionalNumber(row, "impost")
  const trackCondition = canonicalGoing(text(row, "track_condition"))
  // 旧DB speed_index 列（120張り付き）は一切読まず、常に新 csi15 式で算出する。
  const computedCsi15 =
    (surface === "芝" || surface === "ダート" || surface === "障害") && isPlausibleClock(distance, finishTimeSec)
      ? speedIndexFromClock(distance, surface, trackCondition, finishTimeSec, impost)
      : null
  return {
    id: text(row, "id"),
    date: text(row, "date").slice(0, 10),
    raceName: text(row, "race_name"),
    horse: text(row, "horse"),
    venue: text(row, "venue") as RaceEntry["venue"],
    surface,
    distance,
    direction: text(row, "direction") as RaceEntry["direction"],
    loop: loop === "内" || loop === "外" ? (loop as CourseLoop) : null,
    courseCode: text(row, "course_code") as RaceEntry["courseCode"],
    meetingDay: number(row, "meeting_day"),
    raceClass: text(row, "race_class") as RaceEntry["raceClass"],
    fieldSize: number(row, "field_size"),
    sire: text(row, "sire") as RaceEntry["sire"],
    sireLine: text(row, "sire_line") as RaceEntry["sireLine"],
    broodmareSire: text(row, "broodmare_sire") as RaceEntry["broodmareSire"],
    broodmareSireLine: text(row, "broodmare_sire_line") as RaceEntry["sireLine"],
    farm: text(row, "farm") as RaceEntry["farm"],
    sex: canonicalSex(text(row, "sex")),
    age: number(row, "age"),
    bodyWeight: number(row, "body_weight"),
    weightDiff: number(row, "weight_diff"),
    prevFinish: optionalNumber(row, "prev_finish"),
    finishTimeSec,
    bestCourseTimeSec: optionalNumber(row, "best_course_time_sec"),
    bestCourseGoing: text(row, "best_course_going") ? canonicalGoing(text(row, "best_course_going")) : null,
    prevMarginSec: optionalNumber(row, "prev_margin_sec"),
    prevMarginLabel: text(row, "prev_margin_label") || null,
    distanceChange: text(row, "distance_change") as RaceEntry["distanceChange"],
    interval: text(row, "interval") as RaceEntry["interval"],
    speedIndex: computedCsi15,
    jockey: text(row, "jockey"),
    jockeyChange: text(row, "jockey_change") as RaceEntry["jockeyChange"],
    rideStreak: rideStreakOf(text(row, "ride_streak")),
    trainer: text(row, "trainer") as RaceEntry["trainer"],
    center: text(row, "center") as RaceEntry["center"],
    owner: text(row, "owner") as RaceEntry["owner"],
    gate: number(row, "gate"),
    impost,
    runningStyle: text(row, "running_style") as RaceEntry["runningStyle"],
    popularity: number(row, "popularity"),
    trackCondition,
    cushion: optionalNumber(row, "cushion"),
    first3f: number(row, "first_3f"),
    last3f: number(row, "last_3f"),
    lapType: text(row, "lap_type") as RaceEntry["lapType"],
    pci: optionalNumber(row, "pci"),
    pci3: optionalNumber(row, "pci3"),
    rpci: optionalNumber(row, "rpci"),
    finish: number(row, "finish"),
    winOdds: number(row, "win_odds"),
    placeOdds: number(row, "place_odds"),
    winPayout: optionalNumber(row, "win_payout") ?? 0,
    placePayout: optionalNumber(row, "place_payout") ?? 0,
  }
}

function rideStreakOf(value: string): RideStreak {
  return (RIDE_STREAKS as readonly string[]).includes(value) ? (value as RideStreak) : "テン乗り"
}

function reportedRaceError(error: unknown) {
  const message =
    error instanceof Error
      ? error.message
      : error && typeof error === "object" && "message" in error
        ? String((error as { message: unknown }).message)
        : "不明なエラー"
  return `${explainRaceLoadError(message)} / ${supabaseFailureDetail(error)}`
}

export function explainRaceLoadError(message: string) {
  if (/invalid api key/i.test(message)) {
    return "Supabaseがこの公開キーを拒否しました。同じプロジェクトの Connect 画面から URL と Publishable key をコピーし直し、.env.local を更新して開発サーバーを再起動してください。"
  }
  if (/relation|schema cache|does not exist|PGRST205|PGRST204/i.test(message)) {
    return "race_entries テーブルがまだありません。SupabaseのSQL Editorで supabase/race_entries.sql をすべて実行してから、ページを再読み込みしてください。"
  }
  return `データベースから出走データを読めませんでした。${message}`
}

const RACE_ENTRY_COLUMNS = [
  "id",
  "date",
  "race_name",
  "horse",
  "venue",
  "surface",
  "distance",
  "direction",
  "loop",
  "course_code",
  "meeting_day",
  "race_class",
  "field_size",
  "sire",
  "sire_line",
  "broodmare_sire",
  "broodmare_sire_line",
  "farm",
  "sex",
  "age",
  "body_weight",
  "weight_diff",
  "prev_finish",
  "finish_time_sec",
  "best_course_time_sec",
  "best_course_going",
  "prev_margin_sec",
  "prev_margin_label",
  "distance_change",
  "interval",
  "jockey",
  "jockey_change",
  "ride_streak",
  "trainer",
  "center",
  "owner",
  "gate",
  "running_style",
  "popularity",
  "track_condition",
  "cushion",
  "first_3f",
  "last_3f",
  "lap_type",
  "pci",
  "pci3",
  "rpci",
  "finish",
  "win_odds",
  "place_odds",
  "win_payout",
  "place_payout",
].join(",")

const PAGE_SIZE = 1000
const MAX_PAGES = 8

export type MeetingSpan = { from: string; to: string }

function asCombos(value: unknown): ComboPayout[] {
  if (!Array.isArray(value)) return []
  const combos: ComboPayout[] = []
  for (const item of value) {
    if (!item || typeof item !== "object") continue
    const horses = (item as { horses?: unknown }).horses
    const payout = Number((item as { payout?: unknown }).payout)
    if (!Array.isArray(horses) || horses.some((horse) => !Number.isFinite(Number(horse))) || !Number.isFinite(payout)) continue
    combos.push({ horses: horses.map((horse) => Number(horse)), payout })
  }
  return combos
}

function asScratches(value: unknown): RaceEntry[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is RaceRow => !!item && typeof item === "object")
    .map((item) => raceEntryFromRow(item))
}

export async function loadRacePayouts(span: MeetingSpan): Promise<RacePayout[]> {
  const supabase = createSupabase()
  const pageSize = 1000
  const rows: RacePayout[] = []
  for (let page = 0; page < 4; page += 1) {
    const from = page * pageSize
    const { data, error } = await supabase
      .from("race_payouts")
      .select("id, date, quinella, exacta, trio, trifecta, scratches")
      .gte("date", span.from)
      .lte("date", span.to)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1)
    if (error) return []
    const chunk = (data ?? []) as unknown as RaceRow[]
    for (const row of chunk) {
      rows.push({
        id: text(row, "id"),
        date: text(row, "date").slice(0, 10),
        quinella: asCombos(row.quinella),
        exacta: asCombos(row.exacta),
        trio: asCombos(row.trio),
        trifecta: asCombos(row.trifecta),
        scratches: asScratches(row.scratches),
      })
    }
    if (chunk.length < pageSize) break
  }
  return rows
}

export async function loadHeadline(): Promise<{
  summary: Summary
  error: string | null
  span: MeetingSpan | null
}> {
  const empty = summarize([])
  try {
    const supabase = createSupabase()
    const latest = await supabase.from("race_entries").select("date").order("date", { ascending: false }).limit(1).maybeSingle()
    if (latest.error) return { summary: empty, error: reportedRaceError(latest.error), span: null }
    const latestDate = latest.data?.date ? String(latest.data.date).slice(0, 10) : ""
    if (!latestDate) return { summary: empty, error: null, span: null }
    const span = recentMeetingSpan(latestDate)
    const rows: { finish: number; winOdds: number; placeOdds: number }[] = []
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const from = page * PAGE_SIZE
      const { data, error } = await supabase
        .from("race_entries")
        .select("finish, win_odds, place_odds")
        .gte("date", span.from)
        .lte("date", span.to)
        .order("id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1)
      if (error) return { summary: empty, error: reportedRaceError(error), span: null }
      for (const row of data ?? []) {
        rows.push({
          finish: Number(row.finish),
          winOdds: Number(row.win_odds),
          placeOdds: Number(row.place_odds),
        })
      }
      if ((data ?? []).length < PAGE_SIZE) break
    }
    return {
      summary: summarize(rows.map((row) => ({ finish: row.finish, winOdds: row.winOdds, placeOdds: row.placeOdds }) as RaceEntry)),
      error: null,
      span,
    }
  } catch (error) {
    return { summary: empty, error: reportedRaceError(error), span: null }
  }
}

export async function loadRaceEntries(options?: { payouts?: boolean }): Promise<{
  entries: RaceEntry[]
  payouts: RacePayout[]
  error: string | null
  span: MeetingSpan | null
}> {
  try {
    const supabase = createSupabase()
    const latest = await supabase
      .from("race_entries")
      .select("date")
      .order("date", { ascending: false })
      .limit(1)
      .maybeSingle()
    if (latest.error) return { entries: [], payouts: [], error: reportedRaceError(latest.error), span: null }
    const latestDate = latest.data?.date ? String(latest.data.date).slice(0, 10) : ""
    if (!latestDate) return { entries: [], payouts: [], error: null, span: null }

    const span = recentMeetingSpan(latestDate)
    const rows: RaceRow[] = []
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const from = page * PAGE_SIZE
      const { data, error } = await supabase
        .from("race_entries")
        .select(RACE_ENTRY_COLUMNS)
        .gte("date", span.from)
        .lte("date", span.to)
        .order("date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1)
      if (error) return { entries: [], payouts: [], error: reportedRaceError(error), span: null }
      const chunk = (data ?? []) as unknown as RaceRow[]
      rows.push(...chunk)
      if (chunk.length < PAGE_SIZE) break
    }
    const payouts = options?.payouts === false ? [] : await loadRacePayouts(span).catch(() => [])
    return { entries: rows.map(raceEntryFromRow), payouts, error: null, span }
  } catch (error) {
    return { entries: [], payouts: [], error: reportedRaceError(error), span: null }
  }
}

const SAMPLE_WINDOWS = 2
const SAMPLE_DAYS = 240

function uniqueNames(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter((value) => value && value !== "不明"))]
}

async function sampleQuery(
  from: string,
  to: string,
  column: "sire" | "jockey" | "venue",
  values: string[]
) {
  const supabase = createSupabase()
  const found: RaceRow[] = []
  for (let index = 0; index < values.length; index += 20) {
    const chunk = values.slice(index, index + 20)
    for (let page = 0; page < 3; page += 1) {
      const start = page * PAGE_SIZE
      const { data, error } = await supabase
        .from("race_entries")
        .select(RACE_ENTRY_COLUMNS)
        .gte("date", from)
        .lt("date", to)
        .in(column, chunk)
        .gt("finish", 0)
        .order("date", { ascending: false })
        .range(start, start + PAGE_SIZE - 1)
      if (error) throw new Error(error.message)
      const rows = (data ?? []) as unknown as RaceRow[]
      found.push(...rows)
      if (rows.length < PAGE_SIZE) break
    }
  }
  return found
}

/**
 * 出走馬の種牡馬・騎手・競馬場に絞った直近の成績。
 * 全件は取らず、総合スコアの血統・騎手・コースが 50 点に張り付かないようにする。
 */
export async function loadScoreSamples(
  races: { meetingDate: string; venue: string; horses: { sire: string; jockey: string }[] }[]
): Promise<RaceEntry[]> {
  const day = races.map((race) => race.meetingDate).find((date) => date.length === 10)
  if (!day) return []
  const sires = uniqueNames(races.flatMap((race) => race.horses.map((horse) => horse.sire)))
  const jockeys = uniqueNames(races.flatMap((race) => race.horses.map((horse) => horse.jockey)))
  const venues = uniqueNames(races.map((race) => race.venue))
  const seen = new Set<string>()
  const rows: RaceRow[] = []
  const take = (list: RaceRow[]) => {
    for (const row of list) {
      const id = text(row, "id")
      if (!id || seen.has(id)) continue
      seen.add(id)
      rows.push(row)
    }
  }
  let cursor = day
  for (let step = 0; step < SAMPLE_WINDOWS; step += 1) {
    const from = addIsoDays(cursor, -SAMPLE_DAYS)
    if (sires.length > 0) take(await sampleQuery(from, cursor, "sire", sires))
    if (jockeys.length > 0) take(await sampleQuery(from, cursor, "jockey", jockeys))
    if (venues.length > 0) take(await sampleQuery(from, cursor, "venue", venues))
    cursor = from
  }
  return rows.map(raceEntryFromRow)
}

const SCORE_CACHE_MS = 15 * 60 * 1000
const SLICE_CACHE_MS = 30 * 60 * 1000
/** 開催日より前の確定成績はレース当日に変わらない。約1.2万走のコース集計を翌日まで再利用する。 */
const HISTORY_REVALIDATE_SECONDS = 86_400
const raceScoreCache = new Map<string, { at: number; entries: RaceEntry[] }>()
const sliceCache = new Map<string, { at: number; entries: RaceEntry[] }>()
const slicePending = new Map<string, Promise<RaceEntry[]>>()
const SCORE_COLUMNS = [
  "id",
  "date",
  "race_class",
  "venue",
  "surface",
  "distance",
  "sire",
  "horse",
  "broodmare_sire",
  "trainer",
  "jockey",
  "ride_streak",
  "gate",
  "running_style",
  "prev_finish",
  "interval",
  "distance_change",
  "track_condition",
  "last_3f",
  // impost は本番の race_entries に列が無い。SELECT に入れるとクエリ全体が失敗し、危険14項目がすべて0件になる。
  "popularity",
  "finish",
  "win_odds",
  "place_odds",
  "pci",
  "pci3",
  "rpci",
].join(",")

function scoreEntryFromRow(row: RaceRow): RaceEntry {
  const entry = raceEntryFromRow(row)
  const last3f = Number.isFinite(entry.last3f) && entry.last3f > 0 ? entry.last3f : 0
  return {
    ...entry,
    meetingDay: 1,
    fieldSize: 16,
    age: 3,
    bodyWeight: 460,
    weightDiff: 0,
    first3f: 0,
    last3f,
  }
}

const COURSE_SLICE_MAX_PAGES = 10

async function queryScoreSlice(
  applyFilter: (q: ReturnType<ReturnType<typeof createSupabase>["from"]>) => PromiseLike<{ data: unknown[] | null; error: unknown }>
) {
  try {
    const { data, error } = await applyFilter(createSupabase().from("race_entries"))
    if (error || !data) return [] as RaceRow[]
    return data as unknown as RaceRow[]
  } catch {
    return [] as RaceRow[]
  }
}

async function queryScoreSliceStrict(
  applyFilter: (q: ReturnType<ReturnType<typeof createSupabase>["from"]>) => PromiseLike<{ data: unknown[] | null; error: unknown }>
) {
  const { data, error } = await applyFilter(createSupabase().from("race_entries"))
  if (error || !data) throw new Error("score slice failed")
  return data as unknown as RaceRow[]
}

const readSireScoreRows = unstable_cache(
  async (day: string, sire: string, fromActor: string) =>
    queryScoreSliceStrict((table) =>
      table.select(SCORE_COLUMNS).eq("sire", sire).gte("date", fromActor).lt("date", day).gt("finish", 0).limit(1000)
    ),
  ["score-sire-v3"],
  { revalidate: HISTORY_REVALIDATE_SECONDS }
)

const readSireChunkRows = unstable_cache(
  async (day: string, siresKey: string, fromActor: string) => {
    const chunk = siresKey.split("\n").filter(Boolean)
    return queryScoreSliceStrict((table) =>
      table.select(SCORE_COLUMNS).in("sire", chunk).gte("date", fromActor).lt("date", day).gt("finish", 0).limit(1000)
    )
  },
  ["score-sire-chunk-v3"],
  { revalidate: HISTORY_REVALIDATE_SECONDS }
)

const readJockeyScoreRows = unstable_cache(
  async (day: string, variantsKey: string, fromActor: string) => {
    const variants = variantsKey.split("\n").filter(Boolean)
    return queryScoreSliceStrict((table) => {
      const base = table.select(SCORE_COLUMNS)
      const filtered = variants.length === 1 ? base.eq("jockey", variants[0]) : base.in("jockey", variants)
      return filtered.gte("date", fromActor).lt("date", day).gt("finish", 0).limit(1000)
    })
  },
  ["score-jockey-v3"],
  { revalidate: HISTORY_REVALIDATE_SECONDS }
)

const readJockeyChunkRows = unstable_cache(
  async (day: string, variantsKey: string, fromActor: string) => {
    const variants = variantsKey.split("\n").filter(Boolean)
    return queryScoreSliceStrict((table) =>
      table.select(SCORE_COLUMNS).in("jockey", variants).gte("date", fromActor).lt("date", day).gt("finish", 0).limit(1000)
    )
  },
  ["score-jockey-chunk-v3"],
  { revalidate: HISTORY_REVALIDATE_SECONDS }
)

async function sireRows(day: string, sire: string, fromActor: string) {
  try {
    return await readSireScoreRows(day, sire, fromActor)
  } catch {
    return queryScoreSlice((table) =>
      table.select(SCORE_COLUMNS).eq("sire", sire).gte("date", fromActor).lt("date", day).gt("finish", 0).limit(1000)
    )
  }
}

async function sireChunkRows(day: string, chunk: string[], fromActor: string) {
  const siresKey = [...chunk].sort().join("\n")
  try {
    return await readSireChunkRows(day, siresKey, fromActor)
  } catch {
    return queryScoreSlice((table) =>
      table.select(SCORE_COLUMNS).in("sire", chunk).gte("date", fromActor).lt("date", day).gt("finish", 0).limit(1000)
    )
  }
}

async function jockeyRows(day: string, variants: string[], fromActor: string) {
  const variantsKey = [...variants].sort().join("\n")
  try {
    return await readJockeyScoreRows(day, variantsKey, fromActor)
  } catch {
    return queryScoreSlice((table) => {
      const base = table.select(SCORE_COLUMNS)
      const filtered = variants.length === 1 ? base.eq("jockey", variants[0]) : base.in("jockey", variants)
      return filtered.gte("date", fromActor).lt("date", day).gt("finish", 0).limit(1000)
    })
  }
}

async function jockeyChunkRows(day: string, variants: string[], fromActor: string) {
  const variantsKey = [...variants].sort().join("\n")
  try {
    return await readJockeyChunkRows(day, variantsKey, fromActor)
  } catch {
    return queryScoreSlice((table) =>
      table.select(SCORE_COLUMNS).in("jockey", variants).gte("date", fromActor).lt("date", day).gt("finish", 0).limit(1000)
    )
  }
}

const COURSE_PAGE_WAVE = 4

/** 失敗はキャッシュしない。空配列の成功（そのページに走がない）だけを長期保持する。 */
async function fetchCoursePage(
  venue: string,
  surface: string,
  fromCourse: string,
  day: string,
  page: number
): Promise<RaceRow[]> {
  const start = page * PAGE_SIZE
  const supabase = createSupabase()
  const { data, error } = await supabase
    .from("race_entries")
    .select(SCORE_COLUMNS)
    .eq("venue", venue)
    .eq("surface", surface)
    .gte("date", fromCourse)
    .lt("date", day)
    .gt("finish", 0)
    .range(start, start + PAGE_SIZE - 1)
  if (error) {
    const message =
      typeof error === "object" && error && "message" in error ? String((error as { message: unknown }).message) : "course slice failed"
    throw new Error(message)
  }
  return (data ?? []) as unknown as RaceRow[]
}

const getCachedCoursePage = unstable_cache(
  async (venue: string, surface: string, fromCourse: string, day: string, page: number) =>
    fetchCoursePage(venue, surface, fromCourse, day, page),
  ["score-course-page-v3"],
  { revalidate: HISTORY_REVALIDATE_SECONDS }
)

/** 同競馬場・芝/ダートの直近2年全件をページングで取得（件数上限による集計偏りを防ぐ）。 */
async function queryCourseSlice(venue: string, surface: string, fromCourse: string, day: string): Promise<RaceRow[]> {
  const fetchPage = async (page: number) => {
    try {
      return await getCachedCoursePage(venue, surface, fromCourse, day, page)
    } catch {
      try {
        return await fetchCoursePage(venue, surface, fromCourse, day, page)
      } catch {
        return [] as RaceRow[]
      }
    }
  }
  const firstWaveSize = Math.min(6, COURSE_SLICE_MAX_PAGES)
  const firstWave = await Promise.all(Array.from({ length: firstWaveSize }, (_, page) => fetchPage(page)))
  const rows: RaceRow[] = []
  for (const chunk of firstWave) {
    rows.push(...chunk)
    if (chunk.length < PAGE_SIZE) return rows
  }
  for (let page = firstWaveSize; page < COURSE_SLICE_MAX_PAGES; ) {
    const count = Math.min(COURSE_PAGE_WAVE, COURSE_SLICE_MAX_PAGES - page)
    const chunks = await Promise.all(Array.from({ length: count }, (_, index) => fetchPage(page + index)))
    let done = false
    for (const chunk of chunks) {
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

/** コース・種牡馬・騎手の個別スライスを30分キャッシュ付きで取得（同一開催場の2R〜12Rで再利用しDB通信を激減させる）。 */
async function cachedSlice(key: string, fetcher: () => Promise<RaceRow[]>): Promise<RaceEntry[]> {
  const now = Date.now()
  const hit = sliceCache.get(key)
  if (hit && now - hit.at < SLICE_CACHE_MS) return hit.entries
  const inflight = slicePending.get(key)
  if (inflight) return inflight

  const task = fetcher()
    .then((rows) => {
      const entries = rows.map(scoreEntryFromRow)
      sliceCache.set(key, { at: Date.now(), entries })
      return entries
    })
    .catch(() => [] as RaceEntry[])
    .finally(() => {
      slicePending.delete(key)
    })

  slicePending.set(key, task)
  return task
}

/**
 * 開催場の直近2年コース成績を、出走表キャッシュの外で先に載せる。
 * 出走表の unstable_cache の中からだと内側のキャッシュが使われないため、ここで長期キャッシュを埋めてから計算する。
 */
export async function warmCourseHistory(
  races: { meetingDate: string; venue: string; surface: string }[]
): Promise<void> {
  const seen = new Set<string>()
  const tasks: Promise<unknown>[] = []
  for (const race of races) {
    const day = race.meetingDate.length === 10 ? race.meetingDate : ""
    if (!day || !race.venue || !race.surface) continue
    const key = `c|${day}|${race.venue}|${race.surface}`
    if (seen.has(key)) continue
    seen.add(key)
    const hit = sliceCache.get(key)
    if (hit && Date.now() - hit.at < SLICE_CACHE_MS) continue
    const fromCourse = addIsoDays(day, -730)
    tasks.push(cachedSlice(key, () => queryCourseSlice(race.venue, race.surface, fromCourse, day)))
  }
  if (tasks.length > 0) await Promise.all(tasks)
}

function dedupeEntries(lists: RaceEntry[][]): RaceEntry[] {
  const seen = new Set<string>()
  const entries: RaceEntry[] = []
  for (const list of lists) {
    for (const entry of list) {
      if (!entry.id || seen.has(entry.id)) continue
      seen.add(entry.id)
      entries.push(entry)
    }
  }
  return entries
}

/** 複数レース分のスコア計算に必要なコース・種牡馬・騎手スライスをバッチ取得＋個別キャッシュで高速共有する。 */
export async function loadScoreEntriesForRaces(
  races: {
    id: string
    meetingDate: string
    venue: string
    surface: string
    horses: { sire: string; jockey: string }[]
  }[]
): Promise<Map<string, RaceEntry[]>> {
  const resultMap = new Map<string, RaceEntry[]>()
  if (races.length === 0) return resultMap

  const now = Date.now()
  const courseKeys = new Set<string>()
  const missingSiresByDay = new Map<string, Set<string>>()
  const missingJockeysByDay = new Map<string, Map<string, Set<string>>>()

  const raceMetaList = races.map((race) => {
    const day = race.meetingDate.length === 10 ? race.meetingDate : ""
    const courseKey = day && race.venue && race.surface ? `c|${day}|${race.venue}|${race.surface}` : ""
    const sires = day ? uniqueNames(race.horses.map((h) => h.sire)) : []
    const jockeyCanonicals = new Set<string>()

    if (courseKey) {
      const hit = sliceCache.get(courseKey)
      if (!hit || now - hit.at >= SLICE_CACHE_MS) courseKeys.add(courseKey)
    }

    for (const s of sires) {
      const key = `s|${day}|${s}`
      const hit = sliceCache.get(key)
      if (!hit || now - hit.at >= SLICE_CACHE_MS) {
        const set = missingSiresByDay.get(day) ?? new Set<string>()
        set.add(s)
        missingSiresByDay.set(day, set)
      }
    }

    for (const rawJockey of uniqueNames(race.horses.map((h) => h.jockey))) {
      const canon = jockeyCanonicalKey(rawJockey)
      if (!canon) continue
      jockeyCanonicals.add(canon)
      const key = `j|${day}|${canon}`
      const hit = sliceCache.get(key)
      if (!hit || now - hit.at >= SLICE_CACHE_MS) {
        const dayMap = missingJockeysByDay.get(day) ?? new Map<string, Set<string>>()
        const variants = dayMap.get(canon) ?? new Set<string>()
        for (const v of jockeyQueryVariants(rawJockey)) variants.add(v)
        dayMap.set(canon, variants)
        missingJockeysByDay.set(day, dayMap)
      }
    }

    return { race, day, courseKey, sires, jockeyCanonicals: [...jockeyCanonicals] }
  })

  const tasks: Array<() => Promise<void>> = []

  // 1. コース別スライス（未キャッシュのみ・直近2年全件）
  for (const key of courseKeys) {
    const [, day, venue, surface] = key.split("|")
    const fromCourse = addIsoDays(day, -730)
    tasks.push(async () => {
      await cachedSlice(key, () => queryCourseSlice(venue, surface, fromCourse, day))
    })
  }

  // 2. 種牡馬別スライス（3頭まとめて取得し、1000行上限に達した組だけ個別取得にフォールバックして欠損ゼロと高速化を両立）
  for (const [day, sireSet] of missingSiresByDay) {
    const list = [...sireSet]
    const fromActor = addIsoDays(day, -480)
    for (let i = 0; i < list.length; i += 3) {
      const chunk = list.slice(i, i + 3)
      tasks.push(async () => {
        if (chunk.length === 1) {
          const sire = chunk[0]!
          await cachedSlice(`s|${day}|${sire}`, () => sireRows(day, sire, fromActor))
          return
        }
        const rows = await sireChunkRows(day, chunk, fromActor)
        if (rows.length < 1000) {
          const grouped = new Map<string, RaceEntry[]>()
          for (const s of chunk) grouped.set(s, [])
          for (const row of rows) {
            const entry = scoreEntryFromRow(row)
            const bucket = grouped.get(entry.sire)
            if (bucket) bucket.push(entry)
          }
          const stamped = Date.now()
          for (const [s, entries] of grouped) sliceCache.set(`s|${day}|${s}`, { at: stamped, entries })
        } else {
          await Promise.all(chunk.map((sire) => cachedSlice(`s|${day}|${sire}`, () => sireRows(day, sire, fromActor))))
        }
      })
    }
  }

  // 3. 騎手別スライス（2名まとめて取得し、1000行上限に達した組だけ個別取得にフォールバックして欠損ゼロと高速化を両立）
  for (const [day, jockeyMap] of missingJockeysByDay) {
    const list = [...jockeyMap.entries()]
    const fromActor = addIsoDays(day, -480)
    for (let i = 0; i < list.length; i += 2) {
      const chunk = list.slice(i, i + 2)
      tasks.push(async () => {
        if (chunk.length === 1) {
          const [canon, variantSet] = chunk[0]!
          const variants = [...variantSet]
          await cachedSlice(`j|${day}|${canon}`, () => jockeyRows(day, variants, fromActor))
          return
        }
        const allVariants = [...new Set(chunk.flatMap(([, set]) => [...set]))]
        const rows = await jockeyChunkRows(day, allVariants, fromActor)
        if (rows.length < 1000) {
          const grouped = new Map<string, RaceEntry[]>()
          for (const [canon] of chunk) grouped.set(canon, [])
          for (const row of rows) {
            const entry = scoreEntryFromRow(row)
            const canon = jockeyCanonicalKey(entry.jockey)
            const bucket = grouped.get(canon)
            if (bucket) bucket.push(entry)
          }
          const stamped = Date.now()
          for (const [canon, entries] of grouped) sliceCache.set(`j|${day}|${canon}`, { at: stamped, entries })
        } else {
          await Promise.all(
            chunk.map(([canon, variantSet]) => {
              const variants = [...variantSet]
              return cachedSlice(`j|${day}|${canon}`, () => jockeyRows(day, variants, fromActor))
            })
          )
        }
      })
    }
  }

  await mapPool(tasks, 16, (run) => run())

  const stamped = Date.now()
  for (const meta of raceMetaList) {
    const lists: RaceEntry[][] = []
    if (meta.courseKey) {
      const hit = sliceCache.get(meta.courseKey)
      if (hit) lists.push(hit.entries)
    }
    for (const s of meta.sires) {
      const hit = sliceCache.get(`s|${meta.day}|${s}`)
      if (hit) lists.push(hit.entries)
    }
    for (const canon of meta.jockeyCanonicals) {
      const hit = sliceCache.get(`j|${meta.day}|${canon}`)
      if (hit) lists.push(hit.entries)
    }
    const merged = dedupeEntries(lists)
    raceScoreCache.set(meta.race.id, { at: stamped, entries: merged })
    resultMap.set(meta.race.id, merged)
  }

  return resultMap
}

/** 1レース分の出走表スコア・波乱度判定に必要な過去成績（コース・種牡馬・騎手）をスライスキャッシュ＋並列取得する。 */
export async function loadRaceScoreEntries(race: {
  id: string
  meetingDate: string
  venue: string
  surface: string
  horses: { sire: string; jockey: string }[]
}): Promise<RaceEntry[]> {
  const now = Date.now()
  const hit = raceScoreCache.get(race.id)
  if (hit && now - hit.at < SCORE_CACHE_MS) return hit.entries
  const map = await loadScoreEntriesForRaces([race])
  return map.get(race.id) ?? []
}

export type JockeyRideSample = { starts: number; winRate: number }

const jockeySampleCache = new Map<string, { at: number; sample: JockeyRideSample }>()

async function countJockeyStarts(variants: string[], from: string, day: string, winsOnly: boolean) {
  if (variants.length === 0) return null
  const supabase = createSupabase()
  let query = supabase
    .from("race_entries")
    .select("id", { count: "exact", head: true })
    .gte("date", from)
    .lt("date", day)
    .gt("finish", 0)
  query = variants.length === 1 ? query.eq("jockey", variants[0]!) : query.in("jockey", variants)
  if (winsOnly) query = query.eq("finish", 1)
  const { count, error } = await query
  if (error || count === null) return null
  return count
}

/** レース当日より前の直近5年。鞍上の勝率差は、この通算騎乗数と勝率で見る。 */
async function countJockeySample(day: string, raw: string): Promise<JockeyRideSample | null> {
  const variants = jockeyQueryVariants(raw)
  if (!day || variants.length === 0) return null
  const from = yearsAgo(day, 5)
  const [starts, wins] = await Promise.all([
    countJockeyStarts(variants, from, day, false),
    countJockeyStarts(variants, from, day, true),
  ])
  if (starts === null || wins === null) return null
  return { starts, winRate: starts ? (wins / starts) * 100 : 0 }
}

const jockeySamplePending = new Map<string, Promise<JockeyRideSample | null>>()

const readCachedJockeySample = unstable_cache(
  async (day: string, raw: string) => {
    const sample = await countJockeySample(day, raw)
    if (!sample) throw new Error("jockey sample unavailable")
    return sample
  },
  ["jockey-ride-sample-v1"],
  { revalidate: HISTORY_REVALIDATE_SECONDS }
)

async function loadOneJockeySample(day: string, canon: string, raw: string): Promise<JockeyRideSample | null> {
  const key = `${day}|${canon}`
  const hit = jockeySampleCache.get(key)
  if (hit && Date.now() - hit.at < SLICE_CACHE_MS) return hit.sample
  const pending = jockeySamplePending.get(key)
  if (pending) return pending
  const task = (async () => {
    try {
      return await readCachedJockeySample(day, raw)
    } catch {
      return countJockeySample(day, raw)
    }
  })()
  jockeySamplePending.set(key, task)
  try {
    const sample = await task
    if (sample) jockeySampleCache.set(key, { at: Date.now(), sample })
    return sample
  } finally {
    if (jockeySamplePending.get(key) === task) jockeySamplePending.delete(key)
  }
}

export async function loadJockeyRideSampleMap(day: string, names: string[]) {
  const result = new Map<string, JockeyRideSample>()
  if (!day || names.length === 0) return result
  const pending: { canon: string; raw: string }[] = []
  const seen = new Set<string>()
  for (const raw of names) {
    const canon = jockeyCanonicalKey(raw)
    if (!canon || seen.has(canon)) continue
    seen.add(canon)
    pending.push({ canon, raw })
  }
  await mapPool(pending, Math.max(pending.length, 1), async ({ canon, raw }) => {
    const sample = await loadOneJockeySample(day, canon, raw)
    if (!sample) return
    result.set(canon, sample)
  })
  return result
}

/** 注目馬10選用。出走表と同じ一括スライスを使い、別クエリで二重計算しない。 */
export async function loadSpotlightScoreMap(
  races: {
    id: string
    meetingDate: string
    venue: string
    surface: string
    horses: { sire: string; jockey: string }[]
  }[]
): Promise<Map<string, RaceEntry[]>> {
  return loadScoreEntriesForRaces(races)
}

/** 後方互換用：全レースの注目馬スコア計算用過去成績を1配列で返す。 */
export async function loadSpotlightScoreEntries(
  races: {
    id?: string
    meetingDate: string
    venue: string
    surface: string
    horses: { sire: string; jockey: string }[]
  }[]
): Promise<RaceEntry[]> {
  const normalized = races.map((r, i) => ({
    ...r,
    id: r.id ?? `${r.meetingDate}|${r.venue}|${i}`,
  }))
  const map = await loadSpotlightScoreMap(normalized)
  return dedupeEntries([...map.values()])
}

import "server-only"

import {
  buildCareerStarts,
  type CareerEntryRow,
  type CareerOpponentRow,
  type CareerStart,
} from "@/lib/career-table"
import { readCareerTableSnapshot } from "@/lib/career-table-snapshot"
import { createServerSupabase } from "@/lib/supabase-server"

const CAREER_DB_FETCH_TIMEOUT_MS = 8_000
const CAREER_OPPONENT_TIMEOUT_MS = 4_000
const BUSY_ERROR_MESSAGE = "現在データベースが混み合っています。少し時間をおいて再度お試しください。"

function withTimeoutReject<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timeout`)), ms)
    promise.then(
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

function withTimeoutFallback<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(fallback)
      }
    )
  })
}

export function formatCareerTableErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "")
  if (!raw || /522|520|524|502|503|504|timeout|abort|fetch failed|network|error code/i.test(raw)) {
    return BUSY_ERROR_MESSAGE
  }
  return raw
}

const CORE_COLUMNS = [
  "id",
  "date",
  "race_name",
  "race_class",
  "age",
  "horse",
  "venue",
  "surface",
  "distance",
  "direction",
  "loop",
  "field_size",
  "gate",
  "finish",
  "popularity",
  "finish_time_sec",
  "jockey",
  "body_weight",
  "weight_diff",
  "track_condition",
  "last_3f",
  "prev_finish",
  "prev_margin_sec",
  "prev_margin_label",
]

const LOCAL_COLUMNS = [
  "id",
  "date",
  "venue",
  "race_name",
  "grade_code",
  "horse",
  "surface",
  "distance",
  "direction",
  "field_size",
  "gate",
  "horse_number",
  "finish",
  "popularity",
  "finish_time_sec",
  "time_diff_sec",
  "jockey",
  "impost",
  "body_weight",
  "weight_diff",
  "track_condition",
  "last_3f",
  "opponent",
].join(",")

const BASE_COLUMNS_WITH_IMPOST = [...CORE_COLUMNS, "impost"].join(",")
const BASE_COLUMNS_CORE = CORE_COLUMNS.join(",")

const OPPONENT_COLUMNS = "date,venue,race_name,surface,distance,horse,finish,finish_time_sec"
const FETCH_LIMIT = 16

type Row = Record<string, unknown>

function text(row: Row, key: string) {
  const value = row[key]
  return value === null || value === undefined ? "" : String(value).trim()
}

function optionalNum(row: Row, key: string) {
  const value = row[key]
  if (value === null || value === undefined || value === "") return null
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function positiveInt(value: number | null, max: number) {
  if (value === null || !Number.isInteger(value) || value <= 0 || value > max) return null
  return value
}

function entryFromRow(row: Row): CareerEntryRow | null {
  const date = text(row, "date").slice(0, 10)
  const finish = optionalNum(row, "finish")
  const horse = text(row, "horse")
  if (!horse || date.length !== 10 || finish === null || finish <= 0) return null
  const distance = optionalNum(row, "distance") ?? 0
  const last3f = optionalNum(row, "last_3f")
  const body = optionalNum(row, "body_weight")
  const age = positiveInt(optionalNum(row, "age"), 20)
  return {
    id: text(row, "id"),
    date,
    raceName: text(row, "race_name"),
    raceClass: text(row, "race_class"),
    age,
    isLocal: false,
    horse,
    venue: text(row, "venue"),
    surface: text(row, "surface"),
    distance: distance > 0 ? distance : 0,
    direction: text(row, "direction"),
    loop: text(row, "loop"),
    fieldSize: positiveInt(optionalNum(row, "field_size"), 18),
    gate: positiveInt(optionalNum(row, "gate"), 8),
    finish,
    popularity: positiveInt(optionalNum(row, "popularity"), 18),
    timeSec: optionalNum(row, "finish_time_sec"),
    jockey: text(row, "jockey"),
    impost: impostKg(optionalNum(row, "impost")),
    bodyWeight: body !== null && body >= 300 && body <= 600 ? Math.round(body) : null,
    weightDiff: body !== null && body >= 300 && body <= 600 ? optionalNum(row, "weight_diff") : null,
    going: text(row, "track_condition"),
    last3f: last3f !== null && last3f >= 20 && last3f <= 60 ? last3f : null,
    prevFinish: positiveInt(optionalNum(row, "prev_finish"), 18),
    prevMarginLabel: text(row, "prev_margin_label"),
    prevMarginSec: optionalNum(row, "prev_margin_sec"),
  }
}

function localEntryFromRow(row: Row): CareerEntryRow | null {
  const date = text(row, "date").slice(0, 10)
  const finish = optionalNum(row, "finish")
  const horse = text(row, "horse")
  if (!horse || date.length !== 10 || finish === null || finish <= 0) return null
  const distance = optionalNum(row, "distance") ?? 0
  const last3f = optionalNum(row, "last_3f")
  const body = optionalNum(row, "body_weight")
  return {
    id: text(row, "id"),
    date,
    raceName: text(row, "race_name"),
    raceClass: "地方",
    gradeCode: text(row, "grade_code"),
    isLocal: true,
    horseNumber: positiveInt(optionalNum(row, "horse_number"), 18),
    opponentName: text(row, "opponent"),
    timeDiffSec: optionalNum(row, "time_diff_sec"),
    horse,
    venue: text(row, "venue"),
    surface: text(row, "surface"),
    distance: distance > 0 ? distance : 0,
    direction: text(row, "direction"),
    loop: "",
    fieldSize: positiveInt(optionalNum(row, "field_size"), 18),
    gate: positiveInt(optionalNum(row, "gate"), 8),
    finish,
    popularity: positiveInt(optionalNum(row, "popularity"), 18),
    timeSec: optionalNum(row, "finish_time_sec"),
    jockey: text(row, "jockey"),
    impost: impostKg(optionalNum(row, "impost")),
    bodyWeight: body !== null && body >= 300 && body <= 600 ? Math.round(body) : null,
    weightDiff: body !== null && body >= 300 && body <= 600 ? optionalNum(row, "weight_diff") : null,
    going: text(row, "track_condition"),
    last3f: last3f !== null && last3f >= 20 && last3f <= 60 ? last3f : null,
    prevFinish: null,
    prevMarginLabel: "",
    prevMarginSec: null,
  }
}

function opponentFromRow(row: Row): CareerOpponentRow | null {
  const date = text(row, "date").slice(0, 10)
  const finish = optionalNum(row, "finish")
  const horse = text(row, "horse")
  if (!horse || date.length !== 10 || (finish !== 1 && finish !== 2)) return null
  return {
    date,
    venue: text(row, "venue"),
    raceName: text(row, "race_name"),
    surface: text(row, "surface"),
    distance: optionalNum(row, "distance") ?? 0,
    horse,
    finish,
    timeSec: optionalNum(row, "finish_time_sec"),
  }
}

function impostKg(value: number | null) {
  if (value === null || !Number.isFinite(value) || value <= 0 || value > 70) return null
  return value
}

async function readHorseRows(name: string, through: string) {
  const supabase = createServerSupabase()
  const build = (columns: string) => {
    let query = supabase
      .from("race_entries")
      .select(columns)
      .eq("horse", name)
      .gt("finish", 0)
      .order("date", { ascending: false })
      .order("id", { ascending: false })
      .limit(FETCH_LIMIT)
    if (through) query = query.lte("date", through)
    return query
  }
  let result = await withTimeoutReject(
    Promise.resolve(build(BASE_COLUMNS_WITH_IMPOST)),
    CAREER_DB_FETCH_TIMEOUT_MS,
    "career jra"
  )
  if (result.error && /impost/i.test(result.error.message)) {
    result = await withTimeoutReject(
      Promise.resolve(build(BASE_COLUMNS_CORE)),
      CAREER_DB_FETCH_TIMEOUT_MS,
      "career jra core"
    )
  }
  if (result.error) throw new Error(result.error.message || "career table failed")
  return (result.data ?? []) as unknown as Row[]
}

async function readOpponents(entries: CareerEntryRow[]) {
  if (entries.length === 0) return [] as CareerOpponentRow[]
  const dates = [...new Set(entries.map((row) => row.date))]
  const venues = [...new Set(entries.map((row) => row.venue).filter(Boolean))]
  const supabase = createServerSupabase()
  let query = supabase.from("race_entries").select(OPPONENT_COLUMNS).in("date", dates).in("finish", [1, 2]).limit(1000)
  if (venues.length > 0) query = query.in("venue", venues)
  const { data, error } = await withTimeoutFallback(
    Promise.resolve(query),
    CAREER_OPPONENT_TIMEOUT_MS,
    { data: null, error: new Error("opponent timeout") } as { data: unknown[] | null; error: unknown }
  )
  if (error || !data) return [] as CareerOpponentRow[]
  const rows: CareerOpponentRow[] = []
  for (const item of data as unknown as Row[]) {
    const parsed = opponentFromRow(item)
    if (parsed) rows.push(parsed)
  }
  return rows
}

async function readLocalHorseRows(name: string, through: string): Promise<Row[]> {
  try {
    const supabase = createServerSupabase()
    let query = supabase
      .from("career_local_starts")
      .select(LOCAL_COLUMNS)
      .eq("horse", name)
      .gt("finish", 0)
      .order("date", { ascending: false })
      .order("id", { ascending: false })
      .limit(FETCH_LIMIT)
    if (through) query = query.lte("date", through)
    const { data, error } = await withTimeoutFallback(
      Promise.resolve(query),
      CAREER_DB_FETCH_TIMEOUT_MS,
      { data: null, error: new Error("local timeout") } as { data: unknown[] | null; error: unknown }
    )
    if (error || !data) return []
    return data as unknown as Row[]
  } catch {
    return []
  }
}

export type CareerTableLoadResult = {
  starts: CareerStart[]
  fromFallback: boolean
}

/** 表示専用。評価用の過去走取得とは別クエリで、1頭の確定成績（JRA中央＋地方）を新しい順に最大10件返す。 */
export async function loadCareerTableWithMeta(name: string, through: string): Promise<CareerTableLoadResult> {
  const horse = name.trim()
  if (!horse) return { starts: [], fromFallback: false }
  try {
    const [jraRows, localRows] = await Promise.all([
      readHorseRows(horse, through),
      readLocalHorseRows(horse, through),
    ])
    const jraEntries = jraRows.map(entryFromRow).filter((row): row is CareerEntryRow => row !== null)
    const localEntries = localRows.map(localEntryFromRow).filter((row): row is CareerEntryRow => row !== null)
    const entries = [...jraEntries, ...localEntries]
    if (entries.length === 0) {
      const snapshot = readCareerTableSnapshot(horse, through)
      if (snapshot && snapshot.length > 0) {
        return { starts: snapshot, fromFallback: true }
      }
      return { starts: [], fromFallback: false }
    }
    const limited = buildCareerStarts(entries, [])
    const jraLimited = limited.filter((start) => !start.isLocal)
    const opponents = await readOpponents(
      jraLimited.map((start) => ({
        id: "",
        date: start.date,
        raceName: start.raceName,
        horse: horse,
        venue: start.venue,
        surface: start.surface,
        distance: start.distance ?? 0,
        direction: start.direction,
        loop: start.loop,
        fieldSize: start.fieldSize,
        gate: start.gate,
        finish: start.finish,
        popularity: start.popularity,
        timeSec: start.timeSec,
        jockey: start.jockey,
        impost: start.impost,
        bodyWeight: start.bodyWeight,
        weightDiff: start.weightDiff,
        going: start.going,
        last3f: start.last3f,
        prevFinish: null,
        prevMarginLabel: "",
        prevMarginSec: null,
      }))
    )
    return { starts: buildCareerStarts(entries, opponents), fromFallback: false }
  } catch (error) {
    const snapshot = readCareerTableSnapshot(horse, through)
    if (snapshot && snapshot.length > 0) {
      return { starts: snapshot, fromFallback: true }
    }
    throw new Error(formatCareerTableErrorMessage(error))
  }
}

/** 表示専用。評価用の過去走取得とは別クエリで、1頭の確定成績（JRA中央＋地方）を新しい順に最大10件返す。 */
export async function loadCareerTable(name: string, through: string): Promise<CareerStart[]> {
  const result = await loadCareerTableWithMeta(name, through)
  return result.starts
}

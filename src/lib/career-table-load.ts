import "server-only"

import {
  buildCareerStarts,
  type CareerEntryRow,
  type CareerOpponentRow,
  type CareerStart,
} from "@/lib/career-table"
import { createServerSupabase } from "@/lib/supabase-server"

const BASE_COLUMNS = [
  "id",
  "date",
  "race_name",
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
].join(",")

const START_COLUMNS = `${BASE_COLUMNS},impost`
const OPPONENT_COLUMNS = "date,venue,race_name,surface,distance,horse,finish"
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

function missingColumn(error: unknown, column: string) {
  const message = error instanceof Error ? error.message : String(error ?? "")
  return new RegExp(column, "i").test(message) && /column|schema cache|does not exist|PGRST204/i.test(message)
}

function entryFromRow(row: Row): CareerEntryRow | null {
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
    impost: optionalNum(row, "impost"),
    bodyWeight: body !== null && body >= 300 && body <= 600 ? Math.round(body) : null,
    weightDiff: body !== null && body >= 300 && body <= 600 ? optionalNum(row, "weight_diff") : null,
    going: text(row, "track_condition"),
    last3f: last3f !== null && last3f >= 20 && last3f <= 60 ? last3f : null,
    prevFinish: positiveInt(optionalNum(row, "prev_finish"), 18),
    prevMarginLabel: text(row, "prev_margin_label"),
    prevMarginSec: optionalNum(row, "prev_margin_sec"),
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
  }
}

async function readHorseRows(name: string, through: string) {
  const supabase = createServerSupabase()
  const run = (columns: string) => {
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
  const withImpost = await run(START_COLUMNS)
  if (!withImpost.error) return (withImpost.data ?? []) as unknown as Row[]
  if (!missingColumn(withImpost.error, "impost")) {
    throw new Error(withImpost.error.message || "career table failed")
  }
  const plain = await run(BASE_COLUMNS)
  if (plain.error) throw new Error(plain.error.message || "career table failed")
  return (plain.data ?? []) as unknown as Row[]
}

async function readOpponents(entries: CareerEntryRow[]) {
  if (entries.length === 0) return [] as CareerOpponentRow[]
  const dates = [...new Set(entries.map((row) => row.date))]
  const venues = [...new Set(entries.map((row) => row.venue).filter(Boolean))]
  const supabase = createServerSupabase()
  let query = supabase.from("race_entries").select(OPPONENT_COLUMNS).in("date", dates).in("finish", [1, 2]).limit(1000)
  if (venues.length > 0) query = query.in("venue", venues)
  const { data, error } = await query
  if (error || !data) return [] as CareerOpponentRow[]
  const rows: CareerOpponentRow[] = []
  for (const item of data as unknown as Row[]) {
    const parsed = opponentFromRow(item)
    if (parsed) rows.push(parsed)
  }
  return rows
}

/** 表示専用。評価用の過去走取得とは別クエリで、1頭の確定成績を新しい順に最大10件返す。 */
export async function loadCareerTable(name: string, through: string): Promise<CareerStart[]> {
  const horse = name.trim()
  if (!horse) return []
  const rows = await readHorseRows(horse, through)
  const entries = rows.map(entryFromRow).filter((row): row is CareerEntryRow => row !== null)
  const limited = buildCareerStarts(entries, [])
  const opponents = await readOpponents(
    limited.map((start) => ({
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
  return buildCareerStarts(entries, opponents)
}

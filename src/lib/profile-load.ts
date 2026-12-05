import "server-only"
import { canonicalSurface } from "@/lib/courses"
import { buildCourseReport, buildJockeyReport, type CourseReport, type JockeyReport, type SlimStart } from "@/lib/profile-agg"
import { raceKeyFromId } from "@/lib/speed-rank"
import { fillSpeedRanks } from "@/lib/speed-book"
import { createServerSupabase } from "@/lib/supabase-server"
import { todayInTokyo, yearsAgo } from "@/lib/window"

const PAGE_SIZE = 1000
const PAGE_LIMIT = 20
const TTL_MS = 10 * 60 * 1000
const COLUMNS = "id, date, horse, finish, win_odds, place_odds, gate, running_style, popularity, race_class, prev_finish, weight_diff, jockey, sire, venue, surface, distance"

type CacheEntry<T> = { at: number; body: T }

const jockeyCache = new Map<string, CacheEntry<JockeyReport>>()
const courseCache = new Map<string, CacheEntry<CourseReport>>()

function finite(value: unknown) {
  const number = typeof value === "number" ? value : Number(value)
  return Number.isFinite(number) ? number : 0
}

function optionalFinite(value: unknown) {
  if (value === null || value === undefined || value === "") return null
  const number = typeof value === "number" ? value : Number(value)
  return Number.isFinite(number) ? number : null
}

function slim(row: Record<string, unknown>): SlimStart | null {
  const finish = finite(row.finish)
  if (finish <= 0) return null
  const id = String(row.id ?? "")
  return {
    id,
    date: String(row.date ?? "").slice(0, 10),
    horse: String(row.horse ?? "").trim(),
    raceKey: raceKeyFromId(id),
    speedRank: "",
    finish,
    winOdds: finite(row.win_odds),
    placeOdds: finite(row.place_odds),
    gate: finite(row.gate),
    runningStyle: String(row.running_style ?? ""),
    popularity: finite(row.popularity),
    raceClass: String(row.race_class ?? ""),
    prevFinish: optionalFinite(row.prev_finish),
    weightDiff: finite(row.weight_diff),
    jockey: String(row.jockey ?? ""),
    sire: String(row.sire ?? ""),
    venue: String(row.venue ?? ""),
    surface: canonicalSurface(String(row.surface ?? "")) || String(row.surface ?? ""),
    distance: finite(row.distance),
  }
}

async function readPages(apply: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>) {
  const rows: SlimStart[] = []
  let truncated = false
  for (let page = 0; page < PAGE_LIMIT; page += 1) {
    const start = page * PAGE_SIZE
    let result = await apply(start, start + PAGE_SIZE - 1)
    if (result.error) result = await apply(start, start + PAGE_SIZE - 1)
    if (result.error) throw new Error(result.error.message)
    const chunk = result.data ?? []
    for (const row of chunk) {
      if (!row || typeof row !== "object") continue
      const parsed = slim(row as Record<string, unknown>)
      if (parsed) rows.push(parsed)
    }
    if (chunk.length < PAGE_SIZE) return { rows, truncated }
    if (page === PAGE_LIMIT - 1) truncated = true
  }
  return { rows, truncated }
}

function span() {
  const to = todayInTokyo()
  return { from: yearsAgo(to, 5), to }
}

export async function loadJockeyReport(name: string): Promise<JockeyReport> {
  const { from, to } = span()
  const key = `${name}|${from}|v4`
  const cached = jockeyCache.get(key)
  if (cached && Date.now() - cached.at < TTL_MS) return cached.body
  const supabase = createServerSupabase()
  const loaded = await readPages((start, end) =>
    supabase
      .from("race_entries")
      .select(COLUMNS)
      .eq("jockey", name)
      .gte("date", from)
      .lte("date", to)
      .gt("finish", 0)
      .order("id", { ascending: true })
      .range(start, end)
  )
  const speedRankReady = await fillSpeedRanks(loaded.rows, "jockey")
  const body = buildJockeyReport(name, loaded.rows, from, to, loaded.truncated, speedRankReady)
  jockeyCache.set(key, { at: Date.now(), body })
  return body
}

export async function loadCourseReport(venue: string, surface: string, distance: number): Promise<CourseReport> {
  const { from, to } = span()
  const key = `${venue}|${surface}|${distance}|${from}|v4`
  const cached = courseCache.get(key)
  if (cached && Date.now() - cached.at < TTL_MS) return cached.body
  const supabase = createServerSupabase()
  const loaded = await readPages((start, end) =>
    supabase
      .from("race_entries")
      .select(COLUMNS)
      .eq("venue", venue)
      .eq("surface", surface)
      .eq("distance", distance)
      .gte("date", from)
      .lte("date", to)
      .gt("finish", 0)
      .order("id", { ascending: true })
      .range(start, end)
  )
  const speedRankReady = await fillSpeedRanks(loaded.rows, "course")
  const body = buildCourseReport(venue, surface, distance, loaded.rows, from, to, loaded.truncated, speedRankReady)
  courseCache.set(key, { at: Date.now(), body })
  return body
}

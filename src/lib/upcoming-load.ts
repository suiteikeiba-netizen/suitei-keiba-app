import { attachHorseForm } from "@/lib/horse-form-load"
import { createServerSupabase as createSupabase } from "@/lib/supabase-server"
import { isGradedRace } from "@/lib/stakes"
import {
  canonicalGoing,
  type Direction,
  type Surface,
  type TrackCondition,
  type Venue,
} from "@/lib/types"
import {
  confirmedPayoutsOf,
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

const UPCOMING_OPTIONAL = [
  "body_weight",
  "body_weight_diff",
  "cushion_value",
  "is_scratched",
  "moisture_content",
  "going_turf",
  "going_dirt",
  "moisture",
  "prev_impost",
  "layoff_starts",
  "layoff_places",
  "payouts",
] as const

const SUMMARY_BASE = [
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
] as const

const SUMMARY_OPTIONAL = [
  "cushion_value",
  "going_turf",
  "going_dirt",
  "moisture",
  "moisture_content",
  "payouts",
] as const

const PAGE_SIZE = 1000
const MAX_PAGES = 8
const LIVE_CARD_FROM = "2026-12-01"
const LOOKAHEAD_DAYS = 14
const SERVER_CACHE_MS = 60 * 1000

const raceServerCache = new Map<string, { at: number; race: UpcomingRace | null }>()
const raceServerPending = new Map<string, Promise<UpcomingRace | null>>()
let summariesServerCache: { at: number; races: UpcomingRace[]; source: "database" | "sample" } | null = null
let summariesServerPending: Promise<{ races: UpcomingRace[]; source: "database" | "sample" }> | null = null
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

function optionalNum(row: Record<string, unknown>, key: string) {
  const value = row[key]
  if (value === null || value === undefined || value === "") return null
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function goingOf(value: string): TrackCondition | null {
  if (!value) return null
  const going = canonicalGoing(value)
  return going === "良" || going === "稍重" || going === "重" || going === "不良" ? going : null
}

function summariesFromRows(rows: Record<string, unknown>[]): UpcomingRace[] {
  const groups = new Map<string, UpcomingRace>()
  for (const row of rows) {
    const id = String(row.race_id ?? "")
    if (!id) continue
    const label = String(row.race_label ?? "")
    const meta = raceMeta(id, label)
    const race = groups.get(id) ?? {
      id,
      label,
      meetingDate: meta.meetingDate,
      postTime: meta.postTime,
      raceName: meta.raceName,
      venue: String(row.venue ?? "") as Venue,
      raceNo: Number(row.race_no ?? 0),
      surface: String(row.surface ?? "") as Surface,
      distance: Number(row.distance ?? 0),
      direction: String(row.direction ?? "") as Direction,
      trackCondition: canonicalGoing(String(row.track_condition ?? "")),
      goingTurf: goingOf(String(row.going_turf ?? "")),
      goingDirt: goingOf(String(row.going_dirt ?? "")),
      cushionValue: optionalNum(row, "cushion_value"),
      moisture: optionalNum(row, "moisture") ?? optionalNum(row, "moisture_content"),
      payouts: null,
      horses: [],
    }
    if (!race.goingTurf) race.goingTurf = goingOf(String(row.going_turf ?? ""))
    if (!race.goingDirt) race.goingDirt = goingOf(String(row.going_dirt ?? ""))
    if (race.cushionValue === null) race.cushionValue = optionalNum(row, "cushion_value")
    if (race.moisture === null) race.moisture = optionalNum(row, "moisture") ?? optionalNum(row, "moisture_content")
    if (!race.payouts) race.payouts = confirmedPayoutsOf(row.payouts)

    const num = Number(row.horse_number ?? 0)
    const gate = Number(row.gate ?? 1)
    if (num > 0) {
      race.horses.push({
        gate,
        number: num,
        name: "",
        sex: "牡",
        age: 3,
        impost: 56,
        jockey: "",
        trainer: "",
        sire: "",
        prevFinish: null,
        bestCourseTimeSec: null,
        bestCourseGoing: null,
        prevMarginSec: null,
        prevMarginLabel: null,
        prevPci: null,
        runningStyle: "先行",
        interval: "中2週",
        rideStreak: "テン乗り",
        prevSpeedIndex: null,
        distanceChange: "同距離",
        popularity: 0,
        winOdds: 0,
        bodyWeight: null,
        bodyWeightDiff: null,
        scratched: false,
        prevImpost: null,
        layoffStarts: null,
        layoffPlaces: null,
      })
    }
    groups.set(id, race)
  }
  return [...groups.values()].map((race) => ({
    ...race,
    horses: [...race.horses].sort((a, b) => a.number - b.number),
  }))
}

/** 1レース分だけ読む。対象16頭前後の過去走のみをインデックスで高速取得する。 */
export async function loadUpcomingRace(raceId: string): Promise<UpcomingRace | null> {
  if (!RACE_ID.test(raceId)) return null
  const now = Date.now()
  const hit = raceServerCache.get(raceId)
  if (hit && now - hit.at < SERVER_CACHE_MS) return hit.race
  const inflight = raceServerPending.get(raceId)
  if (inflight) return inflight

  const task = (async (): Promise<UpcomingRace | null> => {
    try {
      const supabase = createSupabase()
      let columns: string[] = [...UPCOMING_BASE, ...UPCOMING_OPTIONAL]
      for (let attempt = 0; attempt < UPCOMING_OPTIONAL.length + 1; attempt += 1) {
        const result = await supabase
          .from("upcoming_races")
          .select(columns.join(","))
          .eq("race_id", raceId)
          .order("horse_number", { ascending: true })
          .limit(80)
        if (!result.error) {
          const races = await attachHorseForm(racesFromRows((result.data ?? []) as unknown as Record<string, unknown>[]))
          const race = races[0] ?? null
          raceServerCache.set(raceId, { at: Date.now(), race })
          return race
        }
        const missing = missingColumn(result.error.message)
        if (!missing || !columns.includes(missing)) break
        columns = columns.filter((column) => column !== missing)
      }
      return null
    } catch {
      return null
    }
  })().finally(() => {
    raceServerPending.delete(raceId)
  })

  raceServerPending.set(raceId, task)
  return task
}

/** 開催週の全レースのタブ・ナビ用軽量メタデータを取得。過去成績集計を一切行わないため高速。 */
export async function loadUpcomingRaceSummaries(): Promise<{ races: UpcomingRace[]; source: "database" | "sample" }> {
  const now = Date.now()
  if (summariesServerCache && now - summariesServerCache.at < SERVER_CACHE_MS) {
    return summariesServerCache
  }
  if (summariesServerPending) return summariesServerPending

  summariesServerPending = (async () => {
    try {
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
      if (nearest.error || !nearest.data?.race_id) return { races: [], source: "database" as const }
      const meetingDate = meetingDateOf(String(nearest.data.race_id))
      if (!meetingDate) return { races: [], source: "database" as const }
      const weekEnd = addIsoDays(meetingDate, 7)

      let columns: string[] = [...SUMMARY_BASE, ...SUMMARY_OPTIONAL]
      const rows: Record<string, unknown>[] = []
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const from = page * PAGE_SIZE
        let data: unknown[] | null = null
        let failed = false
        for (let attempt = 0; attempt < SUMMARY_OPTIONAL.length + 1; attempt += 1) {
          const result = await supabase
            .from("upcoming_races")
            .select(columns.join(","))
            .gte("race_id", meetingDate)
            .lt("race_id", weekEnd)
            .order("race_id", { ascending: true })
            .order("horse_number", { ascending: true })
            .range(from, from + PAGE_SIZE - 1)
          if (!result.error) {
            data = result.data ?? []
            break
          }
          const missing = missingColumn(result.error.message)
          if (!missing || !columns.includes(missing)) {
            failed = true
            break
          }
          columns = columns.filter((col) => col !== missing)
        }
        if (failed || !data) return { races: [], source: "database" as const }
        rows.push(...(data as Record<string, unknown>[]))
        if (data.length < PAGE_SIZE) break
      }
      const result = { races: summariesFromRows(rows), source: "database" as const }
      summariesServerCache = { at: Date.now(), ...result }
      return result
    } catch {
      return { races: [], source: "database" as const }
    }
  })().finally(() => {
    summariesServerPending = null
  })

  return summariesServerPending
}

/** 初回アクセス用：全レースのメタデータと、最初に開く1レース（対象16頭前後）の詳細をまとめて返す。 */
export async function loadUpcomingInitialBundle(targetRaceId?: string | null): Promise<{
  races: UpcomingRace[]
  initialRace: UpcomingRace | null
  source: "database" | "sample"
  error: string | null
}> {
  const summaries = await loadUpcomingRaceSummaries()
  if (summaries.races.length === 0) {
    return { races: [], initialRace: null, source: summaries.source, error: null }
  }

  let targetId = ""
  if (targetRaceId && summaries.races.some((r) => r.id === targetRaceId)) {
    targetId = targetRaceId
  } else {
    const graded = summaries.races.find((r) => isGradedRace(r.raceName))
    targetId = graded ? graded.id : (summaries.races[0]?.id ?? "")
  }

  const initialRace = targetId ? await loadUpcomingRace(targetId) : null
  const mergedRaces = summaries.races.map((r) => (r.id === initialRace?.id ? initialRace : r))

  return {
    races: mergedRaces,
    initialRace,
    source: summaries.source,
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
      if (nearest.error || !nearest.data?.race_id) return { races: [], source: "database" as const }
      const meetingDate = meetingDateOf(String(nearest.data.race_id))
      if (!meetingDate) return { races: [], source: "database" as const }
      const weekEnd = addIsoDays(meetingDate, 7)

      let columns: string[] = [...UPCOMING_BASE, ...UPCOMING_OPTIONAL]
      const rows: Record<string, unknown>[] = []
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const from = page * PAGE_SIZE
        let data: unknown[] | null = null
        let failed = false
        for (let attempt = 0; attempt < UPCOMING_OPTIONAL.length + 1; attempt += 1) {
          const result = await supabase
            .from("upcoming_races")
            .select(columns.join(","))
            .gte("race_id", meetingDate)
            .lt("race_id", weekEnd)
            .order("race_id", { ascending: true })
            .order("horse_number", { ascending: true })
            .range(from, from + PAGE_SIZE - 1)
          if (!result.error) {
            data = result.data ?? []
            break
          }
          const missing = missingColumn(result.error.message)
          if (!missing || !columns.includes(missing)) {
            failed = true
            break
          }
          columns = columns.filter((col) => col !== missing)
        }
        if (failed || !data) return { races: [], source: "database" as const }
        rows.push(...(data as Record<string, unknown>[]))
        if (data.length < PAGE_SIZE) break
      }
      const races = await attachHorseForm(racesFromRows(rows))
      const result = { races, source: "database" as const }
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

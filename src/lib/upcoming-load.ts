import { attachHorseForm } from "@/lib/horse-form-load"
import { createServerSupabase as createSupabase } from "@/lib/supabase-server"
import { racesFromRows, type UpcomingRace } from "@/lib/upcoming"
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

/** テーブルに無い列は外して取り直す。馬体重など、ある列は残す。 */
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

const PAGE_SIZE = 1000
const MAX_PAGES = 8
/** 11/28・11/29 のデモ出馬表より前は読まない。本番カードは 2026-12 以降。 */
const LIVE_CARD_FROM = "2026-12-01"
/** 今日からこの日数以内で、最も近い開催日を探す。 */
const LOOKAHEAD_DAYS = 14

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

/** 1レース分だけ読む。掲示板直行では開催週の全件を待たない。 */
export async function loadUpcomingRace(raceId: string): Promise<UpcomingRace | null> {
  if (!RACE_ID.test(raceId)) return null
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
        return races[0] ?? null
      }
      const missing = missingColumn(result.error.message)
      if (!missing || !columns.includes(missing)) return null
      columns = columns.filter((column) => column !== missing)
    }
    return null
  } catch {
    return null
  }
}

export async function loadUpcomingRaces(): Promise<{ races: UpcomingRace[]; source: "database" | "sample" }> {
  try {
    const supabase = createSupabase()
    const today = todayInTokyo()
    // 木曜・金曜でも当日だけでは切らない。今日以降で最も近い開催日を起点にする。
    const fromDate = today < LIVE_CARD_FROM ? LIVE_CARD_FROM : today
    const nearest = await supabase
      .from("upcoming_races")
      .select("race_id")
      .gte("race_id", fromDate)
      .lt("race_id", addIsoDays(fromDate, LOOKAHEAD_DAYS))
      .order("race_id", { ascending: true })
      .limit(1)
      .maybeSingle()
    if (nearest.error || !nearest.data?.race_id) return { races: [], source: "database" }
    const meetingDate = meetingDateOf(String(nearest.data.race_id))
    if (!meetingDate) return { races: [], source: "database" }
    // 起点日から6日後まで。土曜だけが先に入っても、同じ週の日曜（チャンピオンズカップなど）を落とさない。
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
        columns = columns.filter((column) => column !== missing)
      }
      if (failed || !data) return { races: [], source: "database" }
      rows.push(...(data as Record<string, unknown>[]))
      if (data.length < PAGE_SIZE) break
    }
    return { races: await attachHorseForm(racesFromRows(rows)), source: "database" }
  } catch {
    return { races: [], source: "database" }
  }
}

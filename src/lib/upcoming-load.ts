import { createSupabase } from "@/lib/supabase"
import { racesFromRows, type UpcomingRace } from "@/lib/upcoming"
import { addIsoDays, recentMeetingSpan } from "@/lib/window"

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

const UPCOMING_COLUMNS = [
  ...UPCOMING_BASE,
  "body_weight",
  "body_weight_diff",
  "going_turf",
  "going_dirt",
  "cushion_value",
  "moisture",
  "is_scratched",
  "prev_impost",
  "layoff_starts",
  "layoff_places",
].join(",")
const UPCOMING_COLUMNS_WITHOUT_WEIGHT = UPCOMING_BASE.join(",")

const PAGE_SIZE = 1000
const MAX_PAGES = 8
/** 11/28・11/29 のデモ出馬表より前は読まない。本番カードは 2026-12 以降。 */
const LIVE_CARD_FROM = "2026-12-01"

function meetingDateOf(raceId: string) {
  return /^(\d{4}-\d{2}-\d{2})\|/.exec(raceId)?.[1] ?? ""
}

export async function loadUpcomingRaces(): Promise<{ races: UpcomingRace[]; source: "database" | "sample" }> {
  try {
    const supabase = createSupabase()
    const latest = await supabase
      .from("upcoming_races")
      .select("race_id")
      .gte("race_id", LIVE_CARD_FROM)
      .lt("race_id", "A")
      .order("race_id", { ascending: false })
      .limit(1)
      .maybeSingle()
    if (latest.error || !latest.data?.race_id) return { races: [], source: "database" }
    const latestDate = meetingDateOf(String(latest.data.race_id))
    if (!latestDate) return { races: [], source: "database" }

    const span = recentMeetingSpan(latestDate)
    // 直近6日に戻すと、12月より前のデモ出馬表が本番カードに混ざる。
    const raceFrom = span.from < LIVE_CARD_FROM ? LIVE_CARD_FROM : span.from
    const rows: Record<string, unknown>[] = []
    let columns: string = UPCOMING_COLUMNS
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const from = page * PAGE_SIZE
      let { data, error } = await supabase
        .from("upcoming_races")
        .select(columns)
        .gte("race_id", raceFrom)
        .lt("race_id", addIsoDays(span.to, 1))
        .order("race_id", { ascending: true })
        .order("horse_number", { ascending: true })
        .range(from, from + PAGE_SIZE - 1)
      if (error && columns !== UPCOMING_COLUMNS_WITHOUT_WEIGHT) {
        columns = UPCOMING_COLUMNS_WITHOUT_WEIGHT
        const again = await supabase
          .from("upcoming_races")
          .select(columns)
          .gte("race_id", raceFrom)
          .lt("race_id", addIsoDays(span.to, 1))
          .order("race_id", { ascending: true })
          .order("horse_number", { ascending: true })
          .range(from, from + PAGE_SIZE - 1)
        data = again.data
        error = again.error
      }
      if (error || !data) return { races: [], source: "database" }
      rows.push(...((data ?? []) as unknown as Record<string, unknown>[]))
      if (data.length < PAGE_SIZE) break
    }
    const races = racesFromRows(rows)
    return { races, source: "database" }
  } catch {
    return { races: [], source: "database" }
  }
}

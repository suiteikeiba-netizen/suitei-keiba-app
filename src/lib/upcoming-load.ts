import { createSupabase } from "@/lib/supabase"
import { racesFromRows, SAMPLE_RACES, type UpcomingRace } from "@/lib/upcoming"
import { addIsoDays, recentMeetingSpan } from "@/lib/window"

const UPCOMING_COLUMNS = [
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
].join(",")

const PAGE_SIZE = 1000
const MAX_PAGES = 8

function meetingDateOf(raceId: string) {
  return /^(\d{4}-\d{2}-\d{2})\|/.exec(raceId)?.[1] ?? ""
}

export async function loadUpcomingRaces(): Promise<{ races: UpcomingRace[]; source: "database" | "sample" }> {
  try {
    const supabase = createSupabase()
    const latest = await supabase
      .from("upcoming_races")
      .select("race_id")
      .gte("race_id", "0")
      .lt("race_id", "A")
      .order("race_id", { ascending: false })
      .limit(1)
      .maybeSingle()
    if (latest.error || !latest.data?.race_id) return { races: SAMPLE_RACES, source: "sample" }
    const latestDate = meetingDateOf(String(latest.data.race_id))
    if (!latestDate) return { races: SAMPLE_RACES, source: "sample" }

    const span = recentMeetingSpan(latestDate)
    const rows: Record<string, unknown>[] = []
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const from = page * PAGE_SIZE
      const { data, error } = await supabase
        .from("upcoming_races")
        .select(UPCOMING_COLUMNS)
        .gte("race_id", span.from)
        .lt("race_id", addIsoDays(span.to, 1))
        .order("race_id", { ascending: true })
        .order("horse_number", { ascending: true })
        .range(from, from + PAGE_SIZE - 1)
      if (error || !data) return { races: SAMPLE_RACES, source: "sample" }
      rows.push(...((data ?? []) as unknown as Record<string, unknown>[]))
      if (data.length < PAGE_SIZE) break
    }
    const races = racesFromRows(rows)
    return races.length > 0 ? { races, source: "database" } : { races: SAMPLE_RACES, source: "sample" }
  } catch {
    return { races: SAMPLE_RACES, source: "sample" }
  }
}

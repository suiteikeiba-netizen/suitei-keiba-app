import { createSupabase } from "@/lib/supabase"
import { racesFromRows, SAMPLE_RACES, type UpcomingRace } from "@/lib/upcoming"

export async function loadUpcomingRaces(): Promise<{ races: UpcomingRace[]; source: "database" | "sample" }> {
  try {
    const supabase = createSupabase()
    const { data, error } = await supabase
      .from("upcoming_races")
      .select("*")
      .order("race_id", { ascending: true })
      .order("horse_number", { ascending: true })
    if (error || !data || data.length === 0) return { races: SAMPLE_RACES, source: "sample" }
    const races = racesFromRows(data as Record<string, unknown>[])
    return races.length > 0 ? { races, source: "database" } : { races: SAMPLE_RACES, source: "sample" }
  } catch {
    return { races: SAMPLE_RACES, source: "sample" }
  }
}

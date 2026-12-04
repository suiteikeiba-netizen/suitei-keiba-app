import { stakesProfileFromParts, type StakesProfile } from "@/lib/stakes-conditions"
import { raceNameHits, stakesLookupNames } from "@/lib/stakes"
import { createServerSupabase } from "@/lib/supabase-server"
import { todayInTokyo } from "@/lib/window"

const LOOKBACK_YEARS = 12

type HeldRow = {
  date: string
  race_name: string
  venue: string
  surface: string
  distance: number
  race_class: string
}

type DatedProfile = { date: string; profile: StakesProfile }

/** レース名の完全一致を年ごとに引く。全期間のあいまい検索は成績表で時間切れになる。 */
async function latestInYear(year: number, names: readonly string[]): Promise<DatedProfile | null> {
  const supabase = createServerSupabase()
  const { data, error } = await supabase
    .from("race_entries")
    .select("date, race_name, venue, surface, distance, race_class")
    .in("race_name", [...names])
    .gte("date", `${year}-01-01`)
    .lt("date", `${year + 1}-01-01`)
    .order("date", { ascending: false })
    .limit(1)
  if (error || !data?.[0]) return null
  const row = data[0] as HeldRow
  if (!raceNameHits(row.race_name, names)) return null
  const profile = stakesProfileFromParts(row.venue, row.surface, Number(row.distance), row.race_class)
  if (!profile) return null
  return { date: String(row.date).slice(0, 10), profile }
}

async function latestHeld(names: readonly string[]): Promise<DatedProfile | null> {
  const current = Number(todayInTokyo().slice(0, 4))
  for (let start = current; start > current - LOOKBACK_YEARS; start -= 3) {
    const years = [start, start - 1, start - 2].filter((year) => year > current - LOOKBACK_YEARS)
    const rows = await Promise.all(years.map((year) => latestInYear(year, names)))
    const found = rows
      .filter((row): row is DatedProfile => row !== null)
      .sort((a, b) => b.date.localeCompare(a.date))
    if (found[0]) return found[0]
  }
  return null
}

function labelPattern(name: string) {
  return name.replace(/[%_,"\\]/g, "")
}

async function latestUpcoming(names: readonly string[]): Promise<DatedProfile | null> {
  const patterns = names.map(labelPattern).filter((name) => name.length >= 2)
  if (patterns.length === 0) return null
  const supabase = createServerSupabase()
  const { data, error } = await supabase
    .from("upcoming_races")
    .select("race_id, race_label, venue, surface, distance")
    .or(patterns.map((name) => `race_label.ilike."%${name}%"`).join(","))
    .order("race_id", { ascending: false })
    .limit(40)
  if (error || !data) return null
  let best: DatedProfile | null = null
  for (const row of data) {
    const label = String(row.race_label ?? "")
    if (!raceNameHits(label, names)) continue
    const date = String(row.race_id ?? "").slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    if (best && best.date >= date) continue
    const profile = stakesProfileFromParts(String(row.venue ?? ""), String(row.surface ?? ""), Number(row.distance), "重賞")
    if (!profile) continue
    best = { date, profile }
  }
  return best
}

/** 選んだ重賞の直近開催。成績を優先し、それより新しい出走表があればそちらを使う。 */
export async function loadStakesProfile(rawName: string): Promise<StakesProfile | null> {
  const name = rawName.normalize("NFKC").trim()
  if (!name || name.length > 80) return null
  const names = stakesLookupNames(name)
  if (names.length === 0) return null
  const [held, upcoming] = await Promise.all([latestHeld(names), latestUpcoming(names).catch(() => null)])
  if (upcoming && (!held || upcoming.date >= held.date)) return upcoming.profile
  return held?.profile ?? null
}

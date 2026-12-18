/**
 * upcoming_races から fast=1 用の出走馬スナップショットを生成する（手動実行）。
 * レース単位 eq と軽量列のみで DB 負荷を抑える。
 */
import { config } from "dotenv"
import { writeFileSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { racesFromRows, type UpcomingRace } from "../src/lib/upcoming"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
config({ path: resolve(root, ".env.local") })

const RACE_ID = /^(\d{4}-\d{2}-\d{2})\|[^|]+\|\d{1,2}$/
const TARGET_DATES = ["2026-12-19", "2026-12-20"]
const VENUES = ["中山", "中京", "阪神", "京都", "東京", "福島", "新潟", "小倉", "函館", "札幌"]
const FAST_COLS = [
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
  "impost",
  "is_scratched",
].join(",")

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "")
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) {
    console.error("NO_ENV")
    process.exit(1)
  }
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  const rest = async (q: string, timeoutMs = 45_000) => {
    const res = await fetch(`${url}/rest/v1/${q}`, { headers, signal: AbortSignal.timeout(timeoutMs) })
    const text = await res.text()
    if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 400)}`)
    return JSON.parse(text) as unknown
  }

  const races: Record<string, UpcomingRace> = {}
  for (const date of TARGET_DATES) {
    for (const venue of VENUES) {
      const like = encodeURIComponent(`${date}|${venue}|`)
      let idRows: { race_id?: string }[] = []
      try {
        idRows = (await rest(`upcoming_races?select=race_id&race_id=like.${like}*&limit=1200`, 60_000)) as {
          race_id?: string
        }[]
      } catch (error) {
        console.warn("skip ids", date, venue, error instanceof Error ? error.message : error)
        continue
      }
      const raceIds = [...new Set(idRows.map((row) => String(row.race_id ?? "")).filter((id) => RACE_ID.test(id)))]
      for (const raceId of raceIds) {
        try {
          const rows = (await rest(
            `upcoming_races?select=${FAST_COLS}&race_id=eq.${encodeURIComponent(raceId)}&order=horse_number.asc&limit=80`,
            60_000
          )) as Record<string, unknown>[]
          const race = racesFromRows(rows)[0]
          if (race && race.horses.some((horse) => String(horse.name ?? "").trim() !== "")) {
            races[raceId] = { ...race, horseCount: race.horses.length }
          }
        } catch (error) {
          console.warn("skip race", raceId, error instanceof Error ? error.message : error)
        }
      }
      console.log(`${date} ${venue} races ${raceIds.length} ok ${Object.keys(races).length}`)
    }
  }

  const outPath = resolve(root, "src/data/fast-race-cards-snapshot.json")
  writeFileSync(
    outPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), dates: TARGET_DATES, races }),
    "utf8"
  )
  console.log("written", outPath, "races", Object.keys(races).length)
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
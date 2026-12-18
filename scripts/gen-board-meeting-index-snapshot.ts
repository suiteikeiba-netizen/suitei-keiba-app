/**
 * upcoming_races から開催一覧スナップショットを生成する（手動実行）。
 * DB負荷時は race_id のみの like 検索と、レース単位 eq の小さな問い合わせに分割する。
 */
import { config } from "dotenv"
import { writeFileSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { raceMeta, type UpcomingRace } from "../src/lib/upcoming"
import { canonicalGoing, type Direction, type Surface, type Venue } from "../src/lib/types"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
config({ path: resolve(root, ".env.local") })

const RACE_ID = /^(\d{4}-\d{2}-\d{2})\|[^|]+\|\d{1,2}$/
const TARGET_DATES = ["2026-12-19", "2026-12-20"]
const VENUES = ["中山", "中京", "阪神", "京都", "東京", "福島", "新潟", "小倉", "函館", "札幌"]

function summariesFromRows(rows: Record<string, unknown>[]): UpcomingRace[] {
  const groups = new Map<string, UpcomingRace & { horseCount: number; preDraw: boolean }>()
  for (const row of rows) {
    const id = String(row.race_id ?? "")
    if (!RACE_ID.test(id)) continue
    const number = Number(row.horse_number ?? 0)
    let race = groups.get(id)
    if (!race) {
      const label = String(row.race_label ?? "")
      const meta = raceMeta(id, label)
      race = {
        id,
        label,
        meetingDate: meta.meetingDate,
        postTime: meta.postTime,
        raceName: meta.raceName,
        raceCondition: meta.raceCondition || undefined,
        courseLoop: meta.courseLoop,
        weather: meta.weather,
        gradeCode: meta.gradeCode || undefined,
        venue: String(row.venue ?? "") as Venue,
        raceNo: Number(row.race_no ?? 0),
        surface: String(row.surface ?? "") as Surface,
        distance: Number(row.distance ?? 0),
        direction: String(row.direction ?? "") as Direction,
        trackCondition: canonicalGoing(String(row.track_condition ?? "")),
        goingTurf: null,
        goingDirt: null,
        cushionValue: null,
        moisture: null,
        payouts: null,
        results: null,
        horses: [],
        horseCount: 0,
        preDraw: false,
      }
      groups.set(id, race)
    }
    race.horseCount = (race.horseCount ?? 0) + 1
    if (!Number.isFinite(number) || number <= 0) race.preDraw = true
  }
  return [...groups.values()].sort(
    (a, b) => a.meetingDate.localeCompare(b.meetingDate) || a.venue.localeCompare(b.venue, "ja") || a.raceNo - b.raceNo
  )
}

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

  const indexCols = "race_id,race_label,venue,race_no,surface,distance,direction,track_condition,horse_number"
  const allRows: Record<string, unknown>[] = []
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
      if (raceIds.length === 0) continue
      for (const raceId of raceIds) {
        try {
          const rows = (await rest(
            `upcoming_races?select=${indexCols}&race_id=eq.${encodeURIComponent(raceId)}&order=horse_number.asc&limit=24`,
            45_000
          )) as Record<string, unknown>[]
          allRows.push(...rows)
        } catch (error) {
          console.warn("skip race", raceId, error instanceof Error ? error.message : error)
        }
      }
      console.log(`${date} ${venue} races ${raceIds.length}`)
    }
  }

  const summaries = summariesFromRows(allRows)
  const outPath = resolve(root, "src/data/board-meeting-index-snapshot.json")
  writeFileSync(
    outPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), dates: TARGET_DATES, summaries }),
    "utf8"
  )
  console.log("written", outPath, "summaries", summaries.length)
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
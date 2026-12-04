import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { evaluateRace } from "../src/lib/card"
import { applyHorseForm, collectPriors } from "../src/lib/horse-form"
import { diagnoseField } from "../src/lib/chaos"
import { buildForecast } from "../src/lib/forecast"
import { topExpectancy } from "../src/lib/expectancy"
import type { RaceEntry } from "../src/lib/types"
import { racesFromRows, type UpcomingRace } from "../src/lib/upcoming"

const LOG_START = "2026-12-01"
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")

function envValue(name: string) {
  const line = readFileSync(resolve(root, ".env.local"), "utf8")
    .split(/\r?\n/)
    .find((item) => item.startsWith(`${name}=`))
  return line ? line.slice(name.length + 1).trim() : ""
}

function datesFromArgv() {
  const dates: string[] = []
  const args = process.argv.slice(2)
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--date" && args[index + 1]) dates.push(args[++index])
  }
  return dates.filter((day) => day >= LOG_START)
}

async function rest(path: string, init?: RequestInit) {
  const url = envValue("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "")
  const key = envValue("SUPABASE_SERVICE_ROLE_KEY") || envValue("SUPABASE_SECRET_KEY")
  if (!url || !key) throw new Error("SUPABASE_SERVICE_ROLE_KEY が .env.local にありません。")
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  })
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300)
    throw new Error(`${path} が失敗しました（HTTP ${response.status}）。${detail}`)
  }
  if (response.status === 204) return null
  const text = await response.text()
  return text ? JSON.parse(text) : null
}

function asEntry(row: Record<string, unknown>): RaceEntry {
  return {
    id: String(row.id ?? ""),
    date: String(row.date ?? "").slice(0, 10),
    raceName: String(row.race_name ?? ""),
    horse: String(row.horse ?? ""),
    venue: row.venue,
    surface: row.surface,
    distance: Number(row.distance ?? 0),
    direction: row.direction,
    loop: row.loop === "内" || row.loop === "外" ? row.loop : null,
    courseCode: row.course_code || "A",
    meetingDay: Number(row.meeting_day ?? 1),
    raceClass: row.race_class,
    fieldSize: Number(row.field_size ?? 0),
    sire: row.sire,
    sireLine: row.sire_line,
    broodmareSire: row.broodmare_sire,
    broodmareSireLine: row.broodmare_sire_line,
    farm: row.farm,
    sex: row.sex,
    age: Number(row.age ?? 0),
    bodyWeight: Number(row.body_weight ?? 0),
    weightDiff: Number(row.weight_diff ?? 0),
    prevFinish: row.prev_finish === null || row.prev_finish === undefined ? null : Number(row.prev_finish),
    finishTimeSec: null,
    bestCourseTimeSec: null,
    bestCourseGoing: null,
    prevMarginSec: null,
    prevMarginLabel: null,
    distanceChange: row.distance_change || "同距離",
    interval: row.interval || "休み明け",
    speedIndex: row.speed_index === null || row.speed_index === undefined ? null : Number(row.speed_index),
    jockey: String(row.jockey ?? ""),
    jockeyChange: row.jockey_change || "なし",
    rideStreak: row.ride_streak || "テン乗り",
    trainer: row.trainer,
    center: row.center,
    owner: row.owner,
    gate: Number(row.gate ?? 1),
    runningStyle: row.running_style,
    popularity: Number(row.popularity ?? 0),
    trackCondition: row.track_condition,
    cushion: null,
    first3f: Number(row.first_3f ?? 35),
    last3f: Number(row.last_3f ?? 35),
    lapType: row.lap_type || "ミドルペース",
    pci: row.pci === null || row.pci === undefined ? null : Number(row.pci),
    pci3: row.pci3 === null || row.pci3 === undefined ? null : Number(row.pci3),
    rpci: row.rpci === null || row.rpci === undefined ? null : Number(row.rpci),
    finish: Number(row.finish ?? 0),
    winOdds: Number(row.win_odds ?? 0),
    placeOdds: Number(row.place_odds ?? 0),
    winPayout: Number(row.win_payout ?? 0),
    placePayout: Number(row.place_payout ?? 0),
  } as RaceEntry
}

async function loadEntries(before: string, races: UpcomingRace[]) {
  const sires = [...new Set(races.flatMap((race) => race.horses.map((horse) => horse.sire)).filter((name) => name && name !== "不明"))]
  const jockeys = [...new Set(races.flatMap((race) => race.horses.map((horse) => horse.jockey)).filter(Boolean))]
  const venues = [...new Set(races.map((race) => race.venue).filter(Boolean))]
  const columns = [
    "id", "date", "race_name", "horse", "venue", "surface", "distance", "direction", "loop",
    "course_code", "meeting_day", "race_class", "field_size", "sire", "sire_line", "broodmare_sire",
    "broodmare_sire_line", "farm", "sex", "age", "body_weight", "weight_diff", "prev_finish",
    "distance_change", "interval", "speed_index", "jockey", "jockey_change", "ride_streak", "trainer",
    "center", "owner", "gate", "running_style", "popularity", "track_condition", "first_3f", "last_3f",
    "lap_type", "pci", "pci3", "rpci", "finish", "win_odds", "place_odds", "win_payout", "place_payout",
  ].join(",")
  const rows: Record<string, unknown>[] = []
  const seen = new Set<string>()
  const pull = async (column: string, values: string[], from: string, to: string) => {
    for (let index = 0; index < values.length; index += 20) {
      const chunk = values.slice(index, index + 20).map((value) => encodeURIComponent(value)).join(",")
      const page = (await rest(
        `race_entries?select=${columns}&date=gte.${from}&date=lt.${to}&${column}=in.(${chunk})&finish=gt.0&order=date.desc&limit=1000`
      )) as Record<string, unknown>[] | null
      for (const row of page ?? []) {
        const id = String(row.id ?? "")
        if (!id || seen.has(id)) continue
        seen.add(id)
        rows.push(row)
      }
    }
  }
  let cursor = before
  for (let step = 0; step < 2; step += 1) {
    const from = new Date(`${cursor}T00:00:00Z`)
    from.setUTCDate(from.getUTCDate() - 240)
    const start = from.toISOString().slice(0, 10)
    await pull("sire", sires, start, cursor)
    await pull("jockey", jockeys, start, cursor)
    await pull("venue", venues, start, cursor)
    cursor = start
  }
  return rows.map(asEntry)
}

function logsFor(races: UpcomingRace[], entries: RaceEntry[]) {
  const logs: { id: string; kind: string; race_date: string; payload: object }[] = []
  for (const race of races) {
    const scored = evaluateRace(race, entries)
    const diagnosis = diagnoseField(race, scored, entries)
    const forecast = buildForecast(race, scored, diagnosis, entries)
    logs.push({
      id: `marks|${race.id}`,
      kind: "marks",
      race_date: race.meetingDate,
      payload: {
        marks: forecast.marks,
        best: forecast.best,
        plan: forecast.plan,
        basis: forecast.basis,
        scores: scored.map((row) => ({
          number: row.horse.number,
          name: row.horse.name,
          score: row.evaluation.score,
          badge: row.evaluation.badge,
        })),
        frozenFrom: "pre-race",
      },
    })
  }
  const byDate = new Map<string, UpcomingRace[]>()
  for (const race of races) {
    const list = byDate.get(race.meetingDate) ?? []
    list.push(race)
    byDate.set(race.meetingDate, list)
  }
  for (const [day, meeting] of byDate) {
    logs.push({
      id: `top10|${day}`,
      kind: "top10",
      race_date: day,
      payload: {
        picks: topExpectancy(meeting, entries),
        frozenFrom: "pre-race",
      },
    })
  }
  return logs
}

async function main() {
  const dates = datesFromArgv()
  if (dates.length === 0) {
    console.log(`${LOG_START} 以降の対象日がないため、推奨印は保存しません。`)
    return
  }
  const filter = dates.map((day) => `race_id.like.${day}|*`).join(",")
  const upcoming = (await rest(
    `upcoming_races?select=*&or=(${filter})&order=race_id.asc,horse_number.asc&limit=2000`
  )) as Record<string, unknown>[] | null
  const loadedRaces = racesFromRows(upcoming ?? []).filter((race) => dates.includes(race.meetingDate))
  if (loadedRaces.length === 0) {
    console.log("対象日の出馬表がないため、推奨印は保存しません。")
    return
  }
  const targets = loadedRaces.flatMap((race) =>
    race.horses.map((horse) => ({ date: race.meetingDate, name: horse.name, jockey: horse.jockey }))
  )
  const form = await collectPriors(targets, async (from, to, names) => {
    const list = names.map((name) => encodeURIComponent(name)).join(",")
    const columns =
      "date,horse,jockey,finish,distance,venue,surface,running_style,finish_time_sec,speed_index,track_condition,interval,pci"
    const rows = (await rest(
      `race_entries?select=${columns}&date=gte.${from}&date=lt.${to}&horse=in.(${list})&finish=gt.0&order=date.desc&limit=1000`
    )) as Record<string, unknown>[] | null
    return rows ?? []
  })
  const races = applyHorseForm(loadedRaces, form.priors, form.complete)
  const entries = await loadEntries(dates.slice().sort()[0], races)
  const logs = logsFor(races, entries)
  await rest("ai_mark_logs?on_conflict=id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(logs),
  })
  console.log(`推奨印 ${logs.length} 件を ai_mark_logs に固定しました。同じ id は上書きします。`)
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(message)
  if (message.includes("ai_mark_logs")) {
    console.error("supabase/ai_mark_logs.sql を SQL Editor で実行してください。")
  }
  process.exit(1)
})

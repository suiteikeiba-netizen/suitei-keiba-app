import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import type {
  AiHorsePredictionRecord,
  AiRacePredictionRecord,
  RaceAiPredictionBundle,
} from "../src/lib/ai-prediction-types"
import { evaluateRace } from "../src/lib/card"
import { applyHorseForm, collectPriors } from "../src/lib/horse-form"
import { diagnoseField } from "../src/lib/chaos"
import { buildForecast } from "../src/lib/forecast"
import { topExpectancy } from "../src/lib/expectancy"
import type { RaceEntry } from "../src/lib/types"
import { racesFromRows, type UpcomingRace } from "../src/lib/upcoming"

const LOG_START = "2026-12-12"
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

async function loadAiPredictions(dates: string[]): Promise<Map<string, RaceAiPredictionBundle>> {
  const byRaceId = new Map<string, RaceAiPredictionBundle>()
  for (const day of dates) {
    try {
      const [racesRaw, horsesRaw] = (await Promise.all([
        rest(`ai_race_predictions?select=*&race_date=eq.${encodeURIComponent(day)}&limit=200`),
        rest(`ai_horse_predictions?select=*&race_date=eq.${encodeURIComponent(day)}&order=horse_number.asc&limit=1000`),
      ])) as [Record<string, unknown>[] | null, Record<string, unknown>[] | null]

      const raceMap = new Map<string, AiRacePredictionRecord>()
      for (const r of racesRaw ?? []) {
        const tierRaw = String(r.upset_tier ?? "")
        const upsetTier: AiRacePredictionRecord["upsetTier"] =
          tierRaw === "低波乱" || tierRaw === "高波乱" ? tierRaw : "中波乱"
        const rid = String(r.race_id ?? "")
        if (!rid) continue
        raceMap.set(rid, {
          raceId: rid,
          raceKey: String(r.race_key ?? ""),
          raceDate: String(r.race_date ?? "").slice(0, 10),
          venue: String(r.venue ?? ""),
          raceNo: Number(r.race_no ?? 0),
          modelVersion: String(r.model_version ?? ""),
          upsetModelVersion: String(r.upset_model_version ?? ""),
          probFav1Loses: Number(r.prob_fav1_loses ?? 0),
          probUpsetTop3: Number(r.prob_upset_top3 ?? 0),
          upsetScore: Number(r.upset_score ?? 50),
          upsetTier,
          raceUncertainty: Number(r.race_uncertainty ?? 0),
          hasMarketOdds: Boolean(r.has_market_odds),
          topWinGap: Number(r.top_win_gap ?? 0),
          horseCount: Number(r.horse_count ?? 0),
          metadata: (r.metadata && typeof r.metadata === "object" ? r.metadata : {}) as Record<string, unknown>,
          predictedAt: String(r.predicted_at ?? ""),
        })
      }

      const horseMap = new Map<string, AiHorsePredictionRecord[]>()
      for (const h of horsesRaw ?? []) {
        const rid = String(h.race_id ?? "")
        if (!rid) continue
        const list = horseMap.get(rid) ?? []
        list.push({
          id: String(h.id ?? ""),
          raceId: rid,
          raceKey: String(h.race_key ?? ""),
          raceDate: String(h.race_date ?? "").slice(0, 10),
          horseNumber: Number(h.horse_number ?? 0),
          horse: String(h.horse ?? ""),
          isScratched: Boolean(h.is_scratched),
          modelVersion: String(h.model_version ?? ""),
          calibrationVersion: String(h.calibration_version ?? ""),
          aiWinProb: Number(h.ai_win_prob ?? 0),
          aiWinProbRaw: Number(h.ai_win_prob_raw ?? 0),
          aiWinRank: h.ai_win_rank === null || h.ai_win_rank === undefined ? null : Number(h.ai_win_rank),
          aiTop2ProbGap: h.ai_top2_prob_gap === null || h.ai_top2_prob_gap === undefined ? null : Number(h.ai_top2_prob_gap),
          aiProbDiffFromTop: h.ai_prob_diff_from_top === null || h.ai_prob_diff_from_top === undefined ? null : Number(h.ai_prob_diff_from_top),
          aiPredictionConfidence: h.ai_prediction_confidence === null || h.ai_prediction_confidence === undefined ? null : Number(h.ai_prediction_confidence),
          suiteiBaseScore: h.suitei_base_score === null || h.suitei_base_score === undefined ? null : Number(h.suitei_base_score),
          winOdds: h.win_odds === null || h.win_odds === undefined ? null : Number(h.win_odds),
          marketImpliedProb: h.market_implied_prob === null || h.market_implied_prob === undefined ? null : Number(h.market_implied_prob),
          marketImpliedProbNorm: h.market_implied_prob_norm === null || h.market_implied_prob_norm === undefined ? null : Number(h.market_implied_prob_norm),
          expectedRoi: h.expected_roi === null || h.expected_roi === undefined ? null : Number(h.expected_roi),
          expectedEdge: h.expected_edge === null || h.expected_edge === undefined ? null : Number(h.expected_edge),
          probEdge: h.prob_edge === null || h.prob_edge === undefined ? null : Number(h.prob_edge),
          aiEvRank: h.ai_ev_rank === null || h.ai_ev_rank === undefined ? null : Number(h.ai_ev_rank),
          evComputable: Boolean(h.ev_computable),
          predictedAt: String(h.predicted_at ?? ""),
        })
        horseMap.set(rid, list)
      }

      const ids = new Set<string>([...raceMap.keys(), ...horseMap.keys()])
      for (const id of ids) {
        byRaceId.set(id, {
          racePrediction: raceMap.get(id) ?? null,
          horses: (horseMap.get(id) ?? []).sort((a, b) => a.horseNumber - b.horseNumber),
          models: [],
          source: "database",
        })
      }
    } catch {
      // AI予測テーブル未作成時はフォールバック
    }
  }
  return byRaceId
}

function logsFor(
  races: UpcomingRace[],
  entries: RaceEntry[],
  aiByRaceId: Map<string, RaceAiPredictionBundle>
) {
  const logs: { id: string; kind: string; race_date: string; payload: object }[] = []
  for (const race of races) {
    const aiPrediction = aiByRaceId.get(race.id) ?? null
    const scored = evaluateRace(race, entries, aiPrediction)
    const diagnosis = diagnoseField(race, scored, entries)
    const forecast = buildForecast(race, scored, diagnosis, entries, aiPrediction)
    logs.push({
      id: `marks|${race.id}`,
      kind: "marks",
      race_date: race.meetingDate,
      payload: {
        marks: forecast.marks,
        best: forecast.best,
        plan: forecast.plan,
        basis: forecast.basis,
        strategy: forecast.strategy,
        scores: scored.map((row) => ({
          number: row.horse.number,
          name: row.horse.name,
          score: row.evaluation.score,
          badge: row.evaluation.badge,
        })),
        frozenFrom: "pre-race-ai-v2",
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
        picks: topExpectancy(meeting, entries, aiByRaceId),
        frozenFrom: "pre-race-ai-v2",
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
  const [entries, aiByRaceId] = await Promise.all([
    loadEntries(dates.slice().sort()[0], races),
    loadAiPredictions(dates),
  ])
  const logs = logsFor(races, entries, aiByRaceId)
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

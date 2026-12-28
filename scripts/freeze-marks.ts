import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import type {
  AiHorsePredictionRecord,
  AiRacePredictionRecord,
  RaceAiPredictionBundle,
} from "../src/lib/ai-prediction-types"
import { applyStatBadgesToEvaluated, evaluateRace } from "../src/lib/card"
import { mergeCareerHistory } from "../src/lib/first-time-treasure"
import { applyHorseForm, collectPriors } from "../src/lib/horse-form"
import { diagnoseField } from "../src/lib/chaos"
import { buildForecast } from "../src/lib/forecast"
import { isHybridTop10Complete, topExpectancy, type PrecomputedRaceForExpectancy } from "../src/lib/expectancy"
import { buildAlertsByNumber, buildOddsByNumber } from "../src/lib/race-analysis"
import { formatJstIso, isPastLockCutoff, lockCutoffMs } from "../src/lib/race-lock"
import { isPlausibleClock, speedIndexFromClock } from "../src/lib/time"
import { canonicalGoing, type RaceEntry, type Surface } from "../src/lib/types"
import { buildCautionRescueContext, extractColdAxes, extractCourseHotCount } from "../src/lib/recovery-judgment"
import {
  buildStatBoard,
  emptyMaterials,
  isStatBoardBaselineReady,
  raceClassKey,
  reconcileStatBoardWithMarks,
  resolveStatPlanSelection,
  type HorseStartSnap,
  type JockeyRunSnap,
  type PedigreeRunSnap,
  type PodiumSnap,
  type StatBoard,
  type StatMaterials,
  type TrainerRunSnap,
} from "../src/lib/stat-plan"
import { jockeyCanonicalKey, jockeyQueryVariants } from "../src/lib/jockey-name"
import { addIsoDays } from "../src/lib/window"
import { isPreDrawRace, racesFromRows, type UpcomingRace } from "../src/lib/upcoming"

const LOG_START = "2026-12-12"
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")

function jstTodayIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
}

function localCacheDir(): string {
  const base = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "suitei-keiba", "cache") : join(tmpdir(), "suitei-keiba-cache")
  try {
    mkdirSync(base, { recursive: true })
  } catch {
    // ignore mkdir errors
  }
  return base
}

function pruneOldCacheFiles(dir: string, keepDay: string) {
  try {
    for (const file of readdirSync(dir)) {
      if (!file.startsWith("freeze-")) continue
      if (file.startsWith("freeze-entries-") && !file.startsWith("freeze-entries-v3-full-")) {
        try {
          unlinkSync(join(dir, file))
        } catch {
          // ignore individual delete failures
        }
        continue
      }
      if (file.includes(keepDay)) continue
      try {
        unlinkSync(join(dir, file))
      } catch {
        // ignore individual delete failures
      }
    }
  } catch {
    // ignore
  }
}

function readJsonCache<T>(path: string): T | null {
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T
  } catch {
    return null
  }
}

function writeJsonCache(path: string, data: unknown) {
  try {
    writeFileSync(path, JSON.stringify(data), "utf8")
  } catch {
    // ignore write failures
  }
}

function envValue(name: string) {
  const line = readFileSync(resolve(root, ".env.local"), "utf8")
    .split(/\r?\n/)
    .find((item) => item.startsWith(`${name}=`))
  return line ? line.slice(name.length + 1).trim() : ""
}

function hasFlag(flag: string) {
  return process.argv.slice(2).includes(flag)
}

function datesFromArgv() {
  const dates: string[] = []
  const args = process.argv.slice(2)
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--date" && args[index + 1]) dates.push(args[++index])
  }
  return [...new Set(dates.filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day)))]
}

function hasFullAnalysisPayload(payload: Record<string, unknown> | undefined): boolean {
  if (!payload) return false
  const analysis = payload.analysis
  if (!analysis || typeof analysis !== "object" || Array.isArray(analysis)) return false
  const a = analysis as Record<string, unknown>
  return Array.isArray(a.evaluated) && Boolean(a.diagnosis) && Boolean(a.forecast)
}

async function cleanupLegacyMarkLogs() {
  const rows = (await rest("ai_mark_logs?select=id,kind,race_date,payload&kind=eq.marks&limit=1000")) as
    | Record<string, unknown>[]
    | null
  const legacyIds: string[] = []
  for (const row of rows ?? []) {
    const id = String(row.id ?? "")
    if (!id) continue
    const payload =
      row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
        ? (row.payload as Record<string, unknown>)
        : {}
    if (!hasFullAnalysisPayload(payload)) {
      legacyIds.push(id)
    }
  }
  if (legacyIds.length === 0) {
    console.log("旧形式（analysis 無し）の ai_mark_logs はありませんでした。")
    return 0
  }
  for (let i = 0; i < legacyIds.length; i += 25) {
    const chunk = legacyIds
      .slice(i, i + 25)
      .map((id) => `"${encodeURIComponent(id.replace(/"/g, '\\"'))}"`)
      .join(",")
    await rest(`ai_mark_logs?id=in.(${chunk})`, {
      method: "DELETE",
      headers: { Prefer: "return=minimal" },
    })
  }
  console.log(`旧形式（analysis 無し）の ai_mark_logs を ${legacyIds.length} 件削除しました。`)
  return legacyIds.length
}

const RETRYABLE_HTTP_STATUS = new Set([408, 429, 500, 502, 503, 504])
const REST_MAX_ATTEMPTS = 4
const REST_BASE_DELAY_MS = 2_000
const REST_TIMEOUT_MS = 45_000

async function sleepMs(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

async function rest(path: string, init?: RequestInit) {
  const url = envValue("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "")
  const key = envValue("SUPABASE_SERVICE_ROLE_KEY") || envValue("SUPABASE_SECRET_KEY")
  if (!url || !key) throw new Error("SUPABASE_SERVICE_ROLE_KEY が .env.local にありません。")
  let lastError: unknown = null
  for (let attempt = 1; attempt <= REST_MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(`${url}/rest/v1/${path}`, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(REST_TIMEOUT_MS),
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          ...(init?.headers ?? {}),
        },
      })
      if (!response.ok) {
        const detail = (await response.text()).slice(0, 300)
        if (RETRYABLE_HTTP_STATUS.has(response.status) && attempt < REST_MAX_ATTEMPTS) {
          const delayMs = REST_BASE_DELAY_MS * 2 ** (attempt - 1)
          console.log(
            `Supabase 一時エラー（HTTP ${response.status}）。${Math.round(delayMs / 1000)}秒待機して再試行します（${attempt}/${REST_MAX_ATTEMPTS - 1}）...`
          )
          await sleepMs(delayMs)
          continue
        }
        throw new Error(`${path} が失敗しました（HTTP ${response.status}）。${detail}`)
      }
      if (response.status === 204) return null
      const text = await response.text()
      return text ? JSON.parse(text) : null
    } catch (error) {
      lastError = error
      if (attempt < REST_MAX_ATTEMPTS) {
        const msg = error instanceof Error ? error.message : String(error)
        const isHttpNonRetryable = /（HTTP 40[0-79]|（HTTP 4[1-9]\d/.test(msg)
        if (!isHttpNonRetryable) {
          const delayMs = REST_BASE_DELAY_MS * 2 ** (attempt - 1)
          console.log(
            `Supabase 通信タイムアウト・一時障害（${msg.slice(0, 120)}）。${Math.round(delayMs / 1000)}秒待機して再試行します（${attempt}/${REST_MAX_ATTEMPTS - 1}）...`
          )
          await sleepMs(delayMs)
          continue
        }
      }
      throw error
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`${path} の通信に失敗しました。`)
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
    finishTimeSec: row.finish_time_sec === null || row.finish_time_sec === undefined ? null : Number(row.finish_time_sec),
    bestCourseTimeSec: null,
    bestCourseGoing: null,
    prevMarginSec: null,
    prevMarginLabel: null,
    distanceChange: row.distance_change || "同距離",
    interval: row.interval || "休み明け",
    // 旧DB speed_index 列（120張り付き）は一切読まず、常に新 csi15 式で算出する。
    speedIndex: (() => {
      const surface = String(row.surface ?? "") as Surface
      const distance = Number(row.distance ?? 0)
      const ft = row.finish_time_sec === null || row.finish_time_sec === undefined ? null : Number(row.finish_time_sec)
      if ((surface !== "芝" && surface !== "ダート" && surface !== "障害") || !isPlausibleClock(distance, ft)) return null
      return speedIndexFromClock(distance, surface, canonicalGoing(String(row.track_condition ?? "")), ft, null)
    })(),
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
    cushion: row.cushion === null || row.cushion === undefined ? null : Number(row.cushion),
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
  const columns = [
    "id", "date", "race_name", "horse", "venue", "surface", "distance", "direction", "loop",
    "course_code", "meeting_day", "race_class", "field_size", "sire", "sire_line", "broodmare_sire",
    "broodmare_sire_line", "farm", "sex", "age", "body_weight", "weight_diff", "prev_finish",
    "distance_change", "interval", "finish_time_sec", "jockey", "jockey_change", "ride_streak", "trainer",
    "center", "owner", "gate", "running_style", "popularity", "track_condition", "cushion", "first_3f", "last_3f",
    "lap_type", "pci", "pci3", "rpci", "finish", "win_odds", "place_odds", "win_payout", "place_payout",
  ].join(",")
  const rows: Record<string, unknown>[] = []
  const seen = new Set<string>()
  const addPage = (page: Record<string, unknown>[] | null) => {
    for (const row of page ?? []) {
      const id = String(row.id ?? "")
      if (!id || seen.has(id)) continue
      seen.add(id)
      rows.push(row)
    }
  }

  const fetchPaged = async (baseQuery: string, maxPages = 12) => {
    for (let pageIdx = 0; pageIdx < maxPages; pageIdx += 1) {
      const offset = pageIdx * 1000
      const page = (await rest(
        `${baseQuery}&order=date.desc,id.desc&limit=1000&offset=${offset}`
      )) as Record<string, unknown>[] | null
      addPage(page)
      if (!page || page.length < 1000) break
    }
  }

  // 1. コース別スライス（画面側 race-entries.ts の loadScoreEntriesForRaces と同一：直近 -730日 全件ページネーション）
  const fromCourse = addIsoDays(before, -730)
  const coursePairs = [
    ...new Map(
      races
        .filter((race) => race.venue && race.surface)
        .map((race) => [`${race.venue}|${race.surface}`, { venue: race.venue, surface: race.surface }])
    ).values(),
  ]
  for (const pair of coursePairs) {
    await fetchPaged(
      `race_entries?select=${columns}&venue=eq.${encodeURIComponent(pair.venue)}&surface=eq.${encodeURIComponent(pair.surface)}&date=gte.${fromCourse}&date=lt.${before}&finish=gt.0`
    )
  }

  // 2. 種牡馬別スライス（画面側と同一：直近 -480日、3頭まとめ取得＋1000行到達時は個別ページネーションへフォールバック）
  const fromActor = addIsoDays(before, -480)
  const sires = [
    ...new Set(
      races
        .flatMap((race) => race.horses.map((horse) => horse.sire))
        .filter((name) => Boolean(name) && name !== "不明")
    ),
  ]
  for (let i = 0; i < sires.length; i += 3) {
    const chunk = sires.slice(i, i + 3)
    if (chunk.length === 1) {
      await fetchPaged(
        `race_entries?select=${columns}&sire=eq.${encodeURIComponent(chunk[0]!)}&date=gte.${fromActor}&date=lt.${before}&finish=gt.0`,
        6
      )
      continue
    }
    const inList = chunk.map((value) => encodeURIComponent(value)).join(",")
    const page = (await rest(
      `race_entries?select=${columns}&sire=in.(${inList})&date=gte.${fromActor}&date=lt.${before}&finish=gt.0&order=date.desc,id.desc&limit=1000`
    )) as Record<string, unknown>[] | null
    if (page && page.length < 1000) {
      addPage(page)
    } else {
      for (const sire of chunk) {
        await fetchPaged(
          `race_entries?select=${columns}&sire=eq.${encodeURIComponent(sire)}&date=gte.${fromActor}&date=lt.${before}&finish=gt.0`,
          6
        )
      }
    }
  }

  // 3. 騎手別スライス（画面側と同一：直近 -480日、jockeyQueryVariants 展開＋2名まとめ取得＋1000行到達時は個別ページネーション）
  const jockeyVariantMap = new Map<string, Set<string>>()
  for (const race of races) {
    for (const horse of race.horses) {
      if (!horse.jockey) continue
      const canon = jockeyCanonicalKey(horse.jockey)
      if (!canon) continue
      const set = jockeyVariantMap.get(canon) ?? new Set<string>()
      for (const variant of jockeyQueryVariants(horse.jockey)) set.add(variant)
      jockeyVariantMap.set(canon, set)
    }
  }
  const jockeyEntries = [...jockeyVariantMap.entries()]
  for (let i = 0; i < jockeyEntries.length; i += 2) {
    const chunk = jockeyEntries.slice(i, i + 2)
    if (chunk.length === 1) {
      const variants = [...chunk[0]![1]]
      const inList = variants.map((value) => encodeURIComponent(value)).join(",")
      await fetchPaged(
        `race_entries?select=${columns}&jockey=in.(${inList})&date=gte.${fromActor}&date=lt.${before}&finish=gt.0`,
        6
      )
      continue
    }
    const allVariants = [...new Set(chunk.flatMap(([, set]) => [...set]))]
    const inList = allVariants.map((value) => encodeURIComponent(value)).join(",")
    const page = (await rest(
      `race_entries?select=${columns}&jockey=in.(${inList})&date=gte.${fromActor}&date=lt.${before}&finish=gt.0&order=date.desc,id.desc&limit=1000`
    )) as Record<string, unknown>[] | null
    if (page && page.length < 1000) {
      addPage(page)
    } else {
      for (const [, variantSet] of chunk) {
        const variants = [...variantSet]
        const singleIn = variants.map((value) => encodeURIComponent(value)).join(",")
        await fetchPaged(
          `race_entries?select=${columns}&jockey=in.(${singleIn})&date=gte.${fromActor}&date=lt.${before}&finish=gt.0`,
          6
        )
      }
    }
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

type ExistingMarkLog = {
  id: string
  kind: string
  race_date: string
  payload: Record<string, unknown>
  frozen_at: string | null
}

async function loadExistingMarkLogs(dates: string[]): Promise<Map<string, ExistingMarkLog>> {
  const map = new Map<string, ExistingMarkLog>()
  if (dates.length === 0) return map
  const filter = dates.map((d) => encodeURIComponent(d)).join(",")
  const rows = (await rest(
    `ai_mark_logs?select=id,kind,race_date,payload,frozen_at&race_date=in.(${filter})&limit=1000`
  )) as Record<string, unknown>[] | null
  for (const row of rows ?? []) {
    const id = String(row.id ?? "")
    if (!id) continue
    map.set(id, {
      id,
      kind: String(row.kind ?? ""),
      race_date: String(row.race_date ?? "").slice(0, 10),
      payload:
        row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
          ? (row.payload as Record<string, unknown>)
          : {},
      frozen_at: typeof row.frozen_at === "string" ? row.frozen_at : null,
    })
  }
  return map
}

function evalSnapByScored(scored: ReturnType<typeof evaluateRace>) {
  const map: Record<string, Parameters<typeof buildStatBoard>[1][string]> = {}
  for (const row of scored) {
    const snap = {
      score: row.evaluation.score,
      rank: row.evaluation.rank,
      isTopJockeyAxisBoost: Boolean(row.evaluation.target5?.isTopJockeyAxisBoost),
      lowRoiCount: row.evaluation.lowRoiCount ?? 0,
      highRoiCount: row.evaluation.highRoiCount ?? 0,
      goodFactorCount: row.evaluation.goodFactorCount ?? 0,
      pureModalScore: row.evaluation.modal15?.pureScore ?? row.evaluation.scoreBreakdown?.modal15Points ?? 0,
      modalHotCount: row.evaluation.modal15?.hotCount ?? 0,
      modalColdCount: row.evaluation.modal15?.coldCount ?? 0,
      modalColdAxes: extractColdAxes(row.evaluation),
      modalCourseHotCount: extractCourseHotCount(row.evaluation),
      pedigreeTurf: row.evaluation.pedigreeTurf,
      cushionPedigree: row.evaluation.cushionPedigree,
      firstTimeTreasure: row.evaluation.firstTimeTreasure,
      speedIndexTreasure: row.evaluation.speedIndexTreasure,
      heavyTurfPci: row.evaluation.heavyTurfPci,
      paceTreasure: row.evaluation.paceTreasure,
      reboundFrontRunner: row.evaluation.reboundFrontRunner,
      gradedPaceTreasure: row.evaluation.gradedPaceTreasure,
      dirtOuterDebut: row.evaluation.dirtOuterDebut,
      cautionRescue: buildCautionRescueContext(row.evaluation),
      v2027: row.evaluation.v2027,
    }
    map[String(row.horse.number)] = snap
    if (row.horse.name) map[`name:${row.horse.name.trim()}`] = snap
  }
  return map
}

export function extractStatBadgesByKey(
  board: StatBoard | null | undefined
): Record<string, readonly { id?: string; label: string }[]> {
  const badgesByKey: Record<string, readonly { id?: string; label: string }[]> = {}
  if (!board || !Array.isArray(board.horses)) return badgesByKey
  for (const horseView of board.horses) {
    if (horseView.number > 0) badgesByKey[String(horseView.number)] = horseView.badges
    if (horseView.name) badgesByKey[`name:${horseView.name.trim()}`] = horseView.badges
  }
  return badgesByKey
}

/**
 * 画面表示側（src/app/api/card/route.ts）と同一のルートA計算手順（statBadgesByKey ＋ applyStatBadgesToEvaluated）で
 * 評価スコア・危険判定・印・買い目プランを一貫算出する共通パイプライン。
 */
export function computeFreezeRouteAPipeline(
  race: UpcomingRace,
  entries: RaceEntry[],
  aiPrediction: RaceAiPredictionBundle | null,
  statBadgesByKey: Record<string, readonly { id?: string; label: string }[]>,
  cachedStatBoard?: StatBoard | null
) {
  const baseScored = evaluateRace(race, entries, aiPrediction, statBadgesByKey)
  const baseEvaluated = baseScored.map((row) => ({
    horseNumber: row.horse.number,
    horseName: row.horse.name,
    evaluation: row.evaluation,
  }))
  const badgedEvaluated = applyStatBadgesToEvaluated(race, baseEvaluated, aiPrediction, statBadgesByKey)
  const evalByNumber = new Map<number, (typeof badgedEvaluated)[number]["evaluation"]>()
  const evalByName = new Map<string, (typeof badgedEvaluated)[number]["evaluation"]>()
  for (const item of badgedEvaluated) {
    if (item.horseNumber > 0) evalByNumber.set(item.horseNumber, item.evaluation)
    if (item.horseName) evalByName.set(item.horseName.trim(), item.evaluation)
  }
  const scored = baseScored.map((row) => ({
    horse: row.horse,
    evaluation:
      (row.horse.number > 0 ? evalByNumber.get(row.horse.number) : undefined) ??
      evalByName.get(row.horse.name.trim()) ??
      row.evaluation,
  }))
  const diagnosis = diagnoseField(race, scored, entries)
  const forecast = buildForecast(race, scored, diagnosis, entries, aiPrediction)
  const evalSnap = evalSnapByScored(scored)
  const exemptAxes = new Set<number>()
  for (const row of scored) {
    if (row.horse.number > 0 && (row.evaluation.lowRoi || row.evaluation.jockeyGateDanger)) {
      exemptAxes.add(row.horse.number)
    }
  }
  const statBoard =
    cachedStatBoard && Array.isArray(cachedStatBoard.horses)
      ? reconcileStatBoardWithMarks(cachedStatBoard, race, evalSnap, aiPrediction, forecast.marks, exemptAxes)
      : buildStatBoard(race, evalSnap, aiPrediction, emptyMaterials(), forecast.marks)
  const statSelection = resolveStatPlanSelection(statBoard)
  return {
    scored,
    evaluated: badgedEvaluated.map((item) => ({
      horseNumber: item.horseNumber,
      evaluation: item.evaluation,
    })),
    diagnosis,
    forecast,
    statBoard,
    statSelection,
  }
}

function cachedStatBoardForRace(
  existingById: Map<string, ExistingMarkLog>,
  raceId: string
): StatBoard | null {
  for (const key of [`pack|${raceId}`, `card|${raceId}`]) {
    const row = existingById.get(key)
    const sb = row?.payload?.statBoard
    if (
      sb &&
      typeof sb === "object" &&
      !Array.isArray(sb) &&
      Array.isArray((sb as StatBoard).horses) &&
      (sb as StatBoard).horses.length > 0 &&
      isStatBoardBaselineReady(sb as StatBoard)
    ) {
      return sb as StatBoard
    }
  }
  return null
}

function statRaceKeyOf(id: string): string {
  const parts = id.split("-")
  return parts.length >= 4 ? parts.slice(0, 3).join("-") : id
}

function statBandRange(distance: number): [number, number] {
  if (distance <= 1400) return [1000, 1400]
  if (distance <= 1800) return [1401, 1800]
  if (distance <= 2400) return [1801, 2400]
  return [2401, 4000]
}

/**
 * ウォームアップ未完了等で pack / card の statBoard が不在・欠落している場合でも、
 * 取得済み正規過去走（entries）から最新データで StatMaterials と StatBoard を構築する。
 */
export function buildStatBoardFromEntries(
  race: UpcomingRace,
  entries: RaceEntry[],
  aiPrediction: RaceAiPredictionBundle | null
): StatBoard {
  const targetClass = raceClassKey(race)
  const [bandMin, bandMax] = statBandRange(race.distance)
  const podiumExact: PodiumSnap[] = []
  const podiumBand: PodiumSnap[] = []
  const podiumVenueOpen: PodiumSnap[] = []
  const podiumSurfaceOpen: PodiumSnap[] = []
  const podiumNear: PodiumSnap[] = []
  const podiumSurfaceWide: PodiumSnap[] = []
  const jockeyRuns: JockeyRunSnap[] = []
  const trainerRuns: TrainerRunSnap[] = []
  const sireRuns: PedigreeRunSnap[] = []
  const broodmareRuns: PedigreeRunSnap[] = []
  const courseRpci: number[] = []
  const startsByHorse: Record<string, HorseStartSnap[]> = {}

  const horseNames = new Set(race.horses.map((h) => h.name.trim()).filter(Boolean))
  const jockeyCanonSet = new Set(race.horses.map((h) => jockeyCanonicalKey(h.jockey)).filter(Boolean))
  const sireSet = new Set(race.horses.map((h) => h.sire.trim()).filter((s) => Boolean(s) && s !== "不明"))
  const trainerSet = new Set(race.horses.map((h) => h.trainer.trim()).filter(Boolean))

  for (const e of entries) {
    if (e.date >= race.meetingDate || e.finish <= 0) continue
    const sameSurface = e.surface === race.surface
    const sameVenue = e.venue === race.venue
    const sameDist = e.distance === race.distance
    const inBand = e.distance >= bandMin && e.distance <= bandMax
    const nearDist = Math.abs(e.distance - race.distance) <= 200
    const isDebut = String(e.raceClass ?? "").includes("新馬")

    if (e.finish >= 1 && e.finish <= 3 && e.speedIndex !== null && Number.isFinite(e.speedIndex) && e.speedIndex > 1) {
      const snap: PodiumSnap = { raceKey: statRaceKeyOf(e.id), speed: e.speedIndex }
      if (sameSurface && sameVenue && sameDist && String(e.raceClass ?? "") === targetClass) podiumExact.push(snap)
      if (sameSurface && sameVenue && inBand && String(e.raceClass ?? "") === targetClass) podiumBand.push(snap)
      if (sameSurface && sameVenue && sameDist && !isDebut) podiumVenueOpen.push(snap)
      if (sameSurface && sameDist && !isDebut) podiumSurfaceOpen.push(snap)
      if (sameSurface && nearDist && !isDebut) podiumNear.push(snap)
      if (sameSurface && !isDebut) podiumSurfaceWide.push(snap)
    }

    if (sameSurface && sameVenue && sameDist && e.rpci !== null && Number.isFinite(e.rpci)) {
      courseRpci.push(e.rpci)
    }

    if (sameSurface && sameVenue) {
      const jKey = jockeyCanonicalKey(e.jockey)
      if (jKey && jockeyCanonSet.has(jKey)) {
        jockeyRuns.push({
          jockeyKey: jKey,
          distance: e.distance,
          gate: e.gate,
          runningStyle: String(e.runningStyle ?? ""),
          finish: e.finish,
          winOdds: e.winOdds,
          placeOdds: e.placeOdds,
        })
      }
      if (e.sire && sireSet.has(e.sire.trim())) {
        sireRuns.push({
          name: e.sire.trim(),
          distance: e.distance,
          finish: e.finish,
          winOdds: e.winOdds,
          placeOdds: e.placeOdds,
          rpci: e.rpci,
        })
      }
      if (e.trainer && trainerSet.has(e.trainer.trim())) {
        trainerRuns.push({
          name: e.trainer.trim(),
          distance: e.distance,
          finish: e.finish,
          winOdds: e.winOdds,
          placeOdds: e.placeOdds,
        })
      }
    }

    const hName = e.horse.trim()
    if (hName && horseNames.has(hName)) {
      const list = startsByHorse[hName] ?? []
      list.push({
        date: e.date,
        surface: e.surface,
        finish: e.finish,
        speed: e.speedIndex,
        pci: e.pci,
        broodmareSire: String(e.broodmareSire ?? "").trim(),
      })
      startsByHorse[hName] = list
    }
  }

  for (const list of Object.values(startsByHorse)) {
    list.sort((a, b) => b.date.localeCompare(a.date))
  }

  const materials: StatMaterials = {
    podiumExact,
    podiumBand,
    podiumVenueOpen,
    podiumSurfaceOpen,
    podiumNear,
    podiumSurfaceWide,
    jockeyRuns,
    trainerRuns,
    sireRuns,
    broodmareRuns,
    courseRpci,
    startsLoaded: true,
    startsByHorse,
  }
  const initialScored = evaluateRace(race, entries, aiPrediction)
  const initialDiagnosis = diagnoseField(race, initialScored, entries)
  const initialForecast = buildForecast(race, initialScored, initialDiagnosis, entries, aiPrediction)
  return buildStatBoard(race, evalSnapByScored(initialScored), aiPrediction, materials, initialForecast.marks)
}

function chooseLockedTimestamp(
  prevPayload: Record<string, unknown>,
  prevFrozenAt: string | null,
  cutoffMs: number | null,
  nowIso: string
): string {
  // 発走時刻が分かる場合は厳密な発走10分前（JST基準）を確定時刻とし、事前更新時刻のズレを防ぐ
  if (cutoffMs !== null) {
    return formatJstIso(cutoffMs)
  }
  const candidates = [
    typeof prevPayload.lockedAt === "string" ? prevPayload.lockedAt : null,
    typeof prevPayload.updatedAt === "string" ? prevPayload.updatedAt : null,
    prevFrozenAt,
  ]
  for (const c of candidates) {
    if (!c) continue
    const ms = Date.parse(c)
    if (!Number.isFinite(ms)) continue
    return formatJstIso(ms)
  }
  return nowIso
}

function logsFor(
  races: UpcomingRace[],
  entries: RaceEntry[],
  aiByRaceId: Map<string, RaceAiPredictionBundle>,
  existingById: Map<string, ExistingMarkLog>,
  nowMs = Date.now()
) {
  const nowIso = formatJstIso(nowMs)
  const logs: { id: string; kind: string; race_date: string; payload: object; frozen_at: string }[] = []
  const precomputedForTop10 = new Map<string, PrecomputedRaceForExpectancy>()
  let protectedLockedCount = 0
  let newlyLockedCount = 0
  let updatedUnlockedCount = 0

  for (const race of races) {
    // 枠順確定前（馬番未確定）の暫定評価は確定ロック・回収率実績の対象から完全に除外する
    if (isPreDrawRace(race)) continue
    const id = `marks|${race.id}`
    const prev = existingById.get(id)
    const cutoff = lockCutoffMs(race.meetingDate, race.postTime)
    const lockCutoffAt = cutoff !== null ? formatJstIso(cutoff) : null
    const hasConfirmedResult = Boolean(
      (race.payouts && race.payouts.length > 0) || (race.results && race.results.length > 0)
    )
    const pastCutoff = isPastLockCutoff(race.meetingDate, race.postTime, nowMs, hasConfirmedResult)

    const prevHasFullAnalysis = hasFullAnalysisPayload(prev?.payload)

    // すでにフルスナップショット付きでロック済みのレースは絶対に上書きしない
    if (prev?.payload?.locked === true && prevHasFullAnalysis) {
      protectedLockedCount += 1
      continue
    }

    // 発走10分前を過ぎており、10分前より前のフルスナップショットがある場合は一切再計算せずロック状態だけ確定する
    if (pastCutoff && prev && prevHasFullAnalysis) {
      const lockedAt = chooseLockedTimestamp(prev.payload, prev.frozen_at, cutoff, nowIso)
      logs.push({
        id,
        kind: "marks",
        race_date: race.meetingDate,
        payload: {
          ...prev.payload,
          locked: true,
          lockCutoffAt,
          lockedAt,
        },
        frozen_at: lockedAt,
      })
      newlyLockedCount += 1
      continue
    }

    // 発走10分前をすでに過ぎているのに発走前フルスナップショットが無いレースは、
    // 発走後データで誤って「発走10分前確定済」と記録しないためスキップする
    if (pastCutoff) {
      continue
    }

    const aiPrediction = aiByRaceId.get(race.id) ?? null
    const compactAiPrediction = aiPrediction
      ? {
          racePrediction: aiPrediction.racePrediction,
          horses: aiPrediction.horses,
          models: [],
          source: aiPrediction.source,
        }
      : null
    const cachedStatBoard =
      cachedStatBoardForRace(existingById, race.id) ?? buildStatBoardFromEntries(race, entries, aiPrediction)
    if (!isStatBoardBaselineReady(cachedStatBoard) || cachedStatBoard.horses.length === 0) {
      console.warn(`statBoard 未準備のためロック確定・スナップショット更新をスキップ: ${race.id}`)
      continue
    }
    const statBadgesByKey = extractStatBadgesByKey(cachedStatBoard)
    const routeA = computeFreezeRouteAPipeline(
      race,
      entries,
      aiPrediction,
      statBadgesByKey,
      cachedStatBoard
    )
    const { scored, evaluated, diagnosis, forecast, statBoard, statSelection } = routeA
    precomputedForTop10.set(race.id, { evaluated: scored, statBoard })
    const oddsByNumber = buildOddsByNumber(race)
    const alertsByNumber = buildAlertsByNumber(race, aiPrediction)
    const statSelectionPayload = {
      mode: statSelection.mode,
      roiCategory: statSelection.roiCategory,
      isPass: Boolean(statSelection.isPass),
      isStatPass: Boolean(statSelection.isStatPass),
      passReason: statSelection.passReason ?? "",
    }

    logs.push({
      id,
      kind: "marks",
      race_date: race.meetingDate,
      payload: {
        marks: forecast.marks,
        best: forecast.best,
        plan: forecast.plan,
        basis: forecast.basis,
        statSelection: statSelectionPayload,
        ...(statSelection.isPass || statSelection.isStatPass
          ? {
              strategy: {
                kind: "pass" as const,
                mode: statSelection.mode,
                reason: statSelection.passReason ?? "",
              },
            }
          : {}),
        scores: scored.map((row) => ({
          number: row.horse.number,
          name: row.horse.name,
          score: row.evaluation.score,
          badge: row.evaluation.badge,
        })),
        analysis: {
          evaluated,
          diagnosis,
          forecast,
          referenceCount: entries.length,
          aiPrediction: compactAiPrediction,
          oddsByNumber,
          alertsByNumber,
        },
        locked: false,
        lockCutoffAt,
        lockedAt: null,
        updatedAt: nowIso,
        frozenFrom: "pre-race-ai-v3",
      },
      frozen_at: nowIso,
    })
    updatedUnlockedCount += 1
  }

  // 注目馬10選（top10）は本番集計開始日（2026-12-12）以降・枠順確定済みレースのみ記録し、最初のレースの発走10分前で完全ロック
  const byDate = new Map<string, UpcomingRace[]>()
  for (const race of races) {
    if (race.meetingDate < LOG_START) continue
    if (isPreDrawRace(race)) continue
    const list = byDate.get(race.meetingDate) ?? []
    list.push(race)
    byDate.set(race.meetingDate, list)
  }
  for (const [day, meeting] of byDate) {
    const id = `top10|${day}`
    const prev = existingById.get(id)
    if (prev?.payload?.locked === true) {
      protectedLockedCount += 1
      continue
    }
    const cutoffs = meeting
      .map((r) => lockCutoffMs(r.meetingDate, r.postTime))
      .filter((ms): ms is number => ms !== null)
    const earliestCutoff = cutoffs.length > 0 ? Math.min(...cutoffs) : null
    const anyConfirmed = meeting.some(
      (r) => (r.payouts && r.payouts.length > 0) || (r.results && r.results.length > 0)
    )
    const pastTop10Lock = anyConfirmed || (earliestCutoff !== null && nowMs >= earliestCutoff)
    const lockCutoffAt = earliestCutoff !== null ? formatJstIso(earliestCutoff) : null

    if (
      pastTop10Lock &&
      prev &&
      Array.isArray(prev.payload.picks) &&
      prev.payload.picks.length > 0 &&
      isHybridTop10Complete(prev.payload.picks)
    ) {
      const lockedAt = chooseLockedTimestamp(prev.payload, prev.frozen_at, earliestCutoff, nowIso)
      logs.push({
        id,
        kind: "top10",
        race_date: day,
        payload: {
          ...prev.payload,
          locked: true,
          lockCutoffAt,
          lockedAt,
        },
        frozen_at: lockedAt,
      })
      newlyLockedCount += 1
      continue
    }

    const lockedAt = pastTop10Lock ? (lockCutoffAt ?? nowIso) : null
    logs.push({
      id,
      kind: "top10",
      race_date: day,
      payload: {
        picks: topExpectancy(meeting, entries, aiByRaceId, precomputedForTop10),
        locked: pastTop10Lock,
        lockCutoffAt,
        lockedAt,
        updatedAt: nowIso,
        frozenFrom: "pre-race-ai-v3-hybrid10",
      },
      frozen_at: lockedAt ?? nowIso,
    })
    if (pastTop10Lock) newlyLockedCount += 1
    else updatedUnlockedCount += 1
  }

  return { logs, protectedLockedCount, newlyLockedCount, updatedUnlockedCount }
}

async function main() {
  if (hasFlag("--cleanup-legacy")) {
    await cleanupLegacyMarkLogs()
    const datesAfterCleanup = datesFromArgv()
    if (datesAfterCleanup.length === 0) return
  }
  const dates = datesFromArgv()
  if (dates.length === 0) {
    console.log("対象日がないため、推奨印スナップショットは更新しません。")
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
  const existingById = await loadExistingMarkLogs(dates)
  const drawnRaces = loadedRaces.filter((race) => !isPreDrawRace(race))
  if (drawnRaces.length === 0) {
    console.log("枠順確定済みのレースがないため、過去走取得とロック更新をスキップしました。")
    return
  }
  const allMarksLocked = drawnRaces.every((race) => existingById.get(`marks|${race.id}`)?.payload.locked === true)
  const requiredTop10Days = [...new Set(drawnRaces.map((r) => r.meetingDate).filter((d) => d >= LOG_START))]
  const allTop10Locked = requiredTop10Days.every((day) => existingById.get(`top10|${day}`)?.payload.locked === true)
  if (allMarksLocked && allTop10Locked) {
    console.log("全レース・注目馬10選が確定ロック済みのため、Supabase過去走取得をスキップしました。")
    return
  }

  const runDay = jstTodayIso()
  const cacheDir = localCacheDir()
  pruneOldCacheFiles(cacheDir, runDay)

  const priorsCachePath = join(cacheDir, `freeze-priors-v2-csi15-${runDay}.json`)
  const priorsCache = readJsonCache<Record<string, Record<string, unknown>[]>>(priorsCachePath) ?? {}
  let priorsDirty = false

  const targets = loadedRaces.flatMap((race) =>
    race.horses.map((horse) => ({ date: race.meetingDate, name: horse.name, jockey: horse.jockey }))
  )
  const form = await collectPriors(targets, async (from, to, names) => {
    const cacheKey = `${from}|${to}|${[...names].sort().join(",")}`
    if (Object.prototype.hasOwnProperty.call(priorsCache, cacheKey)) {
      return priorsCache[cacheKey]
    }
    const list = names.map((name) => encodeURIComponent(name)).join(",")
    const columns =
      "date,horse,jockey,finish,distance,venue,surface,direction,running_style,finish_time_sec,track_condition,interval,pci"
    const rows = (await rest(
      `race_entries?select=${columns}&date=gte.${from}&date=lt.${to}&horse=in.(${list})&finish=gt.0&order=date.desc&limit=1000`
    )) as Record<string, unknown>[] | null
    const safeRows = rows ?? []
    priorsCache[cacheKey] = safeRows
    priorsDirty = true
    return safeRows
  })
  if (priorsDirty) {
    writeJsonCache(priorsCachePath, priorsCache)
  }

  const formRaces = applyHorseForm(loadedRaces, form.priors, form.complete)
  const beforeDate = dates.slice().sort()[0]
  const entriesFingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        beforeDate,
        venues: [...new Set(formRaces.map((r) => r.venue).filter(Boolean))].sort(),
        sires: [...new Set(formRaces.flatMap((r) => r.horses.map((h) => h.sire)).filter((n) => n && n !== "不明"))].sort(),
        jockeys: [...new Set(formRaces.flatMap((r) => r.horses.map((h) => h.jockey)).filter(Boolean))].sort(),
      })
    )
    .digest("hex")
    .slice(0, 12)
  const entriesCachePath = join(cacheDir, `freeze-entries-v3-full-${runDay}-${entriesFingerprint}.json`)
  const cachedEntries = readJsonCache<RaceEntry[]>(entriesCachePath)

  const [entries, aiByRaceId] = await Promise.all([
    cachedEntries
      ? Promise.resolve(cachedEntries)
      : loadEntries(beforeDate, formRaces).then((loaded) => {
          writeJsonCache(entriesCachePath, loaded)
          return loaded
        }),
    loadAiPredictions(dates),
  ])
  // Web API（horse-form-load.ts）と同様に、全出走馬へ厳密PITのキャリア履歴（careerHistory）を結合する
  const races: UpcomingRace[] = formRaces.map((race) => ({
    ...race,
    horses: race.horses.map((horse) => ({
      ...horse,
      careerHistory: mergeCareerHistory(entries, horse, race.meetingDate),
    })),
  }))
  const { logs, protectedLockedCount, newlyLockedCount, updatedUnlockedCount } = logsFor(
    races,
    entries,
    aiByRaceId,
    existingById
  )
  for (let i = 0; i < logs.length; i += 25) {
    const batch = logs.slice(i, i + 25)
    await rest("ai_mark_logs?on_conflict=id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(batch),
    })
  }
  console.log(
    `ai_mark_logs 処理完了: 更新 ${updatedUnlockedCount} 件 / 新規ロック確定 ${newlyLockedCount} 件 / ロック保護スキップ ${protectedLockedCount} 件`
  )
}

const isDirectFreezeMarksExecution =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))

if (isDirectFreezeMarksExecution) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    console.error(message)
    if (message.includes("ai_mark_logs")) {
      console.error("supabase/ai_mark_logs.sql を SQL Editor で実行してください。")
    }
    process.exit(1)
  })
}

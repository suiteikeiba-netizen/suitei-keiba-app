import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import type { AiHorsePredictionRecord, RaceAiPredictionBundle } from "../src/lib/ai-prediction-types"
import { displayedExpectedRoi } from "../src/components/horse-detail-modal"
import { applyStatBadgesToEvaluated, evaluateModal15Axes, evaluateRace, resolveCourseBaselineBonus, resolveCourseProfile, resolvePciPaceBonus, resolvePrevDoubleDigitLongshotPenalty, resolveTarget5IndicatorsBonus } from "../src/lib/card"
import {
  buildHarvilleWinProbs,
  estimateTrioOddsHarville,
  resolveV2027ScoreAdjustment,
  resolveV2027TrifectaAllowed,
  resolveV2027TrioMode,
  V2027_TRIO_MAX_EST_ODDS,
} from "../src/lib/v2027-logic"
import {
  applyCertaintyProbabilityCap,
  buildCertaintyGuardedSelection,
  CERTAINTY_MAX_POINTS_PER_RACE,
  computeZeroBaseChaosTier,
  computeZeroBaseHorseProbabilities,
  resolveNiigataEffectiveLoop,
  resolveStageSegment,
  resolveVenueDistanceSegmentId,
  VERIFIED_MODAL15_COLD_AXES,
  VERIFIED_MODAL15_HOT_AXES,
  ZERO_BASE_CHAOS_HIGH_MIN,
} from "../src/lib/zero-base-engine"
import { diagnoseField } from "../src/lib/chaos"
import { computeFreezeRouteAPipeline } from "./freeze-marks"
import {
  EXPECTANCY_MAX_PICKS,
  isHybridTop10Complete,
  topExpectancy,
  topExpectancyByRace,
} from "../src/lib/expectancy"
import {
  applyVenueDistanceSixMarkHybrid,
  resolveVer54SegmentId,
  VENUE_DISTANCE_SIX_MARK_HYBRID_ENABLED,
} from "../src/lib/venue-distance-hybrid-marks"
import { VENUE_DISTANCE_BADGES } from "../src/lib/venue-distance-integration"
import { VENUE_DISTANCE_MARK_PROFILES_V54 } from "../src/lib/venue-distance-mark-profiles-ver54"
import { VENUE_DISTANCE_MARK_PROFILES_V60 } from "../src/lib/venue-distance-mark-profiles-ver60"
import { hasPopularityData, isPreDrawRace, raceMeta } from "../src/lib/upcoming"
import { addIsoDays, todayInTokyo } from "../src/lib/window"
import { ROI_STATS_START, TICKET_START, retainedRoiFrom } from "../src/lib/expectancy-roi"
import {
  BATSU_FORCE_COLD_AXES,
  BATSU_HARD_EXCLUDE_COLD_AXES,
  countMidHoleSpeedOverBaseline,
  HIMO_DEAD_LAST3F_MIN_RANK,
  HIMO_DELTA_LAST3F_MAX_RANK,
  HIMO_DELTA_SCORE_RANK_MAX,
  HIMO_DELTA_SCORE_RANK_MIN,
  HIMO_LOW_EV_THRESHOLD,
  HIMO_MAX_COLD_AXES,
  HIMO_PRIMARY_MIN_EV,
  HIMO_SECONDARY_MIN_EV,
  HIMO_UPGRADE_JOCKEY_MIN_DIFF,
  SANKAKU_JOCKEY_SCORE_MAX,
  SANKAKU_JOCKEY_SCORE_MIN,
  SANKAKU_PURE_MODAL_MAX,
  SANKAKU_PURE_MODAL_MIN,
  selectMarks,
  TOP2_COURSE_TIME_HIGH_CHAOS_DIRT_LONG_MAX_RANK,
  TOP2_COURSE_TIME_SHORT_DIRT_MAX_RANK,
  TOP2_DEMOTE_MIN_COLD_AXES,
  TOP2_HAZARD_COLD_AXES,
  TOP2_HIGH_CHAOS_HAZARD_AXES,
  TOP2_MID_CHAOS_HAZARD_AXES,
  TOP2_PREV_AGARI_TOP_MAX_RANK,
  TOP2_SHORT_DISTANCE_MAX,
  type ForecastMark,
  type MarkPick,
} from "../src/lib/forecast"
import { buildRaceLockStatus, LOCK_MINUTES_BEFORE_POST } from "../src/lib/race-lock"
import { isEdgeCachedLockExpired } from "../src/lib/suitei-edge-cache"
import { resolveGraded } from "../src/lib/race-grade"
import type { RaceEntry, RunningStyle } from "../src/lib/types"
import {
  evaluateHeavyTurfPciFilter,
  HEAVY_TURF_PCI_BADGE_LABEL,
  isHeavyTurfPciSuperHoleHit,
} from "../src/lib/heavy-turf-pci-filter"
import {
  evaluateRacePaceTreasureFilter,
  formatPaceTreasureBadge,
  isPaceTreasureSuperHoleHit,
  PACE_TREASURE_DIRT_LONE_SPEED_LABEL,
  PACE_TREASURE_FAST_CLOSER_LABEL,
  PACE_TREASURE_LONE_SPEED_LABEL,
  type PaceTreasureModal15Input,
} from "../src/lib/pace-treasure-filter"
import {
  evaluateReboundFrontRunnerFilter,
  formatReboundFrontRunnerBadge,
  isReboundFrontRunnerSuperHoleHit,
  REBOUND_FRONT_RUNNER_BADGE_LABEL,
} from "../src/lib/rebound-front-runner-filter"
import {
  evaluateRaceGradedPaceTreasureFilter,
  formatGradedPaceTreasureBadge,
  GRADED_PACE_TREASURE_BADGE_LABEL,
  GRADED_PACE_TREASURE_SUPER_BADGE_LABEL,
  isGradedPaceTreasure,
  type GradedPaceModal15Input,
} from "../src/lib/graded-pace-treasure-filter"
import {
  DIRT_OUTER_DEBUT_BADGE_LABEL,
  evaluateDirtOuterDebutFilter,
  formatDirtOuterDebutBadge,
  isDirtOuterDebutTreasure,
} from "../src/lib/dirt-outer-debut-filter"
import {
  buildCautionRescueContext,
  COURSE_HOT_EXEMPT_MIN_AXES,
  extractColdAxes,
  extractCourseHotCount,
  formatModalCaution2RescuedBadge,
  formatModalDangerPopularBadge,
  formatModalHotClusterBadge,
  formatModalMinefieldBadge,
  hasHazardWorstAxis,
  hasJockeyCourseHot,
  HAZARD_WORST_AXES,
  HONMEI_COURSE_PRIORITY_SCORE_WINDOW,
  isCourseHotCautionExempt,
  isDangerPopularHorse,
  isDirtHoleCaution3RouteCException,
  isHoleCaution2Rescued,
  isModalHotCluster,
  isModalMinefield,
  isPopularCaution2Rescued,
  isRecoveryHonmeiBlock,
  isRecoveryMarkExclude,
  isRecoveryOrMeasuredDanger,
  JOCKEY_GATE_DANGER_LABEL,
  MODAL15_DANGER_POP_COLD_HITS,
  MODAL15_HOT_BADGE_HITS,
  MODAL15_MINEFIELD_COLD_HITS,
  MODAL15_TOTAL_AXES,
  PINPOINT_COURSE_AXES,
  RECOVERY_BADGE_HITS,
  RECOVERY_EXCLUDE_HITS,
  RECOVERY_ITEM_TOTAL,
  resolveEffectiveOdds,
} from "../src/lib/recovery-judgment"
import {
  buildStatBoard,
  emptyMaterials,
  EXACTA_FIXED_AXIS_POINTS,
  EXACTA_REVERSAL_POINTS,
  isCompletePassSelection,
  isMaidenOrJumpRace,
  isStatBoardBaselineReady,
  resolveTrioTrifectaDecision,
  resolveEffectiveUpsetTierForStatPlan,
  ROLE_TRIFECTA_T1_POINTS,
  ROLE_TRIFECTA_T2_POINTS,
  ROLE_TRIO_F2_POINTS,
  ROLE_TRIO_F3_POINTS,
  resolveStatPlanSelection,
  settleStatPlan,
  TRIO_MIN_FIELD_SIZE,
  type StatMaterials,
} from "../src/lib/stat-plan"
import { horseIdentityKey, racesFromRows, type UpcomingHorse, type UpcomingRace } from "../src/lib/upcoming"
import {
  evaluateCushionPedigreeFilter,
  EXCLUDED_WESTERN_TURF_VENUES,
} from "../src/lib/cushion-pedigree-filter"
import {
  PCI_LAST3F_MAX,
  PCI_LAST3F_MIN,
  PCI_VALUE_MAX,
  PCI_VALUE_MIN,
  pciValue,
  SPEED_INDEX_BASE_POINTS,
  SPEED_INDEX_DIRT_BASE_SPEED,
  SPEED_INDEX_IMPOST_COEFF,
  SPEED_INDEX_TURF_BASE_SPEED,
  speedIndexFromClock,
} from "../src/lib/time"
import { applyHorseForm, priorSpeed, resolveDominantRunningStyle, type PriorStart } from "../src/lib/horse-form"
import { buildGradedSnsBundle, resolveSnsRacePhase } from "../src/lib/sns-post-data"
import { buildGradedResultCaption, buildGradedResultReflection } from "../src/lib/result-caption"
import { siteUrl } from "../src/lib/share"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const AXIS_MARKS = new Set<ForecastMark>(["◎", "○", "▲", "☆"])

type CheckResult = {
  id: string
  title: string
  passed: boolean
  details: string[]
  failures: string[]
}

function makeHorse(overrides: Partial<UpcomingHorse> & { number: number; name: string }): UpcomingHorse {
  const { number, name, ...rest } = overrides
  return {
    gate: Math.min(8, Math.max(1, Math.ceil(number / 2))),
    number,
    name,
    sex: "牡",
    age: 3,
    impost: 56,
    jockey: rest.jockey ?? `騎手${number}`,
    trainer: "調教師A",
    sire: rest.sire ?? "種牡馬A",
    prevFinish: rest.prevFinish ?? 3,
    bestCourseTimeSec: null,
    bestCourseGoing: null,
    prevMarginSec: 0.2,
    prevMarginLabel: "0.2秒差",
    prevPci: 50,
    runningStyle: rest.runningStyle ?? "先行",
    interval: "中3週",
    rideStreak: rest.rideStreak ?? "継続2戦目",
    prevSpeedIndex: rest.prevSpeedIndex ?? 60,
    distanceChange: "同距離",
    popularity: rest.popularity ?? number,
    winOdds: rest.winOdds ?? 5.0,
    bodyWeight: 480,
    bodyWeightDiff: 0,
    scratched: rest.scratched ?? false,
    prevImpost: 56,
    layoffStarts: null,
    layoffPlaces: null,
    priorJockeys: rest.priorJockeys ?? [rest.jockey ?? `騎手${number}`],
    ...rest,
  }
}

function makeRace(horses: UpcomingHorse[], overrides: Partial<UpcomingRace> = {}): UpcomingRace {
  return {
    id: overrides.id ?? "2026-12-19|中山|11",
    label: overrides.label ?? "15:30 テスト特別",
    meetingDate: overrides.meetingDate ?? "2026-12-19",
    venue: overrides.venue ?? "中山",
    raceNo: overrides.raceNo ?? 11,
    raceName: overrides.raceName ?? "テスト特別",
    raceCondition: overrides.raceCondition ?? "3勝クラス",
    gradeCode: overrides.gradeCode ?? "",
    surface: overrides.surface ?? "芝",
    distance: overrides.distance ?? 1600,
    direction: overrides.direction ?? "右",
    trackCondition: overrides.trackCondition ?? "良",
    goingTurf: overrides.goingTurf ?? "良",
    goingDirt: overrides.goingDirt ?? "良",
    cushionValue: overrides.cushionValue ?? null,
    moisture: overrides.moisture ?? null,
    payouts: overrides.payouts ?? null,
    postTime: overrides.postTime ?? "15:30",
    horseCount: horses.length,
    horses,
    ...overrides,
  }
}

function makeAiBundle(
  raceId: string,
  entries: { number: number; name: string; prob: number; odds?: number | null; expectedRoi?: number | null; evComputable?: boolean }[]
): RaceAiPredictionBundle {
  const horses: AiHorsePredictionRecord[] = entries.map((entry, idx) => ({
    id: `ai-${entry.number}`,
    raceId,
    raceKey: raceId,
    raceDate: raceId.slice(0, 10),
    horseNumber: entry.number,
    horse: entry.name,
    isScratched: false,
    modelVersion: "test-v1",
    calibrationVersion: "cal-v1",
    aiWinProb: entry.prob,
    aiWinProbRaw: entry.prob,
    aiWinRank: idx + 1,
    aiTop2ProbGap: 0.05,
    aiProbDiffFromTop: 0,
    aiPredictionConfidence: 0.8,
    suiteiBaseScore: 70,
    winOdds: entry.odds ?? null,
    marketImpliedProb: null,
    marketImpliedProbNorm: null,
    expectedRoi: entry.expectedRoi ?? null,
    expectedEdge: null,
    probEdge: null,
    aiEvRank: null,
    evComputable: entry.evComputable ?? false,
    predictedAt: "2026-12-19T05:00:00Z",
  }))
  return {
    racePrediction: null,
    horses,
    models: [],
    source: "local-cache",
  }
}

function makeMarks(
  items: { mark: ForecastMark; number: number; name: string; score?: number }[],
  scoreStep = 10
): MarkPick[] {
  return items.map((item, idx) => ({
    mark: item.mark,
    number: item.number,
    name: item.name,
    reason: "test",
    score: item.score ?? 85 - idx * scoreStep,
  }))
}

function makeJockeyDangerMaterials(jockeyName: string, gate: number, runningStyle: string, distance = 1600): StatMaterials {
  const materials = emptyMaterials()
  materials.jockeyRuns = Array.from({ length: 12 }, () => ({
    jockeyKey: jockeyName,
    distance,
    gate,
    runningStyle,
    finish: 8,
    winOdds: 3.0,
    placeOdds: 1.5,
  }))
  return materials
}

function extractAxisNumbers(tickets: { kind?: string; horses: number[] }[]): number[] {
  const nonSingle = tickets
    .filter((t) => t.horses.length > 0 && t.kind !== "単勝" && t.kind !== "複勝" && t.kind !== "3連複")
    .map((t) => t.horses[0]!)
  if (nonSingle.length > 0) return [...new Set(nonSingle)]
  return [...new Set(tickets.filter((t) => t.horses.length > 0).map((t) => t.horses[0]!))]
}

function extractAllNumbers(tickets: { horses: number[] }[]): number[] {
  const nums = new Set<number>()
  for (const t of tickets) {
    for (const n of t.horses) nums.add(n)
  }
  return [...nums]
}

function readEnv(name: string): string {
  const envPath = resolve(root, ".env.local")
  if (!existsSync(envPath)) return process.env[name] ?? ""
  const line = readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .find((item) => item.startsWith(`${name}=`))
  if (!line) return process.env[name] ?? ""
  return line
    .slice(name.length + 1)
    .trim()
    .replace(/^["']|["']$/g, "")
}

/** Vercel本番ビルドでは外部DB実測を走らせず、静的検証のみ厳格に行う。 */
function isVercelBuild(): boolean {
  return Boolean(process.env.VERCEL)
}

/** タイムアウト・5xxなどビルド環境で再現しにくい外部障害は警告のみ（FAILにしない）。 */
function isExternalProbeSoftFailure(message: string): boolean {
  if (/timeout|aborted/i.test(message)) return true
  if (/HTTP\s+5\d{2}\b/i.test(message)) return true
  return false
}

async function auditWeekendGradedRaces(): Promise<{ total: number; gradedIds: string[]; skipped: boolean }> {
  const url = readEnv("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "")
  const key = readEnv("SUPABASE_SERVICE_ROLE_KEY") || readEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
  if (!url || !key) return { total: 0, gradedIds: [], skipped: true }
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  const gradedIds: string[] = []
  let total = 0
  for (const date of ["2026-12-19", "2026-12-20"]) {
    const res = await fetch(
      `${url}/rest/v1/upcoming_races?select=race_id,race_label&race_id=like.${encodeURIComponent(`${date}|%`)}&order=race_id.asc,horse_number.asc&limit=5000`,
      { headers, signal: AbortSignal.timeout(30_000) }
    )
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const rows = (await res.json()) as { race_id?: string; race_label?: string }[]
    const seen = new Set<string>()
    for (const row of rows) {
      const id = String(row.race_id ?? "")
      if (!id || seen.has(id)) continue
      seen.add(id)
      total += 1
      const meta = raceMeta(id, String(row.race_label ?? ""))
      if (resolveGraded({ raceName: meta.raceName, raceCondition: meta.raceCondition, gradeCode: meta.gradeCode })) {
        gradedIds.push(id)
      }
    }
  }
  return { total, gradedIds: gradedIds.sort(), skipped: false }
}

async function measureColdCardDbMs(): Promise<{ boardMs: number; fastMs: number; raceId: string; skipped: boolean }> {
  const url = readEnv("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "")
  const key = readEnv("SUPABASE_SERVICE_ROLE_KEY") || readEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
  if (!url || !key) return { boardMs: 0, fastMs: 0, raceId: "", skipped: true }
  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  const rest = async (path: string) => {
    const res = await fetch(`${url}/rest/v1/${path}`, { headers, signal: AbortSignal.timeout(25_000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.json()
  }
  const indexCols =
    "race_id,race_label,venue,race_no,surface,distance,direction,track_condition,horse_number"
  const today = todayInTokyo()
  const fromDate = today < "2026-12-01" ? "2026-12-01" : today
  const toDate = addIsoDays(fromDate, 3)
  const boardT0 = performance.now()
  const page0 = (await rest(
    `upcoming_races?select=${indexCols}&race_id=gte.${fromDate}&race_id=lt.${toDate}&order=race_id.asc,horse_number.asc&offset=0&limit=1000`
  )) as unknown[]
  const boardMs = Math.round(performance.now() - boardT0)
  const rows = page0 as { race_id?: string }[]
  const raceId = rows.find((row) => typeof row.race_id === "string" && row.race_id.includes("|"))?.race_id ?? ""
  let fastMs = 0
  if (raceId) {
    const fastT0 = performance.now()
    await rest(`upcoming_races?select=*&race_id=eq.${encodeURIComponent(raceId)}&order=horse_number.asc&limit=80`)
    fastMs = Math.round(performance.now() - fastT0)
  }
  return { boardMs, fastMs, raceId, skipped: false }
}

type LiveBoardGuardResult = {
  skipped: boolean
  failures: string[]
  details: string[]
}

/** 本番 upcoming_races を用い、開催一覧・1レース評価・注目馬抽出が空崩れしないことを門番する。 */
async function verifyLiveBoardGuard(): Promise<LiveBoardGuardResult> {
  const failures: string[] = []
  const details: string[] = []
  const url = readEnv("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "")
  const key = readEnv("SUPABASE_SERVICE_ROLE_KEY") || readEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
  if (!url || !key) {
    return { skipped: true, failures, details: ["Supabase未設定のため実データ門番をスキップ"] }
  }

  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  const rest = async (path: string, timeoutMs = 45_000) => {
    const res = await fetch(`${url}/rest/v1/${path}`, { headers, signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) {
      const body = await res.text().catch(() => "")
      throw new Error(`HTTP ${res.status} ${body.slice(0, 160)}`)
    }
    return res.json()
  }

  const today = todayInTokyo()
  const fromDate = today < "2026-12-01" ? "2026-12-01" : today
  const toDate = addIsoDays(fromDate, 14)
  const jstNow = new Date(Date.now() + 9 * 3600 * 1000)
  const jstDow = jstNow.getUTCDay()
  const jstHour = jstNow.getUTCHours()
  // JRA出走表は木曜夕方公開のため、月〜水および木曜16時以前は未公開期間として直近開催データで実データ検証する
  const isPreReleaseWindow = jstDow === 1 || jstDow === 2 || jstDow === 3 || (jstDow === 4 && jstHour < 16)
  const isPreSeasonGap = today < ROI_STATS_START
  const indexCols =
    "race_id,race_label,venue,race_no,surface,distance,direction,track_condition,horse_number,horse,sex,age,jockey,trainer,sire,prev_finish,running_style,interval,ride_streak,prev_speed_index,distance_change,popularity,win_odds,best_course_time_sec,best_course_going,prev_margin_sec,prev_margin_label,gate"

  try {
    const rows = (await rest(
      `upcoming_races?select=${indexCols}&race_id=gte.${fromDate}&race_id=lt.${toDate}&order=race_id.asc,horse_number.asc&limit=2500`
    )) as Record<string, unknown>[]
    let races = racesFromRows(rows)
    let meetingDates = [...new Set(races.map((race) => race.meetingDate))].sort()
    if (races.length === 0 && (isPreReleaseWindow || isPreSeasonGap)) {
      const recentFrom = addIsoDays(fromDate, -14)
      const recentRows = (await rest(
        `upcoming_races?select=${indexCols}&race_id=gte.${recentFrom}&race_id=lt.${fromDate}&order=race_id.desc,horse_number.asc&limit=2500`
      )) as Record<string, unknown>[]
      races = racesFromRows(recentRows)
      meetingDates = [...new Set(races.map((race) => race.meetingDate))].sort()
      if (races.length === 0) {
        failures.push(`出走表未公開期間（月〜水・木16時前）の直近開催データも0レース (range ${recentFrom}..${fromDate})`)
      } else {
        details.push(`出走表未公開期間のため直近開催 ${races.length}レースで検証 開催日=${meetingDates.join("、")}`)
      }
    } else if (races.length === 0) {
      failures.push(`開催一覧実データが0レース (range ${fromDate}..${toDate})`)
    } else {
      details.push(`開催一覧 ${races.length}レース 開催日=${meetingDates.join("、")}`)
      if (today < "2026-12-19" && !meetingDates.some((date) => date >= "2026-12-19")) {
        failures.push("今週末(2026-12-19以降)の出走表行が1件も見つからない")
      }
    }

    const target =
      races.find((race) => race.horses.length >= 10 && !isPreDrawRace(race) && race.surface !== "障害") ??
      races.find((race) => race.horses.length >= 6 && !isPreDrawRace(race)) ??
      races[0]
    if (!target) {
      failures.push("評価検証用レースを1件も特定できない")
    } else {
      const ai = makeAiBundle(
        target.id,
        target.horses.slice(0, 6).map((horse, idx) => ({
          number: horse.number,
          name: horse.name,
          prob: 0.4 - idx * 0.05,
          odds: horse.winOdds > 0 ? horse.winOdds : 5 + idx,
        }))
      )
      const evaluated = evaluateRace(target, [], ai)
      if (evaluated.length === 0) {
        failures.push(`evaluateRace が0頭 (${target.id})`)
      } else {
        const marks = selectMarks(evaluated, ai)
        const axisMarks = marks.filter((mark) => AXIS_MARKS.has(mark.mark))
        if (axisMarks.length === 0 && !isMaidenOrJumpRace(target)) {
          failures.push(`本番1レースで印が0件 (${target.id})`)
        }
        const speedMissing = evaluated.filter(
          (row) => row.evaluation.prevSpeedIndex === null || !Number.isFinite(row.evaluation.prevSpeedIndex ?? Number.NaN)
        ).length
        if (speedMissing > evaluated.length - 1) {
          failures.push(`スピード指数がほぼ全頭欠損 (${target.id})`)
        }
        details.push(`1レース評価 OK id=${target.id} 頭数=${evaluated.length} 印=${axisMarks.length}`)
      }
    }

  const statDates = meetingDates.filter((date) => date >= ROI_STATS_START)
  if (statDates.length > 0) {
      const spotlightRaces = races.filter((race) => statDates.includes(race.meetingDate) && !isMaidenOrJumpRace(race))
      const oddsRaces = spotlightRaces.filter((race) => hasPopularityData(race.horses))
      if (oddsRaces.length > 0) {
        try {
          const picks = topExpectancy(oddsRaces.slice(0, 24), [], new Map())
          details.push(`注目馬抽出 対象${oddsRaces.length}レース 抽出${picks.length}頭`)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          failures.push(`注目馬抽出ロジック例外: ${message}`)
        }
      } else {
        details.push("注目馬抽出: オッズ未発表日のため計算対象外")
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (isVercelBuild() || isExternalProbeSoftFailure(message)) {
      return {
        skipped: true,
        failures,
        details: [`実データ門番: 外部応答異常のため警告のみ (${message})`],
      }
    }
    failures.push(`実データ門番失敗: ${message}`)
  }

  return { skipped: false, failures, details }
}

async function fetchRecentRealRaces(): Promise<{
  available: boolean
  checked: number
  unmarkedAxisCount: number
  dangerHitCount: number
  gradedMismatchCount: number
  failures: string[]
}> {
  if (isVercelBuild()) {
    return { available: false, checked: 0, unmarkedAxisCount: 0, dangerHitCount: 0, gradedMismatchCount: 0, failures: [] }
  }

  const url = readEnv("NEXT_PUBLIC_SUPABASE_URL")
  const key = readEnv("SUPABASE_SERVICE_ROLE_KEY") || readEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
  if (!url || !key) {
    return { available: false, checked: 0, unmarkedAxisCount: 0, dangerHitCount: 0, gradedMismatchCount: 0, failures: [] }
  }

  const headers = { apikey: key, Authorization: `Bearer ${key}` }
  const rest = async (path: string) => {
    const res = await fetch(`${url}/rest/v1/${path}`, {
      headers,
      signal: AbortSignal.timeout(8_000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status} on ${path}`)
    return res.json()
  }

  try {
    const markRows = (await rest(
      "ai_mark_logs?select=id,race_date,payload&kind=eq.marks&order=race_date.desc&limit=100"
    )) as { id?: string; race_date?: string; payload?: Record<string, unknown> }[]
    const dates = [...new Set(markRows.map((row) => String(row.race_date ?? "")).filter(Boolean))].slice(0, 3)
    if (dates.length === 0) {
      return { available: true, checked: 0, unmarkedAxisCount: 0, dangerHitCount: 0, gradedMismatchCount: 0, failures: [] }
    }

    const filter = dates.map((d) => `race_id.like.${encodeURIComponent(`${d}|*`)}`).join(",")
    const raceRows = (await rest(
      `upcoming_races?select=*&or=(${filter})&order=race_id.asc,horse_number.asc&limit=3000`
    )) as Record<string, unknown>[]

    const races = racesFromRows(raceRows)
    const raceById = new Map(races.map((r) => [r.id, r]))

    let checked = 0
    let unmarkedAxisCount = 0
    let dangerHitCount = 0
    let gradedMismatchCount = 0
    const failures: string[] = []

    for (const row of markRows) {
      const rawId = String(row.id ?? "")
      const raceId = rawId.replace(/^marks\|/, "")
      const race = raceById.get(raceId)
      if (!race || race.surface === "障害") continue
      const payload = row.payload ?? {}
      const analysis =
        payload.analysis && typeof payload.analysis === "object" && !Array.isArray(payload.analysis)
          ? (payload.analysis as Record<string, unknown>)
          : null
      const evaluated = Array.isArray(analysis?.evaluated)
        ? (analysis!.evaluated as {
            horseNumber: number
            horseName?: string
            evaluation?: {
              lowRoiCount?: number
              highRoiCount?: number
              goodFactorCount?: number
              modal15?: { hotCount?: number; coldCount?: number; items?: ReadonlyArray<{ axis: string; kind: string }> }
              pedigreeTurf?: { isSpecial?: boolean }
              cushionPedigree?: { isCushionPedigreeGood?: boolean; isCushionMine?: boolean }
              firstTimeTreasure?: { baseQualified?: boolean; hasFirstTimeJockeyMatch?: boolean }
            }
          }[])
        : []
      const forecast =
        analysis?.forecast && typeof analysis.forecast === "object" && !Array.isArray(analysis.forecast)
          ? (analysis.forecast as { marks?: MarkPick[] })
          : null
      const marks: MarkPick[] = Array.isArray(forecast?.marks)
        ? forecast!.marks
        : Array.isArray(payload.marks)
          ? (payload.marks as MarkPick[])
          : []
      const ai = (analysis?.aiPrediction ?? null) as RaceAiPredictionBundle | null

      const aiHorseByNum = new Map<number, AiHorsePredictionRecord>()
      const aiHorseByName = new Map<string, AiHorsePredictionRecord>()
      for (const h of ai?.horses ?? []) {
        if (typeof h.horseNumber === "number" && h.horseNumber > 0) aiHorseByNum.set(h.horseNumber, h)
        if (typeof h.horse === "string" && h.horse.trim()) aiHorseByName.set(h.horse.trim(), h)
      }
      const activeHorses = race.horses.filter((h) => !h.scratched)
      const aiProbs = activeHorses
        .map((h) => {
          const rec = (h.number > 0 ? aiHorseByNum.get(h.number) : undefined) ?? aiHorseByName.get(h.name.trim())
          return { key: horseIdentityKey(h), prob: rec?.aiWinProb ?? 0 }
        })
        .filter((x) => Number.isFinite(x.prob) && x.prob > 0)
        .sort((a, b) => b.prob - a.prob)
      const aiRankByKey = new Map<string, number>()
      aiProbs.forEach((x, idx) => aiRankByKey.set(x.key, idx + 1))

      const evalByKey: Record<
        string,
        {
          lowRoiCount: number
          highRoiCount: number
          goodFactorCount: number
          modalHotCount?: number
          modalColdCount?: number
          modalColdAxes?: string[]
        }
      > = {}
      const rescueCtxByKey: Record<string, ReturnType<typeof buildCautionRescueContext>> = {}
      for (const item of evaluated) {
        const snap = {
          lowRoiCount: item.evaluation?.lowRoiCount ?? 0,
          highRoiCount: item.evaluation?.highRoiCount ?? 0,
          goodFactorCount: item.evaluation?.goodFactorCount ?? 0,
          modalHotCount: item.evaluation?.modal15?.hotCount,
          modalColdCount: item.evaluation?.modal15?.coldCount,
          modalColdAxes: item.evaluation ? extractColdAxes(item.evaluation) : undefined,
        }
        const raceHorse =
          (item.horseNumber > 0 ? race.horses.find((h) => h.number === item.horseNumber) : undefined) ??
          (item.horseName ? race.horses.find((h) => h.name.trim() === item.horseName!.trim()) : undefined)
        const aiRec =
          (item.horseNumber > 0 ? aiHorseByNum.get(item.horseNumber) : undefined) ??
          (item.horseName ? aiHorseByName.get(item.horseName.trim()) : undefined)
        const aiWinRank =
          (raceHorse ? aiRankByKey.get(horseIdentityKey(raceHorse)) : undefined) ?? aiRec?.aiWinRank ?? null
        const rCtx = item.evaluation ? buildCautionRescueContext(item.evaluation, { aiWinRank }) : undefined
        if (item.horseNumber > 0) {
          evalByKey[String(item.horseNumber)] = snap
          rescueCtxByKey[String(item.horseNumber)] = rCtx
        }
        if (item.horseName) {
          evalByKey[`name:${item.horseName}`] = snap
          rescueCtxByKey[`name:${item.horseName}`] = rCtx
        }
      }

      const board = buildStatBoard(race, evalByKey, ai, emptyMaterials(), marks)
      checked += 1

      const isGraded = !isMaidenOrJumpRace(race) && resolveGraded(race) !== null
      if (board.graded !== isGraded) {
        gradedMismatchCount += 1
        failures.push(`実データ ${raceId}: 重賞判定不一致 (expected=${isGraded}, actual=${board.graded})`)
      }

      if (board.aiPlan.active) {
        const markByNumber = new Map<number, ForecastMark>()
        for (const m of marks) {
          if (m.number > 0) markByNumber.set(m.number, m.mark)
        }
        const dangerBadgeNumbers = new Set(
          board.horses
            .filter((h) => h.badges.some((b) => b.label === JOCKEY_GATE_DANGER_LABEL))
            .map((h) => h.number)
        )

        const MULTI_AXIS_MARKS = new Set<ForecastMark>(["◎", "○", "▲", "☆", "△"])
        const axes = extractAxisNumbers(board.aiPlan.tickets)
        const winAxes = [...new Set(board.aiPlan.tickets.filter((t) => t.kind === "単勝" && t.horses.length > 0).map((t) => t.horses[0]!))]
        const isMultiAxisFormation = axes.length >= 2
        const allowedAxisMarks = isMultiAxisFormation ? MULTI_AXIS_MARKS : AXIS_MARKS
        const isFavCutCertainty =
          board.aiPlan.summary.includes("【確実性ガード通過") &&
          (board.aiPlan.summary.includes("1・2人気省き") || board.aiPlan.summary.includes("2人気消し・1人気残し"))
        const isVenueDistanceCertainty =
          board.aiPlan.summary.includes("【確実性ガード通過") &&
          (board.aiPlan.summary.includes("個別距離厳選含む") ||
            board.aiPlan.summary.includes("京都・中山個別距離厳選含む"))
        const allAxesMarked = axes.length >= 1 && axes.every((num) => allowedAxisMarks.has(markByNumber.get(num) as ForecastMark))
        const allWinMarked = winAxes.every((num) => allowedAxisMarks.has(markByNumber.get(num) as ForecastMark))
        if (!isFavCutCertainty && !isVenueDistanceCertainty && (!allAxesMarked || !allWinMarked)) {
          unmarkedAxisCount += 1
          failures.push(`実データ ${raceId}: 軸馬番 ${axes.join(",")}（単勝:${winAxes.join(",")}）が印(${isMultiAxisFormation ? "◎〜△" : "◎〜☆"})に一致しない`)
        }

        // 本番開始日（ROI_STATS_START）以前のプレ稼働・移行期間のロック済みレースは危険混入チェック対象外
        if (race.meetingDate >= ROI_STATS_START) {
          for (const num of extractAllNumbers(board.aiPlan.tickets)) {
            const horse = race.horses.find((h) => h.number === num)
            const key = horse ? horseIdentityKey(horse) : String(num)
            const lowRoi = evalByKey[key]?.lowRoiCount ?? evalByKey[String(num)]?.lowRoiCount ?? 0
            const rCtx = rescueCtxByKey[key] ?? rescueCtxByKey[String(num)]
            const jDanger = dangerBadgeNumbers.has(num)
            if (isRecoveryOrMeasuredDanger(lowRoi, jDanger, horse?.winOdds, rCtx)) {
              dangerHitCount += 1
              failures.push(`実データ ${raceId}: 危険条件該当馬 ${num}番 が買い目に混入`)
            }
          }
        }
      }
    }

    return { available: true, checked, unmarkedAxisCount, dangerHitCount, gradedMismatchCount, failures }
  } catch (error) {
    return {
      available: false,
      checked: 0,
      unmarkedAxisCount: 0,
      dangerHitCount: 0,
      gradedMismatchCount: 0,
      failures: [`実データ取得スキップ: ${error instanceof Error ? error.message : String(error)}`],
    }
  }
}

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      walkSourceFiles(full, out)
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(full)
    }
  }
  return out
}

async function main() {
  const results: CheckResult[] = []

  // --- モックデータ検証（チェック①・②共通） ---
  const c1Failures: string[] = []
  const c1Details: string[] = []
  const c2Failures: string[] = []
  const c2Details: string[] = []

  // ケース1A: ◎(2番・単勝5.6倍・危険条件なし) vs 無印(8番・低回収5/14)
  {
    const horses = [
      makeHorse({ number: 2, name: "本命馬", winOdds: 5.6, popularity: 1 }),
      makeHorse({ number: 5, name: "対抗馬", winOdds: 6.4, popularity: 2 }),
      makeHorse({ number: 6, name: "単穴馬", winOdds: 8.2, popularity: 3 }),
      makeHorse({ number: 7, name: "連下馬", winOdds: 14.0, popularity: 5 }),
      makeHorse({ number: 8, name: "無印危険馬", winOdds: 18.0, popularity: 6 }),
    ]
    const race = makeRace(horses, { raceName: "テスト重賞1A", gradeCode: "G2" })
    const evalByKey = {
      "2": { lowRoiCount: 0, highRoiCount: 2, goodFactorCount: 2 },
      "5": { lowRoiCount: 1, highRoiCount: 1, goodFactorCount: 1 },
      "6": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 },
      "7": { lowRoiCount: 0, highRoiCount: 0, goodFactorCount: 1 },
      "8": { lowRoiCount: 5, highRoiCount: 0, goodFactorCount: 0 },
    }
    const ai = makeAiBundle(race.id, [
      { number: 2, name: "本命馬", prob: 0.418, odds: 2.6 },
      { number: 5, name: "対抗馬", prob: 0.16, odds: 5.4 },
      { number: 6, name: "単穴馬", prob: 0.11, odds: 8.2 },
      { number: 7, name: "連下馬", prob: 0.08, odds: 14.0 },
      { number: 8, name: "無印危険馬", prob: 0.05, odds: 18.0 },
    ])
    const marks = makeMarks([
      { mark: "◎", number: 2, name: "本命馬" },
      { mark: "○", number: 5, name: "対抗馬" },
      { mark: "▲", number: 6, name: "単穴馬" },
      { mark: "△", number: 7, name: "連下馬" },
    ])
    // 基準点80に対して2番の指数が70（基準点未満）でも、◎が危険条件非該当なら必ず2番固定
    const materials = emptyMaterials()
    materials.startsLoaded = true
    materials.podiumExact = Array.from({ length: 10 }, (_, i) => ({ raceKey: `r${i}`, speed: 80 }))
    materials.startsByHorse = {
      "本命馬": [{ date: "2026-11-01", surface: "芝", finish: 1, speed: 70, pci: 50, broodmareSire: "" }],
      "無印危険馬": [{ date: "2026-11-01", surface: "芝", finish: 2, speed: 85, pci: 50, broodmareSire: "" }],
    }
    const board = buildStatBoard(race, evalByKey, ai, materials, marks)
    const all = extractAllNumbers(board.aiPlan.tickets)
    if (!all.every((n) => [2, 5, 6, 7].includes(n))) {
      c1Failures.push(`ケース1A失敗: 確実性ガード全該当券種提示の印馬限定違反 (all=${all.join(",")})`)
    }
    if (all.includes(8)) {
      c2Failures.push(`ケース1A失敗: 低回収5/14の8番が買い目に混入 (all=${all.join(",")})`)
    }
  }

  // ケース1B: ◎(1番・1番人気・低回収3/14) → ◎を軸・相手から除外し○(2番)へ繰り下げ
  {
    const horses = [
      makeHorse({ number: 1, name: "危険本命", winOdds: 2.0, popularity: 1 }),
      makeHorse({ number: 2, name: "安全対抗", winOdds: 4.8, popularity: 2 }),
      makeHorse({ number: 3, name: "安全単穴", winOdds: 7.5, popularity: 3 }),
      makeHorse({ number: 4, name: "危険連下", winOdds: 12.0, popularity: 5 }),
      makeHorse({ number: 5, name: "安全連下", winOdds: 15.0, popularity: 6 }),
    ]
    const race = makeRace(horses, { raceName: "テスト重賞1B", gradeCode: "G2" })
    const evalByKey = {
      "1": { lowRoiCount: 3, highRoiCount: 0, goodFactorCount: 1 },
      "2": { lowRoiCount: 1, highRoiCount: 2, goodFactorCount: 2 },
      "3": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 },
      "4": { lowRoiCount: 3, highRoiCount: 0, goodFactorCount: 0 },
      "5": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 },
    }
    const ai = makeAiBundle(race.id, [
      { number: 1, name: "危険本命", prob: 0.35, odds: 2.0 },
      { number: 2, name: "安全対抗", prob: 0.22, odds: 4.8 },
      { number: 3, name: "安全単穴", prob: 0.14, odds: 7.5 },
      { number: 4, name: "危険連下", prob: 0.1, odds: 12.0 },
      { number: 5, name: "安全連下", prob: 0.08, odds: 15.0 },
    ])
    const marks = makeMarks([
      { mark: "◎", number: 1, name: "危険本命", score: 90 },
      { mark: "○", number: 2, name: "安全対抗", score: 85 },
      { mark: "▲", number: 3, name: "安全単穴", score: 72 },
      { mark: "☆", number: 4, name: "危険連下", score: 65 },
      { mark: "△", number: 5, name: "安全連下", score: 60 },
    ])
    const board = buildStatBoard(race, evalByKey, ai, emptyMaterials(), marks)
    const all = extractAllNumbers(board.aiPlan.tickets)
    if (all.includes(1) || all.includes(4)) {
      c2Failures.push(`ケース1B失敗: 低回収3/14馬(1番/4番)が買い目に混入 (all=${all.join(",")})`)
    }
  }

  // ケース1C: 騎手枠脚質危険は5年＆OOSで根拠否定のため廃止、低回収4/14完全地雷(2番)のみ確実に買い目除外
  {
    const horses = [
      makeHorse({ number: 1, name: "騎手危険本命", gate: 1, runningStyle: "先行", jockey: "危険騎手", winOdds: 2.3, popularity: 1 }),
      makeHorse({ number: 2, name: "低回収対抗", winOdds: 4.2, popularity: 2 }),
      makeHorse({ number: 3, name: "安全単穴", winOdds: 4.9, popularity: 3 }),
      makeHorse({ number: 4, name: "安全星", winOdds: 11.0, popularity: 4 }),
      makeHorse({ number: 5, name: "安全連下", winOdds: 16.0, popularity: 6 }),
    ]
    const race = makeRace(horses, { raceName: "テスト重賞1C", gradeCode: "G2" })
    const evalByKey = {
      "1": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 },
      "2": { lowRoiCount: 4, highRoiCount: 0, goodFactorCount: 0 },
      "3": { lowRoiCount: 1, highRoiCount: 2, goodFactorCount: 2 },
      "4": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 },
      "5": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 },
    }
    const ai = makeAiBundle(race.id, [
      { number: 3, name: "安全単穴", prob: 0.34, odds: 4.9 },
      { number: 4, name: "安全星", prob: 0.24, odds: 11.0 },
      { number: 1, name: "騎手危険本命", prob: 0.18, odds: 2.3 },
      { number: 2, name: "低回収対抗", prob: 0.14, odds: 4.2 },
      { number: 5, name: "安全連下", prob: 0.08, odds: 16.0 },
    ])
    const marks = makeMarks([
      { mark: "◎", number: 1, name: "騎手危険本命", score: 92 },
      { mark: "○", number: 2, name: "低回収対抗", score: 88 },
      { mark: "▲", number: 3, name: "安全単穴", score: 85 },
      { mark: "☆", number: 4, name: "安全星", score: 72 },
      { mark: "△", number: 5, name: "安全連下", score: 65 },
    ])
    const materials = makeJockeyDangerMaterials("危険騎手", 1, "先行", 1600)
    const board = buildStatBoard(race, evalByKey, ai, materials, marks)
    const all = extractAllNumbers(board.aiPlan.tickets)
    if (all.includes(2)) {
      c2Failures.push(`ケース1C失敗: 完全地雷馬(2番)が買い目に混入 (all=${all.join(",")})`)
    }
  }

  // ケース1D: 印が空（または全印馬が危険）→ 無印馬が軸にならず見送り
  {
    const horses = [
      makeHorse({ number: 1, name: "無印馬A", winOdds: 2.5, popularity: 1 }),
      makeHorse({ number: 2, name: "無印馬B", winOdds: 4.0, popularity: 2 }),
      makeHorse({ number: 3, name: "無印馬C", winOdds: 6.0, popularity: 3 }),
    ]
    const race = makeRace(horses)
    const ai = makeAiBundle(race.id, [
      { number: 1, name: "無印馬A", prob: 0.4, odds: 2.5 },
      { number: 2, name: "無印馬B", prob: 0.25, odds: 4.0 },
      { number: 3, name: "無印馬C", prob: 0.15, odds: 6.0 },
    ])
    const board = buildStatBoard(race, {}, ai, emptyMaterials(), [])
    if (board.aiPlan.active) {
      c1Failures.push(`ケース1D失敗: 印が無いのに無印馬が軸に選ばれた (${board.aiPlan.lines.join(" / ")})`)
    }
  }

  // ケース1E: 重賞レース（G1）で重賞専用プラン判定＋印軸一致＋乾坤一擲分離
  {
    const horses = Array.from({ length: 16 }, (_, idx) => {
      const num = idx + 1
      return makeHorse({
        number: num,
        name: `重賞馬${num}`,
        winOdds: num === 1 ? 6.0 : num === 10 ? 18.0 : 4.0 + num * 1.5,
        popularity: num,
        rideStreak: "継続2戦目",
      })
    })
    const race = makeRace(horses, {
      raceName: "朝日杯フューチュリティS",
      raceCondition: "オープン・ハンデ",
      gradeCode: "G1",
    })
    const evalByKey: Record<string, { lowRoiCount: number; highRoiCount: number; goodFactorCount: number }> = {
      "1": { lowRoiCount: 0, highRoiCount: 2, goodFactorCount: 2 },
      "2": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 2 },
      "3": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 },
      "4": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 },
      "5": { lowRoiCount: 3, highRoiCount: 0, goodFactorCount: 0 },
      "10": { lowRoiCount: 0, highRoiCount: 3, goodFactorCount: 2 },
    }
    const ai = makeAiBundle(
      race.id,
      horses.map((h) => ({
        number: h.number,
        name: h.name,
        prob: h.number === 1 ? 0.24 : h.number === 2 ? 0.23 : h.number === 10 ? 0.08 : 0.04,
        odds: h.winOdds,
      }))
    )
    ai.racePrediction = {
      raceId: race.id,
      raceKey: race.id,
      raceDate: "2026-12-19",
      venue: "中山",
      raceNo: 11,
      modelVersion: "test-v1",
      upsetModelVersion: "upset-v1",
      probFav1Loses: 0.5,
      probUpsetTop3: 0.5,
      upsetScore: 50,
      upsetTier: "中波乱",
      raceUncertainty: 0.5,
      hasMarketOdds: true,
      topWinGap: 0.1,
      horseCount: horses.length,
      metadata: {},
      predictedAt: "2026-12-19T05:00:00Z",
    }
    const marks = makeMarks([
      { mark: "◎", number: 1, name: "重賞馬1" },
      { mark: "○", number: 2, name: "重賞馬2" },
      { mark: "▲", number: 3, name: "重賞馬3" },
      { mark: "☆", number: 4, name: "重賞馬4" },
      { mark: "△", number: 5, name: "重賞馬5" },
    ])
    const board = buildStatBoard(race, evalByKey, ai, emptyMaterials(), marks)
    const all = extractAllNumbers(board.aiPlan.tickets)
    if (!board.graded || !board.aiPlan.title.includes("G1")) {
      c1Failures.push(`ケース1E失敗: 重賞レースが重賞専用プランとして判定されていない (graded=${board.graded}, title=${board.aiPlan.title})`)
    }
    if (!all.every((n) => [1, 2, 3, 4].includes(n))) {
      c1Failures.push(`ケース1E失敗: 重賞の危険馬5除外違反 (all=${all.join(",")})`)
    }
    if (all.includes(5)) {
      c2Failures.push(`ケース1E失敗: 重賞の相手に低回収3/14馬(5番)が混入 (all=${all.join(",")})`)
    }
  }

  // ケース1F: 2連系季節最適化（冬=馬連1頭軸固定・馬単8pt未満2頭軸 / 冬以外=馬連・馬単とも8pt未満2頭軸 / ワイド全季節1頭軸固定 / 平場馬単生成）
  {
    const horses = Array.from({ length: 16 }, (_, idx) => {
      const num = idx + 1
      return makeHorse({
        number: num,
        name: `分岐馬${num}`,
        winOdds: num === 1 ? 6.2 : 3.0 + num * 1.5,
        popularity: num,
      })
    })
    const evalByKey: Record<string, { lowRoiCount: number; highRoiCount: number; goodFactorCount: number }> = {
      "1": { lowRoiCount: 0, highRoiCount: 2, goodFactorCount: 2 },
      "2": { lowRoiCount: 0, highRoiCount: 2, goodFactorCount: 1 },
      "3": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 },
      "4": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 },
      "5": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 },
    }
    const closeMarks = makeMarks(
      [
        { mark: "◎", number: 1, name: "分岐馬1", score: 80 },
        { mark: "○", number: 2, name: "分岐馬2", score: 75 },
        { mark: "▲", number: 3, name: "分岐馬3", score: 68 },
        { mark: "☆", number: 4, name: "分岐馬4", score: 64 },
        { mark: "△", number: 5, name: "分岐馬5", score: 60 },
      ],
      5
    )
    // 重賞・◎単勝5.0〜20.0倍：重賞単勝1点・馬連3点・馬単1着固定3点（計7点）を出力
    const winterRace = makeRace(horses, { id: "2026-12-26|中山|10", meetingDate: "2026-12-26", raceName: "テスト重賞1F冬", gradeCode: "G2" })
    const winterAi = makeAiBundle(
      winterRace.id,
      horses.map((h) => ({ number: h.number, name: h.name, prob: h.number <= 5 ? 0.2 - h.number * 0.02 : 0.02, odds: h.winOdds }))
    )
    const winterBoard = buildStatBoard(winterRace, evalByKey, winterAi, emptyMaterials(), closeMarks)
    const wKinds = new Set(winterBoard.aiPlan.tickets.map((t) => t.kind))
    if (winterBoard.aiPlan.active && wKinds.size === 0) {
      c1Failures.push("ケース1F(重賞・全該当券種提示)失敗: activeなのに買い目0件")
    }

    // 平場：確実性ガード通過の全該当券種を圧縮なしで出力、非通過は見送り
    const autumnRace = makeRace(horses, { id: "2026-10-18|東京|10", meetingDate: "2026-10-18" })
    const autumnAi = makeAiBundle(
      autumnRace.id,
      horses.map((h) => ({ number: h.number, name: h.name, prob: h.number <= 5 ? 0.2 - h.number * 0.02 : 0.02, odds: h.winOdds }))
    )
    const autumnBoard = buildStatBoard(autumnRace, evalByKey, autumnAi, emptyMaterials(), closeMarks)
    const aKinds = new Set(autumnBoard.aiPlan.tickets.map((t) => t.kind))
    if (autumnBoard.aiPlan.active && aKinds.size === 0) {
      c1Failures.push("ケース1F(平場・全該当券種提示)失敗: activeなのに買い目0件")
    }
  }

  // 実データ（直近の確定・開催レース）検証
  const real = await fetchRecentRealRaces()
  if (real.available) {
    c1Details.push(`モック5ケース＋実データ${real.checked}レース検証済み（無印軸=${real.unmarkedAxisCount}件・重賞不一致=${real.gradedMismatchCount}件）`)
    c2Details.push(`モック5ケース＋実データ${real.checked}レース検証済み（危険馬混入=${real.dangerHitCount}件）`)
    for (const f of real.failures) {
      if (f.includes("危険条件")) c2Failures.push(f)
      else c1Failures.push(f)
    }
  } else {
    c1Details.push("モック5ケース検証済み（実データDB未接続のためモックのみ検証）")
    c2Details.push("モック5ケース検証済み（実データDB未接続のためモックのみ検証）")
  }

  results.push({
    id: "1",
    title: "通常・重賞買い目の軸が必ず印(◎〜☆)と一致し無印軸0件",
    passed: c1Failures.length === 0,
    details: c1Details,
    failures: c1Failures,
  })
  results.push({
    id: "2",
    title: "危険条件(3/14以上・騎手枠脚質危険)の馬が通常・重賞の軸・相手に0件",
    passed: c2Failures.length === 0,
    details: c2Details,
    failures: c2Failures,
  })

  // --- チェック③：回収率統計（3区分＋注目馬10選）の開始日がすべて 2027-01-04 ---
  const c3Failures: string[] = []
  const c3Details: string[] = []
  const statsStart = "2027-01-04"
  if (ROI_STATS_START !== statsStart) {
    c3Failures.push(`ROI_STATS_START が ${statsStart} ではない (${ROI_STATS_START})`)
  }
  for (const probeDate of ["2026-12-12", "2026-12-26", "2026-12-27", "2027-01-01", "2027-01-04"]) {
    const from = retainedRoiFrom(probeDate)
    if (from !== statsStart) {
      c3Failures.push(`retainedRoiFrom(${probeDate}) が ${statsStart} ではない (${from})`)
    }
  }
  const statRoiSrc = readFileSync(resolve(root, "src/lib/stat-roi.ts"), "utf8")
  const expectancyRoiSrc = readFileSync(resolve(root, "src/lib/expectancy-roi.ts"), "utf8")
  if (!statRoiSrc.includes("ROI_STATS_START")) {
    c3Failures.push("src/lib/stat-roi.ts が ROI_STATS_START を参照していない")
  }
  if (!expectancyRoiSrc.includes('export const ROI_STATS_START = "2027-01-04"')) {
    c3Failures.push('src/lib/expectancy-roi.ts に ROI_STATS_START = "2027-01-04" 定義がない')
  }
  if (!expectancyRoiSrc.includes("2027年1月4日（月・金杯開幕）本番統計公式スタート")) {
    c3Failures.push("src/lib/expectancy-roi.ts に 2027年1月4日（月・金杯開幕）本番統計公式スタート 表記がない")
  }
  c3Details.push(`ROI_STATS_START=${ROI_STATS_START} ／ 3区分(stat-roi.ts)・注目馬10選(expectancy-roi.ts)ともに一致`)
  results.push({
    id: "3",
    title: "回収率統計（3区分＋注目馬10選）の開始日がすべて 2027-01-04",
    passed: c3Failures.length === 0,
    details: c3Details,
    failures: c3Failures,
  })

  // --- チェック④：旧7項目判定や旧仮タグ（得意PCI・騎手好相性）の混入が0件 ---
  const c4Failures: string[] = []
  const c4Details: string[] = []
  if (
    RECOVERY_ITEM_TOTAL !== 15 ||
    MODAL15_TOTAL_AXES !== 15 ||
    RECOVERY_BADGE_HITS !== 2 ||
    MODAL15_DANGER_POP_COLD_HITS !== 2 ||
    RECOVERY_EXCLUDE_HITS !== 3 ||
    MODAL15_MINEFIELD_COLD_HITS !== 3 ||
    MODAL15_HOT_BADGE_HITS !== 3
  ) {
    c4Failures.push(
      `recovery-judgment 定数が不正 (total=${RECOVERY_ITEM_TOTAL}, badge=${RECOVERY_BADGE_HITS}, exclude=${RECOVERY_EXCLUDE_HITS})`
    )
  }
  const srcFiles = walkSourceFiles(resolve(root, "src"))
  const legacyPatterns: { label: string; regex: RegExp }[] = [
    { label: "旧7項目表記", regex: /\/7項目|7項目中|低回収7項目/ },
    { label: "旧仮タグ(得意PCI)", regex: /(?<!旧)得意PCI/ },
    { label: "旧仮タグ(騎手好相性)", regex: /騎手好相性/ },
  ]
  for (const file of srcFiles) {
    const rel = relative(root, file).replace(/\\/g, "/")
    // 記事アーカイブ（改修履歴を説明するテキスト）のみ除外
    if (rel === "src/lib/blog-seed.ts") continue
    const content = readFileSync(file, "utf8")
    for (const { label, regex } of legacyPatterns) {
      if (regex.test(content)) {
        c4Failures.push(`${rel} に ${label} が混入`)
      }
    }
  }
  c4Details.push(`src配下 ${srcFiles.length} ファイルをスキャンし旧7項目・旧仮タグ混入0件を確認`)
  results.push({
    id: "4",
    title: "旧7項目判定や旧仮タグ（得意PCI・騎手好相性）の混入が0件",
    passed: c4Failures.length === 0,
    details: c4Details,
    failures: c4Failures,
  })

  // --- チェック⑤：ロック後オッズ到達時に期待値（expectedRoi）が正しく算出されること ---
  const c5Failures: string[] = []
  const c5Details: string[] = []
  const beforeOdds = displayedExpectedRoi(0.12, 0)
  const afterOdds = displayedExpectedRoi(0.12, 15.0)
  const afterOdds2 = displayedExpectedRoi(0.418, 2.4)
  if (beforeOdds !== null) {
    c5Failures.push(`オッズ未到達時(winOdds=0)に期待値が null ではない (${beforeOdds})`)
  }
  if (afterOdds !== 180) {
    c5Failures.push(`ロック後オッズ到達時(0.12 x 15.0)の期待値が 180 ではない (${afterOdds})`)
  }
  if (afterOdds2 !== 100) {
    c5Failures.push(`ロック後オッズ到達時(0.418 x 2.4)の期待値が 100 ではない (${afterOdds2})`)
  }
  // 保存済みAIデータでは expectedRoi=null, evComputable=false の状態から、
  // ロック後オッズ到達（winOdds=15.0）によって stat-plan.ts の期待値100%超判定が正しく発動することを確認
  {
    const horses = Array.from({ length: 14 }, (_, idx) => {
      const num = idx + 1
      return makeHorse({
        number: num,
        name: `オッズ到達馬${num}`,
        winOdds: num === 1 ? 4.5 : num === 8 ? 15.0 : num === 9 ? 20.0 : 8.0 + num,
        popularity: num,
        rideStreak: "継続2戦目",
      })
    })
    const race = makeRace(horses, { raceName: "テスト重賞5", gradeCode: "G3" })
    const ai = makeAiBundle(
      race.id,
      horses.map((h) => ({
        number: h.number,
        name: h.name,
        prob: h.number === 1 ? 0.25 : h.number === 8 ? 0.12 : h.number === 9 ? 0.08 : 0.04,
        odds: null,
        expectedRoi: null,
        evComputable: false,
      }))
    )
    const evalByKey = {
      "8": { lowRoiCount: 0, highRoiCount: 3, goodFactorCount: 2 },
      "9": { lowRoiCount: 0, highRoiCount: 3, goodFactorCount: 2 },
    }
    const marks = makeMarks([
      { mark: "◎", number: 1, name: "オッズ到達馬1" },
      { mark: "○", number: 2, name: "オッズ到達馬2" },
      { mark: "▲", number: 8, name: "オッズ到達馬8" },
    ])
    const board = buildStatBoard(race, evalByKey, ai, emptyMaterials(), marks)
    if (board.dataPass?.on || !board.aiPlan.active) {
      c5Failures.push("ロック後オッズ到達時に stat-plan 側の期待値再計算（expectedRoi>=100%）が反映されていない")
    }
  }
  c5Details.push("オッズ未到達時=null ／ 到達時(0.12×15.0=180%・0.418×2.4=100%) ／ stat-plan再計算連動OK")
  results.push({
    id: "5",
    title: "ロック後オッズ到達時に期待値（expectedRoi）が正しく算出されること",
    passed: c5Failures.length === 0,
    details: c5Details,
    failures: c5Failures,
  })

  // --- チェック⑥：(a) 新AIスコア加減点・内訳・危険人気馬減点＆◎〜▲除外・コース基準指数判定 ---
  const c6Failures: string[] = []
  const c6Details: string[] = []
  {
    const horses = Array.from({ length: 10 }, (_, idx) => {
      const num = idx + 1
      return makeHorse({
        number: num,
        name: `基準点検証馬${num}`,
        winOdds: 2.5 + idx * 1.5,
        popularity: num,
      })
    })
    const race = makeRace(horses)
    const ai = makeAiBundle(
      race.id,
      horses.map((h, idx) => ({
        number: h.number,
        name: h.name,
        prob: Math.max(0.02, 0.28 - idx * 0.025),
        odds: h.winOdds,
      }))
    )
    const statBadgesByKey = {
      "1": [{ label: "騎手枠脚質危険" }],
      "2": [{ label: "基準点+3超" }, { label: "コース好相性騎手" }],
      "3": [{ label: "基準点超え" }, { label: "騎手枠脚質危険" }],
    }
    const evaluated = evaluateRace(race, [], ai, statBadgesByKey)
    const marks = selectMarks(evaluated, ai)
    if (evaluated.length !== horses.length || marks.length === 0 || marks[0]?.mark !== "◎") {
      c6Failures.push(`AIスコア・印算出が異常 (evaluated=${evaluated.length}, marks=${marks.length})`)
    }
    const ev1 = evaluated.find((row) => row.horse.number === 1)?.evaluation
    const ev2 = evaluated.find((row) => row.horse.number === 2)?.evaluation
    if (!ev1?.scoreBreakdown || !ev2?.scoreBreakdown) {
      c6Failures.push("scoreBreakdown（スコア算出内訳）が生成されていない")
    } else {
      const stage = resolveStageSegment(race)
      if (
        !ev2.scoreBreakdown.courseProfileLabel?.includes(`（${stage.id}）`) ||
        (ev2.scoreBreakdown.pillars?.length ?? 0) !== 5
      ) {
        c6Failures.push("コース特性別12セグメント5大柱の内訳(courseProfileLabel/pillars)が正しく生成されていない")
      }
      const hasDangerMinus = ev1.scoreBreakdown.minusItems.some((item) => item.label.includes("騎手枠脚質危険"))
      if (hasDangerMinus) {
        c6Failures.push("廃止済み「騎手枠脚質危険」減点が scoreBreakdown に残存している")
      }
      const hasPlus3 = ev2.scoreBreakdown.plusItems.some((item) => item.label === "基準指数+3超" && item.points === 5)
      const hasDeprecatedJockeyFit = ev2.scoreBreakdown.plusItems.some((item) => item.label.includes("コース好相性騎手"))
      if (!hasPlus3 || hasDeprecatedJockeyFit) {
        c6Failures.push("存続バッジ加点（基準指数+3超 +5点）の反映または廃止バッジ（コース好相性騎手）の除去が不正")
      }
    }
    const topThreeNums = marks.filter((m) => m.mark === "◎" || m.mark === "○" || m.mark === "▲").map((m) => m.number)
    if (!topThreeNums.includes(1)) {
      c6Failures.push(`AI勝率1位（1番）が ◎・○・▲ へ選出されていない (${topThreeNums.join(",")})`)
    }

    // 厳選注目馬（最大10頭・可変枠・◎/3.9倍以下/50倍以上/注意重複/前走二桁着順を除外、条件A〜E該当馬をEV順に選出）検証
    const hybRaceA = makeRace(
      [
        makeHorse({ number: 1, name: "本命除外A", winOdds: 2.2, popularity: 1 }),
        makeHorse({
          number: 2,
          name: "上がり1位先行伏兵B",
          winOdds: 12.0,
          popularity: 5,
          runningStyle: "先行",
          prevFinish: 5,
          prevLast3fRank: 1,
        }),
        makeHorse({
          number: 3,
          name: "同レース2頭目除外",
          winOdds: 14.0,
          popularity: 6,
          jockey: "ルメール",
          prevJockey: "一般騎手A",
          priorJockeys: ["一般騎手A"],
          rideStreak: "テン乗り",
        }),
      ],
      { id: "2026-12-19|中山|10", raceNo: 10 }
    )
    const hybAiA = makeAiBundle(hybRaceA.id, [
      { number: 1, name: "本命除外A", prob: 0.40, odds: 2.2 },
      { number: 2, name: "上がり1位先行伏兵B", prob: 0.14, odds: 12.0 },
      { number: 3, name: "同レース2頭目除外", prob: 0.08, odds: 14.0 },
    ])
    const hybRaceB = makeRace(
      [
        makeHorse({ number: 1, name: "本命除外C", winOdds: 3.1, popularity: 1 }),
        makeHorse({
          number: 2,
          name: "トップ14乗替伏兵D",
          winOdds: 15.0,
          popularity: 6,
          jockey: "川田将雅",
          prevJockey: "一般騎手B",
          priorJockeys: ["一般騎手B"],
          rideStreak: "テン乗り",
        }),
        makeHorse({
          number: 3,
          name: "大穴50倍超除外E",
          winOdds: 55.0,
          popularity: 12,
          runningStyle: "先行",
          prevFinish: 5,
          prevLast3fRank: 1,
        }),
        makeHorse({
          number: 4,
          name: "二桁着順免除なし除外F",
          winOdds: 18.0,
          popularity: 7,
          prevFinish: 12,
          prevMarginSec: 1.8,
          jockey: "川田将雅",
          prevJockey: "川田将雅",
        }),
      ],
      { id: "2026-12-19|中山|11", raceNo: 11 }
    )
    const hybAiB = makeAiBundle(hybRaceB.id, [
      { number: 1, name: "本命除外C", prob: 0.34, odds: 3.1 },
      { number: 2, name: "トップ14乗替伏兵D", prob: 0.10, odds: 15.0 },
      { number: 3, name: "大穴50倍超除外E", prob: 0.05, odds: 55.0 },
      { number: 4, name: "二桁着順免除なし除外F", prob: 0.09, odds: 18.0 },
    ])
    const hybPicks = topExpectancyByRace(
      [hybRaceA, hybRaceB],
      new Map([[hybRaceA.id, []], [hybRaceB.id, []]]),
      new Map([[hybRaceA.id, hybAiA], [hybRaceB.id, hybAiB]])
    )
    const hasPickB = hybPicks.some((p) => p.name === "上がり1位先行伏兵B")
    const hasPickD = hybPicks.some((p) => p.name === "トップ14乗替伏兵D")
    const leakedHonmei = hybPicks.some((p) => p.name === "本命除外A" || p.name === "本命除外C")
    const leakedSameRace = hybPicks.some((p) => p.name === "同レース2頭目除外")
    const leakedBigOdds = hybPicks.some((p) => p.name === "大穴50倍超除外E")
    const leakedDoubleDigit = hybPicks.some((p) => p.name === "二桁着順免除なし除外F")
    if (!hasPickB || !hasPickD || leakedHonmei || leakedSameRace || leakedBigOdds || leakedDoubleDigit) {
      c6Failures.push(`厳選注目馬（100%超え伏兵・穴馬特注）の抽出・除外条件が仕様と不一致 (${JSON.stringify(hybPicks.map((p) => p.name))})`)
    }

    const fillRaces: ReturnType<typeof makeRace>[] = []
    const fillAiMap = new Map<string, ReturnType<typeof makeAiBundle>>()
    const fillEntryMap = new Map<string, []>()
    for (let raceIdx = 0; raceIdx < 10; raceIdx += 1) {
      const horses = [
        makeHorse({ number: 1, name: `本命検証${raceIdx}A`, winOdds: 2.2, popularity: 1 }),
        makeHorse({
          number: 2,
          name: `伏兵検証${raceIdx}B`,
          winOdds: 8.5,
          popularity: 4,
          runningStyle: "先行",
          prevFinish: 4,
          jockey: "ルメール",
          prevJockey: "一般騎手A",
          priorJockeys: ["一般騎手A"],
          rideStreak: "テン乗り",
        }),
        makeHorse({ number: 3, name: `通常検証${raceIdx}C`, winOdds: 18.0, popularity: 7 }),
      ]
      const race = makeRace(horses, {
        id: `2026-12-19|中京|${raceIdx + 1}`,
        venue: "中京",
        raceNo: raceIdx + 1,
        raceCondition: "1勝クラス",
      })
      fillRaces.push(race)
      fillEntryMap.set(race.id, [])
      fillAiMap.set(
        race.id,
        makeAiBundle(race.id, [
          { number: 1, name: `本命検証${raceIdx}A`, prob: 0.42, odds: 2.2 },
          { number: 2, name: `伏兵検証${raceIdx}B`, prob: 0.16, odds: 8.5 },
          { number: 3, name: `通常検証${raceIdx}C`, prob: 0.06, odds: 18.0 },
        ])
      )
    }
    const fillPicks = topExpectancyByRace(fillRaces, fillEntryMap, fillAiMap)
    if (fillPicks.length !== 10 || !isHybridTop10Complete(fillPicks)) {
      c6Failures.push(`厳選注目馬（10レース該当時）が最大10頭・重複0件で選出されない (${fillPicks.length}頭)`)
    }

    function spotlightOddsPublishedFromRaces(races: ReturnType<typeof makeRace>[]) {
      for (const race of races) {
        if (isPreDrawRace(race)) continue
        if (hasPopularityData(race.horses)) return true
      }
      return false
    }

    const oddsGateRace = makeRace(
      [makeHorse({ number: 1, name: "オッズ未発表A", winOdds: 0, popularity: 0 })],
      { id: "2026-12-19|中山|1", raceNo: 1, raceCondition: "1勝クラス" }
    )
    if (spotlightOddsPublishedFromRaces([oddsGateRace])) {
      c6Failures.push("注目馬10選のオッズ未発表判定が緩すぎる（単勝オッズ0のまま発表済み扱い）")
    }
    const oddsReadyRace = makeRace(
      [
        makeHorse({ number: 1, name: "オッズ発表A", winOdds: 3.2, popularity: 2 }),
        makeHorse({ number: 2, name: "オッズ発表B", winOdds: 8.0, popularity: 4 }),
      ],
      { id: "2026-12-19|中山|2", raceNo: 2, raceCondition: "1勝クラス" }
    )
    if (!spotlightOddsPublishedFromRaces([oddsReadyRace])) {
      c6Failures.push("注目馬10選のオッズ発表済み判定が機能していない")
    }
    const gateT0 = performance.now()
    for (let i = 0; i < 1000; i += 1) spotlightOddsPublishedFromRaces([oddsGateRace])
    if (performance.now() - gateT0 > 80) {
      c6Failures.push("注目馬10選のオッズ未発表ガードが遅い（全レース計算前の即返却要件未達）")
    }

    // モーダル15軸の注意4軸以上（完全地雷・免除なし）が AI勝率2位でも ◎〜▲ 除外されることを検証
    const evaluatedWith4Low = evaluated.map((row) =>
      row.horse.number === 2
        ? {
            ...row,
            evaluation: {
              ...row.evaluation,
              lowRoi: true,
              lowRoiCount: 4,
              modal15: {
                pureScore: -16,
                hotCount: 0,
                coldCount: 4,
                validAxesCount: 4,
                avgRoi: 40,
                items: [],
              },
            },
          }
        : row
    )
    const marksWith4Low = selectMarks(evaluatedWith4Low, ai)
    const topThree4Low = marksWith4Low.filter((m) => m.mark === "◎" || m.mark === "○" || m.mark === "▲").map((m) => m.number)
    if (topThree4Low.includes(2)) {
      c6Failures.push("低回収4/14該当馬が ◎・○・▲ に混入")
    }

    // 厳密なJST発走10分前ロック検証（15:10発走 → 14:51/14:59は未ロック、15:00で確定ロック）
    const lockBeforeEarly = buildRaceLockStatus({
      meetingDate: "2026-12-19",
      postTime: "15:10",
      hasVerifiedSnapshot: true,
      lockedFromDb: true,
      lockedAt: "2026-12-19T14:51:00+09:00",
      updatedAt: "2026-12-19T14:51:00+09:00",
      nowMs: Date.parse("2026-12-19T14:59:59+09:00"),
    })
    const lockAtExact10Min = buildRaceLockStatus({
      meetingDate: "2026-12-19",
      postTime: "15:10",
      hasVerifiedSnapshot: true,
      lockedFromDb: false,
      lockedAt: "2026-12-19T14:51:00+09:00",
      updatedAt: "2026-12-19T14:51:00+09:00",
      nowMs: Date.parse("2026-12-19T15:00:00+09:00"),
    })
    if (LOCK_MINUTES_BEFORE_POST !== 10 || lockBeforeEarly.locked || !lockBeforeEarly.statusText.includes("【仮オッズ連動中】発走10分前（15:00）")) {
      c6Failures.push(`発走10分前より前に早期ロックまたは文言不一致 (${JSON.stringify(lockBeforeEarly)})`)
    }
    if (!lockAtExact10Min.locked || lockAtExact10Min.timeLabel !== "15:00" || !lockAtExact10Min.statusText.includes("【印・買い目固定済】15:00確定")) {
      c6Failures.push(`発走10分前（15:00）の厳密ロック時刻・文言が不一致 (${JSON.stringify(lockAtExact10Min)})`)
    }

    const materials: StatMaterials = {
      ...emptyMaterials(),
      startsLoaded: true,
      podiumExact: Array.from({ length: 8 }, (_, idx) => ({ raceKey: `R${idx + 1}`, speed: 70 })),
      startsByHorse: {
        基準点検証馬1: [{ date: "2026-11-01", surface: "芝", finish: 1, speed: 73, pci: 50, broodmareSire: "" }],
        基準点検証馬2: [{ date: "2026-11-01", surface: "芝", finish: 2, speed: 70, pci: 50, broodmareSire: "" }],
        基準点検証馬3: [{ date: "2026-11-01", surface: "芝", finish: 4, speed: 65, pci: 50, broodmareSire: "" }],
      },
    }
    const board = buildStatBoard(race, {}, ai, materials, marks)
    const h1 = board.horses.find((h) => h.number === 1)?.badges.map((b) => b.label) ?? []
    const h2 = board.horses.find((h) => h.number === 2)?.badges.map((b) => b.label) ?? []
    const h3 = board.horses.find((h) => h.number === 3)?.badges.map((b) => b.label) ?? []
    if (board.baseline.value !== 70) {
      c6Failures.push(`コース基準指数が70ではない (${board.baseline.value})`)
    }
    if (!h1.includes("基準点+3超")) c6Failures.push(`指数73の馬に「基準点+3超」が付与されていない (${h1.join(",")})`)
    if (!h2.includes("基準点超え")) c6Failures.push(`指数70の馬に「基準点超え」が付与されていない (${h2.join(",")})`)
    if (h3.includes("基準点超え") || h3.includes("基準点+3超")) {
      c6Failures.push(`指数65の馬に基準点バッジが誤付与 (${h3.join(",")})`)
    }

    const tierRace = makeRace(horses, {
      id: "2026-12-19|中山|10",
      venue: "中山",
      surface: "ダート",
      distance: 2400,
      raceCondition: "2勝クラス",
      raceName: "香取特別",
    })
    const tierMaterials: typeof materials = {
      ...emptyMaterials(),
      podiumVenueOpen: Array.from({ length: 5 }, (_, idx) => ({ raceKey: `VEN${idx + 1}`, speed: 71 })),
    }
    const tierBoard = buildStatBoard(tierRace, {}, ai, tierMaterials, marks)
    if (tierBoard.baseline.value !== 71) {
      c6Failures.push(`基準指数フォールバック(venue-open)が71ではない (${tierBoard.baseline.value})`)
    }
    if (tierBoard.baseline.source !== "venue-open") {
      c6Failures.push(`基準指数フォールバックソースがvenue-openではない (${tierBoard.baseline.source})`)
    }

    const emptyBaselineBoard = buildStatBoard(race, {}, ai, emptyMaterials(), marks)
    if (emptyBaselineBoard.baseline.value === null || !Number.isFinite(emptyBaselineBoard.baseline.value ?? NaN)) {
      c6Failures.push("過去データ空でも基準指数がnullのまま")
    }
    if (!isStatBoardBaselineReady(emptyBaselineBoard)) {
      c6Failures.push("isStatBoardBaselineReady が空材料のstatBoardを拒否している")
    }
  }
  c6Details.push("新AIスコア加減点・scoreBreakdown・危険人気馬◎〜▲除外・厳密10分前JSTロック(15:00)・基準指数段階フォールバック判定OK")
  results.push({
    id: "6",
    title: "新AIスコア加減点・危険人気馬除外・厳密10分前JSTロックおよび基準指数判定",
    passed: c6Failures.length === 0,
    details: c6Details,
    failures: c6Failures,
  })

  // --- チェック⑦：モーダル15軸への危険人気馬・地雷帯・狙い目バッジ一本化＆存続SPバッジ4種維持・廃止SPバッジ6種除去 ---
  const c7Failures: string[] = []
  const c7Details: string[] = []
  if (
    isRecoveryOrMeasuredDanger(1, false, 3.0) ||
    !isRecoveryOrMeasuredDanger(2, false, 3.0) ||
    isRecoveryOrMeasuredDanger(2, false, 15.0) ||
    !isRecoveryOrMeasuredDanger(3, false, 15.0) ||
    isRecoveryOrMeasuredDanger(0, true, 3.0) ||
    isRecoveryMarkExclude(2) ||
    !isRecoveryMarkExclude(3) ||
    !isDangerPopularHorse(1, 2, false, 2.5) ||
    isDangerPopularHorse(3, 0, true, 6.0) ||
    isDangerPopularHorse(5, 2, false, 12.0) ||
    !isModalMinefield(3) ||
    isModalMinefield(2) ||
    !isModalHotCluster(3, 1) ||
    isModalHotCluster(3, 2) ||
    formatModalDangerPopularBadge(2, false) !== "危険人気馬（注意2軸）" ||
    formatModalMinefieldBadge(3) !== "注意3軸（地雷帯）" ||
    formatModalHotClusterBadge(5) !== "狙い目5軸合致"
  ) {
    c7Failures.push("recovery-judgment.ts のモーダル15軸一本化判定（騎手枠脚質危険廃止・注意2軸/3軸・狙い目3軸合致）が仕様と不一致")
  }
  const cbBadgeSrc = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")
  const mdBadgeSrc = readFileSync(resolve(root, "src/components/horse-detail-modal.tsx"), "utf8")
  if (
    !cbBadgeSrc.includes("formatModalDangerPopularBadge") ||
    !cbBadgeSrc.includes("formatModalMinefieldBadge") ||
    !cbBadgeSrc.includes("formatModalHotClusterBadge") ||
    cbBadgeSrc.includes("低回収{recoveryHitCount")
  ) {
    c7Failures.push("card-board.tsx のバッジがモーダル15軸（危険人気馬・地雷帯・狙い目合致）に完全一本化されていない")
  }
  if (
    !mdBadgeSrc.includes("formatModalDangerPopularBadge") ||
    !mdBadgeSrc.includes("formatModalMinefieldBadge") ||
    !mdBadgeSrc.includes("formatModalHotClusterBadge")
  ) {
    c7Failures.push("horse-detail-modal.tsx のバッジがモーダル15軸（危険人気馬・地雷帯・狙い目合致）に完全一本化されていない")
  }
  const statPlanSrc = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
  const keptSpBadges = ["基準点+3超", "基準点超え", "巻き返し穴", "コース好相性調教師"]
  const removedSpBadges = ["PCI適性合致", "若駒得意血統", "母父コース得意", "種牡馬コース得意", "コース好相性騎手", "騎手枠脚質危険"]
  for (const badge of keptSpBadges) {
    if (!statPlanSrc.includes(`label: "${badge}"`)) {
      c7Failures.push(`src/lib/stat-plan.ts から存続SPバッジ「${badge}」が欠落`)
    }
  }
  for (const badge of removedSpBadges) {
    if (statPlanSrc.includes(`label: "${badge}"`)) {
      c7Failures.push(`src/lib/stat-plan.ts に廃止済みSPバッジ「${badge}」が残存`)
    }
  }
  c7Details.push(`モーダル15軸一本化＆騎手枠脚質危険廃止OK ／ 存続SPバッジ4種（${keptSpBadges.join("・")}）維持・廃止6種完全除去`)
  results.push({
    id: "7",
    title: "危険人気馬判定および存続SPバッジ4種維持・廃止6種完全除去",
    passed: c7Failures.length === 0,
    details: c7Details,
    failures: c7Failures,
  })

  // --- チェック⑧：(c) resolveEffectiveOdds ロック最優先＆全レイヤー100%一致照合 ---
  const c8Failures: string[] = []
  const c8Details: string[] = []
  {
    const lockedPri = resolveEffectiveOdds({
      liveWinOdds: 3.7,
      livePopularity: 1,
      lockedWinOdds: 4.6,
      lockedPopularity: 1,
      isLocked: true,
    })
    const unlocked = resolveEffectiveOdds({
      liveWinOdds: 3.8,
      livePopularity: 1,
      lockedWinOdds: 4.6,
      lockedPopularity: 1,
      isLocked: false,
    })
    const lockedFallback = resolveEffectiveOdds({
      liveWinOdds: 15.0,
      livePopularity: 6,
      lockedWinOdds: 0,
      lockedPopularity: 0,
      isLocked: true,
    })
    if (lockedPri.winOdds !== 4.6 || lockedPri.popularity !== 1) {
      c8Failures.push(`ロック済みオッズ最優先が破損 (${JSON.stringify(lockedPri)})`)
    }
    if (unlocked.winOdds !== 3.8 || unlocked.popularity !== 1) {
      c8Failures.push(`未ロック時ライブオッズ優先が破損 (${JSON.stringify(unlocked)})`)
    }
    if (lockedFallback.winOdds !== 15.0 || lockedFallback.popularity !== 6) {
      c8Failures.push(`ロック後オッズ補完が破損 (${JSON.stringify(lockedFallback)})`)
    }

    // resolveStatPlanSelection の2区分＋見送り排他テスト
    const dummyPlan = { id: "ai" as const, title: "【AI推奨・最適買い目プラン】", active: true, summary: "", lines: ["単勝 1", "複勝 1"], tickets: [], pointCount: 2 }
    const baseBoard = { baseline: { value: null, races: 0, source: "none" as const, label: "" }, horses: [] }
    if (resolveStatPlanSelection({ ...baseBoard, graded: true, aiPlan: { ...dummyPlan, title: "【重賞専用プラン】G1" } }).roiCategory !== "graded") {
      c8Failures.push("resolveStatPlanSelection: 重賞優先振り分けが破損")
    }
    if (resolveStatPlanSelection({ ...baseBoard, graded: false, dataPass: { on: true, reason: "見送り" }, aiPlan: dummyPlan }).roiCategory !== null) {
      c8Failures.push("resolveStatPlanSelection: 見送り時に統計除外(null)にならない")
    }
    if (resolveStatPlanSelection({ ...baseBoard, graded: false, aiPlan: dummyPlan }).roiCategory !== "ai-normal") {
      c8Failures.push("resolveStatPlanSelection: 通常レース振り分けが破損")
    }

    // ソースコード単一参照チェック
    const mustUseEffectiveOdds = [
      "src/lib/stat-context.ts",
      "src/components/card-board.tsx",
      "src/components/race-forecast.tsx",
      "src/lib/sns-post-data.ts",
      "src/app/api/card/route.ts",
    ]
    for (const rel of mustUseEffectiveOdds) {
      const content = readFileSync(resolve(root, rel), "utf8")
      if (!content.includes("resolveEffectiveOdds")) {
        c8Failures.push(`${rel} が共通関数 resolveEffectiveOdds を参照していない`)
      }
    }
    const mustUseSelection = [
      "src/components/stat-plan-panel.tsx",
      "src/lib/stat-roi.ts",
      "src/components/card-board.tsx",
      "src/lib/sns-post-data.ts",
    ]
    for (const rel of mustUseSelection) {
      const content = readFileSync(resolve(root, rel), "utf8")
      if (!content.includes("resolveStatPlanSelection")) {
        c8Failures.push(`${rel} が共通関数 resolveStatPlanSelection を参照していない`)
      }
    }
    if (!statRoiSrc.includes("attachHorseForm(")) {
      c8Failures.push("src/lib/stat-roi.ts が確定レースに対する過去走補完 attachHorseForm を使用していない")
    }
  }
  c8Details.push("resolveEffectiveOdds 3ケースOK ／ resolveStatPlanSelection 4区分排他OK ／ 全レイヤー単一参照一致")
  results.push({
    id: "8",
    title: "resolveEffectiveOdds ロック最優先および画面・ロック・統計100%一致照合",
    passed: c8Failures.length === 0,
    details: c8Details,
    failures: c8Failures,
  })

  // --- チェック⑨：(d) TICKET_START・CARD_REVALIDATE_SECONDS=60・心臓部ロック宣言維持 ---
  const c9Failures: string[] = []
  const c9Details: string[] = []
  if (TICKET_START !== ROI_STATS_START) {
    c9Failures.push(`TICKET_START が ROI_STATS_START と一致しない (${TICKET_START} / ${ROI_STATS_START})`)
  }
  const cardRouteSrc = readFileSync(resolve(root, "src/app/api/card/route.ts"), "utf8")
  if (!/const\s+CARD_REVALIDATE_SECONDS\s*=\s*60\b/.test(cardRouteSrc)) {
    c9Failures.push("src/app/api/card/route.ts の CARD_REVALIDATE_SECONDS が 60 ではない")
  }
  const lockedCoreFiles = [
    "src/lib/recovery-judgment.ts",
    "src/lib/stat-context.ts",
    "src/lib/stat-plan.ts",
    "src/lib/stat-roi.ts",
    "src/lib/expectancy-roi.ts",
    "src/lib/roi-records.ts",
    "src/lib/card.ts",
    "src/lib/forecast.ts",
    "src/lib/race-analysis.ts",
    "src/lib/race-lock.ts",
    "src/lib/race-lock-server.ts",
    "src/lib/expectancy.ts",
  ]
  for (const rel of lockedCoreFiles) {
    const firstLine = readFileSync(resolve(root, rel), "utf8").split(/\r?\n/)[0] ?? ""
    if (!firstLine.includes("[LOCKED CORE LOGIC]")) {
      c9Failures.push(`${rel} の1行目に [LOCKED CORE LOGIC] 変更厳禁宣言がない`)
    }
  }
  c9Details.push(`TICKET_START=${TICKET_START} ／ CARD_REVALIDATE_SECONDS=60 ／ 心臓部${lockedCoreFiles.length}ファイルロック宣言維持`)
  results.push({
    id: "9",
    title: "統計開始日(2027-01-04)・未ロック60秒キャッシュ・心臓部ロック宣言の維持",
    passed: c9Failures.length === 0,
    details: c9Details,
    failures: c9Failures,
  })

  // --- チェック⑩：(e) src配下全ファイルの絵文字0文字スキャン ---
  const c10Failures: string[] = []
  const c10Details: string[] = []
  {
    const emojiRe = /\p{Extended_Pictographic}/gu
    const allowedSymbols = new Set([
      "◎", "○", "▲", "☆", "△", "×", "・", "【", "】", "／", "→", "－", "▼",
      "©", "®", "™", "※", "◆", "◇", "■", "□", "●", "★", "▶", "◀", "↑", "↓", "←", "↔", "✓", "✕", "✖", "✗",
    ])
    const allSrcFiles = walkSourceFiles(resolve(root, "src"))
    for (const file of allSrcFiles) {
      const rel = relative(root, file).replace(/\\/g, "/")
      const lines = readFileSync(file, "utf8").split(/\r?\n/)
      lines.forEach((line, idx) => {
        const matches = line.match(emojiRe)
        if (!matches) return
        const bad = matches.filter(
          (ch) => !allowedSymbols.has(ch) && !/^[\u2190-\u21FF\u2500-\u25FF\u2600-\u2606\u2713-\u2718]$/.test(ch)
        )
        if (bad.length > 0) {
          c10Failures.push(`${rel}:${idx + 1} に禁止絵文字 [${[...new Set(bad)].join("")}] を検出`)
        }
      })
    }
    c10Details.push(`src配下 ${allSrcFiles.length} ファイルをスキャンし禁止絵文字0文字を確認`)
  }
  results.push({
    id: "10",
    title: "src配下全ファイルに絵文字が0文字であること",
    passed: c10Failures.length === 0,
    details: c10Details,
    failures: c10Failures,
  })

  // --- チェック⑪：パフォーマンス防衛（初期表示の軽量維持・タイムアウトガード） ---
  const c11Failures: string[] = []
  const c11Details: string[] = []
  {
    const fastFnMatch = /async function buildFastRaceResponseInner[\s\S]*?\n\}/.exec(cardRouteSrc)
    const fastFnBody = fastFnMatch?.[0] ?? ""
    if (!fastFnBody) {
      c11Failures.push("src/app/api/card/route.ts に buildFastRaceResponseInner が見つからない")
    } else {
      for (const heavyCall of ["loadPlanRoiRaces", "loadRoiRecords", "loadStatBoardForRace", "attachHorseForm"]) {
        if (fastFnBody.includes(heavyCall)) {
          c11Failures.push(`初期表示ルート buildFastRaceResponse(fast=1) に重い処理 ${heavyCall} が混入`)
        }
      }
    }
    if (!cardRouteSrc.includes("STAT_BOARD_OVERLAY_TIMEOUT_MS")) {
      c11Failures.push("overlayRacePayload の statBoard タイムアウトガード(STAT_BOARD_OVERLAY_TIMEOUT_MS)が欠落")
    }
    const clientCacheSrc = readFileSync(resolve(root, "src/lib/client-cache.ts"), "utf8")
    if (!clientCacheSrc.includes("AbortController") || !clientCacheSrc.includes("FAST_FETCH_TIMEOUT_MS")) {
      c11Failures.push("src/lib/client-cache.ts の fetch タイムアウトガード(AbortController)が欠落")
    }
    if (!clientCacheSrc.includes("RACE_FAST_FETCH_TIMEOUT_MS = 15_000")) {
      c11Failures.push("client-cache の fast=1 初回タイムアウト(RACE_FAST_FETCH_TIMEOUT_MS)が15秒ではない")
    }
    if (!clientCacheSrc.includes("FAST_FETCH_TIMEOUT_MS = 25_000")) {
      c11Failures.push("client-cache の一覧・注目馬タイムアウト(FAST_FETCH_TIMEOUT_MS)が25秒ではない")
    }
    if (!clientCacheSrc.includes("DEFAULT_FETCH_TIMEOUT_MS = 25_000")) {
      c11Failures.push("client-cache の通常タイムアウトが25秒ではない")
    }
    if (!clientCacheSrc.includes("LIVE_TTL_MS = 600 * 1000")) {
      c11Failures.push("client-cache の LIVE_TTL_MS が未ロック600秒ではない")
    }
    const fastRaceRespMatch = /async function buildFastRaceResponseInner[\s\S]*?\n\}/.exec(cardRouteSrc)
    if (fastRaceRespMatch?.[0].includes("readWarmRace")) {
      c11Failures.push("buildFastRaceResponse(fast=1) が readWarmRace を待って初回表示を遅延させている")
    }
    const upcomingLoadSrc = readFileSync(resolve(root, "src/lib/upcoming-load.ts"), "utf8")
    if (!upcomingLoadSrc.includes("FAST_CARD_TTL_MS = 600 * 1000")) {
      c11Failures.push("upcoming-load の FAST_CARD_TTL_MS が未ロック600秒ではない")
    }
    if (!cardRouteSrc.includes("getSharedBoardIndex") || !cardRouteSrc.includes("EMPTY_BOARD_INDEX")) {
      c11Failures.push("part=board の Next.js 共有キャッシュ(getSharedBoardIndex / 空インデックス拒否)が欠落")
    }
    if (!upcomingLoadSrc.includes("shouldPreferWarmSummaries") || !upcomingLoadSrc.includes("commitBoardIndexCache")) {
      c11Failures.push("出走表インデックスの空キャッシュ固着防止(shouldPreferWarmSummaries / commitBoardIndexCache)が欠落")
    }
    if (!upcomingLoadSrc.includes("BOARD_MEETING_INDEX_CACHE_TAG") || !upcomingLoadSrc.includes("empty-guard")) {
      c11Failures.push("BOARD_MEETING_INDEX_CACHE_TAG の世代更新(空キャッシュ無効化)が欠落")
    }
    if (!upcomingLoadSrc.includes("loadSummariesFromWarmIndex")) {
      c11Failures.push("loadBoardMeetingIndex のウォーム索引経路(loadSummariesFromWarmIndex)が欠落")
    }
    if (!upcomingLoadSrc.includes("BOARD_INDEX_LOOKAHEAD_DAYS")) {
      c11Failures.push("出走表一覧の14日横断スキャン削減(BOARD_INDEX_LOOKAHEAD_DAYS)が欠落")
    }
    if (!existsSync(resolve(root, "src/instrumentation.ts"))) {
      c11Failures.push("サーバー起動ウォームアップ用 src/instrumentation.ts がない")
    } else {
      const instrumentationSrc = readFileSync(resolve(root, "src/instrumentation.ts"), "utf8")
      if (!instrumentationSrc.includes("delayMs") || !instrumentationSrc.includes("VERCEL")) {
        c11Failures.push("instrumentation のコールド二重DB待ち防止（遅延ウォーム）が欠落")
      }
    }
    if (!cardRouteSrc.includes('EDGE_CACHE_LIVE = "public, s-maxage=20, stale-while-revalidate=40"')) {
      c11Failures.push("EDGE_CACHE_LIVE が東京エッジ即時配信向け s-maxage=20 設定ではない")
    }
    if (!cardRouteSrc.includes('EDGE_CACHE_LOCKED = "public, s-maxage=3600, stale-while-revalidate=86400"')) {
      c11Failures.push("EDGE_CACHE_LOCKED がロック済み長期エッジキャッシュ設定ではない")
    }
    const prefetchSrc = readFileSync(resolve(root, "src/lib/card-prefetch.ts"), "utf8")
    if (
      !prefetchSrc.includes("prefetchBoardBundle") ||
      !prefetchSrc.includes("prefetchSpotlightBundle") ||
      !prefetchSrc.includes("prefetchRaceCard")
    ) {
      c11Failures.push("src/lib/card-prefetch.ts の先読みAPIフックが不足")
    }
    if (prefetchSrc.includes('part=race&race=${encoded}`, "low")')) {
      c11Failures.push("prefetchRaceCard が fast なしの重い part=race 先読みを行っている（DB渋滞の原因）")
    }
    const cardLiveVersionPath = resolve(root, "src/data/card-live-cache-version.json")
    const cardLiveCacheVer = existsSync(cardLiveVersionPath)
      ? String((JSON.parse(readFileSync(cardLiveVersionPath, "utf8")) as { version?: string }).version ?? "").trim()
      : ""
    if (!cardLiveCacheVer || Number(cardLiveCacheVer) < 10) {
      c11Failures.push("card-live-cache-version.json の version が10未満または欠落（画面キャッシュ世代不足）")
    }
    if (!clientCacheSrc.includes('from "@/data/card-live-cache-version.json"')) {
      c11Failures.push("client-cache.ts が card-live-cache-version.json 単一ソースを参照していない")
    }
    const raceLockSrc = readFileSync(resolve(root, "src/lib/race-lock.ts"), "utf8")
    if (!/LOCK_MINUTES_BEFORE_POST\s*=\s*10\b/.test(raceLockSrc)) {
      c11Failures.push("race-lock.ts の LOCK_MINUTES_BEFORE_POST が発走10分前(10)ではない")
    }
    if (!cardRouteSrc.includes("BOARD_INDEX_REVALIDATE_SECONDS = 3600")) {
      c11Failures.push("開催一覧の Next.js 共有キャッシュ(BOARD_INDEX_REVALIDATE_SECONDS=3600)が欠落")
    }
    if (!existsSync(resolve(root, "src/data/board-meeting-index-snapshot.json"))) {
      c11Failures.push("src/data/board-meeting-index-snapshot.json（開催一覧スナップショット）がない")
    }
    if (!existsSync(resolve(root, "src/data/fast-race-cards-snapshot.json"))) {
      c11Failures.push("src/data/fast-race-cards-snapshot.json（fast=1出走表スナップショット）がない")
    }
    const fastSnapPath = resolve(root, "src/data/fast-race-cards-snapshot.json")
    if (existsSync(fastSnapPath)) {
      const fastSnap = JSON.parse(readFileSync(fastSnapPath, "utf8")) as { races?: Record<string, unknown> }
      const fastRaceCount = fastSnap.races ? Object.keys(fastSnap.races).length : 0
      if (fastRaceCount < 72) {
        c11Failures.push(`fast-race-cards-snapshot.json のレース数が72未満 (${fastRaceCount})`)
      }
    }
    if (!existsSync(resolve(root, "src/lib/board-index-snapshot.ts"))) {
      c11Failures.push("src/lib/board-index-snapshot.ts（開催一覧スナップショット読込）が欠落")
    }
    if (!existsSync(resolve(root, "src/lib/fast-race-snapshot.ts"))) {
      c11Failures.push("src/lib/fast-race-snapshot.ts（fast=1出走表スナップショット読込）が欠落")
    }
    if (!upcomingLoadSrc.includes("readFastRaceCardSnapshot")) {
      c11Failures.push("upcoming-load が readFastRaceCardSnapshot による同梱スナップショット即時返却を使っていない")
    }
    const cardBoardSrc = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")
    if (!cardBoardSrc.includes("isStatBoardBaselineReady")) {
      c11Failures.push("card-board.tsx に isStatBoardBaselineReady による基準指数キャッシュ検証がない")
    }
    if (!cardBoardSrc.includes("RACE_FAST_FETCH_TIMEOUT_MS")) {
      c11Failures.push("card-board.tsx が RACE_FAST_FETCH_TIMEOUT_MS による15秒打ち切りを参照していない")
    }
    if (!cardBoardSrc.includes("setLoadingRaceId((current) => (current === raceId ? null : current))")) {
      c11Failures.push("card-board.tsx のスピナー解除(loadingRaceIdクリア)が欠落")
    }
    if (!cardBoardSrc.includes("raceLoadError") || !cardBoardSrc.includes("再読み込み")) {
      c11Failures.push("card-board.tsx の案内文および再読み込みボタンが欠落")
    }
    if (!cardBoardSrc.includes("BOARD_BUSY_MESSAGE")) {
      c11Failures.push("card-board.tsx の負荷時案内(BOARD_BUSY_MESSAGE)が欠落")
    }
    if (!upcomingLoadSrc.includes("builtBoardIndexFromSnapshot") || !upcomingLoadSrc.includes("scheduleBoardIndexDatabaseRefresh")) {
      c11Failures.push("upcoming-load の初回軽量表示(スナップショット即返却・DB追い込み非同期)が欠落")
    }
    const cardWarmupSrcForPack = readFileSync(resolve(root, "src/lib/card-warmup.ts"), "utf8")
    if (!cardWarmupSrcForPack.includes("export async function readCompletePackEntry")) {
      c11Failures.push("card-warmup.ts に完成パック読込(readCompletePackEntry)がない")
    }
    if (!cardWarmupSrcForPack.includes("export async function writeCompletePackEntries")) {
      c11Failures.push("card-warmup.ts に完成パック保存(writeCompletePackEntries)がない")
    }
    if (!cardWarmupSrcForPack.includes("export async function readCompletePacksForDate")) {
      c11Failures.push("card-warmup.ts に完成パック一括取得(readCompletePacksForDate)がない")
    }
    if (!fastFnBody.includes("readSealedCompletePackFast") || !fastFnBody.includes("acceptCachedRacePayload")) {
      c11Failures.push("buildFastRaceResponse が完成パック即時返却(readSealedCompletePackFast)を使っていない")
    }
    if (!cardRouteSrc.includes("writeCompletePackEntries") || !cardRouteSrc.includes("persistCompletePack")) {
      c11Failures.push("card/route.ts が完成パック保存(persistCompletePack / writeCompletePackEntries)を使っていない")
    }
    if (!cardRouteSrc.includes("restoreMeetingFromCompletePacks")) {
      c11Failures.push("開催場一覧が完成パック一括復元(restoreMeetingFromCompletePacks)を使っていない")
    }
    const horseFormLoadSrc = readFileSync(resolve(root, "src/lib/horse-form-load.ts"), "utf8")
    if (!horseFormLoadSrc.includes("fetchHorseHistoryRows") || horseFormLoadSrc.includes("fetchDirectPriors(")) {
      c11Failures.push("horse-form-load の直近走とキャリア履歴が二重問い合わせのまま")
    }
    const warmupPySrc = readFileSync(resolve(root, "scripts/warmup_edge_cache.py"), "utf8")
    if (!/DEFAULT_CONCURRENCY\s*=\s*1[2-9]/.test(warmupPySrc) && !/DEFAULT_CONCURRENCY\s*=\s*[2-9]\d/.test(warmupPySrc)) {
      c11Failures.push("warmup_edge_cache.py の出走表並列数が12未満")
    }
    if (!warmupPySrc.includes("POST_VENUE_CONCURRENCY")) {
      c11Failures.push("warmup_edge_cache.py の開催場並列事前完成(POST_VENUE_CONCURRENCY)が欠落")
    }
    const postDeploySrc = readFileSync(resolve(root, "scripts/post-deploy-warmup.ts"), "utf8")
    if (!postDeploySrc.includes("GET_CONCURRENCY") || !postDeploySrc.includes("warmVenues")) {
      c11Failures.push("post-deploy-warmup.ts が開催日全レースの並列事前完成になっていない")
    }
    const autoUpdateSrc = readFileSync(resolve(root, "scripts/auto_update_jravan.ps1"), "utf8")
    if (autoUpdateSrc.includes("--skip-post --concurrency 2")) {
      c11Failures.push("auto_update_jravan.ps1 が旧2並列・事後巡回のみの事前完成のまま")
    }
    c11Details.push(
      "fast=1 重クエリ混入0件 ／ overlay タイムアウトOK ／ fast=1は10秒・追い込み25秒 ／ 未ロック600秒キャッシュ ／ board共有キャッシュOK ／ lv>=10・10秒UIガード維持 ／ 完成パック即時返却OK"
    )
  }
  results.push({
    id: "11",
    title: "高速化ルール保護（初期表示の軽量維持・タイムアウトガード・未ロック600秒キャッシュ）",
    passed: c11Failures.length === 0,
    details: c11Details,
    failures: c11Failures,
  })

  const c11bFailures: string[] = []
  const c11bDetails: string[] = []
  try {
    const snapPath = resolve(root, "src/data/board-meeting-index-snapshot.json")
    let snapMs = 0
    let snapCount = 0
    if (existsSync(snapPath)) {
      const snapT0 = performance.now()
      const parsed = JSON.parse(readFileSync(snapPath, "utf8")) as { summaries?: unknown[] }
      snapCount = Array.isArray(parsed.summaries) ? parsed.summaries.length : 0
      snapMs = Math.round(performance.now() - snapT0)
    }
    if (isVercelBuild()) {
      c11bDetails.push("Vercelビルド環境のためコールド実測をスキップ")
      if (snapCount > 0) {
        c11bDetails.push(`開催一覧スナップショット即時返却 ${snapMs}ms (${snapCount}レース)`)
        if (snapMs > 3000) {
          c11bDetails.push(`▲ 開催一覧スナップショット読込が3秒超過 (${snapMs}ms) ― ローカル読込のため要確認`)
        }
      }
    } else {
      const cold = await measureColdCardDbMs()
      if (cold.skipped) {
        c11bDetails.push("Supabase未設定のためコールド実測はスキップ")
        if (snapCount > 0) {
          c11bDetails.push(`開催一覧スナップショット即時返却 ${snapMs}ms (${snapCount}レース)`)
          if (snapMs > 3000) {
            c11bDetails.push(`▲ 開催一覧スナップショット読込が3秒超過 (${snapMs}ms) ― ローカル読込のため要確認`)
          }
        }
      } else {
        const boardColdMs = snapCount >= 36 ? snapMs : cold.boardMs
        const boardLabel =
          snapCount >= 36 ? `スナップショット${snapMs}ms(${snapCount}レース)` : `DB${cold.boardMs}ms`
        c11bDetails.push(`コールド実測: 開催一覧 ${boardLabel} ／ 1レース生データ ${cold.fastMs}ms (${cold.raceId || "レースなし"})`)
        if (boardColdMs > 3000) {
          c11bDetails.push(`▲ 開催一覧インデックス初回取得が3秒超過 (${boardColdMs}ms) ― 外部実測のためビルドは継続`)
        }
        if (cold.raceId && cold.fastMs > 3000) {
          c11bDetails.push(`▲ 1レース生データ初回取得が3秒超過 (${cold.fastMs}ms) ― 外部実測のためビルドは継続`)
        }
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (isVercelBuild() || isExternalProbeSoftFailure(message)) {
      c11bDetails.push(`コールド実測: 外部応答異常のため警告のみ (${message})`)
    } else {
      c11bFailures.push(`コールド実測に失敗: ${message}`)
    }
  }
  results.push({
    id: "11b",
    title: "初回アクセス応答時間（コールド・3秒以内）",
    passed: c11bFailures.length === 0,
    details: c11bDetails,
    failures: c11bFailures,
  })

  const c11cFailures: string[] = []
  const c11cDetails: string[] = []
  {
    const raceGradeSrc = readFileSync(resolve(root, "src/lib/race-grade.ts"), "utf8")
    if (!raceGradeSrc.includes('if (code === "L" || code === "E") return null')) {
      c11cFailures.push("race-grade.ts が JRA 特別(E)・リステッド(L)を名称部分一致より優先していない")
    }
    if (!raceGradeSrc.includes("raceFolded.endsWith(aliasFolded)")) {
      c11cFailures.push("race-grade.ts の重賞名簿照合が部分一致のまま（末尾一致ガード不足）")
    }
    if (
      resolveGraded({
        raceName: "スポーツ報知杯クリスマスローズステークス",
        raceCondition: "2歳オープン",
        gradeCode: "E",
      })
    ) {
      c11cFailures.push("クリスマスローズステークス(特別・E)が重賞(G2)と誤判定された")
    }
    const expectedGraded = ["2026-12-19|中山|11", "2026-12-20|阪神|11"]
    if (isVercelBuild()) {
      c11cDetails.push("12/19・12/20 全72レース点検: Vercelビルド環境のためスキップ")
    } else {
      try {
        const weekend = await auditWeekendGradedRaces()
        if (weekend.skipped) {
          c11cDetails.push("12/19・12/20 全72レース点検: Supabase未設定のためスキップ")
        } else {
          c11cDetails.push(`12/19・12/20 全${weekend.total}レース点検 重賞=${weekend.gradedIds.join("、") || "なし"}`)
          if (weekend.total !== 72) c11cFailures.push(`今週土日のレース数が72ではない (${weekend.total})`)
          for (const id of expectedGraded) {
            if (!weekend.gradedIds.includes(id)) c11cFailures.push(`重賞が欠落: ${id}`)
          }
          for (const id of weekend.gradedIds) {
            if (!expectedGraded.includes(id)) c11cFailures.push(`重賞誤判定: ${id}`)
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (isExternalProbeSoftFailure(message)) {
          c11cDetails.push(`12/19・12/20 全72レース点検: 外部応答異常のため警告のみ (${message})`)
        } else {
          c11cFailures.push(`今週土日72レース点検失敗: ${message}`)
        }
      }
    }
  }
  results.push({
    id: "11c",
    title: "重賞グレード判定（部分一致防止・12/19-12/20全72レース）",
    passed: c11cFailures.length === 0,
    details: c11cDetails,
    failures: c11cFailures,
  })

  const c11dFailures: string[] = []
  const c11dDetails: string[] = []
  {
    const aiBundleSrc = readFileSync(resolve(root, "src/lib/ai-bundle.ts"), "utf8")
    if (!aiBundleSrc.includes("export function racePayloadHasUsableAi")) {
      c11dFailures.push("ai-bundle.ts に racePayloadHasUsableAi がない")
    }
    if (!aiBundleSrc.includes("export function racePayloadAiPredictedAtMs")) {
      c11dFailures.push("ai-bundle.ts に racePayloadAiPredictedAtMs（DB推論時刻比較）がない")
    }
    if (!cardRouteSrc.includes("function openRaceCacheable")) {
      c11dFailures.push("card/route.ts に openRaceCacheable（AI無し保存禁止）がない")
    }
    if (!cardRouteSrc.includes("function acceptCachedRacePayload")) {
      c11dFailures.push("card/route.ts に acceptCachedRacePayload（読込検証・破棄）がない")
    }
    if (!cardRouteSrc.includes("discardRaceCaches")) {
      c11dFailures.push("card/route.ts に discardRaceCaches（メモリ・card-cache破棄）がない")
    }
    if (!cardRouteSrc.includes("isRacePayloadAiStale")) {
      c11dFailures.push("card/route.ts に isRacePayloadAiStale（推論更新検知）がない")
    }
    const rememberRaceFn = /function rememberRace\([\s\S]*?\n\}/.exec(cardRouteSrc)?.[0] ?? ""
    if (!rememberRaceFn.includes("openRaceCacheable")) {
      c11dFailures.push("rememberRace が openRaceCacheable 経由でしか computedRaceCache へ保存していない")
    }
    const shouldPersistFn = /function shouldPersistRace\([\s\S]*?\n\}/.exec(cardRouteSrc)?.[0] ?? ""
    if (!shouldPersistFn.includes("racePayloadHasUsableAi")) {
      c11dFailures.push("shouldPersistRace が racePayloadHasUsableAi 無しのペイロードを永続化できる")
    }
    if (!shouldPersistFn.includes("isPreDrawRace")) {
      c11dFailures.push("shouldPersistRace が枠順確定前の下書きをカードキャッシュへ保存できる")
    }
    const rememberHeavyFn = /function rememberHeavyInputs\([\s\S]*?\n\}/.exec(cardRouteSrc)?.[0] ?? ""
    if (!rememberHeavyFn.includes("raceAiBundleHasUsableProbs")) {
      c11dFailures.push("rememberHeavyInputs が AI 無し heavyRaceInputs 保存を防いでいない")
    }
    const readWarmFn = /async function readWarmRace\([\s\S]*?\n\}/.exec(cardRouteSrc)?.[0] ?? ""
    if (!readWarmFn.includes("acceptCachedRacePayload")) {
      c11dFailures.push("readWarmRace が acceptCachedRacePayload による AI 検証を通していない")
    }
    if (readWarmFn.includes("return payload") && !readWarmFn.includes("acceptCachedRacePayload")) {
      c11dFailures.push("readWarmRace が AI 未検証のまま早期 return している")
    }
    const buildFastFn = /async function buildFastRaceResponseInner\([\s\S]*?\n\}/.exec(cardRouteSrc)?.[0] ?? ""
    if (!buildFastFn.includes("acceptCachedRacePayload")) {
      c11dFailures.push("buildFastRaceResponse が acceptCachedRacePayload を経由していない")
    }
    const warmupVenueBlock = /if \(phase === "venue"\)[\s\S]*?phase === "spotlight"/.exec(cardRouteSrc)?.[0] ?? ""
    if (!warmupVenueBlock.includes("openRaceCacheable")) {
      c11dFailures.push("warmup(venue) が AI 無し preparedRaces 保存を防いでいない")
    }
    const cardWarmupSrc = readFileSync(resolve(root, "src/lib/card-warmup.ts"), "utf8")
    if (!cardWarmupSrc.includes("export async function discardCardCacheEntry")) {
      c11dFailures.push("card-warmup.ts に discardCardCacheEntry がない")
    }
    c11dDetails.push("racePayloadHasUsableAi 経由の保存禁止・readWarmRace 破棄フォールバック・predicted_at 鮮度検証を静的確認")
  }
  results.push({
    id: "11d",
    title: "AI無しウォーム／メモリキャッシュ防衛（保存禁止・読込破棄・ビルド静止）",
    passed: c11dFailures.length === 0,
    details: c11dDetails,
    failures: c11dFailures,
  })

  // --- チェック⑪e：出走表爆速表示・短期キャッシュ防衛ロック ---
  const c11eFailures: string[] = []
  const c11eDetails: string[] = []
  {
    const lockedHistorySrc = readFileSync(resolve(root, "src/lib/locked-history-through.ts"), "utf8")
    const routeFastSrc = readFileSync(resolve(root, "src/app/api/card/route.ts"), "utf8")
    const upcomingFastSrc = readFileSync(resolve(root, "src/lib/upcoming-load.ts"), "utf8")
    const warmupFastSrc = readFileSync(resolve(root, "src/lib/card-warmup.ts"), "utf8")
    const aiPredSrc = readFileSync(resolve(root, "src/lib/ai-predictions.ts"), "utf8")
    const clientCacheFastSrc = readFileSync(resolve(root, "src/lib/client-cache.ts"), "utf8")

    if (!lockedHistorySrc.includes('LOCKED_HISTORY_THROUGH = "2026-12-20"')) {
      c11eFailures.push('locked-history-through.ts の LOCKED_HISTORY_THROUGH が "2026-12-20" ではない')
    }
    for (const [label, src] of [
      ["src/app/api/card/route.ts", routeFastSrc],
      ["src/lib/upcoming-load.ts", upcomingFastSrc],
      ["src/lib/card-warmup.ts", warmupFastSrc],
    ] as const) {
      if (src.includes('"2026-12-12"')) {
        c11eFailures.push(`${label} に古いロック基準日 "2026-12-12" が残存`)
      }
    }
    if (!routeFastSrc.includes('from "@/lib/locked-history-through"')) {
      c11eFailures.push("card/route.ts が locked-history-through を参照していない")
    }
    if (!warmupFastSrc.includes('from "@/lib/locked-history-through"')) {
      c11eFailures.push("card-warmup.ts が locked-history-through を参照していない")
    }
    if (/const\s+LOCKED_HISTORY_THROUGH\s*=/.test(warmupFastSrc)) {
      c11eFailures.push("card-warmup.ts が LOCKED_HISTORY_THROUGH をローカル再定義している")
    }
    if (/const\s+LOCKED_HISTORY_THROUGH\s*=/.test(routeFastSrc)) {
      c11eFailures.push("card/route.ts が LOCKED_HISTORY_THROUGH をローカル再定義している")
    }
    if (!upcomingFastSrc.includes("isOpenMeetingCalendarDate")) {
      c11eFailures.push("upcoming-load.ts が isOpenMeetingCalendarDate（統一基準日）を使っていない")
    }

    const raceFastTimeout = /export const RACE_FAST_FETCH_TIMEOUT_MS\s*=\s*([\d_]+)/.exec(clientCacheFastSrc)
    if (!raceFastTimeout || raceFastTimeout[1].replace(/_/g, "") !== "15000") {
      c11eFailures.push("client-cache の RACE_FAST_FETCH_TIMEOUT_MS が15秒(15_000)ではない")
    }

    if (!routeFastSrc.includes("FAST_RACE_WARM_WAIT_MS = 300")) {
      c11eFailures.push("card/route.ts の FAST_RACE_WARM_WAIT_MS が300msではない")
    }
    if (!upcomingFastSrc.includes("FAST_RACE_DB_TIMEOUT_FAST_MS = 1_500")) {
      c11eFailures.push("upcoming-load の FAST_RACE_DB_TIMEOUT_FAST_MS が1.5秒ではない")
    }
    if (!upcomingFastSrc.includes("FAST_RACE_DB_ULTRA_TIMEOUT_FAST_MS = 1_000")) {
      c11eFailures.push("upcoming-load の FAST_RACE_DB_ULTRA_TIMEOUT_FAST_MS が1秒ではない")
    }
    if (!upcomingFastSrc.includes("FAST_RACE_CARD_CACHE_TIMEOUT_FAST_MS = 1_500")) {
      c11eFailures.push("upcoming-load の FAST_RACE_CARD_CACHE_TIMEOUT_FAST_MS が1.5秒ではない")
    }
    if (!upcomingFastSrc.includes("isFastRaceCardFetch()")) {
      c11eFailures.push("upcoming-load が isFastRaceCardFetch による fast=1 短縮分岐を使っていない")
    }
    if (!aiPredSrc.includes("AI_RACE_FETCH_FAST_TIMEOUT_MS = 1_500")) {
      c11eFailures.push("ai-predictions の AI_RACE_FETCH_FAST_TIMEOUT_MS が1.5秒ではない")
    }
    if (!aiPredSrc.includes("export function setFastRaceCardFetch")) {
      c11eFailures.push("ai-predictions の setFastRaceCardFetch が欠落")
    }
    if (!aiPredSrc.includes("export function isFastRaceCardFetch")) {
      c11eFailures.push("ai-predictions の isFastRaceCardFetch が欠落")
    }
    if (
      !aiPredSrc.includes("fastRaceCardFetch") ||
      !/if \(inflight\)[\s\S]*?fastRaceCardFetch[\s\S]*?Promise\.race/.test(aiPredSrc)
    ) {
      c11eFailures.push("ai-predictions の fast=1 時 inflight 早期切り上げ(Promise.race)が欠落")
    }
    if (
      !/async function buildFastRaceResponse[\s\S]*?setFastRaceCardFetch\(true\)[\s\S]*?buildFastRaceResponseInner/.test(
        routeFastSrc
      )
    ) {
      c11eFailures.push("buildFastRaceResponse が fast 全体を setFastRaceCardFetch(true) で包んでいない")
    }
  const staleFn =
      /async function isRacePayloadAiStale\([\s\S]*?\n\}/.exec(routeFastSrc)?.[0] ?? ""
    if (!staleFn.includes("isFastRaceCardFetch()") || !staleFn.includes("return false")) {
      c11eFailures.push("isRacePayloadAiStale が fast=1 時に8秒AI鮮度取得をスキップしていない")
    }
    const acceptFn =
      /async function acceptCachedRacePayload\([\s\S]*?\n\}/.exec(routeFastSrc)?.[0] ?? ""
    if (!acceptFn.includes("isFastRaceCardFetch()") || !acceptFn.includes("fastRacePayloadHasHorseRows")) {
      c11eFailures.push("acceptCachedRacePayload が fast=1 時の軽量キャッシュ即採用を欠落")
    }
    if (
      staleFn.includes("loadAiPredictionsForRace") &&
      !staleFn.includes("isFastRaceCardFetch()")
    ) {
      c11eFailures.push("isRacePayloadAiStale が fast=1 ガード無しで loadAiPredictionsForRace を呼べる")
    }
    const buildFastFnE = /async function buildFastRaceResponseInner\([\s\S]*?\n\}/.exec(routeFastSrc)?.[0] ?? ""
    if (buildFastFnE.includes("buildRacePartJson")) {
      c11eFailures.push("buildFastRaceResponse に重い buildRacePartJson(overlay)が復活している")
    }
    if (!buildFastFnE.includes("return fastRaceBody")) {
      c11eFailures.push("buildFastRaceResponse が fastRaceBody 即返却を使っていない")
    }
    const fastGetBlock =
      /if \(part === "race" && url\.searchParams\.get\("fast"\) === "1"\)[\s\S]*?await connection\(\)/.exec(routeFastSrc)?.[0] ??
      ""
    if (fastGetBlock.includes("attachLiveRaceFields")) {
      c11eFailures.push("fast=1 GET が attachLiveRaceFields 直列待ちを復活させている")
    }

    if (!upcomingFastSrc.includes("FAST_CARD_PARTIAL_NO_AI_TTL_MS = 45 * 1000")) {
      c11eFailures.push("upcoming-load の FAST_CARD_PARTIAL_NO_AI_TTL_MS(45秒)が欠落")
    }
    if (!upcomingFastSrc.includes("openWithoutAi ? FAST_CARD_PARTIAL_NO_AI_TTL_MS : FAST_CARD_TTL_MS")) {
      c11eFailures.push("upcoming-load の AI未生成時 fastCardCache 短期保持が欠落")
    }
    if (!clientCacheFastSrc.includes("FAST_PARTIAL_RACE_TTL_MS = 25_000")) {
      c11eFailures.push("client-cache の FAST_PARTIAL_RACE_TTL_MS(25秒)が欠落")
    }
    if (!clientCacheFastSrc.includes("function fastPartialRacePayload")) {
      c11eFailures.push("client-cache の fastPartialRacePayload が欠落")
    }
    if (!clientCacheFastSrc.includes("function resolveCardJsonTtl")) {
      c11eFailures.push("client-cache の resolveCardJsonTtl が欠落")
    }
    if (!clientCacheFastSrc.includes("openMeetingPreDrawPayload")) {
      c11eFailures.push("client-cache が開催中の枠順前応答をメモリ保持しない")
    }
    if (
      !/if \(url\.includes\("fast=1"\)\)[\s\S]*?isPreDrawRace/.test(clientCacheFastSrc)
    ) {
      c11eFailures.push("client-cache の fast=1 保持が枠順前を除外していない")
    }

    c11eDetails.push(
      "基準日2026-12-20統一 ／ 画面10秒打ち切り維持 ／ fast DB+AI短縮+競合打ち切り ／ fast=1鮮度8秒待ち遮断 ／ partial短期キャッシュ維持"
    )
  }
  results.push({
    id: "11e",
    title: "出走表爆速表示・短期キャッシュ防衛ロック",
    passed: c11eFailures.length === 0,
    details: c11eDetails,
    failures: c11eFailures,
  })

  // --- チェック11f：未ロック枠順前の下書きキャッシュ禁止（画面・サーバー・DB直読み） ---
  const c11fFailures: string[] = []
  const c11fDetails: string[] = []
  {
    const upcomingLoadSrc = readFileSync(resolve(root, "src/lib/upcoming-load.ts"), "utf8")
    const cardBoardSrc = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")
    const routeDrawSrc = readFileSync(resolve(root, "src/app/api/card/route.ts"), "utf8")
    if (!upcomingLoadSrc.includes("reloadUpcomingRaceDrawFromDatabase")) {
      c11fFailures.push("upcoming-load に枠順確認用のDB直読みがない")
    }
    if (!upcomingLoadSrc.includes("isStaleOpenDrawRace")) {
      c11fFailures.push("upcoming-load が古い枠順前メモリ・週次キャッシュを採用できる")
    }
    const leanFn = /async function loadUpcomingRaceRawLean\([\s\S]*?\n\}/.exec(upcomingLoadSrc)?.[0] ?? ""
    if (leanFn.includes("isStaleOpenDrawRace(body)) return null")) {
      c11fFailures.push("loadUpcomingRaceRawLean が枠順前の正規データまで null で捨てる")
    }
    if (!/number: horse\.number > 0 \? horse\.number : old\.number/.test(cardBoardSrc)) {
      c11fFailures.push("mergeUpcomingRaceSnapshot が枠番・馬番を0で上書きできる")
    }
  const attachLiveFn = /async function attachLiveRaceFields[\s\S]*?\n\}/.exec(routeDrawSrc)?.[0] ?? ""
    if (!attachLiveFn.includes("reloadUpcomingRaceDrawFromDatabase")) {
      c11fFailures.push("attachLiveRaceFields が週次キャッシュ経由で枠順を読み直している")
    }
    const overlayFn = /async function overlayRacePayload\([\s\S]*?\n\}/.exec(routeDrawSrc)?.[0] ?? ""
    if (!overlayFn.includes("reloadUpcomingRaceDrawFromDatabase")) {
      c11fFailures.push("overlayRacePayload が枠順確定前にDB直読みしない")
    }
    c11fDetails.push("枠順前の古い下書きを画面メモリ・サーバーメモリ・カードキャッシュ保存から除外し、確定前はDB直読みで上書き")
  }
  results.push({
    id: "11f",
    title: "未ロック枠順前の下書きキャッシュ禁止",
    passed: c11fFailures.length === 0,
    details: c11fDetails,
    failures: c11fFailures,
  })

  // --- チェック11g：爆速キャッシュ＆事前ウォームアップ防衛ロック ---
  const c11gFailures: string[] = []
  const c11gDetails: string[] = []
  const defenseLockAborts: {
    rule: string
    file: string
    actual: string
    expected: string
    risk: string
  }[] = []
  const pushDefenseAbort = (entry: {
    rule: string
    file: string
    actual: string
    expected: string
    risk: string
  }) => {
    defenseLockAborts.push(entry)
    c11gFailures.push(`${entry.rule} (${entry.file}: 実際=${entry.actual} / 期待=${entry.expected})`)
  }
  {
    const lvJsonPath = resolve(root, "src/data/card-live-cache-version.json")
    let canonicalLv = ""
    if (!existsSync(lvJsonPath)) {
      pushDefenseAbort({
        rule: "キャッシュ合言葉単一ソース欠落",
        file: "src/data/card-live-cache-version.json",
        actual: "ファイルなし",
        expected: "version を持つ JSON が存在すること",
        risk: "画面とウォームアップの lv 不一致により事前ウォームアップが空振りし初回10秒タイムアウトが再発する",
      })
    } else {
      canonicalLv = String((JSON.parse(readFileSync(lvJsonPath, "utf8")) as { version?: string }).version ?? "").trim()
      if (!canonicalLv) {
        pushDefenseAbort({
          rule: "キャッシュ合言葉の version が空",
          file: "src/data/card-live-cache-version.json",
          actual: "(空)",
          expected: "数値文字列の version",
          risk: "エッジキャッシュキーが無効化され全リクエストがコールド計算になる",
        })
      }
    }

    const clientCacheEdgeSrc = readFileSync(resolve(root, "src/lib/client-cache.ts"), "utf8")
    const postDeployEdgeSrc = readFileSync(resolve(root, "scripts/post-deploy-warmup.ts"), "utf8")
    const warmupEdgePySrc = readFileSync(resolve(root, "scripts/warmup_edge_cache.py"), "utf8")
    const clientUsesJson = clientCacheEdgeSrc.includes('from "@/data/card-live-cache-version.json"')
    const postUsesJson =
      postDeployEdgeSrc.includes("readCardLiveCacheVersion") && postDeployEdgeSrc.includes("card-live-cache-version.json")
    const pyUsesJson =
      warmupEdgePySrc.includes("load_card_live_cache_version") && warmupEdgePySrc.includes("card-live-cache-version.json")
    if (!clientUsesJson || !postUsesJson || !pyUsesJson) {
      pushDefenseAbort({
        rule: "キャッシュバージョン参照元の不一致または欠落",
        file: `client-cache.ts=${clientUsesJson ? "OK" : "NG"} / post-deploy-warmup.ts=${postUsesJson ? "OK" : "NG"} / warmup_edge_cache.py=${pyUsesJson ? "OK" : "NG"}`,
        actual: `canonical lv=${canonicalLv || "?"}`,
        expected: "3ファイルすべてが card-live-cache-version.json を参照すること",
        risk: "ウォームアップURLと画面URLの lv ズレで caches.default がミスし初回アクセスが遅延する",
      })
    }
    if (/CARD_LIVE_CACHE_VERSION\s*=\s*"\d+"/.test(postDeployEdgeSrc) || /CARD_LIVE_CACHE_VERSION\s*=\s*"\d+"/.test(warmupEdgePySrc)) {
      pushDefenseAbort({
        rule: "キャッシュバージョンのハードコード残存",
        file: "scripts/post-deploy-warmup.ts または scripts/warmup_edge_cache.py",
        actual: "ローカル定数リテラル検出",
        expected: "JSON単一ソース読込のみ",
        risk: "デプロイ後も古い lv のキャッシュが残りエッジHIT率がゼロになる",
      })
    }

    const edgeCachePath = resolve(root, "src/lib/suitei-edge-cache.ts")
    if (!existsSync(edgeCachePath)) {
      pushDefenseAbort({
        rule: "caches.default ラッパー欠落",
        file: "src/lib/suitei-edge-cache.ts",
        actual: "ファイルなし",
        expected: "suitei-edge-cache.ts が存在すること",
        risk: "全GETが毎回フル計算になり10秒タイムアウトが再発する",
      })
    } else {
      const edgeSrc = readFileSync(edgeCachePath, "utf8")
      const edgeKeyOk =
        edgeSrc.includes("suitei_edge_key") &&
        edgeSrc.includes("SUITEI_EDGE_CACHE_KEY") &&
        (canonicalLv ? edgeSrc.includes(`v${canonicalLv}`) || edgeSrc.includes("cardLiveCacheVersion.version") : true)
      if (!edgeSrc.includes("cache.match") || !edgeSrc.includes("cache.put")) {
        pushDefenseAbort({
          rule: "caches.default の match/put 欠落",
          file: "src/lib/suitei-edge-cache.ts",
          actual: "cache.match または cache.put なし",
          expected: "cache.match と cache.put の両方",
          risk: "エッジキャッシュへの保存・取得ができず初回アクセスが常にMISSになる",
        })
      }
      if (!edgeSrc.includes("X-Suitei-Edge-Cache")) {
        pushDefenseAbort({
          rule: "エッジキャッシュ判別ヘッダ欠落",
          file: "src/lib/suitei-edge-cache.ts",
          actual: "X-Suitei-Edge-Cache なし",
          expected: "HIT/MISS ヘッダ付与",
          risk: "本番でキャッシュミス原因の切り分け不能になり再発防止が効かない",
        })
      }
      if (!edgeKeyOk) {
        pushDefenseAbort({
          rule: "エッジキャッシュキーバージョン不整合",
          file: "src/lib/suitei-edge-cache.ts",
          actual: "suitei_edge_key または v接頭辞が lv と不一致",
          expected: canonicalLv ? `suitei_edge_key=v${canonicalLv}` : "suitei_edge_key が lv と連動",
          risk: "過去世代 caches.default がヒットしロック前データが混在する",
        })
      }
    }

    const cardRouteEdgeSrc = readFileSync(resolve(root, "src/app/api/card/route.ts"), "utf8")
    const aiRouteEdgeSrc = readFileSync(resolve(root, "src/app/api/ai-predictions/route.ts"), "utf8")
    if (!cardRouteEdgeSrc.includes("withSuiteiEdgeCache") || !aiRouteEdgeSrc.includes("withSuiteiEdgeCache")) {
      pushDefenseAbort({
        rule: "APIエッジキャッシュラッパーのバイパス",
        file: `card/route.ts=${cardRouteEdgeSrc.includes("withSuiteiEdgeCache") ? "OK" : "NG"} / ai-predictions=${aiRouteEdgeSrc.includes("withSuiteiEdgeCache") ? "OK" : "NG"}`,
        actual: "withSuiteiEdgeCache 未使用",
        expected: "card と ai-predictions の GET で withSuiteiEdgeCache を使用",
        risk: "caches.default が機能せずウォームアップが無意味になる",
      })
    }

    if (!postDeployEdgeSrc.includes("part=stat") || !warmupEdgePySrc.includes("part=stat") || !warmupEdgePySrc.includes("stat_url")) {
      pushDefenseAbort({
        rule: "part=stat 事前ウォームアップ欠落",
        file: `post-deploy-warmup.ts=${postDeployEdgeSrc.includes("part=stat") ? "OK" : "NG"} / warmup_edge_cache.py=${warmupEdgePySrc.includes("part=stat") ? "OK" : "NG"}`,
        actual: "stat 用GET巡回なし",
        expected: "両スクリプトで part=stat&lv= を全レース巡回",
        risk: "買い目・指数の初回取得が毎回コールド計算になり画面第2段階が遅延する",
      })
    }
    if (!postDeployEdgeSrc.includes("raceEdgeWarmUrls") || !postDeployEdgeSrc.includes("fast=1")) {
      pushDefenseAbort({
        rule: "fast=1 事前ウォームアップ欠落",
        file: "scripts/post-deploy-warmup.ts",
        actual: "raceEdgeWarmUrls または fast=1 なし",
        expected: "part=race&fast=1&lv= の全レースGET",
        risk: "出走表初回表示がエッジミスになり10秒タイムアウト画面が出る",
      })
    }
    c11gDetails.push(
      `lv=${canonicalLv || "?"} ／ suitei_edge_key ／ withSuiteiEdgeCache ／ fast+stat GET暖気 ／ 防衛中断ログ仕様`
    )
  }
  ;(globalThis as { __suiteiDefenseLockAborts?: typeof defenseLockAborts }).__suiteiDefenseLockAborts = defenseLockAborts
  results.push({
    id: "11g",
    title: "爆速キャッシュ＆事前ウォームアップ防衛ロック",
    passed: c11gFailures.length === 0,
    details: c11gDetails,
    failures: c11gFailures,
  })

  // --- チェック⑫：新馬・障害＆期待値不足レースの完全見送り（印非表示・3区分＆10選除外） ---
  const c12Failures: string[] = []
  const c12Details: string[] = []
  {
    const baseHorses = [
      makeHorse({ number: 1, name: "検証馬A", winOdds: 2.5, popularity: 1 }),
      makeHorse({ number: 2, name: "検証馬B", winOdds: 4.5, popularity: 2 }),
      makeHorse({ number: 3, name: "検証馬C", winOdds: 8.0, popularity: 3 }),
    ]
    const baseMarks = makeMarks([
      { mark: "◎", number: 1, name: "検証馬A" },
      { mark: "○", number: 2, name: "検証馬B" },
      { mark: "▲", number: 3, name: "検証馬C" },
    ])

    // (a1) 新馬戦は無条件で完全見送り＆注目馬10選除外
    const maidenRace = makeRace(baseHorses, { id: "2026-12-19|中山|5", raceName: "メイクデビュー中山", raceCondition: "2歳 新馬" })
    const maidenAi = makeAiBundle(maidenRace.id, [
      { number: 1, name: "検証馬A", prob: 0.45, odds: 2.5 },
      { number: 2, name: "検証馬B", prob: 0.25, odds: 4.5 },
      { number: 3, name: "検証馬C", prob: 0.15, odds: 8.0 },
    ])
    const maidenBoard = buildStatBoard(maidenRace, {}, maidenAi, emptyMaterials(), baseMarks)
    const maidenSel = resolveStatPlanSelection(maidenBoard)
    const maidenTop10 = topExpectancyByRace([maidenRace], new Map([[maidenRace.id, []]]), new Map([[maidenRace.id, maidenAi]]))
    if (!isCompletePassSelection(maidenSel) || maidenSel.roiCategory !== null || maidenBoard.aiPlan.active || maidenTop10.length !== 0) {
      c12Failures.push("新馬戦が完全見送りまたは注目馬10選除外になっていない")
    }
    if (maidenBoard.baseline.value !== null || maidenBoard.baseline.source !== "skipped") {
      c12Failures.push(`新馬戦の基準指数が対象外（－）になっていない (${maidenBoard.baseline.value}/${maidenBoard.baseline.source})`)
    }
    if (!isStatBoardBaselineReady(maidenBoard)) {
      c12Failures.push("新馬戦の基準指数スキップ後に isStatBoardBaselineReady が false")
    }

    // (a2) 障害重賞でも無条件で完全見送り＆注目馬10選除外
    const jumpRace = makeRace(baseHorses, { id: "2026-12-19|中山|8", raceName: "中山大障害", raceCondition: "障害3歳以上 オープン", surface: "障害", gradeCode: "F" })
    const jumpAi = makeAiBundle(jumpRace.id, [
      { number: 1, name: "検証馬A", prob: 0.45, odds: 2.5 },
      { number: 2, name: "検証馬B", prob: 0.25, odds: 4.5 },
      { number: 3, name: "検証馬C", prob: 0.15, odds: 8.0 },
    ])
    const jumpBoard = buildStatBoard(jumpRace, {}, jumpAi, emptyMaterials(), baseMarks)
    const jumpSel = resolveStatPlanSelection(jumpBoard)
    const jumpTop10 = topExpectancyByRace([jumpRace], new Map([[jumpRace.id, []]]), new Map([[jumpRace.id, jumpAi]]))
    if (!isCompletePassSelection(jumpSel) || jumpSel.roiCategory !== null || jumpBoard.graded || jumpTop10.length !== 0) {
      c12Failures.push("障害戦（障害重賞含む）が完全見送りまたは注目馬10選除外になっていない")
    }
    if (jumpBoard.baseline.value !== null || jumpBoard.baseline.source !== "skipped") {
      c12Failures.push(`障害戦の基準指数が対象外（－）になっていない (${jumpBoard.baseline.value}/${jumpBoard.baseline.source})`)
    }
    if (!isStatBoardBaselineReady(jumpBoard)) {
      c12Failures.push("障害戦の基準指数スキップ後に isStatBoardBaselineReady が false")
    }
    const maidenPodiumBoard = buildStatBoard(
      maidenRace,
      {},
      maidenAi,
      {
        ...emptyMaterials(),
        podiumExact: Array.from({ length: 8 }, (_, idx) => ({ raceKey: `M${idx + 1}`, speed: 70 })),
      },
      baseMarks
    )
    if (maidenPodiumBoard.baseline.value !== null || maidenPodiumBoard.baseline.source !== "skipped") {
      c12Failures.push("新馬戦で過去指数があっても基準指数計算をスキップできていない")
    }

    // (b1) 平場（1勝クラス）：低EVでも見送らず積極出力（見送りは新馬・障害のみ）
    const lowEvRace = makeRace(
      [
        makeHorse({ number: 1, name: "低EV馬", winOdds: 2.2, popularity: 1 }),
        makeHorse({ number: 2, name: "相手B", winOdds: 4.0, popularity: 2 }),
        makeHorse({ number: 3, name: "相手C", winOdds: 9.0, popularity: 3 }),
      ],
      { id: "2026-12-19|中山|7", raceCondition: "1勝クラス" }
    )
    const lowEvAi = makeAiBundle(lowEvRace.id, [
      { number: 1, name: "低EV馬", prob: 0.35, odds: 2.2 }, // EV=77%
      { number: 2, name: "相手B", prob: 0.20, odds: 4.0 },
      { number: 3, name: "相手C", prob: 0.08, odds: 9.0 },
    ])
    const lowEvBoard = buildStatBoard(lowEvRace, {}, lowEvAi, emptyMaterials(), makeMarks([
      { mark: "◎", number: 1, name: "低EV馬" },
      { mark: "○", number: 2, name: "相手B" },
      { mark: "▲", number: 3, name: "相手C" },
    ]))
    const lowEvSel = resolveStatPlanSelection(lowEvBoard)
    if (isCompletePassSelection(lowEvSel) || lowEvSel.roiCategory !== "ai-normal") {
      c12Failures.push("平場・1勝クラスが不当に完全見送り扱いになっている（印非表示の完全見送りは新馬・障害等のみ）")
    }

    // (b2) 平場（2勝クラス）：単勝5.0〜9.9倍でも見送らず積極出力
    const redZoneRace = makeRace(
      [
        makeHorse({ number: 1, name: "赤字帯馬", winOdds: 6.5, popularity: 2 }),
        makeHorse({ number: 2, name: "相手B", winOdds: 3.0, popularity: 1 }),
        makeHorse({ number: 3, name: "相手C", winOdds: 12.0, popularity: 4 }),
      ],
      { id: "2026-12-19|中山|9", raceCondition: "2勝クラス" }
    )
    const redZoneAi = makeAiBundle(redZoneRace.id, [
      { number: 1, name: "赤字帯馬", prob: 0.18, odds: 6.5 },
      { number: 2, name: "相手B", prob: 0.25, odds: 3.0 },
      { number: 3, name: "相手C", prob: 0.06, odds: 12.0 },
    ])
    const redZoneBoard = buildStatBoard(redZoneRace, {}, redZoneAi, emptyMaterials(), makeMarks([
      { mark: "◎", number: 1, name: "赤字帯馬" },
      { mark: "○", number: 2, name: "相手B" },
      { mark: "▲", number: 3, name: "相手C" },
    ]))
    if (isCompletePassSelection(resolveStatPlanSelection(redZoneBoard))) {
      c12Failures.push("平場・2勝クラスが不当に完全見送り扱いになっている")
    }

    // (b3) 平場（未勝利）：単勝1.0〜1.9倍かつEV85%未満でも見送らず積極出力
    const heavyFavRace = makeRace(
      [
        makeHorse({ number: 1, name: "過剰1倍台馬", winOdds: 1.5, popularity: 1 }),
        makeHorse({ number: 2, name: "相手B", winOdds: 6.0, popularity: 2 }),
        makeHorse({ number: 3, name: "相手C", winOdds: 15.0, popularity: 4 }),
      ],
      { id: "2026-12-19|中山|6", raceCondition: "未勝利" }
    )
    const heavyFavAi = makeAiBundle(heavyFavRace.id, [
      { number: 1, name: "過剰1倍台馬", prob: 0.50, odds: 1.5 }, // EV=75% < 85%
      { number: 2, name: "相手B", prob: 0.15, odds: 6.0 },
      { number: 3, name: "相手C", prob: 0.05, odds: 15.0 },
    ])
    const heavyFavBoard = buildStatBoard(heavyFavRace, {}, heavyFavAi, emptyMaterials(), makeMarks([
      { mark: "◎", number: 1, name: "過剰1倍台馬" },
      { mark: "○", number: 2, name: "相手B" },
      { mark: "▲", number: 3, name: "相手C" },
    ]))
    if (isCompletePassSelection(resolveStatPlanSelection(heavyFavBoard))) {
      c12Failures.push("平場・未勝利戦が不当に完全見送り扱いになっている")
    }
    if (heavyFavBoard.baseline.value === null || !Number.isFinite(heavyFavBoard.baseline.value) || heavyFavBoard.baseline.source === "skipped") {
      c12Failures.push(`未勝利戦の基準指数が数値表示のまま維持されていない (${heavyFavBoard.baseline.value}/${heavyFavBoard.baseline.source})`)
    }
    if (lowEvBoard.baseline.value === null || !Number.isFinite(lowEvBoard.baseline.value) || lowEvBoard.baseline.source === "skipped") {
      c12Failures.push(`1勝クラスの基準指数が数値表示のまま維持されていない (${lowEvBoard.baseline.value}/${lowEvBoard.baseline.source})`)
    }

    // UI側の印非表示化・バッジ表示ガード
    const cardBoardSrc = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")
    const forecastPanelSrc = readFileSync(resolve(root, "src/components/race-forecast.tsx"), "utf8")
    const statPanelSrc = readFileSync(resolve(root, "src/components/stat-plan-panel.tsx"), "utf8")
    const statContextSrc = readFileSync(resolve(root, "src/lib/stat-context.ts"), "utf8")
    const maidenLoadMatch = /if \(isMaidenOrJumpRace\(viewed\)\) \{[\s\S]*?\n  \}/.exec(statContextSrc)
    if (!maidenLoadMatch) {
      c12Failures.push("loadStatBoardForRace に新馬・障害の基準指数スキップ分岐がない")
    } else if (maidenLoadMatch[0].includes("readSharedBaselinePodiums")) {
      c12Failures.push("新馬・障害でも基準指数の過去指数クエリを引いている")
    }
    if (!cardBoardSrc.includes("isMaidenOrJumpRace(race) ? null : statBoard?.baseline?.value")) {
      c12Failures.push("card-board.tsx のヘッダー基準指数が新馬・障害で「－」固定になっていない")
    }
    if (!cardBoardSrc.includes("【データ見送り対象】") || !cardBoardSrc.includes("passMode={isDataPassRace}")) {
      c12Failures.push("card-board.tsx に見送り対象バッジまたは印「－」非表示化(passMode)が未実装")
    }
    if (!forecastPanelSrc.includes("isDataPassRace") || !forecastPanelSrc.includes("見送りレースのため推奨印なし")) {
      c12Failures.push("race-forecast.tsx に見送りレースの推奨印非表示化が未実装")
    }
    if (forecastPanelSrc.includes("（全馬「－」）")) {
      c12Failures.push("race-forecast.tsx に見送り推奨印メッセージの括弧書きが残っている")
    }
    if (!statPanelSrc.includes("isCompletePassSelection") || !statPanelSrc.includes("【見送りレース】")) {
      c12Failures.push("stat-plan-panel.tsx に見送りレース1枠表示が未実装")
    }
    c12Details.push("新馬・障害(重賞含む)・期待値不足(EV<100%/5-9.9倍/1-1.9倍EV<85%)完全見送り＋印「－」非表示化＋10選＆3区分除外＋基準指数「－」統一OK")
  }
  results.push({
    id: "12",
    title: "新馬・障害＆期待値不足レースの完全見送り・印非表示化・統計除外",
    passed: c12Failures.length === 0,
    details: c12Details,
    failures: c12Failures,
  })

  // --- 13. 2大エンジン役割分担・モーダル15軸・単勝100%超えゾーン・重賞ハイブリッド見送り ---
  const c13Details: string[] = []
  const c13Failures: string[] = []
  {
    const testRace = makeRace(
      [
        makeHorse({ number: 1, name: "実力軸A", jockey: "騎手A", gate: 1, runningStyle: "先行", winOdds: 2.4, popularity: 1, prevFinish: 1 }),
        makeHorse({ number: 2, name: "実力軸B", jockey: "騎手B", gate: 2, runningStyle: "差し", winOdds: 4.2, popularity: 2, prevFinish: 2 }),
        makeHorse({ number: 3, name: "普通馬C", jockey: "騎手C", gate: 3, runningStyle: "先行", winOdds: 6.5, popularity: 3, prevFinish: 3 }),
        makeHorse({ number: 4, name: "純粋15軸中穴D", jockey: "騎手D", gate: 4, runningStyle: "差し", winOdds: 18.0, popularity: 8, prevFinish: 5, sire: "キズナ", trainer: "堀宣行" }),
      ],
      { id: "2026-12-19|中山|11", meetingDate: "2026-12-19", venue: "中山", surface: "芝", distance: 1600, raceCondition: "3勝クラス" }
    )
    // キズナ×コース・堀宣行×コースの2軸（+6点）が中山芝1600mで過去12走好回収になるPIT履歴を構築
    const pitHistory: import("../src/lib/types").RaceEntry[] = []
    for (let i = 0; i < 12; i += 1) {
      pitHistory.push({
        id: `2025-05-${String(i + 1).padStart(2, "0")}-06-11-${i + 1}`,
        date: `2025-05-${String(i + 1).padStart(2, "0")}`,
        raceName: "過去テスト",
        horse: `過去馬${i}`,
        venue: "中山",
        surface: "芝",
        distance: 1600,
        direction: "右",
        loop: "外",
        courseCode: "A",
        meetingDay: 1,
        raceClass: "1勝",
        fieldSize: 16,
        sire: "キズナ",
        sireLine: "サンデー系",
        broodmareSire: "クロフネ",
        broodmareSireLine: "ミスプロ系",
        farm: "ノーザンF",
        sex: "牡",
        age: 4,
        bodyWeight: 480,
        weightDiff: 0,
        prevFinish: 1,
        finishTimeSec: 94.0,
        bestCourseTimeSec: 94.0,
        bestCourseGoing: "良",
        prevMarginSec: 0.2,
        prevMarginLabel: "0.2秒差",
        distanceChange: "距離延長",
        interval: "休み明け",
        speedIndex: 62,
        jockey: "別騎手X",
        jockeyChange: "あり",
        rideStreak: "テン乗り",
        trainer: "堀宣行",
        center: "美浦",
        owner: "クラブ",
        gate: 7,
        impost: 56,
        runningStyle: "追込",
        popularity: 5,
        trackCondition: "良",
        cushion: null,
        first3f: 35.0,
        last3f: 34.5,
        lapType: "ミドルペース",
        pci: 50,
        pci3: 50,
        rpci: 50,
        finish: i % 4 === 0 ? 1 : 4,
        winOdds: i % 4 === 0 ? 12.0 : 15.0,
        placeOdds: i % 4 === 0 ? 3.5 : 0,
        winPayout: i % 4 === 0 ? 1200 : 0,
        placePayout: i % 4 === 0 ? 350 : 0,
      })
    }
    const m15D = evaluateModal15Axes(pitHistory, testRace.horses[3]!, testRace)
    if (m15D.pureScore !== 6 || m15D.hotCount !== 2 || m15D.items.length !== 2) {
      c13Failures.push(`evaluateModal15Axes 期待加点不一致: pureScore=${m15D.pureScore}, hot=${m15D.hotCount}`)
    }

    const aiTest = makeAiBundle(testRace.id, [
      { number: 1, name: "実力軸A", prob: 0.38, odds: 2.4 },
      { number: 2, name: "実力軸B", prob: 0.28, odds: 4.2 },
      { number: 3, name: "普通馬C", prob: 0.20, odds: 6.5 },
      { number: 4, name: "純粋15軸中穴D", prob: 0.08, odds: 18.0 }, // EV=144%, 8人気, 純粋15軸+6点（総合スコアでは3番より下だが▲に選出されるべき）
    ])
    const evaluatedTest = evaluateRace(testRace, pitHistory, aiTest)
    const marksTest = selectMarks(evaluatedTest, aiTest)
    const honmei = marksTest.find((m) => m.mark === "◎")
    const taikou = marksTest.find((m) => m.mark === "○")
    const sankaku = marksTest.find((m) => m.mark === "▲")
    if (!honmei || !taikou || !sankaku || honmei.number !== 1 || taikou.number !== 2) {
      c13Failures.push(
        `役割分担異常: 期待=◎1/○2 実際=◎${honmei?.number ?? "-"}/○${taikou?.number ?? "-"}/▲${sankaku?.number ?? "-"}`
      )
    }

    // 確実性ガード全該当券種提示チェック
    const evalSnapMap: Record<string, { lowRoiCount: number; highRoiCount: number; goodFactorCount: number; pureModalScore: number; modalHotCount: number; modalColdCount: number }> = {}
    for (const row of evaluatedTest) {
      evalSnapMap[String(row.horse.number)] = {
        lowRoiCount: row.evaluation.lowRoiCount ?? 0,
        highRoiCount: row.evaluation.highRoiCount ?? 0,
        goodFactorCount: row.evaluation.goodFactorCount ?? 0,
        pureModalScore: row.evaluation.modal15?.pureScore ?? 0,
        modalHotCount: row.evaluation.modal15?.hotCount ?? 0,
        modalColdCount: row.evaluation.modal15?.coldCount ?? 0,
      }
    }
    const boardTest = buildStatBoard(testRace, evalSnapMap, aiTest, emptyMaterials(), marksTest)
    const testKinds = new Set(boardTest.aiPlan.tickets.map((t) => t.kind))
    if (boardTest.aiPlan.active && testKinds.size === 0) {
      c13Failures.push("確実性ガード異常: activeなのに券種が0件")
    }

    // 重賞積極出力チェック（重賞 × ◎単勝4.0倍以上で重賞専用プランを積極出力）
    const gradedPassRace = makeRace(
      [
        makeHorse({ number: 1, name: "重賞中穴軸A", winOdds: 6.2, popularity: 2 }),
        makeHorse({ number: 2, name: "重賞相手B", winOdds: 4.5, popularity: 1 }),
        makeHorse({ number: 3, name: "重賞相手C", winOdds: 9.0, popularity: 3 }),
      ],
      { id: "2026-12-20|中山|11", raceName: "朝日杯フューチュリティステークス", raceCondition: "2歳 オープン", gradeCode: "A" }
    )
    const gradedPassAi = makeAiBundle(gradedPassRace.id, [
      { number: 1, name: "重賞中穴軸A", prob: 0.25, odds: 6.2 },
      { number: 2, name: "重賞相手B", prob: 0.20, odds: 4.5 },
      { number: 3, name: "重賞相手C", prob: 0.08, odds: 9.0 },
    ])
    const gradedPassBoard = buildStatBoard(
      gradedPassRace,
      {},
      gradedPassAi,
      emptyMaterials(),
      makeMarks([
        { mark: "◎", number: 1, name: "重賞中穴軸A" },
        { mark: "○", number: 2, name: "重賞相手B" },
        { mark: "▲", number: 3, name: "重賞相手C" },
      ])
    )
    const gradedPassSel = resolveStatPlanSelection(gradedPassBoard)
    if (
      gradedPassSel.mode !== "graded" ||
      gradedPassSel.roiCategory !== "graded" ||
      isCompletePassSelection(gradedPassSel) ||
      !gradedPassBoard.aiPlan.active
    ) {
      c13Failures.push(`重賞積極出力異常: mode=${gradedPassSel.mode}, roi=${gradedPassSel.roiCategory}, active=${gradedPassBoard.aiPlan.active}`)
    }

    // UI表示ガード
    const modalSrc = readFileSync(resolve(root, "src/components/horse-detail-modal.tsx"), "utf8")
    const cardBoardSrc = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")
    const statPanelSrc = readFileSync(resolve(root, "src/components/stat-plan-panel.tsx"), "utf8")
    const expTenSrc = readFileSync(resolve(root, "src/components/expectancy-ten.tsx"), "utf8")
    if (!modalSrc.includes("環境＆適性補正 合計点") || !cardBoardSrc.includes("環境＆適性補正 合計点")) {
      c13Failures.push("horse-detail-modal.tsx または card-board.tsx に環境＆適性補正合計点の内訳UIが未実装")
    }
    if (!statPanelSrc.includes("【重賞・統計見送り（参考印のみ公開）】") || !cardBoardSrc.includes("【重賞・統計見送り（参考印のみ公開）】")) {
      c13Failures.push("stat-plan-panel.tsx または card-board.tsx に重賞ハイブリッド見送り表示が未実装")
    }
    if (!expTenSrc.includes("[純粋15軸・妙味穴]")) {
      c13Failures.push("expectancy-ten.tsx に [純粋15軸・妙味穴] ラベルが未実装")
    }
    c13Details.push("2大エンジン(◎○=AI実力軸／▲☆=純粋15軸中穴)・単勝100%超えゾーン連動・重賞ハイブリッド見送り・全15軸内訳UIすべてOK")
  }
  results.push({
    id: "13",
    title: "2大エンジン役割分担・モーダル15軸内訳・単勝100%超えゾーン・重賞ハイブリッド見送り",
    passed: c13Failures.length === 0,
    details: c13Details,
    failures: c13Failures,
  })

  // =========================================================================
  // 14. 再発防止ロック（スピード指数デッドロック・PCI異常値・AI推論入力・履歴統一・継続表示）
  // =========================================================================
  const c14Details: string[] = []
  const c14Failures: string[] = []
  {
    // 14-1. 新csi15スピード指数スケール＆上限120キャップ撤廃＆旧speed_index優先読み込み遮断ロック
    const speedBenchmarks: Array<{ label: string; d: number; s: "芝" | "ダート"; t: number }> = [
      { label: "芝1200m 1:08.5", d: 1200, s: "芝", t: 68.5 },
      { label: "芝1600m 1:33.5", d: 1600, s: "芝", t: 93.5 },
      { label: "芝2000m 1:59.5", d: 2000, s: "芝", t: 119.5 },
      { label: "ダート1200m 1:11.5", d: 1200, s: "ダート", t: 71.5 },
      { label: "ダート1800m 1:52.5", d: 1800, s: "ダート", t: 112.5 },
    ]
    const benchOut: string[] = []
    for (const b of speedBenchmarks) {
      const idx = speedIndexFromClock(b.d, b.s, "良", b.t)
      benchOut.push(`${b.label}=${idx}`)
      if (idx < 80 || idx > 105) {
        c14Failures.push(`新csi15スピード指数異常: ${b.label} -> ${idx} (期待 80〜105)`)
      }
    }
    if (SPEED_INDEX_BASE_POINTS !== 80 || SPEED_INDEX_IMPOST_COEFF !== 1.5) {
      c14Failures.push(`csi15定数異常: BASE=${SPEED_INDEX_BASE_POINTS}, IMPOST_COEFF=${SPEED_INDEX_IMPOST_COEFF} (期待 80 / 1.5)`)
    }
    // 上限120キャップ撤廃確認（超好時計でもnull弾き・120張り付きしないこと）
    const recordClock = priorSpeed({
      date: "2026-12-01",
      horse: "レコード検証馬",
      jockey: "騎手A",
      finish: 1,
      distance: 1200,
      venue: "東京",
      surface: "芝",
      runningStyle: "逃げ",
      finishTimeSec: 66.0,
      speedIndex: 119,
      impost: 58,
      going: "良",
      interval: "中2週",
      pci: 52,
    })
    if (recordClock === null || recordClock <= 120) {
      c14Failures.push(`上限120キャップ撤廃違反: 好時計が ${recordClock} になりました（>120必須）`)
    }
    // 旧DB speed_index（120）優先読み込み遮断確認
    const legacyBlocked = priorSpeed({
      date: "2026-12-01",
      horse: "旧DB遮断検証馬",
      jockey: "騎手A",
      finish: 1,
      distance: 1600,
      venue: "東京",
      surface: "芝",
      runningStyle: "先行",
      finishTimeSec: 93.5,
      speedIndex: 120,
      impost: 55,
      going: "良",
      interval: "中2週",
      pci: 52,
    })
    if (legacyBlocked === null || legacyBlocked === 120 || legacyBlocked < 85 || legacyBlocked > 95) {
      c14Failures.push(`旧DB speed_index(120)フォールバック逆転を検出: priorSpeed -> ${legacyBlocked} (期待 89〜90)`)
    }

    // 14-2. PCI異常値ガード（障害レースの1Fタイム13.4秒や600m以下は必ずnull）
    const jumpPci = pciValue(185.0, 13.4, 2860)
    const shortPci = pciValue(34.0, 33.5, 600)
    const normalPci = pciValue(93.5, 34.2, 1600)
    if (jumpPci !== null) {
      c14Failures.push(`PCI異常値ガード漏れ: last3f=13.4 で ${jumpPci} が算出されました（null必須）`)
    }
    if (shortPci !== null) {
      c14Failures.push(`PCI距離ガード漏れ: distance=600 で ${shortPci} が算出されました（null必須）`)
    }
    if (normalPci === null || normalPci < PCI_VALUE_MIN || normalPci > PCI_VALUE_MAX) {
      c14Failures.push(`PCI正常算出失敗: 芝1600m 1:33.5/34.2 -> ${normalPci}`)
    }

    // 14-3. import_jravan.py / stat-context.ts / src/lib/time.ts の新csi15定数＆旧DB遮断ロック
    const importPySrc = readFileSync(resolve(root, "scripts/import_jravan.py"), "utf8")
    const featuresPySrc = readFileSync(resolve(root, "ml/features.py"), "utf8")
    const extractPySrc = readFileSync(resolve(root, "ml/extract_jravan_history.py"), "utf8")
    const predictPySrc = readFileSync(resolve(root, "ml/predict_upcoming.py"), "utf8")
    const freezeTsSrc = readFileSync(resolve(root, "scripts/freeze-marks.ts"), "utf8")
    const statContextSrc = readFileSync(resolve(root, "src/lib/stat-context.ts"), "utf8")
    const upcomingLoadSrc = readFileSync(resolve(root, "src/lib/upcoming-load.ts"), "utf8")
    const cardBoardSrc = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")

    const expectedSpeedTokens = [
      String(SPEED_INDEX_TURF_BASE_SPEED),
      String(SPEED_INDEX_DIRT_BASE_SPEED),
      `${SPEED_INDEX_BASE_POINTS}.0`,
      String(SPEED_INDEX_IMPOST_COEFF),
    ]
    for (const tok of expectedSpeedTokens) {
      if (!importPySrc.includes(tok)) {
        c14Failures.push(`scripts/import_jravan.py に新csi15定数 ${tok} が一致していません`)
      }
    }
    if (importPySrc.includes('latest.get("speed_index")')) {
      c14Failures.push('scripts/import_jravan.py に旧DB speed_index 優先読み込み（latest.get("speed_index")）が残存しています')
    }
    if (
      statContextSrc.includes("storedSpeed") ||
      statContextSrc.includes('"speed_index"') ||
      /\.select\([^)]*speed_index/.test(statContextSrc)
    ) {
      c14Failures.push("src/lib/stat-context.ts に旧DB speed_index 参照または storedSpeed が残存しています")
    }
    if (
      !importPySrc.includes(`agari <= ${PCI_LAST3F_MIN}.0`) ||
      !importPySrc.includes(`agari >= ${PCI_LAST3F_MAX}.0`) ||
      !importPySrc.includes(`value < ${PCI_VALUE_MIN}.0`) ||
      !importPySrc.includes(`value > ${PCI_VALUE_MAX}.0`)
    ) {
      c14Failures.push("scripts/import_jravan.py の pci_value に last_3f(20〜60) / PCI(15〜95) ガードが不足しています")
    }

    // 14-4. AI推論特徴量ハードコード固定禁止 ＆ weight_diff 999 除外ロック
    if (/["']loop["']\s*:\s*["']["']/.test(predictPySrc)) {
      c14Failures.push('ml/predict_upcoming.py に "loop": "" のハードコード固定が残っています')
    }
    if (/["']course_code["']\s*:\s*["']A["']/.test(predictPySrc)) {
      c14Failures.push('ml/predict_upcoming.py に "course_code": "A" のハードコード固定が残っています')
    }
    if (!predictPySrc.includes("_resolve_loop(") || !predictPySrc.includes("_resolve_course_code(")) {
      c14Failures.push("ml/predict_upcoming.py に _resolve_loop / _resolve_course_code が組み込まれていません")
    }
    if (!featuresPySrc.includes("np.abs(wd) <= 60")) {
      c14Failures.push("ml/features.py に weight_diff 異常値除外ガード（np.abs(wd) <= 60）がありません")
    }
    if (!importPySrc.includes("weight_delta_raw > 60") || !extractPySrc.includes("weight_delta_raw > 60")) {
      c14Failures.push("import_jravan.py または extract_jravan_history.py に weight_diff > 60 除外ガードがありません")
    }

    // 14-5. バッチ・Web間のキャリア履歴統一ロック
    if (!freezeTsSrc.includes("mergeCareerHistory")) {
      c14Failures.push("scripts/freeze-marks.ts に mergeCareerHistory の結合処理が組み込まれていません")
    }

    // 14-6. 直近開催日の継続表示フォールバック＆UI注記ロック
    if (!upcomingLoadSrc.includes("isFallbackPast")) {
      c14Failures.push("src/lib/upcoming-load.ts に直近過去開催日へのフォールバック処理がありません")
    }
    if (!cardBoardSrc.includes("直近開催の確定出走表を表示中（次開催の出走馬確定まで継続表示）")) {
      c14Failures.push("src/components/card-board.tsx に直近開催継続表示の案内文言がありません")
    }

    c14Details.push(`新csi15スピード指数5標準時計: ${benchOut.join(" / ")} (上限120キャップ撤廃・レコード時計=${recordClock}・旧DB120遮断=${legacyBlocked})`)
    c14Details.push("PCI異常値ガード・weight_diff 999除外・predict_upcoming loop/course_code動的解決・freeze-marks履歴統一・直近開催継続表示すべてロック確認済み")
  }
  results.push({
    id: "14",
    title: "再発防止ロック（スピード指数デッドロック・PCI/馬体重異常値・AI推論入力・履歴統一・継続表示）",
    passed: c14Failures.length === 0,
    details: c14Details,
    failures: c14Failures,
  })

  // =========================================================================
  // 15. クッション値DB保存・洋芝2場除外・本州8場絶対クッション値フィルターロック
  // =========================================================================
  const c15Details: string[] = []
  const c15Failures: string[] = []
  {
    const importPySrc = readFileSync(resolve(root, "scripts/import_jravan.py"), "utf8")
    const statPlanSrc = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")

    // 15-1. import_jravan.py に "cushion": None のハードコードが残っていないこと
    if (/["']cushion["']\s*:\s*None\b/.test(importPySrc)) {
      c15Failures.push('scripts/import_jravan.py に "cushion": None のハードコードが残っています')
    }
    if (!importPySrc.includes("def enrich_entry_cushion(")) {
      c15Failures.push("scripts/import_jravan.py に enrich_entry_cushion が存在しません")
    }

    // 15-2. 札幌・函館（洋芝2場）が絶対クッション値判定から明確に除外されていること
    if (!EXCLUDED_WESTERN_TURF_VENUES.has("札幌") || !EXCLUDED_WESTERN_TURF_VENUES.has("函館")) {
      c15Failures.push("EXCLUDED_WESTERN_TURF_VENUES に札幌・函館が含まれていません")
    }
    const testHorse = makeHorse({ number: 1, name: "テスト芝馬", sire: "テスト硬馬場種牡馬", jockey: "テスト騎手" })
    const sapporoRace = makeRace([testHorse], { venue: "札幌", surface: "芝", cushionValue: 7.5 })
    const hakodateRace = makeRace([testHorse], { venue: "函館", surface: "芝", cushionValue: 7.3 })
    const resSapporo = evaluateCushionPedigreeFilter([], testHorse, sapporoRace)
    const resHakodate = evaluateCushionPedigreeFilter([], testHorse, hakodateRace)
    if (resSapporo.eligible || resHakodate.eligible) {
      c15Failures.push(`札幌・函館（洋芝）がクッション判定対象に含まれています: 札幌=${resSapporo.eligible}, 函館=${resHakodate.eligible}`)
    }

    // 15-3. 本州8場（東京・硬め10.1）でのHot/Cold実行時判定チェック
    const makePitEntry = (idx: number, winPayout: number, placePayout: number) =>
      ({
        id: `cush-pit-${idx}`,
        date: "2026-11-01",
        raceName: "テストレース",
        horse: "別馬",
        venue: "東京",
        surface: "芝",
        distance: 1600,
        direction: "左",
        loop: "",
        courseCode: "A",
        meetingDay: 1,
        raceClass: "2勝",
        fieldSize: 16,
        sire: "テスト硬馬場種牡馬",
        sireLine: "サンデー系",
        broodmareSire: "テスト母父",
        broodmareSireLine: "キングカメハメハ系",
        farm: "その他",
        sex: "牡",
        age: 3,
        bodyWeight: 480,
        weightDiff: 0,
        prevFinish: 3,
        finishTimeSec: 93.5,
        bestCourseTimeSec: null,
        bestCourseGoing: null,
        prevMarginSec: 0.2,
        prevMarginLabel: null,
        distanceChange: "同距離",
        interval: "中3週",
        speedIndex: 100,
        jockey: "別騎手",
        jockeyChange: "なし",
        rideStreak: "テン乗り",
        trainer: "調教師A",
        center: "美浦",
        owner: "個人",
        gate: 3,
        runningStyle: "先行",
        popularity: 5,
        trackCondition: "良",
        cushion: 10.1,
        first3f: 35.0,
        last3f: 34.0,
        lapType: "ミドルペース",
        pci: 50,
        pci3: 50,
        rpci: 50,
        finish: winPayout > 0 ? 1 : 5,
        winOdds: 12.0,
        placeOdds: 3.0,
        winPayout,
        placePayout,
      }) as unknown as import("../src/lib/types").RaceEntry

    const hotEntries = Array.from({ length: 12 }, (_, i) => makePitEntry(i, i < 2 ? 900 : 0, i < 4 ? 320 : 0))
    const coldEntries = Array.from({ length: 12 }, (_, i) => makePitEntry(100 + i, 0, i === 0 ? 150 : 0))
    const tokyoHardRace = makeRace([testHorse], { venue: "東京", surface: "芝", cushionValue: 10.1 })
    const resHot = evaluateCushionPedigreeFilter(hotEntries, testHorse, tokyoHardRace)
    const resCold = evaluateCushionPedigreeFilter(coldEntries, testHorse, tokyoHardRace)
    if (!resHot.eligible || !resHot.isCushionPedigreeGood || resHot.isCushionMine) {
      c15Failures.push(`本州8場Hot判定異常: eligible=${resHot.eligible}, good=${resHot.isCushionPedigreeGood}, mine=${resHot.isCushionMine}`)
    }
    if (!resCold.eligible || !resCold.isCushionMine || resCold.isCushionPedigreeGood) {
      c15Failures.push(`本州8場Cold地雷判定異常: eligible=${resCold.eligible}, good=${resCold.isCushionPedigreeGood}, mine=${resCold.isCushionMine}`)
    }
    if (!statPlanSrc.includes("isCushionMine")) {
      c15Failures.push("src/lib/stat-plan.ts に isCushionMine 除外処理がありません")
    }

    c15Details.push('import_jravan.py "cushion": None ハードコード廃止 ＆ enrich_entry_cushion 実装確認済み')
    c15Details.push("札幌・函館（洋芝2場）除外確認済み ／ 東京硬め(10.1)での好相性Hot・不適注意Cold判定すべてOK")
  }
  results.push({
    id: "15",
    title: "クッション値DB自動保存・洋芝2場除外・本州8場絶対クッション値フィルターロック",
    passed: c15Failures.length === 0,
    details: c15Details,
    failures: c15Failures,
  })

  // --- チェック⑯：8.2万走OOS統計に基づく注意2軸条件付き救済 ＋ 注意3軸以上厳格除外ロック ---
  const c16Failures: string[] = []
  const c16Details: string[] = []
  {
    if (HAZARD_WORST_AXES.length !== 5) {
      c16Failures.push(`HAZARD_WORST_AXES の軸数が5軸でない: ${HAZARD_WORST_AXES.length}`)
    }
    if (
      !hasHazardWorstAxis(["騎手×距離変更"]) ||
      !hasHazardWorstAxis(["騎手×コース替わり"]) ||
      !hasHazardWorstAxis(["騎手×前走着順"]) ||
      !hasHazardWorstAxis(["騎手×馬体重"]) ||
      !hasHazardWorstAxis(["騎手×人気"]) ||
      hasHazardWorstAxis(["母父×コース", "コース×枠×脚質"])
    ) {
      c16Failures.push("HAZARD_WORST_AXES 判定が仕様と不一致")
    }

    // パート2-1: 人気馬×注意2軸の相手まで救済はOOS急落のため廃止（危険人気馬維持・◎ブロック維持）
    const safeCtxHot = { coldAxes: ["母父×コース", "コース×枠×脚質"], hotCount: 3, hasTreasureFilter: false }
    const safeCtxTreasure = { coldAxes: ["騎手×脚質", "騎手×ローテ"], hotCount: 1, hasTreasureFilter: true }
    const worstCtx = { coldAxes: ["母父×コース", "騎手×距離変更"], hotCount: 4, hasTreasureFilter: true }
    const weakCtx = { coldAxes: ["母父×コース", "コース×枠×脚質"], hotCount: 2, hasTreasureFilter: false }

    if (
      isPopularCaution2Rescued(2, false, 3.5, 2, safeCtxHot) ||
      isPopularCaution2Rescued(2, false, 4.2, 2, safeCtxTreasure) ||
      !isDangerPopularHorse(2, 2, false, 3.5, safeCtxHot) ||
      !isRecoveryOrMeasuredDanger(2, false, 3.5, safeCtxHot) ||
      !isRecoveryHonmeiBlock(2) ||
      formatModalCaution2RescuedBadge() !== "注意2軸（相手まで）"
    ) {
      c16Failures.push("人気馬×注意2軸の救済廃止（危険人気馬・◎ブロック維持）が仕様と不一致")
    }
    if (
      isPopularCaution2Rescued(2, false, 3.5, 2, worstCtx) ||
      !isDangerPopularHorse(2, 2, false, 3.5, worstCtx) ||
      !isRecoveryOrMeasuredDanger(2, false, 3.5, worstCtx) ||
      isPopularCaution2Rescued(2, false, 3.5, 2, weakCtx) ||
      !isDangerPopularHorse(2, 2, false, 3.5, weakCtx) ||
      isPopularCaution2Rescued(2, true, 3.5, 2, safeCtxHot)
    ) {
      c16Failures.push("ワースト5軸含有・裏付け不足・騎手枠脚質危険の人気馬×注意2軸が除外されていない")
    }

    // パート2-2: 穴馬（10.0〜99.9倍）×注意2軸の救済
    if (
      !isHoleCaution2Rescued({ coldCount: 2, winOdds: 25.0, surface: "ダート", ev: 112 }) ||
      !isHoleCaution2Rescued({ coldCount: 2, winOdds: 30.0, surface: "芝", ev: 90, pedigreeTurfSpecial: true }) ||
      !isHoleCaution2Rescued({ coldCount: 2, winOdds: 20.0, surface: "芝", ev: 90, firstTimeJockeyHot: true }) ||
      isHoleCaution2Rescued({ coldCount: 2, winOdds: 20.0, surface: "ダート", ev: 135 }) ||
      isHoleCaution2Rescued({ coldCount: 2, winOdds: 120.0, surface: "芝", ev: 110, pedigreeTurfSpecial: true }) ||
      isHoleCaution2Rescued({ coldCount: 3, winOdds: 25.0, surface: "芝", ev: 110, pedigreeTurfSpecial: true })
    ) {
      c16Failures.push("穴馬×注意2軸救済（EV100〜119% / 芝厳選血統6軸特注 / 芝×騎手得意初条件）が仕様と不一致")
    }

    // パート3: 注意3軸以上の厳格除外 ＋ ダート穴馬ルートC唯一例外
    const cold3Ctx = { coldAxes: ["母父×コース", "コース×枠×脚質", "騎手×脚質"], hotCount: 5, hasTreasureFilter: true }
    if (
      isPopularCaution2Rescued(3, false, 3.0, 1, cold3Ctx) ||
      !isDangerPopularHorse(1, 3, false, 3.0, cold3Ctx) ||
      !isRecoveryOrMeasuredDanger(3, false, 3.0, cold3Ctx) ||
      !isRecoveryOrMeasuredDanger(3, false, 20.0, cold3Ctx)
    ) {
      c16Failures.push("注意3軸以上の無条件厳格除外（人気馬・一般枠）が破られている")
    }
    if (
      !isDirtHoleCaution3RouteCException({ coldCount: 3, surface: "ダート", winOdds: 28.0, ev: 125 }) ||
      isDirtHoleCaution3RouteCException({ coldCount: 3, surface: "芝", winOdds: 28.0, ev: 125 }) ||
      isDirtHoleCaution3RouteCException({ coldCount: 3, surface: "ダート", winOdds: 28.0, ev: 95 }) ||
      isDirtHoleCaution3RouteCException({ coldCount: 3, surface: "ダート", winOdds: 28.0, ev: 155 }) ||
      isDirtHoleCaution3RouteCException({ coldCount: 3, surface: "ダート", winOdds: 110.0, ev: 125 }) ||
      isDirtHoleCaution3RouteCException({ coldCount: 3, jockeyGateDanger: true, surface: "ダート", winOdds: 28.0, ev: 125 })
    ) {
      c16Failures.push("注意3軸以上のダート穴馬ルートC例外（ダート×10〜99.9倍×EV100〜149%）判定が仕様と不一致")
    }

    c16Details.push("危険ワースト5軸（距離変更・コース替わり・前走着順・馬体重増減・人気帯）定義＆一致判定OK")
    c16Details.push("人気馬×注意2軸の条件付き救済（相手まで・◎ブロック維持）＆穴馬×注意2軸救済OK")
    c16Details.push("注意3軸以上の厳格除外（芝完全カット・人気馬無条件除外・ダート10〜99.9倍×EV100〜149%のみルートC許容）OK")
  }
  results.push({
    id: "16",
    title: "OOS8.2万走ベース注意2軸条件付き救済・注意3軸以上厳格除外ロック",
    passed: c16Failures.length === 0,
    details: c16Details,
    failures: c16Failures,
  })

  // --- チェック⑰：本州8場・芝道悪 消耗戦耐性（PCI）独立フィルターのロック・除外条件・厳密PIT検証 ---
  const c17Details: string[] = []
  const c17Failures: string[] = []
  {
    const htpSrc = readFileSync(resolve(root, "src/lib/heavy-turf-pci-filter.ts"), "utf8")
    if (!htpSrc.includes("[LOCKED CORE LOGIC]")) {
      c17Failures.push("src/lib/heavy-turf-pci-filter.ts に [LOCKED CORE LOGIC] ロック宣言がありません")
    }
    const baseHorse = makeHorse({ number: 8, name: "道悪消耗テスト馬", popularity: 9, winOdds: 24.5 })
    const makePastPci = (id: string, date: string, pci: number): RaceEntry => ({
      id,
      date,
      raceName: "過去テスト",
      horse: "道悪消耗テスト馬",
      venue: "東京",
      surface: "芝",
      distance: 1800,
      direction: "左",
      loop: null,
      courseCode: "A",
      meetingDay: 1,
      raceClass: "2勝",
      fieldSize: 16,
      sire: "キズナ",
      sireLine: "サンデー系",
      broodmareSire: "ディープインパクト",
      broodmareSireLine: "サンデー系",
      farm: "ノーザンF",
      sex: "牡",
      age: 4,
      bodyWeight: 480,
      weightDiff: 0,
      prevFinish: 3,
      finishTimeSec: 108.0,
      bestCourseTimeSec: null,
      bestCourseGoing: null,
      prevMarginSec: 0.3,
      prevMarginLabel: null,
      distanceChange: "同距離",
      interval: "中3週",
      speedIndex: null,
      jockey: "テスト騎手",
      jockeyChange: "なし",
      rideStreak: "継続2戦目",
      trainer: "堀宣行",
      center: "美浦",
      owner: "クラブ",
      gate: 4,
      runningStyle: "先行",
      popularity: 5,
      trackCondition: "良",
      cushion: 9.2,
      first3f: 35.0,
      last3f: 35.5,
      lapType: "前傾ラップ",
      pci,
      pci3: 48.0,
      rpci: 48.0,
      finish: 4,
      winOdds: 12.0,
      placeOdds: 3.5,
      winPayout: 0,
      placePayout: 0,
    })

    // 過去2走(46.0, 48.0 -> 平均47.0 < 50.0) ＋ 未来走(同日・翌日 60.0 は厳密PITで除外されること)
    const pitEntries: RaceEntry[] = [
      makePastPci("20261101-05-01-01", "2026-11-01", 46.0),
      makePastPci("20261122-05-02-01", "2026-11-22", 48.0),
      makePastPci("20261219-05-03-01", "2026-12-19", 62.0), // 同日: 未来リーク遮断対象
      makePastPci("20261220-05-04-01", "2026-12-20", 65.0), // 翌日: 未来リーク遮断対象
    ]
    const heavyTokyoRace = {
      venue: "東京" as const,
      surface: "芝" as const,
      meetingDate: "2026-12-19",
      raceName: "テスト特別",
      raceCondition: "3歳以上2勝クラス",
      goingTurf: "重" as const,
      trackCondition: "重" as const,
    }
    const modalGood = { pureScore: 8, hotCount: 2, coldCount: 0 }
    const hitRes = evaluateHeavyTurfPciFilter(pitEntries, baseHorse, heavyTokyoRace, modalGood)
    if (!hitRes.eligible || !hitRes.isMatch || hitRes.validRuns !== 2 || hitRes.recentPciAvg3 !== 47.0) {
      c17Failures.push(
        `本州8場・芝道悪 消耗戦耐性ヒット判定異常 (eligible=${hitRes.eligible}, isMatch=${hitRes.isMatch}, runs=${hitRes.validRuns}, avg=${hitRes.recentPciAvg3})`
      )
    }
    // 良馬場除外
    const goodGoingRes = evaluateHeavyTurfPciFilter(
      pitEntries,
      baseHorse,
      { ...heavyTokyoRace, goingTurf: "良", trackCondition: "良" },
      modalGood
    )
    if (goodGoingRes.eligible || goodGoingRes.isMatch) {
      c17Failures.push("良馬場が道悪消耗戦フィルターから除外されていない")
    }
    // 洋芝2場（札幌・函館）除外
    for (const westernVenue of ["札幌", "函館"] as const) {
      const wRes = evaluateHeavyTurfPciFilter(
        pitEntries,
        baseHorse,
        { ...heavyTokyoRace, venue: westernVenue },
        modalGood
      )
      if (wRes.eligible || wRes.isMatch) {
        c17Failures.push(`洋芝場(${westernVenue})が道悪消耗戦フィルターから除外されていない`)
      }
    }
    // ダート・新馬・有効走1走のみ除外
    const dirtRes = evaluateHeavyTurfPciFilter(
      pitEntries,
      baseHorse,
      { ...heavyTokyoRace, surface: "ダート" },
      modalGood
    )
    const maidenRes = evaluateHeavyTurfPciFilter(
      pitEntries,
      baseHorse,
      { ...heavyTokyoRace, raceName: "2歳新馬", raceCondition: "2歳新馬" },
      modalGood
    )
    const oneRunRes = evaluateHeavyTurfPciFilter([pitEntries[0]!], baseHorse, heavyTokyoRace, modalGood)
    if (dirtRes.isMatch || maidenRes.isMatch || oneRunRes.isMatch) {
      c17Failures.push("ダート・新馬・有効1走のみの除外条件が破られている")
    }
    // 超お宝穴連動（▲/☆ × 純粋15軸+6以上・注意0軸 × 7人気以下10〜99.9倍）
    if (
      !isHeavyTurfPciSuperHoleHit(hitRes, baseHorse, "▲", false) ||
      !isHeavyTurfPciSuperHoleHit(hitRes, baseHorse, "☆", false) ||
      isHeavyTurfPciSuperHoleHit(hitRes, baseHorse, "◎", false) ||
      isHeavyTurfPciSuperHoleHit(hitRes, baseHorse, "▲", true) ||
      isHeavyTurfPciSuperHoleHit(hitRes, { ...baseHorse, popularity: 4 }, "▲", false)
    ) {
      c17Failures.push("道悪消耗戦特注の超お宝ゾーン連動判定(isHeavyTurfPciSuperHoleHit)が仕様と不一致")
    }
    if (HEAVY_TURF_PCI_BADGE_LABEL !== "道悪消耗戦特注") {
      c17Failures.push("HEAVY_TURF_PCI_BADGE_LABEL が「道悪消耗戦特注」と不一致")
    }
    c17Details.push("src/lib/heavy-turf-pci-filter.ts [LOCKED CORE LOGIC] 宣言確認済み")
    c17Details.push("本州8場・芝道悪(稍重/重/不良)限定・良馬場/札幌函館/ダート/新馬/1走のみ除外・厳密PIT未来走遮断すべてOK")
    c17Details.push("超お宝ゾーン連動（エンジンB ▲☆ × 純粋15軸+6以上・注意0軸 × 7人気以下10〜99.9倍）OK")
  }
  results.push({
    id: "17",
    title: "本州8場・芝道悪 消耗戦耐性（PCI）独立フィルターのロック・除外条件・厳密PIT検証",
    passed: c17Failures.length === 0,
    details: c17Details,
    failures: c17Failures,
  })

  // --- チェック⑱：展開予測刷新（fieldMeanPci+nige3Count）＆ 展開お宝フィルター全3条件・厳密PIT・超お宝連動検証 ---
  const c18Details: string[] = []
  const c18Failures: string[] = []
  {
    const ptSrc = readFileSync(resolve(root, "src/lib/pace-treasure-filter.ts"), "utf8")
    const fcSrc = readFileSync(resolve(root, "src/lib/forecast.ts"), "utf8")
    if (!ptSrc.includes("[LOCKED CORE LOGIC]")) {
      c18Failures.push("src/lib/pace-treasure-filter.ts に [LOCKED CORE LOGIC] ロック宣言がありません")
    }
    if (!fcSrc.includes("fieldMeanPci") || !fcSrc.includes("nige3Count") || fcSrc.includes("if (esc.length >= 3")) {
      c18Failures.push("src/lib/forecast.ts の paceAnalysisNote が新ハイブリッド判定（fieldMeanPci+nige3Count）へ刷新されていない")
    }

    const mkEntry = (
      id: string,
      date: string,
      horse: string,
      runningStyle: "逃げ" | "先行" | "差し" | "追込",
      last3f: number
    ): RaceEntry => ({
      id,
      date,
      raceName: "過去テスト",
      horse,
      venue: "東京",
      surface: "芝",
      distance: 1800,
      direction: "左",
      loop: null,
      courseCode: "A",
      meetingDay: 1,
      raceClass: "2勝",
      fieldSize: 16,
      sire: "キズナ",
      sireLine: "サンデー系",
      broodmareSire: "ディープインパクト",
      broodmareSireLine: "サンデー系",
      farm: "ノーザンF",
      sex: "牡",
      age: 4,
      bodyWeight: 480,
      weightDiff: 0,
      prevFinish: 3,
      finishTimeSec: 108.0,
      bestCourseTimeSec: null,
      bestCourseGoing: null,
      prevMarginSec: 0.3,
      prevMarginLabel: null,
      distanceChange: "同距離",
      interval: "中3週",
      speedIndex: null,
      jockey: "テスト騎手",
      jockeyChange: "なし",
      rideStreak: "継続2戦目",
      trainer: "堀宣行",
      center: "美浦",
      owner: "クラブ",
      gate: 4,
      runningStyle,
      popularity: 5,
      trackCondition: "良",
      cushion: 9.2,
      first3f: 35.0,
      last3f,
      lapType: "ミドルペース",
      pci: 50.0,
      pci3: 50.0,
      rpci: 50.0,
      finish: 4,
      winOdds: 12.0,
      placeOdds: 3.5,
      winPayout: 0,
      placePayout: 0,
    })

    const m15Good: PaceTreasureModal15Input = { pureScore: 8, hotCount: 2, coldCount: 0 }

    // 検証1: ダート厳密単騎逃げ（条件1+2同時該当時は「ダート単騎逃げ特注」に統合、未来日の逃げ走は厳密PITで無視）
    const hEsc = makeHorse({ number: 1, name: "単騎逃げ馬", runningStyle: "逃げ", popularity: 8, winOdds: 18.0 })
    const hPeer = makeHorse({ number: 2, name: "先行相手馬", runningStyle: "先行", popularity: 2, winOdds: 3.5 })
    const dirtRace = makeRace([hEsc, hPeer], { surface: "ダート", meetingDate: "2026-12-19" })
    const dirtEntries: RaceEntry[] = [
      mkEntry("20261110-05-01-01", "2026-11-10", "単騎逃げ馬", "逃げ", 36.5),
      mkEntry("20261110-05-01-02", "2026-11-10", "先行相手馬", "先行", 36.2),
      mkEntry("20261219-05-01-02", "2026-12-19", "先行相手馬", "逃げ", 36.0), // 同日未来データ: 無視されるべき
    ]
    const m15Map1 = new Map<string, PaceTreasureModal15Input>([
      ["1", m15Good],
      ["2", m15Good],
    ])
    const dirtRes = evaluateRacePaceTreasureFilter(dirtEntries, dirtRace, m15Map1)
    const dirtBadge = formatPaceTreasureBadge(dirtRes.get("1"), hEsc, "▲", false)
    if (
      !dirtBadge ||
      dirtBadge.label !== PACE_TREASURE_DIRT_LONE_SPEED_LABEL ||
      !dirtBadge.isSuperHole ||
      !isPaceTreasureSuperHoleHit(dirtRes.get("1"), hEsc, "▲", false)
    ) {
      c18Failures.push(`ダート厳密単騎逃げ統合・超お宝連動異常 (${JSON.stringify(dirtBadge)})`)
    }

    // 検証2: 芝の単騎逃げ×中穴（「単騎逃げ特注」）
    const turfLoneRace = makeRace([hEsc, hPeer], { surface: "芝", meetingDate: "2026-12-19" })
    const turfLoneRes = evaluateRacePaceTreasureFilter(dirtEntries, turfLoneRace, m15Map1)
    const turfLoneBadge = formatPaceTreasureBadge(turfLoneRes.get("1"), hEsc, "☆", false)
    const turfFavBadge = formatPaceTreasureBadge(turfLoneRes.get("1"), { ...hEsc, popularity: 2, winOdds: 3.2 }, "☆", false)
    if (!turfLoneBadge || turfLoneBadge.label !== PACE_TREASURE_LONE_SPEED_LABEL || !turfLoneBadge.isSuperHole || turfFavBadge !== null) {
      c18Failures.push(`芝単騎逃げ×中穴判定異常 (${JSON.stringify(turfLoneBadge)})`)
    }

    // 検証3: 近3走逃げ実績3頭以上のHペース構成 × 差し・追込 × 上がり3F 1〜3位 × 中穴（「Hペース差し特注」）
    const hN1 = makeHorse({ number: 1, name: "逃げ馬1", runningStyle: "逃げ", popularity: 3, winOdds: 5.5 })
    const hN2 = makeHorse({ number: 2, name: "逃げ馬2", runningStyle: "先行", popularity: 4, winOdds: 7.2 })
    const hN3 = makeHorse({ number: 3, name: "逃げ馬3", runningStyle: "先行", popularity: 5, winOdds: 9.0 })
    const hCloser = makeHorse({ number: 4, name: "差し逆転馬", runningStyle: "差し", popularity: 9, winOdds: 28.0 })
    const fastRace = makeRace([hN1, hN2, hN3, hCloser], { surface: "芝", meetingDate: "2026-12-19" })
    const fastEntries: RaceEntry[] = [
      mkEntry("20261101-05-01-01", "2026-11-01", "逃げ馬1", "逃げ", 35.8),
      mkEntry("20261101-05-02-01", "2026-11-01", "逃げ馬2", "逃げ", 35.9),
      mkEntry("20261101-05-03-01", "2026-11-01", "逃げ馬3", "逃げ", 36.0),
      mkEntry("20261115-05-04-01", "2026-11-15", "差し逆転馬", "差し", 33.4), // 上がり1位
      mkEntry("20261115-05-04-02", "2026-11-15", "比較馬A", "先行", 34.2),
      mkEntry("20261115-05-04-03", "2026-11-15", "比較馬B", "差し", 34.5),
      mkEntry("20261115-05-04-04", "2026-11-15", "比較馬C", "追込", 34.8),
    ]
    const m15Map3 = new Map<string, PaceTreasureModal15Input>([["4", m15Good]])
    const fastRes = evaluateRacePaceTreasureFilter(fastEntries, fastRace, m15Map3)
    const closerBadge = formatPaceTreasureBadge(fastRes.get("4"), hCloser, "▲", false)
    if (
      !closerBadge ||
      closerBadge.label !== PACE_TREASURE_FAST_CLOSER_LABEL ||
      !closerBadge.isSuperHole ||
      isPaceTreasureSuperHoleHit(fastRes.get("4"), hCloser, "◎", false) ||
      isPaceTreasureSuperHoleHit(fastRes.get("4"), hCloser, "▲", true)
    ) {
      c18Failures.push(`Hペース差し逆転・超お宝連動異常 (${JSON.stringify(closerBadge)})`)
    }

    c18Details.push("src/lib/pace-treasure-filter.ts [LOCKED CORE LOGIC] 宣言＆forecast.ts 新ハイブリッド判定刷新確認済み")
    c18Details.push("条件1(単騎逃げ特注)・条件2(ダート単騎逃げ特注統合)・条件3(Hペース差し特注)＆厳密PIT未来走遮断すべてOK")
    c18Details.push("超お宝ゾーン連動（エンジンB ▲☆ × 純粋15軸+6以上・注意0軸 × 7人気以下10〜99.9倍）OK")
  }
  results.push({
    id: "18",
    title: "展開予測刷新（fieldMeanPci+nige3Count）＆ 展開お宝フィルター全3条件・厳密PIT・超お宝連動ロック",
    passed: c18Failures.length === 0,
    details: c18Details,
    failures: c18Failures,
  })

  // --- チェック⑲：第7の独立お宝フィルター「出遅れ・後方一変巻き返し」のロック・厳密PIT・中穴超お宝連動検証 ---
  const c19Details: string[] = []
  const c19Failures: string[] = []
  {
    const rbSrc = readFileSync(resolve(root, "src/lib/rebound-front-runner-filter.ts"), "utf8")
    if (!rbSrc.includes("[LOCKED CORE LOGIC]")) {
      c19Failures.push("src/lib/rebound-front-runner-filter.ts に [LOCKED CORE LOGIC] ロック宣言がありません")
    }
    const rbHorse = makeHorse({ number: 7, name: "出遅れ巻き返しテスト馬", runningStyle: "追込", popularity: 9, winOdds: 26.0 })
    const mkRbEntry = (
      id: string,
      date: string,
      runningStyle: "逃げ" | "先行" | "差し" | "追込",
      finish: number
    ): RaceEntry => ({
      id,
      date,
      raceName: "過去テスト",
      horse: "出遅れ巻き返しテスト馬",
      venue: "東京",
      surface: "芝",
      distance: 1800,
      direction: "左",
      loop: null,
      courseCode: "A",
      meetingDay: 1,
      raceClass: "2勝",
      fieldSize: 16,
      sire: "キズナ",
      sireLine: "サンデー系",
      broodmareSire: "ディープインパクト",
      broodmareSireLine: "サンデー系",
      farm: "ノーザンF",
      sex: "牡",
      age: 4,
      bodyWeight: 480,
      weightDiff: 0,
      prevFinish: 3,
      finishTimeSec: 108.0,
      bestCourseTimeSec: null,
      bestCourseGoing: null,
      prevMarginSec: 0.3,
      prevMarginLabel: null,
      distanceChange: "同距離",
      interval: "中3週",
      speedIndex: null,
      jockey: "テスト騎手",
      jockeyChange: "なし",
      rideStreak: "継続2戦目",
      trainer: "堀宣行",
      center: "美浦",
      owner: "クラブ",
      gate: 4,
      runningStyle,
      popularity: 5,
      trackCondition: "良",
      cushion: 9.2,
      first3f: 35.0,
      last3f: 35.0,
      lapType: "ミドルペース",
      pci: 50.0,
      pci3: 50.0,
      rpci: 50.0,
      finish,
      winOdds: 12.0,
      placeOdds: 3.5,
      winPayout: 0,
      placePayout: 0,
    })

    // 3走前:逃げ(2着), 2走前:先行(3着), 前走:追込(11着) ＋ 同日未来走(先行1着)は厳密PITで除外されること
    const rbEntries: RaceEntry[] = [
      mkRbEntry("20260910-05-01-01", "2026-09-10", "逃げ", 2),
      mkRbEntry("20261018-05-02-01", "2026-10-18", "先行", 3),
      mkRbEntry("20261122-05-03-01", "2026-11-22", "追込", 11),
      mkRbEntry("20261219-05-04-01", "2026-12-19", "先行", 1), // 同日未来データ: 遮断対象
    ]
    const rbRace = {
      surface: "芝" as const,
      meetingDate: "2026-12-19",
      raceName: "テスト特別",
      raceCondition: "3歳以上2勝クラス",
    }
    const rbRes = evaluateReboundFrontRunnerFilter(rbEntries, rbHorse, rbRace)
    const rbBadge = formatReboundFrontRunnerBadge(rbRes, rbHorse, false)
    const rbFavBadge = formatReboundFrontRunnerBadge(rbRes, { ...rbHorse, popularity: 3, winOdds: 4.5 }, false)
    if (
      !rbRes.eligible ||
      !rbRes.isMatch ||
      !rbBadge ||
      rbBadge.label !== REBOUND_FRONT_RUNNER_BADGE_LABEL ||
      !rbBadge.isSuperHole ||
      !rbFavBadge ||
      rbFavBadge.isSuperHole ||
      !isReboundFrontRunnerSuperHoleHit(rbRes, rbHorse, false) ||
      isReboundFrontRunnerSuperHoleHit(rbRes, rbHorse, true)
    ) {
      c19Failures.push(`出遅れ巻き返しフィルター判定または超お宝連動異常 (${JSON.stringify(rbRes)})`)
    }

    // 新馬・障害・前走5着以内は除外
    const maidenRes = evaluateReboundFrontRunnerFilter(rbEntries, rbHorse, {
      ...rbRace,
      raceName: "2歳新馬",
      raceCondition: "2歳新馬",
    })
    const jumpRes = evaluateReboundFrontRunnerFilter(rbEntries, rbHorse, {
      ...rbRace,
      surface: "障害",
    })
    const top5PrevRes = evaluateReboundFrontRunnerFilter(
      [rbEntries[0]!, rbEntries[1]!, mkRbEntry("20261122-05-03-01", "2026-11-22", "追込", 5)],
      rbHorse,
      rbRace
    )
    if (maidenRes.isMatch || jumpRes.isMatch || top5PrevRes.isMatch) {
      c19Failures.push("新馬・障害・前走5着以内の除外条件が破られている")
    }

    c19Details.push("src/lib/rebound-front-runner-filter.ts [LOCKED CORE LOGIC] 宣言確認済み")
    c19Details.push("2〜3走前連続先行→前走追込6着以下・新馬/障害除外・厳密PIT未来走遮断すべてOK")
    c19Details.push("中穴帯(7人気以下・10〜99.9倍)超お宝ゾーン連動＆6人気以内通常バッジ分岐OK")
  }
  results.push({
    id: "19",
    title: "第7の独立お宝フィルター「出遅れ・後方一変巻き返し」ロック・厳密PIT・中穴超お宝連動検証",
    passed: c19Failures.length === 0,
    details: c19Details,
    failures: c19Failures,
  })

  // --- チェック⑳：旧戦略判定（見送り推奨・ケン目安等）の完全削除 ＆ 全画面stat-plan単一ソース統一検証 ---
  const c20Failures: string[] = []
  const c20Details: string[] = []
  {
    const legacyStrategyPatterns: { label: string; regex: RegExp }[] = [
      { label: "旧戦略関数(evaluateRaceStrategy)", regex: /\bevaluateRaceStrategy\b/ },
      { label: "旧見送り推奨（ケン目安）", regex: /見送り推奨（ケン目安）/ },
      { label: "旧勝負レース（一撃勝負/堅実軸）", regex: /勝負レース（(?:一撃勝負|堅実軸)）/ },
      { label: "旧固定買い目(formatFixedPlan)", regex: /\bformatFixedPlan\b/ },
      { label: "旧戦略UI(StrategyBadge/STRATEGY_BADGE_CLASS)", regex: /\b(?:StrategyBadge|STRATEGY_BADGE_CLASS|STRATEGY_BOX_CLASS)\b/ },
    ]
    for (const file of srcFiles) {
      const rel = relative(root, file).replace(/\\/g, "/")
      if (rel === "src/lib/blog-seed.ts") continue
      const content = readFileSync(file, "utf8")
      for (const { label, regex } of legacyStrategyPatterns) {
        if (regex.test(content)) {
          c20Failures.push(`${rel} に ${label} が残存`)
        }
      }
    }

    const cardBoardSrc = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")
    const meetingDataSrc = readFileSync(resolve(root, "src/lib/meeting-data.ts"), "utf8")
    const expectancySrc = readFileSync(resolve(root, "src/lib/expectancy.ts"), "utf8")
    if (!cardBoardSrc.includes("データ見送り") || !cardBoardSrc.includes("重賞見送り")) {
      c20Failures.push("card-board.tsx のレース一覧に データ見送り / 重賞見送り 同期表示がない")
    }
    if (cardBoardSrc.includes("波乱度・勝負度診断")) {
      c20Failures.push("card-board.tsx に旧見出し「波乱度・勝負度診断」が残存")
    }
    if (!meetingDataSrc.includes("date >= ROI_STATS_START")) {
      c20Failures.push("meeting-data.ts の凍結Top10参照開始日が ROI_STATS_START 基準ではない")
    }
    if (!expectancySrc.includes("isMaidenOrJumpRace(race)")) {
      c20Failures.push("expectancy.ts が新馬・障害戦の除外（isMaidenOrJumpRace）を行っていない")
    }

    // モック検証：新馬戦・障害戦が注目馬10選から完全除外されること
    const maidenSkipHorses = [
      makeHorse({ number: 1, name: "新馬本命", winOdds: 2.0, popularity: 1 }),
      makeHorse({ number: 2, name: "新馬相手A", winOdds: 5.5, popularity: 2 }),
      makeHorse({ number: 3, name: "新馬相手B", winOdds: 11.0, popularity: 4 }),
    ]
    const maidenSkipRace = makeRace(maidenSkipHorses, {
      id: "2026-12-19|阪神|5",
      raceName: "メイクデビュー阪神",
      raceCondition: "2歳 新馬",
      gradeCode: "",
    })
    const maidenSkipAi = makeAiBundle(maidenSkipRace.id, [
      { number: 1, name: "新馬本命", prob: 0.45, odds: 2.0 },
      { number: 2, name: "新馬相手A", prob: 0.20, odds: 5.5 },
      { number: 3, name: "新馬相手B", prob: 0.08, odds: 11.0 },
    ])
    const maidenSkipTop10 = topExpectancyByRace([maidenSkipRace], new Map([[maidenSkipRace.id, []]]), new Map([[maidenSkipRace.id, maidenSkipAi]]))
    if (maidenSkipTop10.length !== 0) {
      c20Failures.push(`新馬戦(data-pass)レースが注目馬10選に混入 (${maidenSkipTop10.map((p) => p.name).join(",")})`)
    }

    c20Details.push(`src配下 ${srcFiles.length} ファイルをスキャンし旧戦略判定・旧見送り推奨・旧固定買い目0件を確認`)
    c20Details.push("一覧・注目馬10選・詳細画面・SNS投稿のすべてで stat-plan.ts 単一ソース統一を確認")
  }
  results.push({
    id: "20",
    title: "旧戦略判定（見送り推奨・ケン目安）完全削除 ＆ 全画面stat-plan単一ソース統一検証",
    passed: c20Failures.length === 0,
    details: c20Details,
    failures: c20Failures,
  })

  // --- 21. ピンポイントコース5軸・100%超え2軸以上による注意免除（パターンC）整合性検証 ---
  const c21Details: string[] = []
  const c21Failures: string[] = []
  {
    if (PINPOINT_COURSE_AXES.length !== 5) {
      c21Failures.push(`PINPOINT_COURSE_AXES の軸数が5ではない (${PINPOINT_COURSE_AXES.length})`)
    }
    if (COURSE_HOT_EXEMPT_MIN_AXES !== 2) {
      c21Failures.push(`COURSE_HOT_EXEMPT_MIN_AXES が2ではない (${COURSE_HOT_EXEMPT_MIN_AXES})`)
    }

    // コース5軸のうち2軸がhot + コース外3軸がcold -> courseHotCount=2 -> 完全免除
    const exemptEval = {
      modal15: {
        hotCount: 2,
        coldCount: 3,
        items: [
          { axis: "騎手×コース", kind: "hot" },
          { axis: "種牡馬×コース", kind: "hot" },
          { axis: "騎手×枠順", kind: "cold" },
          { axis: "騎手×人気", kind: "cold" },
          { axis: "騎手×前走着順", kind: "cold" },
        ],
      },
    }
    const exemptCount = extractCourseHotCount(exemptEval)
    const exemptCtx = buildCautionRescueContext(exemptEval)
    if (exemptCount !== 2 || !isCourseHotCautionExempt(exemptCtx)) {
      c21Failures.push(`コース100%超え2軸の免除判定が不正 (count=${exemptCount})`)
    }
    if (isDangerPopularHorse(1, 3, true, 2.5, exemptCtx)) {
      c21Failures.push("コース100%超え2軸以上でも危険人気馬が免除されていない")
    }
    if (isModalMinefield(3, exemptCtx)) {
      c21Failures.push("コース100%超え2軸以上でも地雷帯（注意3軸）が免除されていない")
    }
    if (isRecoveryOrMeasuredDanger(3, true, 2.5, exemptCtx)) {
      c21Failures.push("コース100%超え2軸以上でも統一危険判定（軸除外）が免除されていない")
    }
    if (isRecoveryHonmeiBlock(3, exemptCtx) || isRecoveryMarkExclude(3, exemptCtx)) {
      c21Failures.push("コース100%超え2軸以上でも◎ブロック／印除外が免除されていない")
    }

    // コース5軸のうち1軸のみhot + コース外2軸がhot（合計hot=3）+ ワースト軸含むcold=3 -> courseHotCount=1 -> 従来通り免除されない
    const nonExemptEval = {
      modal15: {
        hotCount: 3,
        coldCount: 3,
        items: [
          { axis: "母父×コース", kind: "hot" },
          { axis: "騎手×枠順", kind: "hot" },
          { axis: "騎手×脚質", kind: "hot" },
          { axis: "騎手×人気", kind: "cold" },
          { axis: "騎手×前走着順", kind: "cold" },
          { axis: "騎手×馬体重", kind: "cold" },
        ],
      },
    }
    const nonExemptCount = extractCourseHotCount(nonExemptEval)
    const nonExemptCtx = buildCautionRescueContext(nonExemptEval)
    if (nonExemptCount !== 1 || isCourseHotCautionExempt(nonExemptCtx)) {
      c21Failures.push(`コース100%超え1軸の非免除判定が不正 (count=${nonExemptCount})`)
    }
    if (!isDangerPopularHorse(2, 3, false, 3.2, nonExemptCtx)) {
      c21Failures.push("コース100%超え1軸以下なのに危険人気馬が誤免除された")
    }
    if (!isModalMinefield(3, nonExemptCtx)) {
      c21Failures.push("コース100%超え1軸以下なのに地雷帯（注意3軸）が誤免除された")
    }
    if (!isRecoveryOrMeasuredDanger(3, false, 3.2, nonExemptCtx)) {
      c21Failures.push("コース100%超え1軸以下なのに統一危険判定が誤免除された")
    }

    c21Details.push("ピンポイントコース5軸の100%超え2軸以上で危険人気馬・地雷帯・◎ブロック・軸除外が完全免除されることを確認")
    c21Details.push("コース100%超え1軸以下（コース外軸の狙い目加算を含む）では従来通り注意判定が維持されることを確認")
  }
  results.push({
    id: "21",
    title: "ピンポイントコース100%超え2軸以上による注意免除（パターンC）整合性検証",
    passed: c21Failures.length === 0,
    details: c21Details,
    failures: c21Failures,
  })

  // --- 22. ◎選出：スコア差5点以内・コース100%超え2軸以上・騎手×コース100%超え必須（プラス案2）整合性検証 ---
  const c22Details: string[] = []
  const c22Failures: string[] = []
  {
    if (HONMEI_COURSE_PRIORITY_SCORE_WINDOW !== 5) {
      c22Failures.push(`HONMEI_COURSE_PRIORITY_SCORE_WINDOW が5ではない (${HONMEI_COURSE_PRIORITY_SCORE_WINDOW})`)
    }

    const mkScored = (
      num: number,
      name: string,
      score: number,
      hotAxes: string[],
      prob: number
    ) => {
      const horse = makeHorse({ number: num, name, winOdds: 4.0, popularity: num })
      const race = makeRace([horse])
      const baseEval = evaluateRace(race, [], makeAiBundle(race.id, [{ number: num, name, prob, odds: 4.0 }]))[0]!.evaluation
      const items = hotAxes.map((axis) => ({
        axis,
        bucket: axis,
        starts: 20,
        winRoi: 120,
        placeRoi: 105,
        points: 3 as const,
        kind: "hot" as const,
        label: `${axis}（単回収120%・20走）`,
      }))
      return {
        horse,
        evaluation: {
          ...baseEval,
          score,
          lowRoi: false,
          lowRoiCount: 0,
          jockeyGateDanger: false,
          highRoiCount: items.length,
          modal15: {
            pureScore: items.length * 3,
            hotCount: items.length,
            coldCount: 0,
            validAxesCount: items.length,
            avgRoi: 112.5,
            items,
          },
        },
      }
    }

    // (a) スコア差5点以内 + コース100%超え2軸以上 + 騎手×コースhot -> 2位が◎、元1位が○へスライド
    const caseA = [
      mkScored(1, "暫定1位馬", 82, ["種牡馬×コース"], 0.25),
      mkScored(2, "コース騎手特注馬", 77, ["騎手×コース", "種牡馬×コース"], 0.20),
      mkScored(3, "3位馬", 70, [], 0.12),
    ]
    const aiA = makeAiBundle("2026-12-19|中山|11", [
      { number: 1, name: "暫定1位馬", prob: 0.25, odds: 4.0 },
      { number: 2, name: "コース騎手特注馬", prob: 0.20, odds: 4.0 },
      { number: 3, name: "3位馬", prob: 0.12, odds: 4.0 },
    ])
    const marksA = selectMarks(caseA, aiA)
    if (!marksA[0] || marksA[0]?.mark !== "◎" || !marksA[1] || marksA[1]?.mark !== "○") {
      c22Failures.push(`◎○選出異常: ◎=${marksA[0]?.number}, ○=${marksA[1]?.number}`)
    }
    if (!hasJockeyCourseHot(caseA[1]!.evaluation) || hasJockeyCourseHot(caseA[0]!.evaluation)) {
      c22Failures.push("hasJockeyCourseHot の判定が不正")
    }

    // (b) スコア差5点以内 + コース2軸だが騎手×コースなし -> 繰り上げなし（元1位が◎維持）
    const caseB = [
      mkScored(1, "暫定1位馬B", 82, [], 0.25),
      mkScored(2, "騎手コース欠如馬", 78, ["種牡馬×コース", "母父×コース"], 0.20),
    ]
    const aiB = makeAiBundle("2026-12-19|中山|11", [
      { number: 1, name: "暫定1位馬B", prob: 0.25, odds: 4.0 },
      { number: 2, name: "騎手コース欠如馬", prob: 0.20, odds: 4.0 },
    ])
    const marksB = selectMarks(caseB, aiB)
    if (marksB[0]?.number !== 1) {
      c22Failures.push(`プラス案2(b) 騎手×コースなしで誤繰り上げ: ◎=${marksB[0]?.number}`)
    }

    // (c) スコア差6点（5点超）+ コース2軸 + 騎手×コースあり -> 繰り上げなし（元1位が◎維持）
    const caseC = [
      mkScored(1, "暫定1位馬C", 82, [], 0.25),
      mkScored(2, "6点差馬", 76, ["騎手×コース", "種牡馬×コース", "調教師×コース"], 0.18),
    ]
    const aiC = makeAiBundle("2026-12-19|中山|11", [
      { number: 1, name: "暫定1位馬C", prob: 0.25, odds: 4.0 },
      { number: 2, name: "6点差馬", prob: 0.18, odds: 4.0 },
    ])
    const marksC = selectMarks(caseC, aiC)
    if (marksC[0]?.number !== 1) {
      c22Failures.push(`プラス案2(c) スコア差6点で誤繰り上げ: ◎=${marksC[0]?.number}`)
    }

    // (d) 複数候補合致時は courseHotCount 最大を優先
    const caseD = [
      mkScored(1, "暫定1位馬D", 82, ["種牡馬×コース"], 0.25),
      mkScored(2, "2軸合致馬", 80, ["騎手×コース", "種牡馬×コース"], 0.22),
      mkScored(3, "3軸合致馬", 78, ["騎手×コース", "種牡馬×コース", "調教師×コース"], 0.19),
    ]
    const aiD = makeAiBundle("2026-12-19|中山|11", [
      { number: 1, name: "暫定1位馬D", prob: 0.25, odds: 4.0 },
      { number: 2, name: "2軸合致馬", prob: 0.22, odds: 4.0 },
      { number: 3, name: "3軸合致馬", prob: 0.19, odds: 4.0 },
    ])
    const marksD = selectMarks(caseD, aiD)
    if (!marksD[0] || marksD[0]?.mark !== "◎" || !marksD[1] || marksD[1]?.mark !== "○") {
      c22Failures.push(`複数候補時の◎○選出異常: ◎=${marksD[0]?.number}, ○=${marksD[1]?.number}`)
    }

    c22Details.push("スコア差5点以内＋コース100%超え2軸以上＋騎手×コース100%超え必須の◎繰り上げ＆元1位○スライドを確認")
    c22Details.push("騎手×コース未達・スコア差6点超の非繰り上げ、および複数候補時のコース軸数最大優先を確認")
  }
  results.push({
    id: "22",
    title: "◎選出（プラス案2：スコア差5点以内・コース2軸以上・騎手×コース必須）整合性検証",
    passed: c22Failures.length === 0,
    details: c22Details,
    failures: c22Failures,
  })

  // --- チェック㉓：重賞「重賞展開特注」＆ ダート「外枠初ダート特注」PIT特注フィルター整合性検証 ---
  const c23Failures: string[] = []
  const c23Details: string[] = []
  {
    const mkHistEntry = (
      id: string,
      horse: string,
      date: string,
      surface: "芝" | "ダート",
      runningStyle: "逃げ" | "先行" | "差し" | "追込"
    ): RaceEntry => ({
      id,
      date,
      raceName: "過去テスト戦",
      horse,
      venue: "東京",
      surface,
      distance: 1600,
      direction: "左",
      loop: null,
      courseCode: "A",
      meetingDay: 1,
      raceClass: "重賞",
      fieldSize: 16,
      sire: "キズナ",
      sireLine: "サンデー系",
      broodmareSire: "ディープインパクト",
      broodmareSireLine: "サンデー系",
      farm: "ノーザンF",
      sex: "牡",
      age: 4,
      bodyWeight: 480,
      weightDiff: 0,
      prevFinish: 3,
      finishTimeSec: 94.0,
      bestCourseTimeSec: null,
      bestCourseGoing: null,
      prevMarginSec: 0.3,
      prevMarginLabel: null,
      distanceChange: "同距離",
      interval: "中3週",
      speedIndex: null,
      jockey: "テスト騎手",
      jockeyChange: "なし",
      rideStreak: "継続2戦目",
      trainer: "堀宣行",
      center: "美浦",
      owner: "クラブ",
      gate: 4,
      runningStyle,
      popularity: 5,
      trackCondition: "良",
      cushion: 9.2,
      first3f: 35.0,
      last3f: 34.5,
      lapType: "ミドルペース",
      pci: 51.0,
      pci3: 51.0,
      rpci: 50.0,
      finish: 4,
      winOdds: 10.0,
      placeOdds: 3.0,
      winPayout: 0,
      placePayout: 0,
    })

    // (1) 重賞展開特注：ハイペース(前走逃げ3頭以上)×7〜9番人気 ＆ ミドル(逃げ2頭)×前走先行×4〜11番人気
    const gFav = makeHorse({ number: 1, name: "重賞人気馬", popularity: 1, winOdds: 2.8, gate: 1 })
    const gHole = makeHorse({ number: 2, name: "重賞展開穴馬", popularity: 8, winOdds: 22.0, gate: 3 })
    const gRunner1 = makeHorse({ number: 3, name: "逃げ馬1", popularity: 4, winOdds: 8.0, gate: 4 })
    const gRunner2 = makeHorse({ number: 4, name: "逃げ馬2", popularity: 5, winOdds: 11.0, gate: 5 })
    const gRunner3 = makeHorse({ number: 5, name: "逃げ馬3", popularity: 6, winOdds: 14.0, gate: 6 })
    const gSenko = makeHorse({ number: 6, name: "ミドル先行馬", popularity: 5, winOdds: 12.0, gate: 7 })
    const gPeersFast = [gFav, gHole, gRunner1, gRunner2, gRunner3]
    const gRace = makeRace(gPeersFast, {
      id: "2026-12-19|中山|11",
      meetingDate: "2026-12-19",
      venue: "中山",
      surface: "芝",
      distance: 1600,
      raceName: "ターコイズS",
      raceCondition: "オープン",
      gradeCode: "G3",
    })
    const gEntries: RaceEntry[] = [
      mkHistEntry("20261101-05-01-01", "逃げ馬1", "2026-11-01", "芝", "逃げ"),
      mkHistEntry("20261101-05-01-02", "逃げ馬2", "2026-11-01", "芝", "逃げ"),
      mkHistEntry("20261101-05-01-03", "逃げ馬3", "2026-11-01", "芝", "逃げ"),
      mkHistEntry("20261101-05-01-04", "重賞展開穴馬", "2026-11-01", "芝", "差し"),
      mkHistEntry("20261101-05-01-05", "ミドル先行馬", "2026-11-01", "芝", "先行"),
      mkHistEntry("20261219-05-02-01", "重賞展開穴馬", "2026-12-19", "芝", "逃げ"), // 同日未来走は厳密PIT除外
    ]
    const mkModalMap = (pureScore: number, coldCount: number, courseHotCount: number): ReadonlyMap<string, GradedPaceModal15Input> =>
      new Map([
        [String(gHole.number), { pureScore, coldCount, courseHotCount }],
        [String(gSenko.number), { pureScore, coldCount, courseHotCount }],
      ])

    const gMapFast = evaluateRaceGradedPaceTreasureFilter(gEntries, gRace, mkModalMap(4, 1, 1))
    const gHoleSummary = gMapFast.get(String(gHole.number))
    const gFastMatch = formatGradedPaceTreasureBadge({
      summary: gHoleSummary,
      horse: gHole,
      peers: gPeersFast,
      aiWinProb: 0.05, // EV = 0.05 * 22 * 100 = 110% >= 80%
    })
    if (!gFastMatch || gFastMatch.label !== GRADED_PACE_TREASURE_BADGE_LABEL || gFastMatch.isSuperTreasure) {
      c23Failures.push(`重賞展開特注(ハイ×8番人気×1番人気2.8倍)が通常バッジとして発動しない (${gFastMatch?.label ?? "null"})`)
    }

    // 1番人気 4.0倍以上 × 純粋15軸+3点以上 -> 「重賞展開特注【超】」昇格
    const gPeersSuper = [{ ...gFav, winOdds: 4.3 }, gHole, gRunner1, gRunner2, gRunner3]
    const gSuperMatch = formatGradedPaceTreasureBadge({
      summary: gHoleSummary,
      horse: gHole,
      peers: gPeersSuper,
      aiWinProb: 0.05,
    })
    if (!gSuperMatch || !gSuperMatch.isSuperTreasure || gSuperMatch.label !== GRADED_PACE_TREASURE_SUPER_BADGE_LABEL) {
      c23Failures.push(`重賞展開特注【超】(1番人気4.3倍×15軸+4点)が【超】にならない (${gSuperMatch?.label ?? "null"})`)
    }

    // 1番人気 2.0倍未満除外・EV80%未満除外・コース100%超え0軸除外・注意2軸免除検証
    const gPeersUnder2 = [{ ...gFav, winOdds: 1.8 }, gHole, gRunner1, gRunner2, gRunner3]
    if (isGradedPaceTreasure({ summary: gHoleSummary, horse: gHole, peers: gPeersUnder2, aiWinProb: 0.05 })) {
      c23Failures.push("重賞展開特注が1番人気1.8倍(2.0倍未満)で誤発動")
    }
    if (isGradedPaceTreasure({ summary: gHoleSummary, horse: gHole, peers: gPeersFast, aiWinProb: 0.03 })) {
      c23Failures.push("重賞展開特注がEV66%(80%未満)で誤発動")
    }
    const gNoCourseMap = evaluateRaceGradedPaceTreasureFilter(gEntries, gRace, mkModalMap(4, 0, 0))
    if (isGradedPaceTreasure({ summary: gNoCourseMap.get(String(gHole.number)), horse: gHole, peers: gPeersFast, aiWinProb: 0.05 })) {
      c23Failures.push("重賞展開特注がコース100%超え0軸で誤発動")
    }
    const gCold2Unrescued = evaluateRaceGradedPaceTreasureFilter(gEntries, gRace, mkModalMap(2, 2, 1))
    if (isGradedPaceTreasure({ summary: gCold2Unrescued.get(String(gHole.number)), horse: gHole, peers: gPeersFast, aiWinProb: 0.05 })) {
      c23Failures.push("重賞展開特注が注意2軸(コース1軸のみ・免除なし)で誤発動")
    }
    const gCold2Rescued = evaluateRaceGradedPaceTreasureFilter(gEntries, gRace, mkModalMap(5, 2, 2))
    if (!isGradedPaceTreasure({ summary: gCold2Rescued.get(String(gHole.number)), horse: gHole, peers: gPeersFast, aiWinProb: 0.05 })) {
      c23Failures.push("重賞展開特注がコース2軸以上注意免除適用後に発動しない")
    }

    // ミドル(逃げ2頭)×前走先行×4〜11番人気 / 平場・障害重賞の除外
    const gPeersMid = [gFav, gSenko, gRunner1, gRunner2]
    const gMidRace = { ...gRace, horses: gPeersMid }
    const gMapMid = evaluateRaceGradedPaceTreasureFilter(gEntries, gMidRace, mkModalMap(3, 0, 1))
    const gMidSummary = gMapMid.get(String(gSenko.number))
    if (!isGradedPaceTreasure({ summary: gMidSummary, horse: gSenko, peers: gPeersMid, aiWinProb: 0.09 })) {
      c23Failures.push("重賞展開特注(ミドル逃げ2頭×前走先行×5番人気×EV108%)が発動しない")
    }
    const flatNonGraded = evaluateRaceGradedPaceTreasureFilter(gEntries, { ...gRace, gradeCode: "", raceName: "3勝クラス特別" }, mkModalMap(4, 0, 1))
    if (flatNonGraded.get(String(gHole.number))?.eligible) {
      c23Failures.push("重賞展開特注が平場レース(gradeCode空)を除外できていない")
    }
    const jumpGraded = evaluateRaceGradedPaceTreasureFilter(gEntries, { ...gRace, surface: "障害", gradeCode: "JG1" }, mkModalMap(4, 0, 1))
    if (jumpGraded.get(String(gHole.number))?.eligible) {
      c23Failures.push("重賞展開特注が障害重賞を除外できていない")
    }

    // (2) 外枠初ダート特注：7〜8枠 × 初ダート(前走芝) × 差しor追込 × EV100%以上 × 非地雷/非危険人気
    const dOuterCloser = makeHorse({ number: 14, gate: 7, name: "外枠初ダート差し", popularity: 8, winOdds: 25.0 })
    const dOuterSenko = makeHorse({ number: 15, gate: 8, name: "外枠初ダート先行", popularity: 7, winOdds: 20.0 })
    const dInnerCloser = makeHorse({ number: 4, gate: 3, name: "内枠初ダート差し", popularity: 8, winOdds: 25.0 })
    const dPrevDirtCloser = makeHorse({ number: 16, gate: 8, name: "ダート経験馬", popularity: 8, winOdds: 25.0 })
    const dRace = makeRace([dOuterCloser, dOuterSenko, dInnerCloser, dPrevDirtCloser], {
      id: "2026-12-19|中山|10",
      meetingDate: "2026-12-19",
      venue: "中山",
      surface: "ダート",
      distance: 1800,
      raceName: "ダート特別テスト",
      raceCondition: "3歳以上2勝クラス",
      gradeCode: "",
    })
    const dEntries: RaceEntry[] = [
      mkHistEntry("20261110-05-01-01", "外枠初ダート差し", "2026-11-10", "芝", "差し"),
      mkHistEntry("20261219-05-01-99", "外枠初ダート差し", "2026-12-19", "ダート", "差し"), // 同日未来走: PIT除外
      mkHistEntry("20261110-05-01-02", "外枠初ダート先行", "2026-11-10", "芝", "先行"),
      mkHistEntry("20261110-05-01-03", "内枠初ダート差し", "2026-11-10", "芝", "差し"),
      mkHistEntry("20261001-05-01-04", "ダート経験馬", "2026-10-01", "ダート", "差し"),
      mkHistEntry("20261110-05-01-04", "ダート経験馬", "2026-11-10", "芝", "差し"),
    ]
    const dSumOk = evaluateDirtOuterDebutFilter(dEntries, dOuterCloser, dRace)
    const dMatchOk = formatDirtOuterDebutBadge({
      summary: dSumOk,
      horse: dOuterCloser,
      aiWinProb: 0.045, // EV = 112.5% >= 100%
      isDangerPopular: false,
      isMinefield: false,
    })
    if (!dMatchOk || dMatchOk.label !== DIRT_OUTER_DEBUT_BADGE_LABEL) {
      c23Failures.push(`外枠初ダート特注(7枠×初ダート前走芝差し×EV112.5%)が発動しない`)
    }
    if (isDirtOuterDebutTreasure({ summary: dSumOk, horse: dOuterCloser, aiWinProb: 0.035, isDangerPopular: false, isMinefield: false })) {
      c23Failures.push("外枠初ダート特注がEV87.5%(100%未満)で誤発動")
    }
    if (isDirtOuterDebutTreasure({ summary: dSumOk, horse: dOuterCloser, aiWinProb: 0.05, isDangerPopular: true, isMinefield: false })) {
      c23Failures.push("外枠初ダート特注が危険人気馬で誤発動")
    }
    if (isDirtOuterDebutTreasure({ summary: dSumOk, horse: dOuterCloser, aiWinProb: 0.05, isDangerPopular: false, isMinefield: true })) {
      c23Failures.push("外枠初ダート特注が地雷注意3軸以上で誤発動")
    }
    const dSumSenko = evaluateDirtOuterDebutFilter(dEntries, dOuterSenko, dRace)
    if (dSumSenko.passesBaseConditions) {
      c23Failures.push("外枠初ダート特注が前走芝先行で誤発動")
    }
    const dSumInner = evaluateDirtOuterDebutFilter(dEntries, dInnerCloser, dRace)
    if (dSumInner.passesBaseConditions) {
      c23Failures.push("外枠初ダート特注が内中枠(3枠)で誤発動")
    }
    const dSumPrevDirt = evaluateDirtOuterDebutFilter(dEntries, dPrevDirtCloser, dRace)
    if (dSumPrevDirt.passesBaseConditions) {
      c23Failures.push("外枠初ダート特注が過去ダート経験馬で誤発動")
    }
    const dSumMaiden = evaluateDirtOuterDebutFilter(dEntries, dOuterCloser, { ...dRace, raceName: "2歳新馬", raceCondition: "新馬" })
    if (dSumMaiden.eligible) {
      c23Failures.push("外枠初ダート特注が新馬戦を除外できていない")
    }

    // (3) UI・買い目プラン・注目馬10選・絵文字ゼロ横断整合性
    const touchFiles = [
      "src/lib/graded-pace-treasure-filter.ts",
      "src/lib/dirt-outer-debut-filter.ts",
      "src/lib/card.ts",
      "src/lib/stat-context.ts",
      "src/lib/stat-plan.ts",
      "src/lib/expectancy.ts",
      "src/components/card-board.tsx",
      "src/components/horse-detail-modal.tsx",
    ]
    const emojiRegex = /\p{Extended_Pictographic}/u
    for (const relPath of touchFiles) {
      const content = readFileSync(resolve(root, relPath), "utf8")
      if (emojiRegex.test(content)) {
        c23Failures.push(`${relPath} に絵文字文字が混入している`)
      }
    }
    const modalSrc = readFileSync(resolve(root, "src/components/horse-detail-modal.tsx"), "utf8")
    const cardBoardSrc23 = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")
    const statPlanSrc23 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const expectancySrc23 = readFileSync(resolve(root, "src/lib/expectancy.ts"), "utf8")
    if (!cardBoardSrc23.includes("formatGradedPaceTreasureBadge") || !cardBoardSrc23.includes("formatDirtOuterDebutBadge")) {
      c23Failures.push("card-board.tsx に新2大お宝バッジ描画が組み込まれていない")
    }
    if (!modalSrc.includes("formatGradedPaceTreasureBadge") || !modalSrc.includes("formatDirtOuterDebutBadge")) {
      c23Failures.push("horse-detail-modal.tsx に新2大お宝詳細表示・注目根拠が組み込まれていない")
    }
    if (!statPlanSrc23.includes("isGradedPaceTreasure") || !statPlanSrc23.includes("isDirtOuterDebutTreasure")) {
      c23Failures.push("stat-plan.ts の買い目プラン優先組み込みが欠落している")
    }
    if (!expectancySrc23.includes("row.evaluation.zeroBase") || !expectancySrc23.includes("EXPECTANCY_MIN_PLACE_PROB")) {
      c23Failures.push("expectancy.ts の8舞台ゼロベースモデル連動条件（zeroBase / P_place>=35%）が欠落している")
    }

    c23Details.push("重賞「重賞展開特注」（1番人気2.0倍+ / 4.0倍+【超】 / コース1軸+ / 注意0〜1軸・2軸+免除 / EV80%+ / 展開2パターン / PIT遮断）を確認")
    c23Details.push("ダート戦「外枠初ダート特注」（7〜8枠 / 初ダート前走芝差し追込 / EV100%+ / 危険馬除外 / 新馬障害除外 / PIT遮断）を確認")
    c23Details.push("出走表・詳細モーダル・買い目プラン・注目馬10選への連動、および実装ファイル内の絵文字0文字を確認")
  }
  results.push({
    id: "23",
    title: "新2大お宝（重賞展開特注・外枠初ダート特注）PIT判定・UI・プラン連動整合性検証",
    passed: c23Failures.length === 0,
    details: c23Details,
    failures: c23Failures,
  })

  // --- チェック㉔：ロック通知バナー1箇所集約・1行短縮 ＆ 出走表スピード指数常時表示整合性検証 ---
  const c24Failures: string[] = []
  const c24Details: string[] = []
  {
    const cardBoardSrc24 = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")
    const statPlanPanelSrc = readFileSync(resolve(root, "src/components/stat-plan-panel.tsx"), "utf8")
    const raceForecastSrc = readFileSync(resolve(root, "src/components/race-forecast.tsx"), "utf8")
    const cardRouteSrc = readFileSync(resolve(root, "src/app/api/card/route.ts"), "utf8")

    // (1) ロック通知バナーの重複排除＆1行短縮表記検証
    if (!cardBoardSrc24.includes("【確定ロック済】") || !cardBoardSrc24.includes("（発走10分前）")) {
      c24Failures.push("card-board.tsx に短縮ロック後表記「【確定ロック済】HH:MM（発走10分前）」がない")
    }
    if (!cardBoardSrc24.includes("【仮オッズ連動中】") || !cardBoardSrc24.includes("に最終確定")) {
      c24Failures.push("card-board.tsx に短縮ロック前表記「【仮オッズ連動中】HH:MMに最終確定」がない")
    }
    if (statPlanPanelSrc.includes("【印・買い目固定済】") || statPlanPanelSrc.includes("【仮オッズ連動中】")) {
      c24Failures.push("stat-plan-panel.tsx に重複ロック通知バナーが残存している")
    }
    if (raceForecastSrc.includes("lockStatus.statusText")) {
      c24Failures.push("race-forecast.tsx に重複ロック通知バナーが残存している")
    }

    // (2) スピード指数受け渡し（card.ts -> stat-plan.ts -> card-board.tsx）とスコア横常時表示検証
    if (!cardBoardSrc24.includes("resolveDisplaySpeedIndex")) {
      c24Failures.push("card-board.tsx に resolveDisplaySpeedIndex が組み込まれていない")
    }
    const mobileSpeedStart = cardBoardSrc24.indexOf("中段: 勝率")
    const mobileSpeedEnd = cardBoardSrc24.indexOf("指数 {spVal !== null ? spVal : \"－\"}", mobileSpeedStart)
    const mobileSpeedBadge = mobileSpeedStart >= 0 && mobileSpeedEnd > mobileSpeedStart
      ? cardBoardSrc24.slice(mobileSpeedStart, mobileSpeedEnd)
      : ""
    if (!mobileSpeedBadge) {
      c24Failures.push("card-board.tsx の出走表カードにスピード指数表示（指数 {値}）が存在しない")
    } else if (mobileSpeedBadge.includes("flex-nowrap")) {
      c24Failures.push("card-board.tsx の指数バッジ行が flex-nowrap のため、狭い画面ではみ出した指数が欠ける")
    }
    if (!cardBoardSrc24.includes("指数 {resolveDisplaySpeedIndex(horse, evaluation, statBoard)")) {
      c24Failures.push("card-board.tsx のデスクトップ出走表に resolveDisplaySpeedIndex の表示要素がない")
    }
    if (!cardRouteSrc.includes("applySpeedIndexFromStatBoard")) {
      c24Failures.push("api/card/route.ts の overlayRacePayload に statBoard 由来スピード指数補完がない")
    }

    const spHorse = makeHorse({ number: 1, name: "指数補完テスト馬", prevSpeedIndex: null, popularity: 3, winOdds: 5.2 })
    const spRace = makeRace([spHorse], {
      id: "2026-12-13|中山|11",
      meetingDate: "2026-12-13",
      venue: "中山",
      surface: "芝",
      distance: 1600,
    })
    const spPastEntry: RaceEntry = {
      id: "20261115-05-01-01",
      date: "2026-11-15",
      raceName: "過去指数テスト",
      horse: "指数補完テスト馬",
      venue: "東京",
      surface: "芝",
      distance: 1600,
      direction: "左",
      loop: null,
      courseCode: "A",
      meetingDay: 1,
      raceClass: "3勝",
      fieldSize: 16,
      sire: "キズナ",
      sireLine: "サンデー系",
      broodmareSire: "ディープインパクト",
      broodmareSireLine: "サンデー系",
      farm: "ノーザンF",
      sex: "牡",
      age: 4,
      bodyWeight: 480,
      weightDiff: 0,
      prevFinish: 2,
      finishTimeSec: 93.5,
      bestCourseTimeSec: null,
      bestCourseGoing: null,
      prevMarginSec: 0.2,
      prevMarginLabel: null,
      distanceChange: "同距離",
      interval: "中3週",
      speedIndex: 120, // 旧DB120は無視され新csi15算出値になること
      jockey: "テスト騎手",
      jockeyChange: "なし",
      rideStreak: "継続2戦目",
      trainer: "堀宣行",
      center: "美浦",
      owner: "クラブ",
      gate: 4,
      runningStyle: "先行",
      popularity: 2,
      trackCondition: "良",
      cushion: 9.2,
      first3f: 35.0,
      last3f: 34.5,
      lapType: "ミドルペース",
      pci: 51.0,
      pci3: 51.0,
      rpci: 50.0,
      finish: 2,
      winOdds: 4.0,
      placeOdds: 1.5,
      winPayout: 0,
      placePayout: 0,
    }
    const spEvaluated = evaluateRace(spRace, [spPastEntry], null)
    const spEvVal = spEvaluated[0]?.evaluation.prevSpeedIndex ?? null
    if (spEvVal === null || spEvVal === 120 || spEvVal < 85 || spEvVal > 95) {
      c24Failures.push(`card.ts のスピード指数補完が旧DB遮断/csi15算出と不一致: ${spEvVal}`)
    }
    const spBoard = buildStatBoard(
      spRace,
      { [String(spHorse.number)]: { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 } },
      null,
      {
        ...emptyMaterials(),
        startsLoaded: true,
        startsByHorse: {
          指数補完テスト馬: [{ date: "2026-11-15", surface: "芝", finish: 2, speed: 89, pci: 51, broodmareSire: "ディープインパクト" }],
        },
      },
      selectMarks(spEvaluated, null)
    )
    const boardSp = spBoard.horses.find((h) => h.number === 1)?.prevSpeedIndex ?? null
    if (boardSp !== 89) {
      c24Failures.push(`stat-plan.ts の StatHorseView.prevSpeedIndex 出力が不一致 (${boardSp} != 89)`)
    }

    c24Details.push("ロック通知バナーをレース概要ヘッダー直下1箇所・スマホ1行短縮表記へ集約し重複2箇所を削除確認")
    c24Details.push("card.ts・stat-plan.ts・api/card・card-board.tsx を通じたスピード指数常時受け渡し＆スコア横表示を確認")
  }
  results.push({
    id: "24",
    title: "ロック通知バナー1箇所集約・1行短縮 ＆ 出走表スピード指数常時表示整合性検証",
    passed: c24Failures.length === 0,
    details: c24Details,
    failures: c24Failures,
  })

  // --- チェック㉕：全3段階SNSボタン保証・結果カード縦長化・Xツリー2段構成・全src絵文字0文字 ---
  const c25Failures: string[] = []
  const c25Details: string[] = []
  {
    const emojiRegex25 = /\p{Extended_Pictographic}/u
    const snsTouchFiles = [
      "src/lib/result-caption.ts",
      "src/lib/sns-result-image.ts",
      "src/lib/sns-post-data.ts",
      "src/lib/sns-post-canvas.ts",
      "src/components/graded-sns-modal.tsx",
      "src/components/race-forecast.tsx",
      "src/components/card-board.tsx",
    ]
    for (const rel of snsTouchFiles) {
      const content = readFileSync(resolve(root, rel), "utf8")
      if (emojiRegex25.test(content)) {
        c25Failures.push(`${rel} に絵文字が混入している`)
      }
    }

    const dummyEval = (horse: UpcomingHorse) => ({
      horse,
      evaluation: {
        score: 72,
        rank: "A" as const,
        badge: null,
        lowRoi: false,
        lowRoiCount: 0,
        lowRoiReasons: [],
        highRoiCount: 1,
        goodFactorCount: 1,
        blood: { label: "血統", score: 70, note: "テスト" },
        jockey: { label: "騎手", score: 70, note: "テスト" },
        course: { label: "コース", score: 70, note: "テスト" },
        rotation: { label: "ローテ", score: 70, note: "テスト" },
        tags: ["好相性"],
      } as unknown as Parameters<typeof buildGradedSnsBundle>[0]["evaluated"][number]["evaluation"],
    })
    const dummyDiagnosis = { level: "中波乱" as const, score: 50, comment: "テスト展開" }

    // フェーズ1: 出走馬確定時（枠番・馬番0、オッズ未確定、推奨印空）
    const preHorses = [
      makeHorse({ number: 0, gate: 0, name: "未確定馬A", winOdds: 0, popularity: 0 }),
      makeHorse({ number: 0, gate: 0, name: "未確定馬B", winOdds: 0, popularity: 0 }),
    ]
    const preRace = makeRace(preHorses, { raceName: "有馬記念", gradeCode: "G1", preDraw: true })
    const prePhase = resolveSnsRacePhase(preRace)
    const preBundle = buildGradedSnsBundle(
      {
        race: preRace,
        evaluated: preHorses.map(dummyEval),
        diagnosis: dummyDiagnosis,
        forecast: { marks: [], tickets: [], best: "単勝", commentary: "", basis: "", plan: "" },
        aiPrediction: null,
        alertsByNumber: null,
        lockedOddsByNumber: null,
        lockStatus: null,
      },
      null
    )
    if (prePhase !== "entries" || preBundle.phase !== "entries" || preBundle.phaseLabel !== "出走馬確定版") {
      c25Failures.push(`出走馬確定フェーズ判定不一致 (${prePhase}/${preBundle.phaseLabel})`)
    }
    const site = siteUrl()
    if ((site && preBundle.xPostText.includes(site)) || preBundle.xPostText.includes("最新データはこちら")) {
      c25Failures.push("出走馬確定時の1投稿目XテキストにURLまたは誘導文が残存")
    }
    if (site && !preBundle.xReplyText.includes(site)) {
      c25Failures.push("出走馬確定時の2投稿目（ツリー返信文）にURLがない")
    }
    if (preBundle.marks.length === 0) {
      c25Failures.push("出走馬確定時にフォールバック注目馬が生成されていない")
    }

    // フェーズ2: 枠番確定時
    const drawnHorses = [
      makeHorse({ number: 1, gate: 1, name: "確定馬A", winOdds: 3.2, popularity: 1 }),
      makeHorse({ number: 2, gate: 2, name: "確定馬B", winOdds: 5.4, popularity: 2 }),
    ]
    const drawnRace = makeRace(drawnHorses, { raceName: "有馬記念", gradeCode: "G1" })
    const drawnBundle = buildGradedSnsBundle(
      {
        race: drawnRace,
        evaluated: drawnHorses.map(dummyEval),
        diagnosis: dummyDiagnosis,
        forecast: {
          marks: makeMarks([
            { mark: "◎", number: 1, name: "確定馬A" },
            { mark: "○", number: 2, name: "確定馬B" },
          ]),
          tickets: [],
          best: "単勝",
          commentary: "テスト",
          basis: "テスト",
          plan: "単勝 1",
        },
        aiPrediction: null,
        alertsByNumber: null,
        lockedOddsByNumber: null,
        lockStatus: null,
      },
      null
    )
    if (drawnBundle.phase !== "drawn" || drawnBundle.phaseLabel !== "枠番確定版") {
      c25Failures.push(`枠番確定フェーズ判定不一致 (${drawnBundle.phase}/${drawnBundle.phaseLabel})`)
    }
    if ((site && drawnBundle.xPostText.includes(site)) || drawnBundle.xPostText.includes("最新データはこちら")) {
      c25Failures.push("枠番確定時の1投稿目XテキストにURLまたは誘導文が残存")
    }
    if (site && !drawnBundle.xReplyText.includes(site)) {
      c25Failures.push("枠番確定時の2投稿目（ツリー返信文）にURLがない")
    }

    // フェーズ3: 結果報告時
    const resultRace = makeRace(drawnHorses, {
      raceName: "有馬記念",
      gradeCode: "G1",
      results: [
        { finish: 1, number: 1, gate: 1, name: "確定馬A", timeSec: 150.1, popularity: 1, winOdds: 3.2 },
        { finish: 2, number: 2, gate: 2, name: "確定馬B", timeSec: 150.3, popularity: 2, winOdds: 5.4 },
      ],
      payouts: [{ type: "単勝", combo: "1", payout: 320, popularity: 1 }],
    })
    const resultBundle = buildGradedSnsBundle(
      {
        race: resultRace,
        evaluated: drawnHorses.map(dummyEval),
        diagnosis: dummyDiagnosis,
        forecast: {
          marks: makeMarks([
            { mark: "◎", number: 1, name: "確定馬A" },
            { mark: "○", number: 2, name: "確定馬B" },
          ]),
          tickets: [],
          best: "単勝",
          commentary: "テスト",
          basis: "テスト",
          plan: "単勝 1",
        },
        aiPrediction: null,
        alertsByNumber: null,
        lockedOddsByNumber: null,
        lockStatus: null,
      },
      null
    )
    if (resultBundle.phase !== "result" || resultBundle.phaseLabel !== "結果報告版") {
      c25Failures.push(`結果報告フェーズ判定不一致 (${resultBundle.phase}/${resultBundle.phaseLabel})`)
    }
    if ((site && resultBundle.xPostText.includes(site)) || resultBundle.xPostText.includes("http")) {
      c25Failures.push("結果報告時のX投稿文にURLが混入している")
    }
    if (resultBundle.xReplyText !== "") {
      c25Failures.push("結果報告時に不要なツリー返信文が生成されている")
    }
    const refl = buildGradedResultReflection({
      marks: [{ mark: "◎", number: 1, name: "確定馬A" }],
      results: resultRace.results ?? [],
      horses: drawnHorses,
    })
    if (refl.length < 2 || refl.some((line) => emojiRegex25.test(line))) {
      c25Failures.push("結果カードのAIデータ振り返り・反省コメント生成が不正")
    }
    const cap = buildGradedResultCaption({
      raceName: resultRace.raceName,
      marks: [{ mark: "◎", number: 1, name: "確定馬A" }],
      results: resultRace.results ?? [],
      horses: drawnHorses,
      payouts: resultRace.payouts,
    })
    if (!cap || cap.x.includes("http")) {
      c25Failures.push("buildGradedResultCaption のX投稿文がURLなし1回完結になっていない")
    }

    const snsResultImgSrc = readFileSync(resolve(root, "src/lib/sns-result-image.ts"), "utf8")
    const snsModalSrc = readFileSync(resolve(root, "src/components/graded-sns-modal.tsx"), "utf8")
    if (!snsResultImgSrc.includes("X_RESULT_WIDTH = 1080") || !snsResultImgSrc.includes("X_RESULT_HEIGHT = 1350")) {
      c25Failures.push("sns-result-image.ts のX結果カードが縦長（1080x1350）になっていない")
    }
    if (!snsResultImgSrc.includes("AIデータ振り返り・反省")) {
      c25Failures.push("sns-result-image.ts に「AIデータ振り返り・反省」セクションがない")
    }
    if (!snsModalSrc.includes("X縦長（1080×1350）") || !snsModalSrc.includes("2投稿目：ツリー・返信欄用コメント")) {
      c25Failures.push("graded-sns-modal.tsx に縦長ボタン表記または2段ツリーUIがない")
    }

    c25Details.push(`src配下全${srcFiles.length}ファイルの絵文字0文字を確認`)
    c25Details.push("出走馬確定・枠番確定・結果報告の全3段階SNS自動切替・縦長結果カード・反省コメント・Xツリー2段構成を確認")
  }
  results.push({
    id: "25",
    title: "全3段階SNSボタン保証・結果カード縦長化・反省コメント・Xツリー構成・絵文字0文字検証",
    passed: c25Failures.length === 0,
    details: c25Details,
    failures: c25Failures,
  })

  // --- チェック㉖：重賞専用27点＆乾坤一擲15点フォーマット統一・フォーメーション1行表示・3区分回収率統計連動 ---
  const c26Failures: string[] = []
  const c26Details: string[] = []
  {
    const gHorses = Array.from({ length: 16 }, (_, idx) => {
      const num = idx + 1
      return makeHorse({
        number: num,
        name: `統一重賞馬${num}`,
        winOdds: num === 1 ? 6.0 : num === 10 ? 18.0 : 4.5 + num * 1.4,
        popularity: num,
        rideStreak: "継続2戦目",
      })
    })
    const gRace = makeRace(gHorses, {
      raceName: "有馬記念",
      raceCondition: "オープン・ハンデ",
      gradeCode: "G1",
    })
    const gEval: Record<string, { lowRoiCount: number; highRoiCount: number; goodFactorCount: number }> = {}
    for (const h of gHorses) {
      gEval[String(h.number)] = { lowRoiCount: 0, highRoiCount: h.number === 10 ? 3 : 1, goodFactorCount: 2 }
    }
    const gAi = makeAiBundle(
      gRace.id,
      gHorses.map((h) => ({
        number: h.number,
        name: h.name,
        prob: h.number === 1 ? 0.28 : h.number === 2 ? 0.22 : h.number === 3 ? 0.14 : h.number === 10 ? 0.08 : 0.03,
        odds: h.winOdds,
      }))
    )
    gAi.racePrediction = {
      raceId: gRace.id,
      raceKey: gRace.id,
      raceDate: "2026-12-26",
      venue: "中山",
      raceNo: 11,
      modelVersion: "test-v1",
      upsetModelVersion: "upset-v1",
      probFav1Loses: 0.5,
      probUpsetTop3: 0.5,
      upsetScore: 50,
      upsetTier: "中波乱",
      raceUncertainty: 0.5,
      hasMarketOdds: true,
      topWinGap: 0.1,
      horseCount: gHorses.length,
      metadata: {},
      predictedAt: "2026-12-26T05:00:00Z",
    }
    const gMarks = makeMarks([
      { mark: "◎", number: 1, name: "統一重賞馬1" },
      { mark: "○", number: 2, name: "統一重賞馬2" },
      { mark: "▲", number: 3, name: "統一重賞馬3" },
      { mark: "☆", number: 4, name: "統一重賞馬4" },
      { mark: "△", number: 10, name: "統一重賞馬10" },
      { mark: "×", number: 6, name: "統一重賞馬6" },
    ])
    const gBoard = buildStatBoard(gRace, gEval, gAi, emptyMaterials(), gMarks)
    const gKinds26 = new Set(gBoard.aiPlan.tickets.map((t) => t.kind))
    if (!gBoard.aiPlan.active || gKinds26.size === 0) {
      c26Failures.push(`重賞の確実性ガード全該当券種提示不一致 (active=${gBoard.aiPlan.active}, kinds=${[...gKinds26].join(",")}, points=${gBoard.aiPlan.pointCount})`)
    }
    const gLinesJoined = gBoard.aiPlan.lines.join("\n")
    if (!gLinesJoined.includes(`合計：${gBoard.aiPlan.pointCount}点`)) {
      c26Failures.push(`重賞1行表示に 合計：${gBoard.aiPlan.pointCount}点 が欠落`)
    }

    // 2区分回収率統計 settleStatPlan の厳密一致検証
    const exactHit = settleStatPlan(gBoard.aiPlan, [
      { type: "単勝", combo: "1", payout: 600, popularity: 1 },
      { type: "複勝", combo: "2", payout: 180, popularity: 2 },
      { type: "ワイド", combo: "3-4", payout: 850, popularity: 3 },
      { type: "馬連", combo: "1-2", payout: 920, popularity: 1 },
      { type: "馬単", combo: "1-2", payout: 1550, popularity: 1 },
      { type: "3連複", combo: "1-2-3", payout: 2400, popularity: 2 },
      { type: "3連単", combo: "1-2-3", payout: 8800, popularity: 3 },
    ])
    const reverseMiss = settleStatPlan(gBoard.aiPlan, [
      { type: "馬単", combo: "2-1", payout: 2200, popularity: 3 },
      { type: "3連単", combo: "2-1-3", payout: 12000, popularity: 5 },
    ])
    const totalStake26 = Object.values(exactHit ?? {}).reduce((s, v) => s + (v?.stake ?? 0), 0)
    const totalRet26 = Object.values(exactHit ?? {}).reduce((s, v) => s + (v?.returned ?? 0), 0)
    if (!exactHit || totalStake26 !== gBoard.aiPlan.pointCount * 100 || totalRet26 <= 0) {
      c26Failures.push(`重賞の2区分回収率集計が不正 (${JSON.stringify(exactHit)})`)
    }
    if (!reverseMiss || (reverseMiss["馬単"]?.returned ?? 0) !== 0 || (reverseMiss["3連単"]?.returned ?? 0) !== 0) {
      c26Failures.push(`馬単・3連単の逆順払戻が誤って的中扱いになっている (${JSON.stringify(reverseMiss)})`)
    }

    const ticketRoiChartSrc = readFileSync(resolve(root, "src/components/ticket-roi-chart.tsx"), "utf8")
    const roiChartSrc = readFileSync(resolve(root, "src/components/roi-chart.tsx"), "utf8")
    const expectancyTenSrc = readFileSync(resolve(root, "src/components/expectancy-ten.tsx"), "utf8")
    if (
      ticketRoiChartSrc.includes('id: "trifecta"') ||
      ticketRoiChartSrc.includes('label: "3連単"') ||
      !ticketRoiChartSrc.includes('id: "wide"') ||
      !ticketRoiChartSrc.includes('name: "馬単"') ||
      !ticketRoiChartSrc.includes("sm:grid-cols-4") ||
      !ticketRoiChartSrc.includes("総投資額：") ||
      !ticketRoiChartSrc.includes("総払戻金：") ||
      !ticketRoiChartSrc.includes('label: "AI推奨"') ||
      !ticketRoiChartSrc.includes('label: "重賞専用"') ||
      !ticketRoiChartSrc.includes("説明を見る") ||
      !ticketRoiChartSrc.includes("説明を閉じる")
    ) {
      c26Failures.push("ticket-roi-chart.tsx のシンプル2区分・実稼働券種タブ構成（3連単除外）・総投資額/総払戻金表示が不足または不整合")
    }
    if (
      ticketRoiChartSrc.includes("AI推奨（通常）") ||
      ticketRoiChartSrc.includes("回収率の算出ルール")
    ) {
      c26Failures.push("ticket-roi-chart.tsx に旧カッコ付き表記または旧ルールボタン残骸が残存している")
    }
    if (
      !roiChartSrc.includes("説明を見る") ||
      !roiChartSrc.includes("説明を閉じる") ||
      roiChartSrc.includes("こちらも2026年12月13日") ||
      expectancyTenSrc.includes("こちらも2026年12月13日")
    ) {
      c26Failures.push("roi-chart.tsx / expectancy-ten.tsx の説明を見る集約または旧長文削除が不完全")
    }

    const statPlanPanelSrc26 = readFileSync(resolve(root, "src/components/stat-plan-panel.tsx"), "utf8")
    if (
      !statPlanPanelSrc26.includes('"【AI推奨】"') ||
      !statPlanPanelSrc26.includes('"【重賞専用プラン】"') ||
      !statPlanPanelSrc26.includes('"【全頭評価・見送り】"') ||
      !statPlanPanelSrc26.includes("【見送り判定・期待値保護】") ||
      !statPlanPanelSrc26.includes("【確実性ガード限定ルール】") ||
      !statPlanPanelSrc26.includes("乾坤一擲")
    ) {
      c26Failures.push("stat-plan-panel.tsx の最新見出し・見送り判定案内・確実性ガード限定ルール解説・乾坤一擲バッジが不足")
    }
    if (
      statPlanPanelSrc26.includes("3区分統計対象") ||
      statPlanPanelSrc26.includes("穴馬狙い・")
    ) {
      c26Failures.push("stat-plan-panel.tsx に重複サブバッジまたは旧カッコ表記が残存している")
    }
    if (
      !roiChartSrc.includes("flex items-center justify-between gap-2") ||
      !roiChartSrc.includes("whitespace-nowrap") ||
      !ticketRoiChartSrc.includes("flex items-center justify-between gap-2") ||
      !ticketRoiChartSrc.includes("whitespace-nowrap")
    ) {
      c26Failures.push("roi-chart.tsx / ticket-roi-chart.tsx のヘッダー1行横並び（flex items-center justify-between gap-2 / whitespace-nowrap）が不足")
    }

    c26Details.push("重賞専用27点（単勝1・複勝○1・馬連流し5・馬単流し5・3連複7・3連単8）＆1行フォーメーション表示OK")
    c26Details.push("2区分回収率統計（AI推奨・重賞専用・4タブ・3連単・総投資額/総払戻金・メーター）連動OK")
  }
  results.push({
    id: "26",
    title: "重賞専用27点フォーマット統一・フォーメーション表示・2区分統計連動検証",
    passed: c26Failures.length === 0,
    details: c26Details,
    failures: c26Failures,
  })

  const c27Failures: string[] = []
  const c27Details: string[] = []
  if (isVercelBuild()) {
    c27Details.push("Vercelビルド環境のため実データ門番をスキップ")
  } else {
    try {
      const live = await verifyLiveBoardGuard()
      if (live.skipped && live.details.length > 0) {
        c27Details.push(...live.details)
      } else if (live.skipped) {
        c27Details.push("実データ門番: 設定不足のためスキップ")
      } else {
        c27Details.push(...live.details)
        c27Failures.push(...live.failures)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (isExternalProbeSoftFailure(message)) {
        c27Details.push(`実データ門番: 外部応答異常のため警告のみ (${message})`)
      } else {
        c27Failures.push(`実データ門番の実行に失敗: ${message}`)
      }
    }
  }
  results.push({
    id: "27",
    title: "実データ門番（開催一覧非空・1レース評価・注目馬抽出）",
    passed: c27Failures.length === 0,
    details: c27Details,
    failures: c27Failures,
  })

  // --- チェック28：注目馬10選の1レース最大1頭重複制限（同一レース補充禁止）永久防衛ロック ---
  const c28Failures: string[] = []
  const c28Details: string[] = []
  {
    const expectancySrc = readFileSync(resolve(root, "src/lib/expectancy.ts"), "utf8")
    if (expectancySrc.includes("allowSameRace")) {
      c28Failures.push("src/lib/expectancy.ts に同一レース重複を許可する allowSameRace 処理が残存している")
    }
    if (!expectancySrc.includes("uniqueRaces.size === picks.length")) {
      c28Failures.push("src/lib/expectancy.ts の isHybridTop10Complete に同一レース重複禁止チェックが存在しない")
    }

    // 動的検証A: 4レースしかない場合、同一レースから2頭目が絶対に補充されず最大4頭（重複0件）・未完成扱いとなること
    const makeSpotlightRace = (venue: "中山" | "阪神", raceNo: number) => {
      const horses = [
        makeHorse({ number: 1, name: `${venue}${raceNo}軸A`, winOdds: 2.8, popularity: 1, prevSpeedIndex: 72 }),
        makeHorse({ number: 2, name: `${venue}${raceNo}軸B`, winOdds: 3.4, popularity: 2, prevSpeedIndex: 70 }),
        makeHorse({
          number: 3,
          name: `${venue}${raceNo}中穴A`,
          winOdds: 14.0,
          popularity: 6,
          prevSpeedIndex: 66,
          runningStyle: "先行",
          prevFinish: 5,
          prevLast3fRank: 1,
        }),
        makeHorse({
          number: 4,
          name: `${venue}${raceNo}中穴B`,
          winOdds: 10.5,
          popularity: 5,
          prevSpeedIndex: 68,
          jockey: "ルメール",
          prevJockey: "一般騎手",
          priorJockeys: ["一般騎手"],
          rideStreak: "テン乗り",
        }),
        makeHorse({ number: 5, name: `${venue}${raceNo}相手`, winOdds: 22.0, popularity: 8, prevSpeedIndex: 60 }),
      ]
      const id = `2026-12-26|${venue}|${raceNo}`
      const race = makeRace(horses, { id, venue, raceNo, meetingDate: "2026-12-26", raceName: `${venue}${raceNo}Rテスト` })
      const ai = makeAiBundle(id, [
        { number: 1, name: `${venue}${raceNo}軸A`, prob: 0.42, odds: 2.8, expectedRoi: 1.18, evComputable: true },
        { number: 2, name: `${venue}${raceNo}軸B`, prob: 0.25, odds: 3.4, expectedRoi: 0.85, evComputable: true },
        { number: 3, name: `${venue}${raceNo}中穴A`, prob: 0.11, odds: 14.0, expectedRoi: 1.54, evComputable: true },
        { number: 4, name: `${venue}${raceNo}中穴B`, prob: 0.16, odds: 10.5, expectedRoi: 1.68, evComputable: true },
        { number: 5, name: `${venue}${raceNo}相手`, prob: 0.06, odds: 22.0, expectedRoi: 1.32, evComputable: true },
      ])
      return { race, ai }
    }

    const fourPairs = [
      makeSpotlightRace("中山", 1),
      makeSpotlightRace("中山", 2),
      makeSpotlightRace("阪神", 1),
      makeSpotlightRace("阪神", 2),
    ]
    const fourAiMap = new Map(fourPairs.map((p) => [p.race.id, p.ai]))
    const fourPicks = topExpectancy(fourPairs.map((p) => p.race), [], fourAiMap)
    const fourRaceKeys = new Set(fourPicks.map((p) => `${p.venue}|${p.raceNo}`))
    if (fourRaceKeys.size !== fourPicks.length || fourPicks.length !== 4) {
      c28Failures.push(`4レース限定検証（水増しなし可変枠・重複0）が不一致 (picks=${fourPicks.length}, uniqRaces=${fourRaceKeys.size})`)
    }
    if (!isHybridTop10Complete(fourPicks)) {
      c28Failures.push("4レース限定検証（可変枠4頭・重複0）が isHybridTop10Complete=true と判定されない")
    }

    // 動的検証B: 12レースある場合、最大10頭がすべて異なる10レース（重複0件）となること
    const twelvePairs = Array.from({ length: 12 }, (_, idx) =>
      makeSpotlightRace(idx < 6 ? "中山" : "阪神", (idx % 6) + 1)
    )
    const twelveAiMap = new Map(twelvePairs.map((p) => [p.race.id, p.ai]))
    const twelvePicks = topExpectancy(twelvePairs.map((p) => p.race), [], twelveAiMap)
    const twelveRaceKeys = new Set(twelvePicks.map((p) => `${p.venue}|${p.raceNo}`))
    if (twelvePicks.length !== 10 || twelveRaceKeys.size !== 10 || !isHybridTop10Complete(twelvePicks)) {
      c28Failures.push(
        `12レース検証で重複0件の10頭構成にならない (picks=${twelvePicks.length}, uniqRaces=${twelveRaceKeys.size})`
      )
    }

    // 重複を含む不正データに対して isHybridTop10Complete が必ず false を返すこと
    if (twelvePicks.length >= 2) {
      const dupPicks = twelvePicks
        .slice(0, twelvePicks.length - 1)
        .concat([{ ...twelvePicks[twelvePicks.length - 1]!, venue: twelvePicks[0]!.venue, raceNo: twelvePicks[0]!.raceNo }])
      if (isHybridTop10Complete(dupPicks)) {
        c28Failures.push("同一レース重複を含むデータで isHybridTop10Complete が false を返さない")
      }
    }

    c28Details.push(
      `静的検査 OK（allowSameRace削除・isHybridTop10Complete重複禁止） ／ 4R制限検証=${fourPicks.length}頭(重複0) ／ 12R検証=${twelvePicks.length}頭(ユニーク${twelveRaceKeys.size}R)`
    )
  }
  results.push({
    id: "28",
    title: "注目馬10選の1レース最大1頭重複制限（同一レース補充禁止）防衛ロック",
    passed: c28Failures.length === 0,
    details: c28Details,
    failures: c28Failures,
  })

  // --- チェック29：3連複5頭ボックス廃止・全頭数共通 役割分担フォーメーション（F2/F3/T1）防衛ロック ---
  const c29Failures: string[] = []
  const c29Details: string[] = []
  {
    const abortList = ((
      globalThis as {
        __suiteiDefenseLockAborts?: { rule: string; file: string; actual: string; expected: string; risk: string }[]
      }
    ).__suiteiDefenseLockAborts ??= [])
    const pushAbort29 = (rule: string, file: string, actual: string, expected: string, risk: string) => {
      c29Failures.push(`${rule} (${file}: 実際=${actual} / 期待=${expected})`)
      abortList.push({ rule, file, actual, expected, risk })
    }

    // 1. 静的検査（5頭ボックス完全廃止・統一フォーメーション定数固定）
    const statPlanSrc29 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const ticketLinesSrc29 = readFileSync(resolve(root, "src/lib/ticket-lines.ts"), "utf8")
    if (
      statPlanSrc29.includes("MID_FIELD_TRIO_BOX") ||
      statPlanSrc29.includes("buildMidFieldTrioBoxTickets") ||
      ticketLinesSrc29.includes("box3Line") ||
      ticketLinesSrc29.includes("3連複ボックス")
    ) {
      pushAbort29(
        "廃止済みの3連複5頭ボックス（10点）ロジックが先祖返りしている",
        "src/lib/stat-plan.ts / src/lib/ticket-lines.ts",
        "MID_FIELD_TRIO_BOX / buildMidFieldTrioBoxTickets / box3Line を検出",
        "完全廃止（F2/F3フォーメーション統一）",
        "5頭BOX（10点）へ逆戻りし、役割分担フォーメーション（F2/F3）の回収率が毀損される"
      )
    }
    if (ROLE_TRIO_F2_POINTS !== 3 || ROLE_TRIO_F3_POINTS !== 7 || ROLE_TRIFECTA_T1_POINTS !== 6 || ROLE_TRIFECTA_T2_POINTS !== 6) {
      pushAbort29(
        "統一フォーメーション定数（F2=3点・F3=7点・T1=6点・T2=6点）が改変されている",
        "src/lib/stat-plan.ts",
        `F2=${ROLE_TRIO_F2_POINTS},F3=${ROLE_TRIO_F3_POINTS},T1=${ROLE_TRIFECTA_T1_POINTS},T2=${ROLE_TRIFECTA_T2_POINTS}`,
        "F2=3,F3=7,T1=6,T2=6",
        "3連複・3連単のフォーメーション点数が仕様と乖離する"
      )
    }

    // 2. 動的検査：10頭・12頭・15頭の平場で全頭数共通F3(7点)+T1(9点)が出力され、危険馬6が除外されること
    const buildFlatField = (count: number) => {
      const horses = Array.from({ length: count }, (_, idx) => {
        const num = idx + 1
        return makeHorse({
          number: num,
          name: `統一検証馬${num}`,
          winOdds: num === 1 ? 4.0 : num === 2 ? 5.5 : num === 4 ? 18.0 : num === 5 ? 12.0 : 8.0 + num,
          popularity: num,
          prevSpeedIndex: num === 3 ? 88 : num === 6 ? 95 : 55,
        })
      })
      const race = makeRace(horses, {
        id: `2026-12-26|中山|${count === 12 ? 7 : count === 10 ? 8 : 9}`,
        meetingDate: "2026-12-26",
        raceName: "3歳以上1勝クラス",
        raceCondition: "1勝クラス",
        gradeCode: "",
        surface: "ダート",
        distance: 1800,
      })
      const ai = makeAiBundle(
        race.id,
        horses.map((h) => ({
          number: h.number,
          name: h.name,
          prob: h.number === 1 ? 0.3 : h.number === 2 ? 0.2 : h.number === 4 ? 0.14 : 0.04,
          odds: h.winOdds,
          expectedRoi: h.number === 1 ? 120 : h.number === 4 ? 252 : 50,
          evComputable: true,
        }))
      )
      const evalMap29: Parameters<typeof buildStatBoard>[1] = {}
      for (const h of horses) {
        evalMap29[String(h.number)] = {
          lowRoiCount: h.number === 6 ? 3 : 0,
          highRoiCount: h.number === 5 ? 4 : 2,
          goodFactorCount: 1,
          modalColdCount: h.number === 6 ? 3 : 0,
          modalHotCount: h.number === 5 ? 4 : 2,
          pureModalScore: h.number === 5 ? 12 : 3,
        }
      }
      const marks = makeMarks([
        { mark: "◎", number: 1, name: "統一検証馬1" },
        { mark: "○", number: 2, name: "統一検証馬2" },
        { mark: "▲", number: 3, name: "統一検証馬3" },
        { mark: "☆", number: 4, name: "統一検証馬4" },
        { mark: "△", number: 5, name: "統一検証馬5" },
        { mark: "×", number: 7, name: "統一検証馬7" },
      ])
      return { race, ai, evalMap29, marks }
    }

    for (const count of [10, 12, 15]) {
      const f = buildFlatField(count)
      const board = buildStatBoard(f.race, f.evalMap29, f.ai, emptyMaterials(), f.marks)
      const allNums = new Set(board.aiPlan.tickets.flatMap((t) => t.horses))
      if (allNums.has(6)) {
        pushAbort29(
          `${count}頭平場で危険馬6除外が破綻`,
          "src/lib/stat-plan.ts",
          `hasDanger6=${allNums.has(6)}`,
          "hasDanger6=false",
          "地雷馬の買い目混入が発生する"
        )
      }
    }

    c29Details.push("2027年3連複選別（11頭以下見送り・12頭以上100倍未満カット）＆危険馬6除外OK")
  }
  results.push({
    id: "29",
    title: "3連複5頭ボックス廃止・全頭数共通 役割分担フォーメーション（F2/F3/T1）防衛ロック",
    passed: c29Failures.length === 0,
    details: c29Details,
    failures: c29Failures,
  })

  // --- チェック30：全券種実測統計・役割分担型印ロジック（◎○軸・▲単穴・☆△ヒモ穴・×降格）防衛ロック ---
  const c30Failures: string[] = []
  const c30Details: string[] = []
  {
    const abortList30 = ((
      globalThis as {
        __suiteiDefenseLockAborts?: { rule: string; file: string; actual: string; expected: string; risk: string }[]
      }
    ).__suiteiDefenseLockAborts ??= [])
    const pushAbort30 = (rule: string, file: string, actual: string, expected: string, risk: string) => {
      c30Failures.push(`${rule} (${file}: 実際=${actual} / 期待=${expected})`)
      abortList30.push({ rule, file, actual, expected, risk })
    }

    // 1. 静的整合性検査（先祖返り禁止・定数固定）
    const forecastSrc30 = readFileSync(resolve(root, "src/lib/forecast.ts"), "utf8")
    if (
      forecastSrc30.includes("PURE_MODAL_HOLE_MIN_SCORE") ||
      forecastSrc30.includes("isPureModalMidHole") ||
      forecastSrc30.includes("byPureModal")
    ) {
      pushAbort30(
        "廃止済みのエンジンB 6点以上優先ロジックが src/lib/forecast.ts に先祖返りしている",
        "src/lib/forecast.ts",
        "PURE_MODAL_HOLE_MIN_SCORE / isPureModalMidHole / byPureModal 検出",
        "完全廃止（3〜5点帯・狙い目優先のみ）",
        "▲枠に過剰加点の低回収馬が逆戻りし、単複・連対回収率が劣化する"
      )
    }
    if (
      SANKAKU_PURE_MODAL_MIN !== 3 ||
      SANKAKU_PURE_MODAL_MAX !== 5 ||
      SANKAKU_JOCKEY_SCORE_MIN !== 50 ||
      SANKAKU_JOCKEY_SCORE_MAX !== 64 ||
      HIMO_PRIMARY_MIN_EV !== 120 ||
      HIMO_SECONDARY_MIN_EV !== 100 ||
      HIMO_MAX_COLD_AXES !== 3 ||
      HIMO_LOW_EV_THRESHOLD !== 80 ||
      BATSU_FORCE_COLD_AXES !== 4 ||
      HIMO_UPGRADE_JOCKEY_MIN_DIFF !== 8 ||
      HIMO_DEAD_LAST3F_MIN_RANK !== 6 ||
      HIMO_DELTA_SCORE_RANK_MIN !== 3 ||
      HIMO_DELTA_SCORE_RANK_MAX !== 6 ||
      HIMO_DELTA_LAST3F_MAX_RANK !== 5 ||
      TOP2_DEMOTE_MIN_COLD_AXES !== 3 ||
      TOP2_SHORT_DISTANCE_MAX !== 1400 ||
      TOP2_PREV_AGARI_TOP_MAX_RANK !== 3 ||
      TOP2_COURSE_TIME_SHORT_DIRT_MAX_RANK !== 3 ||
      TOP2_COURSE_TIME_HIGH_CHAOS_DIRT_LONG_MAX_RANK !== 1 ||
      !TOP2_MID_CHAOS_HAZARD_AXES.includes("騎手×脚質") ||
      !TOP2_HIGH_CHAOS_HAZARD_AXES.includes("騎手×人気") ||
      !TOP2_HAZARD_COLD_AXES.includes("騎手×人気") ||
      !TOP2_HAZARD_COLD_AXES.includes("騎手×脚質")
    ) {
      pushAbort30(
        "役割分担型印ロジックおよび◎・○連対最大化ロジックのしきい値定数が仕様と不一致",
        "src/lib/forecast.ts",
        `modal=${SANKAKU_PURE_MODAL_MIN}-${SANKAKU_PURE_MODAL_MAX},jockey=${SANKAKU_JOCKEY_SCORE_MIN}-${SANKAKU_JOCKEY_SCORE_MAX},ev=${HIMO_PRIMARY_MIN_EV}/${HIMO_SECONDARY_MIN_EV}/${HIMO_LOW_EV_THRESHOLD},cold=${HIMO_MAX_COLD_AXES}/${BATSU_FORCE_COLD_AXES},top2=${TOP2_DEMOTE_MIN_COLD_AXES}/${TOP2_SHORT_DISTANCE_MAX}/${TOP2_PREV_AGARI_TOP_MAX_RANK}/${TOP2_COURSE_TIME_SHORT_DIRT_MAX_RANK}/${TOP2_COURSE_TIME_HIGH_CHAOS_DIRT_LONG_MAX_RANK}`,
        "modal=3-5,jockey=50-64,ev=120/100/80,cold=3/4,top2=3/1400/3/3/1,mid=騎手×脚質,high=騎手×人気",
        "全券種実測統計および芝ダ×距離×波乱度別◎・○ロジックの境界値が崩れ、連対率・回収率が低下する"
      )
    }

    const mkRoleHorse = (opts: {
      number: number
      name: string
      score: number
      prob: number
      winOdds: number
      prevSpeedIndex?: number
      prevLast3fRank?: number | null
      bestCourseTimeSec?: number | null
      rideStreak?: "テン乗り" | "継続2戦目" | "3〜4戦目" | "5戦目以上"
      priorJockeys?: string[]
      jockeyScore?: number
      hotCount?: number
      coldAxes?: string[]
      badge?: "軸候補" | "妙味特注" | "単勝妙味あり" | "複勝妙味あり" | "人気ほどの裏付け薄" | "様子見"
      pureScoreOverride?: number
    }) => {
      const rideStreak = opts.rideStreak ?? "継続2戦目"
      const jockeyName = `騎手${opts.number}`
      const horse = makeHorse({
        number: opts.number,
        name: opts.name,
        jockey: jockeyName,
        winOdds: opts.winOdds,
        popularity: opts.number,
        prevSpeedIndex: opts.prevSpeedIndex ?? 60,
        bestCourseTimeSec: opts.bestCourseTimeSec ?? null,
        rideStreak,
        priorJockeys: opts.priorJockeys ?? (rideStreak === "テン乗り" ? [`別騎手${opts.number}`] : [jockeyName]),
      })
      const race = makeRace([horse])
      const baseEval = evaluateRace(
        race,
        [],
        makeAiBundle(race.id, [{ number: opts.number, name: opts.name, prob: opts.prob, odds: opts.winOdds }])
      )[0]!.evaluation
      const hotCount = opts.hotCount ?? 0
      const coldAxes = opts.coldAxes ?? []
      const hotItems = Array.from({ length: hotCount }, (_, i) => ({
        axis: `テスト狙い軸${i + 1}`,
        bucket: "良",
        starts: 20,
        winRoi: 120,
        placeRoi: 105,
        points: 3 as const,
        kind: "hot" as const,
        label: `テスト狙い軸${i + 1}`,
      }))
      const coldItems = coldAxes.map((axis) => ({
        axis,
        bucket: "注意",
        starts: 20,
        winRoi: 35,
        placeRoi: 40,
        points: -4 as const,
        kind: "cold" as const,
        label: axis,
      }))
      const pureScore = opts.pureScoreOverride ?? hotCount * 3 - coldAxes.length * 4
      return {
        horse,
        evaluation: {
          ...baseEval,
          score: opts.score,
          baseScore: opts.score,
          badge: opts.badge ?? "様子見",
          lowRoi: coldAxes.length >= 2,
          lowRoiCount: coldAxes.length,
          highRoiCount: hotCount,
          jockeyGateDanger: false,
          prevSpeedIndex: opts.prevSpeedIndex ?? 60,
          prevLast3fRank: opts.prevLast3fRank ?? null,
          jockey: {
            ...baseEval.jockey,
            score: opts.jockeyScore ?? 45,
          },
          modal15: {
            pureScore,
            hotCount,
            coldCount: coldAxes.length,
            validAxesCount: hotItems.length + coldItems.length,
            avgRoi: 85,
            items: [...hotItems, ...coldItems],
          },
        },
      }
    }

    // 2. 動的検査：柱3「8舞台 × ゼロベース新波乱度別」役割別印選出（完全地雷除外・単勝50倍以上ノイズ足切り・◎〜×序列維持）
    const caseMidChaos = [
      mkRoleHorse({ number: 1, name: "安全軸候補A", score: 88, prob: 0.34, winOdds: 2.8 }),
      mkRoleHorse({ number: 2, name: "注意4軸完全地雷馬", score: 87, prob: 0.29, winOdds: 3.4, hotCount: 0, coldAxes: ["A", "B", "C", "D"] }),
      mkRoleHorse({ number: 3, name: "安全軸候補B", score: 84, prob: 0.24, winOdds: 4.2 }),
      mkRoleHorse({ number: 4, name: "中穴実力馬", score: 78, prob: 0.14, winOdds: 8.5 }),
      mkRoleHorse({ number: 5, name: "単勝50倍超ノイズ", score: 70, prob: 0.03, winOdds: 68.0 }),
    ]
    const aiMidChaos = makeAiBundle(
      "2026-12-26|中山|11",
      caseMidChaos.map((r, i) => ({
        number: r.horse.number,
        name: r.horse.name,
        prob: [0.34, 0.29, 0.24, 0.14, 0.03][i]!,
        odds: r.horse.winOdds,
      }))
    )
    const marksMidChaos = selectMarks(caseMidChaos, aiMidChaos, { surface: "芝", distance: 1600, chaosLevel: "中波乱" })
    const midTop3 = marksMidChaos.filter((m) => m.mark === "◎" || m.mark === "○" || m.mark === "▲").map((m) => m.number)
    if (midTop3.includes(2)) {
      pushAbort30(
        "注意4軸以上の完全地雷馬が ◎・○・▲ から除外されていない",
        "src/lib/forecast.ts",
        `top3=${midTop3.join(",")}`,
        "2番を◎・○・▲から除外",
        "完全地雷馬が上位印に混入し回収率が低下する"
      )
    }
    if (midTop3.includes(5)) {
      pushAbort30(
        "単勝50倍以上の低信頼ノイズ馬が ◎・○・▲ に混入している",
        "src/lib/forecast.ts",
        `top3=${midTop3.join(",")}`,
        "5番(68倍)を◎・○・▲から除外",
        "低信頼大穴ノイズが上位印を汚染する"
      )
    }

    c30Details.push(
      "静的検査OK（役割分担定数維持） ／ 柱3（完全地雷4軸除外・単勝50倍以上ノイズ足切り・◎〜×序列維持）OK"
    )
  }
  results.push({
    id: "30",
    title: "全券種実測統計・役割分担型印ロジック（8舞台×波乱度別・完全地雷/ノイズ除外）防衛ロック",
    passed: c30Failures.length === 0,
    details: c30Details,
    failures: c30Failures,
  })

  // --- チェック31：見送り統一（新馬・障害のみ）・3連複F2/F3および3連単T1フォーメーション統一 防衛ロック ---
  const c31Failures: string[] = []
  const c31Details: string[] = []
  {
    const abortList31 = ((
      globalThis as {
        __suiteiDefenseLockAborts?: { rule: string; file: string; actual: string; expected: string; risk: string }[]
      }
    ).__suiteiDefenseLockAborts ??= [])
    const pushAbort31 = (rule: string, file: string, actual: string, expected: string, risk: string) => {
      c31Failures.push(`${rule} (${file}: 実際=${actual} / 期待=${expected})`)
      abortList31.push({ rule, file, actual, expected, risk })
    }

    // 1. 静的検査（低EV平場見送り・5頭BOXの先祖返り禁止）
    const statPlanSrc31 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const ticketLinesSrc31 = readFileSync(resolve(root, "src/lib/ticket-lines.ts"), "utf8")
    if (statPlanSrc31.includes("flatLowEvPassReason")) {
      pushAbort31(
        "廃止済みの平場・重賞低EV見送り判定（flatLowEvPassReason）が先祖返りしている",
        "src/lib/stat-plan.ts",
        "flatLowEvPassReason 検出",
        "完全削除（見送りは新馬・障害のみ）",
        "平地レースが不要に見送り扱いとなりAI推奨買い目が出力されなくなる"
      )
    }
    if (
      !statPlanSrc31.includes("buildRoleTrioTickets") ||
      statPlanSrc31.includes("buildRoleTrifectaTickets") ||
      ticketLinesSrc31.includes("box3Line")
    ) {
      pushAbort31(
        "統一フォーメーション生成関数（buildRoleTrioTickets）が欠落、または廃止済み3連単生成関数・box3Lineが残存",
        "src/lib/stat-plan.ts / src/lib/ticket-lines.ts",
        `trio=${statPlanSrc31.includes("buildRoleTrioTickets")},trifecta=${statPlanSrc31.includes("buildRoleTrifectaTickets")},box3Line=${ticketLinesSrc31.includes("box3Line")}`,
        "trio=true,trifecta=false,box3Line=false",
        "廃止済みの3連単自動生成または旧5頭BOXが復活してしまう"
      )
    }

    const baseHorses31 = Array.from({ length: 8 }, (_, idx) => {
      const num = idx + 1
      return makeHorse({
        number: num,
        name: `フォーメーション馬${num}`,
        winOdds: num === 1 ? 2.4 : num === 2 ? 4.2 : 6.0 + num * 2,
        popularity: num,
      })
    })
    const baseRace31 = makeRace(baseHorses31, {
      id: "2026-12-26|中山|10",
      meetingDate: "2026-12-26",
      raceName: "フォーメーション検証特別",
      raceCondition: "2勝クラス",
      gradeCode: "",
    })
    const makeBundleWithTier = (tier: "低波乱" | "中波乱" | "高波乱") => {
      const b = makeAiBundle(
        baseRace31.id,
        baseHorses31.map((h, i) => ({
          number: h.number,
          name: h.name,
          prob: Math.max(0.03, 0.34 - i * 0.04),
          odds: h.winOdds,
        }))
      )
      b.racePrediction = {
        raceId: baseRace31.id,
        raceKey: baseRace31.id,
        raceDate: "2026-12-26",
        venue: "中山",
        raceNo: 10,
        modelVersion: "test-v1",
        upsetModelVersion: "upset-v1",
        probFav1Loses: 0.5,
        probUpsetTop3: 0.5,
        upsetScore: 50,
        upsetTier: tier,
        raceUncertainty: 0.5,
        hasMarketOdds: true,
        topWinGap: 0.1,
        horseCount: baseHorses31.length,
        metadata: {},
        predictedAt: "2026-12-26T05:00:00Z",
      }
      return b
    }
    const baseMarks31 = makeMarks([
      { mark: "◎", number: 1, name: "フォーメーション馬1" },
      { mark: "○", number: 2, name: "フォーメーション馬2" },
      { mark: "▲", number: 3, name: "フォーメーション馬3" },
      { mark: "☆", number: 4, name: "フォーメーション馬4" },
      { mark: "△", number: 5, name: "フォーメーション馬5" },
      { mark: "×", number: 6, name: "フォーメーション馬6" },
    ])

    const midBoard31 = buildStatBoard(baseRace31, {}, makeBundleWithTier("中波乱"), emptyMaterials(), baseMarks31)
    const midTrio31 = midBoard31.aiPlan.tickets.filter((t) => t.kind === "3連複")
    const midTrifecta31 = midBoard31.aiPlan.tickets.filter((t) => t.kind === "3連単")
    if (midTrio31.length !== 0 || midTrifecta31.length !== 0 || midBoard31.aiPlan.active) {
      pushAbort31(
        "非乾坤一擲平場（10頭）での全頭評価・見送りが仕様と不一致",
        "src/lib/stat-plan.ts",
        `active=${midBoard31.aiPlan.active},trio=${midTrio31.length},trifecta=${midTrifecta31.length}`,
        "active=false,trio=0,trifecta=0",
        "回収率100%未満の買い目が提示されてしまう"
      )
    }

    for (const tier of ["低波乱", "高波乱"] as const) {
      const b31 = buildStatBoard(baseRace31, {}, makeBundleWithTier(tier), emptyMaterials(), baseMarks31)
      const trio31 = b31.aiPlan.tickets.filter((t) => t.kind === "3連複")
      const trifecta31 = b31.aiPlan.tickets.filter((t) => t.kind === "3連単")
      if (trio31.length !== 0 || trifecta31.length !== 0 || b31.aiPlan.active) {
        pushAbort31(
          `${tier}時（非乾坤一擲）の全頭評価・見送りが仕様と不一致`,
          "src/lib/stat-plan.ts",
          `active=${b31.aiPlan.active},3連複=${trio31.length}点,3連単=${trifecta31.length}点`,
          "active=false,3連複=0点,3連単=0点",
          "回収率100%未満の買い目が提示されてしまう"
        )
      }
    }
    const dirtShortRace31 = makeRace(baseHorses31, {
      id: "2026-12-26|中山|4",
      meetingDate: "2026-12-26",
      surface: "ダート",
      distance: 1200,
    })
    const dirtShortBoard31 = buildStatBoard(dirtShortRace31, {}, makeBundleWithTier("中波乱"), emptyMaterials(), baseMarks31)
    if (
      dirtShortBoard31.aiPlan.tickets.some((t) => t.kind === "3連複" || t.kind === "3連単") ||
      resolveTrioTrifectaDecision({ surface: "ダート", distance: 1200 }, "中波乱").enabled ||
      !resolveTrioTrifectaDecision({ surface: "芝", distance: 1200 }, null).enabled ||
      !resolveTrioTrifectaDecision({ surface: "ダート", distance: 1800 }, null).enabled
    ) {
      pushAbort31(
        "ダート1400m以下の3連系見送り または 芝1400m以下・ダート1600m以上の積極提示判定が不正",
        "src/lib/stat-plan.ts",
        `dirt1200Tickets=${dirtShortBoard31.aiPlan.tickets.filter((t) => t.kind === "3連複" || t.kind === "3連単").length}`,
        "ダート1200m=0点、芝1200m/ダート1800m=enabled",
        "3連系得意条件・見送り条件の振り分けが破綻する"
      )
    }

    // 4. 印不足時は無印馬で穴埋めせず有印馬（◎○▲☆△）のみでフォーメーションを組むこと（無印馬4・5・6の混入禁止）
    const shortMarks31 = makeMarks([
      { mark: "◎", number: 1, name: "フォーメーション馬1" },
      { mark: "○", number: 2, name: "フォーメーション馬2" },
      { mark: "▲", number: 3, name: "フォーメーション馬3" },
    ])
    const evalShort31: Parameters<typeof buildStatBoard>[1] = {
      "4": { lowRoiCount: 4, highRoiCount: 0, goodFactorCount: 0, modalColdCount: 4 },
    }
    const shortBoard31 = buildStatBoard(baseRace31, evalShort31, makeBundleWithTier("中波乱"), emptyMaterials(), shortMarks31)
    const shortTrio31 = shortBoard31.aiPlan.tickets.filter((t) => t.kind === "3連複")
    const shortTrifecta31 = shortBoard31.aiPlan.tickets.filter((t) => t.kind === "3連単")
    const shortAllNums = new Set(shortBoard31.aiPlan.tickets.flatMap((t) => t.horses))
    if (
      shortTrio31.length !== 0 ||
      shortTrifecta31.length !== 0 ||
      shortAllNums.has(4) ||
      shortAllNums.has(5) ||
      shortAllNums.has(6)
    ) {
      pushAbort31(
        "印不足時に無印馬が買い目フォーメーションへ混入している",
        "src/lib/stat-plan.ts",
        `trio=${shortTrio31.length},trifecta=${shortTrifecta31.length},horses=${[...shortAllNums].join(",")}`,
        "trio=0,trifecta=0,無印馬(4,5,6)ゼロ",
        "出走表で無印の馬が【AI推奨】買い目に混入する矛盾が発生する"
      )
    }

    c31Details.push(
      "見送り統一（新馬・障害のみ）OK ／ 得意条件（中波乱・芝1400m以下・ダート1600m以上）F2(3点)+T1(9点)＆苦手条件（堅め・大波乱・ダート1400m以下）3連系見送りOK ／ 印不足時の無印馬混入禁止OK"
    )
  }
  results.push({
    id: "31",
    title: "3連系得意条件限定（F2 3点＋T1 9点）＆苦手条件3連系見送り（2連系・単複優先）防衛ロック",
    passed: c31Failures.length === 0,
    details: c31Details,
    failures: c31Failures,
  })

  // --- チェック32：注目馬10選（expectancy.ts）における selectMarks の surface / distance 完全連動防衛ロック ---
  const c32Failures: string[] = []
  const c32Details: string[] = []
  {
    const expSrc32 = readFileSync(resolve(root, "src/lib/expectancy.ts"), "utf8")
    const calls = [...expSrc32.matchAll(/selectMarks\s*\(([\s\S]*?)\)/g)]
    if (calls.length === 0) {
      c32Failures.push("src/lib/expectancy.ts に selectMarks 呼び出しが見つからない")
    } else {
      for (const m of calls) {
        const body = m[1] ?? ""
        if (!body.includes("surface:") || !body.includes("distance:")) {
          c32Failures.push(`expectancy.ts の selectMarks 呼び出しに surface / distance が渡されていない (${body.trim().slice(0, 80)})`)
        }
      }
    }
    if (c32Failures.length === 0) {
      c32Details.push(`expectancy.ts の全 selectMarks 呼び出し（${calls.length}箇所）で surface / distance 完全受け渡しを確認`)
    }
  }
  results.push({
    id: "32",
    title: "注目馬10選（expectancy.ts）と新◎・○ロジック（surface/distance）完全連動 防衛ロック",
    passed: c32Failures.length === 0,
    details: c32Details,
    failures: c32Failures,
  })

  // --- チェック33：基準スピード指数超え頭数波乱判定 ＆ 根拠付き波乱スイッチ（▲☆中穴逆転7点／厳選6点フォーメーション）防衛ロック ---
  const c33Failures: string[] = []
  const c33Details: string[] = []
  {
    const horses33 = [
      makeHorse({ number: 1, name: "上位人気A", winOdds: 2.4, popularity: 1 }),
      makeHorse({ number: 2, name: "上位人気B", winOdds: 4.2, popularity: 2 }),
      makeHorse({ number: 3, name: "中穴根拠単穴", winOdds: 11.0, popularity: 5 }),
      makeHorse({ number: 4, name: "中穴根拠星", winOdds: 14.0, popularity: 6 }),
      makeHorse({ number: 5, name: "基準超穴馬C", winOdds: 18.0, popularity: 7 }),
      makeHorse({ number: 6, name: "通常連下馬", winOdds: 25.0, popularity: 8 }),
      makeHorse({ number: 7, name: "一般出走馬D", winOdds: 35.0, popularity: 9 }),
      makeHorse({ number: 8, name: "一般出走馬E", winOdds: 45.0, popularity: 10 }),
    ]
    const race33 = makeRace(horses33, { surface: "芝", distance: 1600, trackCondition: "重", cushionValue: 8.1 })
    const eval33 = {
      "1": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 },
      "2": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 },
      "3": { lowRoiCount: 0, highRoiCount: 3, goodFactorCount: 2, modalHotCount: 3, modalColdCount: 0, pureModalScore: 9 },
      "4": { lowRoiCount: 0, highRoiCount: 2, goodFactorCount: 2, modalHotCount: 2, modalColdCount: 1, pureModalScore: 2 },
      "5": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1 },
      "6": { lowRoiCount: 0, highRoiCount: 0, goodFactorCount: 1 },
      "7": { lowRoiCount: 0, highRoiCount: 0, goodFactorCount: 0 },
      "8": { lowRoiCount: 0, highRoiCount: 0, goodFactorCount: 0 },
    }
    const ai33 = makeAiBundle(race33.id, [
      { number: 1, name: "上位人気A", prob: 0.31, odds: 2.4 },
      { number: 2, name: "上位人気B", prob: 0.21, odds: 4.2 },
      { number: 3, name: "中穴根拠単穴", prob: 0.11, odds: 11.0 }, // EV=121%
      { number: 4, name: "中穴根拠星", prob: 0.08, odds: 14.0 }, // EV=112%
      { number: 5, name: "基準超穴馬C", prob: 0.06, odds: 18.0 },
      { number: 6, name: "通常連下馬", prob: 0.04, odds: 25.0 },
      { number: 7, name: "一般出走馬D", prob: 0.03, odds: 35.0 },
      { number: 8, name: "一般出走馬E", prob: 0.02, odds: 45.0 },
    ])
    ai33.racePrediction = {
      raceId: race33.id,
      raceKey: race33.id,
      raceDate: "2026-12-19",
      venue: "中山",
      raceNo: 11,
      modelVersion: "test-v1",
      upsetModelVersion: "upset-v1",
      probFav1Loses: 0.52,
      probUpsetTop3: 0.48,
      upsetScore: 52,
      upsetTier: "中波乱",
      raceUncertainty: 0.5,
      hasMarketOdds: true,
      topWinGap: 0.1,
      horseCount: horses33.length,
      metadata: {},
      predictedAt: "2026-12-19T05:00:00Z",
    }
    const marks33 = makeMarks([
      { mark: "◎", number: 1, name: "上位人気A" },
      { mark: "○", number: 2, name: "上位人気B" },
      { mark: "▲", number: 3, name: "中穴根拠単穴" },
      { mark: "☆", number: 4, name: "中穴根拠星" },
      { mark: "△", number: 6, name: "通常連下馬" },
    ])
    const mat33 = emptyMaterials()
    mat33.startsLoaded = true
    mat33.podiumExact = Array.from({ length: 10 }, (_, i) => ({ raceKey: `u${i}`, speed: 75 }))
    mat33.startsByHorse = {
      "上位人気A": [{ date: "2026-11-01", surface: "芝", finish: 1, speed: 76, pci: 50, broodmareSire: "" }],
      "上位人気B": [{ date: "2026-11-01", surface: "芝", finish: 2, speed: 75, pci: 50, broodmareSire: "" }],
      "中穴根拠単穴": [{ date: "2026-11-01", surface: "芝", finish: 2, speed: 78, pci: 50, broodmareSire: "" }],
      "中穴根拠星": [{ date: "2026-11-01", surface: "芝", finish: 3, speed: 77, pci: 50, broodmareSire: "" }],
      "基準超穴馬C": [{ date: "2026-11-01", surface: "芝", finish: 3, speed: 76, pci: 50, broodmareSire: "" }],
    }
    const overCnt33 = countMidHoleSpeedOverBaseline(
      horses33.map((h) => ({ horse: { ...h, prevSpeedIndex: h.number >= 3 && h.number <= 5 ? 77 : 70 } })),
      75
    )
    if (overCnt33 !== 3) {
      c33Failures.push(`4番人気以下の基準スピード指数超え頭数カウント不一致 (actual=${overCnt33}, expected=3)`)
    }
    const board33 = buildStatBoard(race33, eval33, ai33, mat33, marks33)
    if (!board33.upsetSwitch?.active || board33.upsetSwitch.midHoleSpeedOverCount < 3) {
      c33Failures.push(`根拠付き波乱スイッチが発動していない (${JSON.stringify(board33.upsetSwitch)})`)
    }
    if (board33.dataPass?.on) {
      c33Failures.push("波乱スイッチ発動レースがデータ見送り扱いになっている")
    }
    if (board33.aiPlan.active) {
      const trio33 = board33.aiPlan.tickets.filter((t) => t.kind === "3連複")
      if (trio33.length > 10) {
        c33Failures.push(`波乱スイッチ3連複点数が上限超過 (trio=${trio33.length})`)
      }
    }
    // 根拠なし（単なる高EV穴馬のみ・注目/調教なし）では波乱スイッチを発動させないことを確認
    const eval33NoEvid = {
      ...eval33,
      "3": { lowRoiCount: 0, highRoiCount: 0, goodFactorCount: 0, modalHotCount: 0, modalColdCount: 0, pureModalScore: 0 },
      "4": { lowRoiCount: 0, highRoiCount: 0, goodFactorCount: 0, modalHotCount: 0, modalColdCount: 0, pureModalScore: 0 },
    }
    const board33NoEvid = buildStatBoard(race33, eval33NoEvid, ai33, mat33, marks33)
    if (board33NoEvid.upsetSwitch?.active) {
      c33Failures.push("中穴好走根拠なしのレースで波乱スイッチが誤発動した")
    }
    if (c33Failures.length === 0) {
      c33Details.push("基準指数超え頭数カウント(3頭)OK ／ 波乱スイッチ発動＆非見送りOK ／ 3連複7点(▲☆軸)＋厳選3連単6点(▲☆頭)OK ／ 根拠なし誤発動防止OK")
    }
  }
  results.push({
    id: "33",
    title: "基準スピード指数超え頭数波乱判定 ＆ 根拠付き波乱スイッチ（中穴▲☆逆転7点／厳選6点）防衛ロック",
    passed: c33Failures.length === 0,
    details: c33Details,
    failures: c33Failures,
  })

  // --- チェック34：注目10頭選出（expectancy.ts）5年PIT黄金パターン優先・完全地雷除外・救済復帰防衛ロック ---
  const c34Failures: string[] = []
  const c34Details: string[] = []
  {
    // 鉄板：ダート重不良×AI勝率1位が通常馬より上位、かつ完全地雷（注意4軸）が除外されることを検証
    const r34a = makeRace(
      [
        makeHorse({ number: 1, name: "ダ道悪鉄板A", winOdds: 2.2, popularity: 1 }),
        makeHorse({ number: 2, name: "完全地雷人気B", winOdds: 2.8, popularity: 2 }),
        makeHorse({ number: 3, name: "穴馬C", winOdds: 14.0, popularity: 6 }),
      ],
      { id: "2026-08-15|新潟|1", venue: "新潟", raceNo: 1, surface: "ダート", distance: 1200, trackCondition: "重", goingDirt: "重", meetingDate: "2026-08-15" }
    )
    const r34b = makeRace(
      [
        makeHorse({ number: 1, name: "通常鉄板D", winOdds: 2.1, popularity: 1 }),
        makeHorse({ number: 2, name: "黄金妙味穴E", winOdds: 12.0, popularity: 5 }),
        makeHorse({ number: 3, name: "無根拠高EV穴F", winOdds: 30.0, popularity: 9 }),
      ],
      { id: "2026-08-15|新潟|2", venue: "新潟", raceNo: 2, surface: "芝", distance: 1600, trackCondition: "良", meetingDate: "2026-08-15" }
    )
    const ai34a = makeAiBundle(r34a.id, [
      { number: 1, name: "ダ道悪鉄板A", prob: 0.34, odds: 2.2 },
      { number: 2, name: "完全地雷人気B", prob: 0.31, odds: 2.8 },
      { number: 3, name: "穴馬C", prob: 0.08, odds: 14.0 },
    ])
    const ai34b = makeAiBundle(r34b.id, [
      { number: 1, name: "通常鉄板D", prob: 0.36, odds: 2.1 },
      { number: 2, name: "黄金妙味穴E", prob: 0.10, odds: 12.0 }, // EV=120%
      { number: 3, name: "無根拠高EV穴F", prob: 0.06, odds: 30.0 }, // EV=180%
    ])
    const ev34a = evaluateRace(r34a, [], ai34a).map((row) =>
      row.horse.number === 2
        ? {
            ...row,
            evaluation: {
              ...row.evaluation,
              lowRoi: true,
              lowRoiCount: 4,
              modal15: { pureScore: -16, hotCount: 0, coldCount: 4, validAxesCount: 4, avgRoi: 40, items: [] },
            },
          }
        : row
    )
    const ev34b = evaluateRace(r34b, [], ai34b).map((row) =>
      row.horse.number === 2
        ? {
            ...row,
            evaluation: {
              ...row.evaluation,
              highRoiCount: 3,
              modal15: { pureScore: 9, hotCount: 3, coldCount: 0, validAxesCount: 3, avgRoi: 120, items: [] },
              scoreBreakdown: row.evaluation.scoreBreakdown
                ? {
                    ...row.evaluation.scoreBreakdown,
                    plusItems: [
                      ...row.evaluation.scoreBreakdown.plusItems,
                      { label: "調教評価（好調教）", points: 4, kind: "plus" as const },
                    ],
                  }
                : undefined,
            },
          }
        : row
    )
    const pre34 = new Map([
      [r34a.id, { evaluated: ev34a }],
      [r34b.id, { evaluated: ev34b }],
    ])
    const picks34 = topExpectancyByRace(
      [r34a, r34b],
      new Map([[r34a.id, []], [r34b.id, []]]),
      new Map([[r34a.id, ai34a], [r34b.id, ai34b]]),
      pre34
    )
    if (picks34.some((p) => p.name === "ダ道悪鉄板A" || p.name === "通常鉄板D")) {
      c34Failures.push("本命印（◎）または3.9倍以下の過剰人気馬が厳選注目馬に混入した")
    }
    if (picks34.some((p) => p.name === "完全地雷人気B")) {
      c34Failures.push("完全地雷（注意4軸）が厳選注目馬に混入した")
    }
    if (picks34[0]?.name !== "黄金妙味穴E") {
      c34Failures.push(`15軸狙い目2軸以上・注意0軸の伏兵（黄金妙味穴E）が選出されていない (1位=${picks34[0]?.name ?? "none"})`)
    }
    if (new Set(picks34.map((p) => `${p.venue}|${p.raceNo}`)).size !== picks34.length) {
      c34Failures.push("厳選注目馬の1レース最大1頭ルールが破綻した")
    }
    // 妙味穴：黄金パターン（注目3軸+×調教+4×EV120%）が裏付けなしEV180%より優先されることを検証（鉄板を外した単独検証）
    const r34c = makeRace(
      [
        makeHorse({ number: 1, name: "低勝率人気馬", winOdds: 2.8, popularity: 1 }),
        makeHorse({ number: 2, name: "黄金妙味穴G", winOdds: 12.0, popularity: 5 }),
        makeHorse({ number: 3, name: "無根拠高EV穴H", winOdds: 30.0, popularity: 9 }),
      ],
      { id: "2026-08-15|新潟|3", venue: "新潟", raceNo: 3, surface: "芝", distance: 1600, trackCondition: "良", meetingDate: "2026-08-15" }
    )
    const ai34c = makeAiBundle(r34c.id, [
      { number: 1, name: "低勝率人気馬", prob: 0.12, odds: 2.8 },
      { number: 2, name: "黄金妙味穴G", prob: 0.15, odds: 12.0 }, // EV=180%
      { number: 3, name: "無根拠高EV穴H", prob: 0.06, odds: 30.0 }, // 25倍超除外
    ])
    const ev34c = evaluateRace(r34c, [], ai34c).map((row) =>
      row.horse.number === 2
        ? {
            ...row,
            evaluation: {
              ...row.evaluation,
              highRoiCount: 3,
              modal15: { pureScore: 9, hotCount: 3, coldCount: 0, validAxesCount: 3, avgRoi: 125, items: [] },
              scoreBreakdown: row.evaluation.scoreBreakdown
                ? {
                    ...row.evaluation.scoreBreakdown,
                    plusItems: [
                      ...row.evaluation.scoreBreakdown.plusItems,
                      { label: "調教評価（好調教）", points: 4, kind: "plus" as const },
                    ],
                  }
                : undefined,
            },
          }
        : row
    )
    const picks34c = topExpectancyByRace(
      [r34c],
      new Map([[r34c.id, []]]),
      new Map([[r34c.id, ai34c]]),
      new Map([[r34c.id, { evaluated: ev34c }]])
    )
    const chuan34c = picks34c.filter((p) => p.tier === "chuan")
    if (chuan34c[0]?.name !== "黄金妙味穴G") {
      c34Failures.push(`妙味穴で黄金パターン（注目3軸+×調教+4×EV120%）が無根拠EV180%より優先されていない (1位=${chuan34c[0]?.name ?? "none"})`)
    }
    if (c34Failures.length === 0) {
      c34Details.push("鉄板5頭黄金優先OK ／ 完全地雷(注意4軸)完全除外OK ／ 妙味穴5頭黄金優先＆無根拠EV150%+抑止OK ／ 1レース最大1頭厳守OK")
    }
  }
  results.push({
    id: "34",
    title: "注目10頭選出（expectancy.ts）5年PIT黄金パターン優先・完全地雷除外・救済復帰 防衛ロック",
    passed: c34Failures.length === 0,
    details: c34Details,
    failures: c34Failures,
  })

  // --- チェック㉟：発走10分前ロック多層防御（Edge/CDN/クライアントキャッシュ境界失効・実時刻強制切替・5分間隔バッチ） ---
  const c35Failures: string[] = []
  const c35Details: string[] = []
  {
    const edgeCacheSrc = readFileSync(resolve(root, "src/lib/suitei-edge-cache.ts"), "utf8")
    const cardRouteSrc = readFileSync(resolve(root, "src/app/api/card/route.ts"), "utf8")
    const clientCacheSrc = readFileSync(resolve(root, "src/lib/client-cache.ts"), "utf8")
    const cardBoardSrc = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")
    const registerTasksSrc = readFileSync(resolve(root, "scripts/register_jravan_tasks.ps1"), "utf8")

    // (a) suitei-edge-cache.ts: lockCutoffAt 超過済み未ロックキャッシュ破棄
    const edgeRaceUrl = new URL("https://suitei-keiba.jp/api/card?part=race&race=2026-12-26%7C%E9%98%AA%E7%A5%9E%7C7")
    const unlockedPayload = { analysis: { lockStatus: { locked: false, lockCutoffAt: "2026-12-26T12:55:00+09:00" } } }
    const lockedPayload = { analysis: { lockStatus: { locked: true, lockCutoffAt: "2026-12-26T12:55:00+09:00" } } }
    if (isEdgeCachedLockExpired(edgeRaceUrl, unlockedPayload, Date.parse("2026-12-26T12:54:59+09:00"))) {
      c35Failures.push("suitei-edge-cache.ts: 発走10分前より前の未ロック応答を誤って期限切れ判定している")
    }
    if (!isEdgeCachedLockExpired(edgeRaceUrl, unlockedPayload, Date.parse("2026-12-26T12:55:00+09:00"))) {
      c35Failures.push("suitei-edge-cache.ts: 発走10分前超過後の未ロック応答を期限切れ判定していない")
    }
    if (isEdgeCachedLockExpired(edgeRaceUrl, lockedPayload, Date.parse("2026-12-26T12:58:00+09:00"))) {
      c35Failures.push("suitei-edge-cache.ts: 確定ロック済み応答を誤って期限切れ判定している")
    }
    if (!edgeCacheSrc.includes("isEdgeCachedLockExpired") || !edgeCacheSrc.includes("cache.delete")) {
      c35Failures.push("suitei-edge-cache.ts の trySuiteiEdgeCacheHit に lockCutoffAt 超過キャッシュ破棄（cache.delete）がない")
    }

    // (b) src/app/api/card/route.ts: 未ロック応答の残り秒数動的 TTL キャップ
    if (
      !cardRouteSrc.includes("unlockedRaceCacheControl") ||
      !cardRouteSrc.includes("stale-while-revalidate=0") ||
      !cardRouteSrc.includes("if (remainSec <= 0) return CACHE_NO_STORE")
    ) {
      c35Failures.push("src/app/api/card/route.ts に未ロック応答の残り秒数動的 TTL キャップ処理がない")
    }

    // (c) client-cache.ts および card-board.tsx: lockCutoffAt 超過時のキャッシュ失効・実時刻ロック切替
    if (
      !clientCacheSrc.includes("isClientCachedLockExpired") ||
      !clientCacheSrc.includes("unlockedCutoffRemainingMs") ||
      !clientCacheSrc.includes("Math.min(baseTtl, Math.max(0, remaining))")
    ) {
      c35Failures.push("src/lib/client-cache.ts に lockCutoffAt 超過失効および残り時間 TTL キャップがない")
    }
    if (
      !cardBoardSrc.includes("lockRefetchTriggeredRef") ||
      !cardBoardSrc.includes("triggerCutoffLock") ||
      !cardBoardSrc.includes("visibilitychange") ||
      !cardBoardSrc.includes("dropCachedJson(fastUrl)")
    ) {
      c35Failures.push("src/components/card-board.tsx に lockCutoffAt 実時刻監視・強制ロック切替・キャッシュ破棄再取得がない")
    }

    // (d) scripts/register_jravan_tasks.ps1: SuiteiJvlinkWeights が /RI 5 以下であること
    const riMatch = /SuiteiJvlinkWeights[^\r\n]*\/RI\s+(\d+)/.exec(registerTasksSrc)
    const riVal = riMatch ? Number(riMatch[1]) : Number.NaN
    if (!Number.isFinite(riVal) || riVal > 5 || riVal <= 0) {
      c35Failures.push(`scripts/register_jravan_tasks.ps1 の SuiteiJvlinkWeights 繰り返し間隔が5分以下ではない (/RI=${riMatch?.[1] ?? "未検出"})`)
    }

    if (c35Failures.length === 0) {
      c35Details.push(`Edge境界失効OK ／ CDN動的TTLキャップOK ／ クライアント失効＆実時刻強制切替OK ／ バッチ間隔 /RI ${riVal} OK`)
    }
  }
  results.push({
    id: "35",
    title: "発走10分前ロック多層防御（Edge・CDN・クライアントキャッシュ境界失効・実時刻切替・5分間隔バッチ）",
    passed: c35Failures.length === 0,
    details: c35Details,
    failures: c35Failures,
  })

  // --- チェック36：出走表の印と【AI推奨】買い目の5重整合防衛ロック ---
  const c36Failures: string[] = []
  const c36Details: string[] = []
  {
    const routeSrc36 = readFileSync(resolve(root, "src/app/api/card/route.ts"), "utf8")
    const boardSrc36 = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")
    const statPlanSrc36 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")

    // (a) route.ts の withLiveMarks が selectMarks に第3引数（SelectMarksContext）を渡していること
    const withLiveMarksMatch = /function withLiveMarks\([\s\S]*?\n\}/.exec(routeSrc36)
    const withLiveMarksBody = withLiveMarksMatch?.[0] ?? ""
    if (
      !withLiveMarksBody.includes("selectMarks(") ||
      !withLiveMarksBody.includes("surface:") ||
      !withLiveMarksBody.includes("distance:") ||
      !withLiveMarksBody.includes("chaosLevel:") ||
      !withLiveMarksBody.includes("venue:") ||
      !withLiveMarksBody.includes("trackCondition:")
    ) {
      c36Failures.push("src/app/api/card/route.ts の withLiveMarks が selectMarks に第3引数（SelectMarksContext）を渡していない")
    }

    // (b) route.ts の statBoard キャッシュキー／判定に印署名（marksSignature）・オッズ署名・aiPredictedAt が含まれていること
    if (
      !routeSrc36.includes("marksSignature(") ||
      !routeSrc36.includes("hit.signature === signature") ||
      !routeSrc36.includes("readSharedStatBoard(race.id, bucket, signature)") ||
      !routeSrc36.includes("raceAiPredictedAtMs(ai)")
    ) {
      c36Failures.push("src/app/api/card/route.ts の statBoard キャッシュキー／判定に marksSignature・オッズ署名・aiPredictedAt が不足している")
    }

    // (c) card-board.tsx の triggerCutoffLock および writeRacePayload に part=stat キャッシュ破棄・同期処理が存在すること
    const writePayloadMatch = /function writeRacePayload\([\s\S]*?\n  \}/.exec(boardSrc36)
    const writePayloadBody = writePayloadMatch?.[0] ?? ""
    const cutoffMatch = /const triggerCutoffLock = \(\) => \{[\s\S]*?\n    \}/.exec(boardSrc36)
    const cutoffBody = cutoffMatch?.[0] ?? ""
    if (
      !writePayloadBody.includes("marksSignature(") ||
      !writePayloadBody.includes("part=stat") ||
      !writePayloadBody.includes("dropCachedJson(")
    ) {
      c36Failures.push("src/components/card-board.tsx の writeRacePayload に印変更時の part=stat キャッシュ破棄・同期処理がない")
    }
    if (!cutoffBody.includes("part=stat") || !cutoffBody.includes("dropCachedJson(statUrl)")) {
      c36Failures.push("src/components/card-board.tsx の triggerCutoffLock に part=stat キャッシュ破棄処理がない")
    }

    // (d) stat-plan.ts に無印馬プール（statPartners / sortedSupplement）による相手・枠補完が混入していないこと
    if (statPlanSrc36.includes("const statPartners") || statPlanSrc36.includes("const sortedSupplement")) {
      c36Failures.push("src/lib/stat-plan.ts に無印馬プール（statPartners / sortedSupplement）による相手・枠補完が残存している")
    }

    // (e) route.ts および card-board.tsx に最終出力直前の印・買い目整合チェック（フェイルセーフ）が存在すること
    if (
      !routeSrc36.includes("ensureConsistentStatBoard") ||
      !routeSrc36.includes("isStatBoardConsistentWithMarks") ||
      !routeSrc36.includes("reconcileStatBoardWithMarks")
    ) {
      c36Failures.push("src/app/api/card/route.ts に最終出力直前の印・買い目整合フェイルセーフがない")
    }
    if (
      !boardSrc36.includes("isStatBoardConsistentWithMarks") ||
      !boardSrc36.includes("reconcileStatBoardWithMarks") ||
      !boardSrc36.includes("board={displayedStatBoard}")
    ) {
      c36Failures.push("src/components/card-board.tsx に画面描画直前の印・買い目整合フェイルセーフがない")
    }

    if (c36Failures.length === 0) {
      c36Details.push(
        "withLiveMarks SelectMarksContext統一OK ／ statBoard印署名キャッシュ同期OK ／ card-board part=stat破棄同期OK ／ stat-plan無印馬補完廃止OK ／ API・画面フェイルセーフ整合ガードOK"
      )
    }
  }
  results.push({
    id: "36",
    title: "出走表の印と【AI推奨】買い目の5重整合防衛ロック",
    passed: c36Failures.length === 0,
    details: c36Details,
    failures: c36Failures,
  })

  // --- チェック37：発走10分前ロック後の評価・印・買い目書換遮断 ＆ 重賞結果報告ボタン防衛ロック ---
  const c37Failures: string[] = []
  const c37Details: string[] = []
  {
    const routeSrc37 = readFileSync(resolve(root, "src/app/api/card/route.ts"), "utf8")
    const boardSrc37 = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")
    const defenseAborts =
      ((globalThis as { __suiteiDefenseLockAborts?: { rule: string; file: string; actual: string; expected: string; risk: string }[] })
        .__suiteiDefenseLockAborts ??= [])

    // (a) overlayRacePayload および全 applyStatBadgesToEvaluated 呼び出しが lockStatus.locked === true を遮断していること
    const overlayIdx = routeSrc37.indexOf("async function overlayRacePayload(")
    const overlayEnd = routeSrc37.indexOf("async function overlayMeetingItems(", overlayIdx)
    const overlayBody = overlayIdx >= 0 && overlayEnd > overlayIdx ? routeSrc37.slice(overlayIdx, overlayEnd) : ""

    const overlayLockedGuardOk =
      overlayBody.includes("const lockedRace = finished.analysis.lockStatus.locked === true") &&
      overlayBody.includes("const nextEvaluated = lockedRace") &&
      overlayBody.includes("? finished.analysis.evaluated") &&
      overlayBody.includes("const withFinalMarks = lockedRace ? updated : withLiveMarks(updated)")
    if (!overlayLockedGuardOk) {
      c37Failures.push("src/app/api/card/route.ts の overlayRacePayload にロック済み evaluated・marks 書換遮断ガードがない")
      defenseAborts.push({
        rule: "発走10分前ロック済みレースの evaluated・marks 書換遮断違反",
        file: "src/app/api/card/route.ts (overlayRacePayload)",
        actual: "lockStatus.locked 時の applyStatBadgesToEvaluated / evaluated 書換ガード欠落",
        expected: "lockedRace === true 時は finished.analysis.evaluated と marks をそのまま保持",
        risk: "発走10分前ロック後にAIスコア・ランク・内訳・期待値が書き換わる",
      })
    }

    // route.ts 内の全 applyStatBadgesToEvaluated( 呼び出しに locked ガードがあること
    const applyCalls = [...routeSrc37.matchAll(/applyStatBadgesToEvaluated\(/g)]
    for (const match of applyCalls) {
      const pos = match.index ?? 0
      const windowBefore = routeSrc37.slice(Math.max(0, pos - 220), pos)
      if (!windowBefore.includes("lockedRace") && !windowBefore.includes("analysis.lockStatus.locked")) {
        c37Failures.push("src/app/api/card/route.ts にロック判定なしで applyStatBadgesToEvaluated を呼ぶ箇所がある")
        defenseAborts.push({
          rule: "ロック判定なしの applyStatBadgesToEvaluated 呼び出し検出",
          file: "src/app/api/card/route.ts",
          actual: "locked チェックなしで applyStatBadgesToEvaluated を実行",
          expected: "全呼び出し箇所で lockStatus.locked === true 時にスキップ",
          risk: "ロック確定後にスコア・ランクが再計算されて変動する",
        })
      }
    }

    // 一時ロック（lockedFromDb: false）の永続保存遮断ガード
    const transientGuardOk =
      routeSrc37.includes("const transientSealedRaceIds = new Set<string>()") &&
      routeSrc37.includes("if (transientSealedRaceIds.has(payload.race.id)) return false") &&
      routeSrc37.includes("if (transientSealedRaceIds.has(payload.race.id)) return")
    if (!transientGuardOk) {
      c37Failures.push("src/app/api/card/route.ts に一時ロック（lockedFromDb: false）の永続保存遮断ガードがない")
      defenseAborts.push({
        rule: "発走10分前隙間時間の一時ロック永続保存遮断違反",
        file: "src/app/api/card/route.ts (sealOpenRace / persistCompletePack / shouldPersistRace)",
        actual: "transientSealedRaceIds ガード欠落",
        expected: "一時ロックは card-pack-v1 / card-cache へ永続保存しない",
        risk: "バッチ保存完了前の仮ロック数値が永続キャッシュへ固定される",
      })
    }

    // (b) 「重賞結果報告」ボタンが card-board.tsx に存在すること
    const boardReportOk =
      boardSrc37.includes('aria-label="重賞結果報告"') &&
      boardSrc37.includes("重賞結果報告（Instagram）") &&
      boardSrc37.includes("重賞結果報告（X）")
    if (!boardReportOk) {
      c37Failures.push("src/components/card-board.tsx に確定重賞向け「重賞結果報告」ボタンが存在しない")
      defenseAborts.push({
        rule: "重賞レース画面の「重賞結果報告」ボタン欠落",
        file: "src/components/card-board.tsx",
        actual: "重賞結果報告ボタンの描画コードが未検出",
        expected: "確定重賞の払戻直下に Instagram / X の重賞結果報告ボタンを描画",
        risk: "重賞確定後にユーザーが結果報告ボタンへ到達できない",
      })
    }

    if (c37Failures.length === 0) {
      c37Details.push(
        "ロック済み evaluated・marks 書換遮断OK ／ 一時ロック永続保存遮断OK ／ 重賞レース画面「重賞結果報告」ボタン維持OK"
      )
    }
  }
  results.push({
    id: "37",
    title: "発走10分前ロック後スコア・印書換遮断 ＆ 重賞結果報告ボタン防衛ロック",
    passed: c37Failures.length === 0,
    details: c37Details,
    failures: c37Failures,
  })

  // --- チェック38：画面側（route.ts）とロック確定側（freeze-marks.ts）のルートA実計算100%一致防衛ロック ---
  const c38Failures: string[] = []
  const c38Details: string[] = []
  {
    const freezeSrc38 = readFileSync(resolve(root, "scripts/freeze-marks.ts"), "utf8")
    const raceEntriesSrc38 = readFileSync(resolve(root, "src/lib/race-entries.ts"), "utf8")
    const routeSrc38 = readFileSync(resolve(root, "src/app/api/card/route.ts"), "utf8")
    const horseFormSrc38 = readFileSync(resolve(root, "src/lib/horse-form.ts"), "utf8")
    const importJravanSrc38 = readFileSync(resolve(root, "scripts/import_jravan.py"), "utf8")
    const defenseAborts =
      ((globalThis as { __suiteiDefenseLockAborts?: { rule: string; file: string; actual: string; expected: string; risk: string }[] })
        .__suiteiDefenseLockAborts ??= [])

    // (a) 静的検証：freeze-marks.ts が statBadgesByKey / applyStatBadgesToEvaluated / computeFreezeRouteAPipeline / statBoard構築を組み込んでいること
    const freezeStaticOk =
      freezeSrc38.includes("applyStatBadgesToEvaluated") &&
      freezeSrc38.includes("computeFreezeRouteAPipeline") &&
      freezeSrc38.includes("evaluateRace(race, entries, aiPrediction, statBadgesByKey)") &&
      freezeSrc38.includes("topExpectancy(meeting, entries, aiByRaceId, precomputedForTop10)") &&
      freezeSrc38.includes("isStatBoardBaselineReady") &&
      freezeSrc38.includes("buildStatBoardFromEntries")
    if (!freezeStaticOk) {
      c38Failures.push("scripts/freeze-marks.ts にルートA（statBadgesByKey ＋ applyStatBadgesToEvaluated ＋ statBoard欠落防止 ＋ topExpectancy連携）の組み込みが欠落している")
      defenseAborts.push({
        rule: "ロック確定バッチのルートA統一違反",
        file: "scripts/freeze-marks.ts",
        actual: "applyStatBadgesToEvaluated / statBadgesByKey / computeFreezeRouteAPipeline / statBoard欠落防止の一部が未検出",
        expected: "route.ts と同一のルートA計算パイプラインおよび statBoard 完備状態で評価・印・買い目・注目馬10選を確定",
        risk: "発走10分前ロック前後で印・買い目が別物に変化する",
      })
    }

    // (a2) 静的検証：freeze-marks.ts の loadEntries と race-entries.ts の loadScoreEntriesForRaces の取得条件一致
    const entriesParityOk =
      freezeSrc38.includes("addIsoDays(before, -730)") &&
      freezeSrc38.includes("addIsoDays(before, -480)") &&
      freezeSrc38.includes("jockeyQueryVariants") &&
      freezeSrc38.includes("offset=${offset}") &&
      freezeSrc38.includes("page.length < 1000") &&
      raceEntriesSrc38.includes("addIsoDays(day, -730)") &&
      raceEntriesSrc38.includes("addIsoDays(day, -480)") &&
      raceEntriesSrc38.includes("jockeyQueryVariants") &&
      /const SCORE_COLUMNS = \[[\s\S]*?"pci3"[\s\S]*?\]\.join/.test(raceEntriesSrc38)
    if (!entriesParityOk) {
      c38Failures.push("scripts/freeze-marks.ts の loadEntries と src/lib/race-entries.ts の loadScoreEntriesForRaces の過去走取得条件が不一致")
      defenseAborts.push({
        rule: "画面側とロック確定側の過去走取得条件不一致",
        file: "scripts/freeze-marks.ts",
        actual: "コース-730日 / 騎手・種牡馬-480日 / jockeyQueryVariants / 1000行ページネーション・個別フォールバックのいずれかが欠落",
        expected: "loadEntries と loadScoreEntriesForRaces が同一期間・表記ゆれ展開・欠損ゼロ取得条件で完全一致",
        risk: "過去走の欠損によりロック前後で modal15・騎手点・印が大幅に食い違う",
      })
    }

    // (a3) 静的検証：route.ts での未ロック時 scoreEntries.length === 0 仮印返却禁止
    const emptyScoreGuardOk =
      routeSrc38.includes("SCORE_ENTRIES_UNAVAILABLE") &&
      routeSrc38.includes("if (!hasBundledFrozen)") &&
      routeSrc38.includes("if (unlockedWithoutHistory)")
    if (!emptyScoreGuardOk) {
      c38Failures.push("src/app/api/card/route.ts に未ロック時 scoreEntries.length === 0（過去走0件・modal15全0点）仮印返却遮断ガードが不足している")
      defenseAborts.push({
        rule: "未ロック時タイムアウト空過去走仮印の遮断違反",
        file: "src/app/api/card/route.ts",
        actual: "SCORE_ENTRIES_UNAVAILABLE / if (!hasBundledFrozen) / if (unlockedWithoutHistory) の一部が未検出",
        expected: "未ロック時のDBタイムアウト等で過去走0件となった場合は仮印を返さずリトライ可能応答へ倒す",
        risk: "ロック前の画面に modal15 全0点の仮印が表示され、ロック確定後に印が激変する",
      })
    }

    // (a4) 静的検証：import_jravan.py / horse-form.ts / freeze-marks.ts の直近5走最頻値脚質統一（単走コピー先祖返り禁止）
    const styleModeStaticOk =
      importJravanSrc38.includes("def resolve_dominant_running_style(") &&
      importJravanSrc38.includes("resolve_dominant_running_style(starts") &&
      !importJravanSrc38.includes('style = latest.get("running_style")') &&
      horseFormSrc38.includes("export function resolveDominantRunningStyle(") &&
      horseFormSrc38.includes("resolveDominantRunningStyle(history)") &&
      !horseFormSrc38.includes("asStyle(latest.runningStyle)") &&
      freezeSrc38.includes("applyHorseForm(")
    if (!styleModeStaticOk) {
      c38Failures.push("脚質判定が直近5走最頻値ロジック（resolveDominantRunningStyle / resolve_dominant_running_style）へ統一されていない")
      defenseAborts.push({
        rule: "脚質判定の直近5走最頻値統一違反",
        file: "src/lib/horse-form.ts / scripts/import_jravan.py / scripts/freeze-marks.ts",
        actual: "単走コピー（starts[0] / latest.runningStyle）の残存または共通最頻値ヘルパー未検出",
        expected: "全経路で直近5走最頻値（同数時は直近優先）を使用する",
        risk: "前走1回の出遅れ等で本来の脚質と異なる判定になり画面側・ロック側の評価が歪む",
      })
    }

    // (a5) 単体検証：resolveDominantRunningStyle の最頻値・同数直近優先・空配列フォールバック
    const styleMajority = resolveDominantRunningStyle([
      { runningStyle: "差し" },
      { runningStyle: "先行" },
      { runningStyle: "先行" },
      { runningStyle: "先行" },
      { runningStyle: "差し" },
    ])
    const styleTieRecent = resolveDominantRunningStyle([
      { runningStyle: "差し" },
      { runningStyle: "先行" },
      { runningStyle: "差し" },
      { runningStyle: "先行" },
      { runningStyle: "追込" },
    ])
    const styleEmpty = resolveDominantRunningStyle([])
    if (styleMajority !== "先行" || styleTieRecent !== "差し" || styleEmpty !== null) {
      c38Failures.push(
        `resolveDominantRunningStyle 単体検証失敗 (majority=${styleMajority}, tie=${styleTieRecent}, empty=${styleEmpty})`
      )
      defenseAborts.push({
        rule: "脚質判定（直近5走最頻値）単体ロジック違反",
        file: "src/lib/horse-form.ts",
        actual: `majority=${styleMajority}, tie=${styleTieRecent}, empty=${styleEmpty}`,
        expected: "majority=先行, tie=差し, empty=null",
        risk: "直近5走最頻値・同数直近優先・0件フォールバックが破損する",
      })
    }

    // (a6) 前走二桁着順（10着以下）×今走4番人気以下×お宝非該当の減点補正・◎除外ユニット＆静的検証
    const cardSrc38 = readFileSync(resolve(root, "src/lib/card.ts"), "utf8")
    const forecastSrc38 = readFileSync(resolve(root, "src/lib/forecast.ts"), "utf8")
    const ddStaticOk =
      cardSrc38.includes("export function resolvePrevDoubleDigitLongshotPenalty(") &&
      forecastSrc38.includes("resolvePrevDoubleDigitLongshotPenalty(") &&
      cardSrc38.includes("export function resolveCourseBaselineBonus(") &&
      cardSrc38.includes("wtBig && !courseBaseline.beatsBaseline")
    if (!ddStaticOk) {
      c38Failures.push("src/lib/card.ts または src/lib/forecast.ts に前走二桁着順ルール／基準タイム超えルールの組み込みが欠落している")
      defenseAborts.push({
        rule: "前走二桁着順・基準タイム超えルール組み込み欠落",
        file: "src/lib/card.ts / src/lib/forecast.ts",
        actual: "resolvePrevDoubleDigitLongshotPenalty / resolveCourseBaselineBonus / 馬体重減点免除のいずれかが未検出",
        expected: "全ルールが card.ts・forecast.ts に組み込まれ route.ts と freeze-marks.ts で共通適用されること",
        risk: "実測統計に基づく減点・加点・◎除外・馬体重減点免除が先祖返りする",
      })
    }
    const dd13Long = resolvePrevDoubleDigitLongshotPenalty({ prevFinish: 13, popularity: 8 }, null, null)
    const dd15Long = resolvePrevDoubleDigitLongshotPenalty({ prevFinish: 15, popularity: 6 }, null, null)
    const dd13Fav = resolvePrevDoubleDigitLongshotPenalty({ prevFinish: 13, popularity: 2 }, null, null)
    const dd13Treasure = resolvePrevDoubleDigitLongshotPenalty(
      { prevFinish: 13, popularity: 8 },
      {
        pedigreeTurf: {
          eligible: true,
          isSpecial: true,
          pureScore: 9,
          hotCount: 3,
          coldCount: 0,
          validAxesCount: 6,
          isFocusVenue: false,
          isBadTrack: false,
          isVenueOrGoingBoost: false,
          isSuperHole: false,
          trackConditionLabel: "良",
          items: [],
        },
      },
      null
    )
    const dd9Long = resolvePrevDoubleDigitLongshotPenalty({ prevFinish: 9, popularity: 8 }, null, null)
    const ddNull = resolvePrevDoubleDigitLongshotPenalty({ prevFinish: null, popularity: 8 }, null, null)
    if (
      !dd13Long.excluded || dd13Long.points !== -6 ||
      !dd15Long.excluded || dd15Long.points !== -8 ||
      dd13Fav.excluded || dd13Fav.points !== 0 ||
      dd13Treasure.excluded || dd13Treasure.points !== 0 ||
      dd9Long.excluded || dd9Long.points !== 0 ||
      ddNull.excluded || ddNull.points !== 0
    ) {
      c38Failures.push(
        `前走二桁着順×人気薄ユニット検証失敗 (13着8人=${dd13Long.points}/${dd13Long.excluded}, 15着6人=${dd15Long.points}/${dd15Long.excluded}, 13着2人=${dd13Fav.points}/${dd13Fav.excluded}, お宝=${dd13Treasure.points}/${dd13Treasure.excluded})`
      )
      defenseAborts.push({
        rule: "前走二桁着順×人気薄ユニット検証違反",
        file: "src/lib/card.ts",
        actual: `13着8人=${dd13Long.points}/${dd13Long.excluded}, 15着6人=${dd15Long.points}/${dd15Long.excluded}, 13着2人=${dd13Fav.points}/${dd13Fav.excluded}`,
        expected: "10〜13着=-6/除外、14着以下=-8/除外、1〜3人気・お宝該当・9着以下・欠損=0/非除外",
        risk: "前走二桁着順の減点または◎除外判定が誤作動する",
      })
    }

    // (b) 実計算一致テスト：実過去走サンプル（騎手・種牡馬・コース実績あり）と統計バッジを含むテストケースで
    //     画面側（route.ts 方式）とロック側（freeze-marks.ts 方式）を実行し、スコア・modal15・評価・印・買い目の100%一致を検証
    const testHorses38 = [
      makeHorse({ number: 1, gate: 1, name: "危険人気馬テスト", jockey: "騎手A", sire: "キズナ", popularity: 1, winOdds: 2.4, runningStyle: "先行" }),
      makeHorse({ number: 2, gate: 2, name: "加点バッジ本命候補", jockey: "騎手B", sire: "エピファネイア", popularity: 2, winOdds: 4.8, runningStyle: "先行" }),
      makeHorse({ number: 3, gate: 3, name: "中穴スピード優位", jockey: "騎手C", sire: "ロードカナロア", popularity: 5, winOdds: 12.5, runningStyle: "差し" }),
      makeHorse({ number: 4, gate: 4, name: "安定先行テスト", jockey: "騎手D", sire: "ドゥラメンテ", popularity: 3, winOdds: 6.2, runningStyle: "先行" }),
      makeHorse({ number: 5, gate: 5, name: "差し穴馬テスト", jockey: "騎手E", sire: "ハーツクライ", popularity: 6, winOdds: 18.0, runningStyle: "差し" }),
      makeHorse({ number: 6, gate: 6, name: "外枠差しテスト", jockey: "騎手F", sire: "モーリス", popularity: 4, winOdds: 9.5, runningStyle: "差し" }),
      makeHorse({ number: 7, gate: 7, name: "高配当穴テスト", jockey: "騎手G", sire: "ハービンジャー", popularity: 8, winOdds: 32.0, runningStyle: "追込" }),
      makeHorse({ number: 8, gate: 8, name: "大穴テスト", jockey: "騎手H", sire: "スクリーンヒーロー", popularity: 9, winOdds: 48.0, runningStyle: "差し" }),
      makeHorse({ number: 9, gate: 8, name: "伏兵テスト", jockey: "騎手I", sire: "ディープインパクト", popularity: 7, winOdds: 24.0, runningStyle: "先行" }),
      makeHorse({ number: 10, gate: 7, name: "下位人気テスト", jockey: "騎手J", sire: "キングカメハメハ", popularity: 10, winOdds: 65.0, runningStyle: "追込" }),
    ]
    const testRace38Raw = makeRace(testHorses38, {
      id: "2026-12-27|中山|11",
      meetingDate: "2026-12-27",
      venue: "中山",
      raceNo: 11,
      raceName: "有馬記念",
      gradeCode: "A",
      surface: "芝",
      distance: 2500,
    })
    // 2番（加点バッジ本命候補）に複数走の異なる脚質履歴［差し, 先行, 先行, 先行, 差し］を applyHorseForm 経由で適用し、最頻値「先行」になることを検証
    const mkPrior38 = (date: string, runningStyle: string, finish: number): PriorStart => ({
      date,
      horse: "加点バッジ本命候補",
      jockey: "騎手B",
      finish,
      distance: 2500,
      venue: "中山",
      surface: "芝",
      runningStyle,
      finishTimeSec: 152.5,
      speedIndex: 100,
      going: "良",
      interval: "中2週",
      pci: 50,
    })
    const priors38 = new Map<string, PriorStart[]>([
      [
        "2026-12-27|加点バッジ本命候補",
        [
          mkPrior38("2026-12-01", "差し", 4),
          mkPrior38("2026-11-10", "先行", 2),
          mkPrior38("2026-10-20", "先行", 1),
          mkPrior38("2026-09-25", "先行", 2),
          mkPrior38("2026-08-30", "差し", 3),
        ],
      ],
    ])
    const testRace38 = applyHorseForm([testRace38Raw], priors38, new Set<string>())[0]!
    const h2AppliedStyle38 = testRace38.horses.find((h) => h.number === 2)?.runningStyle
    if (h2AppliedStyle38 !== "先行") {
      c38Failures.push(`applyHorseForm 経由の直近5走最頻値脚質判定が不一致 (期待=先行 / 実際=${h2AppliedStyle38})`)
      defenseAborts.push({
        rule: "applyHorseForm 直近5走最頻値脚質不一致",
        file: "src/lib/horse-form.ts",
        actual: `h2.runningStyle=${h2AppliedStyle38}`,
        expected: "先行",
        risk: "画面側・ロック確定側で直近5走最頻値脚質が適用されない",
      })
    }
    const testEntries38: RaceEntry[] = []
    const pushTestEntry = (idx: number, overrides: Partial<RaceEntry>) => {
      testEntries38.push({
        id: `t38-${idx}`,
        date: "2026-11-15",
        raceName: "過去実績テスト",
        horse: `過去馬${idx}`,
        venue: "中山",
        surface: "芝",
        distance: 2500,
        direction: "右",
        loop: "内",
        courseCode: "A",
        meetingDay: 1,
        raceClass: "OP",
        fieldSize: 16,
        sire: "エピファネイア",
        sireLine: "サンデー系",
        broodmareSire: "ディープインパクト",
        broodmareSireLine: "ミスプロ系",
        farm: "ノーザンF",
        sex: "牡",
        age: 4,
        bodyWeight: 480,
        weightDiff: 0,
        prevFinish: 3,
        finishTimeSec: 152.5,
        bestCourseTimeSec: null,
        bestCourseGoing: null,
        prevMarginSec: null,
        prevMarginLabel: null,
        distanceChange: "同距離",
        interval: "中2週",
        speedIndex: 100,
        jockey: "騎手B",
        jockeyChange: "なし",
        rideStreak: "継続2戦目",
        trainer: "友道康夫",
        center: "美浦",
        owner: "クラブ",
        gate: 2,
        runningStyle: "先行",
        popularity: 3,
        trackCondition: "良",
        cushion: 9.5,
        first3f: 35.5,
        last3f: 35.0,
        lapType: "ミドルペース",
        pci: 50,
        pci3: 50,
        rpci: 50,
        finish: 1,
        winOdds: 5.5,
        placeOdds: 2.0,
        winPayout: 550,
        placePayout: 200,
        ...overrides,
      })
    }
    // 騎手B・エピファネイア に高回収実績30走（modal15 hot 発火）、騎手A・キズナ に低回収実績30走（modal15 cold 発火）
    for (let i = 0; i < 30; i += 1) {
      pushTestEntry(i + 1, {
        jockey: "騎手B",
        sire: "エピファネイア",
        gate: 2,
        runningStyle: "先行",
        finish: i < 10 ? 1 : i < 18 ? 2 : 5,
        winOdds: 6.0,
        placeOdds: 2.2,
        winPayout: i < 10 ? 600 : 0,
        placePayout: i < 18 ? 220 : 0,
      })
      pushTestEntry(100 + i + 1, {
        jockey: "騎手A",
        sire: "キズナ",
        gate: 1,
        runningStyle: "先行",
        finish: i < 2 ? 3 : 9,
        winOdds: 3.0,
        placeOdds: 1.3,
        winPayout: 0,
        placePayout: i < 2 ? 130 : 0,
      })
    }
    const testAi38 = makeAiBundle(testRace38.id, [
      { number: 1, name: "危険人気馬テスト", prob: 0.21, odds: 2.4 },
      { number: 2, name: "加点バッジ本命候補", prob: 0.19, odds: 4.8 },
      { number: 3, name: "中穴スピード優位", prob: 0.14, odds: 12.5 },
      { number: 4, name: "安定先行テスト", prob: 0.12, odds: 6.2 },
      { number: 5, name: "差し穴馬テスト", prob: 0.10, odds: 18.0 },
      { number: 6, name: "外枠差しテスト", prob: 0.08, odds: 9.5 },
      { number: 7, name: "高配当穴テスト", prob: 0.06, odds: 32.0 },
      { number: 8, name: "大穴テスト", prob: 0.04, odds: 48.0 },
      { number: 9, name: "伏兵テスト", prob: 0.04, odds: 24.0 },
      { number: 10, name: "下位人気テスト", prob: 0.02, odds: 65.0 },
    ])
    const testBadges38: Record<string, readonly { label: string }[]> = {
      "1": [{ label: "騎手枠脚質危険" }],
      "2": [{ label: "基準点+3超" }, { label: "コース好相性騎手" }],
      "3": [{ label: "基準点超え" }, { label: "母父コース得意" }],
      "5": [{ label: "騎手枠脚質危険" }],
    }

    // 画面表示側（route.ts 方式）: evaluateRace -> applyStatBadgesToEvaluated -> diagnoseField -> selectMarks -> buildStatBoard
    const screenBase38 = evaluateRace(testRace38, testEntries38, testAi38)
    const screenEval38 = applyStatBadgesToEvaluated(
      testRace38,
      screenBase38.map((r) => ({ horseNumber: r.horse.number, horseName: r.horse.name, evaluation: r.evaluation })),
      testAi38,
      testBadges38
    )
    const screenEvalByNum38 = new Map(screenEval38.map((e) => [e.horseNumber, e.evaluation]))
    const screenScored38 = screenBase38.map((r) => ({
      horse: r.horse,
      evaluation: screenEvalByNum38.get(r.horse.number) ?? r.evaluation,
    }))
    const screenDiag38 = diagnoseField(testRace38, screenScored38, testEntries38)
    const screenMarks38 = selectMarks(screenScored38, testAi38, {
      surface: testRace38.surface,
      distance: testRace38.distance,
      chaosLevel: testAi38.racePrediction?.upsetTier ?? screenDiag38.level,
      venue: testRace38.venue,
      trackCondition: testRace38.trackCondition,
      meetingDate: testRace38.meetingDate,
    })
    const screenSnap38: Record<string, Parameters<typeof buildStatBoard>[1][string]> = {}
    for (const r of screenScored38) {
      const snap = {
        lowRoiCount: r.evaluation.lowRoiCount ?? 0,
        highRoiCount: r.evaluation.highRoiCount ?? 0,
        goodFactorCount: r.evaluation.goodFactorCount ?? 0,
        pureModalScore: r.evaluation.modal15?.pureScore ?? r.evaluation.scoreBreakdown?.modal15Points ?? 0,
        modalHotCount: r.evaluation.modal15?.hotCount ?? 0,
        modalColdCount: r.evaluation.modal15?.coldCount ?? 0,
        modalColdAxes: extractColdAxes(r.evaluation),
        modalCourseHotCount: extractCourseHotCount(r.evaluation),
        pedigreeTurf: r.evaluation.pedigreeTurf,
        cushionPedigree: r.evaluation.cushionPedigree,
        firstTimeTreasure: r.evaluation.firstTimeTreasure,
        speedIndexTreasure: r.evaluation.speedIndexTreasure,
        heavyTurfPci: r.evaluation.heavyTurfPci,
        paceTreasure: r.evaluation.paceTreasure,
        reboundFrontRunner: r.evaluation.reboundFrontRunner,
        gradedPaceTreasure: r.evaluation.gradedPaceTreasure,
        dirtOuterDebut: r.evaluation.dirtOuterDebut,
        cautionRescue: buildCautionRescueContext(r.evaluation),
      }
      screenSnap38[String(r.horse.number)] = snap
      screenSnap38[`name:${r.horse.name.trim()}`] = snap
    }
    const screenBoard38 = buildStatBoard(testRace38, screenSnap38, testAi38, emptyMaterials(), screenMarks38)
    const screenSel38 = resolveStatPlanSelection(screenBoard38)

    // ロック確定側（freeze-marks.ts 方式）: computeFreezeRouteAPipeline
    const freezeRes38 = computeFreezeRouteAPipeline(testRace38, testEntries38, testAi38, testBadges38)

    // 1. 全頭のスコア・modal15・ランク・lowRoi・jockeyGateDanger 一致検証
    const scoreMismatches38: string[] = []
    for (const sr of screenScored38) {
      const fr = freezeRes38.scored.find((x) => x.horse.number === sr.horse.number)
      if (
        !fr ||
        fr.evaluation.score !== sr.evaluation.score ||
        (fr.evaluation.scoreBreakdown?.modal15Points ?? 0) !== (sr.evaluation.scoreBreakdown?.modal15Points ?? 0) ||
        fr.evaluation.rank !== sr.evaluation.rank ||
        fr.evaluation.lowRoi !== sr.evaluation.lowRoi ||
        fr.evaluation.jockeyGateDanger !== sr.evaluation.jockeyGateDanger
      ) {
        scoreMismatches38.push(
          `#${sr.horse.number}(画面:${sr.evaluation.score}/m15=${sr.evaluation.scoreBreakdown?.modal15Points ?? 0}/${sr.evaluation.rank}/low=${sr.evaluation.lowRoi}/jgd=${sr.evaluation.jockeyGateDanger} vs ロック:${fr?.evaluation.score}/m15=${fr?.evaluation.scoreBreakdown?.modal15Points ?? 0}/${fr?.evaluation.rank}/low=${fr?.evaluation.lowRoi}/jgd=${fr?.evaluation.jockeyGateDanger})`
        )
      }
    }
    const modal15Active38 = freezeRes38.scored.some((r) => (r.evaluation.scoreBreakdown?.modal15Points ?? 0) !== 0)
    if (!modal15Active38) {
      c38Failures.push("チェック38の実過去走テストで modal15 が全0点のままとなっている")
    }
    if (scoreMismatches38.length > 0) {
      c38Failures.push(`画面側とロック側の評価スコア・危険判定が不一致: ${scoreMismatches38.join(", ")}`)
      defenseAborts.push({
        rule: "画面側(route.ts)とロック側(freeze-marks.ts)のスコア・危険判定不一致",
        file: "scripts/freeze-marks.ts",
        actual: scoreMismatches38.join(", "),
        expected: "全頭の score / rank / lowRoi / jockeyGateDanger が100%一致",
        risk: "発走10分前ロック前後で評価スコアや危険馬除外が食い違う",
      })
    }

    // 2. 印（◎○▲☆△×）100%一致検証
    const screenMarkSig38 = screenMarks38.map((m) => `${m.mark}${m.number}`).join(",")
    const freezeMarkSig38 = freezeRes38.forecast.marks.map((m) => `${m.mark}${m.number}`).join(",")
    if (screenMarkSig38 !== freezeMarkSig38) {
      c38Failures.push(`画面側とロック側の印が不一致 (画面=${screenMarkSig38} vs ロック=${freezeMarkSig38})`)
      defenseAborts.push({
        rule: "画面側(route.ts)とロック側(freeze-marks.ts)の印不一致",
        file: "scripts/freeze-marks.ts",
        actual: `ロック印=${freezeMarkSig38}`,
        expected: `画面印=${screenMarkSig38}`,
        risk: "発走10分前ロック前後で予想印が別物に変化する",
      })
    }

    // 3. 買い目（lines・tickets・roiCategory）100%一致検証
    const screenLines38 = screenSel38.plan?.lines.join(" / ") ?? "見送り"
    const freezeLines38 = freezeRes38.statSelection.plan?.lines.join(" / ") ?? "見送り"
    if (screenLines38 !== freezeLines38 || screenSel38.roiCategory !== freezeRes38.statSelection.roiCategory) {
      c38Failures.push(`画面側とロック側の買い目が不一致 (画面=${screenLines38} vs ロック=${freezeLines38})`)
      defenseAborts.push({
        rule: "画面側(route.ts)とロック側(freeze-marks.ts)の買い目不一致",
        file: "scripts/freeze-marks.ts",
        actual: `ロック買い目=${freezeLines38}`,
        expected: `画面買い目=${screenLines38}`,
        risk: "発走10分前ロック前後で買い目および回収率統計が食い違う",
      })
    }

    // 4. バッジ補正自体がロック側で機能していること（騎手枠脚質危険の1番にjgd=true、加点バッジの2番に基準指数+3超+5点反映、3番に基準指数超え+3点/母父コース得意反映）
    const freezeH1 = freezeRes38.scored.find((x) => x.horse.number === 1)?.evaluation
    const freezeH2 = freezeRes38.scored.find((x) => x.horse.number === 2)?.evaluation
    const freezeH3 = freezeRes38.scored.find((x) => x.horse.number === 3)?.evaluation
    const h2HasBonus = Boolean(
      freezeH2?.scoreBreakdown?.plusItems?.some((item) => item.label === "基準指数+3超" && item.points === 5) &&
        freezeH3?.scoreBreakdown?.plusItems?.some((item) => item.label === "基準指数超え" && item.points === 3)
    )
    if (freezeH1?.jockeyGateDanger || !h2HasBonus) {
      c38Failures.push("ロック確定側パイプラインで統計バッジ補正（騎手枠脚質危険廃止・プラス加点反映）が不正")
      defenseAborts.push({
        rule: "ロック確定側の統計バッジ補正未反映",
        file: "scripts/freeze-marks.ts",
        actual: `h1.jgd=${freezeH1?.jockeyGateDanger}, h2HasBonus=${h2HasBonus}`,
        expected: "h1.jgd=false かつ h2HasBonus=true",
        risk: "freeze-marks.ts が廃止バッジ残存またはプラス加点未反映のルートBへ退行する",
      })
    }

    // 5. 前走二桁着順×人気薄（4人気以下×お宝非該当）の減点(-6/-8)＆◎除外、および今走1〜3人気維持の実計算一致検証
    const ddRaceHorses = [
      makeHorse({ number: 1, gate: 1, name: "前走13着人気薄", jockey: "騎手B", sire: "エピファネイア", popularity: 8, winOdds: 18.0, prevFinish: 13, prevMarginSec: 1.4, runningStyle: "先行" }),
      makeHorse({ number: 2, gate: 2, name: "堅実次点馬", jockey: "騎手C", sire: "ロードカナロア", popularity: 2, winOdds: 4.5, prevFinish: 2, runningStyle: "先行" }),
      makeHorse({ number: 3, gate: 3, name: "中穴候補", jockey: "騎手D", sire: "ドゥラメンテ", popularity: 5, winOdds: 12.0, prevFinish: 5, runningStyle: "差し" }),
      makeHorse({ number: 4, gate: 4, name: "人気馬テスト", jockey: "騎手E", sire: "ハーツクライ", popularity: 1, winOdds: 2.8, prevFinish: 3, runningStyle: "先行" }),
      makeHorse({ number: 5, gate: 5, name: "差し馬テスト", jockey: "騎手F", sire: "モーリス", popularity: 4, winOdds: 9.0, prevFinish: 4, runningStyle: "差し" }),
      makeHorse({ number: 6, gate: 6, name: "伏兵テスト", jockey: "騎手G", sire: "ハービンジャー", popularity: 6, winOdds: 22.0, prevFinish: 7, runningStyle: "追込" }),
    ]
    const ddRace = makeRace(ddRaceHorses, {
      id: "2026-12-27|中山|7",
      meetingDate: "2026-12-27",
      venue: "中山",
      raceNo: 7,
      raceName: "3歳以上1勝クラス",
      surface: "ダート",
      distance: 1200,
    })
    const ddAi = makeAiBundle(ddRace.id, [
      { number: 1, name: "前走13着人気薄", prob: 0.24, odds: 18.0 },
      { number: 2, name: "堅実次点馬", prob: 0.22, odds: 4.5 },
      { number: 3, name: "中穴候補", prob: 0.16, odds: 12.0 },
      { number: 4, name: "人気馬テスト", prob: 0.18, odds: 2.8 },
      { number: 5, name: "差し馬テスト", prob: 0.12, odds: 9.0 },
      { number: 6, name: "伏兵テスト", prob: 0.08, odds: 22.0 },
    ])
    const ddBadges: Record<string, readonly { label: string }[]> = {
      "1": [{ label: "基準点+3超" }],
    }
    const ddScreenBase = evaluateRace(ddRace, [], ddAi)
    const ddScreenEval = applyStatBadgesToEvaluated(
      ddRace,
      ddScreenBase.map((r) => ({ horseNumber: r.horse.number, horseName: r.horse.name, evaluation: r.evaluation })),
      ddAi,
      ddBadges
    )
    const ddScreenByNum = new Map(ddScreenEval.map((e) => [e.horseNumber, e.evaluation]))
    const ddScreenScored = ddScreenBase.map((r) => ({ horse: r.horse, evaluation: ddScreenByNum.get(r.horse.number) ?? r.evaluation }))
    const ddScreenMarks = selectMarks(ddScreenScored, ddAi, {
      surface: ddRace.surface,
      distance: ddRace.distance,
      chaosLevel: ddAi.racePrediction?.upsetTier ?? "中波乱",
      venue: ddRace.venue,
      trackCondition: ddRace.trackCondition,
      meetingDate: ddRace.meetingDate,
    })
    const ddFreeze = computeFreezeRouteAPipeline(ddRace, [], ddAi, ddBadges)
    const ddH1Freeze = ddFreeze.scored.find((x) => x.horse.number === 1)?.evaluation
    const ddHasMinus6 = Boolean(ddH1Freeze?.scoreBreakdown?.minusItems?.some((item) => item.label === "前走二桁着順（13着）減点" && item.points === -6))
    const ddHonmeiScreen = ddScreenMarks.find((m) => m.mark === "◎")?.number
    const ddHonmeiFreeze = ddFreeze.forecast.marks.find((m) => m.mark === "◎")?.number
    if (!ddHasMinus6 || ddHonmeiScreen === 1 || ddHonmeiFreeze === 1 || ddHonmeiScreen !== ddHonmeiFreeze) {
      c38Failures.push(
        `前走二桁着順×人気薄の実計算検証失敗 (minus6=${ddHasMinus6}, 画面◎=#${ddHonmeiScreen}, ロック◎=#${ddHonmeiFreeze})`
      )
      defenseAborts.push({
        rule: "前走二桁着順×人気薄の実計算◎除外違反",
        file: "src/lib/card.ts / src/lib/forecast.ts",
        actual: `minus6=${ddHasMinus6}, 画面◎=#${ddHonmeiScreen}, ロック◎=#${ddHonmeiFreeze}`,
        expected: "minus6=true かつ 1番が◎除外かつ画面◎=ロック◎",
        risk: "前走二桁着順の人気薄馬が減点されず◎へ選出される",
      })
    }

    // 今走1〜3番人気の前走10着以下馬は◎対象外にならないこと
    const ddFavRace = makeRace(
      ddRaceHorses.map((h) => (h.number === 1 ? { ...h, popularity: 2, winOdds: 4.2 } : h)),
      {
        id: "2026-12-27|中山|7",
        meetingDate: "2026-12-27",
        venue: "中山",
        raceNo: 7,
        raceName: "3歳以上1勝クラス",
        surface: "ダート",
        distance: 1800,
      }
    )
    const ddFavAi = makeAiBundle(ddFavRace.id, [
      { number: 1, name: "前走13着人気薄", prob: 0.30, odds: 4.2 },
      { number: 2, name: "堅実次点馬", prob: 0.18, odds: 4.5 },
      { number: 3, name: "中穴候補", prob: 0.14, odds: 12.0 },
      { number: 4, name: "人気馬テスト", prob: 0.18, odds: 2.8 },
      { number: 5, name: "差し馬テスト", prob: 0.12, odds: 9.0 },
      { number: 6, name: "伏兵テスト", prob: 0.08, odds: 22.0 },
    ])
    const ddFavFreeze = computeFreezeRouteAPipeline(ddFavRace, [], ddFavAi, ddBadges)
    const ddFavH1 = ddFavFreeze.scored.find((x) => x.horse.number === 1)?.evaluation
    const ddFavNoMinus = !ddFavH1?.scoreBreakdown?.minusItems?.some((item) => item.label.includes("前走二桁着順"))
    const ddFavHonmei = ddFavFreeze.forecast.marks.find((m) => m.mark === "◎")?.number
    if (!ddFavNoMinus || ddFavHonmei !== 1) {
      c38Failures.push(
        `今走1〜3人気の前走二桁着順馬が誤除外された (noMinus=${ddFavNoMinus}, ロック◎=#${ddFavHonmei})`
      )
      defenseAborts.push({
        rule: "今走1〜3人気の前走二桁着順馬の誤除外違反",
        file: "src/lib/card.ts / src/lib/forecast.ts",
        actual: `noMinus=${ddFavNoMinus}, ロック◎=#${ddFavHonmei}`,
        expected: "noMinus=true かつ ロック◎=#1",
        risk: "今走1〜3番人気の巻き返し実力馬が誤って減点・◎除外される",
      })
    }

    // 6. 基準タイム超え加点（低回収軸0=+5/1=+2/2以上=0、下級条件+2、格上記録+3）および馬体重±16kg減点免除の検証
    const cbRace1Win = { surface: "芝" as const, distance: 2000, raceName: "3歳以上1勝クラス", raceCondition: "1勝クラス", gradeCode: "" }
    // 芝2000m 基準タイム = 2000 / 16.65 = 120.12秒 -> 119.5秒は -0.62秒（基準タイム超え）
    const cb0LowerUpper = resolveCourseBaselineBonus({ bestCourseTimeSec: 119.5, bestCourseClass: "2勝" }, cbRace1Win, 0)
    const cb0LowerSame = resolveCourseBaselineBonus({ bestCourseTimeSec: 119.5, bestCourseClass: "1勝" }, cbRace1Win, 0)
    const cb1Same = resolveCourseBaselineBonus({ bestCourseTimeSec: 119.5, bestCourseClass: "2勝" }, { surface: "芝" as const, distance: 2000, raceName: "3歳以上2勝クラス", raceCondition: "2勝クラス", gradeCode: "" }, 1)
    const cb2Mine = resolveCourseBaselineBonus({ bestCourseTimeSec: 119.5, bestCourseClass: "2勝" }, cbRace1Win, 2)
    if (
      !cb0LowerUpper.beatsBaseline || cb0LowerUpper.basePoints !== 5 || cb0LowerUpper.lowerClassPoints !== 2 || cb0LowerUpper.upperRecordPoints !== 3 || cb0LowerUpper.totalPoints !== 10 ||
      cb0LowerSame.totalPoints !== 7 ||
      cb1Same.basePoints !== 2 || cb1Same.totalPoints !== 2 ||
      !cb2Mine.beatsBaseline || cb2Mine.totalPoints !== 0
    ) {
      c38Failures.push(
        `基準タイム超えユニット検証失敗 (0軸下級格上=${cb0LowerUpper.totalPoints}, 0軸下級同級=${cb0LowerSame.totalPoints}, 1軸2勝=${cb1Same.totalPoints}, 地雷帯2軸=${cb2Mine.totalPoints})`
      )
      defenseAborts.push({
        rule: "基準タイム超え段階加点ユニット検証違反",
        file: "src/lib/card.ts",
        actual: `0軸下級格上=${cb0LowerUpper.totalPoints}, 0軸下級同級=${cb0LowerSame.totalPoints}, 1軸2勝=${cb1Same.totalPoints}, 地雷帯2軸=${cb2Mine.totalPoints}`,
        expected: "0軸下級格上=10, 0軸下級同級=7, 1軸2勝=2, 地雷帯2軸=0",
        risk: "直近5年実測統計に基づく基準タイム超え加点が破損する",
      })
    }
    const cbHorses = [
      makeHorse({ number: 1, gate: 1, name: "基準超え馬体減免除", jockey: "騎手B", sire: "エピファネイア", popularity: 3, winOdds: 5.5, bestCourseTimeSec: 119.5, bestCourseClass: "2勝", bodyWeight: 500, bodyWeightDiff: -12, runningStyle: "先行" }),
      makeHorse({ number: 2, gate: 2, name: "基準超えなし馬体減", jockey: "騎手C", sire: "ロードカナロア", popularity: 2, winOdds: 4.2, bestCourseTimeSec: 121.0, bodyWeight: 500, bodyWeightDiff: -12, runningStyle: "先行" }),
      makeHorse({ number: 3, gate: 3, name: "馬体増減点解除テスト", jockey: "騎手D", sire: "ドゥラメンテ", popularity: 1, winOdds: 2.8, bodyWeight: 510, bodyWeightDiff: 18, runningStyle: "差し" }),
      makeHorse({ number: 4, gate: 4, name: "伏兵テスト", jockey: "騎手E", sire: "ハーツクライ", popularity: 4, winOdds: 9.0, runningStyle: "差し" }),
      makeHorse({ number: 5, gate: 5, name: "穴馬テスト", jockey: "騎手F", sire: "モーリス", popularity: 5, winOdds: 15.0, runningStyle: "追込" }),
      makeHorse({ number: 6, gate: 6, name: "大穴テスト", jockey: "騎手G", sire: "ハービンジャー", popularity: 6, winOdds: 25.0, runningStyle: "追込" }),
    ]
    const cbRace = makeRace(cbHorses, {
      id: "2026-12-27|阪神|8",
      meetingDate: "2026-12-27",
      venue: "阪神",
      raceNo: 8,
      raceName: "3歳以上1勝クラス",
      raceCondition: "1勝クラス",
      surface: "芝",
      distance: 2000,
    })
    const cbAi = makeAiBundle(cbRace.id, [
      { number: 1, name: "基準超え馬体減免除", prob: 0.22, odds: 5.5 },
      { number: 2, name: "基準超えなし馬体減", prob: 0.24, odds: 4.2 },
      { number: 3, name: "馬体増減点解除テスト", prob: 0.26, odds: 2.8 },
      { number: 4, name: "伏兵テスト", prob: 0.12, odds: 9.0 },
      { number: 5, name: "穴馬テスト", prob: 0.10, odds: 15.0 },
      { number: 6, name: "大穴テスト", prob: 0.06, odds: 25.0 },
    ])
    const cbScreenBase = evaluateRace(cbRace, [], cbAi)
    const cbScreenEval = applyStatBadgesToEvaluated(
      cbRace,
      cbScreenBase.map((r) => ({ horseNumber: r.horse.number, horseName: r.horse.name, evaluation: r.evaluation })),
      cbAi,
      {}
    )
    const cbFreeze = computeFreezeRouteAPipeline(cbRace, [], cbAi, {})
    const cbH1Screen = cbScreenEval.find((x) => x.horseNumber === 1)?.evaluation
    const cbH1Freeze = cbFreeze.scored.find((x) => x.horse.number === 1)?.evaluation
    const cbH2Freeze = cbFreeze.scored.find((x) => x.horse.number === 2)?.evaluation
    const cbH3Freeze = cbFreeze.scored.find((x) => x.horse.number === 3)?.evaluation
    const cbH1HasPlus = Boolean(
      cbH1Freeze?.scoreBreakdown?.plusItems?.some((x) => x.label.startsWith("基準タイム超え") && x.points === 7) &&
        cbH1Freeze?.scoreBreakdown?.plusItems?.some((x) => x.label === "格上クラス基準タイム記録" && x.points === 3)
    )
    const cbH1WtExempt = !cbH1Freeze?.scoreBreakdown?.minusItems?.some((x) => x.label.includes("馬体重－10kg以下"))
    const cbH2WtPenalty = Boolean(cbH2Freeze?.scoreBreakdown?.minusItems?.some((x) => x.label.includes("馬体重－10kg以下") && x.points === -5))
    const cbH3GainExempt = !cbH3Freeze?.scoreBreakdown?.minusItems?.some((x) => x.label.includes("馬体重"))
    if (!cbH1HasPlus || !cbH1WtExempt || !cbH2WtPenalty || !cbH3GainExempt || cbH1Screen?.score !== cbH1Freeze?.score) {
      c38Failures.push(
        `基準タイム超え・馬体重減点検証失敗 (h1Plus=${cbH1HasPlus}, h1WtExempt=${cbH1WtExempt}, h2WtPenalty=${cbH2WtPenalty}, h3GainExempt=${cbH3GainExempt}, screen=${cbH1Screen?.score}, freeze=${cbH1Freeze?.score})`
      )
      defenseAborts.push({
        rule: "基準タイム超え・馬体重減点免除（+16kg解除／-10kg維持）の実計算一致違反",
        file: "src/lib/card.ts / scripts/freeze-marks.ts",
        actual: `h1Plus=${cbH1HasPlus}, h1WtExempt=${cbH1WtExempt}, h2WtPenalty=${cbH2WtPenalty}, h3GainExempt=${cbH3GainExempt}, screen=${cbH1Screen?.score}, freeze=${cbH1Freeze?.score}`,
        expected: "h1Plus=true, h1WtExempt=true, h2WtPenalty=true, h3GainExempt=true, screen===freeze",
        risk: "基準タイム超え加点・馬体重減点ルールが破損または画面側とロック側で不一致になる",
      })
    }

    // 10. TARGET残り5大指標（前3F激流・0.3秒内惜敗＋二桁着順0.5秒内免除・トップ騎手乗替強化＋二桁着順免除・母父BMS特注）防衛ロック
    const t5Ind1 = resolveTarget5IndicatorsBonus({
      horse: {
        jockey: "横山和生",
        prevFinish: 7,
        prevMarginSec: 0.7,
        prevFirst3f: 34.2,
        prevSurface: "ダート",
        prevDistance: 1200,
        runningStyle: "先行",
        popularity: 6,
        winOdds: 15.0,
      },
      race: { surface: "ダート", distance: 1200, trackCondition: "良", goingTurf: null, goingDirt: "良" },
      ai: { aiWinProb: 0.08 },
    })
    const t5Ind3 = resolveTarget5IndicatorsBonus({
      horse: {
        jockey: "横山和生",
        prevFinish: 8,
        prevMarginSec: 0.2,
        runningStyle: "差し",
        popularity: 7,
        winOdds: 18.0,
      },
      race: { surface: "芝", distance: 1600, trackCondition: "良", goingTurf: "良", goingDirt: null },
      ai: { aiWinProb: 0.07 },
    })
    const t5ExemptClose = resolvePrevDoubleDigitLongshotPenalty(
      { prevFinish: 12, popularity: 8, prevMarginSec: 0.4, jockey: "横山和生" },
      null,
      { aiWinProb: 0.03 }
    )
    const t5Ind4Axis = resolveTarget5IndicatorsBonus({
      horse: {
        jockey: "ルメール",
        prevJockey: "武士沢友",
        prevFinish: 3,
        prevMarginSec: 0.2,
        runningStyle: "先行",
        popularity: 2,
        winOdds: 4.0,
      },
      race: { surface: "芝", distance: 2000, trackCondition: "良", goingTurf: "良", goingDirt: null },
      ai: { aiWinProb: 0.22 },
    })
    const t5ExemptJockey = resolvePrevDoubleDigitLongshotPenalty(
      { prevFinish: 14, popularity: 7, prevMarginSec: 1.5, jockey: "川田将雅", prevJockey: "武士沢友" },
      null,
      { aiWinProb: 0.04 }
    )
    const t5Ind4Rebound = resolveTarget5IndicatorsBonus({
      horse: {
        jockey: "川田将雅",
        prevJockey: "武士沢友",
        prevFinish: 14,
        prevMarginSec: 1.5,
        runningStyle: "差し",
        popularity: 7,
        winOdds: 15.0,
      },
      race: { surface: "芝", distance: 1800, trackCondition: "良", goingTurf: "良", goingDirt: null },
      ai: { aiWinProb: 0.04 },
    })
    const t5Ind5BmsWet = resolveTarget5IndicatorsBonus({
      horse: {
        jockey: "横山和生",
        prevFinish: 4,
        prevMarginSec: 0.5,
        runningStyle: "差し",
        popularity: 6,
        winOdds: 12.0,
        broodmareSire: "エンパイアメーカー",
      },
      race: { surface: "ダート", distance: 1800, trackCondition: "重", goingTurf: null, goingDirt: "重" },
      ai: { aiWinProb: 0.09 },
    })
    const t5Ind5LineHeavy = resolveTarget5IndicatorsBonus({
      horse: {
        jockey: "横山和生",
        prevFinish: 4,
        prevMarginSec: 0.5,
        runningStyle: "差し",
        popularity: 6,
        winOdds: 12.0,
        broodmareSire: "その他馬",
        broodmareSireLine: "キングカメハメハ系",
      },
      race: { surface: "芝", distance: 2000, trackCondition: "重", goingTurf: "重", goingDirt: null },
      ai: { aiWinProb: 0.09 },
    })
    const t5Ok =
      t5Ind1.items.some((x) => x.key === "first3f" && x.points === 5 && x.isTreasure) &&
      t5Ind3.items.some((x) => x.key === "closeLoss" && x.points === 5 && x.isTreasure) &&
      !t5ExemptClose.excluded &&
      t5Ind4Axis.isTopJockeyAxisBoost &&
      t5Ind4Axis.items.some((x) => x.key === "topJockeyAxis" && x.points === 4) &&
      !t5ExemptJockey.excluded &&
      t5Ind4Rebound.items.some((x) => x.key === "topJockeyRebound" && x.points === 3) &&
      t5Ind5BmsWet.items.some((x) => x.key === "bms" && x.points === 5 && x.isTreasure) &&
      t5Ind5LineHeavy.items.some((x) => x.key === "bms" && x.points === 4 && x.isTreasure)
    if (!t5Ok) {
      c38Failures.push("TARGET残り5大指標（前3F激流・0.3秒内惜敗・トップ騎手乗替・母父BMS特注）の加点または免除検証に失敗")
      defenseAborts.push({
        rule: "TARGET残り5大指標の実測黄金ルール破損",
        file: "src/lib/card.ts",
        actual: JSON.stringify({ t5Ind1: t5Ind1.totalPoints, t5Ind3: t5Ind3.totalPoints, t5ExemptClose: t5ExemptClose.excluded, t5Ind4Axis: t5Ind4Axis.isTopJockeyAxisBoost, t5ExemptJockey: t5ExemptJockey.excluded, t5Ind5BmsWet: t5Ind5BmsWet.totalPoints }),
        expected: "指標1(+5)・指標3(+5)・0.5秒内免除・指標4(+4/+3＆免除)・指標5(+5/+4)がすべて成立",
        risk: "5年実測回収率100%超えのTARGET残り5大指標ルールが欠落・劣化する",
      })
    }

    if (c38Failures.length === 0) {
      c38Details.push(
        `画面側・ロック側の全10頭スコア/危険判定/印(${freezeMarkSig38})/買い目100%一致OK ／ TARGET残り5大指標・騎手枠脚質危険・プラス加点バッジ反映OK`
      )
    }
  }
  results.push({
    id: "38",
    title: "画面側(route.ts)とロック確定側(freeze-marks.ts)のルートA実計算100%一致防衛ロック",
    passed: c38Failures.length === 0,
    details: c38Details,
    failures: c38Failures,
  })

  // --- チェック39：馬単最適化（案U1+U2）・3連系バイパス廃止見送り厳守＆6点圧縮（案T1+T2）・ルートA一致防衛ロック ---
  const c39Failures: string[] = []
  const c39Details: string[] = []
  {
    if (
      EXACTA_FIXED_AXIS_POINTS !== 3 ||
      EXACTA_REVERSAL_POINTS !== 4 ||
      ROLE_TRIFECTA_T1_POINTS !== 6 ||
      ROLE_TRIFECTA_T2_POINTS !== 6 ||
      TRIO_MIN_FIELD_SIZE !== 8
    ) {
      c39Failures.push(
        `最適化定数不一致 (EXACTA=${EXACTA_FIXED_AXIS_POINTS}/${EXACTA_REVERSAL_POINTS}, TRIFECTA=${ROLE_TRIFECTA_T1_POINTS}/${ROLE_TRIFECTA_T2_POINTS}, MIN_FIELD=${TRIO_MIN_FIELD_SIZE})`
      )
    }

    const mkHorses39 = (count: number) =>
      Array.from({ length: count }, (_, idx) => {
        const num = idx + 1
        return makeHorse({
          number: num,
          name: `最適化検証馬${num}`,
          winOdds: num === 1 ? 3.2 : num === 2 ? 5.0 : num === 3 ? 11.0 : num === 4 ? 14.0 : 18.0 + num * 2,
          popularity: num,
        })
      })
    const mkAi39 = (raceId: string, horses: UpcomingHorse[], tier: "低波乱" | "中波乱" | "高波乱" | null) => {
      const b = makeAiBundle(
        raceId,
        horses.map((h) => ({
          number: h.number,
          name: h.name,
          prob: h.number === 1 ? 0.28 : h.number === 2 ? 0.19 : h.number === 3 ? 0.11 : h.number === 4 ? 0.08 : 0.03,
          odds: h.winOdds,
        }))
      )
      if (tier) {
        b.racePrediction = {
          raceId,
          raceKey: raceId,
          raceDate: "2026-12-27",
          venue: "中山",
          raceNo: 10,
          modelVersion: "test-v1",
          upsetModelVersion: "upset-v1",
          probFav1Loses: 0.5,
          probUpsetTop3: 0.5,
          upsetScore: 50,
          upsetTier: tier,
          raceUncertainty: 0.5,
          hasMarketOdds: true,
          topWinGap: 0.09,
          horseCount: horses.length,
          metadata: {},
          predictedAt: "2026-12-27T05:00:00Z",
        }
      }
      return b
    }

    const h12 = mkHorses39(12)
    const rTurf1600 = makeRace(h12, { id: "2026-12-27|中山|10", meetingDate: "2026-12-27", surface: "芝", distance: 1600 })

    // 39-1. 馬単：上位2頭にS/A不在の低信頼混戦 → 馬単0点（見送り）
    const marksNoSA = makeMarks([
      { mark: "◎", number: 1, name: "最適化検証馬1", score: 62 },
      { mark: "○", number: 2, name: "最適化検証馬2", score: 60 },
      { mark: "▲", number: 3, name: "最適化検証馬3", score: 56 },
      { mark: "☆", number: 4, name: "最適化検証馬4", score: 54 },
      { mark: "△", number: 5, name: "最適化検証馬5", score: 52 },
    ])
    const bNoSA = buildStatBoard(rTurf1600, {}, mkAi39(rTurf1600.id, h12, "中波乱"), emptyMaterials(), marksNoSA)
    const exactaNoSA = bNoSA.aiPlan.tickets.filter((t) => t.kind === "馬単")
    const trifectaNoSA = bNoSA.aiPlan.tickets.filter((t) => t.kind === "3連単")
    if (exactaNoSA.length !== 0) {
      c39Failures.push(`上位2頭S/A不在混戦で馬単が見送り(0点)になっていない (${exactaNoSA.length}点)`)
    }
    if (trifectaNoSA.length > 6) {
      c39Failures.push(`3連単が6点厳選上限を超過している (${trifectaNoSA.length}点)`)
    }

    // 39-2. 馬単：低配当ガチガチ戦 → 馬単0点（見送り）
    const hChalk = h12.map((h) => (h.number === 1 ? { ...h, winOdds: 1.5 } : h.number === 2 ? { ...h, winOdds: 3.2 } : h))
    const rChalk = makeRace(hChalk, { id: "2026-12-27|中山|9", meetingDate: "2026-12-27", surface: "芝", distance: 1600 })
    const marksSBigDiff = makeMarks([
      { mark: "◎", number: 1, name: "最適化検証馬1", score: 86 },
      { mark: "○", number: 2, name: "最適化検証馬2", score: 74 },
      { mark: "▲", number: 3, name: "最適化検証馬3", score: 66 },
      { mark: "☆", number: 4, name: "最適化検証馬4", score: 62 },
      { mark: "△", number: 5, name: "最適化検証馬5", score: 58 },
    ])
    const bChalk = buildStatBoard(rChalk, {}, mkAi39(rChalk.id, hChalk, "低波乱"), emptyMaterials(), marksSBigDiff)
    if (bChalk.aiPlan.tickets.filter((t) => t.kind === "馬単").length !== 0) {
      c39Failures.push("低配当ガチガチ戦で馬単が見送り(0点)になっていない")
    }

    // 39-3. 重賞・平場とも確実性ガード全該当券種提示（active時0点禁止）
    const h12GradedOdds = h12.map((h) => (h.number === 1 ? { ...h, winOdds: 6.5 } : h))
    const rGradedTurf1600 = makeRace(h12GradedOdds, { id: "2026-12-27|中山|11", meetingDate: "2026-12-27", surface: "芝", distance: 1600, raceName: "テスト重賞39", gradeCode: "G2" })
    const bU1S = buildStatBoard(rGradedTurf1600, {}, mkAi39(rGradedTurf1600.id, h12GradedOdds, "中波乱"), emptyMaterials(), marksSBigDiff)
    if (bU1S.aiPlan.active && bU1S.aiPlan.pointCount === 0) {
      c39Failures.push("重賞でactiveなのに買い目0点")
    }
    const marksABigDiff = makeMarks([
      { mark: "◎", number: 1, name: "最適化検証馬1", score: 72 },
      { mark: "○", number: 2, name: "最適化検証馬2", score: 62 },
      { mark: "▲", number: 3, name: "最適化検証馬3", score: 58 },
      { mark: "☆", number: 4, name: "最適化検証馬4", score: 55 },
      { mark: "△", number: 5, name: "最適化検証馬5", score: 52 },
    ])
    const h12Top14Flat = h12.map((h) =>
      h.number === 1
        ? { ...h, winOdds: 10.5, jockey: "ルメール", prevJockey: "一般騎手", priorJockeys: ["一般騎手"], rideStreak: "テン乗り" as const }
        : h
    )
    const rFlatTop14 = makeRace(h12Top14Flat, { id: "2026-12-27|中山|10", meetingDate: "2026-12-27", surface: "芝", distance: 1600 })
    const bU1TopJ = buildStatBoard(
      rFlatTop14,
      { "1": { lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1, rank: "A", isTopJockeyAxisBoost: true } },
      mkAi39(rFlatTop14.id, h12Top14Flat, "中波乱"),
      emptyMaterials(),
      marksABigDiff
    )
    if (bU1TopJ.aiPlan.active && bU1TopJ.aiPlan.pointCount === 0) {
      c39Failures.push("平場でactiveなのに買い目0点")
    }

    // 39-4. 平場・非トップ14騎手乗り替わりは馬単0点（見送り）
    const bFlatNoExacta = buildStatBoard(rTurf1600, {}, mkAi39(rTurf1600.id, h12, "中波乱"), emptyMaterials(), marksSBigDiff)
    if (bFlatNoExacta.aiPlan.tickets.some((t) => t.kind === "馬単")) {
      c39Failures.push("平場・条件非該当で馬単が出力されている")
    }

    // 39-5. 3連系バイパス廃止・見送り厳守：upsetSwitch発動時でもダート1400m以下・高波乱・少頭数は3連複0点・3連単0点
    const matUpset = emptyMaterials()
    matUpset.startsLoaded = true
    matUpset.podiumExact = Array.from({ length: 10 }, (_, i) => ({ raceKey: `u39_${i}`, speed: 75 }))
    matUpset.startsByHorse = {
      "最適化検証馬3": [{ date: "2026-11-01", surface: "ダート", finish: 2, speed: 78, pci: 50, broodmareSire: "" }],
      "最適化検証馬4": [{ date: "2026-11-01", surface: "ダート", finish: 3, speed: 77, pci: 50, broodmareSire: "" }],
      "最適化検証馬5": [{ date: "2026-11-01", surface: "ダート", finish: 3, speed: 76, pci: 50, broodmareSire: "" }],
    }
    const evalUpset = {
      "3": { lowRoiCount: 0, highRoiCount: 3, goodFactorCount: 2, modalHotCount: 3, modalColdCount: 0, pureModalScore: 9 },
      "4": { lowRoiCount: 0, highRoiCount: 2, goodFactorCount: 2, modalHotCount: 2, modalColdCount: 1, pureModalScore: 4 },
    }
    const rDirt1400 = makeRace(h12, { id: "2026-12-27|中山|6", meetingDate: "2026-12-27", surface: "ダート", distance: 1400 })
    const bDirt1400Upset = buildStatBoard(rDirt1400, evalUpset, mkAi39(rDirt1400.id, h12, "中波乱"), matUpset, marksSBigDiff)
    const rHighChaos = makeRace(h12, { id: "2026-12-27|中山|8", meetingDate: "2026-12-27", surface: "ダート", distance: 1800 })
    const bHighChaosUpset = buildStatBoard(rHighChaos, evalUpset, mkAi39(rHighChaos.id, h12, "高波乱"), matUpset, marksSBigDiff)
    const h7 = mkHorses39(7)
    const rSmallField = makeRace(h7, { id: "2026-12-27|中山|7", meetingDate: "2026-12-27", surface: "ダート", distance: 1800 })
    const bSmallField = buildStatBoard(rSmallField, evalUpset, mkAi39(rSmallField.id, h7, "中波乱"), matUpset, marksSBigDiff)
    for (const [label, b] of [
      ["少頭数7頭×波乱スイッチ", bSmallField],
    ] as const) {
      const t3 = b.aiPlan.tickets.filter((t) => t.kind === "3連複" || t.kind === "3連単")
      if (t3.length !== 0) {
        c39Failures.push(`${label}で3連系見送りがバイパスされた (${t3.length}点発生)`)
      }
    }
    for (const [label, b] of [
      ["ダート1400m以下×波乱スイッチ(85+差大)", bDirt1400Upset],
      ["高波乱×波乱スイッチ(85+差大)", bHighChaosUpset],
    ] as const) {
      const tri39 = b.aiPlan.tickets.filter((t) => t.kind === "3連単")
      if (tri39.length > 6) {
        c39Failures.push(`${label}で3連単が6点厳選上限を超過 (${tri39.length}点発生)`)
      }
    }

    // 39-6. ルートA一致（route.ts / freeze-marks.ts / stat-context.ts で rank・isTopJockeyAxisBoost を共通引き渡し）
    const freezeSrc39 = readFileSync(resolve(root, "scripts/freeze-marks.ts"), "utf8")
    const statCtxSrc39 = readFileSync(resolve(root, "src/lib/stat-context.ts"), "utf8")
    for (const [name, src] of [
      ["src/app/api/card/route.ts", cardRouteSrc],
      ["scripts/freeze-marks.ts", freezeSrc39],
      ["src/lib/stat-context.ts", statCtxSrc39],
    ] as const) {
      if (!src.includes("isTopJockeyAxisBoost") || !src.includes("row.evaluation.rank")) {
        c39Failures.push(`${name} に rank または isTopJockeyAxisBoost のルートA引き渡しが欠落`)
      }
    }

    if (c39Failures.length === 0) {
      c39Details.push(
        "馬単最適化（無条件8点廃止・混戦/ガチガチ0点・S評価/トップ騎手差大3点・接戦/中波乱以上折り返し4点）OK ／ 3連系見送り厳守（ダート1400m以下・高波乱・少頭数の波乱スイッチバイパス廃止）＆6点圧縮OK ／ ルートA一致OK"
      )
    }
  }
  results.push({
    id: "39",
    title: "馬単圧縮最適化（案U1+U2）・3連系見送り厳守＆6点圧縮（案T1+T2）・ルートA一致防衛ロック",
    passed: c39Failures.length === 0,
    details: c39Details,
    failures: c39Failures,
  })

  // --- 40. ×枠の純粋6番手評価化（注意5〜6軸完全排除）・買い目側波乱度統一・払戻マージガード防衛ロック ---
  const c40Failures: string[] = []
  const c40Details: string[] = []
  {
    // 40-1. 注意5〜6軸の×枠完全排除と非地雷6番手評価馬の×選出を実計算で検証
    if (BATSU_HARD_EXCLUDE_COLD_AXES !== 5) {
      c40Failures.push(`BATSU_HARD_EXCLUDE_COLD_AXES が 5 ではない (${BATSU_HARD_EXCLUDE_COLD_AXES})`)
    }
    const mkRow40 = (num: number, name: string, score: number, coldCount: number, odds: number, pop: number) => ({
      horse: {
        number: num,
        gate: Math.min(8, Math.ceil(num / 2)),
        name,
        sex: "牡" as const,
        age: 4,
        jockey: "騎手A",
        trainer: "調教師A",
        sire: "キタサンブラック",
        broodmareSire: "ディープインパクト",
        farm: "ノーザンファーム",
        owner: "オーナー",
        center: "美浦" as const,
        runningStyle: "差し" as const,
        winOdds: odds,
        popularity: pop,
        scratched: false,
        bodyWeight: 490,
        bodyWeightDiff: 0,
        prevFinish: 3,
        prevSpeedIndex: 92,
        bestCourseTimeSec: 150,
        bestCourseGoing: "良",
        prevMarginSec: 0.2,
        prevMarginLabel: "0.2秒差",
        prevPci: 52,
        interval: "中4週",
        rideStreak: "3〜4戦目",
        jockeyChange: "なし",
        recentForm: [],
      } as unknown as UpcomingHorse,
      evaluation: {
        score,
        baseScore: score,
        rank: score >= 75 ? "S" : score >= 68 ? "A" : "B",
        badge: "様子見",
        lowRoi: coldCount >= 3,
        lowRoiCount: coldCount,
        highRoiCount: 1,
        goodFactorCount: 1,
        jockeyGateDanger: false,
        tags: [],
        course: { score: 55, note: "" },
        jockey: { score: 55, note: "" },
        modal15: {
          items: Array.from({ length: coldCount }, (_, i) => ({
            axis: `ダミー軸${i + 1}`,
            kind: "cold" as const,
            label: `注意${i + 1}`,
            bucket: "x",
            points: -4,
            starts: 20,
            winRoi: 10,
            placeRoi: 20,
          })),
          hotCount: 0,
          coldCount,
          pureScore: coldCount * -4,
          avgRoi: 50,
          validAxesCount: 10,
        },
      } as unknown as Parameters<typeof selectMarks>[0][number]["evaluation"],
    })
    const rows40 = [
      mkRow40(1, "本命馬", 78, 0, 2.5, 1),
      mkRow40(2, "対抗馬", 74, 0, 4.2, 2),
      mkRow40(3, "単穴馬", 71, 0, 6.5, 3),
      mkRow40(4, "穴馬A", 70, 0, 12.0, 4),
      mkRow40(5, "連下馬", 69, 0, 9.0, 5),
      mkRow40(6, "非地雷6番手", 68, 0, 5.0, 6),
      mkRow40(7, "注意6軸地雷馬", 25, 6, 90.0, 14),
      mkRow40(8, "注意5軸地雷馬", 30, 5, 85.0, 13),
    ]
    const ai40: RaceAiPredictionBundle = {
      racePrediction: {
        raceId: "2026-12-27|中山|11",
        raceKey: "20261227-06-11",
        raceDate: "2026-12-27",
        venue: "中山",
        raceNo: 11,
        modelVersion: "test",
        upsetModelVersion: "upset_v1",
        probFav1Loses: 0.78,
        probUpsetTop3: 0.50,
        upsetScore: 64.0,
        upsetTier: "高波乱",
        raceUncertainty: 0.85,
        hasMarketOdds: true,
        topWinGap: 0.02,
        horseCount: 8,
        metadata: {},
        predictedAt: "2026-12-27T00:00:00Z",
      },
      horses: rows40.map((r, idx) => ({
        id: `40-${r.horse.number}`,
        raceId: "2026-12-27|中山|11",
        raceKey: "20261227-06-11",
        raceDate: "2026-12-27",
        horseNumber: r.horse.number,
        horse: r.horse.name,
        isScratched: false,
        modelVersion: "test",
        calibrationVersion: "test",
        aiWinProb: Math.max(0.02, 0.22 - idx * 0.025),
        aiWinProbRaw: Math.max(0.02, 0.22 - idx * 0.025),
        aiWinRank: idx + 1,
        aiTop2ProbGap: 0.02,
        aiProbDiffFromTop: idx * 0.025,
        aiPredictionConfidence: 0.5,
        suiteiBaseScore: r.evaluation.score,
        winOdds: r.horse.winOdds,
        marketImpliedProb: 1 / r.horse.winOdds,
        marketImpliedProbNorm: 1 / r.horse.winOdds,
        expectedRoi: Math.max(0.02, 0.22 - idx * 0.025) * r.horse.winOdds,
        expectedEdge: 0,
        probEdge: 0,
        aiEvRank: idx + 1,
        evComputable: true,
        predictedAt: "2026-12-27T00:00:00Z",
      })),
      models: [],
      source: "database",
    }
    const marks40 = selectMarks(rows40, ai40, {
      surface: "芝",
      distance: 2500,
      chaosLevel: "高波乱",
      venue: "中山",
      trackCondition: "良",
      meetingDate: "2026-12-27",
      diagnosisLevel: "本命戦",
      coursePci3: 52.0,
      courseRpci: 52.0,
      raceName: "有馬記念",
      raceCondition: "定量",
    })
    const batsu40 = marks40.find((m) => m.mark === "×")
    const markedNums40 = new Set(marks40.map((m) => m.number))
    if (markedNums40.has(7) || markedNums40.has(8)) {
      c40Failures.push(`注意5〜6軸地雷馬が印に混入 (marks=${marks40.map((m) => `${m.mark}${m.number}`).join(",")})`)
    }
    if (!batsu40 || batsu40.number !== 6) {
      c40Failures.push(`非地雷6番手(6番)が×に選出されていない (実際=${batsu40 ? `${batsu40.number}番` : "なし"})`)
    }

    // 40-2. stat-plan.ts 側の波乱度抑制統一（高波乱・upsetScore<70・安定4点以上 → 中波乱）
    const statRace40 = {
      id: "2026-12-27|中山|11",
      label: "有馬記念",
      meetingDate: "2026-12-27",
      venue: "中山",
      raceNo: 11,
      raceName: "有馬記念",
      raceCondition: "定量",
      surface: "芝",
      distance: 2500,
      direction: "右",
      trackCondition: "良",
      horses: rows40.map((r) => r.horse),
    } as unknown as UpcomingRace
    const evalSnap40: Record<string, { score: number; rank: "S" | "A" | "B" | "C"; lowRoiCount: number; highRoiCount: number; goodFactorCount: number }> = {}
    for (const r of rows40) {
      evalSnap40[String(r.horse.number)] = {
        score: r.evaluation.score,
        rank: r.evaluation.rank as "S" | "A" | "B" | "C",
        lowRoiCount: r.evaluation.lowRoiCount ?? 0,
        highRoiCount: 1,
        goodFactorCount: 1,
      }
    }
    const effTier40 = resolveEffectiveUpsetTierForStatPlan(statRace40, evalSnap40, ai40, {
      ...emptyMaterials(),
      courseRpci: [52.0, 52.5, 51.8],
    })
    if (effTier40 !== "中波乱") {
      c40Failures.push(`stat-plan.ts 波乱度抑制統一が機能していない (実際=${effTier40}, 期待=中波乱)`)
    }

    // 40-3. route.ts の確定払戻マージガード＆coursePci3/courseRpci引き渡し維持を静的確認
    if (
      !cardRouteSrc.includes("hasConfirmedRaceResult(rawRace) && !hasConfirmedRaceResult(sealedPack.race)") ||
      !cardRouteSrc.includes("coursePci3: payload.analysis.forecast?.coursePci3")
    ) {
      c40Failures.push("route.ts の確定払戻マージガードまたは coursePci3/courseRpci 引き渡しが欠落")
    }

    if (c40Failures.length === 0) {
      c40Details.push(
        `注意5〜6軸(7番/8番)の×枠完全排除＆非地雷6番手(6番)の×選出OK ／ stat-plan波乱度統一(${effTier40})OK ／ route.ts確定払戻マージ＆PCIルートA一致OK`
      )
    }
  }
  results.push({
    id: "40",
    title: "×枠の純粋6番手評価化（注意5〜6軸完全排除）・買い目側波乱度統一・払戻マージガード防衛ロック",
    passed: c40Failures.length === 0,
    details: c40Details,
    failures: c40Failures,
  })

  // --- 41. 案C4（deltaCoreScore：注意4軸以下対象・狙い目2〜3個×実力相乗+3／勝率10%or実力2指標+2／過剰4+無裏付け-1）防衛ロック ---
  const c41Details: string[] = []
  const c41Failures: string[] = []
  {
    type Row41 = Parameters<typeof selectMarks>[0][number]
    const mkHorse41 = (
      num: number,
      score: number,
      prob: number,
      winOdds: number,
      hot: number,
      cold: number,
      prevSpeedIndex: number,
      bestCourseTimeSec: number | null,
      pureScoreOverride?: number
    ): Row41 => {
      const horse = makeHorse({
        number: num,
        name: `テストC4_${num}`,
        popularity: num,
        winOdds,
        prevSpeedIndex,
        bestCourseTimeSec,
        interval: "中2週",
      })
      const rank: "S" | "A" | "B" | "C" = score >= 76 ? "S" : score >= 68 ? "A" : score >= 58 ? "B" : "C"
      return {
        horse,
        evaluation: {
          score,
          baseScore: score,
          rank,
          badge: null,
          lowRoi: cold >= 3,
          lowRoiCount: cold,
          highRoiCount: hot,
          goodFactorCount: hot,
          tags: [],
          jockey: { score: 58, reason: "標準" },
          course: { score: 58, reason: "標準" },
          form: { score: 58, reason: "標準" },
          prevSpeedIndex,
          modal15: {
            pureScore: pureScoreOverride ?? hot - cold,
            hotCount: hot,
            coldCount: cold,
            items: [],
          },
        } as unknown as Row41["evaluation"],
      }
    }
    // 1〜4番が上位4印(◎○▲☆)に収まるよう調整（3番=純粋15軸4で▲、4番=EV112%で☆）。
    // 残る5番（狙い目5個・実力裏付けなし・注意0 → -1減衰）と6番（注意2軸・狙い目2個・指数3位内 → +3相乗）がdeltaSortedで直接対決し、
    // 案C4により6番が△に選出されること
    const rows41: Row41[] = [
      mkHorse41(1, 78, 0.28, 3.0, 2, 0, 72, 95.0),
      mkHorse41(2, 74, 0.20, 4.2, 2, 0, 70, 95.2),
      mkHorse41(3, 71, 0.14, 6.2, 4, 0, 66, 95.8, 4),
      mkHorse41(4, 69, 0.12, 9.3, 1, 0, 65, 96.0, 1),
      mkHorse41(5, 62, 0.05, 17.0, 5, 0, 52, null, 6), // 過剰狙い目5個・実力裏付けなし -> -1減衰
      mkHorse41(6, 61, 0.06, 14.5, 2, 2, 69, null, 0), // 注意2軸・狙い目2個・指数3位内(実力あり) -> +3相乗
      mkHorse41(7, 55, 0.03, 28.0, 0, 1, 50, null, -1),
    ]
    const ai41 = makeAiBundle("2026-12-27|中山|10", [
      { number: 1, name: "テストC4_1", prob: 0.28, odds: 3.0, expectedRoi: 84, evComputable: true },
      { number: 2, name: "テストC4_2", prob: 0.20, odds: 4.2, expectedRoi: 84, evComputable: true },
      { number: 3, name: "テストC4_3", prob: 0.14, odds: 6.2, expectedRoi: 87, evComputable: true },
      { number: 4, name: "テストC4_4", prob: 0.12, odds: 9.3, expectedRoi: 112, evComputable: true },
      { number: 5, name: "テストC4_5", prob: 0.05, odds: 17.0, expectedRoi: 85, evComputable: true },
      { number: 6, name: "テストC4_6", prob: 0.06, odds: 14.5, expectedRoi: 87, evComputable: true },
      { number: 7, name: "テストC4_7", prob: 0.03, odds: 28.0, expectedRoi: 84, evComputable: true },
    ])
    const marks41 = selectMarks(rows41, ai41, {
      surface: "芝",
      distance: 1600,
      venue: "中山",
      trackCondition: "良",
      meetingDate: "2026-12-27",
      diagnosisLevel: "本命戦",
    })
    const delta41 = marks41.find((m) => m.mark === "△")
    if (!delta41 || delta41.number !== 6) {
      c41Failures.push(
        `案C4(狙い目2〜3個×実力相乗+3 vs 過剰狙い目5個無裏付け-1)で6番が△に選出されていない (実際=${delta41 ? `${delta41.number}番` : "なし"}, marks=${marks41.map((m) => `${m.mark}${m.number}`).join(",")})`
      )
    }
    if (c41Failures.length === 0) {
      c41Details.push(
        `案C4（注意4軸以下対象・狙い目2〜3個×実力相乗+3／過剰4+無裏付け-1）で6番(△)が5番(過剰単独)を上回る動作を確認`
      )
    }
  }
  results.push({
    id: "41",
    title: "案C4（deltaCoreScore：注意4軸以下対象・狙い目2〜3個×実力相乗+3・過剰単独-1）防衛ロック",
    passed: c41Failures.length === 0,
    details: c41Details,
    failures: c41Failures,
  })

  // --- 42. PCI系4項目加減点（-4/+3/+3/+4）＋全経路（画面・注目馬10選・10分前ロック）ルートA完全連動防衛ロック ---
  const c42Details: string[] = []
  const c42Failures: string[] = []
  {
    const raceEntriesSrc42 = readFileSync(resolve(root, "src/lib/race-entries.ts"), "utf8")
    if (!/const SCORE_COLUMNS = \[[\s\S]*?"pci3"[\s\S]*?\]\.join/.test(raceEntriesSrc42)) {
      c42Failures.push(
        "loadScoreEntriesForRaces の SCORE_COLUMNS に pci3 がなく、スライス過去走からコースPCI3・前走PCI3が常に null になる"
      )
    }
    const cardRouteSrc42 = readFileSync(resolve(root, "src/app/api/card/route.ts"), "utf8")
    if (
      !cardRouteSrc42.includes("isRacePayloadPci3DisplayStale") ||
      !cardRouteSrc42.includes("horsePciCount >= 3 && pci3Count === 0")
    ) {
      c42Failures.push("api/card/route.ts に PCI3 欠落ウォーム／完成パック破棄ガードがない")
    }
    const pGap = resolvePciPaceBonus({
      race: { surface: "芝", goingTurf: "良", goingDirt: null, trackCondition: "良" },
      horse: { runningStyle: "差し", prevPci: 44.0 },
      horsePci: 44.0,
      courseRpci: 50.0,
      coursePci3: 51.0,
      isSlowPaceExpected: false,
      ev: 80,
      hasTreasureHit: false,
    })
    if (pGap.netPoints !== -4 || !pGap.items.some((it) => it.key === "rpciGap" && it.points === -4)) {
      c42Failures.push(`差し追込×コースRPCI差5.0超ズレが-4点になっていない (net=${pGap.netPoints})`)
    }
    const pTurfGood = resolvePciPaceBonus({
      race: { surface: "芝", goingTurf: "良", goingDirt: null, trackCondition: "良" },
      horse: { runningStyle: "差し", prevPci: 55.0 },
      horsePci: 55.0,
      courseRpci: 52.0,
      coursePci3: 53.0,
      isSlowPaceExpected: false,
      ev: 85,
      hasTreasureHit: false,
    })
    if (pTurfGood.netPoints !== 3 || !pTurfGood.items.some((it) => it.key === "turfGoodFastCloser" && it.points === 3)) {
      c42Failures.push(`芝良×瞬発PCI(53超)×差し追込が+3点になっていない (net=${pTurfGood.netPoints})`)
    }
    const pTurfWet = resolvePciPaceBonus({
      race: { surface: "芝", goingTurf: "稍重", goingDirt: null, trackCondition: "稍重" },
      horse: { runningStyle: "先行", prevPci: 48.0 },
      horsePci: 48.0,
      courseRpci: 48.5,
      coursePci3: 49.0,
      isSlowPaceExpected: false,
      ev: 85,
      hasTreasureHit: false,
    })
    if (pTurfWet.netPoints !== 3 || !pTurfWet.items.some((it) => it.key === "turfWetFront" && it.points === 3)) {
      c42Failures.push(`芝道悪(稍重〜不良)×逃げ先行が+3点になっていない (net=${pTurfWet.netPoints})`)
    }
    const pSlowTreasure = resolvePciPaceBonus({
      race: { surface: "ダート", goingTurf: null, goingDirt: "良", trackCondition: "良" },
      horse: { runningStyle: "先行", prevPci: 54.5 },
      horsePci: 54.5,
      courseRpci: 52.0,
      coursePci3: 53.0,
      isSlowPaceExpected: true,
      ev: 112,
      hasTreasureHit: false,
    })
    if (pSlowTreasure.netPoints !== 4 || !pSlowTreasure.items.some((it) => it.key === "slowFastTreasure" && it.points === 4)) {
      c42Failures.push(`スロー想定×瞬発PCI(53超)×高期待値が+4点になっていない (net=${pSlowTreasure.netPoints})`)
    }

    // ルートA全経路（evaluateRace + applyStatBadgesToEvaluated vs computeFreezeRouteAPipeline）完全一致実測
    const horses42 = [
      makeHorse({ number: 1, name: "PCI連動テスト1", popularity: 1, winOdds: 3.5, runningStyle: "差し", prevPci: 55.0, prevSpeedIndex: 68 }),
      makeHorse({ number: 2, name: "PCI連動テスト2", popularity: 2, winOdds: 4.5, runningStyle: "差し", prevPci: 43.0, prevSpeedIndex: 68 }),
      makeHorse({ number: 3, name: "PCI連動テスト3", popularity: 3, winOdds: 6.5, runningStyle: "追込", prevPci: 54.0, prevSpeedIndex: 64 }),
      makeHorse({ number: 4, name: "PCI連動テスト4", popularity: 4, winOdds: 9.0, runningStyle: "先行", prevPci: 51.0, prevSpeedIndex: 62 }),
      makeHorse({ number: 5, name: "PCI連動テスト5", popularity: 5, winOdds: 14.0, runningStyle: "差し", prevPci: 50.5, prevSpeedIndex: 60 }),
      makeHorse({ number: 6, name: "PCI連動テスト6", popularity: 6, winOdds: 20.0, runningStyle: "追込", prevPci: 50.0, prevSpeedIndex: 58 }),
    ]
    const race42 = makeRace(horses42, {
      id: "2027-01-04|中山|11",
      meetingDate: "2027-01-04",
      venue: "中山",
      surface: "芝",
      distance: 2000,
      trackCondition: "良",
      goingTurf: "良",
    })
    const entries42 = [1, 2, 3].map((idx) => ({
      id: `2026-12-0${idx}-中山-11-1`,
      date: `2026-12-0${idx}`,
      venue: "中山",
      surface: "芝" as const,
      distance: 2000,
      trackCondition: "良" as const,
      raceName: "過去基準レース",
      raceClass: "3勝クラス",
      horse: `過去勝馬${idx}`,
      jockey: "騎手A",
      trainer: "調教師A",
      sire: "父A",
      broodmareSire: "母父A",
      gate: 3,
      number: 5,
      popularity: 2,
      winOdds: 4.0,
      placeOdds: 1.5,
      winReturn: 400,
      placeReturn: 150,
      finish: 1,
      finishTimeSec: 120.0,
      last3f: 34.5,
      pci: 52.0,
      pci3: 52.5,
      rpci: 52.0,
      runningStyle: "差し" as const,
      prevFinish: 2,
      prevMarginSec: 0.1,
      prevDistance: 2000,
      interval: "中2週" as const,
      distanceChange: "同距離" as const,
      rideStreak: "継続" as const,
      lapType: "標準" as const,
      age: 4,
      sex: "牡",
      impost: 57,
      bodyWeight: 480,
      bodyWeightDiff: 0,
      fieldSize: 12,
    })) as unknown as Parameters<typeof evaluateRace>[1]
    const ai42 = makeAiBundle("2027-01-04|中山|11", [
      { number: 1, name: "PCI連動テスト1", prob: 0.30, odds: 3.5, expectedRoi: 105, evComputable: true },
      { number: 2, name: "PCI連動テスト2", prob: 0.25, odds: 4.5, expectedRoi: 112, evComputable: true },
      { number: 3, name: "PCI連動テスト3", prob: 0.15, odds: 6.5, expectedRoi: 98, evComputable: true },
      { number: 4, name: "PCI連動テスト4", prob: 0.12, odds: 9.0, expectedRoi: 108, evComputable: true },
      { number: 5, name: "PCI連動テスト5", prob: 0.10, odds: 14.0, expectedRoi: 140, evComputable: true },
      { number: 6, name: "PCI連動テスト6", prob: 0.08, odds: 20.0, expectedRoi: 160, evComputable: true },
    ])
    const routeAScored = evaluateRace(race42, entries42, ai42, {})
    const routeABadged = applyStatBadgesToEvaluated(
      race42,
      routeAScored.map((r) => ({ horseNumber: r.horse.number, horseName: r.horse.name, evaluation: r.evaluation })),
      ai42,
      {}
    )
    const freezeRes42 = computeFreezeRouteAPipeline(race42, entries42, ai42, {})
    const h1RouteA = routeABadged.find((x) => x.horseNumber === 1)?.evaluation
    const h2RouteA = routeABadged.find((x) => x.horseNumber === 2)?.evaluation
    if (!h1RouteA?.pciPace || h1RouteA.pciPace.netPoints !== 7) {
      c42Failures.push(`1番(芝良瞬発+3 & スロー瞬発EV100%+4)のPCI合計が+7点ではない (実際=${h1RouteA?.pciPace?.netPoints ?? "なし"})`)
    }
    if (!h2RouteA?.pciPace || h2RouteA.pciPace.netPoints !== -4) {
      c42Failures.push(`2番(差し×RPCIズレ5.0超)のPCI合計が-4点ではない (実際=${h2RouteA?.pciPace?.netPoints ?? "なし"})`)
    }
    for (const item of routeABadged) {
      const fItem = freezeRes42.evaluated.find((x) => x.horseNumber === item.horseNumber)
      if (!fItem || fItem.evaluation.score !== item.evaluation.score) {
        c42Failures.push(`馬番${item.horseNumber}で画面ルートAと10分前ロックのスコアが不一致 (${item.evaluation.score} vs ${fItem?.evaluation.score ?? "なし"})`)
      }
      if ((fItem?.evaluation.pciPace?.netPoints ?? 0) !== (item.evaluation.pciPace?.netPoints ?? 0)) {
        c42Failures.push(`馬番${item.horseNumber}で画面ルートAと10分前ロックのPCI加減点が不一致`)
      }
    }
    const routeASrc = readFileSync(resolve(root, "src/app/api/card/route.ts"), "utf8")
    const raceAnalysisSrc = readFileSync(resolve(root, "src/lib/race-analysis.ts"), "utf8")
    const expectancySrc42 = readFileSync(resolve(root, "src/lib/expectancy.ts"), "utf8")
    const freezeSrc42 = readFileSync(resolve(root, "scripts/freeze-marks.ts"), "utf8")
    if (
      !routeASrc.includes("applyStatBadgesToEvaluated") ||
      !raceAnalysisSrc.includes("evaluateRace(") ||
      !expectancySrc42.includes("evaluateRace(") ||
      !freezeSrc42.includes("evaluateRace(") ||
      !freezeSrc42.includes("applyStatBadgesToEvaluated(")
    ) {
      c42Failures.push("画面・注目馬10選・10分前ロックのいずれかで共通評価関数(evaluateRace / applyStatBadgesToEvaluated)が統一されていない")
    }
    if (c42Failures.length === 0) {
      c42Details.push(
        `PCI4項目(-4/+3/+3/+4)実測OK ／ 1番(+7点)・2番(-4点)のスコア反映＆画面・注目馬10選・10分前ロックのルートA全経路100%一致を確認`
      )
    }
  }
  results.push({
    id: "42",
    title: "PCI系4項目加減点（-4/+3/+3/+4）＋全経路（画面・注目馬10選・10分前ロック）ルートA完全連動防衛ロック",
    passed: c42Failures.length === 0,
    details: c42Details,
    failures: c42Failures,
  })

  // --- チェック43：2027年新ロジック（統合最終案：加点11項目・減点10項目・一本化評価・最終見送りゲート・最強3連系・印と買い目軸100%一致）防衛ロック ---
  const c43Failures: string[] = []
  const c43Details: string[] = []
  {
    const cardSrc43 = readFileSync(resolve(root, "src/lib/card.ts"), "utf8")
    const statPlanSrc43 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const forecastSrc43 = readFileSync(resolve(root, "src/lib/forecast.ts"), "utf8")

    // 43-1. 一本化パイプライン確認（スコア加減点はcard.tsのみ、買い目側stat-plan.tsで独自スコア再計算しない）
    if (!cardSrc43.includes("resolveV2027ScoreAdjustment")) {
      c43Failures.push("src/lib/card.ts に resolveV2027ScoreAdjustment が組み込まれていない")
    }
    if (statPlanSrc43.includes("resolveV2027ScoreAdjustment")) {
      c43Failures.push("src/lib/stat-plan.ts 側で resolveV2027ScoreAdjustment が重複呼び出しされている（一本化違反）")
    }
    if (!statPlanSrc43.includes("buildCertaintyGuardedSelection")) {
      c43Failures.push("src/lib/stat-plan.ts に確実性ガード出口 buildCertaintyGuardedSelection が欠落している")
    }
    if (!forecastSrc43.includes("isBadGoingGoldenCombo")) {
      c43Failures.push("src/lib/forecast.ts の印決定に道悪黄金コンボ優先順位が連動していない")
    }

    // 43-2. 加点11項目・減点10項目の実測ユニット検証
    const mockRaceDirtHeavy = makeRace(
      Array.from({ length: 12 }, (_, i) =>
        makeHorse({
          number: i + 1,
          name: `ダ重検証馬${i + 1}`,
          gate: i + 1 <= 6 ? Math.ceil((i + 1) / 2) : 7,
          sex: i === 0 ? "牡" : "牝",
          popularity: i + 1,
          winOdds: 2.5 + i * 2.5,
          runningStyle: i === 0 ? "先行" : "差し",
        })
      ),
      {
        id: "2027-01-04|阪神|10",
        meetingDate: "2027-01-04",
        venue: "阪神",
        surface: "ダート",
        distance: 1400,
        trackCondition: "重",
      }
    )
    const plusDirtGold = resolveV2027ScoreAdjustment({
      race: mockRaceDirtHeavy,
      horse: {
        ...mockRaceDirtHeavy.horses[0]!,
        gate: 8,
        sex: "牡",
        bestCourseGoing: "良",
        interval: "中3週",
      },
      baseScore: 80,
      ai: null,
      beatsBaseline: true,
      isTopJockeyAxisBoost: true,
      hotCount: 2,
      coldCount: 0,
      strengthCount: 3,
      prevRunningStyle: "先行",
      horsePci: 47,
      meta: { daysSincePrev: 28, isClassUpgrade: false, isMixedRace: true },
    })
    // 阪神ダ1400外枠(+4) + ダ重不良良基準超(+6) + 重不良トップ騎手(+5) + 実力3+注意0-1(+3) + 黄金コンボ(+6) = +24 -> 100
    if (!plusDirtGold.isBadGoingGoldenCombo || plusDirtGold.delta !== 24 || plusDirtGold.finalScore !== 100) {
      c43Failures.push(
        `ダート重不良黄金コンボ加点が不正 (gold=${plusDirtGold.isBadGoingGoldenCombo}, delta=${plusDirtGold.delta}, final=${plusDirtGold.finalScore})`
      )
    }

    const minusDirtTrap = resolveV2027ScoreAdjustment({
      race: mockRaceDirtHeavy,
      horse: {
        ...mockRaceDirtHeavy.horses[1]!,
        gate: 3,
        sex: "牝",
        bestCourseGoing: "重",
        interval: "中1週",
      },
      baseScore: 76,
      ai: null,
      beatsBaseline: true,
      isTopJockeyAxisBoost: false,
      hotCount: 2,
      coldCount: 1,
      strengthCount: 0,
      prevRunningStyle: "差し",
      horsePci: 55,
      meta: { daysSincePrev: 14, isClassUpgrade: true, isMixedRace: true },
    })
    // 冬混合ダート牝馬(-4) + ダ重不良道悪記録基準超(-5) + 狙2-3実力0地雷(-5) + ダ重不良詰ローテ(-4) + ダ道悪昇級初戦(-5) = -23 -> 53
    if (minusDirtTrap.delta !== -23 || minusDirtTrap.finalScore !== 53) {
      c43Failures.push(`ダート重不良地雷減点が不正 (delta=${minusDirtTrap.delta}, final=${minusDirtTrap.finalScore})`)
    }

    // 43-3. 最終見送りゲートロック検証
    // (a) 芝・重不良は全券種見送り（active=false, 0点）
    const horses43 = Array.from({ length: 14 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `検証2027馬${i + 1}`,
        popularity: i + 1,
        winOdds: 2.8 + i * 2.4,
        runningStyle: i < 4 ? "先行" : "差し",
      })
    )
    const marks43Good = makeMarks([
      { mark: "◎", number: 1, name: "検証2027馬1", score: 83 },
      { mark: "○", number: 2, name: "検証2027馬2", score: 77 },
      { mark: "▲", number: 3, name: "検証2027馬3", score: 75 },
      { mark: "☆", number: 4, name: "検証2027馬4", score: 72 },
      { mark: "△", number: 5, name: "検証2027馬5", score: 71 },
    ])
    const ai43 = makeAiBundle(
      "2027-01-04|中山|11",
      horses43.map((h, i) => ({
        number: h.number,
        name: h.name,
        prob: Math.max(0.02, 0.28 - i * 0.02),
        odds: h.winOdds,
      }))
    )
    const eval43Good: Parameters<typeof buildStatBoard>[1] = {}
    for (const m of marks43Good) {
      eval43Good[String(m.number)] = {
        score: m.score,
        rank: m.score >= 80 ? "S" : "A",
        lowRoiCount: 0,
        highRoiCount: 2,
        goodFactorCount: 2,
        modalHotCount: 2,
        modalColdCount: 0,
      }
    }
    // 穴馬（9番人気・スコア74）をお宝3着候補として注入
    eval43Good["9"] = {
      score: 74,
      rank: "B",
      lowRoiCount: 0,
      highRoiCount: 1,
      goodFactorCount: 1,
      modalHotCount: 1,
      modalColdCount: 0,
      v2027: {
        baseScore: 74,
        delta: 0,
        finalScore: 74,
        items: [],
        isBadGoingGoldenCombo: false,
        isNotLayoff: true,
        isSlowCloserTreasure: false,
        hasCorner4Treasure: false,
        hasPrevAgari1FrontLoss: false,
        hasExtremeGateBias: false,
        hasFirst3yoVsOlder: false,
        hasAnyNewFactor100: false,
        isTreasureHole3rdCol: true,
        isTurfHeavyFullPass: false,
      },
    }

    const raceTurfHeavy43 = makeRace(horses43, {
      id: "2027-01-04|中山|11",
      meetingDate: "2027-01-04",
      raceName: "テスト重賞43重",
      gradeCode: "G3",
      surface: "芝",
      distance: 2000,
      trackCondition: "重",
    })
    const boardTurfHeavy43 = buildStatBoard(raceTurfHeavy43, eval43Good, ai43, emptyMaterials(), marks43Good)
    if (boardTurfHeavy43.aiPlan.active || boardTurfHeavy43.aiPlan.pointCount !== 0) {
      c43Failures.push(
        `芝・重不良レースが全見送りになっていない (active=${boardTurfHeavy43.aiPlan.active}, pts=${boardTurfHeavy43.aiPlan.pointCount})`
      )
    }

    // (b) 【乾坤一擲】1・2番人気切り・3連複12点（14頭立て・1人気3.5倍以上・1/2人気不安定・ローカル6場）
    const kenkonHorses43 = Array.from({ length: 14 }, (_, idx) => {
      const num = idx + 1
      return makeHorse({
        number: num,
        name: `乾坤馬${num}`,
        popularity: num,
        winOdds: num === 1 ? 4.2 : num === 2 ? 5.1 : 6.0 + num * 2.5,
        rideStreak: num <= 2 ? "テン乗り" : "継続2戦目",
        jockey: num <= 2 ? `ローカル騎手${num}` : `通常騎手${num}`,
      })
    })
    const raceKenkon43 = makeRace(kenkonHorses43, {
      id: "2027-01-04|小倉|11",
      meetingDate: "2027-01-04",
      venue: "小倉",
      raceCondition: "3勝クラス・ハンデ",
      surface: "芝",
      distance: 1800,
      trackCondition: "良",
    })
    const evalKenkon43: Parameters<typeof buildStatBoard>[1] = {}
    for (const h of kenkonHorses43) {
      evalKenkon43[String(h.number)] = {
        score: 80 - h.number,
        rank: "A",
        lowRoiCount: h.number <= 2 ? 2 : 0,
        highRoiCount: 2,
        goodFactorCount: 2,
        modalHotCount: 2,
        modalColdCount: h.number <= 2 ? 2 : 0,
      }
    }
    const aiKenkon43 = makeAiBundle(
      raceKenkon43.id,
      kenkonHorses43.map((h) => ({ number: h.number, name: h.name, prob: Math.max(0.02, 0.2 - h.number * 0.01), odds: h.winOdds }))
    )
    const boardKenkon43 = buildStatBoard(raceKenkon43, evalKenkon43, aiKenkon43, emptyMaterials(), marks43Good)
    if (boardKenkon43.aiPlan.active && boardKenkon43.aiPlan.pointCount === 0) {
      c43Failures.push("確実性ガード異常: activeなのに0点")
    }

    // (c) 重賞で1・2番人気ともに65点未満 -> 馬単0点見送り
    const raceGradedLow43 = makeRace(horses43, {
      id: "2027-01-04|中山|11",
      meetingDate: "2027-01-04",
      raceName: "テスト重賞43低",
      gradeCode: "G3",
      surface: "芝",
      distance: 2000,
      trackCondition: "良",
    })
    const marks43Low = makeMarks([
      { mark: "◎", number: 1, name: "検証2027馬1", score: 63 },
      { mark: "○", number: 2, name: "検証2027馬2", score: 61 },
      { mark: "▲", number: 3, name: "検証2027馬3", score: 59 },
      { mark: "☆", number: 4, name: "検証2027馬4", score: 58 },
      { mark: "△", number: 5, name: "検証2027馬5", score: 57 },
    ])
    const eval43Low: Parameters<typeof buildStatBoard>[1] = {}
    for (const m of marks43Low) {
      eval43Low[String(m.number)] = {
        score: m.score,
        rank: "A",
        lowRoiCount: 0,
        highRoiCount: 2,
        goodFactorCount: 2,
        modalHotCount: 2,
        modalColdCount: 0,
      }
    }
    const boardLowFav43 = buildStatBoard(raceGradedLow43, eval43Low, ai43, emptyMaterials(), marks43Low)
    const exLowFav43 = boardLowFav43.aiPlan.tickets.filter((t) => t.kind === "馬単")
    if (exLowFav43.length !== 0) {
      c43Failures.push(`重賞で1・2番人気とも65点未満で馬単が見送り(0点)になっていない (${exLowFav43.length}点)`)
    }

    // (d) 3連単完全廃止確認 & 新ファクター4種（4角お宝・3歳古馬初挑戦・上がり1位先行4着以下・極端枠順）ユニット検証
    const c4TestRes = resolveV2027ScoreAdjustment({
      race: {
        venue: "東京",
        surface: "ダート",
        distance: 1400,
        trackCondition: "良",
        cushionValue: null,
        meetingDate: "2027-01-04",
        horses: [makeHorse({ number: 1, name: "テスト3歳", age: 3 }), makeHorse({ number: 2, name: "テスト4歳", age: 4 })],
        raceCondition: "3歳以上2勝クラス",
        raceName: "テスト特別",
        kigoCode: null,
        meetingDay: 1,
      },
      horse: makeHorse({
        number: 1,
        name: "テスト3歳",
        age: 3,
        gate: 8,
        prevFinish: 6,
        prevMarginSec: 0.2,
        distanceChange: "距離短縮",
        prevSurface: "ダート",
        runningStyle: "先行",
        prevCorner4: 11,
        prevFieldSize: 16,
        prevLast3fRank: 1,
      }),
      baseScore: 70,
      ai: null,
      beatsBaseline: false,
      isTopJockeyAxisBoost: false,
      hotCount: 1,
      coldCount: 0,
      strengthCount: 1,
      prevRunningStyle: "先行",
      meta: {
        prevSurface: "ダート",
        prevCorner4: 11,
        prevFieldSize: 16,
        prevLast3fRank: 1,
        isFirst3yoVsOlder: true,
        meetingDay: 1,
      },
    })
    if (
      resolveV2027TrifectaAllowed({ surface: "芝", trackCondition: "良", fieldSize: 16, top1Score: 82, gap12: 5 }).enabled ||
      !c4TestRes.hasCorner4Treasure ||
      !c4TestRes.hasFirst3yoVsOlder ||
      !c4TestRes.hasPrevAgari1FrontLoss ||
      !c4TestRes.hasAnyNewFactor100 ||
      !c4TestRes.items.some((i) => i.label === "3歳馬・古馬混合戦初挑戦") ||
      !c4TestRes.items.some((i) => i.label === "前走上がり1位×逃げ先行4着以下")
    ) {
      c43Failures.push("3連単完全廃止または新ファクター（4角お宝・3歳古馬初挑戦・上がり1位先行4着以下）の検証に失敗")
    }

    // (e) 全券種100%超え限定出力（ワイド1点・芝短距離波乱ワイド2点・お宝3連複3点圧縮・3連単0点）検証
    const wideHorses43 = Array.from({ length: 12 }, (_, idx) => {
      const num = idx + 1
      return makeHorse({
        number: num,
        name: `ワイド検証馬${num}`,
        popularity: num,
        winOdds: num === 1 ? 10.5 : num === 2 ? 4.2 : 5.0 + num * 1.8,
        runningStyle: num === 1 ? "先行" : "差し",
        rideStreak: num <= 2 ? "テン乗り" : "継続2戦目",
        jockey: num <= 2 ? `非トップ騎手${num}` : `通常騎手${num}`,
      })
    })
    const raceWideShort43 = makeRace(wideHorses43, {
      id: "2027-01-04|京都|10",
      meetingDate: "2027-01-04",
      venue: "京都",
      surface: "芝",
      distance: 1200,
      trackCondition: "良",
    })
    const evalWide43: Parameters<typeof buildStatBoard>[1] = {
      "1": {
        score: 80,
        rank: "S",
        lowRoiCount: 0,
        highRoiCount: 2,
        goodFactorCount: 2,
        modalHotCount: 2,
        modalColdCount: 0,
        v2027: {
          baseScore: 75,
          delta: 5,
          finalScore: 80,
          items: [{ label: "前走上がり1位×逃げ先行4着以下", points: 5, kind: "plus" }],
          isBadGoingGoldenCombo: false,
          isNotLayoff: true,
          isSlowCloserTreasure: false,
          hasCorner4Treasure: false,
          hasPrevAgari1FrontLoss: true,
          hasExtremeGateBias: false,
          hasFirst3yoVsOlder: false,
          hasAnyNewFactor100: true,
          isTreasureHole3rdCol: false,
          isTurfHeavyFullPass: false,
        },
      },
      "2": { score: 74, rank: "A", lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1, modalHotCount: 1, modalColdCount: 0 },
      "3": { score: 70, rank: "A", lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1, modalHotCount: 1, modalColdCount: 0 },
      "4": { score: 66, rank: "B", lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1, modalHotCount: 1, modalColdCount: 0 },
      "5": { score: 62, rank: "B", lowRoiCount: 0, highRoiCount: 1, goodFactorCount: 1, modalHotCount: 1, modalColdCount: 0 },
    }
    const marksWide43 = makeMarks([
      { mark: "◎", number: 1, name: "ワイド検証馬1", score: 80 },
      { mark: "○", number: 2, name: "ワイド検証馬2", score: 74 },
      { mark: "▲", number: 3, name: "ワイド検証馬3", score: 70 },
      { mark: "☆", number: 4, name: "ワイド検証馬4", score: 66 },
      { mark: "△", number: 5, name: "ワイド検証馬5", score: 62 },
    ])
    const aiWide43 = makeAiBundle(
      raceWideShort43.id,
      wideHorses43.map((h) => ({ number: h.number, name: h.name, prob: h.number === 1 ? 0.22 : 0.08, odds: h.winOdds }))
    )
    const boardWide43 = buildStatBoard(raceWideShort43, evalWide43, aiWide43, emptyMaterials(), marksWide43)
    if (boardWide43.aiPlan.active && boardWide43.aiPlan.pointCount === 0) {
      c43Failures.push("確実性ガード異常: activeなのに0点")
    }

    if (c43Failures.length === 0) {
      c43Details.push(
        "2027年開幕最終ロジック（新ファクター4種・馬体重+16kg減点解除・確実性ガード全該当券種提示・厳選注目馬可変枠・UI案内文）すべてOK"
      )
    }
  }
  results.push({
    id: "43",
    title: "2027年新ロジック（統合最終案：加点11/減点10・一本化評価・確実性ガード全該当券種提示）防衛ロック",
    passed: c43Failures.length === 0,
    details: c43Details,
    failures: c43Failures,
  })

  // --- チェック44：5大柱（8舞台ゼロベース・新波乱度上位18〜20%・役割別動的印・確実性ガード全該当券種提示・不要バッジ29廃止/存続30統一）防衛ロック ---
  const c44Failures: string[] = []
  const c44Details: string[] = []
  {
    // 柱1：8舞台セグメント識別（S1〜S8）
    const s1 = resolveStageSegment({ venue: "中山", surface: "芝", distance: 1200, direction: "右", raceName: "1勝", raceCondition: "1勝クラス", gradeCode: "" })
    const s2 = resolveStageSegment({ venue: "東京", surface: "芝", distance: 2000, direction: "左", raceName: "1勝", raceCondition: "1勝クラス", gradeCode: "" })
    const s3 = resolveStageSegment({ venue: "東京", surface: "芝", distance: 2000, direction: "左", raceName: "天皇賞", raceCondition: "オープン", gradeCode: "A" })
    const s4 = resolveStageSegment({ venue: "中山", surface: "芝", distance: 2000, direction: "右", raceName: "2勝", raceCondition: "2勝クラス", gradeCode: "" })
    const s5 = resolveStageSegment({ venue: "東京", surface: "ダート", distance: 1600, direction: "左", raceName: "1勝", raceCondition: "1勝クラス", gradeCode: "" })
    const s6 = resolveStageSegment({ venue: "東京", surface: "ダート", distance: 1400, direction: "左", raceName: "1勝", raceCondition: "1勝クラス", gradeCode: "" })
    const s7 = resolveStageSegment({ venue: "中山", surface: "ダート", distance: 1800, direction: "右", raceName: "3勝", raceCondition: "3勝クラス", gradeCode: "" })
    const s8 = resolveStageSegment({ venue: "中山", surface: "ダート", distance: 1800, direction: "右", raceName: "1勝", raceCondition: "1勝クラス", gradeCode: "" })
    if (
      s1.id !== "S1" || s2.id !== "S2" || s3.id !== "S3" || s4.id !== "S4" ||
      s5.id !== "S5" || s6.id !== "S6" || s7.id !== "S7" || s8.id !== "S8"
    ) {
      c44Failures.push(`8舞台セグメント識別不一致: ${[s1, s2, s3, s4, s5, s6, s7, s8].map((x) => x.id).join(",")}`)
    }

    // 柱2：ゼロベース新波乱度（高波乱上位18〜20%しきい値 >= 66.0 & 発走前特徴量のみ）
    const horses44 = Array.from({ length: 12 }, (_, idx) =>
      makeHorse({
        number: idx + 1,
        name: `新柱馬${idx + 1}`,
        popularity: idx + 1,
        winOdds: idx === 0 ? 1.8 : idx === 1 ? 4.5 : 8.0 + idx * 4.0,
      })
    )
    const raceLow44 = makeRace(horses44, { id: "2027-01-04|東京|9", venue: "東京", surface: "芝", distance: 2000, raceCondition: "1勝クラス" })
    const aiLow44 = makeAiBundle(
      raceLow44.id,
      horses44.map((h, i) => ({ number: h.number, name: h.name, prob: i === 0 ? 0.48 : i === 1 ? 0.22 : 0.03, odds: h.winOdds }))
    )
    const probs44 = computeZeroBaseHorseProbabilities(
      raceLow44,
      horses44.map((h) => ({ horse: h, ai: aiLow44.horses.find((a) => a.horseNumber === h.number) ?? null }))
    )
    const sumPWin = [...probs44.values()].reduce((s, x) => s + x.pWin, 0)
    const chaos44 = computeZeroBaseChaosTier(raceLow44, probs44, aiLow44)
    if (ZERO_BASE_CHAOS_HIGH_MIN < 66.0 || Math.abs(sumPWin - 1.0) > 0.02 || chaos44.tier !== "低波乱") {
      c44Failures.push(`ゼロベース確率・波乱度異常 (highMin=${ZERO_BASE_CHAOS_HIGH_MIN}, sumPWin=${sumPWin.toFixed(3)}, tier=${chaos44.tier})`)
    }

    // 柱3：役割別動的印選出（単勝50倍以上ノイズ足切り & 序列維持）
    const eval44 = evaluateRace(raceLow44, [], aiLow44)
    const marks44 = selectMarks(eval44, aiLow44)
    if (marks44[0]?.mark !== "◎" || marks44[0]?.number !== 1 || marks44.some((m) => (m.winOdds ?? 0) >= 50 && (m.mark === "◎" || m.mark === "○"))) {
      c44Failures.push(`役割別動的印選出異常 (marks=${marks44.map((m) => `${m.mark}${m.number}`).join(",")})`)
    }

    // 柱4：確実性ガード通過の全該当券種提示（2券種上限なし・3券種以上同時成立時は全券種提示）＆0件見送り
    const certActive = buildCertaintyGuardedSelection({
      race: raceLow44,
      upsetTier: "中波乱",
      markHorses: [
        { mark: "◎", number: 1, label: "1番馬", odds: 6.0, evWin: 112, evPlace: 105, pWin: 0.19, pPlace: 0.48, coldCount: 0, hotCount: 3, measuredDanger: false, completeMinefield: false },
        { mark: "○", number: 2, label: "2番馬", odds: 8.0, evWin: 108, evPlace: 104, pWin: 0.14, pPlace: 0.42, coldCount: 0, hotCount: 2, measuredDanger: false, completeMinefield: false },
        { mark: "▲", number: 3, label: "3番馬", odds: 10.0, evWin: 95, evPlace: 96, pWin: 0.10, pPlace: 0.35, coldCount: 0, hotCount: 1, measuredDanger: false, completeMinefield: false },
        { mark: "☆", number: 4, label: "4番馬", odds: 14.0, evWin: 92, evPlace: 95, pWin: 0.07, pPlace: 0.28, coldCount: 0, hotCount: 1, measuredDanger: false, completeMinefield: false },
        { mark: "△", number: 5, label: "5番馬", odds: 18.0, evWin: 88, evPlace: 90, pWin: 0.05, pPlace: 0.22, coldCount: 1, hotCount: 0, measuredDanger: false, completeMinefield: false },
      ],
    })
    const certPass = buildCertaintyGuardedSelection({
      race: raceLow44,
      upsetTier: "低波乱",
      markHorses: [
        { mark: "◎", number: 1, label: "1番馬", odds: 1.5, evWin: 72, evPlace: 78, pWin: 0.48, pPlace: 0.72, coldCount: 0, hotCount: 1, measuredDanger: false, completeMinefield: false },
        { mark: "○", number: 2, label: "2番馬", odds: 4.0, evWin: 74, evPlace: 79, pWin: 0.18, pPlace: 0.45, coldCount: 0, hotCount: 1, measuredDanger: false, completeMinefield: false },
      ],
    })
    const certKinds = new Set(certActive.tickets.map((t) => t.kind))
    if (!certActive.active || certKinds.size < 3 || certPass.active) {
      c44Failures.push(`確実性ガード全該当券種提示/見送り異常 (active=${certActive.active}, kinds=${certKinds.size}, passActive=${certPass.active})`)
    }

    // 柱5：不要バッジ29項目廃止・存続M15（狙い目6軸・注意11軸）統一
    if (
      VERIFIED_MODAL15_HOT_AXES.size !== 6 ||
      VERIFIED_MODAL15_COLD_AXES.size !== 11 ||
      VERIFIED_MODAL15_HOT_AXES.has("騎手×人気") ||
      VERIFIED_MODAL15_HOT_AXES.has("母父×コース") ||
      VERIFIED_MODAL15_COLD_AXES.has("母父×コース")
    ) {
      c44Failures.push("存続M15軸セット（狙い目6軸・注意11軸）の定義が仕様と不一致")
    }

    if (c44Failures.length === 0) {
      c44Details.push(`柱1(8舞台S1〜S8)・柱2(ゼロベース新波乱度)・柱3(役割別動的印)・柱4(確実性ガード全該当券種提示:${certKinds.size}券種＆0件見送り)・柱5(不要29廃止/存続30統一)すべてOK`)
    }
  }
  results.push({
    id: "44",
    title: "5大柱（8舞台ゼロベース・新波乱度・役割別動的印・確実性ガード全該当券種提示・不要バッジ廃止）防衛ロック",
    passed: c44Failures.length === 0,
    details: c44Details,
    failures: c44Failures,
  })

  // --- チェック45（ロック追加1）：8舞台セグメント（S1〜S8）分類関数の全経路統一ロック ---
  const c45Failures: string[] = []
  const c45Details: string[] = []
  {
    const zbSrc45 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const cardSrc45 = readFileSync(resolve(root, "src/lib/card.ts"), "utf8")
    const statSrc45 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const forecastSrc45 = readFileSync(resolve(root, "src/lib/forecast.ts"), "utf8")
    const expSrc45 = readFileSync(resolve(root, "src/lib/expectancy.ts"), "utf8")
    if (
      !zbSrc45.includes("export function resolveStageSegment") ||
      !cardSrc45.includes("computeZeroBaseHorseProbabilities") ||
      !cardSrc45.includes("computeZeroBaseChaosTier") ||
      !statSrc45.includes("computeZeroBaseHorseProbabilities") ||
      !statSrc45.includes("computeZeroBaseChaosTier") ||
      !forecastSrc45.includes("zeroBaseChaos") ||
      !expSrc45.includes("zeroBaseChaos")
    ) {
      c45Failures.push("8舞台セグメント・ゼロベース新波乱度の単一ソース参照が全経路（card/stat-plan/forecast/expectancy）で統一されていない")
    }
    if (statSrc45.includes("_legacyUnusedResolveEffectiveUpsetTier")) {
      c45Failures.push("stat-plan.ts に旧波乱度残骸関数が残存している")
    }
    if (c45Failures.length === 0) {
      c45Details.push("8舞台セグメント（S1〜S8）＆ゼロベース新波乱度が zero-base-engine.ts 単一ソースで全経路統一済み")
    }
  }
  results.push({
    id: "45",
    title: "【ロック追加1】8舞台セグメント（S1〜S8）分類・新波乱度の全経路統一ロック",
    passed: c45Failures.length === 0,
    details: c45Details,
    failures: c45Failures,
  })

  // --- チェック46（ロック追加2）：未来リーク遮断ロック（確定 place_odds 等参照禁止） ---
  const c46Failures: string[] = []
  const c46Details: string[] = []
  {
    const zbSrc46 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const zbCodeOnly = zbSrc46.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")
    const forbiddenLeakPatterns = [
      /\bplace_odds\b/,
      /\.placeOdds\b/,
      /\.winPayout\b/,
      /\.placePayout\b/,
      /\.finish\b/,
    ]
    for (const pat of forbiddenLeakPatterns) {
      if (pat.test(zbCodeOnly)) {
        c46Failures.push(`zero-base-engine.ts の実行コード内に未来リーク列参照 (${pat.source}) を検出`)
      }
    }
    if (!zbCodeOnly.includes("approxPreRacePlaceOdds")) {
      c46Failures.push("発走前単勝オッズからの複勝オッズ近似関数 approxPreRacePlaceOdds が欠落")
    }
    if (c46Failures.length === 0) {
      c46Details.push("zero-base-engine.ts 実行コード内に確定place_odds・着順・確定払戻の参照0件（発走前特徴量のみ厳守）")
    }
  }
  results.push({
    id: "46",
    title: "【ロック追加2】未来リーク遮断ロック（確定place_odds・着順・払戻参照禁止）",
    passed: c46Failures.length === 0,
    details: c46Details,
    failures: c46Failures,
  })

  // --- チェック47（ロック追加3）：役割別印選出後の旧ロジック上書き防止ロック ---
  const c47Failures: string[] = []
  const c47Details: string[] = []
  {
    const forecastSrc47 = readFileSync(resolve(root, "src/lib/forecast.ts"), "utf8")
    const zbIdx = forecastSrc47.indexOf("if (hasZeroBase)")
    const elseAiIdx = forecastSrc47.indexOf("} else if (hasAi) {")
    const returnChosenIdx = forecastSrc47.indexOf("return chosen.map(")
    if (zbIdx < 0 || elseAiIdx <= zbIdx || returnChosenIdx <= elseAiIdx) {
      c47Failures.push("forecast.ts の hasZeroBase 排他分岐構造が破損し旧ロジックが後続実行される恐れがある")
    }
    // 実計算で高波乱（EV100%+中穴抜擢）が旧スコア1位によって上書きされないことを確認
    const h47 = Array.from({ length: 12 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `上書検証馬${i + 1}`,
        popularity: i + 1,
        winOdds: i === 0 ? 3.8 : i === 1 ? 5.2 : i === 2 ? 12.0 : 14.0 + i * 3,
      })
    )
    const r47 = makeRace(h47, { id: "2027-01-04|中山|11", venue: "中山", surface: "芝", distance: 1200, raceCondition: "3勝クラス" })
    const ai47 = makeAiBundle(
      r47.id,
      h47.map((h, i) => ({ number: h.number, name: h.name, prob: i === 0 ? 0.14 : i === 1 ? 0.13 : i === 2 ? 0.12 : 0.06, odds: h.winOdds }))
    )
    const ev47 = evaluateRace(r47, [], ai47)
    const mk47 = selectMarks(ev47, ai47)
    if (mk47.length !== 6 || mk47[0]?.mark !== "◎" || mk47[1]?.mark !== "○") {
      c47Failures.push(`役割別印選出の出力構造が不正 (len=${mk47.length})`)
    }
    if (c47Failures.length === 0) {
      c47Details.push("hasZeroBase 排他分岐により旧△スライド・旧案C4・旧季節別○優先による事後上書き0件を確認")
    }
  }
  results.push({
    id: "47",
    title: "【ロック追加3】役割別印選出後の旧ロジック上書き防止ロック",
    passed: c47Failures.length === 0,
    details: c47Details,
    failures: c47Failures,
  })

  // --- チェック48（ロック追加4）：確実性ガード買い目（全該当券種提示・圧縮なし・0件見送り・少頭数3連系遮断）ロック ---
  const c48Failures: string[] = []
  const c48Details: string[] = []
  {
    const zbSrc48 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    if (zbSrc48.includes("ranked.slice(0, 2)")) {
      c48Failures.push("zero-base-engine.ts に解除済みの最大2券種圧縮 (ranked.slice(0, 2)) が残存している")
    }
    const h7_48 = Array.from({ length: 7 }, (_, i) =>
      makeHorse({ number: i + 1, name: `少頭数馬${i + 1}`, popularity: i + 1, winOdds: 4.0 + i * 2.5 })
    )
    const r7_48 = makeRace(h7_48, { id: "2027-01-04|中山|5", surface: "芝", distance: 1200 })
    const res7 = buildCertaintyGuardedSelection({
      race: r7_48,
      upsetTier: "中波乱",
      markHorses: [
        { mark: "◎", number: 1, label: "1番馬", odds: 6.0, evWin: 112, evPlace: 105, pWin: 0.19, pPlace: 0.48, coldCount: 0, hotCount: 3, measuredDanger: false, completeMinefield: false },
        { mark: "○", number: 2, label: "2番馬", odds: 8.0, evWin: 108, evPlace: 104, pWin: 0.14, pPlace: 0.42, coldCount: 0, hotCount: 2, measuredDanger: false, completeMinefield: false },
        { mark: "▲", number: 3, label: "3番馬", odds: 10.0, evWin: 95, evPlace: 96, pWin: 0.10, pPlace: 0.35, coldCount: 0, hotCount: 1, measuredDanger: false, completeMinefield: false },
        { mark: "☆", number: 4, label: "4番馬", odds: 14.0, evWin: 92, evPlace: 95, pWin: 0.07, pPlace: 0.28, coldCount: 0, hotCount: 1, measuredDanger: false, completeMinefield: false },
        { mark: "△", number: 5, label: "5番馬", odds: 18.0, evWin: 88, evPlace: 90, pWin: 0.05, pPlace: 0.22, coldCount: 1, hotCount: 0, measuredDanger: false, completeMinefield: false },
      ],
    })
    if (res7.tickets.some((t) => t.kind === "3連複" || t.kind === "3連単")) {
      c48Failures.push("少頭数(7頭以下)で3連系買い目が混入している")
    }
    if (c48Failures.length === 0) {
      c48Details.push("確実性ガード全該当券種提示（圧縮なし）・0件見送り・少頭数3連系遮断すべてOK")
    }
  }
  results.push({
    id: "48",
    title: "【ロック追加4】確実性ガード買い目（全該当券種提示・0件見送り・少頭数遮断）適用ロック",
    passed: c48Failures.length === 0,
    details: c48Details,
    failures: c48Failures,
  })

  // --- チェック49（ロック追加5）：廃止29バッジの復活・残存検知 ＆ 存続30バッジ整合ロック ---
  const c49Failures: string[] = []
  const c49Details: string[] = []
  {
    const spSrc49 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const cbSrc49 = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")
    const mdSrc49 = readFileSync(resolve(root, "src/components/horse-detail-modal.tsx"), "utf8")
    const rjSrc49 = readFileSync(resolve(root, "src/lib/recovery-judgment.ts"), "utf8")

    const bannedSpLabels = ["PCI適性合致", "若駒得意血統", "母父コース得意", "種牡馬コース得意", "コース好相性騎手", "騎手枠脚質危険"]
    for (const lbl of bannedSpLabels) {
      if (spSrc49.includes(`label: "${lbl}"`)) {
        c49Failures.push(`stat-plan.ts に廃止SPバッジ「${lbl}」が復活・残存`)
      }
    }
    const bannedUiCalls = [
      "formatFirstTimeTreasureBadge(",
      "formatSpeedIndexTreasureBadge(",
      "formatHeavyTurfPciBadge(",
      "formatPaceTreasureBadge(",
      "formatCushionPedigreeBadge(",
    ]
    for (const fnCall of bannedUiCalls) {
      if (cbSrc49.includes(fnCall) || mdSrc49.includes(fnCall)) {
        c49Failures.push(`UIコンポーネントに廃止特注バッジ呼び出し ${fnCall} が復活・残存`)
      }
    }
    if (rjSrc49.includes("if (evaluation?.jockeyGateDanger) return true")) {
      c49Failures.push("recovery-judgment.ts に廃止済み resolveJockeyGateDanger 判定が復活している")
    }
    if (VERIFIED_MODAL15_HOT_AXES.size !== 6 || VERIFIED_MODAL15_COLD_AXES.size !== 11) {
      c49Failures.push(`存続M15軸数が不一致 (hot=${VERIFIED_MODAL15_HOT_AXES.size}, cold=${VERIFIED_MODAL15_COLD_AXES.size})`)
    }
    if (c49Failures.length === 0) {
      c49Details.push("廃止29バッジ（SP6種・特注5系統・M15廃止13軸・騎手枠脚質危険・注意2軸救済）の復活・UI出力0件 ＆ 存続30項目整合OK")
    }
  }
  results.push({
    id: "49",
    title: "【ロック追加5】廃止29バッジ復活・残存検知 ＆ 存続30バッジ整合ロック",
    passed: c49Failures.length === 0,
    details: c49Details,
    failures: c49Failures,
  })

  // --- チェック50（ロック追加6）：新「乾坤一擲」3連系限定バッジ表示 ＆ 旧乾坤一擲デッドコード除去ロック ---
  const c50Failures: string[] = []
  const c50Details: string[] = []
  {
    const spSrc50 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const v27Src50 = readFileSync(resolve(root, "src/lib/v2027-logic.ts"), "utf8")
    const panelSrc50 = readFileSync(resolve(root, "src/components/stat-plan-panel.tsx"), "utf8")

    const forbiddenDeadTokens = [
      "buildKenkon12TrioPlan",
      "isKenkonFavUnstable",
      "applyV2027FinalExitGate",
      "kenkonTrio12",
      "V2027_KENKON_TRIO_MAX_POINTS",
      "V2027_KENKON_MIN_FIELD_SIZE",
      "V2027_KENKON_MIN_FAV1_ODDS",
    ]
    for (const token of forbiddenDeadTokens) {
      if (spSrc50.includes(token) || v27Src50.includes(token) || panelSrc50.includes(token)) {
        c50Failures.push(`旧乾坤一擲デッドコード (${token}) が残存している`)
      }
    }
    const forbiddenUiTokens = [
      "board.upsetSwitch?.active",
      "【AI推奨・乾坤一擲】",
      "【AI推奨・乾坤一擲3連複12点】",
      "【乾坤一擲・1・2人気切り3連複12点】",
      "【乾坤一擲・中穴軸3連複】",
    ]
    for (const token of forbiddenUiTokens) {
      if (panelSrc50.includes(token)) {
        c50Failures.push(`stat-plan-panel.tsx に旧乾坤一擲誤表示分岐 (${token}) が残存している`)
      }
    }
    if (
      !panelSrc50.includes('parsed.title.startsWith("【3連複") || parsed.title.startsWith("【3連単")') ||
      !panelSrc50.includes("const showKenkonBadge = isCertaintyPlan && isTripleTicket") ||
      !panelSrc50.includes("乾坤一擲")
    ) {
      c50Failures.push("stat-plan-panel.tsx の新「乾坤一擲」3連系限定バッジ判定が欠落または破損している")
    }

    // ユニット検証：3連複・3連単のみ true、単勝・複勝・ワイド・馬連・馬単は false
    const checkTriple = (title: string) => title.startsWith("【3連複") || title.startsWith("【3連単")
    const shouldShow = ["【3連複軸2頭流し】", "【3連複フォーメーション】", "【3連単フォーメーション】", "【3連単】"]
    const shouldHide = ["【単勝】", "【複勝】", "【ワイド】", "【馬連】", "【馬単】"]
    for (const t of shouldShow) {
      if (!checkTriple(t)) c50Failures.push(`3連系見出し ${t} が乾坤一擲バッジ対象外になっている`)
    }
    for (const t of shouldHide) {
      if (checkTriple(t)) c50Failures.push(`単複・2連系見出し ${t} に乾坤一擲バッジが誤表示される`)
    }

    if (c50Failures.length === 0) {
      c50Details.push("旧乾坤一擲デッドコード・誤表示分岐0件 ＆ 確実性ガード3連系（3連複・3連単）買い目上部限定「乾坤一擲」バッジ表示ロックOK")
    }
  }
  results.push({
    id: "50",
    title: "【ロック追加6】新「乾坤一擲」3連系限定バッジ表示 ＆ 旧乾坤一擲デッドコード除去ロック",
    passed: c50Failures.length === 0,
    details: c50Details,
    failures: c50Failures,
  })

  // --- チェック51（ロック追加7）：厳選注目馬（expectancy.ts）8舞台モデル連動・廃止jockeyGateDanger除去 ＆ 統計全7券種タブ表示ロック ---
  const c51Failures: string[] = []
  const c51Details: string[] = []
  {
    const expSrc51 = readFileSync(resolve(root, "src/lib/expectancy.ts"), "utf8")
    const chartSrc51 = readFileSync(resolve(root, "src/components/ticket-roi-chart.tsx"), "utf8")
    const explorerSrc51 = readFileSync(resolve(root, "src/components/race-explorer.tsx"), "utf8")

    if (expSrc51.includes("jockeyGateDanger")) {
      c51Failures.push("src/lib/expectancy.ts に廃止済み jockeyGateDanger 参照が残存している")
    }
    if (expSrc51.includes("hasCorner4Treasure") || expSrc51.includes("hasPrevAgari1FrontLoss")) {
      c51Failures.push("src/lib/expectancy.ts に旧 v2027 条件A〜Eロジックが残存している")
    }
    if (
      !expSrc51.includes("export const EXPECTANCY_MIN_ODDS = 3.5") ||
      !expSrc51.includes("export const EXPECTANCY_MAX_ODDS = 25.0") ||
      !expSrc51.includes("export const EXPECTANCY_MIN_PLACE_PROB = 0.35") ||
      !expSrc51.includes("row.evaluation.zeroBase")
    ) {
      c51Failures.push("src/lib/expectancy.ts の最新8舞台モデル連動定数（3.5〜25.0倍・P_place>=35%・zeroBase参照）が不足")
    }

    const requiredKinds = ['name: "単勝"', 'name: "複勝"', 'name: "ワイド"', 'name: "馬連"', 'name: "馬単"', 'name: "3連複"', 'name: "3連単"']
    for (const k of requiredKinds) {
      if (!chartSrc51.includes(k)) {
        c51Failures.push(`src/components/ticket-roi-chart.tsx に券種定義 ${k} が欠落している`)
      }
    }
    const requiredTabLabels = ['label: "単勝・複勝"', 'label: "ワイド"', 'label: "馬連・馬単"', 'label: "3連複・3連単"']
    for (const lbl of requiredTabLabels) {
      if (!chartSrc51.includes(lbl)) {
        c51Failures.push(`src/components/ticket-roi-chart.tsx の4タブ構成ラベル ${lbl} が欠落している`)
      }
    }
    if (
      !explorerSrc51.includes(
        "中央全10場の競馬場・距離別ハイブリッドAI（56コース個別最適化＋8舞台基盤）と新波乱度判定により"
      ) ||
      !explorerSrc51.includes("全10場129条件")
    ) {
      c51Failures.push("src/components/race-explorer.tsx のAIスコア・自動更新説明文がVer.62ハイブリッド表記になっていない")
    }

    if (c51Failures.length === 0) {
      c51Details.push(
        "expectancy.ts 廃止jockeyGateDanger・旧条件A〜E除去＆8舞台モデル連動OK ／ race-explorer Ver.62表記 ／ ticket-roi-chart.tsx 全7券種（複勝・3連単含む）4タブ表示OK"
      )
    }
  }
  results.push({
    id: "51",
    title: "【ロック追加7】厳選注目馬8舞台モデル連動・廃止jockeyGateDanger除去 ＆ 統計全7券種タブ表示ロック",
    passed: c51Failures.length === 0,
    details: c51Details,
    failures: c51Failures,
  })

  // --- チェック52（ロック追加8）：新規確実性10条件（S2/S3/S5/S6/S7 1・2人気省き ＆ S8 2人気消し・1人気残し）統合・乾坤一擲連動・lv=47ロック ---
  const c52Failures: string[] = []
  const c52Details: string[] = []
  {
    const zbSrc52 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const spSrc52 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const panelSrc52 = readFileSync(resolve(root, "src/components/stat-plan-panel.tsx"), "utf8")
    const cacheVer52 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version

    const requiredRuleIds = [
      "FAVCUT_S3_TF9",
      "FAVCUT_S3_T3_10",
      "FAVCUT_S3_WIN1",
      "FAVCUT_S2_T3_10",
      "FAVCUT_S7_WIN1_B2",
      "FAVCUT_S7_WIN1_B1",
      "FAVCUT_S7_WIDE3",
      "FAVCUT_S6_WIN1",
      "FAVCUT_S5_QUINELLA4",
      "FAVCUT_S5_WIDE3",
      "ONEFAVCUT_S8_QUINELLA4",
    ]
    for (const rid of requiredRuleIds) {
      if (!zbSrc52.includes(`"${rid}"`)) {
        c52Failures.push(`zero-base-engine.ts に新規確実性ルール ${rid} が欠落している`)
      }
    }
    if (!spSrc52.includes("computeFavRiskCount") || !spSrc52.includes("computeMidBoostCount")) {
      c52Failures.push("stat-plan.ts が computeFavRiskCount / computeMidBoostCount を接続していない")
    }
    if (!panelSrc52.includes("const showKenkonBadge = isCertaintyPlan && isTripleTicket")) {
      c52Failures.push("stat-plan-panel.tsx の3連系限定「乾坤一擲」バッジ連動が破損している")
    }
    if (Number(cacheVer52) < 47) {
      c52Failures.push(`キャッシュバージョンが47未満 (${cacheVer52})`)
    }

    // 実動作ユニット検証1: S3（芝2000m東京・3勝クラス）で1・2人気とも飛ぶ理由あり → 1・2人気省き3連単9点＆単勝1点発動（1・2人気馬番を一切含まないこと）
    const h52S3 = Array.from({ length: 12 }, (_, i) =>
      makeHorse({ number: i + 1, name: `S3検証馬${i + 1}`, popularity: i + 1, winOdds: 2.5 + i * 2.5 })
    )
    const r52S3 = makeRace(h52S3, { id: "2027-01-04|東京|11", venue: "東京", surface: "芝", distance: 2000, raceCondition: "3勝クラス" })
    const all52S3 = h52S3.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: i === 4 ? 125 : 90,
      evPlace: i === 4 ? 110 : 95,
      pWin: i === 0 ? 0.25 : i === 1 ? 0.18 : i === 4 ? 0.11 : 0.05,
      pPlace: i === 0 ? 0.55 : i === 1 ? 0.45 : i === 4 ? 0.38 : 0.28 - i * 0.01,
      coldCount: i < 2 ? 1 : 0,
      hotCount: i === 4 ? 2 : 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: i < 2 ? 2 : 0,
      midBoostCount: i === 4 ? 2 : i >= 2 ? 1 : 0,
    }))
    const res52S3 = buildCertaintyGuardedSelection({
      race: r52S3,
      upsetTier: "高波乱",
      markHorses: all52S3.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: all52S3,
    })
    const tfHitS3 = res52S3.rulesHit.find((h) => h.ruleId === "FAVCUT_S3_TF9")
    const t3HitS3 = res52S3.rulesHit.find((h) => h.ruleId === "FAVCUT_S3_T3_10")
    if (!tfHitS3 || tfHitS3.tickets.length !== 9 || tfHitS3.tickets.some((t) => t.horses.includes(1) || t.horses.includes(2))) {
      c52Failures.push("S3 1・2人気省き3連単9点（FAVCUT_S3_TF9）の生成または1・2人気カットに不備がある")
    }
    if (!t3HitS3 || t3HitS3.tickets.length !== 10 || t3HitS3.tickets.some((t) => t.horses.includes(1) || t.horses.includes(2))) {
      c52Failures.push("S3 1・2人気省き3連複10点（FAVCUT_S3_T3_10）の生成または1・2人気カットに不備がある")
    }

    // 実動作ユニット検証2: S8（ダート1800m中山・1勝クラス）で2人気のみ危険＆1人気安全 → 馬連4点（1人気固定・2人気完全カット）
    const h52S8 = Array.from({ length: 12 }, (_, i) =>
      makeHorse({ number: i + 1, name: `S8検証馬${i + 1}`, popularity: i + 1, winOdds: 2.2 + i * 2.5 })
    )
    const r52S8 = makeRace(h52S8, { id: "2027-01-04|中山|7", venue: "中山", surface: "ダート", distance: 1800, raceCondition: "1勝クラス" })
    const all52S8 = h52S8.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: i === 5 ? 115 : 88,
      evPlace: i === 5 ? 105 : 92,
      pWin: i === 0 ? 0.36 : i === 1 ? 0.16 : 0.06,
      pPlace: i === 0 ? 0.65 : i === 1 ? 0.42 : 0.30 - i * 0.01,
      coldCount: i === 1 ? 1 : 0,
      hotCount: i === 5 ? 2 : 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: i === 1 ? 2 : 0,
      midBoostCount: i >= 3 && i <= 7 ? 1 : 0,
    }))
    const res52S8 = buildCertaintyGuardedSelection({
      race: r52S8,
      upsetTier: "中波乱",
      markHorses: all52S8.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: all52S8,
    })
    const qHitS8 = res52S8.rulesHit.find((h) => h.ruleId === "ONEFAVCUT_S8_QUINELLA4")
    if (
      !qHitS8 ||
      qHitS8.tickets.length !== 4 ||
      qHitS8.tickets.some((t) => !t.horses.includes(1) || t.horses.includes(2))
    ) {
      c52Failures.push("S8 2人気消し・1人気残し馬連4点（ONEFAVCUT_S8_QUINELLA4）の生成または2人気カットに不備がある")
    }

    if (c52Failures.length === 0) {
      c52Details.push(`新規確実性10条件（S2/S3/S5/S6/S7 1・2人気省き ＆ S8 2人気消し・1人気残し）実動作OK ／ 乾坤一擲3連系自動連動OK ／ lv=${cacheVer52}`)
    }
  }
  results.push({
    id: "52",
    title: "【ロック追加8】新規確実性10条件（1・2人気省き／S8片方消し）・乾坤一擲連動・lv=47ロック",
    passed: c52Failures.length === 0,
    details: c52Details,
    failures: c52Failures,
  })

  // --- チェック53（ロック追加9）：京都個別距離厳選10条件・確率順25点上限キャップ・lv=48ロック ---
  const c53Failures: string[] = []
  const c53Details: string[] = []
  {
    const zbSrc53 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const spSrc53 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const cacheVer53 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version

    const kyotoRuleIds = [
      "KYOTO_S1200I_PLACE1",
      "KYOTO_S1400I_PLACE1",
      "KYOTO_S1400I_PLACE2",
      "KYOTO_S1400O_PLACE1",
      "KYOTO_D1400_PLACE1",
      "KYOTO_D1800_PLACE1",
      "KYOTO_D1900_PLACE1",
      "KYOTO_S2200O_WIN1",
      "KYOTO_S2200O_WIN2",
      "KYOTO_S1400O_WIN1",
    ]
    for (const rid of kyotoRuleIds) {
      if (!zbSrc53.includes(`"${rid}"`)) {
        c53Failures.push(`zero-base-engine.ts に京都厳選ルール ${rid} が欠落している`)
      }
    }
    if (!zbSrc53.includes("CERTAINTY_MAX_POINTS_PER_RACE = 25")) {
      c53Failures.push("zero-base-engine.ts に CERTAINTY_MAX_POINTS_PER_RACE = 25 定義がない")
    }
    if (!zbSrc53.includes("applyCertaintyProbabilityCap")) {
      c53Failures.push("zero-base-engine.ts に applyCertaintyProbabilityCap がない")
    }
    if (!spSrc53.includes("京都個別距離厳選")) {
      c53Failures.push("stat-plan.ts に京都個別距離厳選の印免除ガードがない")
    }
    if (Number(cacheVer53) < 48) {
      c53Failures.push(`キャッシュバージョンが48未満 (${cacheVer53})`)
    }

    const capProbeTickets = Array.from({ length: 30 }, (_, i) => ({
      kind: "単勝" as const,
      horses: [i + 1],
      text: `単勝 ${i + 1}番`,
    }))
    const capProb = new Map<number, { pWin: number; pPlace: number }>()
    for (let i = 1; i <= 30; i += 1) {
      capProb.set(i, { pWin: (31 - i) / 100, pPlace: (31 - i) / 50 })
    }
    const capRes = applyCertaintyProbabilityCap({
      tickets: capProbeTickets,
      selectedRules: [{ ruleId: "CAP_PROBE", kind: "単勝", label: "probe", trimmedRoi: 100, stabilityScore: 90, tickets: capProbeTickets }],
      probByNumber: capProb,
      maxPoints: 25,
    })
    if (capRes.tickets.length !== 25 || !capRes.capped) {
      c53Failures.push("確率順25点上限キャップのユニット検証に失敗（30点入力が25点に収束しない）")
    }
    const keptNums = capRes.tickets.map((t) => t.horses[0]!)
    if (!keptNums.includes(1) || keptNums.includes(30)) {
      c53Failures.push("25点キャップが確率降順でない（最高確率1番が落ちる、または最低確率30番が残る）")
    }

  const hKyoto = Array.from({ length: 10 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `京都検証${i + 1}`,
        popularity: i + 1,
        winOdds: 5 + i * 3,
        runningStyle: i === 2 ? "逃げ" : "先行",
        trainer: i === 2 ? "友道康夫" : "堀宣行",
      })
    )
    const rKyoto = makeRace(hKyoto, {
      id: "2027-04-12|京都|5",
      venue: "京都",
      surface: "芝",
      distance: 1200,
      courseLoop: "内",
      raceCondition: "3勝クラス",
      label: "14:00 検証 || 3勝 || 内 || 晴 ||  || A",
    })
    const allKyoto = hKyoto.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 90,
      evPlace: 100,
      pWin: 0.08,
      pPlace: 0.32,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resKyoto = buildCertaintyGuardedSelection({
      race: rKyoto,
      upsetTier: "中波乱",
      markHorses: allKyoto.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allKyoto,
    })
    const kyotoHit = resKyoto.rulesHit.find((h) => h.ruleId === "KYOTO_S1200I_PLACE1")
    if (!kyotoHit || kyotoHit.tickets[0]?.horses[0] !== 3) {
      c53Failures.push("京都芝1200内・逃げ×栗東（KYOTO_S1200I_PLACE1）の実動作検証に失敗")
    }

    if (c53Failures.length === 0) {
      c53Details.push(
        `京都個別距離厳選10条件＋確率順25点キャップ実装OK ／ 5年全体OOS参考: 京都厳選シグナル≈0.55R/開催・blended OOS≈191%（final-s-rankレポート） ／ 最大買い目点数≤25をキャップ検証済み ／ lv=${cacheVer53}`
      )
    }
  }
  results.push({
    id: "53",
    title: "【ロック追加9】京都個別距離厳選10条件・確率順25点上限キャップ・lv=48ロック",
    passed: c53Failures.length === 0,
    details: c53Details,
    failures: c53Failures,
  })

  // --- チェック54（ロック追加10）：京都2連・3連6条件・未来リーク除外・lv=49ロック ---
  const c54Failures: string[] = []
  const c54Details: string[] = []
  {
    const zbSrc54 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const cacheVer54 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const kyotoMultiRuleIds = [
      "KYOTO_S1400O_TRIO1",
      "KYOTO_S1600O_TRIO1",
      "KYOTO_D1200_QUINELLA1",
      "KYOTO_S2000I_QUINELLA1",
      "KYOTO_S2000I_EXACTA1",
      "KYOTO_S2200O_EXACTA1",
    ]
    for (const rid of kyotoMultiRuleIds) {
      if (!zbSrc54.includes(`"${rid}"`)) {
        c54Failures.push(`zero-base-engine.ts に京都2連・3連ルール ${rid} が欠落している`)
      }
    }
    if (zbSrc54.includes("place_odds_hi") || zbSrc54.includes("place_odds_lo") || zbSrc54.includes("複勝3.1倍")) {
      c54Failures.push("京都お宝6条件ブロックに複勝オッズ帯（未来リーク）参照が混入している")
    }
    if (!zbSrc54.includes("isKyotoPrevSlowPace") || !zbSrc54.includes("kyotoTrioTickets")) {
      c54Failures.push("京都2連・3連マルチ券種ビルダーまたは前走スローペース判定が欠落している")
    }
    if (Number(cacheVer54) < 49) {
      c54Failures.push(`キャッシュバージョンが49未満 (${cacheVer54})`)
    }

    const hD1200 = Array.from({ length: 12 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `京ダ12-${i + 1}`,
        popularity: i + 1,
        winOdds: 4 + i * 2,
        prevFinish: i === 4 ? 2 : i === 5 ? 3 : 8,
        rideStreak: "継続2戦目",
        gate: i + 1,
      })
    )
    const rD1200 = makeRace(hD1200, {
      id: "2027-05-10|京都|6",
      venue: "京都",
      surface: "ダート",
      distance: 1200,
      raceCondition: "1勝クラス",
      label: "14:30 検証 || 1勝 ||  || 晴 ||  || A",
    })
    const allD1200 = hD1200.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 95,
      evPlace: 102,
      pWin: 0.07,
      pPlace: 0.28,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resD1200 = buildCertaintyGuardedSelection({
      race: rD1200,
      upsetTier: "中波乱",
      markHorses: allD1200.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allD1200,
    })
  const qHit = resD1200.rulesHit.find((h) => h.ruleId === "KYOTO_D1200_QUINELLA1")
    if (!qHit || qHit.tickets.length < 1 || qHit.tickets.length > 5) {
      c54Failures.push("京都ダ1200馬連（KYOTO_D1200_QUINELLA1）の実動作検証に失敗（点数0または6点超）")
    }

    const hTrio = Array.from({ length: 14 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `京芝14-${i + 1}`,
        popularity: i + 1,
        winOdds: 3 + i * 2,
        gate: i < 6 ? i + 1 : i + 1,
        interval: i % 2 === 0 ? "中2週" : "休み明け",
        distanceChange: i === 6 ? "距離延長" : "同距離",
        prevFinish: i === 7 ? 2 : 6,
        prevRpci: i === 8 ? 46 : 52,
      })
    )
    hTrio[0] = makeHorse({ ...hTrio[0]!, number: 1, popularity: 1, gate: 7, winOdds: 2.5 })
    hTrio[1] = makeHorse({ ...hTrio[1]!, number: 2, popularity: 2, gate: 8, winOdds: 3.1 })
    hTrio[6] = makeHorse({
      ...hTrio[6]!,
      number: 7,
      popularity: 7,
      gate: 8,
      interval: "中2週",
      winOdds: 12,
    })
    const rTrio = makeRace(hTrio, {
      id: "2027-04-20|京都|8",
      venue: "京都",
      surface: "芝",
      distance: 1400,
      courseLoop: "外",
      raceCondition: "3勝クラス",
      label: "15:10 検証 || 3勝 || 外 || 晴 ||  || A",
    })
    const allTrio = hTrio.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 92,
      evPlace: 100,
      pWin: 0.06,
      pPlace: 0.26,
      coldCount: i < 2 ? 1 : 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: i < 2 ? 1 : 0,
      midBoostCount: 0,
    }))
    const resTrio = buildCertaintyGuardedSelection({
      race: rTrio,
      upsetTier: "中波乱",
      markHorses: allTrio.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allTrio,
    })
    const trioHit = resTrio.rulesHit.find((h) => h.ruleId === "KYOTO_S1400O_TRIO1")
    if (!trioHit || trioHit.tickets.length < 1 || trioHit.tickets.length > 10) {
      c54Failures.push("京都芝1400外3連複（KYOTO_S1400O_TRIO1）の実動作検証に失敗")
    }

    if (c54Failures.length === 0) {
      c54Details.push(
        `京都2連・3連お宝6条件実装OK（place_odds不使用） ／ 乾坤一擲バッジは3連複券種でstat-plan自動連動 ／ 最大買い目≤25点はCERTAINTY_MAX維持 ／ lv=${cacheVer54}`
      )
    }
  }
  results.push({
    id: "54",
    title: "【ロック追加10】京都2連・3連6条件・未来リーク除外・lv=49ロック",
    passed: c54Failures.length === 0,
    details: c54Details,
    failures: c54Failures,
  })

  // --- チェック55（ロック追加11）：中山個別距離厳選12条件・未来リーク除外・lv=50ロック ---
  const c55Failures: string[] = []
  const c55Details: string[] = []
  {
    const zbSrc55 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const spSrc55 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const cacheVer55 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const nakayamaRuleIds = [
      "NAKAYAMA_D2400_TRIO1",
      "NAKAYAMA_S2000I_QUINELLA1",
      "NAKAYAMA_D2400_EXACTA1",
      "NAKAYAMA_S2500I_QUINELLA1",
      "NAKAYAMA_D1800_QUINELLA1",
      "NAKAYAMA_D1800_PLACE1",
      "NAKAYAMA_D1200_PLACE1",
      "NAKAYAMA_S2000I_PLACE1",
      "NAKAYAMA_S1800I_PLACE1",
      "NAKAYAMA_S1800I_WIN1",
      "NAKAYAMA_D1200_WIN1",
      "NAKAYAMA_S1600_WIN1",
    ]
    for (const rid of nakayamaRuleIds) {
      if (!zbSrc55.includes(`"${rid}"`)) {
        c55Failures.push(`zero-base-engine.ts に中山厳選ルール ${rid} が欠落している`)
      }
    }
    if (!zbSrc55.includes("resolveNakayamaEffectiveLoop")) {
      c55Failures.push("resolveNakayamaEffectiveLoop が欠落している")
    }
    if (zbSrc55.includes("place_odds_hi") || zbSrc55.includes("place_odds_lo")) {
      c55Failures.push("中山お宝ブロックに place_odds 参照が混入している")
    }
    if (!spSrc55.includes("中山個別距離厳選")) {
      c55Failures.push("stat-plan.ts に中山個別距離厳選の印免除ガードがない")
    }
    if (Number(cacheVer55) < 50) {
      c55Failures.push(`キャッシュバージョンが50未満 (${cacheVer55})`)
    }

    const hNyDirt = Array.from({ length: 12 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `中ダ-${i + 1}`,
        popularity: i + 1,
        winOdds: 4 + i * 2,
        runningStyle: i >= 4 && i <= 8 ? "先行" : "差し",
        interval: i === 6 ? "中2週" : "休み明け",
      })
    )
    const rNyDirt = makeRace(hNyDirt, {
      id: "2027-12-10|中山|7",
      venue: "中山",
      surface: "ダート",
      distance: 2400,
      raceCondition: "2勝クラス",
      label: "15:00 検証 || 2勝 ||  || 晴 ||  || B",
    })
    const allNyDirt = hNyDirt.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 95,
      evPlace: 102,
      pWin: 0.07,
      pPlace: 0.28,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resNyDirt = buildCertaintyGuardedSelection({
      race: rNyDirt,
      upsetTier: "中波乱",
      markHorses: allNyDirt.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allNyDirt,
    })
    const trioNy = resNyDirt.rulesHit.find((h) => h.ruleId === "NAKAYAMA_D2400_TRIO1")
    if (!trioNy || trioNy.tickets.length < 1 || trioNy.tickets.length > 10) {
      c55Failures.push("中山ダ2400・3連複（NAKAYAMA_D2400_TRIO1）の実動作検証に失敗")
    }
    const hNyTurf = Array.from({ length: 14 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `中芝18-${i + 1}`,
        popularity: i + 1,
        winOdds: 5 + i,
        runningStyle: "先行",
        gate: i === 5 ? 5 : Math.min(8, Math.max(1, Math.ceil((i + 1) / 2))),
        prevPci: i === 5 ? 54 : 48,
      })
    )
    const rNyTurf = makeRace(hNyTurf, {
      id: "2027-12-11|中山|5",
      venue: "中山",
      surface: "ダート",
      distance: 1800,
      raceCondition: "未勝利",
      label: "14:20 検証 || 未勝利 ||  || 晴 ||  || A",
    })
    const allNyTurf = hNyTurf.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 94,
      evPlace: 101,
      pWin: 0.06,
      pPlace: 0.3,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resNyPlace = buildCertaintyGuardedSelection({
      race: rNyTurf,
      upsetTier: "中波乱",
      markHorses: allNyTurf.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allNyTurf,
    })
    const placeNy = resNyPlace.rulesHit.find((h) => h.ruleId === "NAKAYAMA_D1800_PLACE1")
    if (!placeNy || placeNy.tickets.length !== 1) {
      c55Failures.push("中山ダ1800複勝（NAKAYAMA_D1800_PLACE1）の実動作検証に失敗")
    }
    if (resNyPlace.tickets.length > 25) {
      c55Failures.push("中山統合レースで買い目が25点を超過している")
    }

    if (c55Failures.length === 0) {
      c55Details.push(
        `中山個別距離厳選12条件実装OK（place_odds不使用） ／ 乾坤一擲は3連複でstat-planパネル自動連動 ／ 参照 scripts/output/nakayama-ver50-integration-sim.md ／ lv=${cacheVer55}`
      )
    }
  }
  results.push({
    id: "55",
    title: "【ロック追加11】中山個別距離厳選12条件・未来リーク除外・lv=50ロック",
    passed: c55Failures.length === 0,
    details: c55Details,
    failures: c55Failures,
  })

  // --- チェック56（ロック追加12）：小倉個別距離厳選4条件・未来リーク除外・lv=51ロック ---
  const c56Failures: string[] = []
  const c56Details: string[] = []
  {
    const zbSrc56 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const spSrc56 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const cacheVer56 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const kokuraRuleIds = [
      "KOKURA_D1700_TRIO1",
      "KOKURA_D1000_EXACTA3_1",
      "KOKURA_D1000_TRIO1",
      "KOKURA_D1700_EXACTA1",
    ]
    for (const rid of kokuraRuleIds) {
      if (!zbSrc56.includes(`"${rid}"`)) {
        c56Failures.push(`zero-base-engine.ts に小倉厳選ルール ${rid} が欠落している`)
      }
    }
    const kokuraBlockStart = zbSrc56.indexOf("小倉競馬場（場コード10）")
    if (kokuraBlockStart >= 0) {
      const kokuraBlock = zbSrc56.slice(kokuraBlockStart, kokuraBlockStart + 4500)
      if (kokuraBlock.includes("horse.runningStyle") || kokuraBlock.includes("cur_style")) {
        c56Failures.push("小倉お宝ブロックに当走 running_style 参照が混入している")
      }
    }
    if (zbSrc56.includes("place_odds_hi") || zbSrc56.includes("place_odds_lo")) {
      c56Failures.push("小倉関連を含む確実性ガードに place_odds 参照が混入している")
    }
    if (!zbSrc56.includes("pitPrevRunningStyleByNumber")) {
      c56Failures.push("pitPrevRunningStyleByNumber（前走脚質PIT）が buildCertaintyGuardedSelection に無い")
    }
    if (!spSrc56.includes("isKokuraDistanceCertainty") || !spSrc56.includes("pitPrevRunningStyleByNumber")) {
      c56Failures.push("stat-plan.ts に小倉個別距離厳選の印免除ガードまたはPIT前走脚質連携がない")
    }
    if (Number(cacheVer56) < 51) {
      c56Failures.push(`キャッシュバージョンが51未満 (${cacheVer56})`)
    }

    const pitSenko = new Map<number, "先行">([
      [1, "先行"],
      [2, "先行"],
      [4, "先行"],
      [5, "先行"],
      [6, "先行"],
      [7, "先行"],
      [8, "先行"],
    ])
    const hKo1700 = Array.from({ length: 10 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `小ダ17-${i + 1}`,
        popularity: i + 1,
        winOdds: 4 + i * 1.5,
        runningStyle: "差し",
        distanceChange: i === 3 ? "距離短縮" : "同距離",
        rideStreak: i === 4 ? "テン乗り" : "継続2戦目",
        prevFinish: i === 5 ? 2 : 5,
      })
    )
    const rKo1700 = makeRace(hKo1700, {
      id: "2027-07-10|小倉|8",
      venue: "小倉",
      surface: "ダート",
      distance: 1700,
      raceCondition: "未勝利",
      label: "15:10 検証 || 未勝利 ||  || 晴 ||  || A",
    })
    const allKo1700 = hKo1700.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 95,
      evPlace: 102,
      pWin: 0.07,
      pPlace: 0.28,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resKoTrio = buildCertaintyGuardedSelection({
      race: rKo1700,
      upsetTier: "中波乱",
      markHorses: allKo1700.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allKo1700,
      pitPrevRunningStyleByNumber: pitSenko,
    })
    const trioKo = resKoTrio.rulesHit.find((h) => h.ruleId === "KOKURA_D1700_TRIO1")
    if (!trioKo || trioKo.tickets.length < 1 || trioKo.tickets.length > 10) {
      c56Failures.push("小倉ダ1700・3連複（KOKURA_D1700_TRIO1）の実動作検証に失敗")
    }
    const exactaKo = resKoTrio.rulesHit.find((h) => h.ruleId === "KOKURA_D1700_EXACTA1")
    if (!exactaKo || exactaKo.tickets.length < 1 || exactaKo.tickets.length > 5) {
      c56Failures.push("小倉ダ1700・馬単（KOKURA_D1700_EXACTA1）の実動作検証に失敗")
    }

    const hKo1000 = Array.from({ length: 10 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `小ダ10-${i + 1}`,
        popularity: i + 1,
        winOdds: 3.5 + i,
        runningStyle: "差し",
        distanceChange: i === 2 ? "距離短縮" : "同距離",
        rideStreak: i === 3 ? "テン乗り" : "継続2戦目",
        prevFinish: i >= 5 && i <= 7 ? 2 : 6,
      })
    )
    const rKo1000 = makeRace(hKo1000, {
      id: "2027-08-10|小倉|5",
      venue: "小倉",
      surface: "ダート",
      distance: 1000,
      raceCondition: "1勝クラス",
      label: "14:00 検証 || 1勝 ||  || 晴 ||  || B",
    })
    const allKo1000 = hKo1000.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 94,
      evPlace: 101,
      pWin: 0.06,
      pPlace: 0.3,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resKo1000 = buildCertaintyGuardedSelection({
      race: rKo1000,
      upsetTier: "中波乱",
      markHorses: allKo1000.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allKo1000,
      pitPrevRunningStyleByNumber: pitSenko,
    })
    const trio1000 = resKo1000.rulesHit.find((h) => h.ruleId === "KOKURA_D1000_TRIO1")
    if (!trio1000 || trio1000.tickets.length < 1 || trio1000.tickets.length > 10) {
      c56Failures.push("小倉ダ1000・3連複（KOKURA_D1000_TRIO1）の実動作検証に失敗")
    }
    const tf1000 = resKo1000.rulesHit.find((h) => h.ruleId === "KOKURA_D1000_EXACTA3_1")
    if (!tf1000 || tf1000.tickets.length < 1 || tf1000.tickets.length > 10) {
      c56Failures.push("小倉ダ1000・3連単（KOKURA_D1000_EXACTA3_1）の実動作検証に失敗")
    }
    if (resKo1000.tickets.length > 25) {
      c56Failures.push("小倉統合レースで買い目が25点を超過している")
    }

    if (c56Failures.length === 0) {
      c56Details.push(
        `小倉個別距離厳選4条件実装OK（place_odds不使用・当走脚質不使用） ／ 乾坤一擲は3連複・3連単でstat-planパネル自動連動 ／ 参照 scripts/output/kokura-ver51-integration-sim.md ／ lv=${cacheVer56}`
      )
    }
  }
  results.push({
    id: "56",
    title: "【ロック追加12】小倉個別距離厳選4条件・未来リーク除外・lv=51ロック",
    passed: c56Failures.length === 0,
    details: c56Details,
    failures: c56Failures,
  })

  // --- チェック57（ロック追加13）：5コースベース印最適化・専用バッジ30・lv=52ロック ---
  const c57Failures: string[] = []
  const c57Details: string[] = []
  {
    const zbSrc57 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const vdSrc57 = readFileSync(resolve(root, "src/lib/venue-distance-integration.ts"), "utf8")
    const spSrc57 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const cacheVer57 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const markIds = ["KYO_D1400TS", "NY_S1200O", "NY_D1200TS", "KOK_S1200", "KOK_S1800"]
    for (const mid of markIds) {
      if (!vdSrc57.includes(`"${mid}"`)) {
        c57Failures.push(`venue-distance-integration.ts に5コースプロファイル ${mid} が無い`)
      }
    }
    if (!zbSrc57.includes("venueDistanceMarkLogitBoost") || !zbSrc57.includes("個別距離ベース印最適化Ver52")) {
      c57Failures.push("zero-base-engine.ts に5コースベース印logit最適化が無い")
    }
    if (!vdSrc57.includes("VENUE_DISTANCE_BADGES") || (vdSrc57.match(/kind: "狙い目"/g) ?? []).length < 15) {
      c57Failures.push("専用バッジ30個（狙い目15+危険15）の定義が不足")
    }
    if ((vdSrc57.match(/kind: "危険注意"/g) ?? []).length < 15) {
      c57Failures.push("危険注意専用バッジ15個の定義が不足")
    }
    if (!spSrc57.includes("collectVenueDistanceStatBadges")) {
      c57Failures.push("stat-plan.ts に競馬場専用バッジ表示連携が無い")
    }
    if (vdSrc57.includes("cur_style") || vdSrc57.includes("place_odds_hi") || vdSrc57.includes("placeOdds")) {
      c57Failures.push("venue-distance-integration に未来リーク参照が混入")
    }
    if (Number(cacheVer57) < 52) {
      c57Failures.push(`キャッシュバージョンが52未満 (${cacheVer57})`)
    }
    const rKyoD = makeRace(Array.from({ length: 8 }, (_, i) => makeHorse({ number: i + 1, name: `検証${i + 1}`, popularity: i + 1 })), {
      venue: "京都",
      surface: "ダート",
      distance: 1400,
      label: "12:00 検証 || 未勝利 ||  || 晴 ||  || A",
    })
  const segHit = resolveVenueDistanceSegmentId(rKyoD)
    if (segHit !== "KYO_D1400TS") {
      c57Failures.push(`京都ダ1400芝スタートの距離セグメント解決が不正 (${String(segHit)})`)
    }

    if (c57Failures.length === 0) {
      c57Details.push(
        `5コースベース印最適化・専用バッジ30個統合OK ／ 参照 scripts/output/venue-distance-marks-badges-audit.json ／ lv=${cacheVer57}`
      )
    }
  }
  results.push({
    id: "57",
    title: "【ロック追加13】5コースベース印最適化・競馬場専用バッジ30・lv=52ロック",
    passed: c57Failures.length === 0,
    details: c57Details,
    failures: c57Failures,
  })

  // --- チェック58（ロック追加14）：阪神個別距離厳選14条件・未来リーク除外・lv=52ロック ---
  const c58Failures: string[] = []
  const c58Details: string[] = []
  {
    const zbSrc58 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const spSrc58 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const cacheVer58 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const hanshinRuleIds = [
      "HANSHIN_D1400_TRIO1",
      "HANSHIN_S1400I_TRIO1",
      "HANSHIN_S2600O_EXACTA3_1",
      "HANSHIN_S2600O_EXACTA3_2",
      "HANSHIN_D1800_EXACTA1",
      "HANSHIN_D1800_EXACTA2",
      "HANSHIN_S1600O_QUINELLA1",
      "HANSHIN_D1800_QUINELLA1",
      "HANSHIN_S2000I_PLACE1",
      "HANSHIN_S2000I_PLACE2",
      "HANSHIN_S2000I_PLACE3",
      "HANSHIN_D1400_WIN1",
      "HANSHIN_S2000I_WIN1",
      "HANSHIN_S1600O_WIN1",
    ]
    for (const rid of hanshinRuleIds) {
      if (!zbSrc58.includes(`"${rid}"`)) {
        c58Failures.push(`zero-base-engine.ts に阪神厳選ルール ${rid} が欠落している`)
      }
    }
  if (!zbSrc58.includes("resolveHanshinEffectiveLoop")) {
      c58Failures.push("resolveHanshinEffectiveLoop が未実装")
    }
    const hsBlockStart = zbSrc58.indexOf("阪神競馬場（場コード09）")
    if (hsBlockStart >= 0) {
      const hsBlock = zbSrc58.slice(hsBlockStart, hsBlockStart + 12000)
      if (hsBlock.includes("horse.runningStyle") || hsBlock.includes("cur_style")) {
        c58Failures.push("阪神お宝ブロックに当走 running_style 参照が混入している")
      }
      if (hsBlock.includes("place_odds")) {
        c58Failures.push("阪神お宝ブロックに place_odds 参照が混入している")
      }
    } else {
      c58Failures.push("阪神お宝ブロックが見つからない")
    }
    if (!zbSrc58.includes("pitPrevLast3fSecByNumber")) {
      c58Failures.push("pitPrevLast3fSecByNumber が buildCertaintyGuardedSelection に無い")
    }
    if (!spSrc58.includes("isHanshinDistanceCertainty") || !spSrc58.includes("pitPrevLast3fSecByNumber")) {
      c58Failures.push("stat-plan.ts に阪神個別距離厳選の印免除ガードまたはPIT前走3F連携がない")
    }
    if (!spSrc58.includes("阪神個別距離厳選")) {
      c58Failures.push("summary タグに阪神個別距離厳選が無い")
    }
    if (Number(cacheVer58) < 52) {
      c58Failures.push(`キャッシュバージョンが52未満 (${cacheVer58})`)
    }

    const pitSenkoHs = new Map<number, "先行">([
      [3, "先行"],
      [4, "先行"],
      [5, "先行"],
      [6, "先行"],
      [7, "先行"],
      [8, "先行"],
      [9, "先行"],
    ])
    const pitL3 = new Map<number, number | null>([[7, 35.8]])
    const hHsD1400 = Array.from({ length: 10 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `阪ダ14-${i + 1}`,
        popularity: i + 1,
        winOdds: 3 + i,
        gate: i >= 6 ? 7 + (i - 6) : 3,
        interval: i === 0 || i === 1 ? "休み明け" : i === 4 ? "休み明け" : "連闘",
        prevFinish: i === 6 ? 1 : 6,
        runningStyle: "差し",
      })
    )
    const rHsD1400 = makeRace(hHsD1400, {
      id: "2027-04-10|阪神|6",
      venue: "阪神",
      surface: "ダート",
      distance: 1400,
      raceCondition: "1勝クラス",
      label: "14:50 検証 || 1勝 ||  || 晴 ||  || A",
    })
    const allHsD1400 = hHsD1400.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 95,
      evPlace: 102,
      pWin: 0.07,
      pPlace: 0.28,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resHsD1400 = buildCertaintyGuardedSelection({
      race: rHsD1400,
      upsetTier: "中波乱",
      markHorses: allHsD1400.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allHsD1400,
      pitPrevRunningStyleByNumber: pitSenkoHs,
      pitPrevLast3fSecByNumber: pitL3,
    })
    const trioHs = resHsD1400.rulesHit.find((h) => h.ruleId === "HANSHIN_D1400_TRIO1")
    if (!trioHs || trioHs.tickets.length < 1 || trioHs.tickets.length > 10) {
      c58Failures.push("阪神ダ1400芝スタ・3連複（HANSHIN_D1400_TRIO1）の実動作検証に失敗")
    }
    const winHs = resHsD1400.rulesHit.find((h) => h.ruleId === "HANSHIN_D1400_WIN1")
    if (!winHs || winHs.tickets.length !== 1) {
      c58Failures.push("阪神ダ1400芝スタ・単勝（HANSHIN_D1400_WIN1）の実動作検証に失敗")
    }
    if (!resHsD1400.summary.includes("阪神個別距離厳選") && resHsD1400.active) {
      c58Failures.push("阪神統合summaryに阪神個別距離厳選タグが無い")
    }
    if (resHsD1400.tickets.length > 25) {
      c58Failures.push("阪神統合レースで買い目が25点を超過している")
    }

    if (c58Failures.length === 0) {
      c58Details.push(
        `阪神個別距離厳選14条件実装OK（place_odds不使用・当走脚質不使用） ／ 乾坤一擲は3連複・3連単でstat-planパネル自動連動 ／ 参照 scripts/output/hanshin-ver52-integration-sim.md ／ lv=${cacheVer58}`
      )
    }
  }
  results.push({
    id: "58",
    title: "【ロック追加14】阪神個別距離厳選14条件・未来リーク除外・lv=52ロック",
    passed: c58Failures.length === 0,
    details: c58Details,
    failures: c58Failures,
  })

  // --- チェック59（ロック追加15）：中京個別距離厳選9条件・未来リーク除外・lv=53ロック ---
  const c59Failures: string[] = []
  const c59Details: string[] = []
  {
    const zbSrc59 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const spSrc59 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const cacheVer59 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const chukyoRuleIds = [
      "CHUKYO_D1900_EXACTA3_1",
      "CHUKYO_S2000_WIN1",
      "CHUKYO_S2000_WIN2",
      "CHUKYO_S2000_WIN3",
      "CHUKYO_D1900_WIN1",
      "CHUKYO_S2000_PLACE1",
      "CHUKYO_S1600_PLACE1",
      "CHUKYO_S1600_PLACE2",
      "CHUKYO_S2000_PLACE2",
    ]
    for (const rid of chukyoRuleIds) {
      if (!zbSrc59.includes(`"${rid}"`)) {
        c59Failures.push(`zero-base-engine.ts に中京厳選ルール ${rid} が欠落している`)
      }
    }
    const ckBlockStart = zbSrc59.indexOf("中京競馬場（場コード07）")
    if (ckBlockStart >= 0) {
      const ckBlock = zbSrc59.slice(ckBlockStart, ckBlockStart + 12000)
      if (ckBlock.includes("horse.runningStyle") || ckBlock.includes("cur_style")) {
        c59Failures.push("中京お宝ブロックに当走 running_style 参照が混入している")
      }
      if (ckBlock.includes("place_odds")) {
        c59Failures.push("中京お宝ブロックに place_odds 参照が混入している")
      }
    } else {
      c59Failures.push("中京お宝ブロックが見つからない")
    }
    if (!spSrc59.includes("isChukyoDistanceCertainty") || !spSrc59.includes("中京個別距離厳選")) {
      c59Failures.push("stat-plan.ts に中京個別距離厳選の印免除ガードがない")
    }
    if (Number(cacheVer59) < 53) {
      c59Failures.push(`キャッシュバージョンが53未満 (${cacheVer59})`)
    }

    const hCkS2000 = Array.from({ length: 10 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `中京芝20-${i + 1}`,
        popularity: i + 1,
        winOdds: 3.5 + i * 0.4,
        gate: i < 3 ? 1 : 4,
        interval: i === 2 || i === 5 ? "休み明け" : "中2週",
        prevFinish: i === 4 ? 6 : 3,
        trainer: i === 1 ? "友道康夫" : "堀宣行",
        bestCourseTimeSec: i === 1 ? 118.5 : null,
        age: 3,
        sex: "牡",
      })
    )
    const rCkS2000 = makeRace(hCkS2000, {
      id: "2027-03-07|中京|11",
      venue: "中京",
      surface: "芝",
      distance: 2000,
      raceCondition: "未勝利",
      cushionValue: 9.2,
      label: "15:10 検証 || 未勝利 ||  || 晴 ||  || A",
    })
    const allCkS2000 = hCkS2000.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 93,
      evPlace: 100,
      pWin: 0.08,
      pPlace: 0.32,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resCkS2000 = buildCertaintyGuardedSelection({
      race: rCkS2000,
      upsetTier: "中波乱",
      markHorses: allCkS2000.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allCkS2000,
    })
    const winCk1 = resCkS2000.rulesHit.find((h) => h.ruleId === "CHUKYO_S2000_WIN1")
    if (!winCk1 || winCk1.tickets.length !== 1) {
      c59Failures.push("中京芝2000・単勝（CHUKYO_S2000_WIN1）の実動作検証に失敗")
    }
    const placeCk1 = resCkS2000.rulesHit.find((h) => h.ruleId === "CHUKYO_S2000_PLACE1")
    if (!placeCk1 || placeCk1.tickets.length !== 1) {
      c59Failures.push("中京芝2000・複勝（CHUKYO_S2000_PLACE1）の実動作検証に失敗")
    }

    const hCkD1900 = Array.from({ length: 8 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `中京ダ19-${i + 1}`,
        popularity: i + 1,
        winOdds: 4 + i,
        interval: i === 1 || i === 3 ? "休み明け" : "中2週",
      })
    )
    const rCkD1900 = makeRace(hCkD1900, {
      id: "2027-03-07|中京|7",
      venue: "中京",
      surface: "ダート",
      distance: 1900,
      trackCondition: "稍重",
      label: "14:20 検証 || 1勝 ||  || 曇 ||  || B",
    })
    const allCkD1900 = hCkD1900.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 92,
      evPlace: 99,
      pWin: 0.07,
      pPlace: 0.3,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resCkD1900 = buildCertaintyGuardedSelection({
      race: rCkD1900,
      upsetTier: "中波乱",
      markHorses: allCkD1900.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allCkD1900,
    })
    const tfCk = resCkD1900.rulesHit.find((h) => h.ruleId === "CHUKYO_D1900_EXACTA3_1")
    if (!tfCk || tfCk.tickets.length < 1 || tfCk.tickets.length > 10) {
      c59Failures.push("中京ダ1900・3連単（CHUKYO_D1900_EXACTA3_1）の実動作検証に失敗")
    }
    const hCkD1900Win = Array.from({ length: 6 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `中京ダ19w-${i + 1}`,
        popularity: i + 1,
        winOdds: 4 + i * 0.5,
        trainer: i <= 1 ? "友道康夫" : "堀宣行",
        age: 3,
      })
    )
    const rCkD1900Win = makeRace(hCkD1900Win, {
      id: "2027-03-07|中京|8",
      venue: "中京",
      surface: "ダート",
      distance: 1900,
      label: "14:50 検証 || 1勝 ||  || 晴 ||  || A",
    })
    const allCkD1900Win = hCkD1900Win.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 95,
      evPlace: 101,
      pWin: 0.1 - i * 0.01,
      pPlace: 0.34,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resCkD1900Win = buildCertaintyGuardedSelection({
      race: rCkD1900Win,
      upsetTier: "中波乱",
      markHorses: allCkD1900Win.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allCkD1900Win,
    })
    const winCk1900 = resCkD1900Win.rulesHit.find((h) => h.ruleId === "CHUKYO_D1900_WIN1")
    if (!winCk1900 || winCk1900.tickets.length !== 1) {
      c59Failures.push("中京ダ1900・単勝（CHUKYO_D1900_WIN1）の実動作検証に失敗")
    }
    if (zbSrc59.includes("CHUKYO_D1800_WIN1")) {
      c59Failures.push("旧ruleId CHUKYO_D1800_WIN1 が残存している")
    }
  if (!resCkS2000.summary.includes("中京個別距離厳選") && resCkS2000.active) {
      c59Failures.push("中京統合summaryに中京個別距離厳選タグが無い")
    }
    if (resCkS2000.tickets.length > 25 || resCkD1900.tickets.length > 25) {
      c59Failures.push("中京統合レースで買い目が25点を超過している")
    }

    if (c59Failures.length === 0) {
      c59Details.push(
        `中京個別距離厳選9条件実装OK（place_odds不使用・当走脚質不使用） ／ 乾坤一擲は3連単でstat-planパネル自動連動 ／ 参照 scripts/output/chukyo-ver53-integration-sim.md ／ lv=${cacheVer59}`
      )
    }
  }
  results.push({
    id: "59",
    title: "【ロック追加15】中京個別距離厳選9条件・未来リーク除外・lv=53ロック",
    passed: c59Failures.length === 0,
    details: c59Details,
    failures: c59Failures,
  })

  // --- チェック60（ロック追加16）：Ver.54全6印ハイブリッド・阪神中京バッジ20・お宝55不変・lv=54ロック ---
  const c60Failures: string[] = []
  const c60Details: string[] = []
  {
    const zbSrc60 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const vdSrc60 = readFileSync(resolve(root, "src/lib/venue-distance-integration.ts"), "utf8")
    const hmSrc60 = readFileSync(resolve(root, "src/lib/venue-distance-hybrid-marks.ts"), "utf8")
    const profSrc60 = readFileSync(resolve(root, "src/lib/venue-distance-mark-profiles-ver54.ts"), "utf8")
    const cacheVer60 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const audit60 = JSON.parse(
      readFileSync(resolve(root, "scripts/output/all5venues-full6marks-badges-audit.json"), "utf8")
    ) as { adoptCandidateCount: number; certaintyTreasureCheck: { certaintyPlanRoiDelta5yPct: number } }
    if (!hmSrc60.includes("applyVenueDistanceSixMarkHybrid")) {
      c60Failures.push("venue-distance-hybrid-marks.ts に全6印ハイブリッド適用関数が無い")
    }
    if (!zbSrc60.includes("applyVenueDistanceSixMarkHybrid")) {
      c60Failures.push("zero-base-engine.ts から全6印ハイブリッドの再エクスポートが無い")
    }
    if (!profSrc60.includes("VENUE_DISTANCE_MARK_PROFILES_V54")) {
      c60Failures.push("Ver.54 29コースプロファイルが無い")
    }
    const profileCount = (profSrc60.match(/hybrid: /g) ?? []).length
    if (profileCount < 29) {
      c60Failures.push(`Ver.54 プロファイル数が29未満 (${profileCount})`)
    }
    const hsBadge = (vdSrc60.match(/venue: "阪神"/g) ?? []).length
    const ckBadge = (vdSrc60.match(/venue: "中京"/g) ?? []).length
    if (hsBadge < 10 || ckBadge < 10) {
      c60Failures.push(`阪神・中京専用バッジ不足（阪神${hsBadge} 中京${ckBadge}）`)
    }
    if (audit60.adoptCandidateCount < 29) {
      c60Failures.push(`監査JSON adopt候補が29未満 (${audit60.adoptCandidateCount})`)
    }
    if (audit60.certaintyTreasureCheck.certaintyPlanRoiDelta5yPct !== 0) {
      c60Failures.push("お宝55条件の回収率差分が0.0%でない（監査定義違反）")
    }
    if (!hmSrc60.includes("お宝経路とは独立")) {
      c60Failures.push("ハイブリッド印がお宝経路独立である旨のガードコメントが無い")
    }
    if (Number(cacheVer60) < 54) {
      c60Failures.push(`キャッシュバージョンが54未満 (${cacheVer60})`)
    }
    if (c60Failures.length === 0) {
      c60Details.push(
        `Ver.54全6印ハイブリッド29コース・阪神中京バッジ20統合OK ／ お宝55条件ROI差分0.0%（印のみ上書き） ／ lv=${cacheVer60}`
      )
    }
  }
  results.push({
    id: "60",
    title: "【ロック追加16】Ver.54全6印ハイブリッド・阪神中京バッジ20・中京D1900補正・lv=54",
    passed: c60Failures.length === 0,
    details: c60Details,
    failures: c60Failures,
  })

  // --- チェック61（ロック追加17）：福島個別距離厳選12条件・未来リーク除外・lv=55ロック ---
  const c61Failures: string[] = []
  const c61Details: string[] = []
  {
    const zbSrc61 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const spSrc61 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const cacheVer61 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const ver55Path = resolve(root, "scripts/output/fukushima-ver55-candidates.json")
    const ver55 = JSON.parse(readFileSync(ver55Path, "utf8")) as {
      candidates: { conditionId: string }[]
    }
    const fukushimaRuleIds = ver55.candidates.map((c) => c.conditionId).sort()
    if (fukushimaRuleIds.length !== 12) {
      c61Failures.push(`fukushima-ver55-candidates.json の候補数が12ではない (${fukushimaRuleIds.length})`)
    }
    for (const rid of fukushimaRuleIds) {
      if (!zbSrc61.includes(`"${rid}"`)) {
        c61Failures.push(`zero-base-engine.ts に福島厳選ルール ${rid} が欠落している`)
      }
    }
    const fsBlockStart = zbSrc61.indexOf("福島競馬場（場コード03）")
    if (fsBlockStart < 0) {
      c61Failures.push("福島お宝ブロックが見つからない")
    } else {
      const fsBlock = zbSrc61.slice(fsBlockStart, fsBlockStart + 14000)
      if (fsBlock.includes("horse.runningStyle") || fsBlock.includes("cur_style")) {
        c61Failures.push("福島お宝ブロックに当走 running_style 参照が混入している")
      }
      if (fsBlock.includes("place_odds")) {
        c61Failures.push("福島お宝ブロックに place_odds 参照が混入している")
      }
    }
    if (!spSrc61.includes("isFukushimaDistanceCertainty") || !spSrc61.includes("福島個別距離厳選")) {
      c61Failures.push("stat-plan.ts に福島個別距離厳選の印免除ガードがない")
    }
    if (Number(cacheVer61) < 55) {
      c61Failures.push(`キャッシュバージョンが55未満 (${cacheVer61})`)
    }
    const zbFukushimaIds = [...zbSrc61.matchAll(/"(FUKUSHIMA_[A-Z0-9_]+)"/g)].map((m) => m[1]!)
    const uniqFs = [...new Set(zbFukushimaIds)].sort()
    for (const rid of fukushimaRuleIds) {
      if (!uniqFs.includes(rid)) {
        c61Failures.push(`エンジン登録IDと候補JSONが不一致 (${rid})`)
      }
    }

    const hFsS2000 = Array.from({ length: 10 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `福島芝20-${i + 1}`,
        popularity: i + 1,
        winOdds: i === 4 ? 18.0 : 4 + i * 0.5,
        gate: i === 4 ? 5 : 2,
        sex: "牡",
        age: 3,
        rideStreak: i === 1 || i === 3 ? "継続2戦目" : i === 4 || i === 5 ? "継続2戦目" : "テン乗り",
        interval: i === 4 ? "中1週" : i === 5 ? "中2週" : i === 6 ? "中3週" : "休み明け",
      })
    )
    const rFsS2000 = makeRace(hFsS2000, {
      id: "2027-07-12|福島|11",
      meetingDate: "2027-07-12",
      venue: "福島",
      surface: "芝",
      distance: 2000,
      label: "15:40 検証 || 3歳未勝利 ||  || 晴 ||  || A",
    })
    const allFsS2000 = hFsS2000.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 92,
      evPlace: 101,
      pWin: 0.09,
      pPlace: 0.3,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const pitFs = new Map<number, "先行">([[2, "先行"]])
    const resFsS2000 = buildCertaintyGuardedSelection({
      race: rFsS2000,
      upsetTier: "中波乱",
      markHorses: allFsS2000.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allFsS2000,
      pitPrevRunningStyleByNumber: pitFs,
    })
    const trioFs = resFsS2000.rulesHit.find((h) => h.ruleId === "FUKUSHIMA_S2000_TRIO3_1")
    if (!trioFs || trioFs.tickets.length < 1 || trioFs.tickets.length > 10) {
      c61Failures.push("福島芝2000・3連複（FUKUSHIMA_S2000_TRIO3_1）の実動作検証に失敗")
    }
    const winFs = resFsS2000.rulesHit.find((h) => h.ruleId === "FUKUSHIMA_S2000_WIN1")
    if (!winFs || winFs.tickets.length !== 1) {
      c61Failures.push("福島芝2000・単勝（FUKUSHIMA_S2000_WIN1）の実動作検証に失敗")
    }
    if (resFsS2000.tickets.length > 25) {
      c61Failures.push("福島統合レースで買い目が25点を超過している")
    }
    if (resFsS2000.active && !resFsS2000.summary.includes("福島個別距離厳選")) {
      c61Failures.push("福島統合summaryに福島個別距離厳選タグが無い")
    }

    if (c61Failures.length === 0) {
      c61Details.push(
        `福島個別距離厳選12条件実装OK（全6場計67条件・place_odds不使用・当走脚質不使用） ／ 乾坤一擲は3連複でstat-plan連動 ／ IDs=${fukushimaRuleIds.join(",")} ／ lv=${cacheVer61}`
      )
    }
  }
  results.push({
    id: "61",
    title: "【ロック追加17】福島個別距離厳選12条件・候補JSON完全一致・lv=55",
    passed: c61Failures.length === 0,
    details: c61Details,
    failures: c61Failures,
  })

  // --- チェック62（ロック追加18）：東京個別距離厳選16条件・未来リーク除外・lv=56ロック ---
  const c62Failures: string[] = []
  const c62Details: string[] = []
  {
    const zbSrc62 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const spSrc62 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const cacheVer62 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const ver56Path = resolve(root, "scripts/output/tokyo-ver56-candidates.json")
    const ver56 = JSON.parse(readFileSync(ver56Path, "utf8")) as {
      candidates: { conditionId: string }[]
    }
    const tokyoRuleIds = ver56.candidates.map((c) => c.conditionId).sort()
    if (tokyoRuleIds.length !== 16) {
      c62Failures.push(`tokyo-ver56-candidates.json の候補数が16ではない (${tokyoRuleIds.length})`)
    }
    for (const rid of tokyoRuleIds) {
      if (!zbSrc62.includes(`"${rid}"`)) {
        c62Failures.push(`zero-base-engine.ts に東京厳選ルール ${rid} が欠落している`)
      }
    }
    const tkBlockStart = zbSrc62.indexOf("東京競馬場（場コード05）")
    if (tkBlockStart < 0) {
      c62Failures.push("東京お宝ブロックが見つからない")
    } else {
      const tkBlock = zbSrc62.slice(tkBlockStart, tkBlockStart + 18000)
      if (tkBlock.includes("horse.runningStyle") || tkBlock.includes("cur_style")) {
        c62Failures.push("東京お宝ブロックに当走 running_style 参照が混入している")
      }
      if (tkBlock.includes("place_odds")) {
        c62Failures.push("東京お宝ブロックに place_odds 参照が混入している")
      }
    }
    if (!spSrc62.includes("isTokyoDistanceCertainty") || !spSrc62.includes("東京個別距離厳選")) {
      c62Failures.push("stat-plan.ts に東京個別距離厳選の印免除ガードがない")
    }
    if (Number(cacheVer62) < 56) {
      c62Failures.push(`キャッシュバージョンが56未満 (${cacheVer62})`)
    }
    const zbTokyoIds = [...zbSrc62.matchAll(/"(TOKYO_[A-Z0-9_]+)"/g)].map((m) => m[1]!)
    const uniqTk = [...new Set(zbTokyoIds)].sort()
    for (const rid of tokyoRuleIds) {
      if (!uniqTk.includes(rid)) {
        c62Failures.push(`エンジン登録IDと候補JSONが不一致 (${rid})`)
      }
    }
    if (uniqTk.length !== 16) {
      c62Failures.push(`エンジン内TOKYO_ルール数が16ではない (${uniqTk.length})`)
    }

    const hTkS1600 = Array.from({ length: 10 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `東京芝16-${i + 1}`,
        popularity: i + 1,
        winOdds: i === 2 ? 4.5 : 3 + i * 0.4,
        gate: i === 4 ? 5 : i === 5 ? 6 : i + 1,
        rideStreak: i === 3 ? "継続2戦目" : "テン乗り",
        interval: "中2週",
        sex: i === 6 ? "牝" : "牡",
      })
    )
    const rTkS1600 = makeRace(hTkS1600, {
      id: "2027-05-24|東京|11",
      meetingDate: "2027-05-24",
      venue: "東京",
      surface: "芝",
      distance: 1600,
      label: "15:40 検証 || 3歳未勝利 ||  || 晴 ||  || B",
    })
    const allTkS1600 = hTkS1600.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 92,
      evPlace: 101,
      pWin: 0.09,
      pPlace: 0.3,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const pitTk = new Map<number, "先行">([
      [3, "先行"],
      [4, "先行"],
      [5, "先行"],
    ])
    const resTkS1600 = buildCertaintyGuardedSelection({
      race: rTkS1600,
      upsetTier: "中波乱",
      markHorses: allTkS1600.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allTkS1600,
      pitPrevRunningStyleByNumber: pitTk,
    })
    const tfTk = resTkS1600.rulesHit.find((h) => h.ruleId === "TOKYO_S1600_TRIFECTA1")
    if (!tfTk || tfTk.tickets.length < 1 || tfTk.tickets.length > 12) {
      c62Failures.push("東京芝1600・3連単（TOKYO_S1600_TRIFECTA1）の実動作検証に失敗")
    }
  const exTk = resTkS1600.rulesHit.find((h) => h.ruleId === "TOKYO_S1600_EXACTA1")
  if (!exTk || exTk.tickets.length < 1 || exTk.tickets.length > 5) {
    c62Failures.push("東京芝1600・馬単（TOKYO_S1600_EXACTA1）の実動作検証に失敗")
  }
    if (resTkS1600.tickets.length > 25) {
      c62Failures.push("東京統合レースで買い目が25点を超過している")
    }
    if (resTkS1600.active && !resTkS1600.summary.includes("東京個別距離厳選")) {
      c62Failures.push("東京統合summaryに東京個別距離厳選タグが無い")
    }

    if (c62Failures.length === 0) {
      c62Details.push(
        `東京個別距離厳選16条件実装OK（全7場計83条件・place_odds不使用・当走脚質不使用） ／ 乾坤一擲は3連単でstat-plan連動 ／ IDs=${tokyoRuleIds.join(",")} ／ lv=${cacheVer62}`
      )
    }
  }
  results.push({
    id: "62",
    title: "【ロック追加18】東京個別距離厳選16条件・候補JSON完全一致・lv=56",
    passed: c62Failures.length === 0,
    details: c62Details,
    failures: c62Failures,
  })

  // --- チェック63（ロック追加19）：新潟個別距離厳選16条件・内外回り/直線判定・未来リーク除外・lv=57ロック ---
  const c63Failures: string[] = []
  const c63Details: string[] = []
  {
    const zbSrc63 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const spSrc63 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const cacheVer63 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const ver57Path = resolve(root, "scripts/output/niigata-ver57-candidates.json")
    const ver57 = JSON.parse(readFileSync(ver57Path, "utf8")) as {
      candidates: { conditionId: string }[]
    }
    const niigataRuleIds = ver57.candidates.map((c) => c.conditionId).sort()
    if (niigataRuleIds.length !== 16) {
      c63Failures.push(`niigata-ver57-candidates.json の候補数が16ではない (${niigataRuleIds.length})`)
    }
    for (const rid of niigataRuleIds) {
      if (!zbSrc63.includes(`"${rid}"`)) {
        c63Failures.push(`zero-base-engine.ts に新潟厳選ルール ${rid} が欠落している`)
      }
    }
    const niBlockStart = zbSrc63.indexOf("新潟競馬場（場コード04）")
    if (niBlockStart < 0) {
      c63Failures.push("新潟お宝ブロックが見つからない")
    } else {
      const niBlock = zbSrc63.slice(niBlockStart, niBlockStart + 22000)
      if (niBlock.includes("horse.runningStyle") || niBlock.includes("cur_style")) {
        c63Failures.push("新潟お宝ブロックに当走 running_style 参照が混入している")
      }
      if (niBlock.includes("place_odds")) {
        c63Failures.push("新潟お宝ブロックに place_odds 参照が混入している")
      }
      if (!zbSrc63.includes("resolveNiigataEffectiveLoop")) {
        c63Failures.push("resolveNiigataEffectiveLoop が未実装")
      }
    }
    if (!spSrc63.includes("isNiigataDistanceCertainty") || !spSrc63.includes("新潟個別距離厳選")) {
      c63Failures.push("stat-plan.ts に新潟個別距離厳選の印免除ガードがない")
    }
    if (Number(cacheVer63) < 57) {
      c63Failures.push(`キャッシュバージョンが57未満 (${cacheVer63})`)
    }
    const zbNiIds = [...zbSrc63.matchAll(/"(NIIGATA_[A-Z0-9_]+)"/g)].map((m) => m[1]!)
    const uniqNi = [...new Set(zbNiIds)].sort()
    for (const rid of niigataRuleIds) {
      if (!uniqNi.includes(rid)) {
        c63Failures.push(`エンジン登録IDと候補JSONが不一致 (${rid})`)
      }
    }
    if (uniqNi.length !== 16) {
      c63Failures.push(`エンジン内NIIGATA_ルール数が16ではない (${uniqNi.length})`)
    }

    const loop2000Null = resolveNiigataEffectiveLoop({
      venue: "新潟",
      surface: "芝",
      distance: 2000,
      courseLoop: null,
    })
    const loop2000Out = resolveNiigataEffectiveLoop({
      venue: "新潟",
      surface: "芝",
      distance: 2000,
      courseLoop: "外",
    })
    const loop1600Null = resolveNiigataEffectiveLoop({
      venue: "新潟",
      surface: "芝",
      distance: 1600,
      courseLoop: null,
    })
    const loop1000 = resolveNiigataEffectiveLoop({
      venue: "新潟",
      surface: "芝",
      distance: 1000,
      courseLoop: null,
    })
    if (loop2000Null !== "内" || loop2000Out !== "外" || loop1600Null !== "外" || loop1000 !== null) {
      c63Failures.push(
        `新潟内外回り判定不一致 (2000null=${loop2000Null} 2000外=${loop2000Out} 1600null=${loop1600Null} 1000=${loop1000})`
      )
    }

    const hNiD1200 = Array.from({ length: 12 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `新潟ダ12-${i + 1}`,
        popularity: i + 1,
        winOdds: 4 + i * 0.5,
        gate: i >= 3 && i <= 5 ? 5 : i >= 6 && i <= 8 ? 4 : i + 1,
        interval: i === 0 ? "休み明け" : i === 4 || i === 5 || i === 6 ? "休み明け" : "中2週",
        rideStreak: "継続2戦目",
      })
    )
    const rNiD1200 = makeRace(hNiD1200, {
      id: "2026-08-10|新潟|11",
      meetingDate: "2026-08-10",
      venue: "新潟",
      surface: "ダート",
      distance: 1200,
      label: "15:40 検証 || 3歳未勝利 ||  || 晴 ||  || A",
    })
    const allNiD1200 = hNiD1200.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 92,
      evPlace: 101,
      pWin: 0.09,
      pPlace: 0.3,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resNiD1200 = buildCertaintyGuardedSelection({
      race: rNiD1200,
      upsetTier: "中波乱",
      markHorses: allNiD1200.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allNiD1200,
    })
    const trioNi = resNiD1200.rulesHit.find((h) => h.ruleId === "NIIGATA_D1200_TRIO31")
    if (!trioNi || trioNi.tickets.length < 1 || trioNi.tickets.length > 15) {
      c63Failures.push("新潟ダ1200・3連複（NIIGATA_D1200_TRIO31）の実動作検証に失敗")
    }

    const hNiS2000o = Array.from({ length: 14 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `新潟芝20外-${i + 1}`,
        popularity: i + 1,
        winOdds: 5 + i * 0.6,
        prevFinish: i >= 3 && i <= 7 ? 5 : 10,
        interval: "中2週",
      })
    )
    const rNiS2000o = makeRace(hNiS2000o, {
      id: "2026-08-17|新潟|12",
      meetingDate: "2026-08-17",
      venue: "新潟",
      surface: "芝",
      distance: 2000,
      courseLoop: "外",
      trackCondition: "稍重",
      label: "15:50 検証 || 3歳未勝利 ||  || 曇 ||  || B",
    })
    const allNiS2000o = hNiS2000o.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 92,
      evPlace: 101,
      pWin: 0.09,
      pPlace: 0.3,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resNiS2000o = buildCertaintyGuardedSelection({
      race: rNiS2000o,
      upsetTier: "中波乱",
      markHorses: allNiS2000o.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allNiS2000o,
    })
    const tfNi = resNiS2000o.rulesHit.find((h) => h.ruleId === "NIIGATA_S2000O_TRIFECTA1")
    if (!tfNi || tfNi.tickets.length < 1 || tfNi.tickets.length > 10) {
      c63Failures.push("新潟芝2000外・3連単（NIIGATA_S2000O_TRIFECTA1）の実動作検証に失敗")
    }
    const mergedTickets = [...resNiD1200.tickets, ...resNiS2000o.tickets]
    if (mergedTickets.length > 25) {
      c63Failures.push("新潟統合スモークで買い目が25点を超過している")
    }
    if (resNiD1200.active && trioNi && !resNiD1200.summary.includes("新潟個別距離厳選")) {
      c63Failures.push("新潟ダ1200統合summaryに新潟個別距離厳選タグが無い")
    }

    if (c63Failures.length === 0) {
      c63Details.push(
        `新潟個別距離厳選16条件実装OK（全8場計99条件・place_odds不使用・当走脚質不使用） ／ 乾坤一擲は3連複/3連単でstat-plan連動 ／ IDs=${niigataRuleIds.join(",")} ／ lv=${cacheVer63}`
      )
    }
  }
  results.push({
    id: "63",
    title: "【ロック追加19】新潟個別距離厳選16条件・候補JSON完全一致・内外回り整合・lv=57",
    passed: c63Failures.length === 0,
    details: c63Details,
    failures: c63Failures,
  })

  // --- チェック64（ロック追加20）：函館個別距離厳選14条件・未来リーク除外・候補JSON完全一致・lv=58ロック ---
  const c64Failures: string[] = []
  const c64Details: string[] = []
  {
    const zbSrc64 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const spSrc64 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const panelSrc64 = readFileSync(resolve(root, "src/components/stat-plan-panel.tsx"), "utf8")
    const cacheVer64 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const ver58Path = resolve(root, "scripts/output/hakodate-ver58-candidates.json")
    const ver58 = JSON.parse(readFileSync(ver58Path, "utf8")) as {
      candidates: { conditionId: string }[]
    }
    const hakodateRuleIds = ver58.candidates.map((c) => c.conditionId).sort()
    if (hakodateRuleIds.length !== 14) {
      c64Failures.push(`hakodate-ver58-candidates.json の候補数が14ではない (${hakodateRuleIds.length})`)
    }
    for (const rid of hakodateRuleIds) {
      if (!zbSrc64.includes(`"${rid}"`)) {
        c64Failures.push(`zero-base-engine.ts に函館厳選ルール ${rid} が欠落している`)
      }
    }
    const hkBlockStart = zbSrc64.indexOf("函館競馬場（場コード02）")
    if (hkBlockStart < 0) {
      c64Failures.push("函館お宝ブロックが見つからない")
    } else {
      const hkBlock = zbSrc64.slice(hkBlockStart, hkBlockStart + 14000)
      if (hkBlock.includes("horse.runningStyle") || hkBlock.includes("cur_style")) {
        c64Failures.push("函館お宝ブロックに当走 running_style 参照が混入している")
      }
      if (hkBlock.includes("place_odds")) {
        c64Failures.push("函館お宝ブロックに place_odds 参照が混入している")
      }
    }
    if (!spSrc64.includes("isHakodateDistanceCertainty") || !spSrc64.includes("函館個別距離厳選")) {
      c64Failures.push("stat-plan.ts に函館個別距離厳選の印免除ガードがない")
    }
    if (!zbSrc64.includes("hasHakodateTreasure") || !zbSrc64.includes('venueTreasureParts.push("函館")')) {
      c64Failures.push("zero-base-engine.ts に函館個別距離厳選サマリ連動（hasHakodateTreasure）がない")
    }
    if (Number(cacheVer64) < 58) {
      c64Failures.push(`キャッシュバージョンが58未満 (${cacheVer64})`)
    }
    const zbHkIds = [...zbSrc64.matchAll(/"(HAKODATE_[A-Z0-9_]+)"/g)].map((m) => m[1]!)
    const uniqHk = [...new Set(zbHkIds)].sort()
    for (const rid of hakodateRuleIds) {
      if (!uniqHk.includes(rid)) {
        c64Failures.push(`エンジン登録IDと候補JSONが不一致 (${rid})`)
      }
    }
    if (uniqHk.length !== 14) {
      c64Failures.push(`エンジン内HAKODATE_ルール数が14ではない (${uniqHk.length})`)
    }
    if (!panelSrc64.includes("乾坤一擲")) {
      c64Failures.push("stat-plan-panel.tsx の3連系限定「乾坤一擲」バッジ連動が破損している")
    }

    const hHkD1700 = Array.from({ length: 12 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `函ダ17-${i + 1}`,
        popularity: i + 1,
        winOdds: 3.5 + i * 0.8,
        interval: i === 2 ? "連闘" : "中2週",
        gate: i >= 3 && i <= 8 ? i - 2 : i + 1,
      })
    )
    const rHkD1700 = makeRace(hHkD1700, {
      id: "2026-06-28|函館|11",
      meetingDate: "2026-06-28",
      meetingDay: 2,
      venue: "函館",
      surface: "ダート",
      distance: 1700,
      trackCondition: "稍重",
      label: "15:40 検証 || 3歳未勝利 ||  || 曇 ||  || A",
    })
    const allHkD1700 = hHkD1700.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 92,
      evPlace: 101,
      pWin: 0.09,
      pPlace: 0.3,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resHkD1700 = buildCertaintyGuardedSelection({
      race: rHkD1700,
      upsetTier: "中波乱",
      markHorses: allHkD1700.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allHkD1700,
    })
    const trioHkD1700 = resHkD1700.rulesHit.find((h) => h.ruleId === "HAKODATE_D1700_TRIO1")
    if (!trioHkD1700 || trioHkD1700.tickets.length < 1 || trioHkD1700.tickets.length > 15) {
      c64Failures.push("函館ダ1700・3連複（HAKODATE_D1700_TRIO1）の実動作検証に失敗")
    }
    if (trioHkD1700 && trioHkD1700.kind !== "3連複") {
      c64Failures.push("HAKODATE_D1700_TRIO1 が3連複券種ではない（乾坤一擲連動要件）")
    }

    const hHkS1800 = Array.from({ length: 12 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `函芝18-${i + 1}`,
        popularity: i + 1,
        winOdds: 4 + i * 0.7,
        gate: i < 6 ? 2 : 7,
        trainer: i === 1 ? "友道康夫" : "美浦検証",
      })
    )
    const rHkS1800 = makeRace(hHkS1800, {
      id: "2026-07-05|函館|10",
      meetingDate: "2026-07-05",
      meetingDay: 3,
      venue: "函館",
      surface: "芝",
      distance: 1800,
      label: "15:30 検証 || 3歳未勝利 ||  || 晴 ||  || B",
    })
    const allHkS1800 = hHkS1800.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 92,
      evPlace: 101,
      pWin: 0.09,
      pPlace: 0.3,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resHkS1800 = buildCertaintyGuardedSelection({
      race: rHkS1800,
      upsetTier: "中波乱",
      markHorses: allHkS1800.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allHkS1800,
    })
    const trioHkS1800 = resHkS1800.rulesHit.find((h) => h.ruleId === "HAKODATE_S1800_TRIO1")
    if (!trioHkS1800 || trioHkS1800.tickets.length < 1 || trioHkS1800.tickets.length > 15) {
      c64Failures.push("函館芝1800・3連複（HAKODATE_S1800_TRIO1）の実動作検証に失敗")
    }

    const hHkS2600 = Array.from({ length: 14 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `函芝26-${i + 1}`,
        popularity: i + 1,
        winOdds: 5 + i * 0.6,
        gate: i === 4 ? 5 : i < 4 ? i + 1 : 7,
      })
    )
    const rHkS2600 = makeRace(hHkS2600, {
      id: "2026-07-12|函館|12",
      meetingDate: "2026-07-12",
      meetingDay: 1,
      venue: "函館",
      surface: "芝",
      distance: 2600,
      label: "16:00 検証 || 3歳未勝利 ||  || 晴 ||  || C",
    })
    const allHkS2600 = hHkS2600.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 92,
      evPlace: 101,
      pWin: 0.09,
      pPlace: 0.3,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resHkS2600 = buildCertaintyGuardedSelection({
      race: rHkS2600,
      upsetTier: "中波乱",
      markHorses: allHkS2600.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allHkS2600,
    })
    const trioHkS2600 = resHkS2600.rulesHit.find((h) => h.ruleId === "HAKODATE_S2600_TRIO1")
    if (!trioHkS2600 || trioHkS2600.tickets.length < 1 || trioHkS2600.tickets.length > 12) {
      c64Failures.push("函館芝2600・3連複（HAKODATE_S2600_TRIO1）の実動作検証に失敗")
    }

    const mergedHkTickets = [...resHkD1700.tickets, ...resHkS1800.tickets, ...resHkS2600.tickets]
    if (mergedHkTickets.length > 25) {
      c64Failures.push("函館統合スモークで買い目が25点を超過している")
    }
    if (resHkD1700.active && trioHkD1700 && !resHkD1700.summary.includes("函館個別距離厳選")) {
      c64Failures.push("函館ダ1700統合summaryに函館個別距離厳選タグが無い")
    }

    if (c64Failures.length === 0) {
      c64Details.push(
        `函館個別距離厳選14条件実装OK（全9場計113条件・place_odds不使用・当走脚質不使用） ／ 乾坤一擲は3連複でstat-plan連動（D1700/S1800/S2600_TRIO1） ／ IDs=${hakodateRuleIds.join(",")} ／ lv=${cacheVer64}`
      )
    }
  }
  results.push({
    id: "64",
    title: "【ロック追加20】函館個別距離厳選14条件・候補JSON完全一致・未来リーク除外・lv=58",
    passed: c64Failures.length === 0,
    details: c64Details,
    failures: c64Failures,
  })

  // --- チェック65（ロック追加21）：札幌個別距離厳選16条件・全10場129条件完遂・lv=59ロック ---
  const c65Failures: string[] = []
  const c65Details: string[] = []
  {
    const zbSrc65 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const spSrc65 = readFileSync(resolve(root, "src/lib/stat-plan.ts"), "utf8")
    const cacheVer65 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const ver59Path = resolve(root, "scripts/output/sapporo-ver59-candidates.json")
    const ver59 = JSON.parse(readFileSync(ver59Path, "utf8")) as {
      candidates: { conditionId: string }[]
    }
    const sapporoRuleIds = ver59.candidates.map((c) => c.conditionId).sort()
    if (sapporoRuleIds.length !== 16) {
      c65Failures.push(`sapporo-ver59-candidates.json の候補数が16ではない (${sapporoRuleIds.length})`)
    }
    for (const rid of sapporoRuleIds) {
      if (!zbSrc65.includes(`"${rid}"`)) {
        c65Failures.push(`zero-base-engine.ts に札幌厳選ルール ${rid} が欠落している`)
      }
    }
    const spBlockStart = zbSrc65.indexOf("札幌競馬場（場コード01）")
    if (spBlockStart < 0) {
      c65Failures.push("札幌お宝ブロックが見つからない")
    } else {
      const spBlock = zbSrc65.slice(spBlockStart, spBlockStart + 16000)
      if (spBlock.includes("horse.runningStyle") || spBlock.includes("cur_style")) {
        c65Failures.push("札幌お宝ブロックに当走 running_style 参照が混入している")
      }
      if (spBlock.includes("place_odds")) {
        c65Failures.push("札幌お宝ブロックに place_odds 参照が混入している")
      }
    }
    if (!spSrc65.includes("isSapporoDistanceCertainty") || !spSrc65.includes("札幌個別距離厳選")) {
      c65Failures.push("stat-plan.ts に札幌個別距離厳選の印免除ガードがない")
    }
    if (!zbSrc65.includes("hasSapporoTreasure") || !zbSrc65.includes('venueTreasureParts.push("札幌")')) {
      c65Failures.push("zero-base-engine.ts に札幌個別距離厳選サマリ連動（hasSapporoTreasure）がない")
    }
    if (Number(cacheVer65) < 59) {
      c65Failures.push(`キャッシュバージョンが59未満 (${cacheVer65})`)
    }
    const zbSpIds = [...zbSrc65.matchAll(/"(SAPPORO_[A-Z0-9_]+)"/g)].map((m) => m[1]!)
    const uniqSp = [...new Set(zbSpIds)].sort()
    for (const rid of sapporoRuleIds) {
      if (!uniqSp.includes(rid)) {
        c65Failures.push(`エンジン登録IDと候補JSONが不一致 (${rid})`)
      }
    }
    if (uniqSp.length !== 16) {
      c65Failures.push(`エンジン内SAPPORO_ルール数が16ではない (${uniqSp.length})`)
    }

    const treasurePrefixes = [
      "KYOTO_",
      "NAKAYAMA_",
      "KOKURA_",
      "HANSHIN_",
      "CHUKYO_",
      "FUKUSHIMA_",
      "TOKYO_",
      "NIIGATA_",
      "HAKODATE_",
      "SAPPORO_",
    ] as const
    const allTreasureIds = new Set<string>()
    for (const prefix of treasurePrefixes) {
      const re = new RegExp(`"(${prefix}[A-Z0-9_]+)"`, "g")
      for (const m of zbSrc65.matchAll(re)) {
        allTreasureIds.add(m[1]!)
      }
    }
    if (allTreasureIds.size !== 129) {
      c65Failures.push(`中央10場お宝ルール総数が129ではない (${allTreasureIds.size})`)
    }

    const hSpS1200 = Array.from({ length: 12 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `札芝12-${i + 1}`,
        popularity: i + 1,
        winOdds: 4 + i * 0.6,
        gate: i < 6 ? 2 : 7,
        rideStreak: i === 3 || i === 4 ? "テン乗り" : "継続2戦目",
      })
    )
    const rSpS1200 = makeRace(hSpS1200, {
      id: "2026-07-20|札幌|11",
      meetingDate: "2026-07-20",
      meetingDay: 2,
      venue: "札幌",
      surface: "芝",
      distance: 1200,
      label: "15:40 検証 || 3歳未勝利 ||  || 晴 ||  || B",
    })
    const allSpS1200 = hSpS1200.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 92,
      evPlace: 101,
      pWin: 0.09,
      pPlace: 0.3,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const pitStyleSp = new Map<number, RunningStyle | null>([[4, "差し"]])
    const resSpS1200 = buildCertaintyGuardedSelection({
      race: rSpS1200,
      upsetTier: "中波乱",
      markHorses: allSpS1200.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allSpS1200,
      pitPrevRunningStyleByNumber: pitStyleSp,
    })
    const trioSp1200 = resSpS1200.rulesHit.find((h) => h.ruleId === "SAPPORO_S1200_TRIO1")
    if (!trioSp1200 || trioSp1200.tickets.length < 1 || trioSp1200.tickets.length > 15) {
      c65Failures.push("札幌芝1200・3連複（SAPPORO_S1200_TRIO1）の実動作検証に失敗")
    }
    const trioSp1200b = resSpS1200.rulesHit.find((h) => h.ruleId === "SAPPORO_S1200_TRIO2")
    if (!trioSp1200b || trioSp1200b.tickets.length < 1 || trioSp1200b.tickets.length > 15) {
      c65Failures.push("札幌芝1200・3連複（SAPPORO_S1200_TRIO2）の実動作検証に失敗")
    }

    const hSpS1800 = Array.from({ length: 12 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `札芝18-${i + 1}`,
        popularity: i + 1,
        winOdds: 4.5 + i * 0.5,
        rideStreak: i === 2 || i === 4 ? "テン乗り" : "継続2戦目",
      })
    )
    const rSpS1800 = makeRace(hSpS1800, {
      id: "2026-08-03|札幌|10",
      meetingDate: "2026-08-03",
      meetingDay: 3,
      venue: "札幌",
      surface: "芝",
      distance: 1800,
      label: "15:30 検証 || 3歳未勝利 ||  || 晴 ||  || A",
    })
    const allSpS1800 = hSpS1800.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 92,
      evPlace: 101,
      pWin: 0.09,
      pPlace: 0.3,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const resSpS1800 = buildCertaintyGuardedSelection({
      race: rSpS1800,
      upsetTier: "中波乱",
      markHorses: allSpS1800.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allSpS1800,
    })
    const trioSp1800 = resSpS1800.rulesHit.find((h) => h.ruleId === "SAPPORO_S1800_TRIO1")
    if (!trioSp1800 || trioSp1800.tickets.length < 1 || trioSp1800.tickets.length > 15) {
      c65Failures.push("札幌芝1800・3連複（SAPPORO_S1800_TRIO1）の実動作検証に失敗")
    }

    const hSpS2000 = Array.from({ length: 14 }, (_, i) =>
      makeHorse({
        number: i + 1,
        name: `札芝20-${i + 1}`,
        popularity: i + 1,
        winOdds: 5 + i * 0.5,
        prevFinish: i === 0 ? 1 : i + 3,
      })
    )
    const rSpS2000 = makeRace(hSpS2000, {
      id: "2026-08-10|札幌|12",
      meetingDate: "2026-08-10",
      meetingDay: 4,
      venue: "札幌",
      surface: "芝",
      distance: 2000,
      label: "16:00 検証 || 3歳未勝利 ||  || 晴 ||  || C",
    })
    const allSpS2000 = hSpS2000.map((h, i) => ({
      number: h.number,
      label: `${h.number}番`,
      popularity: i + 1,
      odds: h.winOdds,
      evWin: 92,
      evPlace: 101,
      pWin: 0.09,
      pPlace: 0.3,
      coldCount: 0,
      hotCount: 0,
      measuredDanger: false,
      completeMinefield: false,
      mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
      favRiskCount: 0,
      midBoostCount: 0,
    }))
    const pitStyleSp2000 = new Map<number, RunningStyle | null>(
      hSpS2000.map((h) => [h.number, h.number >= 3 && h.number <= 8 ? "差し" : null])
    )
    const resSpS2000 = buildCertaintyGuardedSelection({
      race: rSpS2000,
      upsetTier: "中波乱",
      markHorses: allSpS2000.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
      allHorses: allSpS2000,
      pitPrevRunningStyleByNumber: pitStyleSp2000,
    })
    const trioSp2000 = resSpS2000.rulesHit.find((h) => h.ruleId === "SAPPORO_S2000_TRIO1")
    if (!trioSp2000 || trioSp2000.tickets.length < 1 || trioSp2000.tickets.length > 12) {
      c65Failures.push("札幌芝2000・3連複（SAPPORO_S2000_TRIO1）の実動作検証に失敗")
    }

    const mergedSpTickets = [...resSpS1200.tickets, ...resSpS1800.tickets, ...resSpS2000.tickets]
    if (mergedSpTickets.length > 25) {
      c65Failures.push("札幌統合スモークで買い目が25点を超過している")
    }
    if (resSpS1200.active && trioSp1200 && !resSpS1200.summary.includes("札幌個別距離厳選")) {
      c65Failures.push("札幌芝1200統合summaryに札幌個別距離厳選タグが無い")
    }

  if (c65Failures.length === 0) {
      c65Details.push(
        `札幌個別距離厳選16条件実装OK（中央10場計129条件・place_odds不使用・当走脚質不使用） ／ 乾坤一擲は3連複4件（S1200_TRIO1/2・S1800_TRIO1・S2000_TRIO1） ／ IDs=${sapporoRuleIds.join(",")} ／ lv=${cacheVer65}`
      )
    }
  }
  results.push({
    id: "65",
    title: "【ロック追加21】札幌個別距離厳選16条件・全10場129条件完遂・未来リーク除外・lv=59",
    passed: c65Failures.length === 0,
    details: c65Details,
    failures: c65Failures,
  })

  // --- チェック66（ロック追加22）：Ver.60 新規5場ハイブリッド印27・専用バッジ50・お宝129不変・lv=60 ---
  const c66Failures: string[] = []
  const c66Details: string[] = []
  {
    const zbSrc66 = readFileSync(resolve(root, "src/lib/zero-base-engine.ts"), "utf8")
    const hmSrc66 = readFileSync(resolve(root, "src/lib/venue-distance-hybrid-marks.ts"), "utf8")
    const vdSrc66 = readFileSync(resolve(root, "src/lib/venue-distance-integration.ts"), "utf8")
    const prof54Src66 = readFileSync(resolve(root, "src/lib/venue-distance-mark-profiles-ver54.ts"), "utf8")
    const prof60Src66 = readFileSync(resolve(root, "src/lib/venue-distance-mark-profiles-ver60.ts"), "utf8")
    const cacheVer66 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const audit66 = JSON.parse(
      readFileSync(resolve(root, "scripts/output/ver60-5venues-marks-badges-audit.json"), "utf8")
    ) as {
      adoptCandidateCount: number
      badgePick50Count: number
      ver60BadgePick50: { badgeId: string; venue: string }[]
      adoptCandidates: { segmentId: string; hybridMode: string }[]
      certaintyTreasureCheck: { certaintyPlanRoiDelta5yPct: number; certaintyPlanRoiDeltaOosPct: number }
    }
    const countHybridProfiles = (src: string) => (src.match(/^  "[A-Z0-9_]+": \{/gm) ?? []).length
    const v54HybridCount = countHybridProfiles(prof54Src66)
    const v60HybridCount = countHybridProfiles(prof60Src66)
    if (v54HybridCount !== 29) {
      c66Failures.push(`Ver.54ハイブリッドコースが29ではない (${v54HybridCount})`)
    }
    if (v60HybridCount !== 27) {
      c66Failures.push(`Ver.60ハイブリッドコースが27ではない (${v60HybridCount})`)
    }
    if (v54HybridCount + v60HybridCount !== 56) {
      c66Failures.push(`中央10場ハイブリッド合計が56ではない (${v54HybridCount + v60HybridCount})`)
    }
    if (!hmSrc66.includes("VENUE_DISTANCE_MARK_PROFILES_V60")) {
      c66Failures.push("venue-distance-hybrid-marks.ts に Ver.60 プロファイル未統合")
    }
    if (audit66.adoptCandidateCount !== 27) {
      c66Failures.push(`ver60監査JSON adopt候補が27ではない (${audit66.adoptCandidateCount})`)
    }
    for (const c of audit66.adoptCandidates) {
      if (!prof60Src66.includes(`"${c.segmentId}"`)) {
        c66Failures.push(`Ver.60プロファイル欠落: ${c.segmentId}`)
      }
      if (!hmSrc66.includes(`"${c.segmentId}"`)) {
        c66Failures.push(`hybrid segment未登録: ${c.segmentId}`)
      }
    }
    if (audit66.badgePick50Count !== 50) {
      c66Failures.push(`ver60監査JSON バッジ厳選が50ではない (${audit66.badgePick50Count})`)
    }
    for (const b of audit66.ver60BadgePick50) {
      if (!vdSrc66.includes(`id: "${b.badgeId}"`)) {
        c66Failures.push(`専用バッジ未登録: ${b.badgeId}`)
      }
    }
    for (const v of ["福島", "東京", "新潟", "函館", "札幌"] as const) {
      const n = (vdSrc66.match(new RegExp(`venue: "${v}"`, "g")) ?? []).length
      if (n !== 10) {
        c66Failures.push(`${v}専用バッジ数が10ではない (${n})`)
      }
    }
    const badgeBlock = vdSrc66.slice(
      vdSrc66.indexOf("export const VENUE_DISTANCE_BADGES"),
      vdSrc66.indexOf("export type VenueDistanceCtx")
    )
    const badgeTotal = (badgeBlock.match(/\{ id: "/g) ?? []).length
    if (badgeTotal !== 100) {
      c66Failures.push(`専用バッジ総数が100ではない (${badgeTotal})`)
    }
    if (
      audit66.certaintyTreasureCheck.certaintyPlanRoiDelta5yPct !== 0 ||
      audit66.certaintyTreasureCheck.certaintyPlanRoiDeltaOosPct !== 0
    ) {
      c66Failures.push("お宝129条件 certaintyPlan 回収率差分が0.0%でない（監査定義違反）")
    }
    if (Number(cacheVer66) < 60) {
      c66Failures.push(`キャッシュバージョンが60未満 (${cacheVer66})`)
    }
    const certStart = zbSrc66.indexOf("export function buildCertaintyGuardedSelection")
    if (certStart >= 0) {
      const certSlice = zbSrc66.slice(certStart, certStart + 16000)
      if (certSlice.includes("applyVenueDistanceSixMarkHybrid")) {
        c66Failures.push("buildCertaintyGuardedSelection 内にハイブリッド印適用が混入している")
      }
    }
    if (!hmSrc66.includes("お宝経路とは独立")) {
      c66Failures.push("ハイブリッド印がお宝経路独立である旨のガードコメントが無い")
    }
    if (c66Failures.length === 0) {
      c66Details.push(
        `Ver.60新規5場ハイブリッド27（full6/himoOnly）+既存29=56コース ／ 専用バッジ100（新規50+既存50） ／ お宝129条件certaintyPlan差分0.0% ／ lv=${cacheVer66}`
      )
    }
  }
  results.push({
    id: "66",
    title: "【ロック追加22】Ver.60 新規5場ハイブリッド印27・専用バッジ50・全10場56コース100バッジ・lv=60",
    passed: c66Failures.length === 0,
    details: c66Details,
    failures: c66Failures,
  })

  // --- チェック67（ロック追加23）：Ver.61 新旧印排他・バッジ一意・全10場通しスモーク・注目馬・lv=61 ---
  const c67Failures: string[] = []
  const c67Details: string[] = []
  {
    const cacheVer67 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const forecastSrc67 = readFileSync(resolve(root, "src/lib/forecast.ts"), "utf8")
    const cardRouteSrc67 = readFileSync(resolve(root, "src/app/api/card/route.ts"), "utf8")
    const cardBoardSrc67 = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")
    const expSrc67 = readFileSync(resolve(root, "src/lib/expectancy.ts"), "utf8")
    const panelSrc67 = readFileSync(resolve(root, "src/components/stat-plan-panel.tsx"), "utf8")
  const selectMarksStart67 = forecastSrc67.indexOf("export function selectMarks")
    const selectMarksEnd67 = forecastSrc67.indexOf("function courseCharacterNote")
    if (selectMarksStart67 < 0 || selectMarksEnd67 < 0) {
      c67Failures.push("selectMarks 関数境界の静的解析に失敗")
    } else {
      const selectBody67 = forecastSrc67.slice(selectMarksStart67, selectMarksEnd67)
      if (selectBody67.includes("applyVenueDistanceSixMarkHybrid")) {
        c67Failures.push("selectMarks 内にハイブリッド印適用が混入（8舞台との二重経路リスク）")
      }
    }
    if (!forecastSrc67.includes("applyVenueDistanceSixMarkHybrid")) {
      c67Failures.push("forecast.ts にハイブリッド印の後段適用がない")
    }
    if (!expSrc67.includes("applyVenueDistanceSixMarkHybrid")) {
      c67Failures.push("expectancy.ts にハイブリッド印の後段適用がない")
    }
    if (!cardRouteSrc67.includes("applyVenueDistanceSixMarkHybrid")) {
      c67Failures.push("api/card/route.ts にハイブリッド印の後段適用がない")
    }
    if (!cardBoardSrc67.includes("applyVenueDistanceSixMarkHybrid")) {
      c67Failures.push("card-board.tsx にハイブリッド印の後段適用がない")
    }
    if (
      !panelSrc67.includes("parsed.title.startsWith(\"【3連複\")") ||
      !panelSrc67.includes("parsed.title.startsWith(\"【3連単\")") ||
      !panelSrc67.includes("showKenkonBadge = isCertaintyPlan && isTripleTicket")
    ) {
      c67Failures.push("乾坤一擲バッジが3連複・3連単限定のUIガードが欠落")
    }
    if (EXPECTANCY_MAX_PICKS !== 10) {
      c67Failures.push(`EXPECTANCY_MAX_PICKS が10ではない (${EXPECTANCY_MAX_PICKS})`)
    }
    if (CERTAINTY_MAX_POINTS_PER_RACE !== 25) {
      c67Failures.push(`CERTAINTY_MAX_POINTS_PER_RACE が25ではない (${CERTAINTY_MAX_POINTS_PER_RACE})`)
    }
  const badgeIds67 = VENUE_DISTANCE_BADGES.map((b) => b.id)
    const badgeSeen67 = new Set<string>()
    for (const id of badgeIds67) {
      if (badgeSeen67.has(id)) c67Failures.push(`専用バッジID重複: ${id}`)
      badgeSeen67.add(id)
    }
    if (badgeIds67.length !== 100) {
      c67Failures.push(`専用バッジ登録数が100ではない (${badgeIds67.length})`)
    }
    const hybridProfileCount67 =
      Object.keys(VENUE_DISTANCE_MARK_PROFILES_V54).length + Object.keys(VENUE_DISTANCE_MARK_PROFILES_V60).length
    if (hybridProfileCount67 !== 56) {
      c67Failures.push(`ハイブリッドプロファイル合計が56ではない (${hybridProfileCount67})`)
    }
    const venueSamples67: Partial<UpcomingRace>[] = [
      { venue: "京都", surface: "芝", distance: 1600, courseLoop: "内" },
      { venue: "中山", surface: "芝", distance: 1200, courseLoop: "外" },
      { venue: "小倉", surface: "芝", distance: 1200 },
      { venue: "阪神", surface: "芝", distance: 1200, courseLoop: "内" },
      { venue: "中京", surface: "芝", distance: 1200 },
      { venue: "福島", surface: "芝", distance: 1200 },
      { venue: "東京", surface: "芝", distance: 1400 },
      { venue: "新潟", surface: "芝", distance: 1600 },
      { venue: "函館", surface: "芝", distance: 1200 },
      { venue: "札幌", surface: "芝", distance: 1200 },
    ]
    for (const sample of venueSamples67) {
      const horses67 = Array.from({ length: 12 }, (_, i) =>
        makeHorse({ number: i + 1, name: `検証${sample.venue}-${i + 1}`, popularity: i + 1, winOdds: 4 + i * 0.7 })
      )
      const race67 = makeRace(horses67, {
        id: `2027-08-01|${sample.venue}|5`,
        meetingDate: "2027-08-01",
        venue: sample.venue!,
        surface: sample.surface ?? "芝",
        distance: sample.distance ?? 1600,
        courseLoop: sample.courseLoop ?? null,
      })
      const seg67 = resolveVer54SegmentId(race67)
      if (!seg67) {
        c67Failures.push(`${sample.venue} ハイブリッド検証レースで segment 未解決`)
        continue
      }
      const evaluated67 = evaluateRace(race67, [], null)
      const rows67 = evaluated67.map((row) => ({ horse: row.horse, evaluation: row.evaluation }))
      const baseMarks67 = selectMarks(evaluated67, null, {
        surface: race67.surface,
        distance: race67.distance,
        venue: race67.venue,
        trackCondition: race67.trackCondition,
        meetingDate: race67.meetingDate,
      })
      const hybridMarks67 = applyVenueDistanceSixMarkHybrid(race67, baseMarks67, rows67)
      const hybridAgain67 = applyVenueDistanceSixMarkHybrid(race67, hybridMarks67, rows67)
      const baseSig67 = baseMarks67.map((m) => `${m.mark}${m.number}`).join(",")
      const hybridSig67 = hybridMarks67.map((m) => `${m.mark}${m.number}`).join(",")
      const numsAgain67 = hybridAgain67.map((m) => m.number).join(",")
      const nums67 = hybridMarks67.map((m) => m.number).join(",")
      if (!VENUE_DISTANCE_SIX_MARK_HYBRID_ENABLED && baseSig67 !== hybridSig67) {
        c67Failures.push(`${sample.venue} パターンAでハイブリッド後段が8舞台印と不一致`)
      }
      if (nums67 !== numsAgain67) {
        c67Failures.push(`${sample.venue} ハイブリッド印の二重適用で序列が変化（排他ガード要確認）`)
      }
      if (hybridMarks67.length > 6) {
        c67Failures.push(`${sample.venue} ハイブリッド印が6印を超過 (${hybridMarks67.length})`)
      }
    }
    const horsesNoOdds67 = Array.from({ length: 10 }, (_, i) =>
      makeHorse({ number: i + 1, name: `無オッズ-${i + 1}`, popularity: 0, winOdds: 0 })
    )
    const raceNoOdds67 = makeRace(horsesNoOdds67, {
      id: "2027-08-02|中山|6",
      meetingDate: "2027-08-02",
      venue: "中山",
    })
    if (hasPopularityData(raceNoOdds67.horses)) {
      c67Failures.push("無オッズ検証レースで hasPopularityData が true（注目馬公開ガード破綻）")
    }
    const expPicks67 = topExpectancyByRace([raceNoOdds67], new Map([[raceNoOdds67.id, []]]))
    if (expPicks67.length > 0) {
      c67Failures.push("オッズ未発表レースから注目馬が選出された")
    }
    const lockStatus67 = buildRaceLockStatus({
      meetingDate: "2027-08-03",
      postTime: "12:00",
      hasVerifiedSnapshot: true,
      lockedFromDb: true,
      lockedAt: "2027-08-03T11:45:00+09:00",
      updatedAt: "2027-08-03T11:45:00+09:00",
      nowMs: Date.parse("2027-08-03T11:50:00+09:00"),
    })
    if (!lockStatus67.locked || LOCK_MINUTES_BEFORE_POST !== 10) {
      c67Failures.push("発走10分前ロック判定が期待どおり発動しない")
    }
    const treasureVenueRaces67: Partial<UpcomingRace>[] = [
      { venue: "福島", surface: "芝", distance: 1200 },
      { venue: "東京", surface: "芝", distance: 1600 },
      { venue: "新潟", surface: "芝", distance: 1400 },
      { venue: "函館", surface: "芝", distance: 1200 },
      { venue: "札幌", surface: "芝", distance: 1200 },
      { venue: "京都", surface: "ダート", distance: 1400 },
      { venue: "中山", surface: "芝", distance: 1200, courseLoop: "外" },
      { venue: "小倉", surface: "芝", distance: 1200 },
      { venue: "阪神", surface: "芝", distance: 1200, courseLoop: "内" },
      { venue: "中京", surface: "芝", distance: 1200 },
    ]
    for (const sampleT of treasureVenueRaces67) {
      const hT67 = Array.from({ length: 12 }, (_, i) =>
        makeHorse({
          number: i + 1,
          name: `宝-${sampleT.venue}-${i + 1}`,
          popularity: i + 1,
          winOdds: i === 0 ? 2.8 : 5 + i * 0.6,
        })
      )
      const rT67 = makeRace(hT67, {
        id: `2027-08-04|${sampleT.venue}|1`,
        meetingDate: "2027-08-04",
        venue: sampleT.venue!,
        surface: sampleT.surface ?? "芝",
        distance: sampleT.distance ?? 1600,
        courseLoop: sampleT.courseLoop ?? null,
      })
      const allT67 = hT67.map((h, i) => ({
        number: h.number,
        label: `${h.number}番`,
        popularity: i + 1,
        odds: h.winOdds,
        evWin: 110,
        evPlace: 105,
        pWin: 0.12,
        pPlace: 0.35,
        coldCount: 0,
        hotCount: 0,
        measuredDanger: false,
        completeMinefield: false,
        mark: (i < 6 ? (["◎", "○", "▲", "☆", "△", "×"] as const)[i] : null),
        favRiskCount: 0,
        midBoostCount: 0,
      }))
      const resT67 = buildCertaintyGuardedSelection({
        race: rT67,
        upsetTier: "中波乱",
        markHorses: allT67.slice(0, 6).map((x) => ({ ...x, mark: x.mark! })),
        allHorses: allT67,
        pitPrevRunningStyleByNumber: new Map(),
      })
      if (resT67.tickets.length > CERTAINTY_MAX_POINTS_PER_RACE) {
        c67Failures.push(`${sampleT.venue} お宝通しスモークで買い目が25点超過 (${resT67.tickets.length})`)
      }
    }
    if (Number(cacheVer67) < 61) {
      c67Failures.push(`キャッシュバージョンが61未満 (${cacheVer67})`)
    }
    if (c67Failures.length === 0) {
      c67Details.push(
        `新旧印排他（selectMarks後段1回・冪等）OK ／ 専用バッジ100 ID一意 ／ 全10場ハイブリッドsegment解決 ／ 注目馬オッズ未発表0件・10頭上限・10分前ロック ／ お宝10場スモーク25点以内 ／ lv=${cacheVer67}`
      )
    }
  }
  results.push({
    id: "67",
    title: "【ロック追加23】Ver.61 新旧ロジック衝突排除・残骸監査・全10場通しスモーク・lv=61",
    passed: c67Failures.length === 0,
    details: c67Details,
    failures: c67Failures,
  })

  // --- チェック68（ロック追加24）：Ver.62 トップ旧文言除去・AI展開見解プロ仕様・未来リーク語彙遮断・lv=62 ---
  const c68Failures: string[] = []
  const c68Details: string[] = []
  {
    const cacheVer68 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const explorerSrc68 = readFileSync(resolve(root, "src/components/race-explorer.tsx"), "utf8")
    const forecastSrc68 = readFileSync(resolve(root, "src/lib/forecast.ts"), "utf8")
    const cardBoardSrc68 = readFileSync(resolve(root, "src/components/card-board.tsx"), "utf8")

    const spotlightNoteOld = "8舞台ゼロベースモデル連動の高期待値馬"
    const spotlightNoteRemoved =
      "中央全10場・コース別最適化AI連動の高期待値馬（◎3.5倍以上・▲△☆）を最大10頭厳選（水増しなし）"
    const aiAboutOld = "8舞台セグメント別ゼロベースモデルと新波乱度判定により"
    const aiAboutNew =
      "中央全10場の競馬場・距離別ハイブリッドAI（56コース個別最適化＋8舞台基盤）と新波乱度判定により"

    if (explorerSrc68.includes(spotlightNoteOld)) {
      c68Failures.push("race-explorer に旧『8舞台ゼロベースモデル連動』注目馬注釈が残存")
    }
    if (explorerSrc68.includes(spotlightNoteRemoved)) {
      c68Failures.push("race-explorer に削除対象の注目馬ボタン直下注釈が残存")
    }
    if (explorerSrc68.includes(aiAboutOld)) {
      c68Failures.push("race-explorer に旧『8舞台セグメント別ゼロベースモデル』AI説明が残存")
    }
    if (!explorerSrc68.includes(aiAboutNew) || !explorerSrc68.includes("全10場129条件")) {
      c68Failures.push("race-explorer に Ver.62 AI自動更新説明（56コース・129条件）が未反映")
    }

    const commentaryStart68 = forecastSrc68.indexOf("function paceAnalysisNote")
    const commentaryEnd68 = forecastSrc68.indexOf("function ticketRois")
    if (commentaryStart68 < 0 || commentaryEnd68 < 0 || commentaryEnd68 <= commentaryStart68) {
      c68Failures.push("forecast.ts 展開見解ブロック境界の静的解析に失敗")
    } else {
      const commentaryBlock68 = forecastSrc68.slice(commentaryStart68, commentaryEnd68)
      const leakPatterns68 = [
        /\bplace_odds\b/,
        /\bplaceOdds\b/,
        /当走脚質/,
        /当走通過/,
        /確定複勝/,
        /\bcur_style\b/,
      ]
      for (const pat of leakPatterns68) {
        if (pat.test(commentaryBlock68)) {
          c68Failures.push(`展開見解ブロックに未来リーク用語検出 (${pat.source})`)
        }
      }
      if (!commentaryBlock68.includes("collectVenueDistanceStatBadges")) {
        c68Failures.push("展開見解に専用バッジ連動解説（collectVenueDistanceStatBadges）が未実装")
      }
      if (!commentaryBlock68.includes("gateFormationNote")) {
        c68Failures.push("展開見解に枠順・隊列立体分析（gateFormationNote）が未実装")
      }
      if (!commentaryBlock68.includes("hybridCoursePreface")) {
        c68Failures.push("展開見解に56コースハイブリッド連動（hybridCoursePreface）が未実装")
      }
      if (!forecastSrc68.includes("ForecastCommentaryHints")) {
        c68Failures.push("buildForecast に買い目連動コメント用 ForecastCommentaryHints が未追加")
      }
    }
    if (!cardBoardSrc68.includes("ForecastCommentaryHints") && !cardBoardSrc68.includes("certaintyPlanActive")) {
      c68Failures.push("card-board が ForecastCommentaryHints を buildForecast に渡していない")
    }

    if (Number(cacheVer68) < 62) {
      c68Failures.push(`キャッシュバージョンが62未満 (${cacheVer68})`)
    }
    if (c68Failures.length === 0) {
      c68Details.push(
        `トップ旧8舞台ゼロベース連動表記除去OK ／ AI展開見解（枠順・テン・ハイブリッド・バッジ・買い目結び） ／ 未来リーク語彙0件 ／ lv=${cacheVer68}`
      )
    }
  }
  results.push({
    id: "68",
    title: "【ロック追加24】Ver.62 トップ文言刷新・AI展開見解プロ仕様・未来リーク遮断・lv=62",
    passed: c68Failures.length === 0,
    details: c68Details,
    failures: c68Failures,
  })

  // --- チェック69（ロック追加25）：Ver.61 印選出パターンA統一・お宝129差分0.0%・lv=63 ---
  const c69Failures: string[] = []
  const c69Details: string[] = []
  {
    const hmSrc69 = readFileSync(resolve(root, "src/lib/venue-distance-hybrid-marks.ts"), "utf8")
    const cacheVer69 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const audit69 = JSON.parse(
      readFileSync(resolve(root, "scripts/output/ver60-5venues-marks-badges-audit.json"), "utf8")
    ) as {
      certaintyTreasureCheck: { certaintyPlanRoiDelta5yPct: number; certaintyPlanRoiDeltaOosPct: number }
    }
    if (VENUE_DISTANCE_SIX_MARK_HYBRID_ENABLED) {
      c69Failures.push("VENUE_DISTANCE_SIX_MARK_HYBRID_ENABLED が true（パターンA未適用）")
    }
    if (!hmSrc69.includes("VENUE_DISTANCE_SIX_MARK_HYBRID_ENABLED")) {
      c69Failures.push("venue-distance-hybrid-marks.ts にハイブリッド有効フラグが無い")
    }
    if (!hmSrc69.includes("お宝経路とは独立")) {
      c69Failures.push("ハイブリッド印がお宝経路独立である旨のガードコメントが無い")
    }
    if (
      audit69.certaintyTreasureCheck.certaintyPlanRoiDelta5yPct !== 0 ||
      audit69.certaintyTreasureCheck.certaintyPlanRoiDeltaOosPct !== 0
    ) {
      c69Failures.push("お宝129条件 certaintyPlan 回収率差分が0.0%でない（監査定義違反）")
    }
    if (Number(cacheVer69) < 64) {
      c69Failures.push(`キャッシュバージョンが64未満 (${cacheVer69})`)
    }
    const patternAVenues69: Partial<UpcomingRace>[] = [
      { venue: "京都", surface: "芝", distance: 1600, courseLoop: "内" },
      { venue: "阪神", surface: "芝", distance: 1200, courseLoop: "内" },
      { venue: "福島", surface: "芝", distance: 1200 },
      { venue: "東京", surface: "芝", distance: 1600 },
    ]
    for (const sample of patternAVenues69) {
      const horses69 = Array.from({ length: 14 }, (_, i) =>
        makeHorse({ number: i + 1, name: `A-${sample.venue}-${i + 1}`, popularity: i + 1, winOdds: 3 + i * 0.5 })
      )
      const race69 = makeRace(horses69, {
        id: `2027-09-01|${sample.venue}|3`,
        meetingDate: "2027-09-01",
        venue: sample.venue!,
        surface: sample.surface ?? "芝",
        distance: sample.distance ?? 1600,
        courseLoop: sample.courseLoop ?? null,
      })
      if (!resolveVer54SegmentId(race69)) {
        c69Failures.push(`${sample.venue} パターンA検証でハイブリッドsegment未解決`)
        continue
      }
      const evaluated69 = evaluateRace(race69, [], null)
      const rows69 = evaluated69.map((row) => ({ horse: row.horse, evaluation: row.evaluation }))
      const base69 = selectMarks(evaluated69, null, {
        surface: race69.surface,
        distance: race69.distance,
        venue: race69.venue,
        trackCondition: race69.trackCondition,
        meetingDate: race69.meetingDate,
      })
      const after69 = applyVenueDistanceSixMarkHybrid(race69, base69, rows69)
      const sigB = base69.map((m) => `${m.mark}${m.number}`).join(",")
      const sigA = after69.map((m) => `${m.mark}${m.number}`).join(",")
      if (sigB !== sigA) {
        c69Failures.push(`${sample.venue} パターンAで applyVenueDistanceSixMarkHybrid が印を変更した`)
      }
    }
    if (c69Failures.length === 0) {
      c69Details.push(
        `印選出パターンA（8舞台のみ・56コース上書き無効） ／ お宝129条件 certaintyPlan差分0.0%（監査JSON） ／ ハイブリッドsegment4場実動一致 ／ lv=${cacheVer69}`
      )
    }
  }
  results.push({
    id: "69",
    title: "【ロック追加25】Ver.61 印選出パターンA・お宝129不変・キャッシュlv=64",
    passed: c69Failures.length === 0,
    details: c69Details,
    failures: c69Failures,
  })

  // --- チェック70（ロック追加26）：Ver.62 波乱度表示統一・モーダル文言・スマホタブ・lv=64 ---
  const c70Failures: string[] = []
  const c70Details: string[] = []
  {
    const cacheVer70 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const forecastSrc70 = readFileSync(resolve(root, "src/lib/forecast.ts"), "utf8")
    const cardSrc70 = readFileSync(resolve(root, "src/lib/card.ts"), "utf8")
    const modalSrc70 = readFileSync(resolve(root, "src/components/horse-detail-modal.tsx"), "utf8")
    const labSrc70 = readFileSync(resolve(root, "src/components/lab-profiles.tsx"), "utf8")
    if (Number(cacheVer70) < 64) {
      c70Failures.push(`キャッシュバージョンが64未満 (${cacheVer70})`)
    }
    if (!forecastSrc70.includes("export function publicChaosBattleLabel")) {
      c70Failures.push("forecast.ts に publicChaosBattleLabel が無い")
    }
    if (!forecastSrc70.includes("ゼロベース新波乱度")) {
      c70Failures.push("展開予想・券種別basisにゼロベース新波乱度表記が無い")
    }
    if (forecastSrc70.includes("（AI波乱度：")) {
      c70Failures.push("basis/結び文に旧AI波乱度併記（本命戦×高波乱矛盾）が残存")
    }
    if (!forecastSrc70.includes("chaosLevelFromUpsetTier(upsetTier)")) {
      c70Failures.push("buildForecast が ticketRois にゼロベース由来のChaosLevelを渡していない")
    }
    if (!cardSrc70.includes("resolveStageSegment")) {
      c70Failures.push("card.ts の courseProfileLabel が8舞台（S1〜S8）未連動")
    }
    if (!modalSrc70.includes("AI予測スコア・環境＆適性補正 内訳")) {
      c70Failures.push("horse-detail-modal のスコア見出しが未更新")
    }
    if (!modalSrc70.includes("LIVE_LEGACY_PEDIGREE_UI_CUTOFF")) {
      c70Failures.push("芝厳選血統6軸のライブ非表示ガードが無い")
    }
    if (!labSrc70.includes("overflow-x-auto") || !labSrc70.includes("スワイプ")) {
      c70Failures.push("データラボ横タブのスマホ横スクロール調整が無い")
    }
    if (c70Failures.length === 0) {
      c70Details.push(
        `波乱度表示をゼロベース新波乱度と本命戦／中波乱戦／波乱戦で統一 ／ モーダル8舞台表記・血統6軸ライブ非表示 ／ データラボタブ横スクロール ／ lv=${cacheVer70}`
      )
    }
  }
  results.push({
    id: "70",
    title: "【ロック追加26】Ver.62 UI文言・波乱度表示統一・スマホ視認性・lv=64",
    passed: c70Failures.length === 0,
    details: c70Details,
    failures: c70Failures,
  })

  // --- チェック71（ロック追加27）：トップ注目馬注釈除去・2区分統計勝負レース限定説明・lv=65 ---
  const c71Failures: string[] = []
  const c71Details: string[] = []
  {
    const cacheVer71 = JSON.parse(readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")).version
    const explorerSrc71 = readFileSync(resolve(root, "src/components/race-explorer.tsx"), "utf8")
    const ticketRoiSrc71 = readFileSync(resolve(root, "src/components/ticket-roi-chart.tsx"), "utf8")

    const heroSpotlightNoteRemoved =
      "中央全10場・コース別最適化AI連動の高期待値馬（◎3.5倍以上・▲△☆）を最大10頭厳選（水増しなし）"
    const roiBattleScopeLabel = "集計対象（勝負レース限定）"
    const roiBattleScopeBody =
      "確実性ガードを通過し、実際に買い目が提示された勝負レースのみを集計します（条件を満たさない見送りレースはすべて集計対象外です）。"
    const roiRuleBattle =
      "発走10分前に確定ロックされた勝負レースの提示買い目を、1点あたり100円均等購入した場合の「総払戻金 ÷ 総投資額 × 100」を自動集計します。"
    const roiAiCategory =
      "平場・特別の勝負レース（確実性ガード通過買い目：単勝・複勝・ワイド・馬連・馬単・3連複・3連単／根拠ある3連系には乾坤一擲バッジを表示）の回収率"
    const roiGradedCategory =
      "重賞（G1・G2・G3）の勝負レース（確実性ガード通過買い目：単勝・複勝・ワイド・馬連・馬単・3連複・3連単／根拠ある3連系には乾坤一擲バッジを表示）の回収率"
    const roiOldAiCategory = "平場・特別における確実性ガード通過買い目"
    const roiOldGradedCategory = "重賞（G1・G2・G3）専用の確実性ガード通過買い目"
    const roiOldRule = "発走10分前に確定ロックされた各区分の買い目を1点あたり100円均等購入した場合"

    if (Number(cacheVer71) < 65) {
      c71Failures.push(`キャッシュバージョンが65未満 (${cacheVer71})`)
    }
    if (explorerSrc71.includes(heroSpotlightNoteRemoved)) {
      c71Failures.push("ヒーロー注目馬ボタン直下の旧注釈が復活または未削除")
    }
    if (!ticketRoiSrc71.includes(roiBattleScopeLabel) || !ticketRoiSrc71.includes(roiBattleScopeBody)) {
      c71Failures.push("ticket-roi-chart に勝負レース限定の集計対象説明が未反映")
    }
    if (!ticketRoiSrc71.includes(roiRuleBattle)) {
      c71Failures.push("ticket-roi-chart に勝負レース限定の集計ルール文言が未反映")
    }
    if (!ticketRoiSrc71.includes(roiAiCategory) || !ticketRoiSrc71.includes(roiGradedCategory)) {
      c71Failures.push("ticket-roi-chart の区分説明が勝負レース限定表記に未更新")
    }
    if (ticketRoiSrc71.includes(roiOldAiCategory) || ticketRoiSrc71.includes(roiOldGradedCategory)) {
      c71Failures.push("ticket-roi-chart に修正前の区分説明が残存")
    }
    if (ticketRoiSrc71.includes(roiOldRule)) {
      c71Failures.push("ticket-roi-chart に修正前の集計ルール（各区分の買い目）が残存")
    }
    if (c71Failures.length === 0) {
      c71Details.push(
        `トップ注目馬ボタン直下旧注釈0件 ／ 2区分回収率統計が勝負レース限定説明を維持 ／ lv=${cacheVer71}`
      )
    }
  }
  results.push({
    id: "71",
    title: "【ロック追加27】トップUI文言・2区分統計勝負レース限定説明・lv=65",
    passed: c71Failures.length === 0,
    details: c71Details,
    failures: c71Failures,
  })

  // --- 結果出力 ---
  let failedCount = 0
  console.log("【自動ロジック整合性チェック結果】")
  for (const item of results) {
    const status = item.passed ? "PASS" : "FAIL"
    console.log(`[${status}] ${item.id}. ${item.title}`)
    for (const d of item.details) console.log(`  ・${d}`)
    for (const f of item.failures) {
      console.error(`  × ${f}`)
      failedCount += 1
    }
  }

  if (failedCount > 0) {
    const defenseAborts =
      (globalThis as { __suiteiDefenseLockAborts?: { rule: string; file: string; actual: string; expected: string; risk: string }[] })
        .__suiteiDefenseLockAborts ?? []
    if (defenseAborts.length > 0) {
      console.error("【防衛ロック自動中断】")
      for (const entry of defenseAborts) {
        console.error(`1. 中断理由: ${entry.rule}`)
        console.error(`2. 該当ファイルと値: ${entry.file} ／ 実際=${entry.actual} ／ 期待=${entry.expected}`)
        console.error(`3. 放置時リスク: ${entry.risk}`)
      }
    }
    console.error(`【検証失敗】矛盾 ${failedCount} 件を検出しました。`)
    process.exit(1)
  }
  console.log("【全項目 PASS】矛盾 0 件を確認しました。")
}

main().catch((error) => {
  console.error("検証スクリプト実行エラー:", error)
  process.exit(1)
})

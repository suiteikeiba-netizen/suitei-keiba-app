// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import type { AiHorsePredictionRecord, RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { isRideStreakGe4, isTarget5TopJockeyUpgrade, rideFamiliarity, TARGET5_TOP_JOCKEY_CANONICAL_KEYS } from "@/lib/card"
import type { PedigreeTurfSummary } from "@/lib/pedigree-turf-filter"
import type { CushionPedigreeSummary } from "@/lib/cushion-pedigree-filter"
import type { FirstTimeTreasureSummary } from "@/lib/first-time-treasure"
import type { SpeedIndexTreasureSummary } from "@/lib/speed-index-filter"
import type { HeavyTurfPciSummary } from "@/lib/heavy-turf-pci-filter"
import type { PaceTreasureSummary } from "@/lib/pace-treasure-filter"
import type { ReboundFrontRunnerSummary } from "@/lib/rebound-front-runner-filter"
import {
  GRADED_PACE_TREASURE_KENKON_TAG,
  isGradedPaceTreasureHit,
  type GradedPaceTreasureSummary,
} from "@/lib/graded-pace-treasure-filter"
import {
  DIRT_OUTER_DEBUT_KENKON_TAG,
  isDirtOuterDebutTreasureHit,
  type DirtOuterDebutSummary,
} from "@/lib/dirt-outer-debut-filter"
import {
  HIGH_UPSET_SUPPRESS_MAX_SCORE,
  HIGH_UPSET_SUPPRESS_MIN_STABILITY_POINTS,
  type ForecastMark,
  type MarkPick,
} from "@/lib/forecast"
import {
  isCompleteMinefield,
  isDangerPopularHorse,
  isHoleCaution2Rescued,
  isModalHotCluster,
  isModalMinefield,
  isPopularCaution2Rescued,
  isRecoveryOrMeasuredDanger,
  type CautionRescueContext,
} from "@/lib/recovery-judgment"
import { jockeyCanonicalKey } from "@/lib/jockey-name"
import { resolveGraded } from "@/lib/race-grade"
import { formatStatTicketLines } from "@/lib/ticket-lines"
import { pciBand } from "@/lib/time"
import { distanceBand, type PciBand } from "@/lib/types"
import { horseIdentityKey, type ConfirmedPayout, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"
import {
  inferIsMixedRace,
  isTurfHeavyFullPassRace,
  LOCAL_SIX_VENUES,
  V2027_EXACTA_BOTH_FAV_MIN_SCORE,
  V2027_KENKON_MIN_FAV1_ODDS,
  V2027_KENKON_MIN_FIELD_SIZE,
  V2027_KENKON_TRIO_MAX_POINTS,
  type V2027EvaluationSummary,
} from "@/lib/v2027-logic"

/**
 * 既存のAIスコア・印・14項目・買い目プランとは独立した統計レイヤー。
 * ここを変えても evaluateRace / selectMarks / 発走ロックの中身は動かない。
 */

const BASELINE_MIN_RACES = 8

/**
 * 買い目側（stat-plan.ts）でも forecast.ts と同一の「PCI系＋5指標ガード」を適用し、
 * 高波乱（upsetScore < 70）かつ安定スコア4項目以上のレースでは有効波乱度を「中波乱」へ統一抑制する。
 */
export function resolveEffectiveUpsetTierForStatPlan(
  race: UpcomingRace,
  evalByKey: Record<string, EvalSnap>,
  ai: RaceAiPredictionBundle | null,
  materials: StatMaterials
): "低波乱" | "中波乱" | "高波乱" | null {
  const raw = ai?.racePrediction?.upsetTier ?? null
  if (raw !== "高波乱") return raw
  const upsetScore = ai?.racePrediction?.upsetScore
  if (typeof upsetScore !== "number" || !Number.isFinite(upsetScore) || upsetScore >= HIGH_UPSET_SUPPRESS_MAX_SCORE) {
    return raw
  }
  const active = race.horses.filter((h) => !h.scratched)
  if (active.length === 0) return raw

  const aiProbByNum = new Map<number, number>()
  for (const h of ai?.horses ?? []) {
    if (h.horseNumber > 0 && Number.isFinite(h.aiWinProb)) aiProbByNum.set(h.horseNumber, h.aiWinProb)
  }
  const snapOf = (h: UpcomingHorse) => evalByKey[String(h.number)] ?? evalByKey[`name:${h.name.trim()}`]

  let stabilityPoints = 0

  // [1] スコア構造・低回収人気馬ベースで「本命戦／中波乱」相当の安定度か
  const scores = active
    .map((h) => snapOf(h)?.score ?? 0)
    .filter((v) => Number.isFinite(v))
    .sort((a, b) => b - a)
  const topScore = scores[0] ?? 0
  const nearCount = scores.filter((s) => topScore - s <= 4).length
  const popRows = active
    .filter((h) => h.popularity >= 1 && h.popularity <= 3)
    .sort((a, b) => a.popularity - b.popularity)
  const riskyFavCount = popRows.filter((h) => (snapOf(h)?.lowRoiCount ?? 0) >= 3).length
  if (nearCount <= 4 && riskyFavCount === 0) {
    stabilityPoints += 1
  }

  const top3Contenders =
    popRows.length > 0
      ? popRows
      : [...active].sort((a, b) => (aiProbByNum.get(b.number) ?? 0) - (aiProbByNum.get(a.number) ?? 0)).slice(0, 3)

  // [2] 上位人気1〜3頭（またはAI勝率1〜3位）の過去PCIとコース基準RPCIの乖離 <= 4.5
  const validRpci = (materials.courseRpci ?? []).filter((v) => Number.isFinite(v) && v > 20 && v < 85)
  const refPci = validRpci.length > 0 ? validRpci.reduce((a, b) => a + b, 0) / validRpci.length : null
  if (refPci !== null) {
    const pcis = top3Contenders
      .map((h) => h.prevPci)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v))
    if (pcis.length > 0) {
      const avgGap = pcis.reduce((sum, p) => sum + Math.abs(p - refPci), 0) / pcis.length
      if (avgGap <= 4.5) stabilityPoints += 1
    }
  }

  // [3] 上位3頭支持率 >= 45% または 1番人気オッズ <= 3.5倍
  const validOdds = active.map((h) => h.winOdds).filter((o) => Number.isFinite(o) && o > 0)
  const invSum = validOdds.reduce((sum, o) => sum + 1 / o, 0)
  const top3Share =
    invSum > 0
      ? top3Contenders.reduce((sum, h) => sum + (h.winOdds > 0 ? 1 / h.winOdds / invSum : 0), 0)
      : 0
  const fav1Odds = popRows[0]?.winOdds ?? Number.POSITIVE_INFINITY
  if (top3Share >= 0.45 || (Number.isFinite(fav1Odds) && fav1Odds > 0 && fav1Odds <= 3.5)) {
    stabilityPoints += 1
  }

  // [4] 逃げ馬 <= 2頭 かつ 逃げ先行比率 <= 45%
  const nigeCount = active.filter((h) => h.runningStyle === "逃げ").length
  const frontCount = active.filter((h) => h.runningStyle === "逃げ" || h.runningStyle === "先行").length
  if (nigeCount <= 2 && frontCount / active.length <= 0.45) {
    stabilityPoints += 1
  }

  // [5] 上位人気1〜3番人気のうち持ちタイム／基準指数裏付け保有馬が2頭以上
  const backedCount = top3Contenders.filter((h) => {
    const snap = snapOf(h)
    const hasCourseTime = typeof h.bestCourseTimeSec === "number" && Number.isFinite(h.bestCourseTimeSec) && h.bestCourseTimeSec > 0
    const hasSpeedTreasure = Boolean(snap?.speedIndexTreasure?.baseQualified)
    return hasCourseTime || hasSpeedTreasure
  }).length
  if (backedCount >= 2) {
    stabilityPoints += 1
  }

  // [6] 定量・別定戦（重賞・特別を含む）かつ 非ハンデ・非未勝利
  const condText = `${race.raceName ?? ""} ${race.raceCondition ?? ""} ${race.label ?? ""}`.trim()
  if (condText.length > 0) {
    const isHandicapOrMaiden = /ハンデ|未勝利|新馬/.test(condText)
    const isSetWeightOrSpecial = /定量|別定|G1|G2|G3|Ｇ１|Ｇ２|Ｇ３|重賞|ステークス|カップ|記念|特別/.test(condText)
    if (isSetWeightOrSpecial && !isHandicapOrMaiden) {
      stabilityPoints += 1
    }
  }

  return stabilityPoints >= HIGH_UPSET_SUPPRESS_MIN_STABILITY_POINTS ? "中波乱" : raw
}
const BASELINE_FALLBACK_MIN_RACES = 3
const BASELINE_LAST_RESORT_MIN_RACES = 1
/** DBが全滅した極端ケースのみ。通常は podiumSurfaceWide で必ず上書きされる。 */
const BASELINE_TRACK_DEFAULT: Record<string, number> = { 芝: 64, ダート: 62, 障害: 60 }

/** 画面・APIキャッシュが「基準指数の処理完了」とみなす条件。新馬・障害の計算スキップ(source=skipped)も完了扱い。null基準の古いstatBoardは除外する。 */
export function isStatBoardBaselineReady(board: StatBoard | null | undefined) {
  if (board?.baseline?.source === "skipped") return true
  const value = board?.baseline?.value
  return value !== null && value !== undefined && Number.isFinite(value)
}

function mergePodiumSnaps(lists: PodiumSnap[][]) {
  const byRace = new Map<string, number[]>()
  for (const list of lists) {
    for (const snap of list) {
      if (!Number.isFinite(snap.speed) || snap.speed <= 1) continue
      const speeds = byRace.get(snap.raceKey) ?? []
      speeds.push(snap.speed)
      byRace.set(snap.raceKey, speeds)
    }
  }
  const merged: PodiumSnap[] = []
  for (const [raceKey, speeds] of byRace) {
    if (speeds.length === 0) continue
    const mean = speeds.reduce((sum, value) => sum + value, 0) / speeds.length
    merged.push({ raceKey, speed: mean })
  }
  return merged
}
const SIRE_COURSE_MIN = 20
const JOCKEY_COURSE_MIN = 15
const JOCKEY_DANGER_MIN = 10
const SIRE_RPCI_MIN = 15
const PCI_GOOD_MIN = 3
const HOLE_ODDS_MIN = 10
const HOLE_ODDS_MAX = 100
export const ROLE_TRIO_F2_POINTS = 3
export const ROLE_TRIO_F3_POINTS = 7
/** 3連単（案T1+T2圧縮）：S評価鉄板軸の1着固定（◎ → ○▲ → ○▲☆△）最大6点 */
export const ROLE_TRIFECTA_T1_POINTS = 6
/** 3連単（案T1+T2圧縮）：見送り条件通過後の波乱スイッチ発動時・厳選6点（15点膨張を廃止） */
export const ROLE_TRIFECTA_T2_POINTS = 6
/** 馬単（案U1+U2圧縮）：S評価またはトップ騎手連対軸強化かつ差大時の◎1着固定3点 */
export const EXACTA_FIXED_AXIS_POINTS = 3
/** 馬単（案U1+U2圧縮）：接戦または中波乱以上時の◎○折り返し計4点（◎1着2点＋○1着2点） */
export const EXACTA_REVERSAL_POINTS = 4
/** 3連系（3連複・3連単）の最小出走頭数（7頭以下の少頭数は見送り厳守） */
export const TRIO_MIN_FIELD_SIZE = 8
/** 2連系（馬連：冬以外 ／ 馬単：全季節）の1強・拮抗分岐スコア差（8pt未満で接戦扱い）。 */
export const PAIR_CLOSE_SCORE_DIFF_THRESHOLD = 8
/** 5年PIT実測（16,617R）で1番人気敗退率・10万馬券率が跳ね上がる4番人気以下（単勝8.0倍以上）の基準スピード指数超え頭数しきい値。 */
export const UPSET_MID_HOLE_SPEED_OVER_THRESHOLD = 3
export const UPSET_CUSHION_HEAVY_MAX = 8.4

export type BattleRaceGrade = "S" | "A" | "B"

export type UpsetSwitchResult = {
  active: boolean
  midHoleSpeedOverCount: number
  favAnxietyReasons: string[]
  midHoleEvidenceReasons: string[]
  midHoleAxes: number[]
}

export type StatBadge = {
  id: string
  label: string
  detail: string
  tone: "hot" | "danger"
}

export type StatHorseView = {
  number: number
  name: string
  badges: StatBadge[]
  prevSpeedIndex?: number | null
}

export type StatTicketKind = "単勝" | "複勝" | "ワイド" | "馬連" | "馬単" | "3連複" | "3連単"

export type StatTicket = {
  kind: StatTicketKind
  horses: number[]
  text: string
}

export type StatPlanView = {
  id: "ai"
  title: string
  active: boolean
  summary: string
  lines: string[]
  tickets: StatTicket[]
  pointCount: number
}

export type StatBoard = {
  baseline: {
    value: number | null
    races: number
    source: "exact" | "band" | "venue-open" | "surface-open" | "near" | "surface-wide" | "none" | "skipped"
    label: string
  }
  horses: StatHorseView[]
  aiPlan: StatPlanView
  graded: boolean
  /** 新馬・障害・期待値不足による完全見送り判定（平場のみ・印非表示） */
  dataPass?: { on: boolean; reason: string }
  /** 重賞の期待値不足による統計見送り判定（参考印は必ず公開・回収率統計除外） */
  gradedStatPass?: { on: boolean; reason: string }
  /** 5年PIT黄金パターン該当に基づく勝負レース評価（S/A=優先勝負・B=通常） */
  battleGrade?: BattleRaceGrade
  /** 勝負レース判定の根拠ラベル一覧 */
  battleReasons?: string[]
  /** 根拠付き波乱スイッチ（上位人気不安根拠＋中穴好走根拠の両立で発動・▲☆軸逆転フォーメーション） */
  upsetSwitch?: UpsetSwitchResult
  /** 【乾坤一擲】1・2番人気切り・3連複12点発動情報 */
  kenkonTrio12?: { active: boolean; reasons: string[] }
}

export type HorseStartSnap = {
  date: string
  surface: string
  finish: number
  speed: number | null
  pci: number | null
  broodmareSire: string
}

export type JockeyRunSnap = {
  jockeyKey: string
  distance: number
  gate: number
  runningStyle: string
  finish: number
  winOdds: number
  placeOdds: number
}

export type PedigreeRunSnap = {
  name: string
  distance: number
  finish: number
  winOdds: number
  placeOdds: number
  rpci: number | null
}

export type PodiumSnap = {
  raceKey: string
  speed: number
}

export type TrainerRunSnap = {
  name: string
  distance: number
  finish: number
  winOdds: number
  placeOdds: number
}

export type StatMaterials = {
  podiumExact: PodiumSnap[]
  podiumBand: PodiumSnap[]
  /** 優先2：同場・同トラック・同距離（新馬除く・全クラス） */
  podiumVenueOpen: PodiumSnap[]
  /** 優先3：同トラック・同距離（全場・新馬除く） */
  podiumSurfaceOpen: PodiumSnap[]
  /** 優先4：同トラック・距離±200m（新馬除く） */
  podiumNear: PodiumSnap[]
  /** 最終：同トラック全距離（新馬除く） */
  podiumSurfaceWide: PodiumSnap[]
  jockeyRuns: JockeyRunSnap[]
  trainerRuns?: TrainerRunSnap[]
  sireRuns: PedigreeRunSnap[]
  broodmareRuns: PedigreeRunSnap[]
  courseRpci: number[]
  startsLoaded: boolean
  startsByHorse: Record<string, HorseStartSnap[]>
}

type EvalSnap = {
  score?: number
  rank?: "S" | "A" | "B" | "C"
  isTopJockeyAxisBoost?: boolean
  lowRoiCount: number
  highRoiCount: number
  goodFactorCount: number
  courseScore?: number
  pureModalScore?: number
  modalHotCount?: number
  modalColdCount?: number
  modalColdAxes?: string[]
  modalCourseHotCount?: number
  pedigreeTurf?: PedigreeTurfSummary
  cushionPedigree?: CushionPedigreeSummary
  firstTimeTreasure?: FirstTimeTreasureSummary
  speedIndexTreasure?: SpeedIndexTreasureSummary
  heavyTurfPci?: HeavyTurfPciSummary
  paceTreasure?: PaceTreasureSummary
  reboundFrontRunner?: ReboundFrontRunnerSummary
  gradedPaceTreasure?: GradedPaceTreasureSummary
  dirtOuterDebut?: DirtOuterDebutSummary
  v2027?: V2027EvaluationSummary
}

type Signal = {
  horse: UpcomingHorse
  key: string
  label: string
  badges: StatBadge[]
  trackSpeed: number | null
  prevSpeedIndex: number | null
  overBaseline: boolean
  belowBaseline: boolean
  courseScore: number
  rebound: boolean
  plus3Rebound: boolean
  pciFit: boolean
  youngBlood: boolean
  broodmareFit: boolean
  jockeyDanger: boolean
  affinity: number
  ev: number | null
  familiar: boolean
  mark: ForecastMark | null
  measuredDanger: boolean
  completeMinefield: boolean
  trainingBonus: number
  dangerPopular: boolean
  popularCaution2Rescued: boolean
  holeCaution2Rescued: boolean
  hotBadgeCount: number
  aiProb: number
  markScore: number | null
  rank: "S" | "A" | "B" | "C"
  isTopJockeyAxisBoost: boolean
  pureModalScore: number
  modalHotCount: number
  modalColdCount: number
  pedigreeTurf?: PedigreeTurfSummary
  cushionPedigree?: CushionPedigreeSummary
  firstTimeTreasure?: FirstTimeTreasureSummary
  speedIndexTreasure?: SpeedIndexTreasureSummary
  heavyTurfPci?: HeavyTurfPciSummary
  paceTreasure?: PaceTreasureSummary
  reboundFrontRunner?: ReboundFrontRunnerSummary
  gradedPaceTreasure?: GradedPaceTreasureSummary
  isGradedPaceTreasure: boolean
  dirtOuterDebut?: DirtOuterDebutSummary
  isDirtOuterDebutTreasure: boolean
  v2027?: V2027EvaluationSummary
}

function compactName(value: string) {
  return value.replace(/[\s\u3000]+/g, "").trim()
}

export function raceClassKey(race: Pick<UpcomingRace, "raceName" | "raceCondition" | "gradeCode">) {
  if (resolveGraded(race)) return "重賞"
  const text = `${race.raceCondition ?? ""} ${race.raceName}`
  if (text.includes("新馬") || text.includes("メイクデビュー")) return "新馬"
  if (text.includes("未勝利") || text.includes("未出走")) return "未勝利"
  if (text.includes("1勝") || text.includes("500万") || text.includes("５００万")) return "1勝"
  if (text.includes("2勝") || text.includes("1000万") || text.includes("１０００万")) return "2勝"
  if (text.includes("3勝") || text.includes("1600万") || text.includes("１６００万")) return "3勝"
  return "OP"
}

/** 新馬戦（メイクデビュー）または障害戦（障害未勝利・障害OP・障害重賞）を無条件の完全見送り対象として判定する。 */
export function isMaidenOrJumpRace(
  race: Pick<UpcomingRace, "surface" | "raceName" | "raceCondition" | "gradeCode">
): boolean {
  if (race.surface === "障害") return true
  const text = `${race.raceCondition ?? ""} ${race.raceName}`
  if (text.includes("障害") || text.includes("ジャンプ")) return true
  return raceClassKey(race) === "新馬"
}

export function isGradedCard(race: Pick<UpcomingRace, "raceName" | "raceCondition" | "gradeCode">) {
  return resolveGraded(race) !== null
}

function inHoleOdds(odds: number) {
  return Number.isFinite(odds) && odds >= HOLE_ODDS_MIN && odds < HOLE_ODDS_MAX
}

function pairRoi(runs: { finish: number; winOdds: number; placeOdds: number }[]) {
  const starts = runs.length
  if (starts === 0) return null
  let winReturn = 0
  let placeReturn = 0
  for (const run of runs) {
    if (run.finish === 1 && run.winOdds > 0) winReturn += run.winOdds * 100
    if (run.finish >= 1 && run.finish <= 3 && run.placeOdds > 0) placeReturn += run.placeOdds * 100
  }
  const stake = starts * 100
  const winRoi = (winReturn / stake) * 100
  const placeRoi = (placeReturn / stake) * 100
  return { starts, winRoi, placeRoi, avg: (winRoi + placeRoi) / 2 }
}

function baselineFrom(runs: PodiumSnap[]) {
  const byRace = new Map<string, number[]>()
  for (const run of runs) {
    if (!Number.isFinite(run.speed) || run.speed <= 1) continue
    const list = byRace.get(run.raceKey) ?? []
    list.push(run.speed)
    byRace.set(run.raceKey, list)
  }
  const means: number[] = []
  for (const speeds of byRace.values()) {
    if (speeds.length === 0) continue
    means.push(speeds.reduce((sum, value) => sum + value, 0) / speeds.length)
  }
  if (means.length === 0) return { value: null as number | null, races: 0 }
  const avg = means.reduce((sum, value) => sum + value, 0) / means.length
  return { value: Math.round(avg), races: means.length }
}

function resolveCourseBaseline(
  race: Pick<UpcomingRace, "venue" | "surface" | "distance">,
  classKey: string,
  band: ReturnType<typeof distanceBand>,
  materials: Pick<
    StatMaterials,
    | "podiumExact"
    | "podiumBand"
    | "podiumVenueOpen"
    | "podiumSurfaceOpen"
    | "podiumNear"
    | "podiumSurfaceWide"
  >
): StatBoard["baseline"] {
  const tiers: {
    source: StatBoard["baseline"]["source"]
    snaps: PodiumSnap[]
    min: number
    label: (races: number, sparse: boolean) => string
  }[] = [
    {
      source: "exact",
      snaps: materials.podiumExact,
      min: BASELINE_MIN_RACES,
      label: (races, sparse) =>
        `${race.venue}${race.surface}${race.distance}m・${classKey}（${races}レースの上位3頭平均${sparse ? "・少数サンプル" : ""}）`,
    },
    {
      source: "band",
      snaps: materials.podiumBand,
      min: BASELINE_MIN_RACES,
      label: (races, sparse) =>
        `${race.surface}${band}・${classKey}で補完（${races}レースの上位3頭平均${sparse ? "・少数サンプル" : ""}）`,
    },
    {
      source: "venue-open",
      snaps: materials.podiumVenueOpen,
      min: BASELINE_FALLBACK_MIN_RACES,
      label: (races, sparse) =>
        `${race.venue}${race.surface}${race.distance}m・クラス横断（新馬除く・${races}レース${sparse ? "・少数サンプル" : ""}）`,
    },
    {
      source: "surface-open",
      snaps: materials.podiumSurfaceOpen,
      min: BASELINE_FALLBACK_MIN_RACES,
      label: (races, sparse) =>
        `全場${race.surface}${race.distance}m・クラス横断（新馬除く・${races}レース${sparse ? "・少数サンプル" : ""}）`,
    },
    {
      source: "near",
      snaps: materials.podiumNear,
      min: BASELINE_FALLBACK_MIN_RACES,
      label: (races, sparse) =>
        `${race.surface}${Math.max(800, race.distance - 200)}〜${race.distance + 200}m・クラス横断（新馬除く・${races}レース${sparse ? "・少数サンプル" : ""}）`,
    },
    {
      source: "surface-wide",
      snaps: materials.podiumSurfaceWide,
      min: BASELINE_LAST_RESORT_MIN_RACES,
      label: (races, sparse) =>
        `全場${race.surface}・距離横断（新馬除く・${races}レースの上位3頭平均${sparse ? "・少数サンプル" : ""}）`,
    },
  ]
  for (const tier of tiers) {
    const stats = baselineFrom(tier.snaps)
    if (stats.value !== null && stats.races >= tier.min) {
      return {
        value: stats.value,
        races: stats.races,
        source: tier.source,
        label: tier.label(stats.races, false),
      }
    }
  }
  for (const tier of tiers) {
    const stats = baselineFrom(tier.snaps)
    if (stats.value !== null && stats.races >= BASELINE_LAST_RESORT_MIN_RACES) {
      return {
        value: stats.value,
        races: stats.races,
        source: tier.source,
        label: tier.label(stats.races, true),
      }
    }
  }
  const merged = mergePodiumSnaps(tiers.map((tier) => tier.snaps))
  const mergedStats = baselineFrom(merged)
  if (mergedStats.value !== null) {
    return {
      value: mergedStats.value,
      races: mergedStats.races,
      source: "surface-wide" as const,
      label: `全場${race.surface}・距離横断で最終補完（${mergedStats.races}レースの上位3頭平均・少数サンプル）`,
    }
  }
  const trackDefault = BASELINE_TRACK_DEFAULT[race.surface] ?? BASELINE_TRACK_DEFAULT.芝
  return {
    value: trackDefault,
    races: 0,
    source: "surface-wide" as const,
    label: `全場${race.surface}の代表基準値（過去データ未取得時の同トラック平均）`,
  }
}

type BaselinePodiumMaterials = Pick<
  StatMaterials,
  | "podiumExact"
  | "podiumBand"
  | "podiumVenueOpen"
  | "podiumSurfaceOpen"
  | "podiumNear"
  | "podiumSurfaceWide"
>

/** 基準指数用の過去指数を、次の段階フォールバックを引かずに確定できるか。 */
export function isBaselinePodiumSufficient(materials: BaselinePodiumMaterials) {
  const tiers: { snaps: PodiumSnap[]; min: number }[] = [
    { snaps: materials.podiumExact, min: BASELINE_MIN_RACES },
    { snaps: materials.podiumBand, min: BASELINE_MIN_RACES },
    { snaps: materials.podiumVenueOpen, min: BASELINE_FALLBACK_MIN_RACES },
    { snaps: materials.podiumSurfaceOpen, min: BASELINE_FALLBACK_MIN_RACES },
    { snaps: materials.podiumNear, min: BASELINE_FALLBACK_MIN_RACES },
    { snaps: materials.podiumSurfaceWide, min: BASELINE_LAST_RESORT_MIN_RACES },
  ]
  for (const tier of tiers) {
    const stats = baselineFrom(tier.snaps)
    if (stats.value !== null && stats.races >= tier.min) return true
  }
  for (const tier of tiers) {
    const stats = baselineFrom(tier.snaps)
    if (stats.value !== null && stats.races >= BASELINE_LAST_RESORT_MIN_RACES) return true
  }
  const merged = mergePodiumSnaps(tiers.map((tier) => tier.snaps))
  const mergedStats = baselineFrom(merged)
  return mergedStats.value !== null
}

function styleGroup(style: string): "front" | "back" | null {
  if (style === "逃げ" || style === "先行") return "front"
  if (style === "差し" || style === "追込") return "back"
  return null
}

function gateGroup(gate: number): "in" | "mid" | "out" | null {
  if (gate >= 1 && gate <= 2) return "in"
  if (gate >= 3 && gate <= 6) return "mid"
  if (gate >= 7 && gate <= 8) return "out"
  return null
}

const GATE_LABEL = { in: "内枠", mid: "中枠", out: "外枠" } as const
const STYLE_LABEL = { front: "前目", back: "後ろ" } as const

function sameBand(distance: number, target: number) {
  return distanceBand(distance) === distanceBand(target)
}

function horsePast(starts: HorseStartSnap[] | undefined, surface: string, known: boolean) {
  if (!known) {
    return {
      career: null as number | null,
      trackSpeed: null as number | null,
      prevSpeed: null as number | null,
      goodPci: [] as PciBand[],
      broodmare: "",
    }
  }
  const ordered = [...(starts ?? [])].sort((a, b) => b.date.localeCompare(a.date))
  const recent = ordered.slice(0, 5)
  let trackSpeed: number | null = null
  for (const start of recent) {
    if (start.surface !== surface || start.speed === null) continue
    if (trackSpeed === null || start.speed > trackSpeed) trackSpeed = start.speed
  }
  const prevSpeed = ordered[0]?.speed ?? null
  const bands = new Map<PciBand, number>()
  for (const start of ordered) {
    if (start.finish < 1 || start.finish > 3) continue
    const band = pciBand(start.pci)
    if (!band) continue
    bands.set(band, (bands.get(band) ?? 0) + 1)
  }
  const goodPci = [...bands.entries()].filter(([, count]) => count >= PCI_GOOD_MIN).map(([band]) => band)
  const broodmare = ordered.find((start) => start.broodmareSire.trim())?.broodmareSire.trim() ?? ""
  return { career: ordered.length as number | null, trackSpeed, prevSpeed, goodPci, broodmare }
}

function bestRpciBand(runs: PedigreeRunSnap[]) {
  const groups = new Map<PciBand, PedigreeRunSnap[]>()
  for (const run of runs) {
    const band = pciBand(run.rpci)
    if (!band) continue
    const list = groups.get(band) ?? []
    list.push(run)
    groups.set(band, list)
  }
  let best: { band: PciBand; placeRoi: number; starts: number } | null = null
  for (const [band, list] of groups) {
    if (list.length < SIRE_RPCI_MIN) continue
    const roi = pairRoi(list)
    if (!roi) continue
    if (!best || roi.placeRoi > best.placeRoi || (roi.placeRoi === best.placeRoi && roi.starts > best.starts)) {
      best = { band, placeRoi: roi.placeRoi, starts: roi.starts }
    }
  }
  return best?.band ?? null
}

function meanBand(values: number[]) {
  if (values.length === 0) return null
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  return pciBand(mean)
}

function aiLookup(bundle: RaceAiPredictionBundle | null) {
  const byNumber = new Map<number, AiHorsePredictionRecord>()
  const byName = new Map<string, AiHorsePredictionRecord>()
  for (const horse of bundle?.horses ?? []) {
    if (horse.isScratched) continue
    if (horse.horseNumber > 0) byNumber.set(horse.horseNumber, horse)
    if (horse.horse) byName.set(horse.horse.trim(), horse)
  }
  return (horse: UpcomingHorse) =>
    (horse.number > 0 ? byNumber.get(horse.number) : undefined) ?? byName.get(horse.name.trim()) ?? null
}

function markLookup(marks: MarkPick[]) {
  const byNumber = new Map<number, ForecastMark>()
  const byName = new Map<string, ForecastMark>()
  for (const item of marks) {
    if (item.number > 0 && !byNumber.has(item.number)) byNumber.set(item.number, item.mark)
    const name = item.name.trim()
    if (name && !byName.has(name)) byName.set(name, item.mark)
  }
  return (horse: UpcomingHorse): ForecastMark | null =>
    (horse.number > 0 ? byNumber.get(horse.number) : undefined) ?? byName.get(horse.name.trim()) ?? null
}

const AXIS_MARKS: readonly ForecastMark[] = ["◎", "○", "▲", "☆"]
const FALLBACK_AXIS_MARKS: readonly ForecastMark[] = ["○", "▲", "☆"]
const PARTNER_MARKS: readonly ForecastMark[] = ["◎", "○", "▲", "☆", "△"]

function selectAiAxis(signals: Signal[]): Signal | null {
  const honmei = signals.find((item) => item.mark === "◎") ?? null
  if (honmei && !honmei.dangerPopular && !honmei.measuredDanger) return honmei
  for (const candidateMark of FALLBACK_AXIS_MARKS) {
    const nextAxis = signals.find((item) => item.mark === candidateMark && !item.measuredDanger)
    if (nextAxis) return nextAxis
  }
  return null
}

function selectAiPartners(head: Signal, signals: Signal[]): Signal[] {
  const isNewTreasure = (item: Signal) => item.isGradedPaceTreasure || item.isDirtOuterDebutTreasure
  // 買い目の相手馬は有印馬（◎ ○ ▲ ☆ △）のみに厳格限定し、無印馬プールからの穴埋めは行わない。
  return signals
    .filter(
      (item) =>
        item.key !== head.key &&
        !item.measuredDanger &&
        !item.completeMinefield &&
        item.mark !== null &&
        PARTNER_MARKS.includes(item.mark)
    )
    .sort((a, b) => {
      const aTop = a.mark === "◎" || a.mark === "○" ? 0 : 1
      const bTop = b.mark === "◎" || b.mark === "○" ? 0 : 1
      if (aTop !== bTop) return aTop - bTop
      if (aTop === 1) {
        const tDiff = Number(isNewTreasure(b)) - Number(isNewTreasure(a))
        if (tDiff !== 0) return tDiff
      }
      return (
        PARTNER_MARKS.indexOf(a.mark!) - PARTNER_MARKS.indexOf(b.mark!) ||
        b.aiProb - a.aiProb ||
        b.hotBadgeCount - a.hotBadgeCount ||
        a.horse.number - b.horse.number
      )
    })
}

type RoleFormationSlots = {
  honmei: Signal
  taikou: Signal | null
  sankaku: Signal | null
  hoshi: Signal | null
  delta: Signal | null
}

/**
 * 新・役割分担型印（◎○＝安定軸、▲＝狙い目・妙味馬、☆△＝期待値ヒモ穴）に対応する5枠を解決する。
 * 買い目に入る馬は有印馬（◎ ○ ▲ ☆ △）のみに厳格限定し、印不足時も無印馬で穴埋めしない。
 */
function resolveRoleFormationSlots(head: Signal, signals: Signal[]): RoleFormationSlots {
  const used = new Set<string>([head.key])
  const safePool = signals.filter(
    (sig) =>
      !used.has(sig.key) &&
      !sig.measuredDanger &&
      !sig.completeMinefield &&
      sig.modalColdCount <= 3 &&
      sig.horse.number > 0 &&
      sig.mark !== null &&
      PARTNER_MARKS.includes(sig.mark)
  )
  const pickByMarks = (preferred: readonly ForecastMark[]): Signal | null => {
    for (const m of preferred) {
      const found = safePool.find((sig) => !used.has(sig.key) && sig.mark === m)
      if (found) {
        used.add(found.key)
        return found
      }
    }
    return null
  }

  const taikou = pickByMarks(["○", "◎", "▲", "☆", "△"])
  const sankaku = pickByMarks(["▲", "☆", "△", "○"])
  const hoshi = pickByMarks(["☆", "△", "▲"])
  const delta = pickByMarks(["△", "☆"])
  return { honmei: head, taikou, sankaku, hoshi, delta }
}

export type TrioTrifectaDecision = {
  enabled: boolean
  reason: string
}

/**
 * 3連系（3連複F2/F3・厳選3連単6点）の積極提示／見送り判定：
 * ・見送り厳守（2連系・単複優先）：少頭数（7頭以下）、ダート1400m以下、堅め（低波乱）、大波乱（高波乱）
 * ・積極提示：中波乱、または（波乱度未確定時の）芝1400m以下・ダート1600m以上
 * ※波乱スイッチ発動時であっても、ここでの見送り判定はバイパスせず厳守する。
 */
export function resolveTrioTrifectaDecision(
  race: Pick<UpcomingRace, "surface" | "distance">,
  upsetTier?: "低波乱" | "中波乱" | "高波乱" | null,
  fieldCount?: number
): TrioTrifectaDecision {
  if (typeof fieldCount === "number" && fieldCount > 0 && fieldCount < TRIO_MIN_FIELD_SIZE) {
    return {
      enabled: false,
      reason: "少頭数（7頭以下）のため3連系見送り（2連系・単複優先）",
    }
  }
  if (race.surface === "ダート" && race.distance <= 1400) {
    return {
      enabled: false,
      reason: "ダート1400m以下は3着紛れが大きいため3連系見送り（2連系・単複優先）",
    }
  }
  if (upsetTier === "低波乱") {
    return {
      enabled: false,
      reason: "堅め決着想定のため3連系見送り（2連系・単複優先）",
    }
  }
  if (upsetTier === "高波乱") {
    return {
      enabled: false,
      reason: "大波乱想定のため3連系見送り（単複・ワイド優先）",
    }
  }
  if (
    upsetTier === "中波乱" ||
    (race.surface === "芝" && race.distance <= 1400) ||
    (race.surface === "ダート" && race.distance >= 1600)
  ) {
    return {
      enabled: true,
      reason: "3連複F2(3点)＋厳選3連単(6点)対象条件",
    }
  }
  return {
    enabled: false,
    reason: "3連系対象外条件のため2連系・単複優先",
  }
}

/**
 * 3連複フォーメーション生成：
 * ・通常（F2）：◎○ － ▲☆△（最大3点）
 * ・勝負レース（S/A評価・F3）：◎○－▲☆△(3点) ＋ ◎▲－☆△(2点) ＋ ○▲－☆△(2点)（最大7点・完全地雷排除）
 */
function buildRoleTrioTickets(head: Signal, signals: Signal[], expanded = false): StatTicket[] {
  if (head.horse.number <= 0) return []
  const { honmei, taikou, sankaku, hoshi, delta } = resolveRoleFormationSlots(head, signals)
  const tickets: StatTicket[] = []
  if (!taikou) return tickets
  const seen = new Set<string>()
  const pushTrio = (a: Signal | null, b: Signal | null, c: Signal | null) => {
    if (!a || !b || !c) return
    if (a.horse.number <= 0 || b.horse.number <= 0 || c.horse.number <= 0) return
    if (a.horse.number === b.horse.number || a.horse.number === c.horse.number || b.horse.number === c.horse.number) return
    const key = [a.horse.number, b.horse.number, c.horse.number].sort((x, y) => x - y).join("-")
    if (seen.has(key)) return
    seen.add(key)
    tickets.push({
      kind: "3連複",
      horses: [a.horse.number, b.horse.number, c.horse.number],
      text: `3連複 ${a.label}-${b.label}-${c.label}`,
    })
  }
  for (const t of [sankaku, hoshi, delta]) {
    pushTrio(honmei, taikou, t)
  }
  if (expanded) {
    for (const t of [hoshi, delta]) {
      pushTrio(honmei, sankaku, t)
      pushTrio(taikou, sankaku, t)
    }
  }
  return tickets
}

/**
 * 3連単フォーメーション生成（案T1+T2圧縮・見送り厳守）：
 * ・S評価鉄板軸の1着固定（T1）：◎ → ○▲ → ○▲☆△（最大6点）
 * ・S評価不在時は3連単を見送り（0点）。15点買いの膨張は廃止。
 */
function buildRoleTrifectaTickets(head: Signal, signals: Signal[]): StatTicket[] {
  if (head.horse.number <= 0) return []
  if (head.rank !== "S") return []
  const { honmei, taikou, sankaku, hoshi, delta } = resolveRoleFormationSlots(head, signals)
  const secondRow = [taikou, sankaku].filter((s): s is Signal => s !== null && s.horse.number > 0)
  const thirdRow = [taikou, sankaku, hoshi, delta].filter((s): s is Signal => s !== null && s.horse.number > 0)
  const tickets: StatTicket[] = []
  const seen = new Set<string>()
  const pushTrifecta = (f: Signal, s: Signal, t: Signal) => {
    if (tickets.length >= ROLE_TRIFECTA_T1_POINTS) return
    if (f.horse.number === s.horse.number || f.horse.number === t.horse.number || s.horse.number === t.horse.number) return
    const key = `${f.horse.number}>${s.horse.number}>${t.horse.number}`
    if (seen.has(key)) return
    seen.add(key)
    tickets.push({
      kind: "3連単",
      horses: [f.horse.number, s.horse.number, t.horse.number],
      text: `3連単 ${f.label}→${s.label}→${t.label}`,
    })
  }
  for (const s of secondRow) {
    for (const t of thirdRow) {
      pushTrifecta(honmei, s, t)
    }
  }
  return tickets
}

function resolvePairBranchContext(head: Signal, partners: Signal[]) {
  const validPartners = partners.filter((p) => p.horse.number > 0 && p.horse.number !== head.horse.number)
  const axis2 = validPartners.find((p) => p.mark === "○") ?? validPartners[0] ?? null
  const isCloseMatch =
    head.markScore !== null &&
    axis2 !== null &&
    axis2.markScore !== null &&
    head.markScore - axis2.markScore < PAIR_CLOSE_SCORE_DIFF_THRESHOLD
  const pool: Signal[] = [head]
  const seen = new Set<number>([head.horse.number])
  for (const p of validPartners) {
    if (!seen.has(p.horse.number)) {
      seen.add(p.horse.number)
      pool.push(p)
    }
  }
  return { validPartners, axis2, isCloseMatch, pool }
}

function buildQuinellaTickets(head: Signal, partners: Signal[], useTwoAxis: boolean): StatTicket[] {
  if (head.horse.number <= 0) return []
  const { validPartners, axis2, pool } = resolvePairBranchContext(head, partners)
  if (validPartners.length === 0) return []
  const tickets: StatTicket[] = []
  if (!useTwoAxis || !axis2) {
    for (const p of validPartners) {
      tickets.push({
        kind: "馬連",
        horses: [head.horse.number, p.horse.number],
        text: `馬連 ${head.label}-${p.label}`,
      })
    }
    return tickets
  }
  const seen = new Set<string>()
  for (const axis of [head, axis2]) {
    for (const target of pool) {
      if (axis.horse.number === target.horse.number) continue
      const key =
        axis.horse.number < target.horse.number
          ? `${axis.horse.number}-${target.horse.number}`
          : `${target.horse.number}-${axis.horse.number}`
      if (seen.has(key)) continue
      seen.add(key)
      tickets.push({
        kind: "馬連",
        horses: [axis.horse.number, target.horse.number],
        text: `馬連 ${axis.label}-${target.label}`,
      })
    }
  }
  return tickets
}

/**
 * 馬単買い目生成（案U1+U2準拠・無条件8点買い廃止）：
 * 1. 上位2頭（◎・○）の双方にS/A評価が不在の低信頼混戦、または低配当ガチガチ戦は見送り（0点）。
 * 2. ◎がS評価またはトップ騎手連対軸強化（isTopJockeyAxisBoost）かつスコア差大（8pt以上）は「◎1着固定 3点」。
 * 3. 接戦（スコア差8pt未満）または中波乱以上（中波乱・高波乱）の場合のみ「◎○折り返し 計4点（◎1着2点＋○1着2点）」。
 * 4. 上記いずれにも該当しない低期待値ケースは馬単見送り（0点）。
 */
function buildExactaTickets(
  head: Signal,
  partners: Signal[],
  isCloseMatch: boolean,
  upsetTier?: "低波乱" | "中波乱" | "高波乱" | null
): StatTicket[] {
  if (head.horse.number <= 0) return []
  const { validPartners, axis2 } = resolvePairBranchContext(head, partners)
  if (validPartners.length === 0) return []

  const isSA = (sig: Signal | null) => sig !== null && (sig.rank === "S" || sig.rank === "A")
  if (!isSA(head) && !isSA(axis2)) return []

  const headOdds = head.horse.winOdds
  const axis2Odds = axis2?.horse.winOdds ?? 0
  const isLowPayoutChalk =
    (upsetTier === "低波乱" && headOdds > 0 && headOdds < 2.5) ||
    (headOdds > 0 && headOdds < 1.8 && axis2Odds > 0 && axis2Odds < 4.0)
  if (isLowPayoutChalk) return []

  const tickets: StatTicket[] = []
  const seen = new Set<string>()
  const pushExacta = (first: Signal, second: Signal) => {
    if (first.horse.number === second.horse.number) return
    const key = `${first.horse.number}>${second.horse.number}`
    if (seen.has(key)) return
    seen.add(key)
    tickets.push({
      kind: "馬単",
      horses: [first.horse.number, second.horse.number],
      text: `馬単 ${first.label}→${second.label}`,
    })
  }

  // 案U1: ◎がS評価またはトップ騎手連対軸強化かつスコア差大 → ◎1着固定 3点
  if (!isCloseMatch && (head.rank === "S" || head.isTopJockeyAxisBoost)) {
    for (const p of validPartners.slice(0, EXACTA_FIXED_AXIS_POINTS)) {
      pushExacta(head, p)
    }
    return tickets
  }

  // 案U2: 接戦または中波乱以上 → ◎○折り返し 計4点（◎1着2点＋○1着2点）
  const isMidOrHighUpset = upsetTier === "中波乱" || upsetTier === "高波乱"
  if ((isCloseMatch || isMidOrHighUpset) && axis2) {
    for (const p of validPartners.slice(0, 2)) {
      pushExacta(head, p)
    }
    const revTargets = [head, ...validPartners.filter((p) => p.horse.number !== axis2.horse.number)].slice(0, 2)
    for (const target of revTargets) {
      if (tickets.length >= EXACTA_REVERSAL_POINTS) break
      pushExacta(axis2, target)
    }
    return tickets
  }

  return []
}

function buildGradedTickets(
  head: Signal,
  partnerPool: Signal[],
  signals: Signal[],
  trioDecision: TrioTrifectaDecision,
  isWinter: boolean,
  upsetTier?: "低波乱" | "中波乱" | "高波乱" | null
): StatTicket[] {
  if (head.horse.number <= 0) return []
  const partners = partnerPool.filter((p) => p.horse.number > 0 && p.horse.number !== head.horse.number).slice(0, 5)
  if (partners.length === 0) return []
  const tickets: StatTicket[] = []
  const { isCloseMatch } = resolvePairBranchContext(head, partners)

  // 単勝：◎（1点）
  tickets.push({
    kind: "単勝",
    horses: [head.horse.number],
    text: `単勝 ${head.label}`,
  })
  // 複勝：○（1点）
  const taikou = partners[0]!
  tickets.push({
    kind: "複勝",
    horses: [taikou.horse.number],
    text: `複勝 ${taikou.label}`,
  })
  // 馬連：冬は1頭軸流し固定、冬以外は1強/拮抗(8pt未満)分岐
  tickets.push(...buildQuinellaTickets(head, partners, !isWinter && isCloseMatch))
  // 馬単：案U1+U2圧縮（◎1着固定3点 ／ 接戦・中波乱以上◎○折り返し4点 ／ 低信頼混戦・ガチガチ見送り）
  tickets.push(...buildExactaTickets(head, partners, isCloseMatch, upsetTier))
  // 3連複F2(3点)＋厳選3連単(S評価鉄板軸1着固定6点)：見送り条件厳守
  if (trioDecision.enabled) {
    tickets.push(...buildRoleTrioTickets(head, signals))
    tickets.push(...buildRoleTrifectaTickets(head, signals))
  }
  return tickets
}

/**
 * 波乱スイッチ発動時・3連複中穴軸フォーメーション（7点枠）：
 * ・◎（人気馬）を1列目軸から外し、根拠ある中穴「▲・☆」を1・2列目の軸に据え、
 *   相手（3列目）に「○・◎・△」を配置（完全地雷・危険馬排除）。
 */
function buildUpsetReversalTrioTickets(head: Signal, signals: Signal[]): StatTicket[] {
  const { honmei, taikou, sankaku, hoshi, delta } = resolveRoleFormationSlots(head, signals)
  const midAxes = [sankaku, hoshi].filter((s): s is Signal => s !== null && s.horse.number > 0 && !s.completeMinefield && !s.measuredDanger)
  if (midAxes.length === 0) return buildRoleTrioTickets(head, signals, true)
  const col1 = midAxes
  const col2 = [...midAxes, ...(taikou && taikou.horse.number > 0 ? [taikou] : [])]
  const col3 = [taikou, honmei, delta].filter((s): s is Signal => s !== null && s.horse.number > 0 && !s.completeMinefield && !s.measuredDanger)
  const tickets: StatTicket[] = []
  const seen = new Set<string>()
  const pushTrio = (a: Signal, b: Signal, c: Signal) => {
    if (tickets.length >= ROLE_TRIO_F3_POINTS) return
    if (a.horse.number === b.horse.number || a.horse.number === c.horse.number || b.horse.number === c.horse.number) return
    const key = [a.horse.number, b.horse.number, c.horse.number].sort((x, y) => x - y).join("-")
    if (seen.has(key)) return
    seen.add(key)
    const ordered = [a, b, c]
    tickets.push({
      kind: "3連複",
      horses: ordered.map((s) => s.horse.number),
      text: `3連複 ${ordered.map((s) => s.label).join("-")}`,
    })
  }
  for (const a of col1) {
    for (const b of col2) {
      for (const c of col3) {
        pushTrio(a, b, c)
      }
    }
  }
  return tickets
}

/**
 * 波乱スイッチ発動時・3連単中穴頭逆転フォーメーション（厳選6点枠）：
 * ・見送り条件（resolveTrioTrifectaDecision）通過後のみ発動。
 * ・1着：▲・☆ ／ 2着：▲・☆・○・◎ ／ 3着：▲・☆・○・◎・△
 * ・全順列から期待値順（AI勝率×EV補正）に上位6点を抽出（15点買いの膨張を廃止）。
 */
function buildUpsetReversalTrifectaTickets(head: Signal, signals: Signal[]): StatTicket[] {
  const { honmei, taikou, sankaku, hoshi, delta } = resolveRoleFormationSlots(head, signals)
  const isOk = (s: Signal | null): s is Signal =>
    s !== null && s.horse.number > 0 && !s.completeMinefield && !s.measuredDanger
  const firstRow = [sankaku, hoshi].filter(isOk)
  if (firstRow.length === 0) return buildRoleTrifectaTickets(head, signals)
  const secondRow = [sankaku, hoshi, taikou, honmei].filter(isOk)
  const thirdRow = [sankaku, hoshi, taikou, honmei, delta].filter(isOk)
  const seen = new Set<string>()
  const scored: { ticket: StatTicket; score: number }[] = []
  const evScore = (s: Signal) => {
    const evVal = s.ev !== null && Number.isFinite(s.ev) ? Math.min(180, s.ev) : 80
    return Math.max(0.01, s.aiProb) * evVal
  }
  for (const f of firstRow) {
    for (const s of secondRow) {
      if (f.horse.number === s.horse.number) continue
      for (const t of thirdRow) {
        if (t.horse.number === f.horse.number || t.horse.number === s.horse.number) continue
        const key = `${f.horse.number}>${s.horse.number}>${t.horse.number}`
        if (seen.has(key)) continue
        seen.add(key)
        scored.push({
          ticket: {
            kind: "3連単",
            horses: [f.horse.number, s.horse.number, t.horse.number],
            text: `3連単 ${f.label}→${s.label}→${t.label}`,
          },
          score: evScore(f) * 2.0 + evScore(s) * 1.2 + evScore(t),
        })
      }
    }
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, ROLE_TRIFECTA_T2_POINTS).map((item) => item.ticket)
}

function buildAiPlanFromAxis(
  head: Signal | null,
  signals: Signal[],
  aiTitle: string,
  aiTarget: number,
  graded: boolean,
  trioDecision: TrioTrifectaDecision,
  isWinter: boolean,
  pocketNote = "",
  pure15WinPick: Signal | null = null,
  battleGrade: BattleRaceGrade = "B",
  battleReasons: readonly string[] = [],
  upsetSwitch?: UpsetSwitchResult | null,
  upsetTier?: "低波乱" | "中波乱" | "高波乱" | null
): StatPlanView {
  if (head === null) {
    return emptyPlan("ai", aiTitle, "軸にできる印馬がいないため見送り")
  }
  const prependPure15Win = (baseTickets: StatTicket[]) => {
    if (!pure15WinPick || pure15WinPick.horse.number <= 0) return baseTickets
    const hasAlready = baseTickets.some(
      (t) => t.kind === "単勝" && t.horses.length === 1 && t.horses[0] === pure15WinPick.horse.number
    )
    if (hasAlready) return baseTickets
    const winTicket: StatTicket = {
      kind: "単勝",
      horses: [pure15WinPick.horse.number],
      text: `単勝 ${pure15WinPick.label}`,
    }
    return [winTicket, ...baseTickets]
  }
  const partnerPool = selectAiPartners(head, signals)
  if (graded) {
    // 重賞（GI・GII・GIII）専用：単勝1・複勝1・馬連流し5・馬単流し5 ＋ 統一3連複(F2/F3) ＋ 統一3連単(T1)
    const gradedPartners: Signal[] = []
    const usedKeys = new Set<string>([head.key])
    const addCandidate = (sig: Signal) => {
      if (gradedPartners.length >= 5) return
      if (usedKeys.has(sig.key) || sig.measuredDanger || sig.horse.number <= 0) return
      usedKeys.add(sig.key)
      gradedPartners.push(sig)
    }
    for (const sig of partnerPool) addCandidate(sig)
    for (const sig of signals) {
      if (sig.mark === "×") addCandidate(sig)
    }
    const topFivePartners = gradedPartners.slice(0, 5)
    const tickets = buildGradedTickets(head, topFivePartners, signals, trioDecision, isWinter, upsetTier)
    const lines = planLines(tickets)
    if (tickets.length >= 2 && lines.length > 1) {
      const treasureNotes: string[] = []
      for (const sig of [head, ...topFivePartners]) {
        if (sig.isGradedPaceTreasure) {
          treasureNotes.push(`${GRADED_PACE_TREASURE_KENKON_TAG}${sig.horse.number}番${sig.horse.name}`)
        } else if (sig.isDirtOuterDebutTreasure) {
          treasureNotes.push(`${DIRT_OUTER_DEBUT_KENKON_TAG}${sig.horse.number}番${sig.horse.name}`)
        }
      }
      const exactaCnt = tickets.filter((t) => t.kind === "馬単").length
      const trioCnt = tickets.filter((t) => t.kind === "3連複").length
      const trifectaCnt = tickets.filter((t) => t.kind === "3連単").length
      const exactaLabel = exactaCnt > 0 ? `・馬単${exactaCnt}` : ""
      const trioLabel = trioDecision.enabled
        ? `・3連複${trioCnt}${trifectaCnt > 0 ? `・3連単${trifectaCnt}` : "・3連単見送り"}`
        : `（${trioDecision.reason}）`
      const baseLabel =
        pocketNote
          ? pocketNote
          : head.ev !== null && head.ev >= 100
            ? `【重賞EV100%超・単勝期待値特化軸】重賞専用構成（単勝1・複勝1・馬連5${exactaLabel}${trioLabel}）`
            : `重賞専用構成（単勝1・複勝1・馬連5${exactaLabel}${trioLabel}）`
      const evLabel = treasureNotes.length > 0 ? `${treasureNotes.join(" ／ ")} ／ ${baseLabel}` : baseLabel
      return {
        id: "ai",
        title: aiTitle,
        active: true,
        summary: evLabel,
        lines,
        tickets,
        pointCount: tickets.length,
      }
    }
    return emptyPlan("ai", aiTitle, "買い目を組めませんでした")
  }
  const maxPartners = Math.min(partnerPool.length, Math.max(0, Math.floor((aiTarget - 2) / 2)))
  const normalPartners = partnerPool
    .filter((p) => p.horse.number > 0 && p.horse.number !== head.horse.number)
    .slice(0, maxPartners)
  const baseTickets: StatTicket[] = []
  if (head.horse.number > 0) {
    baseTickets.push({ kind: "単勝", horses: [head.horse.number], text: `単勝 ${head.label}` })
    baseTickets.push({ kind: "複勝", horses: [head.horse.number], text: `複勝 ${head.label}` })
    const { isCloseMatch } = resolvePairBranchContext(head, normalPartners)
    // ワイド：全季節・現行どおり軸1の1頭軸流し固定
    for (const p of normalPartners) {
      baseTickets.push({
        kind: "ワイド",
        horses: [head.horse.number, p.horse.number],
        text: `ワイド ${head.label}-${p.label}`,
      })
    }
    // 馬連：冬は1頭軸流し固定、冬以外は1強/拮抗(8pt未満)分岐
    baseTickets.push(...buildQuinellaTickets(head, normalPartners, !isWinter && isCloseMatch))
    // 馬単：案U1+U2圧縮（◎1着固定3点 ／ 接戦・中波乱以上◎○折り返し4点 ／ 低信頼混戦・ガチガチ見送り）
    const exactaPartners = partnerPool.filter((p) => p.horse.number > 0 && p.horse.number !== head.horse.number)
    baseTickets.push(...buildExactaTickets(head, exactaPartners, isCloseMatch, upsetTier))
  }
  const expanded = battleGrade === "S" || battleGrade === "A"
  const upsetActive = Boolean(upsetSwitch?.active)
  // 案T1+T2-見送り厳守：upsetSwitch発動時であっても resolveTrioTrifectaDecision の見送り条件をバイパスしない
  const roleTrio = !trioDecision.enabled
    ? []
    : upsetActive
      ? buildUpsetReversalTrioTickets(head, signals)
      : buildRoleTrioTickets(head, signals, expanded)
  const roleTrifecta = !trioDecision.enabled
    ? []
    : upsetActive
      ? buildUpsetReversalTrifectaTickets(head, signals)
      : buildRoleTrifectaTickets(head, signals)
  const tickets = [...prependPure15Win(baseTickets), ...roleTrio, ...roleTrifecta]
  const lines = planLines(tickets)
  if (tickets.length >= 2 && lines.length > 1) {
    const includedNums = new Set(tickets.flatMap((t) => t.horses))
    const treasureNotes = signals
      .filter((sig) => includedNums.has(sig.horse.number) && (sig.isGradedPaceTreasure || sig.isDirtOuterDebutTreasure))
      .map((sig) =>
        sig.isDirtOuterDebutTreasure
          ? `${DIRT_OUTER_DEBUT_KENKON_TAG}${sig.horse.number}番${sig.horse.name}`
          : `${GRADED_PACE_TREASURE_KENKON_TAG}${sig.horse.number}番${sig.horse.name}`
      )
    const upsetNote = upsetActive && upsetSwitch && trioDecision.enabled
      ? `【波乱スイッチ発動・中穴▲☆逆転フォーメーション】不安(${upsetSwitch.favAnxietyReasons[0] ?? ""})×根拠(${upsetSwitch.midHoleEvidenceReasons[0] ?? ""})`
      : ""
    const battleNote =
      expanded && battleReasons.length > 0
        ? `【勝負レース${battleGrade}評価】${battleReasons.slice(0, 2).join("・")}`
        : ""
    const trioSkipNote = trioDecision.enabled ? "" : trioDecision.reason
    const summaryText = [upsetNote, battleNote, treasureNotes.join(" ／ "), pocketNote, trioSkipNote].filter(Boolean).join(" ／ ")
    return {
      id: "ai",
      title: aiTitle,
      active: true,
      summary: summaryText,
      lines,
      tickets,
      pointCount: tickets.length,
    }
  }
  return emptyPlan("ai", aiTitle, "買い目を組めませんでした")
}

/**
 * 出力前自動検閲ガード（アサーション・強制矯正）。
 * 1. 重賞レース（G1〜G3）は必ず重賞専用プランとして判定・タイトル付与する。
 * 2. 通常・重賞プランの軸馬は必ず有効な印馬（◎・○・▲・☆）であることを保証する。
 * 3. 通常・重賞プランの軸・相手に危険条件該当馬（3/14以上 OR 騎手枠脚質危険）が1頭も含まれないことを保証する。
 */
function guardStatBoardOutput(
  board: StatBoard,
  signals: Signal[],
  race: UpcomingRace,
  aiTarget: number,
  trioDecision: TrioTrifectaDecision,
  isWinter: boolean,
  upsetTier?: "低波乱" | "中波乱" | "高波乱" | null
): StatBoard {
  if (board.dataPass?.on) {
    return {
      ...board,
      graded: false,
      aiPlan: emptyPlan("ai", "【データ見送りレース（印・買い目なし）】", board.dataPass.reason),
    }
  }
  if (board.gradedStatPass?.on) {
    return {
      ...board,
      graded: true,
      aiPlan: emptyPlan("ai", "【重賞・統計見送り（参考印のみ公開）】", board.gradedStatPass.reason),
    }
  }
  const gradeInfo = resolveGraded(race)
  const expectedGraded = gradeInfo !== null
  const expectedTitle = gradeInfo
    ? `【重賞専用プラン】${gradeInfo.label}`
    : "【AI推奨・最適買い目プラン】"

  let aiPlan = board.aiPlan
  let graded = board.graded
  let needsRebuild = false

  if (graded !== expectedGraded) {
    graded = expectedGraded
    needsRebuild = true
  }
  if (aiPlan.title !== expectedTitle) {
    aiPlan = { ...aiPlan, title: expectedTitle }
  }

  if (aiPlan.active) {
    const byNumber = new Map<number, Signal>()
    for (const signal of signals) {
      if (signal.horse.number > 0) byNumber.set(signal.horse.number, signal)
    }
    const wideAxes = new Set<number>()
    const pairAxes = new Set<number>()
    const allNumbers = new Set<number>()
    for (const ticket of aiPlan.tickets) {
      if (ticket.horses.length > 0) {
        if (ticket.kind === "ワイド") {
          wideAxes.add(ticket.horses[0]!)
        } else if (ticket.kind === "馬連" || ticket.kind === "馬単") {
          pairAxes.add(ticket.horses[0]!)
        }
      }
      for (const num of ticket.horses) allNumbers.add(num)
    }
    const axisNumbers = pairAxes.size > 0 ? pairAxes : wideAxes
    if (axisNumbers.size === 0) {
      for (const ticket of aiPlan.tickets) {
        if (ticket.horses.length > 0) axisNumbers.add(ticket.horses[0]!)
      }
    }

    const expectedAxis = selectAiAxis(signals)
    const wideAxisInvalid =
      wideAxes.size > 0 && (wideAxes.size !== 1 || !expectedAxis || !wideAxes.has(expectedAxis.horse.number))
    if (
      wideAxisInvalid ||
      axisNumbers.size < 1 ||
      axisNumbers.size > 2 ||
      !expectedAxis ||
      !axisNumbers.has(expectedAxis.horse.number)
    ) {
      needsRebuild = true
    } else {
      for (const axisNum of axisNumbers) {
        const axisSignal = byNumber.get(axisNum)
        if (
          !axisSignal ||
          axisSignal.mark === null ||
          !AXIS_MARKS.includes(axisSignal.mark) ||
          axisSignal.measuredDanger ||
          (axisSignal.mark === "◎" && axisSignal.dangerPopular)
        ) {
          needsRebuild = true
          break
        }
      }
    }

    if (!needsRebuild) {
      for (const num of allNumbers) {
        const sig = byNumber.get(num)
        const markAllowed =
          sig !== undefined &&
          sig.mark !== null &&
          (PARTNER_MARKS.includes(sig.mark) || (expectedGraded && sig.mark === "×"))
        if (!sig || sig.measuredDanger || sig.completeMinefield || !markAllowed) {
          needsRebuild = true
          break
        }
      }
    }
  }

  if (needsRebuild) {
    const safeAxis = selectAiAxis(signals)
    const safeTarget = pointTarget(signals.length, expectedGraded ? "graded" : "normal")
    aiPlan = buildAiPlanFromAxis(
      safeAxis,
      signals,
      expectedTitle,
      Math.min(aiTarget, safeTarget),
      expectedGraded,
      trioDecision,
      isWinter,
      "",
      null,
      board.battleGrade ?? "B",
      board.battleReasons ?? [],
      board.upsetSwitch,
      upsetTier
    )
  }

  const guardedBoard: StatBoard = {
    ...board,
    graded: expectedGraded,
    aiPlan,
  }
  return applyV2027FinalExitGate(guardedBoard, signals, race)
}

/**
 * 2027統合最終案・最終見送りゲート（出口ロック）。
 * 一度見送りとなった券種・レースが後続処理で復活しないよう、guardStatBoardOutputの最終出口で厳格適用する。
 */
function isNonTop14Tennori(horse: UpcomingHorse): boolean {
  const curKey = jockeyCanonicalKey(horse.jockey)
  if (!curKey || TARGET5_TOP_JOCKEY_CANONICAL_KEYS.has(curKey)) return false
  if (horse.rideStreak === "テン乗り") return true
  if (Array.isArray(horse.priorJockeys) && horse.priorJockeys.length > 0) {
    return !horse.priorJockeys.some((j) => jockeyCanonicalKey(j) === curKey)
  }
  return false
}

function isKenkonFavUnstable(sig: Signal): boolean {
  return (
    sig.modalColdCount >= 2 ||
    sig.dangerPopular ||
    sig.completeMinefield ||
    sig.measuredDanger ||
    isNonTop14Tennori(sig.horse)
  )
}

/**
 * 【乾坤一擲】1・2番人気切り・3連複12点（1,200円）の判定およびフォーメーション生成。
 * 発動条件（すべて必須）：
 * 1. 平地（芝・ダート）かつ新馬・障害以外
 * 2. 14頭立て以上
 * 3. 1番人気単勝オッズ 3.5倍以上
 * 4. 1番人気・2番人気がともに「危険人気馬（注意2軸以上）」または「非トップ14名へのテン乗り」
 * 5. 「ハンデ戦・牝馬限定戦・ローカル6場（札幌・函館・福島・新潟・中京・小倉）」のいずれか
 * 買い目構成（計12点）：
 * ・1列目：3〜6人気の評価最上位1頭
 * ・2列目：1列目を除く3〜8人気の評価上位3頭
 * ・3列目：2列目の3頭＋9〜13人気の評価上位3頭（計6頭）
 */
function buildKenkon12TrioPlan(
  race: UpcomingRace,
  signals: Signal[]
): { active: boolean; reasons: string[]; tickets: StatTicket[] } {
  if (isMaidenOrJumpRace(race) || (race.surface !== "芝" && race.surface !== "ダート")) {
    return { active: false, reasons: [], tickets: [] }
  }
  const activeHorses = race.horses.filter((h) => !h.scratched)
  if (activeHorses.length < V2027_KENKON_MIN_FIELD_SIZE) {
    return { active: false, reasons: [], tickets: [] }
  }
  const fav1 = signals.find((s) => s.horse.popularity === 1)
  const fav2 = signals.find((s) => s.horse.popularity === 2)
  if (!fav1 || !fav2) {
    return { active: false, reasons: [], tickets: [] }
  }
  if (!Number.isFinite(fav1.horse.winOdds) || fav1.horse.winOdds < V2027_KENKON_MIN_FAV1_ODDS) {
    return { active: false, reasons: [], tickets: [] }
  }
  if (!isKenkonFavUnstable(fav1) || !isKenkonFavUnstable(fav2)) {
    return { active: false, reasons: [], tickets: [] }
  }

  const condText = `${race.raceCondition ?? ""} ${race.raceName ?? ""}`
  const isHandicap = condText.includes("ハンデ")
  const isFillyOnly = !inferIsMixedRace(race, race.kigoCode)
  const isLocalSix = LOCAL_SIX_VENUES.has(race.venue)
  const stageReasons: string[] = []
  if (isHandicap) stageReasons.push("ハンデ戦")
  if (isFillyOnly) stageReasons.push("牝馬限定戦")
  if (isLocalSix) stageReasons.push(`ローカル6場(${race.venue})`)
  if (stageReasons.length === 0) {
    return { active: false, reasons: [], tickets: [] }
  }

  const ranked = [...signals]
    .filter((s) => s.horse.number > 0 && s.horse.popularity >= 3)
    .sort((a, b) => (b.markScore ?? -1) - (a.markScore ?? -1) || b.aiProb - a.aiProb || a.horse.number - b.horse.number)

  const col1 = ranked.find((s) => s.horse.popularity >= 3 && s.horse.popularity <= 6) ?? null
  if (!col1) {
    return { active: false, reasons: [], tickets: [] }
  }
  const col2 = ranked
    .filter((s) => s.horse.number !== col1.horse.number && s.horse.popularity >= 3 && s.horse.popularity <= 8)
    .slice(0, 3)
  if (col2.length < 2) {
    return { active: false, reasons: [], tickets: [] }
  }
  const col2Set = new Set(col2.map((s) => s.horse.number))
  const longshots = ranked
    .filter(
      (s) =>
        s.horse.number !== col1.horse.number &&
        !col2Set.has(s.horse.number) &&
        s.horse.popularity >= 9 &&
        s.horse.popularity <= 13
    )
    .slice(0, 3)
  const col3 = [...col2, ...longshots]

  const tickets: StatTicket[] = []
  const seen = new Set<string>()
  for (const b of col2) {
    for (const c of col3) {
      if (tickets.length >= V2027_KENKON_TRIO_MAX_POINTS) break
      const n1 = col1.horse.number
      const n2 = b.horse.number
      const n3 = c.horse.number
      if (n1 === n2 || n1 === n3 || n2 === n3) continue
      const sorted = [n1, n2, n3].sort((x, y) => x - y)
      const key = `${sorted[0]}-${sorted[1]}-${sorted[2]}`
      if (seen.has(key)) continue
      seen.add(key)
      tickets.push({
        kind: "3連複",
        horses: [n1, n2, n3],
        text: `3連複 ${col1.label}-${b.label}-${c.label}`,
      })
    }
  }

  if (tickets.length === 0) {
    return { active: false, reasons: [], tickets: [] }
  }

  const reasons = [
    `${activeHorses.length}頭立て・1人気${fav1.horse.winOdds.toFixed(1)}倍`,
    "1・2人気ともに不安定（注意2軸以上／非トップ14テン乗り）",
    stageReasons.join("・"),
  ]
  return { active: true, reasons, tickets }
}

function isTop14JockeySwitch(sig: Signal): boolean {
  if (sig.isTopJockeyAxisBoost) return true
  const curKey = jockeyCanonicalKey(sig.horse.jockey)
  if (!curKey || !TARGET5_TOP_JOCKEY_CANONICAL_KEYS.has(curKey)) return false
  const prevJockey =
    sig.horse.prevJockey ??
    sig.horse.careerHistory?.prev?.jockey ??
    (Array.isArray(sig.horse.priorJockeys) && sig.horse.priorJockeys.length > 0 ? sig.horse.priorJockeys[0] : null)
  if (prevJockey) {
    return isTarget5TopJockeyUpgrade(sig.horse.jockey, prevJockey)
  }
  return sig.horse.rideStreak === "テン乗り"
}

/**
 * 2027年開幕最終ロジック・過去5年検証回収率100%超え全券種限定 出口ゲート。
 * 1. 単勝（1点）：重賞 × ◎単勝4.0倍以上（4.0〜15.0倍・5.0倍以上） → ◎ 単勝1点
 * 2. ワイド（1〜2点）：
 *    ・◎単勝8.0〜30.0倍 ×（◎前走逃げ先行 または ◎AI勝率1位） → ◎－○（1点）
 *    ・芝短距離（1400m以下） × 1・2人気とも不安（危険人気馬または非トップ14名テン乗り） → ◎－▲☆（2点）
 * 3. 馬連（3点）：重賞 ×（◎単勝5.0〜20.0倍 または ハンデ戦・牝馬限定戦・ローカル6場） → ◎－○▲☆（3点）
 * 4. 馬単（1着固定3点）：
 *    ・重賞 × ◎単勝5.0〜20.0倍 → ◎ → ○▲☆（3点）
 *    ・平場・特別含む：◎単勝8.0〜30.0倍 × ◎トップ14騎手乗り替わり → ◎ → ○▲☆（3点）
 * 5. 3連複（12点・3点）：
 *    ・乾坤一擲12点（平場・特別 × 14頭以上 × 1人気3.5倍以上 × 1・2人気とも不安 × ハンデ／牝馬限定／ローカル6場）
 *    ・3点圧縮（◎単勝5.0〜20.0倍 × ◎新ファクター該当） → ◎－○－▲☆△（3点）
 * 6. 3連単：自動買い目は出力しない。
 */
function applyV2027FinalExitGate(board: StatBoard, signals: Signal[], race: UpcomingRace): StatBoard {
  if (board.dataPass?.on || board.gradedStatPass?.on) {
    return board
  }

  if (board.graded && isTurfHeavyFullPassRace(race)) {
    return {
      ...board,
      kenkonTrio12: { active: false, reasons: [] },
      aiPlan: emptyPlan("ai", board.aiPlan.title, "芝・重不良のため全頭評価・見送り"),
    }
  }

  const axis = selectAiAxis(signals)
  const slots = axis ? resolveRoleFormationSlots(axis, signals) : null
  const head = slots?.honmei ?? null
  const taikou = slots?.taikou ?? null
  const sankaku = slots?.sankaku ?? null
  const hoshi = slots?.hoshi ?? null
  const delta = slots?.delta ?? null
  const headOdds = head && Number.isFinite(head.horse.winOdds) ? head.horse.winOdds : 0
  const maxAiProb = signals.reduce((m, s) => (Number.isFinite(s.aiProb) && s.aiProb > m ? s.aiProb : m), 0)
  const headIsAiRank1 = Boolean(head && maxAiProb > 0 && head.aiProb >= maxAiProb - 1e-9)
  const headIsFront = Boolean(head && (head.horse.runningStyle === "逃げ" || head.horse.runningStyle === "先行"))

  const fav1 = signals.find((s) => s.horse.popularity === 1) ?? null
  const fav2 = signals.find((s) => s.horse.popularity === 2) ?? null
  const bothFavUnstable = Boolean(fav1 && fav2 && isKenkonFavUnstable(fav1) && isKenkonFavUnstable(fav2))

  const condText = `${race.raceCondition ?? ""} ${race.raceName ?? ""}`
  const isHandicap = condText.includes("ハンデ")
  const isFillyOnly = !inferIsMixedRace(race, race.kigoCode)
  const isLocalSix = LOCAL_SIX_VENUES.has(race.venue)
  const isSpecialStage = isHandicap || isFillyOnly || isLocalSix

  const tickets: StatTicket[] = []
  const ruleNotes: string[] = []
  const seenKeys = new Set<string>()
  const pushUnique = (ticket: StatTicket) => {
    if (ticket.horses.length === 0 || ticket.horses.some((n) => n <= 0)) return
    const ordered = ticket.kind === "馬単" || ticket.kind === "3連単"
    const keyNums = ordered ? ticket.horses.join(">") : [...ticket.horses].sort((a, b) => a - b).join("-")
    const key = `${ticket.kind}:${keyNums}`
    if (seenKeys.has(key)) return
    seenKeys.add(key)
    tickets.push(ticket)
  }

  const top3Partners = [taikou, sankaku, hoshi].filter(
    (s): s is Signal => s !== null && s.horse.number > 0 && (!head || s.horse.number !== head.horse.number)
  )

  // 1. 単勝（1点）：重賞 × ◎単勝4.0倍以上（4.0〜15.0倍・5.0倍以上）
  if (board.graded && head && head.horse.number > 0 && headOdds >= 4.0) {
    pushUnique({
      kind: "単勝",
      horses: [head.horse.number],
      text: `単勝 ${head.label}`,
    })
    ruleNotes.push("重賞単勝1点")
  }

  // 2. ワイド（1〜2点）
  if (head && head.horse.number > 0) {
    // 2A. ◎単勝8.0〜30.0倍 ×（◎前走逃げ先行 または ◎AI勝率1位） → ◎－○（1点）
    if (taikou && headOdds >= 8.0 && headOdds <= 30.0 && (headIsFront || headIsAiRank1)) {
      pushUnique({
        kind: "ワイド",
        horses: [head.horse.number, taikou.horse.number],
        text: `ワイド ${head.label}-${taikou.label}`,
      })
      ruleNotes.push("中穴ワイド1点")
    }
    // 2B. 芝短距離（1400m以下） × 1・2人気とも不安 → ◎－▲☆（2点）
    if (race.surface === "芝" && race.distance <= 1400 && bothFavUnstable) {
      const targets = [sankaku, hoshi].filter(
        (s): s is Signal => s !== null && s.horse.number > 0 && s.horse.number !== head.horse.number
      )
      if (targets.length > 0) {
        for (const t of targets) {
          pushUnique({
            kind: "ワイド",
            horses: [head.horse.number, t.horse.number],
            text: `ワイド ${head.label}-${t.label}`,
          })
        }
        ruleNotes.push("芝短距離波乱ワイド2点")
      }
    }
  }

  // 3. 馬連（3点）：重賞 ×（◎単勝5.0〜20.0倍 または ハンデ戦・牝馬限定戦・ローカル6場） → ◎－○▲☆（3点）
  if (board.graded && head && head.horse.number > 0 && top3Partners.length > 0) {
    if ((headOdds >= 5.0 && headOdds <= 20.0) || isSpecialStage) {
      for (const p of top3Partners) {
        pushUnique({
          kind: "馬連",
          horses: [head.horse.number, p.horse.number],
          text: `馬連 ${head.label}-${p.label}`,
        })
      }
      ruleNotes.push("重賞馬連3点")
    }
  }

  // 4. 馬単（1着固定3点）
  if (head && head.horse.number > 0 && top3Partners.length > 0) {
    const hitGradedExacta = board.graded && headOdds >= 5.0 && headOdds <= 20.0
    const hitTop14SwitchExacta = headOdds >= 8.0 && headOdds <= 30.0 && isTop14JockeySwitch(head)
    if (hitGradedExacta || hitTop14SwitchExacta) {
      for (const p of top3Partners) {
        pushUnique({
          kind: "馬単",
          horses: [head.horse.number, p.horse.number],
          text: `馬単 ${head.label}→${p.label}`,
        })
      }
      ruleNotes.push(hitGradedExacta ? "重賞馬単1着固定3点" : "トップ14騎手替わり馬単3点")
    }
  }

  // 5. 3連複（12点・3点）
  let kenkonResult: { active: boolean; reasons: string[]; tickets: StatTicket[] } = {
    active: false,
    reasons: [],
    tickets: [],
  }
  // 5A. 乾坤一擲12点（平場・特別）
  if (!board.graded) {
    kenkonResult = buildKenkon12TrioPlan(race, signals)
    if (kenkonResult.active && kenkonResult.tickets.length > 0) {
      for (const kt of kenkonResult.tickets) {
        pushUnique(kt)
      }
      ruleNotes.push(`乾坤一擲3連複12点(${kenkonResult.reasons.join("・")})`)
    }
  }
  // 5B. 3点圧縮（◎単勝5.0〜20.0倍 × ◎新ファクター該当） → ◎－○－▲☆△（3点）
  if (head && taikou && headOdds >= 5.0 && headOdds <= 20.0 && Boolean(head.v2027?.hasAnyNewFactor100)) {
    const thirdTargets = [sankaku, hoshi, delta].filter(
      (s): s is Signal =>
        s !== null &&
        s.horse.number > 0 &&
        s.horse.number !== head.horse.number &&
        s.horse.number !== taikou.horse.number
    )
    if (thirdTargets.length > 0) {
      for (const t of thirdTargets) {
        pushUnique({
          kind: "3連複",
          horses: [head.horse.number, taikou.horse.number, t.horse.number],
          text: `3連複 ${head.label}-${taikou.label}-${t.label}`,
        })
      }
      ruleNotes.push("お宝3連複3点圧縮")
    }
  }

  // 6. 3連単は自動出力しない（念のため最終フィルタ）
  const safeTickets = tickets.filter((t) => t.kind !== "3連単")
  const finalLines = planLines(safeTickets)

  if (safeTickets.length === 0 || finalLines.length === 0) {
    return {
      ...board,
      kenkonTrio12: { active: false, reasons: [] },
      aiPlan: emptyPlan(
        "ai",
        board.aiPlan.title,
        "全頭評価・見送り（過去5年統計の期待値100%超え買い目条件に未達のため買い目なし）"
      ),
    }
  }

  const finalTitle =
    !board.graded && kenkonResult.active && safeTickets.every((t) => t.kind === "3連複")
      ? "【AI推奨・乾坤一擲3連複12点】"
      : board.aiPlan.title

  return {
    ...board,
    kenkonTrio12: kenkonResult.active ? { active: true, reasons: kenkonResult.reasons } : { active: false, reasons: [] },
    aiPlan: {
      ...board.aiPlan,
      title: finalTitle,
      active: true,
      summary: `【回収率100%超え限定出力】${ruleNotes.join(" ／ ")}`,
      tickets: safeTickets,
      lines: finalLines,
      pointCount: safeTickets.length,
    },
  }
}

function expectedRoi(prob: number, odds: number) {
  if (!Number.isFinite(prob) || prob <= 0 || !Number.isFinite(odds) || odds <= 0) return null
  return Math.round(prob * 100 * odds)
}

function emptyPlan(id: "ai", title: string, summary: string): StatPlanView {
  return { id, title, active: false, summary, lines: [], tickets: [], pointCount: 0 }
}

function ticketCount(axisCount: number, partners: number, trio: boolean) {
  const pairs = (axisCount >= 2 ? 1 : 0) + axisCount * partners
  const trioPoints = trio && partners >= 2 ? (partners * (partners - 1)) / 2 : 0
  return axisCount * 2 + pairs * 2 + trioPoints
}

function horseLabel(horse: Pick<UpcomingHorse, "number" | "name">) {
  return horse.number > 0 ? String(horse.number) : horse.name
}

function buildTickets(axes: Signal[], partners: Signal[], trio: boolean): StatTicket[] {
  const tickets: StatTicket[] = []
  for (const axis of axes) {
    tickets.push({ kind: "単勝", horses: axis.horse.number > 0 ? [axis.horse.number] : [], text: `単勝 ${axis.label}` })
  }
  for (const axis of axes) {
    tickets.push({ kind: "複勝", horses: axis.horse.number > 0 ? [axis.horse.number] : [], text: `複勝 ${axis.label}` })
  }
  const pairs: [Signal, Signal][] = []
  if (axes.length >= 2) pairs.push([axes[0]!, axes[1]!])
  for (const axis of axes) {
    for (const partner of partners) {
      if (partner.key === axis.key) continue
      pairs.push([axis, partner])
    }
  }
  for (const [left, right] of pairs) {
    const nums = [left.horse.number, right.horse.number].filter((num) => num > 0)
    tickets.push({
      kind: "馬連",
      horses: nums.length === 2 ? nums : [],
      text: `馬連 ${left.label}-${right.label}`,
    })
  }
  for (const [left, right] of pairs) {
    const nums = [left.horse.number, right.horse.number].filter((num) => num > 0)
    tickets.push({
      kind: "ワイド",
      horses: nums.length === 2 ? nums : [],
      text: `ワイド ${left.label}-${right.label}`,
    })
  }
  if (trio && axes.length >= 1 && partners.length >= 2) {
    const head = axes[0]!
    for (let i = 0; i < partners.length; i += 1) {
      for (let j = i + 1; j < partners.length; j += 1) {
        const a = partners[i]!
        const b = partners[j]!
        const nums = [head.horse.number, a.horse.number, b.horse.number].filter((num) => num > 0)
        tickets.push({
          kind: "3連複",
          horses: nums.length === 3 ? nums : [],
          text: `3連複 ${head.label}-${a.label}-${b.label}`,
        })
      }
    }
  }
  return tickets
}

function fitTickets(axes: Signal[], pool: Signal[], target: number, allowTrio: boolean) {
  let best: StatTicket[] = []
  let bestCount = -1
  const trioOptions = allowTrio ? [false, true] : [false]
  for (let count = 0; count <= pool.length; count += 1) {
    for (const trio of trioOptions) {
      const points = ticketCount(axes.length, count, trio)
      if (points > target || points < axes.length * 2) continue
      if (points < bestCount) continue
      const tickets = buildTickets(axes, pool.slice(0, count), trio)
      if (tickets.length !== points) continue
      best = tickets
      bestCount = points
    }
  }
  return best
}

function planLines(tickets: StatTicket[]) {
  return formatStatTicketLines(tickets)
}

function pointTarget(field: number, mode: "normal" | "graded") {
  if (mode === "graded") {
    return 6
  }
  if (field >= 16) return 10
  if (field >= 13) return 8
  return 6
}

export function buildStatBoard(
  race: UpcomingRace,
  evalByKey: Record<string, EvalSnap>,
  ai: RaceAiPredictionBundle | null,
  materials: StatMaterials,
  marks: MarkPick[] = []
): StatBoard {
  const maidenOrJump = isMaidenOrJumpRace(race)
  const gradeInfo = maidenOrJump ? null : resolveGraded(race)
  const graded = gradeInfo !== null
  const aiTitle = gradeInfo ? `【重賞専用プラン】${gradeInfo.label}` : "【AI推奨・最適買い目プラン】"
  const classKey = raceClassKey(race)
  const band = distanceBand(race.distance)
  const baseline = maidenOrJump
    ? {
        value: null,
        races: 0,
        source: "skipped" as const,
        label: "新馬戦・障害戦は基準指数対象外",
      }
    : resolveCourseBaseline(race, classKey, band, materials)

  const active = race.horses.filter((horse) => !horse.scratched)
  const pasts = new Map(
    active.map((horse) => [
      horseIdentityKey(horse),
      horsePast(materials.startsByHorse[compactName(horse.name)], race.surface, materials.startsLoaded),
    ])
  )
  const rankedSpeeds = active
    .map((horse) => ({ key: horseIdentityKey(horse), speed: pasts.get(horseIdentityKey(horse))?.trackSpeed ?? null }))
    .filter((item): item is { key: string; speed: number } => item.speed !== null)
  const speedRank = new Map<string, number>()
  const orderedSpeeds = [...rankedSpeeds].sort((a, b) => b.speed - a.speed || a.key.localeCompare(b.key))
  let lastSpeed = Number.POSITIVE_INFINITY
  let rank = 0
  orderedSpeeds.forEach((item, index) => {
    if (item.speed !== lastSpeed) rank = index + 1
    lastSpeed = item.speed
    speedRank.set(item.key, rank)
  })

  const jockeyKey = (name: string) => jockeyCanonicalKey(name)
  const sireKey = (name: string) => compactName(name)
  const courseJockey = materials.jockeyRuns.filter((run) => sameBand(run.distance, race.distance))
  const courseTrainer = (materials.trainerRuns ?? []).filter((run) => sameBand(run.distance, race.distance))
  const courseSire = materials.sireRuns.filter((run) => sameBand(run.distance, race.distance))
  const courseBrood = materials.broodmareRuns.filter((run) => sameBand(run.distance, race.distance))
  const expectedBand = meanBand(materials.courseRpci)

  const findAi = aiLookup(ai)
  const findMark = markLookup(marks)
  const aiMetaObj = (ai?.racePrediction?.metadata ?? {}) as Record<string, unknown>
  const trainByNum = (aiMetaObj.trainingByHorse ?? {}) as Record<string, { bonus?: number }>
  const trainByName = (aiMetaObj.trainingByHorseName ?? {}) as Record<string, { bonus?: number }>
  const activeProbs = active
    .map((h) => ({ key: horseIdentityKey(h), prob: findAi(h)?.aiWinProb ?? 0 }))
    .filter((item) => Number.isFinite(item.prob) && item.prob > 0)
    .sort((a, b) => b.prob - a.prob)
  const aiRankByKey = new Map<string, number>()
  activeProbs.forEach((item, idx) => aiRankByKey.set(item.key, idx + 1))

  const signals: Signal[] = active.map((horse) => {
    const key = horseIdentityKey(horse)
    const past = pasts.get(key)
    const trackSpeed = past?.trackSpeed ?? null
    const belowBaseline = baseline.value !== null && trackSpeed !== null && trackSpeed < baseline.value
    const plus3 = baseline.value !== null && trackSpeed !== null && trackSpeed >= baseline.value + 3
    const over = baseline.value !== null && trackSpeed !== null && trackSpeed >= baseline.value
    const speedPlace = speedRank.get(key) ?? null
    const prevSpeed = past?.prevSpeed ?? horse.prevSpeedIndex
    const prevSpeedIndex =
      prevSpeed !== null && Number.isFinite(prevSpeed) ? Math.round(prevSpeed) : null
    const gap = trackSpeed !== null && prevSpeed !== null ? trackSpeed - prevSpeed : null
    const reboundCore = speedPlace !== null && speedPlace <= 3 && (horse.prevFinish ?? 0) >= 6 && gap !== null && gap >= 10
    const rebound = reboundCore && inHoleOdds(horse.winOdds)
    const plus3Rebound = plus3 && (horse.prevFinish ?? 0) >= 6 && gap !== null && gap >= 10
    const evalSnap = evalByKey[key] ?? { lowRoiCount: 0, highRoiCount: 0, goodFactorCount: 0 }
    const aiHorse = findAi(horse)
    const prob = aiHorse && Number.isFinite(aiHorse.aiWinProb) ? aiHorse.aiWinProb : 0
    const ev = expectedRoi(prob, horse.winOdds)
    const goodPci = past?.goodPci ?? []
    const horseSireAllRuns = materials.sireRuns.filter((run) => sireKey(run.name) === sireKey(horse.sire))
    const sireRpci = bestRpciBand(horseSireAllRuns)
    const pciFit =
      expectedBand !== null &&
      inHoleOdds(horse.winOdds) &&
      (goodPci.includes(expectedBand) || (sireRpci !== null && sireRpci === expectedBand))
    const sireRuns = courseSire.filter((run) => sireKey(run.name) === sireKey(horse.sire))
    const sireRoi = pairRoi(sireRuns)
    const youngClass = classKey === "未勝利" || classKey === "1勝"
    const career = past?.career ?? null
    const youngBlood =
      youngClass &&
      career !== null &&
      career <= 3 &&
      inHoleOdds(horse.winOdds) &&
      sireRoi !== null &&
      sireRoi.starts >= SIRE_COURSE_MIN &&
      sireRoi.placeRoi >= 100
    const broodName = past?.broodmare ?? ""
    const broodRuns = broodName ? courseBrood.filter((run) => sireKey(run.name) === sireKey(broodName)) : []
    const broodRoi = pairRoi(broodRuns)
    const broodmareFit = broodRoi !== null && broodRoi.starts >= SIRE_COURSE_MIN && broodRoi.placeRoi >= 100
    const jk = jockeyKey(horse.jockey)
    const jockeyRuns = courseJockey.filter((run) => run.jockeyKey === jk)
    const jockeyRoi = pairRoi(jockeyRuns)
    const jockeyFit = jockeyRoi !== null && jockeyRoi.starts >= JOCKEY_COURSE_MIN && jockeyRoi.avg >= 100
    const trName = sireKey(horse.trainer)
    const trainerRuns = trName ? courseTrainer.filter((run) => sireKey(run.name) === trName) : []
    const trainerRoi = pairRoi(trainerRuns)
    const trainerFit = trainerRoi !== null && trainerRoi.starts >= JOCKEY_COURSE_MIN && trainerRoi.avg >= 100
    const sireFit = sireRoi !== null && sireRoi.starts >= SIRE_COURSE_MIN && sireRoi.placeRoi >= 100
    const gate = gateGroup(horse.gate)
    const style = styleGroup(horse.runningStyle)
    const dangerRuns =
      gate && style
        ? jockeyRuns.filter((run) => gateGroup(run.gate) === gate && styleGroup(run.runningStyle) === style)
        : []
    const dangerRoi = pairRoi(dangerRuns)
    const jockeyDanger = dangerRoi !== null && dangerRoi.starts >= JOCKEY_DANGER_MIN && dangerRoi.avg <= 50
    const affinity = evalSnap.highRoiCount + evalSnap.goodFactorCount + (ev !== null && ev >= 100 ? 1 : 0)
    const familiarKind = rideFamiliarity(horse)
    const familiar = familiarKind === "continue" || familiarKind === "return"
    const mark = findMark(horse)
    const unifiedCold = evalSnap.modalColdCount ?? evalSnap.lowRoiCount
    const unifiedHot = evalSnap.modalHotCount ?? evalSnap.highRoiCount
    const hasTreasureFilter = Boolean(
      evalSnap.pedigreeTurf?.isSpecial ||
        (evalSnap.cushionPedigree?.isCushionPedigreeGood && !evalSnap.cushionPedigree?.isCushionMine) ||
        evalSnap.firstTimeTreasure?.baseQualified ||
        evalSnap.firstTimeTreasure?.hasFirstTimeJockeyMatch
    )
    const trainEntry =
      (horse.number > 0 ? trainByNum[String(horse.number)] : undefined) ?? trainByName[horse.name.trim()]
    const trainingBonus =
      trainEntry && typeof trainEntry.bonus === "number" && Number.isFinite(trainEntry.bonus) ? trainEntry.bonus : 0
    const aiRank = aiRankByKey.get(key) ?? aiHorse?.aiWinRank ?? null
    const rescueCtx: CautionRescueContext | undefined =
      evalSnap.modalColdAxes || typeof evalSnap.modalCourseHotCount === "number" || aiRank !== null || trainingBonus > 0
        ? {
            coldAxes: evalSnap.modalColdAxes,
            hotCount: unifiedHot,
            courseHotCount: evalSnap.modalCourseHotCount,
            hasTreasureFilter,
            aiWinRank: aiRank,
            trainingBonus: trainingBonus > 0 ? trainingBonus : null,
          }
        : undefined
    const popularCaution2Rescued = isPopularCaution2Rescued(
      unifiedCold,
      jockeyDanger,
      horse.winOdds,
      horse.popularity,
      rescueCtx
    )
    const completeMinefield = isCompleteMinefield({
      coldCount: unifiedCold,
      hotCount: unifiedHot,
      ev,
      ctx: rescueCtx,
    })
    const measuredDanger =
      completeMinefield || isRecoveryOrMeasuredDanger(unifiedCold, jockeyDanger, horse.winOdds, rescueCtx)
    const dangerPopular = isDangerPopularHorse(horse.popularity, unifiedCold, jockeyDanger, horse.winOdds, rescueCtx)
    const minefield = isModalMinefield(unifiedCold, rescueCtx)
    const holeCaution2Rescued = isHoleCaution2Rescued({
      coldCount: unifiedCold,
      jockeyGateDanger: jockeyDanger,
      winOdds: horse.winOdds,
      surface: race.surface,
      ev,
      pedigreeTurfSpecial: evalSnap.pedigreeTurf?.isSpecial,
      firstTimeJockeyHot: evalSnap.firstTimeTreasure?.hasFirstTimeJockeyMatch,
    })
    const badges: StatBadge[] = []
    if (plus3) {
      badges.push({
        id: "baseline-plus3",
        label: "基準点+3超",
        tone: "hot",
        detail: `過去5走以内の同トラック最高指数${trackSpeed}が基準点${baseline.value}を${(trackSpeed ?? 0) - (baseline.value ?? 0)}上回る`,
      })
    } else if (over) {
      badges.push({
        id: "baseline-over",
        label: "基準点超え",
        tone: "hot",
        detail: `過去5走以内の同トラック最高指数${trackSpeed}が基準点${baseline.value}以上`,
      })
    }
    if (rebound) {
      badges.push({
        id: "rebound",
        label: "巻き返し穴",
        tone: "hot",
        detail: `同トラック最高指数がメンバー${speedPlace}位、前走${horse.prevFinish}着、指数差${gap}、単勝${horse.winOdds.toFixed(1)}倍（実測単回収84.64%）`,
      })
    }
    if (pciFit && expectedBand) {
      badges.push({
        id: "pci-fit",
        label: "PCI適性合致",
        tone: "hot",
        detail: `好走PCI帯または種牡馬の得意RPCI帯が今走予想RPCI帯（${expectedBand}）と一致、単勝${horse.winOdds.toFixed(1)}倍（実測単回収85.18〜88.23%）`,
      })
    }
    if (youngBlood && sireRoi) {
      badges.push({
        id: "young-blood",
        label: "若駒得意血統",
        tone: "hot",
        detail: `${classKey}・キャリア${past?.career ?? 0}戦、種牡馬×コース複勝回収${sireRoi.placeRoi.toFixed(0)}%（${sireRoi.starts}走）、単勝${horse.winOdds.toFixed(1)}倍（実測単回収99.65%）`,
      })
    }
    if (broodmareFit && broodRoi) {
      badges.push({
        id: "broodmare-course",
        label: "母父コース得意",
        tone: "hot",
        detail: `母父×コース複勝回収${broodRoi.placeRoi.toFixed(0)}%（${broodRoi.starts}走）`,
      })
    }
    if (sireFit && sireRoi) {
      badges.push({
        id: "sire-course",
        label: "種牡馬コース得意",
        tone: "hot",
        detail: `種牡馬×コース複勝回収${sireRoi.placeRoi.toFixed(0)}%（${sireRoi.starts}走）`,
      })
    }
    if (trainerFit && trainerRoi) {
      badges.push({
        id: "trainer-course",
        label: "コース好相性調教師",
        tone: "hot",
        detail: `調教師×コース${trainerRoi.starts}走、単複平均${trainerRoi.avg.toFixed(0)}%`,
      })
    }
    if (jockeyFit && jockeyRoi) {
      badges.push({
        id: "jockey-course",
        label: "コース好相性騎手",
        tone: "hot",
        detail: `騎手×コース${jockeyRoi.starts}走、単複平均${jockeyRoi.avg.toFixed(0)}%`,
      })
    }
    if (jockeyDanger && dangerRoi && gate && style) {
      badges.push({
        id: "jockey-gate-danger",
        label: "騎手枠脚質危険",
        tone: "danger",
        detail: `騎手×コース×${GATE_LABEL[gate]}×${STYLE_LABEL[style]}が${dangerRoi.starts}走、単複平均${dangerRoi.avg.toFixed(0)}%（1〜3番人気時は単回収55〜59%台に急落）`,
      })
    }
    const hotBadgeCount = badges.filter((badge) => badge.tone === "hot").length
    const modalEvalSnap = evalByKey[key] ?? evalByKey[String(horse.number)]
    const markEntry = marks.find((m) => (horse.number > 0 ? m.number === horse.number : m.name.trim() === horse.name.trim()))
    const pureModalScore = modalEvalSnap?.pureModalScore ?? markEntry?.pureModalScore ?? 0
    const markScore =
      typeof markEntry?.score === "number" && Number.isFinite(markEntry.score)
        ? markEntry.score
        : typeof modalEvalSnap?.score === "number" && Number.isFinite(modalEvalSnap.score)
          ? modalEvalSnap.score
          : null
    const signalRank: "S" | "A" | "B" | "C" =
      modalEvalSnap?.rank === "S" || modalEvalSnap?.rank === "A" || modalEvalSnap?.rank === "B" || modalEvalSnap?.rank === "C"
        ? modalEvalSnap.rank
        : markScore !== null
          ? markScore >= 76
            ? "S"
            : markScore >= 64
              ? "A"
              : markScore >= 54
                ? "B"
                : "C"
          : "B"
    const isTopJockeyAxisBoost = Boolean(modalEvalSnap?.isTopJockeyAxisBoost)
    const modalHotCount = modalEvalSnap?.modalHotCount ?? markEntry?.modalHotCount ?? 0
    const modalColdCount = modalEvalSnap?.modalColdCount ?? markEntry?.modalColdCount ?? 0
    return {
      horse,
      key,
      label: horseLabel(horse),
      badges,
      trackSpeed,
      prevSpeedIndex,
      overBaseline: over,
      belowBaseline,
      courseScore: evalSnap.courseScore ?? (evalSnap.modalCourseHotCount && evalSnap.modalCourseHotCount >= 2 ? 75 : 50),
      rebound,
      plus3Rebound,
      pciFit,
      youngBlood,
      broodmareFit,
      jockeyDanger,
      affinity,
      ev,
      familiar,
      mark,
      measuredDanger,
      completeMinefield,
      trainingBonus,
      dangerPopular,
      popularCaution2Rescued,
      holeCaution2Rescued,
      hotBadgeCount,
      aiProb: prob,
      markScore,
      rank: signalRank,
      isTopJockeyAxisBoost,
      pureModalScore,
      modalHotCount,
      modalColdCount,
      pedigreeTurf: modalEvalSnap?.pedigreeTurf,
      cushionPedigree: modalEvalSnap?.cushionPedigree,
      firstTimeTreasure: modalEvalSnap?.firstTimeTreasure,
      speedIndexTreasure: modalEvalSnap?.speedIndexTreasure,
      heavyTurfPci: modalEvalSnap?.heavyTurfPci,
      paceTreasure: modalEvalSnap?.paceTreasure,
      reboundFrontRunner: modalEvalSnap?.reboundFrontRunner,
      gradedPaceTreasure: modalEvalSnap?.gradedPaceTreasure,
      isGradedPaceTreasure:
        !measuredDanger &&
        isGradedPaceTreasureHit({
          summary: modalEvalSnap?.gradedPaceTreasure,
          horse,
          peers: active,
          aiWinProb: prob,
          expectedRoi: ev,
        }),
      dirtOuterDebut: modalEvalSnap?.dirtOuterDebut,
      v2027: evalSnap.v2027,
      isDirtOuterDebutTreasure:
        !measuredDanger &&
        isDirtOuterDebutTreasureHit({
          summary: modalEvalSnap?.dirtOuterDebut,
          horse,
          aiWinProb: prob,
          expectedRoi: ev,
          isDangerPopular: dangerPopular,
          isMinefield: minefield,
        }),
    }
  })

  const field = active.length

  // 単勝黄金ポケット判定（4戦以上連続騎乗×EV1位100%+×6〜50倍を最優先、次いで芝×AI1〜3位×EV1位100%+×6〜30倍）
  let topEv = 0
  for (const sig of signals) {
    if (sig.ev !== null && sig.ev > topEv) topEv = sig.ev
  }
  const probSorted = [...signals].sort((a, b) => b.aiProb - a.aiProb)
  const aiRankMap = new Map<string, number>()
  probSorted.forEach((sig, idx) => aiRankMap.set(sig.key, idx + 1))

  const pocketB =
    topEv >= 100
      ? signals.find(
          (sig) =>
            !sig.measuredDanger &&
            sig.ev !== null &&
            sig.ev >= 100 &&
            Math.abs(sig.ev - topEv) < 1 &&
            isRideStreakGe4(sig.horse) &&
            sig.horse.winOdds >= 6 &&
            sig.horse.winOdds <= 50
        ) ?? null
      : null
  const pocketA =
    !pocketB && topEv >= 100 && race.surface === "芝"
      ? signals.find(
          (sig) =>
            !sig.measuredDanger &&
            sig.ev !== null &&
            sig.ev >= 100 &&
            Math.abs(sig.ev - topEv) < 1 &&
            (aiRankMap.get(sig.key) ?? 99) <= 3 &&
            sig.horse.winOdds >= 6 &&
            sig.horse.winOdds <= 30
        ) ?? null
      : null
  // 純粋モーダル15軸・単勝100%超えゾーン合致判定（▲・☆または上位印から最優先抽出）
  const isPure15ZoneA = (sig: Signal) =>
    !sig.measuredDanger &&
    sig.mark !== null &&
    AXIS_MARKS.includes(sig.mark) &&
    sig.pureModalScore >= 6 &&
    sig.modalColdCount <= 1 &&
    sig.ev !== null &&
    sig.ev >= 100 &&
    sig.horse.winOdds >= 10 &&
    sig.horse.winOdds < 100 &&
    (sig.horse.popularity === 0 || sig.horse.popularity >= 7)

  const isPure15ZoneB = (sig: Signal) =>
    !sig.measuredDanger &&
    sig.mark !== null &&
    AXIS_MARKS.includes(sig.mark) &&
    race.surface === "芝" &&
    sig.modalHotCount >= 2 &&
    sig.modalColdCount === 0 &&
    sig.ev !== null &&
    sig.ev >= 100 &&
    sig.horse.winOdds >= 6 &&
    sig.horse.winOdds <= 30

  const isTurfPedigreeZone = (sig: Signal) =>
    !sig.measuredDanger &&
    sig.mark !== null &&
    AXIS_MARKS.includes(sig.mark) &&
    race.surface === "芝" &&
    Boolean(sig.pedigreeTurf?.isSpecial) &&
    sig.ev !== null &&
    sig.ev >= 100 &&
    sig.horse.winOdds >= 10 &&
    sig.horse.winOdds < 100 &&
    (sig.horse.popularity === 0 || sig.horse.popularity >= 7) &&
    (sig.pureModalScore >= 6 || sig.mark === "▲" || sig.mark === "☆")

  const isHoleCaution2Zone = (sig: Signal) =>
    !sig.measuredDanger &&
    sig.holeCaution2Rescued &&
    sig.mark !== null &&
    AXIS_MARKS.includes(sig.mark)

  const pure15Candidates = signals
    .filter((sig) => isPure15ZoneA(sig) || isPure15ZoneB(sig) || isTurfPedigreeZone(sig) || isHoleCaution2Zone(sig))
    .sort((a, b) => {
      const holeMarkA = a.mark === "▲" || a.mark === "☆" ? 0 : 1
      const holeMarkB = b.mark === "▲" || b.mark === "☆" ? 0 : 1
      if (holeMarkA !== holeMarkB) return holeMarkA - holeMarkB
      const zoneA = isPure15ZoneA(a) || isTurfPedigreeZone(a) ? 0 : isPure15ZoneB(a) ? 1 : 2
      const zoneB = isPure15ZoneA(b) || isTurfPedigreeZone(b) ? 0 : isPure15ZoneB(b) ? 1 : 2
      if (zoneA !== zoneB) return zoneA - zoneB
      return b.pureModalScore - a.pureModalScore || (b.ev ?? 0) - (a.ev ?? 0) || a.horse.number - b.horse.number
    })
  const pure15WinPick = pure15Candidates[0] ?? null
  const pure15Note = (() => {
    if (!pure15WinPick) return ""
    const hitPure15 = isPure15ZoneA(pure15WinPick) || isPure15ZoneB(pure15WinPick)
    const hitTurfPed = isTurfPedigreeZone(pure15WinPick)
    const hitHoleCaution2 = isHoleCaution2Zone(pure15WinPick)
    const ped = pure15WinPick.pedigreeTurf
    if (hitPure15 && hitTurfPed && ped) {
      return `【純粋15軸・単勝100%超えゾーン合致】【芝血統特注・単勝100%超えゾーン合致】${pure15WinPick.horse.number}番${pure15WinPick.horse.name}（純粋15軸+${pure15WinPick.pureModalScore}点・芝血統+${ped.pureScore}点/注0・単勝${pure15WinPick.horse.winOdds.toFixed(1)}倍・EV${pure15WinPick.ev}%）`
    }
    if (hitTurfPed && ped) {
      return `【芝血統特注・単勝100%超えゾーン合致】${pure15WinPick.horse.number}番${pure15WinPick.horse.name}（芝厳選血統+${ped.pureScore}点・注意0・単勝${pure15WinPick.horse.winOdds.toFixed(1)}倍・EV${pure15WinPick.ev}%）`
    }
    if (hitHoleCaution2 && !hitPure15) {
      return `【注意2軸救済・穴単勝100%超えゾーン合致】${pure15WinPick.horse.number}番${pure15WinPick.horse.name}（注意2軸救済・単勝${pure15WinPick.horse.winOdds.toFixed(1)}倍・EV${pure15WinPick.ev ?? "-"}%）`
    }
    return `【純粋15軸・単勝100%超えゾーン合致】${pure15WinPick.horse.number}番${pure15WinPick.horse.name}（純粋15軸+${pure15WinPick.pureModalScore}点・狙${pure15WinPick.modalHotCount}/注${pure15WinPick.modalColdCount}・単勝${pure15WinPick.horse.winOdds.toFixed(1)}倍・EV${pure15WinPick.ev}%）`
  })()

  const pocketNote = pure15Note
    ? pure15Note
    : pocketB
      ? `【単勝黄金ポケット発動】${pocketB.horse.number}番${pocketB.horse.name}（4戦以上連続騎乗×EV1位${pocketB.ev}%×単勝${pocketB.horse.winOdds.toFixed(1)}倍・OOS単回収157.7%実測根拠）`
      : pocketA
        ? `【単勝黄金ポケット発動】${pocketA.horse.number}番${pocketA.horse.name}（芝×AI1〜3位×EV1位${pocketA.ev}%×単勝${pocketA.horse.winOdds.toFixed(1)}倍）`
        : ""

  const head = selectAiAxis(signals)
  const aiMode = graded ? "graded" : "normal"
  const aiTarget = pointTarget(field, aiMode)
  const upsetTier = resolveEffectiveUpsetTierForStatPlan(race, evalByKey, ai, materials)
  const trioDecision = resolveTrioTrifectaDecision(race, upsetTier, field)

  // 5年PIT黄金パターンに基づく勝負レース（S/A/B評価）判定
  const raceMonth = race.meetingDate && race.meetingDate.length >= 7 ? Number(race.meetingDate.slice(5, 7)) : null
  const raceGoing = ((race.surface === "ダート" ? race.goingDirt : race.goingTurf) ?? race.trackCondition ?? "").trim()
  const isHeavyGoing = raceGoing === "重" || raceGoing === "不良"
  const isMajorFour = race.venue === "東京" || race.venue === "中山" || race.venue === "京都" || race.venue === "阪神"
  const isSummer = raceMonth !== null && raceMonth >= 6 && raceMonth <= 8
  const isAutumn = raceMonth !== null && raceMonth >= 9 && raceMonth <= 11
  const isWinter = raceMonth !== null && (raceMonth === 12 || raceMonth <= 2)
  const isMixed3yo4yoSummer =
    raceMonth !== null &&
    raceMonth >= 6 &&
    raceMonth <= 9 &&
    active.some((h) => h.age === 3) &&
    active.some((h) => h.age >= 4)

  const topThreeSignals = signals.filter((s) => s.mark === "◎" || s.mark === "○" || s.mark === "▲")
  const battleReasons: string[] = []
  for (const sig of topThreeSignals) {
    const awr = aiRankByKey.get(sig.key) ?? 99
    if (sig.modalHotCount >= 2 && sig.trainingBonus >= 2 && sig.ev !== null && sig.ev >= 100 && sig.ev < 150) {
      battleReasons.push(`${sig.mark}${sig.horse.number}番:注目2軸+×調教加点×EV100-149%`)
    }
    if (isMixed3yo4yoSummer && sig.horse.age === 3 && awr <= 2) {
      battleReasons.push(`${sig.mark}${sig.horse.number}番:夏3歳古馬混合×3歳AI上位`)
    }
    if (race.surface === "ダート" && isHeavyGoing && awr === 1) {
      battleReasons.push(`${sig.mark}${sig.horse.number}番:ダート道悪×AI勝率1位`)
    }
    const iv = (sig.horse.interval ?? "").trim()
    if (isWinter && (iv === "中3週" || iv === "中4週" || iv === "中5週" || iv === "中6週" || iv === "中7週" || iv === "中8週" || iv === "中4〜8週") && sig.trainingBonus >= 2) {
      battleReasons.push(`${sig.mark}${sig.horse.number}番:冬中3-8週×調教加点`)
    }
    if (
      rideFamiliarity(sig.horse) === "first" &&
      typeof sig.horse.jockeyRideSample?.winRate === "number" &&
      typeof sig.horse.prevJockeyRideSample?.winRate === "number" &&
      sig.horse.jockeyRideSample.winRate - sig.horse.prevJockeyRideSample.winRate >= 8
    ) {
      battleReasons.push(`${sig.mark}${sig.horse.number}番:テン乗り鞍上強化`)
    }
    if ((upsetTier === "高波乱" || (isAutumn && !isMajorFour)) && isModalHotCluster(sig.modalHotCount, sig.modalColdCount)) {
      battleReasons.push(`${sig.mark}${sig.horse.number}番:狙い目集約`)
    }
  }
  const uniqueBattleReasons = [...new Set(battleReasons)]
  const battleGrade: BattleRaceGrade =
    uniqueBattleReasons.length >= 2 ? "S" : uniqueBattleReasons.length === 1 ? "A" : "B"

  // 根拠付き波乱スイッチ（①上位人気の不安根拠 × ②中穴▲☆の好走根拠 が両方揃ったレース限定）
  const midHoleSpeedOverCount = signals.filter((s) => {
    const pop = s.horse.popularity
    const odds = s.horse.winOdds
    const isMidLong = (pop >= 4 || (pop === 0 && odds >= 8)) && Number.isFinite(odds) && odds >= 8
    return isMidLong && s.overBaseline
  }).length

  const favAnxietyReasons: string[] = []
  const top2FavSignals = [...signals]
    .filter((s) => (s.horse.popularity >= 1 && s.horse.popularity <= 2) || s.horse.winOdds > 0)
    .sort((a, b) => {
      const pa = a.horse.popularity > 0 ? a.horse.popularity : 99
      const pb = b.horse.popularity > 0 ? b.horse.popularity : 99
      if (pa !== pb) return pa - pb
      const oa = a.horse.winOdds > 0 ? a.horse.winOdds : 999
      const ob = b.horse.winOdds > 0 ? b.horse.winOdds : 999
      return oa - ob
    })
    .slice(0, 2)
  const favHasDangerOrCaution3 = top2FavSignals.some(
    (s) => s.dangerPopular || (s.modalColdCount >= 3 && (evalByKey[s.key]?.modalCourseHotCount ?? 0) < 2)
  )
  if (favHasDangerOrCaution3) {
    favAnxietyReasons.push("1〜2番人気に未救済危険人気馬／注意3軸以上あり")
  }
  if (midHoleSpeedOverCount >= UPSET_MID_HOLE_SPEED_OVER_THRESHOLD) {
    favAnxietyReasons.push(`4番人気以下(8.0倍以上)に基準スピード指数超え${midHoleSpeedOverCount}頭`)
  }
  const cushionLowOrMissing =
    race.cushionValue === null ||
    race.cushionValue === undefined ||
    !Number.isFinite(race.cushionValue) ||
    race.cushionValue <= UPSET_CUSHION_HEAVY_MAX
  if (race.surface === "芝" && isHeavyGoing && cushionLowOrMissing && top2FavSignals.length > 0) {
    const favLacksMudApt = top2FavSignals.some(
      (s) => !s.cushionPedigree?.isCushionPedigreeGood && !s.heavyTurfPci?.isMatch && s.courseScore < 70
    )
    if (favLacksMudApt) {
      favAnxietyReasons.push("芝重不良(クッション8.4以下)で上位人気に道悪適性不足")
    }
  }

  const midHoleEvidenceReasons: string[] = []
  const midHoleAxes: number[] = []
  for (const sig of signals) {
    if (sig.mark !== "▲" && sig.mark !== "☆") continue
    if (sig.completeMinefield || sig.measuredDanger) continue
    const pop = sig.horse.popularity
    const odds = sig.horse.winOdds
    const inMidPopBand = (pop >= 4 && pop <= 9) || (pop === 0 && odds >= 8 && odds < 50)
    const inEvBand = sig.ev !== null && sig.ev >= 100 && sig.ev < 150
    if (!inMidPopBand || !inEvBand) continue

    const isUpgradeTennori =
      rideFamiliarity(sig.horse) === "first" &&
      typeof sig.horse.jockeyRideSample?.winRate === "number" &&
      typeof sig.horse.prevJockeyRideSample?.winRate === "number" &&
      sig.horse.jockeyRideSample.winRate - sig.horse.prevJockeyRideSample.winRate >= 8
    const isPrevHighPace =
      typeof sig.horse.prevPci === "number" &&
      Number.isFinite(sig.horse.prevPci) &&
      sig.horse.prevPci < 50 &&
      ((sig.horse.prevFinish !== null && sig.horse.prevFinish > 0 && sig.horse.prevFinish <= 3) ||
        (sig.horse.prevMarginSec !== null && Number.isFinite(sig.horse.prevMarginSec) && sig.horse.prevMarginSec <= 0.3))

    const hits: string[] = []
    if (sig.modalHotCount >= 2 && sig.trainingBonus >= 2) hits.push("注目2軸+×調教加点")
    if (isModalHotCluster(sig.modalHotCount, sig.modalColdCount)) hits.push("狙い目集約")
    if (sig.overBaseline && (sig.trainingBonus >= 2 || sig.courseScore >= 70)) hits.push("基準指数超え×調教/コース適性")
    if (sig.pureModalScore >= 6 && (isUpgradeTennori || isPrevHighPace)) hits.push("エンジンB+6×鞍上強化/前走Hペース")
    if (race.surface === "芝" && isHeavyGoing && (sig.cushionPedigree?.isCushionPedigreeGood || sig.heavyTurfPci?.isMatch)) {
      hits.push("芝道悪×クッション血統/道悪実績")
    }
    if (hits.length > 0) {
      midHoleAxes.push(sig.horse.number)
      midHoleEvidenceReasons.push(`${sig.mark}${sig.horse.number}番:${hits[0]}`)
    }
  }

  const upsetSwitch: UpsetSwitchResult = {
    active: !maidenOrJump && favAnxietyReasons.length > 0 && midHoleEvidenceReasons.length > 0,
    midHoleSpeedOverCount,
    favAnxietyReasons,
    midHoleEvidenceReasons,
    midHoleAxes,
  }

  // 見送り条件の強化（新馬・障害は完全見送り。平場・特別で乾坤一擲3連複12点発動時はデータ見送り対象外）
  const kenkonPreview = !maidenOrJump && !graded ? buildKenkon12TrioPlan(race, signals) : { active: false, reasons: [], tickets: [] }
  let dataPass: { on: boolean; reason: string } = { on: false, reason: "" }
  let gradedStatPass: { on: boolean; reason: string } = { on: false, reason: "" }
  const top3AiSignals = probSorted.slice(0, 3)
  const top3HighCautionCount = top3AiSignals.filter(
    (s) => s.modalColdCount >= 3 && (evalByKey[s.key]?.modalCourseHotCount ?? 0) < 2
  ).length
  if (maidenOrJump) {
    const isJump = race.surface === "障害" || `${race.raceCondition ?? ""} ${race.raceName}`.includes("障害")
    dataPass = {
      on: true,
      reason: isJump
        ? "障害戦（競技特性相違のため完全見送り）"
        : "新馬戦（過去走データ不足のため完全見送り）",
    }
  } else if (!graded && !kenkonPreview.active && !upsetSwitch.active && race.surface === "芝" && isHeavyGoing && battleGrade === "B") {
    dataPass = {
      on: true,
      reason: `芝${raceGoing}馬場（道悪による精度低下・勝負根拠なしのため見送り）`,
    }
  } else if (!graded && !kenkonPreview.active && !upsetSwitch.active && isSummer && isMajorFour && upsetTier === "低波乱" && battleGrade === "B") {
    dataPass = {
      on: true,
      reason: "夏期主要4場×堅め想定（裏付けなし人気決着リスクのため見送り）",
    }
  } else if (!graded && !kenkonPreview.active && !upsetSwitch.active && top3AiSignals.length >= 3 && top3HighCautionCount >= 2 && battleGrade === "B") {
    dataPass = {
      on: true,
      reason: "AI上位3頭中2頭以上が注意3軸以上の混戦（期待値不足のため見送り）",
    }
  } else if (graded && !upsetSwitch.active && race.surface === "芝" && isHeavyGoing && battleGrade === "B") {
    gradedStatPass = {
      on: true,
      reason: `芝${raceGoing}馬場の重賞（参考印のみ公開・統計見送り）`,
    }
  }

  const aiPlan = dataPass.on
    ? emptyPlan("ai", "【データ見送りレース（印・買い目なし）】", dataPass.reason)
    : buildAiPlanFromAxis(
        head,
        signals,
        aiTitle,
        aiTarget,
        graded,
        trioDecision,
        isWinter,
        pocketNote,
        pure15WinPick,
        battleGrade,
        uniqueBattleReasons,
        upsetSwitch,
        upsetTier
      )

  const rawBoard: StatBoard = {
    baseline,
    horses: signals.map((item) => ({
      number: item.horse.number,
      name: item.horse.name,
      badges: item.badges,
      prevSpeedIndex: item.prevSpeedIndex,
    })),
    aiPlan,
    graded,
    dataPass,
    gradedStatPass,
    battleGrade,
    battleReasons: uniqueBattleReasons,
    upsetSwitch,
  }
  return guardStatBoardOutput(rawBoard, signals, race, aiTarget, trioDecision, isWinter, upsetTier)
}

export type PlanRoiCategory = "ai-normal" | "graded"

export type ResolvedStatPlanMode = "graded" | "graded-pass" | "data-pass" | "ai-normal"

export type ResolvedStatPlan = {
  mode: ResolvedStatPlanMode
  roiCategory: PlanRoiCategory | null
  title: string
  plan: StatPlanView
  /** 新馬・障害・平場期待値不足による完全見送りフラグ（印非表示・統計対象外） */
  isPass?: boolean
  /** 重賞の期待値不足による統計見送りフラグ（参考印は必ず公開・2区分統計除外） */
  isStatPass?: boolean
  passReason?: string
}

export function isCompletePassSelection(selected: ResolvedStatPlan | null | undefined): boolean {
  return Boolean(selected && (selected.isPass || selected.mode === "data-pass"))
}

/**
 * 出走表下部の最適1枠表示と2区分回収率統計の振り分けを完全一致させる唯一の判定関数。
 * 0. 新馬・障害・平場期待値不足 → 【データ見送りレース（印・買い目なし）】（統計見送り）
 * 1. 重賞レース → 【重賞専用プラン】1枠のみ（区分: graded）
 * 2. 上記以外の勝負対象平場レース → 【AI推奨・最適買い目プラン】1枠のみ（区分: ai-normal）
 */
export function resolveStatPlanSelection(board: StatBoard): ResolvedStatPlan {
  if (board.dataPass?.on) {
    return {
      mode: "data-pass",
      roiCategory: null,
      title: "【データ見送りレース（印・買い目なし）】",
      plan: emptyPlan(
        "ai",
        "【データ見送りレース（印・買い目なし）】",
        board.dataPass.reason || "新馬・障害または期待値不足のため購入を見送ります"
      ),
      isPass: true,
      passReason: board.dataPass.reason || "新馬・障害または期待値不足のため購入を見送ります",
    }
  }
  if (board.graded) {
    if (board.gradedStatPass?.on) {
      return {
        mode: "graded-pass",
        roiCategory: null,
        title: "【重賞・統計見送り（参考印のみ公開）】",
        plan: emptyPlan(
          "ai",
          "【重賞・統計見送り（参考印のみ公開）】",
          board.gradedStatPass.reason || "期待値不足のため2区分統計からは見送り（参考印のみ公開）"
        ),
        isPass: false,
        isStatPass: true,
        passReason: board.gradedStatPass.reason || "期待値不足のため2区分統計からは見送り",
      }
    }
    return {
      mode: "graded",
      roiCategory: "graded",
      title: board.aiPlan.title,
      plan: board.aiPlan,
      isPass: false,
      isStatPass: false,
    }
  }
  return {
    mode: "ai-normal",
    roiCategory: "ai-normal",
    title: "【AI推奨・最適買い目プラン】",
    plan: { ...board.aiPlan, title: "【AI推奨・最適買い目プラン】" },
    isPass: false,
  }
}

export type PlanRoiRace = {
  date: string
  category: PlanRoiCategory
  byKind: Partial<Record<StatTicketKind, { stake: number; returned: number }>>
}

function comboNumbers(combo: string) {
  return combo
    .split(/[-ー−→・,\s]+/)
    .map((part) => Number(part.trim()))
    .filter((num) => Number.isInteger(num) && num > 0)
}

function sameCombo(left: number[], right: number[]) {
  if (left.length !== right.length || left.length === 0) return false
  const a = [...left].sort((x, y) => x - y)
  const b = [...right].sort((x, y) => x - y)
  return a.every((num, index) => num === b[index])
}

function sameOrderedCombo(left: number[], right: number[]) {
  if (left.length !== right.length || left.length === 0) return false
  return left.every((num, index) => num === right[index])
}

function ticketReturn(payouts: ConfirmedPayout[], ticket: StatTicket) {
  if (ticket.horses.length === 0) return 0
  const ordered = ticket.kind === "馬単" || ticket.kind === "3連単"
  let total = 0
  for (const item of payouts) {
    if (item.type !== ticket.kind || !Number.isFinite(item.payout) || item.payout <= 0) continue
    const matched = ordered
      ? sameOrderedCombo(ticket.horses, comboNumbers(item.combo))
      : sameCombo(ticket.horses, comboNumbers(item.combo))
    if (matched) total += item.payout
  }
  return total
}

/** 確定払戻に対する別枠プランの投資・回収。馬番が無い券は集計しない。 */
export function settleStatPlan(plan: StatPlanView, payouts: ConfirmedPayout[] | null): PlanRoiRace["byKind"] | null {
  if (!plan.active || !payouts || payouts.length === 0) return null
  const byKind: PlanRoiRace["byKind"] = {}
  let used = 0
  for (const ticket of plan.tickets) {
    if (ticket.horses.length === 0) continue
    const cell = byKind[ticket.kind] ?? { stake: 0, returned: 0 }
    cell.stake += 100
    cell.returned += ticketReturn(payouts, ticket)
    byKind[ticket.kind] = cell
    used += 1
  }
  return used > 0 ? byKind : null
}

export function emptyMaterials(): StatMaterials {
  return {
    podiumExact: [],
    podiumBand: [],
    podiumVenueOpen: [],
    podiumSurfaceOpen: [],
    podiumNear: [],
    podiumSurfaceWide: [],
    jockeyRuns: [],
    trainerRuns: [],
    sireRuns: [],
    broodmareRuns: [],
    courseRpci: [],
    startsLoaded: false,
    startsByHorse: {},
  }
}

/** 印配列（◎○▲☆△×）からキャッシュキー・変更検知用の署名文字列を生成する。 */
export function marksSignature(marks: readonly MarkPick[] | null | undefined): string {
  if (!marks || marks.length === 0) return ""
  return marks.map((item) => `${item.mark}:${item.number}`).join(",")
}

/**
 * 最終出力直前のフェイルセーフ検証：
 * 1. 【AI推奨】買い目に含まれる全馬番が、現在の最終印（◎ ○ ▲ ☆ △）の馬番集合に含まれること（無印・×の混入禁止）。
 * 2. 本命軸（◎）が危険免除対象でない場合、買い目の軸馬番が ◎ と一致していること。
 */
export function isStatBoardConsistentWithMarks(
  board: StatBoard | null | undefined,
  marks: readonly MarkPick[] | null | undefined,
  exemptAxisNumbers?: ReadonlySet<number> | null
): boolean {
  if (!board || !board.aiPlan?.active || board.dataPass?.on || board.gradedStatPass?.on) return true
  if (!marks || marks.length === 0) return true
  const allowedPartners = new Set<number>()
  const allowedAxes = new Set<number>()
  let honmeiNumber: number | null = null
  for (const item of marks) {
    if (item.number <= 0) continue
    if (PARTNER_MARKS.includes(item.mark) || (board.graded && item.mark === "×")) {
      allowedPartners.add(item.number)
    }
    if (AXIS_MARKS.includes(item.mark)) allowedAxes.add(item.number)
    if (item.mark === "◎" && honmeiNumber === null) honmeiNumber = item.number
  }
  if (allowedPartners.size === 0) return false

  const wideAxes = new Set<number>()
  const mainAxes = new Set<number>()
  const isKenkon12 = Boolean(board.kenkonTrio12?.active)
  for (const ticket of board.aiPlan.tickets) {
    if (isKenkon12 && ticket.kind === "3連複") continue
    for (const num of ticket.horses) {
      if (num > 0 && !allowedPartners.has(num)) return false
    }
    if (ticket.horses.length > 0) {
      if (ticket.kind === "ワイド") {
        wideAxes.add(ticket.horses[0]!)
        mainAxes.add(ticket.horses[0]!)
      } else if (ticket.kind === "馬連" || ticket.kind === "馬単") {
        mainAxes.add(ticket.horses[0]!)
      }
    }
  }
  if (mainAxes.size === 0) {
    for (const ticket of board.aiPlan.tickets) {
      if (ticket.horses.length > 0 && (ticket.kind === "複勝" || ticket.kind === "単勝")) {
        mainAxes.add(ticket.horses[0]!)
      }
    }
  }
  for (const axis of mainAxes) {
    if (!allowedAxes.has(axis)) return false
  }
  if (honmeiNumber !== null && mainAxes.size > 0) {
    const honmeiView = board.horses.find((h) => h.number === honmeiNumber)
    const hasDangerBadge = Boolean(
      honmeiView?.badges?.some((b) => b.tone === "danger" || b.id === "jockey-gate-danger")
    )
    const isExempt = hasDangerBadge || Boolean(exemptAxisNumbers?.has(honmeiNumber))
    if (!isExempt) {
      if (wideAxes.size > 0 && (wideAxes.size !== 1 || !wideAxes.has(honmeiNumber))) {
        return false
      }
      if (mainAxes.size < 1 || mainAxes.size > 2 || !mainAxes.has(honmeiNumber)) {
        return false
      }
    }
  }
  return true
}

/**
 * 印と買い目の不整合を検知した場合に、その場で現在の最終印から statBoard の買い目を即時再構築するフェイルセーフ。
 */
export function reconcileStatBoardWithMarks(
  board: StatBoard,
  race: UpcomingRace,
  evalByKey: Record<string, EvalSnap>,
  ai: RaceAiPredictionBundle | null,
  marks: MarkPick[],
  exemptAxisNumbers?: ReadonlySet<number> | null
): StatBoard {
  if (isStatBoardConsistentWithMarks(board, marks, exemptAxisNumbers)) return board
  const rebuilt = buildStatBoard(race, evalByKey, ai, emptyMaterials(), marks)
  return {
    ...rebuilt,
    baseline: board.baseline,
    horses: board.horses.length > 0 ? board.horses : rebuilt.horses,
  }
}

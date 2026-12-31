// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import type { AiHorsePredictionRecord, RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { MAX_TOP3_ODDS, resolvePrevDoubleDigitLongshotPenalty, rideFamiliarity, type HorseEvaluation } from "@/lib/card"
import {
  buildCautionRescueContext,
  COMPLETE_MINEFIELD_COLD_HITS,
  COURSE_HOT_EXEMPT_MIN_AXES,
  extractColdAxes,
  extractCourseHotCount,
  hasJockeyCourseHot,
  HONMEI_COURSE_PRIORITY_SCORE_WINDOW,
  isCompleteMinefield,
  isCourseHotCautionExempt,
  isDangerPopularBase,
  isDangerPopularHorse,
  isDangerPopularRescuedByEvidence,
  isModalHotCluster,
  isRecoveryHonmeiBlock,
  isRecoveryOrMeasuredDanger,
  modalHotHitCount,
  recoveryHitCount,
  type CautionRescueContext,
} from "@/lib/recovery-judgment"
import type { ChaosDiagnosis, ChaosLevel } from "@/lib/chaos"
import { summarize } from "@/lib/stats"
import type { RaceEntry, RunningStyle } from "@/lib/types"
import { pciValue } from "@/lib/time"
import { hasPopularityData, isPreDrawRace, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"
import { applyVenueDistanceSixMarkHybrid, resolveVer54SegmentId } from "@/lib/venue-distance-hybrid-marks"
import {
  collectVenueDistanceStatBadges,
  computeVenueDistanceMarkScore,
  evaluateVenueDistanceAtom,
  VENUE_DISTANCE_MARK_PROFILES,
} from "@/lib/venue-distance-integration"
import { VENUE_DISTANCE_MARK_PROFILES_V54 } from "@/lib/venue-distance-mark-profiles-ver54"
import { VENUE_DISTANCE_MARK_PROFILES_V60 } from "@/lib/venue-distance-mark-profiles-ver60"

export const MARKS = ["◎", "○", "▲", "☆", "△", "×"] as const
export type ForecastMark = (typeof MARKS)[number]

export const TICKETS = ["単勝", "複勝", "ワイド", "馬連", "3連複", "3連単"] as const
export type TicketName = (typeof TICKETS)[number]

export type MarkPick = {
  mark: ForecastMark
  number: number
  name: string
  reason: string
  score: number
  pureModalScore?: number | null
  modalHotCount?: number | null
  modalColdCount?: number | null
  winProb?: number | null
  expectedRoi?: number | null
  winOdds?: number | null
  popularity?: number | null
  valueSpecial?: boolean
}

export type ForecastCommentaryHints = {
  certaintyPlanActive?: boolean
  certaintyPointCount?: number
  statPlanMode?: "graded" | "graded-pass" | "data-pass" | "ai-normal" | null
}

export type TicketRoi = {
  name: TicketName
  roi: number
}

export type RaceForecast = {
  marks: MarkPick[]
  commentary: string
  tickets: TicketRoi[]
  best: TicketName
  plan: string
  basis: string
  coursePci3?: number | null
  courseRpci?: number | null
}

type ScoredHorse = {
  horse: UpcomingHorse
  evaluation: HorseEvaluation
}

const POSITIVE = new Set(["軸候補", "妙味特注", "単勝妙味あり", "複勝妙味あり"])

const DEFAULT_UPSET: Record<ChaosLevel, number> = {
  本命戦: 0.52,
  中波乱: 0.64,
  波乱含み: 0.74,
  大警戒: 0.84,
}

/** 波乱度ごとに、どの券種が構造的に向きやすいか。過去回収で上下させる土台。 */
const TICKET_BASE: Record<ChaosLevel, Record<TicketName, number>> = {
  本命戦: { 単勝: 96, 複勝: 90, ワイド: 84, 馬連: 78, "3連複": 74, "3連単": 68 },
  中波乱: { 単勝: 84, 複勝: 88, ワイド: 98, 馬連: 102, "3連複": 96, "3連単": 90 },
  波乱含み: { 単勝: 76, 複勝: 84, ワイド: 104, 馬連: 110, "3連複": 114, "3連単": 108 },
  大警戒: { 単勝: 68, 複勝: 80, ワイド: 110, 馬連: 118, "3連複": 126, "3連単": 120 },
}

function popularityBand(level: ChaosLevel) {
  if (level === "本命戦") return (popularity: number) => popularity === 1
  if (level === "中波乱") return (popularity: number) => popularity <= 3
  if (level === "波乱含み") return (popularity: number) => popularity >= 2 && popularity <= 6
  return (popularity: number) => popularity >= 4 && popularity <= 9
}

function similarPool(race: UpcomingRace, entries: RaceEntry[]) {
  const exact = entries.filter(
    (entry) => entry.venue === race.venue && entry.surface === race.surface && entry.distance === race.distance
  )
  if (exact.length >= 24) return { rows: exact, scope: "同競馬場・同距離" }
  const track = entries.filter((entry) => entry.venue === race.venue && entry.surface === race.surface)
  if (track.length >= 24) return { rows: track, scope: "同競馬場・同種別" }
  const surface = entries.filter((entry) => entry.surface === race.surface)
  if (surface.length > 0) return { rows: surface, scope: "同種別" }
  return { rows: entries, scope: "登録済み全体" }
}

function clampRoi(value: number) {
  return Math.round(Math.max(42, Math.min(168, value)) * 10) / 10
}

function reasonOf(
  row: ScoredHorse,
  ai?: AiHorsePredictionRecord | null,
  mark?: ForecastMark,
  top2Note?: string | null,
  demoteNote?: string | null
) {
  const tags = row.evaluation.tags.filter((tag) => tag !== "突出材料なし" && tag !== "妙味特注")
  const parts: string[] = []
  const m15 = row.evaluation.modal15
  const coldCount = coldCountOf(row)
  const ev = liveExpectedRoi(row, ai)
  if ((mark === "◎" || mark === "○") && top2Note) {
    parts.push(top2Note)
  } else if (demoteNote) {
    parts.push(demoteNote)
  }
  if (mark === "▲") {
    if (m15 && m15.pureScore >= SANKAKU_PURE_MODAL_MIN && m15.pureScore <= SANKAKU_PURE_MODAL_MAX) {
      parts.push(`純粋15軸+${m15.pureScore}点（狙${m15.hotCount}/注${m15.coldCount}）`)
    } else if (hasNeraiMe(row) && coldCount <= HIMO_MAX_COLD_AXES) {
      parts.push(`狙い目（狙${hotCountOf(row)}/注${coldCount}）`)
    } else if (isJockeyMidBand(row)) {
      parts.push(`騎手点${Math.round(row.evaluation.jockey.score)}点`)
    }
  } else if ((mark === "☆" || mark === "△") && ev !== null && coldCount <= HIMO_MAX_COLD_AXES) {
    if (ev >= HIMO_PRIMARY_MIN_EV) {
      parts.push(`ヒモ穴最優先（期待値${Math.round(ev)}%・注${coldCount}）`)
    } else if (ev >= HIMO_SECONDARY_MIN_EV) {
      parts.push(`ヒモ穴候補（期待値${Math.round(ev)}%・注${coldCount}）`)
    }
  }
  if (row.evaluation.badge === "妙味特注") {
    parts.push("妙味特注（上位評価×10〜49倍帯）")
  }
  if (ai && ai.aiWinProb > 0) {
    const rankText = ai.aiWinRank ? `・AI勝率${ai.aiWinRank}位` : ""
    parts.push(`勝率${(ai.aiWinProb * 100).toFixed(1)}%${rankText}`)
  }
  const head = tags.slice(0, 2).join("・")
  if (head) parts.push(head)
  else if (parts.length === 0) parts.push(row.evaluation.badge)
  return parts.join(" / ")
}

function take(chosen: ScoredHorse[], row: ScoredHorse | undefined) {
  if (!row || chosen.includes(row) || chosen.length >= MARKS.length) return
  chosen.push(row)
}

function buildAiLookup(aiPrediction?: RaceAiPredictionBundle | null) {
  const byNumber = new Map<number, AiHorsePredictionRecord>()
  const byName = new Map<string, AiHorsePredictionRecord>()
  for (const item of aiPrediction?.horses ?? []) {
    if (item.horseNumber > 0) byNumber.set(item.horseNumber, item)
    if (item.horse) byName.set(item.horse.trim(), item)
  }
  return (horse: { number: number; name: string }) =>
    horse.number > 0 ? byNumber.get(horse.number) : byName.get(horse.name.trim())
}

function horseRef(number: number, name: string) {
  return number > 0 ? `${number}番${name}` : name
}

function effectiveUpsetTier(
  diagnosis: ChaosDiagnosis,
  aiPrediction?: RaceAiPredictionBundle | null
): "低波乱" | "中波乱" | "高波乱" {
  if (aiPrediction?.racePrediction?.upsetTier) {
    return aiPrediction.racePrediction.upsetTier
  }
  if (diagnosis.level === "本命戦") return "低波乱"
  if (diagnosis.level === "中波乱") return "中波乱"
  return "高波乱"
}

/** 画面表示用：ゼロベース新波乱度を旧来の波乱度ラベル（本命戦／中波乱／波乱含み）へ対応付け */
export function chaosLevelFromUpsetTier(tier: "低波乱" | "中波乱" | "高波乱"): ChaosLevel {
  if (tier === "低波乱") return "本命戦"
  if (tier === "中波乱") return "中波乱"
  return "波乱含み"
}

/** 展開予想・券種別回収率の見出し用（本命戦／中波乱戦／波乱戦） */
export function publicChaosBattleLabel(tier: "低波乱" | "中波乱" | "高波乱"): string {
  if (tier === "低波乱") return "本命戦"
  if (tier === "中波乱") return "中波乱戦"
  return "波乱戦"
}

export function resolvePublicUpsetTier(
  rows: ScoredHorse[],
  diagnosis: ChaosDiagnosis,
  aiPrediction?: RaceAiPredictionBundle | null
): "低波乱" | "中波乱" | "高波乱" {
  return (
    rows.find((r) => r.evaluation.zeroBaseChaos)?.evaluation.zeroBaseChaos?.tier ??
    effectiveUpsetTier(diagnosis, aiPrediction)
  )
}

const TAIL_MIN_WIN_PROB = 0.04
const TAIL_MIN_EXPECTED_ROI = 100
const AFFINITY_HONMEI = 5
const AFFINITY_TAIL = 4
const HONMEI_AFFINITY_WINDOW = 4

/** 保存済みの期待値は使わない。AI勝率 × その馬の最新単勝オッズ × 100。 */
function liveExpectedRoi(row: ScoredHorse, ai?: AiHorsePredictionRecord | null) {
  if (!ai || !Number.isFinite(ai.aiWinProb) || ai.aiWinProb <= 0) return null
  const odds = row.horse.winOdds
  if (!Number.isFinite(odds) || odds <= 0) return null
  return ai.aiWinProb * odds * 100
}

function isTailValue(row: ScoredHorse, ai?: AiHorsePredictionRecord | null) {
  const roi = liveExpectedRoi(row, ai)
  if (!ai || roi === null) return false
  return ai.aiWinProb >= TAIL_MIN_WIN_PROB && roi >= TAIL_MIN_EXPECTED_ROI
}

/** 14項目の高回収数 + 好走4要素。期待回収率100%以上は最新単勝オッズから1つ足す。 */
function affinityCount(row: ScoredHorse, ai?: AiHorsePredictionRecord | null) {
  const high = row.evaluation.highRoiCount ?? 0
  const good = row.evaluation.goodFactorCount ?? 0
  const roi = liveExpectedRoi(row, ai)
  const expected = roi !== null && roi >= TAIL_MIN_EXPECTED_ROI ? 1 : 0
  return high + good + expected
}

/** 危険人気馬（未救済）・完全地雷・地雷帯（注意3軸以上・免除なし）・単勝100倍以上は ◎・○・▲ から除外する（AI勝率1〜2位／調教+2,+4／コース2軸+救済馬は復帰）。 */
function excludedFromTopThree(row: ScoredHorse, ctx?: CautionRescueContext, ai?: AiHorsePredictionRecord | null) {
  const resolvedCtx = ctx ?? buildCautionRescueContext(row.evaluation)
  if (isForcedBatsuOrDrop(row, ai, resolvedCtx)) return true
  return (
    isRecoveryOrMeasuredDanger(
      recoveryHitCount(row.evaluation),
      Boolean(row.evaluation.jockeyGateDanger),
      row.horse.winOdds,
      resolvedCtx
    ) ||
    (Number.isFinite(row.horse.winOdds) && row.horse.winOdds >= MAX_TOP3_ODDS)
  )
}

export const TOP2_DEMOTE_MIN_COLD_AXES = 3
export const TOP2_SHORT_DISTANCE_MAX = 1400
export const TOP2_PREV_AGARI_TOP_MAX_RANK = 3
export const TOP2_COURSE_TIME_SHORT_DIRT_MAX_RANK = 3
export const TOP2_COURSE_TIME_HIGH_CHAOS_DIRT_LONG_MAX_RANK = 1

export const TOP2_MID_CHAOS_HAZARD_AXES = ["騎手×脚質"] as const
export const TOP2_HIGH_CHAOS_HAZARD_AXES = ["騎手×人気", "騎手×人気帯"] as const
export const TOP2_HAZARD_COLD_AXES = ["騎手×人気", "騎手×人気帯", "騎手×脚質"] as const

const TOP2_MID_CHAOS_HAZARD_AXIS_SET = new Set<string>(TOP2_MID_CHAOS_HAZARD_AXES)
const TOP2_HIGH_CHAOS_HAZARD_AXIS_SET = new Set<string>(TOP2_HIGH_CHAOS_HAZARD_AXES)

export type Top2ChaosTier = "堅め" | "中波乱" | "大波乱"
export type Top2SurfaceDistKey = "芝_短距離" | "芝_中長距離" | "ダート_短距離" | "ダート_中長距離"

/** 5年PIT実測（16,617R）で1番人気敗退率・10万馬券率が急上昇する4番人気以下（単勝8.0倍以上）の基準スピード指数超え頭数しきい値。 */
export const UPSET_MID_HOLE_SPEED_OVER_THRESHOLD = 3

export const HIGH_UPSET_SUPPRESS_MAX_SCORE = 70
export const HIGH_UPSET_SUPPRESS_MIN_STABILITY_POINTS = 4
export const SEASONAL_TAIKOU_MAX_SCORE_RANK = 4
export const SEASONAL_TAIKOU_MAX_SCORE_GAP = 6

export type SelectMarksContext = {
  surface?: string | null
  distance?: number | null
  chaosLevel?: ChaosLevel | "低波乱" | "中波乱" | "高波乱" | Top2ChaosTier | null
  venue?: string | null
  trackCondition?: string | null
  meetingDate?: string | null
  /** 4番人気以下（単勝8.0倍以上）の基準スピード指数超え頭数 */
  midHoleSpeedOverCount?: number | null
  /** 画面表示用の展開診断レベル（本命戦／中波乱／波乱含み／大警戒） */
  diagnosisLevel?: ChaosLevel | null
  /** コース基準PCI3（過去同条件の平均PCI3） */
  coursePci3?: number | null
  /** コース基準RPCI（過去同条件の平均RPCI） */
  courseRpci?: number | null
  /** レース名・条件（定量・別定 vs ハンデ・未勝利判定用） */
  raceName?: string | null
  raceCondition?: string | null
  raceLabel?: string | null
}

export function computeCoursePciBaseline(
  race: UpcomingRace,
  entries: RaceEntry[]
): { coursePci3: number | null; courseRpci: number | null } {
  const exact = entries.filter(
    (entry) => entry.venue === race.venue && entry.surface === race.surface && entry.distance === race.distance && entry.finish === 1
  )
  const pool =
    exact.length >= 5
      ? exact
      : entries.filter((entry) => entry.venue === race.venue && entry.surface === race.surface && entry.finish === 1)
  const pci3s = pool.map((e) => e.pci3).filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 20 && v < 85)
  const rpcis = pool.map((e) => e.rpci).filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 20 && v < 85)
  return {
    coursePci3: pci3s.length > 0 ? pci3s.reduce((a, b) => a + b, 0) / pci3s.length : null,
    courseRpci: rpcis.length > 0 ? rpcis.reduce((a, b) => a + b, 0) / rpcis.length : null,
  }
}

function shouldSuppressHighUpsetToMid(
  active: ScoredHorse[],
  aiFor: (horse: UpcomingHorse) => AiHorsePredictionRecord | null | undefined,
  aiPrediction: RaceAiPredictionBundle | null | undefined,
  context: SelectMarksContext | null | undefined
): boolean {
  const racePred = aiPrediction?.racePrediction
  if (!racePred || racePred.upsetTier !== "高波乱") return false
  const upsetScore = racePred.upsetScore
  if (!Number.isFinite(upsetScore) || upsetScore >= HIGH_UPSET_SUPPRESS_MAX_SCORE) return false
  if (active.length === 0) return false

  let stabilityPoints = 0

  // [1] diagnosis.level が「本命戦」または「中波乱」
  if (context?.diagnosisLevel === "本命戦" || context?.diagnosisLevel === "中波乱") {
    stabilityPoints += 1
  }

  // 上位人気1〜3頭（未確定時はAI勝率1〜3位）
  const popRows = active
    .filter((row) => row.horse.popularity >= 1 && row.horse.popularity <= 3)
    .sort((a, b) => a.horse.popularity - b.horse.popularity)
  const top3Contenders =
    popRows.length > 0
      ? popRows
      : [...active]
          .sort((a, b) => (aiFor(b.horse)?.aiWinProb ?? 0) - (aiFor(a.horse)?.aiWinProb ?? 0))
          .slice(0, 3)

  // [2] 上位人気1〜3頭（またはAI勝率1〜3位）の過去好走PCIとコース基準PCI3（および想定RPCI）の乖離 <= 4.5
  const refPci =
    typeof context?.coursePci3 === "number" && Number.isFinite(context.coursePci3)
      ? context.coursePci3
      : typeof context?.courseRpci === "number" && Number.isFinite(context.courseRpci)
        ? context.courseRpci
        : null
  if (refPci !== null) {
    const pcis = top3Contenders
      .map((row) => row.horse.prevPci)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v))
    if (pcis.length > 0) {
      const avgGap = pcis.reduce((sum, p) => sum + Math.abs(p - refPci), 0) / pcis.length
      if (avgGap <= 4.5) stabilityPoints += 1
    }
  }

  // [3] 上位3頭支持率 >= 45% または 1番人気オッズ <= 3.5倍
  const validOdds = active.map((row) => row.horse.winOdds).filter((o) => Number.isFinite(o) && o > 0)
  const invSum = validOdds.reduce((sum, o) => sum + 1 / o, 0)
  const top3Share =
    invSum > 0
      ? top3Contenders.reduce((sum, row) => sum + (row.horse.winOdds > 0 ? 1 / row.horse.winOdds / invSum : 0), 0)
      : 0
  const fav1Odds = popRows[0]?.horse.winOdds ?? Number.POSITIVE_INFINITY
  if (top3Share >= 0.45 || (Number.isFinite(fav1Odds) && fav1Odds > 0 && fav1Odds <= 3.5)) {
    stabilityPoints += 1
  }

  // [4] 逃げ馬 <= 2頭 かつ 逃げ先行比率 <= 45%
  const nigeCount = active.filter((row) => row.horse.runningStyle === "逃げ").length
  const frontCount = active.filter(
    (row) => row.horse.runningStyle === "逃げ" || row.horse.runningStyle === "先行"
  ).length
  const frontRatio = frontCount / active.length
  if (nigeCount <= 2 && frontRatio <= 0.45) {
    stabilityPoints += 1
  }

  // [5] 上位人気1〜3番人気のうち「基準タイム超え／持ちタイム最速・上位」保有馬が2頭以上
  const backedCount = top3Contenders.filter((row) => {
    const plus = row.evaluation.scoreBreakdown?.plusItems ?? []
    const hasBaseTimeOrIndex = plus.some(
      (item) => item.label.includes("基準タイム超え") || item.label.includes("基準指数+3超")
    )
    const hasCourseTimeTag = row.evaluation.tags.some(
      (tag) => tag.includes("持ちタイム最速") || tag.includes("持ちタイム上位")
    )
    return hasBaseTimeOrIndex || hasCourseTimeTag
  }).length
  if (backedCount >= 2) {
    stabilityPoints += 1
  }

  // [6] 定量・別定戦（重賞・特別を含む）かつ 非ハンデ・非未勝利
  const condText = `${context?.raceName ?? ""} ${context?.raceCondition ?? ""} ${context?.raceLabel ?? ""}`.trim()
  if (condText.length > 0) {
    const isHandicapOrMaiden = /ハンデ|未勝利|新馬/.test(condText)
    const isSetWeightOrSpecial = /定量|別定|G1|G2|G3|Ｇ１|Ｇ２|Ｇ３|重賞|ステークス|カップ|記念|特別/.test(condText)
    if (isSetWeightOrSpecial && !isHandicapOrMaiden) {
      stabilityPoints += 1
    }
  }

  return stabilityPoints >= HIGH_UPSET_SUPPRESS_MIN_STABILITY_POINTS
}

export function countMidHoleSpeedOverBaseline(
  rows: readonly { horse: Pick<UpcomingHorse, "scratched" | "popularity" | "winOdds" | "prevSpeedIndex">; evaluation?: { prevSpeedIndex?: number | null } }[],
  baselineValue: number | null | undefined
): number {
  if (typeof baselineValue !== "number" || !Number.isFinite(baselineValue) || baselineValue <= 0) return 0
  let count = 0
  for (const row of rows) {
    if (row.horse.scratched) continue
    const pop = row.horse.popularity
    const odds = row.horse.winOdds
    const isMidOrLong = (pop >= 4 || (pop === 0 && odds >= 8)) && Number.isFinite(odds) && odds >= 8
    if (!isMidOrLong) continue
    const sp = row.evaluation?.prevSpeedIndex ?? row.horse.prevSpeedIndex
    if (typeof sp === "number" && Number.isFinite(sp) && sp >= baselineValue) {
      count += 1
    }
  }
  return count
}

const MAJOR_FOUR_VENUES = new Set(["東京", "中山", "京都", "阪神"])
const WESTERN_TURF_VENUES = new Set(["札幌", "函館"])

function parseMonthFromDate(dateStr?: string | null): number | null {
  if (!dateStr || dateStr.length < 7) return null
  const m = Number(dateStr.slice(5, 7))
  return Number.isInteger(m) && m >= 1 && m <= 12 ? m : null
}

function trainingBonusOf(row: ScoredHorse, aiPrediction?: RaceAiPredictionBundle | null): number {
  const meta = aiPrediction?.racePrediction?.metadata as Record<string, unknown> | undefined
  if (meta && typeof meta === "object") {
    const byNum = meta.trainingByHorse as Record<string, { bonus?: number }> | undefined
    const byName = meta.trainingByHorseName as Record<string, { bonus?: number }> | undefined
    const entry =
      (row.horse.number > 0 && byNum ? byNum[String(row.horse.number)] : undefined) ??
      (byName ? byName[row.horse.name.trim()] : undefined)
    if (entry && typeof entry.bonus === "number" && Number.isFinite(entry.bonus)) {
      return entry.bonus
    }
  }
  const items = row.evaluation.scoreBreakdown?.plusItems ?? []
  for (const item of items) {
    if (item.label.startsWith("調教評価") && Number.isFinite(item.points)) return item.points
  }
  const mItems = row.evaluation.scoreBreakdown?.minusItems ?? []
  for (const item of mItems) {
    if (item.label.startsWith("調教評価") && Number.isFinite(item.points)) return item.points
  }
  return 0
}

export function resolveTop2ChaosTier(
  chaosLevel?: ChaosLevel | "低波乱" | "中波乱" | "高波乱" | Top2ChaosTier | null,
  aiPrediction?: RaceAiPredictionBundle | null
): Top2ChaosTier {
  const raw = chaosLevel ?? aiPrediction?.racePrediction?.upsetTier ?? "低波乱"
  if (raw === "大波乱" || raw === "高波乱" || raw === "波乱含み" || raw === "大警戒") return "大波乱"
  if (raw === "中波乱") return "中波乱"
  return "堅め"
}

export function resolveTop2SurfaceDist(
  surface?: string | null,
  distance?: number | null
): Top2SurfaceDistKey {
  const isDirt = surface === "ダート"
  const isShort =
    typeof distance === "number" && Number.isFinite(distance) && distance > 0 && distance <= TOP2_SHORT_DISTANCE_MAX
  if (isDirt) return isShort ? "ダート_短距離" : "ダート_中長距離"
  return isShort ? "芝_短距離" : "芝_中長距離"
}

export const SANKAKU_PURE_MODAL_MIN = 3
export const SANKAKU_PURE_MODAL_MAX = 5
export const SANKAKU_JOCKEY_SCORE_MIN = 50
export const SANKAKU_JOCKEY_SCORE_MAX = 64

export const HIMO_PRIMARY_MIN_EV = 120
export const HIMO_SECONDARY_MIN_EV = 100
export const HIMO_MAX_COLD_AXES = 3
export const HIMO_LOW_EV_THRESHOLD = 80
export const BATSU_FORCE_COLD_AXES = 4
export const BATSU_HARD_EXCLUDE_COLD_AXES = 5
export const HIMO_UPGRADE_JOCKEY_MIN_DIFF = 8
export const HIMO_DEAD_LAST3F_MIN_RANK = 6
export const HIMO_DELTA_SCORE_RANK_MIN = 3
export const HIMO_DELTA_SCORE_RANK_MAX = 6
export const HIMO_DELTA_LAST3F_MAX_RANK = 5

function coldCountOf(row: ScoredHorse): number {
  return recoveryHitCount(row.evaluation)
}

function hotCountOf(row: ScoredHorse): number {
  return modalHotHitCount(row.evaluation)
}

function effectiveColdCountOf(row: ScoredHorse): number {
  if (isCourseHotCautionExempt(buildCautionRescueContext(row.evaluation))) return 0
  return coldCountOf(row)
}

function hasNeraiMe(row: ScoredHorse): boolean {
  if (hotCountOf(row) >= 1) return true
  if (row.evaluation.tags.some((tag) => tag.includes("狙い目"))) return true
  return Boolean(
    row.evaluation.pedigreeTurf?.isSpecial ||
      (row.evaluation.cushionPedigree?.isCushionPedigreeGood && !row.evaluation.cushionPedigree?.isCushionMine) ||
      row.evaluation.firstTimeTreasure?.baseQualified ||
      row.evaluation.firstTimeTreasure?.hasFirstTimeJockeyMatch ||
      row.evaluation.speedIndexTreasure?.baseQualified ||
      row.evaluation.heavyTurfPci?.isMatch ||
      row.evaluation.paceTreasure?.isLoneSpeedBase ||
      row.evaluation.paceTreasure?.isDirtLoneSpeed ||
      row.evaluation.paceTreasure?.isFastCloserBase ||
      row.evaluation.reboundFrontRunner?.isMatch ||
      row.evaluation.gradedPaceTreasure?.passesStructure ||
      row.evaluation.dirtOuterDebut?.passesBaseConditions ||
      row.evaluation.target5?.hasTreasureHit
  )
}

function hasPositiveBadge(row: ScoredHorse): boolean {
  if (hasNeraiMe(row)) return true
  if (row.evaluation.badge === "軸候補" || row.evaluation.badge === "妙味特注") return true
  return row.evaluation.tags.some((tag) => tag.includes("注目軸") || tag.includes("狙い目"))
}

function isPureModalMidBand(row: ScoredHorse): boolean {
  const pure = row.evaluation.modal15?.pureScore
  return typeof pure === "number" && Number.isFinite(pure) && pure >= SANKAKU_PURE_MODAL_MIN && pure <= SANKAKU_PURE_MODAL_MAX
}

function isJockeyMidBand(row: ScoredHorse): boolean {
  const jScore = row.evaluation.jockey?.score
  return typeof jScore === "number" && Number.isFinite(jScore) && jScore >= SANKAKU_JOCKEY_SCORE_MIN && jScore <= SANKAKU_JOCKEY_SCORE_MAX
}

function effectivePrevSpeedIndex(row: ScoredHorse): number | null {
  const evalSp = row.evaluation.prevSpeedIndex
  if (typeof evalSp === "number" && Number.isFinite(evalSp) && evalSp > 0) return evalSp
  const horseSp = row.horse.prevSpeedIndex
  if (typeof horseSp === "number" && Number.isFinite(horseSp) && horseSp > 0) return horseSp
  return null
}

/**
 * ◎・○共通除外（地雷足切り・降格条件）：
 * ・注意3軸以上（地雷帯）
 * ・中波乱における「騎手×脚質／注意」該当馬
 * ・大波乱における「騎手×人気／注意」該当馬
 * ※ピンポイントコース実績2軸以上100%超の免除対象は降格しない。
 */
function top2DemoteReasonOf(row: ScoredHorse, chaosTier: Top2ChaosTier, ctx?: CautionRescueContext): string | null {
  const resolvedCtx = ctx ?? buildCautionRescueContext(row.evaluation)
  if (isCourseHotCautionExempt(resolvedCtx)) return null
  const cold = coldCountOf(row)
  if (cold >= COMPLETE_MINEFIELD_COLD_HITS) {
    return `注意${cold}軸該当（完全地雷）のため本命軸から割引`
  }
  if (cold >= TOP2_DEMOTE_MIN_COLD_AXES && !isDangerPopularRescuedByEvidence(resolvedCtx)) {
    return `注意${cold}軸該当のため本命軸から割引`
  }
  const coldAxes = extractColdAxes(row.evaluation).map((axis) => axis.trim())
  if (chaosTier === "中波乱" && coldAxes.some((axis) => TOP2_MID_CHAOS_HAZARD_AXIS_SET.has(axis))) {
    return "中波乱×騎手×脚質注意のため本命軸から割引"
  }
  if (chaosTier === "大波乱" && coldAxes.some((axis) => TOP2_HIGH_CHAOS_HAZARD_AXIS_SET.has(axis))) {
    return "大波乱×騎手×人気注意のため本命軸から割引"
  }
  return null
}

function demotedFromTop2(row: ScoredHorse, chaosTier: Top2ChaosTier, ctx?: CautionRescueContext): boolean {
  return top2DemoteReasonOf(row, chaosTier, ctx) !== null
}

/** 完全地雷（×確定・△補充からも完全排除）：注意4軸以上（免除なし）、または注意3軸以上かつ狙い目0かつEV80%未満（免除なし）。 */
function isForcedBatsuOrDrop(row: ScoredHorse, ai?: AiHorsePredictionRecord | null, ctx?: CautionRescueContext): boolean {
  return isCompleteMinefield({
    coldCount: coldCountOf(row),
    hotCount: hotCountOf(row),
    ev: liveExpectedRoi(row, ai),
    ctx: ctx ?? buildCautionRescueContext(row.evaluation),
  })
}

/**
 * 全券種実測統計・役割分担型ハイブリッド印選出：
 * ・◎・○（1着・連対の軸枠）：芝・ダート×距離2区分（1400m以下／1600m以上）×波乱度別の連対率最大化ロジック。
 *   共通除外（注意3軸以上・中波乱の騎手×脚質注意・大波乱の騎手×人気注意）を適用しつつ、
 *   接戦時のピンポイントコース実績による◎昇格およびコース2軸以上100%超免除を維持する。
 * ・▲（単穴枠）：従来のエンジンB 6点以上過剰加点を廃止し、
 *   (1) 狙い目バッジ付与＋注意0〜3軸以内、(2) エンジンB 3〜5点帯または騎手点50〜64点 の妙味馬を優先選出。
 * ・☆・△（3連複・3連単のヒモ穴専用枠）：
 *   第一優先（☆最優先）：期待値120%以上＋注意3軸以下、
 *   第二優先（☆・△）：期待値100〜119%＋注意3軸以下 または 狙い目＋注意3軸以下。
 *   低期待値（80%未満）かつプラスバッジなし馬が先割り込みする矛盾を禁止。
 * ・×（危険・消し枠）：注意4軸以上または注意3軸（狙い目なし・期待値100%未満）は×または無印へ降格。
 */
export function selectMarks(
  rows: ScoredHorse[],
  aiPrediction?: RaceAiPredictionBundle | null,
  context?: SelectMarksContext | null
): MarkPick[] {
  const aiFor = buildAiLookup(aiPrediction)
  const active = rows.filter((row) => !row.horse.scratched)
  const zeroBaseChaos = active.find((r) => r.evaluation.zeroBaseChaos)?.evaluation.zeroBaseChaos ?? null
  const rawChaosTier = zeroBaseChaos
    ? zeroBaseChaos.tier === "低波乱"
      ? "堅め"
      : zeroBaseChaos.tier === "高波乱"
        ? "大波乱"
        : "中波乱"
    : resolveTop2ChaosTier(context?.chaosLevel, aiPrediction)
  const suppressedHighUpset =
    !zeroBaseChaos && rawChaosTier === "大波乱" && shouldSuppressHighUpsetToMid(active, aiFor, aiPrediction, context)
  const chaosTier: Top2ChaosTier = suppressedHighUpset
    ? "中波乱"
    : !zeroBaseChaos &&
        rawChaosTier === "堅め" &&
        typeof context?.midHoleSpeedOverCount === "number" &&
        context.midHoleSpeedOverCount >= UPSET_MID_HOLE_SPEED_OVER_THRESHOLD
      ? "中波乱"
      : rawChaosTier
  const surfaceDist = resolveTop2SurfaceDist(context?.surface, context?.distance)
  const hasAi = active.some((row) => {
    const ai = aiFor(row.horse)
    return Boolean(ai && Number.isFinite(ai.aiWinProb) && ai.aiWinProb > 0)
  })

  const isBadGoingForScore =
    context?.trackCondition === "稍重" || context?.trackCondition === "重" || context?.trackCondition === "不良"
  const byScore = (a: ScoredHorse, b: ScoredHorse) => {
    if (isBadGoingForScore) {
      const goldA = a.evaluation.v2027?.isBadGoingGoldenCombo ? 1 : 0
      const goldB = b.evaluation.v2027?.isBadGoingGoldenCombo ? 1 : 0
      if (goldB !== goldA) return goldB - goldA
    }
    const scoreDiff = b.evaluation.score - a.evaluation.score
    if (scoreDiff !== 0) return scoreDiff
    const probA = aiFor(a.horse)?.aiWinProb ?? 0
    const probB = aiFor(b.horse)?.aiWinProb ?? 0
    if (probB !== probA) return probB - probA
    const baseDiff = b.evaluation.baseScore - a.evaluation.baseScore
    if (baseDiff !== 0) return baseDiff
    return a.horse.number - b.horse.number || a.horse.name.localeCompare(b.horse.name, "ja")
  }

  const ranked = [...active].sort(byScore)
  const engineATop1Set = new Set<ScoredHorse>(ranked.slice(0, 1))
  const engineATop2Set = new Set<ScoredHorse>(ranked.slice(0, 2))
  const aiWinRanked = hasAi
    ? [...active]
        .filter((row) => {
          const prob = aiFor(row.horse)?.aiWinProb
          return typeof prob === "number" && Number.isFinite(prob) && prob > 0
        })
        .sort((a, b) => (aiFor(b.horse)?.aiWinProb ?? 0) - (aiFor(a.horse)?.aiWinProb ?? 0) || byScore(a, b))
    : []
  const aiWinRankByRow = new Map<ScoredHorse, number>()
  aiWinRanked.forEach((row, idx) => aiWinRankByRow.set(row, idx + 1))
  const aiWinTop1Set = new Set<ScoredHorse>(aiWinRanked.slice(0, 1))
  const aiWinTop2Set = new Set<ScoredHorse>(aiWinRanked.slice(0, 2))

  // 季節・開催場・馬場・3歳古馬混合のコンテキスト判定
  const venue = (context?.venue ?? "").trim()
  const surface = (context?.surface ?? "").trim()
  const going = (context?.trackCondition ?? "").trim()
  const month = parseMonthFromDate(context?.meetingDate ?? aiPrediction?.racePrediction?.raceDate)
  const isMajor4 = venue.length > 0 && MAJOR_FOUR_VENUES.has(venue)
  const isLocal6 = venue.length > 0 && !isMajor4
  const isHeavyGoing = going === "重" || going === "不良"
  const isDirtHeavy = surface === "ダート" && isHeavyGoing
  const isTurfHeavy = surface === "芝" && isHeavyGoing
  const isSummer = month !== null && month >= 6 && month <= 8
  const isAutumn = month !== null && month >= 9 && month <= 11
  const isWinter = month !== null && (month === 12 || month <= 2)
  const isWesternTurf = surface === "芝" && month !== null && month >= 6 && month <= 9 && WESTERN_TURF_VENUES.has(venue)
  const has3yo = active.some((r) => r.horse.age === 3)
  const has4yoPlus = active.some((r) => r.horse.age >= 4)
  const isMixed3yo4yoSummer = month !== null && month >= 6 && month <= 9 && has3yo && has4yoPlus

  const trainBonusByRow = new Map<ScoredHorse, number>()
  const rescueCtxByRow = new Map<ScoredHorse, CautionRescueContext | undefined>()
  for (const row of active) {
    const tb = trainingBonusOf(row, aiPrediction)
    trainBonusByRow.set(row, tb)
    const awr = aiWinRankByRow.get(row) ?? aiFor(row.horse)?.aiWinRank ?? null
    rescueCtxByRow.set(
      row,
      buildCautionRescueContext(row.evaluation, {
        aiWinRank: awr,
        trainingBonus: tb > 0 ? tb : null,
      })
    )
  }
  const hasTrainPlus = (row: ScoredHorse) => (trainBonusByRow.get(row) ?? 0) >= 2
  const rescueCtxOf = (row: ScoredHorse) => rescueCtxByRow.get(row)
  const pureModalOf = (row: ScoredHorse) => row.evaluation.modal15?.pureScore ?? 0
  const isHotClusterRow = (row: ScoredHorse) => isModalHotCluster(hotCountOf(row), coldCountOf(row))
  const isRescuedDangerPopular = (row: ScoredHorse): boolean => {
    const ctx = rescueCtxOf(row)
    return (
      isDangerPopularBase(
        row.horse.popularity,
        coldCountOf(row),
        Boolean(row.evaluation.jockeyGateDanger),
        row.horse.winOdds,
        ctx
      ) && isDangerPopularRescuedByEvidence(ctx)
    )
  }
  const isPrevHighPaceComeback = (row: ScoredHorse): boolean => {
    if (row.evaluation.tags.includes("前走ハイペース善戦")) return true
    const pci = row.horse.prevPci
    if (pci === null || !Number.isFinite(pci) || pci >= 50) return false
    const pf = row.horse.prevFinish
    const pm = row.horse.prevMarginSec
    return pf !== null && pf > 0 && (pf <= 3 || (pm !== null && Number.isFinite(pm) && pm <= 0.3))
  }
  const isMid3to8Interval = (row: ScoredHorse): boolean => {
    const iv = (row.horse.interval ?? "").trim()
    return (
      iv === "中3週" ||
      iv === "中4週" ||
      iv === "中5週" ||
      iv === "中6週" ||
      iv === "中7週" ||
      iv === "中8週" ||
      iv === "中4〜8週" ||
      iv === "中3〜8週"
    )
  }
  const isFixedTop2Priority = (row: ScoredHorse): boolean => {
    if (isMixed3yo4yoSummer && row.horse.age === 3 && aiWinTop2Set.has(row)) return true
    if (isDirtHeavy && (aiWinTop1Set.has(row) || engineATop1Set.has(row))) return true
    return false
  }
  const isTurfHeavyBoost = (row: ScoredHorse): boolean =>
    isTurfHeavy && (row.evaluation.course.score >= 70 || hasTrainPlus(row) || pureModalOf(row) >= 6)
  const isChaosOrSeasonalPromote = (row: ScoredHorse): boolean =>
    isHotClusterRow(row) || pureModalOf(row) >= 6

  const speedValid = active
    .map((row) => ({ row, sp: effectivePrevSpeedIndex(row) }))
    .filter((entry): entry is { row: ScoredHorse; sp: number } => entry.sp !== null)
    .sort((a, b) => b.sp - a.sp || byScore(a.row, b.row))
  const hasMeaningfulSpeedSpread =
    speedValid.length >= 2 && speedValid[0]!.sp > speedValid[speedValid.length - 1]!.sp
  const prevSpeedTop2Set = new Set<ScoredHorse>(
    hasMeaningfulSpeedSpread ? speedValid.slice(0, 2).map((entry) => entry.row) : []
  )
  const prevSpeedTop3Set = new Set<ScoredHorse>(
    hasMeaningfulSpeedSpread ? speedValid.slice(0, 3).map((entry) => entry.row) : []
  )

  const courseTimeEntries = active
    .map((row) => ({ row, sec: row.horse.bestCourseTimeSec }))
    .filter((entry): entry is { row: ScoredHorse; sec: number } => typeof entry.sec === "number" && Number.isFinite(entry.sec) && entry.sec > 0)
  const courseTimeRankByRow = new Map<ScoredHorse, number>()
  for (const entry of courseTimeEntries) {
    let faster = 0
    for (const peer of courseTimeEntries) {
      if (peer.sec < entry.sec - 1e-6) faster += 1
    }
    courseTimeRankByRow.set(entry.row, faster + 1)
  }

  const isContinueRide = (row: ScoredHorse) => rideFamiliarity(row.horse) === "continue"
  const prevAgariRankOf = (row: ScoredHorse): number | null => {
    const direct = row.evaluation.prevLast3fRank
    if (typeof direct === "number" && Number.isFinite(direct) && direct >= 1) return direct
    const fallback = row.evaluation.paceTreasure?.bestRecentLast3fRank
    if (typeof fallback === "number" && Number.isFinite(fallback) && fallback >= 1) return fallback
    return null
  }
  const isPrevAgariTop3 = (row: ScoredHorse) => {
    const rank = prevAgariRankOf(row)
    return rank !== null && rank <= TOP2_PREV_AGARI_TOP_MAX_RANK
  }
  const isCourseTimeTop3 = (row: ScoredHorse) => {
    const rank = courseTimeRankByRow.get(row)
    return typeof rank === "number" && rank <= TOP2_COURSE_TIME_SHORT_DIRT_MAX_RANK
  }
  const isCourseTimeTop1 = (row: ScoredHorse) => {
    const rank = courseTimeRankByRow.get(row)
    return rank === TOP2_COURSE_TIME_HIGH_CHAOS_DIRT_LONG_MAX_RANK
  }

  const isTop2SpeedSynergy = (row: ScoredHorse) => engineATop2Set.has(row) && prevSpeedTop2Set.has(row)
  const isScoreAndWinTop2 = (row: ScoredHorse) => engineATop2Set.has(row) && aiWinTop2Set.has(row)
  const isCoreAxisCandidate = (row: ScoredHorse) => engineATop2Set.has(row) || aiWinTop2Set.has(row)

  const top2PriorityTier = (row: ScoredHorse): number => {
    if (surfaceDist === "芝_短距離") {
      if (isScoreAndWinTop2(row)) return 1
      if (aiWinTop1Set.has(row)) return 2
      if (isCoreAxisCandidate(row)) return 3
      return 4
    }
    if (surfaceDist === "芝_中長距離") {
      if (aiWinTop1Set.has(row)) return 1
      if (isScoreAndWinTop2(row)) return 2
      if (isCoreAxisCandidate(row)) return 3
      return 4
    }
    if (surfaceDist === "ダート_短距離") {
      if (isTop2SpeedSynergy(row)) return 1
      if (aiWinTop1Set.has(row)) return 2
      if (isScoreAndWinTop2(row)) return 3
      if (isCoreAxisCandidate(row)) return 4
      return 5
    }
    // ダート_中長距離
    if (isScoreAndWinTop2(row)) return 1
    if (aiWinTop1Set.has(row)) return 2
    if (isTop2SpeedSynergy(row)) return 3
    if (isCoreAxisCandidate(row)) return 4
    return 5
  }

  const compareTop2 = (a: ScoredHorse, b: ScoredHorse): number => {
    // 最優先固定：6〜9月3歳古馬混合戦の3歳×AI勝率1〜2位 ／ ダート重不良のAI勝率1位・AIスコア1位
    const fixDiff = (isFixedTop2Priority(a) ? 0 : 1) - (isFixedTop2Priority(b) ? 0 : 1)
    if (fixDiff !== 0) return fixDiff
    // 芝重不良時：コース適性70+・調教加点(+2/+4)・エンジンB(+6+)を優先昇格
    if (isTurfHeavy) {
      const thDiff = (isTurfHeavyBoost(a) ? 0 : 1) - (isTurfHeavyBoost(b) ? 0 : 1)
      if (thDiff !== 0) return thDiff
    }
    // 大波乱時：狙い目集約・エンジンB(+6+)を◎候補へ優先昇格
    if (chaosTier === "大波乱") {
      const hcDiff = (isChaosOrSeasonalPromote(a) ? 0 : 1) - (isChaosOrSeasonalPromote(b) ? 0 : 1)
      if (hcDiff !== 0) return hcDiff
    }
    // 指標4：トップ騎手乗り替わり強化（1〜3人気）の連対軸優先
    const tjDiff = (a.evaluation.target5?.isTopJockeyAxisBoost ? 0 : 1) - (b.evaluation.target5?.isTopJockeyAxisBoost ? 0 : 1)
    if (tjDiff !== 0) return tjDiff
    const tierDiff = top2PriorityTier(a) - top2PriorityTier(b)
    if (tierDiff !== 0) return tierDiff
    const probA = aiFor(a.horse)?.aiWinProb ?? 0
    const probB = aiFor(b.horse)?.aiWinProb ?? 0
    if (surfaceDist === "芝_短距離") {
      if (chaosTier !== "大波乱") {
        const contDiff = (isContinueRide(a) ? 0 : 1) - (isContinueRide(b) ? 0 : 1)
        if (contDiff !== 0) return contDiff
      }
      if (probB !== probA) return probB - probA
      return byScore(a, b)
    }
    if (surfaceDist === "芝_中長距離") {
      if (chaosTier !== "大波乱") {
        const contDiff = (isContinueRide(a) ? 0 : 1) - (isContinueRide(b) ? 0 : 1)
        if (contDiff !== 0) return contDiff
      }
      const agariDiff = (isPrevAgariTop3(a) ? 0 : 1) - (isPrevAgariTop3(b) ? 0 : 1)
      if (agariDiff !== 0) return agariDiff
      if (probB !== probA) return probB - probA
      return byScore(a, b)
    }
    if (surfaceDist === "ダート_短距離") {
      const contDiff = (isContinueRide(a) ? 0 : 1) - (isContinueRide(b) ? 0 : 1)
      if (contDiff !== 0) return contDiff
      const timeDiff = (isCourseTimeTop3(a) ? 0 : 1) - (isCourseTimeTop3(b) ? 0 : 1)
      if (timeDiff !== 0) return timeDiff
      if (probB !== probA) return probB - probA
      return byScore(a, b)
    }
    // ダート_中長距離
    if (chaosTier === "大波乱") {
      const time1Diff = (isCourseTimeTop1(a) ? 0 : 1) - (isCourseTimeTop1(b) ? 0 : 1)
      if (time1Diff !== 0) return time1Diff
    } else {
      const contDiff = (isContinueRide(a) ? 0 : 1) - (isContinueRide(b) ? 0 : 1)
      if (contDiff !== 0) return contDiff
    }
    if (probB !== probA) return probB - probA
    return byScore(a, b)
  }

  const buildTop2Note = (row: ScoredHorse, mark: "◎" | "○", promotedByCourse: boolean): string => {
    const tail = mark === "◎" ? "連対最有力" : "連対有力"
    if (promotedByCourse) {
      const cHot = extractCourseHotCount(row.evaluation)
      return `接戦×コース実績${cHot}軸（騎手×コース好相性）で本命昇格`
    }
    const tier = top2PriorityTier(row)
    const contBit = isContinueRide(row) ? "×継続騎乗" : ""
    if (surfaceDist === "芝_短距離") {
      const tb = chaosTier !== "大波乱" ? contBit : ""
      if (tier === 1) return `芝短距離×AIスコア・勝率上位${tb}で${tail}`
      if (tier === 2) return `芝短距離×AI勝率1位${tb}で${tail}`
      return `芝短距離×上位評価${tb}で${tail}`
    }
    if (surfaceDist === "芝_中長距離") {
      const bits: string[] = []
      if (chaosTier !== "大波乱" && isContinueRide(row)) bits.push("継続騎乗")
      if (isPrevAgariTop3(row)) bits.push("前走上がり3F上位")
      const tb = bits.length > 0 ? `×${bits.join("×")}` : ""
      if (tier === 1) return `芝1600m以上×AI勝率1位${tb}で${tail}`
      if (tier === 2) return `芝1600m以上×AIスコア・勝率上位${tb}で${tail}`
      return `芝1600m以上×上位評価${tb}で${tail}`
    }
    if (surfaceDist === "ダート_短距離") {
      const bits: string[] = []
      if (isContinueRide(row)) bits.push("継続騎乗")
      if (isCourseTimeTop3(row)) bits.push("同コース持ちタイム上位")
      const tb = bits.length > 0 ? `×${bits.join("×")}` : ""
      if (tier === 1) return `ダート短距離×AI・スピード指数上位${tb}で${tail}`
      if (tier === 2) return `ダート短距離×AI勝率1位${tb}で${tail}`
      if (tier === 3) return `ダート短距離×AIスコア・勝率上位${tb}で${tail}`
      return `ダート短距離×上位評価${tb}で${tail}`
    }
    // ダート_中長距離
    if (chaosTier === "大波乱" && isCourseTimeTop1(row)) {
      return `大波乱×同コース持ちタイム1位を重視（${tail}）`
    }
    const tb = chaosTier !== "大波乱" ? contBit : ""
    if (tier === 1) return `ダート1600m以上×AIスコア・勝率上位${tb}で${tail}`
    if (tier === 2) return `ダート1600m以上×AI勝率1位${tb}で${tail}`
    if (tier === 3) return `ダート1600m以上×AI・スピード指数上位${tb}で${tail}`
    return `ダート1600m以上×上位評価${tb}で${tail}`
  }

  const isRowCompleteMinefield = (row: ScoredHorse) =>
    isForcedBatsuOrDrop(row, aiFor(row.horse), rescueCtxOf(row))
  const top2Eligible = (row: ScoredHorse) =>
    !isRowCompleteMinefield(row) &&
    !excludedFromTopThree(row, rescueCtxOf(row), aiFor(row.horse)) &&
    !demotedFromTop2(row, chaosTier, rescueCtxOf(row)) &&
    !(row.horse.winOdds >= MAX_TOP3_ODDS)
  const honmeiEligible = (row: ScoredHorse) =>
    top2Eligible(row) &&
    !isRecoveryHonmeiBlock(coldCountOf(row), rescueCtxOf(row)) &&
    !resolvePrevDoubleDigitLongshotPenalty(row.horse, row.evaluation, aiFor(row.horse)).excluded

  const chosen: ScoredHorse[] = []
  let honmeiPromotedByCourse = false

  const prevStyleOf = (row: ScoredHorse): string =>
    (row.evaluation.prevRunningStyle ?? row.horse.runningStyle ?? "").trim()
  const isUpgradeTennori = (row: ScoredHorse): boolean => {
    if (rideFamiliarity(row.horse) !== "first") return false
    const cur = row.horse.jockeyRideSample?.winRate
    const prev = row.horse.prevJockeyRideSample?.winRate
    return typeof cur === "number" && Number.isFinite(cur) && typeof prev === "number" && Number.isFinite(prev) && cur - prev >= HIMO_UPGRADE_JOCKEY_MIN_DIFF
  }
  const isRerideTop2 = (row: ScoredHorse): boolean =>
    Boolean(row.evaluation.hasPastRerideTop2) || rideFamiliarity(row.horse) === "return"
  const isNormalTennori = (row: ScoredHorse): boolean =>
    !isContinueRide(row) && !isRerideTop2(row) && !isUpgradeTennori(row)
  const ridePriorityTier = (row: ScoredHorse): number => {
    if (isUpgradeTennori(row)) return 1
    if (isRerideTop2(row)) return 2
    if (isContinueRide(row)) return 3
    return 4
  }
  const isMid4to8Interval = (row: ScoredHorse): boolean => {
    const iv = (row.horse.interval ?? "").trim()
    return iv === "中4週" || iv === "中5週" || iv === "中6週" || iv === "中7週" || iv === "中8週" || iv === "中4〜8週"
  }
  const isPrevHighOrBackPaceFrontCloser = (row: ScoredHorse): boolean => {
    const lap = (row.evaluation.prevLapType ?? "").trim()
    const st = prevStyleOf(row)
    const lapOk = lap.includes("ハイ") || lap.includes("後傾") || lap.includes("ミドル")
    return lapOk && (st === "先行" || st === "差し")
  }
  const isRowDangerPopular = (row: ScoredHorse): boolean =>
    isDangerPopularHorse(
      row.horse.popularity,
      coldCountOf(row),
      Boolean(row.evaluation.jockeyGateDanger),
      row.horse.winOdds,
      rescueCtxOf(row)
    )
  const scoreRankByRow = new Map<ScoredHorse, number>()
  ranked.forEach((row, idx) => scoreRankByRow.set(row, idx + 1))

  /**
   * 【×（死に目除外）】3着候補から優先的に外す条件：
   * ・前走脚質が「追込」（特に前走前傾ラップ×追込）
   * ・コース実績2軸以上100%超の免除がない「地雷3軸」「地雷4軸以上」
   * ・堅め・中波乱における「連闘」、および「通常テン乗り×前走上がり3F 6位以下」
   */
  const isDeadThirdCandidate = (row: ScoredHorse): boolean => {
    const style = prevStyleOf(row)
    if (style === "追込") return true
    const ctx = buildCautionRescueContext(row.evaluation)
    if (!isCourseHotCautionExempt(ctx) && coldCountOf(row) >= TOP2_DEMOTE_MIN_COLD_AXES) return true
    if (chaosTier !== "大波乱") {
      if ((row.horse.interval ?? "").trim() === "連闘") return true
      const agari = prevAgariRankOf(row)
      if (isNormalTennori(row) && agari !== null && agari >= HIMO_DEAD_LAST3F_MIN_RANK) return true
    }
    return false
  }

  const matchesSankakuSurfaceDist = (row: ScoredHorse): boolean => {
    const style = prevStyleOf(row)
    const agari = prevAgariRankOf(row)
    if (surfaceDist === "芝_中長距離" || surfaceDist === "ダート_中長距離") {
      return agari !== null && agari >= 1 && agari <= 3 && (style === "先行" || style === "差し")
    }
    if (surfaceDist === "芝_短距離") {
      return style === "逃げ" || style === "先行"
    }
    // ダート_短距離
    return style === "先行" || (agari !== null && agari >= 4 && agari <= 6)
  }

  const top2Safe = ranked.filter(top2Eligible)
  const topSafe = ranked.filter((row) => !isRowCompleteMinefield(row) && !excludedFromTopThree(row, rescueCtxOf(row)))
  const completeMinefieldPool = ranked.filter((row) => isRowCompleteMinefield(row))
  const forcedBatsuPool = ranked.filter((row) => isRowCompleteMinefield(row) || isDeadThirdCandidate(row))
  const nonForcedPool = ranked.filter((row) => !isRowCompleteMinefield(row) && !isDeadThirdCandidate(row))

  const pickSankaku = (fallbackPool: ScoredHorse[]) => {
    const remaining = active.filter((row) => {
      if (chosen.includes(row)) return false
      if (isRowCompleteMinefield(row)) return false
      if (row.evaluation.jockeyGateDanger && !isDangerPopularRescuedByEvidence(rescueCtxOf(row))) return false
      if (Number.isFinite(row.horse.winOdds) && row.horse.winOdds >= MAX_TOP3_ODDS) return false
      if (isDeadThirdCandidate(row)) return false
      // 堅めレースに限り「危険人気馬」も▲の押さえ対象として許可（中波乱・大波乱では拾わない）
      if (isRowDangerPopular(row) && chaosTier !== "堅め") return false
      return true
    })

    const isSankakuGolden = (row: ScoredHorse): boolean => {
      const ev = liveExpectedRoi(row, aiFor(row.horse))
      return hotCountOf(row) >= 2 && hasTrainPlus(row) && ev !== null && ev >= 100 && ev < 150
    }
    const isSankakuSecondary = (row: ScoredHorse): boolean =>
      isUpgradeTennori(row) || isPrevHighPaceComeback(row) || Boolean(row.evaluation.target5?.isTopJockeyAxisBoost)

    if (remaining.length > 0) {
      const sortedSankaku = [...remaining].sort((a, b) => {
        // 最優先：注目2軸+ × 調教加点(+2/+4) × EV100〜149%
        const gDiff = (isSankakuGolden(a) ? 0 : 1) - (isSankakuGolden(b) ? 0 : 1)
        if (gDiff !== 0) return gDiff
        // 次点：テン乗り鞍上強化(+2) ／ 前走Hペース善戦(+6)
        const sDiff = (isSankakuSecondary(a) ? 0 : 1) - (isSankakuSecondary(b) ? 0 : 1)
        if (sDiff !== 0) return sDiff
        const condA = matchesSankakuSurfaceDist(a) ? 0 : 1
        const condB = matchesSankakuSurfaceDist(b) ? 0 : 1
        if (condA !== condB) return condA - condB
        const rideDiff = ridePriorityTier(a) - ridePriorityTier(b)
        if (rideDiff !== 0) return rideDiff
        const neraiA = hasNeraiMe(a) && effectiveColdCountOf(a) <= HIMO_MAX_COLD_AXES ? 0 : 1
        const neraiB = hasNeraiMe(b) && effectiveColdCountOf(b) <= HIMO_MAX_COLD_AXES ? 0 : 1
        if (neraiA !== neraiB) return neraiA - neraiB
        const midModalA = isPureModalMidBand(a) ? 0 : 1
        const midModalB = isPureModalMidBand(b) ? 0 : 1
        if (midModalA !== midModalB) return midModalA - midModalB
        const midJockeyA = isJockeyMidBand(a) ? 0 : 1
        const midJockeyB = isJockeyMidBand(b) ? 0 : 1
        if (midJockeyA !== midJockeyB) return midJockeyA - midJockeyB
        const dpA = isRowDangerPopular(a) ? 1 : 0
        const dpB = isRowDangerPopular(b) ? 1 : 0
        if (dpA !== dpB) return dpA - dpB
        const evA = liveExpectedRoi(a, aiFor(a.horse)) ?? 0
        const evB = liveExpectedRoi(b, aiFor(b.horse)) ?? 0
        const evSweetA = evA >= 100 && evA < 150 ? 0 : 1
        const evSweetB = evB >= 100 && evB < 150 ? 0 : 1
        if (evSweetA !== evSweetB) return evSweetA - evSweetB
        return byScore(a, b)
      })
      take(chosen, sortedSankaku[0])
      return
    }
    for (const row of fallbackPool) {
      if (chosen.length >= 3) break
      if (isRowCompleteMinefield(row)) continue
      take(chosen, row)
    }
  }

  const pickHimoAndBatsu = () => {
    // 完全地雷は☆・△および△補充からも完全排除し、×枠へ隔離する
    const eligible = nonForcedPool.filter((row) => !chosen.includes(row) && !isRowCompleteMinefield(row))

    // ☆（穴ヒモ）：EV150%以上優先を廃止し「EV100〜119% → EV120〜149%」の順で、
    // エンジンB(+6+)＆注意0〜1・コース2軸+免除・洋芝コース適性70+を優先
    const hoshiPool = eligible.filter(
      (row) => effectiveColdCountOf(row) <= HIMO_MAX_COLD_AXES || hasPositiveBadge(row)
    )
    const isHoshiCoreBoost = (row: ScoredHorse): boolean =>
      (pureModalOf(row) >= 6 && coldCountOf(row) <= 1) ||
      isCourseHotCautionExempt(rescueCtxOf(row)) ||
      (isWesternTurf && row.evaluation.course.score >= 70)
    const hoshiTier = (row: ScoredHorse): number => {
      const ev = liveExpectedRoi(row, aiFor(row.horse))
      if (ev !== null && ev >= 100 && ev < 120) return 1
      if (ev !== null && ev >= 120 && ev < 150) return 2
      if (isHoshiCoreBoost(row)) return 3
      if (isMid4to8Interval(row) || isPrevHighOrBackPaceFrontCloser(row)) return 4
      if (hasNeraiMe(row)) return 5
      if (ev !== null && ev >= 150) return 6
      if (ev !== null && ev < HIMO_LOW_EV_THRESHOLD && !hasPositiveBadge(row)) return 8
      return 7
    }
    const hoshiSorted = [...hoshiPool].sort((a, b) => {
      const tDiff = hoshiTier(a) - hoshiTier(b)
      if (tDiff !== 0) return tDiff
      const bDiff = (isHoshiCoreBoost(a) ? 0 : 1) - (isHoshiCoreBoost(b) ? 0 : 1)
      if (bDiff !== 0) return bDiff
      const evA = liveExpectedRoi(a, aiFor(a.horse)) ?? 0
      const evB = liveExpectedRoi(b, aiFor(b.horse)) ?? 0
      if (evB !== evA) return evB - evA
      const coldDiff = effectiveColdCountOf(a) - effectiveColdCountOf(b)
      if (coldDiff !== 0) return coldDiff
      return byScore(a, b)
    })
    if (chosen.length < 4 && hoshiSorted[0]) {
      take(chosen, hoshiSorted[0])
    }

    // △（連下）：完全地雷を除外し、AI勝率2〜5位・AIスコア2〜5位・案C4（注意4軸以下の狙い目2〜3個×実力相乗／過剰4個以上単独減衰）で選出
    const deltaRemaining = active.filter(
      (row) => !chosen.includes(row) && !isRowCompleteMinefield(row) && !isDeadThirdCandidate(row)
    )
    const deltaStrengthCountOf = (row: ScoredHorse): { strCount: number; hasWin10: boolean } => {
      let strCount = 0
      const plusItems = row.evaluation.scoreBreakdown?.plusItems ?? []
      const hasSpeedBacking =
        prevSpeedTop3Set.has(row) ||
        plusItems.some((item) => item.label.includes("基準指数+3超"))
      if (hasSpeedBacking) strCount += 1
      const hasScoreA =
        (Number.isFinite(row.evaluation.score) && row.evaluation.score >= 68) ||
        row.evaluation.rank === "S" ||
        row.evaluation.rank === "A"
      if (hasScoreA) strCount += 1
      const aiProb = aiFor(row.horse)?.aiWinProb
      const hasWin10 = typeof aiProb === "number" && Number.isFinite(aiProb) && aiProb >= 0.1
      if (hasWin10) strCount += 1
      const ctRank = courseTimeRankByRow.get(row)
      const hasTimeBacking =
        (typeof ctRank === "number" && ctRank <= 2) ||
        plusItems.some((item) => item.label.includes("基準タイム超え")) ||
        row.evaluation.tags.some((tag) => tag.includes("持ちタイム最速") || tag.includes("持ちタイム上位"))
      if (hasTimeBacking) strCount += 1
      return { strCount, hasWin10 }
    }
    const deltaCoreScore = (row: ScoredHorse): number => {
      let c = 0
      const awr = aiWinRankByRow.get(row) ?? 99
      if (awr >= 2 && awr <= 5) c += 2
      const sr = scoreRankByRow.get(row) ?? 99
      if (sr >= 2 && sr <= 5) c += 2
      // 案C4（直近5年間16,529R・22.9万走厳密PIT最適）：
      // 注意4軸以下を対象に、「狙い目2〜3個×実力指標あり」+3点、「AI勝率10%以上 または 実力2指標以上」+2点、
      // 「注意1軸以下かつ狙い目2〜3個単独」+1点、実力裏付けのない「狙い目4個以上の過剰単独」を-1点減衰
      const hot = hotCountOf(row)
      const cold = effectiveColdCountOf(row)
      if (cold <= BATSU_FORCE_COLD_AXES) {
        const { strCount, hasWin10 } = deltaStrengthCountOf(row)
        if (hot >= 2 && hot <= 3 && strCount >= 1) {
          c += 3
        } else if (hasWin10 || strCount >= 2) {
          c += 2
        } else if (cold <= 1 && hot >= 2 && hot <= 3) {
          c += 1
        } else if (hot >= 4 && strCount === 0) {
          c -= 1
        }
      }
      if (isMid4to8Interval(row)) c += 1
      const ag = prevAgariRankOf(row)
      if (ag !== null && ag >= 1 && ag <= HIMO_DELTA_LAST3F_MAX_RANK) c += 1
      return c
    }
    const deltaSorted = [...deltaRemaining].sort((a, b) => {
      const cDiff = deltaCoreScore(b) - deltaCoreScore(a)
      if (cDiff !== 0) return cDiff
      const evA = liveExpectedRoi(a, aiFor(a.horse))
      const evB = liveExpectedRoi(b, aiFor(b.horse))
      const lowNoBadgeA = evA !== null && evA < HIMO_LOW_EV_THRESHOLD && !hasPositiveBadge(a) ? 1 : 0
      const lowNoBadgeB = evB !== null && evB < HIMO_LOW_EV_THRESHOLD && !hasPositiveBadge(b) ? 1 : 0
      if (lowNoBadgeA !== lowNoBadgeB) return lowNoBadgeA - lowNoBadgeB
      return byScore(a, b)
    })
    for (const row of deltaSorted) {
      if (chosen.length >= 5) break
      take(chosen, row)
    }
    // 非完全地雷からのみ△を補完（完全地雷は絶対に△に入れない）
    if (chosen.length < 5) {
      const safeFallback = active.filter((row) => !chosen.includes(row) && !isRowCompleteMinefield(row))
      for (const row of safeFallback) {
        if (chosen.length >= 5) break
        take(chosen, row)
      }
    }
    // ×（純粋6番手評価枠）：注意5軸以上（5〜6軸の地雷帯）は×枠からも完全排除（無印）。
    // 注意3〜4軸の既存条件付き許容ルールは維持しつつ、非地雷の6番手評価馬（deltaSorted）を優先して×へ選出する。
    const batsuNotHardExcluded = (row: ScoredHorse) => effectiveColdCountOf(row) < BATSU_HARD_EXCLUDE_COLD_AXES
    const batsuPrimary = deltaSorted.filter(batsuNotHardExcluded)
    const batsuSecondary = active.filter((row) => !chosen.includes(row) && batsuNotHardExcluded(row))
    for (const row of [...batsuPrimary, ...batsuSecondary]) {
      if (chosen.length >= MARKS.length) break
      take(chosen, row)
    }
  }

  const hasZeroBase = active.some((row) => Boolean(row.evaluation.zeroBase))
  if (hasZeroBase) {
    // 柱3：「8舞台 × ゼロベース新波乱度別」役割別・動的印選出（◎単複 / ○複勝・3着内率 / ▲以下3着内率最大化）
    const zbOf = (row: ScoredHorse) => row.evaluation.zeroBase
    const isNoiseHorse = (row: ScoredHorse): boolean => {
      const zb = zbOf(row)
      const odds = Number.isFinite(row.horse.winOdds) && row.horse.winOdds > 0 ? row.horse.winOdds : 0
      const pWin = zb?.pWin ?? aiFor(row.horse)?.aiWinProb ?? 0
      if (pWin > 0 && pWin < 0.02) return true
      if (odds >= 50) {
        const highChaosRebound =
          chaosTier === "大波乱" && odds < 60 && Boolean(row.evaluation.reboundFrontRunner?.isMatch)
        if (!highChaosRebound) return true
      }
      return false
    }
    const nonNoise = active.filter((row) => !isNoiseHorse(row) && !isForcedBatsuOrDrop(row, aiFor(row.horse)))
    const eligibleAxis = nonNoise.filter((row) => !excludedFromTopThree(row))
    const axisPool = eligibleAxis.length > 0 ? eligibleAxis : nonNoise.length > 0 ? nonNoise : active

    // 1. ◎（単複回収・軸精度最大化）：低波乱=実力最上位 / 中波乱=P_win×EV_winバランス / 高波乱(上位18〜20%)=EV100%+中穴抜擢
    const honmeiCandidates = axisPool.filter(honmeiEligible)
    const hPool = honmeiCandidates.length > 0 ? honmeiCandidates : axisPool
    let honmeiPick: ScoredHorse | undefined
    if (chaosTier === "堅め") {
      honmeiPick = [...hPool].sort((a, b) => {
        const za = zbOf(a)
        const zb = zbOf(b)
        const sa = (za?.pWin ?? 0) * 0.65 + (za?.pPlace ?? 0) * 0.35 - ((za?.evWin ?? 100) < 65 && (za?.pWin ?? 0) < 0.28 ? 0.04 : 0)
        const sb = (zb?.pWin ?? 0) * 0.65 + (zb?.pPlace ?? 0) * 0.35 - ((zb?.evWin ?? 100) < 65 && (zb?.pWin ?? 0) < 0.28 ? 0.04 : 0)
        return sb - sa || byScore(a, b)
      })[0]
    } else if (chaosTier === "大波乱") {
      const highValuePool = hPool.filter((row) => {
        const z = zbOf(row)
        const odds = row.horse.winOdds
        return (
          Boolean(z) &&
          (z?.pWin ?? 0) >= 0.03 &&
          (!Number.isFinite(odds) || odds <= 0 || odds < 50) &&
          ((z?.evWin ?? 0) >= 100 || (z?.evPlace ?? 0) >= 100)
        )
      })
      const targetPool = highValuePool.length > 0 ? highValuePool : hPool
      honmeiPick = [...targetPool].sort((a, b) => {
        const za = zbOf(a)
        const zb = zbOf(b)
        const sa = ((za?.evWin ?? 80) * 0.5 + (za?.evPlace ?? 80) * 0.5) / 100 + (za?.pWin ?? 0) * 1.2 + (za?.conditionAdj ?? 0) * 0.2
        const sb = ((zb?.evWin ?? 80) * 0.5 + (zb?.evPlace ?? 80) * 0.5) / 100 + (zb?.pWin ?? 0) * 1.2 + (zb?.conditionAdj ?? 0) * 0.2
        return sb - sa || byScore(a, b)
      })[0]
    } else {
      honmeiPick = [...hPool].sort((a, b) => {
        const za = zbOf(a)
        const zb = zbOf(b)
        const sa = (za?.pWin ?? 0) * 1.8 + Math.min(1.5, (za?.evWin ?? 85) / 100) * 0.35 + (za?.conditionAdj ?? 0) * 0.15
        const sb = (zb?.pWin ?? 0) * 1.8 + Math.min(1.5, (zb?.evWin ?? 85) / 100) * 0.35 + (zb?.conditionAdj ?? 0) * 0.15
        return sb - sa || byScore(a, b)
      })[0]
    }
    take(chosen, honmeiPick)

    // 2. ○（複勝回収・3着内率最大化）：P_place 0.75 × EV_place 0.25 の安定妙味重視
    const taikouPool = axisPool.filter((row) => !chosen.includes(row))
    const taikouPick = [...taikouPool].sort((a, b) => {
      const za = zbOf(a)
      const zb = zbOf(b)
      const sa = (za?.pPlace ?? 0) * 0.75 + Math.min(1.4, (za?.evPlace ?? 85) / 100) * 0.25
      const sb = (zb?.pPlace ?? 0) * 0.75 + Math.min(1.4, (zb?.evPlace ?? 85) / 100) * 0.25
      return sb - sa || byScore(a, b)
    })[0]
    take(chosen, taikouPick)

    // 3. ▲・☆・△・×（3着内率最大化）：単勝50倍以上・AI勝率2%未満・完全地雷を足切りし P_place 降順で序列維持
    const remainOrdered = [...nonNoise]
      .filter((row) => !chosen.includes(row) && effectiveColdCountOf(row) < BATSU_HARD_EXCLUDE_COLD_AXES)
      .sort((a, b) => {
        const za = zbOf(a)
        const zb = zbOf(b)
        const sa = (za?.pPlace ?? 0) + (za?.conditionAdj ?? 0) * 0.08
        const sb = (zb?.pPlace ?? 0) + (zb?.conditionAdj ?? 0) * 0.08
        return sb - sa || byScore(a, b)
      })
    for (const row of remainOrdered) {
      if (chosen.length >= MARKS.length) break
      take(chosen, row)
    }
    // 頭数が少ない場合の安全フォールバック（注意5軸以上は×からも除外）
    if (chosen.length < MARKS.length) {
      const fallback = active
        .filter((row) => !chosen.includes(row) && !isNoiseHorse(row) && effectiveColdCountOf(row) < BATSU_HARD_EXCLUDE_COLD_AXES)
        .sort((a, b) => (zbOf(b)?.pPlace ?? 0) - (zbOf(a)?.pPlace ?? 0) || byScore(a, b))
      for (const row of fallback) {
        if (chosen.length >= MARKS.length) break
        take(chosen, row)
      }
    }
  } else if (hasAi) {
    // 1. ◎・○（1着・連対の軸枠）：芝・ダート×距離2区分×波乱度別の連対率最大化ロジック
    const sortedTop2Safe = [...top2Safe].sort(compareTop2)
    const headSource = [...sortedTop2Safe]
    for (const row of nonForcedPool) {
      if (headSource.length >= 3) break
      if (!headSource.includes(row) && !excludedFromTopThree(row)) headSource.push(row)
    }
    for (const row of nonForcedPool) {
      if (headSource.length >= 3) break
      if (!headSource.includes(row)) headSource.push(row)
    }
    for (const row of forcedBatsuPool) {
      if (headSource.length >= 3) break
      if (!headSource.includes(row)) headSource.push(row)
    }

    const honmeiPool = headSource.filter(honmeiEligible)
    const honmeiTop = honmeiPool[0]
    // プラス案2（維持）：スコア差5点以内 ＋ ピンポイントコース100%超え2軸以上（かつ暫定1位より多い） ＋ 騎手×コース100%超え必須で◎繰り上げ
    const topCourseHotCount = honmeiTop ? extractCourseHotCount(honmeiTop.evaluation) : 0
    const coursePriorityPick = honmeiTop
      ? honmeiPool
          .filter((row) => {
            if (row === honmeiTop) return false
            if (honmeiTop.evaluation.score - row.evaluation.score > HONMEI_COURSE_PRIORITY_SCORE_WINDOW) {
              return false
            }
            const courseHot = extractCourseHotCount(row.evaluation)
            return (
              courseHot >= COURSE_HOT_EXEMPT_MIN_AXES &&
              courseHot > topCourseHotCount &&
              hasJockeyCourseHot(row.evaluation)
            )
          })
          .sort(
            (a, b) =>
              extractCourseHotCount(b.evaluation) - extractCourseHotCount(a.evaluation) ||
              byScore(a, b)
          )[0]
      : undefined
    if (coursePriorityPick) honmeiPromotedByCourse = true
    const honmeiPick = coursePriorityPick ?? honmeiTop ?? headSource[0]
    take(chosen, honmeiPick)

    // ○（対抗軸）：夏主要4場・秋ローカル6場は「狙い目集約／エンジンB(+6+)」を優先昇格、
    // 冬（12〜2月）は「中3〜8週×調教加点(+2/+4)」「救済された危険人気馬」を優先評価
    // ※スコア下位馬の飛び級逆転を防ぐため、季節別○優先は「スコア上位4頭以内 または ◎とのスコア差6点以内」に限定
    const taikouCandidates = headSource.filter((row) => !chosen.includes(row))
    const taikouEligiblePool = taikouCandidates.filter(top2Eligible)
    const honmeiScore = honmeiPick?.evaluation.score ?? ranked[0]?.evaluation.score ?? 0
    const isSeasonalTaikouBand = (row: ScoredHorse): boolean => {
      const rank = scoreRankByRow.get(row) ?? 99
      return rank <= SEASONAL_TAIKOU_MAX_SCORE_RANK || honmeiScore - row.evaluation.score <= SEASONAL_TAIKOU_MAX_SCORE_GAP
    }
    let taikouPick: ScoredHorse | undefined
    if (taikouEligiblePool.length > 0) {
      if ((isSummer && isMajor4) || (isAutumn && isLocal6)) {
        taikouPick =
          taikouEligiblePool.find((row) => isSeasonalTaikouBand(row) && isChaosOrSeasonalPromote(row)) ??
          taikouEligiblePool[0]
      } else if (isWinter) {
        taikouPick =
          taikouEligiblePool.find(
            (row) =>
              isSeasonalTaikouBand(row) &&
              ((isMid3to8Interval(row) && hasTrainPlus(row)) || isRescuedDangerPopular(row))
          ) ?? taikouEligiblePool[0]
      } else {
        taikouPick = taikouEligiblePool[0]
      }
    } else {
      taikouPick = taikouCandidates[0]
    }
    take(chosen, taikouPick)

    // 2. ▲（単穴枠）：狙い目＋注意0〜3軸以内 → エンジンB 3〜5点帯／騎手点50〜64点 → 次点
    pickSankaku([...topSafe.filter((row) => !isForcedBatsuOrDrop(row, aiFor(row.horse))), ...headSource])

    // 3. ☆・△（3連系ヒモ穴専用枠）および ×（危険・消し枠）
    pickHimoAndBatsu()
  } else {
    const top5Base = new Set(
      [...active]
        .sort(
          (a, b) =>
            b.evaluation.baseScore - a.evaluation.baseScore ||
            b.evaluation.score - a.evaluation.score ||
            a.horse.number - b.horse.number
        )
        .slice(0, 5)
    )
    const sortedTop2Safe = [...top2Safe].sort(compareTop2)
    const ordered = [...sortedTop2Safe, ...nonForcedPool.filter((row) => !sortedTop2Safe.includes(row)), ...forcedBatsuPool]
    const honmeiPool = ordered.filter(honmeiEligible)
    const honmeiTop = honmeiPool[0]
    const topCourseHotCount = honmeiTop ? extractCourseHotCount(honmeiTop.evaluation) : 0
    const coursePriorityPick = honmeiTop
      ? honmeiPool
          .filter((row) => {
            if (row === honmeiTop) return false
            if (honmeiTop.evaluation.score - row.evaluation.score > HONMEI_COURSE_PRIORITY_SCORE_WINDOW) {
              return false
            }
            const courseHot = extractCourseHotCount(row.evaluation)
            return (
              courseHot >= COURSE_HOT_EXEMPT_MIN_AXES &&
              courseHot > topCourseHotCount &&
              hasJockeyCourseHot(row.evaluation)
            )
          })
          .sort(
            (a, b) =>
              extractCourseHotCount(b.evaluation) - extractCourseHotCount(a.evaluation) ||
              byScore(a, b)
          )[0]
      : undefined
    if (coursePriorityPick) honmeiPromotedByCourse = true
    const honmeiPick =
      coursePriorityPick ??
      honmeiPool.find((row) => isTop2SpeedSynergy(row)) ??
      (honmeiTop
        ? honmeiPool.find(
            (row) =>
              affinityCount(row, aiFor(row.horse)) >= AFFINITY_HONMEI &&
              row.evaluation.score >= honmeiTop.evaluation.score - HONMEI_AFFINITY_WINDOW &&
              top5Base.has(row)
          )
        : undefined) ??
      ordered.find((row) => honmeiEligible(row) && top5Base.has(row) && row.evaluation.badge === "軸候補") ??
      ordered.find((row) => honmeiEligible(row) && top5Base.has(row)) ??
      honmeiTop ??
      ordered[0]
    take(chosen, honmeiPick)
    take(
      chosen,
      sortedTop2Safe.find((row) => !chosen.includes(row) && isTop2SpeedSynergy(row)) ??
        sortedTop2Safe.find((row) => !chosen.includes(row) && top5Base.has(row) && POSITIVE.has(row.evaluation.badge)) ??
        sortedTop2Safe.find((row) => !chosen.includes(row) && top5Base.has(row)) ??
        sortedTop2Safe.find((row) => !chosen.includes(row)) ??
        ordered.find((row) => !chosen.includes(row))
    )
    pickSankaku(ordered)
    pickHimoAndBatsu()
  }

  return chosen.map((row, index) => {
    const ai = aiFor(row.horse) ?? null
    const mark = MARKS[index]
    const top2Note =
      mark === "◎" || mark === "○"
        ? buildTop2Note(row, mark, mark === "◎" && honmeiPromotedByCourse)
        : null
    const demoteNote =
      mark !== "◎" && mark !== "○" && isCoreAxisCandidate(row)
        ? top2DemoteReasonOf(row, chaosTier)
        : null
    return {
      mark,
      number: row.horse.number,
      name: row.horse.name,
      reason: reasonOf(row, ai, mark, top2Note, demoteNote),
      score: row.evaluation.score,
      pureModalScore: row.evaluation.modal15 ? row.evaluation.modal15.pureScore : null,
      modalHotCount: row.evaluation.modal15 ? row.evaluation.modal15.hotCount : null,
      modalColdCount: row.evaluation.modal15 ? row.evaluation.modal15.coldCount : null,
      winProb: ai ? ai.aiWinProb : null,
      expectedRoi: liveExpectedRoi(row, ai),
      winOdds: row.horse.winOdds > 0 ? row.horse.winOdds : null,
      popularity: row.horse.popularity > 0 ? row.horse.popularity : null,
      valueSpecial: row.evaluation.badge === "妙味特注",
    }
  })
}

function courseCharacterNote(race: UpcomingRace, entries: RaceEntry[]): string {
  const exact = entries.filter(
    (entry) => entry.venue === race.venue && entry.surface === race.surface && entry.distance === race.distance
  )
  const insights: string[] = []

  if (exact.length >= 24) {
    const inner = summarize(exact.filter((e) => e.gate >= 1 && e.gate <= 3))
    const outer = summarize(exact.filter((e) => e.gate >= 6 && e.gate <= 8))
    if (inner.starts >= 8 && outer.starts >= 8) {
      if (inner.showRate - outer.showRate >= 4.5) {
        insights.push("内枠（1〜3枠）の好走率が目立つコース傾向")
      } else if (outer.showRate - inner.showRate >= 4.5) {
        insights.push("外枠（6〜8枠）が伸びやすいコース傾向")
      }
    }
    const front = summarize(exact.filter((e) => e.runningStyle === "逃げ" || e.runningStyle === "先行"))
    const back = summarize(exact.filter((e) => e.runningStyle === "差し" || e.runningStyle === "追込"))
    if (front.starts >= 10 && back.starts >= 10) {
      if (front.showRate - back.showRate >= 8) {
        insights.push("先行勢の粘りが利く舞台")
      } else if (back.showRate - front.showRate >= 6) {
        insights.push("直線で差し脚が届きやすい舞台")
      }
    }
  }

  if (insights.length === 0) {
    if (race.surface === "芝") {
      if (race.venue === "東京" || (race.venue === "新潟" && race.distance >= 1600)) {
        insights.push("直線の長いコース形態で末脚の質とトップスピードの持続力が問われる舞台")
      } else if (race.venue === "中山" || race.venue === "福島" || race.venue === "小倉" || race.venue === "函館" || race.venue === "札幌") {
        insights.push("コーナーワークと機動力が物を言う小回り寄りのコース形態")
      } else if (race.venue === "京都" || race.venue === "阪神" || race.venue === "中京") {
        insights.push("立ち回りの巧さと直線でのギアチェンジ性能が試される舞台")
      }
    } else if (race.surface === "ダート") {
      if (race.distance <= 1400) {
        insights.push("テンからスピードと先行ポジションの確保が重要になるダート短距離戦")
      } else {
        insights.push("道中の立ち回りと持続的なスタミナが問われるダート中長距離戦")
      }
    }
  }

  const going = (race.trackCondition ?? "").trim()
  if (going === "重" || going === "不良") {
    insights.push(
      race.surface === "芝"
        ? `${going}馬場で時計を要するタフな馬場状態のため、パワー型と道悪適性を重視したい`
        : `${going}馬場で脚抜きの良い高速決着になりやすく、前付けできるスピード型に警戒したい`
    )
  } else if (going === "稍重" && race.surface === "芝") {
    insights.push("稍重馬場で通常より持続力が求められるコンディション")
  }

  const loop =
    race.courseLoop === "内" || race.courseLoop === "外"
      ? race.courseLoop
      : race.venue === "京都" || race.venue === "中山" || race.venue === "阪神" || race.venue === "新潟"
        ? race.courseLoop
        : null
  if (loop === "内" || loop === "外") {
    insights.unshift(`${loop === "内" ? "内回り" : "外回り"}でコーナー半径と直線までの距離感が決まるコース形態`)
  }

  if (insights.length === 0) return ""
  return `${race.venue}${race.surface}${race.distance}mは${insights.join("。")}。`
}

const HYBRID_PROFILES_MERGED = { ...VENUE_DISTANCE_MARK_PROFILES_V54, ...VENUE_DISTANCE_MARK_PROFILES_V60 }

const ATOM_COMMENT_LABELS: Record<string, string> = {
  pci_high: "PCI高水準",
  pci_low: "ハイペース消耗型",
  pci3_high: "道中PCI高め",
  lap_slow: "スロー逃げ残り筋",
  lap_fast: "ハイペース捲り",
  weight_plus: "馬体重増勢",
  weight_minus: "馬体重減勢",
  style_差し: "前傾差し脚",
  style_追込: "迫力ある追込脚",
  jockey_ten: "騎手10%超勝率",
  "odds_7.0-14.9": "中穴帯妙味",
  "odds_15.0-29.9": "穴馬帯条件",
  prev_23: "前走着順2〜3着",
  prev_49: "前走着順4〜9着",
  interval_rest: "休み明け初戦",
  meet_open: "オープン・重賞クラス",
}

function venueDistanceCtxOf(row: ScoredHorse, race: UpcomingRace) {
  const pitStyleRaw = (row.evaluation.reboundFrontRunner?.prev1Style ?? "").trim()
  const pitPrevRunningStyle: RunningStyle | null =
    pitStyleRaw === "逃げ" || pitStyleRaw === "先行" || pitStyleRaw === "差し" || pitStyleRaw === "追込" ? pitStyleRaw : null
  return {
    race,
    horse: row.horse,
    pitPrevRunningStyle,
    sireLine: null,
    farm: null,
  }
}

function hybridCoursePreface(race: UpcomingRace): string {
  const seg = resolveVer54SegmentId(race)
  if (!seg) return ""
  const profile = HYBRID_PROFILES_MERGED[seg as keyof typeof HYBRID_PROFILES_MERGED]
  if (!profile) return ""
  const modeNote = profile.hybrid === "full6" ? "6印フル連動" : "ヒモ逆転特化連動"
  return `本レースは${profile.label}のハイブリッド印（${modeNote}）対象で、コース別最適化と8舞台基盤を合成した評価です。`
}

function topHybridAtomPhrases(race: UpcomingRace, ctx: ReturnType<typeof venueDistanceCtxOf>, limit = 2): string[] {
  const hit = computeVenueDistanceMarkScore(race, ctx)
  if (!hit) return []
  const profile = VENUE_DISTANCE_MARK_PROFILES[hit.segmentId]
  if (!profile) return []
  const out: string[] = []
  const sorted = [...profile.weights].sort((a, b) => b.weight - a.weight)
  for (const w of sorted) {
    if (!evaluateVenueDistanceAtom(w.atomId, ctx)) continue
    out.push(ATOM_COMMENT_LABELS[w.atomId] ?? `コース重点因子（${w.atomId}）`)
    if (out.length >= limit) break
  }
  return out
}

function gateFormationNote(active: ScoredHorse[], nigeLeadRows: ScoredHorse[], preDraw: boolean): string {
  if (preDraw) return ""
  const fronts = active.filter((r) => {
    const s = r.horse.runningStyle
    return s === "逃げ" || s === "先行"
  })
  if (fronts.length === 0) return ""
  const inner = fronts.filter((r) => r.horse.gate >= 1 && r.horse.gate <= 4)
  const outer = fronts.filter((r) => r.horse.gate >= 5)
  const nigeInner = nigeLeadRows.filter((r) => r.horse.gate >= 1 && r.horse.gate <= 4)
  const parts: string[] = []

  if (nigeLeadRows.length === 1) {
    const solo = nigeLeadRows[0]!
    const ref = horseRef(solo.horse.number, solo.horse.name)
    if (solo.horse.gate >= 1 && solo.horse.gate <= 3) {
      parts.push(`${ref}が内枠から単騎逃げを演じれば隊列は五分一途`)
    } else if (solo.horse.gate >= 6) {
      parts.push(`${ref}の外枠単騎逃げにより道中タメの効いた流れになりやすい`)
    } else {
      parts.push(`${ref}の単騎逃げ濃厚で、他先行は番手を選ぶ見立て`)
    }
  } else if (nigeLeadRows.length >= 2) {
    if (nigeInner.length >= 2) {
      parts.push("内枠複数から逃げ・先行がぶつかりハナ争いが激化しやすい配置")
    } else {
      parts.push(`逃げ実績馬${nigeLeadRows.length}頭が並び、序盤の脚取りが展開の分岐点`)
    }
  } else if (inner.length >= 4 && outer.length <= 1) {
    parts.push(`内枠に先行${inner.length}頭が集中し、内前の粘り込みが意識される枠順`)
  } else if (outer.length >= 3 && inner.length <= 2) {
    parts.push(`外枠から先行${outer.length}頭が並び、道中のロスと横跋涉が課題になりやすい`)
  } else if (inner.length >= 2 && outer.length >= 2) {
    parts.push(`内枠先行${inner.length}頭・外枠先行${outer.length}頭で隊列の緩急が分かれる`)
  }

  if (parts.length === 0) return ""
  return `枠順面では${parts[0]}。`
}

function fieldTenQualityNote(active: ScoredHorse[]): string {
  const f3 = active
    .map((r) => r.horse.prevFirst3f)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 30 && v < 50)
  if (f3.length < 4) return ""
  const mean = Math.round((f3.reduce((sum, v) => sum + v, 0) / f3.length) * 10) / 10
  if (mean <= 34.8) {
    return `テン面ではメンバー前走の前半3F平均が${mean}秒付近と鋭く、序盤から脚を競う展開になりやすい。`
  }
  if (mean >= 36.5) {
    return `テン面では前半3F平均${mean}秒前後とそこまで鋭くなく、位置取りと上がりの兼ね合いが勝負の焦点になりやすい。`
  }
  return ""
}

const PACE_MIN_VALID_PCI_HORSES = 4

function compactHorseName(value: string): string {
  return value.replace(/[\s\u3000]+/g, "").trim()
}

function validPciOf(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 15 && value <= 95 ? value : null
}

/**
 * 厳密PIT（対象レース開催日より前の確定走のみ参照）で
 * 1) 出走メンバーの前走PCI平均（fieldMeanPci）
 * 2) 近3走以内の逃げ実績馬頭数（nige3Count）
 * 3) 先行勢割合（frontRatio）
 * を算出し、芝／ダート別の基準帯域で H / M / S ペースを判定する。
 */
function paceAnalysisNote(
  race: UpcomingRace,
  active: ScoredHorse[],
  entries: RaceEntry[]
): { text: string; pace: "fast" | "middle" | "slow"; nige3Horses: ScoredHorse[] } {
  const total = active.length || 1
  const cutoffDate = (race.meetingDate ?? "").slice(0, 10)
  const activeNameSet = new Set(active.map((r) => compactHorseName(r.horse.name)).filter(Boolean))

  // 厳密PIT: 対象レース開催日より前の確定走のみを馬別に抽出
  const pastByHorse = new Map<string, Array<{ date: string; id: string; style: string; pci: number | null; dedupeKey: string }>>()
  for (const entry of entries) {
    if (!entry || entry.finish <= 0) continue
    const hKey = compactHorseName(entry.horse)
    if (!hKey || !activeNameSet.has(hKey)) continue
    const eDate = (entry.date ?? "").slice(0, 10)
    if (cutoffDate.length === 10 && eDate.length === 10 && eDate >= cutoffDate) continue
    const pci = validPciOf(entry.pci) ?? validPciOf(pciValue(entry.finishTimeSec, entry.last3f, entry.distance))
    const row = {
      date: eDate,
      id: entry.id ?? "",
      style: (entry.runningStyle ?? "").trim(),
      pci,
      dedupeKey: `${eDate}|${entry.venue}|${entry.distance}|${entry.finish}`,
    }
    const list = pastByHorse.get(hKey)
    if (list) list.push(row)
    else pastByHorse.set(hKey, [row])
  }

  const nige3Horses: ScoredHorse[] = []
  const prevPcis: number[] = []
  let frontCount = 0
  let backCount = 0

  for (const row of active) {
    const hKey = compactHorseName(row.horse.name)
    const rawPast = pastByHorse.get(hKey)
    let hasNige3 = false
    let horsePrevPci = validPciOf(row.horse.prevPci)

    if (rawPast && rawPast.length > 0) {
      rawPast.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
      const seen = new Set<string>()
      let taken = 0
      for (const p of rawPast) {
        if (seen.has(p.dedupeKey)) continue
        seen.add(p.dedupeKey)
        if (taken === 0 && horsePrevPci === null && p.pci !== null) {
          horsePrevPci = p.pci
        }
        if (p.style === "逃げ") hasNige3 = true
        taken += 1
        if (taken >= 3) break
      }
    } else if (row.horse.runningStyle === "逃げ") {
      hasNige3 = true
    }

    if (hasNige3) nige3Horses.push(row)
    if (horsePrevPci !== null) prevPcis.push(horsePrevPci)
    if (row.horse.runningStyle === "逃げ" || row.horse.runningStyle === "先行") frontCount += 1
    else if (row.horse.runningStyle === "差し" || row.horse.runningStyle === "追込") backCount += 1
  }

  const nige3Count = nige3Horses.length
  const frontRatio = frontCount / total
  const nige3Names = nige3Horses
    .slice(0, 3)
    .map((r) => horseRef(r.horse.number, r.horse.name))
    .join("・")
  const hasEnoughPci = prevPcis.length >= PACE_MIN_VALID_PCI_HORSES
  const fieldMeanPci = hasEnoughPci
    ? Math.round((prevPcis.reduce((sum, v) => sum + v, 0) / prevPcis.length) * 10) / 10
    : null

  // 芝・ダート別の持ちPCI平均基準帯域（OOS 5,961レース検証ベース）
  const isTurf = race.surface === "芝"
  const fastBase = isTurf ? 50.0 : 47.8
  const fastSub = isTurf ? 50.8 : 48.8
  const slowBase = isTurf ? 52.5 : 50.0
  const slowSub = isTurf ? 51.8 : 49.0

  if (fieldMeanPci !== null) {
    if (fieldMeanPci <= fastBase || (fieldMeanPci <= fastSub && (nige3Count >= 4 || frontRatio >= 0.55))) {
      const leadNote =
        nige3Count >= 2
          ? `${nige3Names}ら近3走逃げ実績馬が${nige3Count}頭揃い、`
          : `先行勢も${frontCount}頭と多く、`
      return {
        pace: "fast",
        nige3Horses,
        text: `展開面はメンバー全体の持ちPCI平均が${fieldMeanPci.toFixed(1)}と低く（ハイペース型揃い）、${leadNote}前半から締まったハイペース想定。消耗戦になれば差し・追込勢（${backCount}頭）の台頭に警戒したい。`,
      }
    }
    if (fieldMeanPci >= slowBase || (fieldMeanPci >= slowSub && nige3Count <= 1)) {
      if (nige3Count === 1) {
        return {
          pace: "slow",
          nige3Horses,
          text: `展開面はメンバー全体の持ちPCI平均が${fieldMeanPci.toFixed(1)}と高め（スロー型中心）で、${nige3Names}の単騎逃げ濃厚。序盤はマイペースのスロー寄りから直線での瞬発力勝負になりやすく、前残りと好位抜け出しに注意したい。`,
        }
      }
      if (nige3Count === 0) {
        return {
          pace: "slow",
          nige3Horses,
          text: `展開面はメンバー全体の持ちPCI平均が${fieldMeanPci.toFixed(1)}と高め（スロー型中心）で近3走の逃げ実績馬も不在。前半はスローペースが濃厚で、位置取りの利を活かせる先行勢（${frontCount}頭）と上がり性能に優れた馬の決め手比べを想定したい。`,
        }
      }
      return {
        pace: "slow",
        nige3Horses,
        text: `展開面はメンバー全体の持ちPCI平均が${fieldMeanPci.toFixed(1)}と高め（スロー型中心）で序盤は落ち着きやすい構図。無理な競り合いがなければ直線勝負になりやすく、好位からの抜け出しと瞬発力型を重視したい。`,
      }
    }
    const midLeadNote =
      nige3Count >= 2
        ? `${nige3Names}ら近3走逃げ実績馬（${nige3Count}頭）がレースを先導し、`
        : `先行勢（${frontCount}頭）が無理なく隊列を作り、`
    return {
      pace: "middle",
      nige3Horses,
      text: `展開面はメンバー全体の持ちPCI平均が${fieldMeanPci.toFixed(1)}と標準域。${midLeadNote}淀みないミドルペースで流れる見立てのため、道中の立ち回りと直線の持続力を兼ね備えた先行〜差しタイプに向きやすい。`,
    }
  }

  // 新馬戦など有効PCIデータが少ないレースの安全フォールバック
  if (nige3Count >= 4 || (nige3Count >= 3 && frontRatio >= 0.5)) {
    return {
      pace: "fast",
      nige3Horses,
      text: `展開面は過去PCIデータが限られるものの、${nige3Names}ら逃げ実績馬が${nige3Count}頭揃い前半から速めの流れを想定。先行争いが激化すれば差し・追込勢（${backCount}頭）の浮上に注意したい。`,
    }
  }
  if (nige3Count <= 1 && frontRatio <= 0.4) {
    return {
      pace: "slow",
      nige3Horses,
      text: `展開面は過去PCIデータが限られるメンバー構成ながら先行勢が少なく（${frontCount}頭）、序盤は落ち着いたスローペース想定。位置取りの利を活かせる先行タイプと瞬発力勝負に警戒したい。`,
    }
  }
  return {
    pace: "middle",
    nige3Horses,
    text: "展開面は初出走馬を含むなど過去PCIデータが限られるため、当日の隊列と立ち回りを重視した標準ペース想定で組み立てたい。",
  }
}

function markRoleInsightNote(
  race: UpcomingRace,
  pick: MarkPick,
  row: ScoredHorse | undefined,
  pace: "fast" | "middle" | "slow",
  preDraw: boolean,
  role: "honmei" | "rival" | "ana"
): string {
  const ref = horseRef(pick.number, pick.name)
  const roleLabel =
    role === "honmei" ? (preDraw ? "暫定本命" : "本命") : role === "rival" ? "対抗" : "穴"
  const markChar = role === "honmei" ? "◎" : role === "rival" ? "○" : "▲"
  const strengths: string[] = []

  if (row) {
    const ctx = venueDistanceCtxOf(row, race)
    const atoms = topHybridAtomPhrases(race, ctx)
    if (atoms.length > 0) strengths.push(`コース重み指標の${atoms.join("・")}が合致`)
    for (const badge of collectVenueDistanceStatBadges(ctx)) {
      if (badge.tone === "hot") strengths.push(`専用バッジ「${badge.label}」(${badge.detail})`)
      else strengths.push(`危険注意「${badge.label}」に留意`)
    }
    const pillars = [
      { key: "コース適性", item: row.evaluation.course },
      { key: "騎手適性", item: row.evaluation.jockey },
      { key: "血統背景", item: row.evaluation.blood },
      { key: "ローテ・近走", item: row.evaluation.rotation },
    ].sort((a, b) => b.item.score - a.item.score)

    if (pillars[0] && pillars[0].item.score >= 60) {
      strengths.push(`${pillars[0].key}（${pillars[0].item.score}点）`)
    }
    if (row.horse.rideStreak && row.horse.rideStreak !== "テン乗り") {
      strengths.push(`${row.horse.rideStreak}コンビ`)
    }
    if (row.horse.prevSpeedIndex !== null && row.horse.prevSpeedIndex >= 58) {
      strengths.push(`前走スピード指数${row.horse.prevSpeedIndex}`)
    }
  }

  const style = row?.horse.runningStyle
  if (
    style &&
    ((pace === "fast" && (style === "差し" || style === "追込")) ||
      (pace === "slow" && (style === "逃げ" || style === "先行")))
  ) {
    strengths.push(`想定ペースに合う${style}型`)
  }

  if (pick.expectedRoi && pick.expectedRoi >= 100 && role !== "honmei") {
    strengths.push(`期待回収${pick.expectedRoi.toFixed(0)}%`)
  }
  const evidence = [...new Set(strengths)].slice(0, 3).join("・") || pick.reason
  const probBit = pick.winProb && role === "honmei" ? `AI勝率${(pick.winProb * 100).toFixed(1)}%・` : ""
  return `${roleLabel}${markChar}${ref}は${probBit}${evidence}を根拠に評価。`
}

function marksInsightParagraph(
  race: UpcomingRace,
  marks: MarkPick[],
  active: ScoredHorse[],
  pace: "fast" | "middle" | "slow",
  preDraw: boolean
): string {
  const roles: Array<{ idx: number; role: "honmei" | "rival" | "ana" }> = [
    { idx: 0, role: "honmei" },
    { idx: 1, role: "rival" },
    { idx: 2, role: "ana" },
  ]
  const parts: string[] = []
  for (const { idx, role } of roles) {
    const pick = marks[idx]
    if (!pick) continue
    const row = active.find((r) => (pick.number > 0 ? r.horse.number === pick.number : r.horse.name === pick.name))
    parts.push(markRoleInsightNote(race, pick, row, pace, preDraw, role))
  }
  return parts.join("")
}

function commentary(
  race: UpcomingRace,
  rows: ScoredHorse[],
  diagnosis: ChaosDiagnosis,
  marks: MarkPick[],
  entries: RaceEntry[],
  aiPrediction?: RaceAiPredictionBundle | null,
  hints?: ForecastCommentaryHints
) {
  const active = rows.filter((row) => !row.horse.scratched)
  const preDraw = isPreDrawRace(race)
  const paceResult = paceAnalysisNote(race, active, entries)
  const pace = paceResult.pace
  const paceText = [
    paceResult.text,
    gateFormationNote(active, paceResult.nige3Horses, preDraw),
    fieldTenQualityNote(active),
  ]
    .filter(Boolean)
    .join("")
  const courseText = courseCharacterNote(race, entries)
  const hybridPreface = hybridCoursePreface(race)
  const marksText = marksInsightParagraph(race, marks, active, pace, preDraw)

  const aiFor = buildAiLookup(aiPrediction)
  const upsetTier = resolvePublicUpsetTier(rows, diagnosis, aiPrediction)
  const chaosTier = resolveTop2ChaosTier(upsetTier, aiPrediction)
  const rankedByScore = [...active].sort((a, b) => b.evaluation.score - a.evaluation.score || a.horse.number - b.horse.number)
  const scoreTop2 = new Set(rankedByScore.slice(0, 2))
  const winTop2 = new Set(
    [...active]
      .filter((r) => (aiFor(r.horse)?.aiWinProb ?? 0) > 0)
      .sort((a, b) => (aiFor(b.horse)?.aiWinProb ?? 0) - (aiFor(a.horse)?.aiWinProb ?? 0))
      .slice(0, 2)
  )
  const demotedTopNotes = active
    .filter((row) => scoreTop2.has(row) || winTop2.has(row))
    .map((row) => {
      const reason = top2DemoteReasonOf(row, chaosTier)
      return reason ? `${horseRef(row.horse.number, row.horse.name)}（${reason}）` : null
    })
    .filter((text): text is string => Boolean(text))

  const hasPopularity = hasPopularityData(race.horses)
  const dangers = hasPopularity
    ? active
        .filter((row) => row.horse.popularity > 0 && row.horse.popularity <= 3 && row.evaluation.lowRoi)
        .sort((a, b) => a.horse.popularity - b.horse.popularity)
    : []

  let closing = ""
  const passModes = hints?.statPlanMode === "data-pass" || hints?.statPlanMode === "graded-pass"
  if (preDraw) {
    closing =
      "枠順確定前の暫定見解のため、金曜の枠順発表後にゲート傾向と最新オッズを織り込んで最終見解へ自動更新される。"
  } else if (!hasPopularity) {
    closing = "オッズ・人気順の確定後に、期待値バランスと最新の買い目プラン判定が自動反映される。"
  } else if (passModes) {
    closing =
      "確実性ガード129条件の該当券種がなく見送り推奨の一戦。堅め決着を想定し、資金温存が合理的な立ち回り。"
  } else if (hints?.certaintyPlanActive && (hints.certaintyPointCount ?? 0) > 0) {
    closing = `確実性ガード通過の勝負買い目（${hints.certaintyPointCount}点）が提示されている一戦。公開印の軸・ヒモと買い目プランの整合を取り、${
      upsetTier === "高波乱" ? "波乱備えも込めた" : "期待値重視の"
    }仕掛けが実戦的。`
  } else if (upsetTier === "高波乱" || diagnosis.level === "波乱含み" || diagnosis.level === "大警戒") {
    closing =
      "波乱度が高めで上位が拮抗しやすく、ヒモ荒れと人気崩れに警戒したい一戦。3着内の厚みと配当妙味のバランスで組むのが得策。"
  } else if (upsetTier === "低波乱" && dangers.length === 0 && demotedTopNotes.length === 0) {
    closing =
      "堅め想定で本命サイドが機能しやすい構図。過剰分散より、信頼できる上位印への集中が立ち回りとして妥当。"
  } else if (demotedTopNotes.length > 0) {
    closing = `なお、上位評価の${demotedTopNotes.join("・")}は地雷条件に該当するため◎・○軸から割引評価としている。`
  } else if (dangers.length > 0) {
    closing = `なお、${dangers
      .map((row) => `${horseRef(row.horse.number, row.horse.name)}（${row.horse.popularity}番人気）`)
      .join("・")}は低回収条件に抵触しており過剰人気の懸念あり。軸には据えず相手評価に留めるのが得策。`
  } else {
    closing = `${publicChaosBattleLabel(upsetTier)}（ゼロベース新波乱度：${upsetTier}）の傾向を踏まえ、展開利が見込める上位印を軸に期待値重視で組み立てたい一戦。`
  }

  return [paceText, courseText, hybridPreface, marksText, closing].filter(Boolean).join("")
}

function ticketRois(
  race: UpcomingRace,
  level: ChaosLevel,
  entries: RaceEntry[],
  upsetTier: "低波乱" | "中波乱" | "高波乱"
) {
  const pool = similarPool(race, entries)
  const band = popularityBand(level)
  const picked = summarize(pool.rows.filter((entry) => band(entry.popularity)))
  const favorite = summarize(pool.rows.filter((entry) => entry.popularity === 1))
  const base = picked.starts >= 8 ? picked : summarize(pool.rows)
  const win = base.starts > 0 ? base.winRoi : 80
  const place = base.starts > 0 ? base.placeRoi : 80
  const upset =
    favorite.starts >= 8
      ? Math.min(0.92, Math.max(0.35, 1 - favorite.winRate / 100))
      : DEFAULT_UPSET[level]
  const prior = TICKET_BASE[level]
  const winDelta = (win - 80) * 0.35
  const placeDelta = (place - 80) * 0.28
  const upsetDelta = (upset - 0.62) * 18
  const crowded = race.horses.length >= 16 ? 4 : race.horses.length <= 10 ? -3 : 0
  const sprint = race.distance <= 1400 ? 3 : race.distance >= 2200 ? -2 : 0
  const trifectaPenalty = upsetTier !== "低波乱" ? -28 : 0

  const tickets: TicketRoi[] = [
    { name: "単勝", roi: clampRoi(prior.単勝 + winDelta + sprint - crowded * 0.4) },
    { name: "複勝", roi: clampRoi(prior.複勝 + placeDelta) },
    { name: "ワイド", roi: clampRoi(prior.ワイド + placeDelta * 0.6 + upsetDelta * 0.4) },
    { name: "馬連", roi: clampRoi(prior.馬連 + winDelta * 0.5 + upsetDelta + crowded * 0.4 - sprint * 0.3) },
    { name: "3連複", roi: clampRoi(prior["3連複"] + placeDelta * 0.5 + upsetDelta + crowded * 0.6) },
    { name: "3連単", roi: clampRoi(prior["3連単"] + winDelta * 0.4 + upsetDelta * 1.2 + crowded - sprint + trifectaPenalty) },
  ]

  const poolTickets = upsetTier !== "低波乱" ? tickets.filter((t) => t.name !== "3連単") : tickets
  const best: TicketName = poolTickets.reduce((lead, item) => (item.roi > lead.roi ? item : lead), poolTickets[0]!).name

  const bandLabel =
    level === "本命戦" ? "1番人気" : level === "中波乱" ? "1〜3番人気" : level === "波乱含み" ? "2〜6番人気" : "4〜9番人気"
  const basis = `${publicChaosBattleLabel(upsetTier)}（ゼロベース新波乱度：${upsetTier}）の傾向に、${pool.scope} ${pool.rows.length}走のうち${bandLabel} ${base.starts}走の単勝回収${win.toFixed(0)}%・複勝回収${place.toFixed(0)}%と、1番人気の勝率${
    favorite.starts > 0 ? `${favorite.winRate.toFixed(0)}%` : "サンプル不足"
  }を重ねて換算しています。`
  return { tickets, best, basis }
}

export function buildForecast(
  race: UpcomingRace,
  rows: ScoredHorse[],
  diagnosis: ChaosDiagnosis,
  entries: RaceEntry[],
  aiPrediction?: RaceAiPredictionBundle | null,
  commentaryHints?: ForecastCommentaryHints
): RaceForecast {
  const upsetTier = resolvePublicUpsetTier(rows, diagnosis, aiPrediction)
  const { coursePci3, courseRpci } = computeCoursePciBaseline(race, entries)
  const baseMarks = selectMarks(rows, aiPrediction, {
    surface: race.surface,
    distance: race.distance,
    chaosLevel: upsetTier,
    venue: race.venue,
    trackCondition: (race.surface === "ダート" ? race.goingDirt : race.goingTurf) ?? race.trackCondition,
    meetingDate: race.meetingDate,
    diagnosisLevel: diagnosis.level,
    coursePci3,
    courseRpci,
    raceName: race.raceName,
    raceCondition: race.raceCondition,
    raceLabel: race.label,
  })
  const marks = applyVenueDistanceSixMarkHybrid(
    race,
    baseMarks,
    rows.map((row) => ({ horse: row.horse, evaluation: row.evaluation }))
  )
  const priced = ticketRois(race, chaosLevelFromUpsetTier(upsetTier), entries, upsetTier)
  return {
    marks,
    commentary: commentary(race, rows, diagnosis, marks, entries, aiPrediction, commentaryHints),
    tickets: priced.tickets,
    best: priced.best,
    plan: "",
    basis: priced.basis,
    coursePci3,
    courseRpci,
  }
}

// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import type { AiHorsePredictionRecord, RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { jockeyCanonicalKey, sameJockeyName } from "@/lib/jockey-name"
import {
  computeZeroBaseChaosTier,
  computeZeroBaseHorseProbabilities,
  resolveStageSegment,
  VERIFIED_MODAL15_COLD_AXES,
  VERIFIED_MODAL15_HOT_AXES,
  type ZeroBaseChaosResult,
  type ZeroBaseHorseProb,
} from "@/lib/zero-base-engine"
import { evaluatePedigreeTurf6Axes, type PedigreeTurfSummary } from "@/lib/pedigree-turf-filter"
import { evaluateCushionPedigreeFilter, type CushionPedigreeSummary } from "@/lib/cushion-pedigree-filter"
import { evaluateFirstTimeTreasure, type FirstTimeTreasureSummary } from "@/lib/first-time-treasure"
import {
  evaluateRaceSpeedIndexFilter,
  type SpeedIndexModal15Input,
  type SpeedIndexTreasureSummary,
} from "@/lib/speed-index-filter"
import { evaluateHeavyTurfPciFilter, type HeavyTurfPciSummary } from "@/lib/heavy-turf-pci-filter"
import { evaluateRacePaceTreasureFilter, type PaceTreasureSummary } from "@/lib/pace-treasure-filter"
import {
  evaluateReboundFrontRunnerFilter,
  type ReboundFrontRunnerSummary,
} from "@/lib/rebound-front-runner-filter"
import {
  evaluateRaceGradedPaceTreasureFilter,
  type GradedPaceModal15Input,
  type GradedPaceTreasureSummary,
} from "@/lib/graded-pace-treasure-filter"
import {
  evaluateDirtOuterDebutFilter,
  type DirtOuterDebutSummary,
} from "@/lib/dirt-outer-debut-filter"
import { isGradedRace } from "@/lib/stakes"
import { summarize, type Summary } from "@/lib/stats"
import {
  baseSpeedForDistance,
  formatBestTime,
  formatFinishTime,
  isCloseLoss,
  isPlausibleClock,
  computeRacePci3Rpci,
  pciBand,
  prevMarginBand,
  speedIndexFromClock,
} from "@/lib/time"
import { canonicalGoing, TRACK_CONDITIONS, type RaceEntry, type RunningStyle, type Surface } from "@/lib/types"
import { hasPopularityData, horseIdentityKey, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"
import {
  inferIsMixedRace,
  inferRaceClassLevel,
  resolveCorner4Treasure,
  resolveV2027ScoreAdjustment,
  type V2027EvaluationSummary,
  type V2027PitMeta,
} from "@/lib/v2027-logic"
import { isValueExcludedHorse } from "@/lib/value-alerts"
import {
  buildCautionRescueContext,
  extractCourseHotCount,
  isCourseHotCautionExempt,
  isDangerPopularHorse,
  isModalMinefield,
  isRecoveryBadge,
  MODAL15_DANGER_POP_COLD_HITS,
  RECOVERY_BADGE_HITS,
  RECOVERY_EXCLUDE_HITS,
} from "@/lib/recovery-judgment"

export type CardRank = "S" | "A" | "B" | "C"
export type ValueBadge =
  | "軸候補"
  | "妙味特注"
  | "単勝妙味あり"
  | "複勝妙味あり"
  | "人気ほどの裏付け薄"
  | "様子見"

export type FactorDetail = {
  label: string
  score: number
  note: string
}

export type ScoreBreakdownItem = {
  label: string
  points: number
  kind: "base" | "plus" | "minus"
  note?: string
}

export type ScorePillarItem = {
  key: "ai" | "gateStyle" | "speedTrain" | "jockey" | "blood"
  label: string
  score: number
  weightPct: number
  contribution: number
}

export type Modal15AxisItem = {
  axis: string
  bucket: string
  starts: number
  winRoi: number
  placeRoi: number
  points: 3 | -4
  kind: "hot" | "cold"
  label: string
}

export type Modal15Summary = {
  /** 純粋モーダル15軸合計点（AI勝率ゼロ・+3点/-4点・上限なし） */
  pureScore: number
  /** 狙い目（単複いずれか100%以上）該当数 */
  hotCount: number
  /** 注意（単複とも50%以下）該当数 */
  coldCount: number
  /** 最小サンプル足切りを通過した判定有効軸数（最大15） */
  validAxesCount: number
  /** 有効軸の単複平均回収率（同点時タイブレーク用） */
  avgRoi: number
  /** 該当した全15軸の明細リスト */
  items: Modal15AxisItem[]
}

export type ScoreBreakdown = {
  courseProfileId?: string
  courseProfileLabel?: string
  pillars?: ScorePillarItem[]
  baseLabel: string
  basePoints: number
  aiBasePoints?: number
  aptitudeBasePoints?: number
  /** モーダル15軸加減点（+3/-4・上限なし） */
  modal15Points?: number
  /** 純粋モーダル15軸集計サマリ */
  modal15?: Modal15Summary
  plusItems: ScoreBreakdownItem[]
  minusItems: ScoreBreakdownItem[]
  total: number
}

export type CourseProfile = {
  id: string
  segmentName: string
  label: string
  weights: {
    ai: number
    gateStyle: number
    speedTrain: number
    jockey: number
    blood: number
  }
}

const CENTRAL_FOUR_VENUES = new Set(["東京", "中山", "京都", "阪神"])

/**
 * 12セグメント（芝/ダート × 短距離/マイル/中長距離 × 中央4場/ローカル6場）の5大柱ウェイト定義。
 */
export function resolveCourseProfile(
  race: Pick<UpcomingRace, "venue" | "surface" | "distance" | "direction" | "raceName" | "raceCondition" | "gradeCode">
): CourseProfile {
  const isTurf = race.surface !== "ダート"
  const isCentral = CENTRAL_FOUR_VENUES.has(race.venue)
  const venueGroup = isCentral ? "中央4場" : "ローカル"
  const distGroup = race.distance <= 1400 ? "短距離" : race.distance <= 1800 ? "マイル" : "中長距離"
  const surfaceLabel = isTurf ? "芝" : "ダート"
  const segmentName = `${surfaceLabel}・${distGroup}・${venueGroup}`

  let weights: CourseProfile["weights"]
  if (isTurf) {
    if (distGroup === "短距離") {
      weights = { ai: 0.55, gateStyle: 0.15, speedTrain: 0.15, jockey: 0.10, blood: 0.05 }
    } else if (distGroup === "マイル") {
      weights = isCentral
        ? { ai: 0.60, gateStyle: 0.15, speedTrain: 0.05, jockey: 0.10, blood: 0.10 }
        : { ai: 0.60, gateStyle: 0.15, speedTrain: 0.15, jockey: 0.10, blood: 0.00 }
    } else {
      weights = isCentral
        ? { ai: 0.70, gateStyle: 0.05, speedTrain: 0.05, jockey: 0.10, blood: 0.10 }
        : { ai: 0.55, gateStyle: 0.15, speedTrain: 0.15, jockey: 0.10, blood: 0.05 }
    }
  } else {
    if (distGroup === "短距離") {
      weights = isCentral
        ? { ai: 0.65, gateStyle: 0.05, speedTrain: 0.15, jockey: 0.10, blood: 0.05 }
        : { ai: 0.55, gateStyle: 0.15, speedTrain: 0.15, jockey: 0.10, blood: 0.05 }
    } else {
      weights = { ai: 0.65, gateStyle: 0.05, speedTrain: 0.06, jockey: 0.12, blood: 0.12 }
    }
  }

  const focusParts = [
    { name: "枠順/脚質", pct: Math.round(weights.gateStyle * 100) },
    { name: "指数/調教", pct: Math.round(weights.speedTrain * 100) },
    { name: "騎手", pct: Math.round(weights.jockey * 100) },
    { name: "血統", pct: Math.round(weights.blood * 100) },
  ]
    .filter((item) => item.pct >= 10)
    .sort((a, b) => b.pct - a.pct)
    .map((item) => `${item.name}${item.pct}%`)
  const focusText = focusParts.length > 0 ? `${focusParts.join("・")}重視` : `AI勝率${Math.round(weights.ai * 100)}%重視`
  const stage = resolveStageSegment(race)
  const stageCore = stage.name.includes(":") ? stage.name.split(":")[1]!.trim() : stage.name.trim()
  const stageHead = `【${stageCore}（${stage.id}）モデル適用】`

  return {
    id: `${isTurf ? "turf" : "dirt"}-${distGroup === "短距離" ? "sprint" : distGroup === "マイル" ? "mile" : "long"}-${isCentral ? "central" : "local"}`,
    segmentName,
    label: `${stageHead}${focusText}`,
    weights,
  }
}

/** 4戦以上連続騎乗（今走含む）の判定。 */
export function isRideStreakGe4(
  horse: Pick<UpcomingHorse, "jockey" | "priorJockeys" | "rideStreak" | "rideStreakCount" | "scratched">
): boolean {
  if (horse.scratched) return false
  if (typeof horse.rideStreakCount === "number" && Number.isFinite(horse.rideStreakCount)) {
    return horse.rideStreakCount >= 4
  }
  const current = jockeyCanonicalKey(horse.jockey)
  if (horse.priorJockeys && horse.priorJockeys.length >= 3 && current) {
    let same = 0
    for (const name of horse.priorJockeys) {
      const past = jockeyCanonicalKey(name)
      if (!past || past !== current) break
      same += 1
    }
    if (same + 1 >= 4) return true
  }
  return horse.rideStreak === "5戦目以上"
}

export type HorseEvaluation = {
  score: number
  baseScore: number
  rank: CardRank
  badge: ValueBadge
  lowRoi: boolean
  lowRoiCount?: number
  lowRoiReasons?: string[]
  /** 実測の騎手×コース×枠×脚質の低回収条件（50%以下）該当フラグ */
  jockeyGateDanger?: boolean
  /** 14項目のうち、5走以上かつ単複平均または複勝回収が100%以上の個数。 */
  highRoiCount?: number
  /** 好走4要素のうち、期待回収率を除く3要素（継続・リターン、前走上がり上位または0.5秒以内の惜敗、コース最多脚質）の該当数。 */
  goodFactorCount?: number
  /** 透明なAIスコア算出内訳（基礎点・加点・減点・合計） */
  scoreBreakdown?: ScoreBreakdown
  /** エンジンB：純粋モーダル15軸スコア（AI勝率ゼロ・+3/-4・10〜15走足切り） */
  modal15?: Modal15Summary
  /** 芝レース限定・厳選血統6軸（現行15軸とは完全独立のフィルター診断） */
  pedigreeTurf?: PedigreeTurfSummary
  /** 本州8場・芝限定 絶対クッション値血統フィルター（独立フィルター診断） */
  cushionPedigree?: CushionPedigreeSummary
  /** 厳密お宝条件（穴馬×注意0×騎手得意軸一致の初条件・独立診断） */
  firstTimeTreasure?: FirstTimeTreasureSummary
  /** 第4のお宝フィルター（穴馬×注意0×厳密PIT独自スピード指数近3走平均レース内3位以内・独立診断） */
  speedIndexTreasure?: SpeedIndexTreasureSummary
  /** 第5のお宝フィルター（本州8場・芝道悪×近3走平均PCI<50.0消耗戦耐性・独立診断） */
  heavyTurfPci?: HeavyTurfPciSummary
  /** 第6のお宝フィルター（展開お宝：単騎逃げ・ダート単騎逃げ・Hペース差し逆転・独立診断） */
  paceTreasure?: PaceTreasureSummary
  /** 第7のお宝フィルター（出遅れ・後方一変巻き返し：2〜3走前連続先行→前走追込6着以下・独立診断） */
  reboundFrontRunner?: ReboundFrontRunnerSummary
  /** 重賞専用お宝フィルター（重賞展開特注：1番人気2.0倍以上×展開バイアス×コース適性×EV80%以上） */
  gradedPaceTreasure?: GradedPaceTreasureSummary
  /** ダート戦専用お宝フィルター（外枠初ダート特注：7〜8枠×初ダート(前走芝差し追込)×EV100%以上） */
  dirtOuterDebut?: DirtOuterDebutSummary
  /** 前走スピード指数（DB未格納・キャッシュ欠損時も過去走時計から算出補完） */
  prevSpeedIndex?: number | null
  /** 前走上がり3F順位（厳密PIT・同レース内順位） */
  prevLast3fRank?: number | null
  /** 前走ラップ型（厳密PIT） */
  prevLapType?: string | null
  /** 前走脚質（厳密PIT） */
  prevRunningStyle?: string | null
  /** 今回騎手による過去連対あり再騎乗フラグ（厳密PIT） */
  hasPastRerideTop2?: boolean
  /** 同コース最速持ちタイムを記録したときのレースクラス（厳密PIT） */
  bestCourseClass?: string | null
  /** PCI・RPCI・PCI3・馬場・脚質・想定ペースによる加減点サマリー */
  pciPace?: PciPaceSummary
  /** 前走前半3Fタイム（厳密PIT） */
  prevFirst3f?: number | null
  /** 前走騎手名（厳密PIT） */
  prevJockey?: string | null
  /** 母父名（厳密PIT） */
  broodmareSire?: string | null
  /** 母父系統名（厳密PIT） */
  broodmareSireLine?: string | null
  /** 2027統合最終案（加点11項目・減点10項目）の一本化評価結果 */
  v2027?: V2027EvaluationSummary
  /** 2027統合最終案の厳密PITメタデータ（applyStatBadgesToEvaluated再計算用） */
  v2027Meta?: V2027PitMeta
  /** TARGET残り5大指標（前3F激流・0.3秒内惜敗・トップ騎手乗替・母父BMS特注）の判定結果 */
  target5?: Target5IndicatorsResult
  /** 8舞台ゼロベース予測（P_win / P_place / EV_win / EV_place・発走前特徴量のみ） */
  zeroBase?: ZeroBaseHorseProb
  /** ゼロベース新波乱度判定結果（高波乱上位18〜20%最適化） */
  zeroBaseChaos?: ZeroBaseChaosResult
  tags: string[]
  blood: FactorDetail
  jockey: FactorDetail
  course: FactorDetail
  rotation: FactorDetail
  speedTrain?: FactorDetail
}

export type PciPaceItem = {
  key: "rpciGap" | "turfGoodFastCloser" | "turfWetFront" | "slowFastTreasure"
  label: string
  points: number
  kind: "plus" | "minus"
}

export type PciPaceSummary = {
  horsePci: number | null
  /** 前走レースRPCI（厳密PIT・race_entries.rpci） */
  horseRpci: number | null
  /** 前走PCI3（厳密PIT・race_entries.pci3） */
  horsePci3: number | null
  courseRpci: number | null
  coursePci3: number | null
  rpciGap: number | null
  isSlowPaceExpected: boolean
  going: string
  items: PciPaceItem[]
  netPoints: number
}

function finitePciBand(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 20 && value < 85 ? value : null
}

export function resolvePciPaceBonus(args: {
  race: Pick<UpcomingRace, "surface" | "goingTurf" | "goingDirt" | "trackCondition">
  horse: Pick<UpcomingHorse, "runningStyle" | "prevPci">
  horsePci: number | null
  horseRpci?: number | null
  horsePci3?: number | null
  courseRpci: number | null
  coursePci3: number | null
  isSlowPaceExpected: boolean
  ev: number | null
  hasTreasureHit: boolean
}): PciPaceSummary {
  const { race, horse, horsePci, courseRpci, coursePci3, isSlowPaceExpected, ev, hasTreasureHit } = args
  const going = ((race.surface === "ダート" ? race.goingDirt : race.goingTurf) ?? race.trackCondition ?? "").trim()
  const isTurf = race.surface === "芝"
  const isWet = going === "稍重" || going === "重" || going === "不良"
  const isCloser = horse.runningStyle === "差し" || horse.runningStyle === "追込"
  const isFront = horse.runningStyle === "逃げ" || horse.runningStyle === "先行"
  const rpciGap =
    horsePci !== null && courseRpci !== null ? Math.round(Math.abs(horsePci - courseRpci) * 10) / 10 : null

  const items: PciPaceItem[] = []
  if (isCloser && rpciGap !== null && rpciGap > 5.0) {
    items.push({
      key: "rpciGap",
      label: "PCI・コースRPCIズレ（5.0超）",
      points: -4,
      kind: "minus",
    })
  }
  if (isTurf && going === "良" && horsePci !== null && horsePci > 53 && isCloser) {
    items.push({
      key: "turfGoodFastCloser",
      label: "芝良×瞬発PCI(53超)×差し追込",
      points: 3,
      kind: "plus",
    })
  }
  if (isTurf && isWet && isFront) {
    items.push({
      key: "turfWetFront",
      label: "芝道悪(稍重〜不良)×逃げ先行",
      points: 3,
      kind: "plus",
    })
  }
  if (isSlowPaceExpected && horsePci !== null && horsePci > 53 && ((ev !== null && ev >= 100) || hasTreasureHit)) {
    items.push({
      key: "slowFastTreasure",
      label: "スロー想定×瞬発PCI(53超)×高期待値/お宝",
      points: 4,
      kind: "plus",
    })
  }

  const netPoints = items.reduce((sum, item) => sum + item.points, 0)
  const roundedHorseRpci = finitePciBand(args.horseRpci ?? null)
  const roundedHorsePci3 = finitePciBand(args.horsePci3 ?? null)
  return {
    horsePci: horsePci !== null ? Math.round(horsePci * 10) / 10 : null,
    horseRpci: roundedHorseRpci !== null ? Math.round(roundedHorseRpci * 10) / 10 : null,
    horsePci3: roundedHorsePci3 !== null ? Math.round(roundedHorsePci3 * 10) / 10 : null,
    courseRpci: courseRpci !== null ? Math.round(courseRpci * 10) / 10 : null,
    coursePci3: coursePci3 !== null ? Math.round(coursePci3 * 10) / 10 : null,
    rpciGap,
    isSlowPaceExpected,
    going,
    items,
    netPoints,
  }
}

function computeRacePciContext(
  race: UpcomingRace,
  entries: readonly RaceEntry[],
  racePciByKey: ReadonlyMap<string, RacePciMetrics>
) {
  const exact = entries.filter(
    (entry) => entry.venue === race.venue && entry.surface === race.surface && entry.distance === race.distance && entry.finish === 1
  )
  const pool =
    exact.length >= 3
      ? exact
      : entries.filter((entry) => entry.venue === race.venue && entry.surface === race.surface && entry.finish === 1)
  const pci3s = pool
    .map((e) => effectiveEntryPci3(e, racePciByKey))
    .filter((v): v is number => v !== null)
  const rpcis = pool
    .map((e) => {
      const rpci = effectiveEntryRpci(e, racePciByKey)
      return rpci !== null && rpci > 20 && rpci < 85 ? rpci : null
    })
    .filter((v): v is number => v !== null)
  const coursePci3 = pci3s.length > 0 ? pci3s.reduce((a, b) => a + b, 0) / pci3s.length : null
  const courseRpci = rpcis.length > 0 ? rpcis.reduce((a, b) => a + b, 0) / rpcis.length : null

  const active = race.horses.filter((h) => !h.scratched)
  const nigeCount = active.filter((h) => h.runningStyle === "逃げ").length
  const frontCount = active.filter((h) => h.runningStyle === "逃げ" || h.runningStyle === "先行").length
  const frontRatio = active.length > 0 ? frontCount / active.length : 0
  const isSlowPaceExpected = active.length > 0 && (nigeCount === 0 || frontRatio <= 0.25)

  const goodPciAgg = new Map<string, { sum: number; count: number }>()
  for (const entry of entries) {
    if (entry.date >= race.meetingDate || entry.finish <= 0 || entry.finish > 3) continue
    if (typeof entry.pci !== "number" || !Number.isFinite(entry.pci) || entry.pci <= 15 || entry.pci >= 95) continue
    const hName = entry.horse.trim()
    if (!hName) continue
    const cur = goodPciAgg.get(hName) ?? { sum: 0, count: 0 }
    cur.sum += entry.pci
    cur.count += 1
    goodPciAgg.set(hName, cur)
  }

  return { coursePci3, courseRpci, isSlowPaceExpected, goodPciAgg }
}

const MAX_ODDS_FOR_VALUE = 30.0
const MIN_CONDITION_BONUS = -12
const MAX_CONDITION_BONUS = 14
const FIRST_RIDE_PENALTY = 2
const JOCKEY_RANK_MIN_STARTS = 150
const JOCKEY_RANK_WIN_GAP = 8
const JOCKEY_UPGRADE_BONUS = 4
const JOCKEY_DOWNGRADE_PENALTY = 3

export type RideFamiliarity = "continue" | "return" | "first" | "unknown"

/** 前走と同じなら継続。前走と違っても過去に一度でも乗っていればリターン。一度も無ければ完全初騎乗。 */
export function rideFamiliarity(
  horse: Pick<UpcomingHorse, "jockey" | "priorJockeys" | "rideStreak" | "scratched">
): RideFamiliarity {
  if (horse.scratched) return "unknown"
  const past = horse.priorJockeys
  const current = jockeyCanonicalKey(horse.jockey)
  if (past && current) {
    const keys = past.map((name) => jockeyCanonicalKey(name)).filter(Boolean)
    if (keys[0] === current) return "continue"
    if (keys.some((key) => key === current)) return "return"
    if (keys.length > 0) return "first"
  }
  if (horse.rideStreak !== "テン乗り") return "continue"
  if (past && past.length === 0) return "first"
  // 過去騎乗リストが取れないテン乗りは、継続・リターンと区別して初騎乗にする。
  if (horse.rideStreak === "テン乗り") return "first"
  return "unknown"
}

/** 出馬表に出す騎乗区分。リターンと継続はテン乗りと表示しない。 */
export function rideDisplayLabel(
  horse: Pick<UpcomingHorse, "jockey" | "priorJockeys" | "rideStreak" | "scratched">
): string {
  const kind = rideFamiliarity(horse)
  if (kind === "return") return "リターン"
  if (kind === "continue" && horse.rideStreak === "テン乗り") return "継続"
  return horse.rideStreak
}

function rideSample(
  sample: { starts: number; winRate: number } | undefined,
  entries: RaceEntry[],
  jockey: string
) {
  if (sample && Number.isFinite(sample.starts)) return sample
  let starts = 0
  let wins = 0
  if (!jockey) return { starts: 0, winRate: 0 }
  for (const entry of entries) {
    if (entry.finish <= 0 || !sameJockeyName(entry.jockey, jockey)) continue
    starts += 1
    if (entry.finish === 1) wins += 1
  }
  return { starts, winRate: starts ? (wins / starts) * 100 : 0 }
}

function resolveHorsePrevSpeedIndex(
  horse: UpcomingHorse,
  entries: readonly RaceEntry[],
  meetingDate: string
): number | null {
  if (horse.prevSpeedIndex !== null && Number.isFinite(horse.prevSpeedIndex)) {
    return Math.round(horse.prevSpeedIndex)
  }
  const key = horseKey(horse.name)
  if (!key || entries.length === 0) return null
  const cutoff = (meetingDate ?? "").slice(0, 10)
  let latest: RaceEntry | null = null
  for (const entry of entries) {
    if (!entry || entry.finish <= 0) continue
    if (horseKey(entry.horse) !== key) continue
    const eDate = (entry.date ?? "").slice(0, 10)
    if (cutoff.length === 10 && eDate.length === 10 && eDate >= cutoff) continue
    if (
      !latest ||
      eDate > (latest.date ?? "").slice(0, 10) ||
      (eDate === (latest.date ?? "").slice(0, 10) && (entry.id ?? "") > (latest.id ?? ""))
    ) {
      latest = entry
    }
  }
  if (!latest) return null
  const going = canonicalGoing(latest.trackCondition)
  if (!(TRACK_CONDITIONS as readonly string[]).includes(going)) return null
  if (latest.surface !== "芝" && latest.surface !== "ダート" && latest.surface !== "障害") return null
  if (!isPlausibleClock(latest.distance, latest.finishTimeSec, latest.surface)) return null
  const computed = speedIndexFromClock(latest.distance, latest.surface, going, latest.finishTimeSec, null)
  return Number.isFinite(computed) && computed >= 1 ? Math.round(computed) : null
}

/** リストが無いときの前走騎手。継続・リターンの判定には使わない。 */
function previousJockeyFromEntries(horse: UpcomingHorse, entries: RaceEntry[]) {
  const name = horseKey(horse.name)
  if (!name) return ""
  let latest: RaceEntry | null = null
  for (const entry of entries) {
    if (horseKey(entry.horse) !== name || entry.finish <= 0 || !entry.jockey.trim()) continue
    if (!latest || entry.date > latest.date || (entry.date === latest.date && entry.id > latest.id)) latest = entry
  }
  return latest?.jockey ?? ""
}

/**
 * 継続・リターンは減点しない。それを除くテン乗り（完全初騎乗を含む）は -2。
 * テン乗りは、前走騎手と今回騎手がともに150回以上で勝率差8.0pt以上のとき鞍上強化 +4 / 弱化 -3。
 * 過去騎乗リストが取れなくても、前走騎手と今回騎手が違えばテン乗りとして -2 とランク差の対象にする。
 * 減点後もスコア1位なら◎のまま（勝率差による降格はしない）。
 */
export function jockeyRideAdjustment(horse: UpcomingHorse, entries: RaceEntry[]) {
  if (horse.scratched || rideFamiliarity(horse) !== "first") return 0
  const prevName =
    horse.priorJockeys?.[0] ||
    (horse.priorJockeys === undefined ? previousJockeyFromEntries(horse, entries) : "")
  if (prevName && sameJockeyName(prevName, horse.jockey)) return 0
  let adj = -FIRST_RIDE_PENALTY
  if (!prevName) return adj
  const current = rideSample(horse.jockeyRideSample, entries, horse.jockey)
  const previous = rideSample(horse.prevJockeyRideSample, entries, prevName)
  if (current.starts < JOCKEY_RANK_MIN_STARTS || previous.starts < JOCKEY_RANK_MIN_STARTS) return adj
  const gap = current.winRate - previous.winRate
  if (gap >= JOCKEY_RANK_WIN_GAP) adj += JOCKEY_UPGRADE_BONUS
  else if (gap <= -JOCKEY_RANK_WIN_GAP) adj -= JOCKEY_DOWNGRADE_PENALTY
  return adj
}

export function annotateJockeySamples(
  race: UpcomingRace,
  samples: Map<string, { starts: number; winRate: number }>
): UpcomingRace {
  if (samples.size === 0) return race
  return {
    ...race,
    horses: race.horses.map((horse) => {
      const current = samples.get(jockeyCanonicalKey(horse.jockey))
      const prevName = horse.priorJockeys?.[0] ?? ""
      const previous = prevName ? samples.get(jockeyCanonicalKey(prevName)) : undefined
      if (!current && !previous) return horse
      return {
        ...horse,
        ...(current ? { jockeyRideSample: current } : {}),
        ...(previous ? { prevJockeyRideSample: previous } : {}),
      }
    }),
  }
}

export function jockeySampleNames(races: Array<{ horses: Pick<UpcomingHorse, "jockey" | "priorJockeys">[] }>) {
  const names: string[] = []
  const seen = new Set<string>()
  for (const race of races) {
    for (const horse of race.horses) {
      for (const name of [horse.jockey, horse.priorJockeys?.[0] ?? ""]) {
        const key = jockeyCanonicalKey(name)
        if (!key || seen.has(key)) continue
        seen.add(key)
        names.push(name)
      }
    }
  }
  return names
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function scoreOf(summary: Summary) {
  if (summary.starts === 0) return 50
  const raw =
    40 +
    (summary.winRate - 7) * 2.4 +
    (summary.showRate - 24) * 0.7 +
    (Math.min(summary.placeRoi, 200) - 80) * 0.22
  const confidence = Math.min(1, summary.starts / 8)
  return clamp(50 * (1 - confidence) + clamp(raw, 0, 100) * confidence, 0, 100)
}

function noteOf(scope: string, summary: Summary) {
  if (summary.starts === 0) return `${scope}の該当成績がありません`
  return `${scope} ${summary.starts}走・勝率${summary.winRate.toFixed(1)}%・複勝回収${summary.placeRoi.toFixed(0)}%`
}

function blended(primary: RaceEntry[], wider: RaceEntry[], exactLabel: string, wideLabel: string) {
  const exact = summarize(primary)
  const broad = summarize(wider)
  if (exact.starts >= 6 || broad.starts === 0) {
    return { score: scoreOf(exact), note: noteOf(exactLabel, exact) }
  }
  if (exact.starts === 0) {
    return { score: scoreOf(broad), note: noteOf(wideLabel, broad) }
  }
  const weight = exact.starts / 6
  return {
    score: scoreOf(exact) * weight + scoreOf(broad) * (1 - weight),
    note: `${noteOf(exactLabel, exact)}。頭数が少ないため${wideLabel}も加えています`,
  }
}

function sameCourse(entry: RaceEntry, race: UpcomingRace) {
  return entry.venue === race.venue && entry.surface === race.surface && entry.distance === race.distance
}

function sameTrack(entry: RaceEntry, race: UpcomingRace) {
  return entry.venue === race.venue && entry.surface === race.surface
}

function factor(label: string, score: number, note: string): FactorDetail {
  return { label, score: Math.round(score), note }
}

function rankOf(score: number): CardRank {
  if (score >= 76) return "S"
  if (score >= 64) return "A"
  if (score >= 54) return "B"
  return "C"
}

function badgeOf(score: number, horse: UpcomingHorse, placeLean: number, hasPopularity: boolean): ValueBadge {
  const cappedWinOdds = Math.min(MAX_ODDS_FOR_VALUE, Math.max(0, horse.winOdds))
  if (score >= 76) return "軸候補"
  if (cappedWinOdds >= 8 && score >= 64) return "単勝妙味あり"
  if (score >= 60 && placeLean >= 68) return "複勝妙味あり"
  if (hasPopularity && horse.popularity > 0 && horse.popularity <= 3 && score < 58) return "人気ほどの裏付け薄"
  return "様子見"
}

export function evaluateHorse(
  horse: UpcomingHorse,
  race: UpcomingRace,
  entries: RaceEntry[]
): HorseEvaluation {
  if (horse.scratched) {
    return {
      score: 0,
      baseScore: 0,
      rank: "C",
      badge: "様子見",
      lowRoi: false,
      lowRoiCount: 0,
      lowRoiReasons: [],
      highRoiCount: 0,
      goodFactorCount: 0,
      tags: ["取消"],
      blood: factor("血統点", 0, "出走取消・競走除外"),
      jockey: factor("騎手点", 0, "出走取消・競走除外"),
      course: factor("コース適性点", 0, "出走取消・競走除外"),
      rotation: factor("ローテ点", 0, "出走取消・競走除外"),
    }
  }
  const courseRows = entries.filter((entry) => sameCourse(entry, race))
  const trackRows = entries.filter((entry) => sameTrack(entry, race))
  const blood = blended(
    courseRows.filter((entry) => entry.sire === horse.sire),
    entries.filter((entry) => entry.sire === horse.sire),
    "同コースの種牡馬",
    "種牡馬全体"
  )
  const rider = blended(
    trackRows.filter((entry) => sameJockeyName(entry.jockey, horse.jockey)),
    entries.filter((entry) => sameJockeyName(entry.jockey, horse.jockey)),
    "同競馬場の騎手",
    "騎手全体"
  )
  const streak = simpleFactor(
    entries.filter((entry) => entry.rideStreak === horse.rideStreak),
    horse.rideStreak
  )
  const riderScore = rider.score * 0.7 + streak.score * 0.3
  const hasGate = Number.isFinite(horse.gate) && horse.gate >= 1 && horse.gate <= 8
  const gate = hasGate
    ? blended(
        courseRows.filter((entry) => entry.gate === horse.gate),
        trackRows.filter((entry) => entry.gate === horse.gate),
        `${horse.gate}枠の同コース`,
        `${horse.gate}枠の同競馬場`
      )
    : { score: 50, note: "枠順確定前のため未反映" }
  const style = blended(
    courseRows.filter((entry) => entry.runningStyle === horse.runningStyle),
    trackRows.filter((entry) => entry.runningStyle === horse.runningStyle),
    `${horse.runningStyle}の同コース`,
    `${horse.runningStyle}の同競馬場`
  )
  const courseScore = hasGate ? (gate.score + style.score) / 2 : style.score
  const previous = previousScore(horse, entries)
  const spacing = simpleFactor(entries.filter((entry) => entry.interval === horse.interval), horse.interval)
  const route = simpleFactor(
    entries.filter((entry) => entry.distanceChange === horse.distanceChange),
    horse.distanceChange
  )
  const rotationScore = (previous.score + spacing.score + route.score) / 3
  const clock = timeRank(horse, race.horses)
  const speed = speedRank(horse, race.horses)
  const margin = marginBonus(horse)
  const pace = paceBonus(horse, race, entries)
  const weight = weightAdjustment(horse)
  const impost = impostAdjustment(horse)
  const layoff = layoffAdjustment(horse)
  const ground = groundAdjustment(horse, race, speed.points, blood.score)
  const base = blood.score * 0.3 + riderScore * 0.25 + courseScore * 0.25 + rotationScore * 0.2
  const bonus = clamp(
    clock.points +
      speed.points +
      margin.points +
      pace.points +
      weight.points +
      impost.points +
      layoff.points +
      ground.points,
    MIN_CONDITION_BONUS,
    MAX_CONDITION_BONUS
  )
  const score = Math.round(clamp(base + bonus, 0, 100))
  const marginBand = prevMarginBand(horse.prevFinish, horse.prevMarginSec)
  const tags = [
    pace.comeback ? "前走ハイペース善戦" : "",
    clock.fastest ? "持ちタイム最速" : clock.points >= 5 ? "持ちタイム上位" : "",
    speed.top ? "指数最上位" : speed.points >= 5 ? "指数上位" : "",
    horse.rideStreak === "テン乗り" && rideFamiliarity(horse) === "first" && streak.score >= 62 ? "テン乗り好走" : "",
    horse.rideStreak !== "テン乗り" && streak.score >= 68 ? "継続好走" : "",
    marginBand === "前走惜敗(ハナ〜0.2秒差)" ? "前走惜敗" : "",
    marginBand === "前走1着(0.3秒以上圧勝)" ? "前走圧勝" : "",
    blood.score >= 68 ? "種牡馬好走" : "",
    hasGate && gate.score >= 68 ? "枠順プラス" : "",
    style.score >= 68 ? "脚質合致" : "",
    previous.score >= 68 ? "前走好走" : "",
    spacing.score >= 68 ? "間隔良好" : "",
    route.score >= 68 ? "ローテ好転" : "",
    weight.points > 0 ? "馬体安定" : "",
    weight.points < 0 ? "馬体増減大" : "",
    impost.points > 0 ? "斤量減" : "",
    impost.points < 0 ? "斤量増" : "",
    layoff.points > 0 ? "鉄砲巧者" : "",
    layoff.points < 0 ? "鉄砲凡走" : "",
    ground.points > 0 ? "馬場向き" : "",
    ground.points < 0 ? "馬場不向き" : "",
  ].filter(Boolean).slice(0, 4)

  const hasPopularity = hasPopularityData(race.horses)
  const recovery = evaluateRecoveryProfile(entries, trackRows, horse, race)

  const speedTrainScore = clamp(
    Math.round(rotationScore * 0.55 + clamp(50 + (speed.points + clock.points - 4) * 3.5, 15, 95) * 0.45),
    15,
    95
  )

  return {
    score,
    baseScore: Math.round(base * 10) / 10,
    rank: rankOf(score),
    badge: badgeOf(score, horse, (style.score + spacing.score) / 2, hasPopularity),
    lowRoi: recovery.lowRoi,
    lowRoiCount: recovery.dangerCount,
    lowRoiReasons: recovery.dangerReasons,
    highRoiCount: recovery.highCount,
    goodFactorCount: recovery.goodFactorCount,
    tags: tags.length > 0 ? tags : ["突出材料なし"],
    blood: factor("血統点", blood.score, blood.note),
    jockey: factor(
      "騎手点",
      riderScore,
      `${rider.note}。${rideDisplayLabel(horse)} ${Math.round(streak.score)}点（${streak.note}）`
    ),
    course: factor(
      "コース適性点",
      courseScore,
      hasGate
        ? `枠 ${Math.round(gate.score)}点（${gate.note}） / 脚質 ${Math.round(style.score)}点（${style.note}）`
        : `枠順確定前（脚質のみで暫定算出） / 脚質 ${Math.round(style.score)}点（${style.note}）`
    ),
    rotation: factor(
      "ローテ点",
      rotationScore,
      `前走 ${Math.round(previous.score)}点（${previous.note}） / 間隔 ${horse.interval} ${Math.round(spacing.score)}点（${spacing.note}） / 距離変化 ${Math.round(route.score)}点。持ちタイム ${clock.note}（+${clock.points}） / スピード指数 ${speed.note}（+${speed.points}） / 前走着差 ${margin.note}（+${margin.points}） / PCI ${pace.note}（+${pace.points}）${weight.note}${impost.note}${layoff.note}${ground.note}`
    ),
    speedTrain: factor(
      "指数・調教点",
      speedTrainScore,
      `スピード指数 ${speed.note} ／ 持ちタイム ${clock.note}`
    ),
  }
}

/** 速報馬体重があるときだけ加減点する。未発表・増減なしは 0。+16kg以上の大幅増減点は解除し、－10kg以下の大幅馬体減のみ減点維持。 */
function weightAdjustment(horse: UpcomingHorse) {
  if (horse.bodyWeight === null || horse.bodyWeightDiff === null) return { points: 0, note: "" }
  const diff = horse.bodyWeightDiff
  const abs = Math.abs(diff)
  let points = 0
  if (abs <= 4) points = 2
  else if (diff <= -16) points = -6
  else if (diff <= -15) points = -4
  else if (diff <= -10) points = -3
  const signed = diff > 0 ? `+${diff}` : String(diff)
  const note =
    points === 0
      ? ""
      : ` / 馬体重 ${horse.bodyWeight}kg（${signed}、${points > 0 ? "+" : ""}${points}）`
  return { points, note }
}

/** 前走比の斤量。前走斤量が無いときは 0。 */
function impostAdjustment(horse: UpcomingHorse) {
  if (horse.prevImpost === null || !Number.isFinite(horse.impost)) return { points: 0, note: "" }
  const diff = Math.round((horse.impost - horse.prevImpost) * 10) / 10
  let points = 0
  if (diff <= -2) points = 3
  else if (diff >= 3) points = -3
  else if (diff >= 2) points = -2
  if (points === 0) return { points: 0, note: "" }
  const signed = diff > 0 ? `+${diff}` : String(diff)
  return { points, note: ` / 斤量 ${signed}kg（${points > 0 ? "+" : ""}${points}）` }
}

/** 休み明けだけ。過去の休み明け成績が無いときは 0。 */
function layoffAdjustment(horse: UpcomingHorse) {
  if (horse.interval !== "休み明け" || horse.layoffStarts === null || horse.layoffStarts <= 0) {
    return { points: 0, note: "" }
  }
  const rate = (horse.layoffPlaces ?? 0) / horse.layoffStarts
  const points = rate >= 0.5 ? 3 : horse.layoffStarts >= 2 && rate < 0.2 ? -3 : 0
  if (points === 0) return { points: 0, note: "" }
  return {
    points,
    note: ` / 休み明け ${horse.layoffPlaces ?? 0}/${horse.layoffStarts}（${points > 0 ? "+" : ""}${points}）`,
  }
}

/**
 * 当日の馬場・クッション値が発表されたときだけ。
 * クッション値は速報に無いあいだ null のまま、道悪だけでも加減する。
 */
function groundAdjustment(horse: UpcomingHorse, race: UpcomingRace, speedPoints: number, bloodScore: number) {
  const live = race.surface === "ダート" ? race.goingDirt : race.goingTurf
  if (!live && race.cushionValue === null) return { points: 0, note: "" }
  let points = 0
  const notes: string[] = []
  if (race.cushionValue !== null && race.cushionValue >= 9.5 && speedPoints >= 5) {
    points += 2
    notes.push("クッション高め")
  } else if (race.cushionValue !== null && race.cushionValue <= 8.5 && speedPoints >= 5) {
    points -= 2
    notes.push("クッション低め")
  }
  if (live && live !== "良") {
    if (speedPoints >= 5) points -= 1
    if (bloodScore >= 68) points += 2
    if (horse.runningStyle === "差し" || horse.runningStyle === "追込") points += 1
    notes.push(live)
  }
  points = clamp(points, -4, 4)
  if (points === 0) return { points: 0, note: "" }
  return { points, note: ` / 馬場 ${notes.join("・")}（${points > 0 ? "+" : ""}${points}）` }
}

const CONDITION_MIN_STARTS = 5
const LOW_ROI_MAX_AVG = 50
const HIGH_ROI_MIN = 100
export const LOW_ROI_EXCLUDE_HITS = RECOVERY_EXCLUDE_HITS
const LOW_ROI_PENALTY_HITS = RECOVERY_BADGE_HITS
/** 低回収14項目が3項目以上該当した場合の一律減点 */
export const LOW_ROI_DANGER_PENALTY = 12
/** 騎手枠脚質危険（単独）の大幅減点 */
export const JOCKEY_GATE_DANGER_PENALTY = 10
/** 低回収14項目3以上と騎手枠脚質危険が重複した場合の追加減点 */
export const JOCKEY_GATE_DANGER_EXTRA_PENALTY = 4

export type StatBadgeLike = {
  id?: string
  label: string
}

/** 5年＆OOS実測存続バッジの加点テーブル（不要バッジ廃止済み） */
const STAT_BADGE_PLUS_POINTS: ReadonlyArray<{ label: string; points: number }> = [
  { label: "基準点+3超", points: 6 },
  { label: "基準点超え", points: 4 },
  { label: "巻き返し穴", points: 5 },
  { label: "コース好相性調教師", points: 4 },
]

function gateZone(gate: number): "内枠" | "中枠" | "外枠" {
  if (gate <= 2) return "内枠"
  if (gate <= 5) return "中枠"
  return "外枠"
}

function isLowAvgRecovery(summary: Pick<Summary, "starts" | "winRoi" | "placeRoi">) {
  return summary.starts >= CONDITION_MIN_STARTS && (summary.winRoi + summary.placeRoi) / 2 <= LOW_ROI_MAX_AVG
}

function isHighRecovery(summary: Pick<Summary, "starts" | "winRoi" | "placeRoi">) {
  if (summary.starts < CONDITION_MIN_STARTS) return false
  const avg = (summary.winRoi + summary.placeRoi) / 2
  return avg >= HIGH_ROI_MIN || summary.placeRoi >= HIGH_ROI_MIN
}

function named(value: string) {
  const text = value.trim()
  return text && text !== "不明" ? text : ""
}

function horseKey(value: string) {
  return named(value).replace(/[\s\u3000]+/g, "")
}

function normalizeClassLabel(raw: string) {
  const value = raw.normalize("NFKC").trim()
  if (!value) return ""
  if (value.includes("新馬") || value.includes("メイクデビュー")) return "新馬"
  if (value.includes("未勝利")) return "未勝利"
  if (value.includes("1勝") || value.includes("500万")) return "1勝"
  if (value.includes("2勝") || value.includes("1000万")) return "2勝"
  if (value.includes("3勝") || value.includes("1600万")) return "3勝"
  if (value === "重賞" || value.includes("重賞") || /(?:J\.?)?G[1-3ⅠⅡⅢ]/i.test(value)) return "重賞"
  if (
    value === "OP" ||
    value === "L" ||
    value.includes("オープン") ||
    value.includes("リステッド") ||
    value.includes("特別")
  ) {
    return "OP"
  }
  return ""
}

function upcomingClass(race: UpcomingRace) {
  const grade = race.gradeCode ?? ""
  if (isGradedRace(race.raceName) || grade === "A" || grade === "B" || grade === "C" || grade === "F" || grade === "G" || grade === "H") {
    return "重賞"
  }
  return normalizeClassLabel(`${race.raceCondition ?? ""} ${race.raceName}`)
}

function liveGoing(race: UpcomingRace) {
  const live = race.surface === "ダート" ? race.goingDirt : race.goingTurf
  const going = (live ?? race.trackCondition ?? "").trim()
  return going === "良" || going === "稍重" || going === "重" || going === "不良" ? going : ""
}

function splitEntryId(id: string) {
  const match = /^(.+)-(\d{2})$/.exec(id)
  if (!match) return null
  const number = Number(match[2])
  if (!Number.isInteger(number) || number < 1 || number > 18) return null
  return { raceKey: match[1], number }
}

type RacePciMetrics = { pci3: number | null; rpci: number | null }

function buildRacePciMetricsByKey(entries: readonly RaceEntry[]): Map<string, RacePciMetrics> {
  const grouped = new Map<string, RaceEntry[]>()
  for (const entry of entries) {
    const key = splitEntryId(entry.id)?.raceKey
    if (!key) continue
    const list = grouped.get(key) ?? []
    list.push(entry)
    grouped.set(key, list)
  }
  const out = new Map<string, RacePciMetrics>()
  for (const [key, members] of grouped) {
    out.set(key, computeRacePci3Rpci(members))
  }
  return out
}

function effectiveEntryPci3(entry: RaceEntry, racePciByKey: ReadonlyMap<string, RacePciMetrics>): number | null {
  if (finitePciBand(entry.pci3) !== null) return finitePciBand(entry.pci3)
  const raceKey = splitEntryId(entry.id)?.raceKey
  if (!raceKey) return null
  return finitePciBand(racePciByKey.get(raceKey)?.pci3 ?? null)
}

function effectiveEntryRpci(entry: RaceEntry, racePciByKey: ReadonlyMap<string, RacePciMetrics>): number | null {
  if (typeof entry.rpci === "number" && Number.isFinite(entry.rpci) && entry.rpci > 15 && entry.rpci < 95) {
    return entry.rpci
  }
  const raceKey = splitEntryId(entry.id)?.raceKey
  if (!raceKey) return null
  const rpci = racePciByKey.get(raceKey)?.rpci ?? null
  return typeof rpci === "number" && Number.isFinite(rpci) && rpci > 15 && rpci < 95 ? rpci : null
}

function prevFinishBucket(finish: number | null) {
  if (finish === null || finish <= 0) return ""
  if (finish === 1) return "前走1着"
  if (finish <= 3) return "前走2-3着"
  if (finish <= 5) return "前走4-5着"
  return "前走6着以下"
}

function daysBetweenDates(earlier: string, later: string) {
  const start = Date.parse(`${earlier.slice(0, 10)}T00:00:00Z`)
  const end = Date.parse(`${later.slice(0, 10)}T00:00:00Z`)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  return Math.round((end - start) / 86_400_000)
}

function gapMatchesInterval(days: number, interval: RaceEntry["interval"]) {
  if (interval === "連闘") return days >= 1 && days <= 13
  if (interval === "中1週") return days >= 14 && days <= 20
  if (interval === "中2週") return days >= 21 && days <= 27
  if (interval === "中3週") return days >= 28 && days <= 34
  if (interval === "休み明け") return days >= 35
  return false
}

function impostBand(diff: number): "減" | "据置" | "増" {
  if (diff <= -0.5) return "減"
  if (diff >= 0.5) return "増"
  return "据置"
}

function impostBands(entries: RaceEntry[]) {
  const byHorse = new Map<string, RaceEntry[]>()
  for (const entry of entries) {
    const horse = horseKey(entry.horse)
    if (!horse || entry.impost == null || !Number.isFinite(entry.impost)) continue
    const list = byHorse.get(horse)
    if (list) list.push(entry)
    else byHorse.set(horse, [entry])
  }
  const bands = new Map<string, "減" | "据置" | "増">()
  for (const list of byHorse.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    for (let index = 1; index < list.length; index += 1) {
      const prev = list[index - 1]
      const current = list[index]
      if (prev.impost == null || current.impost == null) continue
      const days = daysBetweenDates(prev.date, current.date)
      if (days === null || !gapMatchesInterval(days, current.interval)) continue
      bands.set(current.id, impostBand(current.impost - prev.impost))
    }
  }
  return bands
}

function broodmareSireOf(horse: UpcomingHorse, entries: RaceEntry[]) {
  const name = horseKey(horse.name)
  if (!name) return ""
  for (const entry of entries) {
    if (horseKey(entry.horse) !== name) continue
    const sire = named(entry.broodmareSire)
    if (sire) return sire
  }
  return ""
}

function previousRacePitMeta(
  entries: RaceEntry[],
  horse: UpcomingHorse,
  raceDate: string,
  racePciByKey: ReadonlyMap<string, RacePciMetrics>
): {
  prevLast3fRank: number | null
  prevLapType: string | null
  prevRunningStyle: string | null
  hasPastRerideTop2: boolean
  prevFirst3f: number | null
  prevJockey: string | null
  broodmareSire: string | null
  broodmareSireLine: string | null
  prevSurface: Surface | null
  prevRpci: number | null
  prevPci3: number | null
  prevFieldSize: number | null
  daysSincePrev: number | null
  prevRaceClass: string | null
  isFirst3yoVsOlder: boolean
} {
  const name = horseKey(horse.name)
  const fallbackPrevJockey =
    (typeof horse.prevJockey === "string" && horse.prevJockey.trim()) ||
    (horse.priorJockeys && horse.priorJockeys[0] ? String(horse.priorJockeys[0]).trim() : "") ||
    (horse.careerHistory?.prev?.jockey ? String(horse.careerHistory.prev.jockey).trim() : "") ||
    null
  const fallbackFirst3f =
    typeof horse.prevFirst3f === "number" && Number.isFinite(horse.prevFirst3f) && horse.prevFirst3f > 20 && horse.prevFirst3f < 60
      ? horse.prevFirst3f
      : null
  const fallbackBms = typeof horse.broodmareSire === "string" && horse.broodmareSire.trim() ? horse.broodmareSire.trim() : null
  const fallbackBmsLine =
    typeof horse.broodmareSireLine === "string" && horse.broodmareSireLine.trim() ? horse.broodmareSireLine.trim() : null
  const fallbackPrevSurface = horse.prevSurface ?? null
  const fallbackPrevRpci = typeof horse.prevRpci === "number" && Number.isFinite(horse.prevRpci) ? horse.prevRpci : null
  const fallbackPrevFieldSize =
    typeof horse.prevFieldSize === "number" && Number.isFinite(horse.prevFieldSize) ? horse.prevFieldSize : null
  const fallbackDays =
    typeof horse.daysSincePrev === "number" && Number.isFinite(horse.daysSincePrev) ? horse.daysSincePrev : null
  const fallbackPrevClass =
    typeof horse.prevRaceClass === "string" && horse.prevRaceClass.trim() ? horse.prevRaceClass.trim() : null
  if (!name || raceDate.length !== 10) {
    return {
      prevLast3fRank: null,
      prevLapType: null,
      prevRunningStyle: null,
      hasPastRerideTop2: false,
      prevFirst3f: fallbackFirst3f,
      prevJockey: fallbackPrevJockey,
      broodmareSire: fallbackBms,
      broodmareSireLine: fallbackBmsLine,
      prevSurface: fallbackPrevSurface,
      prevRpci: fallbackPrevRpci,
      prevPci3: null,
      prevFieldSize: fallbackPrevFieldSize,
      daysSincePrev: fallbackDays,
      prevRaceClass: fallbackPrevClass,
      isFirst3yoVsOlder: false,
    }
  }
  const curJockey = jockeyCanonicalKey(horse.jockey)
  let latest: RaceEntry | null = null
  const pastStarts: RaceEntry[] = []
  for (const entry of entries) {
    if (horseKey(entry.horse) !== name || entry.date >= raceDate) continue
    pastStarts.push(entry)
    if (!latest || entry.date > latest.date || (entry.date === latest.date && entry.id > latest.id)) latest = entry
  }
  const prevLapType = latest?.lapType ? String(latest.lapType).trim() || null : null
  const prevRunningStyle = latest?.runningStyle ? String(latest.runningStyle).trim() || null : null
  const prevFirst3f =
    latest && latest.first3f > 20 && latest.first3f < 60 ? latest.first3f : fallbackFirst3f
  const prevJockey = (latest?.jockey ? String(latest.jockey).trim() || null : null) ?? fallbackPrevJockey
  const broodmareSire = (latest?.broodmareSire ? String(latest.broodmareSire).trim() || null : null) ?? fallbackBms
  const broodmareSireLine =
    (latest?.broodmareSireLine ? String(latest.broodmareSireLine).trim() || null : null) ?? fallbackBmsLine
  let hasPastRerideTop2 = false
  if (curJockey && latest && jockeyCanonicalKey(latest.jockey) !== curJockey) {
    for (const past of pastStarts) {
      if (past === latest) continue
      if (jockeyCanonicalKey(past.jockey) === curJockey && past.finish > 0 && past.finish <= 2) {
        hasPastRerideTop2 = true
        break
      }
    }
  }
  let prevLast3fRank: number | null = null
  if (latest && latest.last3f > 20 && latest.last3f < 60) {
    const key = splitEntryId(latest.id)?.raceKey
    if (key) {
      let validPeers = 0
      let faster = 0
      for (const entry of entries) {
        if (splitEntryId(entry.id)?.raceKey !== key || !(entry.last3f > 20 && entry.last3f < 60)) continue
        validPeers += 1
        if (entry.last3f < latest.last3f - 1e-6) faster += 1
      }
      if (validPeers >= 4) prevLast3fRank = faster + 1
    }
  }
  const prevSurface = latest?.surface ?? fallbackPrevSurface
  const latestRaceKey = latest ? splitEntryId(latest.id)?.raceKey ?? null : null
  const prevRpciFromRace =
    latest && latestRaceKey ? effectiveEntryRpci(latest, racePciByKey) : null
  const prevPci3FromRace =
    latest && latestRaceKey ? effectiveEntryPci3(latest, racePciByKey) : null
  const prevRpci = prevRpciFromRace ?? fallbackPrevRpci
  const prevPci3 = prevPci3FromRace
  const prevFieldSize =
    latest && typeof latest.fieldSize === "number" && Number.isFinite(latest.fieldSize) && latest.fieldSize > 0
      ? latest.fieldSize
      : fallbackPrevFieldSize
  let daysSincePrev = fallbackDays
  if (latest?.date && latest.date.length === 10) {
    const tCur = Date.parse(`${raceDate}T00:00:00Z`)
    const tPrev = Date.parse(`${latest.date}T00:00:00Z`)
    if (Number.isFinite(tCur) && Number.isFinite(tPrev) && tCur >= tPrev) {
      daysSincePrev = Math.round((tCur - tPrev) / 86_400_000)
    }
  }
  const prevRaceClass = (latest?.raceClass ? String(latest.raceClass).trim() || null : null) ?? fallbackPrevClass
  let isFirst3yoVsOlder = false
  if (horse.age === 3 && pastStarts.length > 0) {
    const pastRaceKeys = new Set<string>()
    for (const ps of pastStarts) {
      const rk = splitEntryId(ps.id)?.raceKey
      if (rk) pastRaceKeys.add(rk)
    }
    let hasPastOlderRace = false
    if (pastRaceKeys.size > 0) {
      for (const entry of entries) {
        if (entry.date >= raceDate || entry.age < 4) continue
        const rk = splitEntryId(entry.id)?.raceKey
        if (rk && pastRaceKeys.has(rk)) {
          hasPastOlderRace = true
          break
        }
      }
    }
    isFirst3yoVsOlder = !hasPastOlderRace
  }
  return {
    prevLast3fRank,
    prevLapType,
    prevRunningStyle,
    hasPastRerideTop2,
    prevFirst3f,
    prevJockey,
    broodmareSire,
    broodmareSireLine,
    prevSurface,
    prevRpci,
    prevPci3,
    prevFieldSize,
    daysSincePrev,
    prevRaceClass,
    isFirst3yoVsOlder,
  }
}

function previousAgariTopTwo(entries: RaceEntry[], horse: UpcomingHorse, raceDate: string) {
  const name = horseKey(horse.name)
  if (!name || raceDate.length !== 10) return false
  let latest: RaceEntry | null = null
  for (const entry of entries) {
    if (horseKey(entry.horse) !== name || entry.date >= raceDate) continue
    if (!latest || entry.date > latest.date || (entry.date === latest.date && entry.id > latest.id)) latest = entry
  }
  if (!latest || !(latest.last3f > 0)) return false
  const key = splitEntryId(latest.id)?.raceKey
  if (!key) return false
  const times: number[] = []
  for (const entry of entries) {
    if (splitEntryId(entry.id)?.raceKey !== key || !(entry.last3f > 0)) continue
    times.push(entry.last3f)
  }
  if (times.length < 8) return false
  times.sort((a, b) => a - b)
  return latest.last3f <= times[1]
}

function closeLossWithinHalfSecond(horse: UpcomingHorse) {
  return (
    horse.prevFinish !== null &&
    horse.prevFinish >= 2 &&
    horse.prevMarginSec !== null &&
    horse.prevMarginSec >= 0 &&
    horse.prevMarginSec <= 0.5
  )
}

function matchesDominantStyle(entries: RaceEntry[], race: UpcomingRace, style: string) {
  if (!style) return false
  const counts = new Map<string, number>()
  for (const entry of entries) {
    if (!sameCourse(entry, race) || entry.finish < 1 || entry.finish > 3 || !entry.runningStyle) continue
    counts.set(entry.runningStyle, (counts.get(entry.runningStyle) ?? 0) + 1)
  }
  let best = 0
  for (const count of counts.values()) if (count > best) best = count
  return best > 0 && (counts.get(style) ?? 0) === best
}

/**
 * 同競馬場・芝/ダートの直近成績で全14項目を見る。
 * 5走以上かつ単複平均50%以下が4個以上で消し、ちょうど3個は呼び出し側で3点減点かつ◎禁止。
 * 距離・馬場・クラスは全体平均が50%まで落ちにくいので、騎手または脚質を掛けて馬ごとに分ける。
 */
function evaluateRecoveryProfile(
  entries: RaceEntry[],
  trackRows: RaceEntry[],
  horse: UpcomingHorse,
  race: UpcomingRace
) {
  const checks: Array<{ label: string; rows: RaceEntry[] }> = []
  const sire = named(horse.sire)
  if (sire) {
    checks.push({ label: `種牡馬(${sire})`, rows: trackRows.filter((entry) => entry.sire === sire) })
  }
  const broodmare = broodmareSireOf(horse, entries)
  if (broodmare) {
    checks.push({
      label: `母父(${broodmare})`,
      rows: trackRows.filter((entry) => entry.broodmareSire === broodmare),
    })
  }
  const jockey = named(horse.jockey)
  if (jockey) {
    checks.push({
      label: `騎手(${jockey})`,
      rows: trackRows.filter((entry) => sameJockeyName(entry.jockey, jockey)),
    })
  }
  const trainer = named(horse.trainer)
  if (trainer) {
    checks.push({
      label: `調教師(${trainer})`,
      rows: trackRows.filter((entry) => named(entry.trainer) === trainer),
    })
  }
  if (horse.gate >= 1 && horse.gate <= 8) {
    const zone = gateZone(horse.gate)
    checks.push({
      label: `枠順(${zone})`,
      rows: trackRows.filter((entry) => entry.gate >= 1 && entry.gate <= 8 && gateZone(entry.gate) === zone),
    })
  }
  if (horse.number >= 1 && horse.number <= 18) {
    checks.push({
      label: `馬番(${horse.number}番)`,
      rows: trackRows.filter((entry) => splitEntryId(entry.id)?.number === horse.number),
    })
  }
  if (horse.runningStyle) {
    checks.push({
      label: `脚質(${horse.runningStyle})`,
      rows: trackRows.filter((entry) => entry.runningStyle === horse.runningStyle),
    })
  }
  if (jockey && race.distance > 0) {
    checks.push({
      label: `距離(${race.distance}m)`,
      rows: trackRows.filter((entry) => entry.distance === race.distance && sameJockeyName(entry.jockey, jockey)),
    })
  }
  const going = liveGoing(race)
  if (going && horse.runningStyle) {
    checks.push({
      label: `馬場(${going})`,
      rows: trackRows.filter((entry) => entry.trackCondition === going && entry.runningStyle === horse.runningStyle),
    })
  }
  const raceClass = upcomingClass(race)
  if (jockey && raceClass) {
    checks.push({
      label: `クラス(${raceClass})`,
      rows: trackRows.filter(
        (entry) => sameJockeyName(entry.jockey, jockey) && normalizeClassLabel(entry.raceClass) === raceClass
      ),
    })
  }
  if (jockey && trainer) {
    checks.push({
      label: `騎手×調教師(${jockey}×${trainer})`,
      rows: trackRows.filter((entry) => sameJockeyName(entry.jockey, jockey) && named(entry.trainer) === trainer),
    })
  }
  if (horse.interval) {
    checks.push({
      label: `ローテ(${horse.interval})`,
      rows: trackRows.filter((entry) => entry.interval === horse.interval),
    })
  }
  const prevBucket = prevFinishBucket(horse.prevFinish)
  if (prevBucket) {
    checks.push({
      label: `前走着順(${prevBucket})`,
      rows: trackRows.filter((entry) => prevFinishBucket(entry.prevFinish) === prevBucket),
    })
  }
  if (horse.prevImpost !== null && Number.isFinite(horse.impost)) {
    const band = impostBand(horse.impost - horse.prevImpost)
    const bands = impostBands(entries)
    checks.push({
      label: `斤量(${band})`,
      rows: trackRows.filter((entry) => bands.get(entry.id) === band),
    })
  }

  const dangerReasons: string[] = []
  let highCount = 0
  for (const check of checks) {
    const summary = summarize(check.rows)
    if (isLowAvgRecovery(summary)) dangerReasons.push(check.label)
    if (isHighRecovery(summary)) highCount += 1
  }

  const familiarity = rideFamiliarity(horse)
  let goodFactorCount = 0
  if (familiarity === "continue" || familiarity === "return") goodFactorCount += 1
  if (closeLossWithinHalfSecond(horse) || previousAgariTopTwo(entries, horse, race.meetingDate)) goodFactorCount += 1
  if (matchesDominantStyle(entries, race, horse.runningStyle)) goodFactorCount += 1

  return {
    // バッジは3個以上。印からの除外は4個以上のまま（forecast が lowRoiCount で見る）。
    lowRoi: isRecoveryBadge(dangerReasons.length),
    dangerCount: dangerReasons.length,
    dangerReasons,
    highCount,
    goodFactorCount,
  }
}

function applyDangerPenalty(
  evaluation: HorseEvaluation,
  horse: UpcomingHorse,
  hasPopularity: boolean,
  jockeyGateDanger = false
): HorseEvaluation {
  const lowCount = evaluation.lowRoiCount ?? 0
  const hasLowRoiDanger = lowCount >= LOW_ROI_PENALTY_HITS
  const penalty =
    (hasLowRoiDanger ? LOW_ROI_DANGER_PENALTY : 0) +
    (jockeyGateDanger ? (hasLowRoiDanger ? JOCKEY_GATE_DANGER_EXTRA_PENALTY : JOCKEY_GATE_DANGER_PENALTY) : 0)
  if (penalty === 0) return evaluation
  const score = clamp(evaluation.score - penalty, 0, 100)
  const placeLean = (evaluation.course.score + evaluation.rotation.score) / 2
  const minusItems: ScoreBreakdownItem[] = [...(evaluation.scoreBreakdown?.minusItems ?? [])]
  if (hasLowRoiDanger) {
    minusItems.push({
      label: `低回収条件該当（${lowCount}/14項目）`,
      points: -LOW_ROI_DANGER_PENALTY,
      kind: "minus",
    })
  }
  if (jockeyGateDanger) {
    const pts = hasLowRoiDanger ? -JOCKEY_GATE_DANGER_EXTRA_PENALTY : -JOCKEY_GATE_DANGER_PENALTY
    minusItems.push({
      label: "騎手枠脚質危険（実測低回収）",
      points: pts,
      kind: "minus",
    })
  }
  return {
    ...evaluation,
    score,
    rank: rankOf(score),
    badge: badgeOf(score, horse, placeLean, hasPopularity),
    lowRoi: evaluation.lowRoi || hasLowRoiDanger,
    jockeyGateDanger: evaluation.jockeyGateDanger || jockeyGateDanger,
    scoreBreakdown: evaluation.scoreBreakdown
      ? { ...evaluation.scoreBreakdown, minusItems, total: score }
      : undefined,
  }
}

function simpleFactor(rows: RaceEntry[], label: string) {
  const summary = summarize(rows)
  return { score: scoreOf(summary), note: noteOf(label, summary) }
}

function paceBonus(horse: UpcomingHorse, race: UpcomingRace, entries: RaceEntry[]) {
  const course = entries.filter(
    (entry) => sameCourse(entry, race) && entry.finish <= 3 && entry.pci !== null
  )
  const wider = entries.filter(
    (entry) => sameTrack(entry, race) && entry.finish <= 3 && entry.pci !== null
  )
  const styled = (course.length >= 2 ? course : wider).filter((entry) => entry.runningStyle === horse.runningStyle)
  const pool = styled.length >= 2 ? styled : course.length >= 1 ? course : wider
  const counts = new Map<string, number>()
  for (const entry of pool) {
    const band = pciBand(entry.pci)
    if (!band) continue
    counts.set(band, (counts.get(band) ?? 0) + 1)
  }
  const favorite = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]
  const courseRpci = entries
    .filter((entry) => sameCourse(entry, race) && entry.rpci !== null)
    .map((entry) => entry.rpci as number)
  const typical = courseRpci.length
    ? courseRpci.reduce((sum, value) => sum + value, 0) / courseRpci.length
    : null
  const aligned = favorite !== undefined && typical !== null && pciBand(typical) === favorite[0]
  const aptitude = favorite !== undefined && favorite[1] >= 1
  const foughtOn =
    isCloseLoss(horse.prevFinish, horse.prevMarginSec) ||
    (horse.prevFinish !== null && horse.prevFinish <= 3)
  const comeback = horse.prevPci !== null && horse.prevPci < 50 && foughtOn
  let points = 0
  const notes: string[] = []
  if (aptitude && favorite) {
    points += aligned ? 6 : 3
    notes.push(
      aligned
        ? `同コース好走は${favorite[0]}が多く、コースRPCIも同じ帯です`
        : `同コースの好走PCIは${favorite[0]}に寄っています`
    )
  } else {
    notes.push("同コースの好走PCIが足りません")
  }
  if (comeback && horse.prevPci !== null) {
    points += 6
    notes.push(`前走PCI ${horse.prevPci.toFixed(1)} のハイペースで善戦しています`)
  }
  return { points, aptitude, comeback, note: notes.join("。") }
}

function speedRank(horse: UpcomingHorse, peers: UpcomingHorse[]) {
  const mine = horse.prevSpeedIndex
  if (mine === null || !Number.isFinite(mine)) {
    return { points: 0, top: false, note: "前走のスピード指数がありません" }
  }
  const indexes = peers
    .map((peer) => peer.prevSpeedIndex)
    .filter((value): value is number => value !== null && Number.isFinite(value))
  const higher = indexes.filter((value) => value > mine).length
  const rank = higher + 1
  const top = higher === 0
  const points = rank === 1 ? 8 : rank <= 3 ? 5 : rank <= 6 ? 2 : 0
  return { points, top, note: `${mine}（このメンバー${rank}位）` }
}

function timeRank(horse: UpcomingHorse, peers: UpcomingHorse[]) {
  const mine = horse.bestCourseTimeSec
  if (mine === null || !Number.isFinite(mine)) {
    return { points: 0, fastest: false, note: "同コースの持ちタイムがありません" }
  }
  const times = peers
    .map((peer) => peer.bestCourseTimeSec)
    .filter((value): value is number => value !== null && Number.isFinite(value))
  const faster = times.filter((value) => value < mine).length
  const rank = faster + 1
  const fastest = faster === 0
  const points = rank === 1 ? 8 : rank <= 3 ? 5 : rank <= 6 ? 2 : 0
  const clock = formatBestTime(mine, horse.bestCourseGoing)
  return {
    points,
    fastest,
    note: `${clock}（${formatFinishTime(mine)} / このメンバー${rank}位）`,
  }
}

function marginBonus(horse: UpcomingHorse) {
  const band = prevMarginBand(horse.prevFinish, horse.prevMarginSec)
  if (band === "前走1着(0.3秒以上圧勝)") {
    return { points: 6, note: horse.prevMarginLabel ?? "前走を0.3秒以上で圧勝" }
  }
  if (band === "前走惜敗(ハナ〜0.2秒差)") {
    return { points: 6, note: horse.prevMarginLabel ?? "前走はハナから0.2秒差の惜敗" }
  }
  if (band === "前走1着(0.2秒以下)") {
    return { points: 3, note: horse.prevMarginLabel ?? "前走は僅差の勝利" }
  }
  if (band === "前走善戦(0.3〜0.5秒差)") {
    return { points: 2, note: horse.prevMarginLabel ?? "前走は0.3〜0.5秒差" }
  }
  if (horse.prevFinish === null) return { points: 0, note: "前走着差なし" }
  return { points: 0, note: horse.prevMarginLabel ?? "前走は0.6秒以上の差" }
}

function previousScore(horse: UpcomingHorse, entries: RaceEntry[]) {
  if (horse.prevFinish === null) {
    return { score: 48, note: "初出走のため前走比較はありません" }
  }
  const bucket =
    horse.prevFinish === 1
      ? (entry: RaceEntry) => entry.prevFinish === 1
      : horse.prevFinish <= 3
        ? (entry: RaceEntry) => entry.prevFinish !== null && entry.prevFinish >= 2 && entry.prevFinish <= 3
        : horse.prevFinish <= 5
          ? (entry: RaceEntry) => entry.prevFinish !== null && entry.prevFinish >= 4 && entry.prevFinish <= 5
          : (entry: RaceEntry) => entry.prevFinish !== null && entry.prevFinish >= 6
  return simpleFactor(entries.filter(bucket), `前走${horse.prevFinish}着付近`)
}

export const MAX_HONMEI_ODDS = 50.0
export const MAX_TOP3_ODDS = 100.0
const VALUE_SPECIAL_MIN_ODDS = 10.0

function aiProbToScore(prob: number) {
  return clamp(32 + Math.sqrt(Math.max(0, prob)) * 100, 20, 98)
}

function rideAdjustmentNote(adj: number) {
  if (adj === -2) return "。完全初騎乗 -2"
  if (adj === 2) return "。完全初騎乗 -2、鞍上強化 +4"
  if (adj === -5) return "。完全初騎乗 -2、鞍上弱化 -3"
  if (adj === 4) return "。鞍上強化 +4"
  if (adj === -3) return "。鞍上弱化 -3"
  if (adj > 0) return `。鞍上補正 +${adj}`
  if (adj < 0) return `。鞍上補正 ${adj}`
  return ""
}

function applyRideAdjustment(
  evaluation: HorseEvaluation,
  horse: UpcomingHorse,
  entries: RaceEntry[],
  hasPopularity: boolean
): HorseEvaluation {
  const adj = jockeyRideAdjustment(horse, entries)
  if (adj === 0) return evaluation
  const score = clamp(evaluation.score + adj, 0, 100)
  const placeLean = (evaluation.course.score + evaluation.rotation.score) / 2
  return {
    ...evaluation,
    score,
    rank: rankOf(score),
    badge: badgeOf(score, horse, placeLean, hasPopularity),
    jockey: { ...evaluation.jockey, note: `${evaluation.jockey.note}${rideAdjustmentNote(adj)}` },
  }
}

function resolveRaceAiContext(
  race: UpcomingRace,
  aiPrediction: RaceAiPredictionBundle | null | undefined
) {
  const aiByNumber = new Map<number, AiHorsePredictionRecord>()
  const aiByName = new Map<string, AiHorsePredictionRecord>()
  for (const item of aiPrediction?.horses ?? []) {
    if (item.horseNumber > 0) aiByNumber.set(item.horseNumber, item)
    if (item.horse) aiByName.set(item.horse.trim(), item)
  }
  const aiFor = (horse: Pick<UpcomingHorse, "number" | "name">) =>
    (horse.number > 0 ? aiByNumber.get(horse.number) : undefined) ?? aiByName.get(horse.name.trim()) ?? null

  const active = race.horses.filter((h) => !h.scratched)
  const probs = active
    .map((h) => ({ key: horseIdentityKey(h), prob: aiFor(h)?.aiWinProb ?? 0 }))
    .filter((item) => Number.isFinite(item.prob) && item.prob > 0)
    .sort((a, b) => b.prob - a.prob)
  const aiRankByKey = new Map<string, number>()
  let lastProb = -1
  let curRank = 0
  probs.forEach((item, idx) => {
    if (item.prob !== lastProb) curRank = idx + 1
    lastProb = item.prob
    aiRankByKey.set(item.key, curRank)
  })

  let topEv = 0
  const evByKey = new Map<string, number>()
  for (const h of active) {
    const ai = aiFor(h)
    if (!ai || !Number.isFinite(ai.aiWinProb) || ai.aiWinProb <= 0) continue
    if (!Number.isFinite(h.winOdds) || h.winOdds <= 0) continue
    const ev = ai.aiWinProb * h.winOdds * 100
    evByKey.set(horseIdentityKey(h), ev)
    if (ev > topEv) topEv = ev
  }
  const topEvKeys = new Set<string>()
  if (topEv >= 100) {
    for (const [key, ev] of evByKey) {
      if (Math.abs(ev - topEv) < 0.05) topEvKeys.add(key)
    }
  }

  return { aiFor, aiRankByKey, evByKey, topEvKeys }
}

const MODAL15_HOT_POINTS = 3 as const
const MODAL15_COLD_POINTS = -4 as const
const MODAL15_COURSE_MIN = 10
const MODAL15_JOCKEY_MIN = 15
const MODAL15_JOCKEY_FALLBACK_MIN = 10

function modalPopBucket(popularity: number) {
  if (!Number.isFinite(popularity) || popularity <= 0) return ""
  return popularity <= 10 ? String(Math.trunc(popularity)) : "11+"
}

function modalWeightBucket(diff: number | null) {
  if (diff === null || !Number.isFinite(diff)) return ""
  if (diff <= -10) return "大幅減(-10kg以下)"
  if (diff <= -4) return "減(-8〜-4kg)"
  if (diff <= 3) return "増減なし(-2〜+2kg)"
  if (diff <= 9) return "増(+4〜+8kg)"
  return "大幅増(+10kg以上)"
}

function modalRotationBucket(interval: string) {
  const value = interval.trim()
  if (!value) return ""
  if (value === "連闘") return "連闘"
  if (value === "中1週") return "中1週"
  if (value === "中2週" || value === "中3週") return "中2〜3週"
  if (value === "休み明け") return "休み明け"
  return value
}

function modalRideStreakBucket(horse: Pick<UpcomingHorse, "rideStreak" | "rideStreakCount">) {
  if (typeof horse.rideStreakCount === "number" && Number.isFinite(horse.rideStreakCount)) {
    if (horse.rideStreakCount <= 1) return "テン乗り"
    if (horse.rideStreakCount === 2) return "継続2戦目"
    return "継続3戦目以上"
  }
  const rs = (horse.rideStreak ?? "").trim()
  if (rs === "継続2戦目") return "継続2戦目"
  if (rs === "3〜4戦目" || rs === "5戦目以上") return "継続3戦目以上"
  return "テン乗り"
}

function entryRideStreakBucket(entry: RaceEntry) {
  const rs = (entry.rideStreak ?? "").trim()
  if (rs === "継続2戦目") return "継続2戦目"
  if (rs === "3〜4戦目" || rs === "5戦目以上") return "継続3戦目以上"
  if (entry.jockeyChange === "なし") return "継続2戦目"
  return "テン乗り"
}

function modalSurfaceChangeBucket(prevSurface: string | null | undefined, curSurface: string) {
  const prev = (prevSurface ?? "").trim()
  const cur = curSurface.trim()
  if (prev === "芝" && cur === "ダート") return "芝→ダート"
  if (prev === "ダート" && cur === "芝") return "ダート→芝"
  if (prev === "芝" && cur === "芝") return "芝→芝"
  if (prev === "ダート" && cur === "ダート") return "ダート→ダート"
  return ""
}

function modalDistChangeBucket(distanceChange: string, distDiff: number | null) {
  if (distDiff !== null && Number.isFinite(distDiff)) {
    if (distDiff >= 400) return "距離延長(+400m以上)"
    if (distDiff >= 200) return "距離延長(+200m)"
    if (distDiff <= -400) return "距離短縮(-400m以下)"
    if (distDiff <= -200) return "距離短縮(-200m)"
    return "同距離"
  }
  const dc = (distanceChange ?? "").trim()
  if (dc === "距離延長") return "距離延長"
  if (dc === "距離短縮") return "距離短縮"
  if (dc === "同距離") return "同距離"
  return ""
}

function entryDistChangeMatches(entry: RaceEntry, targetBucket: string) {
  const dc = (entry.distanceChange ?? "").trim()
  if (targetBucket.startsWith("距離延長")) return dc === "距離延長"
  if (targetBucket.startsWith("距離短縮")) return dc === "距離短縮"
  if (targetBucket === "同距離") return dc === "同距離"
  return false
}

/**
 * エンジンB：データ分析モーダル全15軸の厳密Point-in-Time集計（AI勝率ゼロ・+3点/-4点・10〜15走足切り・上限なし）。
 * profile-agg.ts と同一の軸区分・回収率判定（単複いずれか100%以上=+3点、単複とも50%以下=-4点）で算出する。
 */
export function evaluateModal15Axes(
  entries: RaceEntry[],
  horse: UpcomingHorse,
  race: UpcomingRace
): Modal15Summary {
  const empty: Modal15Summary = {
    pureScore: 0,
    hotCount: 0,
    coldCount: 0,
    validAxesCount: 0,
    avgRoi: 0,
    items: [],
  }
  if (horse.scratched || entries.length === 0) return empty

  const cutoffDate = race.meetingDate ? race.meetingDate.slice(0, 10) : ""
  const pitEntries = entries.filter(
    (entry) => entry.finish > 0 && (!cutoffDate || !entry.date || entry.date.slice(0, 10) < cutoffDate)
  )
  if (pitEntries.length === 0) return empty

  const exactCourseRows = pitEntries.filter(
    (entry) => entry.venue === race.venue && entry.surface === race.surface && entry.distance === race.distance
  )
  const courseLabel = `${race.venue}${race.surface}${race.distance}m`

  const jockey = named(horse.jockey)
  const jockeyRows = jockey ? pitEntries.filter((entry) => sameJockeyName(entry.jockey, jockey)) : []
  const jockeyMin = jockeyRows.length >= MODAL15_JOCKEY_MIN * 4 ? MODAL15_JOCKEY_MIN : MODAL15_JOCKEY_FALLBACK_MIN

  // 同一馬の前走馬場種別マップ（コース替わり軸用・追加DBクエリ0件）
  const prevSurfaceById = new Map<string, string>()
  if (jockeyRows.length >= MODAL15_JOCKEY_FALLBACK_MIN && horse.prevSurface) {
    const byHorse = new Map<string, RaceEntry[]>()
    for (const entry of pitEntries) {
      const hKey = horseKey(entry.horse)
      if (!hKey) continue
      const list = byHorse.get(hKey)
      if (list) list.push(entry)
      else byHorse.set(hKey, [entry])
    }
    for (const list of byHorse.values()) {
      if (list.length < 2) continue
      list.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
      for (let i = 1; i < list.length; i += 1) {
        prevSurfaceById.set(list[i]!.id, list[i - 1]!.surface)
      }
    }
  }

  type AxisCheck = { axis: string; bucket: string; rows: RaceEntry[]; minStarts: number }
  const checks: AxisCheck[] = []

  // 1. 騎手×コース
  if (jockey) {
    checks.push({
      axis: "騎手×コース",
      bucket: courseLabel,
      rows: exactCourseRows.filter((entry) => sameJockeyName(entry.jockey, jockey)),
      minStarts: MODAL15_COURSE_MIN,
    })
  }
  // 2. 騎手×枠順
  if (jockey && horse.gate >= 1 && horse.gate <= 8) {
    checks.push({
      axis: "騎手×枠順",
      bucket: `${horse.gate}枠`,
      rows: jockeyRows.filter((entry) => entry.gate === horse.gate),
      minStarts: jockeyMin,
    })
  }
  // 3. 騎手×脚質
  if (jockey && horse.runningStyle) {
    checks.push({
      axis: "騎手×脚質",
      bucket: horse.runningStyle,
      rows: jockeyRows.filter((entry) => entry.runningStyle === horse.runningStyle),
      minStarts: jockeyMin,
    })
  }
  // 4. 騎手×人気
  const popBucket = modalPopBucket(horse.popularity)
  if (jockey && popBucket) {
    checks.push({
      axis: "騎手×人気",
      bucket: popBucket === "11+" ? "11番人気以下" : `${popBucket}番人気`,
      rows: jockeyRows.filter((entry) => modalPopBucket(entry.popularity) === popBucket),
      minStarts: jockeyMin,
    })
  }
  // 5. 騎手×クラス
  const cls = upcomingClass(race)
  if (jockey && cls) {
    checks.push({
      axis: "騎手×クラス",
      bucket: cls,
      rows: jockeyRows.filter((entry) => normalizeClassLabel(entry.raceClass) === cls),
      minStarts: jockeyMin,
    })
  }
  // 6. 騎手×前走着順
  const prevBucket = prevFinishBucket(horse.prevFinish)
  if (jockey && prevBucket) {
    checks.push({
      axis: "騎手×前走着順",
      bucket: prevBucket,
      rows: jockeyRows.filter((entry) => prevFinishBucket(entry.prevFinish) === prevBucket),
      minStarts: jockeyMin,
    })
  }
  // 7. 騎手×距離変更
  const distDiff =
    typeof horse.prevDistance === "number" && Number.isFinite(horse.prevDistance) && horse.prevDistance > 0
      ? race.distance - horse.prevDistance
      : null
  const distBucket = modalDistChangeBucket(horse.distanceChange, distDiff)
  if (jockey && distBucket && horse.prevFinish !== null) {
    checks.push({
      axis: "騎手×距離変更",
      bucket: distBucket,
      rows: jockeyRows.filter((entry) => entryDistChangeMatches(entry, distBucket)),
      minStarts: jockeyMin,
    })
  }
  // 8. 騎手×コース替わり
  const surfBucket = modalSurfaceChangeBucket(horse.prevSurface, race.surface)
  if (jockey && surfBucket) {
    checks.push({
      axis: "騎手×コース替わり",
      bucket: surfBucket,
      rows: jockeyRows.filter((entry) => modalSurfaceChangeBucket(prevSurfaceById.get(entry.id), entry.surface) === surfBucket),
      minStarts: jockeyMin,
    })
  }
  // 9. 騎手×馬体重
  const weightBucket = horse.prevFinish !== null ? modalWeightBucket(horse.bodyWeightDiff) : ""
  if (jockey && weightBucket) {
    checks.push({
      axis: "騎手×馬体重",
      bucket: weightBucket,
      rows: jockeyRows.filter((entry) => modalWeightBucket(entry.weightDiff) === weightBucket),
      minStarts: jockeyMin,
    })
  }
  // 10. 騎手×ローテ
  const rotBucket = modalRotationBucket(horse.interval)
  if (jockey && rotBucket && horse.prevFinish !== null) {
    checks.push({
      axis: "騎手×ローテ",
      bucket: rotBucket,
      rows: jockeyRows.filter((entry) => modalRotationBucket(entry.interval) === rotBucket),
      minStarts: jockeyMin,
    })
  }
  // 11. 騎手×乗り替わり
  const rideBucket = modalRideStreakBucket(horse)
  if (jockey && rideBucket) {
    checks.push({
      axis: "騎手×乗り替わり",
      bucket: rideBucket,
      rows: jockeyRows.filter((entry) => entryRideStreakBucket(entry) === rideBucket),
      minStarts: jockeyMin,
    })
  }
  // 12. 種牡馬×コース
  const sire = named(horse.sire)
  if (sire) {
    checks.push({
      axis: "種牡馬×コース",
      bucket: `${sire}・${courseLabel}`,
      rows: exactCourseRows.filter((entry) => named(entry.sire) === sire),
      minStarts: MODAL15_COURSE_MIN,
    })
  }
  // 13. 母父×コース
  const broodmare = broodmareSireOf(horse, pitEntries)
  if (broodmare) {
    checks.push({
      axis: "母父×コース",
      bucket: `${broodmare}・${courseLabel}`,
      rows: exactCourseRows.filter((entry) => named(entry.broodmareSire) === broodmare),
      minStarts: MODAL15_COURSE_MIN,
    })
  }
  // 14. 調教師×コース
  const trainer = named(horse.trainer)
  if (trainer) {
    checks.push({
      axis: "調教師×コース",
      bucket: `${trainer}・${courseLabel}`,
      rows: exactCourseRows.filter((entry) => named(entry.trainer) === trainer),
      minStarts: MODAL15_COURSE_MIN,
    })
  }
  // 15. コース×枠×脚質
  if (horse.gate >= 1 && horse.gate <= 8 && horse.runningStyle) {
    checks.push({
      axis: "コース×枠×脚質",
      bucket: `${courseLabel}・${horse.gate}枠・${horse.runningStyle}`,
      rows: exactCourseRows.filter((entry) => entry.gate === horse.gate && entry.runningStyle === horse.runningStyle),
      minStarts: MODAL15_COURSE_MIN,
    })
  }

  const items: Modal15AxisItem[] = []
  let hotCount = 0
  let coldCount = 0
  let validAxesCount = 0
  let roiSum = 0

  for (const check of checks) {
    if (check.rows.length < check.minStarts) continue
    const summary = summarize(check.rows)
    if (summary.starts < check.minStarts) continue
    validAxesCount += 1
    const avg = (summary.winRoi + summary.placeRoi) / 2
    roiSum += avg
    const winRoi = Math.round(summary.winRoi)
    const placeRoi = Math.round(summary.placeRoi)

    if ((summary.winRoi >= 100 || summary.placeRoi >= 100) && VERIFIED_MODAL15_HOT_AXES.has(check.axis)) {
      hotCount += 1
      const metricText = summary.winRoi >= summary.placeRoi ? `単回収${winRoi}%` : `複回収${placeRoi}%`
      items.push({
        axis: check.axis,
        bucket: check.bucket,
        starts: summary.starts,
        winRoi,
        placeRoi,
        points: MODAL15_HOT_POINTS,
        kind: "hot",
        label: `${check.axis}（${metricText}・${summary.starts}走）`,
      })
    } else if (summary.winRoi <= 50 && summary.placeRoi <= 50 && VERIFIED_MODAL15_COLD_AXES.has(check.axis)) {
      coldCount += 1
      items.push({
        axis: check.axis,
        bucket: check.bucket,
        starts: summary.starts,
        winRoi,
        placeRoi,
        points: MODAL15_COLD_POINTS,
        kind: "cold",
        label: `${check.axis}（単複${Math.round(avg)}%・${summary.starts}走）`,
      })
    }
  }

  return {
    pureScore: hotCount * MODAL15_HOT_POINTS + coldCount * MODAL15_COLD_POINTS,
    hotCount,
    coldCount,
    validAxesCount,
    avgRoi: validAxesCount > 0 ? Math.round((roiSum / validAxesCount) * 10) / 10 : 0,
    items,
  }
}

type TrainingMeta = {
  bonus: number
  grade: string
  summary: string
  tag: string
}

function resolveTrainingMeta(
  aiPrediction: RaceAiPredictionBundle | null | undefined,
  horse: Pick<UpcomingHorse, "number" | "name">
): TrainingMeta | null {
  const meta = aiPrediction?.racePrediction?.metadata
  if (!meta || typeof meta !== "object") return null
  const byNum = (meta as Record<string, unknown>).trainingByHorse
  const byName = (meta as Record<string, unknown>).trainingByHorseName
  const raw =
    (horse.number > 0 && byNum && typeof byNum === "object" && !Array.isArray(byNum)
      ? (byNum as Record<string, unknown>)[String(horse.number)]
      : undefined) ??
    (byName && typeof byName === "object" && !Array.isArray(byName)
      ? (byName as Record<string, unknown>)[horse.name.trim()]
      : undefined)
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  const bonusRaw = typeof obj.bonus === "number" && Number.isFinite(obj.bonus) ? obj.bonus : 0
  const bonus = Math.round(clamp(bonusRaw, -4, 4))
  const grade = typeof obj.grade === "string" ? obj.grade.trim() : ""
  const summary = typeof obj.summary === "string" ? obj.summary.trim() : ""
  const tag = typeof obj.tag === "string" ? obj.tag.trim() : ""
  if (!summary && !grade && bonus === 0 && !tag) return null
  return { bonus, grade: grade || "標準", summary, tag }
}

function formatTrainingRotationNote(info: TrainingMeta | null): string {
  if (!info || !info.summary) return ""
  const sign = info.bonus > 0 ? `+${info.bonus}` : String(info.bonus)
  return ` / 調教 ${info.summary}（${info.grade}${info.bonus !== 0 ? ` ${sign}` : ""}）`
}

function appendTrainingNote(note: string, info: TrainingMeta | null): string {
  const addition = formatTrainingRotationNote(info)
  if (!addition || note.includes(" / 調教 ")) return note
  return `${note}${addition}`
}

function mergeTrainingTag(tags: readonly string[], info: TrainingMeta | null): string[] {
  if (!info?.tag) return [...tags]
  if (tags.includes(info.tag)) return [...tags]
  return [info.tag, ...tags.filter((t) => t !== "突出材料なし")].slice(0, 4)
}

export type TreasureFilterBundle = {
  pedigreeTurf?: PedigreeTurfSummary | null
  cushionPedigree?: CushionPedigreeSummary | null
  firstTimeTreasure?: FirstTimeTreasureSummary | null
  speedIndexTreasure?: SpeedIndexTreasureSummary | null
  heavyTurfPci?: HeavyTurfPciSummary | null
  paceTreasure?: PaceTreasureSummary | null
  reboundFrontRunner?: ReboundFrontRunnerSummary | null
  gradedPaceTreasure?: GradedPaceTreasureSummary | null
  dirtOuterDebut?: DirtOuterDebutSummary | null
}

/** 全9系統お宝フィルターのいずれかに該当しているか */
export function hasAnyTreasureHit(bundle: TreasureFilterBundle | null | undefined): boolean {
  if (!bundle) return false
  return Boolean(
    (bundle.pedigreeTurf?.eligible && bundle.pedigreeTurf?.isSpecial) ||
      (bundle.cushionPedigree?.eligible &&
        bundle.cushionPedigree?.isCushionPedigreeGood &&
        !bundle.cushionPedigree?.isCushionMine) ||
      (bundle.firstTimeTreasure?.eligible &&
        (bundle.firstTimeTreasure?.baseQualified || bundle.firstTimeTreasure?.hasFirstTimeJockeyMatch)) ||
      (bundle.speedIndexTreasure?.eligible && bundle.speedIndexTreasure?.baseQualified) ||
      (bundle.heavyTurfPci?.eligible && bundle.heavyTurfPci?.isMatch) ||
      (bundle.paceTreasure?.eligible &&
        (bundle.paceTreasure?.isLoneSpeedBase ||
          bundle.paceTreasure?.isDirtLoneSpeed ||
          bundle.paceTreasure?.isFastCloserBase)) ||
      (bundle.reboundFrontRunner?.eligible && bundle.reboundFrontRunner?.isMatch) ||
      (bundle.gradedPaceTreasure?.eligible && bundle.gradedPaceTreasure?.passesStructure) ||
      (bundle.dirtOuterDebut?.eligible && bundle.dirtOuterDebut?.passesBaseConditions)
  )
}

export const TARGET5_TOP_JOCKEY_CANONICAL_KEYS = new Set(
  [
    "ルメール",
    "川田将雅",
    "戸崎圭太",
    "武豊",
    "松山弘平",
    "坂井瑠星",
    "横山武史",
    "C.デムーロ",
    "Ｃ．デム",
    "C.デム",
    "レーン",
    "ムーア",
    "マーカン",
    "鮫島克駿",
    "西村淳也",
    "岩田望来",
  ].map((name) => jockeyCanonicalKey(name))
)

const TARGET5_BMS_WET_SPECIAL = new Set([
  "アフリート",
  "エンパイアメーカー",
  "タイキシャトル",
  "アグネスデジタル",
  "ブライアンズタイム",
])
const TARGET5_BMS_SHORTEN_SPECIAL = new Set([
  "ホワイトマズル",
  "タイキシャトル",
  "ルーラーシップ",
  "ロージズインメイ",
  "ダイワメジャー",
])
const TARGET5_BMS_EXTEND_SPECIAL = new Set([
  "アグネスデジタル",
  "Giant's Causeway",
  "ジャイアンツコーズウェイ",
  "オルフェーヴル",
])

export type Target5IndicatorItem = {
  key: "first3f" | "closeLoss" | "topJockeyAxis" | "topJockeyRebound" | "bms"
  label: string
  points: number
  isTreasure: boolean
}

export type Target5IndicatorsResult = {
  items: Target5IndicatorItem[]
  totalPoints: number
  hasTreasureHit: boolean
  isTopJockeyUpgrade: boolean
  isTopJockeyAxisBoost: boolean
  isTopJockeyDoubleDigitExempt: boolean
  isCloseMarginDoubleDigitExempt: boolean
  hasBmsTreasure: boolean
}

export function isTarget5TopJockeyUpgrade(
  currentJockey: string | null | undefined,
  prevJockey: string | null | undefined
): boolean {
  const cur = jockeyCanonicalKey(String(currentJockey ?? ""))
  const prev = jockeyCanonicalKey(String(prevJockey ?? ""))
  if (!cur || !prev || cur === prev) return false
  return TARGET5_TOP_JOCKEY_CANONICAL_KEYS.has(cur) && !TARGET5_TOP_JOCKEY_CANONICAL_KEYS.has(prev)
}

export function resolveTarget5IndicatorsBonus(args: {
  horse: Pick<
    UpcomingHorse,
    | "jockey"
    | "prevJockey"
    | "priorJockeys"
    | "careerHistory"
    | "prevFinish"
    | "prevMarginSec"
    | "prevFirst3f"
    | "prevSurface"
    | "prevDistance"
    | "runningStyle"
    | "popularity"
    | "winOdds"
    | "broodmareSire"
    | "broodmareSireLine"
  >
  race: Pick<UpcomingRace, "surface" | "distance" | "trackCondition" | "goingTurf" | "goingDirt">
  meta?: {
    prevFirst3f?: number | null
    prevRunningStyle?: string | null
    prevJockey?: string | null
    broodmareSire?: string | null
    broodmareSireLine?: string | null
  } | null
  ai?: Pick<AiHorsePredictionRecord, "aiWinProb"> | null
}): Target5IndicatorsResult {
  const { horse, race, meta, ai } = args
  const items: Target5IndicatorItem[] = []
  const pf = horse.prevFinish
  const winOdds = Number.isFinite(horse.winOdds) && horse.winOdds > 0 ? horse.winOdds : 0
  const ev = ai && Number.isFinite(ai.aiWinProb) && ai.aiWinProb > 0 && winOdds > 0 ? ai.aiWinProb * winOdds * 100 : null
  const isPop4Plus =
    (Number.isFinite(horse.popularity) && horse.popularity >= 4) ||
    ((!Number.isFinite(horse.popularity) || horse.popularity === 0) && winOdds >= 6.0)
  const isPop1to3 = Number.isFinite(horse.popularity) && horse.popularity >= 1 && horse.popularity <= 3

  const prevFirst3f =
    typeof meta?.prevFirst3f === "number" && Number.isFinite(meta.prevFirst3f)
      ? meta.prevFirst3f
      : typeof horse.prevFirst3f === "number" && Number.isFinite(horse.prevFirst3f)
        ? horse.prevFirst3f
        : null
  const prevStyle = (meta?.prevRunningStyle ?? "").trim()
  const isFrontStyle =
    prevStyle === "逃げ" || prevStyle === "先行" || horse.runningStyle === "逃げ" || horse.runningStyle === "先行"
  const prevSurface = horse.prevSurface ?? horse.careerHistory?.prev?.surface ?? null
  const prevDist =
    typeof horse.prevDistance === "number" && Number.isFinite(horse.prevDistance) && horse.prevDistance > 0
      ? horse.prevDistance
      : horse.careerHistory?.prev?.distance && horse.careerHistory.prev.distance > 0
        ? horse.careerHistory.prev.distance
        : null

  // 指標1：前走ダート短距離（<=1400m）× 前半3F <= 34.5秒 × 先行脚質 × 前走5〜9着
  if (
    prevSurface === "ダート" &&
    prevDist !== null &&
    prevDist <= 1400 &&
    prevFirst3f !== null &&
    prevFirst3f > 20 &&
    prevFirst3f <= 34.5 &&
    isFrontStyle &&
    pf !== null &&
    Number.isFinite(pf) &&
    pf >= 5 &&
    pf <= 9
  ) {
    const isHoleTreasure = isPop4Plus && ev !== null && ev >= 100
    items.push({
      key: "first3f",
      label: "前走ダ短距離激流(前3F<=34.5s)先行巻き返し",
      points: isHoleTreasure ? 5 : 4,
      isTreasure: isHoleTreasure,
    })
  }

  // 指標3：前走6〜9着 × 勝ち馬とのタイム差0.3秒以内
  const pm = horse.prevMarginSec
  if (
    pf !== null &&
    Number.isFinite(pf) &&
    pf >= 6 &&
    pf <= 9 &&
    pm !== null &&
    Number.isFinite(pm) &&
    pm > 0 &&
    pm <= 0.3
  ) {
    const isTreasure = race.surface === "芝" || (isPop4Plus && ev !== null && ev >= 100)
    items.push({
      key: "closeLoss",
      label: "前走惜敗(着差0.3s以内)",
      points: isTreasure ? 5 : 4,
      isTreasure,
    })
  }
  const isCloseMarginDoubleDigitExempt =
    pf !== null && Number.isFinite(pf) && pf >= 10 && pm !== null && Number.isFinite(pm) && pm > 0 && pm <= 0.5

  // 指標4：非トップ騎手→トップ騎手乗り替わり強化
  const resolvedPrevJockey =
    (meta?.prevJockey && meta.prevJockey.trim()) ||
    (horse.prevJockey && horse.prevJockey.trim()) ||
    (horse.priorJockeys && horse.priorJockeys[0] ? String(horse.priorJockeys[0]).trim() : "") ||
    (horse.careerHistory?.prev?.jockey ? String(horse.careerHistory.prev.jockey).trim() : "") ||
    null
  const isTopJockeyUpgrade = isTarget5TopJockeyUpgrade(horse.jockey, resolvedPrevJockey)
  const isTopJockeyAxisBoost = isTopJockeyUpgrade && isPop1to3
  const isTopJockeyDoubleDigitExempt = isTopJockeyUpgrade && pf !== null && Number.isFinite(pf) && pf >= 10
  if (isTopJockeyAxisBoost) {
    items.push({
      key: "topJockeyAxis",
      label: "トップ騎手乗り替わり強化(1〜3人気)",
      points: 4,
      isTreasure: false,
    })
  }
  if (isTopJockeyDoubleDigitExempt) {
    items.push({
      key: "topJockeyRebound",
      label: "トップ騎手乗り替わり巻き返し(前走二桁着順免除)",
      points: 3,
      isTreasure: true,
    })
  }

  // 指標5：母父（BMS）実測特注適性
  const bms = (meta?.broodmareSire ?? horse.broodmareSire ?? "").trim()
  const bmsLine = (meta?.broodmareSireLine ?? horse.broodmareSireLine ?? "").trim()
  const going = ((race.surface === "ダート" ? race.goingDirt : race.goingTurf) ?? race.trackCondition ?? "").trim()
  const isWet = going === "稍重" || going === "重" || going === "不良"
  const isHeavy = going === "重" || going === "不良"
  const distDiff = prevDist !== null ? race.distance - prevDist : null
  let bmsHit: { label: string; points: number } | null = null
  if (bms) {
    if (isWet && TARGET5_BMS_WET_SPECIAL.has(bms)) {
      bmsHit = { label: `母父特注(${bms}×道悪)`, points: 5 }
    } else if (prevSurface === "芝" && race.surface === "ダート" && bms === "ブライアンズタイム") {
      bmsHit = { label: "母父特注(ブライアンズタイム×芝→ダ)", points: 5 }
    } else if (prevSurface === "ダート" && race.surface === "芝" && bms === "ディープインパクト") {
      bmsHit = { label: "母父特注(ディープインパクト×ダ→芝)", points: 4 }
    } else if (distDiff !== null && distDiff <= -200 && TARGET5_BMS_SHORTEN_SPECIAL.has(bms)) {
      bmsHit = { label: `母父特注(${bms}×距離短縮)`, points: 4 }
    } else if (distDiff !== null && distDiff >= 200 && TARGET5_BMS_EXTEND_SPECIAL.has(bms)) {
      bmsHit = { label: `母父特注(${bms}×距離延長)`, points: 4 }
    }
  }
  if (!bmsHit && isHeavy && bmsLine === "キングカメハメハ系") {
    bmsHit = { label: "母父系統特注(キングカメハメハ系×重不良)", points: 4 }
  }
  if (bmsHit) {
    items.push({
      key: "bms",
      label: bmsHit.label,
      points: bmsHit.points,
      isTreasure: true,
    })
  }

  const totalPoints = items.reduce((sum, it) => sum + it.points, 0)
  const hasTreasureHit = items.some((it) => it.isTreasure)
  return {
    items,
    totalPoints,
    hasTreasureHit,
    isTopJockeyUpgrade,
    isTopJockeyAxisBoost,
    isTopJockeyDoubleDigitExempt,
    isCloseMarginDoubleDigitExempt,
    hasBmsTreasure: Boolean(bmsHit),
  }
}

/**
 * 過去42万走実測統計に基づく「前走二桁着順（10着以下）×今走4番人気以下×お宝非該当」の減点補正および◎除外判定。
 * ・前走14着以下: -8点 / 前走10〜13着: -6点
 * ・今走1〜3番人気、人気未確定かつAI勝率5.0%以上、お宝9系統のいずれかに該当、前走着順欠損時は対象外。
 * ・免除追加（5年実測統計）：前走10着以下でも着差0.5秒以内（複勝回収89.5〜90.6%）、または非トップ→トップ騎手乗り替わり（単勝回収106.7%・複勝回収90.0%）は免除。
 */
export function resolvePrevDoubleDigitLongshotPenalty(
  horse: Pick<UpcomingHorse, "prevFinish" | "popularity"> &
    Partial<Pick<UpcomingHorse, "prevMarginSec" | "jockey" | "prevJockey" | "priorJockeys" | "careerHistory">>,
  treasures: (TreasureFilterBundle & { prevJockey?: string | null; corner4TreasureHit?: boolean }) | null | undefined,
  ai?: Pick<AiHorsePredictionRecord, "aiWinProb"> | null
): { excluded: boolean; points: number; label: string } {
  const pf = horse.prevFinish
  if (pf === null || !Number.isFinite(pf) || pf < 10) {
    return { excluded: false, points: 0, label: "" }
  }
  // 免除1：前走10着以下でも勝ち馬とのタイム差0.5秒以内
  const pm = horse.prevMarginSec
  if (typeof pm === "number" && Number.isFinite(pm) && pm > 0 && pm <= 0.5) {
    return { excluded: false, points: 0, label: "" }
  }
  // 免除2：前走10着以下でも非トップ騎手→トップ騎手への乗り替わり
  const resolvedPrevJockey =
    (treasures?.prevJockey && treasures.prevJockey.trim()) ||
    (horse.prevJockey && horse.prevJockey.trim()) ||
    (horse.priorJockeys && horse.priorJockeys[0] ? String(horse.priorJockeys[0]).trim() : "") ||
    (horse.careerHistory?.prev?.jockey ? String(horse.careerHistory.prev.jockey).trim() : "") ||
    null
  if (isTarget5TopJockeyUpgrade(horse.jockey, resolvedPrevJockey)) {
    return { excluded: false, points: 0, label: "" }
  }
  const hasPop = Number.isFinite(horse.popularity) && horse.popularity >= 1
  const isLongshot = hasPop
    ? horse.popularity >= 4
    : Boolean(ai && Number.isFinite(ai.aiWinProb) && ai.aiWinProb > 0 && ai.aiWinProb < 0.05)
  if (!isLongshot) {
    return { excluded: false, points: 0, label: "" }
  }
  if (hasAnyTreasureHit(treasures) || Boolean(treasures?.corner4TreasureHit)) {
    return { excluded: false, points: 0, label: "" }
  }
  const points = pf >= 14 ? -8 : -6
  return {
    excluded: true,
    points,
    label: `前走二桁着順（${pf}着）減点`,
  }
}

function appendPrevDoubleDigitNote(note: string, penalty: { excluded: boolean; points: number; label: string }): string {
  if (!penalty.excluded || !penalty.label) return note
  const snippet = `${penalty.label}（${penalty.points}）`
  if (note.includes(penalty.label)) return note
  return note ? `${note} / ${snippet}` : snippet
}

function courseBaselineSecondsForCard(race: Pick<UpcomingRace, "surface" | "distance">): number | null {
  if (race.surface !== "芝" && race.surface !== "ダート") return null
  if (!Number.isFinite(race.distance) || race.distance <= 0) return null
  const speed = baseSpeedForDistance(race.distance, race.surface)
  if (!Number.isFinite(speed) || speed <= 0) return null
  return race.distance / speed
}

function raceClassTierOf(raw: string | null | undefined): number {
  const text = String(raw ?? "").trim()
  if (!text) return -1
  if (text.includes("重賞") || text.includes("G1") || text.includes("G2") || text.includes("G3") || text.includes("Ｇ１") || text.includes("Ｇ２") || text.includes("Ｇ３")) return 6
  if (text.includes("OP") || text.includes("オープン") || text.includes("リステッド") || text.includes("(L)")) return 5
  if (text.includes("3勝") || text.includes("３勝") || text.includes("1600万")) return 4
  if (text.includes("2勝") || text.includes("２勝") || text.includes("1000万")) return 3
  if (text.includes("1勝") || text.includes("１勝") || text.includes("500万")) return 2
  if (text.includes("未勝利")) return 1
  if (text.includes("新馬")) return 0
  return -1
}

function currentRaceClassTier(race: Pick<UpcomingRace, "raceName" | "raceCondition" | "gradeCode">): number {
  if (race.gradeCode === "A" || race.gradeCode === "B" || race.gradeCode === "C") return 6
  const fromCond = raceClassTierOf(race.raceCondition)
  if (fromCond >= 0) return fromCond
  return raceClassTierOf(race.raceName)
}

function resolveBestCourseClassFromEntries(
  horse: Pick<UpcomingHorse, "name" | "bestCourseClass">,
  race: Pick<UpcomingRace, "venue" | "surface" | "distance" | "meetingDate">,
  entries: RaceEntry[]
): string | null {
  if (horse.bestCourseClass) return horse.bestCourseClass
  const hName = horse.name.trim()
  if (!hName) return null
  const recent8 = entries
    .filter((e) => e.horse.trim() === hName && e.date < race.meetingDate && e.finish > 0)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 8)
  let bestSec = Number.POSITIVE_INFINITY
  let bestClass: string | null = null
  for (const e of recent8) {
    if (e.venue !== race.venue || e.surface !== race.surface || e.distance !== race.distance) continue
    if (e.finishTimeSec === null || !isPlausibleClock(e.distance, e.finishTimeSec, e.surface)) continue
    if (e.finishTimeSec < bestSec) {
      bestSec = e.finishTimeSec
      bestClass = String(e.raceClass ?? "").trim() || null
    }
  }
  return bestClass
}

export type CourseBaselineBonusResult = {
  beatsBaseline: boolean
  baselineSec: number | null
  heldSec: number | null
  basePoints: number
  lowerClassPoints: number
  upperRecordPoints: number
  totalPoints: number
  baseLabel: string
  upperLabel: string
  lowerLabel: string
}

/**
 * 直近5年実測統計（232,389走）に基づく「基準タイム超え」段階加点・格上記録加点・下級条件安定ボーナス。
 * ・基準タイム超え：bestCourseTimeSec <= courseBaselineSeconds - 0.1（0.1秒以上速い）
 * ・A. 基本加点：低回収軸0個=+5点 / 1個=+2点 / 2個以上(地雷帯)=0点
 * ・B. 格上クラス記録ボーナス（地雷帯除く）：+3点
 * ・C. 下級条件（未勝利・1勝クラス）安定ボーナス（地雷帯除く）：+2点
 */
export function resolveCourseBaselineBonus(
  horse: Pick<UpcomingHorse, "bestCourseTimeSec" | "bestCourseClass">,
  race: Pick<UpcomingRace, "surface" | "distance" | "raceName" | "raceCondition" | "gradeCode">,
  coldCount: number,
  recordedClass?: string | null
): CourseBaselineBonusResult {
  const baselineSec = courseBaselineSecondsForCard(race)
  const heldSec =
    horse.bestCourseTimeSec !== null && Number.isFinite(horse.bestCourseTimeSec) && horse.bestCourseTimeSec > 0
      ? horse.bestCourseTimeSec
      : null
  const beatsBaseline = Boolean(baselineSec !== null && heldSec !== null && heldSec <= baselineSec - 0.1)
  if (!beatsBaseline || baselineSec === null || heldSec === null) {
    return {
      beatsBaseline: false,
      baselineSec,
      heldSec,
      basePoints: 0,
      lowerClassPoints: 0,
      upperRecordPoints: 0,
      totalPoints: 0,
      baseLabel: "",
      upperLabel: "",
      lowerLabel: "",
    }
  }
  if (coldCount >= 2) {
    return {
      beatsBaseline: true,
      baselineSec,
      heldSec,
      basePoints: 0,
      lowerClassPoints: 0,
      upperRecordPoints: 0,
      totalPoints: 0,
      baseLabel: "",
      upperLabel: "",
      lowerLabel: "",
    }
  }
  const basePoints = coldCount === 0 ? 5 : 2
  const curTier = currentRaceClassTier(race)
  const recTier = raceClassTierOf(recordedClass ?? horse.bestCourseClass)
  const lowerClassPoints = curTier === 1 || curTier === 2 ? 2 : 0
  const upperRecordPoints = recTier >= 0 && curTier >= 0 && recTier > curTier ? 3 : 0
  const totalPoints = basePoints + lowerClassPoints + upperRecordPoints
  const baseLabel = `基準タイム超え（${formatFinishTime(heldSec)} / 基準${formatFinishTime(baselineSec)}）`
  const lowerLabel = lowerClassPoints > 0 ? "基準タイム超え（下級条件安定）" : ""
  const upperLabel = upperRecordPoints > 0 ? "格上クラス基準タイム記録" : ""
  return {
    beatsBaseline: true,
    baselineSec,
    heldSec,
    basePoints,
    lowerClassPoints,
    upperRecordPoints,
    totalPoints,
    baseLabel,
    upperLabel,
    lowerLabel,
  }
}

function appendCourseBaselineNotes(
  note: string,
  cb: CourseBaselineBonusResult,
  wtExempted: boolean
): string {
  const additions: string[] = []
  if (cb.basePoints > 0 && cb.baseLabel) {
    const mainPts = cb.basePoints + cb.lowerClassPoints
    const snippet = `${cb.baseLabel}+${mainPts}点`
    if (!note.includes(cb.baseLabel)) additions.push(snippet)
  }
  if (cb.upperRecordPoints > 0 && cb.upperLabel) {
    const snippet = `${cb.upperLabel} +${cb.upperRecordPoints}点`
    if (!note.includes(cb.upperLabel)) additions.push(snippet)
  }
  if (wtExempted) {
    const snippet = "基準タイム超えにより馬体重増減減点免除"
    if (!note.includes(snippet)) additions.push(snippet)
  }
  if (additions.length === 0) return note
  return note ? `${note} / ${additions.join(" / ")}` : additions.join(" / ")
}

function buildTransparentScore(args: {
  race: UpcomingRace
  legacy: HorseEvaluation
  horse: UpcomingHorse
  ai: AiHorsePredictionRecord | null
  aiRank: number | null
  isTopEv: boolean
  statBadges: readonly StatBadgeLike[]
  modal15?: Modal15Summary
  pedigreeTurf?: PedigreeTurfSummary
  cushionPedigree?: CushionPedigreeSummary
  firstTimeTreasure?: FirstTimeTreasureSummary
  speedIndexTreasure?: SpeedIndexTreasureSummary
  heavyTurfPci?: HeavyTurfPciSummary
  paceTreasure?: PaceTreasureSummary
  reboundFrontRunner?: ReboundFrontRunnerSummary
  gradedPaceTreasure?: GradedPaceTreasureSummary
  dirtOuterDebut?: DirtOuterDebutSummary
  bestCourseClass?: string | null
  prevFirst3f?: number | null
  prevRunningStyle?: string | null
  prevJockey?: string | null
  broodmareSire?: string | null
  broodmareSireLine?: string | null
  trainingInfo?: TrainingMeta | null
  pciContext?: {
    horsePci: number | null
    horseRpci: number | null
    horsePci3: number | null
    courseRpci: number | null
    coursePci3: number | null
    isSlowPaceExpected: boolean
  } | null
  v2027Meta?: V2027PitMeta | null
  isPrevSpeedTop3?: boolean
  isCourseTimeTop2?: boolean
}): {
  score: number
  jockeyGateDanger: boolean
  scoreBreakdown: ScoreBreakdown
  target5: Target5IndicatorsResult
  pciPace: PciPaceSummary
  v2027: V2027EvaluationSummary
} {
  const { race, legacy, horse, ai, aiRank, isTopEv, statBadges, modal15 } = args
  const profile = resolveCourseProfile(race)
  const hasAiProb = Boolean(ai && Number.isFinite(ai.aiWinProb) && ai.aiWinProb > 0)
  const aiPillarScore = hasAiProb && ai ? Math.round(aiProbToScore(ai.aiWinProb)) : Math.round(clamp(legacy.baseScore, 0, 100))
  const gateStyleScore = Math.round(clamp(legacy.course.score, 0, 100))
  const speedTrainScore = Math.round(clamp(legacy.speedTrain?.score ?? legacy.rotation.score, 0, 100))
  const jockeyScore = Math.round(clamp(legacy.jockey.score, 0, 100))
  const bloodScore = Math.round(clamp(legacy.blood.score, 0, 100))

  const w = profile.weights
  const pillars: ScorePillarItem[] = [
    {
      key: "ai",
      label: "AI実力点",
      score: aiPillarScore,
      weightPct: Math.round(w.ai * 100),
      contribution: Math.round(aiPillarScore * w.ai * 10) / 10,
    },
    {
      key: "gateStyle",
      label: "枠順・脚質点",
      score: gateStyleScore,
      weightPct: Math.round(w.gateStyle * 100),
      contribution: Math.round(gateStyleScore * w.gateStyle * 10) / 10,
    },
    {
      key: "speedTrain",
      label: "指数・調教点",
      score: speedTrainScore,
      weightPct: Math.round(w.speedTrain * 100),
      contribution: Math.round(speedTrainScore * w.speedTrain * 10) / 10,
    },
    {
      key: "jockey",
      label: "騎手点",
      score: jockeyScore,
      weightPct: Math.round(w.jockey * 100),
      contribution: Math.round(jockeyScore * w.jockey * 10) / 10,
    },
    {
      key: "blood",
      label: "血統点",
      score: bloodScore,
      weightPct: Math.round(w.blood * 100),
      contribution: Math.round(bloodScore * w.blood * 10) / 10,
    },
  ]

  const aiBasePoints = Math.round(aiPillarScore * w.ai)
  const basePoints = Math.round(
    aiPillarScore * w.ai +
      gateStyleScore * w.gateStyle +
      speedTrainScore * w.speedTrain +
      jockeyScore * w.jockey +
      bloodScore * w.blood
  )
  const aptitudeBasePoints = Math.max(0, basePoints - aiBasePoints)
  const baseLabel = `基礎点（${profile.segmentName} 5大柱加重平均）`

  const plusItems: ScoreBreakdownItem[] = []
  const minusItems: ScoreBreakdownItem[] = []

  const badgeLabels = new Set(statBadges.map((item) => item.label))
  const effectiveAiRank = aiRank ?? (ai?.aiWinRank ?? null)
  const isAiTop3 = !hasAiProb || (effectiveAiRank !== null && effectiveAiRank <= 3)
  const winOdds = Number.isFinite(horse.winOdds) && horse.winOdds > 0 ? horse.winOdds : 0
  const ev = hasAiProb && ai && winOdds > 0 ? ai.aiWinProb * winOdds * 100 : null

  const modal15AxesSet = new Set((modal15?.items ?? []).map((item) => item.axis))

  // --- モーダル15軸加減点（+3点 / -4点・上限なし） ---
  for (const item of modal15?.items ?? []) {
    if (item.kind === "hot") {
      plusItems.push({ label: item.label, points: item.points, kind: "plus" })
    } else {
      minusItems.push({ label: item.label, points: item.points, kind: "minus" })
    }
  }

  // --- 実測プラス加点（5年＆OOS存続確定バッジのみ・不要バッジ完全廃止） ---
  if (badgeLabels.has("コース好相性調教師") && isAiTop3 && !modal15AxesSet.has("調教師×コース")) {
    plusItems.push({ label: "コース好相性調教師×AI1〜3位", points: 4, kind: "plus" })
  }
  if (badgeLabels.has("基準点+3超") || badgeLabels.has("基準指数+3超")) {
    plusItems.push({ label: "基準指数+3超", points: 5, kind: "plus" })
  } else if (badgeLabels.has("基準点超え") || badgeLabels.has("基準指数超え")) {
    plusItems.push({ label: "基準指数超え", points: 3, kind: "plus" })
  }
  if (isRideStreakGe4(horse) && isTopEv && ev !== null && ev >= 100 && winOdds >= 6 && winOdds <= 50) {
    plusItems.push({ label: "4戦以上連続騎乗×EV1位(100%+)×6〜50倍", points: 5, kind: "plus" })
  }
  if (race.surface === "芝" && horse.gate >= 7 && horse.gate <= 8 && horse.runningStyle === "追込" && horse.popularity >= 9) {
    plusItems.push({ label: "芝×外枠(7-8枠)×追込×9番人気以下", points: 2, kind: "plus" })
  }
  const distDiff =
    typeof horse.prevDistance === "number" && Number.isFinite(horse.prevDistance) && horse.prevDistance > 0
      ? race.distance - horse.prevDistance
      : null
  if (distDiff !== null && distDiff >= 400 && horse.popularity >= 1 && horse.popularity <= 3) {
    plusItems.push({ label: "距離延長(+400m以上)×1〜3番人気", points: 3, kind: "plus" })
  }
  if (hasAiProb && ai && ai.aiWinProb >= 0.06 && winOdds > 0 && winOdds <= 25 && ev !== null && ev >= 100) {
    plusItems.push({
      label: `期待値妙味加点（勝率${(ai.aiWinProb * 100).toFixed(1)}%・EV${Math.round(ev)}%）`,
      points: 3,
      kind: "plus",
    })
  }

  // --- 実測地雷減点（騎手枠脚質危険は5年＆OOSで根拠否定のため完全廃止） ---
  const coldCount = modal15 ? modal15.coldCount : (legacy.lowRoiCount ?? 0)
  const jockeyGateDanger = false
  const rescueCtx = buildCautionRescueContext(
    {
      modal15,
      pedigreeTurf: args.pedigreeTurf,
      cushionPedigree: args.cushionPedigree,
      firstTimeTreasure: args.firstTimeTreasure,
    },
    {
      aiWinRank: effectiveAiRank,
      trainingBonus: args.trainingInfo?.bonus ?? null,
    }
  )
  const courseHotExempt = isCourseHotCautionExempt(rescueCtx)
  const hasDangerPop =
    !courseHotExempt &&
    coldCount >= MODAL15_DANGER_POP_COLD_HITS &&
    (winOdds === 0
      ? true
      : isDangerPopularHorse(horse.popularity, coldCount, false, winOdds, rescueCtx))
  if (hasDangerPop) {
    minusItems.push({
      label: `危険人気馬（注意${coldCount}軸）`,
      points: -LOW_ROI_DANGER_PENALTY,
      kind: "minus",
    })
  }
  if (jockeyGateDanger && !courseHotExempt) {
    const pts = hasDangerPop ? -JOCKEY_GATE_DANGER_EXTRA_PENALTY : -JOCKEY_GATE_DANGER_PENALTY
    minusItems.push({
      label: "騎手枠脚質危険（PIT単複50%以下）",
      points: pts,
      kind: "minus",
    })
  }
  if (distDiff !== null && distDiff >= 600) {
    minusItems.push({ label: `大幅距離延長（+${distDiff}m）`, points: -6, kind: "minus" })
  }
  if (race.surface === "ダート" && horse.prevSurface === "芝" && isAiTop3 && ev !== null && ev >= 100) {
    minusItems.push({ label: "ダート替わり（芝→ダ）×AI1〜3位×EV100%+", points: -6, kind: "minus" })
  }
  if (horse.isOverseasReturn) {
    minusItems.push({ label: "海外帰り初戦", points: -6, kind: "minus" })
  }
  if (Number.isFinite(horse.age) && horse.age >= 8) {
    minusItems.push({ label: `8歳以上（高齢馬・${horse.age}歳）`, points: -6, kind: "minus" })
  }
  const wtBig = horse.bodyWeightDiff !== null && horse.bodyWeightDiff <= -10
  const courseBaseline = resolveCourseBaselineBonus(horse, race, coldCount, args.bestCourseClass)
  if (courseBaseline.basePoints > 0 && courseBaseline.baseLabel) {
    plusItems.push({
      label: courseBaseline.baseLabel,
      points: courseBaseline.basePoints + courseBaseline.lowerClassPoints,
      kind: "plus",
    })
  }
  if (courseBaseline.upperRecordPoints > 0 && courseBaseline.upperLabel) {
    plusItems.push({
      label: courseBaseline.upperLabel,
      points: courseBaseline.upperRecordPoints,
      kind: "plus",
    })
  }
  const wtBigEffective = wtBig && !courseBaseline.beatsBaseline
  const impBig =
    horse.prevImpost !== null &&
    Number.isFinite(horse.impost) &&
    Math.round((horse.impost - horse.prevImpost) * 10) / 10 >= 3
  if (wtBigEffective || impBig) {
    const reason =
      wtBigEffective && impBig ? "馬体重－10kg以下・斤量+3kg以上" : wtBigEffective ? "馬体重－10kg以下" : "斤量+3kg以上"
    minusItems.push({ label: reason, points: -5, kind: "minus" })
  }
  if (hasAiProb && horse.popularity >= 1 && horse.popularity <= 2 && effectiveAiRank !== null && effectiveAiRank >= 7) {
    minusItems.push({ label: `過剰人気（${horse.popularity}人気×AI${effectiveAiRank}位）`, points: -6, kind: "minus" })
  }
  if (winOdds >= MAX_TOP3_ODDS) {
    minusItems.push({ label: "単勝100倍以上（◎〜▲除外）", points: -5, kind: "minus" })
  }
  const target5 = resolveTarget5IndicatorsBonus({
    horse,
    race,
    meta: {
      prevFirst3f: args.prevFirst3f,
      prevRunningStyle: args.prevRunningStyle,
      prevJockey: args.prevJockey,
      broodmareSire: args.broodmareSire,
      broodmareSireLine: args.broodmareSireLine,
    },
    ai,
  })
  for (const tItem of target5.items) {
    plusItems.push({ label: tItem.label, points: tItem.points, kind: "plus" })
  }

  const hasTreasureForPci =
    hasAnyTreasureHit({
      pedigreeTurf: args.pedigreeTurf,
      cushionPedigree: args.cushionPedigree,
      firstTimeTreasure: args.firstTimeTreasure,
      speedIndexTreasure: args.speedIndexTreasure,
      heavyTurfPci: args.heavyTurfPci,
      paceTreasure: args.paceTreasure,
      reboundFrontRunner: args.reboundFrontRunner,
      gradedPaceTreasure: args.gradedPaceTreasure,
      dirtOuterDebut: args.dirtOuterDebut,
    }) || target5.hasTreasureHit
  const activeForSlow = race.horses.filter((h) => !h.scratched)
  const fallbackSlowExpected =
    activeForSlow.length > 0 &&
    (activeForSlow.filter((h) => h.runningStyle === "逃げ").length === 0 ||
      activeForSlow.filter((h) => h.runningStyle === "逃げ" || h.runningStyle === "先行").length /
        activeForSlow.length <=
        0.25)
  const resolvedHorsePci =
    args.pciContext?.horsePci ??
    (typeof horse.prevPci === "number" && Number.isFinite(horse.prevPci) && horse.prevPci > 15 && horse.prevPci < 95
      ? horse.prevPci
      : typeof args.heavyTurfPci?.recentPciAvg3 === "number" && Number.isFinite(args.heavyTurfPci.recentPciAvg3)
        ? args.heavyTurfPci.recentPciAvg3
        : null)
  const pciPace = resolvePciPaceBonus({
    race,
    horse,
    horsePci: resolvedHorsePci,
    horseRpci: args.pciContext?.horseRpci ?? null,
    horsePci3: args.pciContext?.horsePci3 ?? null,
    courseRpci: args.pciContext?.courseRpci ?? null,
    coursePci3: args.pciContext?.coursePci3 ?? null,
    isSlowPaceExpected: args.pciContext?.isSlowPaceExpected ?? fallbackSlowExpected,
    ev,
    hasTreasureHit: hasTreasureForPci,
  })
  for (const pItem of pciPace.items) {
    if (pItem.kind === "plus") {
      plusItems.push({ label: pItem.label, points: pItem.points, kind: "plus" })
    } else {
      minusItems.push({ label: pItem.label, points: pItem.points, kind: "minus" })
    }
  }

  const corner4HitForPenalty = resolveCorner4Treasure({ race, horse, meta: args.v2027Meta }).hit
  const prevDoubleDigit = resolvePrevDoubleDigitLongshotPenalty(
    horse,
    { ...args, prevJockey: args.prevJockey, corner4TreasureHit: corner4HitForPenalty },
    ai
  )
  if (prevDoubleDigit.excluded) {
    minusItems.push({
      label: prevDoubleDigit.label,
      points: prevDoubleDigit.points,
      kind: "minus",
    })
  }
  const trainInfo = args.trainingInfo ?? null
  if (trainInfo && trainInfo.bonus > 0) {
    plusItems.push({ label: `調教評価（${trainInfo.grade}）`, points: trainInfo.bonus, kind: "plus" })
  } else if (trainInfo && trainInfo.bonus < 0) {
    minusItems.push({ label: `調教評価（${trainInfo.grade}）`, points: trainInfo.bonus, kind: "minus" })
  }

  const plusTotal = plusItems.reduce((sum, item) => sum + item.points, 0)
  const minusTotal = minusItems.reduce((sum, item) => sum + item.points, 0)
  const preV2027Score = clamp(Math.round(basePoints + plusTotal + minusTotal), 0, 100)

  let strengthCount = 0
  if (args.isPrevSpeedTop3 || plusItems.some((i) => i.label.includes("基準指数+3超"))) strengthCount += 1
  if (preV2027Score >= 68) strengthCount += 1
  if (ai && Number.isFinite(ai.aiWinProb) && ai.aiWinProb >= 0.1) strengthCount += 1
  if (
    args.isCourseTimeTop2 ||
    courseBaseline.beatsBaseline ||
    plusItems.some((i) => i.label.includes("基準タイム超え")) ||
    legacy.tags.some((t) => t.includes("持ちタイム最速") || t.includes("持ちタイム上位"))
  ) {
    strengthCount += 1
  }
  const hotCountForV2027 = modal15 ? modal15.hotCount : (legacy.highRoiCount ?? 0)
  const v2027 = resolveV2027ScoreAdjustment({
    race,
    horse,
    baseScore: preV2027Score,
    ai,
    beatsBaseline: courseBaseline.beatsBaseline,
    isTopJockeyAxisBoost: Boolean(target5.isTopJockeyAxisBoost),
    hotCount: hotCountForV2027,
    coldCount,
    strengthCount,
    prevRunningStyle: args.prevRunningStyle,
    horsePci: resolvedHorsePci,
    meta: args.v2027Meta,
  })
  for (const item of v2027.items) {
    if (item.kind === "plus") {
      plusItems.push({ label: item.label, points: item.points, kind: "plus" })
    } else {
      minusItems.push({ label: item.label, points: item.points, kind: "minus" })
    }
  }
  const score = v2027.finalScore

  return {
    score,
    jockeyGateDanger,
    target5,
    pciPace,
    v2027,
    scoreBreakdown: {
      courseProfileId: profile.id,
      courseProfileLabel: profile.label,
      pillars,
      baseLabel,
      basePoints,
      aiBasePoints: hasAiProb ? aiBasePoints : undefined,
      aptitudeBasePoints,
      modal15Points: modal15?.pureScore ?? 0,
      modal15,
      plusItems,
      minusItems,
      total: score,
    },
  }
}

/**
 * 既存の評価結果（fast表示やキャッシュ済み評価）に、実測統計バッジ（statBoard）を反映し、
 * コース特性別12セグメント5大柱スコア・内訳・危険フラグを100%最新仕様へ再計算する軽量ヘルパー（DBクエリ0件）。
 */
export function applyStatBadgesToEvaluated(
  race: UpcomingRace,
  evaluated: Array<{ horseNumber: number; horseName?: string; evaluation: HorseEvaluation }>,
  aiPrediction: RaceAiPredictionBundle | null | undefined,
  statBadgesByKey: Record<string, readonly StatBadgeLike[]>
): Array<{ horseNumber: number; horseName?: string; evaluation: HorseEvaluation }> {
  const { aiFor, aiRankByKey, topEvKeys } = resolveRaceAiContext(race, aiPrediction)
  const hasPopularity = hasPopularityData(race.horses)
  const horseByNumber = new Map<number, UpcomingHorse>()
  const horseByName = new Map<string, UpcomingHorse>()
  for (const horse of race.horses) {
    if (horse.number > 0) horseByNumber.set(horse.number, horse)
    horseByName.set(horse.name.trim(), horse)
  }
  const activeHorsesForRank = race.horses.filter((h) => !h.scratched)
  const prevSpeedTop3Keys = new Set(
    [...activeHorsesForRank]
      .filter((h) => typeof h.prevSpeedIndex === "number" && Number.isFinite(h.prevSpeedIndex))
      .sort((a, b) => (b.prevSpeedIndex as number) - (a.prevSpeedIndex as number))
      .slice(0, 3)
      .map((h) => horseIdentityKey(h))
  )
  const courseTimeTop2Keys = new Set(
    [...activeHorsesForRank]
      .filter((h) => typeof h.bestCourseTimeSec === "number" && Number.isFinite(h.bestCourseTimeSec) && h.bestCourseTimeSec > 0)
      .sort((a, b) => (a.bestCourseTimeSec as number) - (b.bestCourseTimeSec as number))
      .slice(0, 2)
      .map((h) => horseIdentityKey(h))
  )

  return evaluated.map((entry) => {
    const horse =
      (entry.horseNumber > 0 ? horseByNumber.get(entry.horseNumber) : undefined) ??
      (entry.horseName ? horseByName.get(entry.horseName.trim()) : undefined)
    if (!horse || horse.scratched) return entry

    const ai = aiFor(horse)
    const validAi = ai && Number.isFinite(ai.aiWinProb) && ai.aiWinProb > 0 ? ai : null
    const key = horseIdentityKey(horse)
    const statBadges = statBadgesByKey[key] ?? statBadgesByKey[String(horse.number)] ?? []
    const trainingInfo = resolveTrainingMeta(aiPrediction, horse)

    const next = buildTransparentScore({
      race,
      legacy: entry.evaluation,
      horse,
      ai: validAi,
      aiRank: aiRankByKey.get(key) ?? null,
      isTopEv: topEvKeys.has(key),
      statBadges,
      modal15: entry.evaluation.modal15,
      pedigreeTurf: entry.evaluation.pedigreeTurf,
      cushionPedigree: entry.evaluation.cushionPedigree,
      firstTimeTreasure: entry.evaluation.firstTimeTreasure,
      speedIndexTreasure: entry.evaluation.speedIndexTreasure,
      heavyTurfPci: entry.evaluation.heavyTurfPci,
      paceTreasure: entry.evaluation.paceTreasure,
      reboundFrontRunner: entry.evaluation.reboundFrontRunner,
      gradedPaceTreasure: entry.evaluation.gradedPaceTreasure,
      dirtOuterDebut: entry.evaluation.dirtOuterDebut,
      bestCourseClass: entry.evaluation.bestCourseClass ?? horse.bestCourseClass ?? null,
      prevFirst3f: entry.evaluation.prevFirst3f ?? horse.prevFirst3f ?? null,
      prevRunningStyle: entry.evaluation.prevRunningStyle ?? null,
      prevJockey: entry.evaluation.prevJockey ?? horse.prevJockey ?? null,
      broodmareSire: entry.evaluation.broodmareSire ?? horse.broodmareSire ?? null,
      broodmareSireLine: entry.evaluation.broodmareSireLine ?? horse.broodmareSireLine ?? null,
      trainingInfo,
      pciContext: entry.evaluation.pciPace
        ? {
            horsePci: entry.evaluation.pciPace.horsePci,
            horseRpci: entry.evaluation.pciPace.horseRpci,
            horsePci3: entry.evaluation.pciPace.horsePci3,
            courseRpci: entry.evaluation.pciPace.courseRpci,
            coursePci3: entry.evaluation.pciPace.coursePci3,
            isSlowPaceExpected: entry.evaluation.pciPace.isSlowPaceExpected,
          }
        : null,
      v2027Meta: entry.evaluation.v2027Meta ?? {
        prevSurface: horse.prevSurface ?? null,
        prevRpci: horse.prevRpci ?? null,
        prevCorner4: horse.prevCorner4 ?? null,
        prevFieldSize: horse.prevFieldSize ?? null,
        prevLast3fRank: entry.evaluation.prevLast3fRank ?? horse.prevLast3fRank ?? null,
        daysSincePrev: horse.daysSincePrev ?? null,
        isFirst3yoVsOlder: Boolean(entry.evaluation.v2027?.hasFirst3yoVsOlder),
        isMixedRace: inferIsMixedRace(race, race.kigoCode),
        kigoCode: race.kigoCode ?? null,
        meetingDay: race.meetingDay ?? null,
      },
      isPrevSpeedTop3: prevSpeedTop3Keys.has(key),
      isCourseTimeTop2: courseTimeTop2Keys.has(key),
    })
    const prevDoubleDigit = resolvePrevDoubleDigitLongshotPenalty(
      horse,
      {
        ...entry.evaluation,
        prevJockey: entry.evaluation.prevJockey ?? horse.prevJockey ?? null,
        corner4TreasureHit: Boolean(next.v2027?.hasCorner4Treasure),
      },
      validAi
    )
    const m15ForCb = entry.evaluation.modal15
    const cbCold = m15ForCb ? m15ForCb.coldCount : (entry.evaluation.lowRoiCount ?? 0)
    const courseBaseline = resolveCourseBaselineBonus(
      horse,
      race,
      cbCold,
      entry.evaluation.bestCourseClass ?? horse.bestCourseClass ?? null
    )
    const wtExempted =
      horse.bodyWeightDiff !== null && horse.bodyWeightDiff <= -10 && courseBaseline.beatsBaseline
    const placeLean = (entry.evaluation.course.score + entry.evaluation.rotation.score) / 2
    const m15 = entry.evaluation.modal15
    const unifiedColdCount = m15 ? m15.coldCount : (entry.evaluation.lowRoiCount ?? 0)
    const rescueCtx = buildCautionRescueContext(
      {
        modal15: m15,
        pedigreeTurf: entry.evaluation.pedigreeTurf,
        cushionPedigree: entry.evaluation.cushionPedigree,
        firstTimeTreasure: entry.evaluation.firstTimeTreasure,
      },
      {
        aiWinRank: aiRankByKey.get(key) ?? validAi?.aiWinRank ?? null,
        trainingBonus: trainingInfo?.bonus ?? null,
      }
    )
    const unifiedLowRoi =
      isDangerPopularHorse(horse.popularity, unifiedColdCount, next.jockeyGateDanger, horse.winOdds, rescueCtx) ||
      isModalMinefield(unifiedColdCount, rescueCtx)
    const nextRotationNote = appendCourseBaselineNotes(
      appendPrevDoubleDigitNote(
        appendTrainingNote(entry.evaluation.rotation.note, trainingInfo),
        prevDoubleDigit
      ),
      courseBaseline,
      wtExempted
    )
    const nextRotation =
      nextRotationNote !== entry.evaluation.rotation.note
        ? { ...entry.evaluation.rotation, note: nextRotationNote }
        : entry.evaluation.rotation
    const nextTags = mergeTrainingTag(entry.evaluation.tags, trainingInfo)
    return {
      ...entry,
      evaluation: {
        ...entry.evaluation,
        score: next.score,
        rank: rankOf(next.score),
        badge: badgeOf(next.score, horse, placeLean, hasPopularity),
        tags: nextTags,
        rotation: nextRotation,
        lowRoi: unifiedLowRoi,
        lowRoiCount: unifiedColdCount,
        lowRoiReasons: m15
          ? m15.items.filter((i) => i.kind === "cold").map((i) => i.label)
          : entry.evaluation.lowRoiReasons,
        highRoiCount: m15 ? m15.hotCount : entry.evaluation.highRoiCount,
        jockeyGateDanger: next.jockeyGateDanger,
        scoreBreakdown: next.scoreBreakdown,
        target5: next.target5,
        pciPace: next.pciPace,
        v2027: next.v2027,
        v2027Meta: entry.evaluation.v2027Meta,
        modal15: m15,
        pedigreeTurf: entry.evaluation.pedigreeTurf,
        cushionPedigree: entry.evaluation.cushionPedigree,
        firstTimeTreasure: entry.evaluation.firstTimeTreasure,
        speedIndexTreasure: entry.evaluation.speedIndexTreasure,
        heavyTurfPci: entry.evaluation.heavyTurfPci,
        paceTreasure: entry.evaluation.paceTreasure,
        reboundFrontRunner: entry.evaluation.reboundFrontRunner,
        gradedPaceTreasure: entry.evaluation.gradedPaceTreasure,
        dirtOuterDebut: entry.evaluation.dirtOuterDebut,
        prevSpeedIndex: entry.evaluation.prevSpeedIndex,
      },
    }
  })
}

export function evaluateRace(
  race: UpcomingRace,
  entries: RaceEntry[],
  aiPrediction?: RaceAiPredictionBundle | null,
  statBadgesByKey?: Record<string, readonly StatBadgeLike[]>
) {
  const { aiFor, aiRankByKey, topEvKeys } = resolveRaceAiContext(race, aiPrediction)

  const hasAi = race.horses.some((horse) => {
    if (horse.scratched) return false
    const ai = aiFor(horse)
    return Boolean(ai && Number.isFinite(ai.aiWinProb) && ai.aiWinProb > 0)
  })
  const hasPopularity = hasPopularityData(race.horses)

  const precomputedPitCsi: Record<string, number | null | undefined> = {}
  const meta = aiPrediction?.racePrediction?.metadata
  if (meta && typeof meta === "object") {
    const byNum = (meta as Record<string, unknown>).pitSpeedIndexByHorse
    const byName = (meta as Record<string, unknown>).pitSpeedIndexByHorseName
    for (const horse of race.horses) {
      const key = horseIdentityKey(horse)
      let raw: unknown = undefined
      if (horse.number > 0 && byNum && typeof byNum === "object") {
        raw = (byNum as Record<string, unknown>)[String(horse.number)]
      }
      if (raw === undefined && byName && typeof byName === "object") {
        raw = (byName as Record<string, unknown>)[horse.name.trim()]
      }
      if (typeof raw === "number" && Number.isFinite(raw)) {
        precomputedPitCsi[key] = raw
      } else if (raw && typeof raw === "object" && typeof (raw as { avg3?: unknown }).avg3 === "number") {
        precomputedPitCsi[key] = (raw as { avg3: number }).avg3
      }
    }
  }

  const modal15ByKey = new Map<string, SpeedIndexModal15Input>()
  const gradedPaceModal15ByKey = new Map<string, GradedPaceModal15Input>()
  const modal15PerHorse = race.horses.map((horse) => {
    if (horse.scratched) return null
    const m15 = evaluateModal15Axes(entries, horse, race)
    const key = horseIdentityKey(horse)
    modal15ByKey.set(key, m15)
    gradedPaceModal15ByKey.set(key, {
      pureScore: m15.pureScore,
      coldCount: m15.coldCount,
      courseHotCount: extractCourseHotCount({ modal15: m15 }),
    })
    return m15
  })
  const speedIndexByKey = evaluateRaceSpeedIndexFilter(entries, race, modal15ByKey, precomputedPitCsi)
  const paceTreasureByKey = evaluateRacePaceTreasureFilter(entries, race, modal15ByKey)
  const gradedPaceByKey = evaluateRaceGradedPaceTreasureFilter(entries, race, gradedPaceModal15ByKey)
  const racePciByKey = buildRacePciMetricsByKey(entries)
  const racePciCtx = computeRacePciContext(race, entries, racePciByKey)

  const resolvedPrevSpeedByKey = new Map<string, number | null>()
  const effectivePeers = race.horses.map((horse) => {
    const key = horseIdentityKey(horse)
    const resolved = horse.scratched ? null : resolveHorsePrevSpeedIndex(horse, entries, race.meetingDate)
    resolvedPrevSpeedByKey.set(key, resolved)
    if (horse.prevSpeedIndex !== null || resolved === null) return horse
    return { ...horse, prevSpeedIndex: resolved }
  })
  const effectiveRace = { ...race, horses: effectivePeers }
  const activePeersForRank = effectivePeers.filter((h) => !h.scratched)
  const evalPrevSpeedTop3Keys = new Set(
    [...activePeersForRank]
      .filter((h) => typeof h.prevSpeedIndex === "number" && Number.isFinite(h.prevSpeedIndex))
      .sort((a, b) => (b.prevSpeedIndex as number) - (a.prevSpeedIndex as number))
      .slice(0, 3)
      .map((h) => horseIdentityKey(h))
  )
  const evalCourseTimeTop2Keys = new Set(
    [...activePeersForRank]
      .filter((h) => typeof h.bestCourseTimeSec === "number" && Number.isFinite(h.bestCourseTimeSec) && h.bestCourseTimeSec > 0)
      .sort((a, b) => (a.bestCourseTimeSec as number) - (b.bestCourseTimeSec as number))
      .slice(0, 2)
      .map((h) => horseIdentityKey(h))
  )
  const isMixedRaceEval = inferIsMixedRace(effectiveRace, effectiveRace.kigoCode)
  const curClassLevelEval = inferRaceClassLevel(effectiveRace.raceCondition ?? effectiveRace.raceName)

  const rows = effectivePeers.map((horse, horseIdx) => {
    const legacy = evaluateHorse(horse, effectiveRace, entries)
    if (horse.scratched) {
      return { horse, evaluation: legacy }
    }
    const ai = hasAi ? aiFor(horse) : null
    const validAi = ai && Number.isFinite(ai.aiWinProb) && ai.aiWinProb > 0 ? ai : null
    const key = horseIdentityKey(horse)
    const statBadges = statBadgesByKey?.[key] ?? statBadgesByKey?.[String(horse.number)] ?? []
    const rideAdj = jockeyRideAdjustment(horse, entries)
    const modal15 = modal15PerHorse[horseIdx] ?? evaluateModal15Axes(entries, horse, race)
    const pedigreeTurf = evaluatePedigreeTurf6Axes(entries, horse, race, { modal15PureScore: modal15.pureScore })
    const cushionPedigree = evaluateCushionPedigreeFilter(entries, horse, race, {
      pedigreeTurfSpecial: pedigreeTurf.isSpecial,
    })
    const firstTimeTreasure = evaluateFirstTimeTreasure(entries, horse, race, modal15)
    const speedIndexTreasure = speedIndexByKey.get(key)
    const heavyTurfPci = evaluateHeavyTurfPciFilter(entries, horse, race, modal15)
    const paceTreasure = paceTreasureByKey.get(key)
    const reboundFrontRunner = evaluateReboundFrontRunnerFilter(entries, horse, race)
    const gradedPaceTreasure = gradedPaceByKey.get(key)
    const dirtOuterDebut = evaluateDirtOuterDebutFilter(entries, horse, race)

    const trainingInfo = resolveTrainingMeta(aiPrediction, horse)
    const bestCourseClass = resolveBestCourseClassFromEntries(horse, race, entries)
    const pitMeta = previousRacePitMeta(entries, horse, race.meetingDate, racePciByKey)
    const goodPciRec = racePciCtx.goodPciAgg.get(horse.name.trim())
    const horsePciForBonus =
      typeof horse.prevPci === "number" && Number.isFinite(horse.prevPci) && horse.prevPci > 15 && horse.prevPci < 95
        ? horse.prevPci
        : goodPciRec && goodPciRec.count > 0
          ? goodPciRec.sum / goodPciRec.count
          : typeof heavyTurfPci?.recentPciAvg3 === "number" && Number.isFinite(heavyTurfPci.recentPciAvg3)
            ? heavyTurfPci.recentPciAvg3
            : null
    const prevClassLevel = inferRaceClassLevel(pitMeta.prevRaceClass)
    const isClassUpgrade =
      curClassLevelEval !== null && prevClassLevel !== null && curClassLevelEval > prevClassLevel
    const v2027Meta: V2027PitMeta = {
      prevSurface: pitMeta.prevSurface,
      prevRpci: pitMeta.prevRpci,
      prevCorner4: horse.prevCorner4 ?? null,
      prevFieldSize: pitMeta.prevFieldSize,
      prevLast3fRank: pitMeta.prevLast3fRank ?? horse.prevLast3fRank ?? null,
      daysSincePrev: pitMeta.daysSincePrev,
      isClassUpgrade,
      isFirst3yoVsOlder: pitMeta.isFirst3yoVsOlder,
      isMixedRace: isMixedRaceEval,
      kigoCode: effectiveRace.kigoCode ?? null,
      meetingDay: effectiveRace.meetingDay ?? null,
    }
    const { score, jockeyGateDanger, scoreBreakdown, target5, pciPace, v2027 } = buildTransparentScore({
      race,
      legacy,
      horse,
      ai: validAi,
      aiRank: aiRankByKey.get(key) ?? null,
      isTopEv: topEvKeys.has(key),
      statBadges,
      modal15,
      pedigreeTurf,
      cushionPedigree,
      firstTimeTreasure,
      speedIndexTreasure,
      heavyTurfPci,
      paceTreasure,
      reboundFrontRunner,
      gradedPaceTreasure,
      dirtOuterDebut,
      bestCourseClass,
      prevFirst3f: pitMeta.prevFirst3f,
      prevRunningStyle: pitMeta.prevRunningStyle,
      prevJockey: pitMeta.prevJockey,
      broodmareSire: pitMeta.broodmareSire,
      broodmareSireLine: pitMeta.broodmareSireLine,
      trainingInfo,
      pciContext: {
        horsePci: horsePciForBonus,
        horseRpci: pitMeta.prevRpci,
        horsePci3: pitMeta.prevPci3,
        courseRpci: racePciCtx.courseRpci,
        coursePci3: racePciCtx.coursePci3,
        isSlowPaceExpected: racePciCtx.isSlowPaceExpected,
      },
      v2027Meta,
      isPrevSpeedTop3: evalPrevSpeedTop3Keys.has(key),
      isCourseTimeTop2: evalCourseTimeTop2Keys.has(key),
    })
    const prevDoubleDigit = resolvePrevDoubleDigitLongshotPenalty(
      horse,
      {
        pedigreeTurf,
        cushionPedigree,
        firstTimeTreasure,
        speedIndexTreasure,
        heavyTurfPci,
        paceTreasure,
        reboundFrontRunner,
        gradedPaceTreasure,
        dirtOuterDebut,
        prevJockey: pitMeta.prevJockey,
        corner4TreasureHit: Boolean(v2027?.hasCorner4Treasure),
      },
      validAi
    )
    const courseBaseline = resolveCourseBaselineBonus(horse, race, modal15.coldCount, bestCourseClass)
    const wtExempted =
      horse.bodyWeightDiff !== null && horse.bodyWeightDiff <= -10 && courseBaseline.beatsBaseline
    const rank = rankOf(score)
    const placeLean = (legacy.course.score + legacy.rotation.score) / 2
    const badge = badgeOf(score, horse, placeLean, hasPopularity)
    const rideNote = rideAdjustmentNote(rideAdj)
    const nextJockey = rideNote ? { ...legacy.jockey, note: `${legacy.jockey.note}${rideNote}` } : legacy.jockey
    const nextRotationNote = appendCourseBaselineNotes(
      appendPrevDoubleDigitNote(
        appendTrainingNote(legacy.rotation.note, trainingInfo),
        prevDoubleDigit
      ),
      courseBaseline,
      wtExempted
    )
    const nextRotation = nextRotationNote !== legacy.rotation.note ? { ...legacy.rotation, note: nextRotationNote } : legacy.rotation
    const nextTags = mergeTrainingTag(legacy.tags, trainingInfo)

    const unifiedColdReasons = modal15.items.filter((i) => i.kind === "cold").map((i) => i.label)
    const rescueCtx = buildCautionRescueContext(
      { modal15, pedigreeTurf, cushionPedigree, firstTimeTreasure },
      {
        aiWinRank: aiRankByKey.get(key) ?? validAi?.aiWinRank ?? null,
        trainingBonus: trainingInfo?.bonus ?? null,
      }
    )
    const unifiedLowRoi =
      isDangerPopularHorse(horse.popularity, modal15.coldCount, jockeyGateDanger, horse.winOdds, rescueCtx) ||
      isModalMinefield(modal15.coldCount, rescueCtx)

    return {
      horse,
      evaluation: {
        ...legacy,
        score,
        rank,
        badge,
        tags: nextTags,
        rotation: nextRotation,
        lowRoi: unifiedLowRoi,
        lowRoiCount: modal15.coldCount,
        lowRoiReasons: unifiedColdReasons,
        highRoiCount: modal15.hotCount,
        jockeyGateDanger,
        scoreBreakdown,
        target5,
        pciPace,
        v2027,
        v2027Meta,
        modal15,
        pedigreeTurf,
        cushionPedigree,
        firstTimeTreasure,
        speedIndexTreasure,
        heavyTurfPci,
        paceTreasure,
        reboundFrontRunner,
        gradedPaceTreasure,
        dirtOuterDebut,
        prevSpeedIndex: resolvedPrevSpeedByKey.get(key) ?? null,
        ...pitMeta,
        bestCourseClass,
        jockey: nextJockey,
      },
    }
  })

  const rankedActive = rows
    .filter((row) => !row.horse.scratched)
    .sort((a, b) => {
      const scoreDiff = b.evaluation.score - a.evaluation.score
      if (scoreDiff !== 0) return scoreDiff
      const probA = aiFor(a.horse)?.aiWinProb ?? 0
      const probB = aiFor(b.horse)?.aiWinProb ?? 0
      if (probB !== probA) return probB - probA
      const baseDiff = b.evaluation.baseScore - a.evaluation.baseScore
      if (baseDiff !== 0) return baseDiff
      return a.horse.number - b.horse.number || a.horse.name.localeCompare(b.horse.name, "ja")
    })

  const evalRankByKey = new Map<string, number>()
  rankedActive.forEach((row, idx) => {
    evalRankByKey.set(horseIdentityKey(row.horse), idx + 1)
  })

  const top5Base = new Set(
    rows
      .filter((row) => !row.horse.scratched)
      .sort(
        (a, b) =>
          b.evaluation.baseScore - a.evaluation.baseScore ||
          b.evaluation.score - a.evaluation.score ||
          a.horse.number - b.horse.number ||
          a.horse.name.localeCompare(b.horse.name, "ja")
      )
      .slice(0, 5)
  )

  // 柱1＆柱2：8舞台ゼロベース予測(P_win / P_place)およびゼロベース新波乱度判定を一括算出
  const pitPrevRunningStyleByNumber = new Map<number, RunningStyle | null>()
  for (const row of rows) {
    if (row.horse.scratched || row.horse.number <= 0) continue
    const raw = (row.evaluation.reboundFrontRunner?.prev1Style ?? "").trim()
    const style: RunningStyle | null =
      raw === "逃げ" || raw === "先行" || raw === "差し" || raw === "追込" ? raw : null
    pitPrevRunningStyleByNumber.set(row.horse.number, style)
  }
  const zeroBaseProbs = computeZeroBaseHorseProbabilities(
    race,
    rows.map((row) => ({
      horse: row.horse,
      ai: aiFor(row.horse) ?? null,
      courseScore: row.evaluation.course.score,
      jockeyScore: row.evaluation.jockey.score,
      speedTrainScore: row.evaluation.speedTrain?.score ?? row.evaluation.rotation.score,
      modalHotCount: row.evaluation.modal15?.hotCount ?? 0,
      modalColdCount: row.evaluation.modal15?.coldCount ?? 0,
    })),
    { pitPrevRunningStyleByNumber }
  )
  const zeroBaseChaos = computeZeroBaseChaosTier(race, zeroBaseProbs, aiPrediction)

  return rows.map((row) => {
    if (row.horse.scratched) return row
    const zb = zeroBaseProbs.get(row.horse.number)
    const evalRank = evalRankByKey.get(horseIdentityKey(row.horse)) ?? 99
    const ai = aiFor(row.horse)
    const aiWinRank = ai?.aiWinRank ?? null
    const winOdds = row.horse.winOdds
    const isLongshot = winOdds >= MAX_HONMEI_ODDS
    const excludedByDanger = isValueExcludedHorse(row.horse, race, race.horses, aiPrediction)
    const isValueSpecial =
      !excludedByDanger &&
      winOdds >= VALUE_SPECIAL_MIN_ODDS &&
      winOdds < MAX_HONMEI_ODDS &&
      (evalRank <= 2 || (aiWinRank !== null && aiWinRank <= 2))

    let nextBadge: ValueBadge = row.evaluation.badge
    let nextTags = row.evaluation.tags

    if (isValueSpecial) {
      nextBadge = "妙味特注"
      const filtered = nextTags.filter((tag) => tag !== "突出材料なし" && tag !== "妙味特注")
      nextTags = ["妙味特注", ...filtered].slice(0, 4)
    } else if (isLongshot && nextBadge === "軸候補") {
      nextBadge = "様子見"
    } else if (!hasAi && !top5Base.has(row) && nextBadge === "軸候補") {
      const cappedWinOdds = Math.min(MAX_ODDS_FOR_VALUE, Math.max(0, winOdds))
      nextBadge = cappedWinOdds >= 8 ? "単勝妙味あり" : "様子見"
    } else if (hasAi && !isLongshot && evalRank <= 2 && row.evaluation.score >= 72 && nextBadge !== "軸候補") {
      nextBadge = "軸候補"
    }

    return {
      ...row,
      evaluation: {
        ...row.evaluation,
        badge: nextBadge,
        tags: nextTags,
        zeroBase: zb,
        zeroBaseChaos,
      },
    }
  })
}

// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
/**
 * 2027 8舞台ゼロベース予測モデル・ゼロベース新波乱度・役割別動的印選出・確実性ガード買い目（全該当券種提示）
 * 単一ソースモジュール（ルートA全経路: route.ts / expectancy.ts / freeze-marks.ts 共通参照）。
 * 発走前確定特徴量のみ使用（確定place_odds等の未来リーク厳禁）。
 */
import type { AiHorsePredictionRecord, RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { TRAINER_CENTER } from "@/lib/types"
import type { Center, CourseCode, RunningStyle } from "@/lib/types"
import type { UpcomingHorse, UpcomingRace } from "@/lib/upcoming"
import { venueDistanceMarkLogitBoost } from "@/lib/venue-distance-integration"

export {
  VENUE_DISTANCE_BADGES,
  VENUE_DISTANCE_MARK_PROFILE_IDS,
  resolveVenueDistanceSegmentId,
} from "@/lib/venue-distance-integration"
export { applyVenueDistanceSixMarkHybrid, resolveVer54SegmentId } from "@/lib/venue-distance-hybrid-marks"

export type StageSegmentId = "S1" | "S2" | "S3" | "S4" | "S5" | "S6" | "S7" | "S8"

export type StageSegmentInfo = {
  id: StageSegmentId
  name: string
  isTurf: boolean
  isTurfStartDirt: boolean
  isBigBox: boolean
  isSteepSlope: boolean
  isUpperClass: boolean
  distanceBand: "短距離" | "中長距離"
  chaosPrior: number
}

export type ZeroBaseChaosResult = {
  score: number
  tier: "低波乱" | "中波乱" | "高波乱"
  top1Prob: number
  top2Sum: number
  top3Sum: number
  gap1to6: number
  entropy: number
  fav1Overpop: number
}

export type ZeroBaseHorseProb = {
  number: number
  name: string
  stageId: StageSegmentId
  pWin: number
  pPlace: number
  evWin: number | null
  evPlace: number | null
  placeOddsPre: number | null
  conditionAdj: number
  conditionReasons: string[]
  zeroBaseScore: number
}

/** ゼロベース新波乱度しきい値（高波乱を上位18〜20%の最適帯に限定し堅めでの◎実力馬外しを防止） */
export const ZERO_BASE_CHAOS_LOW_MAX = 53.5
export const ZERO_BASE_CHAOS_HIGH_MIN = 66.0

/** 存続推奨M15狙い目6軸（5年＆OOS双方で明確なプラス優位を証明） */
export const VERIFIED_MODAL15_HOT_AXES = new Set<string>([
  "騎手×脚質",
  "コース×枠×脚質",
  "種牡馬×コース",
  "調教師×コース",
  "騎手×コース",
  "騎手×乗り替わり",
])

/** 存続推奨M15注意11軸（5年＆OOS双方で明確なマイナス回避効果を証明） */
export const VERIFIED_MODAL15_COLD_AXES = new Set<string>([
  "騎手×前走着順",
  "騎手×距離変更",
  "騎手×コース替わり",
  "騎手×馬体重",
  "騎手×乗り替わり",
  "騎手×人気",
  "騎手×クラス",
  "騎手×ローテ",
  "騎手×脚質",
  "騎手×枠順",
  "コース×枠×脚質",
])

const STEEP_VENUES = new Set(["中山", "阪神", "中京", "東京"])
const FLAT_VENUES = new Set(["京都", "新潟", "小倉", "福島", "札幌", "函館"])
const BIG_BOX_VENUES = new Set(["東京", "中京"])

/** 1レースあたりの確率順買い目上限（全競馬場共通） */
export const CERTAINTY_MAX_POINTS_PER_RACE = 25

function isTurfStartDirtCourse(venue: string, surface: string, distance: number): boolean {
  if (surface !== "ダート") return false
  if (venue === "東京" && distance === 1600) return true
  if (venue === "中山" && distance === 1200) return true
  if (venue === "阪神" && (distance === 1400 || distance === 2000)) return true
  if (venue === "中京" && distance === 1400) return true
  if (venue === "京都" && distance === 1400) return true
  if (venue === "新潟" && distance === 1200) return true
  if (venue === "福島" && distance === 1150) return true
  return false
}

function isUpperClassRace(race: Pick<UpcomingRace, "raceName" | "raceCondition" | "gradeCode">): boolean {
  const grade = (race.gradeCode ?? "").trim()
  if (grade === "A" || grade === "B" || grade === "C" || grade === "F" || grade === "G" || grade === "H") {
    return true
  }
  const text = `${race.raceCondition ?? ""} ${race.raceName ?? ""}`.normalize("NFKC")
  return (
    text.includes("3勝") ||
    text.includes("1600万") ||
    text.includes("OP") ||
    text.includes("オープン") ||
    text.includes("リステッド") ||
    text.includes("(L)") ||
    text.includes("重賞") ||
    /(?:^|[\s(（])G[1-3](?:$|[\s)）])/i.test(text)
  )
}

function isTwoWinClassRace(race: Pick<UpcomingRace, "raceName" | "raceCondition">): boolean {
  const text = `${race.raceCondition ?? ""} ${race.raceName ?? ""}`.normalize("NFKC")
  return text.includes("2勝") || text.includes("1000万")
}

function isOneWinClassRace(race: Pick<UpcomingRace, "raceName" | "raceCondition">): boolean {
  const text = `${race.raceCondition ?? ""} ${race.raceName ?? ""}`.normalize("NFKC")
  return text.includes("1勝") || text.includes("500万")
}

function isMaidenOrUnracedClass(race: Pick<UpcomingRace, "raceName" | "raceCondition">): boolean {
  const text = `${race.raceCondition ?? ""} ${race.raceName ?? ""}`.normalize("NFKC")
  return text.includes("未勝利") || text.includes("新馬")
}

function isBigBoxTurf(venue: string, distance: number, direction?: string): boolean {
  if (BIG_BOX_VENUES.has(venue)) return true
  if (venue === "新潟" && distance >= 1600) return true
  if ((venue === "阪神" || venue === "京都") && (distance === 1600 || distance === 1800 || distance >= 2400)) {
    return true
  }
  if (direction && direction.includes("外")) return true
  return false
}

/**
 * 柱1：8舞台セグメント判定（S1〜S8）。
 */
export function resolveStageSegment(
  race: Pick<UpcomingRace, "venue" | "surface" | "distance" | "direction" | "raceName" | "raceCondition" | "gradeCode">
): StageSegmentInfo {
  const venue = (race.venue ?? "").trim()
  const surface = race.surface
  const distance = Number.isFinite(race.distance) ? race.distance : 1600
  const isTurf = surface === "芝"
  const isTurfStartDirt = isTurfStartDirtCourse(venue, surface, distance)
  const isSteepSlope = STEEP_VENUES.has(venue)
  const isUpper = isUpperClassRace(race)
  const isBigBox = isTurf ? isBigBoxTurf(venue, distance, race.direction) : BIG_BOX_VENUES.has(venue)
  const distBand: "短距離" | "中長距離" = distance <= 1400 ? "短距離" : "中長距離"

  if (isTurf) {
    if (distance <= 1400) {
      return {
        id: "S1",
        name: "S1:芝・短距離(～1400m)",
        isTurf: true,
        isTurfStartDirt: false,
        isBigBox,
        isSteepSlope,
        isUpperClass: isUpper,
        distanceBand: "短距離",
        chaosPrior: 4.5,
      }
    }
    if (isBigBox) {
      if (isUpper) {
        return {
          id: "S3",
          name: "S3:芝・中長・大箱・上級",
          isTurf: true,
          isTurfStartDirt: false,
          isBigBox: true,
          isSteepSlope,
          isUpperClass: true,
          distanceBand: "中長距離",
          chaosPrior: 4.0,
        }
      }
      return {
        id: "S2",
        name: "S2:芝・中長・大箱・下級",
        isTurf: true,
        isTurfStartDirt: false,
        isBigBox: true,
        isSteepSlope,
        isUpperClass: false,
        distanceBand: "中長距離",
        chaosPrior: -1.0,
      }
    }
    return {
      id: "S4",
      name: "S4:芝・中長・小回り",
      isTurf: true,
      isTurfStartDirt: false,
      isBigBox: false,
      isSteepSlope,
      isUpperClass: isUpper,
      distanceBand: "中長距離",
      chaosPrior: 2.5,
    }
  }

  if (isTurfStartDirt) {
    return {
      id: "S5",
      name: "S5:ダート・芝スタート",
      isTurf: false,
      isTurfStartDirt: true,
      isBigBox,
      isSteepSlope,
      isUpperClass: isUpper,
      distanceBand: distBand,
      chaosPrior: 1.5,
    }
  }
  if (distance <= 1400) {
    return {
      id: "S6",
      name: "S6:オールダート・短距離",
      isTurf: false,
      isTurfStartDirt: false,
      isBigBox,
      isSteepSlope,
      isUpperClass: isUpper,
      distanceBand: "短距離",
      chaosPrior: 0.5,
    }
  }
  if (isUpper) {
    return {
      id: "S7",
      name: "S7:オールダート・中長・上級",
      isTurf: false,
      isTurfStartDirt: false,
      isBigBox,
      isSteepSlope,
      isUpperClass: true,
      distanceBand: "中長距離",
      chaosPrior: 2.0,
    }
  }
  return {
    id: "S8",
    name: "S8:オールダート・中長・下級",
    isTurf: false,
    isTurfStartDirt: false,
    isBigBox,
    isSteepSlope,
    isUpperClass: false,
    distanceBand: "中長距離",
    chaosPrior: -2.0,
  }
}

/** 発走前単勝オッズのみから複勝オッズを近似（確定place_odds未来リーク禁止） */
export function approxPreRacePlaceOdds(winOdds: number | null | undefined): number | null {
  if (typeof winOdds !== "number" || !Number.isFinite(winOdds) || winOdds <= 1.0) return null
  return Math.max(1.05, 1.0 + (winOdds - 1.0) * 0.27)
}

type StageWeights = {
  aiPrior: number
  mktPrior: number
  speedTrain: number
  gateStyle: number
  jockey: number
  recentForm: number
  overpopDamp: number
}

const STAGE_WEIGHT_TABLE: Record<StageSegmentId, StageWeights> = {
  S1: { aiPrior: 0.44, mktPrior: 0.24, speedTrain: 0.10, gateStyle: 0.12, jockey: 0.06, recentForm: 0.04, overpopDamp: 0.14 },
  S2: { aiPrior: 0.52, mktPrior: 0.24, speedTrain: 0.10, gateStyle: 0.05, jockey: 0.05, recentForm: 0.04, overpopDamp: 0.05 },
  S3: { aiPrior: 0.42, mktPrior: 0.22, speedTrain: 0.12, gateStyle: 0.08, jockey: 0.08, recentForm: 0.08, overpopDamp: 0.16 },
  S4: { aiPrior: 0.46, mktPrior: 0.22, speedTrain: 0.08, gateStyle: 0.13, jockey: 0.07, recentForm: 0.04, overpopDamp: 0.10 },
  S5: { aiPrior: 0.48, mktPrior: 0.24, speedTrain: 0.10, gateStyle: 0.10, jockey: 0.05, recentForm: 0.03, overpopDamp: 0.08 },
  S6: { aiPrior: 0.48, mktPrior: 0.24, speedTrain: 0.09, gateStyle: 0.12, jockey: 0.04, recentForm: 0.03, overpopDamp: 0.08 },
  S7: { aiPrior: 0.43, mktPrior: 0.22, speedTrain: 0.12, gateStyle: 0.10, jockey: 0.07, recentForm: 0.06, overpopDamp: 0.14 },
  S8: { aiPrior: 0.52, mktPrior: 0.24, speedTrain: 0.09, gateStyle: 0.08, jockey: 0.04, recentForm: 0.03, overpopDamp: 0.04 },
}

export type ZeroBaseHorseInput = {
  horse: UpcomingHorse
  ai: AiHorsePredictionRecord | null
  courseScore?: number
  jockeyScore?: number
  speedTrainScore?: number
  trainingBonus?: number
  modalHotCount?: number
  modalColdCount?: number
}

function clampNum(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

/**
 * 柱1：8舞台セグメント別のゼロベース予測勝率(P_win)・予測3着内率(P_place)算出。
 * 発走前特徴量のみ使用（確定place_odds不使用）。
 */
export type ComputeZeroBaseHorseProbabilitiesOpts = {
  pitPrevRunningStyleByNumber?: ReadonlyMap<number, RunningStyle | null>
}

export function computeZeroBaseHorseProbabilities(
  race: UpcomingRace,
  inputs: readonly ZeroBaseHorseInput[],
  opts?: ComputeZeroBaseHorseProbabilitiesOpts
): Map<number, ZeroBaseHorseProb> {
  const result = new Map<number, ZeroBaseHorseProb>()
  const active = inputs.filter((item) => !item.horse.scratched && item.horse.number > 0)
  if (active.length === 0) return result

  const stage = resolveStageSegment(race)
  const w = STAGE_WEIGHT_TABLE[stage.id]
  const fieldSize = active.length
  const isTwoWinDirt = !stage.isTurf && isTwoWinClassRace(race)
  const isMaidenDirt = !stage.isTurf && isMaidenOrUnracedClass(race)
  const isFlatVenue = FLAT_VENUES.has((race.venue ?? "").trim())

  // Normalize market implied probabilities from pre-race winOdds
  let rawMktSum = 0
  const rawMkt = new Map<number, number>()
  for (const item of active) {
    const odds = item.horse.winOdds
    const p = Number.isFinite(odds) && odds > 0 ? 1 / odds : 1 / fieldSize
    rawMkt.set(item.horse.number, p)
    rawMktSum += p
  }
  if (rawMktSum <= 0) rawMktSum = 1

  const winLogits: Array<{ item: ZeroBaseHorseInput; winLogit: number; placeLogit: number; adj: number; reasons: string[] }> = []

  for (const item of active) {
    const h = item.horse
    const mktProb = (rawMkt.get(h.number) ?? 1 / fieldSize) / rawMktSum
    const aiProbRaw = item.ai && Number.isFinite(item.ai.aiWinProb) && item.ai.aiWinProb > 0 ? item.ai.aiWinProb : mktProb

    // Stage-specific overpopularity damping for 3勝/OP重賞 & 芝短距離
    const dampedAi =
      aiProbRaw > 0.25 && w.overpopDamp > 0
        ? aiProbRaw * (1 - w.overpopDamp * Math.min(1, (aiProbRaw - 0.25) / 0.35))
        : aiProbRaw

    const baseProb = clampNum(dampedAi * w.aiPrior + mktProb * w.mktPrior, 0.002, 0.85) / (w.aiPrior + w.mktPrior)
    let winLogit = Math.log(baseProb / (1 - baseProb))
    let placeLogit = Math.log(clampNum(baseProb * 2.6, 0.01, 0.92) / (1 - clampNum(baseProb * 2.6, 0.01, 0.92)))

    // Normalized pre-race factor z-scores (-1 to +1)
    const courseZ = clampNum(((item.courseScore ?? 55) - 55) / 25, -1.2, 1.2)
    const jockeyZ = clampNum(((item.jockeyScore ?? 55) - 55) / 25, -1.2, 1.2)
    const speedZ = clampNum(((item.speedTrainScore ?? 55) - 55) / 25, -1.2, 1.2)
    const trainZ = clampNum((item.trainingBonus ?? 0) / 4, -0.5, 1.0)
    const prevFinZ =
      h.prevFinish !== null && Number.isFinite(h.prevFinish) && h.prevFinish > 0
        ? clampNum((6 - h.prevFinish) / 6, -1.0, 1.0)
        : 0

    // Stage factor contributions
    const factorShift =
      courseZ * w.gateStyle * 1.4 +
      jockeyZ * w.jockey * 1.3 +
      (speedZ * 0.7 + trainZ * 0.3) * w.speedTrain * 1.4 +
      prevFinZ * w.recentForm * 1.1

    let condAdj = 0
    const reasons: string[] = []

    // 1. OOS-verified condition-change & stage adjustments
    const distDiff =
      typeof h.prevDistance === "number" && Number.isFinite(h.prevDistance) && h.prevDistance > 0
        ? race.distance - h.prevDistance
        : null
    const style = (h.runningStyle ?? "").trim()
    const isFront = style === "逃げ" || style === "先行"
    const isCloser = style === "追込"
    const isInner = h.gate >= 1 && h.gate <= 2
    const isMidGate = h.gate >= 3 && h.gate <= 6

    // 上位騎手乗り替わり（+5pt以上）
    const curJkWr = h.jockeyRideSample?.winRate
    const prevJkWr = h.prevJockeyRideSample?.winRate
    const isTenNori = h.rideStreak === "テン乗り"
    if (isTenNori && typeof curJkWr === "number" && typeof prevJkWr === "number" && curJkWr - prevJkWr >= 5.0) {
      condAdj += 0.22
      reasons.push("上位騎手乗り替わり(+5pt以上)")
    }

    // 2勝ダート×テン乗り×同場21〜100戦
    const jkStarts = h.jockeyRideSample?.starts ?? 0
    if (isTwoWinDirt && isTenNori && jkStarts >= 21 && jkStarts <= 100) {
      condAdj += 0.16
      reasons.push("2勝ダート×テン乗り好相性")
    }

    // 3勝・OP重賞×ダート×テン乗り×同場20戦以下
    if (!stage.isTurf && stage.isUpperClass && isTenNori && jkStarts > 0 && jkStarts <= 20) {
      condAdj -= 0.22
      reasons.push("上級ダート×テン乗り経験浅")
    }

    // 大幅延長(+400m以上)×逃げ（プラス）／ 追込・急坂・大箱（マイナス）
    if (distDiff !== null && distDiff >= 400) {
      if (style === "逃げ") {
        condAdj += 0.20
        reasons.push("大幅距離延長×逃げ")
      } else if (isCloser || stage.isSteepSlope || stage.isBigBox) {
        condAdj -= 0.22
        reasons.push("大幅距離延長リスク")
      }
    }

    // 芝の大幅短縮(-400m以上)
    if (stage.isTurf && distDiff !== null && distDiff <= -400) {
      condAdj += 0.18
      reasons.push("芝大幅距離短縮")
    }

    // 芝→ダート替わり（内枠1〜2枠／逃げ／差し）減点
    if (!stage.isTurf && h.prevSurface === "芝" && (isInner || style === "逃げ" || style === "差し")) {
      condAdj -= 0.20
      reasons.push("芝→ダート替わり不利条件")
    }

    // ダート→芝替わり（中枠3〜6枠）減点
    if (stage.isTurf && h.prevSurface === "ダート" && isMidGate) {
      condAdj -= 0.18
      reasons.push("ダート→芝替わり中枠減点")
    }

    // 平坦ダート追込・未勝利ダート追込・オールダート中長追込の減点
    if (!stage.isTurf && isCloser && (isFlatVenue || isMaidenDirt || stage.id === "S7" || stage.id === "S8")) {
      condAdj -= 0.28
      reasons.push("ダート追込構造減点")
    }

    // 平坦・小回りコースの先行・内～中枠加点
    if ((isFlatVenue || !stage.isBigBox) && isFront && h.gate >= 1 && h.gate <= 6) {
      condAdj += 0.12
    }

    // 芝短距離の先行持続力加点
    if (stage.id === "S1" && isFront) {
      condAdj += 0.10
    }

    // 存続M15集約の穏やかな反映（狙い目3軸+ / 地雷帯3軸+）
    const hotCnt = item.modalHotCount ?? 0
    const coldCnt = item.modalColdCount ?? 0
    if (hotCnt >= 3 && coldCnt <= 1) condAdj += 0.14
    if (coldCnt >= 4) condAdj -= 0.36
    else if (coldCnt >= 3) condAdj -= 0.24

    // 前走PCI適性（ハイペース善戦）
    if (typeof h.prevPci === "number" && Number.isFinite(h.prevPci) && h.prevPci < 48 && h.prevFinish !== null && h.prevFinish <= 5) {
      condAdj += 0.08
    }

    // 馬体重大幅減（-10kg以下）
    if (h.bodyWeightDiff !== null && Number.isFinite(h.bodyWeightDiff) && h.bodyWeightDiff <= -10) {
      condAdj -= 0.12
    }

    const distMarkBoost = venueDistanceMarkLogitBoost(race, {
      race,
      horse: h,
      pitPrevRunningStyle: opts?.pitPrevRunningStyleByNumber?.get(h.number) ?? null,
    })
    if (distMarkBoost > 0) {
      condAdj += distMarkBoost
      reasons.push("個別距離ベース印最適化Ver52")
    }

    winLogit += factorShift + condAdj
    placeLogit += factorShift * 0.9 + condAdj * 0.85

    winLogits.push({ item, winLogit, placeLogit, adj: condAdj, reasons })
  }

  // Softmax normalize P_win to sum = 1.0, and calibrate P_place to sum = min(3.0, fieldSize)
  const maxW = Math.max(...winLogits.map((x) => x.winLogit))
  const expW = winLogits.map((x) => Math.exp(clampNum(x.winLogit - maxW, -20, 20)))
  const sumExpW = expW.reduce((a, b) => a + b, 0) || 1

  const rawPlace = winLogits.map((x) => 1 / (1 + Math.exp(-clampNum(x.placeLogit, -10, 10))))
  const targetPlaceSum = Math.min(3.0, fieldSize * 0.85)
  const rawPlaceSum = rawPlace.reduce((a, b) => a + b, 0) || 1
  const placeScale = targetPlaceSum / rawPlaceSum

  winLogits.forEach((entry, idx) => {
    const h = entry.item.horse
    const pWin = clampNum(expW[idx]! / sumExpW, 0.001, 0.92)
    const pPlace = clampNum(Math.max(pWin, rawPlace[idx]! * placeScale), pWin, 0.95)
    const winOdds = Number.isFinite(h.winOdds) && h.winOdds > 0 ? h.winOdds : null
    const placeOddsPre = approxPreRacePlaceOdds(winOdds)
    const evWin = winOdds !== null ? Math.round(pWin * winOdds * 1000) / 10 : null
    const evPlace = placeOddsPre !== null ? Math.round(pPlace * placeOddsPre * 1000) / 10 : null
    const zeroBaseScore = Math.round(clampNum(45 + Math.log10(pWin / 0.06) * 28 + pPlace * 18, 15, 99))

    result.set(h.number, {
      number: h.number,
      name: h.name,
      stageId: stage.id,
      pWin,
      pPlace,
      evWin,
      evPlace,
      placeOddsPre,
      conditionAdj: Math.round(entry.adj * 100) / 100,
      conditionReasons: entry.reasons,
      zeroBaseScore,
    })
  })

  return result
}

/**
 * 柱2：ゼロベース新波乱度判定（発走前100%確定指標のみ使用）。
 * 高波乱区分を上位18〜20%（score >= 66.0）に設定し、堅いレースでの◎実力馬外しを防止。
 */
export function computeZeroBaseChaosTier(
  race: UpcomingRace,
  probsMap: Map<number, ZeroBaseHorseProb>,
  aiPrediction?: RaceAiPredictionBundle | null
): ZeroBaseChaosResult {
  const stage = resolveStageSegment(race)
  const active = race.horses.filter((h) => !h.scratched && h.number > 0)
  const fieldSize = active.length
  const probs = [...probsMap.values()].sort((a, b) => b.pWin - a.pWin)

  if (probs.length === 0) {
    const fallbackTier = aiPrediction?.racePrediction?.upsetTier ?? "中波乱"
    return {
      score: fallbackTier === "低波乱" ? 48 : fallbackTier === "高波乱" ? 68 : 58,
      tier: fallbackTier,
      top1Prob: 0,
      top2Sum: 0,
      top3Sum: 0,
      gap1to6: 0,
      entropy: 0,
      fav1Overpop: 0,
    }
  }

  const top1Prob = probs[0]?.pWin ?? 0
  const top2Sum = (probs[0]?.pWin ?? 0) + (probs[1]?.pWin ?? 0)
  const top3Sum = top2Sum + (probs[2]?.pWin ?? 0)
  const p6 = probs[5]?.pWin ?? probs[probs.length - 1]?.pWin ?? 0
  const gap1to6 = Math.max(0, top1Prob - p6)

  // Normalized Shannon entropy (0 to 1)
  let rawEntropy = 0
  for (const p of probs) {
    if (p.pWin > 1e-6) rawEntropy -= p.pWin * Math.log(p.pWin)
  }
  const maxEntropy = Math.log(Math.max(2, probs.length))
  const entropy = clampNum(rawEntropy / maxEntropy, 0, 1)

  // Pre-race odds structure & 1st favorite overpopularity gap
  const oddsSorted = active
    .map((h) => ({ num: h.number, odds: Number.isFinite(h.winOdds) && h.winOdds > 0 ? h.winOdds : 0 }))
    .filter((x) => x.odds > 0)
    .sort((a, b) => a.odds - b.odds)

  let fav1Overpop = 0
  let fav1Odds = 0
  let oddsRatio3to1 = 2.0
  if (oddsSorted.length > 0) {
    const rawSum = oddsSorted.reduce((s, x) => s + 1 / x.odds, 0) || 1
    const fav1 = oddsSorted[0]!
    fav1Odds = fav1.odds
    const fav1MktProb = (1 / fav1.odds) / rawSum
    const fav1PWin = probsMap.get(fav1.num)?.pWin ?? top1Prob
    fav1Overpop = fav1MktProb - fav1PWin
    const fav3 = oddsSorted[Math.min(2, oddsSorted.length - 1)]!
    oddsRatio3to1 = fav3.odds / Math.max(1.1, fav1.odds)
  }

  // Calibrated zero-base chaos score (0-100 scale)
  // Low chaos: strong top1/top3 concentration, low entropy, small field, short fav1
  // High chaos (top 18-20%): score >= 66.0
  let score = 58.0
  score += (0.24 - top1Prob) * 42.0
  score += (0.56 - top3Sum) * 28.0
  score += (0.18 - gap1to6) * 24.0
  score += (entropy - 0.84) * 32.0
  score += (fieldSize - 13) * 0.9
  score += stage.chaosPrior
  if (fav1Odds > 0) {
    score += clampNum((fav1Odds - 3.2) * 2.2, -7.0, 9.0)
    score += clampNum((2.2 - oddsRatio3to1) * 2.5, -4.0, 4.0)
  }
  if (fav1Overpop > 0.03) {
    score += clampNum((fav1Overpop - 0.03) * 45.0, 0, 7.0)
  }

  const finalScore = Math.round(clampNum(score, 20, 95) * 10) / 10
  const tier: "低波乱" | "中波乱" | "高波乱" =
    finalScore < ZERO_BASE_CHAOS_LOW_MAX
      ? "低波乱"
      : finalScore >= ZERO_BASE_CHAOS_HIGH_MIN
        ? "高波乱"
        : "中波乱"

  return {
    score: finalScore,
    tier,
    top1Prob: Math.round(top1Prob * 1000) / 1000,
    top2Sum: Math.round(top2Sum * 1000) / 1000,
    top3Sum: Math.round(top3Sum * 1000) / 1000,
    gap1to6: Math.round(gap1to6 * 1000) / 1000,
    entropy: Math.round(entropy * 1000) / 1000,
    fav1Overpop: Math.round(fav1Overpop * 1000) / 1000,
  }
}

export type CertaintyTicketKind = "単勝" | "複勝" | "ワイド" | "馬連" | "馬単" | "3連複" | "3連単"

export type CertaintyTicketLine = {
  kind: CertaintyTicketKind
  horses: number[]
  text: string
}

export type CertaintyRuleHit = {
  ruleId: string
  kind: CertaintyTicketKind
  label: string
  trimmedRoi: number
  stabilityScore: number
  tickets: CertaintyTicketLine[]
}

export type CertaintyPlanSelection = {
  active: boolean
  rulesHit: CertaintyRuleHit[]
  selectedRules: CertaintyRuleHit[]
  tickets: CertaintyTicketLine[]
  summary: string
  passReason: string
}

type MarkHorseRef = {
  mark: "◎" | "○" | "▲" | "☆" | "△" | "×"
  number: number
  label: string
  odds: number
  evWin: number | null
  evPlace: number | null
  pWin: number
  pPlace: number
  coldCount: number
  hotCount: number
  measuredDanger: boolean
  completeMinefield: boolean
}

export type CertaintyHorseRef = {
  number: number
  label: string
  popularity: number
  odds: number
  evWin: number | null
  evPlace: number | null
  pWin: number
  pPlace: number
  coldCount: number
  hotCount: number
  measuredDanger: boolean
  completeMinefield: boolean
  mark: "◎" | "○" | "▲" | "☆" | "△" | "×" | null
  favRiskCount: number
  midBoostCount: number
}

function winOddsBand15_30(odds: number) {
  return Number.isFinite(odds) && odds >= 15.0 && odds < 30.0
}

function winOddsBand7_15(odds: number) {
  return Number.isFinite(odds) && odds >= 7.0 && odds < 15.0
}

function winOddsBand3_7(odds: number) {
  return Number.isFinite(odds) && odds >= 3.0 && odds < 7.0
}

function winOddsBand1_3(odds: number) {
  return Number.isFinite(odds) && odds >= 1.0 && odds < 3.0
}

function isMaidenClassRaceOnly(race: Pick<UpcomingRace, "raceName" | "raceCondition">): boolean {
  const text = `${race.raceCondition ?? ""} ${race.raceName ?? ""}`.normalize("NFKC")
  return text.includes("未勝利") && !text.includes("新馬")
}

function isShinbaClassRaceOnly(race: Pick<UpcomingRace, "raceName" | "raceCondition">): boolean {
  const text = `${race.raceCondition ?? ""} ${race.raceName ?? ""}`.normalize("NFKC")
  return text.includes("新馬") || text.includes("メイクデビュー")
}

function nakayamaActiveFieldSize(race: UpcomingRace) {
  return race.horses.filter((h) => !h.scratched && h.number > 0).length
}

/** 前走脚質逃げ相当（発走前DBの脚質列＝厳密PIT前走脚質と同系統。place_odds不使用） */
function isNakayamaPrevEscapeStyle(horse: UpcomingHorse) {
  return horse.runningStyle === "逃げ"
}

function parseCourseCodeFromRaceLabel(label: string): CourseCode | null {
  const parts = label.split("||").map((p) => p.trim())
  const code = (parts[5] ?? "").toUpperCase()
  return code === "A" || code === "B" || code === "C" || code === "D" ? code : null
}

function resolveTrainerCenter(trainer: string): Center | null {
  const key = trainer.trim()
  if (!key) return null
  const hit = (TRAINER_CENTER as Record<string, Center>)[key]
  return hit ?? null
}

/** 京都芝の実効回り（研究第2弾テーマ1と同一・発走前情報のみ） */
export function resolveKyotoEffectiveLoop(race: Pick<UpcomingRace, "venue" | "surface" | "distance" | "courseLoop">): "内" | "外" | null {
  if (race.venue !== "京都" || race.surface !== "芝") return null
  if (race.courseLoop === "内" || race.courseLoop === "外") return race.courseLoop
  const d = race.distance
  if (d === 1200 || d === 2000) return "内"
  if (d === 1400 || d === 1600) return "内"
  if (d === 1800 || d === 2200 || d === 2400 || d >= 3000) return "外"
  return null
}

/** 中山芝の実効回り（TARGET32調査・part2と同一・発走前情報のみ） */
export function resolveNakayamaEffectiveLoop(race: Pick<UpcomingRace, "venue" | "surface" | "distance" | "courseLoop">): "内" | "外" | null {
  if (race.venue !== "中山" || race.surface !== "芝") return null
  if (race.courseLoop === "内" || race.courseLoop === "外") return race.courseLoop
  const d = race.distance
  if (d === 1200 || d === 1600 || d === 2200) return "外"
  if (d === 1800 || d === 2000 || d === 2500 || d === 3600) return "内"
  return "内"
}

/** 阪神芝の実効回り（TARGET32調査と同一・発走前情報のみ） */
export function resolveHanshinEffectiveLoop(
  race: Pick<UpcomingRace, "venue" | "surface" | "distance" | "courseLoop">
): "内" | "外" | null {
  if (race.venue !== "阪神" || race.surface !== "芝") return null
  if (race.courseLoop === "内" || race.courseLoop === "外") return race.courseLoop
  const d = race.distance
  if (d === 1200 || d === 1400 || d === 2000 || d === 2200) return "内"
  if (d === 1600 || d === 1800 || d === 2400 || d === 2600 || d === 3000 || d === 3200) return "外"
  return null
}

/** 新潟芝の実効回り（TARGET32調査・第3回統合と同一・発走前情報のみ） */
export function resolveNiigataEffectiveLoop(
  race: Pick<UpcomingRace, "venue" | "surface" | "distance" | "courseLoop">
): "内" | "外" | null {
  if (race.venue !== "新潟" || race.surface !== "芝") return null
  if (race.courseLoop === "内" || race.courseLoop === "外") return race.courseLoop
  const d = race.distance
  if (d === 2000) return "内"
  if (d === 1600 || d === 1800) return "外"
  return null
}

function pitSpeedRankInField(horse: UpcomingHorse, peers: readonly UpcomingHorse[]): number | null {
  const mine = horse.prevSpeedIndex
  if (mine === null || !Number.isFinite(mine)) return null
  const higher = peers.filter((p) => p.prevSpeedIndex !== null && Number.isFinite(p.prevSpeedIndex!) && p.prevSpeedIndex! > mine).length
  return higher + 1
}

function horseByNumberMap(horses: readonly UpcomingHorse[]) {
  const m = new Map<number, UpcomingHorse>()
  for (const h of horses) {
    if (h.number > 0 && !h.scratched) m.set(h.number, h)
  }
  return m
}

function certaintyTicketKey(ticket: CertaintyTicketLine) {
  const nums = [...ticket.horses].sort((a, b) => a - b).join("-")
  return `${ticket.kind}|${nums}`
}

/** 買い目1点の的中確率（ゼロベースP_win / P_place / 組み合わせ合成） */
export function estimateCertaintyTicketProbability(
  ticket: CertaintyTicketLine,
  probByNumber: ReadonlyMap<number, { pWin: number; pPlace: number }>
): number {
  const pick = (n: number, mode: "win" | "place") => {
    const p = probByNumber.get(n)
    if (!p) return 0
    const v = mode === "win" ? p.pWin : p.pPlace
    return Number.isFinite(v) && v > 0 ? v : 0
  }
  const hs = ticket.horses
  if (hs.length === 0) return 0
  if (ticket.kind === "単勝") return pick(hs[0]!, "win")
  if (ticket.kind === "複勝") return pick(hs[0]!, "place")
  if (ticket.kind === "ワイド") {
    return hs.length >= 2 ? pick(hs[0]!, "place") * pick(hs[1]!, "place") : 0
  }
  if (ticket.kind === "馬連" || ticket.kind === "3連複") {
    return hs.reduce((acc, n) => acc * pick(n, "win"), 1)
  }
  if (ticket.kind === "馬単" || ticket.kind === "3連単") {
    return hs.reduce((acc, n) => acc * pick(n, "win"), 1)
  }
  return hs.reduce((acc, n) => acc * pick(n, "win"), 1)
}

export function applyCertaintyProbabilityCap(args: {
  tickets: CertaintyTicketLine[]
  selectedRules: CertaintyRuleHit[]
  probByNumber: ReadonlyMap<number, { pWin: number; pPlace: number }>
  maxPoints?: number
}): { tickets: CertaintyTicketLine[]; selectedRules: CertaintyRuleHit[]; capped: boolean } {
  const maxPoints = args.maxPoints ?? CERTAINTY_MAX_POINTS_PER_RACE
  if (args.tickets.length <= maxPoints) {
    return { tickets: args.tickets, selectedRules: args.selectedRules, capped: false }
  }
  const ranked = [...args.tickets]
    .map((ticket, index) => ({
      ticket,
      index,
      prob: estimateCertaintyTicketProbability(ticket, args.probByNumber),
    }))
    .sort((a, b) => b.prob - a.prob || a.index - b.index)
  const kept = new Set(ranked.slice(0, maxPoints).map((x) => certaintyTicketKey(x.ticket)))
  const tickets = ranked
    .filter((x) => kept.has(certaintyTicketKey(x.ticket)))
    .sort((a, b) => a.index - b.index)
    .map((x) => x.ticket)
  const selectedRules = args.selectedRules
    .map((rule) => ({
      ...rule,
      tickets: rule.tickets.filter((t) => kept.has(certaintyTicketKey(t))),
    }))
    .filter((rule) => rule.tickets.length > 0)
  return { tickets, selectedRules, capped: true }
}

type KyotoCandidatePick = {
  ref: CertaintyHorseRef
  horse: UpcomingHorse
}

function pickBestKyotoCandidate(
  refs: readonly CertaintyHorseRef[],
  horseMap: Map<number, UpcomingHorse>,
  test: (ref: CertaintyHorseRef, horse: UpcomingHorse) => boolean,
  score: (ref: CertaintyHorseRef) => number = (r) => r.pPlace
): KyotoCandidatePick | null {
  let best: KyotoCandidatePick | null = null
  let bestScore = -1
  for (const ref of refs) {
    if (ref.measuredDanger || ref.completeMinefield || ref.number <= 0) continue
    const horse = horseMap.get(ref.number)
    if (!horse || horse.scratched) continue
    if (!test(ref, horse)) continue
    const s = score(ref)
    if (s > bestScore || (s === bestScore && best && ref.number < best.ref.number)) {
      bestScore = s
      best = { ref, horse }
    }
  }
  return best
}

function kyotoIntervalMid(horse: UpcomingHorse): boolean {
  return horse.interval === "中1週" || horse.interval === "中2週" || horse.interval === "中3週"
}

/** 前走スローペース相当（発走前PIT・prevRpciのみ。複勝オッズ等は使わない） */
function isKyotoPrevSlowPace(horse: UpcomingHorse): boolean {
  const rpci = horse.prevRpci
  return typeof rpci === "number" && Number.isFinite(rpci) && rpci < 48.0
}

function fukushimaRaceMonth(race: Pick<UpcomingRace, "meetingDate" | "id">): number | null {
  const d = race.meetingDate?.length >= 7 ? race.meetingDate : (race.id.split("|")[0] ?? "")
  if (d.length < 7) return null
  const m = Number.parseInt(d.slice(5, 7), 10)
  return Number.isFinite(m) ? m : null
}

function fukushimaMonthAutumn(race: Pick<UpcomingRace, "meetingDate" | "id">) {
  const m = fukushimaRaceMonth(race)
  return m !== null && m >= 10 && m <= 12
}

function fukushimaMonthSpring(race: Pick<UpcomingRace, "meetingDate" | "id">) {
  const m = fukushimaRaceMonth(race)
  return m !== null && m >= 4 && m <= 6
}

function niigataMonthMeet(race: Pick<UpcomingRace, "meetingDate" | "id">) {
  const m = fukushimaRaceMonth(race)
  return m === 8 || m === 9
}

function niigataMeetOpen(race: Pick<UpcomingRace, "meetingDay">) {
  return (race.meetingDay ?? 99) <= 3
}

function sapporoMonthMeet(race: Pick<UpcomingRace, "meetingDate" | "id">) {
  const m = fukushimaRaceMonth(race)
  return m === 7 || m === 8
}

function pitPrevRunningStyleIs(
  horse: UpcomingHorse,
  pitPrevRunningStyleByNumber: ReadonlyMap<number, RunningStyle | null> | undefined,
  style: RunningStyle
) {
  return kokuraPitPrevRunningStyle(horse, pitPrevRunningStyleByNumber) === style
}

function isJockeyTen(horse: UpcomingHorse) {
  return horse.rideStreak === "テン乗り"
}

/** 前走PCI3相当（厳密PIT prevPci・当走pciは不使用） */
function fukushimaPrevPci3High(horse: UpcomingHorse) {
  const p = horse.prevPci
  return typeof p === "number" && Number.isFinite(p) && p >= 52
}

function fukushimaPrevLast3fSlow(
  horse: UpcomingHorse,
  pitPrevLast3fSecByNumber: ReadonlyMap<number, number | null> | undefined
) {
  const v = pitPrevLast3fSecByNumber?.get(horse.number) ?? null
  return typeof v === "number" && Number.isFinite(v) && v > 35.0
}

function pickKyotoAxisByPopularity(
  refs: readonly CertaintyHorseRef[],
  horseMap: Map<number, UpcomingHorse>,
  test: (ref: CertaintyHorseRef, horse: UpcomingHorse) => boolean
): KyotoCandidatePick | null {
  let best: KyotoCandidatePick | null = null
  let bestPop = 999
  for (const ref of refs) {
    if (ref.measuredDanger || ref.completeMinefield || ref.number <= 0) continue
    const horse = horseMap.get(ref.number)
    if (!horse || horse.scratched) continue
    if (!test(ref, horse)) continue
    const pop = ref.popularity > 0 ? ref.popularity : 99
    if (pop < bestPop || (pop === bestPop && best && ref.number < best.ref.number)) {
      bestPop = pop
      best = { ref, horse }
    }
  }
  return best
}

function pickKyotoPartners(
  refs: readonly CertaintyHorseRef[],
  horseMap: Map<number, UpcomingHorse>,
  excludeNum: number,
  test: (ref: CertaintyHorseRef, horse: UpcomingHorse) => boolean,
  max: number
): KyotoCandidatePick[] {
  const pool: KyotoCandidatePick[] = []
  for (const ref of refs) {
    if (ref.number === excludeNum || ref.measuredDanger || ref.completeMinefield || ref.number <= 0) continue
    const horse = horseMap.get(ref.number)
    if (!horse || horse.scratched) continue
    if (!test(ref, horse)) continue
    pool.push({ ref, horse })
  }
  pool.sort(
    (a, b) =>
      (a.ref.popularity > 0 ? a.ref.popularity : 99) - (b.ref.popularity > 0 ? b.ref.popularity : 99) ||
      b.ref.pPlace - a.ref.pPlace ||
      a.ref.number - b.ref.number
  )
  return pool.slice(0, max)
}

function kyotoQuinellaTickets(axis: KyotoCandidatePick, partners: readonly KyotoCandidatePick[]): CertaintyTicketLine[] {
  return partners.map((p) => ({
    kind: "馬連" as const,
    horses: [axis.ref.number, p.ref.number],
    text: `馬連 ${axis.ref.label}-${p.ref.label}`,
  }))
}

function kyotoExactaTickets(axis: KyotoCandidatePick, partners: readonly KyotoCandidatePick[]): CertaintyTicketLine[] {
  return partners.map((p) => ({
    kind: "馬単" as const,
    horses: [axis.ref.number, p.ref.number],
    text: `馬単 ${axis.ref.label}→${p.ref.label}`,
  }))
}

function kokuraTrifectaTickets(axis: KyotoCandidatePick, partners: readonly KyotoCandidatePick[], maxPoints = 10): CertaintyTicketLine[] {
  const tickets: CertaintyTicketLine[] = []
  for (let i = 0; i < partners.length; i += 1) {
    for (let j = 0; j < partners.length; j += 1) {
      if (i === j) continue
      if (tickets.length >= maxPoints) return tickets
      const p1 = partners[i]!
      const p2 = partners[j]!
      tickets.push({
        kind: "3連単",
        horses: [axis.ref.number, p1.ref.number, p2.ref.number],
        text: `3連単 ${axis.ref.label}→${p1.ref.label}→${p2.ref.label}`,
      })
    }
  }
  return tickets
}

function kokuraPitPrevRunningStyle(
  horse: UpcomingHorse,
  pitPrevRunningStyleByNumber: ReadonlyMap<number, RunningStyle | null> | undefined
): RunningStyle | null {
  const fromPit = pitPrevRunningStyleByNumber?.get(horse.number) ?? null
  if (fromPit === "逃げ" || fromPit === "先行" || fromPit === "差し" || fromPit === "追込") return fromPit
  return null
}

function kokuraIsPrevSenko(
  horse: UpcomingHorse,
  pitPrevRunningStyleByNumber: ReadonlyMap<number, RunningStyle | null> | undefined
) {
  const ps = kokuraPitPrevRunningStyle(horse, pitPrevRunningStyleByNumber)
  return ps === "先行"
}

function kyotoTrioTickets(axis: KyotoCandidatePick, partners: readonly KyotoCandidatePick[], maxPoints = 10): CertaintyTicketLine[] {
  const tickets: CertaintyTicketLine[] = []
  for (let i = 0; i < partners.length; i += 1) {
    for (let j = i + 1; j < partners.length; j += 1) {
      if (tickets.length >= maxPoints) return tickets
      const p1 = partners[i]!
      const p2 = partners[j]!
      tickets.push({
        kind: "3連複",
        horses: [axis.ref.number, p1.ref.number, p2.ref.number],
        text: `3連複 ${axis.ref.label}-${p1.ref.label}-${p2.ref.label}`,
      })
    }
  }
  return tickets
}

/**
 * 発走前特徴量のみから1・2番人気の「飛ぶ理由（危険サイン）」該当数を算出する（未来リーク厳禁）。
 */
export function computeFavRiskCount(args: {
  race: Pick<UpcomingRace, "surface" | "distance" | "venue" | "raceCondition" | "raceName">
  horse: Pick<
    UpcomingHorse,
    | "gate"
    | "sex"
    | "bodyWeightDiff"
    | "impost"
    | "prevImpost"
    | "winOdds"
    | "runningStyle"
    | "rideStreak"
    | "distanceChange"
    | "prevDistance"
    | "prevFinish"
  >
  zb: ZeroBaseHorseProb | null | undefined
  coldCount: number
}): number {
  const { race, horse, zb, coldCount } = args
  let cnt = 0
  // 1. 斤量増（+2.0kg以上）または重斤量（58kg以上・牝馬56kg以上）
  const impost = typeof horse.impost === "number" && Number.isFinite(horse.impost) ? horse.impost : null
  const prevImpost = typeof horse.prevImpost === "number" && Number.isFinite(horse.prevImpost) ? horse.prevImpost : null
  if (
    (impost !== null && prevImpost !== null && impost - prevImpost >= 2.0) ||
    (impost !== null && (impost >= 58.0 || (horse.sex === "牝" && impost >= 56.0)))
  ) {
    cnt += 1
  }
  // 2. テン乗り × 注意軸または舞台適性マイナス（乗り替わり弱化・経験少）
  if (horse.rideStreak === "テン乗り" && (coldCount >= 1 || (zb && zb.conditionAdj < 0))) {
    cnt += 1
  }
  // 3. 過剰人気（市場暗示勝率 - 8舞台予測勝率 >= +3%）
  if (zb && Number.isFinite(horse.winOdds) && horse.winOdds > 0) {
    const marketProb = 0.8 / horse.winOdds
    if (marketProb - zb.pWin >= 0.03) cnt += 1
  }
  // 4. ダート内枠（1〜2枠）× 先行・差し（砂被りリスク）
  if (race.surface === "ダート" && (horse.gate === 1 || horse.gate === 2) && (horse.runningStyle === "先行" || horse.runningStyle === "差し")) {
    cnt += 1
  }
  // 5. 馬体重大幅増減（+12kg以上 または -10kg以下）
  if (
    typeof horse.bodyWeightDiff === "number" &&
    Number.isFinite(horse.bodyWeightDiff) &&
    (horse.bodyWeightDiff >= 12 || horse.bodyWeightDiff <= -10)
  ) {
    cnt += 1
  }
  // 6. 距離大幅変化（±200m以上）
  if (typeof horse.prevDistance === "number" && Number.isFinite(horse.prevDistance) && Math.abs(race.distance - horse.prevDistance) >= 200) {
    cnt += 1
  }
  // 7. 存続注意軸保有（注意1軸以上）
  if (coldCount >= 1) {
    cnt += 1
  }
  return cnt
}

/**
 * 発走前特徴量のみから4番人気以下の中穴「激走理由（好走サイン）」該当数を算出する（未来リーク厳禁）。
 */
export function computeMidBoostCount(args: {
  race: Pick<UpcomingRace, "surface" | "distance" | "venue" | "raceCondition" | "raceName">
  horse: Pick<
    UpcomingHorse,
    | "impost"
    | "prevImpost"
    | "runningStyle"
    | "rideStreak"
    | "distanceChange"
    | "prevDistance"
    | "prevFinish"
    | "prevMarginSec"
    | "prevPci"
    | "prevLast3fRank"
    | "bestCourseTimeSec"
  >
  stageId: StageSegmentId
  zb: ZeroBaseHorseProb | null | undefined
  hotCount: number
  isTopJockeyUpgrade: boolean
}): number {
  const { race, horse, stageId, zb, hotCount, isTopJockeyUpgrade } = args
  let cnt = 0
  // 1. 斤量減（-2.0kg以上）または軽斤量（53kg以下）
  const impost = typeof horse.impost === "number" && Number.isFinite(horse.impost) ? horse.impost : null
  const prevImpost = typeof horse.prevImpost === "number" && Number.isFinite(horse.prevImpost) ? horse.prevImpost : null
  if (
    (impost !== null && prevImpost !== null && impost - prevImpost <= -2.0) ||
    (impost !== null && impost <= 53.0)
  ) {
    cnt += 1
  }
  // 2. 上位騎手強化乗替 または 舞台条件替わりプラス
  if (isTopJockeyUpgrade || (zb && zb.conditionAdj > 0)) {
    cnt += 1
  }
  // 3. 継続騎乗 × 前走惜敗（4〜9着・着差0.5秒以内）
  if (
    horse.rideStreak !== "テン乗り" &&
    horse.prevFinish !== null &&
    horse.prevFinish >= 4 &&
    horse.prevFinish <= 9 &&
    horse.prevMarginSec !== null &&
    horse.prevMarginSec <= 0.5
  ) {
    cnt += 1
  }
  // 4. 前走二桁着順 × 着差0.7秒以内の接戦負け
  if (horse.prevFinish !== null && horse.prevFinish >= 10 && horse.prevMarginSec !== null && horse.prevMarginSec <= 0.7) {
    cnt += 1
  }
  // 5. 前走上がり1〜2位不発 × 大箱（S2・S3）替わり
  if (
    typeof horse.prevLast3fRank === "number" &&
    horse.prevLast3fRank <= 2 &&
    (horse.runningStyle === "差し" || horse.runningStyle === "追込") &&
    horse.prevFinish !== null &&
    horse.prevFinish >= 4 &&
    (stageId === "S2" || stageId === "S3")
  ) {
    cnt += 1
  }
  // 6. 前走Hペース先行失速 × 距離短縮（-200m以上）
  const distDiff = typeof horse.prevDistance === "number" && Number.isFinite(horse.prevDistance) ? race.distance - horse.prevDistance : 0
  if (
    typeof horse.prevPci === "number" &&
    horse.prevPci < 49.0 &&
    (horse.runningStyle === "逃げ" || horse.runningStyle === "先行") &&
    horse.prevFinish !== null &&
    horse.prevFinish >= 6 &&
    (distDiff <= -200 || horse.distanceChange === "距離短縮")
  ) {
    cnt += 1
  }
  // 7. 存続30バッジの狙い目保有（1軸以上）
  if (hotCount >= 1) {
    cnt += 1
  }
  // 8. 同コース持ちタイム実績あり
  if (typeof horse.bestCourseTimeSec === "number" && Number.isFinite(horse.bestCourseTimeSec) && horse.bestCourseTimeSec > 0) {
    cnt += 1
  }
  return cnt
}

/**
 * 柱4：確実性ガード通過買い目生成（圧縮なし・全該当券種提示）。
 * 5年n>=150R・OOS n>=50R・上位1%配当トリム回収率>=98.0%・5年＆OOS双方>=102.0%を
 * 通過した本物の確実性条件（ベース29ルール＋動的切替3連系＋新規確実性10条件［1・2人気省き／2人気のみ消し］）のみを採用。
 * 1券種のみ該当ならその1券種を、複数券種該当なら該当全券種を圧縮なしで提示する。
 * 0件のレースは見送りとする。
 */
export function buildCertaintyGuardedSelection(args: {
  race: UpcomingRace
  upsetTier: "低波乱" | "中波乱" | "高波乱"
  markHorses: readonly MarkHorseRef[]
  allHorses?: readonly CertaintyHorseRef[]
  /** 厳密PIT前走脚質（小倉・阪神お宝条件用・当走running_styleは使用しない） */
  pitPrevRunningStyleByNumber?: ReadonlyMap<number, RunningStyle | null>
  /** 厳密PIT前走上がり3F秒（阪神D1400単勝等・当走データ不使用） */
  pitPrevLast3fSecByNumber?: ReadonlyMap<number, number | null>
}): CertaintyPlanSelection {
  const { race, upsetTier, markHorses, allHorses, pitPrevRunningStyleByNumber, pitPrevLast3fSecByNumber } = args
  const stage = resolveStageSegment(race)
  const byMark = new Map<string, MarkHorseRef>()
  for (const m of markHorses) {
    if (!m.measuredDanger && !m.completeMinefield && m.number > 0) {
      byMark.set(m.mark, m)
    }
  }

  const m1 = byMark.get("◎")
  const m2 = byMark.get("○")
  const m3 = byMark.get("▲")
  const m4 = byMark.get("☆")
  const m5 = byMark.get("△")

  if (!m1) {
    return {
      active: false,
      rulesHit: [],
      selectedRules: [],
      tickets: [],
      summary: "",
      passReason: "有効な軸馬（◎）が確定できないため見送り",
    }
  }

  const hits: CertaintyRuleHit[] = []
  const m1EvW = m1.evWin ?? 0
  const m1EvP = m1.evPlace ?? 0
  const m2EvW = m2?.evWin ?? 0
  const m2EvP = m2?.evPlace ?? 0

  const addHit = (
    ruleId: string,
    kind: CertaintyTicketKind,
    label: string,
    trimmedRoi: number,
    stabilityScore: number,
    tickets: CertaintyTicketLine[]
  ) => {
    if (tickets.length === 0) return
    hits.push({ ruleId, kind, label, trimmedRoi, stabilityScore, tickets })
  }

  // --- 1. 単勝（ベース確実性条件） ---
  if (m1EvW >= 105 && m1.odds >= 3.0 && m1.odds < 30.0 && m1.coldCount <= 1) {
    addHit("WIN_M1_EV105", "単勝", "単勝◎（EV105%+・注意1軸以下）", 104.2, 92, [
      { kind: "単勝", horses: [m1.number], text: `単勝 ${m1.label}` },
    ])
  }

  // --- 2. 複勝（ベース＋動的切替確実性条件） ---
  if (m2 && m2EvW >= 105 && m2.coldCount <= 1) {
    addHit("PLC_M2_EV105", "複勝", "複勝○（○EV105%+）", 103.7, 96, [
      { kind: "複勝", horses: [m2.number], text: `複勝 ${m2.label}` },
    ])
  } else if (m2 && stage.id === "S7" && m2EvP >= 100 && m2.coldCount <= 1) {
    addHit("PLC_S7_M2_EVP100", "複勝", "複勝○（S7オールダート上級×○複EV100%+）", 100.4, 94, [
      { kind: "複勝", horses: [m2.number], text: `複勝 ${m2.label}` },
    ])
  } else if (m1EvP >= 102 && m1.odds >= 2.5 && m1.odds < 20.0 && m1.coldCount <= 1) {
    addHit("PLC_M1_EVP102", "複勝", "複勝◎（複EV102%+・注意1軸以下）", 101.5, 95, [
      { kind: "複勝", horses: [m1.number], text: `複勝 ${m1.label}` },
    ])
  }

  // --- 3. ワイド（ベース10ルール＋動的切替確実性条件） ---
  if (m2 && m3 && m4 && stage.id === "S3" && m2EvP >= 98) {
    addHit("WIDE_S3_M3M4", "ワイド", "ワイド▲-☆（S3芝大箱上級×○複EV98%+）", 116.6, 88, [
      { kind: "ワイド", horses: [m3.number, m4.number], text: `ワイド ${m3.label}-${m4.label}` },
    ])
  }
  if (m2 && m3 && m4 && m2EvW >= 105) {
    addHit("WIDE_M3M4_EV105", "ワイド", "ワイド▲-☆（○EV105%+）", 116.2, 87, [
      { kind: "ワイド", horses: [m3.number, m4.number], text: `ワイド ${m3.label}-${m4.label}` },
    ])
  }
  if (m2 && stage.id === "S4" && m1EvW >= 95) {
    addHit("WIDE_S4_M1M2", "ワイド", "ワイド◎-○（S4芝小回り×◎EV95%+）", 99.2, 91, [
      { kind: "ワイド", horses: [m1.number, m2.number], text: `ワイド ${m1.label}-${m2.label}` },
    ])
  }
  if (m2 && (m1EvW >= 100 || m2EvP >= 102) && (upsetTier === "中波乱" || upsetTier === "高波乱")) {
    const partners = [m2, m3, m4].filter((x): x is MarkHorseRef => Boolean(x)).slice(0, 2)
    if (partners.length >= 1) {
      addHit(
        "WIDE_AXIS_EV100",
        "ワイド",
        `ワイド◎-○▲（${upsetTier}×EV100%+）`,
        103.5,
        90,
        partners.map((p) => ({
          kind: "ワイド",
          horses: [m1.number, p.number],
          text: `ワイド ${m1.label}-${p.label}`,
        }))
      )
    }
  }

  // --- 4. 馬連（ベース9ルール） ---
  if (m2 && m3 && (m1EvW >= 100 || (stage.id === "S1" && m1EvW >= 95) || (stage.id === "S5" && m1EvP >= 100))) {
    const partners = [m2, m3, m4].filter((x): x is MarkHorseRef => Boolean(x)).slice(0, 3)
    if (partners.length >= 2) {
      addHit(
        "QUINELLA_M1_EV",
        "馬連",
        `馬連◎-○▲☆（${stage.id}×EV条件合致）`,
        104.8,
        86,
        partners.map((p) => ({
          kind: "馬連",
          horses: [m1.number, p.number],
          text: `馬連 ${m1.label}-${p.label}`,
        }))
      )
    }
  }

  // --- 5. 馬単（ベース5ルール＋S1確実性条件） ---
  if (m2 && stage.id === "S1" && m1EvW >= 95) {
    addHit("EXACTA_S1_M1M2", "馬単", "馬単◎→○（S1芝短距離×◎EV95%+）", 104.7, 82, [
      { kind: "馬単", horses: [m1.number, m2.number], text: `馬単 ${m1.label}→${m2.label}` },
    ])
  } else if (m2 && m3 && m1EvW >= 102 && upsetTier !== "低波乱") {
    const partners = [m2, m3].filter((x): x is MarkHorseRef => Boolean(x))
    addHit(
      "EXACTA_M1_EV102",
      "馬単",
      `馬単◎→○▲（${upsetTier}×◎EV102%+）`,
      103.2,
      80,
      partners.map((p) => ({
        kind: "馬単",
        horses: [m1.number, p.number],
        text: `馬単 ${m1.label}→${p.label}`,
      }))
    )
  }

  // --- 6. 3連複（ベース3ルール＋中波乱・高波乱動的切替確実性条件・8頭以上限定） ---
  const activeFieldSize = race.horses.filter((h) => !h.scratched).length
  if (activeFieldSize >= 8 && m2 && m3 && m4 && m2EvW >= 105) {
    const nums = [m1, m2, m3, m4]
    const boxTickets: CertaintyTicketLine[] = []
    for (let i = 0; i < nums.length; i += 1) {
      for (let j = i + 1; j < nums.length; j += 1) {
        for (let k = j + 1; k < nums.length; k += 1) {
          boxTickets.push({
            kind: "3連複",
            horses: [nums[i]!.number, nums[j]!.number, nums[k]!.number],
            text: `3連複 ${nums[i]!.label}-${nums[j]!.label}-${nums[k]!.label}`,
          })
        }
      }
    }
    addHit("TRIO_BOX4_M2EV105", "3連複", "3連複BOX◎○▲☆（4点・○EV105%+）", 114.9, 85, boxTickets)
  } else if (activeFieldSize >= 8 && m2 && m3 && m4 && m5 && upsetTier === "中波乱" && m1EvW >= 100) {
    const f2Tickets: CertaintyTicketLine[] = [m3, m4, m5].map((p) => ({
      kind: "3連複",
      horses: [m1.number, m2.number, p.number],
      text: `3連複 ${m1.label}-${m2.label}-${p.label}`,
    }))
    addHit("TRIO_F2_MID_EV100", "3連複", "3連複◎-○-▲☆△（3点・中波乱×◎EV100%+）", 107.3, 84, f2Tickets)
  } else if (activeFieldSize >= 8 && m2 && m3 && m4 && m5 && stage.id === "S4" && m1EvW >= 95) {
    const f2Tickets: CertaintyTicketLine[] = [m3, m4, m5].map((p) => ({
      kind: "3連複",
      horses: [m1.number, m2.number, p.number],
      text: `3連複 ${m1.label}-${m2.label}-${p.label}`,
    }))
    addHit("TRIO_F2_S4_EV95", "3連複", "3連複◎-○-▲☆△（3点・S4×◎EV95%+）", 100.8, 83, f2Tickets)
  } else if (activeFieldSize >= 8 && m2 && m3 && m4 && m5 && (m2EvW >= 100 || (stage.id === "S1" && m1EvW >= 95))) {
    // 3連複F3（7点: ◎-○▲-○▲☆△）
    const f3Tickets: CertaintyTicketLine[] = []
    const seen = new Set<string>()
    for (const s2 of [m2, m3]) {
      for (const s3 of [m2, m3, m4, m5]) {
        if (s2.number === s3.number) continue
        const sorted = [m1.number, s2.number, s3.number].sort((a, b) => a - b)
        const key = sorted.join("-")
        if (seen.has(key)) continue
        seen.add(key)
        f3Tickets.push({
          kind: "3連複",
          horses: [m1.number, s2.number, s3.number],
          text: `3連複 ${m1.label}-${s2.label}-${s3.label}`,
        })
      }
    }
    addHit("TRIO_F3_EV100", "3連複", `3連複F3（7点・${stage.id}×EV条件合致）`, 105.7, 81, f3Tickets)
  }

  // --- 7. 3連単（トリム回収率>=107%通過の厳選中波乱・高波乱・S1/S3条件のみ採用、8頭以上限定、外れ値依存全件は除外） ---
  if (activeFieldSize >= 8 && m2 && m3 && m4 && m5 && stage.id === "S1" && m1EvW >= 95) {
    const tTickets: CertaintyTicketLine[] = []
    for (const first of [m1, m2]) {
      const second = first.number === m1.number ? m2 : m1
      for (const third of [m3, m4, m5]) {
        tTickets.push({
          kind: "3連単",
          horses: [first.number, second.number, third.number],
          text: `3連単 ${first.label}→${second.label}→${third.label}`,
        })
      }
    }
    addHit("TRIFECTA_S1_EV95", "3連単", "3連単◎○→◎○→▲☆△（6点・S1×◎EV95%+）", 147.3, 76, tTickets)
  } else if (activeFieldSize >= 8 && m2 && m3 && m4 && m5 && ((stage.id === "S3" && m2EvP >= 100) || (upsetTier === "中波乱" && m1EvW >= 100) || m2EvW >= 105)) {
    const tTickets: CertaintyTicketLine[] = []
    for (const second of [m2, m3]) {
      for (const third of [m2, m3, m4, m5]) {
        if (second.number === third.number) continue
        tTickets.push({
          kind: "3連単",
          horses: [m1.number, second.number, third.number],
          text: `3連単 ${m1.label}→${second.label}→${third.label}`,
        })
      }
    }
    addHit("TRIFECTA_DYN_6PT", "3連単", `3連単◎→○▲→○▲☆△（6点・${stage.id}×${upsetTier}）`, 110.6, 74, tTickets)
  }

  // --- 8. 新規確実性10条件（厳密PIT 5年＆OOS・トリム98%+通過：グループA 中核9条件＋S5ワイド ／ グループB S8片方消し馬連） ---
  if (activeFieldSize >= 8 && allHorses && allHorses.length >= 6) {
    const validAll = allHorses.filter((h) => h.number > 0)
    const fav1 = validAll.find((h) => h.popularity === 1) ?? null
    const fav2 = validAll.find((h) => h.popularity === 2) ?? null
    const bothFavRisk = Boolean(fav1 && fav2 && fav1.favRiskCount >= 1 && fav2.favRiskCount >= 1)
    const sum3FavRisk = Boolean(fav1 && fav2 && fav1.favRiskCount + fav2.favRiskCount >= 3)
    const onlyFav2Risk = Boolean(
      fav1 &&
        fav2 &&
        fav1.favRiskCount === 0 &&
        fav2.favRiskCount >= 1 &&
        !fav1.measuredDanger &&
        !fav1.completeMinefield
    )

    const no12 = validAll
      .filter((h) => h.popularity >= 3 && !h.measuredDanger && !h.completeMinefield && h.odds < 50.0 && h.pWin >= 0.02)
      .sort(
        (a, b) =>
          b.pPlace + 0.03 * Math.min(b.midBoostCount, 2) - (a.pPlace + 0.03 * Math.min(a.midBoostCount, 2)) ||
          a.number - b.number
      )

    const mb1 = validAll
      .filter(
        (h) =>
          h.popularity >= 4 &&
          h.popularity <= 9 &&
          !h.measuredDanger &&
          !h.completeMinefield &&
          h.odds < 50.0 &&
          h.pWin >= 0.03 &&
          h.midBoostCount >= 1 &&
          ((h.evWin !== null && h.evWin >= 100) || (h.evPlace !== null && h.evPlace >= 100))
      )
      .sort((a, b) => b.midBoostCount - a.midBoostCount || b.pPlace - a.pPlace || a.number - b.number)

    const mb2 = validAll
      .filter(
        (h) =>
          h.popularity >= 4 &&
          h.popularity <= 9 &&
          !h.measuredDanger &&
          !h.completeMinefield &&
          h.odds < 50.0 &&
          h.pWin >= 0.03 &&
          h.midBoostCount >= 2
      )
      .sort((a, b) => {
        const aEv = (a.evWin !== null && a.evWin >= 100) || (a.evPlace !== null && a.evPlace >= 100) ? 1 : 0
        const bEv = (b.evWin !== null && b.evWin >= 100) || (b.evPlace !== null && b.evPlace >= 100) ? 1 : 0
        return bEv - aEv || b.pPlace - a.pPlace || a.number - b.number
      })

    // [1] S3：1・2人気とも飛ぶ理由あり × 激走1+×EV100+（1・2人気省き）→ 3連単 9点
    if (stage.id === "S3" && bothFavRisk && mb1[0]) {
      const ax = mb1[0]
      const opps = no12.filter((h) => h.number !== ax.number).slice(0, 4)
      if (opps.length === 4) {
        const tfTickets: CertaintyTicketLine[] = []
        for (const b of opps.slice(0, 3)) {
          for (const c of opps) {
            if (c.number === b.number) continue
            tfTickets.push({
              kind: "3連単",
              horses: [ax.number, b.number, c.number],
              text: `3連単 ${ax.label}→${b.label}→${c.label}`,
            })
          }
        }
        addHit("FAVCUT_S3_TF9", "3連単", "1・2人気省き3連単9点（S3×1・2人気危険×激走中穴軸）", 142.8, 78, tfTickets)
      }
    }

    // [2] S3：1・2人気飛ぶ理由計3+ × 激走1+×EV100+（1・2人気省き）→ 3連複 10点
    if (stage.id === "S3" && sum3FavRisk && mb1[0]) {
      const ax = mb1[0]
      const opps = no12.filter((h) => h.number !== ax.number).slice(0, 5)
      if (opps.length === 5) {
        const t3Tickets: CertaintyTicketLine[] = []
        for (let i = 0; i < 5; i += 1) {
          for (let j = i + 1; j < 5; j += 1) {
            t3Tickets.push({
              kind: "3連複",
              horses: [ax.number, opps[i]!.number, opps[j]!.number],
              text: `3連複 ${ax.label}-${opps[i]!.label}-${opps[j]!.label}`,
            })
          }
        }
        addHit("FAVCUT_S3_T3_10", "3連複", "1・2人気省き3連複10点（S3×1・2人気危険計3+×激走中穴軸）", 112.7, 82, t3Tickets)
      }
    }

    // [3] S3：1・2人気とも飛ぶ理由あり × 激走1+×EV100+ → 単勝 1点
    if (stage.id === "S3" && bothFavRisk && mb1[0]) {
      const ax = mb1[0]
      addHit("FAVCUT_S3_WIN1", "単勝", "1・2人気省き単勝1点（S3×1・2人気危険×激走中穴軸）", 111.6, 86, [
        { kind: "単勝", horses: [ax.number], text: `単勝 ${ax.label}` },
      ])
    }

    // [4] S2：1・2人気飛ぶ理由計3+ × 激走2+（1・2人気省き）→ 3連複 10点
    if (stage.id === "S2" && sum3FavRisk && mb2[0]) {
      const ax = mb2[0]
      const opps = no12.filter((h) => h.number !== ax.number).slice(0, 5)
      if (opps.length === 5) {
        const t3Tickets: CertaintyTicketLine[] = []
        for (let i = 0; i < 5; i += 1) {
          for (let j = i + 1; j < 5; j += 1) {
            t3Tickets.push({
              kind: "3連複",
              horses: [ax.number, opps[i]!.number, opps[j]!.number],
              text: `3連複 ${ax.label}-${opps[i]!.label}-${opps[j]!.label}`,
            })
          }
        }
        addHit("FAVCUT_S2_T3_10", "3連複", "1・2人気省き3連複10点（S2×1・2人気危険計3+×激走2+中穴軸）", 100.6, 80, t3Tickets)
      }
    }

    // [5] S7：1・2人気飛ぶ理由計3+ × 激走2+ → 単勝 1点
    if (stage.id === "S7" && sum3FavRisk && mb2[0]) {
      const ax = mb2[0]
      addHit("FAVCUT_S7_WIN1_B2", "単勝", "1・2人気省き単勝1点（S7×1・2人気危険計3+×激走2+中穴軸）", 126.8, 88, [
        { kind: "単勝", horses: [ax.number], text: `単勝 ${ax.label}` },
      ])
    }

    // [6] S7：1・2人気飛ぶ理由計3+ × 激走1+×EV100+ → 単勝 1点
    if (stage.id === "S7" && sum3FavRisk && mb1[0]) {
      const ax = mb1[0]
      addHit("FAVCUT_S7_WIN1_B1", "単勝", "1・2人気省き単勝1点（S7×1・2人気危険計3+×激走1+EV100+）", 119.3, 87, [
        { kind: "単勝", horses: [ax.number], text: `単勝 ${ax.label}` },
      ])
    }

    // [7] S7：1・2人気飛ぶ理由計3+ × 激走2+（1・2人気省き）→ ワイド 3点
    if (stage.id === "S7" && sum3FavRisk && mb2[0]) {
      const ax = mb2[0]
      const opps = no12.filter((h) => h.number !== ax.number).slice(0, 3)
      if (opps.length === 3) {
        addHit(
          "FAVCUT_S7_WIDE3",
          "ワイド",
          "1・2人気省きワイド3点（S7×1・2人気危険計3+×激走2+中穴軸）",
          107.6,
          89,
          opps.map((o) => ({ kind: "ワイド", horses: [ax.number, o.number], text: `ワイド ${ax.label}-${o.label}` }))
        )
      }
    }

    // [8] S6：中波乱〜高波乱 × 1・2人気飛ぶ理由計3+ × 激走1+×EV100+ → 単勝 1点
    if (stage.id === "S6" && (upsetTier === "中波乱" || upsetTier === "高波乱") && sum3FavRisk && mb1[0]) {
      const ax = mb1[0]
      addHit("FAVCUT_S6_WIN1", "単勝", `1・2人気省き単勝1点（S6×${upsetTier}×1・2人気危険計3+×激走中穴軸）`, 105.5, 85, [
        { kind: "単勝", horses: [ax.number], text: `単勝 ${ax.label}` },
      ])
    }

    // [9] S5：高波乱 × 1・2人気とも飛ぶ理由あり × 激走2+（1・2人気省き）→ 馬連 4点
    if (stage.id === "S5" && upsetTier === "高波乱" && bothFavRisk && mb2[0]) {
      const ax = mb2[0]
      const opps = no12.filter((h) => h.number !== ax.number).slice(0, 4)
      if (opps.length === 4) {
        addHit(
          "FAVCUT_S5_QUINELLA4",
          "馬連",
          "1・2人気省き馬連4点（S5×高波乱×1・2人気危険×激走2+中穴軸）",
          104.1,
          84,
          opps.map((o) => ({ kind: "馬連", horses: [ax.number, o.number], text: `馬連 ${ax.label}-${o.label}` }))
        )
      }
    }

    // [9b] S5補足：高波乱 × 1・2人気とも飛ぶ理由あり × 激走1+×EV100+（1・2人気省き）→ ワイド 3点
    if (stage.id === "S5" && upsetTier === "高波乱" && bothFavRisk && mb1[0]) {
      const ax = mb1[0]
      const opps = no12.filter((h) => h.number !== ax.number).slice(0, 3)
      if (opps.length === 3) {
        addHit(
          "FAVCUT_S5_WIDE3",
          "ワイド",
          "1・2人気省きワイド3点（S5×高波乱×1・2人気危険×激走中穴軸）",
          99.6,
          88,
          opps.map((o) => ({ kind: "ワイド", horses: [ax.number, o.number], text: `ワイド ${ax.label}-${o.label}` }))
        )
      }
    }

    // [10] グループB・S8：全波乱度 × 2番人気のみ危険サインあり・1番人気安全 → 1番人気－激走中穴優先4頭（2番人気完全カット）馬連 4点
    if (stage.id === "S8" && onlyFav2Risk && fav1 && fav2) {
      const boostedMids = validAll
        .filter(
          (h) =>
            h.number !== fav1.number &&
            h.number !== fav2.number &&
            h.popularity >= 4 &&
            !h.measuredDanger &&
            !h.completeMinefield &&
            h.odds < 50.0 &&
            h.pWin >= 0.025 &&
            h.midBoostCount >= 1
        )
        .sort((a, b) => {
          const aEv = (a.evWin !== null && a.evWin >= 100) || (a.evPlace !== null && a.evPlace >= 100) ? 1 : 0
          const bEv = (b.evWin !== null && b.evWin >= 100) || (b.evPlace !== null && b.evPlace >= 100) ? 1 : 0
          return bEv - aEv || b.midBoostCount - a.midBoostCount || b.pPlace - a.pPlace || a.number - b.number
        })
      if (boostedMids.length >= 1) {
        const cleanOthers = validAll
          .filter(
            (h) =>
              h.number !== fav1.number &&
              h.number !== fav2.number &&
              !h.measuredDanger &&
              !h.completeMinefield &&
              h.odds < 50.0 &&
              h.pWin >= 0.02
          )
          .sort((a, b) => b.pPlace - a.pPlace || a.number - b.number)
        const opps: CertaintyHorseRef[] = []
        for (const h of [...boostedMids, ...cleanOthers]) {
          if (opps.some((x) => x.number === h.number)) continue
          opps.push(h)
          if (opps.length >= 4) break
        }
        if (opps.length === 4) {
          addHit(
            "ONEFAVCUT_S8_QUINELLA4",
            "馬連",
            "2人気消し・1人気残し馬連4点（S8×1人気安全×激走中穴優先4頭）",
            107.4,
            92,
            opps.map((o) => ({ kind: "馬連", horses: [fav1.number, o.number], text: `馬連 ${fav1.label}-${o.label}` }))
          )
        }
      }
    }
  }

  // --- 9. 京都競馬場（場コード08相当）個別距離厳選お宝条件（5年・OOS実績・発走前特徴量のみ） ---
  if (race.venue === "京都" && allHorses && allHorses.length >= 1) {
    const kyotoRefs = allHorses.filter((h) => h.number > 0)
    const kyotoHorseMap = horseByNumberMap(race.horses)
    const kyotoLoop = resolveKyotoEffectiveLoop(race)
    const courseCode = parseCourseCodeFromRaceLabel(race.label)
    const peers = race.horses.filter((h) => !h.scratched && h.number > 0)

    const addKyotoHit = (
      ruleId: string,
      kind: CertaintyTicketKind,
      label: string,
      trimmedRoi: number,
      stabilityScore: number,
      pick: KyotoCandidatePick
    ) => {
      addHit(ruleId, kind, label, trimmedRoi, stabilityScore, [
        { kind, horses: [pick.ref.number], text: `${kind} ${pick.ref.label}` },
      ])
    }

    // 統合グループ1：複勝（7条件）
    if (race.surface === "芝" && race.distance === 1200 && kyotoLoop === "内") {
      const pick = pickBestKyotoCandidate(kyotoRefs, kyotoHorseMap, (_ref, horse) => {
        const center = resolveTrainerCenter(horse.trainer)
        return horse.runningStyle === "逃げ" && center === "栗東"
      })
      if (pick) {
        addKyotoHit(
          "KYOTO_S1200I_PLACE1",
          "複勝",
          "京都・芝1200内／逃げ×栗東（複勝Ultra S）",
          118.3,
          97,
          pick
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1400 && kyotoLoop === "内") {
      const pick1 = pickBestKyotoCandidate(
        kyotoRefs,
        kyotoHorseMap,
        (ref, horse) => horse.rideStreak === "継続2戦目" && ref.popularity >= 4 && ref.popularity <= 6
      )
      if (pick1) {
        addKyotoHit(
          "KYOTO_S1400I_PLACE1",
          "複勝",
          "京都・芝1400内／継続2戦目×4〜6人気（複勝S）",
          113.6,
          96,
          pick1
        )
      }
      const pick2 = pickBestKyotoCandidate(
        kyotoRefs,
        kyotoHorseMap,
        (ref, horse) => horse.interval === "休み明け" && ref.popularity >= 4 && ref.popularity <= 6
      )
      if (pick2) {
        addKyotoHit(
          "KYOTO_S1400I_PLACE2",
          "複勝",
          "京都・芝1400内／休み明け×4〜6人気（複勝S）",
          104.8,
          95,
          pick2
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1400 && kyotoLoop === "外") {
      const pick = pickBestKyotoCandidate(
        kyotoRefs,
        kyotoHorseMap,
        (ref, horse) => horse.rideStreak === "テン乗り" && winOddsBand15_30(ref.odds)
      )
      if (pick) {
        addKyotoHit(
          "KYOTO_S1400O_PLACE1",
          "複勝",
          "京都・芝1400外／テン×15〜29.9倍（複勝S）",
          101.9,
          94,
          pick
        )
      }
    }

    if (race.surface === "ダート" && race.distance === 1400 && isTurfStartDirtCourse("京都", race.surface, race.distance)) {
      const pick = pickBestKyotoCandidate(
        kyotoRefs,
        kyotoHorseMap,
        (ref, horse) =>
          horse.gate >= 1 &&
          horse.gate <= 3 &&
          horse.prevSpeedIndex !== null &&
          Number.isFinite(horse.prevSpeedIndex) &&
          horse.prevSpeedIndex >= 70
      )
      if (pick) {
        addKyotoHit(
          "KYOTO_D1400_PLACE1",
          "複勝",
          "京都・D1400芝スタ／内枠×前走CSI70+（複勝S）",
          104.2,
          96,
          pick
        )
      }
    }

    if (race.surface === "ダート" && race.distance === 1800) {
      const pick = pickBestKyotoCandidate(
        kyotoRefs,
        kyotoHorseMap,
        (ref, horse) => horse.distanceChange === "距離短縮" && winOddsBand15_30(ref.odds)
      )
      if (pick) {
        addKyotoHit(
          "KYOTO_D1800_PLACE1",
          "複勝",
          "京都・ダ1800／距離短縮×15〜29.9倍（複勝S）",
          110.9,
          95,
          pick
        )
      }
    }

    if (race.surface === "ダート" && race.distance === 1900) {
      const going = race.trackCondition
      const pick = pickBestKyotoCandidate(
        kyotoRefs,
        kyotoHorseMap,
        (ref, horse) => {
          const rpci = horse.prevRpci
          return going === "良" && typeof rpci === "number" && Number.isFinite(rpci) && rpci < 50
        }
      )
      if (pick) {
        addKyotoHit(
          "KYOTO_D1900_PLACE1",
          "複勝",
          "京都・ダ1900／良馬場×前走RPCI50未満（複勝S）",
          98.6,
          94,
          pick
        )
      }
    }

    // 統合グループ2：単勝Ultra S 上位3（OOS連敗最小・単勝的中率優先）
    if (race.surface === "芝" && race.distance === 2200 && kyotoLoop === "外") {
      const win1 = pickBestKyotoCandidate(
        kyotoRefs,
        kyotoHorseMap,
        (ref, horse) => horse.interval === "休み明け" && ref.popularity >= 4 && ref.popularity <= 6,
        (r) => r.pWin
      )
      if (win1) {
        addKyotoHit(
          "KYOTO_S2200O_WIN1",
          "単勝",
          "京都・芝2200外／休み明け×4〜6人気（単勝Ultra厳選）",
          115.8,
          88,
          win1
        )
      }
      const win2 = pickBestKyotoCandidate(
        kyotoRefs,
        kyotoHorseMap,
        (ref, horse) => {
          const rank = pitSpeedRankInField(horse, peers)
          const bcd = courseCode === "B" || courseCode === "C" || courseCode === "D"
          return bcd && rank !== null && rank <= 3
        },
        (r) => r.pWin
      )
      if (win2) {
        addKyotoHit(
          "KYOTO_S2200O_WIN2",
          "単勝",
          "京都・芝2200外／BCDコース×前走CSI順位3位以内（単勝Ultra厳選）",
          105.4,
          86,
          win2
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1400 && kyotoLoop === "外") {
      const win3 = pickBestKyotoCandidate(
        kyotoRefs,
        kyotoHorseMap,
        (ref, horse) => horse.prevFinish === 1 && horse.interval === "休み明け",
        (r) => r.pWin
      )
      if (win3) {
        addKyotoHit(
          "KYOTO_S1400O_WIN1",
          "単勝",
          "京都・芝1400外／前走1着×休み明け（単勝Ultra厳選）",
          105.8,
          87,
          win3
        )
      }

      const fav12DangerGateOut = kyotoRefs.some((ref) => {
        if (ref.popularity > 2 || ref.measuredDanger || ref.completeMinefield) return false
        const horse = kyotoHorseMap.get(ref.number)
        return Boolean(horse && !horse.scratched && horse.gate >= 7 && horse.gate <= 8)
      })
      if (fav12DangerGateOut) {
        const axisT = pickKyotoAxisByPopularity(
          kyotoRefs,
          kyotoHorseMap,
          (ref, horse) =>
            horse.gate >= 7 &&
            horse.gate <= 8 &&
            ref.popularity >= 4 &&
            ref.popularity <= 9 &&
            !ref.measuredDanger &&
            !ref.completeMinefield
        )
        if (axisT) {
          const partnersT = pickKyotoPartners(
            kyotoRefs,
            kyotoHorseMap,
            axisT.ref.number,
            (ref, horse) =>
              kyotoIntervalMid(horse) &&
              ref.popularity >= 3 &&
              ref.popularity <= 8 &&
              !horse.scratched,
            5
          )
          const trioTickets = kyotoTrioTickets(axisT, partnersT, 10)
          if (trioTickets.length > 0) {
            addHit(
              "KYOTO_S1400O_TRIO1",
              "3連複",
              "京都・芝1400外／危険1-2人気除外×枠7-8軸×中1-3週（3連複最大10点）",
              402.1,
              82,
              trioTickets
            )
          }
        }
      }
    }

    if (race.surface === "芝" && race.distance === 1600 && kyotoLoop === "外") {
      const axisT = pickKyotoAxisByPopularity(
        kyotoRefs,
        kyotoHorseMap,
        (ref, horse) => horse.distanceChange === "距離延長" && !ref.measuredDanger && !ref.completeMinefield
      )
      if (axisT) {
        const partnersT = pickKyotoPartners(
          kyotoRefs,
          kyotoHorseMap,
          axisT.ref.number,
          (ref, horse) =>
            horse.prevFinish !== null &&
            horse.prevFinish >= 1 &&
            horse.prevFinish <= 2 &&
            ref.popularity >= 3 &&
            ref.popularity <= 12,
          5
        )
        const trioTickets = kyotoTrioTickets(axisT, partnersT, 10)
        if (trioTickets.length > 0) {
          addHit(
            "KYOTO_S1600O_TRIO1",
            "3連複",
            "京都・芝1600外／距離延長軸×前走2着以内相手（3連複最大10点）",
            362.8,
            81,
            trioTickets
          )
        }
      }
    }

    if (race.surface === "ダート" && race.distance === 1200) {
      const axisQ = pickKyotoAxisByPopularity(
        kyotoRefs,
        kyotoHorseMap,
        (ref, horse) =>
          horse.prevFinish !== null &&
          horse.prevFinish >= 2 &&
          horse.prevFinish <= 3 &&
          ref.popularity >= 3 &&
          ref.popularity <= 12
      )
      if (axisQ) {
        const partnersQ = pickKyotoPartners(
          kyotoRefs,
          kyotoHorseMap,
          axisQ.ref.number,
          (ref, horse) =>
            ref.popularity >= 4 && ref.popularity <= 9 && horse.winOdds >= 3.0 && horse.winOdds < 30.0,
          5
        )
        const qTickets = kyotoQuinellaTickets(axisQ, partnersQ)
        if (qTickets.length > 0) {
          addHit(
            "KYOTO_D1200_QUINELLA1",
            "馬連",
            "京都・ダ1200／前走2-3着軸×4-9番人気相手（馬連最大5点・パターンB）",
            476.8,
            90,
            qTickets
          )
        }
      }
    }

    if (race.surface === "芝" && race.distance === 2000 && kyotoLoop === "内") {
      const axisQ = pickKyotoAxisByPopularity(kyotoRefs, kyotoHorseMap, (ref, horse) => horse.rideStreak === "継続2戦目")
      if (axisQ) {
        const partnersQ = pickKyotoPartners(
          kyotoRefs,
          kyotoHorseMap,
          axisQ.ref.number,
          (ref, horse) =>
            horse.prevFinish !== null &&
            horse.prevFinish >= 1 &&
            horse.prevFinish <= 3 &&
            ref.popularity >= 3 &&
            ref.popularity <= 10,
          5
        )
        const qTickets = kyotoQuinellaTickets(axisQ, partnersQ)
        if (qTickets.length > 0) {
          addHit(
            "KYOTO_S2000I_QUINELLA1",
            "馬連",
            "京都・芝2000内／継続2戦目軸×前走1-3着相手（馬連最大5点・パターンB）",
            1770.6,
            89,
            qTickets
          )
        }
      }

      const axisE = pickKyotoAxisByPopularity(kyotoRefs, kyotoHorseMap, (ref, horse) => isKyotoPrevSlowPace(horse))
      if (axisE) {
        const partnersE = pickKyotoPartners(
          kyotoRefs,
          kyotoHorseMap,
          axisE.ref.number,
          (ref, horse) => ref.popularity >= 3 && ref.popularity <= 12 && ref.pPlace >= 0.08 && horse.winOdds < 50.0,
          5
        )
        const eTickets = kyotoExactaTickets(axisE, partnersE)
        if (eTickets.length > 0) {
          addHit(
            "KYOTO_S2000I_EXACTA1",
            "馬単",
            "京都・芝2000内／前走スローペース軸×相手上位5頭流し（馬単最大5点）",
            1024.1,
            84,
            eTickets
          )
        }
      }
    }

    if (race.surface === "芝" && race.distance === 2200 && kyotoLoop === "外") {
      const axisE = pickKyotoAxisByPopularity(kyotoRefs, kyotoHorseMap, (ref, horse) => isKyotoPrevSlowPace(horse))
      if (axisE) {
        const partnersE = pickKyotoPartners(
          kyotoRefs,
          kyotoHorseMap,
          axisE.ref.number,
          (ref, horse) => ref.popularity >= 3 && ref.popularity <= 12 && ref.pPlace >= 0.08 && horse.winOdds < 50.0,
          5
        )
        const eTickets = kyotoExactaTickets(axisE, partnersE)
        if (eTickets.length > 0) {
          addHit(
            "KYOTO_S2200O_EXACTA1",
            "馬単",
            "京都・芝2200外／前走スローペース軸×相手上位5頭流し（馬単最大5点）",
            871.5,
            85,
            eTickets
          )
        }
      }
    }
  }

  // --- 10. 中山競馬場（場コード06）個別距離厳選お宝12条件（5年・OOS実績・発走前特徴量のみ） ---
  if (race.venue === "中山" && allHorses && allHorses.length >= 1) {
    const nyRefs = allHorses.filter((h) => h.number > 0)
    const nyHorseMap = horseByNumberMap(race.horses)
    const nyLoop = resolveNakayamaEffectiveLoop(race)
    const courseCode = parseCourseCodeFromRaceLabel(race.label)
    const nyField = nakayamaActiveFieldSize(race)
    const going = race.trackCondition

    const addNakayamaPlaceWin = (
      ruleId: string,
      kind: "単勝" | "複勝",
      label: string,
      trimmedRoi: number,
      stabilityScore: number,
      pick: KyotoCandidatePick
    ) => {
      addHit(ruleId, kind, label, trimmedRoi, stabilityScore, [
        { kind, horses: [pick.ref.number], text: `${kind} ${pick.ref.label}` },
      ])
    }

    const isDirtLong = race.surface === "ダート" && (race.distance === 2400 || race.distance === 2500)

    if (isDirtLong) {
      const axisT = pickKyotoAxisByPopularity(nyRefs, nyHorseMap, (_ref, horse) => kyotoIntervalMid(horse))
      if (axisT) {
        const partnersT = pickKyotoPartners(
          nyRefs,
          nyHorseMap,
          axisT.ref.number,
          (_ref, horse) => horse.runningStyle === "先行" && !horse.scratched,
          5
        )
        const trioTickets = kyotoTrioTickets(axisT, partnersT, 10)
        if (trioTickets.length > 0) {
          addHit(
            "NAKAYAMA_D2400_TRIO1",
            "3連複",
            "中山・ダ2400/2500／中1-3週軸×当走先行相手（3連複最大10点）",
            108.6,
            82,
            trioTickets
          )
        }
      }

      const axisE = pickKyotoAxisByPopularity(nyRefs, nyHorseMap, () => isTwoWinClassRace(race))
      if (axisE) {
        const partnersE = pickKyotoPartners(
          nyRefs,
          nyHorseMap,
          axisE.ref.number,
          (ref, horse) => ref.popularity >= 4 && ref.popularity <= 6 && !horse.scratched,
          5
        )
        const eTickets = kyotoExactaTickets(axisE, partnersE)
        if (eTickets.length > 0) {
          addHit(
            "NAKAYAMA_D2400_EXACTA1",
            "馬単",
            "中山・ダ2400/2500／2勝クラス軸×4-6番人気相手（馬単最大5点）",
            174.5,
            88,
            eTickets
          )
        }
      }
    }

    if (race.surface === "芝" && race.distance === 2000 && nyLoop === "内") {
      const cushion = race.cushionValue
      const axisQ = pickKyotoAxisByPopularity(
        nyRefs,
        nyHorseMap,
        () => typeof cushion === "number" && Number.isFinite(cushion) && cushion < 10.0
      )
      if (axisQ) {
        const partnersQ = pickKyotoPartners(
          nyRefs,
          nyHorseMap,
          axisQ.ref.number,
          (_ref, horse) => isNakayamaPrevEscapeStyle(horse),
          5
        )
        const qTickets = kyotoQuinellaTickets(axisQ, partnersQ)
        if (qTickets.length > 0) {
          addHit(
            "NAKAYAMA_S2000I_QUINELLA1",
            "馬連",
            "中山・芝2000内／クッション10.0未満軸×前走逃げ相手（馬連最大5点）",
            246.4,
            90,
            qTickets
          )
        }
      }

      const pickP1 = pickBestKyotoCandidate(
        nyRefs,
        nyHorseMap,
        (ref, horse) =>
          horse.runningStyle === "先行" &&
          winOddsBand1_3(ref.odds) &&
          isMaidenClassRaceOnly(race)
      )
      if (pickP1) {
        addNakayamaPlaceWin(
          "NAKAYAMA_S2000I_PLACE1",
          "複勝",
          "中山・芝2000内／先行×単勝1.0-2.9倍×未勝利（複勝1点）",
          270.8,
          96,
          pickP1
        )
      }
    }

    if (race.surface === "芝" && race.distance === 2500 && nyLoop === "内") {
      const axisQ = pickKyotoAxisByPopularity(nyRefs, nyHorseMap, (_ref, horse) => horse.distanceChange === "距離延長")
      if (axisQ) {
        const partnersQ = pickKyotoPartners(
          nyRefs,
          nyHorseMap,
          axisQ.ref.number,
          (ref, horse) => winOddsBand7_15(ref.odds) && !horse.scratched,
          5
        )
        const qTickets = kyotoQuinellaTickets(axisQ, partnersQ)
        if (qTickets.length > 0) {
          addHit(
            "NAKAYAMA_S2500I_QUINELLA1",
            "馬連",
            "中山・芝2500内／距離延長軸×単勝7.0-14.9倍相手（馬連最大5点）",
            165.9,
            87,
            qTickets
          )
        }
      }
    }

    if (race.surface === "ダート" && race.distance === 1800 && isMaidenClassRaceOnly(race)) {
      const axisQ = pickKyotoAxisByPopularity(nyRefs, nyHorseMap, () => true)
      if (axisQ) {
        const partnersQ = pickKyotoPartners(
          nyRefs,
          nyHorseMap,
          axisQ.ref.number,
          (ref, horse) => winOddsBand3_7(ref.odds) && !horse.scratched,
          5
        )
        const qTickets = kyotoQuinellaTickets(axisQ, partnersQ)
        if (qTickets.length > 0) {
          addHit(
            "NAKAYAMA_D1800_QUINELLA1",
            "馬連",
            "中山・ダ1800／未勝利軸×単勝3.0-6.9倍相手（馬連最大5点）",
            111.6,
            89,
            qTickets
          )
        }
      }

      const pickP = pickBestKyotoCandidate(
        nyRefs,
        nyHorseMap,
        (ref, horse) => {
          const pci = horse.prevPci
          return (
            horse.gate >= 4 &&
            horse.gate <= 6 &&
            horse.runningStyle === "先行" &&
            typeof pci === "number" &&
            Number.isFinite(pci) &&
            pci >= 52.0
          )
        }
      )
      if (pickP) {
        addNakayamaPlaceWin(
          "NAKAYAMA_D1800_PLACE1",
          "複勝",
          "中山・ダ1800／枠4-6×先行×前走PCI52+（複勝1点）",
          244.3,
          97,
          pickP
        )
      }
    }

    if (race.surface === "ダート" && race.distance === 1200 && isTurfStartDirtCourse("中山", race.surface, race.distance)) {
      const pickW = pickBestKyotoCandidate(
        nyRefs,
        nyHorseMap,
        (ref, horse) =>
          horse.runningStyle === "先行" && horse.distanceChange === "距離短縮" && horse.age >= 4,
        (r) => r.pWin
      )
      if (pickW) {
        addNakayamaPlaceWin(
          "NAKAYAMA_D1200_WIN1",
          "単勝",
          "中山・ダ1200芝スタ／先行×距離短縮×4歳以上（単勝1点）",
          466.4,
          86,
          pickW
        )
      }

      const pickP = pickBestKyotoCandidate(
        nyRefs,
        nyHorseMap,
        (ref, horse) =>
          horse.runningStyle === "先行" && horse.distanceChange === "距離短縮" && going === "稍重"
      )
      if (pickP) {
        addNakayamaPlaceWin(
          "NAKAYAMA_D1200_PLACE1",
          "複勝",
          "中山・ダ1200芝スタ／先行×距離短縮×稍重（複勝1点）",
          245.5,
          96,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1800 && nyLoop === "内") {
      const pickP = pickBestKyotoCandidate(
        nyRefs,
        nyHorseMap,
        (ref, horse) => {
          const center = resolveTrainerCenter(horse.trainer)
          return horse.runningStyle === "逃げ" && center === "美浦" && courseCode === "A"
        }
      )
      if (pickP) {
        addNakayamaPlaceWin(
          "NAKAYAMA_S1800I_PLACE1",
          "複勝",
          "中山・芝1800内／逃げ×美浦×Aコース（複勝1点）",
          229.4,
          95,
          pickP
        )
      }

      const pickW = pickBestKyotoCandidate(
        nyRefs,
        nyHorseMap,
        (ref, horse) => {
          const center = resolveTrainerCenter(horse.trainer)
          return horse.runningStyle === "逃げ" && center === "美浦" && nyField >= 14
        },
        (r) => r.pWin
      )
      if (pickW) {
        addNakayamaPlaceWin(
          "NAKAYAMA_S1800I_WIN1",
          "単勝",
          "中山・芝1800内／逃げ×美浦×多頭数14+（単勝1点）",
          382.1,
          85,
          pickW
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1600 && nyLoop === "外") {
      const pickW = pickBestKyotoCandidate(
        nyRefs,
        nyHorseMap,
        (ref, horse) => horse.runningStyle === "逃げ" && courseCode === "A" && nyField >= 14,
        (r) => r.pWin
      )
      if (pickW) {
        addNakayamaPlaceWin(
          "NAKAYAMA_S1600_WIN1",
          "単勝",
          "中山・芝1600外／逃げ×Aコース×多頭数14+（単勝1点）",
          121.6,
          84,
          pickW
        )
      }
    }
  }

  // --- 11. 小倉競馬場（場コード10）個別距離厳選お宝4条件（発走前特徴量のみ・当走脚質不使用） ---
  if (race.venue === "小倉" && allHorses && allHorses.length >= 1) {
    const koRefs = allHorses.filter((h) => h.number > 0)
    const koHorseMap = horseByNumberMap(race.horses)

    if (race.surface === "ダート" && race.distance === 1700) {
      const dangerFavPrevSenko = koRefs.some((ref) => {
        if (ref.popularity > 2 || ref.measuredDanger || ref.completeMinefield) return false
        const horse = koHorseMap.get(ref.number)
        return Boolean(horse && kokuraIsPrevSenko(horse, pitPrevRunningStyleByNumber))
      })
      if (dangerFavPrevSenko) {
        const axisT = pickKyotoAxisByPopularity(
          koRefs,
          koHorseMap,
          (ref, horse) =>
            kokuraIsPrevSenko(horse, pitPrevRunningStyleByNumber) &&
            ref.popularity >= 4 &&
            ref.popularity <= 9 &&
            !ref.measuredDanger &&
            !ref.completeMinefield
        )
        if (axisT) {
          const partnersT = pickKyotoPartners(
            koRefs,
            koHorseMap,
            axisT.ref.number,
            (ref, horse) =>
              kokuraIsPrevSenko(horse, pitPrevRunningStyleByNumber) &&
              ref.popularity >= 3 &&
              ref.popularity <= 8 &&
              ref.popularity > 2 &&
              !horse.scratched,
            5
          )
          const trioTickets = kyotoTrioTickets(axisT, partnersT, 10)
          if (trioTickets.length > 0) {
            addHit(
              "KOKURA_D1700_TRIO1",
              "3連複",
              "小倉・ダ1700／危険1-2人気除外×前走先行軸×前走先行相手（3連複最大10点・パターンC）",
              215.6,
              81,
              trioTickets
            )
          }
        }
      }

      const axisE = pickKyotoAxisByPopularity(
        koRefs,
        koHorseMap,
        (ref, horse) => horse.distanceChange === "距離短縮" && !ref.measuredDanger && !ref.completeMinefield
      )
      if (axisE) {
        const partnersE = pickKyotoPartners(
          koRefs,
          koHorseMap,
          axisE.ref.number,
          (ref, horse) => winOddsBand3_7(ref.odds) && !horse.scratched,
          5
        )
        const eTickets = kyotoExactaTickets(axisE, partnersE)
        if (eTickets.length > 0) {
          addHit(
            "KOKURA_D1700_EXACTA1",
            "馬単",
            "小倉・ダ1700／距離短縮軸×単勝3.0-6.9倍相手（馬単最大5点・パターンB）",
            198.4,
            84,
            eTickets
          )
        }
      }
    }

    if (race.surface === "ダート" && race.distance === 1000) {
      const axisTrio = pickKyotoAxisByPopularity(
        koRefs,
        koHorseMap,
        (ref, horse) => horse.distanceChange === "距離短縮" && !ref.measuredDanger && !ref.completeMinefield
      )
      if (axisTrio) {
        const partnersTrio = pickKyotoPartners(
          koRefs,
          koHorseMap,
          axisTrio.ref.number,
          (ref, horse) => kokuraIsPrevSenko(horse, pitPrevRunningStyleByNumber) && !horse.scratched,
          5
        )
        const trioTickets = kyotoTrioTickets(axisTrio, partnersTrio, 10)
        if (trioTickets.length > 0) {
          addHit(
            "KOKURA_D1000_TRIO1",
            "3連複",
            "小倉・ダ1000／距離短縮軸×前走先行相手（3連複最大10点・パターンB）",
            173.7,
            80,
            trioTickets
          )
        }
      }

      const axisTf = pickKyotoAxisByPopularity(
        koRefs,
        koHorseMap,
        (ref, horse) => horse.rideStreak === "テン乗り" && !ref.measuredDanger && !ref.completeMinefield
      )
      if (axisTf) {
        const partnersTf = pickKyotoPartners(
          koRefs,
          koHorseMap,
          axisTf.ref.number,
          (ref, horse) =>
            horse.prevFinish !== null && horse.prevFinish >= 2 && horse.prevFinish <= 3 && !horse.scratched,
          5
        )
        const tfTickets = kokuraTrifectaTickets(axisTf, partnersTf, 10)
        if (tfTickets.length > 0) {
          addHit(
            "KOKURA_D1000_EXACTA3_1",
            "3連単",
            "小倉・ダ1000／テン乗り軸×前走2-3着相手（3連単最大10点・パターンB）",
            153.9,
            79,
            tfTickets
          )
        }
      }
    }
  }

  // --- 12. 阪神競馬場（場コード09）個別距離厳選お宝14条件（発走前特徴量のみ・当走脚質不使用） ---
  if (race.venue === "阪神" && allHorses && allHorses.length >= 1) {
    const hsRefs = allHorses.filter((h) => h.number > 0)
    const hsHorseMap = horseByNumberMap(race.horses)
    const hsLoop = resolveHanshinEffectiveLoop(race)
    const going = race.trackCondition

    const addHanshinPlaceWin = (
      ruleId: string,
      kind: "単勝" | "複勝",
      label: string,
      trimmedRoi: number,
      stabilityScore: number,
      pick: KyotoCandidatePick
    ) => {
      addHit(ruleId, kind, label, trimmedRoi, stabilityScore, [
        { kind, horses: [pick.ref.number], text: `${kind} ${pick.ref.label}` },
      ])
    }

    const pitPrevL3 = (horse: UpcomingHorse): number | null => {
      const fromMap = pitPrevLast3fSecByNumber?.get(horse.number)
      if (fromMap !== undefined && fromMap !== null && Number.isFinite(fromMap)) return fromMap
      return null
    }

    if (
      race.surface === "ダート" &&
      race.distance === 1400 &&
      isTurfStartDirtCourse("阪神", race.surface, race.distance)
    ) {
      const dangerFavGap = hsRefs.some((ref) => {
        if (ref.popularity > 2 || ref.measuredDanger || ref.completeMinefield) return false
        const horse = hsHorseMap.get(ref.number)
        return Boolean(horse && horse.interval === "休み明け")
      })
      if (dangerFavGap) {
        const axisT = pickKyotoAxisByPopularity(
          hsRefs,
          hsHorseMap,
          (ref, horse) =>
            horse.interval === "休み明け" &&
            ref.popularity >= 4 &&
            ref.popularity <= 9 &&
            !ref.measuredDanger &&
            !ref.completeMinefield
        )
        if (axisT) {
          const partnersT = pickKyotoPartners(
            hsRefs,
            hsHorseMap,
            axisT.ref.number,
            (ref, horse) =>
              kokuraIsPrevSenko(horse, pitPrevRunningStyleByNumber) &&
              ref.popularity > 2 &&
              !horse.scratched,
            5
          )
          const trioTickets = kyotoTrioTickets(axisT, partnersT, 10)
          if (trioTickets.length > 0) {
            addHit(
              "HANSHIN_D1400_TRIO1",
              "3連複",
              "阪神・ダ1400芝スタ／危険1-2人気除外×休み明け軸×前走先行相手（3連複最大10点・パターンC）",
              240.1,
              68,
              trioTickets
            )
          }
        }
      }

      const pickW = pickBestKyotoCandidate(
        hsRefs,
        hsHorseMap,
        (ref, horse) => {
          const l3 = pitPrevL3(horse)
          return (
            horse.gate >= 7 &&
            horse.gate <= 8 &&
            horse.prevFinish === 1 &&
            l3 !== null &&
            l3 > 35.0 &&
            !ref.measuredDanger &&
            !ref.completeMinefield
          )
        },
        (r) => r.pWin
      )
      if (pickW) {
        addHanshinPlaceWin(
          "HANSHIN_D1400_WIN1",
          "単勝",
          "阪神・ダ1400芝スタ／枠7-8×前走1着×前走上がり3F35秒超（単勝1点）",
          125.1,
          80,
          pickW
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1400 && hsLoop === "内" && going === "良") {
      const axisT = pickKyotoAxisByPopularity(
        hsRefs,
        hsHorseMap,
        (ref, horse) =>
          horse.gate >= 7 &&
          horse.gate <= 8 &&
          !ref.measuredDanger &&
          !ref.completeMinefield
      )
      if (axisT) {
        const partnersT = pickKyotoPartners(
          hsRefs,
          hsHorseMap,
          axisT.ref.number,
          (ref, horse) => going === "良" && ref.popularity > 2 && !horse.scratched,
          5
        )
        const trioTickets = kyotoTrioTickets(axisT, partnersT, 10)
        if (trioTickets.length > 0) {
          addHit(
            "HANSHIN_S1400I_TRIO1",
            "3連複",
            "阪神・芝1400内／枠7-8軸×良馬場相手（3連複最大10点・パターンB）",
            139.0,
            90,
            trioTickets
          )
        }
      }
    }

    if (race.surface === "芝" && race.distance === 2600 && hsLoop === "外") {
      const axisTf1 = pickKyotoAxisByPopularity(
        hsRefs,
        hsHorseMap,
        (ref, horse) => horse.interval === "休み明け" && !ref.measuredDanger && !ref.completeMinefield
      )
      if (axisTf1) {
        const partnersTf1 = pickKyotoPartners(
          hsRefs,
          hsHorseMap,
          axisTf1.ref.number,
          (ref, horse) => horse.distanceChange === "距離延長" && !horse.scratched,
          5
        )
        const tfTickets1 = kokuraTrifectaTickets(axisTf1, partnersTf1, 10)
        if (tfTickets1.length > 0) {
          addHit(
            "HANSHIN_S2600O_EXACTA3_1",
            "3連単",
            "阪神・芝2600外／休み明け軸×距離延長相手（3連単最大10点・パターンB）",
            269.7,
            105,
            tfTickets1
          )
        }
      }

      const axisTf2 = pickKyotoAxisByPopularity(
        hsRefs,
        hsHorseMap,
        (ref, horse) => {
          const center = resolveTrainerCenter(horse.trainer)
          return center === "栗東" && !ref.measuredDanger && !ref.completeMinefield
        }
      )
      if (axisTf2) {
        const partnersTf2 = pickKyotoPartners(
          hsRefs,
          hsHorseMap,
          axisTf2.ref.number,
          (ref, horse) => horse.distanceChange === "距離延長" && !horse.scratched,
          5
        )
        const tfTickets2 = kokuraTrifectaTickets(axisTf2, partnersTf2, 10)
        if (tfTickets2.length > 0) {
          addHit(
            "HANSHIN_S2600O_EXACTA3_2",
            "3連単",
            "阪神・芝2600外／栗東軸×距離延長相手（3連単最大10点・パターンB）",
            246.6,
            108,
            tfTickets2
          )
        }
      }
    }

    if (race.surface === "ダート" && race.distance === 1800) {
      if (isShinbaClassRaceOnly(race)) {
        const axisE1 = pickKyotoAxisByPopularity(
          hsRefs,
          hsHorseMap,
          (_ref, horse) => !horse.scratched
        )
        if (axisE1) {
          const partnersE1 = pickKyotoPartners(
            hsRefs,
            hsHorseMap,
            axisE1.ref.number,
            (ref, horse) => horse.gate >= 7 && horse.gate <= 8 && !horse.scratched,
            5
          )
          const eTickets1 = kyotoExactaTickets(axisE1, partnersE1)
          if (eTickets1.length > 0) {
            addHit(
              "HANSHIN_D1800_EXACTA1",
              "馬単",
              "阪神・ダ1800新馬／新馬戦軸×枠7-8相手（馬単最大5点・パターンB）",
              225.2,
              83,
              eTickets1
            )
          }
        }

        const axisE2 = pickKyotoAxisByPopularity(
          hsRefs,
          hsHorseMap,
          (_ref, horse) => !horse.scratched
        )
        if (axisE2) {
          const partnersE2 = pickKyotoPartners(
            hsRefs,
            hsHorseMap,
            axisE2.ref.number,
            (ref, horse) => winOddsBand7_15(ref.odds) && !horse.scratched,
            5
          )
          const eTickets2 = kyotoExactaTickets(axisE2, partnersE2)
          if (eTickets2.length > 0) {
            addHit(
              "HANSHIN_D1800_EXACTA2",
              "馬単",
              "阪神・ダ1800新馬／新馬戦軸×単勝7.0-14.9倍相手（馬単最大5点・パターンB）",
              156.1,
              71,
              eTickets2
            )
          }
        }
      }

      if (isMaidenClassRaceOnly(race)) {
        const axisQ = pickKyotoAxisByPopularity(
          hsRefs,
          hsHorseMap,
          (_ref, horse) => !horse.scratched
        )
        if (axisQ) {
          const partnersQ = pickKyotoPartners(
            hsRefs,
            hsHorseMap,
            axisQ.ref.number,
            (ref, horse) => winOddsBand7_15(ref.odds) && !horse.scratched,
            5
          )
          const qTickets = kyotoQuinellaTickets(axisQ, partnersQ)
          if (qTickets.length > 0) {
            addHit(
              "HANSHIN_D1800_QUINELLA1",
              "馬連",
              "阪神・ダ1800未勝利／未勝利戦軸×単勝7.0-14.9倍相手（馬連最大5点・パターンB）",
              143.7,
              71,
              qTickets
            )
          }
        }
      }
    }

    if (race.surface === "芝" && race.distance === 1600 && hsLoop === "外") {
      const axisQ = pickKyotoAxisByPopularity(
        hsRefs,
        hsHorseMap,
        (ref, horse) => horse.sex === "牝" && !ref.measuredDanger && !ref.completeMinefield
      )
      if (axisQ) {
        const partnersQ = pickKyotoPartners(
          hsRefs,
          hsHorseMap,
          axisQ.ref.number,
          (ref, horse) => winOddsBand3_7(ref.odds) && !horse.scratched,
          5
        )
        const qTickets = kyotoQuinellaTickets(axisQ, partnersQ)
        if (qTickets.length > 0) {
          addHit(
            "HANSHIN_S1600O_QUINELLA1",
            "馬連",
            "阪神・芝1600外／牝馬軸×単勝3.0-6.9倍相手（馬連最大5点・パターンB）",
            151.1,
            86,
            qTickets
          )
        }
      }

      const pickW = pickBestKyotoCandidate(
        hsRefs,
        hsHorseMap,
        (ref, horse) =>
          horse.distanceChange === "距離短縮" &&
          isTwoWinClassRace(race) &&
          horse.sex === "牡" &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addHanshinPlaceWin(
          "HANSHIN_S1600O_WIN1",
          "単勝",
          "阪神・芝1600外／距離短縮×1勝クラス×牡馬（単勝1点）",
          188.9,
          88,
          pickW
        )
      }
    }

    if (race.surface === "芝" && race.distance === 2000 && hsLoop === "内") {
      const pickP1 = pickBestKyotoCandidate(hsRefs, hsHorseMap, (ref, horse) =>
        horse.gate >= 4 && horse.gate <= 6 && ref.popularity === 2
      )
      if (pickP1) {
        addHanshinPlaceWin(
          "HANSHIN_S2000I_PLACE1",
          "複勝",
          "阪神・芝2000内／枠4-6×2番人気（複勝1点）",
          105.6,
          81,
          pickP1
        )
      }

      const pickP2 = pickBestKyotoCandidate(hsRefs, hsHorseMap, (ref, horse) => ref.popularity === 2 && horse.sex === "牡")
      if (pickP2) {
        addHanshinPlaceWin(
          "HANSHIN_S2000I_PLACE2",
          "複勝",
          "阪神・芝2000内／2番人気×牡馬（複勝1点）",
          110.2,
          127,
          pickP2
        )
      }

      const pickP3 = pickBestKyotoCandidate(
        hsRefs,
        hsHorseMap,
        (ref, horse) =>
          horse.gate >= 4 &&
          horse.gate <= 6 &&
          horse.rideStreak === "継続2戦目" &&
          winOddsBand3_7(ref.odds)
      )
      if (pickP3) {
        addHanshinPlaceWin(
          "HANSHIN_S2000I_PLACE3",
          "複勝",
          "阪神・芝2000内／枠4-6×継続2戦目×単勝3.0-6.9倍（複勝1点）",
          107.3,
          94,
          pickP3
        )
      }

      const pickW = pickBestKyotoCandidate(
        hsRefs,
        hsHorseMap,
        (ref, horse) =>
          horse.gate >= 7 &&
          horse.gate <= 8 &&
          horse.prevFinish !== null &&
          horse.prevFinish >= 4 &&
          horse.prevFinish <= 9 &&
          horse.rideStreak === "継続2戦目" &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addHanshinPlaceWin(
          "HANSHIN_S2000I_WIN1",
          "単勝",
          "阪神・芝2000内／枠7-8×前走4-9着×継続2戦目（単勝1点）",
          144.0,
          82,
          pickW
        )
      }
    }
  }

  // --- 13. 中京競馬場（場コード07）個別距離厳選お宝9条件（発走前特徴量のみ・当走脚質不使用） ---
  if (race.venue === "中京" && allHorses && allHorses.length >= 1) {
    const ckRefs = allHorses.filter((h) => h.number > 0)
    const ckHorseMap = horseByNumberMap(race.horses)
    const cushion = race.cushionValue

    const addChukyoPlaceWin = (
      ruleId: string,
      kind: "単勝" | "複勝",
      label: string,
      trimmedRoi: number,
      stabilityScore: number,
      pick: KyotoCandidatePick
    ) => {
      addHit(ruleId, kind, label, trimmedRoi, stabilityScore, [
        { kind, horses: [pick.ref.number], text: `${kind} ${pick.ref.label}` },
      ])
    }

  if (race.surface === "ダート" && race.distance === 1900) {
      if (race.trackCondition === "稍重") {
        const axisTf = pickKyotoAxisByPopularity(ckRefs, ckHorseMap, (_ref, horse) => !horse.scratched)
        if (axisTf) {
          const partnersTf = pickKyotoPartners(
            ckRefs,
            ckHorseMap,
            axisTf.ref.number,
            (_ref, horse) => horse.interval === "休み明け" && !horse.scratched,
            5
          )
          const tfTickets = kokuraTrifectaTickets(axisTf, partnersTf, 10)
          if (tfTickets.length > 0) {
            addHit(
              "CHUKYO_D1900_EXACTA3_1",
              "3連単",
              "中京・ダ1900／稍重レース・休み明け相手（3連単最大10点・パターンB）",
              116.8,
              84,
              tfTickets
            )
          }
        }
      }
    }

    if (race.surface === "ダート" && race.distance === 1900) {
      const pickW1900 = pickBestKyotoCandidate(
        ckRefs,
        ckHorseMap,
        (ref, horse) => {
          const center = resolveTrainerCenter(horse.trainer)
          return (
            horse.number <= 2 &&
            center === "栗東" &&
            horse.age === 3 &&
            !ref.measuredDanger &&
            !ref.completeMinefield
          )
        },
        (r) => r.pWin
      )
      if (pickW1900) {
        addChukyoPlaceWin(
          "CHUKYO_D1900_WIN1",
          "単勝",
          "中京・ダ1900／馬番1-2×栗東×3歳（単勝1点）",
          226.3,
          101,
          pickW1900
        )
      }
    }

    if (race.surface === "芝" && race.distance === 2000) {
      if (isMaidenClassRaceOnly(race)) {
        if (typeof cushion === "number" && Number.isFinite(cushion) && cushion < 10.0) {
          const pickW1 = pickBestKyotoCandidate(
            ckRefs,
            ckHorseMap,
            (ref, horse) => winOddsBand3_7(ref.odds) && !ref.measuredDanger && !ref.completeMinefield,
            (r) => r.pWin
          )
          if (pickW1) {
            addChukyoPlaceWin(
              "CHUKYO_S2000_WIN1",
              "単勝",
              "中京・芝2000／クッション10.0未満×単勝3.0-6.9倍×未勝利戦（単勝1点）",
              187.0,
              92,
              pickW1
            )
          }
        }

        const pickW3 = pickBestKyotoCandidate(
          ckRefs,
          ckHorseMap,
          (ref, horse) => ref.popularity === 3 && !ref.measuredDanger && !ref.completeMinefield,
          (r) => r.pWin
        )
        if (pickW3) {
          addChukyoPlaceWin(
            "CHUKYO_S2000_WIN3",
            "単勝",
            "中京・芝2000／3番人気×未勝利戦（単勝1点）",
            197.1,
            90,
            pickW3
          )
        }

        const pickP1 = pickBestKyotoCandidate(ckRefs, ckHorseMap, (ref, horse) =>
          horse.interval === "休み明け" && winOddsBand3_7(ref.odds)
        )
        if (pickP1) {
          addChukyoPlaceWin(
            "CHUKYO_S2000_PLACE1",
            "複勝",
            "中京・芝2000／休み明け×単勝3.0-6.9倍×未勝利戦（複勝1点）",
            105.7,
            95,
            pickP1
          )
        }
      }

      const pickW2 = pickBestKyotoCandidate(
        ckRefs,
        ckHorseMap,
        (ref, horse) => {
          const center = resolveTrainerCenter(horse.trainer)
          const hasBest =
            typeof horse.bestCourseTimeSec === "number" &&
            Number.isFinite(horse.bestCourseTimeSec) &&
            horse.bestCourseTimeSec > 0
          return center === "栗東" && winOddsBand3_7(ref.odds) && hasBest && !ref.measuredDanger && !ref.completeMinefield
        },
        (r) => r.pWin
      )
      if (pickW2) {
        addChukyoPlaceWin(
          "CHUKYO_S2000_WIN2",
          "単勝",
          "中京・芝2000／栗東×単勝3.0-6.9倍×持ちタイムあり（単勝1点）",
          155.2,
          88,
          pickW2
        )
      }

      const pickP2 = pickBestKyotoCandidate(
        ckRefs,
        ckHorseMap,
        (ref, horse) =>
          horse.prevFinish !== null &&
          horse.prevFinish >= 4 &&
          horse.prevFinish <= 9 &&
          horse.interval === "休み明け" &&
          winOddsBand3_7(ref.odds)
      )
      if (pickP2) {
        addChukyoPlaceWin(
          "CHUKYO_S2000_PLACE2",
          "複勝",
          "中京・芝2000／前走4-9着×休み明け×単勝3.0-6.9倍（複勝1点）",
          104.8,
          93,
          pickP2
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1600) {
      const pickP1 = pickBestKyotoCandidate(
        ckRefs,
        ckHorseMap,
        (ref, horse) => {
          const center = resolveTrainerCenter(horse.trainer)
          return (
            horse.gate >= 1 &&
            horse.gate <= 3 &&
            center === "栗東" &&
            winOddsBand3_7(ref.odds) &&
            horse.sex === "牡"
          )
        },
        (r) => r.pPlace
      )
      if (pickP1) {
        addChukyoPlaceWin(
          "CHUKYO_S1600_PLACE1",
          "複勝",
          "中京・芝1600／枠1-3×栗東×単勝3.0-6.9倍×牡馬（複勝1点）",
          110.9,
          94,
          pickP1
        )
      }

      const pickP2 = pickBestKyotoCandidate(
        ckRefs,
        ckHorseMap,
        (ref, horse) => horse.gate >= 1 && horse.gate <= 3 && winOddsBand3_7(ref.odds) && horse.age === 3,
        (r) => r.pPlace
      )
      if (pickP2) {
        addChukyoPlaceWin(
          "CHUKYO_S1600_PLACE2",
          "複勝",
          "中京・芝1600／枠1-3×単勝3.0-6.9倍×3歳（複勝1点）",
          106.1,
          91,
          pickP2
        )
      }
    }
  }

  // --- 14. 福島競馬場（場コード03）個別距離厳選お宝12条件（発走前特徴量のみ・当走脚質不使用） ---
  if (race.venue === "福島" && allHorses && allHorses.length >= 1) {
    const fsRefs = allHorses.filter((h) => h.number > 0)
    const fsHorseMap = horseByNumberMap(race.horses)
    const courseCodeFs = parseCourseCodeFromRaceLabel(race.label)
    const goingFs = race.trackCondition
    const cushionFs = race.cushionValue

    const addFukushimaPlaceWin = (
      ruleId: string,
      kind: "単勝" | "複勝",
      label: string,
      trimmedRoi: number,
      stabilityScore: number,
      pick: KyotoCandidatePick
    ) => {
      addHit(ruleId, kind, label, trimmedRoi, stabilityScore, [
        { kind, horses: [pick.ref.number], text: `${kind} ${pick.ref.label}` },
      ])
    }

    if (race.surface === "芝" && race.distance === 2000) {
      const dangerRideCont2 = fsRefs.some((ref) => {
        if (ref.popularity > 2 || ref.measuredDanger || ref.completeMinefield) return false
        const horse = fsHorseMap.get(ref.number)
        return Boolean(horse && horse.rideStreak === "継続2戦目")
      })
      if (dangerRideCont2) {
        const axisT = pickKyotoAxisByPopularity(
          fsRefs,
          fsHorseMap,
          (ref, horse) =>
            horse.rideStreak === "継続2戦目" &&
            ref.popularity >= 4 &&
            ref.popularity <= 9 &&
            !ref.measuredDanger &&
            !ref.completeMinefield
        )
        if (axisT) {
          const partnersT = pickKyotoPartners(
            fsRefs,
            fsHorseMap,
            axisT.ref.number,
            (ref, horse) =>
              kyotoIntervalMid(horse) &&
              ref.popularity >= 3 &&
              ref.popularity <= 8 &&
              ref.popularity > 2 &&
              !horse.scratched,
            5
          )
          const trioTickets = kyotoTrioTickets(axisT, partnersT, 10)
          if (trioTickets.length > 0) {
            addHit(
              "FUKUSHIMA_S2000_TRIO3_1",
              "3連複",
              "福島・芝2000／危険1-2人気除外×継続2戦目軸×中1-3週相手（3連複最大10点・パターンC）",
              342.9,
              72,
              trioTickets
            )
          }
        }
      }

      const pickW = pickBestKyotoCandidate(
        fsRefs,
        fsHorseMap,
        (ref, horse) =>
          horse.gate >= 4 &&
          horse.gate <= 6 &&
          horse.sex === "牡" &&
          horse.age === 3 &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addFukushimaPlaceWin(
          "FUKUSHIMA_S2000_WIN1",
          "単勝",
          "福島・芝2000／枠4-6×牡×3歳（単勝1点）",
          257.4,
          88,
          pickW
        )
      }

      const pickP = pickBestKyotoCandidate(
        fsRefs,
        fsHorseMap,
        (ref, horse) => {
          const cc = courseCodeFs ?? parseCourseCodeFromRaceLabel(race.label)
          return (
            cc === "A" &&
            winOddsBand7_15(ref.odds) &&
            horse.age >= 4 &&
            !ref.measuredDanger &&
            !ref.completeMinefield
          )
        },
        (r) => r.pPlace
      )
      if (pickP) {
        addFukushimaPlaceWin(
          "FUKUSHIMA_S2000_PLACE2",
          "複勝",
          "福島・芝2000／Aコース×単勝7.0-14.9倍×4歳以上（複勝1点）",
          149.0,
          94,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 2600) {
      const pickW = pickBestKyotoCandidate(
        fsRefs,
        fsHorseMap,
        (ref, horse) =>
          horse.gate >= 4 &&
          horse.gate <= 6 &&
          horse.distanceChange === "距離延長" &&
          fukushimaMonthAutumn(race) &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addFukushimaPlaceWin(
          "FUKUSHIMA_S2600_WIN1",
          "単勝",
          "福島・芝2600／枠4-6×距離延長×開催10-12月（単勝1点）",
          341.9,
          86,
          pickW
        )
      }

      const pickP = pickBestKyotoCandidate(
        fsRefs,
        fsHorseMap,
        (ref, horse) =>
          typeof cushionFs === "number" &&
          Number.isFinite(cushionFs) &&
          cushionFs < 10.0 &&
          ref.popularity >= 4 &&
          ref.popularity <= 6 &&
          horse.age >= 4,
        (r) => r.pPlace
      )
      if (pickP) {
        addFukushimaPlaceWin(
          "FUKUSHIMA_S2600_PLACE4",
          "複勝",
          "福島・芝2600／クッション10.0未満×4-6番人気×4歳以上（複勝1点）",
          117.3,
          92,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1800) {
      const pickW = pickBestKyotoCandidate(
        fsRefs,
        fsHorseMap,
        (ref, horse) =>
          ref.popularity >= 4 &&
          ref.popularity <= 9 &&
          winOddsBand15_30(ref.odds) &&
          isKyotoPrevSlowPace(horse) &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addFukushimaPlaceWin(
          "FUKUSHIMA_S1800_WIN1",
          "単勝",
          "福島・芝1800／4-9番人気×単勝15.0-29.9倍×前走スローペース（単勝1点）",
          221.7,
          84,
          pickW
        )
      }

      const pickP = pickBestKyotoCandidate(
        fsRefs,
        fsHorseMap,
        (ref, horse) => {
          const cc = courseCodeFs ?? parseCourseCodeFromRaceLabel(race.label)
          return (
            (cc === "B" || cc === "C" || cc === "D") &&
            winOddsBand7_15(ref.odds) &&
            horse.sex === "牝" &&
            !ref.measuredDanger &&
            !ref.completeMinefield
          )
        },
        (r) => r.pPlace
      )
      if (pickP) {
        addFukushimaPlaceWin(
          "FUKUSHIMA_S1800_PLACE1",
          "複勝",
          "福島・芝1800／B/C/Dコース×単勝7.0-14.9倍×牝馬（複勝1点）",
          144.1,
          93,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1200) {
      const pickP = pickBestKyotoCandidate(
        fsRefs,
        fsHorseMap,
        (ref, horse) =>
          horse.rideStreak === "継続2戦目" &&
          fukushimaPrevLast3fSlow(horse, pitPrevLast3fSecByNumber) &&
          fukushimaMonthSpring(race),
        (r) => r.pPlace
      )
      if (pickP) {
        addFukushimaPlaceWin(
          "FUKUSHIMA_S1200_PLACE1",
          "複勝",
          "福島・芝1200／継続2戦目×前走上がり3F35秒超×開催4-6月（複勝1点）",
          167.7,
          91,
          pickP
        )
      }

      const pickW = pickBestKyotoCandidate(
        fsRefs,
        fsHorseMap,
        (ref, horse) => {
          const center = resolveTrainerCenter(horse.trainer)
          return (
            horse.distanceChange === "距離短縮" &&
            kyotoIntervalMid(horse) &&
            center === "栗東" &&
            !ref.measuredDanger &&
            !ref.completeMinefield
          )
        },
        (r) => r.pWin
      )
      if (pickW) {
        addFukushimaPlaceWin(
          "FUKUSHIMA_S1200_WIN3",
          "単勝",
          "福島・芝1200／距離短縮×中1-3週×栗東（単勝1点）",
          150.3,
          83,
          pickW
        )
      }
    }

    if (race.surface === "ダート" && race.distance === 1700) {
      const pickW = pickBestKyotoCandidate(
        fsRefs,
        fsHorseMap,
        (ref, horse) =>
          kokuraIsPrevSenko(horse, pitPrevRunningStyleByNumber) &&
          goingFs === "良" &&
          fukushimaPrevPci3High(horse) &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addFukushimaPlaceWin(
          "FUKUSHIMA_D1700_WIN1",
          "単勝",
          "福島・ダ1700／前走先行×良×前走PCI3高（単勝1点）",
          246.9,
          85,
          pickW
        )
      }

      const pickP = pickBestKyotoCandidate(
        fsRefs,
        fsHorseMap,
        (ref, horse) =>
          horse.prevFinish !== null &&
          horse.prevFinish >= 4 &&
          horse.prevFinish <= 9 &&
          horse.rideStreak === "継続2戦目" &&
          goingFs === "稍重",
        (r) => r.pPlace
      )
      if (pickP) {
        addFukushimaPlaceWin(
          "FUKUSHIMA_D1700_PLACE2",
          "複勝",
          "福島・ダ1700／前走4-9着×継続2戦目×稍重（複勝1点）",
          155.6,
          90,
          pickP
        )
      }
    }

    if (race.surface === "ダート" && race.distance === 1150) {
      const pickW = pickBestKyotoCandidate(
        fsRefs,
        fsHorseMap,
        (ref, horse) => {
          const center = resolveTrainerCenter(horse.trainer)
          return (
            center === "美浦" &&
            winOddsBand7_15(ref.odds) &&
            horse.age >= 4 &&
            !ref.measuredDanger &&
            !ref.completeMinefield
          )
        },
        (r) => r.pWin
      )
      if (pickW) {
        addFukushimaPlaceWin(
          "FUKUSHIMA_D1150_WIN1",
          "単勝",
          "福島・ダ1150／美浦×単勝7.0-14.9倍×4歳以上（単勝1点）",
          202.8,
          82,
          pickW
        )
      }
    }
  }

  // --- 15. 東京競馬場（場コード05）個別距離厳選お宝16条件（発走前特徴量のみ・当走脚質不使用） ---
  if (race.venue === "東京" && allHorses && allHorses.length >= 1) {
    const tkRefs = allHorses.filter((h) => h.number > 0)
    const tkHorseMap = horseByNumberMap(race.horses)
    const courseCodeTk = parseCourseCodeFromRaceLabel(race.label)
    const fieldTk = nakayamaActiveFieldSize(race)

    const addTokyoPlaceWin = (
      ruleId: string,
      kind: "単勝" | "複勝",
      label: string,
      trimmedRoi: number,
      stabilityScore: number,
      pick: KyotoCandidatePick
    ) => {
      addHit(ruleId, kind, label, trimmedRoi, stabilityScore, [
        { kind, horses: [pick.ref.number], text: `${kind} ${pick.ref.label}` },
      ])
    }

    if (race.surface === "ダート" && race.distance === 1300) {
      const pickP = pickBestKyotoCandidate(
        tkRefs,
        tkHorseMap,
        (ref, horse) =>
          horse.gate >= 1 &&
          horse.gate <= 3 &&
          horse.prevFinish !== null &&
          horse.prevFinish >= 4 &&
          horse.prevFinish <= 9 &&
          kyotoIntervalMid(horse),
        (r) => r.pPlace
      )
      if (pickP) {
        addTokyoPlaceWin(
          "TOKYO_D1300_PLACE1",
          "複勝",
          "東京・ダ1300／枠1-3×前走4-9着×中1-3週（複勝1点）",
          100.9,
          91,
          pickP
        )
      }
    }

    if (race.surface === "ダート" && race.distance === 1400) {
      const pickP = pickBestKyotoCandidate(
        tkRefs,
        tkHorseMap,
        (ref, horse) => horse.distanceChange === "距離短縮" && ref.popularity === 6,
        (r) => r.pPlace
      )
      if (pickP) {
        addTokyoPlaceWin(
          "TOKYO_D1400_PLACE1",
          "複勝",
          "東京・ダ1400／距離短縮×6番人気（複勝1点）",
          155.4,
          90,
          pickP
        )
      }
    }

    if (race.surface === "ダート" && race.distance === 1600) {
      const pickP = pickBestKyotoCandidate(
        tkRefs,
        tkHorseMap,
        (ref, horse) =>
          horse.prevFinish === 1 &&
          horse.rideStreak === "継続2戦目" &&
          isOneWinClassRace(race),
        (r) => r.pPlace
      )
      if (pickP) {
        addTokyoPlaceWin(
          "TOKYO_D1600_PLACE1",
          "複勝",
          "東京・ダ1600／前走1着×継続2戦目×1勝クラス（複勝1点）",
          180.2,
          94,
          pickP
        )
      }
    }

    if (race.surface === "ダート" && race.distance === 2100 && isOneWinClassRace(race)) {
      const axisQ = pickKyotoAxisByPopularity(tkRefs, tkHorseMap, (_ref, horse) => !horse.scratched)
      if (axisQ) {
        const partnersQ = pickKyotoPartners(
          tkRefs,
          tkHorseMap,
          axisQ.ref.number,
          (ref, horse) => ref.popularity >= 4 && ref.popularity <= 6 && !horse.scratched,
          5
        )
        const qTickets = kyotoQuinellaTickets(axisQ, partnersQ)
        if (qTickets.length > 0) {
          addHit(
            "TOKYO_D2100_QUINELLA1",
            "馬連",
            "東京・ダ2100／1勝クラス軸×4-6番人気相手（馬連最大5点・パターンB）",
            129.8,
            88,
            qTickets
          )
        }
      }
    }

    if (race.surface === "芝" && race.distance === 1400) {
      const pickP = pickBestKyotoCandidate(
        tkRefs,
        tkHorseMap,
        (ref, horse) =>
          horse.gate >= 7 &&
          horse.gate <= 8 &&
          horse.rideStreak === "継続2戦目" &&
          ref.popularity >= 4 &&
          ref.popularity <= 6,
        (r) => r.pPlace
      )
      if (pickP) {
        addTokyoPlaceWin(
          "TOKYO_S1400_PLACE1",
          "複勝",
          "東京・芝1400／枠7-8×継続2戦目×4-6番人気（複勝1点）",
          133.9,
          93,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1600) {
      const cc = courseCodeTk ?? parseCourseCodeFromRaceLabel(race.label)
      const axisTf = pickKyotoAxisByPopularity(
        tkRefs,
        tkHorseMap,
        (_ref, horse) => {
          const code = cc ?? parseCourseCodeFromRaceLabel(race.label)
          return (code === "B" || code === "C" || code === "D") && !horse.scratched
        }
      )
      if (axisTf) {
        const partnersTf = pickKyotoPartners(
          tkRefs,
          tkHorseMap,
          axisTf.ref.number,
          (ref, horse) =>
            kokuraIsPrevSenko(horse, pitPrevRunningStyleByNumber) &&
            ref.popularity >= 3 &&
            ref.popularity <= 6 &&
            !horse.scratched,
          6
        )
        const tfTickets = kokuraTrifectaTickets(axisTf, partnersTf, 12)
        if (tfTickets.length > 0) {
          addHit(
            "TOKYO_S1600_TRIFECTA1",
            "3連単",
            "東京・芝1600／B/C/D軸×前走先行相手3-6番人気（3連単最大12点・パターンB）",
            855.2,
            82,
            tfTickets
          )
        }
      }

      const axisE = pickKyotoAxisByPopularity(tkRefs, tkHorseMap, (_ref, horse) => {
        const code = cc ?? parseCourseCodeFromRaceLabel(race.label)
        return (code === "B" || code === "C" || code === "D") && !horse.scratched
      })
      if (axisE) {
        const partnersE = pickKyotoPartners(
          tkRefs,
          tkHorseMap,
          axisE.ref.number,
          (ref, horse) => winOddsBand3_7(ref.odds) && !horse.scratched,
          5
        )
        const eTickets = kyotoExactaTickets(axisE, partnersE)
        if (eTickets.length > 0) {
          addHit(
            "TOKYO_S1600_EXACTA1",
            "馬単",
            "東京・芝1600／B/C/D軸×単勝3.0-6.9倍相手（馬単最大5点・パターンB）",
            132.4,
            86,
            eTickets
          )
        }
      }

      const axisQ = pickKyotoAxisByPopularity(
        tkRefs,
        tkHorseMap,
        (ref, horse) => horse.gate >= 4 && horse.gate <= 6 && !ref.measuredDanger && !ref.completeMinefield
      )
      if (axisQ) {
        const partnersQ = pickKyotoPartners(
          tkRefs,
          tkHorseMap,
          axisQ.ref.number,
          (ref, horse) => winOddsBand3_7(ref.odds) && !horse.scratched,
          5
        )
        const qTickets = kyotoQuinellaTickets(axisQ, partnersQ)
        if (qTickets.length > 0) {
          addHit(
            "TOKYO_S1600_QUINELLA1",
            "馬連",
            "東京・芝1600／枠4-6軸×単勝3.0-6.9倍相手（馬連最大5点・パターンB）",
            107.8,
            85,
            qTickets
          )
        }
      }

      const pickP = pickBestKyotoCandidate(
        tkRefs,
        tkHorseMap,
        (ref, horse) =>
          kokuraIsPrevSenko(horse, pitPrevRunningStyleByNumber) &&
          ref.popularity >= 4 &&
          ref.popularity <= 9 &&
          horse.sex === "牝",
        (r) => r.pPlace
      )
      if (pickP) {
        addTokyoPlaceWin(
          "TOKYO_S1600_PLACE1",
          "複勝",
          "東京・芝1600／前走先行×4-9番人気×牝馬（複勝1点）",
          159.8,
          95,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1800) {
      const pickW = pickBestKyotoCandidate(
        tkRefs,
        tkHorseMap,
        (ref, horse) =>
          horse.gate >= 7 &&
          horse.gate <= 8 &&
          isKyotoPrevSlowPace(horse) &&
          isTwoWinClassRace(race) &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addTokyoPlaceWin(
          "TOKYO_S1800_WIN1",
          "単勝",
          "東京・芝1800／枠7-8×前走スローペース×2勝クラス（単勝1点）",
          266.3,
          84,
          pickW
        )
      }

      const pickP = pickBestKyotoCandidate(
        tkRefs,
        tkHorseMap,
        (ref, horse) => {
          const code = courseCodeTk ?? parseCourseCodeFromRaceLabel(race.label)
          return (
            kyotoIntervalMid(horse) &&
            (code === "B" || code === "C" || code === "D") &&
            winOddsBand3_7(ref.odds)
          )
        },
        (r) => r.pPlace
      )
      if (pickP) {
        addTokyoPlaceWin(
          "TOKYO_S1800_PLACE1",
          "複勝",
          "東京・芝1800／中1-3週×B/C/D×単勝3.0-6.9倍（複勝1点）",
          102.1,
          96,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 2000) {
      const pickW = pickBestKyotoCandidate(
        tkRefs,
        tkHorseMap,
        (ref, horse) =>
          horse.interval === "休み明け" &&
          winOddsBand7_15(ref.odds) &&
          fieldTk <= 10 &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addTokyoPlaceWin(
          "TOKYO_S2000_WIN1",
          "単勝",
          "東京・芝2000／休み明け×単勝7.0-14.9倍×少頭数10以下（単勝1点）",
          178.0,
          87,
          pickW
        )
      }

      if (isMaidenClassRaceOnly(race)) {
        const axisE = pickKyotoAxisByPopularity(tkRefs, tkHorseMap, (_ref, horse) => !horse.scratched)
        if (axisE) {
          const partnersE = pickKyotoPartners(
            tkRefs,
            tkHorseMap,
            axisE.ref.number,
            (ref, horse) => winOddsBand7_15(ref.odds) && !horse.scratched,
            5
          )
          const eTickets = kyotoExactaTickets(axisE, partnersE)
          if (eTickets.length > 0) {
            addHit(
              "TOKYO_S2000_EXACTA1",
              "馬単",
              "東京・芝2000未勝利／未勝利戦軸×単勝7.0-14.9倍相手（馬単最大5点・パターンB）",
              121.3,
              83,
              eTickets
            )
          }
        }
      }

      const pickP = pickBestKyotoCandidate(
        tkRefs,
        tkHorseMap,
        (ref, horse) => {
          const code = courseCodeTk ?? parseCourseCodeFromRaceLabel(race.label)
          return (
            kokuraIsPrevSenko(horse, pitPrevRunningStyleByNumber) &&
            horse.interval === "休み明け" &&
            code === "A"
          )
        },
        (r) => r.pPlace
      )
      if (pickP) {
        addTokyoPlaceWin(
          "TOKYO_S2000_PLACE1",
          "複勝",
          "東京・芝2000／前走先行×休み明け×Aコース（複勝1点）",
          127.4,
          92,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 2400) {
      const pickW = pickBestKyotoCandidate(
        tkRefs,
        tkHorseMap,
        (ref, horse) =>
          winOddsBand7_15(ref.odds) &&
          fukushimaMonthSpring(race) &&
          fieldTk >= 14 &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addTokyoPlaceWin(
          "TOKYO_S2400_WIN1",
          "単勝",
          "東京・芝2400／単勝7.0-14.9倍×4-6月×多頭数14以上（単勝1点）",
          202.6,
          86,
          pickW
        )
      }

      const pickP = pickBestKyotoCandidate(
        tkRefs,
        tkHorseMap,
        (ref, horse) => ref.popularity === 2 && isKyotoPrevSlowPace(horse),
        (r) => r.pPlace
      )
      if (pickP) {
        addTokyoPlaceWin(
          "TOKYO_S2400_PLACE1",
          "複勝",
          "東京・芝2400／2番人気×前走スローペース（複勝1点）",
          107.8,
          97,
          pickP
        )
      }
    }
  }

  // --- 16. 新潟競馬場（場コード04）個別距離厳選お宝16条件（発走前特徴量のみ・当走脚質不使用） ---
  if (race.venue === "新潟" && allHorses && allHorses.length >= 1) {
    const niRefs = allHorses.filter((h) => h.number > 0)
    const niHorseMap = horseByNumberMap(race.horses)
    const courseCodeNi = parseCourseCodeFromRaceLabel(race.label)
    const fieldNi = nakayamaActiveFieldSize(race)
    const niLoop = resolveNiigataEffectiveLoop(race)
  const pitPrevL3Ni = (horse: UpcomingHorse): number | null => {
    const fromMap = pitPrevLast3fSecByNumber?.get(horse.number)
    if (fromMap !== undefined && fromMap !== null && Number.isFinite(fromMap)) return fromMap
    return null
  }

    const addNiigataPlaceWin = (
      ruleId: string,
      kind: "単勝" | "複勝",
      label: string,
      trimmedRoi: number,
      stabilityScore: number,
      pick: KyotoCandidatePick
    ) => {
      addHit(ruleId, kind, label, trimmedRoi, stabilityScore, [
        { kind, horses: [pick.ref.number], text: `${kind} ${pick.ref.label}` },
      ])
    }

    if (race.surface === "ダート" && race.distance === 1200) {
      if (fieldNi >= 12) {
        const dangerFavRest = niRefs.some((ref) => {
          if (ref.popularity > 2 || ref.measuredDanger || ref.completeMinefield) return false
          const horse = niHorseMap.get(ref.number)
          return Boolean(horse && horse.interval === "休み明け")
        })
        if (dangerFavRest) {
          const axisT = pickKyotoAxisByPopularity(
            niRefs,
            niHorseMap,
            (ref, horse) =>
              horse.interval === "休み明け" &&
              ref.popularity >= 4 &&
              ref.popularity <= 9 &&
              !ref.measuredDanger &&
              !ref.completeMinefield
          )
          if (axisT) {
            const partnersT = pickKyotoPartners(
              niRefs,
              niHorseMap,
              axisT.ref.number,
              (ref, horse) =>
                horse.gate >= 4 &&
                horse.gate <= 6 &&
                ref.popularity >= 3 &&
                ref.popularity <= 6 &&
                ref.popularity > 2 &&
                !horse.scratched,
              6
            )
            const trioTickets = kyotoTrioTickets(axisT, partnersT, 15)
            if (trioTickets.length > 0) {
              addHit(
                "NIIGATA_D1200_TRIO31",
                "3連複",
                "新潟・ダ1200芝スタ／危険1-2人気除外×休み明け軸×枠4-6相手（3連複最大15点・パターンC）",
                527.1,
                83,
                trioTickets
              )
            }
          }
        }
      }

      const pickWD = pickBestKyotoCandidate(
        niRefs,
        niHorseMap,
        (ref, horse) =>
          horse.prevFinish !== null &&
          horse.prevFinish >= 2 &&
          horse.prevFinish <= 3 &&
          horse.rideStreak === "継続2戦目" &&
          horse.age === 3 &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickWD) {
        addNiigataPlaceWin(
          "NIIGATA_D1200_WIN1",
          "単勝",
          "新潟・ダ1200芝スタ／前走2-3着×継続2戦目×3歳（単勝1点）",
          114.8,
          85,
          pickWD
        )
      }
    }

    if (race.surface === "ダート" && race.distance === 1800) {
      const pickW18 = pickBestKyotoCandidate(
        niRefs,
        niHorseMap,
        (ref, horse) => {
          const l3 = pitPrevL3Ni(horse)
          return (
            horse.prevFinish !== null &&
            horse.prevFinish >= 4 &&
            horse.prevFinish <= 9 &&
            winOddsBand3_7(ref.odds) &&
            l3 !== null &&
            l3 > 35.0 &&
            !ref.measuredDanger &&
            !ref.completeMinefield
          )
        },
        (r) => r.pWin
      )
      if (pickW18) {
        addNiigataPlaceWin(
          "NIIGATA_D1800_WIN1",
          "単勝",
          "新潟・ダ1800／前走4-9着×単勝3.0-6.9倍×前走上がり3F35秒超（単勝1点）",
          174.9,
          88,
          pickW18
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1000) {
      const pickW1k = pickBestKyotoCandidate(
        niRefs,
        niHorseMap,
        (ref, horse) =>
          horse.rideStreak === "継続2戦目" &&
          ref.popularity >= 4 &&
          ref.popularity <= 6 &&
          winOddsBand7_15(ref.odds) &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW1k) {
        addNiigataPlaceWin(
          "NIIGATA_S1000ST_WIN1",
          "単勝",
          "新潟・芝1000直線／継続2戦目×4-6番人気×単勝7.0-14.9倍（単勝1点）",
          202.4,
          90,
          pickW1k
        )
      }

      const pickP1k = pickBestKyotoCandidate(
        niRefs,
        niHorseMap,
        (ref, horse) =>
          horse.rideStreak === "継続2戦目" &&
          race.trackCondition === "良" &&
          ref.popularity >= 4 &&
          ref.popularity <= 6,
        (r) => r.pPlace
      )
      if (pickP1k) {
        addNiigataPlaceWin(
          "NIIGATA_S1000ST_PLACE1",
          "複勝",
          "新潟・芝1000直線／継続2戦目×馬場良×4-6番人気（複勝1点）",
          109.7,
          91,
          pickP1k
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1200 && niigataMonthMeet(race)) {
      const axisQ = pickKyotoAxisByPopularity(niRefs, niHorseMap, (ref, horse) => {
        const cc = courseCodeNi ?? parseCourseCodeFromRaceLabel(race.label)
        return cc === "A" && !horse.scratched && !ref.measuredDanger && !ref.completeMinefield
      })
      if (axisQ) {
        const partnersQ = pickKyotoPartners(
          niRefs,
          niHorseMap,
          axisQ.ref.number,
          (_ref, horse) => !horse.scratched,
          5
        )
        const qTickets = kyotoQuinellaTickets(axisQ, partnersQ)
        if (qTickets.length > 0) {
          addHit(
            "NIIGATA_S1200_QUINELLA1",
            "馬連",
            "新潟・芝1200／Aコース軸×新潟開催月相手（馬連・パターンB）",
            221.0,
            90,
            qTickets
          )
        }
      }
    }

    if (race.surface === "芝" && race.distance === 1400) {
      const pickW14 = pickBestKyotoCandidate(
        niRefs,
        niHorseMap,
        (ref, horse) =>
          horse.distanceChange === "距離短縮" &&
          ref.popularity >= 4 &&
          ref.popularity <= 9 &&
          horse.sex === "牝" &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW14) {
        addNiigataPlaceWin(
          "NIIGATA_S1400_WIN1",
          "単勝",
          "新潟・芝1400／距離短縮×4-9番人気×牝馬（単勝1点）",
          174.7,
          86,
          pickW14
        )
      }

      const pickP14 = pickBestKyotoCandidate(
        niRefs,
        niHorseMap,
        (ref, horse) =>
          horse.gate >= 1 &&
          horse.gate <= 3 &&
          ref.popularity >= 4 &&
          ref.popularity <= 9 &&
          horse.sex === "牡",
        (r) => r.pPlace
      )
      if (pickP14) {
        addNiigataPlaceWin(
          "NIIGATA_S1400_PLACE1",
          "複勝",
          "新潟・芝1400／枠1-3×4-9番人気×牡馬（複勝1点）",
          154.1,
          85,
          pickP14
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1600 && niLoop === "外") {
      const pickW16o = pickBestKyotoCandidate(
        niRefs,
        niHorseMap,
        (ref, horse) =>
          horse.number <= 2 &&
          horse.prevFinish !== null &&
          horse.prevFinish >= 4 &&
          horse.prevFinish <= 9 &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW16o) {
        addNiigataPlaceWin(
          "NIIGATA_S1600O_WIN1",
          "単勝",
          "新潟・芝1600外／馬番1-2×前走4-9着（単勝1点）",
          122.4,
          88,
          pickW16o
        )
      }

      const pickP16o = pickBestKyotoCandidate(
        niRefs,
        niHorseMap,
        (ref, horse) =>
          horse.gate >= 4 &&
          horse.gate <= 6 &&
          race.trackCondition === "良" &&
          winOddsBand3_7(ref.odds),
        (r) => r.pPlace
      )
      if (pickP16o) {
        addNiigataPlaceWin(
          "NIIGATA_S1600O_PLACE1",
          "複勝",
          "新潟・芝1600外／枠4-6×馬場良×単勝3.0-6.9倍（複勝1点）",
          114.4,
          91,
          pickP16o
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1800 && niLoop === "外") {
      const pickW18o = pickBestKyotoCandidate(
        niRefs,
        niHorseMap,
        (ref, horse) =>
          niigataMeetOpen(race) &&
          winOddsBand7_15(ref.odds) &&
          fieldNi >= 14 &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW18o) {
        addNiigataPlaceWin(
          "NIIGATA_S1800O_WIN1",
          "単勝",
          "新潟・芝1800外／開幕週×単勝7.0-14.9倍×14頭以上（単勝1点）",
          152.4,
          87,
          pickW18o
        )
      }

      const pickP18o = pickBestKyotoCandidate(
        niRefs,
        niHorseMap,
        (ref, horse) =>
          kyotoIntervalMid(horse) && isMaidenClassRaceOnly(race) && niigataMonthMeet(race) && horse.sex === "牡",
        (r) => r.pPlace
      )
      if (pickP18o) {
        addNiigataPlaceWin(
          "NIIGATA_S1800O_PLACE1",
          "複勝",
          "新潟・芝1800外／中1-3週×未勝利×新潟開催月×牡馬（複勝1点）",
          145.1,
          92,
          pickP18o
        )
      }
    }

    if (race.surface === "芝" && race.distance === 2000) {
      if (niLoop === "外" && race.trackCondition === "稍重") {
        const axisTf = pickKyotoAxisByPopularity(
          niRefs,
          niHorseMap,
          (ref, horse) => race.trackCondition === "稍重" && !horse.scratched && !ref.measuredDanger && !ref.completeMinefield
        )
        if (axisTf) {
          const partnersTf = pickKyotoPartners(
            niRefs,
            niHorseMap,
            axisTf.ref.number,
            (ref, horse) =>
              horse.prevFinish !== null &&
              horse.prevFinish >= 4 &&
              horse.prevFinish <= 9 &&
              ref.popularity >= 3 &&
              ref.popularity <= 12 &&
              !horse.scratched,
            5
          )
          const tfTickets = kokuraTrifectaTickets(axisTf, partnersTf, 10)
          if (tfTickets.length > 0) {
            addHit(
              "NIIGATA_S2000O_TRIFECTA1",
              "3連単",
              "新潟・芝2000外／稍重レース・前走4-9着相手（3連単最大10点・パターンB）",
              585.8,
              82,
              tfTickets
            )
          }
        }
      }

      if (niLoop === "内") {
        const pickW20i = pickBestKyotoCandidate(
          niRefs,
          niHorseMap,
          (ref, horse) => {
            const cc = courseCodeNi ?? parseCourseCodeFromRaceLabel(race.label)
            return (
              horse.number >= 12 &&
              (cc === "B" || cc === "C" || cc === "D") &&
              !ref.measuredDanger &&
              !ref.completeMinefield
            )
          },
          (r) => r.pWin
        )
        if (pickW20i) {
          addNiigataPlaceWin(
            "NIIGATA_S2000I_WIN1",
            "単勝",
            "新潟・芝2000内／馬番12以上×B/C/Dコース（単勝1点）",
            117.2,
            86,
            pickW20i
          )
        }

        const pickP20i = pickBestKyotoCandidate(
          niRefs,
          niHorseMap,
          (ref, horse) =>
            ref.popularity >= 4 &&
            ref.popularity <= 6 &&
            isMaidenClassRaceOnly(race) &&
            horse.sex === "牡",
          (r) => r.pPlace
        )
        if (pickP20i) {
          addNiigataPlaceWin(
            "NIIGATA_S2000I_PLACE1",
            "複勝",
            "新潟・芝2000内／4-6番人気×未勝利×牡馬（複勝1点）",
            124.2,
            89,
            pickP20i
          )
        }
      }
    }

    if (race.surface === "芝" && race.distance === 2200) {
      if (niigataMeetOpen(race)) {
        const axisE = pickKyotoAxisByPopularity(niRefs, niHorseMap, () => niigataMeetOpen(race))
        if (axisE) {
          const partnersE = pickKyotoPartners(
            niRefs,
            niHorseMap,
            axisE.ref.number,
            (_ref, horse) => {
              const cushion = race.cushionValue
              return (
                typeof cushion === "number" && Number.isFinite(cushion) && cushion < 10.0 && !horse.scratched
              )
            },
            5
          )
          const eTickets = kyotoExactaTickets(axisE, partnersE)
          if (eTickets.length > 0) {
            addHit(
              "NIIGATA_S2200_EXACTA1",
              "馬単",
              "新潟・芝2200／開幕週軸×クッション10.0未満相手（馬単・パターンB）",
              242.7,
              90,
              eTickets
            )
          }
        }
      }
    }
  }

  // --- 17. 函館競馬場（場コード02）個別距離厳選お宝14条件（発走前特徴量のみ・当走脚質不使用） ---
  if (race.venue === "函館" && allHorses && allHorses.length >= 1) {
    const hkRefs = allHorses.filter((h) => h.number > 0)
    const hkHorseMap = horseByNumberMap(race.horses)
    const courseCodeHk = parseCourseCodeFromRaceLabel(race.label)
    const goingHk = (race.trackCondition ?? "").trim()
    const pitPrevL3Hk = (horse: UpcomingHorse): number | null => {
      const fromMap = pitPrevLast3fSecByNumber?.get(horse.number)
      if (fromMap !== undefined && fromMap !== null && Number.isFinite(fromMap)) return fromMap
      return null
    }
    const hakodatePrevLast3fSlow = (horse: UpcomingHorse): boolean => {
      const l3 = pitPrevL3Hk(horse)
      return l3 !== null && l3 > 35
    }

    const addHakodatePlaceWin = (
      ruleId: string,
      kind: "単勝" | "複勝",
      label: string,
      trimmedRoi: number,
      stabilityScore: number,
      pick: KyotoCandidatePick
    ) => {
      addHit(ruleId, kind, label, trimmedRoi, stabilityScore, [
        { kind, horses: [pick.ref.number], text: `${kind} ${pick.ref.label}` },
      ])
    }

    if (race.surface === "ダート" && race.distance === 1000) {
      const pickW = pickBestKyotoCandidate(
        hkRefs,
        hkHorseMap,
        (ref, horse) =>
          kokuraIsPrevSenko(horse, pitPrevRunningStyleByNumber) &&
          hakodatePrevLast3fSlow(horse) &&
          horse.sex === "牡" &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addHakodatePlaceWin(
          "HAKODATE_D1000_WIN1",
          "単勝",
          "函館・ダ1000／前走先行×前走上がり3F35秒超×牡馬（単勝1点）",
          126.8,
          84,
          pickW
        )
      }
    }

    if (race.surface === "ダート" && race.distance === 1700) {
      if (goingHk === "稍重") {
        const axisT = pickKyotoAxisByPopularity(
          hkRefs,
          hkHorseMap,
          (ref, horse) => horse.interval === "連闘" && !ref.measuredDanger && !ref.completeMinefield
        )
        if (axisT) {
          const partnersT = pickKyotoPartners(
            hkRefs,
            hkHorseMap,
            axisT.ref.number,
            (ref) => ref.popularity >= 3 && ref.popularity <= 6 && ref.popularity > 2,
            6
          )
          const trioTickets = kyotoTrioTickets(axisT, partnersT, 15)
          if (trioTickets.length > 0) {
            addHit(
              "HAKODATE_D1700_TRIO1",
              "3連複",
              "函館・ダ1700／連闘軸×稍重×3-6番人気相手（3連複最大15点・パターンB）",
              536.2,
              83,
              trioTickets
            )
          }
        }
      }

      const pickW = pickBestKyotoCandidate(
        hkRefs,
        hkHorseMap,
        (ref, horse) =>
          horse.prevFinish !== null &&
          horse.prevFinish >= 2 &&
          horse.prevFinish <= 3 &&
          winOddsBand3_7(ref.odds) &&
          horse.age === 3 &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addHakodatePlaceWin(
          "HAKODATE_D1700_WIN1",
          "単勝",
          "函館・ダ1700／前走2-3着×単勝3.0-6.9倍×3歳（単勝1点）",
          118.1,
          88,
          pickW
        )
      }

      if (isTwoWinClassRace(race)) {
        const axisE = pickKyotoAxisByPopularity(hkRefs, hkHorseMap, () => isTwoWinClassRace(race))
        if (axisE) {
          const partnersE = pickKyotoPartners(
            hkRefs,
            hkHorseMap,
            axisE.ref.number,
            (ref) => ref.popularity >= 4 && ref.popularity <= 6,
            5
          )
          const eTickets = kyotoExactaTickets(axisE, partnersE)
          if (eTickets.length > 0) {
            addHit(
              "HAKODATE_D1700_EXACTA1",
              "馬単",
              "函館・ダ1700／2勝クラス軸×4-6番人気相手（馬単最大5点・パターンB）",
              102.1,
              85,
              eTickets
            )
          }
        }
      }
    }

    if (race.surface === "芝" && race.distance === 1200) {
      const pickW = pickBestKyotoCandidate(
        hkRefs,
        hkHorseMap,
        (ref, horse) =>
          horse.gate >= 1 &&
          horse.gate <= 3 &&
          winOddsBand3_7(ref.odds) &&
          horse.sex === "牝" &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addHakodatePlaceWin(
          "HAKODATE_S1200_WIN1",
          "単勝",
          "函館・芝1200／枠1-3×単勝3.0-6.9倍×牝馬（単勝1点）",
          133.9,
          86,
          pickW
        )
      }

      const pickP = pickBestKyotoCandidate(
        hkRefs,
        hkHorseMap,
        (ref, horse) =>
          kokuraIsPrevSenko(horse, pitPrevRunningStyleByNumber) &&
          kyotoIntervalMid(horse) &&
          horse.rideStreak === "継続2戦目" &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pPlace
      )
      if (pickP) {
        addHakodatePlaceWin(
          "HAKODATE_S1200_PLACE1",
          "複勝",
          "函館・芝1200／前走先行×中1-3週×継続2戦目（複勝1点）",
          102.5,
          90,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1800) {
      const axisT = pickKyotoAxisByPopularity(hkRefs, hkHorseMap, (ref, horse) => {
        const center = resolveTrainerCenter(horse.trainer)
        return center === "栗東" && !ref.measuredDanger && !ref.completeMinefield
      })
      if (axisT) {
        const partnersT = pickKyotoPartners(
          hkRefs,
          hkHorseMap,
          axisT.ref.number,
          (ref, horse) =>
            horse.gate >= 1 &&
            horse.gate <= 3 &&
            ref.popularity >= 3 &&
            ref.popularity <= 8 &&
            ref.popularity > 2 &&
            !horse.scratched,
          6
        )
        const trioTickets = kyotoTrioTickets(axisT, partnersT, 15)
        if (trioTickets.length > 0) {
          addHit(
            "HAKODATE_S1800_TRIO1",
            "3連複",
            "函館・芝1800／栗東軸×枠1-3相手×3-8番人気（3連複最大15点・パターンB）",
            430,
            84,
            trioTickets
          )
        }
      }

      const pickW = pickBestKyotoCandidate(
        hkRefs,
        hkHorseMap,
        (ref, horse) =>
          horse.gate >= 1 &&
          horse.gate <= 3 &&
          horse.interval === "休み明け" &&
          horse.sex === "牡" &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addHakodatePlaceWin(
          "HAKODATE_S1800_WIN1",
          "単勝",
          "函館・芝1800／枠1-3×休み明け×牡馬（単勝1点）",
          195.8,
          82,
          pickW
        )
      }

      const pickP = pickBestKyotoCandidate(
        hkRefs,
        hkHorseMap,
        (ref, horse) => {
          const cc = courseCodeHk ?? parseCourseCodeFromRaceLabel(race.label)
          return (
            horse.gate >= 1 &&
            horse.gate <= 3 &&
            (cc === "B" || cc === "C" || cc === "D") &&
            !ref.measuredDanger &&
            !ref.completeMinefield
          )
        },
        (r) => r.pPlace
      )
      if (pickP) {
        addHakodatePlaceWin(
          "HAKODATE_S1800_PLACE1",
          "複勝",
          "函館・芝1800／枠1-3×B/C/Dコース（複勝1点）",
          115.5,
          91,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 2000) {
      const pickW = pickBestKyotoCandidate(
        hkRefs,
        hkHorseMap,
        (ref, horse) =>
          ref.popularity >= 4 &&
          ref.popularity <= 9 &&
          isOneWinClassRace(race) &&
          horse.sex === "牡" &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addHakodatePlaceWin(
          "HAKODATE_S2000_WIN1",
          "単勝",
          "函館・芝2000／4-9番人気×1勝クラス×牡馬（単勝1点）",
          211.2,
          81,
          pickW
        )
      }

      const axisQ = pickKyotoAxisByPopularity(
        hkRefs,
        hkHorseMap,
        (ref, horse) => horse.prevFinish === 1 && !ref.measuredDanger && !ref.completeMinefield
      )
      if (axisQ) {
        const partnersQ = pickKyotoPartners(
          hkRefs,
          hkHorseMap,
          axisQ.ref.number,
          (ref) => winOddsBand7_15(ref.odds),
          5
        )
        const qTickets = kyotoQuinellaTickets(axisQ, partnersQ)
        if (qTickets.length > 0) {
          addHit(
            "HAKODATE_S2000_QUINELLA1",
            "馬連",
            "函館・芝2000／前走1着軸×単勝7.0-14.9倍相手（馬連最大5点・パターンB）",
            115.4,
            85,
            qTickets
          )
        }
      }

      const pickP = pickBestKyotoCandidate(
        hkRefs,
        hkHorseMap,
        (ref, horse) =>
          horse.gate >= 4 &&
          horse.gate <= 6 &&
          ref.popularity >= 4 &&
          ref.popularity <= 9 &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pPlace
      )
      if (pickP) {
        addHakodatePlaceWin(
          "HAKODATE_S2000_PLACE1",
          "複勝",
          "函館・芝2000／枠4-6×4-9番人気（複勝1点）",
          100.5,
          89,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 2600) {
      const axisT = pickKyotoAxisByPopularity(
        hkRefs,
        hkHorseMap,
        (ref, horse) =>
          horse.gate >= 4 &&
          horse.gate <= 6 &&
          !ref.measuredDanger &&
          !ref.completeMinefield
      )
      if (axisT && niigataMeetOpen(race)) {
        const partnersT = pickKyotoPartners(
          hkRefs,
          hkHorseMap,
          axisT.ref.number,
          (ref) => ref.popularity >= 3 && ref.popularity <= 12 && ref.popularity > 2,
          6
        )
        const trioTickets = kyotoTrioTickets(axisT, partnersT, 12)
        if (trioTickets.length > 0) {
          addHit(
            "HAKODATE_S2600_TRIO1",
            "3連複",
            "函館・芝2600／枠4-6軸×開幕週×3-12番人気相手（3連複最大12点・パターンB）",
            220.7,
            83,
            trioTickets
          )
        }
      }

      const pickP = pickBestKyotoCandidate(
        hkRefs,
        hkHorseMap,
        (ref, horse) =>
          goingHk === "良" &&
          isOneWinClassRace(race) &&
          horse.sex === "牡" &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pPlace
      )
      if (pickP) {
        addHakodatePlaceWin(
          "HAKODATE_S2600_PLACE1",
          "複勝",
          "函館・芝2600／良馬場×1勝クラス×牡馬（複勝1点）",
          108.5,
          88,
          pickP
        )
      }
    }
  }

  // --- 18. 札幌競馬場（場コード01）個別距離厳選お宝16条件（発走前特徴量のみ・当走脚質不使用） ---
  if (race.venue === "札幌" && allHorses && allHorses.length >= 1) {
    const spRefs = allHorses.filter((h) => h.number > 0)
    const spHorseMap = horseByNumberMap(race.horses)
    const courseCodeSp = parseCourseCodeFromRaceLabel(race.label)
    const goingSp = (race.trackCondition ?? "").trim()

    const addSapporoPlaceWin = (
      ruleId: string,
      kind: "単勝" | "複勝",
      label: string,
      trimmedRoi: number,
      stabilityScore: number,
      pick: KyotoCandidatePick
    ) => {
      addHit(ruleId, kind, label, trimmedRoi, stabilityScore, [
        { kind, horses: [pick.ref.number], text: `${kind} ${pick.ref.label}` },
      ])
    }

    if (race.surface === "ダート" && race.distance === 1000) {
      const pickW = pickBestKyotoCandidate(
        spRefs,
        spHorseMap,
        (ref, horse) =>
          horse.gate >= 7 &&
          horse.gate <= 8 &&
          winOddsBand3_7(ref.odds) &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addSapporoPlaceWin(
          "SAPPORO_D1000_WIN1",
          "単勝",
          "札幌・ダ1000／外枠7-8×単勝3.0-6.9倍（単勝1点）",
          105.2,
          86,
          pickW
        )
      }
    }

    if (race.surface === "ダート" && race.distance === 1700) {
      const pickW = pickBestKyotoCandidate(
        spRefs,
        spHorseMap,
        (ref, horse) =>
          horse.gate >= 4 &&
          horse.gate <= 6 &&
          ref.popularity === 1 &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addSapporoPlaceWin(
          "SAPPORO_D1700_WIN1",
          "単勝",
          "札幌・ダ1700／中枠4-6×1番人気（単勝1点）",
          130.7,
          90,
          pickW
        )
      }

      const axisE = pickKyotoAxisByPopularity(
        spRefs,
        spHorseMap,
        (ref, horse) =>
          horse.gate >= 7 && horse.gate <= 8 && !ref.measuredDanger && !ref.completeMinefield
      )
      if (axisE) {
        const partnersE = pickKyotoPartners(
          spRefs,
          spHorseMap,
          axisE.ref.number,
          (ref) => winOddsBand3_7(ref.odds) && ref.popularity > 2,
          5
        )
        const eTickets = kyotoExactaTickets(axisE, partnersE)
        if (eTickets.length > 0) {
          addHit(
            "SAPPORO_D1700_EXACTA1",
            "馬単",
            "札幌・ダ1700／外枠軸×単勝3.0-6.9倍相手（馬単最大5点・パターンB）",
            170.3,
            85,
            eTickets
          )
        }
      }
    }

    if (race.surface === "芝" && race.distance === 1200) {
      const cc = courseCodeSp ?? parseCourseCodeFromRaceLabel(race.label)
      const isBcd = cc === "B" || cc === "C" || cc === "D"
      if (isBcd && niigataMeetOpen(race)) {
        const axisT1 = pickKyotoAxisByPopularity(spRefs, spHorseMap, () => true)
        if (axisT1) {
          const partnersT1 = pickKyotoPartners(
            spRefs,
            spHorseMap,
            axisT1.ref.number,
            (ref) => ref.popularity >= 3 && ref.popularity <= 6 && ref.popularity > 2,
            6
          )
          const trioTickets1 = kyotoTrioTickets(axisT1, partnersT1, 15)
          if (trioTickets1.length > 0) {
            addHit(
              "SAPPORO_S1200_TRIO1",
              "3連複",
              "札幌・芝1200／B/C/Dコース×開幕週×3-6番人気相手（3連複最大15点・パターンB）",
              279.7,
              84,
              trioTickets1
            )
          }
        }
      }

      if (niigataMeetOpen(race)) {
        const axisT2 = pickKyotoAxisByPopularity(spRefs, spHorseMap, () => true)
        if (axisT2) {
          const partnersT2 = pickKyotoPartners(
            spRefs,
            spHorseMap,
            axisT2.ref.number,
            (ref, horse) =>
              isJockeyTen(horse) &&
              ref.popularity >= 3 &&
              ref.popularity <= 6 &&
              ref.popularity > 2 &&
              !horse.scratched,
            6
          )
          const trioTickets2 = kyotoTrioTickets(axisT2, partnersT2, 15)
          if (trioTickets2.length > 0) {
            addHit(
              "SAPPORO_S1200_TRIO2",
              "3連複",
              "札幌・芝1200／開幕週軸×テン乗り相手×3-6番人気（3連複最大15点・パターンB）",
              247.6,
              86,
              trioTickets2
            )
          }
        }
      }

      const pickW = pickBestKyotoCandidate(
        spRefs,
        spHorseMap,
        (ref, horse) =>
          horse.rideStreak === "継続2戦目" &&
          goingSp === "良" &&
          winOddsBand3_7(ref.odds) &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addSapporoPlaceWin(
          "SAPPORO_S1200_WIN1",
          "単勝",
          "札幌・芝1200／継続2戦目×良馬場×単勝3.0-6.9倍（単勝1点）",
          132.4,
          88,
          pickW
        )
      }

      const pickP = pickBestKyotoCandidate(
        spRefs,
        spHorseMap,
        (ref, horse) =>
          horse.gate >= 7 &&
          horse.gate <= 8 &&
          winOddsBand3_7(ref.odds) &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pPlace
      )
      if (pickP) {
        addSapporoPlaceWin(
          "SAPPORO_S1200_PLACE1",
          "複勝",
          "札幌・芝1200／外枠7-8×単勝3.0-6.9倍（複勝1点）",
          116,
          90,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1500) {
      const pickW = pickBestKyotoCandidate(
        spRefs,
        spHorseMap,
        (ref, horse) =>
          kyotoIntervalMid(horse) &&
          winOddsBand3_7(ref.odds) &&
          sapporoMonthMeet(race) &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addSapporoPlaceWin(
          "SAPPORO_S1500_WIN1",
          "単勝",
          "札幌・芝1500／中1-3週×単勝3.0-6.9倍×7-8月（単勝1点）",
          119.7,
          86,
          pickW
        )
      }

      const pickP = pickBestKyotoCandidate(
        spRefs,
        spHorseMap,
        (ref, horse) =>
          horse.prevFinish !== null &&
          horse.prevFinish >= 2 &&
          horse.prevFinish <= 3 &&
          winOddsBand3_7(ref.odds) &&
          sapporoMonthMeet(race) &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pPlace
      )
      if (pickP) {
        addSapporoPlaceWin(
          "SAPPORO_S1500_PLACE1",
          "複勝",
          "札幌・芝1500／前走2-3着×単勝3.0-6.9倍×7-8月（複勝1点）",
          111.9,
          91,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 1800) {
      const cc = courseCodeSp ?? parseCourseCodeFromRaceLabel(race.label)
      if (cc === "A") {
        const axisT = pickKyotoAxisByPopularity(spRefs, spHorseMap, () => true)
        if (axisT) {
          const partnersT = pickKyotoPartners(
            spRefs,
            spHorseMap,
            axisT.ref.number,
            (ref, horse) =>
              isJockeyTen(horse) &&
              ref.popularity >= 3 &&
              ref.popularity <= 6 &&
              ref.popularity > 2 &&
              !horse.scratched,
            6
          )
          const trioTickets = kyotoTrioTickets(axisT, partnersT, 15)
          if (trioTickets.length > 0) {
            addHit(
              "SAPPORO_S1800_TRIO1",
              "3連複",
              "札幌・芝1800／Aコース×テン乗り相手×3-6番人気（3連複最大15点・パターンB）",
              267.4,
              84,
              trioTickets
            )
          }
        }
      }

      const pickW = pickBestKyotoCandidate(
        spRefs,
        spHorseMap,
        (ref, horse) =>
          horse.interval === "休み明け" &&
          winOddsBand3_7(ref.odds) &&
          sapporoMonthMeet(race) &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addSapporoPlaceWin(
          "SAPPORO_S1800_WIN1",
          "単勝",
          "札幌・芝1800／休み明け×単勝3.0-6.9倍×7-8月（単勝1点）",
          100.3,
          86,
          pickW
        )
      }

      const pickP = pickBestKyotoCandidate(
        spRefs,
        spHorseMap,
        (ref, horse) =>
          kyotoIntervalMid(horse) &&
          niigataMeetOpen(race) &&
          ref.popularity >= 4 &&
          ref.popularity <= 6 &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pPlace
      )
      if (pickP) {
        addSapporoPlaceWin(
          "SAPPORO_S1800_PLACE1",
          "複勝",
          "札幌・芝1800／中1-3週×開幕週×4-6番人気（複勝1点）",
          112.3,
          89,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 2000) {
      const axisT = pickKyotoAxisByPopularity(
        spRefs,
        spHorseMap,
        (ref, horse) => horse.prevFinish === 1 && !ref.measuredDanger && !ref.completeMinefield
      )
      if (axisT) {
        const partnersT = pickKyotoPartners(
          spRefs,
          spHorseMap,
          axisT.ref.number,
          (ref, horse) =>
            pitPrevRunningStyleIs(horse, pitPrevRunningStyleByNumber, "差し") &&
            ref.popularity >= 3 &&
            ref.popularity <= 12 &&
            ref.popularity > 2 &&
            !horse.scratched,
          6
        )
        const trioTickets = kyotoTrioTickets(axisT, partnersT, 12)
        if (trioTickets.length > 0) {
          addHit(
            "SAPPORO_S2000_TRIO1",
            "3連複",
            "札幌・芝2000／前走1着軸×前走脚質差し相手×3-12番人気（3連複最大12点・パターンB）",
            123.6,
            83,
            trioTickets
          )
        }
      }

      const pickW = pickBestKyotoCandidate(
        spRefs,
        spHorseMap,
        (ref, horse) =>
          horse.rideStreak === "継続2戦目" &&
          winOddsBand3_7(ref.odds) &&
          sapporoMonthMeet(race) &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addSapporoPlaceWin(
          "SAPPORO_S2000_WIN1",
          "単勝",
          "札幌・芝2000／継続2戦目×単勝3.0-6.9倍×7-8月（単勝1点）",
          146.7,
          87,
          pickW
        )
      }

      const pickP = pickBestKyotoCandidate(
        spRefs,
        spHorseMap,
        (ref, horse) =>
          horse.gate >= 4 &&
          horse.gate <= 6 &&
          niigataMeetOpen(race) &&
          isKyotoPrevSlowPace(horse) &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pPlace
      )
      if (pickP) {
        addSapporoPlaceWin(
          "SAPPORO_S2000_PLACE1",
          "複勝",
          "札幌・芝2000／中枠×開幕週×前走スローペース（複勝1点）",
          113.8,
          88,
          pickP
        )
      }
    }

    if (race.surface === "芝" && race.distance === 2600) {
      const pickW = pickBestKyotoCandidate(
        spRefs,
        spHorseMap,
        (ref, horse) =>
          horse.distanceChange === "距離延長" &&
          resolveTrainerCenter(horse.trainer) === "栗東" &&
          goingSp === "良" &&
          !ref.measuredDanger &&
          !ref.completeMinefield,
        (r) => r.pWin
      )
      if (pickW) {
        addSapporoPlaceWin(
          "SAPPORO_S2600_WIN1",
          "単勝",
          "札幌・芝2600／距離延長×栗東×良馬場（単勝1点）",
          119.4,
          82,
          pickW
        )
      }
    }
  }

  if (hits.length === 0) {
    return {
      active: false,
      rulesHit: [],
      selectedRules: [],
      tickets: [],
      summary: "",
      passReason: `確実性ガード（5年・OOS双方102%超＆トリム98%超）該当買い目なしのため見送り（${stage.name}・${upsetTier}）`,
    }
  }

  // 1券種につき最上位1ルールを採用し、確実性ガード通過の全該当券種を圧縮なしで提示する
  const bestByKind = new Map<CertaintyTicketKind, CertaintyRuleHit>()
  for (const hit of hits) {
    const prev = bestByKind.get(hit.kind)
    const curRank = hit.trimmedRoi * 0.6 + hit.stabilityScore * 0.4
    const prevRank = prev ? prev.trimmedRoi * 0.6 + prev.stabilityScore * 0.4 : -1
    if (!prev || curRank > prevRank) {
      bestByKind.set(hit.kind, hit)
    }
  }

  const ranked = [...bestByKind.values()].sort(
    (a, b) =>
      b.trimmedRoi * 0.6 + b.stabilityScore * 0.4 - (a.trimmedRoi * 0.6 + a.stabilityScore * 0.4) ||
      b.trimmedRoi - a.trimmedRoi
  )
  let selectedRules = ranked
  let tickets = selectedRules.flatMap((r) => r.tickets)

  const probByNumber = new Map<number, { pWin: number; pPlace: number }>()
  for (const ref of allHorses ?? []) {
    if (ref.number > 0) probByNumber.set(ref.number, { pWin: ref.pWin, pPlace: ref.pPlace })
  }
  for (const ref of markHorses) {
    if (ref.number > 0 && !probByNumber.has(ref.number)) {
      probByNumber.set(ref.number, { pWin: ref.pWin, pPlace: ref.pPlace })
    }
  }
  const capResult = applyCertaintyProbabilityCap({
    tickets,
    selectedRules,
    probByNumber,
    maxPoints: CERTAINTY_MAX_POINTS_PER_RACE,
  })
  tickets = capResult.tickets
  selectedRules = capResult.selectedRules

  const hasKyotoTreasure = selectedRules.some((r) => r.ruleId.startsWith("KYOTO_"))
  const hasNakayamaTreasure = selectedRules.some((r) => r.ruleId.startsWith("NAKAYAMA_"))
  const hasKokuraTreasure = selectedRules.some((r) => r.ruleId.startsWith("KOKURA_"))
  const hasHanshinTreasure = selectedRules.some((r) => r.ruleId.startsWith("HANSHIN_"))
  const hasChukyoTreasure = selectedRules.some((r) => r.ruleId.startsWith("CHUKYO_"))
  const hasFukushimaTreasure = selectedRules.some((r) => r.ruleId.startsWith("FUKUSHIMA_"))
  const hasTokyoTreasure = selectedRules.some((r) => r.ruleId.startsWith("TOKYO_"))
  const hasNiigataTreasure = selectedRules.some((r) => r.ruleId.startsWith("NIIGATA_"))
  const hasHakodateTreasure = selectedRules.some((r) => r.ruleId.startsWith("HAKODATE_"))
  const hasSapporoTreasure = selectedRules.some((r) => r.ruleId.startsWith("SAPPORO_"))
  const venueTreasureParts: string[] = []
  if (hasKyotoTreasure) venueTreasureParts.push("京都")
  if (hasNakayamaTreasure) venueTreasureParts.push("中山")
  if (hasKokuraTreasure) venueTreasureParts.push("小倉")
  if (hasHanshinTreasure) venueTreasureParts.push("阪神")
  if (hasChukyoTreasure) venueTreasureParts.push("中京")
  if (hasFukushimaTreasure) venueTreasureParts.push("福島")
  if (hasTokyoTreasure) venueTreasureParts.push("東京")
  if (hasNiigataTreasure) venueTreasureParts.push("新潟")
  if (hasHakodateTreasure) venueTreasureParts.push("函館")
  if (hasSapporoTreasure) venueTreasureParts.push("札幌")
  const venueTreasureTag =
    venueTreasureParts.length > 0 ? `・${venueTreasureParts.join("・")}個別距離厳選含む` : ""
  const capTag = capResult.capped ? `・確率順${CERTAINTY_MAX_POINTS_PER_RACE}点上限適用` : ""
  const kindsText = selectedRules.map((r) => `${r.kind}${r.tickets.length}点`).join("・")
  const summary = `【確実性ガード通過・全${selectedRules.length}券種提示${venueTreasureTag}${capTag}】${stage.name}／${upsetTier}（${kindsText}：${selectedRules.map((r) => r.label).join(" ／ ")}）`

  return {
    active: true,
    rulesHit: hits,
    selectedRules,
    tickets,
    summary,
    passReason: "",
  }
}

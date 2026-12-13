import type { AiHorsePredictionRecord, RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { hasPopularityData, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"

export type ValueAlertBadge = {
  type: "buy" | "fade"
  text: string
  detail: string
  target: "jockey" | "course"
  score: number
}

export type ValueAlertState = {
  /** 見送るべき条件（6項目のいずれか）に該当するため、買い目・妙味アラートから除外すべきか */
  excluded: boolean
  /** 買いアラート（除外該当時は常に空） */
  buys: ValueAlertBadge[]
  /** 危険・見送りアラート */
  fades: ValueAlertBadge[]
}

function readMetadataNumberSet(meta: Record<string, unknown>, key: string): Set<number> {
  const raw = meta[key]
  if (!Array.isArray(raw)) return new Set<number>()
  return new Set<number>(raw.map(Number).filter(Number.isFinite))
}

function readMetadataStringSet(meta: Record<string, unknown>, key: string): Set<string> {
  const raw = meta[key]
  if (!Array.isArray(raw)) return new Set<string>()
  return new Set<string>(raw.map((v) => String(v ?? "").trim()).filter(Boolean))
}

function readTrainingInfo(
  meta: Record<string, unknown>,
  horseNumber: number,
  horseName: string
): { grade?: string; zscore?: number; summary?: string } | null {
  const mapByNum = meta.trainingByHorse
  const mapByName = meta.trainingByHorseName
  const entry =
    (horseNumber > 0 && mapByNum && typeof mapByNum === "object" && !Array.isArray(mapByNum)
      ? (mapByNum as Record<string, unknown>)[String(horseNumber)]
      : undefined) ??
    (mapByName && typeof mapByName === "object" && !Array.isArray(mapByName)
      ? (mapByName as Record<string, unknown>)[horseName.trim()]
      : undefined)
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null
  const obj = entry as Record<string, unknown>
  return {
    grade: typeof obj.grade === "string" ? obj.grade : undefined,
    zscore: typeof obj.zscore === "number" && Number.isFinite(obj.zscore) ? obj.zscore : undefined,
    summary: typeof obj.summary === "string" ? obj.summary : undefined,
  }
}

function resolveLiveExpectedRoi(
  aiHorse: AiHorsePredictionRecord | null,
  odds: number
): number | null {
  if (!aiHorse) return null
  if (Number.isFinite(odds) && odds > 0 && Number.isFinite(aiHorse.aiWinProb) && aiHorse.aiWinProb > 0) {
    return aiHorse.aiWinProb * odds * 100
  }
  if (typeof aiHorse.expectedRoi === "number" && Number.isFinite(aiHorse.expectedRoi)) {
    return aiHorse.expectedRoi
  }
  return null
}

function isTopEvInRace(
  aiHorse: AiHorsePredictionRecord | null,
  odds: number,
  peers: readonly UpcomingHorse[],
  allAiHorses: readonly AiHorsePredictionRecord[]
): boolean {
  if (!aiHorse || aiHorse.isScratched) return false
  const myEv = resolveLiveExpectedRoi(aiHorse, odds)
  if (myEv === null || myEv < 100) return false
  if (aiHorse.aiEvRank === 1 && typeof aiHorse.expectedRoi === "number" && Number.isFinite(aiHorse.expectedRoi)) {
    return true
  }
  let maxEv = -Infinity
  for (const item of allAiHorses) {
    if (item.isScratched) continue
    const peer = peers.find((p) =>
      item.horseNumber > 0 ? p.number === item.horseNumber : p.name.trim() === item.horse.trim()
    )
    const peerOdds = peer && Number.isFinite(peer.winOdds) && peer.winOdds > 0 ? peer.winOdds : 0
    const ev = resolveLiveExpectedRoi(item, peerOdds)
    if (ev !== null && ev > maxEv) {
      maxEv = ev
    }
  }
  return maxEv >= 100 && Math.abs(myEv - maxEv) < 1e-6
}

/**
 * 2024〜2026年検証に基づく厳選期待値アラート（案2）と、
 * 6項目の「見送るべき条件（危険な人気馬・期待値倒れ除外）」を一貫判定する。
 */
export function evaluateValueAlertState(
  horse: UpcomingHorse,
  race: UpcomingRace,
  peers: UpcomingHorse[],
  aiPrediction?: RaceAiPredictionBundle | null
): ValueAlertState {
  if (horse.scratched) {
    return { excluded: true, buys: [], fades: [] }
  }

  const buys: ValueAlertBadge[] = []
  const fades: ValueAlertBadge[] = []
  let excluded = false

  const { surface } = race
  const { popularity, winOdds, prevFinish, prevSpeedIndex, prevMarginSec, jockey } = horse
  const hasPopularity = hasPopularityData(peers)
  const pop = hasPopularity && popularity > 0 ? popularity : null
  const odds = Number.isFinite(winOdds) && winOdds > 0 ? winOdds : 0

  const allAiHorses = aiPrediction?.horses ?? []
  const aiHorse =
    allAiHorses.find((item) =>
      horse.number > 0 ? item.horseNumber === horse.number : item.horse.trim() === horse.name.trim()
    ) ?? null
  const aiWinRank = aiHorse?.aiWinRank ?? null
  const expectedRoi = resolveLiveExpectedRoi(aiHorse, odds)
  const upsetTier = aiPrediction?.racePrediction?.upsetTier ?? null
  const raceMeta = aiPrediction?.racePrediction?.metadata ?? {}

  const maidenTrapSet = readMetadataNumberSet(raceMeta, "maidenTrapHorses")
  const maidenTrapNameSet = readMetadataStringSet(raceMeta, "maidenTrapHorseNames")
  const overseasSet = readMetadataNumberSet(raceMeta, "overseasReturnHorses")
  const overseasNameSet = readMetadataStringSet(raceMeta, "overseasReturnHorseNames")
  const streak4Set = readMetadataNumberSet(raceMeta, "rideStreak4Horses")
  const streak4NameSet = readMetadataStringSet(raceMeta, "rideStreak4HorseNames")
  const trainInfo = readTrainingInfo(raceMeta, horse.number, horse.name)

  // レース内スピード指数順位
  const validSpeeds = peers
    .filter((p) => !p.scratched)
    .map((p) => p.prevSpeedIndex)
    .filter((s): s is number => s !== null && s > 0)
    .sort((a, b) => b - a)
  const speedRank =
    prevSpeedIndex !== null && prevSpeedIndex > 0 ? validSpeeds.indexOf(prevSpeedIndex) + 1 : null

  const isMaidenRace =
    (race.raceCondition ?? "").includes("未勝利") || race.raceName.includes("未勝利")

  // =========================================================================
  // 1. 見送るべき条件（危険な人気馬・期待値倒れゾーン）6項目
  //    いずれか1つでも該当した場合、買い目・妙味アラートから自動除外する
  // =========================================================================

  // (1) 未勝利戦・キャリア1戦の時計裏付け薄（1〜3番人気）
  const isMaidenWeakClock =
    pop !== null &&
    pop <= 3 &&
    ((horse.number > 0 && maidenTrapSet.has(horse.number)) ||
      maidenTrapNameSet.has(horse.name.trim()) ||
      (isMaidenRace &&
        prevFinish !== null &&
        prevFinish <= 5 &&
        ((speedRank !== null && speedRank >= 6) || (prevMarginSec !== null && prevMarginSec >= 0.7))))
  if (isMaidenWeakClock) {
    excluded = true
    fades.push({
      type: "fade",
      text: "危険:未勝利・時計裏付け薄",
      detail: "未勝利戦の上位人気ですが、前走の走破時計や着差の裏付けが薄く見送り推奨です",
      target: "course",
      score: 56,
    })
  }

  // (2) 海外帰り初戦
  if ((horse.number > 0 && overseasSet.has(horse.number)) || overseasNameSet.has(horse.name.trim())) {
    excluded = true
    fades.push({
      type: "fade",
      text: "危険:海外帰り初戦",
      detail: "海外遠征帰り初戦は目に見えない疲労リスクが高く、回収率が大きく低下するため見送り推奨です",
      target: "course",
      score: 42,
    })
  }

  // (3) 1〜2番人気 × AI予測7位以下
  if (pop !== null && pop <= 2 && aiWinRank !== null && aiWinRank >= 7) {
    excluded = true
    fades.push({
      type: "fade",
      text: "危険人気馬・AI評価下位",
      detail: `${pop}番人気に支持されていますがAI予測${aiWinRank}位と裏付けが薄く、消し・見送り推奨です`,
      target: "course",
      score: 55,
    })
  }

  // (4) 1〜3番人気 × 調教平凡
  const isPoorTraining =
    trainInfo?.grade === "調教平凡" || (typeof trainInfo?.zscore === "number" && trainInfo.zscore <= -1.0)
  if (pop !== null && pop <= 3 && isPoorTraining) {
    excluded = true
    fades.push({
      type: "fade",
      text: "危険人気馬・調教平凡",
      detail: `${pop}番人気ですが最終追切がコース・クラス基準タイムを大きく下回っており、見送り推奨です`,
      target: "course",
      score: 65,
    })
  }

  // (5) 1〜2番人気 × 前走スピード指数が下位（メンバー6位以下）
  if (pop !== null && pop <= 2 && speedRank !== null && speedRank >= 6) {
    excluded = true
    fades.push({
      type: "fade",
      text: "危険人気馬・指数下位",
      detail: `${pop}番人気ですが前走スピード指数がメンバー${speedRank}位と下位で、過剰人気の恐れがあります`,
      target: "course",
      score: 74,
    })
  }

  // (6) 期待値倒れゾーン
  //     (6a) 単勝5.0倍未満のEV100%超え（低倍率のAI過信）
  const isLowOddsOverconfidentEv = odds > 0 && odds < 5.0 && expectedRoi !== null && expectedRoi >= 100
  if (isLowOddsOverconfidentEv) {
    excluded = true
    fades.push({
      type: "fade",
      text: "見送り推奨・低倍率EV過信",
      detail: `単勝${odds.toFixed(1)}倍の低倍率帯はAI過信で期待値倒れになりやすいため、単勝買い目から除外します`,
      target: "course",
      score: 66,
    })
  }

  //     (6b) 単勝30倍超・9番人気以下のAI上位（的中率極低の期待値倒れゾーン）
  const isLongshotOvervaluedAi =
    aiWinRank !== null && aiWinRank <= 3 && odds > 30.0 && pop !== null && pop >= 9
  if (isLongshotOvervaluedAi) {
    excluded = true
  }

  // =========================================================================
  // 2. 特選妙味アラート（買い条件：案2）
  //    見送るべき条件（6項目）に一切該当しない馬のみ判定する
  // =========================================================================
  if (!excluded) {
    const topEv = isTopEvInRace(aiHorse, odds, peers, allAiHorses)
    const isStreak4 =
      (horse.number > 0 && streak4Set.has(horse.number)) ||
      streak4NameSet.has(horse.name.trim()) ||
      horse.rideStreak === "5戦目以上"

    // 買い条件A: 芝 × AI1〜3位 × レース内EV1位（EV100%以上）× 単勝6.0〜30.0倍
    if (
      surface === "芝" &&
      aiWinRank !== null &&
      aiWinRank <= 3 &&
      topEv &&
      odds >= 6.0 &&
      odds <= 30.0
    ) {
      buys.push({
        type: "buy",
        text: "特選妙味:芝AI上位×EV1位",
        detail: `芝コースでAI予測${aiWinRank}位かつレース内EV1位（${Math.round(expectedRoi ?? 100)}%）・単勝${odds.toFixed(1)}倍の好回収ゾーンです`,
        target: "course",
        score: 120,
      })
    }

    // 買い条件B: 中波乱レース × AI1位 × 当日3〜8番人気
    if (upsetTier === "中波乱" && aiWinRank === 1 && pop !== null && pop >= 3 && pop <= 8) {
      buys.push({
        type: "buy",
        text: "特選妙味:中波乱AI本命穴",
        detail: `中波乱レースでAI予測1位ながら${pop}番人気に留まっており、高回収率が期待できる過小評価ゾーンです`,
        target: "course",
        score: 150,
      })
    }

    // 買い条件C: 4戦連続騎乗 × レース内EV1位（EV100%以上）× 単勝6.0〜50.0倍
    if (isStreak4 && topEv && odds >= 6.0 && odds <= 50.0) {
      buys.push({
        type: "buy",
        text: "特選妙味:4戦連続騎乗×EV1位",
        detail: `${jockey}騎手の4戦以上連続騎乗かつレース内EV1位（${Math.round(expectedRoi ?? 100)}%）・単勝${odds.toFixed(1)}倍の勝負気配です`,
        target: "jockey",
        score: 118,
      })
    }
  }

  buys.sort((a, b) => b.score - a.score)
  fades.sort((a, b) => a.score - b.score)

  return { excluded, buys, fades }
}

/** 6項目の除外条件（危険な人気馬・期待値倒れゾーン）に該当するか判定する。 */
export function isValueExcludedHorse(
  horse: UpcomingHorse,
  race: UpcomingRace,
  peers: UpcomingHorse[],
  aiPrediction?: RaceAiPredictionBundle | null
): boolean {
  return evaluateValueAlertState(horse, race, peers, aiPrediction).excluded
}

/** 出走表・詳細モーダルに表示する特選妙味アラート・危険アラートを返す（最大2個）。 */
export function detectValueAlerts(
  horse: UpcomingHorse,
  race: UpcomingRace,
  peers: UpcomingHorse[],
  aiPrediction?: RaceAiPredictionBundle | null
): ValueAlertBadge[] {
  const { excluded, buys, fades } = evaluateValueAlertState(horse, race, peers, aiPrediction)
  if (excluded) {
    return fades.slice(0, 2)
  }
  return buys.slice(0, 2)
}

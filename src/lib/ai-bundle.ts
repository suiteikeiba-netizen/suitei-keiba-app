import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"

/** 出走表・期待値・スコアに使える AI 勝率が1頭以上あるか。空配列・unavailable は false。 */
export function raceAiBundleHasUsableProbs(bundle: RaceAiPredictionBundle | null | undefined): boolean {
  if (!bundle?.horses?.length) return false
  return bundle.horses.some(
    (horse) => !horse.isScratched && Number.isFinite(horse.aiWinProb) && horse.aiWinProb > 0
  )
}

/** 最初に有効な勝率を持つバンドルを返す。全て無効なら null。 */
export function pickRaceAiBundle(
  ...candidates: Array<RaceAiPredictionBundle | null | undefined>
): RaceAiPredictionBundle | null {
  for (const bundle of candidates) {
    if (raceAiBundleHasUsableProbs(bundle)) return bundle!
  }
  return null
}

/** ロック済みは analysis 内スナップショット優先。未ロックは cached と analysis のいずれか有効分。 */
export function resolveRaceAiBundle(input: {
  locked: boolean
  cachedAi?: RaceAiPredictionBundle | null
  analysisAi?: RaceAiPredictionBundle | null
}): RaceAiPredictionBundle | null {
  const { locked, cachedAi, analysisAi } = input
  if (locked) {
    return pickRaceAiBundle(analysisAi, cachedAi) ?? analysisAi ?? cachedAi ?? null
  }
  return pickRaceAiBundle(cachedAi, analysisAi) ?? cachedAi ?? analysisAi ?? null
}

export function racePayloadHasUsableAi(payload: {
  aiPrediction?: RaceAiPredictionBundle | null
  analysis?: { aiPrediction?: RaceAiPredictionBundle | null } | null
}): boolean {
  return (
    raceAiBundleHasUsableProbs(payload.aiPrediction) ||
    raceAiBundleHasUsableProbs(payload.analysis?.aiPrediction ?? null)
  )
}

/** DBの predicted_at 比較用。バンドル内の最新推論時刻（ms）。 */
export function raceAiPredictedAtMs(bundle: RaceAiPredictionBundle | null | undefined): number {
  if (!bundle) return 0
  let max = 0
  const bump = (iso: string) => {
    const t = Date.parse(iso)
    if (Number.isFinite(t)) max = Math.max(max, t)
  }
  if (bundle.racePrediction?.predictedAt) bump(bundle.racePrediction.predictedAt)
  for (const horse of bundle.horses ?? []) {
    if (horse.predictedAt) bump(horse.predictedAt)
  }
  return max
}

export function racePayloadAiPredictedAtMs(payload: {
  aiPrediction?: RaceAiPredictionBundle | null
  analysis?: { aiPrediction?: RaceAiPredictionBundle | null } | null
}): number {
  return Math.max(
    raceAiPredictedAtMs(payload.aiPrediction),
    raceAiPredictedAtMs(payload.analysis?.aiPrediction ?? null)
  )
}
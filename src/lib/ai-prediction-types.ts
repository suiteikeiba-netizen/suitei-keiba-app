export type AiModelRunRecord = {
  modelVersion: string
  algorithm: string
  role: string
  isActive: boolean
  featureVersion: string
  calibrationVersion: string
  trainingStartedAt: string | null
  trainingCompletedAt: string | null
  trainDateMin: string | null
  trainDateMax: string | null
  validDateMin: string | null
  validDateMax: string | null
  calibDateMin: string | null
  calibDateMax: string | null
  testDateMin: string | null
  testDateMax: string | null
  metrics: Record<string, unknown>
  config: Record<string, unknown>
}

export type AiRacePredictionRecord = {
  raceId: string
  raceKey: string
  raceDate: string
  venue: string
  raceNo: number
  modelVersion: string
  upsetModelVersion: string
  probFav1Loses: number
  probUpsetTop3: number
  upsetScore: number
  upsetTier: "低波乱" | "中波乱" | "高波乱"
  raceUncertainty: number
  hasMarketOdds: boolean
  topWinGap: number
  horseCount: number
  metadata: Record<string, unknown>
  predictedAt: string
}

export type AiHorsePredictionRecord = {
  id: string
  raceId: string
  raceKey: string
  raceDate: string
  horseNumber: number
  horse: string
  isScratched: boolean
  modelVersion: string
  calibrationVersion: string
  aiWinProb: number
  aiWinProbRaw: number
  aiWinRank: number | null
  aiTop2ProbGap: number | null
  aiProbDiffFromTop: number | null
  aiPredictionConfidence: number | null
  suiteiBaseScore: number | null
  winOdds: number | null
  marketImpliedProb: number | null
  marketImpliedProbNorm: number | null
  expectedRoi: number | null
  expectedEdge: number | null
  probEdge: number | null
  aiEvRank: number | null
  evComputable: boolean
  predictedAt: string
}

export type RaceAiPredictionBundle = {
  racePrediction: AiRacePredictionRecord | null
  horses: AiHorsePredictionRecord[]
  models: AiModelRunRecord[]
  source: "database" | "database-empty" | "local-cache" | "error" | "unavailable"
}

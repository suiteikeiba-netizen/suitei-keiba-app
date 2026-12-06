import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { evaluateRace, type HorseEvaluation } from "@/lib/card"
import { diagnoseField, type ChaosDiagnosis } from "@/lib/chaos"
import { buildForecast, type RaceForecast } from "@/lib/forecast"
import type { RaceEntry } from "@/lib/types"
import type { UpcomingRace } from "@/lib/upcoming"
import { inDataWindow, todayInTokyo } from "@/lib/window"

export type EvaluatedHorseEntry = {
  horseNumber: number
  evaluation: HorseEvaluation
}

export type ComputedRaceAnalysis = {
  evaluated: EvaluatedHorseEntry[]
  diagnosis: ChaosDiagnosis
  forecast: RaceForecast
  referenceCount: number
}

/**
 * 出走表の評価・波乱度診断・予想組み立てをサーバー側で一括計算する。
 * 新AI予測（勝率・波乱度）を主軸（7割）に、コース適性・買い条件（3割）を合成して計算済み結果だけを返す。
 */
export function computeRaceAnalysis(
  race: UpcomingRace,
  scoreEntries: RaceEntry[],
  asOf = todayInTokyo(),
  aiPrediction?: RaceAiPredictionBundle | null
): ComputedRaceAnalysis {
  const seen = new Set<string>()
  const recent: RaceEntry[] = []
  for (const entry of scoreEntries) {
    if (!entry.id || seen.has(entry.id)) continue
    seen.add(entry.id)
    if (inDataWindow(entry, "standard", asOf)) recent.push(entry)
  }

  const rows = evaluateRace(race, recent, aiPrediction)
  const diagnosis = diagnoseField(race, rows, recent)
  const forecast = buildForecast(race, rows, diagnosis, recent, aiPrediction)

  return {
    evaluated: rows.map((row) => ({
      horseNumber: row.horse.number,
      evaluation: row.evaluation,
    })),
    diagnosis,
    forecast,
    referenceCount: recent.length,
  }
}

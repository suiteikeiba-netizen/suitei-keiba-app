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
 * 既存の evaluateRace / diagnoseField / buildForecast ロジックをそのまま利用し、
 * 大量の過去生データ(数MB)の代わりに計算済み結果(約15KB)だけをクライアントへ返す。
 */
export function computeRaceAnalysis(
  race: UpcomingRace,
  scoreEntries: RaceEntry[],
  asOf = todayInTokyo()
): ComputedRaceAnalysis {
  const seen = new Set<string>()
  const recent: RaceEntry[] = []
  for (const entry of scoreEntries) {
    if (!entry.id || seen.has(entry.id)) continue
    seen.add(entry.id)
    if (inDataWindow(entry, "standard", asOf)) recent.push(entry)
  }

  const rows = evaluateRace(race, recent)
  const diagnosis = diagnoseField(race, rows, recent)
  const forecast = buildForecast(race, rows, diagnosis, recent)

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

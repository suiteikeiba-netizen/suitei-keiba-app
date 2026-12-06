import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { evaluateRace, type HorseEvaluation } from "@/lib/card"
import { diagnoseField, type ChaosDiagnosis } from "@/lib/chaos"
import { buildForecast, type RaceForecast } from "@/lib/forecast"
import { buildRaceLockStatus, type RaceLockStatus } from "@/lib/race-lock"
import type { FrozenRaceSnapshot } from "@/lib/race-lock-server"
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
  lockStatus: RaceLockStatus
}

function readAiLockMetadata(aiPrediction?: RaceAiPredictionBundle | null) {
  const meta = aiPrediction?.racePrediction?.metadata ?? {}
  const locked = meta.locked === true
  const lockedAt = typeof meta.lockedAt === "string" && meta.lockedAt.trim() ? meta.lockedAt.trim() : null
  const updatedAt =
    (typeof meta.updatedAt === "string" && meta.updatedAt.trim() ? meta.updatedAt.trim() : null) ??
    (aiPrediction?.racePrediction?.predictedAt || null)
  return { locked, lockedAt, updatedAt }
}

/**
 * 出走表の評価・波乱度診断・予想組み立てをサーバー側で一括計算する。
 * 発走10分前を過ぎて確定ロック済みのレースは、保存済みの確定スナップショット（印・AIスコア・買い目プラン）を
 * そのまま返し、以降のオッズ変動や結果確定によって印・評価が上書きされないようにする。
 */
export function computeRaceAnalysis(
  race: UpcomingRace,
  scoreEntries: RaceEntry[],
  asOf = todayInTokyo(),
  aiPrediction?: RaceAiPredictionBundle | null,
  frozenSnapshot?: FrozenRaceSnapshot | null
): ComputedRaceAnalysis {
  const aiMeta = readAiLockMetadata(aiPrediction)
  const hasConfirmedResult = Boolean((race.payouts && race.payouts.length > 0) || (race.results && race.results.length > 0))
  const lockStatus = buildRaceLockStatus({
    meetingDate: race.meetingDate,
    postTime: race.postTime,
    hasConfirmedResult,
    lockedFromDb: Boolean(frozenSnapshot?.locked || aiMeta.locked),
    lockedAt: frozenSnapshot?.lockedAt ?? aiMeta.lockedAt ?? frozenSnapshot?.frozenAt ?? null,
    updatedAt: frozenSnapshot?.updatedAt ?? aiMeta.updatedAt ?? frozenSnapshot?.frozenAt ?? null,
  })

  // 発走10分前ロック済みかつフルスナップショットがある場合は、完全固定済みの評価・印・買い目をそのまま返す
  if (lockStatus.locked && frozenSnapshot?.analysis) {
    const snap = frozenSnapshot.analysis
    const byNum = new Map(snap.evaluated.map((item) => [item.horseNumber, item.evaluation]))
    if (race.horses.every((h) => byNum.has(h.number))) {
      return {
        evaluated: snap.evaluated,
        diagnosis: snap.diagnosis,
        forecast: snap.forecast,
        referenceCount: snap.referenceCount,
        lockStatus,
      }
    }
  }

  const seen = new Set<string>()
  const recent: RaceEntry[] = []
  for (const entry of scoreEntries) {
    if (!entry.id || seen.has(entry.id)) continue
    seen.add(entry.id)
    if (inDataWindow(entry, "standard", asOf)) recent.push(entry)
  }

  const rows = evaluateRace(race, recent, aiPrediction)
  const diagnosis = diagnoseField(race, rows, recent)
  const baseForecast = buildForecast(race, rows, diagnosis, recent, aiPrediction)

  let evaluated: EvaluatedHorseEntry[] = rows.map((row) => ({
    horseNumber: row.horse.number,
    evaluation: row.evaluation,
  }))
  let forecast = baseForecast

  // 旧形式の ai_mark_logs（marks / scores / plan のみ）しかない場合も、ロック後は印・スコア・買い目を完全固定する
  if (lockStatus.locked && frozenSnapshot) {
    if (frozenSnapshot.scores && frozenSnapshot.scores.length > 0) {
      const scoreMap = new Map(frozenSnapshot.scores.map((s) => [s.number, s]))
      evaluated = evaluated.map((item) => {
        const saved = scoreMap.get(item.horseNumber)
        if (!saved) return item
        return {
          ...item,
          evaluation: {
            ...item.evaluation,
            score: saved.score,
          },
        }
      })
    }
    if (frozenSnapshot.marks && frozenSnapshot.marks.length > 0) {
      forecast = {
        ...forecast,
        marks: frozenSnapshot.marks,
        best: frozenSnapshot.best ?? forecast.best,
        plan: frozenSnapshot.plan ?? forecast.plan,
        basis: frozenSnapshot.basis ?? forecast.basis,
        strategy: frozenSnapshot.strategy ?? forecast.strategy,
      }
    }
  }

  return {
    evaluated,
    diagnosis,
    forecast,
    referenceCount: recent.length,
    lockStatus,
  }
}

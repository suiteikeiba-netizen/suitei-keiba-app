// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { evaluateRace, type HorseEvaluation } from "@/lib/card"
import { diagnoseField, type ChaosDiagnosis } from "@/lib/chaos"
import { buildForecast, type RaceForecast } from "@/lib/forecast"
import { buildRaceLockStatus, isPastLockCutoff, type LockedHorseOdds, type RaceLockStatus } from "@/lib/race-lock"
import type { FrozenRaceSnapshot } from "@/lib/race-lock-server"
import type { RaceEntry } from "@/lib/types"
import { horseIdentityKey, isPreDrawRace, type UpcomingRace } from "@/lib/upcoming"
import { detectValueAlerts, type ValueAlertBadge } from "@/lib/value-alerts"
import { inDataWindow, todayInTokyo } from "@/lib/window"

export type EvaluatedHorseEntry = {
  horseNumber: number
  horseName?: string
  evaluation: HorseEvaluation
}

export type ComputedRaceAnalysis = {
  evaluated: EvaluatedHorseEntry[]
  diagnosis: ChaosDiagnosis
  forecast: RaceForecast
  referenceCount: number
  lockStatus: RaceLockStatus
  /** ロック確定時点（または計算時点）のAI勝率・期待値・波乱度 */
  aiPrediction?: RaceAiPredictionBundle | null
  /** ロック確定時点の各馬単勝オッズ・人気（キーは馬番文字列） */
  lockedOddsByNumber?: Record<string, LockedHorseOdds> | null
  /** 計算済み／ロック確定済みの買い・消しアラート（キーは馬番文字列） */
  alertsByNumber?: Record<string, ValueAlertBadge[]> | null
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

export function buildAlertsByNumber(
  race: UpcomingRace,
  aiPrediction?: RaceAiPredictionBundle | null
): Record<string, ValueAlertBadge[]> {
  const map: Record<string, ValueAlertBadge[]> = {}
  for (const horse of race.horses) {
    map[horseIdentityKey(horse)] = detectValueAlerts(horse, race, race.horses, aiPrediction)
  }
  return map
}

export function buildOddsByNumber(race: UpcomingRace): Record<string, LockedHorseOdds> {
  const map: Record<string, LockedHorseOdds> = {}
  for (const horse of race.horses) {
    map[horseIdentityKey(horse)] = {
      winOdds: Number.isFinite(horse.winOdds) && horse.winOdds > 0 ? horse.winOdds : 0,
      popularity: Number.isFinite(horse.popularity) && horse.popularity > 0 ? horse.popularity : 0,
    }
  }
  return map
}

/**
 * 発走10分前ロック済みで、保存済みフルスナップショットが全頭分そろっている。
 * このとき過去走・騎手統計・スコア用成績の再計算は不要。
 */
export function canServeFrozenAnalysis(
  race: UpcomingRace,
  frozenSnapshot?: FrozenRaceSnapshot | null
): boolean {
  if (isPreDrawRace(race)) return false
  const snap = frozenSnapshot?.analysis
  if (!snap || race.horses.length === 0) return false
  const covered = race.horses.every((horse) => snap.evaluated.some((item) => item.horseNumber === horse.number))
  if (!covered) return false
  const hasConfirmedResult = Boolean((race.payouts && race.payouts.length > 0) || (race.results && race.results.length > 0))
  return isPastLockCutoff(race.meetingDate, race.postTime, Date.now(), hasConfirmedResult)
}

/**
 * 出走表の評価・波乱度診断・予想組み立てをサーバー側で一括計算する。
 * 発走10分前を過ぎて確定ロック済みのレースは、保存済みの検証済みフルスナップショット
 * （印・AIスコア・AI勝率・期待値・確定時点オッズ・アラート・買い目プラン一式）をそのまま返し、
 * 以降のオッズ変動や結果確定によって画面上の数値が一切上書きされないようにする。
 * 旧形式（analysis 無し）の不完全ログは混在バグ防止のため部分適用しない。
 */
export function computeRaceAnalysis(
  race: UpcomingRace,
  scoreEntries: RaceEntry[],
  asOf = todayInTokyo(),
  aiPrediction?: RaceAiPredictionBundle | null,
  frozenSnapshot?: FrozenRaceSnapshot | null
): ComputedRaceAnalysis {
  const preDraw = isPreDrawRace(race)
  const aiMeta = readAiLockMetadata(aiPrediction)
  const hasConfirmedResult = Boolean((race.payouts && race.payouts.length > 0) || (race.results && race.results.length > 0))
  const snapAnalysis = preDraw ? null : (frozenSnapshot?.analysis ?? null)
  const hasCompleteSnapshot = Boolean(
    !preDraw &&
      snapAnalysis &&
      race.horses.length > 0 &&
      race.horses.every((h) => snapAnalysis.evaluated.some((item) => item.horseNumber === h.number))
  )

  const lockStatus: RaceLockStatus = preDraw
    ? {
        locked: false,
        pastCutoff: false,
        hasVerifiedSnapshot: false,
        lockCutoffAt: null,
        timestampAt: aiMeta.updatedAt ?? null,
        timeLabel: "",
        statusText: "枠順確定前（AI暫定評価）※金曜の枠順確定後に最終評価へ自動更新されます",
      }
    : buildRaceLockStatus({
        meetingDate: race.meetingDate,
        postTime: race.postTime,
        hasConfirmedResult,
        lockedFromDb: Boolean(hasCompleteSnapshot && frozenSnapshot?.locked),
        hasVerifiedSnapshot: hasCompleteSnapshot,
        lockedAt: hasCompleteSnapshot && frozenSnapshot?.locked ? (frozenSnapshot.lockedAt ?? null) : null,
        updatedAt: hasCompleteSnapshot
          ? (frozenSnapshot?.updatedAt ?? aiMeta.updatedAt ?? frozenSnapshot?.frozenAt ?? null)
          : (aiMeta.updatedAt ?? null),
      })

  // 発走10分前ロック済みかつフルスナップショットがある場合は、完全固定済みの評価・印・AI予測・オッズ・アラートをそのまま返す
  if (lockStatus.locked && snapAnalysis) {
    const lockedAi = snapAnalysis.aiPrediction ?? aiPrediction ?? null
    const lockedAlerts = snapAnalysis.alertsByNumber ?? buildAlertsByNumber(race, lockedAi)
    return {
      evaluated: snapAnalysis.evaluated,
      diagnosis: snapAnalysis.diagnosis,
      forecast: snapAnalysis.forecast,
      referenceCount: snapAnalysis.referenceCount,
      lockStatus,
      aiPrediction: lockedAi,
      lockedOddsByNumber: snapAnalysis.oddsByNumber ?? null,
      alertsByNumber: lockedAlerts,
    }
  }

  const seen = new Set<string>()
  const recent: RaceEntry[] = []
  for (const entry of scoreEntries) {
    if (!entry.id || seen.has(entry.id)) continue
    seen.add(entry.id)
    if (inDataWindow(entry, "standard", asOf)) recent.push(entry)
  }

  // referenceCount（recent.length）が 0 でも aiPrediction があれば AI 実力点・期待値・印は evaluateRace 内で算出する。
  const rows = evaluateRace(race, recent, aiPrediction)
  const diagnosis = diagnoseField(race, rows, recent)
  const forecast = buildForecast(race, rows, diagnosis, recent, aiPrediction)

  const evaluated: EvaluatedHorseEntry[] = rows.map((row) => ({
    horseNumber: row.horse.number,
    horseName: row.horse.name,
    evaluation: row.evaluation,
  }))
  const alertsByNumber = buildAlertsByNumber(race, aiPrediction)

  return {
    evaluated,
    diagnosis,
    forecast,
    referenceCount: recent.length,
    lockStatus,
    aiPrediction: aiPrediction ?? null,
    lockedOddsByNumber: null,
    alertsByNumber,
  }
}

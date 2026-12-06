import "server-only"

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { createServerSupabase } from "@/lib/supabase-server"
import type {
  AiHorsePredictionRecord,
  AiModelRunRecord,
  AiRacePredictionRecord,
  RaceAiPredictionBundle,
} from "@/lib/ai-prediction-types"

export type {
  AiHorsePredictionRecord,
  AiModelRunRecord,
  AiRacePredictionRecord,
  RaceAiPredictionBundle,
}

type RawRow = Record<string, unknown>

const LOCAL_CACHE_PATH = path.join(process.cwd(), "ml", "artifacts", "latest_upcoming_predictions.json")
const CACHE_TTL_MS = 60 * 1000
let supabaseTableMissingUntil = 0

type ModelsResult = {
  models: AiModelRunRecord[]
  source: "database" | "local-cache" | "unavailable"
}
type MeetingPredictionsResult = {
  raceDate: string | null
  races: AiRacePredictionRecord[]
  topValueHorses: AiHorsePredictionRecord[]
  models: AiModelRunRecord[]
  source: "database" | "local-cache" | "unavailable"
}

let activeModelsCache: { at: number; data: ModelsResult } | null = null
let activeModelsPending: Promise<ModelsResult> | null = null
const racePredictionCache = new Map<string, { at: number; data: RaceAiPredictionBundle }>()
const racePredictionPending = new Map<string, Promise<RaceAiPredictionBundle>>()
const meetingPredictionCache = new Map<string, { at: number; data: MeetingPredictionsResult }>()
const meetingPredictionPending = new Map<string, Promise<MeetingPredictionsResult>>()

function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

function str(v: unknown): string {
  return v === null || v === undefined ? "" : String(v)
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function mapModelRow(r: RawRow): AiModelRunRecord {
  return {
    modelVersion: str(r.model_version),
    algorithm: str(r.algorithm),
    role: str(r.role),
    isActive: Boolean(r.is_active),
    featureVersion: str(r.feature_version),
    calibrationVersion: str(r.calibration_version),
    trainingStartedAt: r.training_started_at ? str(r.training_started_at) : null,
    trainingCompletedAt: r.training_completed_at ? str(r.training_completed_at) : null,
    trainDateMin: r.train_date_min ? str(r.train_date_min) : null,
    trainDateMax: r.train_date_max ? str(r.train_date_max) : null,
    validDateMin: r.valid_date_min ? str(r.valid_date_min) : null,
    validDateMax: r.valid_date_max ? str(r.valid_date_max) : null,
    calibDateMin: r.calib_date_min ? str(r.calib_date_min) : null,
    calibDateMax: r.calib_date_max ? str(r.calib_date_max) : null,
    testDateMin: r.test_date_min ? str(r.test_date_min) : null,
    testDateMax: r.test_date_max ? str(r.test_date_max) : null,
    metrics: obj(r.metrics),
    config: obj(r.config),
  }
}

function mapRaceRow(r: RawRow): AiRacePredictionRecord {
  const tierRaw = str(r.upset_tier)
  const upsetTier: AiRacePredictionRecord["upsetTier"] =
    tierRaw === "低波乱" || tierRaw === "高波乱" ? tierRaw : "中波乱"
  return {
    raceId: str(r.race_id),
    raceKey: str(r.race_key),
    raceDate: str(r.race_date).slice(0, 10),
    venue: str(r.venue),
    raceNo: Number(r.race_no ?? 0),
    modelVersion: str(r.model_version),
    upsetModelVersion: str(r.upset_model_version),
    probFav1Loses: Number(r.prob_fav1_loses ?? 0),
    probUpsetTop3: Number(r.prob_upset_top3 ?? 0),
    upsetScore: Number(r.upset_score ?? 50),
    upsetTier,
    raceUncertainty: Number(r.race_uncertainty ?? 0),
    hasMarketOdds: Boolean(r.has_market_odds),
    topWinGap: Number(r.top_win_gap ?? 0),
    horseCount: Number(r.horse_count ?? 0),
    metadata: obj(r.metadata),
    predictedAt: str(r.predicted_at),
  }
}

function mapHorseRow(r: RawRow): AiHorsePredictionRecord {
  return {
    id: str(r.id),
    raceId: str(r.race_id),
    raceKey: str(r.race_key),
    raceDate: str(r.race_date).slice(0, 10),
    horseNumber: Number(r.horse_number ?? 0),
    horse: str(r.horse),
    isScratched: Boolean(r.is_scratched),
    modelVersion: str(r.model_version),
    calibrationVersion: str(r.calibration_version),
    aiWinProb: Number(r.ai_win_prob ?? 0),
    aiWinProbRaw: Number(r.ai_win_prob_raw ?? 0),
    aiWinRank: numOrNull(r.ai_win_rank),
    aiTop2ProbGap: numOrNull(r.ai_top2_prob_gap),
    aiProbDiffFromTop: numOrNull(r.ai_prob_diff_from_top),
    aiPredictionConfidence: numOrNull(r.ai_prediction_confidence),
    suiteiBaseScore: numOrNull(r.suitei_base_score),
    winOdds: numOrNull(r.win_odds),
    marketImpliedProb: numOrNull(r.market_implied_prob),
    marketImpliedProbNorm: numOrNull(r.market_implied_prob_norm),
    expectedRoi: numOrNull(r.expected_roi),
    expectedEdge: numOrNull(r.expected_edge),
    probEdge: numOrNull(r.prob_edge),
    aiEvRank: numOrNull(r.ai_ev_rank),
    evComputable: Boolean(r.ev_computable),
    predictedAt: str(r.predicted_at),
  }
}

function readLocalInferenceCache(): {
  models: AiModelRunRecord[]
  races: AiRacePredictionRecord[]
  horses: AiHorsePredictionRecord[]
} | null {
  try {
    if (!existsSync(LOCAL_CACHE_PATH)) return null
    const parsed = JSON.parse(readFileSync(LOCAL_CACHE_PATH, "utf-8")) as {
      models?: RawRow[]
      races?: RawRow[]
      horses?: RawRow[]
    }
    return {
      models: Array.isArray(parsed.models) ? parsed.models.map(mapModelRow) : [],
      races: Array.isArray(parsed.races) ? parsed.races.map(mapRaceRow) : [],
      horses: Array.isArray(parsed.horses) ? parsed.horses.map(mapHorseRow) : [],
    }
  } catch {
    return null
  }
}

function isMissingRelationError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  const msg = error.message ?? ""
  return error.code === "PGRST205" || msg.includes("Could not find the table") || msg.includes("does not exist")
}

export async function loadActiveAiModels(): Promise<ModelsResult> {
  const now = Date.now()
  if (activeModelsCache && now - activeModelsCache.at < CACHE_TTL_MS) return activeModelsCache.data
  if (activeModelsPending) return activeModelsPending

  activeModelsPending = (async (): Promise<ModelsResult> => {
    if (Date.now() >= supabaseTableMissingUntil) {
      try {
        const supabase = createServerSupabase()
        const { data, error } = await supabase
          .from("ai_model_runs")
          .select("*")
          .order("is_active", { ascending: false })
          .order("model_version", { ascending: true })
        if (error) {
          if (isMissingRelationError(error)) supabaseTableMissingUntil = Date.now() + CACHE_TTL_MS
        } else if (data && data.length > 0) {
          const result: ModelsResult = { models: (data as RawRow[]).map(mapModelRow), source: "database" }
          activeModelsCache = { at: Date.now(), data: result }
          return result
        }
      } catch {
        // Fall back gracefully
      }
    }
    const local = readLocalInferenceCache()
    if (local && local.models.length > 0) {
      const result: ModelsResult = { models: local.models, source: "local-cache" }
      activeModelsCache = { at: Date.now(), data: result }
      return result
    }
    return { models: [], source: "unavailable" }
  })().finally(() => {
    activeModelsPending = null
  })

  return activeModelsPending
}

export async function loadAiPredictionsForRace(raceId: string): Promise<RaceAiPredictionBundle> {
  if (!raceId) {
    return { racePrediction: null, horses: [], models: [], source: "unavailable" }
  }
  const now = Date.now()
  const hit = racePredictionCache.get(raceId)
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.data
  const inflight = racePredictionPending.get(raceId)
  if (inflight) return inflight

  const task = (async (): Promise<RaceAiPredictionBundle> => {
    if (Date.now() >= supabaseTableMissingUntil) {
      try {
        const supabase = createServerSupabase()
        const [raceRes, horseRes, modelRes] = await Promise.all([
          supabase.from("ai_race_predictions").select("*").eq("race_id", raceId).maybeSingle(),
          supabase.from("ai_horse_predictions").select("*").eq("race_id", raceId).order("horse_number", { ascending: true }),
          supabase.from("ai_model_runs").select("*").eq("is_active", true),
        ])
        const firstErr = raceRes.error || horseRes.error || modelRes.error
        if (firstErr) {
          if (isMissingRelationError(firstErr)) supabaseTableMissingUntil = Date.now() + CACHE_TTL_MS
        } else if (raceRes.data || (horseRes.data && horseRes.data.length > 0)) {
          const result: RaceAiPredictionBundle = {
            racePrediction: raceRes.data ? mapRaceRow(raceRes.data as RawRow) : null,
            horses: Array.isArray(horseRes.data) ? (horseRes.data as RawRow[]).map(mapHorseRow) : [],
            models: Array.isArray(modelRes.data) ? (modelRes.data as RawRow[]).map(mapModelRow) : [],
            source: "database",
          }
          racePredictionCache.set(raceId, { at: Date.now(), data: result })
          return result
        }
      } catch {
        // Fall back gracefully
      }
    }

    const local = readLocalInferenceCache()
    if (local) {
      const racePrediction = local.races.find((r) => r.raceId === raceId) ?? null
      const horses = local.horses
        .filter((h) => h.raceId === raceId)
        .sort((a, b) => a.horseNumber - b.horseNumber)
      if (racePrediction || horses.length > 0) {
        const result: RaceAiPredictionBundle = {
          racePrediction,
          horses,
          models: local.models.filter((m) => m.isActive),
          source: "local-cache",
        }
        racePredictionCache.set(raceId, { at: Date.now(), data: result })
        return result
      }
    }

    return { racePrediction: null, horses: [], models: [], source: "unavailable" }
  })().finally(() => {
    racePredictionPending.delete(raceId)
  })

  racePredictionPending.set(raceId, task)
  return task
}

export async function loadAiMeetingPredictions(raceDate?: string): Promise<MeetingPredictionsResult> {
  const cacheKey = raceDate ?? "__latest__"
  const now = Date.now()
  const hit = meetingPredictionCache.get(cacheKey)
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.data
  const inflight = meetingPredictionPending.get(cacheKey)
  if (inflight) return inflight

  const task = (async (): Promise<MeetingPredictionsResult> => {
    if (Date.now() >= supabaseTableMissingUntil) {
      try {
        const supabase = createServerSupabase()
        let targetDate = raceDate ?? null
        if (!targetDate) {
          const latest = await supabase
            .from("ai_race_predictions")
            .select("race_date")
            .order("race_date", { ascending: false })
            .limit(1)
            .maybeSingle()
          if (latest.error && isMissingRelationError(latest.error)) {
            supabaseTableMissingUntil = Date.now() + CACHE_TTL_MS
          } else if (latest.data) {
            targetDate = str((latest.data as RawRow).race_date).slice(0, 10)
          }
        }

        if (targetDate && Date.now() >= supabaseTableMissingUntil) {
          const [racesRes, evRes, modelsRes] = await Promise.all([
            supabase
              .from("ai_race_predictions")
              .select("*")
              .eq("race_date", targetDate)
              .order("venue", { ascending: true })
              .order("race_no", { ascending: true }),
            supabase
              .from("ai_horse_predictions")
              .select("*")
              .eq("race_date", targetDate)
              .eq("ev_computable", true)
              .gte("expected_roi", 100)
              .order("expected_roi", { ascending: false })
              .limit(30),
            supabase.from("ai_model_runs").select("*").eq("is_active", true),
          ])
          if (!racesRes.error && racesRes.data && racesRes.data.length > 0) {
            const result: MeetingPredictionsResult = {
              raceDate: targetDate,
              races: (racesRes.data as RawRow[]).map(mapRaceRow),
              topValueHorses: Array.isArray(evRes.data) ? (evRes.data as RawRow[]).map(mapHorseRow) : [],
              models: Array.isArray(modelsRes.data) ? (modelsRes.data as RawRow[]).map(mapModelRow) : [],
              source: "database",
            }
            meetingPredictionCache.set(cacheKey, { at: Date.now(), data: result })
            return result
          }
        }
      } catch {
        // Fall back gracefully
      }
    }

    const local = readLocalInferenceCache()
    if (local && local.races.length > 0) {
      const dates = [...new Set(local.races.map((r) => r.raceDate))].sort()
      const targetDate = raceDate || dates[dates.length - 1] || null
      const races = targetDate ? local.races.filter((r) => r.raceDate === targetDate) : local.races
      const topValueHorses = local.horses
        .filter((h) => (!targetDate || h.raceDate === targetDate) && h.evComputable && (h.expectedRoi ?? 0) >= 100)
        .sort((a, b) => (b.expectedRoi ?? 0) - (a.expectedRoi ?? 0))
        .slice(0, 30)
      const result: MeetingPredictionsResult = {
        raceDate: targetDate,
        races,
        topValueHorses,
        models: local.models.filter((m) => m.isActive),
        source: "local-cache",
      }
      meetingPredictionCache.set(cacheKey, { at: Date.now(), data: result })
      return result
    }

    return { raceDate: null, races: [], topValueHorses: [], models: [], source: "unavailable" }
  })().finally(() => {
    meetingPredictionPending.delete(cacheKey)
  })

  meetingPredictionPending.set(cacheKey, task)
  return task
}

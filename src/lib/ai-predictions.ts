import "server-only"

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import bundledInferenceJson from "../../ml/artifacts/latest_upcoming_predictions.json"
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
/** 1レース分の ai_* 取得。超過時は error を返しメモリ・CDN に載せない。 */
const AI_RACE_FETCH_TIMEOUT_MS = 8_000
/** fast=1 初回出走表用。合計応答を数秒以内に収める。 */
const AI_RACE_FETCH_FAST_TIMEOUT_MS = 1_500
/** 開催日一括 ai_* 取得の上限。超過時はローカル/同梱推論キャッシュへフォールバックする。 */
const AI_DATE_FETCH_TIMEOUT_MS = 4_000

let fastRaceCardFetch = false

/** buildFastRaceResponse からのみ有効化。初回 fast=1 の AI 待ちだけ短く打ち切る。 */
export function setFastRaceCardFetch(active: boolean) {
  fastRaceCardFetch = active
}

export function isFastRaceCardFetch(): boolean {
  return fastRaceCardFetch
}

function aiRaceFetchTimeoutMs(): number {
  return fastRaceCardFetch ? AI_RACE_FETCH_FAST_TIMEOUT_MS : AI_RACE_FETCH_TIMEOUT_MS
}

function isAiBundleCacheable(bundle: RaceAiPredictionBundle): boolean {
  return (
    (bundle.source === "database" || bundle.source === "local-cache") &&
    (Boolean(bundle.racePrediction) || bundle.horses.length > 0)
  )
}

function emptyAiErrorBundle(): RaceAiPredictionBundle {
  return { racePrediction: null, horses: [], models: [], source: "error" }
}

function emptyAiDbBundle(): RaceAiPredictionBundle {
  return { racePrediction: null, horses: [], models: [], source: "database-empty" }
}

function withTimeoutReject<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}
const AI_MODEL_RUN_COLUMNS =
  "model_version,algorithm,role,is_active,feature_version,calibration_version,training_started_at,training_completed_at,train_date_min,train_date_max,valid_date_min,valid_date_max,calib_date_min,calib_date_max,test_date_min,test_date_max,metrics,config"
const AI_RACE_PREDICTION_COLUMNS =
  "race_id,race_key,race_date,venue,race_no,model_version,upset_model_version,prob_fav1_loses,prob_upset_top3,upset_score,upset_tier,race_uncertainty,has_market_odds,top_win_gap,horse_count,metadata,predicted_at"
const AI_HORSE_PREDICTION_COLUMNS =
  "id,race_id,race_key,race_date,horse_number,horse,is_scratched,model_version,calibration_version,ai_win_prob,ai_win_prob_raw,ai_win_rank,ai_top2_prob_gap,ai_prob_diff_from_top,ai_prediction_confidence,suitei_base_score,win_odds,market_implied_prob,market_implied_prob_norm,expected_roi,expected_edge,prob_edge,ai_ev_rank,ev_computable,predicted_at"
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
type DatePredictionMap = {
  at: number
  byRaceId: Map<string, RaceAiPredictionBundle>
  source: "database" | "local-cache" | "unavailable"
}
const datePredictionCache = new Map<string, DatePredictionMap>()
const datePredictionPending = new Map<string, Promise<DatePredictionMap>>()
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

/** 同じ馬番にモデル版が複数あるときは、レースの版に揃えた1頭だけ残す。版が一つならそのまま。 */
function horsesForModel(horses: AiHorsePredictionRecord[], modelVersion: string) {
  const versions = new Set(horses.map((horse) => horse.modelVersion).filter(Boolean))
  if (versions.size <= 1) return horses
  const preferred =
    modelVersion && versions.has(modelVersion)
      ? modelVersion
      : [...versions].sort(
          (left, right) =>
            horses.filter((horse) => horse.modelVersion === right).length -
            horses.filter((horse) => horse.modelVersion === left).length
        )[0]
  const picked = horses.filter((horse) => horse.modelVersion === preferred)
  return picked.length > 0 ? picked : horses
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

type ParsedInferenceCache = {
  models: AiModelRunRecord[]
  races: AiRacePredictionRecord[]
  horses: AiHorsePredictionRecord[]
}

let bundledInferenceCacheMemo: ParsedInferenceCache | null = null

function parseInferenceCacheObject(parsed: {
  models?: RawRow[]
  races?: RawRow[]
  horses?: RawRow[]
}): ParsedInferenceCache {
  return {
    models: Array.isArray(parsed.models) ? parsed.models.map(mapModelRow) : [],
    races: Array.isArray(parsed.races) ? parsed.races.map(mapRaceRow) : [],
    horses: Array.isArray(parsed.horses) ? parsed.horses.map(mapHorseRow) : [],
  }
}

function readBundledInferenceCache(): ParsedInferenceCache | null {
  if (bundledInferenceCacheMemo) return bundledInferenceCacheMemo
  try {
    const raw = bundledInferenceJson as unknown as {
      models?: RawRow[]
      races?: RawRow[]
      horses?: RawRow[]
    }
    if (!raw || typeof raw !== "object") return null
    bundledInferenceCacheMemo = parseInferenceCacheObject(raw)
    return bundledInferenceCacheMemo
  } catch {
    return null
  }
}

function readLocalInferenceCache(): ParsedInferenceCache | null {
  try {
    if (existsSync(LOCAL_CACHE_PATH)) {
      const parsed = JSON.parse(readFileSync(LOCAL_CACHE_PATH, "utf-8")) as {
        models?: RawRow[]
        races?: RawRow[]
        horses?: RawRow[]
      }
      return parseInferenceCacheObject(parsed)
    }
  } catch {
    // Cloudflare Workers など fs 不可環境では同梱 JSON へフォールバック
  }
  return readBundledInferenceCache()
}

/** DB 無応答・タイムアウト時専用。同梱推論キャッシュから対象レースの AI 予測を即座に返す。 */
export function readBundledAiPredictionForRace(
  raceId: string,
  options?: { includeModels?: boolean }
): RaceAiPredictionBundle | null {
  if (!raceId) return null
  const local = readLocalInferenceCache()
  if (!local) return null
  const racePrediction = local.races.find((r) => r.raceId === raceId) ?? null
  const horses = horsesForModel(
    local.horses.filter((h) => h.raceId === raceId).sort((a, b) => a.horseNumber - b.horseNumber),
    racePrediction?.modelVersion ?? ""
  )
  if (!racePrediction && horses.length === 0) return null
  const includeModels = options?.includeModels ?? false
  return {
    racePrediction,
    horses,
    models: includeModels ? local.models.filter((m) => m.isActive) : [],
    source: "local-cache",
  }
}

/** DB 無応答・タイムアウト時専用。同梱推論キャッシュから指定開催日の AI 予測マップを即座に返す。 */
export function readBundledAiPredictionsForDate(raceDate: string): Map<string, RaceAiPredictionBundle> {
  const byRaceId = new Map<string, RaceAiPredictionBundle>()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raceDate)) return byRaceId
  const local = readLocalInferenceCache()
  if (!local) return byRaceId
  const races = local.races.filter((r) => r.raceDate === raceDate)
  const horses = local.horses.filter((h) => h.raceDate === raceDate)
  if (races.length === 0 && horses.length === 0) return byRaceId
  const raceMap = new Map(races.map((r) => [r.raceId, r]))
  const horsesMap = new Map<string, AiHorsePredictionRecord[]>()
  for (const h of horses) {
    const list = horsesMap.get(h.raceId) ?? []
    list.push(h)
    horsesMap.set(h.raceId, list)
  }
  const ids = new Set<string>([...raceMap.keys(), ...horsesMap.keys()])
  for (const id of ids) {
    const racePrediction = raceMap.get(id) ?? null
    byRaceId.set(id, {
      racePrediction,
      horses: horsesForModel(
        (horsesMap.get(id) ?? []).sort((a, b) => a.horseNumber - b.horseNumber),
        racePrediction?.modelVersion ?? ""
      ),
      models: [],
      source: "local-cache",
    })
  }
  return byRaceId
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
          .select(AI_MODEL_RUN_COLUMNS)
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

/** 指定開催日の全レース・全頭のAI予測を2クエリ並列で一括取得しキャッシュする（1R〜12R切替時のDB通信をゼロにする）。 */
export async function loadAiPredictionsForDate(raceDate: string): Promise<Map<string, RaceAiPredictionBundle>> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raceDate)) return new Map()
  const now = Date.now()
  const hit = datePredictionCache.get(raceDate)
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.byRaceId
  const inflight = datePredictionPending.get(raceDate)
  if (inflight) return (await inflight).byRaceId

  const task = (async (): Promise<DatePredictionMap> => {
    const byRaceId = new Map<string, RaceAiPredictionBundle>()
    if (Date.now() >= supabaseTableMissingUntil) {
      try {
        const supabase = createServerSupabase()
        const [racesRes, horsesRes] = await withTimeoutReject(
          Promise.all([
            supabase.from("ai_race_predictions").select(AI_RACE_PREDICTION_COLUMNS).eq("race_date", raceDate),
            supabase
              .from("ai_horse_predictions")
              .select(AI_HORSE_PREDICTION_COLUMNS)
              .eq("race_date", raceDate)
              .order("horse_number", { ascending: true })
              .limit(1000),
          ]),
          AI_DATE_FETCH_TIMEOUT_MS,
          "ai-date-predictions-timeout"
        )
        const firstErr = racesRes.error || horsesRes.error
        if (firstErr) {
          if (isMissingRelationError(firstErr)) supabaseTableMissingUntil = Date.now() + CACHE_TTL_MS
        } else if ((racesRes.data && racesRes.data.length > 0) || (horsesRes.data && horsesRes.data.length > 0)) {
          const raceMap = new Map<string, AiRacePredictionRecord>()
          for (const row of (racesRes.data ?? []) as RawRow[]) {
            const mapped = mapRaceRow(row)
            if (mapped.raceId) raceMap.set(mapped.raceId, mapped)
          }
          const horsesMap = new Map<string, AiHorsePredictionRecord[]>()
          for (const row of (horsesRes.data ?? []) as RawRow[]) {
            const mapped = mapHorseRow(row)
            if (!mapped.raceId) continue
            const list = horsesMap.get(mapped.raceId) ?? []
            list.push(mapped)
            horsesMap.set(mapped.raceId, list)
          }
          const ids = new Set<string>([...raceMap.keys(), ...horsesMap.keys()])
          for (const id of ids) {
            const racePrediction = raceMap.get(id) ?? null
            const horses = horsesForModel(
              (horsesMap.get(id) ?? []).sort((a, b) => a.horseNumber - b.horseNumber),
              racePrediction?.modelVersion ?? ""
            )
            byRaceId.set(id, {
              racePrediction,
              horses,
              models: [],
              source: "database",
            })
          }
          const entry: DatePredictionMap = { at: Date.now(), byRaceId, source: "database" }
          datePredictionCache.set(raceDate, entry)
          return entry
        }
      } catch {
        // Fall back gracefully
      }
    }

    const local = readLocalInferenceCache()
    if (local) {
      const races = local.races.filter((r) => r.raceDate === raceDate)
      const horses = local.horses.filter((h) => h.raceDate === raceDate)
      if (races.length > 0 || horses.length > 0) {
        const raceMap = new Map(races.map((r) => [r.raceId, r]))
        const horsesMap = new Map<string, AiHorsePredictionRecord[]>()
        for (const h of horses) {
          const list = horsesMap.get(h.raceId) ?? []
          list.push(h)
          horsesMap.set(h.raceId, list)
        }
        const ids = new Set<string>([...raceMap.keys(), ...horsesMap.keys()])
        for (const id of ids) {
          const racePrediction = raceMap.get(id) ?? null
          byRaceId.set(id, {
            racePrediction,
            horses: horsesForModel(
              (horsesMap.get(id) ?? []).sort((a, b) => a.horseNumber - b.horseNumber),
              racePrediction?.modelVersion ?? ""
            ),
            models: [],
            source: "local-cache",
          })
        }
        const entry: DatePredictionMap = { at: Date.now(), byRaceId, source: "local-cache" }
        datePredictionCache.set(raceDate, entry)
        return entry
      }
    }

    const empty: DatePredictionMap = { at: Date.now(), byRaceId, source: "unavailable" }
    datePredictionCache.set(raceDate, empty)
    return empty
  })().finally(() => {
    datePredictionPending.delete(raceDate)
  })

  datePredictionPending.set(raceDate, task)
  return (await task).byRaceId
}

export async function loadAiPredictionsForRace(
  raceId: string,
  options?: { includeModels?: boolean }
): Promise<RaceAiPredictionBundle> {
  if (!raceId) {
    return { racePrediction: null, horses: [], models: [], source: "unavailable" }
  }
  const includeModels = options?.includeModels ?? true
  const raceDate = /^(\d{4}-\d{2}-\d{2})\|/.exec(raceId)?.[1] ?? ""

  // 開催日キャッシュがあればDBアクセスゼロで即返す
  if (raceDate) {
    const dayHit = datePredictionCache.get(raceDate)
    if (dayHit && Date.now() - dayHit.at < CACHE_TTL_MS) {
      const found = dayHit.byRaceId.get(raceId)
      if (found) {
        if (!includeModels) return found
        const modelsRes = await loadActiveAiModels()
        return { ...found, models: modelsRes.models.filter((m) => m.isActive) }
      }
    }
  }

  const now = Date.now()
  const hit = racePredictionCache.get(raceId)
  if (hit && now - hit.at < CACHE_TTL_MS && isAiBundleCacheable(hit.data)) {
    if (!includeModels && hit.data.models.length > 0) {
      return { ...hit.data, models: [] }
    }
    return hit.data
  }
  const inflight = racePredictionPending.get(raceId)
  if (inflight) {
    if (fastRaceCardFetch) {
      const data = await Promise.race([
        inflight,
        new Promise<RaceAiPredictionBundle>((resolve) => {
          setTimeout(() => resolve(emptyAiErrorBundle()), AI_RACE_FETCH_FAST_TIMEOUT_MS)
        }),
      ])
      return !includeModels && data.models.length > 0 ? { ...data, models: [] } : data
    }
    const data = await inflight
    return !includeModels && data.models.length > 0 ? { ...data, models: [] } : data
  }

  const task = (async (): Promise<RaceAiPredictionBundle> => {
    if (Date.now() >= supabaseTableMissingUntil) {
      try {
        const fetchFromDb = async () => {
          const supabase = createServerSupabase()
          const [raceRes, horseRes, modelsRes] = await Promise.all([
            supabase.from("ai_race_predictions").select(AI_RACE_PREDICTION_COLUMNS).eq("race_id", raceId).maybeSingle(),
            supabase
              .from("ai_horse_predictions")
              .select(AI_HORSE_PREDICTION_COLUMNS)
              .eq("race_id", raceId)
              .order("horse_number", { ascending: true }),
            includeModels
              ? loadActiveAiModels()
              : Promise.resolve({ models: [] as AiModelRunRecord[], source: "database" as const }),
          ])
          return { raceRes, horseRes, modelsRes }
        }
        const { raceRes, horseRes, modelsRes } = await withTimeoutReject(
          fetchFromDb(),
          aiRaceFetchTimeoutMs(),
          "ai-predictions-timeout"
        )
        const firstErr = raceRes.error || horseRes.error
        if (firstErr) {
          if (isMissingRelationError(firstErr)) supabaseTableMissingUntil = Date.now() + CACHE_TTL_MS
          const fallback = readBundledAiPredictionForRace(raceId, { includeModels })
          if (fallback) return fallback
          return emptyAiErrorBundle()
        }
        if (raceRes.data || (horseRes.data && horseRes.data.length > 0)) {
          const racePrediction = raceRes.data ? mapRaceRow(raceRes.data as RawRow) : null
          const result: RaceAiPredictionBundle = {
            racePrediction,
            horses: horsesForModel(
              Array.isArray(horseRes.data) ? (horseRes.data as RawRow[]).map(mapHorseRow) : [],
              racePrediction?.modelVersion ?? ""
            ),
            models: includeModels ? modelsRes.models.filter((m) => m.isActive) : [],
            source: "database",
          }
          if (isAiBundleCacheable(result)) racePredictionCache.set(raceId, { at: Date.now(), data: result })
          return result
        }
        return emptyAiDbBundle()
      } catch {
        const fallback = readBundledAiPredictionForRace(raceId, { includeModels })
        if (fallback) return fallback
        return emptyAiErrorBundle()
      }
    }

    const local = readLocalInferenceCache()
    if (local) {
      const racePrediction = local.races.find((r) => r.raceId === raceId) ?? null
      const horses = horsesForModel(
        local.horses.filter((h) => h.raceId === raceId).sort((a, b) => a.horseNumber - b.horseNumber),
        racePrediction?.modelVersion ?? ""
      )
      if (racePrediction || horses.length > 0) {
        const result: RaceAiPredictionBundle = {
          racePrediction,
          horses,
          models: includeModels ? local.models.filter((m) => m.isActive) : [],
          source: "local-cache",
        }
        if (isAiBundleCacheable(result)) racePredictionCache.set(raceId, { at: Date.now(), data: result })
        return result
      }
    }

    return emptyAiDbBundle()
  })().finally(() => {
    racePredictionPending.delete(raceId)
  })

  racePredictionPending.set(raceId, task)
  const data = await task
  return !includeModels && data.models.length > 0 ? { ...data, models: [] } : data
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
              .select(AI_RACE_PREDICTION_COLUMNS)
              .eq("race_date", targetDate)
              .order("venue", { ascending: true })
              .order("race_no", { ascending: true }),
            supabase
              .from("ai_horse_predictions")
              .select(AI_HORSE_PREDICTION_COLUMNS)
              .eq("race_date", targetDate)
              .eq("ev_computable", true)
              .gte("expected_roi", 100)
              .order("expected_roi", { ascending: false })
              .limit(30),
            supabase.from("ai_model_runs").select(AI_MODEL_RUN_COLUMNS).eq("is_active", true),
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

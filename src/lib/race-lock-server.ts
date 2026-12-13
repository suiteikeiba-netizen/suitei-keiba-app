// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import "server-only"

import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import type { ChaosDiagnosis } from "@/lib/chaos"
import { TICKETS, type MarkPick, type RaceForecast, type RaceStrategy, type TicketName } from "@/lib/forecast"
import type { EvaluatedHorseEntry } from "@/lib/race-analysis"
import type { LockedHorseOdds } from "@/lib/race-lock"
import { createServerSupabase } from "@/lib/supabase-server"
import type { ValueAlertBadge } from "@/lib/value-alerts"

const CACHE_TTL_MS = 60 * 1000

export type FrozenRaceAnalysis = {
  evaluated: EvaluatedHorseEntry[]
  diagnosis: ChaosDiagnosis
  forecast: RaceForecast
  referenceCount: number
  /** 発走10分前時点のAI勝率・期待値・波乱度（ロック後はこれだけを表示） */
  aiPrediction?: RaceAiPredictionBundle | null
  /** 発走10分前時点の各馬オッズ・人気（キーは馬番文字列） */
  oddsByNumber?: Record<string, LockedHorseOdds> | null
  /** 発走10分前時点の各馬買い・消しアラート（キーは馬番文字列） */
  alertsByNumber?: Record<string, ValueAlertBadge[]> | null
}

export type FrozenRaceSnapshot = {
  raceId: string
  locked: boolean
  lockedAt: string | null
  lockCutoffAt: string | null
  updatedAt: string | null
  frozenAt: string | null
  frozenFrom: string | null
  /** フルスナップショット（新形式・発走10分前時点の評価・診断・予想・AI勝率・期待値・オッズ一式） */
  analysis: FrozenRaceAnalysis | null
  /** 旧形式との互換用フィールド */
  marks: MarkPick[] | null
  best: TicketName | null
  plan: string | null
  basis: string | null
  strategy: RaceStrategy | null
  scores: { number: number; name: string; score: number; badge?: string }[] | null
}

const raceSnapshotCache = new Map<string, { at: number; data: FrozenRaceSnapshot | null }>()
const dateSnapshotCache = new Map<string, { at: number; map: Map<string, FrozenRaceSnapshot> }>()

function asStr(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null
}

function parseOddsByNumber(raw: unknown): Record<string, LockedHorseOdds> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const out: Record<string, LockedHorseOdds> = {}
  let count = 0
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!val || typeof val !== "object" || Array.isArray(val)) continue
    const obj = val as Record<string, unknown>
    const winOdds = Number(obj.winOdds ?? 0)
    const popularity = Number(obj.popularity ?? 0)
    out[key] = {
      winOdds: Number.isFinite(winOdds) && winOdds > 0 ? winOdds : 0,
      popularity: Number.isFinite(popularity) && popularity > 0 ? popularity : 0,
    }
    count += 1
  }
  return count > 0 ? out : null
}

function parseAlertsByNumber(raw: unknown): Record<string, ValueAlertBadge[]> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const out: Record<string, ValueAlertBadge[]> = {}
  let count = 0
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(val)) continue
    out[key] = val as ValueAlertBadge[]
    count += 1
  }
  return count > 0 ? out : null
}

function parseAiPrediction(raw: unknown): RaceAiPredictionBundle | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  if (!Array.isArray(obj.horses)) return null
  return {
    racePrediction: (obj.racePrediction as RaceAiPredictionBundle["racePrediction"]) ?? null,
    horses: obj.horses as RaceAiPredictionBundle["horses"],
    models: Array.isArray(obj.models) ? (obj.models as RaceAiPredictionBundle["models"]) : [],
    source:
      obj.source === "database" || obj.source === "local-cache" || obj.source === "unavailable"
        ? obj.source
        : "database",
  }
}

function parseSnapshotRow(row: Record<string, unknown>): FrozenRaceSnapshot | null {
  const id = String(row.id ?? "")
  if (!id.startsWith("marks|")) return null
  const raceId = id.slice("marks|".length)
  if (!raceId) return null
  const payload =
    row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
      ? (row.payload as Record<string, unknown>)
      : {}

  let analysis: FrozenRaceAnalysis | null = null
  const rawAnalysis = payload.analysis
  if (rawAnalysis && typeof rawAnalysis === "object" && !Array.isArray(rawAnalysis)) {
    const a = rawAnalysis as Record<string, unknown>
    if (
      Array.isArray(a.evaluated) &&
      a.diagnosis &&
      typeof a.diagnosis === "object" &&
      a.forecast &&
      typeof a.forecast === "object"
    ) {
      analysis = {
        evaluated: a.evaluated as EvaluatedHorseEntry[],
        diagnosis: a.diagnosis as ChaosDiagnosis,
        forecast: a.forecast as RaceForecast,
        referenceCount: Number(a.referenceCount ?? 0),
        aiPrediction: parseAiPrediction(a.aiPrediction),
        oddsByNumber: parseOddsByNumber(a.oddsByNumber),
        alertsByNumber: parseAlertsByNumber(a.alertsByNumber),
      }
    }
  }

  return {
    raceId,
    locked: payload.locked === true,
    lockedAt: asStr(payload.lockedAt),
    lockCutoffAt: asStr(payload.lockCutoffAt),
    updatedAt: asStr(payload.updatedAt),
    frozenAt: asStr(row.frozen_at),
    frozenFrom: asStr(payload.frozenFrom),
    analysis,
    marks: Array.isArray(payload.marks) ? (payload.marks as MarkPick[]) : null,
    best:
      typeof payload.best === "string" && (TICKETS as readonly string[]).includes(payload.best)
        ? (payload.best as TicketName)
        : null,
    plan: asStr(payload.plan),
    basis: asStr(payload.basis),
    strategy:
      payload.strategy && typeof payload.strategy === "object"
        ? (payload.strategy as RaceStrategy)
        : null,
    scores: Array.isArray(payload.scores)
      ? (payload.scores as { number: number; name: string; score: number; badge?: string }[])
      : null,
  }
}

export async function loadFrozenRaceSnapshot(raceId: string): Promise<FrozenRaceSnapshot | null> {
  if (!raceId) return null
  const now = Date.now()
  const hit = raceSnapshotCache.get(raceId)
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.data

  try {
    const supabase = createServerSupabase()
    const { data, error } = await supabase
      .from("ai_mark_logs")
      .select("id, payload, frozen_at")
      .eq("id", `marks|${raceId}`)
      .maybeSingle()

    if (error || !data) {
      raceSnapshotCache.set(raceId, { at: now, data: null })
      return null
    }
    const parsed = parseSnapshotRow(data as Record<string, unknown>)
    raceSnapshotCache.set(raceId, { at: now, data: parsed })
    return parsed
  } catch {
    return null
  }
}

export async function loadFrozenRaceSnapshotsForDate(
  raceDate: string
): Promise<Map<string, FrozenRaceSnapshot>> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raceDate)) return new Map()
  const now = Date.now()
  const hit = dateSnapshotCache.get(raceDate)
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.map

  try {
    const supabase = createServerSupabase()
    const { data, error } = await supabase
      .from("ai_mark_logs")
      .select("id, payload, frozen_at")
      .eq("kind", "marks")
      .eq("race_date", raceDate)
      .limit(200)

    const map = new Map<string, FrozenRaceSnapshot>()
    if (!error && Array.isArray(data)) {
      for (const row of data as Record<string, unknown>[]) {
        const parsed = parseSnapshotRow(row)
        if (!parsed) continue
        map.set(parsed.raceId, parsed)
        raceSnapshotCache.set(parsed.raceId, { at: now, data: parsed })
      }
    }
    dateSnapshotCache.set(raceDate, { at: now, map })
    return map
  } catch {
    return new Map()
  }
}

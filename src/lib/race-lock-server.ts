import "server-only"

import type { ChaosDiagnosis } from "@/lib/chaos"
import { TICKETS, type MarkPick, type RaceForecast, type RaceStrategy, type TicketName } from "@/lib/forecast"
import type { EvaluatedHorseEntry } from "@/lib/race-analysis"
import { createServerSupabase } from "@/lib/supabase-server"

const CACHE_TTL_MS = 60 * 1000

export type FrozenRaceSnapshot = {
  raceId: string
  locked: boolean
  lockedAt: string | null
  lockCutoffAt: string | null
  updatedAt: string | null
  frozenAt: string | null
  /** フルスナップショット（新形式・発走10分前時点の評価・診断・予想一式） */
  analysis: {
    evaluated: EvaluatedHorseEntry[]
    diagnosis: ChaosDiagnosis
    forecast: RaceForecast
    referenceCount: number
  } | null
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

function parseSnapshotRow(row: Record<string, unknown>): FrozenRaceSnapshot | null {
  const id = String(row.id ?? "")
  if (!id.startsWith("marks|")) return null
  const raceId = id.slice("marks|".length)
  if (!raceId) return null
  const payload =
    row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
      ? (row.payload as Record<string, unknown>)
      : {}

  let analysis: FrozenRaceSnapshot["analysis"] = null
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

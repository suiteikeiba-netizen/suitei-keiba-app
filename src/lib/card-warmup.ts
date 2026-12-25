import { createServerSupabase, createServerSupabaseClient } from "@/lib/supabase-server"
import { supabaseEnv } from "@/lib/supabase"
import { LOCKED_HISTORY_THROUGH } from "@/lib/locked-history-through"
import { todayInTokyo } from "@/lib/window"

/** 事前計算の索引を電話側が参照できる時間。同期のたびに書き換える。オッズ自体の再検証秒数ではない。 */
export const WARM_HOLD_SECONDS = 72 * 60 * 60
const WARM_HOLD_MS = WARM_HOLD_SECONDS * 1000
const INDEX_ID = "warm|index-v2-csi15"
const INDEX_KIND = "warmup"
const MEMORY_MS = 15_000

export type WarmIndex = {
  rev: string
  meetings: Record<string, string[]>
  spotlight: boolean
  at: number
}

export type WarmRaceRef = {
  id: string
  date: string
  venue: string
  raceNo: number
}

let memory: { at: number; index: WarmIndex | null } | null = null

function serviceClient() {
  return createServerSupabaseClient(supabaseEnv("SUPABASE_SERVICE_ROLE_KEY"))
}

export function meetingKey(date: string, venue: string) {
  return `${date}|${venue}`
}

export function warmRaceRef(id: string): WarmRaceRef | null {
  const match = /^(\d{4}-\d{2}-\d{2})\|([^|]+)\|(\d{1,2})$/.exec(id)
  if (!match) return null
  const raceNo = Number(match[3])
  if (!Number.isFinite(raceNo)) return null
  return { id, date: match[1], venue: match[2], raceNo }
}

function venueFromRaceId(date: string, id: string) {
  const ref = warmRaceRef(id)
  if (!ref || ref.date !== date) return ""
  return ref.venue
}

function parseWarmIndex(payload: unknown, frozenAt: string): WarmIndex | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null
  const row = payload as Record<string, unknown>
  const rev = typeof row.rev === "string" ? row.rev : ""
  if (!/^\d{8,20}$/.test(rev)) return null
  const meetings: Record<string, string[]> = {}
  if (row.meetings && typeof row.meetings === "object" && !Array.isArray(row.meetings)) {
    for (const [key, value] of Object.entries(row.meetings as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue
      const ids = value.filter((id): id is string => typeof id === "string" && warmRaceRef(id) !== null)
      if (ids.length > 0) meetings[key] = ids
    }
  }
  const at = typeof row.at === "number" && Number.isFinite(row.at) ? row.at : Date.parse(frozenAt)
  if (!Number.isFinite(at)) return null
  return { rev, meetings, spotlight: row.spotlight === true, at }
}

function isFresh(index: WarmIndex) {
  return Date.now() - index.at < WARM_HOLD_MS
}

async function readWarmIndexRow(): Promise<WarmIndex | null> {
  const supabase = createServerSupabase()
  const { data, error } = await supabase
    .from("ai_mark_logs")
    .select("payload, frozen_at")
    .eq("id", INDEX_ID)
    .eq("kind", INDEX_KIND)
    .maybeSingle()
  if (error || !data) return null
  const row = data as { payload?: unknown; frozen_at?: unknown }
  const frozenAt = typeof row.frozen_at === "string" ? row.frozen_at : ""
  return parseWarmIndex(row.payload, frozenAt)
}

/** 電話の読み取り用。失敗や期限切れは未作成と同じ扱いにし、従来の計算へ戻す。 */
export async function readWarmIndex(): Promise<WarmIndex | null> {
  if (memory && Date.now() - memory.at < MEMORY_MS) return memory.index
  try {
    const index = await readWarmIndexRow()
    const fresh = index && isFresh(index) ? index : null
    memory = { at: Date.now(), index: fresh }
    return fresh
  } catch {
    return null
  }
}

async function writeWarmIndex(index: WarmIndex) {
  const client = serviceClient()
  if (!client) throw new Error("SUPABASE_SERVICE_ROLE_KEY がありません")
  const dates = Object.keys(index.meetings)
    .map((key) => key.slice(0, 10))
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
    .sort()
  const { error } = await client.from("ai_mark_logs").upsert({
    id: INDEX_ID,
    kind: INDEX_KIND,
    race_date: dates[0] ?? todayInTokyo(),
    payload: index,
    frozen_at: new Date().toISOString(),
  })
  if (error) throw new Error(error.message)
  memory = { at: Date.now(), index }
}

export async function mergeWarmMeeting(rev: string, date: string, venue: string, raceIds: string[]) {
  const current = await readWarmIndexRow()
  const today = todayInTokyo()
  const preservedMeetings: Record<string, string[]> = {}
  if (current) {
    const sameRev = current.rev === rev
    for (const [key, ids] of Object.entries(current.meetings)) {
      if (!Array.isArray(ids) || ids.length === 0) continue
      const keyDate = key.slice(0, 10)
      // 同一rev、または当日以降・対象日の既存保存済み会場は他会場のタイムアウト失敗時に消失させないよう保持・マージする。
      if (sameRev || keyDate >= today || keyDate === date) {
        preservedMeetings[key] = ids
      }
    }
  }
  const next: WarmIndex = {
    rev,
    meetings: preservedMeetings,
    spotlight: current && current.rev === rev ? current.spotlight : false,
    at: Date.now(),
  }
  if (raceIds.length > 0) {
    next.meetings[meetingKey(date, venue)] = raceIds
  }
  await writeWarmIndex(next)
}

export async function markWarmSpotlight(rev: string) {
  const current = await readWarmIndexRow()
  if (!current || current.rev !== rev) throw new Error("開催場の事前計算が終わっていません")
  await writeWarmIndex({ ...current, spotlight: true, at: Date.now() })
}

const CARD_CACHE_KIND = "card-cache-v2-csi15"

export function cardCacheId(raceId: string) {
  return `card|${raceId}`
}

function openRaceDate(raceId: string) {
  const date = raceId.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date > LOCKED_HISTORY_THROUGH ? date : ""
}

/** 12/13以降の再計算結果。確定ロック（kind=marks）や12/12以前の行は読まない。 */
export async function readCardCacheEntry(raceId: string): Promise<{ payload: unknown; at: number } | null> {
  const date = openRaceDate(raceId)
  if (!date) return null
  const supabase = serviceClient() ?? createServerSupabase()
  const { data, error } = await supabase
    .from("ai_mark_logs")
    .select("payload, frozen_at")
    .eq("id", cardCacheId(raceId))
    .eq("kind", CARD_CACHE_KIND)
    .maybeSingle()
  if (error || !data) return null
  const row = data as { payload?: unknown; frozen_at?: unknown }
  const at = typeof row.frozen_at === "string" ? Date.parse(row.frozen_at) : Number.NaN
  if (!row.payload || !Number.isFinite(at)) return null
  return { payload: row.payload, at }
}

/** 開催場の再計算済みレース。12/12以前は空。 */
export async function readCardCacheMeeting(date: string, venue: string): Promise<{ id: string; payload: unknown; at: number }[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date <= LOCKED_HISTORY_THROUGH || !venue) return []
  const supabase = createServerSupabase()
  const { data, error } = await supabase
    .from("ai_mark_logs")
    .select("id, payload, frozen_at")
    .eq("kind", CARD_CACHE_KIND)
    .eq("race_date", date)
    .like("id", `card|${date}|${venue}|%`)
    .limit(40)
  if (error || !Array.isArray(data)) return []
  const rows: { id: string; payload: unknown; at: number }[] = []
  for (const item of data as { id?: unknown; payload?: unknown; frozen_at?: unknown }[]) {
    const id = typeof item.id === "string" ? item.id.slice("card|".length) : ""
    const at = typeof item.frozen_at === "string" ? Date.parse(item.frozen_at) : Number.NaN
    if (!id || !item.payload || !Number.isFinite(at)) continue
    rows.push({ id, payload: item.payload, at })
  }
  return rows
}

/** 過去走のある再計算結果だけを上書き保存する。失敗しても画面の応答は止めない。 */
/** 不完全または古い事前生成ペイロードを破棄する。失敗時も呼び出し側の再計算は継続する。 */
export async function discardCardCacheEntry(raceId: string): Promise<void> {
  if (!openRaceDate(raceId)) return
  const client = serviceClient()
  if (!client) return
  const { error } = await client.from("ai_mark_logs").delete().eq("id", cardCacheId(raceId)).eq("kind", CARD_CACHE_KIND)
  if (error) throw new Error(error.message)
}

export async function writeCardCacheEntries(rows: { raceId: string; payload: unknown }[]): Promise<void> {
  const client = serviceClient()
  const ready = rows.filter((row) => openRaceDate(row.raceId))
  if (!client || ready.length === 0) return
  const frozenAt = new Date().toISOString()
  const { error } = await client.from("ai_mark_logs").upsert(
    ready.map((row) => ({
      id: cardCacheId(row.raceId),
      kind: CARD_CACHE_KIND,
      race_date: row.raceId.slice(0, 10),
      payload: row.payload,
      frozen_at: frozenAt,
    }))
  )
  if (error) throw new Error(error.message)
}

/** 発走10分前ロック済み／確定払戻済みの完成パック。過去走の再計算をせず全項目をそのまま返す。 */
const COMPLETE_PACK_KIND = "card-pack-v1"
const COMPLETE_PACK_MEMORY_MS = 6 * 60 * 60 * 1000
const completePackMemory = new Map<string, { at: number; payload: unknown }>()

export function completePackId(raceId: string) {
  return `pack|${raceId}`
}

function packRaceDate(raceId: string) {
  const date = raceId.slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : ""
}

/** 基準指数・印・評価が揃った完成パックか。仮の代表基準値や過去走0件の未ロックデータは除外する。 */
export function isCompletePackPayload(payload: unknown): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false
  const row = payload as {
    race?: { id?: unknown }
    analysis?: {
      forecast?: unknown
      evaluated?: unknown
      referenceCount?: unknown
      lockStatus?: { locked?: unknown }
    }
    statBoard?: { baseline?: { source?: unknown; value?: unknown; races?: unknown } }
  }
  if (typeof row.race?.id !== "string" || !row.race.id) return false
  if (!row.analysis?.forecast || !Array.isArray(row.analysis.evaluated) || row.analysis.evaluated.length === 0) {
    return false
  }
  const locked = row.analysis.lockStatus?.locked === true
  if (!locked && (typeof row.analysis.referenceCount !== "number" || row.analysis.referenceCount <= 0)) {
    return false
  }
  const baseline = row.statBoard?.baseline
  if (baseline?.source === "skipped") return true
  return (
    typeof baseline?.value === "number" &&
    Number.isFinite(baseline.value) &&
    typeof baseline?.races === "number" &&
    Number.isFinite(baseline.races) &&
    baseline.races > 0
  )
}

function rememberCompletePack(raceId: string, payload: unknown) {
  if (completePackMemory.size >= 400 && !completePackMemory.has(raceId)) {
    const firstKey = completePackMemory.keys().next().value
    if (firstKey) completePackMemory.delete(firstKey)
  }
  completePackMemory.set(raceId, { at: Date.now(), payload })
}

export function readCompletePackMemory(raceId: string): unknown | null {
  const hit = completePackMemory.get(raceId)
  if (!hit) return null
  if (Date.now() - hit.at >= COMPLETE_PACK_MEMORY_MS) {
    completePackMemory.delete(raceId)
    return null
  }
  return hit.payload
}

/** 完成パック1件。日付制限なし（12/12以前の確定レースも再計算せず返す）。 */
export async function readCompletePackEntry(raceId: string): Promise<{ payload: unknown; at: number } | null> {
  if (!raceId || !packRaceDate(raceId)) return null
  const remembered = readCompletePackMemory(raceId)
  if (remembered) return { payload: remembered, at: Date.now() }
  const supabase = serviceClient() ?? createServerSupabase()
  const { data, error } = await supabase
    .from("ai_mark_logs")
    .select("payload, frozen_at")
    .eq("id", completePackId(raceId))
    .eq("kind", COMPLETE_PACK_KIND)
    .maybeSingle()
  if (error || !data) return null
  const row = data as { payload?: unknown; frozen_at?: unknown }
  const at = typeof row.frozen_at === "string" ? Date.parse(row.frozen_at) : Number.NaN
  if (!isCompletePackPayload(row.payload) || !Number.isFinite(at)) return null
  rememberCompletePack(raceId, row.payload)
  return { payload: row.payload, at }
}

/** 開催日の完成パックを一括取得。場ごとの再問い合わせを避ける。 */
export async function readCompletePacksForDate(
  date: string
): Promise<{ id: string; payload: unknown; at: number }[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return []
  const supabase = serviceClient() ?? createServerSupabase()
  const { data, error } = await supabase
    .from("ai_mark_logs")
    .select("id, payload, frozen_at")
    .eq("kind", COMPLETE_PACK_KIND)
    .eq("race_date", date)
    .limit(80)
  if (error || !Array.isArray(data)) return []
  const rows: { id: string; payload: unknown; at: number }[] = []
  for (const item of data as { id?: unknown; payload?: unknown; frozen_at?: unknown }[]) {
    const id = typeof item.id === "string" ? item.id.slice("pack|".length) : ""
    const at = typeof item.frozen_at === "string" ? Date.parse(item.frozen_at) : Number.NaN
    if (!id || !isCompletePackPayload(item.payload) || !Number.isFinite(at)) continue
    rememberCompletePack(id, item.payload)
    rows.push({ id, payload: item.payload, at })
  }
  return rows
}

export async function writeCompletePackEntries(rows: { raceId: string; payload: unknown }[]): Promise<void> {
  const client = serviceClient()
  const ready = rows.filter((row) => packRaceDate(row.raceId) && isCompletePackPayload(row.payload))
  if (!client || ready.length === 0) return
  const frozenAt = new Date().toISOString()
  const { error } = await client.from("ai_mark_logs").upsert(
    ready.map((row) => ({
      id: completePackId(row.raceId),
      kind: COMPLETE_PACK_KIND,
      race_date: packRaceDate(row.raceId),
      payload: row.payload,
      frozen_at: frozenAt,
    }))
  )
  if (error) throw new Error(error.message)
  for (const row of ready) rememberCompletePack(row.raceId, row.payload)
}

/** その日の開催場とレース id。馬ごとの行が並ぶので id だけに潰す。 */
export async function listMeetingVenues(date: string): Promise<{ venue: string; raceIds: string[] }[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return []
  const supabase = createServerSupabase()
  const ids = new Set<string>()
  for (let page = 0; page < 6; page += 1) {
    const from = page * 1000
    const { data, error } = await supabase
      .from("upcoming_races")
      .select("race_id")
      .like("race_id", `${date}|%`)
      .range(from, from + 999)
    if (error) throw new Error(error.message)
    const rows = data ?? []
    for (const row of rows) {
      const id = String((row as { race_id?: unknown }).race_id ?? "")
      if (id) ids.add(id)
    }
    if (rows.length < 1000) break
  }
  const byVenue = new Map<string, string[]>()
  for (const id of ids) {
    const venue = venueFromRaceId(date, id)
    if (!venue) continue
    const list = byVenue.get(venue) ?? []
    list.push(id)
    byVenue.set(venue, list)
  }
  return [...byVenue.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], "ja"))
    .map(([venue, raceIds]) => ({
      venue,
      raceIds: raceIds.sort((a, b) => (warmRaceRef(a)?.raceNo ?? 0) - (warmRaceRef(b)?.raceNo ?? 0)),
    }))
}

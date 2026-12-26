// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import "server-only"

import { readBundledAiPredictionsForDate } from "@/lib/ai-predictions"
import { isHybridTop10Complete, topExpectancy, type ExpectancyPick } from "@/lib/expectancy"
import {
  retainedRoiFrom,
  ROI_STATS_START,
  SERVICE_START,
  TICKET_START,
  type AiTicketName,
  type AiTicketRace,
  type Top10RoiRecord,
} from "@/lib/expectancy-roi"
import { readFastRaceCardSnapshotsForDateFallback } from "@/lib/fast-race-snapshot"
import { supabaseEnv } from "@/lib/supabase"
import { createServerSupabase, createServerSupabaseClient } from "@/lib/supabase-server"
import {
  confirmedPayoutsOf,
  confirmedResultsOf,
  type ConfirmedPayout,
  type ConfirmedResult,
} from "@/lib/upcoming"
import { addIsoDays, todayInTokyo } from "@/lib/window"

const ROI_CACHE_MS = 60 * 1000
const ROI_DB_TIMEOUT_MS = 6_000

function withRoiDbTimeout<T>(promise: PromiseLike<T>, fallback: T, ms = ROI_DB_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(fallback)
      }
    )
  })
}

function buildFallbackRoiRecords(fromDate: string, asOf: string): RoiRecordsBundle {
  const top10Records: Top10RoiRecord[] = []
  let cursor = fromDate
  for (let i = 0; i < 31 && cursor <= asOf; i += 1) {
    const races = readFastRaceCardSnapshotsForDateFallback(cursor)
    if (races.length > 0) {
      const aiByRaceId = readBundledAiPredictionsForDate(cursor)
      const picks = topExpectancy(races, [], aiByRaceId)
      const byKey = new Map(races.map((r) => [`${r.venue}|${r.raceNo}`, r]))
      for (const pick of picks) {
        const race = byKey.get(`${pick.venue}|${pick.raceNo}`)
        if (!race || !race.results || race.results.length === 0) continue
        if (race.horses.some((h) => h.number === pick.number && h.scratched)) continue
        const found = race.results.find((r) => r.number === pick.number)
        if (!found || found.finish <= 0) continue
        const tickets = race.payouts ?? []
        top10Records.push({
          date: cursor,
          finish: found.finish,
          winPayout: singleNumberReturn(tickets, "単勝", pick.number),
          placePayout: singleNumberReturn(tickets, "複勝", pick.number),
        })
      }
    }
    cursor = addIsoDays(cursor, 1)
  }
  return { fromDate, top10Records, ticketRaces: [] }
}

const QUINELLA_SLOTS = [
  [0, 1],
  [0, 2],
]
const EXACTA_SLOTS = [
  [0, 1],
  [0, 2],
]
const TRIO_SLOTS = [
  [0, 1, 2],
  [0, 1, 3],
  [0, 1, 4],
  [0, 1, 5],
  [0, 2, 3],
  [0, 2, 4],
  [0, 2, 5],
]
const TRIFECTA_SLOTS = [
  [0, 1, 2],
  [0, 1, 3],
  [0, 1, 4],
  [0, 1, 5],
  [0, 2, 1],
  [0, 2, 3],
  [0, 2, 4],
  [0, 2, 5],
]

export type RoiRecordsBundle = {
  fromDate: string
  top10Records: Top10RoiRecord[]
  ticketRaces: AiTicketRace[]
}

export type FrozenTop10Day = {
  date: string
  picks: ExpectancyPick[]
}

export type FrozenTop10Snapshot = {
  picks: ExpectancyPick[]
  locked: boolean
  /** ランタイムで保存済みなら、アクセスごとの全レース再計算を止める。 */
  runtimeCached: boolean
}

function top10WriteClient() {
  return createServerSupabaseClient(supabaseEnv("SUPABASE_SERVICE_ROLE_KEY"))
}

function parseTop10Locked(payload: unknown): boolean {
  const root = asRecord(payload)
  return root?.locked === true
}

function parseTop10RuntimeCached(payload: unknown): boolean {
  const root = asRecord(payload)
  const tag = String(root?.frozenFrom ?? "").trim()
  return tag === "spotlight-runtime-v1"
}

let roiCache: { at: number; data: RoiRecordsBundle } | null = null
let roiPending: Promise<RoiRecordsBundle> | null = null

function parseCombo(combo: string): number[] {
  return combo
    .split(/[-ー−→・,\s]+/)
    .map((part) => Number(part.trim()))
    .filter((num) => Number.isInteger(num) && num > 0)
}

function sameCombo(left: number[], right: number[], ordered: boolean) {
  if (left.length !== right.length) return false
  if (ordered) return left.every((val, i) => val === right[i])
  const a = [...left].sort((x, y) => x - y)
  const b = [...right].sort((x, y) => x - y)
  return a.every((val, i) => val === b[i])
}

function matchedTicketReturn(
  tickets: ConfirmedPayout[],
  type: AiTicketName,
  combos: number[][],
  ordered: boolean
): number {
  let total = 0
  for (const item of tickets) {
    if (item.type !== type || !Number.isFinite(item.payout) || item.payout <= 0) continue
    const parsed = parseCombo(item.combo)
    if (combos.some((combo) => sameCombo(combo, parsed, ordered))) {
      total += item.payout
    }
  }
  return total
}

function singleNumberReturn(tickets: ConfirmedPayout[], type: "単勝" | "複勝", horseNumber: number): number {
  let total = 0
  for (const item of tickets) {
    if (item.type !== type || !Number.isFinite(item.payout) || item.payout <= 0) continue
    const parsed = parseCombo(item.combo)
    if (parsed.length === 1 && parsed[0] === horseNumber) {
      total += item.payout
    }
  }
  return total
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    try {
      return asRecord(JSON.parse(value))
    } catch {
      return null
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function strategyKindOf(value: unknown): string | null {
  const row = asRecord(value)
  if (!row || typeof row.kind !== "string") return null
  return row.kind
}

/** 見送り判定だけを見る。モデル版や frozenFrom では弾かない。 */
function parseStrategyKind(payload: unknown): string | null {
  const root = asRecord(payload)
  if (!root) return null
  const direct = strategyKindOf(root.strategy)
  if (direct) return direct
  const analysis = asRecord(root.analysis)
  const forecast = asRecord(analysis?.forecast) ?? asRecord(root.forecast)
  return strategyKindOf(forecast?.strategy)
}

/** 発走10分前ロック保存の statSelection / strategy と画面の stat-plan 見送り判定を揃え、投資対象外を見る。 */
function isInvestmentPassPayload(payload: unknown): boolean {
  const root = asRecord(payload)
  if (!root) return false
  const sel = asRecord(root.statSelection)
  if (sel) {
    if (sel.isPass === true) return true
    const mode = typeof sel.mode === "string" ? sel.mode : ""
    if (mode === "data-pass") return true
    if (mode === "graded-pass" || sel.isStatPass === true) return true
    if (sel.roiCategory === null && (mode === "data-pass" || mode === "graded-pass")) {
      return true
    }
  }
  const strategy = asRecord(root.strategy)
  if (strategy?.kind === "pass") return true
  return parseStrategyKind(payload) === "pass"
}

function markNumber(item: unknown): number {
  const row = asRecord(item)
  if (!row) return 0
  const num = Number(row.number ?? row.horseNumber ?? row.horse_number ?? 0)
  return Number.isInteger(num) && num > 0 ? num : 0
}

/** トップの marks と、フルスナップショット内の forecast.marks のどちらでも印順を読む。 */
function parseMarksNumbers(payload: unknown): number[] {
  const root = asRecord(payload)
  if (!root) return []
  const analysis = asRecord(root.analysis)
  const forecast = asRecord(analysis?.forecast) ?? asRecord(root.forecast)
  const lists = [root.marks, forecast?.marks, analysis?.marks]
  for (const marks of lists) {
    if (!Array.isArray(marks)) continue
    const numbers = marks.map(markNumber).filter((num) => num > 0)
    if (numbers.length > 0) return numbers
  }
  return []
}

function logKind(row: Record<string, unknown>): "top10" | "marks" | "" {
  const kind = String(row.kind ?? "")
  if (kind === "top10" || kind === "marks") return kind
  const id = String(row.id ?? "")
  if (id.startsWith("top10|")) return "top10"
  if (id.startsWith("marks|")) return "marks"
  const payload = asRecord(row.payload)
  if (!payload) return ""
  if (Array.isArray(payload.picks)) return "top10"
  if (Array.isArray(payload.marks)) return "marks"
  const analysis = asRecord(payload.analysis)
  const forecast = asRecord(analysis?.forecast)
  if (Array.isArray(forecast?.marks)) return "marks"
  return ""
}

/** モデル版の接尾辞が付いた id でも、レース本体 `YYYY-MM-DD|場|R` だけを取り出す。 */
function marksRaceIdOf(id: string) {
  const body = id.startsWith("marks|") ? id.slice("marks|".length) : id
  return /^(\d{4}-\d{2}-\d{2}\|[^|]+\|\d{1,2})/.exec(body)?.[1] ?? ""
}

function parseTop10Picks(payload: unknown): ExpectancyPick[] {
  const root = asRecord(payload)
  if (!root) return []
  const analysis = asRecord(root.analysis)
  const picks = Array.isArray(root.picks) ? root.picks : Array.isArray(analysis?.picks) ? analysis.picks : null
  if (!picks) return []
  const parsed: ExpectancyPick[] = []
  for (const item of picks) {
    if (!item || typeof item !== "object") continue
    const row = item as Record<string, unknown>
    const venue = String(row.venue ?? "").trim()
    const raceNo = Number(row.raceNo ?? row.race_no ?? 0)
    const number = Number(row.number ?? row.horseNumber ?? row.horse_number ?? 0)
    const name = String(row.name ?? "").trim()
    if (!venue || !Number.isInteger(raceNo) || raceNo <= 0 || !Number.isInteger(number) || number <= 0 || !name) {
      continue
    }
    const rankRaw = String(row.rank ?? "C")
    const rank = rankRaw === "S" || rankRaw === "A" || rankRaw === "B" ? rankRaw : "C"
    const place = Number(row.place ?? parsed.length + 1)
    const tierRaw = String(row.tier ?? "").trim()
    const tier = tierRaw === "teppan" || tierRaw === "chuan" ? tierRaw : place <= 5 ? "teppan" : "chuan"
    parsed.push({
      place,
      venue,
      raceNo,
      raceName: String(row.raceName ?? ""),
      number,
      name,
      rank,
      score: Number(row.score ?? 0),
      reasons: String(row.reasons ?? ""),
      tier,
    })
  }
  return parsed
}

type UpcomingConfirmedRace = {
  raceId: string
  date: string
  tickets: ConfirmedPayout[]
  results: ConfirmedResult[]
  scratchedNumbers: Set<number>
  runnerCount: number
}

type MarkLogClient = ReturnType<typeof createServerSupabase>

const ROI_MARK_LOG_SELECT =
  "id, kind, race_date, locked:payload->locked, picks:payload->picks, marks:payload->marks, strategy:payload->strategy, statSelection:payload->statSelection, forecast_marks:payload->analysis->forecast->marks, forecast_strategy:payload->analysis->forecast->strategy"

function hydrateProjectedMarkLogRow(row: Record<string, unknown>): Record<string, unknown> {
  if ("payload" in row && row.payload !== undefined) return row
  const forecast: Record<string, unknown> = {}
  if (row.forecast_marks !== undefined && row.forecast_marks !== null) forecast.marks = row.forecast_marks
  if (row.forecast_strategy !== undefined && row.forecast_strategy !== null) forecast.strategy = row.forecast_strategy
  const payload: Record<string, unknown> = {
    locked: row.locked === true,
    picks: row.picks ?? null,
    marks: row.marks ?? null,
    strategy: row.strategy ?? null,
    statSelection: row.statSelection ?? null,
  }
  if (Object.keys(forecast).length > 0) {
    payload.analysis = { forecast }
  }
  return {
    id: row.id,
    kind: row.kind,
    race_date: row.race_date,
    payload,
  }
}

async function readMarkLogPage(supabase: MarkLogClient, fromDate: string, asOf: string, page: number) {
  const from = page * 200
  const { data, error } = await supabase
    .from("ai_mark_logs")
    .select(ROI_MARK_LOG_SELECT)
    .in("kind", ["top10", "marks"])
    .gte("race_date", fromDate)
    .lte("race_date", asOf)
    .order("race_date", { ascending: true })
    .range(from, from + 199)
  if (error) throw new Error(error.message)
  return ((data ?? []) as unknown as Record<string, unknown>[]).map(hydrateProjectedMarkLogRow)
}

async function readMarkLogs(supabase: MarkLogClient, fromDate: string, asOf: string) {
  const first = await readMarkLogPage(supabase, fromDate, asOf, 0)
  if (first.length < 200) return first
  const rest = await Promise.all([1, 2, 3, 4, 5, 6, 7].map((page) => readMarkLogPage(supabase, fromDate, asOf, page)))
  const rows = [...first]
  for (const chunk of rest) {
    rows.push(...chunk)
    if (chunk.length < 200) break
  }
  return rows
}

async function readPayoutChunk(supabase: MarkLogClient, raceIds: string[], columns: string) {
  const { data, error } = await supabase.from("upcoming_races").select(columns).in("race_id", raceIds).limit(800)
  if (error) throw new Error(error.message)
  return (data ?? []) as unknown as Record<string, unknown>[]
}

/** 回収率に必要なレースだけ、払戻列を一括で読む。開催週の全頭走査はしない。 */
async function readPayoutRowsForRaces(supabase: MarkLogClient, raceIds: string[]) {
  const ids = [...new Set(raceIds.filter((id) => id.length > 0))]
  if (ids.length === 0) return []
  const chunks: string[][] = []
  for (let index = 0; index < ids.length; index += 30) chunks.push(ids.slice(index, index + 30))
  const withScratch = "race_id, horse_number, is_scratched, payouts"
  const plain = "race_id, horse_number, payouts"
  try {
    const parts = await Promise.all(chunks.map((chunk) => readPayoutChunk(supabase, chunk, withScratch)))
    return parts.flat()
  } catch {
    const parts = await Promise.all(chunks.map((chunk) => readPayoutChunk(supabase, chunk, plain)))
    return parts.flat()
  }
}

function confirmedRacesFromRows(rows: Record<string, unknown>[], fromDate: string) {
  const upcomingByRaceId = new Map<string, UpcomingConfirmedRace>()
  for (const row of rows) {
    const raceId = String(row.race_id ?? "")
    if (!raceId) continue
    const date = raceId.slice(0, 10)
    if (date < fromDate) continue
    let item = upcomingByRaceId.get(raceId)
    if (!item) {
      item = {
        raceId,
        date,
        tickets: confirmedPayoutsOf(row.payouts) ?? [],
        results: confirmedResultsOf(row.payouts) ?? [],
        scratchedNumbers: new Set<number>(),
        runnerCount: 0,
      }
      upcomingByRaceId.set(raceId, item)
    }
    if (item.tickets.length === 0) item.tickets = confirmedPayoutsOf(row.payouts) ?? []
    if (item.results.length === 0) item.results = confirmedResultsOf(row.payouts) ?? []
    const num = Number(row.horse_number ?? 0)
    if (row.is_scratched === true) {
      if (num > 0) item.scratchedNumbers.add(num)
    } else if (num > 0) {
      item.runnerCount += 1
    }
  }
  return upcomingByRaceId
}

function raceDateOf(log: Record<string, unknown>) {
  const raw = String(log.race_date ?? "").slice(0, 10)
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw
  const id = String(log.id ?? "")
  return /^marks\|(\d{4}-\d{2}-\d{2})\|/.exec(id)?.[1] ?? /^top10\|(\d{4}-\d{2}-\d{2})/.exec(id)?.[1] ?? ""
}

function logLocked(log: Record<string, unknown>) {
  return asRecord(log.payload)?.locked === true
}

/**
 * 本番統計開始日以降の確定ロックについて、
 * ・「高期待値・注目馬10選の回収率実績」
 * ・「3区分回収率統計」
 * を、保存済みの印・買い目と JRA 確定払戻だけから集計して返す（60秒キャッシュ）。
 * モデル版や frozenFrom では絞り込まない。過去走の再検索はしない。
 */
export async function loadRoiRecords(): Promise<RoiRecordsBundle> {
  const now = Date.now()
  if (roiCache && now - roiCache.at < ROI_CACHE_MS) return roiCache.data
  if (roiPending) return roiPending

  roiPending = (async (): Promise<RoiRecordsBundle> => {
    const asOf = todayInTokyo()
    const fromDate = retainedRoiFrom(asOf) > ROI_STATS_START ? retainedRoiFrom(asOf) : ROI_STATS_START
    const ticketFromDate = fromDate > TICKET_START ? fromDate : TICKET_START
    const supabase = createServerSupabase()

    const logs = await withRoiDbTimeout(readMarkLogs(supabase, fromDate, asOf), null)
    if (!logs) {
      const fallback = buildFallbackRoiRecords(fromDate, asOf)
      if (fallback.top10Records.length > 0 || fallback.ticketRaces.length > 0) {
        roiCache = { at: Date.now(), data: fallback }
      }
      return fallback
    }
    const top10ByDate = new Map<string, Record<string, unknown>>()
    const marksByRace = new Map<string, Record<string, unknown>>()
    const payoutRaceIds = new Set<string>()

    for (const log of logs) {
      const kind = logKind(log)
      const raceDate = raceDateOf(log)
      if (!kind || !raceDate || raceDate < ROI_STATS_START || raceDate < fromDate) continue
      if (kind === "top10") {
        const prev = top10ByDate.get(raceDate)
        const nextScore = (logLocked(log) ? 1000 : 0) + parseTop10Picks(log.payload).length
        const prevScore = prev ? (logLocked(prev) ? 1000 : 0) + parseTop10Picks(prev.payload).length : -1
        if (nextScore >= prevScore) top10ByDate.set(raceDate, log)
        continue
      }
      if (raceDate < ticketFromDate) continue
      const raceId = marksRaceIdOf(String(log.id ?? ""))
      if (!raceId) continue
      const prev = marksByRace.get(raceId)
      const nextScore = (logLocked(log) ? 1000 : 0) + parseMarksNumbers(log.payload).length
      const prevScore = prev ? (logLocked(prev) ? 1000 : 0) + parseMarksNumbers(prev.payload).length : -1
      if (nextScore >= prevScore) marksByRace.set(raceId, log)
    }

    for (const [raceDate, log] of top10ByDate) {
      for (const pick of parseTop10Picks(log.payload)) payoutRaceIds.add(`${raceDate}|${pick.venue}|${pick.raceNo}`)
    }
    for (const raceId of marksByRace.keys()) payoutRaceIds.add(raceId)

    const upcomingRows = await withRoiDbTimeout(readPayoutRowsForRaces(supabase, [...payoutRaceIds]), null)
    if (!upcomingRows) {
      const fallback = buildFallbackRoiRecords(fromDate, asOf)
      if (fallback.top10Records.length > 0 || fallback.ticketRaces.length > 0) {
        roiCache = { at: Date.now(), data: fallback }
      }
      return fallback
    }
    const upcomingByRaceId = confirmedRacesFromRows(upcomingRows, fromDate)
    const top10Records: Top10RoiRecord[] = []
    const ticketRaces: AiTicketRace[] = []

    for (const [raceDate, log] of top10ByDate) {
      for (const pick of parseTop10Picks(log.payload)) {
        const raceId = `${raceDate}|${pick.venue}|${pick.raceNo}`
        const confirmed = upcomingByRaceId.get(raceId)
        if (!confirmed || confirmed.results.length === 0) continue
        if (confirmed.scratchedNumbers.has(pick.number)) continue
        const found = confirmed.results.find((result) => result.number === pick.number)
        if (!found || found.finish <= 0) continue
        top10Records.push({
          date: raceDate,
          finish: found.finish,
          winPayout: singleNumberReturn(confirmed.tickets, "単勝", pick.number),
          placePayout: singleNumberReturn(confirmed.tickets, "複勝", pick.number),
        })
      }
    }

    for (const [raceId, log] of marksByRace) {
      const raceDate = raceDateOf(log)
      const payload = asRecord(log.payload) ?? log.payload
      // 見送り（投資対象外）レースは除外し、3区分の勝負レースのみ旧印ベース集計に載せる（画面は planRaces を正とする）
      if (isInvestmentPassPayload(payload)) continue
      const confirmed = upcomingByRaceId.get(raceId)
      if (!confirmed || confirmed.tickets.length === 0) continue
      const numbers = parseMarksNumbers(payload).slice(0, 6)
      const hasScratchInMarks = numbers.some((n) => confirmed.scratchedNumbers.has(n))
      const runnableCount = confirmed.results.length > 0 ? confirmed.results.length : confirmed.runnerCount
      if (numbers.length < 6 || runnableCount < 6 || hasScratchInMarks) continue

      const pickCombos = (slots: number[][]) => slots.map((combo) => combo.map((slot) => numbers[slot]!))
      const honmei = numbers[0]!
      const returns: Record<AiTicketName, number | null> = {
        単勝: singleNumberReturn(confirmed.tickets, "単勝", honmei),
        複勝: singleNumberReturn(confirmed.tickets, "複勝", honmei),
        馬連: matchedTicketReturn(confirmed.tickets, "馬連", pickCombos(QUINELLA_SLOTS), false),
        馬単: matchedTicketReturn(confirmed.tickets, "馬単", pickCombos(EXACTA_SLOTS), true),
        "3連複": matchedTicketReturn(confirmed.tickets, "3連複", pickCombos(TRIO_SLOTS), false),
        "3連単": matchedTicketReturn(confirmed.tickets, "3連単", pickCombos(TRIFECTA_SLOTS), true),
      }
      ticketRaces.push({ date: raceDate, returns })
    }

    const data: RoiRecordsBundle = {
      fromDate,
      top10Records,
      ticketRaces,
    }
    roiCache = { at: Date.now(), data }
    return data
  })().finally(() => {
    roiPending = null
  })

  return roiPending
}

/**
 * 指定された開催日（2026-12-12以降）の発走前固定「注目馬10選」を ai_mark_logs から読み込む。
 * 取得できた日は、確定済みの着順・単勝払戻・複勝払戻を合わせて返す。
 */
export async function loadFrozenTop10ForDates(
  dates: string[]
): Promise<Map<string, FrozenTop10Snapshot>> {
  const validDates = [...new Set(dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= SERVICE_START))]
  const map = new Map<string, FrozenTop10Snapshot>()
  if (validDates.length === 0) return map

  const supabase = createServerSupabase()
  const ids = validDates.map((d) => `top10|${d}`)
  const { data, error } = await supabase
    .from("ai_mark_logs")
    .select("race_date, payload")
    .in("id", ids)
  if (error || !data) return map

  for (const row of data as Record<string, unknown>[]) {
    const date = String(row.race_date ?? "").slice(0, 10)
    const picks = parseTop10Picks(row.payload)
    const locked = parseTop10Locked(row.payload)
    if (date && picks.length > 0 && (locked || isHybridTop10Complete(picks))) {
      map.set(date, {
        picks,
        locked,
        runtimeCached: parseTop10RuntimeCached(row.payload),
      })
    }
  }
  return map
}

/** 発走前の注目馬10選を ai_mark_logs へ保存する。確定ロック済みの行は上書きしない。 */
export async function saveFrozenTop10ForDate(date: string, picks: ExpectancyPick[]): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < SERVICE_START || !isHybridTop10Complete(picks)) return
  const client = top10WriteClient()
  if (!client) return

  const id = `top10|${date}`
  const { data: existing, error: readError } = await client
    .from("ai_mark_logs")
    .select("payload")
    .eq("id", id)
    .maybeSingle()
  if (readError) return
  if (existing && parseTop10Locked((existing as { payload?: unknown }).payload)) return

  const nowIso = new Date().toISOString()
  const { error } = await client.from("ai_mark_logs").upsert({
    id,
    kind: "top10",
    race_date: date,
    payload: {
      picks,
      locked: false,
      lockCutoffAt: null,
      lockedAt: null,
      updatedAt: nowIso,
      frozenFrom: "spotlight-runtime-v1",
    },
    frozen_at: nowIso,
  })
  if (error) throw new Error(error.message)
}

/** 注目馬10選の各馬に、確定済みの着順・単勝払戻・複勝払戻を紐づける。 */
export function attachConfirmedToTop10Picks(
  date: string,
  picks: ExpectancyPick[],
  racesOfDay: {
    venue: string
    raceNo: number
    payouts: ConfirmedPayout[] | null
    results?: ConfirmedResult[] | null
    horses?: ReadonlyArray<{ number: number; scratched?: boolean }>
  }[]
): ExpectancyPick[] {
  const byKey = new Map(racesOfDay.map((r) => [`${r.venue}|${r.raceNo}`, r]))
  return picks.map((pick) => {
    const race = byKey.get(`${pick.venue}|${pick.raceNo}`)
    if (!race) return pick
    if (race.horses?.some((horse) => horse.number === pick.number && horse.scratched)) {
      return { ...pick, scratched: true }
    }
    if (!race.results || race.results.length === 0) return pick
    const found = race.results.find((r) => r.number === pick.number)
    if (!found || found.finish <= 0) return pick
    const tickets = race.payouts ?? []
    return {
      ...pick,
      finish: found.finish,
      winPayout: singleNumberReturn(tickets, "単勝", pick.number),
      placePayout: singleNumberReturn(tickets, "複勝", pick.number),
    }
  })
}

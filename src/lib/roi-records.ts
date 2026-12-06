import "server-only"

import type { ExpectancyPick } from "@/lib/expectancy"
import {
  retainedRoiFrom,
  SERVICE_START,
  TICKET_START,
  type AiTicketName,
  type AiTicketRace,
  type Top10RoiRecord,
} from "@/lib/expectancy-roi"
import { createServerSupabase } from "@/lib/supabase-server"
import {
  confirmedPayoutsOf,
  confirmedResultsOf,
  type ConfirmedPayout,
  type ConfirmedResult,
} from "@/lib/upcoming"
import { todayInTokyo } from "@/lib/window"

const ROI_CACHE_MS = 60 * 1000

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

function parseStrategyKind(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null
  const p = payload as Record<string, unknown>
  const direct = p.strategy
  if (direct && typeof direct === "object" && typeof (direct as { kind?: unknown }).kind === "string") {
    return String((direct as { kind: string }).kind)
  }
  const analysis = p.analysis
  if (analysis && typeof analysis === "object") {
    const forecast = (analysis as { forecast?: unknown }).forecast
    if (forecast && typeof forecast === "object") {
      const st = (forecast as { strategy?: unknown }).strategy
      if (st && typeof st === "object" && typeof (st as { kind?: unknown }).kind === "string") {
        return String((st as { kind: string }).kind)
      }
    }
  }
  return null
}

function parseMarksNumbers(payload: unknown): number[] {
  if (!payload || typeof payload !== "object") return []
  const marks = (payload as { marks?: unknown }).marks
  if (!Array.isArray(marks)) return []
  return marks
    .map((item) => (item && typeof item === "object" ? Number((item as { number?: unknown }).number) : 0))
    .filter((num) => Number.isInteger(num) && num > 0)
}

function parseTop10Picks(payload: unknown): ExpectancyPick[] {
  if (!payload || typeof payload !== "object") return []
  const picks = (payload as { picks?: unknown }).picks
  if (!Array.isArray(picks)) return []
  const parsed: ExpectancyPick[] = []
  for (const item of picks) {
    if (!item || typeof item !== "object") continue
    const row = item as Record<string, unknown>
    const venue = String(row.venue ?? "").trim()
    const raceNo = Number(row.raceNo ?? 0)
    const number = Number(row.number ?? 0)
    const name = String(row.name ?? "").trim()
    if (!venue || !Number.isInteger(raceNo) || raceNo <= 0 || !Number.isInteger(number) || number <= 0 || !name) {
      continue
    }
    const rankRaw = String(row.rank ?? "C")
    const rank = rankRaw === "S" || rankRaw === "A" || rankRaw === "B" ? rankRaw : "C"
    parsed.push({
      place: Number(row.place ?? parsed.length + 1),
      venue,
      raceNo,
      raceName: String(row.raceName ?? ""),
      number,
      name,
      rank,
      score: Number(row.score ?? 0),
      reasons: String(row.reasons ?? ""),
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

function extractRaceNoFromEntryId(id: string): number {
  const m = /^\d{8}-\d{2}-(\d{2})-\d{2}$/.exec(id)
  return m ? Number(m[1]) : 0
}

function extractHorseNumberFromEntryId(id: string): number {
  const m = /-(\d{2})$/.exec(id)
  return m ? Number(m[1]) : 0
}

/**
 * 2026年12月12日以降の確定レースについて、
 * ・「高期待値・注目馬10選の回収率実績」
 * ・「AI算出買い目の回収率実績」
 * の両方をサーバー側で軽量集計して返す（60秒キャッシュ）。
 */
export async function loadRoiRecords(): Promise<RoiRecordsBundle> {
  const now = Date.now()
  if (roiCache && now - roiCache.at < ROI_CACHE_MS) return roiCache.data
  if (roiPending) return roiPending

  roiPending = (async (): Promise<RoiRecordsBundle> => {
    const asOf = todayInTokyo()
    const fromDate = retainedRoiFrom(asOf) > SERVICE_START ? retainedRoiFrom(asOf) : SERVICE_START
    const ticketFromDate = fromDate > TICKET_START ? fromDate : TICKET_START
    const supabase = createServerSupabase()

    const [logsRes, upcomingRes, entriesRes] = await Promise.all([
      supabase
        .from("ai_mark_logs")
        .select("id, kind, race_date, payload")
        .gte("race_date", fromDate)
        .order("race_date", { ascending: true })
        .limit(4000),
      supabase
        .from("upcoming_races")
        .select("race_id, horse_number, is_scratched, payouts")
        .gte("race_id", fromDate)
        .not("payouts", "is", null)
        .limit(4000),
      supabase
        .from("race_entries")
        .select("id, date, venue, horse, finish, win_payout, place_payout")
        .gte("date", fromDate)
        .gt("finish", 0)
        .limit(4000),
    ])

    // 1. upcoming_races から確定済みレース（tickets + results + 取消馬）を整理
    const upcomingByRaceId = new Map<string, UpcomingConfirmedRace>()
    for (const row of (upcomingRes.data ?? []) as Record<string, unknown>[]) {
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

    // 2. race_entries から確定成績マップを作成（翌週以降、upcoming_races から消えた日の補完用）
    type EntryFinish = { finish: number; winPayout: number; placePayout: number }
    const entryByRaceHorseNo = new Map<string, EntryFinish>()
    const entryByDateVenueName = new Map<string, EntryFinish>()
    for (const row of (entriesRes.data ?? []) as Record<string, unknown>[]) {
      const date = String(row.date ?? "").slice(0, 10)
      if (date < fromDate) continue
      const id = String(row.id ?? "")
      const venue = String(row.venue ?? "").trim()
      const horse = String(row.horse ?? "").trim()
      const finish = Number(row.finish ?? 0)
      if (finish <= 0) continue
      const info: EntryFinish = {
        finish,
        winPayout: Number(row.win_payout ?? 0) || 0,
        placePayout: Number(row.place_payout ?? 0) || 0,
      }
      const rno = extractRaceNoFromEntryId(id)
      const hno = extractHorseNumberFromEntryId(id)
      if (venue && rno > 0 && hno > 0) {
        entryByRaceHorseNo.set(`${date}|${venue}|${rno}|${hno}`, info)
      }
      if (venue && horse) {
        entryByDateVenueName.set(`${date}|${venue}|${horse}`, info)
      }
    }

    // 3. ai_mark_logs から top10Records と ticketRaces を集計（2026-12-12以降のみ）
    const top10Records: Top10RoiRecord[] = []
    const ticketRaces: AiTicketRace[] = []

    for (const log of (logsRes.data ?? []) as Record<string, unknown>[]) {
      const kind = String(log.kind ?? "")
      const raceDate = String(log.race_date ?? "").slice(0, 10)
      if (!raceDate || raceDate < fromDate) continue

      if (kind === "top10") {
        const picks = parseTop10Picks(log.payload)
        for (const pick of picks) {
          const raceId = `${raceDate}|${pick.venue}|${pick.raceNo}`
          const confirmed = upcomingByRaceId.get(raceId)
          if (confirmed && confirmed.results.length > 0) {
            if (confirmed.scratchedNumbers.has(pick.number)) continue
            const found = confirmed.results.find((r) => r.number === pick.number)
            if (!found || found.finish <= 0) continue
            const winPayout = singleNumberReturn(confirmed.tickets, "単勝", pick.number)
            const placePayout = singleNumberReturn(confirmed.tickets, "複勝", pick.number)
            top10Records.push({
              date: raceDate,
              finish: found.finish,
              winPayout,
              placePayout,
            })
            continue
          }
          const fallback =
            entryByRaceHorseNo.get(`${raceDate}|${pick.venue}|${pick.raceNo}|${pick.number}`) ??
            entryByDateVenueName.get(`${raceDate}|${pick.venue}|${pick.name}`)
          if (fallback && fallback.finish > 0) {
            top10Records.push({
              date: raceDate,
              finish: fallback.finish,
              winPayout: fallback.winPayout,
              placePayout: fallback.placePayout,
            })
          }
        }
      } else if (kind === "marks" && raceDate >= ticketFromDate) {
        // 見送り推奨レース（pass）は除外し、勝負レース（堅実軸・通常・妙味一撃）のみ集計する
        if (parseStrategyKind(log.payload) === "pass") continue
        const id = String(log.id ?? "")
        const raceId = id.startsWith("marks|") ? id.slice("marks|".length) : ""
        if (!raceId) continue
        const confirmed = upcomingByRaceId.get(raceId)
        if (!confirmed || confirmed.tickets.length === 0) continue
        const numbers = parseMarksNumbers(log.payload).slice(0, 6)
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
): Promise<Map<string, ExpectancyPick[]>> {
  const validDates = [...new Set(dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= SERVICE_START))]
  const map = new Map<string, ExpectancyPick[]>()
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
    if (date && picks.length > 0) {
      map.set(date, picks)
    }
  }
  return map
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
  }[]
): ExpectancyPick[] {
  const byKey = new Map(racesOfDay.map((r) => [`${r.venue}|${r.raceNo}`, r]))
  return picks.map((pick) => {
    const race = byKey.get(`${pick.venue}|${pick.raceNo}`)
    if (!race || !race.results || race.results.length === 0) return pick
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

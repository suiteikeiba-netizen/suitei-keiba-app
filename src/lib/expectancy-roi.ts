// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import { summarize, type Summary } from "@/lib/stats"
import { todayInTokyo, yearsAgo } from "@/lib/window"
import { isCloseLoss, pciBand, prevMarginBand } from "@/lib/time"
import type { RaceEntry } from "@/lib/types"

/** 公開後の新AIモデル実績として数える最初の日。これより前のレースは採点の材料にだけ使い、回収率には入れない。 */
export const SERVICE_START = "2026-12-12"
/**
 * 回収率統計の集計開始日。
 * 2026年12月以前の旧ロジック成績は削除せず残し、2027年1月4日（金杯開幕）以降の新ロジック成績のみを統計の分母・分子へ計上する。
 */
export const ROI_STATS_START = "2027-01-04"
/** 画面の案内・グラフ説明で使う本番統計開始の表記（コードと必ず一致させる）。 */
export const ROI_STATS_PUBLIC_LABEL = "2027年1月4日（月・金杯開幕）本番統計公式スタート"
const ROI_FIRST_YEAR = 2027
const ROI_KEEP_YEARS = 5

/** 実行年の4年前から今年まで。2026年より前のタブは出さない。 */
export function retainedRoiYears(asOf = todayInTokyo()) {
  const year = Number(asOf.slice(0, 4))
  const newest = Number.isInteger(year) && year >= ROI_FIRST_YEAR ? year : ROI_FIRST_YEAR
  const oldest = Math.max(ROI_FIRST_YEAR, newest - (ROI_KEEP_YEARS - 1))
  const years: string[] = []
  for (let item = newest; item >= oldest; item -= 1) years.push(String(item))
  return years
}

/** 回収率に残す最初の日。ROI_STATS_START と、実行日から5年前の遅い方。 */
export function retainedRoiFrom(asOf = todayInTokyo()) {
  const byAge = yearsAgo(asOf, ROI_KEEP_YEARS)
  return byAge > ROI_STATS_START ? byAge : ROI_STATS_START
}

/** 開催日ごとに、出走表と同じ総合スコアの上位10頭。日付順に、その日より前の成績だけで採点する。 */
export type ExpectancyStart = {
  date: string
  entry: RaceEntry
}

type Totals = {
  starts: number
  wins: number
  seconds: number
  thirds: number
  winReturn: number
  placeReturn: number
}

type PaceCell = {
  n: number
  bands: Map<string, number>
}

type Average = {
  sum: number
  n: number
}

type Prior = {
  speed: number | null
  pci: number | null
}

function blank(): Totals {
  return { starts: 0, wins: 0, seconds: 0, thirds: 0, winReturn: 0, placeReturn: 0 }
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

/** 出走表の scoreOf と同じ式。 */
function scoreOf(row: Totals) {
  if (row.starts === 0) return 50
  const winRate = (row.wins / row.starts) * 100
  const showRate = ((row.wins + row.seconds + row.thirds) / row.starts) * 100
  const placeRoi = (row.placeReturn / (row.starts * 100)) * 100
  const raw = 40 + (winRate - 7) * 2.4 + (showRate - 24) * 0.7 + (Math.min(placeRoi, 200) - 80) * 0.22
  const confidence = Math.min(1, row.starts / 8)
  return clamp(50 * (1 - confidence) + clamp(raw, 0, 100) * confidence, 0, 100)
}

function blend(exact: Totals, broad: Totals) {
  if (exact.starts >= 6 || broad.starts === 0) return scoreOf(exact)
  if (exact.starts === 0) return scoreOf(broad)
  const weight = exact.starts / 6
  return scoreOf(exact) * weight + scoreOf(broad) * (1 - weight)
}

function read(map: Map<string, Totals>, key: string) {
  return map.get(key) ?? blank()
}

function absorb(map: Map<string, Totals>, key: string, entry: RaceEntry) {
  let row = map.get(key)
  if (!row) {
    row = blank()
    map.set(key, row)
  }
  row.starts += 1
  if (entry.finish === 1) {
    row.wins += 1
    row.winReturn += entry.winOdds * 100
  } else if (entry.finish === 2) {
    row.seconds += 1
  } else if (entry.finish === 3) {
    row.thirds += 1
  }
  if (entry.finish <= 3) row.placeReturn += entry.placeOdds * 100
}

function prevKey(finish: number | null) {
  if (finish === null) return "prev|debut"
  if (finish === 1) return "prev|1"
  if (finish <= 3) return "prev|23"
  if (finish <= 5) return "prev|45"
  return "prev|6"
}

function addPace(map: Map<string, PaceCell>, key: string, band: string | null) {
  let cell = map.get(key)
  if (!cell) {
    cell = { n: 0, bands: new Map() }
    map.set(key, cell)
  }
  cell.n += 1
  if (!band) return
  cell.bands.set(band, (cell.bands.get(band) ?? 0) + 1)
}

function favorite(cell: PaceCell | undefined) {
  if (!cell || cell.n === 0) return null
  let best: [string, number] | null = null
  for (const pair of cell.bands) {
    if (!best || pair[1] > best[1]) best = pair
  }
  return best
}

function marginPoints(entry: RaceEntry) {
  const band = prevMarginBand(entry.prevFinish, entry.prevMarginSec)
  if (band === "前走1着(0.3秒以上圧勝)" || band === "前走惜敗(ハナ〜0.2秒差)") return 6
  if (band === "前走1着(0.2秒以下)") return 3
  if (band === "前走善戦(0.3〜0.5秒差)") return 2
  return 0
}

function pacePoints(entry: RaceEntry, prior: Prior | undefined, pace: Map<string, PaceCell>, rpci: Map<string, Average>) {
  const course = `${entry.venue}|${entry.surface}|${entry.distance}`
  const track = `${entry.venue}|${entry.surface}`
  const courseCell = pace.get(`c|${course}`)
  const styled = courseCell && courseCell.n >= 2 ? pace.get(`cs|${course}|${entry.runningStyle}`) : pace.get(`ts|${track}|${entry.runningStyle}`)
  const pool = styled && styled.n >= 2 ? styled : courseCell && courseCell.n >= 1 ? courseCell : pace.get(`t|${track}`)
  const top = favorite(pool)
  const average = rpci.get(course)
  const typical = average && average.n > 0 ? average.sum / average.n : null
  let points = 0
  if (top && top[1] >= 1) points += typical !== null && pciBand(typical) === top[0] ? 6 : 3
  const fought = isCloseLoss(entry.prevFinish, entry.prevMarginSec) || (entry.prevFinish !== null && entry.prevFinish <= 3)
  if (prior && prior.pci !== null && prior.pci < 50 && fought) points += 6
  return points
}

function peerPoints(mine: number | null, values: number[], lowerIsBetter: boolean) {
  if (mine === null || !Number.isFinite(mine)) return 0
  const ahead = values.filter((value) => (lowerIsBetter ? value < mine : value > mine)).length
  const rank = ahead + 1
  if (rank === 1) return 8
  if (rank <= 3) return 5
  if (rank <= 6) return 2
  return 0
}

function scoreHorse(
  entry: RaceEntry,
  prior: Prior | undefined,
  peers: RaceEntry[],
  priors: Map<string, Prior>,
  totals: Map<string, Totals>,
  pace: Map<string, PaceCell>,
  rpci: Map<string, Average>
) {
  const course = `${entry.venue}|${entry.surface}|${entry.distance}`
  const track = `${entry.venue}|${entry.surface}`
  const blood = blend(read(totals, `sireCourse|${course}|${entry.sire}`), read(totals, `sire|${entry.sire}`))
  const rider = blend(read(totals, `jockeyTrack|${track}|${entry.jockey}`), read(totals, `jockey|${entry.jockey}`))
  const riderScore = rider * 0.7 + scoreOf(read(totals, `streak|${entry.rideStreak}`)) * 0.3
  const gate = blend(read(totals, `gateCourse|${course}|${entry.gate}`), read(totals, `gateTrack|${track}|${entry.gate}`))
  const style = blend(
    read(totals, `styleCourse|${course}|${entry.runningStyle}`),
    read(totals, `styleTrack|${track}|${entry.runningStyle}`)
  )
  const previous = entry.prevFinish === null ? 48 : scoreOf(read(totals, prevKey(entry.prevFinish)))
  const rotation =
    (previous + scoreOf(read(totals, `interval|${entry.interval}`)) + scoreOf(read(totals, `route|${entry.distanceChange}`))) / 3
  const base = blood * 0.3 + riderScore * 0.25 + (gate + style) / 2 * 0.25 + rotation * 0.2
  const times = peers
    .map((peer) => peer.bestCourseTimeSec)
    .filter((value): value is number => value !== null && Number.isFinite(value))
  const speeds = peers
    .map((peer) => priors.get(peer.horse)?.speed ?? null)
    .filter((value): value is number => value !== null && Number.isFinite(value))
  const extra =
    peerPoints(entry.bestCourseTimeSec, times, true) +
    peerPoints(prior?.speed ?? null, speeds, false) +
    marginPoints(entry) +
    pacePoints(entry, prior, pace, rpci)
  return Math.round(clamp(base + extra, 0, 100))
}

function learn(entry: RaceEntry, totals: Map<string, Totals>, pace: Map<string, PaceCell>, rpci: Map<string, Average>) {
  const course = `${entry.venue}|${entry.surface}|${entry.distance}`
  const track = `${entry.venue}|${entry.surface}`
  const keys = [
    `sire|${entry.sire}`,
    `sireCourse|${course}|${entry.sire}`,
    `jockey|${entry.jockey}`,
    `jockeyTrack|${track}|${entry.jockey}`,
    `streak|${entry.rideStreak}`,
    `gateCourse|${course}|${entry.gate}`,
    `gateTrack|${track}|${entry.gate}`,
    `styleCourse|${course}|${entry.runningStyle}`,
    `styleTrack|${track}|${entry.runningStyle}`,
    `interval|${entry.interval}`,
    `route|${entry.distanceChange}`,
    prevKey(entry.prevFinish),
  ]
  for (const key of keys) absorb(totals, key, entry)
  if (entry.finish <= 3 && entry.pci !== null) {
    const band = pciBand(entry.pci)
    addPace(pace, `c|${course}`, band)
    addPace(pace, `t|${track}`, band)
    addPace(pace, `cs|${course}|${entry.runningStyle}`, band)
    addPace(pace, `ts|${track}|${entry.runningStyle}`, band)
  }
  if (entry.rpci !== null && Number.isFinite(entry.rpci)) {
    const average = rpci.get(course) ?? { sum: 0, n: 0 }
    average.sum += entry.rpci
    average.n += 1
    rpci.set(course, average)
  }
}

export function historicalExpectancyStarts(entries: RaceEntry[], asOf = todayInTokyo()): ExpectancyStart[] {
  const from = retainedRoiFrom(asOf)
  const ordered = [...entries].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  const totals = new Map<string, Totals>()
  const pace = new Map<string, PaceCell>()
  const rpci = new Map<string, Average>()
  const priors = new Map<string, Prior>()
  const picks: ExpectancyStart[] = []

  let index = 0
  while (index < ordered.length) {
    const date = ordered[index].date
    const day: RaceEntry[] = []
    while (index < ordered.length && ordered[index].date === date) {
      day.push(ordered[index])
      index += 1
    }
    const races = new Map<string, RaceEntry[]>()
    for (const entry of day) {
      const key = `${entry.venue}|${entry.raceName}`
      const list = races.get(key)
      if (list) list.push(entry)
      else races.set(key, [entry])
    }
    const scored: { entry: RaceEntry; score: number }[] = []
    for (const peers of races.values()) {
      for (const entry of peers) {
        scored.push({
          entry,
          score: scoreHorse(entry, priors.get(entry.horse), peers, priors, totals, pace, rpci),
        })
      }
    }
    scored.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
    if (date >= from) {
      const seen = new Set<string>()
      for (const row of scored) {
        if (seen.has(row.entry.horse) || isSampleRaceId(row.entry.id)) continue
        seen.add(row.entry.horse)
        picks.push({ date, entry: row.entry })
        if (seen.size >= 10) break
      }
    }
    for (const entry of day) {
      learn(entry, totals, pace, rpci)
      priors.set(entry.horse, { speed: entry.speedIndex, pci: entry.pci })
    }
  }
  return picks
}

/** 固定買い目の回収率に入れる最初の日。これより前は印の材料にだけ使う。 */
export const TICKET_START = ROI_STATS_START

export const AI_TICKETS = ["単勝", "複勝", "馬連", "馬単", "3連複", "3連単"] as const
export type AiTicketName = (typeof AI_TICKETS)[number]

/** 1レースあたりの投資額（厳選買い目・1点100円）。 */
export const AI_TICKET_STAKE: Record<AiTicketName, number> = {
  単勝: 100,
  複勝: 100,
  馬連: 200,
  馬単: 200,
  "3連複": 700,
  "3連単": 800,
}

export type ComboPayout = {
  horses: number[]
  payout: number
}

/** 1レース分の確定払戻。id は `YYYY-MM-DD|場コード|レース番号`。 */
export type RacePayout = {
  id: string
  date: string
  quinella: ComboPayout[]
  exacta: ComboPayout[]
  trio: ComboPayout[]
  trifecta: ComboPayout[]
  scratches: RaceEntry[]
}

/** そのレースの払戻合計（円）。null は集計対象外。0 は不的中。 */
export type AiTicketRace = {
  date: string
  returns: Record<AiTicketName, number | null>
}

export type AiTicketSummary = {
  races: number
  hits: number
  hitRate: number
  roi: number
}

function blankReturns(): Record<AiTicketName, number | null> {
  return { 単勝: null, 複勝: null, 馬連: null, 馬単: null, "3連複": null, "3連単": null }
}

/** `YYYYMMDD-場コード-レース番号-馬番` を払戻テーブルの id に揃える。 */
export function racePayoutId(entry: RaceEntry) {
  const match = /^(\d{4})(\d{2})(\d{2})-(\d{2})-(\d{2})-(\d{2})$/.exec(entry.id)
  if (!match) return ""
  return `${match[1]}-${match[2]}-${match[3]}|${match[4]}|${Number(match[5])}`
}

function horseNumber(entry: RaceEntry) {
  const match = /-(\d{2})$/.exec(entry.id)
  if (!match) return 0
  return Number(match[1])
}

function sameHorses(left: number[], right: number[], ordered: boolean) {
  if (left.length !== right.length) return false
  if (ordered) return left.every((horse, index) => horse === right[index])
  const a = [...left].sort((x, y) => x - y)
  const b = [...right].sort((x, y) => x - y)
  return a.every((horse, index) => horse === b[index])
}

function matchedReturn(payouts: ComboPayout[], tickets: number[][], ordered: boolean) {
  let total = 0
  for (const item of payouts) {
    if (!Number.isFinite(item.payout) || item.payout <= 0) continue
    if (tickets.some((ticket) => sameHorses(ticket, item.horses, ordered))) total += item.payout
  }
  return total
}

const QUINELLA = [
  [0, 1],
  [0, 2],
]
const EXACTA = [
  [0, 1],
  [0, 2],
]
const TRIO = [
  [0, 1, 2],
  [0, 1, 3],
  [0, 1, 4],
  [0, 1, 5],
  [0, 2, 3],
  [0, 2, 4],
  [0, 2, 5],
]
const TRIFECTA = [
  [0, 1, 2],
  [0, 1, 3],
  [0, 1, 4],
  [0, 1, 5],
  [0, 2, 1],
  [0, 2, 3],
  [0, 2, 4],
  [0, 2, 5],
]

function rankRace(
  peers: RaceEntry[],
  priors: Map<string, Prior>,
  totals: Map<string, Totals>,
  pace: Map<string, PaceCell>,
  rpci: Map<string, Average>
) {
  const scored = peers.map((entry) => ({
    entry,
    score: scoreHorse(entry, priors.get(entry.horse), peers, priors, totals, pace, rpci),
  }))
  scored.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id))
  return scored.map((row) => row.entry)
}

type Seat = {
  entry: RaceEntry
  number: number
  scratched: boolean
}

/**
 * 2026年12月以降の各レースで、その日より前の成績だけで付けたスコア上位6頭に固定買い目を買う。
 * 印の馬が1頭でも出走取消・競走除外、または出走が6頭未満なら、そのレースは集計しない。
 * 払戻は単勝・複勝・馬連・馬単・3連複・3連単の確定配当だけを使う。
 */
export function aiTicketRaces(entries: RaceEntry[], payouts: RacePayout[] = []): AiTicketRace[] {
  const ordered = [...entries].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  const totals = new Map<string, Totals>()
  const pace = new Map<string, PaceCell>()
  const rpci = new Map<string, Average>()
  const priors = new Map<string, Prior>()
  const payoutById = new Map(payouts.map((row) => [row.id, row]))
  const races: AiTicketRace[] = []

  let index = 0
  while (index < ordered.length) {
    const date = ordered[index].date
    const day: RaceEntry[] = []
    while (index < ordered.length && ordered[index].date === date) {
      day.push(ordered[index])
      index += 1
    }
    const groups = new Map<string, RaceEntry[]>()
    for (const entry of day) {
      if (entry.finish <= 0) continue
      const key = racePayoutId(entry) || `${entry.date}|${entry.venue}|${entry.raceName}`
      const list = groups.get(key)
      if (list) list.push(entry)
      else groups.set(key, [entry])
    }
    if (date >= TICKET_START) {
      for (const key of [...groups.keys()].sort()) {
        const payout = payoutById.get(key)
        const runners = groups.get(key) ?? []
        const seats: Seat[] = runners.map((entry) => ({ entry, number: horseNumber(entry), scratched: false }))
        for (const scratch of payout?.scratches ?? []) {
          seats.push({ entry: scratch, number: horseNumber(scratch), scratched: true })
        }
        const rankedEntries = rankRace(
          seats.map((seat) => seat.entry),
          priors,
          totals,
          pace,
          rpci
        )
        const order = new Map(rankedEntries.map((entry, place) => [entry.id, place]))
        const ranked = [...seats].sort(
          (a, b) => (order.get(a.entry.id) ?? 99) - (order.get(b.entry.id) ?? 99) || a.number - b.number
        )
        const marks = ranked.slice(0, 6)
        const returns = blankReturns()
        const runnable = seats.filter((seat) => !seat.scratched)
        const voidRace =
          runnable.length < 6 ||
          marks.length < 6 ||
          marks.some((seat) => seat.scratched || seat.number <= 0) ||
          !payout
        if (!voidRace && payout) {
          const numbers = marks.map((seat) => seat.number)
          const honmei = marks[0]
          const pick = (indexes: number[][]) => indexes.map((combo) => combo.map((slot) => numbers[slot]))
          const won = honmei.entry.finish === 1
          const placed = honmei.entry.finish >= 1 && honmei.entry.finish <= 3
          const missingWin = won && honmei.entry.winPayout <= 0
          const missingPlace = placed && honmei.entry.placePayout <= 0
          if (!missingWin && !missingPlace) {
            returns.単勝 = won ? honmei.entry.winPayout : 0
            returns.複勝 = placed ? honmei.entry.placePayout : 0
            returns.馬連 = matchedReturn(payout.quinella, pick(QUINELLA), false)
            returns.馬単 = matchedReturn(payout.exacta, pick(EXACTA), true)
            returns["3連複"] = matchedReturn(payout.trio, pick(TRIO), false)
            returns["3連単"] = matchedReturn(payout.trifecta, pick(TRIFECTA), true)
          }
        }
        races.push({ date, returns })
      }
    }
    for (const entry of day) {
      if (entry.finish <= 0) continue
      learn(entry, totals, pace, rpci)
      priors.set(entry.horse, { speed: entry.speedIndex, pci: entry.pci })
    }
  }
  return races
}

export function summarizeAiTicket(races: AiTicketRace[], name: AiTicketName, year: string, month: number): AiTicketSummary {
  let count = 0
  let hits = 0
  let returned = 0
  for (const race of races) {
    if (year !== "all" && race.date.slice(0, 4) !== year) continue
    if (month !== 0 && Number(race.date.slice(5, 7)) !== month) continue
    const value = race.returns[name]
    if (value === null) continue
    count += 1
    returned += value
    if (value > 0) hits += 1
  }
  return {
    races: count,
    hits,
    hitRate: count ? (hits / count) * 100 : 0,
    roi: count ? (returned / (count * AI_TICKET_STAKE[name])) * 100 : 0,
  }
}

export type Top10RoiRecord = {
  date: string
  finish: number
  winPayout: number
  placePayout: number
}

/** 確定済みの注目馬10選レコード（ROI_STATS_START以降）から年・月ごとの成績・回収率を集計する。 */
export function summarizeTop10Records(records: Top10RoiRecord[], year: string, month: number): Summary {
  let starts = 0
  let wins = 0
  let seconds = 0
  let thirds = 0
  let winReturn = 0
  let placeReturn = 0
  for (const item of records) {
    if (item.date < ROI_STATS_START) continue
    if (year !== "all" && item.date.slice(0, 4) !== year) continue
    if (month !== 0 && Number(item.date.slice(5, 7)) !== month) continue
    if (item.finish <= 0) continue
    starts += 1
    if (item.finish === 1) {
      wins += 1
      winReturn += Math.max(0, item.winPayout)
    } else if (item.finish === 2) {
      seconds += 1
    } else if (item.finish === 3) {
      thirds += 1
    }
    if (item.finish <= 3) {
      placeReturn += Math.max(0, item.placePayout)
    }
  }
  const stake = starts * 100
  const places = wins + seconds + thirds
  return {
    starts,
    wins,
    seconds,
    thirds,
    outs: Math.max(0, starts - places),
    winRate: starts ? (wins / starts) * 100 : 0,
    exactaRate: starts ? ((wins + seconds) / starts) * 100 : 0,
    showRate: starts ? (places / starts) * 100 : 0,
    winRoi: stake ? (winReturn / stake) * 100 : 0,
    placeRoi: stake ? (placeReturn / stake) * 100 : 0,
    avgWinPayout: wins ? winReturn / wins : 0,
    avgPlacePayout: places ? placeReturn / places : 0,
  }
}

export function expectancySummary(starts: ExpectancyStart[], year: string, month: number): Summary {
  const rows = starts
    .filter((start) => {
      if (year !== "all" && start.date.slice(0, 4) !== year) return false
      if (month !== 0 && Number(start.date.slice(5, 7)) !== month) return false
      return true
    })
    .map((start) => start.entry)
  return summarize(rows)
}

/** 直近5年のうち、成績に実際にある年だけを新しい順で返す。 */
export function expectancyYears(starts: { date: string }[], asOf = todayInTokyo()) {
  const allowed = new Set(retainedRoiYears(asOf))
  const found = new Set<string>()
  for (const start of starts) {
    const year = start.date.slice(0, 4)
    if (allowed.has(year)) found.add(year)
  }
  return [...found].sort((a, b) => Number(b) - Number(a))
}

/** R001〜R150 と取り込みテスト JVTEST* だけならデモ。それ以外の id が1件でもあれば本番データ。 */
export function hasLiveRaceData(entries: RaceEntry[]) {
  return entries.some((entry) => !isSampleRaceId(entry.id))
}

export function isSampleRaceId(id: string) {
  return /^R(?:00[1-9]|0[1-9]\d|1[0-4]\d|150)$/.test(id) || id.startsWith("JVTEST")
}

import { summarize, type Summary } from "@/lib/stats"
import { isCloseLoss, pciBand, prevMarginBand } from "@/lib/time"
import type { RaceEntry } from "@/lib/types"

/** 公開後の実績として数える最初の日。これより前のレースは採点の材料にだけ使い、回収率には入れない。 */
export const SERVICE_START = "2026-01-01"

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

export function historicalExpectancyStarts(entries: RaceEntry[]): ExpectancyStart[] {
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
    if (date >= SERVICE_START) {
      const seen = new Set<string>()
      for (const row of scored) {
        if (seen.has(row.entry.horse)) continue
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

export const AI_TICKETS = ["単勝", "複勝", "馬単", "馬連", "ワイド", "3連単", "3連複"] as const
export type AiTicketName = (typeof AI_TICKETS)[number]

/** 100円を1点買った払戻（円）。null はその券種を買っていない。0 は不的中。 */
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
  return { 単勝: null, 複勝: null, 馬単: null, 馬連: null, ワイド: null, "3連単": null, "3連複": null }
}

/** 組み合わせ券の公式配当は持っていない。的中時だけ、組んだ馬の単勝オッズから払戻を推定する。上限は1000倍。 */
function estimatedComboReturn(name: AiTicketName, horses: RaceEntry[]) {
  const odds = horses.map((entry) => entry.winOdds)
  if (odds.some((value) => !Number.isFinite(value) || value <= 1)) return 100
  const [first, second, third] = odds
  let times = 0
  if (name === "馬単" && second) times = first * second * 0.85
  else if (name === "馬連" && second) times = first * second * 0.55
  else if (name === "ワイド" && second) times = first * second * 0.28
  else if (name === "3連単" && second && third) times = first * second * third * 0.5
  else if (name === "3連複" && second && third) times = first * second * third * 0.15
  if (!Number.isFinite(times) || times <= 0) return 100
  const yen = Math.round((Math.min(times, 1000) * 100) / 10) * 10
  return Math.max(100, yen)
}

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

/**
 * 2026年以降の各レースで、その日より前の成績だけで付けたスコア順に100円を1点買う。
 * 単勝・複勝はスコア1位。馬単・馬連・ワイドは1位と2位。3連単・3連複は1位から3位。
 */
export function aiTicketRaces(entries: RaceEntry[]): AiTicketRace[] {
  const ordered = [...entries].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  const totals = new Map<string, Totals>()
  const pace = new Map<string, PaceCell>()
  const rpci = new Map<string, Average>()
  const priors = new Map<string, Prior>()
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
      const key = `${entry.venue}|${entry.raceName}`
      const list = groups.get(key)
      if (list) list.push(entry)
      else groups.set(key, [entry])
    }
    if (date >= SERVICE_START) {
      for (const key of [...groups.keys()].sort()) {
        const ranked = rankRace(groups.get(key) ?? [], priors, totals, pace, rpci)
        const [first, second, third] = ranked
        if (!first) continue
        const returns = blankReturns()
        returns.単勝 = first.finish === 1 && Number.isFinite(first.winOdds) && first.winOdds > 0 ? first.winOdds * 100 : 0
        returns.複勝 = first.finish <= 3 && Number.isFinite(first.placeOdds) && first.placeOdds > 0 ? first.placeOdds * 100 : 0
        if (second) {
          const exacta = first.finish === 1 && second.finish === 2
          const quinella = exacta || (first.finish === 2 && second.finish === 1)
          const wide = first.finish <= 3 && second.finish <= 3
          returns.馬単 = exacta ? estimatedComboReturn("馬単", [first, second]) : 0
          returns.馬連 = quinella ? estimatedComboReturn("馬連", [first, second]) : 0
          returns.ワイド = wide ? estimatedComboReturn("ワイド", [first, second]) : 0
        }
        if (second && third) {
          const finishes = [first.finish, second.finish, third.finish]
          const trifecta = first.finish === 1 && second.finish === 2 && third.finish === 3
          const trio = finishes.length === new Set(finishes).size && [1, 2, 3].every((place) => finishes.includes(place))
          returns["3連単"] = trifecta ? estimatedComboReturn("3連単", [first, second, third]) : 0
          returns["3連複"] = trio ? estimatedComboReturn("3連複", [first, second, third]) : 0
        }
        races.push({ date, returns })
      }
    }
    for (const entry of day) {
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
    roi: count ? (returned / (count * 100)) * 100 : 0,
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

/** 2026年以降で、成績に実際にある年だけを新しい順で返す。 */
export function expectancyYears(starts: { date: string }[]) {
  const found = new Set<number>()
  for (const start of starts) {
    const year = Number(start.date.slice(0, 4))
    if (Number.isInteger(year) && year >= 2026 && year <= 2100) found.add(year)
  }
  return [...found].sort((a, b) => b - a).map(String)
}

/** R001〜R150 と取り込みテスト JVTEST* だけならデモ。それ以外の id が1件でもあれば本番データ。 */
export function hasLiveRaceData(entries: RaceEntry[]) {
  return entries.some((entry) => !isSampleRaceId(entry.id))
}

export function isSampleRaceId(id: string) {
  return /^R(?:00[1-9]|0[1-9]\d|1[0-4]\d|150)$/.test(id) || id.startsWith("JVTEST")
}

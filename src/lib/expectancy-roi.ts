import { summarize, type Summary } from "@/lib/stats"
import { isCloseLoss, pciBand, prevMarginBand } from "@/lib/time"
import type { RaceEntry } from "@/lib/types"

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
    const seen = new Set<string>()
    for (const row of scored) {
      if (seen.has(row.entry.horse)) continue
      seen.add(row.entry.horse)
      picks.push({ date, entry: row.entry })
      if (seen.size >= 10) break
    }
    for (const entry of day) {
      learn(entry, totals, pace, rpci)
      priors.set(entry.horse, { speed: entry.speedIndex, pci: entry.pci })
    }
  }
  return picks
}

export type CumulativeRoiPoint = {
  date: string
  races: number
  roi: number
}

/** 各レースで、その日より前の成績だけで付けたスコア1位の単勝を100円買った累積回収率。 */
export function cumulativeAiTicketRoi(entries: RaceEntry[]): CumulativeRoiPoint[] {
  const ordered = [...entries].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  const totals = new Map<string, Totals>()
  const pace = new Map<string, PaceCell>()
  const rpci = new Map<string, Average>()
  const priors = new Map<string, Prior>()
  const points: CumulativeRoiPoint[] = []
  let stake = 0
  let returned = 0
  let races = 0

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
    for (const key of [...groups.keys()].sort()) {
      const peers = groups.get(key) ?? []
      let best: RaceEntry | null = null
      let bestScore = -1
      for (const entry of peers) {
        const score = scoreHorse(entry, priors.get(entry.horse), peers, priors, totals, pace, rpci)
        if (!best || score > bestScore || (score === bestScore && entry.id < best.id)) {
          best = entry
          bestScore = score
        }
      }
      if (!best) continue
      races += 1
      stake += 100
      if (best.finish === 1 && Number.isFinite(best.winOdds) && best.winOdds > 0) {
        returned += best.winOdds * 100
      }
      points.push({ date, races, roi: Math.round((returned / stake) * 1000) / 10 })
    }
    for (const entry of day) {
      learn(entry, totals, pace, rpci)
      priors.set(entry.horse, { speed: entry.speedIndex, pci: entry.pci })
    }
  }
  return points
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

export function expectancyYears(starts: ExpectancyStart[], currentYear: number) {
  const found = starts.map((start) => Number(start.date.slice(0, 4))).filter((year) => Number.isFinite(year))
  const newest = Math.max(currentYear, ...(found.length > 0 ? found : [currentYear]))
  const oldest = found.length > 0 ? Math.min(...found) : currentYear
  const years: string[] = []
  for (let year = newest; year >= oldest; year -= 1) years.push(String(year))
  return years
}

/** R001〜R150 と取り込みテスト JVTEST* だけならデモ。それ以外の id が1件でもあれば本番データ。 */
export function hasLiveRaceData(entries: RaceEntry[]) {
  return entries.some((entry) => !isSampleRaceId(entry.id))
}

export function isSampleRaceId(id: string) {
  return /^R(?:00[1-9]|0[1-9]\d|1[0-4]\d|150)$/.test(id) || id.startsWith("JVTEST")
}

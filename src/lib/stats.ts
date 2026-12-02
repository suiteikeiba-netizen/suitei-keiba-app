import {
  ageLabel,
  distanceBand,
  prevFinishLabel,
  speedBand,
  weightBand,
  weightDeltaBand,
  type CourseLoop,
  type Direction,
  type Filters,
  type RaceEntry,
} from "@/lib/types"
import { pciBand, prevMarginBand } from "@/lib/time"
import { raceNameHits } from "@/lib/stakes"
import { inDataWindow } from "@/lib/window"

export type Summary = {
  starts: number
  wins: number
  seconds: number
  thirds: number
  outs: number
  winRate: number
  exactaRate: number
  showRate: number
  winRoi: number
  placeRoi: number
  /** 単勝が的中したときの平均払戻（円 / 100円） */
  avgWinPayout: number
  /** 複勝が的中したときの平均払戻（円 / 100円） */
  avgPlacePayout: number
}

export type SortKey =
  | "starts"
  | "winRate"
  | "exactaRate"
  | "showRate"
  | "winRoi"
  | "placeRoi"

export type BreakdownKind =
  | "course"
  | "pedigree"
  | "connections"
  | "style"
  | "popularity"

export type BreakdownRow = {
  key: string
  primary: string
  secondary: string
  summary: Summary
}

function passes<T>(include: readonly T[], exclude: readonly T[], value: T) {
  if (exclude.includes(value)) return false
  return include.length === 0 || include.includes(value)
}

function distanceMatches(distance: number, filters: Filters) {
  if (
    filters.exclude.distances.includes(distance) ||
    filters.exclude.bands.includes(distanceBand(distance))
  ) {
    return false
  }
  const hasExact = filters.distances.length > 0
  const hasBand = filters.bands.length > 0
  if (!hasExact && !hasBand) return true
  const inExact = filters.distances.includes(distance)
  const inBand = filters.bands.includes(distanceBand(distance))
  if (hasExact && hasBand) return inExact || inBand
  return hasExact ? inExact : inBand
}

function inRange(value: number | null, minText: string, maxText: string) {
  const minRaw = minText.trim()
  const maxRaw = maxText.trim()
  if (minRaw === "" && maxRaw === "") return true
  if (value === null) return false
  const min = minRaw === "" ? null : Number(minRaw)
  const max = maxRaw === "" ? null : Number(maxRaw)
  if (min !== null && Number.isNaN(min)) return true
  if (max !== null && Number.isNaN(max)) return true
  if (min !== null && value < min) return false
  if (max !== null && value > max) return false
  return true
}

export function filterRaces(
  entries: RaceEntry[],
  filters: Filters,
  asOf: string,
  options?: { keepStakes?: boolean }
) {
  const stakesOn = filters.classes.includes("重賞") || filters.stakesNames.length > 0
  return entries.filter((entry) => {
    if (!inDataWindow(entry, filters.window, asOf)) return false
    if (!options?.keepStakes && entry.raceClass === "重賞" && !stakesOn) return false
    if (raceNameHits(entry.raceName, filters.exclude.stakesNames)) return false
    if (filters.stakesNames.length > 0 && !raceNameHits(entry.raceName, filters.stakesNames)) return false
    if (!passes(filters.venues, filters.exclude.venues, entry.venue)) return false
    if (!passes(filters.surfaces, filters.exclude.surfaces, entry.surface)) return false
    if (!distanceMatches(entry.distance, filters)) return false
    if (!passes(filters.directions, filters.exclude.directions, entry.direction)) return false
    if (filters.loops.length > 0) {
      if (entry.loop === null || !filters.loops.includes(entry.loop)) return false
    }
    if (entry.loop && filters.exclude.loops.includes(entry.loop)) return false
    if (!passes(filters.courseCodes, filters.exclude.courseCodes, entry.courseCode)) return false
    if (!passes(filters.conditions, filters.exclude.conditions, entry.trackCondition)) return false
    if (!inRange(entry.cushion, filters.cushionMin, filters.cushionMax)) return false
    if (!passes(filters.meetingDays, filters.exclude.meetingDays, entry.meetingDay)) return false
    if (!passes(filters.classes, filters.exclude.classes, entry.raceClass)) return false
    if (!passes(filters.fieldSizes, filters.exclude.fieldSizes, entry.fieldSize)) return false

    if (!passes(filters.lapTypes, filters.exclude.lapTypes, entry.lapType)) return false
    if (!passes(filters.runningStyles, filters.exclude.runningStyles, entry.runningStyle)) return false
    if (!passes(filters.gates, filters.exclude.gates, entry.gate)) return false
    if (!inRange(entry.first3f, filters.first3fMin, filters.first3fMax)) return false
    if (!inRange(entry.last3f, filters.last3fMin, filters.last3fMax)) return false
    const horsePci = pciBand(entry.pci)
    if (filters.pciBands.length > 0 && (horsePci === null || !filters.pciBands.includes(horsePci))) return false
    if (horsePci && filters.exclude.pciBands.includes(horsePci)) return false
    const speed = speedBand(entry.speedIndex)
    if (filters.speedBands.length > 0 && (speed === null || !filters.speedBands.includes(speed))) return false
    if (speed && filters.exclude.speedBands.includes(speed)) return false
    const racePci = pciBand(entry.rpci)
    if (filters.rpciBands.length > 0 && (racePci === null || !filters.rpciBands.includes(racePci))) return false
    if (racePci && filters.exclude.rpciBands.includes(racePci)) return false

    if (!passes(filters.sires, filters.exclude.sires, entry.sire)) return false
    if (!passes(filters.broodmareSires, filters.exclude.broodmareSires, entry.broodmareSire))
      return false
    if (!passes(filters.sireLines, filters.exclude.sireLines, entry.sireLine)) return false
    if (
      !passes(
        filters.broodmareSireLines,
        filters.exclude.broodmareSireLines,
        entry.broodmareSireLine
      )
    )
      return false
    if (!passes(filters.farms, filters.exclude.farms, entry.farm)) return false

    if (!passes(filters.sexes, filters.exclude.sexes, entry.sex)) return false
    if (!passes(filters.ages, filters.exclude.ages, ageLabel(entry.age))) return false
    if (!passes(filters.weightBands, filters.exclude.weightBands, weightBand(entry.bodyWeight)))
      return false
    if (!passes(filters.weightDeltas, filters.exclude.weightDeltas, weightDeltaBand(entry.weightDiff)))
      return false
    if (!passes(filters.prevFinishes, filters.exclude.prevFinishes, prevFinishLabel(entry.prevFinish)))
      return false
    const margin = prevMarginBand(entry.prevFinish, entry.prevMarginSec)
    if (filters.prevMargins.length > 0 && (margin === null || !filters.prevMargins.includes(margin))) return false
    if (margin && filters.exclude.prevMargins.includes(margin)) return false
    if (!passes(filters.distanceChanges, filters.exclude.distanceChanges, entry.distanceChange))
      return false
    if (!passes(filters.intervals, filters.exclude.intervals, entry.interval)) return false

    if (!passes(filters.jockeys, filters.exclude.jockeys, entry.jockey)) return false
    if (!passes(filters.jockeyChanges, filters.exclude.jockeyChanges, entry.jockeyChange)) return false
    if (!passes(filters.rideStreaks, filters.exclude.rideStreaks, entry.rideStreak)) return false
    if (!passes(filters.trainers, filters.exclude.trainers, entry.trainer)) return false
    if (!passes(filters.centers, filters.exclude.centers, entry.center)) return false
    if (!passes(filters.owners, filters.exclude.owners, entry.owner)) return false

    if (!passes(filters.popularities, filters.exclude.popularities, entry.popularity)) return false
    if (!inRange(entry.winOdds, filters.oddsMin, filters.oddsMax)) return false
    return true
  })
}

export function summarize(entries: RaceEntry[]): Summary {
  const starts = entries.length
  let wins = 0
  let seconds = 0
  let thirds = 0
  let winReturn = 0
  let placeReturn = 0

  for (const entry of entries) {
    if (entry.finish === 1) {
      wins += 1
      winReturn += entry.winOdds * 100
    } else if (entry.finish === 2) {
      seconds += 1
    } else if (entry.finish === 3) {
      thirds += 1
    }
    if (entry.finish <= 3) placeReturn += entry.placeOdds * 100
  }

  const stake = starts * 100
  const top2 = wins + seconds
  const top3 = top2 + thirds

  return {
    starts,
    wins,
    seconds,
    thirds,
    outs: starts - top3,
    winRate: starts ? (wins / starts) * 100 : 0,
    exactaRate: starts ? (top2 / starts) * 100 : 0,
    showRate: starts ? (top3 / starts) * 100 : 0,
    winRoi: stake ? (winReturn / stake) * 100 : 0,
    placeRoi: stake ? (placeReturn / stake) * 100 : 0,
    avgWinPayout: wins ? winReturn / wins : 0,
    avgPlacePayout: top3 ? placeReturn / top3 : 0,
  }
}

function breakdownMeta(entry: RaceEntry, kind: BreakdownKind) {
  if (kind === "course") {
    return {
      key: [
        entry.venue,
        entry.surface,
        entry.distance,
        entry.direction,
        entry.loop ?? "-",
        entry.courseCode,
      ].join("|"),
      primary: `${entry.venue} ${entry.surface}${entry.distance}m`,
      secondary: `${directionLabel(entry.direction)} / ${loopLabel(entry.loop)} / コース${entry.courseCode}`,
    }
  }
  if (kind === "pedigree") {
    return {
      key: `${entry.sire}|${entry.sireLine}`,
      primary: entry.sire,
      secondary: entry.sireLine,
    }
  }
  if (kind === "connections") {
    return {
      key: `${entry.jockey}|${entry.trainer}`,
      primary: entry.jockey,
      secondary: `${entry.trainer} / ${entry.center}`,
    }
  }
  if (kind === "style") {
    return {
      key: `${entry.gate}|${entry.runningStyle}`,
      primary: `${entry.gate}枠`,
      secondary: entry.runningStyle,
    }
  }
  const band =
    entry.popularity <= 3 ? "上位人気" : entry.popularity <= 8 ? "中位人気" : "下位人気"
  return {
    key: String(entry.popularity),
    primary: `${entry.popularity}番人気`,
    secondary: band,
  }
}

export function breakdown(entries: RaceEntry[], kind: BreakdownKind): BreakdownRow[] {
  const groups = new Map<string, { primary: string; secondary: string; rows: RaceEntry[] }>()

  for (const entry of entries) {
    const meta = breakdownMeta(entry, kind)
    const existing = groups.get(meta.key)
    if (existing) existing.rows.push(entry)
    else {
      groups.set(meta.key, {
        primary: meta.primary,
        secondary: meta.secondary,
        rows: [entry],
      })
    }
  }

  return [...groups.entries()].map(([key, group]) => ({
    key,
    primary: group.primary,
    secondary: group.secondary,
    summary: summarize(group.rows),
  }))
}

export function sortBreakdown(rows: BreakdownRow[], key: SortKey) {
  return [...rows].sort((a, b) => {
    const delta = b.summary[key] - a.summary[key]
    if (delta !== 0) return delta
    return b.summary.starts - a.summary.starts
  })
}

export function directionLabel(direction: Direction) {
  if (direction === "直線") return "直線"
  return `${direction}回り`
}

export function loopLabel(loop: CourseLoop | null) {
  if (loop === "内") return "内回り"
  if (loop === "外") return "外回り"
  return "—"
}

export function recordLabel(summary: Summary) {
  return `${summary.wins}-${summary.seconds}-${summary.thirds}-${summary.outs}`
}

export function isLowRecovery(summary: Pick<Summary, "starts" | "winRoi" | "placeRoi">) {
  return summary.starts >= 1 && (summary.winRoi <= 50 || summary.placeRoi <= 50)
}

export type RoiGrain = "year" | "month"

export type RoiPoint = {
  key: string
  label: string
  summary: Summary
}

export function roiSeries(entries: RaceEntry[], grain: RoiGrain): RoiPoint[] {
  const groups = new Map<string, RaceEntry[]>()
  for (const entry of entries) {
    const key = grain === "year" ? entry.date.slice(0, 4) : entry.date.slice(0, 7)
    const list = groups.get(key)
    if (list) list.push(entry)
    else groups.set(key, [entry])
  }
  return [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, rows]) => ({
      key,
      label: grain === "year" ? `${key}年` : `${key.slice(0, 4)}/${key.slice(5, 7)}`,
      summary: summarize(rows),
    }))
}

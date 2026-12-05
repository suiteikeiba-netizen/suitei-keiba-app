import { summarize, type Summary } from "@/lib/stats"
import { RACE_CLASSES, RUNNING_STYLES, VENUES, type RaceEntry } from "@/lib/types"
import { courseKey } from "@/lib/courses"
import { SPEED_RANK_KEYS, speedRankLabel } from "@/lib/speed-rank"

export type SlimStart = {
  id: string
  date: string
  horse: string
  raceKey: string
  /** そのレース内の前走スピード指数順位。1 / 2 / 3 / 4（4〜5位）/ 6（6位以下）。不明は空。 */
  speedRank: string
  finish: number
  winOdds: number
  placeOdds: number
  gate: number
  runningStyle: string
  popularity: number
  raceClass: string
  /** 前走着順。前走が無いときは null。 */
  prevFinish: number | null
  /** 馬体重の増減（kg）。前走より重いと正。 */
  weightDiff: number
  jockey: string
  sire: string
  venue: string
  surface: string
  distance: number
}

export type StatLine = {
  key: string
  label: string
  summary: Summary
}

export type BiasItem = {
  axis: string
  label: string
  summary: Summary
}

export type CourseSlice = {
  key: string
  venue: string
  surface: string
  distance: number
  summary: Summary
  gates: StatLine[]
  styles: StatLine[]
  popularities: StatLine[]
  speedRanks: StatLine[]
  prevFinishes: StatLine[]
  weightDiffs: StatLine[]
  buys: BiasItem[]
  fades: BiasItem[]
}

export type JockeyReport = {
  name: string
  from: string
  to: string
  truncated: boolean
  summary: Summary
  years: StatLine[]
  venues: StatLine[]
  distances: StatLine[]
  gates: StatLine[]
  styles: StatLine[]
  popularities: StatLine[]
  speedRanks: StatLine[]
  speedRankReady: boolean
  prevFinishes: StatLine[]
  weightDiffs: StatLine[]
  buys: BiasItem[]
  fades: BiasItem[]
  courses: CourseSlice[]
}

export type CourseReport = {
  venue: string
  surface: string
  distance: number
  from: string
  to: string
  truncated: boolean
  summary: Summary
  years: StatLine[]
  gates: StatLine[]
  styles: StatLine[]
  popularities: StatLine[]
  classes: StatLine[]
  jockeys: StatLine[]
  sires: StatLine[]
  speedRanks: StatLine[]
  speedRankReady: boolean
  prevFinishes: StatLine[]
  weightDiffs: StatLine[]
  buys: BiasItem[]
  fades: BiasItem[]
}

const POP_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11+"]
const GATE_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8"]
const PREV_KEYS = ["1", "2", "4", "6", "10"]
const WEIGHT_KEYS = ["m10", "m4", "even", "p4", "p10"]

function sum(rows: SlimStart[]) {
  return summarize(rows as unknown as RaceEntry[])
}

function popKey(popularity: number) {
  if (popularity >= 1 && popularity <= 10) return String(popularity)
  if (popularity > 10) return "11+"
  return ""
}

function popLabel(key: string) {
  return key === "11+" ? "11番人気以下" : `${key}番人気`
}

function styleKey(style: string) {
  const text = style.trim()
  if ((RUNNING_STYLES as readonly string[]).includes(text)) return text
  return text ? "その他" : ""
}

function linesFrom(
  rows: SlimStart[],
  order: readonly string[],
  keyOf: (row: SlimStart) => string,
  labelOf: (key: string) => string,
  extras = false
): StatLine[] {
  const buckets = new Map<string, SlimStart[]>()
  for (const row of rows) {
    const key = keyOf(row)
    if (!key) continue
    const list = buckets.get(key)
    if (list) list.push(row)
    else buckets.set(key, [row])
  }
  const keys = [...order]
  if (extras) {
    for (const key of buckets.keys()) {
      if (!keys.includes(key)) keys.push(key)
    }
  }
  return keys.map((key) => ({
    key,
    label: labelOf(key),
    summary: sum(buckets.get(key) ?? []),
  }))
}

function yearLines(rows: SlimStart[], from: string, to: string) {
  const start = Number(from.slice(0, 4))
  const end = Number(to.slice(0, 4))
  const order: string[] = []
  for (let year = end; year >= start; year -= 1) order.push(String(year))
  return linesFrom(rows, order, (row) => row.date.slice(0, 4), (key) => `${key}年`)
}

function distanceLines(rows: SlimStart[]) {
  const buckets = new Map<string, SlimStart[]>()
  for (const row of rows) {
    if (!row.surface || !row.distance) continue
    const key = `${row.surface}|${row.distance}`
    const list = buckets.get(key)
    if (list) list.push(row)
    else buckets.set(key, [row])
  }
  return [...buckets.entries()]
    .map(([key, list]) => {
      const [surface, distance] = key.split("|")
      return {
        key,
        label: `${surface}${distance}m`,
        summary: sum(list),
      }
    })
    .filter((line) => line.summary.starts >= 5)
    .sort((a, b) => b.summary.starts - a.summary.starts || a.label.localeCompare(b.label, "ja"))
}

function nameLines(rows: SlimStart[], field: "jockey" | "sire") {
  const buckets = new Map<string, SlimStart[]>()
  for (const row of rows) {
    const name = row[field].trim()
    if (!name || name === "不明") continue
    const list = buckets.get(name)
    if (list) list.push(row)
    else buckets.set(name, [row])
  }
  return [...buckets.entries()]
    .map(([name, list]) => ({ key: name, label: name, summary: sum(list) }))
    .sort((a, b) => b.summary.starts - a.summary.starts || b.summary.wins - a.summary.wins || a.label.localeCompare(b.label, "ja"))
}

function gateLines(rows: SlimStart[]) {
  return linesFrom(rows, GATE_KEYS, (row) => (row.gate >= 1 && row.gate <= 8 ? String(row.gate) : ""), (key) => `${key}枠`)
}

function styleLines(rows: SlimStart[]) {
  return linesFrom(rows, [...RUNNING_STYLES, "その他"], (row) => styleKey(row.runningStyle), (key) => key)
}

function popularityLines(rows: SlimStart[]) {
  return linesFrom(rows, POP_KEYS, (row) => popKey(row.popularity), popLabel)
}

function speedRankLines(rows: SlimStart[]) {
  return linesFrom(rows, SPEED_RANK_KEYS, (row) => row.speedRank, speedRankLabel)
}

function prevFinishKey(finish: number | null) {
  if (finish === null || finish <= 0) return ""
  if (finish === 1) return "1"
  if (finish <= 3) return "2"
  if (finish <= 5) return "4"
  if (finish <= 9) return "6"
  return "10"
}

function prevFinishBucketLabel(key: string) {
  if (key === "1") return "前走 1着"
  if (key === "2") return "前走 2〜3着"
  if (key === "4") return "前走 4〜5着"
  if (key === "6") return "前走 6〜9着"
  return "前走 10着以下"
}

function weightDiffKey(diff: number) {
  if (diff <= -10) return "m10"
  if (diff >= -8 && diff <= -4) return "m4"
  if (diff >= -2 && diff <= 2) return "even"
  if (diff >= 4 && diff <= 8) return "p4"
  if (diff >= 10) return "p10"
  return ""
}

function weightDiffLabel(key: string) {
  if (key === "m10") return "大幅減（-10kg以下）"
  if (key === "m4") return "減（-4kg〜-8kg）"
  if (key === "even") return "増減なし（-2kg〜+2kg）"
  if (key === "p4") return "増（+4kg〜+8kg）"
  return "大幅増（+10kg以上）"
}

function prevFinishLines(rows: SlimStart[]) {
  return linesFrom(rows, PREV_KEYS, (row) => prevFinishKey(row.prevFinish), prevFinishBucketLabel)
}

function weightDiffLines(rows: SlimStart[]) {
  return linesFrom(rows, WEIGHT_KEYS, (row) => weightDiffKey(row.weightDiff), weightDiffLabel)
}

function classLines(rows: SlimStart[]) {
  return linesFrom(rows, RACE_CLASSES, (row) => row.raceClass.trim(), (key) => key, true).filter(
    (line) => line.summary.starts > 0 || (RACE_CLASSES as readonly string[]).includes(line.key)
  )
}

function hotScore(summary: Summary) {
  return Math.max(summary.winRoi, summary.placeRoi)
}

/** 単勝か複勝が100%以上なら買い。両方とも低いときだけ消し。複勝が高い条件は消しに入れない。 */
export function biasLists(axes: { axis: string; lines: StatLine[] }[], minStarts: number) {
  const pool = axes.flatMap((axis) =>
    axis.lines
      .filter((line) => line.summary.starts >= minStarts)
      .map((line) => ({ axis: axis.axis, label: line.label, summary: line.summary }))
  )
  const buys = pool
    .filter((item) => item.summary.winRoi >= 100 || item.summary.placeRoi >= 100)
    .sort((a, b) => hotScore(b.summary) - hotScore(a.summary) || b.summary.starts - a.summary.starts)
    .slice(0, 6)
  const fades = pool
    .filter((item) => item.summary.winRoi < 60 && item.summary.placeRoi < 80)
    .sort((a, b) => a.summary.winRoi + a.summary.placeRoi - (b.summary.winRoi + b.summary.placeRoi) || b.summary.starts - a.summary.starts)
    .slice(0, 6)
  return { buys, fades }
}

function courseSlice(rows: SlimStart[], minStarts: number): CourseSlice {
  const first = rows[0]
  const gates = gateLines(rows)
  const styles = styleLines(rows).filter((line) => line.key !== "その他" || line.summary.starts > 0)
  const popularities = popularityLines(rows)
  const prevFinishes = prevFinishLines(rows)
  const weightDiffs = weightDiffLines(rows)
  const { buys, fades } = biasLists(
    [
      { axis: "枠順", lines: gates },
      { axis: "脚質", lines: styles },
      { axis: "人気", lines: popularities },
      { axis: "前走着順", lines: prevFinishes },
      { axis: "馬体重", lines: weightDiffs },
    ],
    minStarts
  )
  return {
    key: courseKey(first?.venue ?? "", first?.surface ?? "", first?.distance ?? 0),
    venue: first?.venue ?? "",
    surface: first?.surface ?? "",
    distance: first?.distance ?? 0,
    summary: sum(rows),
    gates,
    styles,
    popularities,
    speedRanks: speedRankLines(rows),
    prevFinishes,
    weightDiffs,
    buys,
    fades,
  }
}

export function buildJockeyReport(
  name: string,
  rows: SlimStart[],
  from: string,
  to: string,
  truncated: boolean,
  speedRankReady = true
): JockeyReport {
  const gates = gateLines(rows)
  const styles = styleLines(rows).filter((line) => line.key !== "その他" || line.summary.starts > 0)
  const popularities = popularityLines(rows)
  const prevFinishes = prevFinishLines(rows)
  const weightDiffs = weightDiffLines(rows)
  const venues = linesFrom(
    rows,
    VENUES,
    (row) => ((VENUES as readonly string[]).includes(row.venue) ? row.venue : row.venue.trim()),
    (key) => key,
    true
  ).filter((line) => line.summary.starts > 0)
  const distances = distanceLines(rows)
  const { buys, fades } = biasLists(
    [
      { axis: "競馬場", lines: venues },
      { axis: "距離", lines: distances },
      { axis: "枠順", lines: gates },
      { axis: "脚質", lines: styles },
      { axis: "人気", lines: popularities },
      { axis: "前走着順", lines: prevFinishes },
      { axis: "馬体重", lines: weightDiffs },
    ],
    20
  )
  const grouped = new Map<string, SlimStart[]>()
  for (const row of rows) {
    if (!row.venue || !row.surface || !row.distance) continue
    const key = courseKey(row.venue, row.surface, row.distance)
    const list = grouped.get(key)
    if (list) list.push(row)
    else grouped.set(key, [row])
  }
  const courses = [...grouped.values()]
    .map((list) => courseSlice(list, 8))
    .sort((a, b) => b.summary.starts - a.summary.starts || a.key.localeCompare(b.key, "ja"))
  return {
    name,
    from,
    to,
    truncated,
    summary: sum(rows),
    years: yearLines(rows, from, to).filter((line) => line.summary.starts > 0),
    venues,
    distances,
    gates,
    styles,
    popularities,
    speedRanks: speedRankLines(rows),
    speedRankReady,
    prevFinishes,
    weightDiffs,
    buys,
    fades,
    courses,
  }
}

export function buildCourseReport(
  venue: string,
  surface: string,
  distance: number,
  rows: SlimStart[],
  from: string,
  to: string,
  truncated: boolean,
  speedRankReady = true
): CourseReport {
  const gates = gateLines(rows)
  const styles = styleLines(rows).filter((line) => line.key !== "その他" || line.summary.starts > 0)
  const popularities = popularityLines(rows)
  const prevFinishes = prevFinishLines(rows)
  const weightDiffs = weightDiffLines(rows)
  const classes = classLines(rows).filter((line) => line.summary.starts > 0)
  const jockeyAll = nameLines(rows, "jockey")
  const sireAll = nameLines(rows, "sire")
  const { buys, fades } = biasLists(
    [
      { axis: "枠順", lines: gates },
      { axis: "脚質", lines: styles },
      { axis: "人気", lines: popularities },
      { axis: "クラス", lines: classes },
      { axis: "騎手", lines: jockeyAll },
      { axis: "種牡馬", lines: sireAll },
      { axis: "前走着順", lines: prevFinishes },
      { axis: "馬体重", lines: weightDiffs },
    ],
    30
  )
  return {
    venue,
    surface,
    distance,
    from,
    to,
    truncated,
    summary: sum(rows),
    years: yearLines(rows, from, to).filter((line) => line.summary.starts > 0),
    gates,
    styles,
    popularities,
    classes,
    jockeys: jockeyAll.slice(0, 15),
    sires: sireAll.slice(0, 15),
    speedRanks: speedRankLines(rows),
    speedRankReady,
    prevFinishes,
    weightDiffs,
    buys,
    fades,
  }
}

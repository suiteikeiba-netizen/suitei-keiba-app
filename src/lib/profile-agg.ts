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
  jockeyChange?: string
  sire: string
  broodmareSire: string
  venue: string
  surface: string
  /** 前走の馬場種別（芝 / ダート / 障害）。初出走または不明は空文字。 */
  prevSurface?: string
  distance: number
  interval: string
  distanceChange: string
  rideStreak: string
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
  years: StatLine[]
  gates: StatLine[]
  styles: StatLine[]
  popularities: StatLine[]
  classes: StatLine[]
  speedRanks: StatLine[]
  prevFinishes: StatLine[]
  weightDiffs: StatLine[]
  rideStreaks: StatLine[]
  rotations: StatLine[]
  distanceChanges: StatLine[]
  surfaceChanges: StatLine[]
  sires: StatLine[]
  broodmareSires: StatLine[]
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
  classes: StatLine[]
  speedRanks: StatLine[]
  speedRankReady: boolean
  prevFinishes: StatLine[]
  weightDiffs: StatLine[]
  rideStreaks: StatLine[]
  rotations: StatLine[]
  distanceChanges: StatLine[]
  surfaceChanges: StatLine[]
  sires: StatLine[]
  broodmareSires: StatLine[]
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
  broodmareSires: StatLine[]
  speedRanks: StatLine[]
  speedRankReady: boolean
  prevFinishes: StatLine[]
  weightDiffs: StatLine[]
  rideStreaks: StatLine[]
  rotations: StatLine[]
  distanceChanges: StatLine[]
  surfaceChanges: StatLine[]
  buys: BiasItem[]
  fades: BiasItem[]
}

export type StakesReport = {
  id: string
  name: string
  grade: string
  editions: number
  from: string
  to: string
  truncated: boolean
  jockeyFilter: string
  minStarts: number
  summary: Summary
  years: StatLine[]
  gates: StatLine[]
  styles: StatLine[]
  popularities: StatLine[]
  jockeys: StatLine[]
  sires: StatLine[]
  broodmareSires: StatLine[]
  speedRanks: StatLine[]
  speedRankReady: boolean
  prevFinishes: StatLine[]
  weightDiffs: StatLine[]
  rideStreaks: StatLine[]
  rotations: StatLine[]
  distanceChanges: StatLine[]
  surfaceChanges: StatLine[]
  buys: BiasItem[]
  fades: BiasItem[]
}

const POP_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11+"]
const GATE_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8"]
const PREV_KEYS = ["1", "2", "4", "6", "10"]
const WEIGHT_KEYS = ["m10", "m4", "even", "p4", "p10"]

const RIDE_STREAK_KEYS = ["first", "second", "third_plus"] as const
const ROTATION_KEYS = ["tight", "w1", "w2_3", "w4_8", "layoff"] as const
const DIST_CHANGE_KEYS = ["longer_400", "longer_200", "same", "shorter_200", "shorter_400"] as const
const SURFACE_CHANGE_KEYS = ["turf_to_dirt", "dirt_to_turf", "turf_to_turf", "dirt_to_dirt"] as const

function rideStreakLabel(key: string) {
  if (key === "first") return "テン乗り（初騎乗）"
  if (key === "second") return "継続騎乗（連続2戦目）"
  if (key === "third_plus") return "継続騎乗（連続3戦目以上）"
  return key
}

function rotationLabel(key: string) {
  if (key === "tight") return "連闘"
  if (key === "w1") return "中1週"
  if (key === "w2_3") return "中2〜3週"
  if (key === "w4_8") return "中4〜8週"
  if (key === "layoff") return "中9週以上（休み明け）"
  return key
}

function distanceChangeLabel(key: string) {
  if (key === "longer_400") return "距離延長（+400m以上）"
  if (key === "longer_200") return "距離延長（+200m以上）"
  if (key === "same") return "同距離"
  if (key === "shorter_200") return "距離短縮（-200m以下）"
  if (key === "shorter_400") return "距離短縮（-400m以下）"
  return key
}

function surfaceChangeLabel(key: string) {
  if (key === "turf_to_dirt") return "芝→ダート"
  if (key === "dirt_to_turf") return "ダート→芝"
  if (key === "turf_to_turf") return "芝→芝"
  if (key === "dirt_to_dirt") return "ダート→ダート"
  return key
}

function surfaceChangeKey(row: SlimStart) {
  const prev = (row.prevSurface ?? "").trim()
  const cur = row.surface.trim()
  if (prev === "芝" && cur === "ダート") return "turf_to_dirt"
  if (prev === "ダート" && cur === "芝") return "dirt_to_turf"
  if (prev === "芝" && cur === "芝") return "turf_to_turf"
  if (prev === "ダート" && cur === "ダート") return "dirt_to_dirt"
  return ""
}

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

function styleKey(raw: string) {
  const normalized = raw.trim()
  if (RUNNING_STYLES.includes(normalized as (typeof RUNNING_STYLES)[number])) return normalized
  return "その他"
}

function linesFrom<T extends string>(
  rows: SlimStart[],
  keys: readonly T[],
  keyOf: (row: SlimStart) => string,
  labelOf: (key: T) => string,
  appendUnknown = false
): StatLine[] {
  const buckets = new Map<string, SlimStart[]>()
  for (const row of rows) {
    const key = keyOf(row)
    if (!key) continue
    const list = buckets.get(key)
    if (list) list.push(row)
    else buckets.set(key, [row])
  }
  const ordered: string[] = [...keys]
  if (appendUnknown) {
    for (const key of buckets.keys()) {
      if (!ordered.includes(key)) ordered.push(key)
    }
  }
  return ordered.map((key) => ({
    key,
    label: labelOf(key as T),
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

function nameLines(rows: SlimStart[], field: "jockey" | "sire" | "broodmareSire") {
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

function normalizeRaceClass(raw: string) {
  const value = raw.normalize("NFKC").trim()
  if (!value) return ""
  if (value === "新馬" || value.includes("新馬") || value.includes("メイクデビュー")) return "新馬"
  if (value === "未勝利" || value.includes("未勝利") || value.includes("未出走")) return "未勝利"
  if (value === "1勝" || value.includes("1勝") || value.includes("500万")) return "1勝"
  if (value === "2勝" || value.includes("2勝") || value.includes("1000万")) return "2勝"
  if (value === "3勝" || value.includes("3勝") || value.includes("1600万")) return "3勝"
  if (value === "OP" || value === "L" || value.includes("オープン") || value.includes("リステッド")) return "OP"
  if (value === "重賞" || /^(?:J\.?)?G(?:1|2|3|I|II|III)$/i.test(value)) return "重賞"
  return value
}

function classLabel(key: string) {
  return key === "OP" ? "OP（L含む）" : key
}

function classLines(rows: SlimStart[]) {
  return linesFrom(rows, RACE_CLASSES, (row) => normalizeRaceClass(row.raceClass), classLabel, true).filter(
    (line) => line.summary.starts > 0
  )
}

type RowFeatures = {
  ride: (typeof RIDE_STREAK_KEYS)[number]
  rotation: (typeof ROTATION_KEYS)[number]
  distChange: (typeof DIST_CHANGE_KEYS)[number]
}

function daysBetweenIso(earlier: string, later: string): number | null {
  const start = Date.parse(`${earlier.slice(0, 10)}T00:00:00Z`)
  const end = Date.parse(`${later.slice(0, 10)}T00:00:00Z`)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  return Math.round((end - start) / 86_400_000)
}

/** 乗り替わり・継続騎乗、ローテーション、距離変更の特徴量分類 */
function classifyRowFeatures(rows: SlimStart[], scope: "jockey" | "course"): Map<string, RowFeatures> {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  const horseHistory = new Map<string, { date: string; distance: number; jockey: string; count: number }>()
  const result = new Map<string, RowFeatures>()

  for (const row of sorted) {
    const prev = row.horse ? horseHistory.get(row.horse) : undefined
    const sameJockeyPrev = Boolean(prev && (scope === "jockey" || prev.jockey === row.jockey))
    const jc = (row.jockeyChange ?? "").trim()
    const rs = row.rideStreak.trim()

    // 1. 乗り替わり・継続騎乗別
    let ride: (typeof RIDE_STREAK_KEYS)[number]
    let nextCount = 1
    if (rs === "テン乗り") {
      ride = "first"
      nextCount = 1
    } else if (rs === "継続2戦目") {
      ride = "second"
      nextCount = 2
    } else if (rs === "3〜4戦目" || rs === "5戦目以上") {
      ride = "third_plus"
      nextCount = Math.max(3, (sameJockeyPrev && prev ? prev.count : 2) + 1)
    } else if (jc === "あり") {
      ride = "first"
      nextCount = 1
    } else if (jc === "なし") {
      if (sameJockeyPrev && prev) {
        nextCount = prev.count + 1
        ride = nextCount >= 3 ? "third_plus" : "second"
      } else {
        ride = "second"
        nextCount = 2
      }
    } else {
      ride = "first"
      nextCount = 1
    }

    // 2. ローテーション別（連闘、中1週、中2〜3週、中4〜8週、中9週以上）
    const isExactImmediatePrev = scope === "jockey" && jc === "なし" && Boolean(prev)
    let rotation: (typeof ROTATION_KEYS)[number]
    if (row.interval === "連闘") {
      rotation = "tight"
    } else if (row.interval === "中1週") {
      rotation = "w1"
    } else if (row.interval === "中2週" || row.interval === "中3週") {
      rotation = "w2_3"
    } else if (row.interval === "休み明け") {
      const days = isExactImmediatePrev && prev ? daysBetweenIso(prev.date, row.date) : null
      if (days !== null && days >= 35 && days <= 69) {
        rotation = "w4_8"
      } else {
        rotation = "layoff"
      }
    } else {
      rotation = "w2_3"
    }

    // 3. 距離変更別（+400m以上 / +200m以上 / 同距離 / -200m以下 / -400m以下）
    let distChange: (typeof DIST_CHANGE_KEYS)[number]
    const distDiff = isExactImmediatePrev && prev && prev.distance > 0 && row.distance > 0 ? row.distance - prev.distance : null
    if (row.distanceChange === "距離延長") {
      distChange = distDiff !== null && distDiff >= 400 ? "longer_400" : "longer_200"
    } else if (row.distanceChange === "距離短縮") {
      distChange = distDiff !== null && distDiff <= -400 ? "shorter_400" : "shorter_200"
    } else {
      distChange = "same"
    }

    result.set(row.id, { ride, rotation, distChange })
    if (row.horse) {
      horseHistory.set(row.horse, { date: row.date, distance: row.distance, jockey: row.jockey, count: nextCount })
    }
  }

  return result
}

function rideStreakLines(rows: SlimStart[], features: Map<string, RowFeatures>) {
  return linesFrom(rows, RIDE_STREAK_KEYS, (row) => features.get(row.id)?.ride ?? "first", rideStreakLabel)
}

function rotationLines(rows: SlimStart[], features: Map<string, RowFeatures>) {
  return linesFrom(rows, ROTATION_KEYS, (row) => features.get(row.id)?.rotation ?? "w2_3", rotationLabel)
}

function distanceChangeLines(rows: SlimStart[], features: Map<string, RowFeatures>) {
  return linesFrom(rows, DIST_CHANGE_KEYS, (row) => features.get(row.id)?.distChange ?? "same", distanceChangeLabel)
}

function surfaceChangeLines(rows: SlimStart[]) {
  return linesFrom(rows, SURFACE_CHANGE_KEYS, surfaceChangeKey, surfaceChangeLabel)
}

const JRA_VENUE_CODE_MAP: Record<string, (typeof VENUES)[number]> = {
  "01": "札幌",
  "1": "札幌",
  "02": "函館",
  "2": "函館",
  "03": "福島",
  "3": "福島",
  "04": "新潟",
  "4": "新潟",
  "05": "東京",
  "5": "東京",
  "06": "中山",
  "6": "中山",
  "07": "中京",
  "7": "中京",
  "08": "京都",
  "8": "京都",
  "09": "阪神",
  "9": "阪神",
  "10": "小倉",
}

function normalizeJraVenue(raw: string) {
  const trimmed = raw.trim()
  if ((VENUES as readonly string[]).includes(trimmed)) return trimmed
  return JRA_VENUE_CODE_MAP[trimmed] ?? ""
}

function hasMissingPayoutAnomaly(summary: Summary) {
  const top3 = summary.wins + summary.seconds + summary.thirds
  return (summary.wins > 0 && summary.winRoi === 0) || (top3 > 0 && summary.placeRoi === 0)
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
    .filter((item) => !hasMissingPayoutAnomaly(item.summary) && item.summary.winRoi < 60 && item.summary.placeRoi < 80)
    .sort((a, b) => a.summary.winRoi + a.summary.placeRoi - (b.summary.winRoi + b.summary.placeRoi) || b.summary.starts - a.summary.starts)
    .slice(0, 6)
  return { buys, fades }
}

function courseSlice(
  rows: SlimStart[],
  from: string,
  to: string,
  minStarts: number,
  features: Map<string, RowFeatures>
): CourseSlice {
  const first = rows[0]
  const gates = gateLines(rows)
  const styles = styleLines(rows).filter((line) => line.key !== "その他" || line.summary.starts > 0)
  const popularities = popularityLines(rows)
  const classes = classLines(rows)
  const prevFinishes = prevFinishLines(rows)
  const weightDiffs = weightDiffLines(rows)
  const rideStreaks = rideStreakLines(rows, features)
  const rotations = rotationLines(rows, features)
  const distanceChanges = distanceChangeLines(rows, features)
  const surfaceChanges = surfaceChangeLines(rows)
  const sires = nameLines(rows, "sire").slice(0, 15)
  const broodmareSires = nameLines(rows, "broodmareSire").slice(0, 15)
  const { buys, fades } = biasLists(
    [
      { axis: "乗り替わり", lines: rideStreaks },
      { axis: "ローテーション", lines: rotations },
      { axis: "距離変更", lines: distanceChanges },
      { axis: "コース替わり", lines: surfaceChanges },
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
    years: yearLines(rows, from, to).filter((line) => line.summary.starts > 0),
    gates,
    styles,
    popularities,
    classes,
    speedRanks: speedRankLines(rows),
    prevFinishes,
    weightDiffs,
    rideStreaks,
    rotations,
    distanceChanges,
    surfaceChanges,
    sires,
    broodmareSires,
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
  const features = classifyRowFeatures(rows, "jockey")
  const gates = gateLines(rows)
  const styles = styleLines(rows).filter((line) => line.key !== "その他" || line.summary.starts > 0)
  const popularities = popularityLines(rows)
  const classes = classLines(rows)
  const prevFinishes = prevFinishLines(rows)
  const weightDiffs = weightDiffLines(rows)
  const rideStreaks = rideStreakLines(rows, features)
  const rotations = rotationLines(rows, features)
  const distanceChanges = distanceChangeLines(rows, features)
  const surfaceChanges = surfaceChangeLines(rows)
  const sires = nameLines(rows, "sire").slice(0, 15)
  const broodmareSires = nameLines(rows, "broodmareSire").slice(0, 15)
  const venues = linesFrom(
    rows,
    VENUES,
    (row) => normalizeJraVenue(row.venue),
    (key) => key,
    false
  )
  const distances = distanceLines(rows)
  const { buys, fades } = biasLists(
    [
      { axis: "乗り替わり", lines: rideStreaks },
      { axis: "ローテーション", lines: rotations },
      { axis: "距離変更", lines: distanceChanges },
      { axis: "コース替わり", lines: surfaceChanges },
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
    const venue = normalizeJraVenue(row.venue)
    if (!venue || !row.surface || !row.distance) continue
    const key = courseKey(venue, row.surface, row.distance)
    const normalizedRow = venue === row.venue ? row : { ...row, venue }
    const list = grouped.get(key)
    if (list) list.push(normalizedRow)
    else grouped.set(key, [normalizedRow])
  }
  const courses = [...grouped.values()]
    .map((list) => courseSlice(list, from, to, 8, features))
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
    classes,
    speedRanks: speedRankLines(rows),
    speedRankReady,
    prevFinishes,
    weightDiffs,
    rideStreaks,
    rotations,
    distanceChanges,
    surfaceChanges,
    sires,
    broodmareSires,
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
  const features = classifyRowFeatures(rows, "course")
  const gates = gateLines(rows)
  const styles = styleLines(rows).filter((line) => line.key !== "その他" || line.summary.starts > 0)
  const popularities = popularityLines(rows)
  const prevFinishes = prevFinishLines(rows)
  const weightDiffs = weightDiffLines(rows)
  const rideStreaks = rideStreakLines(rows, features)
  const rotations = rotationLines(rows, features)
  const distanceChanges = distanceChangeLines(rows, features)
  const surfaceChanges = surfaceChangeLines(rows)
  const classes = classLines(rows).filter((line) => line.summary.starts > 0)
  const jockeyAll = nameLines(rows, "jockey")
  const sireAll = nameLines(rows, "sire")
  const broodmareSireAll = nameLines(rows, "broodmareSire")
  const { buys, fades } = biasLists(
    [
      { axis: "乗り替わり", lines: rideStreaks },
      { axis: "ローテーション", lines: rotations },
      { axis: "距離変更", lines: distanceChanges },
      { axis: "コース替わり", lines: surfaceChanges },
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
    broodmareSires: broodmareSireAll.slice(0, 15),
    speedRanks: speedRankLines(rows),
    speedRankReady,
    prevFinishes,
    weightDiffs,
    rideStreaks,
    rotations,
    distanceChanges,
    surfaceChanges,
    buys,
    fades,
  }
}

export function buildStakesReport(
  id: string,
  name: string,
  grade: string,
  editions: number,
  rows: SlimStart[],
  from: string,
  to: string,
  jockeyFilter = ""
): StakesReport {
  const features = classifyRowFeatures(rows, jockeyFilter ? "jockey" : "course")
  const gates = gateLines(rows)
  const styles = styleLines(rows).filter((line) => line.key !== "その他" || line.summary.starts > 0)
  const popularities = popularityLines(rows)
  const prevFinishes = prevFinishLines(rows)
  const weightDiffs = weightDiffLines(rows)
  const rideStreaks = rideStreakLines(rows, features)
  const rotations = rotationLines(rows, features)
  const distanceChanges = distanceChangeLines(rows, features)
  const surfaceChanges = surfaceChangeLines(rows)
  const jockeyAll = nameLines(rows, "jockey")
  const sireAll = nameLines(rows, "sire")
  const broodmareSireAll = nameLines(rows, "broodmareSire")
  const minStarts = jockeyFilter ? 3 : 5
  const axes = [
    { axis: "乗り替わり", lines: rideStreaks },
    { axis: "ローテーション", lines: rotations },
    { axis: "距離変更", lines: distanceChanges },
    { axis: "コース替わり", lines: surfaceChanges },
    { axis: "枠順", lines: gates },
    { axis: "脚質", lines: styles },
    { axis: "人気", lines: popularities },
    ...(!jockeyFilter ? [{ axis: "騎手", lines: jockeyAll }] : []),
    { axis: "種牡馬", lines: sireAll },
    { axis: "前走着順", lines: prevFinishes },
    { axis: "馬体重", lines: weightDiffs },
  ]
  const { buys, fades } = biasLists(axes, minStarts)
  return {
    id,
    name,
    grade,
    editions,
    from,
    to,
    truncated: false,
    jockeyFilter,
    minStarts,
    summary: sum(rows),
    years: from && to ? yearLines(rows, from, to).filter((line) => line.summary.starts > 0) : [],
    gates,
    styles,
    popularities,
    jockeys: jockeyAll.slice(0, 15),
    sires: sireAll.slice(0, 15),
    broodmareSires: broodmareSireAll.slice(0, 15),
    speedRanks: speedRankLines(rows),
    speedRankReady: false,
    prevFinishes,
    weightDiffs,
    rideStreaks,
    rotations,
    distanceChanges,
    surfaceChanges,
    buys,
    fades,
  }
}

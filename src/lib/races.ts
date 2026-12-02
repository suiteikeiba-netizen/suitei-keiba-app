import {
  AGE_LABELS,
  BROODMARE_LINE_OF,
  BROODMARE_SIRES,
  CENTERS,
  COURSE_CODES,
  DIRECTIONS,
  DISTANCE_CHANGES,
  FARMS,
  FIELD_SIZES,
  INTERVALS,
  JOCKEY_CHANGES,
  JOCKEYS,
  RIDE_STREAKS,
  SPEED_BANDS,
  LAP_TYPES,
  MEETING_DAYS,
  OWNER_TYPES,
  POPULARITIES,
  PREV_FINISHES,
  PCI_BANDS,
  PREV_MARGINS,
  RACE_CLASSES,
  RUNNING_STYLES,
  SEXES,
  SIRE_LINE_OF,
  SIRE_LINES,
  SIRES,
  SURFACES,
  TRACK_CONDITIONS,
  TRAINERS,
  TRAINER_CENTER,
  VENUES,
  WEIGHT_BANDS,
  WEIGHT_DELTAS,
  ageLabel,
  prevFinishLabel,
  speedBand,
  weightBand,
  weightDeltaBand,
  type CourseLoop,
  type Direction,
  type LapType,
  type RaceClass,
  type RaceEntry,
  type Surface,
  type TrackCondition,
  type Venue,
} from "@/lib/types"
import { courseParSeconds, pciBand, pciValue, prevMarginBand, speedIndexFromClock } from "@/lib/time"

const SAMPLE_SIZE = 150

const HEADS = [
  "シルキー",
  "ヴェルデ",
  "翠風",
  "ゴールド",
  "ナイト",
  "サクラ",
  "アオイ",
  "ミスト",
  "ルミナス",
  "ホクト",
  "ブラン",
  "エメラルド",
]
const TAILS = [
  "ヴェール",
  "ブレイズ",
  "ステップ",
  "プリンセス",
  "アロー",
  "ノーブル",
  "フラッシュ",
  "グローリー",
  "ソナタ",
  "クライム",
]

const LEFT_VENUES = new Set<Venue>(["東京", "中京", "新潟"])
const LOOP_VENUES = new Set<Venue>(["中山", "阪神", "京都"])
const TURF_DISTANCES = [1200, 1400, 1600, 1800, 2000, 2200, 2400, 2500, 3000, 3200, 3600]
const DIRT_DISTANCES = [1000, 1200, 1400, 1600, 1700, 1800, 1900, 2100]
const JUMP_DISTANCES = [3000, 3110, 3170, 3390]
const WIN_ODDS_LADDER = [
  1.5, 2.4, 3.6, 5.2, 7.5, 10, 14, 18, 25, 35, 48, 65, 85, 110, 150, 200, 260, 340,
]
const BODY_WEIGHTS = [432, 448, 468, 488, 512, 436, 454, 472, 496, 528]
const WEIGHT_DIFFS = [-14, -8, -2, 0, 2, 6, 12, -12, 4, 10]
const SEX_CYCLE = ["牡", "牡", "牝", "牡", "牝", "セン"] as const
const CONDITIONS = ["良", "良", "稍重", "良", "重", "不良"] as const

function mulberry32(seed: number) {
  let state = seed
  return function rand() {
    state |= 0
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function round1(value: number) {
  return Math.round(value * 10) / 10
}

function addDays(iso: string, days: number) {
  const date = new Date(`${iso}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function sectionals(lap: LapType, index: number, rand: () => number) {
  const jitter = () => (index % 5) * 0.08 + rand() * 0.35
  if (lap === "ハイペース" || lap === "前傾ラップ") {
    return { first3f: round1(32.2 + jitter()), last3f: round1(38.4 + jitter()) }
  }
  if (lap === "スローペース" || lap === "後傾ラップ") {
    return { first3f: round1(35.4 + jitter()), last3f: round1(33.1 + jitter()) }
  }
  return { first3f: round1(34.1 + jitter()), last3f: round1(34.3 + jitter()) }
}

function ageFor(raceClass: RaceClass, index: number) {
  if (raceClass === "新馬") return index % 5 === 0 ? 3 : 2
  if (raceClass === "未勝利") return [2, 3, 3, 4][index % 4]
  return [3, 4, 4, 5, 5, 6, 7, 8][index % 8]
}

function courseFor(venue: Venue, surface: Surface, index: number) {
  const courseCode = COURSE_CODES[index % COURSE_CODES.length]
  if (surface === "障害") {
    const direction: Direction = LEFT_VENUES.has(venue) ? "左" : "右"
    const loop: CourseLoop | null = LOOP_VENUES.has(venue) ? "外" : null
    return {
      direction,
      loop,
      distance: JUMP_DISTANCES[index % JUMP_DISTANCES.length],
      courseCode,
    }
  }
  if (venue === "新潟" && surface === "芝" && Math.floor(index / 10) % 2 === 0) {
    return { direction: "直線" as const, loop: null, distance: 1000, courseCode }
  }
  const direction: Direction = LEFT_VENUES.has(venue) ? "左" : "右"
  const loop: CourseLoop | null =
    LOOP_VENUES.has(venue) && surface === "芝"
      ? Math.floor(index / 10) % 2 === 0
        ? "内"
        : "外"
      : null
  const pool = surface === "芝" ? TURF_DISTANCES : DIRT_DISTANCES
  return { direction, loop, distance: pool[index % pool.length], courseCode }
}

function surfaceFor(index: number): Surface {
  if (index % 11 === 0) return "障害"
  if (index % 3 === 0) return "ダート"
  return "芝"
}

function buildRaces(): RaceEntry[] {
  const rand = mulberry32(20251125)
  const races: RaceEntry[] = []

  for (let index = 0; index < SAMPLE_SIZE; index += 1) {
    const venue = VENUES[index % VENUES.length]
    const surface = surfaceFor(index)
    const course = courseFor(venue, surface, index)
    const raceClass = RACE_CLASSES[index % RACE_CLASSES.length]
    let fieldSize: number = FIELD_SIZES[index % FIELD_SIZES.length]
    const popularity = (index % 18) + 1
    if (popularity > fieldSize) fieldSize = 18

    const upsetRoll = rand()
    const placeRoll = rand()
    let finish: number
    if (upsetRoll < 0.14) {
      finish = 1 + Math.floor(placeRoll * Math.min(3, fieldSize))
    } else {
      const bias = (popularity - 1) / Math.max(1, fieldSize - 1)
      const mixed = placeRoll * 0.7 + bias * 0.3
      finish = Math.min(fieldSize, Math.max(1, Math.ceil(mixed * fieldSize)))
    }

    const lapType = LAP_TYPES[index % LAP_TYPES.length]
    const sections = sectionals(lapType, index, rand)
    const winOdds = round1(
      WIN_ODDS_LADDER[popularity - 1] * (0.82 + rand() * 0.36)
    )
    const placeFactor = 0.22 + rand() * 0.18
    const placeOdds = finish <= 3 ? round1(Math.max(1.1, winOdds * placeFactor)) : 0
    const sire = SIRES[index % SIRES.length]
    const broodmareSire = BROODMARE_SIRES[(index * 3) % BROODMARE_SIRES.length]
    const trainer = TRAINERS[index % TRAINERS.length]
    const cushion =
      surface === "障害"
        ? null
        : surface === "芝"
          ? round1(7.6 + (index % 10) * 0.28)
          : round1(6.4 + (index % 8) * 0.35)

    races.push({
      id: `R${String(index + 1).padStart(3, "0")}`,
      date: addDays("2022-02-01", index * 8),
      raceName: `${venue}${surface === "ダート" ? "ダ" : surface === "障害" ? "障" : "芝"}${course.distance} ${raceClass}`,
      horse: `${HEADS[index % HEADS.length]}${TAILS[(index * 7) % TAILS.length]}`,
      venue,
      surface,
      distance: course.distance,
      direction: course.direction,
      loop: course.loop,
      courseCode: course.courseCode,
      meetingDay: (index % 12) + 1,
      raceClass,
      fieldSize,
      sire,
      sireLine: SIRE_LINE_OF[sire],
      broodmareSire,
      broodmareSireLine: BROODMARE_LINE_OF[broodmareSire],
      farm: FARMS[index % FARMS.length],
      sex: SEX_CYCLE[index % SEX_CYCLE.length],
      age: ageFor(raceClass, index),
      bodyWeight: BODY_WEIGHTS[index % BODY_WEIGHTS.length],
      weightDiff: WEIGHT_DIFFS[index % WEIGHT_DIFFS.length],
      prevFinish:
        raceClass === "新馬" || index % 17 === 0 ? null : (index % 11) + 1,
      distanceChange: DISTANCE_CHANGES[index % DISTANCE_CHANGES.length],
      interval: INTERVALS[index % INTERVALS.length],
      speedIndex: null,
      jockey: JOCKEYS[index % JOCKEYS.length],
      jockeyChange: index % 4 === 0 ? "あり" : "なし",
      rideStreak: RIDE_STREAKS[index % RIDE_STREAKS.length],
      trainer,
      center: TRAINER_CENTER[trainer],
      owner: OWNER_TYPES[index % OWNER_TYPES.length],
      gate: (index % 8) + 1,
      runningStyle: RUNNING_STYLES[index % RUNNING_STYLES.length],
      popularity,
      trackCondition: CONDITIONS[index % CONDITIONS.length],
      cushion,
      first3f: sections.first3f,
      last3f: sections.last3f,
      lapType,
      pci: null,
      pci3: null,
      rpci: null,
      finish,
      winOdds,
      placeOdds,
      winPayout: finish === 1 ? Math.round(winOdds * 100) : 0,
      placePayout: Math.round(placeOdds * 100),
      finishTimeSec: null,
      bestCourseTimeSec: null,
      bestCourseGoing: null,
      prevMarginSec: null,
      prevMarginLabel: null,
    })
  }

  applyForm(races)
  return races
}

const LOSS_MARGINS: { sec: number; label: string }[] = [
  { sec: 0, label: "ハナ" },
  { sec: 0.1, label: "クビ" },
  { sec: 0, label: "アタマ" },
  { sec: 0.1, label: "1/2" },
  { sec: 0.1, label: "0.1秒差" },
  { sec: 0.4, label: "0.4秒差" },
  { sec: 0.8, label: "0.8秒差" },
]

function parSeconds(distance: number, surface: Surface, going: TrackCondition) {
  return courseParSeconds(distance, surface, going)
}

function applyForm(rows: RaceEntry[]) {
  let wins = 0
  let losses = 0
  rows.forEach((row, index) => {
    const par = parSeconds(row.distance, row.surface, row.trackCondition)
    row.finishTimeSec = round1(par + (row.finish - 1) * 0.18 + (index % 5) * 0.1)
    row.speedIndex = speedIndexFromClock(row.distance, row.surface, row.trackCondition, row.finishTimeSec)
    if (row.prevFinish === null) return
    if (row.prevFinish === 1) {
      const dominant = wins % 2 === 0
      wins += 1
      row.prevMarginSec = dominant ? 0.5 : 0.2
      row.prevMarginLabel = dominant ? "+0.5秒(2馬身)" : "+0.2秒(1馬身)"
      return
    }
    const picked = LOSS_MARGINS[losses % LOSS_MARGINS.length]
    losses += 1
    row.prevMarginSec = picked.sec
    row.prevMarginLabel = picked.label
  })

  const history = new Map<string, { sec: number; going: TrackCondition }>()
  rows.forEach((row, index) => {
    const key = `${row.horse}|${row.venue}|${row.surface}|${row.distance}`
    const known = history.get(key)
    if (known) {
      row.bestCourseTimeSec = known.sec
      row.bestCourseGoing = known.going
    } else if (row.finishTimeSec !== null) {
      const shift = ((index % 5) - 1) * 0.4
      row.bestCourseTimeSec = round1(Math.max(55, row.finishTimeSec + shift))
      row.bestCourseGoing = CONDITIONS[(index + 3) % CONDITIONS.length]
    }
    if (row.finishTimeSec === null) return
    const current = { sec: row.finishTimeSec, going: row.trackCondition }
    if (!known || current.sec < known.sec) history.set(key, current)
  })
  assignPci(rows)
}

function assignPci(rows: RaceEntry[]) {
  for (const row of rows) {
    const time = row.finishTimeSec
    if (time === null) continue
    row.pci = pciValue(time, row.last3f, row.distance)
    const winnerTime = round1(Math.max(row.last3f + 8, time - Math.max(0, row.finish - 1) * 0.2))
    const top = [0, 0.2, 0.4]
      .map((gap) => pciValue(round1(winnerTime + gap), round1(row.last3f + gap * 0.25), row.distance))
      .filter((value): value is number => value !== null)
    row.pci3 = top.length ? round1(top.reduce((sum, value) => sum + value, 0) / top.length) : row.pci
    row.rpci = pciValue(winnerTime, row.last3f, row.distance)
  }
}

function assertCoverage(rows: RaceEntry[]) {
  const missing: string[] = []
  const has = <T>(name: string, values: readonly T[], pick: (row: RaceEntry) => T) => {
    for (const value of values) {
      if (!rows.some((row) => pick(row) === value)) missing.push(`${name}:${String(value)}`)
    }
  }

  if (rows.length !== SAMPLE_SIZE) missing.push(`count:${rows.length}`)
  has("venue", VENUES, (row) => row.venue)
  has("surface", SURFACES, (row) => row.surface)
  has("direction", DIRECTIONS, (row) => row.direction)
  has("code", COURSE_CODES, (row) => row.courseCode)
  has("condition", TRACK_CONDITIONS, (row) => row.trackCondition)
  has("day", MEETING_DAYS, (row) => row.meetingDay)
  has("class", RACE_CLASSES, (row) => row.raceClass)
  has("field", FIELD_SIZES, (row) => row.fieldSize)
  has("lap", LAP_TYPES, (row) => row.lapType)
  has("style", RUNNING_STYLES, (row) => row.runningStyle)
  has("sire", SIRES, (row) => row.sire)
  has("bms", BROODMARE_SIRES, (row) => row.broodmareSire)
  has("line", SIRE_LINES, (row) => row.sireLine)
  has("bmsLine", SIRE_LINES, (row) => row.broodmareSireLine)
  has("farm", FARMS, (row) => row.farm)
  has("sex", SEXES, (row) => row.sex)
  has("age", AGE_LABELS, (row) => ageLabel(row.age))
  has("weight", WEIGHT_BANDS, (row) => weightBand(row.bodyWeight))
  has("delta", WEIGHT_DELTAS, (row) => weightDeltaBand(row.weightDiff))
  has("prev", PREV_FINISHES, (row) => prevFinishLabel(row.prevFinish))
  has("margin", PREV_MARGINS, (row) => prevMarginBand(row.prevFinish, row.prevMarginSec) ?? "なし")
  if (!rows.some((row) => row.prevMarginLabel === "ハナ")) missing.push("marginLabel:ハナ")
  if (!rows.some((row) => row.prevMarginLabel === "0.1秒差")) missing.push("marginLabel:0.1")
  if (!rows.some((row) => row.finishTimeSec !== null)) missing.push("time:finish")
  if (!rows.some((row) => row.bestCourseTimeSec !== null && row.bestCourseGoing !== null)) missing.push("time:best")
  has("pci", PCI_BANDS, (row) => pciBand(row.pci) ?? "なし")
  has("rpci", PCI_BANDS, (row) => pciBand(row.rpci) ?? "なし")
  if (!rows.some((row) => row.pci3 !== null)) missing.push("pci3")
  has("route", DISTANCE_CHANGES, (row) => row.distanceChange)
  has("interval", INTERVALS, (row) => row.interval)
  has("speed", SPEED_BANDS, (row) => speedBand(row.speedIndex) ?? "なし")
  has("jockey", JOCKEYS, (row) => row.jockey)
  has("change", JOCKEY_CHANGES, (row) => row.jockeyChange)
  has("streak", RIDE_STREAKS, (row) => row.rideStreak)
  if (rows.some((row) => row.rideStreak === "テン乗り" && row.jockeyChange !== "あり")) {
    missing.push("streak:テン乗り")
  }
  if (rows.some((row) => row.rideStreak !== "テン乗り" && row.jockeyChange !== "なし")) {
    missing.push("streak:継続")
  }
  has("trainer", TRAINERS, (row) => row.trainer)
  has("center", CENTERS, (row) => row.center)
  has("owner", OWNER_TYPES, (row) => row.owner)
  has("pop", POPULARITIES, (row) => row.popularity)
  if (!rows.some((row) => row.loop === "内")) missing.push("loop:内")
  if (!rows.some((row) => row.loop === "外")) missing.push("loop:外")
  if (!rows.some((row) => row.cushion === null)) missing.push("cushion:null")
  if (!rows.some((row) => row.cushion !== null)) missing.push("cushion:value")

  if (missing.length > 0) {
    throw new Error(`サンプルデータの不足: ${missing.join(", ")}`)
  }
}

export const races: RaceEntry[] = buildRaces()

assertCoverage(races)

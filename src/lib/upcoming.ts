import {
  RIDE_STREAKS,
  type Direction,
  type DistanceChange,
  type Interval,
  type RideStreak,
  type RunningStyle,
  type Sex,
  type Surface,
  type TrackCondition,
  type Venue,
} from "@/lib/types"

export type UpcomingHorse = {
  gate: number
  number: number
  name: string
  sex: Sex
  age: number
  impost: number
  jockey: string
  trainer: string
  sire: string
  prevFinish: number | null
  bestCourseTimeSec: number | null
  bestCourseGoing: TrackCondition | null
  prevMarginSec: number | null
  prevMarginLabel: string | null
  prevPci: number | null
  runningStyle: RunningStyle
  interval: Interval
  rideStreak: RideStreak
  /** 前走のスピード指数 */
  prevSpeedIndex: number | null
  distanceChange: DistanceChange
  popularity: number
  winOdds: number
}

export type UpcomingRace = {
  id: string
  label: string
  venue: Venue
  raceNo: number
  surface: Surface
  distance: number
  direction: Direction
  trackCondition: TrackCondition
  horses: UpcomingHorse[]
}

const JOCKEYS = ["川田将雅", "C.ルメール", "戸崎圭太", "横山武史", "松山弘平", "岩田望来", "丹内祐次", "藤岡佑介", "幸英明", "西村淳也"]
const TRAINERS = ["友道康夫", "堀宣行", "矢作芳人", "木村哲也", "斉藤崇史", "国枝栄", "池江泰寿", "鹿戸雄一"]
const SIRES = ["ディープインパクト", "キングカメハメハ", "ロードカナロア", "キズナ", "エピファネイア", "ドゥラメンテ", "ハーツクライ", "モーリス", "ハービンジャー", "スクリーンヒーロー"]
const STYLES: RunningStyle[] = ["逃げ", "先行", "差し", "追込"]
const INTERVALS: Interval[] = ["連闘", "中1週", "中2週", "中3週", "休み明け"]
const ROUTES: DistanceChange[] = ["距離延長", "同距離", "距離短縮"]
const SEXES: Sex[] = ["牡", "牝", "セン"]
const GOINGS: TrackCondition[] = ["良", "稍重", "重", "不良"]
const NAMES = ["翠風", "翠光", "翠雷", "翠雨", "翠雲", "翠月", "翠星", "翠霞", "翠嶺", "翠川", "翠原", "翠森", "翠海", "翠岳", "翠野", "翠峰", "翠浜", "翠丘"]
const LOSS_MARGINS: { sec: number; label: string }[] = [
  { sec: 0, label: "ハナ" },
  { sec: 0.1, label: "クビ" },
  { sec: 0, label: "アタマ" },
  { sec: 0.1, label: "1/2" },
  { sec: 0.1, label: "0.1秒差" },
  { sec: 0.4, label: "0.4秒差" },
  { sec: 0.8, label: "0.8秒差" },
]

function round1(value: number) {
  return Math.round(value * 10) / 10
}

function field(prefix: string, shift: number, distance: number, surface: Surface): UpcomingHorse[] {
  const speed = surface === "ダート" ? 15.6 : surface === "障害" ? 13.8 : 16.5
  const par = distance / speed
  return NAMES.map((name, index) => {
    const number = index + 1
    const gate = number <= 16 ? Math.ceil(number / 2) : 8
    const prevFinish = index % 9 === 0 ? null : ((index + shift) % 12) + 1
    const rankKey = (index * 5 + shift) % NAMES.length
    let prevMarginSec: number | null = null
    let prevMarginLabel: string | null = null
    if (prevFinish === 1) {
      const dominant = index % 2 === 0
      prevMarginSec = dominant ? 0.5 : 0.2
      prevMarginLabel = dominant ? "+0.5秒(2馬身)" : "+0.2秒(1馬身)"
    } else if (prevFinish !== null) {
      const picked = LOSS_MARGINS[index % LOSS_MARGINS.length]
      prevMarginSec = picked.sec
      prevMarginLabel = picked.label
    }
    const prevPci = prevFinish === null ? null : round1(42 + ((index * 4 + shift) % 18) * 0.9)
    return {
      gate,
      number,
      name: `${prefix}${name}`,
      sex: SEXES[(index + shift) % SEXES.length],
      age: 3 + ((index + shift) % 5),
      impost: 52 + ((index + shift) % 7),
      jockey: JOCKEYS[(index + shift) % JOCKEYS.length],
      trainer: TRAINERS[(index + shift * 2) % TRAINERS.length],
      sire: SIRES[(index + shift) % SIRES.length],
      prevFinish,
      bestCourseTimeSec: round1(par + rankKey * 0.3 + index * 0.01),
      bestCourseGoing: GOINGS[(index + shift) % GOINGS.length],
      prevMarginSec,
      prevMarginLabel,
      prevPci,
      runningStyle: STYLES[(index + shift) % STYLES.length],
      interval: INTERVALS[(index + shift) % INTERVALS.length],
      rideStreak: RIDE_STREAKS[(index + shift) % RIDE_STREAKS.length],
      prevSpeedIndex: 38 + ((index * 3 + shift) % 42),
      distanceChange: ROUTES[(index + shift) % ROUTES.length],
      popularity: number,
      winOdds: [2.1, 3.4, 4.8, 6.5, 8.2, 9.6, 12.4, 15.8, 19, 24, 31, 42, 55, 68, 84, 110, 140, 180][index],
    }
  })
}

export const SAMPLE_RACES: UpcomingRace[] = [
  {
    id: "sample-tokyo-11",
    label: "東京11R 芝2400m 良",
    venue: "東京",
    raceNo: 11,
    surface: "芝",
    distance: 2400,
    direction: "左",
    trackCondition: "良",
    horses: field("東", 0, 2400, "芝"),
  },
  {
    id: "sample-kyoto-11",
    label: "京都11R 芝1600m 稍重",
    venue: "京都",
    raceNo: 11,
    surface: "芝",
    distance: 1600,
    direction: "右",
    trackCondition: "稍重",
    horses: field("京", 3, 1600, "芝"),
  },
  {
    id: "sample-nakayama-11",
    label: "中山11R ダ1800m 重",
    venue: "中山",
    raceNo: 11,
    surface: "ダート",
    distance: 1800,
    direction: "右",
    trackCondition: "重",
    horses: field("中", 6, 1800, "ダート"),
  },
]

type UpcomingRow = Record<string, unknown>

function text(row: UpcomingRow, key: string) {
  const value = row[key]
  return value === null || value === undefined ? "" : String(value)
}

function num(row: UpcomingRow, key: string) {
  const value = row[key]
  return typeof value === "number" ? value : Number(value)
}

function rideStreakOf(value: string): RideStreak {
  return (RIDE_STREAKS as readonly string[]).includes(value) ? (value as RideStreak) : "テン乗り"
}

function optionalNum(row: UpcomingRow, key: string) {
  const value = row[key]
  if (value === null || value === undefined || value === "") return null
  return typeof value === "number" ? value : Number(value)
}

export function racesFromRows(rows: UpcomingRow[]): UpcomingRace[] {
  const groups = new Map<string, UpcomingRace>()
  for (const row of rows) {
    const id = text(row, "race_id")
    if (!id) continue
    const race = groups.get(id) ?? {
      id,
      label: text(row, "race_label"),
      venue: text(row, "venue") as Venue,
      raceNo: num(row, "race_no"),
      surface: text(row, "surface") as Surface,
      distance: num(row, "distance"),
      direction: text(row, "direction") as Direction,
      trackCondition: text(row, "track_condition") as TrackCondition,
      horses: [],
    }
    race.horses.push({
      gate: num(row, "gate"),
      number: num(row, "horse_number"),
      name: text(row, "horse"),
      sex: text(row, "sex") as Sex,
      age: num(row, "age"),
      impost: num(row, "impost"),
      jockey: text(row, "jockey"),
      trainer: text(row, "trainer"),
      sire: text(row, "sire"),
      prevFinish: optionalNum(row, "prev_finish"),
      bestCourseTimeSec: optionalNum(row, "best_course_time_sec"),
      bestCourseGoing: (text(row, "best_course_going") || null) as TrackCondition | null,
      prevMarginSec: optionalNum(row, "prev_margin_sec"),
      prevMarginLabel: text(row, "prev_margin_label") || null,
      prevPci: optionalNum(row, "prev_pci"),
      runningStyle: text(row, "running_style") as RunningStyle,
      interval: text(row, "interval") as Interval,
      rideStreak: rideStreakOf(text(row, "ride_streak")),
      prevSpeedIndex: optionalNum(row, "prev_speed_index"),
      distanceChange: text(row, "distance_change") as DistanceChange,
      popularity: num(row, "popularity"),
      winOdds: num(row, "win_odds"),
    })
    groups.set(id, race)
  }
  return [...groups.values()].map((race) => ({
    ...race,
    horses: [...race.horses].sort((a, b) => a.number - b.number),
  }))
}

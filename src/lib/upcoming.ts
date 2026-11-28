import {
  canonicalGoing,
  canonicalSex,
  RIDE_STREAKS,
  VENUES,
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
  /** `HH:MM レース名`。開催日は id（`YYYY-MM-DD|競馬場|レース番号`）側に置く。 */
  label: string
  /** `YYYY-MM-DD`。列を増やさず race_id から読む。無いときは空文字。 */
  meetingDate: string
  /** `HH:MM`。列を増やさず race_label の先頭から読む。 */
  postTime: string
  raceName: string
  venue: Venue
  raceNo: number
  surface: Surface
  distance: number
  direction: Direction
  trackCondition: TrackCondition
  horses: UpcomingHorse[]
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"]

/** race_id `YYYY-MM-DD|競馬場|レース番号` と race_label `HH:MM レース名` を画面用に分ける。 */
export function raceMeta(id: string, label: string) {
  const meetingDate = /^(\d{4}-\d{2}-\d{2})\|/.exec(id)?.[1] ?? ""
  const timed = /^(\d{1,2}:\d{2})\s+(.+)$/.exec(label.trim())
  if (!timed) return { meetingDate, postTime: "", raceName: label }
  const [hour, minute] = timed[1].split(":")
  return {
    meetingDate,
    postTime: `${hour.padStart(2, "0")}:${minute}`,
    raceName: timed[2],
  }
}

export function meetingDateLabel(date: string) {
  if (!date) return "開催日未定"
  const [, month, day] = date.split("-")
  const [year, monthNum, dayNum] = date.split("-").map(Number)
  const weekday = WEEKDAYS[new Date(Date.UTC(year, monthNum - 1, dayNum)).getUTCDay()]
  return `${Number(month)}/${Number(day)}(${weekday})`
}

export function meetingLabel(date: string, venue: string) {
  if (!date) return venue
  return `${meetingDateLabel(date)} ${venue}`
}

export function courseSummary(race: Pick<UpcomingRace, "surface" | "distance" | "horses">) {
  return `${race.surface}${race.distance}m ${race.horses.length}頭`
}

export type MeetingGroup = {
  key: string
  label: string
  races: UpcomingRace[]
}

export type MeetingDay = {
  date: string
  label: string
  venues: MeetingGroup[]
}

/** 開催日ごとに競馬場をまとめ、日付の早い順に最大 `limit` 日分を返す。土日月の3日間や変則の4日間まで残す。 */
export function meetingDays(races: UpcomingRace[], limit = 4): MeetingDay[] {
  const groups = new Map<string, MeetingDay>()
  for (const item of groupMeetings(races)) {
    const date = item.key.split("|")[0] ?? ""
    const day = groups.get(date) ?? { date, label: meetingDateLabel(date), venues: [] }
    day.venues.push(item)
    groups.set(date, day)
  }
  return [...groups.values()].slice(0, limit)
}

export function groupMeetings(races: UpcomingRace[]): MeetingGroup[] {
  const map = new Map<string, MeetingGroup>()
  const venueOrder = (venue: string) => {
    const index = (VENUES as readonly string[]).indexOf(venue)
    return index === -1 ? VENUES.length : index
  }
  const ordered = [...races].sort((a, b) => {
    const date = a.meetingDate.localeCompare(b.meetingDate)
    if (date) return date
    const venue = venueOrder(a.venue) - venueOrder(b.venue)
    if (venue) return venue
    return a.raceNo - b.raceNo
  })
  for (const race of ordered) {
    const key = `${race.meetingDate}|${race.venue}`
    const group = map.get(key) ?? {
      key,
      label: meetingLabel(race.meetingDate, race.venue),
      races: [],
    }
    group.races.push(race)
    map.set(key, group)
  }
  return [...map.values()]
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

function field(prefix: string, shift: number, distance: number, surface: Surface, count: number): UpcomingHorse[] {
  const speed = surface === "ダート" ? 15.6 : surface === "障害" ? 13.8 : 16.5
  const par = distance / speed
  return NAMES.slice(0, count).map((name, index) => {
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

type CardSpec = {
  postTime: string
  raceName: string
  surface: Surface
  distance: number
  fieldSize: number
}

const TOKYO_SATURDAY: CardSpec[] = [
  { postTime: "10:05", raceName: "2歳未勝利", surface: "ダート", distance: 1600, fieldSize: 16 },
  { postTime: "10:35", raceName: "2歳未勝利", surface: "芝", distance: 1800, fieldSize: 16 },
  { postTime: "11:05", raceName: "3歳未勝利", surface: "ダート", distance: 1400, fieldSize: 16 },
  { postTime: "11:35", raceName: "3歳未勝利", surface: "芝", distance: 1600, fieldSize: 18 },
  { postTime: "12:25", raceName: "2歳新馬", surface: "芝", distance: 2000, fieldSize: 16 },
  { postTime: "12:55", raceName: "3歳以上1勝クラス", surface: "ダート", distance: 2100, fieldSize: 15 },
  { postTime: "13:25", raceName: "3歳以上1勝クラス", surface: "芝", distance: 1400, fieldSize: 18 },
  { postTime: "13:55", raceName: "3歳以上2勝クラス", surface: "ダート", distance: 1600, fieldSize: 16 },
  { postTime: "14:30", raceName: "3歳以上2勝クラス", surface: "芝", distance: 1800, fieldSize: 14 },
  { postTime: "15:10", raceName: "3歳以上3勝クラス", surface: "芝", distance: 2000, fieldSize: 12 },
  { postTime: "15:45", raceName: "東京スポーツ杯", surface: "芝", distance: 2400, fieldSize: 16 },
  { postTime: "16:25", raceName: "3歳以上1勝クラス", surface: "ダート", distance: 1400, fieldSize: 16 },
]

const KYOTO_SATURDAY: CardSpec[] = [
  { postTime: "09:55", raceName: "2歳未勝利", surface: "ダート", distance: 1800, fieldSize: 16 },
  { postTime: "10:25", raceName: "2歳未勝利", surface: "芝", distance: 1600, fieldSize: 16 },
  { postTime: "10:55", raceName: "3歳未勝利", surface: "ダート", distance: 1200, fieldSize: 16 },
  { postTime: "11:25", raceName: "3歳未勝利", surface: "芝", distance: 2000, fieldSize: 14 },
  { postTime: "12:15", raceName: "2歳新馬", surface: "芝", distance: 1400, fieldSize: 18 },
  { postTime: "12:45", raceName: "3歳以上1勝クラス", surface: "ダート", distance: 1800, fieldSize: 16 },
  { postTime: "13:15", raceName: "3歳以上1勝クラス", surface: "芝", distance: 1600, fieldSize: 16 },
  { postTime: "13:45", raceName: "3歳以上2勝クラス", surface: "ダート", distance: 1400, fieldSize: 15 },
  { postTime: "14:20", raceName: "3歳以上2勝クラス", surface: "芝", distance: 2200, fieldSize: 13 },
  { postTime: "15:00", raceName: "3歳以上3勝クラス", surface: "芝", distance: 1800, fieldSize: 12 },
  { postTime: "15:40", raceName: "京都2歳ステークス", surface: "芝", distance: 1600, fieldSize: 16 },
  { postTime: "16:20", raceName: "3歳以上1勝クラス", surface: "ダート", distance: 1900, fieldSize: 16 },
]

const KOKURA_SATURDAY: CardSpec[] = [
  { postTime: "09:50", raceName: "2歳未勝利", surface: "ダート", distance: 1700, fieldSize: 16 },
  { postTime: "10:20", raceName: "2歳未勝利", surface: "芝", distance: 1200, fieldSize: 16 },
  { postTime: "10:50", raceName: "3歳未勝利", surface: "ダート", distance: 1000, fieldSize: 16 },
  { postTime: "11:20", raceName: "3歳未勝利", surface: "芝", distance: 1800, fieldSize: 14 },
  { postTime: "12:10", raceName: "2歳新馬", surface: "芝", distance: 1400, fieldSize: 16 },
  { postTime: "12:40", raceName: "3歳以上1勝クラス", surface: "ダート", distance: 1700, fieldSize: 16 },
  { postTime: "13:10", raceName: "3歳以上1勝クラス", surface: "芝", distance: 1200, fieldSize: 18 },
  { postTime: "13:45", raceName: "3歳以上2勝クラス", surface: "ダート", distance: 1400, fieldSize: 15 },
  { postTime: "14:15", raceName: "3歳以上2勝クラス", surface: "芝", distance: 1800, fieldSize: 14 },
  { postTime: "14:50", raceName: "3歳以上3勝クラス", surface: "芝", distance: 2000, fieldSize: 12 },
  { postTime: "15:30", raceName: "小倉記念", surface: "芝", distance: 2000, fieldSize: 16 },
  { postTime: "16:10", raceName: "3歳以上1勝クラス", surface: "ダート", distance: 1700, fieldSize: 16 },
]

const KYOTO_SUNDAY: CardSpec[] = [
  { postTime: "09:50", raceName: "2歳未勝利", surface: "芝", distance: 1400, fieldSize: 16 },
  { postTime: "10:20", raceName: "2歳未勝利", surface: "ダート", distance: 1400, fieldSize: 16 },
  { postTime: "10:55", raceName: "3歳未勝利", surface: "芝", distance: 1600, fieldSize: 18 },
  { postTime: "11:25", raceName: "3歳未勝利", surface: "ダート", distance: 1800, fieldSize: 15 },
  { postTime: "12:15", raceName: "2歳新馬", surface: "ダート", distance: 1400, fieldSize: 16 },
  { postTime: "12:45", raceName: "3歳以上1勝クラス", surface: "芝", distance: 2000, fieldSize: 14 },
  { postTime: "13:20", raceName: "3歳以上1勝クラス", surface: "ダート", distance: 1200, fieldSize: 16 },
  { postTime: "13:50", raceName: "3歳以上2勝クラス", surface: "芝", distance: 1600, fieldSize: 16 },
  { postTime: "14:25", raceName: "障害4歳以上未勝利", surface: "障害", distance: 3170, fieldSize: 12 },
  { postTime: "15:00", raceName: "3歳以上3勝クラス", surface: "芝", distance: 2200, fieldSize: 13 },
  { postTime: "15:40", raceName: "京阪杯", surface: "芝", distance: 1200, fieldSize: 18 },
  { postTime: "16:25", raceName: "3歳以上2勝クラス", surface: "ダート", distance: 1900, fieldSize: 16 },
]

const KOKURA_SUNDAY: CardSpec[] = [
  { postTime: "09:50", raceName: "2歳未勝利", surface: "芝", distance: 1800, fieldSize: 14 },
  { postTime: "10:20", raceName: "2歳未勝利", surface: "ダート", distance: 1700, fieldSize: 16 },
  { postTime: "10:50", raceName: "3歳未勝利", surface: "芝", distance: 1200, fieldSize: 18 },
  { postTime: "11:25", raceName: "3歳未勝利", surface: "ダート", distance: 1700, fieldSize: 16 },
  { postTime: "12:15", raceName: "2歳新馬", surface: "ダート", distance: 1000, fieldSize: 16 },
  { postTime: "12:45", raceName: "3歳以上1勝クラス", surface: "芝", distance: 2000, fieldSize: 13 },
  { postTime: "13:15", raceName: "3歳以上1勝クラス", surface: "ダート", distance: 1700, fieldSize: 16 },
  { postTime: "13:50", raceName: "3歳以上2勝クラス", surface: "芝", distance: 1200, fieldSize: 16 },
  { postTime: "14:20", raceName: "3歳以上2勝クラス", surface: "ダート", distance: 1700, fieldSize: 15 },
  { postTime: "14:55", raceName: "3歳以上3勝クラス", surface: "ダート", distance: 1700, fieldSize: 14 },
  { postTime: "15:35", raceName: "小倉大賞典", surface: "芝", distance: 1800, fieldSize: 16 },
  { postTime: "16:15", raceName: "3歳以上1勝クラス", surface: "芝", distance: 2000, fieldSize: 12 },
]

const TOKYO_SUNDAY: CardSpec[] = [
  { postTime: "10:10", raceName: "2歳未勝利", surface: "芝", distance: 1400, fieldSize: 16 },
  { postTime: "10:40", raceName: "2歳未勝利", surface: "ダート", distance: 1600, fieldSize: 16 },
  { postTime: "11:10", raceName: "3歳未勝利", surface: "芝", distance: 1800, fieldSize: 18 },
  { postTime: "11:40", raceName: "3歳未勝利", surface: "ダート", distance: 2100, fieldSize: 15 },
  { postTime: "12:30", raceName: "2歳新馬", surface: "ダート", distance: 1400, fieldSize: 16 },
  { postTime: "13:00", raceName: "3歳以上1勝クラス", surface: "芝", distance: 2000, fieldSize: 14 },
  { postTime: "13:30", raceName: "3歳以上1勝クラス", surface: "ダート", distance: 1600, fieldSize: 16 },
  { postTime: "14:05", raceName: "障害4歳以上未勝利", surface: "障害", distance: 3000, fieldSize: 12 },
  { postTime: "14:40", raceName: "3歳以上2勝クラス", surface: "芝", distance: 1600, fieldSize: 16 },
  { postTime: "15:15", raceName: "3歳以上3勝クラス", surface: "ダート", distance: 1400, fieldSize: 14 },
  { postTime: "15:50", raceName: "東京新聞杯", surface: "芝", distance: 1600, fieldSize: 16 },
  { postTime: "16:30", raceName: "3歳以上2勝クラス", surface: "芝", distance: 2400, fieldSize: 13 },
]

function buildMeeting(
  date: string,
  venue: Venue,
  direction: Direction,
  going: TrackCondition,
  prefix: string,
  card: CardSpec[]
): UpcomingRace[] {
  return card.map((spec, index) => {
    const raceNo = index + 1
    const id = `${date}|${venue}|${raceNo}`
    const label = `${spec.postTime} ${spec.raceName}`
    const meta = raceMeta(id, label)
    return {
      id,
      label,
      meetingDate: meta.meetingDate,
      postTime: meta.postTime,
      raceName: meta.raceName,
      venue,
      raceNo,
      surface: spec.surface,
      distance: spec.distance,
      direction,
      trackCondition: going,
      horses: field(prefix, raceNo * 3, spec.distance, spec.surface, spec.fieldSize).map((horse, horseIndex) => ({
        ...horse,
        name: `${prefix}${raceNo}${horse.name.replace(prefix, "")}`,
        number: horseIndex + 1,
        gate: horseIndex < 16 ? Math.ceil((horseIndex + 1) / 2) : 8,
        popularity: horseIndex + 1,
      })),
    }
  })
}

export const SAMPLE_RACES: UpcomingRace[] = [
  ...buildMeeting("2026-11-28", "東京", "左", "良", "東", TOKYO_SATURDAY),
  ...buildMeeting("2026-11-28", "京都", "右", "稍重", "京", KYOTO_SATURDAY),
  ...buildMeeting("2026-11-28", "小倉", "右", "良", "倉", KOKURA_SATURDAY),
  ...buildMeeting("2026-11-29", "東京", "左", "良", "日", TOKYO_SUNDAY),
  ...buildMeeting("2026-11-29", "京都", "右", "重", "曜", KYOTO_SUNDAY),
  ...buildMeeting("2026-11-29", "小倉", "右", "稍重", "月", KOKURA_SUNDAY),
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
    const label = text(row, "race_label")
    const meta = raceMeta(id, label)
    const race = groups.get(id) ?? {
      id,
      label,
      meetingDate: meta.meetingDate,
      postTime: meta.postTime,
      raceName: meta.raceName,
      venue: text(row, "venue") as Venue,
      raceNo: num(row, "race_no"),
      surface: text(row, "surface") as Surface,
      distance: num(row, "distance"),
      direction: text(row, "direction") as Direction,
      trackCondition: canonicalGoing(text(row, "track_condition")),
      horses: [],
    }
    race.horses.push({
      gate: num(row, "gate"),
      number: num(row, "horse_number"),
      name: text(row, "horse"),
      sex: canonicalSex(text(row, "sex")),
      age: num(row, "age"),
      impost: num(row, "impost"),
      jockey: text(row, "jockey"),
      trainer: text(row, "trainer"),
      sire: text(row, "sire"),
      prevFinish: optionalNum(row, "prev_finish"),
      bestCourseTimeSec: optionalNum(row, "best_course_time_sec"),
      bestCourseGoing: text(row, "best_course_going") ? canonicalGoing(text(row, "best_course_going")) : null,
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

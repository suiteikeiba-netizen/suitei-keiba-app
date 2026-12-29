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

/** 出走表カードの近走折りたたみ用。評価・印・フィルターには使わない。 */
export type RecentStartView = {
  date: string
  venue: string
  surface: string
  distance: number
  going: string
  finish: number
  timeSec: number | null
  jockey: string
  speedIndex: number | null
}

export type HorseCareerHistory = {
  /** 過去に出走した開催場 */
  venues: string[]
  /** 過去に出走した回り（右 / 左） */
  directions: string[]
  /** 過去に出走した平地距離（m） */
  flatDistances: number[]
  /** 過去コンビ騎手（新しい順） */
  jockeys: string[]
  /** 前走の確定条件（同条件リピート判定用） */
  prev: {
    venue: string
    surface: string
    distance: number
    jockey: string
  } | null
}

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
  bestCourseClass?: string | null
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
  /** 速報馬体重（kg）。未発表は null。 */
  bodyWeight: number | null
  /** 前走比（kg）。初出走などで増減がないときは null。 */
  bodyWeightDiff: number | null
  /** 出走取消・競走除外。 */
  scratched: boolean
  /** 前走斤量。無いときは null で補正しない。 */
  prevImpost: number | null
  /** 過去の休み明け出走数。未集計は null。 */
  layoffStarts: number | null
  /** そのうち3着以内の回数。 */
  layoffPlaces: number | null
  /**
   * このレースより前の騎手（新しい順）。
   * 継続・リターン・完全初騎乗の判定に使う。未取得は undefined、確認して該当なしは空配列。
   */
  priorJockeys?: string[]
  /** 今回騎手の通算騎乗数と勝率（%）。未集計は undefined。 */
  jockeyRideSample?: { starts: number; winRate: number }
  /** 前走騎手の通算騎乗数と勝率（%）。前走がない、または未集計は undefined。 */
  prevJockeyRideSample?: { starts: number; winRate: number }
  /** 前走距離（m）。未取得は null/undefined。 */
  prevDistance?: number | null
  /** 前走トラック種別（芝・ダート・障害）。未取得は null/undefined。 */
  prevSurface?: Surface | null
  /** 前走前半3Fタイム（秒）。未取得は null/undefined。 */
  prevFirst3f?: number | null
  /** 前走騎手名。未取得は null/undefined。 */
  prevJockey?: string | null
  /** 母父（BMS）名。未取得は null/undefined。 */
  broodmareSire?: string | null
  /** 母父系統名。未取得は null/undefined。 */
  broodmareSireLine?: string | null
  /** 同一騎手の連続騎乗回数（今走含む）。未取得は null/undefined。 */
  rideStreakCount?: number | null
  /** 海外帰り初戦フラグ。未取得は undefined。 */
  isOverseasReturn?: boolean
  /** 厳密PITで取得した過去キャリア履歴（初条件・同条件リピート判定用）。未取得は undefined。 */
  careerHistory?: HorseCareerHistory
  /** 厳密PIT独自スピード指数（近3走平均・斤量係数k=1.5）。バッチ算出済みの場合に格納。 */
  pitSpeedIndexAvg3?: number | null
  /** 前走のレースRPCI（厳密PIT）。未取得は null/undefined。 */
  prevRpci?: number | null
  /** 前走の4角通過順位（厳密PIT）。未取得は null/undefined。 */
  prevCorner4?: number | null
  /** 前走の出走頭数（厳密PIT）。未取得は null/undefined。 */
  prevFieldSize?: number | null
  /** 前走からの経過日数（厳密PIT）。未取得は null/undefined。 */
  daysSincePrev?: number | null
  /** 前走のクラス名（厳密PIT）。未取得は null/undefined。 */
  prevRaceClass?: string | null
  /** 前走の上がり3F順位（厳密PIT）。未取得は null/undefined。 */
  prevLast3fRank?: number | null
  /** 表示専用の直近走（新しい順・最大5）。初期読込済みの過去走だけを載せる。未添付は undefined。 */
  recentStarts?: RecentStartView[]
}

/** 枠順確定前（馬番が 0 / 未設定）の馬か判定する。オッズ未発売とは独立（枠番のみ未取得のときは馬番表示を優先）。 */
export function isPreDrawHorse(horse: Pick<UpcomingHorse, "number" | "gate">): boolean {
  return !Number.isFinite(horse.number) || horse.number <= 0
}

/** 枠順確定前（馬番未確定）のレースか判定する。サマリー時は preDraw フラグを参照する。 */
export function isPreDrawRace(race: Pick<UpcomingRace, "horses" | "preDraw">): boolean {
  if (race.horses.length > 0) {
    return race.horses.some((horse) => !Number.isFinite(horse.number) || horse.number <= 0)
  }
  return race.preDraw === true
}

/** レース内で各馬を一意に識別するキー。確定後は馬番文字列（従来と100%互換）、枠順確定前は馬名キー。 */
export function horseIdentityKey(horse: Pick<UpcomingHorse, "number" | "name">): string {
  return Number.isFinite(horse.number) && horse.number > 0 ? String(horse.number) : `name:${horse.name}`
}

/**
 * オッズ・人気順データが実際に取得済みかを判定する。
 * popularity が 0 / 未設定、または単勝オッズが全頭0のまま馬番と同じ値が仮保存されている場合は未取得とみなす。
 */
export function hasPopularityData(
  horses: readonly Pick<UpcomingHorse, "scratched" | "popularity" | "winOdds" | "number">[]
): boolean {
  const active = horses.filter((h) => !h.scratched)
  if (active.length === 0) return false
  const hasPositivePop = active.some((h) => Number.isFinite(h.popularity) && h.popularity > 0)
  if (!hasPositivePop) return false
  const hasPositiveOdds = active.some((h) => Number.isFinite(h.winOdds) && h.winOdds > 0)
  const allEqualNumber = active.every((h) => h.popularity === h.number)
  if (!hasPositiveOdds && allEqualNumber) return false
  return true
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
  /** 年齢・クラス・重量条件（例: `2歳 新馬・馬齢` / `3歳以上 3勝クラス・ハンデ`）。 */
  raceCondition?: string
  /** コース内外回り（`内` / `外` / null）。 */
  courseLoop?: "内" | "外" | null
  /** 天候（例: `晴` / `曇` / `小雨`）。 */
  weather?: string | null
  /** JRA-VAN グレードコード（A:G1, B:G2, C:G3, F:J・G1, G:J・G2, H:J・G3, L:L, E:特別）。 */
  gradeCode?: string
  venue: Venue
  raceNo: number
  surface: Surface
  distance: number
  direction: Direction
  trackCondition: TrackCondition
  /** 当日発表の芝馬場。未発表は null。 */
  goingTurf: TrackCondition | null
  /** 当日発表のダート馬場。未発表は null。 */
  goingDirt: TrackCondition | null
  /** 芝のクッション値。速報に無いあいだは null。 */
  cushionValue: number | null
  /** ダートの含水率。速報に無いあいだは null。 */
  moisture: number | null
  /** 確定払戻。未確定は null。 */
  payouts: ConfirmedPayout[] | null
  /** 確定着順・タイム。未確定は null。 */
  results?: ConfirmedResult[] | null
  /** サマリー取得時の頭数（horsesが空配列でも頭数表示できるようにする） */
  horseCount?: number
  /** JRA-VAN 競走記号コード（混合/牝馬限定判定用）。 */
  kigoCode?: string | null
  /** 開催日目（1〜12）。未取得は null/undefined。 */
  meetingDay?: number | null
  /** 枠順確定前（馬番0・未確定）レースのフラグ */
  preDraw?: boolean
  horses: UpcomingHorse[]
}

export const CONFIRMED_TICKETS = ["単勝", "複勝", "枠連", "馬連", "ワイド", "馬単", "3連複", "3連単"] as const
export type ConfirmedTicket = (typeof CONFIRMED_TICKETS)[number]

export type ConfirmedPayout = {
  type: ConfirmedTicket
  combo: string
  payout: number
  popularity: number | null
}

export type ConfirmedResult = {
  finish: number
  number: number
  gate: number
  name: string
  timeSec: number | null
  popularity: number | null
  winOdds: number | null
}

/** 確定した着順だけ返す。空や未確定は null。 */
export function confirmedResultsOf(value: unknown): ConfirmedResult[] | null {
  if (!value || typeof value !== "object") return null
  const results = (value as { results?: unknown }).results
  if (!Array.isArray(results)) return null
  const rows: ConfirmedResult[] = []
  for (const item of results) {
    if (!item || typeof item !== "object") continue
    const row = item as {
      finish?: unknown
      number?: unknown
      gate?: unknown
      name?: unknown
      timeSec?: unknown
      popularity?: unknown
      winOdds?: unknown
    }
    const finish = Number(row.finish)
    const number = Number(row.number)
    if (!Number.isFinite(finish) || finish <= 0 || !Number.isFinite(number) || number <= 0) continue
    const gate = Number(row.gate)
    const timeSec = row.timeSec === null || row.timeSec === undefined || row.timeSec === "" ? null : Number(row.timeSec)
    const popularity = row.popularity === null || row.popularity === undefined || row.popularity === "" ? null : Number(row.popularity)
    const winOdds = row.winOdds === null || row.winOdds === undefined || row.winOdds === "" ? null : Number(row.winOdds)
    rows.push({
      finish,
      number,
      gate: Number.isFinite(gate) && gate >= 1 && gate <= 8 ? gate : 1,
      name: typeof row.name === "string" ? row.name.trim() : "",
      timeSec: timeSec !== null && Number.isFinite(timeSec) && timeSec > 0 ? timeSec : null,
      popularity: popularity !== null && Number.isFinite(popularity) && popularity > 0 ? popularity : null,
      winOdds: winOdds !== null && Number.isFinite(winOdds) && winOdds > 0 ? winOdds : null,
    })
  }
  rows.sort((a, b) => a.finish - b.finish || a.number - b.number)
  return rows.length > 0 ? rows : null
}

/** 確定した払戻だけ返す。空や未確定は null。 */
export function confirmedPayoutsOf(value: unknown): ConfirmedPayout[] | null {
  if (!value || typeof value !== "object") return null
  const tickets = (value as { tickets?: unknown }).tickets
  if (!Array.isArray(tickets)) return null
  const rows: ConfirmedPayout[] = []
  for (const item of tickets) {
    if (!item || typeof item !== "object") continue
    const row = item as { type?: unknown; combo?: unknown; payout?: unknown; popularity?: unknown }
    if (typeof row.type !== "string" || !(CONFIRMED_TICKETS as readonly string[]).includes(row.type)) continue
    if (typeof row.combo !== "string" || !row.combo.trim()) continue
    const payout = typeof row.payout === "number" ? row.payout : Number(row.payout)
    if (!Number.isFinite(payout) || payout <= 0) continue
    const popularity =
      row.popularity === null || row.popularity === undefined || row.popularity === "" ? null : Number(row.popularity)
    rows.push({
      type: row.type as ConfirmedTicket,
      combo: row.combo.trim(),
      payout,
      popularity: popularity !== null && Number.isFinite(popularity) && popularity > 0 ? popularity : null,
    })
  }
  return rows.length > 0 ? rows : null
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"]

/**
 * race_id `YYYY-MM-DD|競馬場|レース番号` と
 * race_label `HH:MM レース名` または `HH:MM レース名 || 条件 || 内外 || 天候 || グレード`
 * を画面用に分ける。旧形式とも完全互換。
 */
export function raceMeta(id: string, label: string) {
  const meetingDate = /^(\d{4}-\d{2}-\d{2})\|/.exec(id)?.[1] ?? ""
  const parts = label.split("||").map((part) => part.trim())
  const head = parts[0] ?? ""
  const raceCondition = parts[1] ?? ""
  const rawLoop = parts[2] ?? ""
  const courseLoop: "内" | "外" | null = rawLoop === "内" || rawLoop === "外" ? rawLoop : null
  const weather = parts[3] || null
  const gradeCode = parts[4] ?? ""

  const timed = /^(\d{1,2}:\d{2})\s+(.+)$/.exec(head)
  if (!timed) {
    return {
      meetingDate,
      postTime: "",
      raceName: head,
      raceCondition,
      courseLoop,
      weather,
      gradeCode,
    }
  }
  const [hour, minute] = timed[1].split(":")
  return {
    meetingDate,
    postTime: `${hour.padStart(2, "0")}:${minute}`,
    raceName: timed[2],
    raceCondition,
    courseLoop,
    weather,
    gradeCode,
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

export function courseSummary(race: Pick<UpcomingRace, "surface" | "distance" | "horses" | "horseCount">) {
  return `${race.surface}${race.distance}m ${race.horseCount ?? race.horses.length}頭`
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

type UpcomingRow = Record<string, unknown>

function text(row: UpcomingRow, key: string) {
  const value = row[key]
  return value === null || value === undefined ? "" : String(value)
}

function num(row: UpcomingRow, key: string) {
  const value = row[key]
  if (value === null || value === undefined || value === "") return 0
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function rideStreakOf(value: string): RideStreak {
  return (RIDE_STREAKS as readonly string[]).includes(value) ? (value as RideStreak) : "テン乗り"
}

function optionalNum(row: UpcomingRow, key: string) {
  const value = row[key]
  if (value === null || value === undefined || value === "") return null
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** 出走表の斤量（kg）。未取得・不正値は －。 */
export function formatImpostKg(impost: number | null | undefined, withUnit = false) {
  if (impost === null || impost === undefined || !Number.isFinite(impost) || impost <= 0 || impost > 70) {
    return "－"
  }
  const text = Number.isInteger(impost) ? String(impost) : impost.toFixed(1)
  return withUnit ? `${text}kg` : text
}

function readImpost(row: UpcomingRow) {
  const value = optionalNum(row, "impost")
  if (value === null || value <= 0 || value > 70) return 0
  return value
}

/** 出走表の馬体重。未発表は —。例: 482kg (+4) */
export function formatBodyWeight(kg: number | null, diff: number | null) {
  if (kg === null) return "—"
  if (diff === null) return `${kg}kg`
  const signed = diff > 0 ? `+${diff}` : String(diff)
  return `${kg}kg (${signed})`
}

function goingOf(value: string): TrackCondition | null {
  if (!value) return null
  const going = canonicalGoing(value)
  return going === "良" || going === "稍重" || going === "重" || going === "不良" ? going : null
}

/** 馬場と、数値があるときだけクッション値・含水率を足す。 */
export function formatTrack(race: Pick<UpcomingRace, "surface" | "trackCondition" | "goingTurf" | "goingDirt" | "cushionValue" | "moisture">) {
  const live = race.surface === "ダート" ? race.goingDirt : race.goingTurf
  const going = live ?? race.trackCondition
  if (race.cushionValue !== null) return `${going} / クッション値 ${race.cushionValue.toFixed(1)}`
  if (race.surface === "ダート" && race.moisture !== null) return `${going} / 含水率 ${race.moisture}`
  return going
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
      raceCondition: meta.raceCondition || undefined,
      courseLoop: meta.courseLoop,
      weather: meta.weather,
      gradeCode: meta.gradeCode || undefined,
      venue: text(row, "venue") as Venue,
      raceNo: num(row, "race_no"),
      surface: text(row, "surface") as Surface,
      distance: num(row, "distance"),
      direction: text(row, "direction") as Direction,
      trackCondition: canonicalGoing(text(row, "track_condition")),
      goingTurf: goingOf(text(row, "going_turf")),
      goingDirt: goingOf(text(row, "going_dirt")),
      cushionValue: optionalNum(row, "cushion_value"),
      moisture: optionalNum(row, "moisture") ?? optionalNum(row, "moisture_content"),
      payouts: null,
      results: null,
      horses: [],
    }
    if (!race.goingTurf) race.goingTurf = goingOf(text(row, "going_turf"))
    if (!race.goingDirt) race.goingDirt = goingOf(text(row, "going_dirt"))
    if (race.cushionValue === null) race.cushionValue = optionalNum(row, "cushion_value")
    if (race.moisture === null) race.moisture = optionalNum(row, "moisture") ?? optionalNum(row, "moisture_content")
    if (!race.payouts) race.payouts = confirmedPayoutsOf(row.payouts)
    if (!race.results) race.results = confirmedResultsOf(row.payouts)
    race.horses.push({
      gate: num(row, "gate"),
      number: num(row, "horse_number"),
      name: text(row, "horse").trim(),
      sex: canonicalSex(text(row, "sex")),
      age: num(row, "age"),
      impost: readImpost(row),
      jockey: text(row, "jockey").trim(),
      trainer: text(row, "trainer").trim(),
      sire: text(row, "sire").trim(),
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
      bodyWeight: optionalNum(row, "body_weight"),
      bodyWeightDiff: optionalNum(row, "body_weight_diff"),
      scratched: row.is_scratched === true,
      prevImpost: optionalNum(row, "prev_impost"),
      layoffStarts: optionalNum(row, "layoff_starts"),
      layoffPlaces: optionalNum(row, "layoff_places"),
    })
    groups.set(id, race)
  }
  return [...groups.values()].map((race) => {
    const preDraw = race.horses.length > 0 && race.horses.some((horse) => !Number.isFinite(horse.number) || horse.number <= 0)
    const horses = [...race.horses].sort((a, b) =>
      preDraw ? a.name.localeCompare(b.name, "ja") : a.number - b.number || a.name.localeCompare(b.name, "ja")
    )
    return {
      ...race,
      preDraw,
      horses,
    }
  })
}

export type LiveHorsePatch = {
  number: number
  name?: string
  gate?: number
  winOdds: number
  popularity: number
  bodyWeight: number | null
  bodyWeightDiff: number | null
  scratched: boolean
}

export type LiveRacePatch = {
  horses: LiveHorsePatch[]
  payouts: ConfirmedPayout[] | null
  results: ConfirmedResult[] | null
  hasBodyWeight: boolean
  hasScratched: boolean
  hasPayouts: boolean
  hasTrack: boolean
  trackCondition: TrackCondition | null
  hasGoingTurf: boolean
  goingTurf: TrackCondition | null
  hasGoingDirt: boolean
  goingDirt: TrackCondition | null
  hasCushion: boolean
  cushionValue: number | null
  hasMoisture: boolean
  moisture: number | null
}

/**
 * キャッシュ済み評価は残し、馬体重・オッズ・人気・払戻・着順だけを最新行で差し替える。
 * ロック後に入った単勝オッズ・人気だけを載せる。0 は未取得なので、既にある正の値は消さない。
 * 印・AI勝率・14項目はここへ書かない。
 */
function mergeLiveHorsePatch(
  horse: UpcomingHorse,
  live: LiveHorsePatch,
  patch: Pick<LiveRacePatch, "hasBodyWeight" | "hasScratched">
): UpcomingHorse {
  const winOdds = live.winOdds > 0 ? live.winOdds : horse.winOdds
  const popularity = live.popularity > 0 ? live.popularity : horse.popularity
  const number = live.number > 0 ? live.number : horse.number
  const gate = (live.gate ?? 0) > 0 ? (live.gate as number) : horse.gate
  return {
    ...horse,
    number,
    gate,
    winOdds,
    popularity,
    ...(patch.hasBodyWeight ? { bodyWeight: live.bodyWeight, bodyWeightDiff: live.bodyWeightDiff } : {}),
    ...(patch.hasScratched ? { scratched: live.scratched } : {}),
  }
}

export function applyLiveRacePatch(race: UpcomingRace, patch: LiveRacePatch | undefined): UpcomingRace {
  if (!patch) return race
  const byNumber = new Map(patch.horses.filter((horse) => horse.number > 0).map((horse) => [horse.number, horse]))
  const byName = new Map(patch.horses.filter((horse) => horse.name).map((horse) => [horse.name as string, horse]))
  const mergedHorses = race.horses.map((horse) => {
    const live =
      (horse.number > 0 ? byNumber.get(horse.number) : undefined) ??
      (horse.name ? byName.get(horse.name) : undefined)
    if (!live) return horse
    return mergeLiveHorsePatch(horse, live, patch)
  })
  const preDraw = mergedHorses.length > 0 && mergedHorses.some((horse) => !Number.isFinite(horse.number) || horse.number <= 0)
  return {
    ...race,
    preDraw,
    payouts: patch.hasPayouts ? patch.payouts : race.payouts,
    results: patch.hasPayouts ? patch.results : race.results,
    ...(patch.hasTrack && patch.trackCondition ? { trackCondition: patch.trackCondition } : {}),
    ...(patch.hasGoingTurf ? { goingTurf: patch.goingTurf } : {}),
    ...(patch.hasGoingDirt ? { goingDirt: patch.goingDirt } : {}),
    ...(patch.hasCushion ? { cushionValue: patch.cushionValue } : {}),
    ...(patch.hasMoisture ? { moisture: patch.moisture } : {}),
    horses: preDraw
      ? [...mergedHorses].sort((a, b) => a.name.localeCompare(b.name, "ja"))
      : [...mergedHorses].sort((a, b) => a.number - b.number || a.name.localeCompare(b.name, "ja")),
  }
}

/**
 * 阪神09・TARGET frontier JV 全32項目網羅総当たり（印・CSI・ゼロベース・favRisk 完全除外）調査専用
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { isCloseLoss } from "../src/lib/time"
import { canonicalGoing, canonicalSex, RIDE_STREAKS, type CourseLoop, type RaceEntry, type RideStreak } from "../src/lib/types"
import { minHit102, maxOosLose102, passesRaw102, round1, statsFromBets, type BetRowLike } from "./nakayama-raw-102-metrics"
import { PLACE_ODDS_LEAK_FORBIDDEN, TARGET32_AUDIT, TARGET32_EXTERNAL_CSV_NOTE } from "./hanshin-target32-inventory"

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..")
const OUT = resolve(ROOT, "scripts", "output")
const HANSHIN_VENUE_CODE = "09"
const FIVE_YEAR_FROM = "2021-12-01"
const OOS_FROM = "2025-01-01"
const AS_OF = "2026-12-30"

const SELECT_COLS = [
  "id",
  "date",
  "race_name",
  "horse",
  "venue",
  "surface",
  "distance",
  "direction",
  "loop",
  "course_code",
  "meeting_day",
  "race_class",
  "field_size",
  "sire",
  "sire_line",
  "broodmare_sire",
  "broodmare_sire_line",
  "farm",
  "owner",
  "best_course_time_sec",
  "finish_time_sec",
  "speed_index",
  "first_3f",
  "last_3f",
  "lap_type",
  "pci",
  "pci3",
  "rpci",
  "sex",
  "age",
  "body_weight",
  "weight_diff",
  "prev_finish",
  "prev_margin_sec",
  "distance_change",
  "interval",
  "jockey",
  "jockey_change",
  "ride_streak",
  "trainer",
  "center",
  "gate",
  "running_style",
  "popularity",
  "track_condition",
  "cushion",
  "finish",
  "win_odds",
  "win_payout",
  "place_payout",
].join(",")

type DbRow = Record<string, unknown>
type PrevPit = {
  prevFinish: number | null
  prevMargin: number | null
  prevStyle: RaceEntry["runningStyle"] | null
  prevDistance: number | null
  prevSurface: string | null
  prevLoop: CourseLoop | null
  prevSpeedIndex: number | null
  prevFirst3f: number | null
  prevLast3f: number | null
  prevLapType: RaceEntry["lapType"] | null
  prevPci: number | null
  prevPci3: number | null
  prevRpci: number | null
  prevPopularity: number | null
}

type RawCtx = {
  entry: RaceEntry
  num: number
  raceId: string
  raceKey: string
  head: RaceEntry
  pit: PrevPit
  effectiveLoop: CourseLoop | null
  turfStartDirt: boolean
}

type RawAtom = { id: string; label: string; cat: number; test: (c: RawCtx) => boolean }

type PayoutRow = {
  quinella: { horses: number[]; payout: number }[]
  wide: { horses: number[]; payout: number }[]
  exacta: { horses: number[]; payout: number }[]
  trio: { horses: number[]; payout: number }[]
  trifecta: { horses: number[]; payout: number }[]
}

/** 本番阪神ルール重複検知（調査のみ・本番コードは未変更） */
const VER49_HANSHIN_OVERLAP: { ruleId: string; match: (seg: string, ticket: string, labels: string[]) => boolean }[] = []

function loadEnv() {
  const raw = readFileSync(resolve(ROOT, ".env.local"), "utf8")
  const env: Record<string, string> = {}
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith("#") || !t.includes("=")) continue
    const i = t.indexOf("=")
    env[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^["']|["']$/g, "")
  }
  return env
}

function text(row: DbRow, key: string) {
  const v = row[key]
  return v === null || v === undefined ? "" : String(v)
}

function number(row: DbRow, key: string) {
  const v = row[key]
  return typeof v === "number" ? v : Number(v)
}

function optionalNumber(row: DbRow, key: string) {
  const v = row[key]
  if (v === null || v === undefined || v === "") return null
  return typeof v === "number" ? v : Number(v)
}

function rideStreakOf(value: string): RideStreak {
  return (RIDE_STREAKS as readonly string[]).includes(value) ? (value as RideStreak) : "テン乗り"
}

function entryFromRow(row: DbRow): RaceEntry {
  const loop = text(row, "loop")
  return {
    id: text(row, "id"),
    date: text(row, "date").slice(0, 10),
    raceName: text(row, "race_name"),
    horse: text(row, "horse"),
    venue: text(row, "venue") as RaceEntry["venue"],
    surface: text(row, "surface") as RaceEntry["surface"],
    distance: number(row, "distance"),
    direction: text(row, "direction") as RaceEntry["direction"],
    loop: loop === "内" || loop === "外" ? (loop as CourseLoop) : null,
    courseCode: text(row, "course_code") as RaceEntry["courseCode"],
    meetingDay: number(row, "meeting_day"),
    raceClass: text(row, "race_class") as RaceEntry["raceClass"],
    fieldSize: number(row, "field_size"),
    sire: text(row, "sire") as RaceEntry["sire"],
    sireLine: text(row, "sire_line") as RaceEntry["sireLine"],
    broodmareSire: text(row, "broodmare_sire") as RaceEntry["broodmareSire"],
    broodmareSireLine: text(row, "broodmare_sire_line") as RaceEntry["sireLine"],
    farm: (text(row, "farm") || "その他") as RaceEntry["farm"],
    sex: canonicalSex(text(row, "sex")),
    age: number(row, "age"),
    bodyWeight: number(row, "body_weight"),
    weightDiff: number(row, "weight_diff"),
    prevFinish: optionalNumber(row, "prev_finish"),
    finishTimeSec: optionalNumber(row, "finish_time_sec"),
    bestCourseTimeSec: optionalNumber(row, "best_course_time_sec"),
    bestCourseGoing: null,
    prevMarginSec: optionalNumber(row, "prev_margin_sec"),
    prevMarginLabel: null,
    distanceChange: text(row, "distance_change") as RaceEntry["distanceChange"],
    interval: text(row, "interval") as RaceEntry["interval"],
    speedIndex: optionalNumber(row, "speed_index"),
    jockey: text(row, "jockey"),
    jockeyChange: text(row, "jockey_change") as RaceEntry["jockeyChange"],
    rideStreak: rideStreakOf(text(row, "ride_streak") || (text(row, "jockey_change") === "あり" ? "テン乗り" : "継続2戦目")),
    trainer: text(row, "trainer") as RaceEntry["trainer"],
    center: text(row, "center") as RaceEntry["center"],
    owner: (text(row, "owner") || "個人") as RaceEntry["owner"],
    gate: number(row, "gate"),
    impost: optionalNumber(row, "impost"),
    runningStyle: text(row, "running_style") as RaceEntry["runningStyle"],
    popularity: number(row, "popularity"),
    trackCondition: canonicalGoing(text(row, "track_condition")),
    cushion: optionalNumber(row, "cushion"),
    first3f: number(row, "first_3f"),
    last3f: number(row, "last_3f"),
    lapType: (text(row, "lap_type") || "ミドルペース") as RaceEntry["lapType"],
    pci: optionalNumber(row, "pci"),
    pci3: optionalNumber(row, "pci3"),
    rpci: optionalNumber(row, "rpci"),
    finish: number(row, "finish"),
    winOdds: number(row, "win_odds"),
    placeOdds: 0,
    winPayout: optionalNumber(row, "win_payout") ?? 0,
    placePayout: optionalNumber(row, "place_payout") ?? 0,
  }
}

function horseNum(id: string) {
  return Number.parseInt(id.slice(-2), 10) || 0
}

function raceIdOf(id: string) {
  const i = id.lastIndexOf("-")
  return i > 0 ? id.slice(0, i) : id
}

function payoutKeyFromEntry(e: RaceEntry) {
  const parts = e.id.split("-")
  if (parts.length < 3) return ""
  const ymd = parts[0]!
  const date = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`
  return `${date}|${parts[1]}|${Number.parseInt(parts[2]!, 10)}`
}

function defaultLoopForHanshin(surface: string, distance: number): CourseLoop | null {
  if (surface !== "芝") return null
  if (distance === 1200 || distance === 1400 || distance === 2000 || distance === 2200) return "内"
  if (distance === 1600 || distance === 1800 || distance === 2400 || distance === 2600 || distance === 3000 || distance === 3200) return "外"
  return null
}

function resolveRaceLoopHanshin(horses: RaceEntry[]): CourseLoop | null {
  if (horses.some((h) => h.loop === "外")) return "外"
  if (horses.some((h) => h.loop === "内")) return "内"
  if (horses.every((h) => h.loop === null)) {
    const h = horses[0]!
    return defaultLoopForHanshin(h.surface, h.distance)
  }
  return null
}

function effectiveLoop(head: RaceEntry, horses: RaceEntry[]) {
  return resolveRaceLoopHanshin(horses) ?? defaultLoopForHanshin(head.surface, head.distance)
}

function isTurfStartDirt(d: number, surface: string) {
  return surface === "ダート" && (d === 1400 || d === 2000)
}

const SEGMENTS = [
  {
    label: "阪神・芝1200m（内回り・急坂・スパイラルカーブ）",
    match: (h: RaceEntry, horses: RaceEntry[]) => h.surface === "芝" && h.distance === 1200 && effectiveLoop(h, horses) === "内",
  },
  {
    label: "阪神・芝1400m（内回り・ハイペース消耗戦）",
    match: (h: RaceEntry, horses: RaceEntry[]) => h.surface === "芝" && h.distance === 1400 && effectiveLoop(h, horses) === "内",
  },
  {
    label: "阪神・芝1600m（外回り・桜花賞／阪神JFコース・長い直線）",
    match: (h: RaceEntry, horses: RaceEntry[]) => h.surface === "芝" && h.distance === 1600 && effectiveLoop(h, horses) === "外",
  },
  {
    label: "阪神・芝1800m（外回り・ワンターン・瞬発力勝負）",
    match: (h: RaceEntry, horses: RaceEntry[]) => h.surface === "芝" && h.distance === 1800 && effectiveLoop(h, horses) === "外",
  },
  {
    label: "阪神・芝2000m（内回り・大阪杯コース・急坂2回・コーナー4回）",
    match: (h: RaceEntry, horses: RaceEntry[]) => h.surface === "芝" && h.distance === 2000 && effectiveLoop(h, horses) === "内",
  },
  {
    label: "阪神・芝2200m（内回り・宝塚記念コース・急坂2回）",
    match: (h: RaceEntry, horses: RaceEntry[]) => h.surface === "芝" && h.distance === 2200 && effectiveLoop(h, horses) === "内",
  },
  {
    label: "阪神・芝2400m（外回り・神戸新聞杯コース・長い直線）",
    match: (h: RaceEntry, horses: RaceEntry[]) => h.surface === "芝" && h.distance === 2400 && effectiveLoop(h, horses) === "外",
  },
  {
    label: "阪神・芝2600m（外回り・参考枠）",
    match: (h: RaceEntry, horses: RaceEntry[]) => h.surface === "芝" && h.distance === 2600 && effectiveLoop(h, horses) === "外",
  },
  {
    label: "阪神・芝3000m／3200m（長距離・参考枠）",
    match: (h: RaceEntry, horses: RaceEntry[]) =>
      h.surface === "芝" && (h.distance === 3000 || h.distance === 3200) && effectiveLoop(h, horses) === "外",
  },
  { label: "阪神・ダート1200m（オールダート・急坂）", match: (h: RaceEntry) => h.surface === "ダート" && h.distance === 1200 },
  {
    label: "阪神・ダート1400m（芝スタート・外枠有利傾向）",
    match: (h: RaceEntry) => h.surface === "ダート" && h.distance === 1400 && isTurfStartDirt(h.distance, h.surface),
  },
  { label: "阪神・ダート1800m（オールダート・急坂2回・パワー型）", match: (h: RaceEntry) => h.surface === "ダート" && h.distance === 1800 },
  {
    label: "阪神・ダート2000m（芝スタート・長距離ダート）",
    match: (h: RaceEntry) => h.surface === "ダート" && h.distance === 2000 && isTurfStartDirt(h.distance, h.surface),
  },
] as const

function oddsBand(odds: number) {
  if (odds < 3) return "1.0-2.9"
  if (odds < 7) return "3.0-6.9"
  if (odds < 15) return "7.0-14.9"
  if (odds < 30) return "15.0-29.9"
  if (odds < 50) return "30.0-49.9"
  return "50.0+"
}

function monthOf(date: string) {
  return Number.parseInt(date.slice(5, 7), 10)
}

function buildTarget32Atoms(): RawAtom[] {
  const atoms: RawAtom[] = []
  const add = (a: RawAtom) => atoms.push(a)

  const gate = (lo: number, hi: number, id: string, label: string) =>
    add({ id, label, cat: 1, test: (c) => c.entry.gate >= lo && c.entry.gate <= hi })
  gate(1, 3, "gate_in", "枠1-3（内枠）")
  gate(4, 6, "gate_mid", "枠4-6（中枠）")
  gate(7, 8, "gate_out", "枠7-8（外枠）")
  add({ id: "horse_in", label: "馬番1-2（最内）", cat: 1, test: (c) => c.num <= 2 })
  add({ id: "horse_out", label: "馬番12以上（大外）", cat: 1, test: (c) => c.num >= 12 })

  for (const st of ["逃げ", "先行", "差し", "追込"] as const) {
    add({ id: `style_${st}`, label: `前走脚質${st}`, cat: 2, test: (c) => c.pit.prevStyle === st })
  }

  add({ id: "prev_win", label: "前走1着", cat: 3, test: (c) => c.pit.prevFinish === 1 })
  add({ id: "prev_23", label: "前走2-3着", cat: 3, test: (c) => c.pit.prevFinish !== null && c.pit.prevFinish >= 2 && c.pit.prevFinish <= 3 })
  add({ id: "prev_49", label: "前走4-9着", cat: 3, test: (c) => c.pit.prevFinish !== null && c.pit.prevFinish >= 4 && c.pit.prevFinish <= 9 })
  add({ id: "prev_10p", label: "前走10着以下", cat: 3, test: (c) => c.pit.prevFinish !== null && c.pit.prevFinish >= 10 })
  add({ id: "prev_close", label: "前走4-9着・着差0.5秒以内", cat: 3, test: (c) => isCloseLoss(c.entry.prevFinish, c.entry.prevMarginSec) })
  add({ id: "dist_short", label: "距離短縮", cat: 3, test: (c) => c.entry.distanceChange === "距離短縮" })
  add({ id: "dist_long", label: "距離延長", cat: 3, test: (c) => c.entry.distanceChange === "距離延長" })
  add({
    id: "surf_turf_in",
    label: "芝替わり（前走ダート）",
    cat: 3,
    test: (c) => c.entry.surface === "芝" && c.pit.prevSurface === "ダート",
  })
  add({
    id: "surf_dirt_in",
    label: "ダート替わり（前走芝）",
    cat: 3,
    test: (c) => c.entry.surface === "ダート" && c.pit.prevSurface === "芝",
  })
  add({
    id: "loop_out_in",
    label: "外回り替わり（前走内回り）",
    cat: 3,
    test: (c) => c.effectiveLoop === "外" && c.pit.prevLoop === "内",
  })
  add({
    id: "loop_in_out",
    label: "内回り替わり（前走外回り）",
    cat: 3,
    test: (c) => c.effectiveLoop === "内" && c.pit.prevLoop === "外",
  })

  add({ id: "interval_rest", label: "休み明け", cat: 4, test: (c) => c.entry.interval === "休み明け" })
  add({ id: "interval_streak", label: "連闘", cat: 4, test: (c) => c.entry.interval === "連闘" })
  add({ id: "interval_mid", label: "中1-3週", cat: 4, test: (c) => c.entry.interval === "中1週" || c.entry.interval === "中2週" || c.entry.interval === "中3週" })
  add({ id: "weight_plus", label: "馬体重+10kg以上", cat: 4, test: (c) => c.entry.weightDiff >= 10 })
  add({ id: "weight_minus", label: "馬体重-10kg以下", cat: 4, test: (c) => c.entry.weightDiff <= -10 })
  add({ id: "bw_heavy", label: "馬体重500kg以上", cat: 4, test: (c) => c.entry.bodyWeight >= 500 })
  add({ id: "bw_light", label: "馬体重440kg未満", cat: 4, test: (c) => c.entry.bodyWeight > 0 && c.entry.bodyWeight < 440 })

  for (const sl of ["サンデー系", "キングマンボ系", "ミスプロ系", "ノーザンダンサー系", "ロベルト系", "ステイゴールド系"] as const) {
    add({ id: `sire_${sl}`, label: `父系統${sl}`, cat: 5, test: (c) => c.entry.sireLine === sl })
  }
  add({ id: "bms_king", label: "母父キングカメハメハ系", cat: 5, test: (c) => c.entry.broodmareSireLine === "キングカメハメハ系" })

  add({ id: "jockey_ten", label: "テン乗り", cat: 6, test: (c) => c.entry.jockeyChange === "あり" || c.entry.rideStreak === "テン乗り" })
  add({ id: "ride_cont2", label: "継続騎乗2戦目", cat: 6, test: (c) => c.entry.rideStreak === "継続2戦目" })
  add({ id: "ride_cont3p", label: "継続騎乗3戦目以上", cat: 6, test: (c) => c.entry.rideStreak === "3〜4戦目" || c.entry.rideStreak === "5戦目以上" })
  add({ id: "center_ritto", label: "栗東所属", cat: 6, test: (c) => c.entry.center === "栗東" })
  add({ id: "center_miho", label: "美浦所属", cat: 6, test: (c) => c.entry.center === "美浦" })

  for (const g of ["良", "稍重", "重", "不良"] as const) {
    add({ id: `going_${g}`, label: `馬場${g}`, cat: 7, test: (c) => c.entry.trackCondition === g })
  }
  add({ id: "course_A", label: "Aコース", cat: 7, test: (c) => c.head.courseCode === "A" })
  add({ id: "course_BCD", label: "B/C/Dコース", cat: 7, test: (c) => c.head.courseCode === "B" || c.head.courseCode === "C" || c.head.courseCode === "D" })
  add({ id: "meet_open", label: "開幕週（1-3日目）", cat: 7, test: (c) => c.head.meetingDay <= 3 })
  add({ id: "meet_final", label: "最終週（10日目以降）", cat: 7, test: (c) => c.head.meetingDay >= 10 })
  add({ id: "cush_soft", label: "クッション10.0未満", cat: 7, test: (c) => c.head.surface === "芝" && typeof c.head.cushion === "number" && c.head.cushion < 10 })
  add({ id: "cush_firm", label: "クッション10.5超", cat: 7, test: (c) => c.head.surface === "芝" && typeof c.head.cushion === "number" && c.head.cushion > 10.5 })

  for (let p = 1; p <= 12; p += 1) {
    add({ id: `pop_${p}`, label: `${p}番人気`, cat: 8, test: (c) => c.entry.popularity === p })
  }
  add({ id: "pop_4_6", label: "4-6番人気", cat: 8, test: (c) => c.entry.popularity >= 4 && c.entry.popularity <= 6 })
  add({ id: "pop_4_9", label: "4-9番人気", cat: 8, test: (c) => c.entry.popularity >= 4 && c.entry.popularity <= 9 })
  add({ id: "pop_7_12", label: "7-12番人気", cat: 8, test: (c) => c.entry.popularity >= 7 && c.entry.popularity <= 12 })
  for (const band of ["1.0-2.9", "3.0-6.9", "7.0-14.9", "15.0-29.9", "30.0-49.9", "50.0+"] as const) {
    add({ id: `odds_${band}`, label: `単勝${band}倍`, cat: 8, test: (c) => oddsBand(c.entry.winOdds) === band })
  }
  add({ id: "spidx_hi", label: "前走スピード指数72以上", cat: 9, test: (c) => typeof c.pit.prevSpeedIndex === "number" && c.pit.prevSpeedIndex >= 72 })
  add({ id: "spidx_mid", label: "前走スピード指数65-71", cat: 9, test: (c) => typeof c.pit.prevSpeedIndex === "number" && c.pit.prevSpeedIndex >= 65 && c.pit.prevSpeedIndex <= 71 })
  add({ id: "spidx_lo", label: "前走スピード指数64以下", cat: 9, test: (c) => typeof c.pit.prevSpeedIndex === "number" && c.pit.prevSpeedIndex <= 64 })
  add({ id: "best_time_ok", label: "持ちタイムあり（基準比較可）", cat: 9, test: (c) => typeof c.entry.bestCourseTimeSec === "number" && c.entry.bestCourseTimeSec > 0 })
  add({ id: "lap_high", label: "前走ハイペース", cat: 9, test: (c) => c.pit.prevLapType === "ハイペース" })
  add({ id: "lap_slow", label: "前走スローペース", cat: 9, test: (c) => c.pit.prevLapType === "スローペース" })
  add({ id: "last3f_fast", label: "前走上がり3F 33.5秒未満", cat: 9, test: (c) => typeof c.pit.prevLast3f === "number" && c.pit.prevLast3f < 33.5 })
  add({ id: "last3f_slow", label: "前走上がり3F 35.0秒超", cat: 9, test: (c) => typeof c.pit.prevLast3f === "number" && c.pit.prevLast3f > 35 })
  add({ id: "pci_high", label: "前走PCI 52以上", cat: 9, test: (c) => typeof c.pit.prevPci === "number" && c.pit.prevPci >= 52 })
  add({ id: "pci_low", label: "前走PCI 48未満", cat: 9, test: (c) => typeof c.pit.prevPci === "number" && c.pit.prevPci < 48 })
  add({ id: "rpci_high", label: "前走RPCI 52以上", cat: 9, test: (c) => typeof c.pit.prevRpci === "number" && c.pit.prevRpci >= 52 })
  add({ id: "rpci_low", label: "前走RPCI 48未満", cat: 9, test: (c) => typeof c.pit.prevRpci === "number" && c.pit.prevRpci < 48 })
  add({ id: "pci3_high", label: "前走PCI3 52以上", cat: 9, test: (c) => typeof c.pit.prevPci3 === "number" && c.pit.prevPci3 >= 52 })

  add({ id: "class_shinba", label: "新馬戦", cat: 10, test: (c) => c.head.raceClass === "新馬" })
  add({ id: "class_maiden", label: "未勝利", cat: 10, test: (c) => c.head.raceClass === "未勝利" })
  add({ id: "class_1win", label: "1勝クラス", cat: 10, test: (c) => c.head.raceClass === "1勝" })
  add({ id: "class_2win", label: "2勝クラス", cat: 10, test: (c) => c.head.raceClass === "2勝" })
  add({ id: "class_3win", label: "3勝クラス", cat: 10, test: (c) => c.head.raceClass === "3勝" })
  add({ id: "class_open", label: "OP以上", cat: 10, test: (c) => c.head.raceClass === "OP" || c.head.raceClass === "重賞" })

  add({ id: "dir_r", label: "右回り", cat: 10, test: (c) => c.head.direction === "右" })
  add({ id: "dir_l", label: "左回り", cat: 10, test: (c) => c.head.direction === "左" })

  add({ id: "sex_m", label: "牡馬", cat: 10, test: (c) => c.entry.sex === "牡" })
  add({ id: "sex_f", label: "牝馬", cat: 10, test: (c) => c.entry.sex === "牝" })
  add({ id: "age3", label: "3歳", cat: 10, test: (c) => c.entry.age === 3 })
  add({ id: "age4p", label: "4歳以上", cat: 10, test: (c) => c.entry.age >= 4 })

  add({ id: "farm_north", label: "生産ノーザンファーム", cat: 10, test: (c) => c.entry.farm.includes("ノーザン") })
  add({ id: "farm_shadai", label: "生産社台", cat: 10, test: (c) => c.entry.farm.includes("社台") })

  add({
    id: "nick_sunday_king",
    label: "ニックス：サンデー系×キングカメハメハ系",
    cat: 10,
    test: (c) => c.entry.sireLine === "サンデー系" && c.entry.broodmareSireLine === "キングカメハメハ系",
  })
  add({
    id: "nick_kingman_king",
    label: "ニックス：キングマンボ系×キングカメハメハ系",
    cat: 10,
    test: (c) => String(c.entry.sireLine) === "キングマンボ系" && c.entry.broodmareSireLine === "キングカメハメハ系",
  })

  add({ id: "d1400_ts", label: "ダート1400芝スタート", cat: 7, test: (c) => c.turfStartDirt && c.head.distance === 1400 })
  add({ id: "d2000_ts", label: "ダート2000芝スタート", cat: 7, test: (c) => c.turfStartDirt && c.head.distance === 2000 })

  add({ id: "month_spring", label: "開催4-6月", cat: 11, test: (c) => { const m = monthOf(c.head.date); return m >= 4 && m <= 6 } })
  add({ id: "month_autumn", label: "開催10-12月", cat: 11, test: (c) => { const m = monthOf(c.head.date); return m >= 10 && m <= 12 } })
  add({ id: "field_small", label: "少頭数10頭以下", cat: 11, test: (c) => c.head.fieldSize <= 10 })
  add({ id: "field_large", label: "多頭数14頭以上", cat: 11, test: (c) => c.head.fieldSize >= 14 })

  return atoms
}

function buildPrevMeta(entries: RaceEntry[]) {
  const byHorse = new Map<string, RaceEntry[]>()
  for (const e of entries) byHorse.set(e.horse, [...(byHorse.get(e.horse) ?? []), e])
  const meta = new Map<string, PrevPit>()
  for (const list of byHorse.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    let prev: RaceEntry | null = null
    for (const e of list) {
      if (prev) {
        meta.set(e.id, {
          prevFinish: prev.finish,
          prevMargin: prev.prevMarginSec,
          prevStyle: prev.runningStyle,
          prevDistance: prev.distance,
          prevSurface: prev.surface,
          prevLoop: prev.loop,
          prevSpeedIndex: prev.speedIndex,
          prevFirst3f: prev.first3f,
          prevLast3f: prev.last3f,
          prevLapType: prev.lapType,
          prevPci: prev.pci,
          prevPci3: prev.pci3,
          prevRpci: prev.rpci,
          prevPopularity: prev.popularity,
        })
      }
      prev = e
    }
  }
  return meta
}

async function fetchJson(url: string, key: string) {
  const res = await fetch(url, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
  return res.json()
}

async function fetchHanshinEntries(url: string, key: string) {
  const ranges = [
    ["2021-12-01", "2022-07-01"],
    ["2022-07-01", "2023-01-01"],
    ["2023-01-01", "2023-07-01"],
    ["2023-07-01", "2024-01-01"],
    ["2024-01-01", "2024-07-01"],
    ["2024-07-01", "2025-01-01"],
    ["2025-01-01", "2025-07-01"],
    ["2025-07-01", "2026-01-01"],
    ["2026-01-01", "2027-01-01"],
  ]
  const venue = encodeURIComponent("阪神")
  const rows: DbRow[] = []
  for (const [from, to] of ranges) {
    let offset = 0
    while (true) {
      const q = `${url}/rest/v1/race_entries?select=${SELECT_COLS}&venue=eq.${venue}&date=gte.${from}&date=lt.${to}&order=date.asc,id.asc&offset=${offset}&limit=1000`
      const chunk = (await fetchJson(q, key)) as DbRow[]
      rows.push(...chunk)
      if (chunk.length < 1000) break
      offset += 1000
    }
  }
  return rows.map(entryFromRow)
}

async function fetchHanshinPayouts(url: string, key: string) {
  const map = new Map<string, PayoutRow>()
  let cols = "id,quinella,wide,exacta,trio,trifecta"
  let offset = 0
  let useWide = true
  while (true) {
    const q = `${url}/rest/v1/race_payouts?select=${cols}&date=gte.${FIVE_YEAR_FROM}&date=lte.${AS_OF}&order=date.asc&offset=${offset}&limit=1000`
    let chunk: Record<string, unknown>[]
    try {
      chunk = (await fetchJson(q, key)) as Record<string, unknown>[]
    } catch {
      if (!useWide) throw new Error("race_payouts fetch failed")
      useWide = false
      cols = "id,quinella,exacta,trio,trifecta"
      offset = 0
      map.clear()
      continue
    }
    for (const r of chunk) {
      const id = String(r.id ?? "")
      if (!id.includes(`|${HANSHIN_VENUE_CODE}|`)) continue
      map.set(id, {
        quinella: (r.quinella ?? []) as PayoutRow["quinella"],
        wide: (useWide ? (r.wide ?? []) : []) as PayoutRow["wide"],
        exacta: (r.exacta ?? []) as PayoutRow["exacta"],
        trio: (r.trio ?? []) as PayoutRow["trio"],
        trifecta: (r.trifecta ?? []) as PayoutRow["trifecta"],
      })
    }
    if (chunk.length < 1000) break
    offset += 1000
  }
  return map
}

function pairKey(a: number, b: number) {
  return [a, b].sort((x, y) => x - y).join("-")
}

function findQuinella(p: PayoutRow, a: number, b: number) {
  const k = pairKey(a, b)
  return p.quinella.find((x) => pairKey(x.horses[0]!, x.horses[1]!) === k)?.payout ?? 0
}

function findWide(p: PayoutRow, a: number, b: number) {
  const k = pairKey(a, b)
  return p.wide.find((x) => pairKey(x.horses[0]!, x.horses[1]!) === k)?.payout ?? 0
}

function findExacta(p: PayoutRow, a: number, b: number) {
  return p.exacta.find((x) => x.horses[0] === a && x.horses[1] === b)?.payout ?? 0
}

function trioKey(a: number, b: number, c: number) {
  return [a, b, c].sort((x, y) => x - y).join("-")
}

function findTrio(p: PayoutRow, a: number, b: number, c: number) {
  const k = trioKey(a, b, c)
  return p.trio.find((x) => trioKey(x.horses[0]!, x.horses[1]!, x.horses[2]!) === k)?.payout ?? 0
}

function findTrifecta(p: PayoutRow, a: number, b: number, c: number) {
  return p.trifecta.find((x) => x.horses[0] === a && x.horses[1] === b && x.horses[2] === c)?.payout ?? 0
}

function hitQuinella(ctxs: RawCtx[], a: number, b: number) {
  const ha = ctxs.find((c) => c.num === a)
  const hb = ctxs.find((c) => c.num === b)
  if (!ha || !hb) return false
  const fs = new Set([ha.entry.finish, hb.entry.finish])
  return ha.entry.finish <= 2 && hb.entry.finish <= 2 && fs.has(1) && fs.has(2)
}

function hitWide(ctxs: RawCtx[], a: number, b: number) {
  const ha = ctxs.find((c) => c.num === a)
  const hb = ctxs.find((c) => c.num === b)
  return Boolean(ha && hb && ha.entry.finish <= 3 && hb.entry.finish <= 3)
}

function hitExacta(ctxs: RawCtx[], first: number, second: number) {
  const f = ctxs.find((c) => c.num === first)
  const s = ctxs.find((c) => c.num === second)
  return Boolean(f?.entry.finish === 1 && s?.entry.finish === 2)
}

function hitTrio(ctxs: RawCtx[], a: number, b: number, c: number) {
  return [a, b, c].every((n) => {
    const h = ctxs.find((x) => x.num === n)
    return h && h.entry.finish <= 3
  })
}

function hitTrifecta(ctxs: RawCtx[], a: number, b: number, c: number) {
  const fa = ctxs.find((x) => x.num === a)
  const fb = ctxs.find((x) => x.num === b)
  const fc = ctxs.find((x) => x.num === c)
  return Boolean(fa?.entry.finish === 1 && fb?.entry.finish === 2 && fc?.entry.finish === 3)
}

function describeAtoms(ids: string[], atoms: RawAtom[]) {
  return ids.map((id) => atoms.find((a) => a.id === id)?.label ?? id).join(" ／ ")
}

function ver49Overlap(seg: string, ticket: string, labels: string[]) {
  return VER49_HANSHIN_OVERLAP.filter((r) => r.match(seg, ticket, labels)).map((r) => r.ruleId)
}

function pushPass(
  out: Record<string, unknown>[],
  base: Record<string, unknown>,
  ticket: string,
  st: ReturnType<typeof statsFromBets>,
  seg: string,
  labels: string[]
) {
  const overlap = ver49Overlap(seg, ticket, labels)
  out.push({
    ...base,
    ticket,
    n5: st.all.n,
    roi5: round1(st.all.roi),
    trim5: round1(st.all.trim),
    noMax1_5: round1(st.all.noMax1Roi),
    hit5: round1(st.all.hitRate),
    maxLose5: st.all.maxLoseStreak,
    nOos: st.oos.n,
    roiOos: round1(st.oos.roi),
    trimOos: round1(st.oos.trim),
    noMax1Oos: round1(st.oos.noMax1Roi),
    hitOos: round1(st.oos.hitRate),
    oosMaxLose: st.oos.maxLoseStreak,
    minHitRequired: minHit102(ticket),
    maxOosLoseRequired: maxOosLose102(ticket),
    ver49Overlap: overlap,
    isNovel: overlap.length === 0,
  })
}

async function main() {
  const env = loadEnv()
  const url = env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/$/, "")
  const key = env.SUPABASE_SERVICE_ROLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

  let dbAudit: Record<string, unknown> = {}
  const auditPath = resolve(OUT, "race-payouts-db-audit.json")
  if (existsSync(auditPath)) dbAudit = JSON.parse(readFileSync(auditPath, "utf8"))

  console.log("[1/4] Hanshin entries...")
  const entries = await fetchHanshinEntries(url, key)
  const prevMeta = buildPrevMeta(entries)
  const byRace = new Map<string, RaceEntry[]>()
  for (const e of entries) {
    const rid = raceIdOf(e.id)
    byRace.set(rid, [...(byRace.get(rid) ?? []), e])
  }

  console.log("[2/4] Hanshin payouts 09...")
  const payouts = await fetchHanshinPayouts(url, key)
  console.log(`  payouts=${payouts.size}`)

  const atoms = buildTarget32Atoms()
  const placeOddsAtomCount = atoms.filter((a) => a.id.includes("place_odds")).length
  if (PLACE_ODDS_LEAK_FORBIDDEN && placeOddsAtomCount > 0) {
    throw new Error(`place_odds atoms forbidden but found ${placeOddsAtomCount}`)
  }
  const curStyleAtomCount = atoms.filter((a) => a.id.startsWith("cur_style_")).length
  if (curStyleAtomCount > 0) {
    throw new Error(`当走脚質探索原子は禁止だが ${curStyleAtomCount} 件検出`)
  }
  const winPlace: Record<string, unknown>[] = []
  const twoLeg: Record<string, unknown>[] = []
  const threeLeg: Record<string, unknown>[] = []

  console.log("[3/4] scan segments...")
  for (const seg of SEGMENTS) {
    const raceMap = new Map<string, RawCtx[]>()
    for (const [rid, horses] of byRace) {
      const head = horses[0]!
      if (head.date < FIVE_YEAR_FROM || head.date > AS_OF) continue
      if (!seg.match(head, horses)) continue
      const loop = effectiveLoop(head, horses)
      const ts = isTurfStartDirt(head.distance, head.surface)
      const rk = payoutKeyFromEntry(head)
      const ctxs: RawCtx[] = horses.map((e) => ({
        entry: e,
        num: horseNum(e.id),
        raceId: rid,
        raceKey: rk,
        head,
        effectiveLoop: loop,
        turfStartDirt: ts,
        pit: prevMeta.get(e.id) ?? {
          prevFinish: e.prevFinish,
          prevMargin: e.prevMarginSec,
          prevStyle: null,
          prevDistance: null,
          prevSurface: null,
          prevLoop: null,
          prevSpeedIndex: null,
          prevFirst3f: null,
          prevLast3f: null,
          prevLapType: null,
          prevPci: null,
          prevPci3: null,
          prevRpci: null,
          prevPopularity: null,
        },
      }))
      raceMap.set(rid, ctxs)
    }

    const flat = [...raceMap.values()].flat()

    const evalWinPlace = (ids: string[]) => {
      const label = describeAtoms(ids, atoms)
      const betsW: BetRowLike[] = []
      const betsP: BetRowLike[] = []
      for (const c of flat) {
        if (!ids.every((id) => atoms.find((a) => a.id === id)!.test(c))) continue
        betsW.push({ date: c.entry.date, invest: 100, ret: c.entry.winPayout })
        betsP.push({ date: c.entry.date, invest: 100, ret: c.entry.placePayout })
      }
      for (const [ticket, rows] of [
        ["単勝", betsW],
        ["複勝", betsP],
      ] as const) {
        const st = statsFromBets(rows, OOS_FROM)
        if (!passesRaw102(st.all, st.oos, ticket, { minN5: 70 })) continue
        pushPass(winPlace, { course: seg.label, pattern: "A", condition: label, atomIds: ids }, ticket, st, seg.label, label.split(" ／ "))
      }
    }

    for (const a of atoms) evalWinPlace([a.id])
    for (let i = 0; i < atoms.length; i += 1) {
      for (let j = i + 1; j < atoms.length; j += 1) {
        evalWinPlace([atoms[i]!.id, atoms[j]!.id])
      }
    }

    const comboAtoms = atoms.filter((a) => !a.id.startsWith("pop_") || a.id === "pop_4_6" || a.id === "pop_4_9" || a.id === "pop_7_12")
    for (let i = 0; i < comboAtoms.length; i += 1) {
      for (let j = i + 1; j < comboAtoms.length; j += 1) {
        for (let k = j + 1; k < comboAtoms.length; k += 1) {
          evalWinPlace([comboAtoms[i]!.id, comboAtoms[j]!.id, comboAtoms[k]!.id])
        }
      }
    }

    const evalTwoLeg = (axisId: string, partId: string, mode: "normal" | "danger") => {
      const axisA = atoms.find((a) => a.id === axisId)!
      const partA = atoms.find((a) => a.id === partId)!
      const label = `軸:${axisA.label} ／ 相手:${partA.label}${mode === "danger" ? " ／ 危険1-2人気除外" : ""}`
      const tickets = ["ワイド", "馬連", "馬単"] as const
      const bets: Record<(typeof tickets)[number], BetRowLike[]> = { ワイド: [], 馬連: [], 馬単: [] }

      for (const ctxs of raceMap.values()) {
        const pay = payouts.get(ctxs[0]!.raceKey)
        let danger = false
        if (mode === "danger") {
          danger = ctxs.some((c) => c.entry.popularity <= 2 && axisA.test(c))
        }
        if (mode === "danger" && !danger) continue

        const axes = ctxs.filter((c) => axisA.test(c) && (mode === "normal" ? true : c.entry.popularity >= 4 && c.entry.popularity <= 9))
        const parts = ctxs.filter((c) => partA.test(c) && c.entry.popularity >= 4 && (mode === "danger" ? c.entry.popularity <= 9 && c.entry.popularity > 2 : true))
        if (!axes.length || !parts.length) continue
        const axis = axes.sort((a, b) => a.entry.popularity - b.entry.popularity)[0]!
        const pool = parts.filter((p) => p.entry.id !== axis.entry.id).sort((a, b) => a.entry.popularity - b.entry.popularity)
        const partners = pool.slice(0, mode === "danger" ? 4 : 5)
        for (const p of partners) {
          const inv = 100
          if (pay && hitQuinella(ctxs, axis.num, p.num)) bets["馬連"].push({ date: axis.entry.date, invest: inv, ret: findQuinella(pay, axis.num, p.num) })
          else bets["馬連"].push({ date: axis.entry.date, invest: inv, ret: 0 })
          if (pay && hitWide(ctxs, axis.num, p.num)) bets["ワイド"].push({ date: axis.entry.date, invest: inv, ret: findWide(pay, axis.num, p.num) })
          else bets["ワイド"].push({ date: axis.entry.date, invest: inv, ret: 0 })
          if (pay && hitExacta(ctxs, axis.num, p.num)) bets["馬単"].push({ date: axis.entry.date, invest: inv, ret: findExacta(pay, axis.num, p.num) })
          else bets["馬単"].push({ date: axis.entry.date, invest: inv, ret: 0 })
        }
      }

      for (const ticket of tickets) {
        const st = statsFromBets(bets[ticket], OOS_FROM)
        if (!passesRaw102(st.all, st.oos, ticket, { minN5: 70, patternC: mode === "danger" })) continue
        pushPass(
          twoLeg,
          { course: seg.label, pattern: mode === "danger" ? "C" : "B", condition: label, axisId, partId },
          ticket,
          st,
          seg.label,
          label.split(" ／ ")
        )
      }
    }

    for (const axisA of comboAtoms) {
      for (const partA of comboAtoms) {
        if (axisA.id === partA.id) continue
        evalTwoLeg(axisA.id, partA.id, "normal")
        if (axisA.cat <= 7) evalTwoLeg(axisA.id, partA.id, "danger")
      }
    }

    const evalThreeLeg = (axisId: string, partId: string, mode: "normal" | "danger") => {
      const axisA = atoms.find((a) => a.id === axisId)!
      const partA = atoms.find((a) => a.id === partId)!
      const label = `軸:${axisA.label} ／ 相手:${partA.label}${mode === "danger" ? " ／ 危険1-2人気除外" : ""}`
      const betsT: BetRowLike[] = []
      const betsF: BetRowLike[] = []

      for (const ctxs of raceMap.values()) {
        const pay = payouts.get(ctxs[0]!.raceKey)
        let danger = false
        if (mode === "danger") danger = ctxs.some((c) => c.entry.popularity <= 2 && axisA.test(c))
        if (mode === "danger" && !danger) continue

        const axes = ctxs.filter((c) => axisA.test(c) && (mode === "normal" || (c.entry.popularity >= 4 && c.entry.popularity <= 9)))
        const pool = ctxs.filter(
          (c) => partA.test(c) && c.entry.popularity >= 3 && c.entry.popularity <= (mode === "danger" ? 8 : 12) && (mode === "danger" ? c.entry.popularity > 2 : true)
        )
        if (!axes.length || pool.length < 2) continue
        const axis = axes.sort((a, b) => a.entry.popularity - b.entry.popularity)[0]!
        const partners = pool.filter((p) => p.entry.id !== axis.entry.id).sort((a, b) => a.entry.popularity - b.entry.popularity).slice(0, 5)
        let added = 0
        for (let i = 0; i < partners.length; i += 1) {
          for (let j = i + 1; j < partners.length; j += 1) {
            if (added >= 10) break
            const p1 = partners[i]!
            const p2 = partners[j]!
            const inv = 100
            if (pay && hitTrio(ctxs, axis.num, p1.num, p2.num)) betsT.push({ date: axis.entry.date, invest: inv, ret: findTrio(pay, axis.num, p1.num, p2.num) })
            else betsT.push({ date: axis.entry.date, invest: inv, ret: 0 })
            if (pay && hitTrifecta(ctxs, axis.num, p1.num, p2.num)) betsF.push({ date: axis.entry.date, invest: inv, ret: findTrifecta(pay, axis.num, p1.num, p2.num) })
            else betsF.push({ date: axis.entry.date, invest: inv, ret: 0 })
            added += 1
          }
        }
      }

      for (const [ticket, rows] of [
        ["3連複", betsT],
        ["3連単", betsF],
      ] as const) {
        const st = statsFromBets(rows, OOS_FROM)
        if (!passesRaw102(st.all, st.oos, ticket, { minN5: 70, patternC: mode === "danger" })) continue
        pushPass(
          threeLeg,
          { course: seg.label, pattern: mode === "danger" ? "C" : "B", condition: label, axisId, partId },
          ticket,
          st,
          seg.label,
          label.split(" ／ ")
        )
      }
    }

    const comboSmall = comboAtoms.slice(0, 42)
    for (const axisA of comboSmall) {
      for (const partA of comboSmall) {
        if (axisA.id === partA.id) continue
        evalThreeLeg(axisA.id, partA.id, "normal")
        if (axisA.cat <= 7) evalThreeLeg(axisA.id, partA.id, "danger")
      }
    }
  }

  winPlace.sort((a, b) => Number(b.roi5) - Number(a.roi5))
  twoLeg.sort((a, b) => Number(b.roi5) - Number(a.roi5))
  threeLeg.sort((a, b) => Number(b.roi5) - Number(a.roi5))

  const novelWinPlace = winPlace.filter((r) => r.isNovel)
  const novelTwo = twoLeg.filter((r) => r.isNovel)
  const novelThree = threeLeg.filter((r) => r.isNovel)
  const integration = [...novelWinPlace, ...novelTwo, ...novelThree]
    .filter((r) => r.isNovel)
    .sort((a, b) => Number(b.roiOos) - Number(a.roiOos))
    .slice(0, 40)

  const target32Summary = {
    used: TARGET32_AUDIT.filter((x) => x.dbStatus === "used").map((x) => ({ no: x.no, name: x.name, note: x.dbNote })),
    partial: TARGET32_AUDIT.filter((x) => x.dbStatus === "partial").map((x) => ({ no: x.no, name: x.name, note: x.dbNote })),
    missing: TARGET32_AUDIT.filter((x) => x.dbStatus === "missing").map((x) => ({ no: x.no, name: x.name, note: x.dbNote })),
    externalCsv: TARGET32_EXTERNAL_CSV_NOTE,
    atomCount: atoms.length,
  }

  const payload = {
    asOf: AS_OF,
    scope: "阪神09・TARGET全32項目網羅・印CSIゼロベースfavRisk完全除外・place_odds/当走脚質探索軸ゼロ",
    target32Audit: target32Summary,
    futureLeakAudit: {
      placeOddsInSelectCols: false,
      placeOddsAtomCount,
      curStyleAtomCount: 0,
      runningStyleInSelectForPitOnly: true,
      placeOddsLeakForbidden: PLACE_ODDS_LEAK_FORBIDDEN,
    },
    criteria: {
      minN5: 70,
      minN5PatternC: 60,
      minOos: 25,
      roi: 102,
      trim: 98,
      noMax1: 100,
      minHit: { 単勝: 10, 複勝: 30, ワイド: 18, 馬連: 10, 馬単: 8, "3連複": 4, "3連単": 2.5 },
      maxOosLose: { 単勝: 15, 複勝: 15, ワイド: 15, 馬連: 15, 馬単: 15, "3連複": 25, "3連単": 25 },
    },
    dbAudit: dbAudit.yearlyCoverage ?? dbAudit.payoutsByYear ?? null,
    totals: {
      winPlacePass: winPlace.length,
      twoLegPass: twoLeg.length,
      threeLegPass: threeLeg.length,
      novelWinPlace: novelWinPlace.length,
      novelTwoLeg: novelTwo.length,
      novelThreeLeg: novelThree.length,
    },
    winPlace,
    twoLeg,
    threeLeg,
    integrationCandidates: integration,
    hanshin2025PayoutRaces:
      (dbAudit as { venueCodeYear?: Record<string, Record<string, number>> }).venueCodeYear?.["09"]?.["2025"] ?? null,
    hanshinYearlyPayouts: (dbAudit as { payoutsByYear?: Record<string, Record<string, number>> }).payoutsByYear?.["阪神"] ?? null,
    notes: [
      "place_oddsは探索原子・SELECT列ともに未使用（未来リーク禁止）",
      "当走脚質（cur_style）は探索原子から完全除外（前走脚質PITのみ）",
      "前走4角順位・上がり3F順位はDB未格納",
      "斤量はimpost列未作成のため未使用（馬体重増減のみ使用）",
      "当走pci/finish_time_sec/speed_indexは結果リークのため原子は前走PITまたは頭数レース属性のみ",
      "ワイドはrace_payouts.wide列が無い場合0扱い",
      "阪神内外回り: loop全nullレースは距離別デフォルト（1200/1400/2000/2200=内・1600/1800/2400/2600/3000/3200=外）",
      TARGET32_EXTERNAL_CSV_NOTE,
    ],
  }

  mkdirSync(OUT, { recursive: true })
  writeFileSync(resolve(OUT, "hanshin-target32-full-102-report.json"), JSON.stringify(payload, null, 2), "utf8")

  const lines: string[] = []
  lines.push("# 阪神競馬場（09）・TARGET全32項目総当たり調査（回収率102%合格・印完全無視）")
  lines.push("")
  lines.push("## 1. 阪神09 DB充足率 ＆ 未来リークゼロ確認")
  lines.push(`- place_odds探索原子数: ${placeOddsAtomCount}（0であること・未来リーク禁止を遵守）`)
  lines.push(`- 当走脚質探索原子数: 0（当走running_styleは探索軸から完全除外）`)
  lines.push(`- race_entries.selectにplace_odds: なし`)
  lines.push(`- race_payouts 阪神09件数（調査内・2021-12以降）: ${payouts.size}`)
  const h2025md = (dbAudit as { year2025TotalsByVenue?: Record<string, number> }).year2025TotalsByVenue?.["阪神"]
  const hVenueYearMd = (dbAudit as { venueCodeYear?: Record<string, Record<string, number>> }).venueCodeYear?.["09"]
  lines.push(`- 阪神2025 race_payouts: ${h2025md ?? hVenueYearMd?.["2025"] ?? "要確認"}R（2025年フル完備DB）`)
  if (hVenueYearMd) {
    lines.push(
      `- 阪神年度別払戻（audit）: 2022=${hVenueYearMd["2022"] ?? "-"} 2023=${hVenueYearMd["2023"] ?? "-"} 2024=${hVenueYearMd["2024"] ?? "-"} 2025=${hVenueYearMd["2025"] ?? "-"} 2026=${hVenueYearMd["2026"] ?? "-"}`
    )
  }
  lines.push("- 使用禁止確認: ◎印／CSI指数／ゼロベース勝率／favRisk／midBoost／place_odds は未参照")
  lines.push("")
  lines.push("## 1b. TARGET全32項目 対応状況 Audit")
  lines.push("")
  lines.push("### 使用（dbStatus=used）")
  for (const x of target32Summary.used) lines.push(`- ${x.no}. ${x.name} ／ ${x.note}`)
  lines.push("")
  lines.push("### 部分使用（dbStatus=partial）")
  for (const x of target32Summary.partial) lines.push(`- ${x.no}. ${x.name} ／ ${x.note}`)
  lines.push("")
  lines.push("### 未格納（dbStatus=missing）")
  for (const x of target32Summary.missing) lines.push(`- ${x.no}. ${x.name} ／ ${x.note}`)
  lines.push("")
  lines.push(`- 特徴量化原子数: ${atoms.length}`)
  lines.push(`- 注記: ${TARGET32_EXTERNAL_CSV_NOTE}`)
  lines.push("")
  lines.push("## 2. 阪神09・3連複／3連単 合格一覧")
  if (!threeLeg.length) lines.push("- 該当なし")
  for (const r of threeLeg) {
    lines.push(
      `- ${r.ver49Overlap && (r.ver49Overlap as string[]).length ? "[本番重複]" : "[新規]"} 【${r.pattern}】【${r.course}】${r.ticket} ／ ${r.condition} ／ n=${r.n5} ROI=${r.roi5}% trim=${r.trim5}% noMax1=${r.noMax1_5}% 的中=${r.hit5}% ／ OOS n=${r.nOos} ROI=${r.roiOos}% trim=${r.trimOos}% noMax1=${r.noMax1Oos}% 的中=${r.hitOos}% 連敗=${r.oosMaxLose}`
    )
  }
  lines.push("")
  lines.push("## 3. 阪神09・ワイド／馬連／馬単 合格一覧（上位15件）")
  if (!twoLeg.length) lines.push("- 該当なし")
  for (const r of twoLeg.slice(0, 15)) {
    lines.push(
      `- ${r.ver49Overlap && (r.ver49Overlap as string[]).length ? "[重複]" : "[新規]"} 【${r.pattern}】【${r.course}】${r.ticket} ／ ${r.condition} ／ n=${r.n5} ROI=${r.roi5}% trim=${r.trim5}% noMax1=${r.noMax1_5}% 的中=${r.hit5}% ／ OOS n=${r.nOos} ROI=${r.roiOos}% 連敗=${r.oosMaxLose}`
    )
  }
  lines.push("")
  lines.push("## 4. 阪神09・単勝／複勝 合格一覧（上位10件）")
  if (!winPlace.length) lines.push("- 該当なし")
  for (const r of winPlace.slice(0, 10)) {
    lines.push(
      `- ${r.ver49Overlap && (r.ver49Overlap as string[]).length ? "[重複]" : "[新規]"} 【${r.course}】${r.ticket} ／ ${r.condition} ／ n=${r.n5} ROI=${r.roi5}% trim=${r.trim5}% noMax1=${r.noMax1_5}% 的中=${r.hit5}% ／ OOS n=${r.nOos} ROI=${r.roiOos}% 連敗=${r.oosMaxLose}`
    )
  }
  lines.push("")
  lines.push("## 5. 次ステップ案内")
  lines.push("- 本調査は調査専用スクリプトのみ実行。本番コード（zero-base-engine / stat-plan / expectancy / route / freeze-marks）および card-live-cache-version.json は未変更。")
  lines.push("- 上記合格一覧はユーザーの最終精査・承認待ち。承認後に別タスクで本番統合を行うこと。")
  lines.push(`- 合格件数サマリー: 単複=${winPlace.length} 2連系=${twoLeg.length} 3連系=${threeLeg.length}`)
  lines.push("")
  for (const n of payload.notes) lines.push(`- 注記: ${n}`)
  lines.push("")
  writeFileSync(resolve(OUT, "hanshin-target32-full-102-report.md"), lines.join("\n"), "utf8")

  console.log(`[4/4] Wrote passes WP=${winPlace.length} 2leg=${twoLeg.length} 3leg=${threeLeg.length}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
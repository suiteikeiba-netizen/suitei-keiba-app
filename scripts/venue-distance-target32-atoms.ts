/**
 * 調査専用: TARGET32系原子（発走前のみ・当走脚質・place_odds 除外）
 */
import { isCloseLoss } from "../src/lib/time"
import type { CourseLoop, RaceEntry } from "../src/lib/types"

export type PrevPitFull = {
  prevFinish: number | null
  prevMargin: number | null
  prevStyle: RaceEntry["runningStyle"] | null
  prevDistance: number | null
  prevSurface: string | null
  prevLoop: CourseLoop | null
  prevSpeedIndex: number | null
  prevLast3f: number | null
  prevLapType: RaceEntry["lapType"] | null
  prevPci: number | null
  prevPci3: number | null
  prevRpci: number | null
}

export type AtomCtx = {
  entry: RaceEntry
  head: RaceEntry
  pit: PrevPitFull
  num: number
  effectiveLoop: "内" | "外" | null
}

export type MarkAtom = { id: string; label: string; test: (c: AtomCtx) => boolean }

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

export function buildTarget32AtomsPreRace(): MarkAtom[] {
  const atoms: MarkAtom[] = []
  const add = (a: MarkAtom) => atoms.push(a)
  const gate = (lo: number, hi: number, id: string, label: string) =>
    add({ id, label, test: (c) => c.entry.gate >= lo && c.entry.gate <= hi })
  gate(1, 3, "gate_in", "枠1-3（内枠）")
  gate(4, 6, "gate_mid", "枠4-6（中枠）")
  gate(7, 8, "gate_out", "枠7-8（外枠）")
  add({ id: "horse_in", label: "馬番1-2（最内）", test: (c) => c.num <= 2 })
  add({ id: "horse_out", label: "馬番12以上（大外）", test: (c) => c.num >= 12 })

  for (const st of ["逃げ", "先行", "差し", "追込"] as const) {
    add({ id: `style_${st}`, label: `前走脚質${st}`, test: (c) => c.pit.prevStyle === st })
  }

  add({ id: "prev_win", label: "前走1着", test: (c) => c.pit.prevFinish === 1 })
  add({ id: "prev_23", label: "前走2-3着", test: (c) => c.pit.prevFinish !== null && c.pit.prevFinish >= 2 && c.pit.prevFinish <= 3 })
  add({ id: "prev_49", label: "前走4-9着", test: (c) => c.pit.prevFinish !== null && c.pit.prevFinish >= 4 && c.pit.prevFinish <= 9 })
  add({ id: "prev_10p", label: "前走10着以下", test: (c) => c.pit.prevFinish !== null && c.pit.prevFinish >= 10 })
  add({ id: "prev_close", label: "前走4-9着・着差0.5秒以内", test: (c) => isCloseLoss(c.entry.prevFinish, c.entry.prevMarginSec) })
  add({ id: "dist_short", label: "距離短縮", test: (c) => c.entry.distanceChange === "距離短縮" })
  add({ id: "dist_long", label: "距離延長", test: (c) => c.entry.distanceChange === "距離延長" })
  add({
    id: "surf_turf_in",
    label: "芝替わり（前走ダート）",
    test: (c) => c.entry.surface === "芝" && c.pit.prevSurface === "ダート",
  })
  add({
    id: "surf_dirt_in",
    label: "ダート替わり（前走芝）",
    test: (c) => c.entry.surface === "ダート" && c.pit.prevSurface === "芝",
  })
  add({
    id: "loop_out_in",
    label: "外回り替わり（前走内回り）",
    test: (c) => c.effectiveLoop === "外" && c.pit.prevLoop === "内",
  })
  add({
    id: "loop_in_out",
    label: "内回り替わり（前走外回り）",
    test: (c) => c.effectiveLoop === "内" && c.pit.prevLoop === "外",
  })

  add({ id: "interval_rest", label: "休み明け", test: (c) => c.entry.interval === "休み明け" })
  add({ id: "interval_streak", label: "連闘", test: (c) => c.entry.interval === "連闘" })
  add({
    id: "interval_mid",
    label: "中1-3週",
    test: (c) => c.entry.interval === "中1週" || c.entry.interval === "中2週" || c.entry.interval === "中3週",
  })
  add({ id: "weight_plus", label: "馬体重+10kg以上", test: (c) => c.entry.weightDiff >= 10 })
  add({ id: "weight_minus", label: "馬体重-10kg以下", test: (c) => c.entry.weightDiff <= -10 })
  add({ id: "bw_heavy", label: "馬体重500kg以上", test: (c) => c.entry.bodyWeight >= 500 })
  add({ id: "bw_light", label: "馬体重440kg未満", test: (c) => c.entry.bodyWeight > 0 && c.entry.bodyWeight < 440 })

  for (const sl of ["サンデー系", "キングマンボ系", "ミスプロ系", "ノーザンダンサー系", "ロベルト系", "ステイゴールド系"] as const) {
    add({ id: `sire_${sl}`, label: `父系統${sl}`, test: (c) => c.entry.sireLine === sl })
  }
  add({ id: "bms_king", label: "母父キングカメハメハ系", test: (c) => c.entry.broodmareSireLine === "キングカメハメハ系" })

  add({ id: "jockey_ten", label: "テン乗り", test: (c) => c.entry.jockeyChange === "あり" || c.entry.rideStreak === "テン乗り" })
  add({ id: "ride_cont2", label: "継続騎乗2戦目", test: (c) => c.entry.rideStreak === "継続2戦目" })
  add({
    id: "ride_cont3p",
    label: "継続騎乗3戦目以上",
    test: (c) => c.entry.rideStreak === "3〜4戦目" || c.entry.rideStreak === "5戦目以上",
  })
  add({ id: "center_ritto", label: "栗東所属", test: (c) => c.entry.center === "栗東" })
  add({ id: "center_miho", label: "美浦所属", test: (c) => c.entry.center === "美浦" })

  for (const g of ["良", "稍重", "重", "不良"] as const) {
    add({ id: `going_${g}`, label: `馬場${g}`, test: (c) => c.entry.trackCondition === g })
  }
  add({ id: "course_A", label: "Aコース", test: (c) => c.head.courseCode === "A" })
  add({
    id: "course_BCD",
    label: "B/C/Dコース",
    test: (c) => c.head.courseCode === "B" || c.head.courseCode === "C" || c.head.courseCode === "D",
  })
  add({ id: "meet_open", label: "開幕週（1-3日目）", test: (c) => c.head.meetingDay <= 3 })
  add({ id: "meet_final", label: "最終週（10日目以降）", test: (c) => c.head.meetingDay >= 10 })
  add({
    id: "cush_soft",
    label: "クッション10.0未満",
    test: (c) => c.head.surface === "芝" && typeof c.head.cushion === "number" && c.head.cushion < 10,
  })
  add({
    id: "cush_firm",
    label: "クッション10.5超",
    test: (c) => c.head.surface === "芝" && typeof c.head.cushion === "number" && c.head.cushion > 10.5,
  })

  for (let p = 1; p <= 12; p += 1) {
    add({ id: `pop_${p}`, label: `${p}番人気`, test: (c) => c.entry.popularity === p })
  }
  add({ id: "pop_4_6", label: "4-6番人気", test: (c) => c.entry.popularity >= 4 && c.entry.popularity <= 6 })
  add({ id: "pop_4_9", label: "4-9番人気", test: (c) => c.entry.popularity >= 4 && c.entry.popularity <= 9 })
  add({ id: "pop_7_12", label: "7-12番人気", test: (c) => c.entry.popularity >= 7 && c.entry.popularity <= 12 })
  for (const band of ["1.0-2.9", "3.0-6.9", "7.0-14.9", "15.0-29.9", "30.0-49.9", "50.0+"] as const) {
    add({ id: `odds_${band}`, label: `単勝${band}倍`, test: (c) => oddsBand(c.entry.winOdds) === band })
  }
  add({
    id: "spidx_hi",
    label: "前走スピード指数72以上",
    test: (c) => typeof c.pit.prevSpeedIndex === "number" && c.pit.prevSpeedIndex >= 72,
  })
  add({
    id: "spidx_mid",
    label: "前走スピード指数65-71",
    test: (c) => typeof c.pit.prevSpeedIndex === "number" && c.pit.prevSpeedIndex >= 65 && c.pit.prevSpeedIndex <= 71,
  })
  add({
    id: "spidx_lo",
    label: "前走スピード指数64以下",
    test: (c) => typeof c.pit.prevSpeedIndex === "number" && c.pit.prevSpeedIndex <= 64,
  })
  add({
    id: "best_time_ok",
    label: "持ちタイムあり（基準比較可）",
    test: (c) => typeof c.entry.bestCourseTimeSec === "number" && c.entry.bestCourseTimeSec > 0,
  })
  add({ id: "lap_high", label: "前走ハイペース", test: (c) => c.pit.prevLapType === "ハイペース" })
  add({ id: "lap_slow", label: "前走スローペース", test: (c) => c.pit.prevLapType === "スローペース" })
  add({
    id: "last3f_fast",
    label: "前走上がり3F 33.5秒未満",
    test: (c) => typeof c.pit.prevLast3f === "number" && c.pit.prevLast3f < 33.5,
  })
  add({
    id: "last3f_slow",
    label: "前走上がり3F 35.0秒超",
    test: (c) => typeof c.pit.prevLast3f === "number" && c.pit.prevLast3f > 35,
  })
  add({ id: "pci_high", label: "前走PCI 52以上", test: (c) => typeof c.pit.prevPci === "number" && c.pit.prevPci >= 52 })
  add({ id: "pci_low", label: "前走PCI 48未満", test: (c) => typeof c.pit.prevPci === "number" && c.pit.prevPci < 48 })
  add({ id: "rpci_high", label: "前走RPCI 52以上", test: (c) => typeof c.pit.prevRpci === "number" && c.pit.prevRpci >= 52 })
  add({ id: "rpci_low", label: "前走RPCI 48未満", test: (c) => typeof c.pit.prevRpci === "number" && c.pit.prevRpci < 48 })
  add({
    id: "pci3_high",
    label: "前走PCI3 52以上",
    test: (c) => typeof c.pit.prevPci3 === "number" && c.pit.prevPci3 >= 52,
  })

  add({ id: "class_shinba", label: "新馬戦", test: (c) => c.head.raceClass === "新馬" })
  add({ id: "class_maiden", label: "未勝利", test: (c) => c.head.raceClass === "未勝利" })
  add({ id: "class_1win", label: "1勝クラス", test: (c) => c.head.raceClass === "1勝" })
  add({ id: "class_2win", label: "2勝クラス", test: (c) => c.head.raceClass === "2勝" })
  add({ id: "class_3win", label: "3勝クラス", test: (c) => c.head.raceClass === "3勝" })
  add({ id: "class_open", label: "OP以上", test: (c) => c.head.raceClass === "OP" || c.head.raceClass === "重賞" })
  add({ id: "dir_r", label: "右回り", test: (c) => c.head.direction === "右" })
  add({ id: "dir_l", label: "左回り", test: (c) => c.head.direction === "左" })
  add({ id: "sex_m", label: "牡馬", test: (c) => c.entry.sex === "牡" })
  add({ id: "sex_f", label: "牝馬", test: (c) => c.entry.sex === "牝" })
  add({ id: "age3", label: "3歳", test: (c) => c.entry.age === 3 })
  add({ id: "age4p", label: "4歳以上", test: (c) => c.entry.age >= 4 })
  add({ id: "farm_north", label: "生産ノーザンファーム", test: (c) => c.entry.farm.includes("ノーザン") })
  add({ id: "farm_shadai", label: "生産社台", test: (c) => c.entry.farm.includes("社台") })
  add({
    id: "nick_sunday_king",
    label: "ニックス：サンデー系×キングカメハメハ系",
    test: (c) => c.entry.sireLine === "サンデー系" && c.entry.broodmareSireLine === "キングカメハメハ系",
  })
  add({
    id: "nick_kingman_king",
    label: "ニックス：キングマンボ系×キングカメハメハ系",
    test: (c) => String(c.entry.sireLine) === "キングマンボ系" && c.entry.broodmareSireLine === "キングカメハメハ系",
  })
  add({
    id: "month_winter",
    label: "開催1-2月（冬）",
    test: (c) => {
      const m = monthOf(c.head.date)
      return m === 1 || m === 2
    },
  })
  add({
    id: "month_summer",
    label: "開催7-8月（夏）",
    test: (c) => {
      const m = monthOf(c.head.date)
      return m === 7 || m === 8
    },
  })
  add({
    id: "month_spring",
    label: "開催4-6月",
    test: (c) => {
      const m = monthOf(c.head.date)
      return m >= 4 && m <= 6
    },
  })
  add({ id: "field_small", label: "少頭数10頭以下", test: (c) => c.head.fieldSize <= 10 })
  add({ id: "field_large", label: "多頭数14頭以上", test: (c) => c.head.fieldSize >= 14 })

  return atoms
}
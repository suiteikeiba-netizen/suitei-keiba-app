import { directionLabel, loopLabel, recordLabel, type BreakdownRow } from "@/lib/stats"
import { formatBestTime, formatFinishTime } from "@/lib/time"
import { prevFinishLabel, type RaceEntry } from "@/lib/types"

function cell(value: string | number | null | undefined) {
  const text = value === null || value === undefined ? "" : String(value)
  if (/[",\r\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`
  return text
}

export function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]) {
  const body = rows.map((row) => row.map(cell).join(",")).join("\r\n")
  const blob = new Blob([`\uFEFF${body}`], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

function rate(value: number) {
  return value.toFixed(1)
}

export function downloadRaceCsv(entries: RaceEntry[]) {
  const rows: (string | number | null)[][] = [
    [
      "日付",
      "レース名",
      "馬名",
      "競馬場",
      "種別",
      "距離",
      "回り",
      "内外",
      "開催コース",
      "開催日目",
      "クラス",
      "頭数",
      "馬場",
      "クッション",
      "前半3F",
      "上がり3F",
      "ペース",
      "PCI",
      "PCI3",
      "RPCI",
      "脚質",
      "枠",
      "父",
      "父系統",
      "母父",
      "母父系統",
      "生産牧場",
      "性別",
      "馬齢",
      "馬体重",
      "馬体重増減",
      "前走着順",
      "走破タイム",
      "同コース持ちタイム",
      "前走着差",
      "前走着差表記",
      "ローテ",
      "レース間隔",
      "スピード指数",
      "騎手",
      "乗り替わり",
      "継続回数",
      "調教師",
      "所属",
      "馬主",
      "単勝人気",
      "着順",
      "単勝オッズ",
      "複勝オッズ",
    ],
  ]
  for (const entry of entries) {
    rows.push([
      entry.date,
      entry.raceName,
      entry.horse,
      entry.venue,
      entry.surface,
      entry.distance,
      directionLabel(entry.direction),
      loopLabel(entry.loop),
      entry.courseCode,
      entry.meetingDay,
      entry.raceClass,
      entry.fieldSize,
      entry.trackCondition,
      entry.cushion,
      entry.first3f,
      entry.last3f,
      entry.lapType,
      entry.pci,
      entry.pci3,
      entry.rpci,
      entry.runningStyle,
      entry.gate,
      entry.sire,
      entry.sireLine,
      entry.broodmareSire,
      entry.broodmareSireLine,
      entry.farm,
      entry.sex,
      entry.age,
      entry.bodyWeight,
      entry.weightDiff,
      prevFinishLabel(entry.prevFinish),
      formatFinishTime(entry.finishTimeSec),
      formatBestTime(entry.bestCourseTimeSec, entry.bestCourseGoing),
      entry.prevMarginSec,
      entry.prevMarginLabel,
      entry.distanceChange,
      entry.interval,
      entry.speedIndex,
      entry.jockey,
      entry.jockeyChange === "あり" ? "乗り替わりあり" : "継続騎乗",
      entry.rideStreak,
      entry.trainer,
      entry.center,
      entry.owner,
      entry.popularity,
      entry.finish,
      entry.winOdds,
      entry.placeOdds,
    ])
  }
  downloadCsv("suitei-entries.csv", rows)
}

export function downloadRankingCsv(rowsIn: BreakdownRow[]) {
  const rows: (string | number)[][] = [
    ["項目", "内訳", "レース数", "着度数", "勝率", "連対率", "複勝率", "単勝回収率", "複勝回収率"],
  ]
  for (const row of rowsIn) {
    rows.push([
      row.primary,
      row.secondary,
      row.summary.starts,
      recordLabel(row.summary),
      rate(row.summary.winRate),
      rate(row.summary.exactaRate),
      rate(row.summary.showRate),
      rate(row.summary.winRoi),
      rate(row.summary.placeRoi),
    ])
  }
  downloadCsv("suitei-ranking.csv", rows)
}

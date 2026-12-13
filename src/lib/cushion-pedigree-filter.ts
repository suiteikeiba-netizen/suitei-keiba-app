/**
 * 本州8場・芝限定 絶対クッション値血統フィルター（独立判定モジュール）。
 *
 * 現行モーダル15軸（evaluateModal15Axes）・エンジンA/Bの点数計算・◎○▲☆△×印選出・
 * 危険人気馬判定には一切合算せず、完全に独立した芝専用フィルターとして機能する。
 *
 * 厳密PIT OOS統計（65,970走）の実測結果に基づき、洋芝バイアスのある札幌・函館を除外し、
 * 本州8場（東京・中山・京都・阪神・中京・新潟・福島・小倉）の絶対クッション値3区分で
 * 好相性馬（単勝91.6%〜116.0%ゾーン）および不適地雷馬（単勝12.7%〜48.1%ゾーン）を判定する。
 */

import { sameJockeyName } from "@/lib/jockey-name"
import { summarize } from "@/lib/stats"
import type { RaceEntry } from "@/lib/types"
import type { UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

export const HONSHU_TURF_VENUES = new Set([
  "東京",
  "中山",
  "京都",
  "阪神",
  "中京",
  "新潟",
  "福島",
  "小倉",
])

/** 洋芝バイアス（良馬場でも95〜98%が8.2以下）のため絶対クッション値判定から除外する2場 */
export const EXCLUDED_WESTERN_TURF_VENUES = new Set(["札幌", "函館"])

export const CUSHION_HARD_MIN = 9.8
export const CUSHION_SOFT_MAX = 8.7
export const CUSHION_FILTER_MIN_STARTS = 10
export const CUSHION_HOT_POINTS = 3 as const
export const CUSHION_COLD_POINTS = -4 as const
export const CUSHION_KENKON_MIN_POP = 7
export const CUSHION_KENKON_MIN_ODDS = 10
export const CUSHION_KENKON_MAX_ODDS = 100
export const CUSHION_KENKON_TAG = "【本州芝・クッション血統好相性合致】" as const

export type CushionBandKey = "hard" | "standard" | "soft"

export type CushionPedigreeAxisItem = {
  axis: "種牡馬×クッション帯" | "母父系統×クッション帯" | "系統ニックス×クッション帯" | "騎手×クッション帯"
  bucket: string
  starts: number
  winRoi: number
  placeRoi: number
  points: 3 | -4
  kind: "hot" | "cold"
  label: string
}

export type CushionPedigreeSummary = {
  /** 本州8場・芝・新馬/障害除外・当日クッション値ありの対象レースか */
  eligible: boolean
  /** 対象外理由（札幌・函館除外、未取得など） */
  skipReason: string
  /** 当日クッション実測値 */
  cushionValue: number | null
  /** 絶対クッション帯キー */
  bandKey: CushionBandKey | null
  /** 絶対クッション帯ラベル */
  bandLabel: string
  /** 4軸のHot数 */
  hotCount: number
  /** 4軸のCold数 */
  coldCount: number
  /** 強好相性（母父系統Hot ／ 系統ニックスHot ／ 芝厳選血統6軸特注×種牡馬クッションHot、かつCold 0軸） */
  isStrongGood: boolean
  /** クッション血統好相性（強好相性 または 種牡馬クッションHot、かつCold 0軸） */
  isCushionPedigreeGood: boolean
  /** クッション不適注意（種牡馬×クッション帯 または 騎手×クッション帯 が Cold -4） */
  isCushionMine: boolean
  /** 4軸の該当明細 */
  items: CushionPedigreeAxisItem[]
  /** 画面・乾坤一擲表示用の要約テキスト */
  detailText: string
}

function named(value: string | null | undefined): string {
  const text = (value ?? "").trim()
  return text && text !== "不明" ? text : ""
}

function compactHorseKey(value: string): string {
  return named(value).replace(/[\s\u3000]+/g, "")
}

function isMaidenOrJump(race: Pick<UpcomingRace, "surface" | "raceName" | "raceCondition">): boolean {
  if (race.surface === "障害") return true
  const text = `${race.raceCondition ?? ""} ${race.raceName}`
  return text.includes("障害") || text.includes("ジャンプ") || text.includes("新馬") || text.includes("メイクデビュー")
}

export function resolveAbsoluteCushionBand(cushionValue: number | null | undefined): {
  key: CushionBandKey | null
  label: string
} {
  if (cushionValue === null || cushionValue === undefined || !Number.isFinite(cushionValue)) {
    return { key: null, label: "" }
  }
  if (cushionValue >= CUSHION_HARD_MIN) {
    return { key: "hard", label: "硬め（9.8以上）" }
  }
  if (cushionValue <= CUSHION_SOFT_MAX) {
    return { key: "soft", label: "軟らかめ（8.7以下）" }
  }
  return { key: "standard", label: "標準（8.8〜9.7）" }
}

function resolveLineInfo(
  horse: UpcomingHorse,
  sire: string,
  pitEntries: readonly RaceEntry[]
): { sireLine: string; broodmareSireLine: string } {
  const targetHorse = compactHorseKey(horse.name)
  let sireLine = ""
  let broodmareSireLine = ""

  if (targetHorse) {
    for (let i = pitEntries.length - 1; i >= 0; i -= 1) {
      const entry = pitEntries[i]!
      if (compactHorseKey(entry.horse) !== targetHorse) continue
      if (!sireLine && entry.sireLine) sireLine = entry.sireLine
      if (!broodmareSireLine && entry.broodmareSireLine) broodmareSireLine = entry.broodmareSireLine
      if (sireLine && broodmareSireLine) break
    }
  }
  if (!sireLine && sire) {
    for (let i = pitEntries.length - 1; i >= 0; i -= 1) {
      const entry = pitEntries[i]!
      if (named(entry.sire) === sire && entry.sireLine) {
        sireLine = entry.sireLine
        break
      }
    }
  }
  return { sireLine, broodmareSireLine }
}

export function evaluateCushionPedigreeFilter(
  entries: readonly RaceEntry[],
  horse: UpcomingHorse,
  race: UpcomingRace,
  options?: { pedigreeTurfSpecial?: boolean }
): CushionPedigreeSummary {
  const band = resolveAbsoluteCushionBand(race.cushionValue)
  const makeEmpty = (skipReason: string): CushionPedigreeSummary => ({
    eligible: false,
    skipReason,
    cushionValue: race.cushionValue ?? null,
    bandKey: band.key,
    bandLabel: band.label,
    hotCount: 0,
    coldCount: 0,
    isStrongGood: false,
    isCushionPedigreeGood: false,
    isCushionMine: false,
    items: [],
    detailText: "",
  })

  if (horse.scratched) return makeEmpty("出走取消")
  if (race.surface !== "芝") return makeEmpty("芝レース限定")
  if (isMaidenOrJump(race)) return makeEmpty("新馬・障害除外")
  if (EXCLUDED_WESTERN_TURF_VENUES.has(race.venue) || !HONSHU_TURF_VENUES.has(race.venue)) {
    return makeEmpty("洋芝2場（札幌・函館）はバイアス除外")
  }
  if (band.key === null || race.cushionValue === null) {
    return makeEmpty("当日クッション値未取得")
  }

  const cutoffDate = race.meetingDate ? race.meetingDate.slice(0, 10) : ""
  const pitTurf = entries.filter(
    (entry) =>
      entry.finish > 0 &&
      entry.surface === "芝" &&
      HONSHU_TURF_VENUES.has(entry.venue) &&
      entry.cushion !== null &&
      Number.isFinite(entry.cushion) &&
      (!cutoffDate || !entry.date || entry.date.slice(0, 10) < cutoffDate)
  )
  const sameBandRows = pitTurf.filter((entry) => resolveAbsoluteCushionBand(entry.cushion).key === band.key)
  if (sameBandRows.length === 0) {
    return {
      ...makeEmpty(""),
      eligible: true,
    }
  }

  const sire = named(horse.sire)
  const jockey = named(horse.jockey)
  const { sireLine, broodmareSireLine } = resolveLineInfo(horse, sire, entries)
  const lineNick = sireLine && broodmareSireLine ? `${sireLine}×${broodmareSireLine}` : ""

  type AxisDef = {
    axis: CushionPedigreeAxisItem["axis"]
    bucket: string
    rows: RaceEntry[]
  }
  const defs: AxisDef[] = []
  if (sire) {
    defs.push({
      axis: "種牡馬×クッション帯",
      bucket: `${sire}・${band.label}`,
      rows: sameBandRows.filter((entry) => named(entry.sire) === sire),
    })
  }
  if (broodmareSireLine) {
    defs.push({
      axis: "母父系統×クッション帯",
      bucket: `${broodmareSireLine}・${band.label}`,
      rows: sameBandRows.filter((entry) => entry.broodmareSireLine === broodmareSireLine),
    })
  }
  if (lineNick) {
    defs.push({
      axis: "系統ニックス×クッション帯",
      bucket: `${lineNick}・${band.label}`,
      rows: sameBandRows.filter((entry) => `${entry.sireLine}×${entry.broodmareSireLine}` === lineNick),
    })
  }
  if (jockey) {
    defs.push({
      axis: "騎手×クッション帯",
      bucket: `${jockey}・${band.label}`,
      rows: sameBandRows.filter((entry) => sameJockeyName(entry.jockey, jockey)),
    })
  }

  const items: CushionPedigreeAxisItem[] = []
  let hotCount = 0
  let coldCount = 0
  let sireHot = false
  let sireCold = false
  let bmsLineHot = false
  let lineNickHot = false
  let jockeyCold = false

  for (const def of defs) {
    if (def.rows.length < CUSHION_FILTER_MIN_STARTS) continue
    const stats = summarize(def.rows)
    if (stats.starts < CUSHION_FILTER_MIN_STARTS) continue
    const winRoi = Math.round(stats.winRoi)
    const placeRoi = Math.round(stats.placeRoi)

    if (stats.winRoi >= 100 || stats.placeRoi >= 100) {
      hotCount += 1
      if (def.axis === "種牡馬×クッション帯") sireHot = true
      if (def.axis === "母父系統×クッション帯") bmsLineHot = true
      if (def.axis === "系統ニックス×クッション帯") lineNickHot = true
      const metricText = stats.winRoi >= stats.placeRoi ? `単回収${winRoi}%` : `複回収${placeRoi}%`
      items.push({
        axis: def.axis,
        bucket: def.bucket,
        starts: stats.starts,
        winRoi,
        placeRoi,
        points: CUSHION_HOT_POINTS,
        kind: "hot",
        label: `${def.axis}（${def.bucket}・${metricText}・${stats.starts}走）`,
      })
    } else if (stats.winRoi <= 50 && stats.placeRoi <= 50) {
      coldCount += 1
      if (def.axis === "種牡馬×クッション帯") sireCold = true
      if (def.axis === "騎手×クッション帯") jockeyCold = true
      const avg = Math.round((stats.winRoi + stats.placeRoi) / 2)
      items.push({
        axis: def.axis,
        bucket: def.bucket,
        starts: stats.starts,
        winRoi,
        placeRoi,
        points: CUSHION_COLD_POINTS,
        kind: "cold",
        label: `${def.axis}（${def.bucket}・単複${avg}%・${stats.starts}走）`,
      })
    }
  }

  const isCushionMine = sireCold || jockeyCold
  const isStrongGood =
    coldCount === 0 &&
    (bmsLineHot || lineNickHot || (Boolean(options?.pedigreeTurfSpecial) && sireHot))
  const isCushionPedigreeGood = coldCount === 0 && (isStrongGood || sireHot)
  const detailText = items.map((item) => item.label).join(" ／ ")

  return {
    eligible: true,
    skipReason: "",
    cushionValue: race.cushionValue,
    bandKey: band.key,
    bandLabel: band.label,
    hotCount,
    coldCount,
    isStrongGood,
    isCushionPedigreeGood,
    isCushionMine,
    items,
    detailText,
  }
}

export function formatCushionPedigreeBadge(
  summary: CushionPedigreeSummary | null | undefined
): { label: string; tone: "good" | "strong" | "mine" } | null {
  if (!summary || !summary.eligible) return null
  if (summary.isCushionMine) {
    return { label: "クッション不適注意", tone: "mine" }
  }
  if (!summary.isCushionPedigreeGood) return null
  const label =
    summary.bandKey === "hard"
      ? "硬馬場血統好相性"
      : summary.bandKey === "soft"
        ? "軟馬場血統好相性"
        : "クッション血統好相性"
  return { label, tone: summary.isStrongGood ? "strong" : "good" }
}

/**
 * 乾坤一擲（穴馬）優先組み込み判定（本州8場・芝限定）。
 * 7番人気以下・単勝10.0〜99.9倍・非危険人気馬・非クッション不適注意・クッション血統好相性。
 */
export function isCushionKenkonPriorityHit(
  summary: CushionPedigreeSummary | null | undefined,
  horse: Pick<UpcomingHorse, "popularity" | "winOdds" | "scratched">,
  dangerPopular: boolean
): boolean {
  if (!summary || !summary.eligible) return false
  if (horse.scratched || dangerPopular) return false
  if (summary.isCushionMine || !summary.isCushionPedigreeGood) return false
  if (!Number.isFinite(horse.popularity) || horse.popularity < CUSHION_KENKON_MIN_POP) return false
  if (
    !Number.isFinite(horse.winOdds) ||
    horse.winOdds < CUSHION_KENKON_MIN_ODDS ||
    horse.winOdds >= CUSHION_KENKON_MAX_ODDS
  ) {
    return false
  }
  return true
}

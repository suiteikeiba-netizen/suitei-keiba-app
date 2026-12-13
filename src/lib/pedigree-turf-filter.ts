/**
 * 芝レース限定・厳選血統6軸（独立フィルター）モジュール。
 *
 * 現行モーダル15軸（evaluateModal15Axes）・エンジンA/Bの点数計算・◎○▲☆△×の印選出・
 * 危険人気馬判定には一切合算せず、完全に独立した芝専用フィルターとして機能する。
 *
 * 厳密PIT（対象レース発走日より前の確定データのみ集計）・最低10走足切り・+3点/-4点基準。
 */

import { summarize } from "@/lib/stats"
import type { RaceEntry } from "@/lib/types"
import type { UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

export const PEDIGREE_TURF_TOTAL_AXES = 6
export const PEDIGREE_TURF_HOT_POINTS = 3 as const
export const PEDIGREE_TURF_COLD_POINTS = -4 as const
export const PEDIGREE_TURF_MIN_STARTS = 10
export const PEDIGREE_TURF_SPECIAL_MIN_SCORE = 6

const FOCUS_TURF_VENUES = new Set(["京都", "阪神", "札幌"])
const VALID_STYLES = new Set(["逃げ", "先行", "差し", "追込"])

export type PedigreeTurfAxisItem = {
  axis: string
  bucket: string
  starts: number
  winRoi: number
  placeRoi: number
  points: 3 | -4
  kind: "hot" | "cold"
  label: string
}

export type PedigreeTurfSummary = {
  /** 芝レースかつ新馬戦・障害戦除外の対象レースか */
  eligible: boolean
  /** 厳選血統6軸の純粋合計点（+3点/-4点） */
  pureScore: number
  /** 狙い目（単複いずれか100%以上）該当数 */
  hotCount: number
  /** 注意（単複とも50%以下）該当数 */
  coldCount: number
  /** 最低10走以上を通過した判定有効軸数（最大6） */
  validAxesCount: number
  /** 芝・厳選血統特注（芝レース かつ +6点以上 かつ 注意0軸） */
  isSpecial: boolean
  /** 京都・阪神・札幌の芝か */
  isFocusVenue: boolean
  /** 芝の道悪（稍重・重・不良）か */
  isBadTrack: boolean
  /** 特定場（京都・阪神・札幌）または道悪ブースト対象か */
  isVenueOrGoingBoost: boolean
  /** 激熱穴合致（芝血統特注 × 7番人気以下・単勝10.0〜99.9倍 × 15軸+6点以上または▲☆） */
  isSuperHole: boolean
  /** 判定時点の芝馬場区分（良 ／ 道悪） */
  trackConditionLabel: string
  /** 厳選血統6軸の該当明細（+3点 / -4点） */
  items: PedigreeTurfAxisItem[]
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

function resolveTurfGoing(race: Pick<UpcomingRace, "goingTurf" | "trackCondition">): "良" | "道悪" | "" {
  const raw = (race.goingTurf ?? "").trim() || (race.trackCondition ?? "").trim()
  if (raw === "良") return "良"
  if (raw === "稍重" || raw === "重" || raw === "不良") return "道悪"
  return ""
}

function entryGoing2(trackCondition: string): "良" | "道悪" | "" {
  const raw = (trackCondition ?? "").trim()
  if (raw === "良") return "良"
  if (raw === "稍重" || raw === "重" || raw === "不良") return "道悪"
  return ""
}

function distChange5FromDiff(diff: number): string {
  if (diff >= 400) return "大幅延長"
  if (diff > 0) return "延長"
  if (diff === 0) return "同距離"
  if (diff <= -400) return "大幅短縮"
  return "短縮"
}

function targetDistChange5(horse: Pick<UpcomingHorse, "prevDistance" | "distanceChange" | "prevFinish">, raceDistance: number): string {
  if (horse.prevFinish === null) return ""
  if (typeof horse.prevDistance === "number" && Number.isFinite(horse.prevDistance) && horse.prevDistance > 0 && raceDistance > 0) {
    return distChange5FromDiff(raceDistance - horse.prevDistance)
  }
  const dc = (horse.distanceChange ?? "").trim()
  if (dc === "同距離") return "同距離"
  if (dc === "距離延長") return "延長"
  if (dc === "距離短縮") return "短縮"
  return ""
}

function targetPrevStyle(horse: Pick<UpcomingHorse, "runningStyle" | "prevFinish">): string {
  if (horse.prevFinish === null) return ""
  const s = (horse.runningStyle ?? "").trim()
  return VALID_STYLES.has(s) ? s : ""
}

function resolveBroodmareSire(horse: Pick<UpcomingHorse, "name">, entries: RaceEntry[]): string {
  const key = compactHorseKey(horse.name)
  if (!key) return ""
  for (const entry of entries) {
    if (compactHorseKey(entry.horse) !== key) continue
    const bms = named(entry.broodmareSire)
    if (bms) return bms
  }
  return ""
}

/**
 * 過去走リストから各出走IDに対する「前走距離差5区分」「前走脚質」を厳密PITで復元する。
 * 同一馬の過去走がentries内に存在しない場合は、距離変更はentry.distanceChangeにフォールバックし、
 * 前走脚質は未復元としてリークを防止する。
 */
function buildEntryPrevFeatures(pitEntries: RaceEntry[]): {
  dist5ById: Map<string, string>
  prevStyleById: Map<string, string>
} {
  const dist5ById = new Map<string, string>()
  const prevStyleById = new Map<string, string>()
  const byHorse = new Map<string, RaceEntry[]>()

  for (const entry of pitEntries) {
    const hKey = compactHorseKey(entry.horse)
    if (!hKey) continue
    const list = byHorse.get(hKey)
    if (list) list.push(entry)
    else byHorse.set(hKey, [entry])
  }

  for (const list of byHorse.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    for (let i = 0; i < list.length; i += 1) {
      const cur = list[i]!
      if (i > 0) {
        const prev = list[i - 1]!
        if (prev.distance > 0 && cur.distance > 0) {
          dist5ById.set(cur.id, distChange5FromDiff(cur.distance - prev.distance))
        }
        const ps = (prev.runningStyle ?? "").trim()
        if (VALID_STYLES.has(ps)) {
          prevStyleById.set(cur.id, ps)
        }
      }
      if (!dist5ById.has(cur.id)) {
        const dc = (cur.distanceChange ?? "").trim()
        if (dc === "同距離") dist5ById.set(cur.id, "同距離")
        else if (dc === "距離延長") dist5ById.set(cur.id, "延長")
        else if (dc === "距離短縮") dist5ById.set(cur.id, "短縮")
      }
    }
  }

  return { dist5ById, prevStyleById }
}

export function emptyPedigreeTurfSummary(eligible = false): PedigreeTurfSummary {
  return {
    eligible,
    pureScore: 0,
    hotCount: 0,
    coldCount: 0,
    validAxesCount: 0,
    isSpecial: false,
    isFocusVenue: false,
    isBadTrack: false,
    isVenueOrGoingBoost: false,
    isSuperHole: false,
    trackConditionLabel: "",
    items: [],
  }
}

/**
 * 激熱穴合致の動的判定（ロック後オッズ・▲☆印確定後の再評価にも対応）。
 */
export function isPedigreeTurfSuperHole(
  summary: Pick<PedigreeTurfSummary, "eligible" | "isSpecial"> | null | undefined,
  horse: Pick<UpcomingHorse, "popularity" | "winOdds">,
  modal15PureScore: number,
  isEngineBMark: boolean
): boolean {
  if (!summary || !summary.eligible || !summary.isSpecial) return false
  const oddsOk = Number.isFinite(horse.winOdds) && horse.winOdds >= 10 && horse.winOdds < 100
  const popOk = Number.isFinite(horse.popularity) && (horse.popularity === 0 ? oddsOk : horse.popularity >= 7)
  if (!oddsOk || !popOk) return false
  return modal15PureScore >= 6 || isEngineBMark
}

/**
 * 出走表・詳細モーダル用の独立バッジ表記。
 */
export function formatPedigreeTurfBadge(
  summary: Pick<PedigreeTurfSummary, "eligible" | "isSpecial" | "pureScore" | "coldCount"> | null | undefined,
  superHole = false
): string {
  if (!summary || !summary.eligible || !summary.isSpecial) return ""
  const pts = summary.pureScore >= 0 ? `+${summary.pureScore}` : `${summary.pureScore}`
  if (superHole) return `芝血統特注・激熱穴（${pts}点・注意0）`
  return `芝血統特注（${pts}点・注意0）`
}

/**
 * 芝レース限定・厳選血統6軸の厳密PIT評価。
 */
export function evaluatePedigreeTurf6Axes(
  entries: RaceEntry[],
  horse: UpcomingHorse,
  race: UpcomingRace,
  options?: { modal15PureScore?: number; isEngineBMark?: boolean }
): PedigreeTurfSummary {
  if (horse.scratched || race.surface !== "芝" || isMaidenOrJump(race)) {
    return emptyPedigreeTurfSummary(false)
  }

  const going2 = resolveTurfGoing(race)
  const isFocusVenue = FOCUS_TURF_VENUES.has(race.venue)
  const isBadTrack = going2 === "道悪"
  const trackConditionLabel = going2 === "道悪" ? "道悪（稍重・重・不良）" : going2 === "良" ? "良" : ""

  if (entries.length === 0) {
    return {
      ...emptyPedigreeTurfSummary(true),
      isFocusVenue,
      isBadTrack,
      isVenueOrGoingBoost: isFocusVenue || isBadTrack,
      trackConditionLabel,
    }
  }

  const cutoffDate = race.meetingDate ? race.meetingDate.slice(0, 10) : ""
  const pitEntries = entries.filter(
    (entry) =>
      entry.finish > 0 &&
      entry.surface !== "障害" &&
      (!cutoffDate || !entry.date || entry.date.slice(0, 10) < cutoffDate)
  )
  if (pitEntries.length === 0) {
    return {
      ...emptyPedigreeTurfSummary(true),
      isFocusVenue,
      isBadTrack,
      isVenueOrGoingBoost: isFocusVenue || isBadTrack,
      trackConditionLabel,
    }
  }

  const { dist5ById, prevStyleById } = buildEntryPrevFeatures(pitEntries)

  const courseLabel = `${race.venue}${race.surface}${race.distance}m`
  const exactCourseRows = pitEntries.filter(
    (entry) => entry.venue === race.venue && entry.surface === race.surface && entry.distance === race.distance
  )

  const sire = named(horse.sire)
  const broodmare = resolveBroodmareSire(horse, pitEntries)
  const dist5 = targetDistChange5(horse, race.distance)
  const prevStyle = targetPrevStyle(horse)

  const sireRows = sire ? pitEntries.filter((entry) => named(entry.sire) === sire) : []
  const bmsRows = broodmare ? pitEntries.filter((entry) => named(entry.broodmareSire) === broodmare) : []

  type AxisCheck = { axis: string; bucket: string; rows: RaceEntry[] }
  const checks: AxisCheck[] = []

  // 1. 種牡馬×コース
  if (sire) {
    checks.push({
      axis: "種牡馬×コース",
      bucket: `${sire}・${courseLabel}`,
      rows: exactCourseRows.filter((entry) => named(entry.sire) === sire),
    })
  }
  // 2. 母父×コース
  if (broodmare) {
    checks.push({
      axis: "母父×コース",
      bucket: `${broodmare}・${courseLabel}`,
      rows: exactCourseRows.filter((entry) => named(entry.broodmareSire) === broodmare),
    })
  }
  // 3. 種牡馬×距離変更（5区分）
  if (sire && dist5) {
    checks.push({
      axis: "種牡馬×距離変更",
      bucket: `${sire}・${dist5}`,
      rows: sireRows.filter((entry) => dist5ById.get(entry.id) === dist5),
    })
  }
  // 4. 母父×距離変更（5区分）
  if (broodmare && dist5) {
    checks.push({
      axis: "母父×距離変更",
      bucket: `${broodmare}・${dist5}`,
      rows: bmsRows.filter((entry) => dist5ById.get(entry.id) === dist5),
    })
  }
  // 5. 種牡馬×前走脚質（4区分）
  if (sire && prevStyle) {
    checks.push({
      axis: "種牡馬×前走脚質",
      bucket: `${sire}・前走${prevStyle}`,
      rows: sireRows.filter((entry) => prevStyleById.get(entry.id) === prevStyle),
    })
  }
  // 6. 種牡馬×馬場状態（2区分：良 vs 道悪）
  if (sire && going2) {
    checks.push({
      axis: "種牡馬×馬場状態",
      bucket: `${sire}・${going2 === "道悪" ? "道悪（稍重〜不良）" : "良"}`,
      rows: sireRows.filter((entry) => entryGoing2(entry.trackCondition) === going2),
    })
  }

  const items: PedigreeTurfAxisItem[] = []
  let hotCount = 0
  let coldCount = 0
  let validAxesCount = 0

  for (const check of checks) {
    if (check.rows.length < PEDIGREE_TURF_MIN_STARTS) continue
    const summary = summarize(check.rows)
    if (summary.starts < PEDIGREE_TURF_MIN_STARTS) continue
    validAxesCount += 1
    const winRoi = Math.round(summary.winRoi)
    const placeRoi = Math.round(summary.placeRoi)

    if (summary.winRoi >= 100 || summary.placeRoi >= 100) {
      hotCount += 1
      const metricText = summary.winRoi >= summary.placeRoi ? `単回収${winRoi}%` : `複回収${placeRoi}%`
      items.push({
        axis: check.axis,
        bucket: check.bucket,
        starts: summary.starts,
        winRoi,
        placeRoi,
        points: PEDIGREE_TURF_HOT_POINTS,
        kind: "hot",
        label: `${check.axis}（${check.bucket}・${metricText}・${summary.starts}走）`,
      })
    } else if (summary.winRoi <= 50 && summary.placeRoi <= 50) {
      coldCount += 1
      const avg = Math.round((summary.winRoi + summary.placeRoi) / 2)
      items.push({
        axis: check.axis,
        bucket: check.bucket,
        starts: summary.starts,
        winRoi,
        placeRoi,
        points: PEDIGREE_TURF_COLD_POINTS,
        kind: "cold",
        label: `${check.axis}（${check.bucket}・単複${avg}%・${summary.starts}走）`,
      })
    }
  }

  const pureScore = hotCount * PEDIGREE_TURF_HOT_POINTS + coldCount * PEDIGREE_TURF_COLD_POINTS
  const isSpecial = pureScore >= PEDIGREE_TURF_SPECIAL_MIN_SCORE && coldCount === 0
  const baseSummary: PedigreeTurfSummary = {
    eligible: true,
    pureScore,
    hotCount,
    coldCount,
    validAxesCount,
    isSpecial,
    isFocusVenue,
    isBadTrack,
    isVenueOrGoingBoost: isFocusVenue || isBadTrack,
    isSuperHole: false,
    trackConditionLabel,
    items,
  }
  baseSummary.isSuperHole = isPedigreeTurfSuperHole(
    baseSummary,
    horse,
    options?.modal15PureScore ?? 0,
    options?.isEngineBMark ?? false
  )

  return baseSummary
}

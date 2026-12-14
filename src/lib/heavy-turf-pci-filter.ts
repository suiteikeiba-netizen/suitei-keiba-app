// [LOCKED CORE LOGIC] 本州8場・芝道悪 消耗戦耐性（PCI）独立フィルターの心臓部。UI修正時の変更厳禁。
/**
 * 独立お宝フィルター「本州8場・芝道悪 消耗戦耐性（PCI）フィルター」（厳密PIT・独立判定モジュール）。
 *
 * 現行モーダル15軸・エンジンA/Bの基礎スコア算出・◎○▲☆△×印選出ロジック・
 * 危険人気馬判定・既存お宝フィルターには一切影響を与えない完全独立レイヤー。
 *
 * OOS厳密PIT検証（504パターン探索 / 2025〜2026年）で実証された構造的エッジ：
 *   1. 本州8場（東京・中山・京都・阪神・中京・新潟・福島・小倉）の芝・道悪（稍重・重・不良）
 *      × 厳密PIT近3走平均 PCI < 50.0（有効走数2走以上）
 *      （N=1,995走 / 単勝回収率 119.4%・複勝回収率 90.0% / 2025年 119.0%・2026年 119.8%）
 *   2. 超お宝ゾーン連動（エンジンB ▲/☆ × 純粋15軸+6点以上・注意0軸 × 7番人気以下 10.0〜99.9倍）
 *      （単勝回収率 153.7%・複勝回収率 101.8% / 2025年 137.2%・2026年 172.8%）
 */

import { pciValue } from "@/lib/time"
import type { RaceEntry } from "@/lib/types"
import type { UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

export const HEAVY_TURF_PCI_BADGE_LABEL = "道悪消耗戦特注" as const
export const HEAVY_TURF_PCI_KENKON_TAG = "【道悪消耗戦特注合致】" as const

/** 対象：本州8場のみ（札幌・函館の洋芝2場は除外） */
export const HEAVY_TURF_PCI_HONSHU_VENUES = new Set([
  "東京",
  "中山",
  "京都",
  "阪神",
  "中京",
  "新潟",
  "福島",
  "小倉",
])

/** 対象馬場：道悪（稍重・重・不良）のみ（良馬場は除外） */
export const HEAVY_TURF_PCI_BAD_GOINGS = new Set(["稍重", "重", "不良"])

export const HEAVY_TURF_PCI_MAX_AVG3 = 50.0
export const HEAVY_TURF_PCI_MIN_VALID_RUNS = 2
export const HEAVY_TURF_PCI_MAX_RECENT_RUNS = 3
export const HEAVY_TURF_PCI_MIN_POP = 7
export const HEAVY_TURF_PCI_MIN_ODDS = 10
export const HEAVY_TURF_PCI_MAX_ODDS = 100
export const HEAVY_TURF_PCI_MIN_MODAL15_SCORE = 6

export type HeavyTurfPciModal15Input = {
  pureScore: number
  hotCount: number
  coldCount: number
}

export type HeavyTurfPciSummary = {
  /** 本州8場・芝・非新馬・非障害かつ道悪（稍重・重・不良）の対象レースか */
  eligible: boolean
  /** 判定に使用した芝馬場状態（稍重・重・不良・良など） */
  going: string
  /** 厳密PITで算出した直近最大3走の平均PCI（小数第1位丸め） */
  recentPciAvg3: number | null
  /** 直近最大3走のうち有効PCIを持っていた走数 */
  validRuns: number
  /** 発動条件（本州8場・芝道悪 × 有効2走以上 × 近3走平均PCI < 50.0）を満たすか */
  isMatch: boolean
  /** 超お宝ゾーン用のモーダル15軸条件（純粋15軸 >= +6点 かつ 注意0軸）を満たすか */
  passesModal15: boolean
  /** モーダル・乾坤一擲表示用の根拠テキスト */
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

function resolveTurfGoing(race: Pick<UpcomingRace, "surface" | "goingTurf" | "trackCondition">): string {
  if (race.surface !== "芝") return ""
  return (race.goingTurf ?? race.trackCondition ?? "").trim()
}

function entryValidPci(entry: RaceEntry): number | null {
  if (typeof entry.pci === "number" && Number.isFinite(entry.pci) && entry.pci >= 15 && entry.pci <= 95) {
    return entry.pci
  }
  return pciValue(entry.finishTimeSec, entry.last3f, entry.distance)
}

/**
 * 厳密PITで対象馬の近3走平均PCIを算出し、本州8場・芝道悪 消耗戦耐性フィルターを評価する。
 * 対象レース開催日（race.meetingDate）より前の確定走のみを参照し、未来リークを完全に遮断する。
 */
export function evaluateHeavyTurfPciFilter(
  entries: readonly RaceEntry[],
  horse: Pick<UpcomingHorse, "name" | "scratched">,
  race: Pick<UpcomingRace, "venue" | "surface" | "meetingDate" | "raceName" | "raceCondition" | "goingTurf" | "trackCondition">,
  modal15: HeavyTurfPciModal15Input | null | undefined
): HeavyTurfPciSummary {
  const going = resolveTurfGoing(race)
  const eligible =
    !horse.scratched &&
    race.surface === "芝" &&
    !isMaidenOrJump(race) &&
    HEAVY_TURF_PCI_HONSHU_VENUES.has(race.venue.trim()) &&
    HEAVY_TURF_PCI_BAD_GOINGS.has(going)

  const passesModal15 = Boolean(
    modal15 && modal15.pureScore >= HEAVY_TURF_PCI_MIN_MODAL15_SCORE && modal15.coldCount === 0
  )

  if (!eligible) {
    return {
      eligible: false,
      going,
      recentPciAvg3: null,
      validRuns: 0,
      isMatch: false,
      passesModal15,
      detailText: "",
    }
  }

  const targetKey = compactHorseKey(horse.name)
  if (!targetKey || entries.length === 0) {
    return {
      eligible: true,
      going,
      recentPciAvg3: null,
      validRuns: 0,
      isMatch: false,
      passesModal15,
      detailText: "",
    }
  }

  const cutoffDate = (race.meetingDate ?? "").slice(0, 10)
  const past: Array<{ date: string; id: string; pci: number; dedupeKey: string }> = []

  for (const entry of entries) {
    if (!entry || entry.finish <= 0) continue
    if (compactHorseKey(entry.horse) !== targetKey) continue
    const eDate = (entry.date ?? "").slice(0, 10)
    if (cutoffDate.length === 10 && eDate.length === 10 && eDate >= cutoffDate) continue
    const pci = entryValidPci(entry)
    if (pci === null) continue
    past.push({
      date: eDate,
      id: entry.id ?? "",
      pci,
      dedupeKey: `${eDate}|${entry.venue}|${entry.distance}|${entry.finish}`,
    })
  }

  past.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))

  const seen = new Set<string>()
  const recentPcis: number[] = []
  for (const row of past) {
    if (seen.has(row.dedupeKey)) continue
    seen.add(row.dedupeKey)
    recentPcis.push(row.pci)
    if (recentPcis.length >= HEAVY_TURF_PCI_MAX_RECENT_RUNS) break
  }

  const validRuns = recentPcis.length
  const recentPciAvg3 =
    validRuns > 0 ? Math.round((recentPcis.reduce((sum, v) => sum + v, 0) / validRuns) * 10) / 10 : null
  const isMatch =
    validRuns >= HEAVY_TURF_PCI_MIN_VALID_RUNS &&
    recentPciAvg3 !== null &&
    recentPciAvg3 < HEAVY_TURF_PCI_MAX_AVG3

  const detailText =
    isMatch && recentPciAvg3 !== null
      ? `本州8場・芝道悪（${going}）× 近${validRuns}走平均PCI ${recentPciAvg3.toFixed(1)}（<50.0）の消耗戦適性合致`
      : ""

  return {
    eligible: true,
    going,
    recentPciAvg3,
    validRuns,
    isMatch,
    passesModal15,
    detailText,
  }
}

/**
 * 超お宝ゾーン連動判定（乾坤一擲／穴特注の優先組み込み対象）：
 *   道悪消耗戦特注合致 × エンジンB（▲/☆）× 純粋15軸+6点以上・注意0軸 × 7番人気以下（10.0〜99.9倍）× 非危険人気馬
 */
export function isHeavyTurfPciSuperHoleHit(
  summary: HeavyTurfPciSummary | null | undefined,
  horse: Pick<UpcomingHorse, "popularity" | "winOdds" | "scratched">,
  mark: string | null | undefined,
  isDangerPopular = false
): boolean {
  if (!summary || !summary.isMatch || !summary.passesModal15) return false
  if (horse.scratched || isDangerPopular) return false
  if (mark !== "▲" && mark !== "☆") return false
  if (!Number.isFinite(horse.popularity) || horse.popularity < HEAVY_TURF_PCI_MIN_POP) return false
  if (
    !Number.isFinite(horse.winOdds) ||
    horse.winOdds < HEAVY_TURF_PCI_MIN_ODDS ||
    horse.winOdds >= HEAVY_TURF_PCI_MAX_ODDS
  ) {
    return false
  }
  return true
}

/** 出走表・モーダル用の「道悪消耗戦特注」バッジ表示判定。 */
export function formatHeavyTurfPciBadge(
  summary: HeavyTurfPciSummary | null | undefined,
  horse?: Pick<UpcomingHorse, "popularity" | "winOdds" | "scratched">,
  mark?: string | null,
  isDangerPopular = false
): { label: string; isSuperHole: boolean } | null {
  if (!summary || !summary.isMatch) return null
  const isSuperHole = horse ? isHeavyTurfPciSuperHoleHit(summary, horse, mark, isDangerPopular) : false
  return {
    label: HEAVY_TURF_PCI_BADGE_LABEL,
    isSuperHole,
  }
}

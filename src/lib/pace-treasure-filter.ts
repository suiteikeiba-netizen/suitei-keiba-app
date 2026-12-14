// [LOCKED CORE LOGIC] 展開お宝フィルター（単騎逃げ・ダート単騎逃げ・Hペース差し逆転）の心臓部。UI修正時の変更厳禁。
/**
 * 第6の独立お宝フィルター「展開お宝フィルター」（厳密PIT・独立判定モジュール）。
 *
 * 現行モーダル15軸・エンジンA/Bの基礎スコア算出・◎○▲☆△×印選出ロジック・
 * 危険人気馬判定・既存5大独立お宝フィルターには一切影響を与えない完全独立レイヤー。
 *
 * OOS厳密PIT検証（82,799走 / 2025〜2026年）で厳格基準を通過した3条件を統合：
 *   1. 単騎逃げ×中穴：前走逃げ馬が当該馬1頭のみ（esc === 1）× 7番人気以下（10.0〜99.9倍）
 *      （N=582走 / 単勝回収率 121.6% / 2025年 118.3%・2026年 125.3%）
 *   2. 厳密単騎逃げ×ダート：ダート戦限定で近3走逃げ実績馬が当該馬1頭のみ（nige3Count === 1）
 *      （N=326走 / 勝率 16.3% / 単勝回収率 121.9% / 2025年 140.4%・2026年 104.3%）
 *   3. Hペース激化×差し追込逆転：近3走逃げ実績馬3頭以上（nige3Count >= 3）× 差し・追込脚質
 *      × 近走上がり3F 1〜3位実績 × 7番人気以下（10.0〜99.9倍）
 *      （超お宝ゾーン連動時 N=130走 / 単勝回収率 134.4%・複勝回収率 106.2%）
 */

import type { RaceEntry } from "@/lib/types"
import { horseIdentityKey, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"

export const PACE_TREASURE_LONE_SPEED_LABEL = "単騎逃げ特注" as const
export const PACE_TREASURE_DIRT_LONE_SPEED_LABEL = "ダート単騎逃げ特注" as const
export const PACE_TREASURE_FAST_CLOSER_LABEL = "Hペース差し特注" as const
export const PACE_TREASURE_KENKON_TAG = "【展開特注合致】" as const

export const PACE_TREASURE_MIN_POP = 7
export const PACE_TREASURE_MIN_ODDS = 10
export const PACE_TREASURE_MAX_ODDS = 100
export const PACE_TREASURE_MIN_MODAL15_SCORE = 6
export const PACE_TREASURE_FAST_NIGE3_MIN = 3
export const PACE_TREASURE_MAX_LAST3F_RANK = 3

export type PaceTreasureKind = "dirt-lone-speed" | "lone-speed" | "fast-closer"

export type PaceTreasureModal15Input = {
  pureScore: number
  hotCount: number
  coldCount: number
}

export type PaceTreasureSummary = {
  /** 平地レースかつ新馬戦・障害戦除外の対象レースか */
  eligible: boolean
  /** レース内の前走逃げ馬頭数（厳密PIT） */
  prev1NigeCount: number
  /** レース内の近3走逃げ実績馬頭数（厳密PIT） */
  nige3Count: number
  /** 当該馬の直近3走以内での最良上がり3F順位（厳密PIT・同レース内順位） */
  bestRecentLast3fRank: number | null
  /** 条件1ベース：前走逃げ馬が当該馬1頭のみ（中穴オッズ帯はライブオッズで最終判定） */
  isLoneSpeedBase: boolean
  /** 条件2：ダート戦限定で近3走逃げ実績馬が当該馬1頭のみ */
  isDirtLoneSpeed: boolean
  /** 条件3ベース：近3走逃げ実績3頭以上 × 差し・追込 × 近走上がり3F 1〜3位（中穴オッズ帯はライブオッズで最終判定） */
  isFastCloserBase: boolean
  /** 超お宝ゾーン用のモーダル15軸条件（純粋15軸 >= +6点 かつ 注意0軸）を満たすか */
  passesModal15: boolean
}

export type PaceTreasureMatch = {
  kind: PaceTreasureKind
  label:
    | typeof PACE_TREASURE_DIRT_LONE_SPEED_LABEL
    | typeof PACE_TREASURE_LONE_SPEED_LABEL
    | typeof PACE_TREASURE_FAST_CLOSER_LABEL
  detailText: string
  isSuperHole: boolean
}

function compactHorseKey(value: string | null | undefined): string {
  return (value ?? "").replace(/[\s\u3000]+/g, "").trim()
}

function isMaidenOrJump(race: Pick<UpcomingRace, "surface" | "raceName" | "raceCondition">): boolean {
  if (race.surface === "障害") return true
  const text = `${race.raceCondition ?? ""} ${race.raceName}`
  return text.includes("障害") || text.includes("ジャンプ") || text.includes("新馬") || text.includes("メイクデビュー")
}

function isMidLongshot(horse: Pick<UpcomingHorse, "popularity" | "winOdds" | "scratched">): boolean {
  if (horse.scratched) return false
  if (!Number.isFinite(horse.popularity) || horse.popularity < PACE_TREASURE_MIN_POP) return false
  if (
    !Number.isFinite(horse.winOdds) ||
    horse.winOdds < PACE_TREASURE_MIN_ODDS ||
    horse.winOdds >= PACE_TREASURE_MAX_ODDS
  ) {
    return false
  }
  return true
}

function raceKeyOfEntry(entry: RaceEntry): string {
  const id = (entry.id ?? "").trim()
  const parts = id.split("-")
  if (parts.length >= 4) return parts.slice(0, 3).join("-")
  return `${(entry.date ?? "").slice(0, 10)}|${entry.venue}|${entry.distance}|${entry.raceName}`
}

/**
 * レース全頭分をまとめて厳密PIT評価し、horseIdentityKey -> PaceTreasureSummary のマップを返す。
 * 対象レース開催日（race.meetingDate）より前の確定走のみを参照し、未来リークを完全に遮断する。
 */
export function evaluateRacePaceTreasureFilter(
  entries: readonly RaceEntry[],
  race: Pick<UpcomingRace, "surface" | "meetingDate" | "raceName" | "raceCondition" | "horses">,
  modal15ByKey: ReadonlyMap<string, PaceTreasureModal15Input>
): Map<string, PaceTreasureSummary> {
  const result = new Map<string, PaceTreasureSummary>()
  const active = race.horses.filter((h) => !h.scratched)
  const eligible =
    (race.surface === "芝" || race.surface === "ダート") &&
    !isMaidenOrJump(race) &&
    active.length > 0

  if (!eligible) {
    for (const horse of race.horses) {
      const key = horseIdentityKey(horse)
      const m15 = modal15ByKey.get(key)
      result.set(key, {
        eligible: false,
        prev1NigeCount: 0,
        nige3Count: 0,
        bestRecentLast3fRank: null,
        isLoneSpeedBase: false,
        isDirtLoneSpeed: false,
        isFastCloserBase: false,
        passesModal15: Boolean(m15 && m15.pureScore >= PACE_TREASURE_MIN_MODAL15_SCORE && m15.coldCount === 0),
      })
    }
    return result
  }

  const cutoffDate = (race.meetingDate ?? "").slice(0, 10)
  const activeNameSet = new Set(active.map((h) => compactHorseKey(h.name)).filter(Boolean))

  // 厳密PIT: 過去確定走を馬別に集約しつつ、該当過去レースの上がり3F一覧も集計
  const pastByHorse = new Map<
    string,
    Array<{ date: string; id: string; raceKey: string; style: string; last3f: number | null; dedupeKey: string }>
  >()
  const neededRaceKeys = new Set<string>()

  for (const entry of entries) {
    if (!entry || entry.finish <= 0) continue
    const eDate = (entry.date ?? "").slice(0, 10)
    if (cutoffDate.length === 10 && eDate.length === 10 && eDate >= cutoffDate) continue
    const hKey = compactHorseKey(entry.horse)
    if (!hKey || !activeNameSet.has(hKey)) continue
    const rk = raceKeyOfEntry(entry)
    const l3 = typeof entry.last3f === "number" && Number.isFinite(entry.last3f) && entry.last3f > 20 && entry.last3f < 60
      ? entry.last3f
      : null
    const row = {
      date: eDate,
      id: entry.id ?? "",
      raceKey: rk,
      style: (entry.runningStyle ?? "").trim(),
      last3f: l3,
      dedupeKey: `${eDate}|${entry.venue}|${entry.distance}|${entry.finish}`,
    }
    const list = pastByHorse.get(hKey)
    if (list) list.push(row)
    else pastByHorse.set(hKey, [row])
  }

  // 各馬の直近最大3走を確定させ、上がり3F順位計算が必要な過去レースキーだけ収集
  const recent3ByHorse = new Map<
    string,
    Array<{ date: string; raceKey: string; style: string; last3f: number | null }>
  >()
  for (const [hKey, list] of pastByHorse.entries()) {
    list.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
    const seen = new Set<string>()
    const top3: Array<{ date: string; raceKey: string; style: string; last3f: number | null }> = []
    for (const row of list) {
      if (seen.has(row.dedupeKey)) continue
      seen.add(row.dedupeKey)
      top3.push({ date: row.date, raceKey: row.raceKey, style: row.style, last3f: row.last3f })
      if (row.last3f !== null) neededRaceKeys.add(row.raceKey)
      if (top3.length >= 3) break
    }
    recent3ByHorse.set(hKey, top3)
  }

  // 必要な過去レースの上がり3F分布を厳密PITで集計
  const last3fByRaceKey = new Map<string, number[]>()
  if (neededRaceKeys.size > 0) {
    for (const entry of entries) {
      if (!entry || entry.finish <= 0) continue
      const eDate = (entry.date ?? "").slice(0, 10)
      if (cutoffDate.length === 10 && eDate.length === 10 && eDate >= cutoffDate) continue
      const rk = raceKeyOfEntry(entry)
      if (!neededRaceKeys.has(rk)) continue
      if (typeof entry.last3f === "number" && Number.isFinite(entry.last3f) && entry.last3f > 20 && entry.last3f < 60) {
        const arr = last3fByRaceKey.get(rk)
        if (arr) arr.push(entry.last3f)
        else last3fByRaceKey.set(rk, [entry.last3f])
      }
    }
  }

  // 馬ごとの前走逃げ・近3走逃げ・近3走上がり3F最良順位を算出
  const horseFlags = new Map<
    string,
    { isPrev1Nige: boolean; hasNige3: boolean; bestRecentLast3fRank: number | null }
  >()
  let prev1NigeCount = 0
  let nige3Count = 0

  for (const horse of active) {
    const key = horseIdentityKey(horse)
    const hKey = compactHorseKey(horse.name)
    const recent3 = recent3ByHorse.get(hKey) ?? []

    const isPrev1Nige = recent3.length > 0 ? recent3[0]!.style === "逃げ" : horse.runningStyle === "逃げ"
    const hasNige3 =
      recent3.length > 0 ? recent3.some((r) => r.style === "逃げ") : horse.runningStyle === "逃げ"

    let bestRank: number | null = null
    for (const r of recent3) {
      if (r.last3f === null) continue
      const peerTimes = last3fByRaceKey.get(r.raceKey)
      if (!peerTimes || peerTimes.length < 2) continue
      let faster = 0
      for (const t of peerTimes) {
        if (t < r.last3f - 1e-6) faster += 1
      }
      const rank = faster + 1
      if (bestRank === null || rank < bestRank) bestRank = rank
    }

    if (isPrev1Nige) prev1NigeCount += 1
    if (hasNige3) nige3Count += 1
    horseFlags.set(key, { isPrev1Nige, hasNige3, bestRecentLast3fRank: bestRank })
  }

  const isDirt = race.surface === "ダート"

  for (const horse of race.horses) {
    const key = horseIdentityKey(horse)
    const m15 = modal15ByKey.get(key)
    const passesModal15 = Boolean(
      m15 && m15.pureScore >= PACE_TREASURE_MIN_MODAL15_SCORE && m15.coldCount === 0
    )
    if (horse.scratched) {
      result.set(key, {
        eligible: false,
        prev1NigeCount,
        nige3Count,
        bestRecentLast3fRank: null,
        isLoneSpeedBase: false,
        isDirtLoneSpeed: false,
        isFastCloserBase: false,
        passesModal15,
      })
      continue
    }

    const flags = horseFlags.get(key) ?? {
      isPrev1Nige: false,
      hasNige3: false,
      bestRecentLast3fRank: null,
    }
    const isCloser = horse.runningStyle === "差し" || horse.runningStyle === "追込"
    const isLoneSpeedBase = prev1NigeCount === 1 && flags.isPrev1Nige
    const isDirtLoneSpeed = isDirt && nige3Count === 1 && flags.hasNige3
    const isFastCloserBase =
      nige3Count >= PACE_TREASURE_FAST_NIGE3_MIN &&
      isCloser &&
      flags.bestRecentLast3fRank !== null &&
      flags.bestRecentLast3fRank <= PACE_TREASURE_MAX_LAST3F_RANK

    result.set(key, {
      eligible: true,
      prev1NigeCount,
      nige3Count,
      bestRecentLast3fRank: flags.bestRecentLast3fRank,
      isLoneSpeedBase,
      isDirtLoneSpeed,
      isFastCloserBase,
      passesModal15,
    })
  }

  return result
}

/**
 * 超お宝ゾーン連動判定（乾坤一擲の最優先候補プールへ自動連動）：
 *   展開お宝条件（条件1〜3のいずれか）合致 × エンジンB（▲/☆）× 純粋15軸+6点以上・注意0軸 × 7番人気以下（10.0〜99.9倍）× 非危険人気馬
 */
export function isPaceTreasureSuperHoleHit(
  summary: PaceTreasureSummary | null | undefined,
  horse: Pick<UpcomingHorse, "popularity" | "winOdds" | "scratched">,
  mark: string | null | undefined,
  isDangerPopular = false
): boolean {
  if (!summary || !summary.eligible || !summary.passesModal15) return false
  if (horse.scratched || isDangerPopular) return false
  if (mark !== "▲" && mark !== "☆") return false
  if (!isMidLongshot(horse)) return false
  return summary.isDirtLoneSpeed || summary.isLoneSpeedBase || summary.isFastCloserBase
}

/**
 * 出走表・馬詳細モーダル用の展開お宝バッジ・根拠文を一元解決する。
 * 条件1と条件2が同時該当した場合は「ダート単騎逃げ特注」に統合する。
 */
export function formatPaceTreasureBadge(
  summary: PaceTreasureSummary | null | undefined,
  horse: Pick<UpcomingHorse, "popularity" | "winOdds" | "scratched">,
  mark?: string | null,
  isDangerPopular = false
): PaceTreasureMatch | null {
  if (!summary || !summary.eligible || horse.scratched) return null

  const midHole = isMidLongshot(horse)
  const isSuperHole = isPaceTreasureSuperHoleHit(summary, horse, mark, isDangerPopular)

  if (summary.isDirtLoneSpeed) {
    const detailText =
      summary.isLoneSpeedBase && midHole
        ? "ダート戦・近3走逃げ実績1頭のみの厳密単騎逃げ構成 × 中穴帯（前走逃げも単独）"
        : "ダート戦・近3走逃げ実績馬が1頭のみの厳密単騎逃げ構成"
    return {
      kind: "dirt-lone-speed",
      label: PACE_TREASURE_DIRT_LONE_SPEED_LABEL,
      detailText,
      isSuperHole,
    }
  }

  if (summary.isLoneSpeedBase && midHole) {
    return {
      kind: "lone-speed",
      label: PACE_TREASURE_LONE_SPEED_LABEL,
      detailText: "前走逃げ馬が1頭のみの単騎逃げ構成 × 中穴帯（7番人気以下・10〜99.9倍）",
      isSuperHole,
    }
  }

  if (summary.isFastCloserBase && midHole) {
    const rankText = summary.bestRecentLast3fRank !== null ? `${summary.bestRecentLast3fRank}位` : "上位"
    return {
      kind: "fast-closer",
      label: PACE_TREASURE_FAST_CLOSER_LABEL,
      detailText: `近3走逃げ実績${summary.nige3Count}頭のHペース構成 × 上がり3F${rankText}実績の差し・追込脚質 × 中穴帯`,
      isSuperHole,
    }
  }

  return null
}

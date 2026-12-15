// [LOCKED CORE LOGIC] 平地重賞専用「重賞展開特注」独立お宝フィルター。UI修正時の変更厳禁。
/**
 * 平地重賞専用「重賞展開特注（isGradedPaceTreasure）」独立判定モジュール（厳密PIT）。
 *
 * 現行モーダル15軸・エンジンA/Bの基礎スコア算出・◎○▲☆△×印選出ロジック・
 * 危険人気馬判定・既存お宝フィルターには一切影響を与えない完全独立レイヤー。
 *
 * 厳密PIT OOS検証に基づく平地重賞（GI・GII・GIII）限定の発動条件：
 *   1. 対象レースが平地重賞（新馬・障害除外）かつ 1番人気の単勝オッズが 2.0倍以上
 *   2. 真の地雷注意（コース100%超え2軸以上免除適用後の注意軸数）が 0〜1軸
 *   3. 期待値 EV（AI勝率 × 単勝オッズ × 100）が 80%以上
 *   4. ピンポイントコース5軸の回収率100%超えが 1軸以上
 *   5. 前走逃げ馬頭数 >= 3頭 × 7〜9番人気、または 前走逃げ馬頭数 === 2頭 × 前走先行 × 4〜11番人気
 *   ※ さらに 1番人気 4.0倍以上 × 純粋15軸+3点以上 合致時は「重賞展開特注【超】」として強調表示する。
 */

import { resolveGraded } from "@/lib/race-grade"
import { COURSE_HOT_EXEMPT_MIN_AXES } from "@/lib/recovery-judgment"
import type { RaceEntry } from "@/lib/types"
import { horseIdentityKey, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"

export const GRADED_PACE_TREASURE_BADGE_LABEL = "重賞展開特注" as const
export const GRADED_PACE_TREASURE_SUPER_BADGE_LABEL = "重賞展開特注【超】" as const
export const GRADED_PACE_TREASURE_KENKON_TAG = "【重賞展開特注合致】" as const

export const GRADED_PACE_TREASURE_MIN_FAV_ODDS = 2.0
export const GRADED_PACE_TREASURE_SUPER_FAV_ODDS = 4.0
export const GRADED_PACE_TREASURE_MIN_EV = 80
export const GRADED_PACE_TREASURE_MAX_COLD = 1
export const GRADED_PACE_TREASURE_MIN_COURSE_HOT = 1
export const GRADED_PACE_TREASURE_SUPER_MIN_MODAL15 = 3

export type GradedPaceBiasKind = "fast-hole" | "middle-front"

export type GradedPaceModal15Input = {
  pureScore: number
  coldCount: number
  courseHotCount: number
}

export type GradedPaceTreasureSummary = {
  /** 平地重賞かつ新馬・障害除外の対象レースか */
  eligible: boolean
  /** 出走メンバー内の前走逃げ馬頭数（厳密PIT） */
  prev1NigeCount: number
  /** 当該馬の前走脚質（厳密PIT） */
  prev1Style: string
  /** ピンポイントコース5軸の回収率100%超え該当数 */
  courseHotCount: number
  /** コース100%超え2軸以上免除適用後の実効注意軸数 */
  effectiveColdCount: number
  /** 純粋モーダル15軸合計点 */
  pureModalScore: number
  /** 該当する展開バイアス区分 */
  biasKind: GradedPaceBiasKind | null
  /** オッズ・人気・EVを除く構造条件（対象重賞・コース1軸+・注意0〜1・展開構造）を満たすか */
  passesStructure: boolean
  /** 詳細モーダル等に表示する根拠文 */
  detailText: string
}

export type GradedPaceTreasureMatch = {
  label: typeof GRADED_PACE_TREASURE_BADGE_LABEL | typeof GRADED_PACE_TREASURE_SUPER_BADGE_LABEL
  isSuperTreasure: boolean
  biasKind: GradedPaceBiasKind
  ev: number
  favWinOdds: number
  detailText: string
  reasonLine: string
}

function compactHorseKey(value: string | null | undefined): string {
  return (value ?? "").replace(/[\s\u3000]+/g, "").trim()
}

function isMaidenOrJump(race: Pick<UpcomingRace, "surface" | "raceName" | "raceCondition">): boolean {
  if (race.surface === "障害") return true
  const text = `${race.raceCondition ?? ""} ${race.raceName}`
  return text.includes("障害") || text.includes("ジャンプ") || text.includes("新馬") || text.includes("メイクデビュー")
}

export function resolveFavoriteWinOdds(
  peers: readonly Pick<UpcomingHorse, "number" | "popularity" | "winOdds" | "scratched">[]
): number {
  const active = peers.filter((h) => !h.scratched && Number.isFinite(h.winOdds) && h.winOdds > 0)
  if (active.length === 0) return 0
  const fav = active.find((h) => h.popularity === 1)
  if (fav) return fav.winOdds
  const sorted = [...active].sort((a, b) => a.winOdds - b.winOdds || a.number - b.number)
  return sorted[0]?.winOdds ?? 0
}

function resolveExpectedRoiPct(
  winOdds: number,
  aiWinProb?: number | null,
  expectedRoi?: number | null
): number | null {
  if (
    typeof aiWinProb === "number" &&
    Number.isFinite(aiWinProb) &&
    aiWinProb > 0 &&
    Number.isFinite(winOdds) &&
    winOdds > 0
  ) {
    return aiWinProb * winOdds * 100
  }
  if (typeof expectedRoi === "number" && Number.isFinite(expectedRoi) && expectedRoi > 0) {
    return expectedRoi
  }
  return null
}

/**
 * 平地重賞レース全頭分を厳密PITで評価し、horseIdentityKey -> GradedPaceTreasureSummary のマップを返す。
 */
export function evaluateRaceGradedPaceTreasureFilter(
  entries: readonly RaceEntry[],
  race: Pick<UpcomingRace, "surface" | "meetingDate" | "raceName" | "raceCondition" | "gradeCode" | "horses">,
  modal15ByKey: ReadonlyMap<string, GradedPaceModal15Input>
): Map<string, GradedPaceTreasureSummary> {
  const result = new Map<string, GradedPaceTreasureSummary>()
  const active = race.horses.filter((h) => !h.scratched)
  const isFlatGraded =
    (race.surface === "芝" || race.surface === "ダート") &&
    !isMaidenOrJump(race) &&
    resolveGraded(race) !== null &&
    active.length > 0

  if (!isFlatGraded) {
    for (const horse of race.horses) {
      const key = horseIdentityKey(horse)
      const m15 = modal15ByKey.get(key)
      const courseHotCount = m15?.courseHotCount ?? 0
      const cold = m15?.coldCount ?? 0
      result.set(key, {
        eligible: false,
        prev1NigeCount: 0,
        prev1Style: "",
        courseHotCount,
        effectiveColdCount: courseHotCount >= COURSE_HOT_EXEMPT_MIN_AXES ? 0 : cold,
        pureModalScore: m15?.pureScore ?? 0,
        biasKind: null,
        passesStructure: false,
        detailText: "",
      })
    }
    return result
  }

  const cutoffDate = (race.meetingDate ?? "").slice(0, 10)
  const activeNameSet = new Set(active.map((h) => compactHorseKey(h.name)).filter(Boolean))
  const pastByHorse = new Map<string, Array<{ date: string; id: string; style: string; dedupeKey: string }>>()

  for (const entry of entries) {
    if (!entry || entry.finish <= 0) continue
    const eDate = (entry.date ?? "").slice(0, 10)
    if (cutoffDate.length === 10 && eDate.length === 10 && eDate >= cutoffDate) continue
    const hKey = compactHorseKey(entry.horse)
    if (!hKey || !activeNameSet.has(hKey)) continue
    const row = {
      date: eDate,
      id: entry.id ?? "",
      style: (entry.runningStyle ?? "").trim(),
      dedupeKey: `${eDate}|${entry.venue}|${entry.distance}|${entry.finish}`,
    }
    const list = pastByHorse.get(hKey)
    if (list) list.push(row)
    else pastByHorse.set(hKey, [row])
  }

  const prev1StyleByKey = new Map<string, string>()
  let prev1NigeCount = 0

  for (const horse of active) {
    const key = horseIdentityKey(horse)
    const hKey = compactHorseKey(horse.name)
    const list = pastByHorse.get(hKey) ?? []
    let prev1Style = (horse.runningStyle ?? "").trim()
    if (list.length > 0) {
      list.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
      const seen = new Set<string>()
      for (const row of list) {
        if (seen.has(row.dedupeKey)) continue
        seen.add(row.dedupeKey)
        if (row.style) prev1Style = row.style
        break
      }
    }
    if (prev1Style === "逃げ") prev1NigeCount += 1
    prev1StyleByKey.set(key, prev1Style)
  }

  for (const horse of race.horses) {
    const key = horseIdentityKey(horse)
    const m15 = modal15ByKey.get(key)
    const courseHotCount = m15?.courseHotCount ?? 0
    const rawCold = m15?.coldCount ?? 0
    const effectiveColdCount = courseHotCount >= COURSE_HOT_EXEMPT_MIN_AXES ? 0 : rawCold
    const pureModalScore = m15?.pureScore ?? 0

    if (horse.scratched) {
      result.set(key, {
        eligible: false,
        prev1NigeCount,
        prev1Style: "",
        courseHotCount,
        effectiveColdCount,
        pureModalScore,
        biasKind: null,
        passesStructure: false,
        detailText: "",
      })
      continue
    }

    const prev1Style = prev1StyleByKey.get(key) ?? ""
    const biasKind: GradedPaceBiasKind | null =
      prev1NigeCount >= 3
        ? "fast-hole"
        : prev1NigeCount === 2 && prev1Style === "先行"
          ? "middle-front"
          : null

    const passesStructure =
      courseHotCount >= GRADED_PACE_TREASURE_MIN_COURSE_HOT &&
      effectiveColdCount <= GRADED_PACE_TREASURE_MAX_COLD &&
      biasKind !== null

    const detailText =
      biasKind === "fast-hole"
        ? `前走逃げ${prev1NigeCount}頭のハイペース濃厚 × 7〜9番人気 × コース100%超${courseHotCount}軸`
        : biasKind === "middle-front"
          ? `前走逃げ2頭のミドル標準 × 前走先行 × 4〜11番人気 × コース100%超${courseHotCount}軸`
          : ""

    result.set(key, {
      eligible: true,
      prev1NigeCount,
      prev1Style,
      courseHotCount,
      effectiveColdCount,
      pureModalScore,
      biasKind,
      passesStructure,
      detailText,
    })
  }

  return result
}

export type GradedPaceTreasureInput = {
  summary: GradedPaceTreasureSummary | null | undefined
  horse: Pick<UpcomingHorse, "number" | "popularity" | "winOdds" | "scratched">
  peers: readonly Pick<UpcomingHorse, "number" | "popularity" | "winOdds" | "scratched">[]
  aiWinProb?: number | null
  expectedRoi?: number | null
}

/** 平地重賞専用「重賞展開特注」最終判定（1番人気2.0倍以上・EV80%以上・人気帯をリアルタイムオッズで統合判定）。 */
export function isGradedPaceTreasure(input: GradedPaceTreasureInput): boolean {
  const { summary, horse, peers, aiWinProb, expectedRoi } = input
  if (!summary || !summary.eligible || !summary.passesStructure || horse.scratched) return false
  if (!Number.isFinite(horse.popularity) || horse.popularity <= 0) return false
  if (!Number.isFinite(horse.winOdds) || horse.winOdds <= 0) return false

  const favWinOdds = resolveFavoriteWinOdds(peers)
  if (favWinOdds < GRADED_PACE_TREASURE_MIN_FAV_ODDS) return false

  const ev = resolveExpectedRoiPct(horse.winOdds, aiWinProb, expectedRoi)
  if (ev === null || ev < GRADED_PACE_TREASURE_MIN_EV) return false

  if (summary.biasKind === "fast-hole") {
    return horse.popularity >= 7 && horse.popularity <= 9
  }
  if (summary.biasKind === "middle-front") {
    return horse.popularity >= 4 && horse.popularity <= 11
  }
  return false
}

export const isGradedPaceTreasureHit = isGradedPaceTreasure

/** 出走表・詳細モーダル用の「重賞展開特注」バッジ・根拠解決ヘルパー。 */
export function formatGradedPaceTreasureBadge(
  input: GradedPaceTreasureInput
): GradedPaceTreasureMatch | null {
  if (!isGradedPaceTreasure(input)) return null
  const summary = input.summary!
  const favWinOdds = resolveFavoriteWinOdds(input.peers)
  const ev = resolveExpectedRoiPct(input.horse.winOdds, input.aiWinProb, input.expectedRoi) ?? 0
  const isSuperTreasure =
    favWinOdds >= GRADED_PACE_TREASURE_SUPER_FAV_ODDS &&
    summary.pureModalScore >= GRADED_PACE_TREASURE_SUPER_MIN_MODAL15
  const label = isSuperTreasure ? GRADED_PACE_TREASURE_SUPER_BADGE_LABEL : GRADED_PACE_TREASURE_BADGE_LABEL
  const biasKind = summary.biasKind!
  const reasonLine =
    biasKind === "fast-hole"
      ? "【重賞展開特注】ハイペース×7〜9番人気×コース適性"
      : "【重賞展開特注】ミドル標準×前走先行×4〜11番人気×コース適性"
  const superSuffix = isSuperTreasure
    ? ` ／ 大混戦(1人気${favWinOdds.toFixed(1)}倍)×15軸+${summary.pureModalScore}点（超お宝合致）`
    : ` ／ 1人気${favWinOdds.toFixed(1)}倍・EV${Math.round(ev)}%`
  return {
    label,
    isSuperTreasure,
    biasKind,
    ev,
    favWinOdds,
    detailText: `${summary.detailText}${superSuffix}`,
    reasonLine,
  }
}

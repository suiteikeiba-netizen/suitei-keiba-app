// [LOCKED CORE LOGIC] ダート戦専用「外枠初ダート特注」独立お宝フィルター。UI修正時の変更厳禁。
/**
 * ダート戦専用「外枠初ダート特注（isDirtOuterDebutTreasure）」独立判定モジュール（厳密PIT）。
 *
 * 現行モーダル15軸・エンジンA/Bの基礎スコア算出・◎○▲☆△×印選出ロジック・
 * 危険人気馬判定・既存お宝フィルターには一切影響を与えない完全独立レイヤー。
 *
 * 厳密PIT OOS検証（42,851頭）で単勝回収率246.1%（2025年216.5%・2026年277.2%）を記録した構造的エッジ：
 *   1. ダート戦（平場・重賞共通、新馬・障害除外）
 *   2. 枠順が 7枠 または 8枠（外枠）
 *   3. 初ダート（過去走にダート歴がなく、前走が芝レース出走）
 *   4. 前走脚質が「差し」または「追込」（過剰人気になる前走逃げ・先行は除外）
 *   5. 期待値 EV（AI勝率 × 単勝オッズ × 100）が 100%以上
 *   6. 真の地雷注意（コース100%超え2軸以上免除適用後の注意3軸以上）および危険人気馬に非該当
 */

import type { RaceEntry } from "@/lib/types"
import type { UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

export const DIRT_OUTER_DEBUT_BADGE_LABEL = "外枠初ダート特注" as const
export const DIRT_OUTER_DEBUT_KENKON_TAG = "【外枠初ダート特注合致】" as const

export const DIRT_OUTER_DEBUT_MIN_EV = 100

export type DirtOuterDebutSummary = {
  /** ダート戦かつ新馬・障害・取消除外の対象馬か */
  eligible: boolean
  /** 枠順が7〜8枠（外枠）か */
  isOuterGate: boolean
  /** 過去確定走にダートがなく、前走が芝レースか（厳密PIT） */
  isFirstDirtFromTurf: boolean
  /** 前走脚質（厳密PIT） */
  prev1Style: string
  /** 前走脚質が差しまたは追込か */
  isTurfCloser: boolean
  /** EV・危険馬除外を除く基礎構造条件をすべて満たすか */
  passesBaseConditions: boolean
  /** 詳細モーダル等に表示する根拠文 */
  detailText: string
}

export type DirtOuterDebutMatch = {
  label: typeof DIRT_OUTER_DEBUT_BADGE_LABEL
  ev: number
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
 * 厳密PITで対象馬の過去確定走を参照し、ダート戦専用「外枠初ダート特注」の事前構造条件を評価する。
 * 対象レース開催日（race.meetingDate）より前の確定走のみを参照し、未来リークを完全に遮断する。
 */
export function evaluateDirtOuterDebutFilter(
  entries: readonly RaceEntry[],
  horse: Pick<UpcomingHorse, "name" | "gate" | "scratched">,
  race: Pick<UpcomingRace, "surface" | "meetingDate" | "raceName" | "raceCondition">
): DirtOuterDebutSummary {
  const eligible = !horse.scratched && race.surface === "ダート" && !isMaidenOrJump(race)
  const isOuterGate = horse.gate === 7 || horse.gate === 8

  if (!eligible || !isOuterGate) {
    return {
      eligible,
      isOuterGate,
      isFirstDirtFromTurf: false,
      prev1Style: "",
      isTurfCloser: false,
      passesBaseConditions: false,
      detailText: "",
    }
  }

  const targetKey = compactHorseKey(horse.name)
  if (!targetKey || entries.length === 0) {
    return {
      eligible: true,
      isOuterGate: true,
      isFirstDirtFromTurf: false,
      prev1Style: "",
      isTurfCloser: false,
      passesBaseConditions: false,
      detailText: "",
    }
  }

  const cutoffDate = (race.meetingDate ?? "").slice(0, 10)
  const past: Array<{ date: string; id: string; surface: string; style: string; dedupeKey: string }> = []

  for (const entry of entries) {
    if (!entry || entry.finish <= 0) continue
    if (compactHorseKey(entry.horse) !== targetKey) continue
    const eDate = (entry.date ?? "").slice(0, 10)
    if (cutoffDate.length === 10 && eDate.length === 10 && eDate >= cutoffDate) continue
    past.push({
      date: eDate,
      id: entry.id ?? "",
      surface: (entry.surface ?? "").trim(),
      style: (entry.runningStyle ?? "").trim(),
      dedupeKey: `${eDate}|${entry.venue}|${entry.distance}|${entry.finish}`,
    })
  }

  if (past.length === 0) {
    return {
      eligible: true,
      isOuterGate: true,
      isFirstDirtFromTurf: false,
      prev1Style: "",
      isTurfCloser: false,
      passesBaseConditions: false,
      detailText: "",
    }
  }

  past.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
  const seen = new Set<string>()
  const deduped: Array<{ surface: string; style: string }> = []
  for (const row of past) {
    if (seen.has(row.dedupeKey)) continue
    seen.add(row.dedupeKey)
    deduped.push({ surface: row.surface, style: row.style })
  }

  const latest = deduped[0]
  const hasAnyPriorDirt = deduped.some((row) => row.surface === "ダート")
  const isFirstDirtFromTurf = Boolean(latest && latest.surface === "芝" && !hasAnyPriorDirt)
  const prev1Style = latest?.style ?? ""
  const isTurfCloser = prev1Style === "差し" || prev1Style === "追込"
  const passesBaseConditions = isFirstDirtFromTurf && isTurfCloser

  const detailText = passesBaseConditions
    ? `${horse.gate}枠（外枠）× キャリア初ダート（前走芝・${prev1Style}）× EV100%以上`
    : ""

  return {
    eligible: true,
    isOuterGate: true,
    isFirstDirtFromTurf,
    prev1Style,
    isTurfCloser,
    passesBaseConditions,
    detailText,
  }
}

export type DirtOuterDebutTreasureInput = {
  summary: DirtOuterDebutSummary | null | undefined
  horse: Pick<UpcomingHorse, "winOdds" | "scratched">
  aiWinProb?: number | null
  expectedRoi?: number | null
  isDangerPopular?: boolean
  isMinefield?: boolean
}

/** ダート戦専用「外枠初ダート特注」最終判定（EV100%以上・危険人気馬・地雷注意3軸以上除外）。 */
export function isDirtOuterDebutTreasure(input: DirtOuterDebutTreasureInput): boolean {
  const { summary, horse, aiWinProb, expectedRoi, isDangerPopular = false, isMinefield = false } = input
  if (!summary || !summary.eligible || !summary.passesBaseConditions) return false
  if (horse.scratched || isDangerPopular || isMinefield) return false
  const ev = resolveExpectedRoiPct(horse.winOdds, aiWinProb, expectedRoi)
  return ev !== null && ev >= DIRT_OUTER_DEBUT_MIN_EV
}

export const isDirtOuterDebutTreasureHit = isDirtOuterDebutTreasure

/** 出走表・詳細モーダル用の「外枠初ダート特注」バッジ・根拠解決ヘルパー。 */
export function formatDirtOuterDebutBadge(
  input: DirtOuterDebutTreasureInput
): DirtOuterDebutMatch | null {
  if (!isDirtOuterDebutTreasure(input)) return null
  const ev = resolveExpectedRoiPct(input.horse.winOdds, input.aiWinProb, input.expectedRoi) ?? 0
  return {
    label: DIRT_OUTER_DEBUT_BADGE_LABEL,
    ev,
    detailText: `${input.summary!.detailText}（EV${Math.round(ev)}%）`,
    reasonLine: "【外枠初ダート特注】7〜8枠×前走芝差し追込×EV100%超",
  }
}

// [LOCKED CORE LOGIC] 第7の独立お宝フィルター「出遅れ・後方一変巻き返しフィルター」の心臓部。UI修正時の変更厳禁。
/**
 * 第7の独立お宝フィルター「出遅れ・後方一変巻き返しフィルター」（厳密PIT・独立判定モジュール）。
 *
 * 現行モーダル15軸・エンジンA/Bの基礎スコア算出・◎○▲☆△×印選出ロジック・
 * 危険人気馬判定・既存6大独立お宝フィルターには一切影響を与えない完全独立レイヤー。
 *
 * OOS厳密PIT検証（82,799走 / 2025〜2026年）で実証された高再現性エッジ：
 *   2・3走前連続で逃げ・先行していた馬が、前走のみ出遅れ・不利等で「追込・6着以下」に凡走した次走
 *   × 中穴帯（7番人気以下・単勝10.0〜99.9倍）
 *   （N=1,473走 / 単勝回収率 122.2%・複勝回収率 90.5% / 2025年 137.6%・2026年 106.6% / Trim3 104.0%）
 */

import type { RaceEntry } from "@/lib/types"
import type { UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

export const REBOUND_FRONT_RUNNER_BADGE_LABEL = "出遅れ巻き返し特注" as const
export const REBOUND_FRONT_RUNNER_KENKON_TAG = "【巻き返し特注合致】" as const

export const REBOUND_FRONT_RUNNER_MIN_POP = 7
export const REBOUND_FRONT_RUNNER_MIN_ODDS = 10
export const REBOUND_FRONT_RUNNER_MAX_ODDS = 100
export const REBOUND_FRONT_RUNNER_MIN_PREV1_FINISH = 6

export type ReboundFrontRunnerSummary = {
  /** 平地レースかつ新馬戦・障害戦除外の対象レースか */
  eligible: boolean
  /** 前走脚質（厳密PIT） */
  prev1Style: string
  /** 前走着順（厳密PIT） */
  prev1Finish: number | null
  /** 前走上がり3F（秒・厳密PIT） */
  prev1Last3f: number | null
  /** 2走前脚質（厳密PIT） */
  prev2Style: string
  /** 3走前脚質（厳密PIT） */
  prev3Style: string
  /** 発動条件（前走追込6着以下 ＆ 2〜3走前連続逃げ/先行）を満たすか */
  isMatch: boolean
  /** モーダル・乾坤一擲表示用の根拠テキスト */
  detailText: string
}

export type ReboundFrontRunnerBadge = {
  label: typeof REBOUND_FRONT_RUNNER_BADGE_LABEL
  isSuperHole: boolean
  detailText: string
}

function compactHorseKey(value: string | null | undefined): string {
  return (value ?? "").replace(/[\s\u3000]+/g, "").trim()
}

function isMaidenOrJump(race: Pick<UpcomingRace, "surface" | "raceName" | "raceCondition">): boolean {
  if (race.surface === "障害") return true
  const text = `${race.raceCondition ?? ""} ${race.raceName}`
  return text.includes("障害") || text.includes("ジャンプ") || text.includes("新馬") || text.includes("メイクデビュー")
}

function isFrontStyle(style: string): boolean {
  return style === "逃げ" || style === "先行"
}

/**
 * 厳密PITで対象馬の直近3走（prev1/prev2/prev3）の脚質・着順を参照し、
 * 「2〜3走前連続先行 → 前走追込6着以下」の巻き返し条件を評価する。
 * 対象レース開催日（race.meetingDate）より前の確定走のみを参照し、未来リークを完全に遮断する。
 */
export function evaluateReboundFrontRunnerFilter(
  entries: readonly RaceEntry[],
  horse: Pick<UpcomingHorse, "name" | "scratched">,
  race: Pick<UpcomingRace, "surface" | "meetingDate" | "raceName" | "raceCondition">
): ReboundFrontRunnerSummary {
  const eligible =
    !horse.scratched &&
    (race.surface === "芝" || race.surface === "ダート") &&
    !isMaidenOrJump(race)

  if (!eligible) {
    return {
      eligible: false,
      prev1Style: "",
      prev1Finish: null,
      prev1Last3f: null,
      prev2Style: "",
      prev3Style: "",
      isMatch: false,
      detailText: "",
    }
  }

  const targetKey = compactHorseKey(horse.name)
  if (!targetKey || entries.length === 0) {
    return {
      eligible: true,
      prev1Style: "",
      prev1Finish: null,
      prev1Last3f: null,
      prev2Style: "",
      prev3Style: "",
      isMatch: false,
      detailText: "",
    }
  }

  const cutoffDate = (race.meetingDate ?? "").slice(0, 10)
  const past: Array<{ date: string; id: string; style: string; finish: number; last3f: number | null; dedupeKey: string }> = []

  for (const entry of entries) {
    if (!entry || entry.finish <= 0) continue
    if (compactHorseKey(entry.horse) !== targetKey) continue
    const eDate = (entry.date ?? "").slice(0, 10)
    if (cutoffDate.length === 10 && eDate.length === 10 && eDate >= cutoffDate) continue
    const l3 =
      typeof entry.last3f === "number" && Number.isFinite(entry.last3f) && entry.last3f > 20 && entry.last3f < 60
        ? entry.last3f
        : null
    past.push({
      date: eDate,
      id: entry.id ?? "",
      style: (entry.runningStyle ?? "").trim(),
      finish: entry.finish,
      last3f: l3,
      dedupeKey: `${eDate}|${entry.venue}|${entry.distance}|${entry.finish}`,
    })
  }

  past.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))

  const seen = new Set<string>()
  const recent3: Array<{ style: string; finish: number }> = []
  for (const row of past) {
    if (seen.has(row.dedupeKey)) continue
    seen.add(row.dedupeKey)
    recent3.push({ style: row.style, finish: row.finish })
    if (recent3.length >= 3) break
  }

  if (recent3.length < 3) {
    return {
      eligible: true,
      prev1Style: recent3[0]?.style ?? "",
      prev1Finish: recent3[0]?.finish ?? null,
      prev1Last3f: past[0]?.last3f ?? null,
      prev2Style: recent3[1]?.style ?? "",
      prev3Style: "",
      isMatch: false,
      detailText: "",
    }
  }

  const [p1, p2, p3] = recent3 as [
    { style: string; finish: number },
    { style: string; finish: number },
    { style: string; finish: number },
  ]
  const isMatch =
    p1.style === "追込" &&
    p1.finish >= REBOUND_FRONT_RUNNER_MIN_PREV1_FINISH &&
    isFrontStyle(p2.style) &&
    isFrontStyle(p3.style)

  const detailText = isMatch
    ? `2〜3走前連続先行（${p2.style}・${p3.style}）→ 前走追込${p1.finish}着からの先行力巻き返し条件合致`
    : ""

  return {
    eligible: true,
    prev1Style: p1.style,
    prev1Finish: p1.finish,
    prev1Last3f: past[0]?.last3f ?? null,
    prev2Style: p2.style,
    prev3Style: p3.style,
    isMatch,
    detailText,
  }
}

/**
 * 超お宝ゾーン連動判定（乾坤一擲の最優先候補プールへ自動連動）：
 *   出遅れ巻き返し条件合致 × 7番人気以下（単勝10.0〜99.9倍）× 非危険人気馬
 */
export function isReboundFrontRunnerSuperHoleHit(
  summary: ReboundFrontRunnerSummary | null | undefined,
  horse: Pick<UpcomingHorse, "popularity" | "winOdds" | "scratched">,
  isDangerPopular = false
): boolean {
  if (!summary || !summary.isMatch) return false
  if (horse.scratched || isDangerPopular) return false
  if (!Number.isFinite(horse.popularity) || horse.popularity < REBOUND_FRONT_RUNNER_MIN_POP) return false
  if (
    !Number.isFinite(horse.winOdds) ||
    horse.winOdds < REBOUND_FRONT_RUNNER_MIN_ODDS ||
    horse.winOdds >= REBOUND_FRONT_RUNNER_MAX_ODDS
  ) {
    return false
  }
  return true
}

/** 出走表・馬詳細モーダル用の「出遅れ巻き返し特注」バッジ表示判定。 */
export function formatReboundFrontRunnerBadge(
  summary: ReboundFrontRunnerSummary | null | undefined,
  horse: Pick<UpcomingHorse, "popularity" | "winOdds" | "scratched">,
  isDangerPopular = false
): ReboundFrontRunnerBadge | null {
  if (!summary || !summary.isMatch || horse.scratched) return null
  return {
    label: REBOUND_FRONT_RUNNER_BADGE_LABEL,
    isSuperHole: isReboundFrontRunnerSuperHoleHit(summary, horse, isDangerPopular),
    detailText: summary.detailText,
  }
}

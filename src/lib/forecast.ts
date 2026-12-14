// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import type { AiHorsePredictionRecord, RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { MAX_HONMEI_ODDS, MAX_TOP3_ODDS, rideFamiliarity, type HorseEvaluation } from "@/lib/card"
import {
  buildCautionRescueContext,
  isRecoveryHonmeiBlock,
  isRecoveryMarkExclude,
  isRecoveryOrMeasuredDanger,
  recoveryHitCount,
} from "@/lib/recovery-judgment"
import type { ChaosDiagnosis, ChaosLevel } from "@/lib/chaos"
import { summarize } from "@/lib/stats"
import { resolveGraded } from "@/lib/race-grade"
import type { RaceEntry } from "@/lib/types"
import { formatFixedPlan } from "@/lib/ticket-lines"
import { pciValue } from "@/lib/time"
import { hasPopularityData, isPreDrawRace, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"

export const MARKS = ["◎", "○", "▲", "☆", "△", "×"] as const
export type ForecastMark = (typeof MARKS)[number]

export const TICKETS = ["単勝", "複勝", "ワイド", "馬連", "3連複", "3連単"] as const
export type TicketName = (typeof TICKETS)[number]

export type RaceStrategyKind = "strike" | "solid" | "pass" | "standard"

export type RaceStrategy = {
  kind: RaceStrategyKind
  label: string
  shortLabel: string
  summary: string
  advice: string
}

export type MarkPick = {
  mark: ForecastMark
  number: number
  name: string
  reason: string
  score: number
  pureModalScore?: number | null
  modalHotCount?: number | null
  modalColdCount?: number | null
  winProb?: number | null
  expectedRoi?: number | null
  winOdds?: number | null
  popularity?: number | null
  valueSpecial?: boolean
}

export type TicketRoi = {
  name: TicketName
  roi: number
}

export type RaceForecast = {
  marks: MarkPick[]
  commentary: string
  tickets: TicketRoi[]
  best: TicketName
  plan: string
  basis: string
  strategy: RaceStrategy
}

type ScoredHorse = {
  horse: UpcomingHorse
  evaluation: HorseEvaluation
}

const POSITIVE = new Set(["軸候補", "妙味特注", "単勝妙味あり", "複勝妙味あり"])

const DEFAULT_UPSET: Record<ChaosLevel, number> = {
  本命戦: 0.52,
  中波乱: 0.64,
  波乱含み: 0.74,
  大警戒: 0.84,
}

/** 波乱度ごとに、どの券種が構造的に向きやすいか。過去回収で上下させる土台。 */
const TICKET_BASE: Record<ChaosLevel, Record<TicketName, number>> = {
  本命戦: { 単勝: 96, 複勝: 90, ワイド: 84, 馬連: 78, "3連複": 74, "3連単": 68 },
  中波乱: { 単勝: 84, 複勝: 88, ワイド: 98, 馬連: 102, "3連複": 96, "3連単": 90 },
  波乱含み: { 単勝: 76, 複勝: 84, ワイド: 104, 馬連: 110, "3連複": 114, "3連単": 108 },
  大警戒: { 単勝: 68, 複勝: 80, ワイド: 110, 馬連: 118, "3連複": 126, "3連単": 120 },
}

function popularityBand(level: ChaosLevel) {
  if (level === "本命戦") return (popularity: number) => popularity === 1
  if (level === "中波乱") return (popularity: number) => popularity <= 3
  if (level === "波乱含み") return (popularity: number) => popularity >= 2 && popularity <= 6
  return (popularity: number) => popularity >= 4 && popularity <= 9
}

function similarPool(race: UpcomingRace, entries: RaceEntry[]) {
  const exact = entries.filter(
    (entry) => entry.venue === race.venue && entry.surface === race.surface && entry.distance === race.distance
  )
  if (exact.length >= 24) return { rows: exact, scope: "同競馬場・同距離" }
  const track = entries.filter((entry) => entry.venue === race.venue && entry.surface === race.surface)
  if (track.length >= 24) return { rows: track, scope: "同競馬場・同種別" }
  const surface = entries.filter((entry) => entry.surface === race.surface)
  if (surface.length > 0) return { rows: surface, scope: "同種別" }
  return { rows: entries, scope: "登録済み全体" }
}

function clampRoi(value: number) {
  return Math.round(Math.max(42, Math.min(168, value)) * 10) / 10
}

function reasonOf(row: ScoredHorse, ai?: AiHorsePredictionRecord | null, mark?: ForecastMark) {
  const tags = row.evaluation.tags.filter((tag) => tag !== "突出材料なし" && tag !== "妙味特注")
  const parts: string[] = []
  const m15 = row.evaluation.modal15
  if ((mark === "▲" || mark === "☆") && m15 && m15.pureScore >= 6) {
    parts.push(`純粋15軸+${m15.pureScore}点（狙${m15.hotCount}/注${m15.coldCount}）`)
  }
  if (row.evaluation.badge === "妙味特注") {
    parts.push("妙味特注（上位評価×10〜49倍帯）")
  }
  if (ai && ai.aiWinProb > 0) {
    const rankText = ai.aiWinRank ? `・AI勝率${ai.aiWinRank}位` : ""
    parts.push(`勝率${(ai.aiWinProb * 100).toFixed(1)}%${rankText}`)
  }
  const head = tags.slice(0, 2).join("・")
  if (head) parts.push(head)
  else if (parts.length === 0) parts.push(row.evaluation.badge)
  return parts.join(" / ")
}

function take(chosen: ScoredHorse[], row: ScoredHorse | undefined) {
  if (!row || chosen.includes(row) || chosen.length >= MARKS.length) return
  chosen.push(row)
}

function buildAiLookup(aiPrediction?: RaceAiPredictionBundle | null) {
  const byNumber = new Map<number, AiHorsePredictionRecord>()
  const byName = new Map<string, AiHorsePredictionRecord>()
  for (const item of aiPrediction?.horses ?? []) {
    if (item.horseNumber > 0) byNumber.set(item.horseNumber, item)
    if (item.horse) byName.set(item.horse.trim(), item)
  }
  return (horse: { number: number; name: string }) =>
    horse.number > 0 ? byNumber.get(horse.number) : byName.get(horse.name.trim())
}

function horseRef(number: number, name: string) {
  return number > 0 ? `${number}番${name}` : name
}

function effectiveUpsetTier(
  diagnosis: ChaosDiagnosis,
  aiPrediction?: RaceAiPredictionBundle | null
): "低波乱" | "中波乱" | "高波乱" {
  if (aiPrediction?.racePrediction?.upsetTier) {
    return aiPrediction.racePrediction.upsetTier
  }
  if (diagnosis.level === "本命戦") return "低波乱"
  if (diagnosis.level === "中波乱") return "中波乱"
  return "高波乱"
}

const TAIL_MIN_WIN_PROB = 0.04
const TAIL_MIN_EXPECTED_ROI = 100
const AFFINITY_HONMEI = 5
const AFFINITY_TAIL = 4
const HONMEI_AFFINITY_WINDOW = 4

/** 保存済みの期待値は使わない。AI勝率 × その馬の最新単勝オッズ × 100。 */
function liveExpectedRoi(row: ScoredHorse, ai?: AiHorsePredictionRecord | null) {
  if (!ai || !Number.isFinite(ai.aiWinProb) || ai.aiWinProb <= 0) return null
  const odds = row.horse.winOdds
  if (!Number.isFinite(odds) || odds <= 0) return null
  return ai.aiWinProb * odds * 100
}

function isTailValue(row: ScoredHorse, ai?: AiHorsePredictionRecord | null) {
  const roi = liveExpectedRoi(row, ai)
  if (!ai || roi === null) return false
  return ai.aiWinProb >= TAIL_MIN_WIN_PROB && roi >= TAIL_MIN_EXPECTED_ROI
}

/** 14項目の高回収数 + 好走4要素。期待回収率100%以上は最新単勝オッズから1つ足す。 */
function affinityCount(row: ScoredHorse, ai?: AiHorsePredictionRecord | null) {
  const high = row.evaluation.highRoiCount ?? 0
  const good = row.evaluation.goodFactorCount ?? 0
  const roi = liveExpectedRoi(row, ai)
  const expected = roi !== null && roi >= TAIL_MIN_EXPECTED_ROI ? 1 : 0
  return high + good + expected
}

/** 印から外すのは危険4/14以上だけ。3/14は lowRoi バッジの対象だが印には残す。 */
function excludedByDanger(row: ScoredHorse) {
  return isRecoveryMarkExclude(recoveryHitCount(row.evaluation))
}

/** 危険人気馬（救済条件未達の注意2軸・注意3軸以上・騎手枠脚質危険）・地雷帯（注意3軸以上）・単勝100倍以上は ◎・○・▲ から完全除外する。 */
function excludedFromTopThree(row: ScoredHorse) {
  return (
    isRecoveryOrMeasuredDanger(
      recoveryHitCount(row.evaluation),
      Boolean(row.evaluation.jockeyGateDanger),
      row.horse.winOdds,
      buildCautionRescueContext(row.evaluation)
    ) ||
    (Number.isFinite(row.horse.winOdds) && row.horse.winOdds >= MAX_TOP3_ODDS)
  )
}

const PURE_MODAL_HOLE_MIN_SCORE = 6
const PURE_MODAL_HOLE_MIN_POP = 7

function isPureModalMidHole(row: ScoredHorse) {
  const pure = row.evaluation.modal15?.pureScore ?? 0
  if (pure < PURE_MODAL_HOLE_MIN_SCORE) return false
  const odds = row.horse.winOdds
  if (Number.isFinite(odds) && odds >= MAX_TOP3_ODDS) return false
  const pop = row.horse.popularity
  const isMidHolePop = Number.isFinite(pop) && pop >= PURE_MODAL_HOLE_MIN_POP
  const isMidHoleOdds = Number.isFinite(odds) && odds >= 10 && odds < MAX_TOP3_ODDS
  return isMidHolePop || isMidHoleOdds
}

/**
 * 2大エンジン役割分担ハイブリッド選出：
 * ・◎（本命軸）・○（対抗軸）：エンジンA（AI勝率基礎点＋モーダル15軸加減点の総合実力スコア）上位2頭（危険馬・100倍以上除外）。
 * ・▲（単勝特注）・☆（穴特注）：◎○以外からエンジンB（純粋モーダル15軸合計点のみ）上位を選出。
 *   特に「純粋合計点+6点以上 かつ 7番人気以下〜単勝99.9倍の中穴帯（非危険）」を最優先する。
 * ・△（連下）・×（押さえ）：残りのエンジンA上位馬を選出（危険4/14以上は最後回し）。
 */
export function selectMarks(
  rows: ScoredHorse[],
  aiPrediction?: RaceAiPredictionBundle | null
): MarkPick[] {
  const aiFor = buildAiLookup(aiPrediction)
  const active = rows.filter((row) => !row.horse.scratched)
  const hasAi = active.some((row) => {
    const ai = aiFor(row.horse)
    return Boolean(ai && Number.isFinite(ai.aiWinProb) && ai.aiWinProb > 0)
  })
  const hasModal15 = active.some((row) => (row.evaluation.modal15?.validAxesCount ?? 0) > 0)

  const byScore = (a: ScoredHorse, b: ScoredHorse) => {
    const scoreDiff = b.evaluation.score - a.evaluation.score
    if (scoreDiff !== 0) return scoreDiff
    const probA = aiFor(a.horse)?.aiWinProb ?? 0
    const probB = aiFor(b.horse)?.aiWinProb ?? 0
    if (probB !== probA) return probB - probA
    const baseDiff = b.evaluation.baseScore - a.evaluation.baseScore
    if (baseDiff !== 0) return baseDiff
    return a.horse.number - b.horse.number || a.horse.name.localeCompare(b.horse.name, "ja")
  }

  const byPureModal = (a: ScoredHorse, b: ScoredHorse) => {
    const midA = isPureModalMidHole(a) ? 0 : 1
    const midB = isPureModalMidHole(b) ? 0 : 1
    if (midA !== midB) return midA - midB
    const pureA = a.evaluation.modal15?.pureScore ?? -999
    const pureB = b.evaluation.modal15?.pureScore ?? -999
    if (pureB !== pureA) return pureB - pureA
    const avgA = a.evaluation.modal15?.avgRoi ?? 0
    const avgB = b.evaluation.modal15?.avgRoi ?? 0
    if (avgB !== avgA) return avgB - avgA
    return byScore(a, b)
  }

  const ranked = [...active].sort(byScore)

  const honmeiEligible = (row: ScoredHorse) =>
    !excludedFromTopThree(row) &&
    !isRecoveryHonmeiBlock(recoveryHitCount(row.evaluation)) &&
    !(row.horse.winOdds >= MAX_TOP3_ODDS)
  const chosen: ScoredHorse[] = []

  const topSafe = ranked.filter((row) => !excludedFromTopThree(row))
  const midDanger = ranked.filter((row) => excludedFromTopThree(row) && !excludedByDanger(row))
  const severeDanger = ranked.filter((row) => excludedByDanger(row))

  if (hasAi) {
    // 1. ◎・○（本命軸・対抗軸）：エンジンA上位2頭（危険人気馬・騎手枠脚質危険・100倍以上除外）
    const headSource = [...topSafe]
    for (const row of midDanger) {
      if (headSource.length >= 3) break
      headSource.push(row)
    }
    for (const row of severeDanger) {
      if (headSource.length >= 3) break
      headSource.push(row)
    }
    const honmeiPool = headSource.filter(honmeiEligible)
    const honmeiTop = honmeiPool[0]
    const honmeiPick =
      (honmeiTop
        ? honmeiPool.find(
            (row) =>
              affinityCount(row, aiFor(row.horse)) >= AFFINITY_HONMEI &&
              row.evaluation.score >= honmeiTop.evaluation.score - HONMEI_AFFINITY_WINDOW
          )
        : undefined) ??
      honmeiTop ??
      headSource[0]
    take(chosen, honmeiPick)
    // ○（対抗軸）：エンジンAの次点
    for (const row of headSource) {
      if (chosen.length >= 2) break
      take(chosen, row)
    }

    // 2. ▲（単勝特注）・☆（穴特注）：◎○以外からエンジンB（純粋モーダル15軸）上位を選出
    if (hasModal15) {
      const safeModalCandidates = topSafe
        .filter((row) => !chosen.includes(row) && (row.evaluation.modal15?.pureScore ?? 0) > 0)
        .sort(byPureModal)
      // ▲（単勝特注）：危険除外・100倍未満の中からエンジンB最上位
      if (safeModalCandidates[0]) {
        take(chosen, safeModalCandidates[0])
      } else {
        for (const row of headSource) {
          if (chosen.length >= 3) break
          take(chosen, row)
        }
      }
      // ☆（穴特注）：エンジンB次点（非危険優先）
      const hoshiModal = safeModalCandidates.find((row) => !chosen.includes(row))
      if (hoshiModal) {
        take(chosen, hoshiModal)
      }
    } else {
      for (const row of headSource) {
        if (chosen.length >= 3) break
        take(chosen, row)
      }
    }

    // 3. 残りの枠（☆未選出時および△・×）：エンジンA上位順（好相性・非危険優先）
    const tailEligible = [...topSafe, ...midDanger].filter((row) => !chosen.includes(row))
    const tailPool = tailEligible.sort((a, b) => {
      const dangerA = excludedFromTopThree(a) ? 1 : 0
      const dangerB = excludedFromTopThree(b) ? 1 : 0
      if (dangerA !== dangerB) return dangerA - dangerB
      const affinityA = affinityCount(a, aiFor(a.horse)) >= AFFINITY_TAIL ? 0 : 1
      const affinityB = affinityCount(b, aiFor(b.horse)) >= AFFINITY_TAIL ? 0 : 1
      if (affinityA !== affinityB) return affinityA - affinityB
      const valueA = isTailValue(a, aiFor(a.horse)) ? 0 : 1
      const valueB = isTailValue(b, aiFor(b.horse)) ? 0 : 1
      if (valueA !== valueB) return valueA - valueB
      if (valueA === 0) {
        const firstA = rideFamiliarity(a.horse) === "first" ? 1 : 0
        const firstB = rideFamiliarity(b.horse) === "first" ? 1 : 0
        if (firstA !== firstB) return firstA - firstB
      }
      return byScore(a, b)
    })
    for (const row of tailPool) {
      if (chosen.length >= MARKS.length) break
      take(chosen, row)
    }
    for (const row of severeDanger) {
      if (chosen.length >= MARKS.length) break
      take(chosen, row)
    }
  } else {
    const top5Base = new Set(
      [...active]
        .sort(
          (a, b) =>
            b.evaluation.baseScore - a.evaluation.baseScore ||
            b.evaluation.score - a.evaluation.score ||
            a.horse.number - b.horse.number
        )
        .slice(0, 5)
    )
    const ordered = [...topSafe, ...midDanger, ...severeDanger]
    const honmeiPool = ordered.filter(honmeiEligible)
    const honmeiTop = honmeiPool[0]
    const honmeiPick =
      (honmeiTop
        ? honmeiPool.find(
            (row) =>
              affinityCount(row, aiFor(row.horse)) >= AFFINITY_HONMEI &&
              row.evaluation.score >= honmeiTop.evaluation.score - HONMEI_AFFINITY_WINDOW &&
              top5Base.has(row)
          )
        : undefined) ??
      ordered.find((row) => honmeiEligible(row) && top5Base.has(row) && row.evaluation.badge === "軸候補") ??
      ordered.find((row) => honmeiEligible(row) && top5Base.has(row)) ??
      honmeiTop ??
      ordered[0]
    take(chosen, honmeiPick)
    take(
      chosen,
      topSafe.find((row) => !chosen.includes(row) && top5Base.has(row) && POSITIVE.has(row.evaluation.badge)) ??
        topSafe.find((row) => !chosen.includes(row) && top5Base.has(row)) ??
        topSafe.find((row) => !chosen.includes(row))
    )
    if (hasModal15) {
      const safeModalCandidates = topSafe
        .filter((row) => !chosen.includes(row) && (row.evaluation.modal15?.pureScore ?? 0) > 0)
        .sort(byPureModal)
      if (safeModalCandidates[0]) take(chosen, safeModalCandidates[0])
      if (safeModalCandidates[1]) take(chosen, safeModalCandidates[1])
    }
    for (const row of ordered) {
      if (chosen.length >= 3) break
      take(chosen, row)
    }
    take(
      chosen,
      ordered.find(
        (row) =>
          !chosen.includes(row) &&
          !excludedFromTopThree(row) &&
          (row.evaluation.badge === "妙味特注" || row.evaluation.badge === "単勝妙味あり")
      )
    )
    const rest = ordered
      .filter((row) => !chosen.includes(row))
      .sort((a, b) => {
        const dangerA = excludedFromTopThree(a) ? 1 : 0
        const dangerB = excludedFromTopThree(b) ? 1 : 0
        if (dangerA !== dangerB) return dangerA - dangerB
        const affinityA = !excludedByDanger(a) && affinityCount(a, aiFor(a.horse)) >= AFFINITY_TAIL ? 0 : 1
        const affinityB = !excludedByDanger(b) && affinityCount(b, aiFor(b.horse)) >= AFFINITY_TAIL ? 0 : 1
        if (affinityA !== affinityB) return affinityA - affinityB
        return byScore(a, b)
      })
    for (const row of rest) take(chosen, row)
  }

  return chosen.map((row, index) => {
    const ai = aiFor(row.horse) ?? null
    const mark = MARKS[index]
    return {
      mark,
      number: row.horse.number,
      name: row.horse.name,
      reason: reasonOf(row, ai, mark),
      score: row.evaluation.score,
      pureModalScore: row.evaluation.modal15 ? row.evaluation.modal15.pureScore : null,
      modalHotCount: row.evaluation.modal15 ? row.evaluation.modal15.hotCount : null,
      modalColdCount: row.evaluation.modal15 ? row.evaluation.modal15.coldCount : null,
      winProb: ai ? ai.aiWinProb : null,
      expectedRoi: liveExpectedRoi(row, ai),
      winOdds: row.horse.winOdds > 0 ? row.horse.winOdds : null,
      popularity: row.horse.popularity > 0 ? row.horse.popularity : null,
      valueSpecial: row.evaluation.badge === "妙味特注",
    }
  })
}

export function evaluateRaceStrategy(
  race: UpcomingRace,
  rows: ScoredHorse[],
  marks: MarkPick[],
  diagnosis: ChaosDiagnosis,
  aiPrediction?: RaceAiPredictionBundle | null
): RaceStrategy {
  const aiFor = buildAiLookup(aiPrediction)
  const active = rows.filter((row) => !row.horse.scratched)
  const aiHorses = active
    .map((row) => aiFor(row.horse))
    .filter((item): item is AiHorsePredictionRecord => Boolean(item && item.aiWinProb > 0))
    .sort((a, b) => b.aiWinProb - a.aiWinProb)

  const topAi = aiHorses[0] ?? null
  const secondAi = aiHorses[1] ?? null
  const topAiProb = topAi ? topAi.aiWinProb : null
  const top2Gap =
    aiPrediction?.racePrediction?.topWinGap ??
    (topAi && secondAi ? Math.max(0, topAi.aiWinProb - secondAi.aiWinProb) : null)
  const upsetTier = effectiveUpsetTier(diagnosis, aiPrediction)

  const honmei = marks[0] ?? null
  const honmeiRow = honmei
    ? active.find((r) => (honmei.number > 0 ? r.horse.number === honmei.number : r.horse.name === honmei.name)) ?? null
    : null
  const honmeiOdds = honmeiRow && honmeiRow.horse.winOdds > 0 ? honmeiRow.horse.winOdds : null
  const honmeiAi = honmei ? aiFor(honmei) ?? null : null
  const secondMark = marks[1] ?? null

  const isSprintChaos = race.distance <= 1400 && upsetTier === "高波乱"
  const isLowConfidenceChaos = topAiProb !== null && topAiProb < 0.15
  const isMidOddsTrap = honmeiOdds !== null && honmeiOdds >= 5.0 && honmeiOdds < 10.0

  // パターンA: 勝負レース（一撃勝負）— 新AI1〜2位評価かつ単勝10.0〜49.9倍の妙味特注◎
  const isStrikeZone =
    honmei !== null &&
    honmeiOdds !== null &&
    honmeiOdds >= 10.0 &&
    honmeiOdds < MAX_HONMEI_ODDS &&
    (honmeiAi === null || (honmeiAi.aiWinRank !== null && honmeiAi.aiWinRank <= 2)) &&
    !isLowConfidenceChaos &&
    !isSprintChaos

  if (isStrikeZone && honmei) {
    const distanceNote =
      race.distance >= 1500
        ? `距離${race.distance}mで過去2年連続プラス回収の狙い目ゾーンです。`
        : "人気以上に勝つ力が見込める狙い目ゾーンです。"
    const probText = honmeiAi ? `（AI勝率${(honmeiAi.aiWinProb * 100).toFixed(1)}%）` : ""
    const advice =
      upsetTier !== "低波乱"
        ? `◎${honmei.number}番${honmei.name}の単勝を本線にしつつ、${upsetTier}のため頭固定（馬単・3連単）は控えて馬連・3連複流しで相手へ広げる形が向きます。`
        : `◎${honmei.number}番${honmei.name}の単勝を本線に、馬連・馬単で相手へ流す一撃狙いが向きます。`
    return {
      kind: "strike",
      label: "勝負レース（一撃勝負）",
      shortLabel: "一撃勝負",
      summary: `◎${honmei.number}番${honmei.name}${probText}が単勝${honmeiOdds.toFixed(1)}倍の妙味特注。${distanceNote}`,
      advice,
    }
  }

  // パターンB: 勝負レース（堅実軸）— 低波乱かつ新AI1位の勝率40%以上（または2位と15%以上差）
  const isSolidZone =
    honmei !== null &&
    upsetTier === "低波乱" &&
    topAiProb !== null &&
    (topAiProb >= 0.4 || (top2Gap !== null && top2Gap >= 0.15)) &&
    !isMidOddsTrap

  if (isSolidZone && honmei) {
    const gapText = top2Gap !== null && top2Gap >= 0.15 ? `2位と${(top2Gap * 100).toFixed(1)}%差の` : ""
    const honmeiLabel = horseRef(honmei.number, honmei.name)
    return {
      kind: "solid",
      label: "勝負レース（堅実軸）",
      shortLabel: "堅実軸",
      summary: `低波乱かつ◎${honmeiLabel}が${gapText}予測勝率${(topAiProb * 100).toFixed(1)}%と抜けた評価。複勝圏の安定感が高い軸向きレースです。`,
      advice: honmei.number > 0
        ? `◎${honmei.number}番を軸に、馬連・3連複や少点数の馬単・3連単まで組み立てやすい条件です。`
        : `◎${honmei.name}を暫定軸候補として、金曜の枠順確定後に買い目を組み立てやすい条件です。`,
    }
  }

  // 見送り推奨（ケン目安）— 過去2年で回収率が大きく沈んだ3条件
  const passReasons: string[] = []
  if (isLowConfidenceChaos && topAiProb !== null) {
    passReasons.push(`1位馬の予測勝率が${(topAiProb * 100).toFixed(1)}%（15%未満）の大混戦`)
  }
  if (isSprintChaos) {
    passReasons.push(`${race.distance}mの短距離かつ高波乱で紛れが大きい条件`)
  }
  if (isMidOddsTrap && honmei && honmeiOdds !== null) {
    passReasons.push(`◎${honmei.number}番が単勝${honmeiOdds.toFixed(1)}倍の中途半端な人気帯（5〜9倍台は過去回収率が伸びにくいゾーン）`)
  }

  if (passReasons.length > 0) {
    const valueNote =
      secondMark?.valueSpecial && secondMark.winOdds
        ? `なお、○${secondMark.number}番${secondMark.name}（${secondMark.winOdds.toFixed(1)}倍）は妙味特注に該当しているため、買うなら少額の単複・ワイドに絞るのが無難です。`
        : "無理に買わず見送り（ケン）か、購入する場合も頭固定を避けて少額の複勝・ワイドに抑えるのが無難です。"
    return {
      kind: "pass",
      label: "見送り推奨（ケン目安）",
      shortLabel: "見送り推奨",
      summary: `${passReasons.join("・")}のため、回収率が伸びにくい条件です。`,
      advice: valueNote,
    }
  }

  // 通常レース
  const valueSecondNote =
    secondMark?.valueSpecial && secondMark.winOdds
      ? ` ○${secondMark.number}番${secondMark.name}（${secondMark.winOdds.toFixed(1)}倍）が妙味特注に該当しています。`
      : ""
  const advice =
    upsetTier === "低波乱"
      ? `低波乱寄りのため、◎${honmei ? (honmei.number > 0 ? `${honmei.number}番` : honmei.name) : ""}を中心に単勝・馬連・3連複で手堅く狙えます。${valueSecondNote}`
      : `${upsetTier}のため頭固定（馬単・3連単）は控え、複勝・馬連・3連複流しで相手へ広げる買い方が無難です。${valueSecondNote}`

  const graded = resolveGraded(race)
  return {
    kind: "standard",
    label: graded ? graded.label : "通常レース",
    shortLabel: graded ? graded.tier : "通常",
    summary: graded
      ? `${upsetTier}の${graded.label}です。波乱度に合わせて券種を選ぶのがポイントです。`
      : `${upsetTier}の標準的なレース条件です。波乱度に合わせて券種を選ぶのがポイントです。`,
    advice,
  }
}

function courseCharacterNote(race: UpcomingRace, entries: RaceEntry[]): string {
  const exact = entries.filter(
    (entry) => entry.venue === race.venue && entry.surface === race.surface && entry.distance === race.distance
  )
  const insights: string[] = []

  if (exact.length >= 24) {
    const inner = summarize(exact.filter((e) => e.gate >= 1 && e.gate <= 3))
    const outer = summarize(exact.filter((e) => e.gate >= 6 && e.gate <= 8))
    if (inner.starts >= 8 && outer.starts >= 8) {
      if (inner.showRate - outer.showRate >= 4.5) {
        insights.push("内枠（1〜3枠）の好走率が目立つコース傾向")
      } else if (outer.showRate - inner.showRate >= 4.5) {
        insights.push("外枠（6〜8枠）が伸びやすいコース傾向")
      }
    }
    const front = summarize(exact.filter((e) => e.runningStyle === "逃げ" || e.runningStyle === "先行"))
    const back = summarize(exact.filter((e) => e.runningStyle === "差し" || e.runningStyle === "追込"))
    if (front.starts >= 10 && back.starts >= 10) {
      if (front.showRate - back.showRate >= 8) {
        insights.push("先行勢の粘りが利く舞台")
      } else if (back.showRate - front.showRate >= 6) {
        insights.push("直線で差し脚が届きやすい舞台")
      }
    }
  }

  if (insights.length === 0) {
    if (race.surface === "芝") {
      if (race.venue === "東京" || (race.venue === "新潟" && race.distance >= 1600)) {
        insights.push("直線の長いコース形態で末脚の質とトップスピードの持続力が問われる舞台")
      } else if (race.venue === "中山" || race.venue === "福島" || race.venue === "小倉" || race.venue === "函館" || race.venue === "札幌") {
        insights.push("コーナーワークと機動力が物を言う小回り寄りのコース形態")
      } else if (race.venue === "京都" || race.venue === "阪神" || race.venue === "中京") {
        insights.push("立ち回りの巧さと直線でのギアチェンジ性能が試される舞台")
      }
    } else if (race.surface === "ダート") {
      if (race.distance <= 1400) {
        insights.push("テンからスピードと先行ポジションの確保が重要になるダート短距離戦")
      } else {
        insights.push("道中の立ち回りと持続的なスタミナが問われるダート中長距離戦")
      }
    }
  }

  const going = (race.trackCondition ?? "").trim()
  if (going === "重" || going === "不良") {
    insights.push(
      race.surface === "芝"
        ? `${going}馬場で時計を要するタフな馬場状態のため、パワー型と道悪適性を重視したい`
        : `${going}馬場で脚抜きの良い高速決着になりやすく、前付けできるスピード型に警戒したい`
    )
  } else if (going === "稍重" && race.surface === "芝") {
    insights.push("稍重馬場で通常より持続力が求められるコンディション")
  }

  if (insights.length === 0) return ""
  return `${race.venue}${race.surface}${race.distance}mは${insights.join("。")}。`
}

const PACE_MIN_VALID_PCI_HORSES = 4

function compactHorseName(value: string): string {
  return value.replace(/[\s\u3000]+/g, "").trim()
}

function validPciOf(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 15 && value <= 95 ? value : null
}

/**
 * 厳密PIT（対象レース開催日より前の確定走のみ参照）で
 * 1) 出走メンバーの前走PCI平均（fieldMeanPci）
 * 2) 近3走以内の逃げ実績馬頭数（nige3Count）
 * 3) 先行勢割合（frontRatio）
 * を算出し、芝／ダート別の基準帯域で H / M / S ペースを判定する。
 */
function paceAnalysisNote(
  race: UpcomingRace,
  active: ScoredHorse[],
  entries: RaceEntry[]
): { text: string; pace: "fast" | "middle" | "slow" } {
  const total = active.length || 1
  const cutoffDate = (race.meetingDate ?? "").slice(0, 10)
  const activeNameSet = new Set(active.map((r) => compactHorseName(r.horse.name)).filter(Boolean))

  // 厳密PIT: 対象レース開催日より前の確定走のみを馬別に抽出
  const pastByHorse = new Map<string, Array<{ date: string; id: string; style: string; pci: number | null; dedupeKey: string }>>()
  for (const entry of entries) {
    if (!entry || entry.finish <= 0) continue
    const hKey = compactHorseName(entry.horse)
    if (!hKey || !activeNameSet.has(hKey)) continue
    const eDate = (entry.date ?? "").slice(0, 10)
    if (cutoffDate.length === 10 && eDate.length === 10 && eDate >= cutoffDate) continue
    const pci = validPciOf(entry.pci) ?? validPciOf(pciValue(entry.finishTimeSec, entry.last3f, entry.distance))
    const row = {
      date: eDate,
      id: entry.id ?? "",
      style: (entry.runningStyle ?? "").trim(),
      pci,
      dedupeKey: `${eDate}|${entry.venue}|${entry.distance}|${entry.finish}`,
    }
    const list = pastByHorse.get(hKey)
    if (list) list.push(row)
    else pastByHorse.set(hKey, [row])
  }

  const nige3Horses: ScoredHorse[] = []
  const prevPcis: number[] = []
  let frontCount = 0
  let backCount = 0

  for (const row of active) {
    const hKey = compactHorseName(row.horse.name)
    const rawPast = pastByHorse.get(hKey)
    let hasNige3 = false
    let horsePrevPci = validPciOf(row.horse.prevPci)

    if (rawPast && rawPast.length > 0) {
      rawPast.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
      const seen = new Set<string>()
      let taken = 0
      for (const p of rawPast) {
        if (seen.has(p.dedupeKey)) continue
        seen.add(p.dedupeKey)
        if (taken === 0 && horsePrevPci === null && p.pci !== null) {
          horsePrevPci = p.pci
        }
        if (p.style === "逃げ") hasNige3 = true
        taken += 1
        if (taken >= 3) break
      }
    } else if (row.horse.runningStyle === "逃げ") {
      hasNige3 = true
    }

    if (hasNige3) nige3Horses.push(row)
    if (horsePrevPci !== null) prevPcis.push(horsePrevPci)
    if (row.horse.runningStyle === "逃げ" || row.horse.runningStyle === "先行") frontCount += 1
    else if (row.horse.runningStyle === "差し" || row.horse.runningStyle === "追込") backCount += 1
  }

  const nige3Count = nige3Horses.length
  const frontRatio = frontCount / total
  const nige3Names = nige3Horses
    .slice(0, 3)
    .map((r) => horseRef(r.horse.number, r.horse.name))
    .join("・")
  const hasEnoughPci = prevPcis.length >= PACE_MIN_VALID_PCI_HORSES
  const fieldMeanPci = hasEnoughPci
    ? Math.round((prevPcis.reduce((sum, v) => sum + v, 0) / prevPcis.length) * 10) / 10
    : null

  // 芝・ダート別の持ちPCI平均基準帯域（OOS 5,961レース検証ベース）
  const isTurf = race.surface === "芝"
  const fastBase = isTurf ? 50.0 : 47.8
  const fastSub = isTurf ? 50.8 : 48.8
  const slowBase = isTurf ? 52.5 : 50.0
  const slowSub = isTurf ? 51.8 : 49.0

  if (fieldMeanPci !== null) {
    if (fieldMeanPci <= fastBase || (fieldMeanPci <= fastSub && (nige3Count >= 4 || frontRatio >= 0.55))) {
      const leadNote =
        nige3Count >= 2
          ? `${nige3Names}ら近3走逃げ実績馬が${nige3Count}頭揃い、`
          : `先行勢も${frontCount}頭と多く、`
      return {
        pace: "fast",
        text: `展開面はメンバー全体の持ちPCI平均が${fieldMeanPci.toFixed(1)}と低く（ハイペース型揃い）、${leadNote}前半から締まったハイペース想定。消耗戦になれば差し・追込勢（${backCount}頭）の台頭に警戒したい。`,
      }
    }
    if (fieldMeanPci >= slowBase || (fieldMeanPci >= slowSub && nige3Count <= 1)) {
      if (nige3Count === 1) {
        return {
          pace: "slow",
          text: `展開面はメンバー全体の持ちPCI平均が${fieldMeanPci.toFixed(1)}と高め（スロー型中心）で、${nige3Names}の単騎逃げ濃厚。序盤はマイペースのスロー寄りから直線での瞬発力勝負になりやすく、前残りと好位抜け出しに注意したい。`,
        }
      }
      if (nige3Count === 0) {
        return {
          pace: "slow",
          text: `展開面はメンバー全体の持ちPCI平均が${fieldMeanPci.toFixed(1)}と高め（スロー型中心）で近3走の逃げ実績馬も不在。前半はスローペースが濃厚で、位置取りの利を活かせる先行勢（${frontCount}頭）と上がり性能に優れた馬の決め手比べを想定したい。`,
        }
      }
      return {
        pace: "slow",
        text: `展開面はメンバー全体の持ちPCI平均が${fieldMeanPci.toFixed(1)}と高め（スロー型中心）で序盤は落ち着きやすい構図。無理な競り合いがなければ直線勝負になりやすく、好位からの抜け出しと瞬発力型を重視したい。`,
      }
    }
    const midLeadNote =
      nige3Count >= 2
        ? `${nige3Names}ら近3走逃げ実績馬（${nige3Count}頭）がレースを先導し、`
        : `先行勢（${frontCount}頭）が無理なく隊列を作り、`
    return {
      pace: "middle",
      text: `展開面はメンバー全体の持ちPCI平均が${fieldMeanPci.toFixed(1)}と標準域。${midLeadNote}淀みないミドルペースで流れる見立てのため、道中の立ち回りと直線の持続力を兼ね備えた先行〜差しタイプに向きやすい。`,
    }
  }

  // 新馬戦など有効PCIデータが少ないレースの安全フォールバック
  if (nige3Count >= 4 || (nige3Count >= 3 && frontRatio >= 0.5)) {
    return {
      pace: "fast",
      text: `展開面は過去PCIデータが限られるものの、${nige3Names}ら逃げ実績馬が${nige3Count}頭揃い前半から速めの流れを想定。先行争いが激化すれば差し・追込勢（${backCount}頭）の浮上に注意したい。`,
    }
  }
  if (nige3Count <= 1 && frontRatio <= 0.4) {
    return {
      pace: "slow",
      text: `展開面は過去PCIデータが限られるメンバー構成ながら先行勢が少なく（${frontCount}頭）、序盤は落ち着いたスローペース想定。位置取りの利を活かせる先行タイプと瞬発力勝負に警戒したい。`,
    }
  }
  return {
    pace: "middle",
    text: "展開面は初出走馬を含むなど過去PCIデータが限られるため、当日の隊列と立ち回りを重視した標準ペース想定で組み立てたい。",
  }
}

function honmeiEvidenceNote(
  race: UpcomingRace,
  top: MarkPick,
  topRow: ScoredHorse | undefined,
  rival: MarkPick | undefined,
  pace: "fast" | "middle" | "slow",
  preDraw: boolean
): string {
  const ref = horseRef(top.number, top.name)
  const strengths: string[] = []

  if (topRow) {
    const pillars = [
      { key: "コース適性", item: topRow.evaluation.course },
      { key: "騎手適性", item: topRow.evaluation.jockey },
      { key: "血統背景", item: topRow.evaluation.blood },
      { key: "ローテ・近走", item: topRow.evaluation.rotation },
    ].sort((a, b) => b.item.score - a.item.score)

    if (pillars[0] && pillars[0].item.score >= 62) {
      strengths.push(`${pillars[0].key}（${pillars[0].item.score}点）の裏付け`)
    }
    if (pillars[1] && pillars[1].item.score >= 60) {
      strengths.push(`${pillars[1].key}の安定感`)
    }

    if (topRow.horse.rideStreak && topRow.horse.rideStreak !== "テン乗り") {
      strengths.push(`${topRow.horse.rideStreak}のコンビ継続`)
    }
    if (topRow.horse.prevSpeedIndex !== null && topRow.horse.prevSpeedIndex >= 60) {
      strengths.push(`前走スピード指数${topRow.horse.prevSpeedIndex}の時計裏付け`)
    }
    const style = topRow.horse.runningStyle
    if (
      (pace === "fast" && (style === "差し" || style === "追込")) ||
      (pace === "slow" && (style === "逃げ" || style === "先行"))
    ) {
      strengths.push(`想定ペースに噛み合う${style}脚質`)
    }
  }

  if (top.expectedRoi && top.expectedRoi >= 100) {
    strengths.push(`期待回収率${top.expectedRoi.toFixed(0)}%の妙味`)
  }
  const topEvidence = strengths.slice(0, 3).join("・") || top.reason
  const probBit = top.winProb ? `AI勝率${(top.winProb * 100).toFixed(1)}%・` : ""
  const rivalBit = rival ? `相手筆頭には○${horseRef(rival.number, rival.name)}を据える。` : ""
  return `${preDraw ? "暫定本命" : "本命"}◎${ref}は${probBit}${topEvidence}を高評価。${rivalBit}`
}

function commentary(
  race: UpcomingRace,
  rows: ScoredHorse[],
  diagnosis: ChaosDiagnosis,
  marks: MarkPick[],
  strategy: RaceStrategy,
  entries: RaceEntry[]
) {
  const active = rows.filter((row) => !row.horse.scratched)
  const preDraw = isPreDrawRace(race)
  const { text: paceText, pace } = paceAnalysisNote(race, active, entries)
  const courseText = courseCharacterNote(race, entries)

  const top = marks[0]
  const rival = marks[1]
  const topRow = top
    ? active.find((r) => (top.number > 0 ? r.horse.number === top.number : r.horse.name === top.name))
    : undefined
  const honmeiText = top ? honmeiEvidenceNote(race, top, topRow, rival, pace, preDraw) : ""

  const hasPopularity = hasPopularityData(race.horses)
  const dangers = hasPopularity
    ? active
        .filter((row) => row.horse.popularity > 0 && row.horse.popularity <= 3 && row.evaluation.lowRoi)
        .sort((a, b) => a.horse.popularity - b.horse.popularity)
    : []

  let closing = ""
  if (preDraw) {
    closing =
      "枠順確定前の暫定見解のため、金曜の枠順発表後にゲート傾向と最新オッズを織り込んで最終見解へ自動更新される。"
  } else if (strategy.kind === "strike") {
    closing =
      "人気と実力のギャップが際立つ一撃勝負の構図。オッズ妙味を最大限に活かし、◎の単勝本線から強気に攻めるのが筋。"
  } else if (strategy.kind === "solid") {
    closing =
      "軸の信頼度が高く力関係が明確な堅実戦。展開の大きな紛れがなければ崩れにくく、相手を絞った効率重視の馬券組み立てが合う。"
  } else if (strategy.kind === "pass") {
    closing =
      "展開・力関係ともに紛れが大きく期待値が伸びにくい見送り推奨の条件。勝負資金は温存し、買う場合も少額の抑えに留めたい。"
  } else if (!hasPopularity) {
    closing = "オッズ・人気順の確定後に、期待値バランスと最終的な勝負度判定が自動反映される。"
  } else if (dangers.length > 0) {
    closing = `なお、${dangers
      .map((row) => `${horseRef(row.horse.number, row.horse.name)}（${row.horse.popularity}番人気）`)
      .join("・")}は低回収条件に抵触しており過剰人気の懸念あり。軸には据えず相手評価に留めるのが得策。`
  } else {
    closing = `${diagnosis.level}の傾向を踏まえ、展開利が見込める上位印を軸に期待値重視で組み立てたい一戦。`
  }

  return [paceText, courseText, honmeiText, closing].filter(Boolean).join("")
}

function ticketRois(
  race: UpcomingRace,
  level: ChaosLevel,
  entries: RaceEntry[],
  strategy: RaceStrategy,
  upsetTier: "低波乱" | "中波乱" | "高波乱"
) {
  const pool = similarPool(race, entries)
  const band = popularityBand(level)
  const picked = summarize(pool.rows.filter((entry) => band(entry.popularity)))
  const favorite = summarize(pool.rows.filter((entry) => entry.popularity === 1))
  const base = picked.starts >= 8 ? picked : summarize(pool.rows)
  const win = base.starts > 0 ? base.winRoi : 80
  const place = base.starts > 0 ? base.placeRoi : 80
  const upset =
    favorite.starts >= 8
      ? Math.min(0.92, Math.max(0.35, 1 - favorite.winRate / 100))
      : DEFAULT_UPSET[level]
  const prior = TICKET_BASE[level]
  const winDelta = (win - 80) * 0.35
  const placeDelta = (place - 80) * 0.28
  const upsetDelta = (upset - 0.62) * 18
  const crowded = race.horses.length >= 16 ? 4 : race.horses.length <= 10 ? -3 : 0
  const sprint = race.distance <= 1400 ? 3 : race.distance >= 2200 ? -2 : 0
  const strikeWinBoost = strategy.kind === "strike" ? 28 : 0
  const trifectaPenalty = upsetTier !== "低波乱" || strategy.kind === "pass" ? -28 : 0

  const tickets: TicketRoi[] = [
    { name: "単勝", roi: clampRoi(prior.単勝 + winDelta + sprint - crowded * 0.4 + strikeWinBoost) },
    { name: "複勝", roi: clampRoi(prior.複勝 + placeDelta) },
    { name: "ワイド", roi: clampRoi(prior.ワイド + placeDelta * 0.6 + upsetDelta * 0.4) },
    { name: "馬連", roi: clampRoi(prior.馬連 + winDelta * 0.5 + upsetDelta + crowded * 0.4 - sprint * 0.3) },
    { name: "3連複", roi: clampRoi(prior["3連複"] + placeDelta * 0.5 + upsetDelta + crowded * 0.6) },
    { name: "3連単", roi: clampRoi(prior["3連単"] + winDelta * 0.4 + upsetDelta * 1.2 + crowded - sprint + trifectaPenalty) },
  ]

  let best: TicketName
  if (strategy.kind === "strike") {
    best = "単勝"
  } else if (strategy.kind === "pass") {
    const safeTickets = tickets.filter((t) => t.name === "複勝" || t.name === "ワイド")
    best = safeTickets.reduce((lead, item) => (item.roi > lead.roi ? item : lead), safeTickets[0]!).name
  } else {
    const poolTickets = upsetTier !== "低波乱" ? tickets.filter((t) => t.name !== "3連単") : tickets
    best = poolTickets.reduce((lead, item) => (item.roi > lead.roi ? item : lead), poolTickets[0]!).name
  }

  const bandLabel =
    level === "本命戦" ? "1番人気" : level === "中波乱" ? "1〜3番人気" : level === "波乱含み" ? "2〜6番人気" : "4〜9番人気"
  const basis = `${level}（AI波乱度：${upsetTier}）の傾向に、${pool.scope} ${pool.rows.length}走のうち${bandLabel} ${base.starts}走の単勝回収${win.toFixed(0)}%・複勝回収${place.toFixed(0)}%と、1番人気の勝率${
    favorite.starts > 0 ? `${favorite.winRate.toFixed(0)}%` : "サンプル不足"
  }を重ねて換算しています。`
  return { tickets, best, basis }
}

function planOf(
  _best: TicketName,
  marks: MarkPick[],
  strategy: RaceStrategy,
  _upsetTier: "低波乱" | "中波乱" | "高波乱",
  preDraw = false
) {
  if (preDraw || marks.some((item) => item.number <= 0)) {
    return "馬番が6頭揃わないため、基本の固定買い目には入れません。"
  }
  return formatFixedPlan(marks.map((item) => item.number), strategy.kind).join("\n")
}

export function buildForecast(
  race: UpcomingRace,
  rows: ScoredHorse[],
  diagnosis: ChaosDiagnosis,
  entries: RaceEntry[],
  aiPrediction?: RaceAiPredictionBundle | null
): RaceForecast {
  const marks = selectMarks(rows, aiPrediction)
  const upsetTier = effectiveUpsetTier(diagnosis, aiPrediction)
  const strategy = evaluateRaceStrategy(race, rows, marks, diagnosis, aiPrediction)
  const priced = ticketRois(race, diagnosis.level, entries, strategy, upsetTier)
  return {
    marks,
    commentary: commentary(race, rows, diagnosis, marks, strategy, entries),
    tickets: priced.tickets,
    best: priced.best,
    plan: planOf(priced.best, marks, strategy, upsetTier, isPreDrawRace(race)),
    basis: priced.basis,
    strategy,
  }
}

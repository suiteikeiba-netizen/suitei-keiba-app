// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { evaluateRace, type CardRank } from "@/lib/card"
import { computeCoursePciBaseline, selectMarks } from "@/lib/forecast"
import { applyVenueDistanceSixMarkHybrid } from "@/lib/venue-distance-hybrid-marks"
import {
  buildCautionRescueContext,
  isCompleteMinefield,
  isDangerPopularHorse,
  isModalMinefield,
} from "@/lib/recovery-judgment"
import { isMaidenOrJumpRace, type StatBoard } from "@/lib/stat-plan"
import type { RaceEntry } from "@/lib/types"
import type { UpcomingRace } from "@/lib/upcoming"
import { approxPreRacePlaceOdds } from "@/lib/zero-base-engine"

export type ExpectancyTier = "teppan" | "chuan"

export type ExpectancyPick = {
  place: number
  venue: string
  raceNo: number
  raceName: string
  number: number
  name: string
  rank: CardRank
  score: number
  reasons: string
  /** 区分：8舞台高期待値特注（chuan） */
  tier?: ExpectancyTier
  /** 結果確定後の着順（未確定は null/undefined） */
  finish?: number | null
  /** 結果確定後の単勝払戻金（円・未的中は 0・未確定は null/undefined） */
  winPayout?: number | null
  /** 結果確定後の複勝払戻金（円・未的中は 0・未確定は null/undefined） */
  placePayout?: number | null
  /** 出走取消・競走除外。ロック済みの選出はそのまま、表示だけ返す。 */
  scratched?: boolean
}

export const EXPECTANCY_MIN_ODDS = 3.5
export const EXPECTANCY_MAX_ODDS = 25.0
export const EXPECTANCY_MAX_ODDS_EXCLUSIVE = 25.0001
export const EXPECTANCY_MIN_PLACE_PROB = 0.35
export const EXPECTANCY_MAX_PICKS = 10

const RANK_ORDER: Record<CardRank, number> = { S: 0, A: 1, B: 2, C: 3 }
const ALLOWED_MARKS = new Set(["◎", "○", "▲", "☆"])

function clampNum(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

function reasonLine(
  matchedLabels: string[],
  pPlace: number,
  evWin: number | null,
  evPlace: number | null
) {
  const head: string[] = [...matchedLabels]
  if (Number.isFinite(pPlace) && pPlace > 0) {
    head.push(`3着内率${Math.round(pPlace * 100)}%`)
  }
  if (typeof evWin === "number" && evWin >= 100) {
    head.push(`単勝EV${Math.round(evWin)}%`)
  } else if (typeof evPlace === "number" && evPlace >= 100) {
    head.push(`複勝EV${Math.round(evPlace)}%`)
  }
  return (head.length > 0 ? head : ["8舞台高期待値特注"]).slice(0, 3).join("・")
}

export type PrecomputedRaceForExpectancy = {
  evaluated?: ReturnType<typeof evaluateRace>
  statBoard?: StatBoard | null
}

/** 選択中の開催日の全場・全レースから、厳選注目馬（最大10頭・水増しなし可変枠）を選ぶ。 */
export function topExpectancy(
  races: UpcomingRace[],
  entries: RaceEntry[],
  aiByRaceId?: Map<string, RaceAiPredictionBundle>,
  precomputedByRaceId?: Map<string, PrecomputedRaceForExpectancy>
): ExpectancyPick[] {
  const byRace = new Map<string, RaceEntry[]>()
  for (const race of races) byRace.set(race.id, entries)
  return topExpectancyByRace(races, byRace, aiByRaceId, precomputedByRaceId)
}

/**
 * 厳選注目馬（最大10頭・水増しなし可変枠・8舞台ゼロベースモデル連動 高期待値精鋭版）：
 * 1. 対象レース：平場・特別・重賞（新馬・障害は除外。本編買い目の見送り有無には連動せず独立評価）。
 * 2. 印・オッズ条件：最新モデルの「単勝3.5倍以上の◎」および「○・▲・☆」（単勝3.5倍未満の堅い◎、無印・△・×は除外）、単勝 3.5〜25.0倍。
 * 3. モデル・バッジ条件：最新8舞台モデルの予測3着内率 P_place 35%以上、かつ単勝EVまたは複勝EVが100%以上、かつ存続30バッジの狙い目1軸以上・注意0軸。
 * 4. 3着内率・期待値バランス順に1レース最大1頭・同名馬重複除外で最大10頭まで選出（10頭未満でも水増ししない）。
 */
export function topExpectancyByRace(
  races: UpcomingRace[],
  entriesByRaceId: Map<string, RaceEntry[]>,
  aiByRaceId?: Map<string, RaceAiPredictionBundle>,
  precomputedByRaceId?: Map<string, PrecomputedRaceForExpectancy>
): ExpectancyPick[] {
  type Candidate = ExpectancyPick & {
    sortScore: number
    pPlace: number
    evWin: number
    evPlace: number
    winOdds: number
  }

  const allCandidates: Candidate[] = []

  for (const race of races) {
    // 新馬戦・障害戦は無条件除外（本編買い目の見送り有無には連動せず独立評価）
    if (isMaidenOrJumpRace(race)) continue
    const entries = entriesByRaceId.get(race.id) ?? []
    const aiBundle = aiByRaceId?.get(race.id) ?? null
    const aiByNumber = new Map<number, NonNullable<typeof aiBundle>["horses"][number]>()
    const aiByName = new Map<string, NonNullable<typeof aiBundle>["horses"][number]>()
    for (const horse of aiBundle?.horses ?? []) {
      if (horse.horseNumber > 0) aiByNumber.set(horse.horseNumber, horse)
      const name = horse.horse.trim()
      if (name) aiByName.set(name, horse)
    }

    const precomputed = precomputedByRaceId?.get(race.id)
    const evaluated =
      precomputed?.evaluated && precomputed.evaluated.length > 0
        ? precomputed.evaluated
        : evaluateRace(race, entries, aiBundle)

    const aiWinRankByKey = new Map<string, number>()
    const aiSortedRows = evaluated
      .filter((r) => !r.horse.scratched)
      .map((r) => {
        const named = aiByName.get(r.horse.name.trim())
        const aiH = r.horse.number > 0 ? (aiByNumber.get(r.horse.number) ?? named ?? null) : (named ?? null)
        const prob = r.evaluation.zeroBase?.pWin ?? (aiH && Number.isFinite(aiH.aiWinProb) ? aiH.aiWinProb : 0)
        return { row: r, prob }
      })
      .filter((x) => x.prob > 0)
      .sort((a, b) => b.prob - a.prob || b.row.evaluation.score - a.row.evaluation.score)
    aiSortedRows.forEach((x, idx) => aiWinRankByKey.set(x.row.horse.name.trim(), idx + 1))

    const trainBonusOf = (row: (typeof evaluated)[number]): number => {
      const plus = row.evaluation.scoreBreakdown?.plusItems ?? []
      for (const item of plus) {
        if (item.label.startsWith("調教評価") && Number.isFinite(item.points) && item.points > 0) return item.points
      }
      return 0
    }

    const { coursePci3, courseRpci } = computeCoursePciBaseline(race, entries)
    const baseMarks = selectMarks(evaluated, aiBundle, {
      surface: race.surface,
      distance: race.distance,
      chaosLevel:
        evaluated.find((r) => r.evaluation.zeroBaseChaos)?.evaluation.zeroBaseChaos?.tier ??
        aiBundle?.racePrediction?.upsetTier ??
        undefined,
      venue: race.venue,
      trackCondition: (race.surface === "ダート" ? race.goingDirt : race.goingTurf) ?? race.trackCondition,
      meetingDate: race.meetingDate,
      coursePci3,
      courseRpci,
      raceName: race.raceName,
      raceCondition: race.raceCondition,
      raceLabel: race.label,
    })
    const raceMarks = applyVenueDistanceSixMarkHybrid(
      race,
      baseMarks,
      evaluated.map((row) => ({ horse: row.horse, evaluation: row.evaluation }))
    )

    const markByNumber = new Map<number, string>()
    const markByName = new Map<string, string>()
    for (const m of raceMarks) {
      if (m.number > 0) markByNumber.set(m.number, m.mark)
      const n = m.name.trim()
      if (n) markByName.set(n, m.mark)
    }

    for (const row of evaluated) {
      if (row.horse.scratched) continue

      // 1. 印チェック：◎・○・▲・☆のみ対象（無印・△・×は除外）
      const mark =
        (row.horse.number > 0 ? markByNumber.get(row.horse.number) : undefined) ??
        markByName.get(row.horse.name.trim()) ??
        ""
      if (!ALLOWED_MARKS.has(mark)) continue

      // 2. オッズ条件：単勝 3.5〜25.0倍（単勝3.5倍未満の堅い◎および25.0倍超の大穴ノイズを除外）
      const winOdds = Number.isFinite(row.horse.winOdds) && row.horse.winOdds > 0 ? row.horse.winOdds : 0
      if (winOdds < EXPECTANCY_MIN_ODDS || winOdds > EXPECTANCY_MAX_ODDS) continue

      // 3. 8舞台ゼロベースモデル指標（P_place >= 35%、かつ 単勝EVまたは複勝EV >= 100%）
      const named = aiByName.get(row.horse.name.trim())
      const aiHorse = row.horse.number > 0 ? (aiByNumber.get(row.horse.number) ?? named ?? null) : (named ?? null)
      const zb = row.evaluation.zeroBase
      const pWin = zb?.pWin ?? (aiHorse && Number.isFinite(aiHorse.aiWinProb) ? aiHorse.aiWinProb : 0)
      const pPlace = zb?.pPlace ?? Math.min(0.95, pWin * 2.5)
      if (!Number.isFinite(pPlace) || pPlace < EXPECTANCY_MIN_PLACE_PROB) continue

      const evWin =
        zb?.evWin ??
        (aiHorse && typeof aiHorse.expectedRoi === "number" && Number.isFinite(aiHorse.expectedRoi)
          ? aiHorse.expectedRoi * 100
          : pWin > 0
            ? pWin * winOdds * 100
            : null)
      const placeOddsPre = zb?.placeOddsPre ?? approxPreRacePlaceOdds(winOdds)
      const evPlace =
        zb?.evPlace ?? (placeOddsPre !== null && pPlace > 0 ? Math.round(pPlace * placeOddsPre * 1000) / 10 : null)

      const hasHighEv = (evWin !== null && evWin >= 100) || (evPlace !== null && evPlace >= 100)
      if (!hasHighEv) continue

      // 4. 存続30バッジ基準：注意0軸（危険・地雷を完全排除）かつ 存続狙い目1軸以上
      const coldCnt = row.evaluation.modal15?.coldCount ?? row.evaluation.lowRoiCount ?? 0
      if (coldCnt > 0) continue

      const aiWinRank = aiWinRankByKey.get(row.horse.name.trim()) ?? aiHorse?.aiWinRank ?? 99
      const trainBonus = trainBonusOf(row)
      const rescueCtx = buildCautionRescueContext(row.evaluation, {
        aiWinRank: aiWinRank <= 2 ? aiWinRank : null,
        trainingBonus: trainBonus >= 2 ? trainBonus : null,
      })
      const modalHotCnt = row.evaluation.modal15?.hotCount ?? row.evaluation.highRoiCount ?? 0
      const completeMinefield = isCompleteMinefield({
        coldCount: coldCnt,
        hotCount: modalHotCnt,
        ev: evWin,
        ctx: rescueCtx,
      })
      const minefield = isModalMinefield(coldCnt, rescueCtx)
      const dangerPop = isDangerPopularHorse(row.horse.popularity, coldCnt, false, winOdds, rescueCtx)
      if (completeMinefield || minefield || dangerPop) continue

      const hasVerifiedHotBadge = Boolean(
        modalHotCnt >= 1 ||
          (zb && zb.conditionAdj > 0) ||
          row.evaluation.reboundFrontRunner?.isMatch ||
          row.evaluation.gradedPaceTreasure?.passesStructure ||
          row.evaluation.pedigreeTurf?.isSpecial ||
          row.evaluation.dirtOuterDebut?.passesBaseConditions ||
          row.evaluation.target5?.isTopJockeyUpgrade
      )
      if (!hasVerifiedHotBadge) continue

      const matchedLabels: string[] = [`${mark}・${zb?.stageId ?? "8舞台"}`]
      if (zb && zb.conditionReasons.length > 0 && zb.conditionAdj > 0) {
        matchedLabels.push(zb.conditionReasons[0]!)
      } else if (modalHotCnt >= 1) {
        matchedLabels.push(`狙い目${modalHotCnt}軸・注意0`)
      } else if (row.evaluation.target5?.isTopJockeyUpgrade) {
        matchedLabels.push("上位騎手乗替")
      }

      const evWinVal = evWin ?? 0
      const evPlaceVal = evPlace ?? 0
      const sortScore =
        pPlace * 60 + clampNum(evPlaceVal, 80, 125) * 0.4 + clampNum(evWinVal, 80, 130) * 0.2

      allCandidates.push({
        place: 0,
        venue: race.venue,
        raceNo: race.raceNo,
        raceName: race.raceName,
        number: row.horse.number,
        name: row.horse.name,
        rank: row.evaluation.rank,
        score: row.evaluation.score,
        reasons: reasonLine(matchedLabels, pPlace, evWin, evPlace),
        tier: "chuan",
        sortScore,
        pPlace,
        evWin: evWinVal,
        evPlace: evPlaceVal,
        winOdds,
      })
    }
  }

  // 同名馬重複は総合スコア最上位に統合
  const dedupByName = new Map<string, Candidate>()
  for (const cand of allCandidates) {
    const prev = dedupByName.get(cand.name)
    if (
      !prev ||
      cand.sortScore > prev.sortScore ||
      (cand.sortScore === prev.sortScore && (cand.evWin > prev.evWin || cand.score > prev.score))
    ) {
      dedupByName.set(cand.name, cand)
    }
  }

  // 3着内率・期待値バランス順に最大10頭まで選出（1レース最大1頭・水増しなし）
  const sorted = [...dedupByName.values()].sort(
    (a, b) =>
      b.sortScore - a.sortScore ||
      b.pPlace - a.pPlace ||
      b.evWin - a.evWin ||
      b.score - a.score ||
      RANK_ORDER[a.rank] - RANK_ORDER[b.rank] ||
      a.raceNo - b.raceNo ||
      a.number - b.number
  )

  const picked: ExpectancyPick[] = []
  const usedRaces = new Set<string>()
  for (const cand of sorted) {
    if (picked.length >= EXPECTANCY_MAX_PICKS) break
    const rk = `${cand.venue}|${cand.raceNo}`
    if (usedRaces.has(rk)) continue
    usedRaces.add(rk)
    picked.push({
      place: picked.length + 1,
      venue: cand.venue,
      raceNo: cand.raceNo,
      raceName: cand.raceName,
      number: cand.number,
      name: cand.name,
      rank: cand.rank,
      score: cand.score,
      reasons: cand.reasons,
      tier: "chuan",
    })
  }

  return picked
}

export function expectancyCaption(_dateLabel: string, _picks: ExpectancyPick[]) {
  return "#競馬予想 #データ競馬 #高期待値 #特注馬 #翠蹄 #JRA"
}

/** 厳選注目馬（最大10頭・可変枠）が1レース最大1頭（重複0件）の正常構成になっているか。 */
export function isHybridTop10Complete(picks: ExpectancyPick[]) {
  if (!Array.isArray(picks) || picks.length === 0 || picks.length > EXPECTANCY_MAX_PICKS) return false
  const uniqueRaces = new Set(picks.map((pick) => `${pick.venue}|${pick.raceNo}`))
  return uniqueRaces.size === picks.length
}

// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import {
  evaluateRace,
  isTarget5TopJockeyUpgrade,
  resolvePrevDoubleDigitLongshotPenalty,
  TARGET5_TOP_JOCKEY_CANONICAL_KEYS,
  type CardRank,
} from "@/lib/card"
import {
  buildStatBoard,
  emptyMaterials,
  isCompletePassSelection,
  isMaidenOrJumpRace,
  resolveStatPlanSelection,
  type StatBoard,
} from "@/lib/stat-plan"
import { computeCoursePciBaseline, selectMarks } from "@/lib/forecast"
import { jockeyCanonicalKey } from "@/lib/jockey-name"
import {
  buildCautionRescueContext,
  extractColdAxes,
  extractCourseHotCount,
  isCompleteMinefield,
  isDangerPopularHorse,
  isModalMinefield,
  isRecoveryOrMeasuredDanger,
} from "@/lib/recovery-judgment"
import type { RaceEntry } from "@/lib/types"
import type { UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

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
  /** 区分：伏兵・穴馬特注（chuan） */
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

export const EXPECTANCY_MIN_ODDS = 4.0
export const EXPECTANCY_MAX_ODDS_EXCLUSIVE = 50.0
export const EXPECTANCY_MAX_PICKS = 10

const RANK_ORDER: Record<CardRank, number> = { S: 0, A: 1, B: 2, C: 3 }

function reasonLine(
  matchedLabels: string[],
  winProb?: number | null,
  ev?: number | null
) {
  const head: string[] = [...matchedLabels]
  if (typeof ev === "number" && ev > 0) head.push(`期待値${Math.round(ev)}%`)
  if (typeof winProb === "number" && winProb > 0) head.push(`AI勝率${(winProb * 100).toFixed(1)}%`)
  return (head.length > 0 ? head : ["回収率100%超え伏兵特注"]).slice(0, 3).join("・")
}

function isTop14UpgradeSwitch(
  horse: Pick<UpcomingHorse, "jockey" | "prevJockey" | "priorJockeys" | "careerHistory" | "rideStreak">,
  evalPrevJockey?: string | null,
  target5TopJockeyUpgrade?: boolean
): boolean {
  if (target5TopJockeyUpgrade) return true
  const curKey = jockeyCanonicalKey(horse.jockey)
  if (!curKey || !TARGET5_TOP_JOCKEY_CANONICAL_KEYS.has(curKey)) return false
  const prevJockey =
    evalPrevJockey ??
    horse.prevJockey ??
    horse.careerHistory?.prev?.jockey ??
    (Array.isArray(horse.priorJockeys) && horse.priorJockeys.length > 0 ? horse.priorJockeys[0] : null)
  if (prevJockey) {
    return isTarget5TopJockeyUpgrade(horse.jockey, prevJockey)
  }
  return horse.rideStreak === "テン乗り"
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
 * 厳選注目馬（最大10頭・水増しなし可変枠・過去5年実測回収率100%超え伏兵・穴馬特注）：
 * 1. 除外条件：本命印（◎）、単勝3.9倍以下、単勝50.0倍以上、危険人気馬（注意軸重複）、前走二桁着順（免除なし）をすべて除外。
 * 2. 選出条件（対象オッズ帯：単勝4.0〜49.9倍）：
 *    ・条件A：4角通過順お宝4条件（回収率116%〜125%実績）
 *    ・条件B：前走上がり3F 1位 × 前走逃げ・先行脚質（4着以下惜敗／回収率138.1%実績）
 *    ・条件C：極端枠順バイアス特注（回収率155%〜253%実績）または 3歳古馬混合戦初挑戦（回収率104.1%実績）
 *    ・条件D：モーダル15軸の回収率100%超え（狙い目）を2軸以上保有し、かつ注意0軸の馬
 *    ・条件E：トップ14騎手への強化乗り替わり（非トップ騎手→トップ14名）＋ 単勝8.0〜30.0倍の伏兵
 * 3. 期待値順に1レース最大1頭・同名馬重複除外で最大10頭まで選出（10頭未満でも水増ししない）。
 */
export function topExpectancyByRace(
  races: UpcomingRace[],
  entriesByRaceId: Map<string, RaceEntry[]>,
  aiByRaceId?: Map<string, RaceAiPredictionBundle>,
  precomputedByRaceId?: Map<string, PrecomputedRaceForExpectancy>
): ExpectancyPick[] {
  type Candidate = ExpectancyPick & {
    winProb: number
    ev: number
    winOdds: number
    matchCount: number
  }

  const allCandidates: Candidate[] = []

  for (const race of races) {
    // 新馬戦・障害戦は完全見送り対象のため無条件除外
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
        return { row: r, prob: aiH && Number.isFinite(aiH.aiWinProb) ? aiH.aiWinProb : 0 }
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

    const rowDangerState = new Map<
      string,
      {
        isDanger: boolean
        isCompleteMinefield: boolean
        isDangerPopular: boolean
        rescueCtx: ReturnType<typeof buildCautionRescueContext>
      }
    >()
    for (const row of evaluated) {
      const named = aiByName.get(row.horse.name.trim())
      const aiHorse = row.horse.number > 0 ? (aiByNumber.get(row.horse.number) ?? named ?? null) : (named ?? null)
      const winProb = aiHorse && Number.isFinite(aiHorse.aiWinProb) ? aiHorse.aiWinProb : 0
      const winOdds = Number.isFinite(row.horse.winOdds) && row.horse.winOdds > 0 ? row.horse.winOdds : 0
      const ev = winProb > 0 && winOdds > 0 ? winProb * winOdds * 100 : 0
      const aiWinRank = aiWinRankByKey.get(row.horse.name.trim()) ?? aiHorse?.aiWinRank ?? 99
      const trainBonus = trainBonusOf(row)
      const coldCnt = row.evaluation.modal15?.coldCount ?? row.evaluation.lowRoiCount ?? 0
      const hotCnt = row.evaluation.modal15?.hotCount ?? row.evaluation.highRoiCount ?? 0
      const rescueCtx = buildCautionRescueContext(row.evaluation, {
        aiWinRank: aiWinRank <= 2 ? aiWinRank : null,
        trainingBonus: trainBonus >= 2 ? trainBonus : null,
      })
      const completeMinefield = isCompleteMinefield({
        coldCount: coldCnt,
        hotCount: hotCnt,
        ev: ev > 0 ? ev : null,
        ctx: rescueCtx,
      })
      const minefield = isModalMinefield(coldCnt, rescueCtx)
      const isDangerPop = isDangerPopularHorse(
        row.horse.popularity,
        coldCnt,
        Boolean(row.evaluation.jockeyGateDanger),
        row.horse.winOdds,
        rescueCtx
      )
      const isDanger =
        completeMinefield ||
        minefield ||
        isDangerPop ||
        isRecoveryOrMeasuredDanger(coldCnt, Boolean(row.evaluation.jockeyGateDanger), row.horse.winOdds, rescueCtx)
      rowDangerState.set(row.horse.name.trim(), {
        isDanger,
        isCompleteMinefield: completeMinefield,
        isDangerPopular: isDangerPop,
        rescueCtx,
      })
    }

    const evalByKey: Record<
      string,
      {
        score?: number
        rank?: CardRank
        isTopJockeyAxisBoost?: boolean
        lowRoiCount: number
        highRoiCount: number
        goodFactorCount: number
        modalHotCount?: number
        modalColdCount?: number
        modalColdAxes?: string[]
        modalCourseHotCount?: number
        pureModalScore?: number
        v2027?: (typeof evaluated)[number]["evaluation"]["v2027"]
      }
    > = {}
    for (const row of evaluated) {
      const snap = {
        score: row.evaluation.score,
        rank: row.evaluation.rank,
        isTopJockeyAxisBoost: Boolean(row.evaluation.target5?.isTopJockeyAxisBoost),
        lowRoiCount: row.evaluation.lowRoiCount ?? 0,
        highRoiCount: row.evaluation.highRoiCount ?? 0,
        goodFactorCount: row.evaluation.goodFactorCount ?? 0,
        modalHotCount: row.evaluation.modal15?.hotCount,
        modalColdCount: row.evaluation.modal15?.coldCount,
        modalColdAxes: extractColdAxes(row.evaluation),
        modalCourseHotCount: extractCourseHotCount(row.evaluation),
        pureModalScore: row.evaluation.modal15?.pureScore,
        v2027: row.evaluation.v2027,
      }
      if (row.horse.number > 0) evalByKey[String(row.horse.number)] = snap
      evalByKey[`name:${row.horse.name}`] = snap
    }

    const { coursePci3, courseRpci } = computeCoursePciBaseline(race, entries)
    const raceMarks = selectMarks(evaluated, aiBundle, {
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

    const statBoard = precomputed?.statBoard ?? buildStatBoard(race, evalByKey, aiBundle, emptyMaterials(), raceMarks)
    const sel = resolveStatPlanSelection(statBoard)
    if (isCompletePassSelection(sel) || sel.mode === "graded-pass") {
      continue
    }

    const honmeiPick = raceMarks.find((m) => m.mark === "◎") ?? null
    const honmeiNumber = honmeiPick && honmeiPick.number > 0 ? honmeiPick.number : null
    const honmeiName = honmeiPick?.name.trim() ?? ""

    for (const row of evaluated) {
      if (row.horse.scratched) continue

      // 除外1: 本命印（◎）を排除
      const isHonmei =
        (honmeiNumber !== null && row.horse.number === honmeiNumber) ||
        (honmeiName !== "" && row.horse.name.trim() === honmeiName)
      if (isHonmei) continue

      // 除外2・3: 単勝3.9倍以下の過剰人気馬・単勝50.0倍以上の大穴を排除（対象オッズ帯：4.0〜49.9倍）
      const winOdds = Number.isFinite(row.horse.winOdds) && row.horse.winOdds > 0 ? row.horse.winOdds : 0
      if (winOdds < EXPECTANCY_MIN_ODDS || winOdds >= EXPECTANCY_MAX_ODDS_EXCLUSIVE) continue

      const named = aiByName.get(row.horse.name.trim())
      const aiHorse = row.horse.number > 0 ? (aiByNumber.get(row.horse.number) ?? named ?? null) : (named ?? null)
      const winProb = aiHorse && Number.isFinite(aiHorse.aiWinProb) ? aiHorse.aiWinProb : 0
      const ev =
        aiHorse && typeof aiHorse.expectedRoi === "number" && Number.isFinite(aiHorse.expectedRoi)
          ? aiHorse.expectedRoi * 100
          : winProb > 0 && winOdds > 0
            ? winProb * winOdds * 100
            : 0

      // 除外4: 危険人気馬（注意軸重複・注意2軸以上・危険フラグ）を排除
      const coldCnt = row.evaluation.modal15?.coldCount ?? row.evaluation.lowRoiCount ?? 0
      const hotCnt = row.evaluation.modal15?.hotCount ?? row.evaluation.highRoiCount ?? 0
      const st = rowDangerState.get(row.horse.name.trim())
      if (coldCnt >= 2 || st?.isDanger || st?.isCompleteMinefield || st?.isDangerPopular || row.evaluation.jockeyGateDanger) {
        continue
      }

      // 除外5: 前走二桁着順（免除なし）をすべて除外
      const v2027 = row.evaluation.v2027
      const hasPrevDoubleDigit =
        row.horse.prevFinish !== null && Number.isFinite(row.horse.prevFinish) && row.horse.prevFinish >= 10
      const isPrevDoubleDigitExempt = Boolean(
        v2027?.hasCorner4Treasure ||
          row.evaluation.target5?.isTopJockeyDoubleDigitExempt ||
          row.evaluation.target5?.isCloseMarginDoubleDigitExempt ||
          (row.horse.prevMarginSec !== null &&
            Number.isFinite(row.horse.prevMarginSec) &&
            row.horse.prevMarginSec <= 0.6)
      )
      const prevDoubleDigit = resolvePrevDoubleDigitLongshotPenalty(
        row.horse,
        {
          ...row.evaluation,
          prevJockey: row.evaluation.prevJockey ?? row.horse.prevJockey ?? null,
          corner4TreasureHit: Boolean(v2027?.hasCorner4Treasure),
        },
        aiHorse
      )
      if ((hasPrevDoubleDigit && !isPrevDoubleDigitExempt) || prevDoubleDigit.excluded) {
        continue
      }

      // 選出条件A〜E（過去5年実測100%超え条件のいずれかに該当）
      const matchedLabels: string[] = []

      // 条件A：4角通過順お宝4条件（回収率116%〜125%実績）
      if (v2027?.hasCorner4Treasure) {
        matchedLabels.push("4角通過順お宝")
      }
      // 条件B：前走上がり3F 1位 × 前走逃げ・先行脚質（4着以下惜敗／回収率138.1%実績）
      if (v2027?.hasPrevAgari1FrontLoss) {
        matchedLabels.push("前走上がり1位×先行惜敗")
      }
      // 条件C：極端枠順バイアス特注（回収率155%〜253%実績）または 3歳古馬混合戦初挑戦（回収率104.1%実績）
      if (v2027?.hasExtremeGateBias) {
        matchedLabels.push("極端枠順バイアス特注")
      } else if (v2027?.hasFirst3yoVsOlder) {
        matchedLabels.push("3歳古馬混合初挑戦")
      }
      // 条件D：モーダル15軸の回収率100%超え（狙い目）を2軸以上保有し、かつ注意0軸の馬
      if (hotCnt >= 2 && coldCnt === 0) {
        matchedLabels.push(`15軸狙い目${hotCnt}軸・注意0`)
      }
      // 条件E：トップ14騎手への強化乗り替わり（非トップ騎手→トップ14名）＋ 単勝8.0〜30.0倍の伏兵
      const isTop14Upgrade = isTop14UpgradeSwitch(
        row.horse,
        row.evaluation.prevJockey ?? null,
        Boolean(row.evaluation.target5?.isTopJockeyUpgrade)
      )
      if (isTop14Upgrade && winOdds >= 8.0 && winOdds <= 30.0) {
        matchedLabels.push("トップ14騎手強化乗替")
      }

      if (matchedLabels.length === 0) continue

      allCandidates.push({
        place: 0,
        venue: race.venue,
        raceNo: race.raceNo,
        raceName: race.raceName,
        number: row.horse.number,
        name: row.horse.name,
        rank: row.evaluation.rank,
        score: row.evaluation.score,
        reasons: reasonLine(matchedLabels, winProb > 0 ? winProb : null, ev > 0 ? ev : null),
        tier: "chuan",
        winProb,
        ev,
        winOdds,
        matchCount: matchedLabels.length,
      })
    }
  }

  // 同名馬重複は期待値・スコア最上位に統合
  const dedupByName = new Map<string, Candidate>()
  for (const cand of allCandidates) {
    const prev = dedupByName.get(cand.name)
    if (
      !prev ||
      cand.ev > prev.ev ||
      (cand.ev === prev.ev && (cand.matchCount > prev.matchCount || cand.score > prev.score))
    ) {
      dedupByName.set(cand.name, cand)
    }
  }

  // 期待値順に最大10頭まで選出（1レース最大1頭・10頭に満たない日は水増しなし）
  const sorted = [...dedupByName.values()].sort(
    (a, b) =>
      b.ev - a.ev ||
      b.matchCount - a.matchCount ||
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

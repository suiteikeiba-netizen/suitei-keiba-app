// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import {
  evaluateRace,
  MAX_HONMEI_ODDS,
  resolveCourseBaselineBonus,
  resolvePrevDoubleDigitLongshotPenalty,
  rideFamiliarity,
  type CardRank,
} from "@/lib/card"
import { buildStatBoard, emptyMaterials, isCompletePassSelection, isMaidenOrJumpRace, resolveStatPlanSelection, type StatBoard } from "@/lib/stat-plan"
import { computeCoursePciBaseline, selectMarks } from "@/lib/forecast"
import {
  buildCautionRescueContext,
  extractColdAxes,
  extractCourseHotCount,
  isCompleteMinefield,
  isDangerPopularHorse,
  isModalHotCluster,
  isModalMinefield,
  isRecoveryOrMeasuredDanger,
} from "@/lib/recovery-judgment"
import {
  GRADED_PACE_TREASURE_BADGE_LABEL,
  isGradedPaceTreasureHit,
} from "@/lib/graded-pace-treasure-filter"
import {
  DIRT_OUTER_DEBUT_BADGE_LABEL,
  isDirtOuterDebutTreasureHit,
} from "@/lib/dirt-outer-debut-filter"
import type { RaceEntry } from "@/lib/types"
import type { UpcomingRace } from "@/lib/upcoming"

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
  /** ハイブリッド注目馬10選区分：teppan=鉄板軸（前半5頭）、chuan=妙味中穴（後半5頭） */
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

const RANK_ORDER: Record<CardRank, number> = { S: 0, A: 1, B: 2, C: 3 }

function reasonLine(
  tags: string[],
  rideStreak: string,
  winProb?: number | null,
  ev?: number | null,
  tier?: ExpectancyTier,
  pureModalScore?: number | null
) {
  const labels = tags.map((tag) => (tag === "継続好走" ? rideStreak : tag)).filter((tag) => tag !== "突出材料なし")
  const head: string[] = []
  if (tier === "chuan" && typeof pureModalScore === "number" && pureModalScore > 0) {
    head.push(`純粋15軸+${pureModalScore}点`)
  }
  if (typeof winProb === "number" && winProb > 0) head.push(`AI勝率${(winProb * 100).toFixed(1)}%`)
  if (tier === "chuan" && typeof ev === "number" && ev > 0) head.push(`期待値${Math.round(ev)}%`)
  const merged = [...head, ...labels]
  return (merged.length > 0 ? merged : ["新AI総合スコア上位"]).slice(0, 3).join("・")
}

export type PrecomputedRaceForExpectancy = {
  evaluated?: ReturnType<typeof evaluateRace>
  statBoard?: StatBoard | null
}

/** 選択中の開催日の全場・全レースから、ハイブリッド注目馬10選（鉄板軸5頭＋妙味中穴5頭）を選ぶ。 */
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
 * ハイブリッド注目馬10選（本番統計開始日以降のみ集計対象・同名馬重複除外・1レース最大1頭・単勝50倍未満）：
 * ・前半5頭 [鉄板軸]（最大5頭）：完全地雷・未救済危険人気馬を除外（救済済み危険人気馬は対象復帰）、
 *   5年PIT黄金パターン（夏3歳古馬混合の3歳AI上位・ダート重不良AI勝率1位・AI勝率1位×好調教/注意0〜1・冬中3〜8週×調教加点・芝3勝OP短距離AIスコア1位）を優先加算して選出。
 * ・後半5頭 [純粋15軸・妙味穴]（最大5頭）：完全地雷・裏付けなしEV150%以上単独を外し、
 *   5年PIT黄金パターン（注目2軸+×調教加点×EV100〜149%・狙い目集約・エンジンB+6×鞍上強化/前走Hペース・芝道悪クッション血統/道悪実績）を単勝8.0〜50.0倍帯から最優先選出。
 */
export function topExpectancyByRace(
  races: UpcomingRace[],
  entriesByRaceId: Map<string, RaceEntry[]>,
  aiByRaceId?: Map<string, RaceAiPredictionBundle>,
  precomputedByRaceId?: Map<string, PrecomputedRaceForExpectancy>
): ExpectancyPick[] {
  type Candidate = ExpectancyPick & {
    winProb: number
    teppanPriorityScore: number
    ev: number
    winOdds: number
    popularity: number
    pureModalScore: number
    chuanGoldenTier: number
    treasureBoost: number
    hasNewTreasure: boolean
    hasEmpiricalTreasure: boolean
    empiricalTreasureLabels: string[]
    hasBaselinePlus3: boolean
    safeRank: number
    coldCount: number
    isDanger: boolean
    isCompleteMinefield: boolean
    isPrevDoubleDigitExcluded: boolean
  }

  const allCandidates: Candidate[] = []
  let hasAnyAi = false

  for (const race of races) {
    // 新馬戦・障害戦は完全見送り対象のため注目馬10選から無条件除外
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

    const scoreSortedRows = evaluated
      .filter((r) => !r.horse.scratched)
      .sort((a, b) => b.evaluation.score - a.evaluation.score || a.horse.number - b.horse.number)
    const scoreRankByName = new Map<string, number>()
    scoreSortedRows.forEach((r, idx) => scoreRankByName.set(r.horse.name.trim(), idx + 1))

    const trainBonusOf = (row: (typeof evaluated)[number]): number => {
      const plus = row.evaluation.scoreBreakdown?.plusItems ?? []
      for (const item of plus) {
        if (item.label.startsWith("調教評価") && Number.isFinite(item.points) && item.points > 0) return item.points
      }
      return 0
    }

    const rowDangerState = new Map<string, { isDanger: boolean; isCompleteMinefield: boolean; rescueCtx: ReturnType<typeof buildCautionRescueContext>; trainBonus: number; aiWinRank: number }>()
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
      const isDanger =
        completeMinefield ||
        minefield ||
        isRecoveryOrMeasuredDanger(coldCnt, Boolean(row.evaluation.jockeyGateDanger), row.horse.winOdds, rescueCtx)
      rowDangerState.set(row.horse.name.trim(), { isDanger, isCompleteMinefield: completeMinefield, rescueCtx, trainBonus, aiWinRank })
    }

    const activeNonDanger = evaluated
      .filter((row) => {
        const st = rowDangerState.get(row.horse.name.trim())
        return !row.horse.scratched && !st?.isDanger && !(row.horse.winOdds >= 100)
      })
      .sort((a, b) => {
        const diff = b.evaluation.score - a.evaluation.score
        if (diff !== 0) return diff
        const probA = (a.horse.number > 0 ? aiByNumber.get(a.horse.number) : aiByName.get(a.horse.name.trim()))?.aiWinProb ?? 0
        const probB = (b.horse.number > 0 ? aiByNumber.get(b.horse.number) : aiByName.get(b.horse.name.trim()))?.aiWinProb ?? 0
        return probB - probA || a.horse.number - b.horse.number
      })
    // stat-plan.ts（resolveStatPlanSelection）を唯一の正とし、完全見送り（data-pass）および重賞統計見送り（graded-pass）は注目馬10選から完全除外
    {
      const evalByKey: Record<string, {
        lowRoiCount: number
        highRoiCount: number
        goodFactorCount: number
        modalHotCount?: number
        modalColdCount?: number
        modalColdAxes?: string[]
        modalCourseHotCount?: number
        pureModalScore?: number
        cautionRescue?: ReturnType<typeof buildCautionRescueContext>
      }> = {}
      for (const row of evaluated) {
        const st = rowDangerState.get(row.horse.name.trim())
        const snap = {
          lowRoiCount: row.evaluation.lowRoiCount ?? 0,
          highRoiCount: row.evaluation.highRoiCount ?? 0,
          goodFactorCount: row.evaluation.goodFactorCount ?? 0,
          modalHotCount: row.evaluation.modal15?.hotCount,
          modalColdCount: row.evaluation.modal15?.coldCount,
          modalColdAxes: extractColdAxes(row.evaluation),
          modalCourseHotCount: extractCourseHotCount(row.evaluation),
          pureModalScore: row.evaluation.modal15?.pureScore,
          cautionRescue: st?.rescueCtx ?? buildCautionRescueContext(row.evaluation),
          v2027: row.evaluation.v2027,
        }
        if (row.horse.number > 0) evalByKey[String(row.horse.number)] = snap
        evalByKey[`name:${row.horse.name}`] = snap
      }
      const { coursePci3, courseRpci } = computeCoursePciBaseline(race, entries)
      const raceMarks = selectMarks(evaluated, aiBundle, {
        surface: race.surface,
        distance: race.distance,
        chaosLevel: aiBundle?.racePrediction?.upsetTier ?? undefined,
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
      // 注目馬10選の[鉄板軸]優先順位を、プラス案2反映後の最終◎・○と完全一致させる
      const honmeiMarkName = raceMarks.find((m) => m.mark === "◎")?.name.trim()
      const taikouMarkName = raceMarks.find((m) => m.mark === "○")?.name.trim()
      if (activeNonDanger.length > 0 && (honmeiMarkName || taikouMarkName)) {
        activeNonDanger.sort((a, b) => {
          const rankMark = (name: string) =>
            name === honmeiMarkName ? 0 : name === taikouMarkName ? 1 : 2
          const ma = rankMark(a.horse.name.trim())
          const mb = rankMark(b.horse.name.trim())
          if (ma !== mb) return ma - mb
          return b.evaluation.score - a.evaluation.score
        })
      }
    }
    if (activeNonDanger.length === 0) continue
    const safeRankByName = new Map<string, number>()
    activeNonDanger.forEach((row, idx) => safeRankByName.set(row.horse.name, idx + 1))

    // レース共通の季節・馬場・クラスコンテキスト（5年PIT黄金パターン判定用）
    const monthStr = race.meetingDate && race.meetingDate.length >= 7 ? race.meetingDate.slice(5, 7) : ""
    const raceMonth = monthStr ? Number(monthStr) : null
    const raceGoing = ((race.surface === "ダート" ? race.goingDirt : race.goingTurf) ?? race.trackCondition ?? "").trim()
    const isHeavyGoing = raceGoing === "重" || raceGoing === "不良"
    const isDirtHeavy = race.surface === "ダート" && isHeavyGoing
    const isTurfHeavy = race.surface === "芝" && isHeavyGoing
    const isWinter = raceMonth !== null && (raceMonth === 12 || raceMonth <= 2)
    const isMixed3yo4yoSummer =
      raceMonth !== null &&
      raceMonth >= 6 &&
      raceMonth <= 9 &&
      race.horses.some((h) => !h.scratched && h.age === 3) &&
      race.horses.some((h) => !h.scratched && h.age >= 4)
    const condText = `${race.raceCondition ?? ""} ${race.raceName} ${race.gradeCode ?? ""}`
    const isTurf3OpShort =
      race.surface === "芝" &&
      race.distance <= 1400 &&
      (condText.includes("3勝") ||
        condText.includes("1600万") ||
        condText.includes("オープン") ||
        condText.includes("OP") ||
        condText.includes("G1") ||
        condText.includes("G2") ||
        condText.includes("G3") ||
        condText.includes("重賞"))

    const activeHorsesForPace = race.horses.filter((h) => !h.scratched)
    const nigeCount = activeHorsesForPace.filter((h) => h.runningStyle === "逃げ").length
    const frontCount = activeHorsesForPace.filter((h) => h.runningStyle === "逃げ" || h.runningStyle === "先行").length
    const frontRatio = activeHorsesForPace.length > 0 ? frontCount / activeHorsesForPace.length : 0
    const isSlowPaceExpected = nigeCount === 0 || frontRatio <= 0.25

    // 各馬の過去好走時（3着以内）平均PCIを過去走から算出（スロー想定×瞬発PCI>53・芝重不良×持続PCI<=48判定用）
    const goodPciAggByHorse = new Map<string, { sum: number; count: number }>()
    for (const entry of entries) {
      if (entry.date >= race.meetingDate || entry.finish <= 0 || entry.finish > 3) continue
      if (typeof entry.pci !== "number" || !Number.isFinite(entry.pci)) continue
      const hName = entry.horse.trim()
      if (!hName) continue
      const cur = goodPciAggByHorse.get(hName) ?? { sum: 0, count: 0 }
      cur.sum += entry.pci
      cur.count += 1
      goodPciAggByHorse.set(hName, cur)
    }

    for (const row of evaluated) {
      if (row.horse.scratched) continue
      if (row.horse.winOdds >= MAX_HONMEI_ODDS) continue
      const named = aiByName.get(row.horse.name.trim())
      const aiHorse = row.horse.number > 0 ? (aiByNumber.get(row.horse.number) ?? named ?? null) : (named ?? null)
      const winProb = aiHorse && Number.isFinite(aiHorse.aiWinProb) ? aiHorse.aiWinProb : 0
      if (winProb > 0) hasAnyAi = true
      const winOdds = Number.isFinite(row.horse.winOdds) && row.horse.winOdds > 0 ? row.horse.winOdds : 0
      const ev = winProb > 0 && winOdds > 0 ? winProb * winOdds * 100 : 0
      const st = rowDangerState.get(row.horse.name.trim())
      const isDanger = st?.isDanger ?? Boolean(row.evaluation.lowRoi || row.evaluation.jockeyGateDanger)
      const completeMinefield = st?.isCompleteMinefield ?? false
      const aiWinRank = st?.aiWinRank ?? 99
      const trainBonus = st?.trainBonus ?? 0
      const scoreRank = scoreRankByName.get(row.horse.name.trim()) ?? 99
      const hasBaselinePlus3 = Boolean(
        row.evaluation.scoreBreakdown?.plusItems.some((item) => item.label === "基準指数+3超" || item.label === "基準点+3超")
      )
      const safeRank = safeRankByName.get(row.horse.name) ?? 99
      const pureModalScore = row.evaluation.modal15?.pureScore ?? row.evaluation.scoreBreakdown?.modal15Points ?? 0
      const coldCnt = row.evaluation.modal15?.coldCount ?? row.evaluation.lowRoiCount ?? 0
      const hotCnt = row.evaluation.modal15?.hotCount ?? row.evaluation.highRoiCount ?? 0
      const rescueCtx = st?.rescueCtx ?? buildCautionRescueContext(row.evaluation)
      const isDangerPop = isDangerPopularHorse(
        row.horse.popularity,
        coldCnt,
        Boolean(row.evaluation.jockeyGateDanger),
        row.horse.winOdds,
        rescueCtx
      )
      const isMinefield = isModalMinefield(coldCnt, rescueCtx)
      const hitGradedPace = isGradedPaceTreasureHit({
        summary: row.evaluation.gradedPaceTreasure,
        horse: row.horse,
        peers: race.horses,
        aiWinProb: winProb,
        expectedRoi: ev > 0 ? ev : null,
      })
      const hitDirtOuterDebut = isDirtOuterDebutTreasureHit({
        summary: row.evaluation.dirtOuterDebut,
        horse: row.horse,
        aiWinProb: winProb,
        expectedRoi: ev > 0 ? ev : null,
        isDangerPopular: isDangerPop,
        isMinefield,
      })
      const hasNewTreasure = hitGradedPace || hitDirtOuterDebut
      const treasureBoost = (hitGradedPace ? 6 : 0) + (hitDirtOuterDebut ? 6 : 0)

      // 前走二桁着順（10着以下）×4番人気以下×お宝非該当の除外判定
      const prevDoubleDigit = resolvePrevDoubleDigitLongshotPenalty(row.horse, row.evaluation, aiHorse)
      const isPrevDoubleDigitExcluded = prevDoubleDigit.excluded

      // 基準タイム超え・コース好相性（騎手・調教師・種牡馬）の鉄板軸強化判定
      const courseBaseline = resolveCourseBaselineBonus(
        row.horse,
        race,
        coldCnt,
        row.evaluation.bestCourseClass ?? row.horse.bestCourseClass ?? null
      )
      const plusItems = row.evaluation.scoreBreakdown?.plusItems ?? []
      const hasCourseAffinityJockey = plusItems.some(
        (item) => item.label.includes("コース好相性騎手") || item.label.startsWith("騎手×コース")
      )
      const hasCourseAffinityTrainer = plusItems.some(
        (item) => item.label.includes("コース好相性調教師") || item.label.startsWith("調教師×コース")
      )
      const hasCourseAffinitySire = plusItems.some(
        (item) => item.label.includes("種牡馬コース得意") || item.label.startsWith("種牡馬×コース")
      )
      const courseAffinityHits =
        (hasCourseAffinityJockey ? 1 : 0) + (hasCourseAffinityTrainer ? 1 : 0) + (hasCourseAffinitySire ? 1 : 0)

      // 5年PIT実測に基づく鉄板軸優先スコア加算
      const iv = (row.horse.interval ?? "").trim()
      const isMid3to8 =
        iv === "中3週" || iv === "中4週" || iv === "中5週" || iv === "中6週" || iv === "中7週" || iv === "中8週" || iv === "中4〜8週" || iv === "中3〜8週"
      let teppanGoldenBonus = 0
      if (isMixed3yo4yoSummer && row.horse.age === 3 && aiWinRank <= 2) teppanGoldenBonus += 0.12
      if (isDirtHeavy && aiWinRank === 1) teppanGoldenBonus += 0.10
      if (isTurf3OpShort && scoreRank === 1) teppanGoldenBonus += 0.08
      if (isWinter && isMid3to8 && trainBonus >= 2) teppanGoldenBonus += 0.07
      if (aiWinRank === 1 && (trainBonus >= 4 || coldCnt <= 1)) teppanGoldenBonus += 0.05
      if (hasBaselinePlus3) teppanGoldenBonus += 0.02
      if (courseBaseline.beatsBaseline && coldCnt === 0) teppanGoldenBonus += 0.06
      else if (courseBaseline.beatsBaseline && coldCnt === 1) teppanGoldenBonus += 0.02
      if (courseAffinityHits >= 2) teppanGoldenBonus += 0.07
      else if (courseAffinityHits === 1) teppanGoldenBonus += 0.04
      if (row.evaluation.rank === "S" && coldCnt <= 1) teppanGoldenBonus += 0.04
      else if (row.evaluation.rank === "A" && coldCnt <= 1) teppanGoldenBonus += 0.02
      if (row.evaluation.target5?.isTopJockeyAxisBoost) teppanGoldenBonus += 0.05
      const teppanPriorityScore = winProb + teppanGoldenBonus

      // 直近5年（21.9万走）実測回収率93〜128%のお宝7系統＋スロー想定×瞬発PCI>53の判定（4番人気以下×EV100%以上）
      const isPop4OrLower =
        (Number.isFinite(row.horse.popularity) && row.horse.popularity >= 4) ||
        ((!Number.isFinite(row.horse.popularity) || row.horse.popularity === 0) && winOdds >= 6.0)
      const pciAgg = goodPciAggByHorse.get(row.horse.name.trim())
      const horseBestPci =
        pciAgg && pciAgg.count > 0
          ? pciAgg.sum / pciAgg.count
          : typeof row.horse.prevPci === "number" && Number.isFinite(row.horse.prevPci)
            ? row.horse.prevPci
            : null
      const prevDist =
        typeof row.horse.prevDistance === "number" && Number.isFinite(row.horse.prevDistance) && row.horse.prevDistance > 0
          ? row.horse.prevDistance
          : null
      const empiricalTreasureLabels: string[] = []
      if (isPop4OrLower && ev >= 100) {
        if (isTurfHeavy && ((horseBestPci !== null && horseBestPci <= 48) || row.evaluation.heavyTurfPci?.isMatch)) {
          empiricalTreasureLabels.push("芝重不良×持続PCI特注")
        }
        if (race.venue === "東京" && race.surface === "芝" && race.distance <= 1400) {
          empiricalTreasureLabels.push("東京芝短距離×EV100%+")
        }
        if (prevDist !== null && race.distance - prevDist <= -400 && row.horse.runningStyle === "先行") {
          empiricalTreasureLabels.push("距離短縮400m+×先行×EV100%+")
        }
        if (race.venue === "京都" && race.surface === "ダート" && race.distance >= 1600 && race.distance <= 1800) {
          empiricalTreasureLabels.push("京都ダマイル×EV100%+")
        }
        if (race.venue === "中山" && race.surface === "芝" && race.distance >= 2000) {
          empiricalTreasureLabels.push("中山芝2000m+×EV100%+")
        }
        if (race.surface === "ダート" && (row.horse.gate === 7 || row.horse.gate === 8) && row.horse.runningStyle === "先行") {
          empiricalTreasureLabels.push("ダ外枠先行×EV100%+")
        }
        if (race.venue === "阪神" && race.surface === "ダート" && race.distance >= 2000) {
          empiricalTreasureLabels.push("阪神ダ2000m+×EV100%+")
        }
        if (isSlowPaceExpected && horseBestPci !== null && horseBestPci > 53) {
          empiricalTreasureLabels.push("スロー想定×瞬発PCI>53")
        }
      }
      for (const tItem of row.evaluation.target5?.items ?? []) {
        if (tItem.isTreasure && !empiricalTreasureLabels.includes(tItem.label)) {
          empiricalTreasureLabels.push(tItem.label)
        }
      }
      const hasEmpiricalTreasure = empiricalTreasureLabels.length > 0
      const effectiveTreasureBoost = treasureBoost + (hasEmpiricalTreasure ? 8 : 0)

      // 5年PIT実測に基づく妙味穴優先ティア（0が最優先、裏付けなしEV150%以上単独は非優先）
      const inEv100to149 = ev >= 100 && ev < 150
      const evUnder150 = ev < 150
      const isHotCluster = isModalHotCluster(hotCnt, coldCnt)
      const isUpgradeTennori =
        rideFamiliarity(row.horse) === "first" &&
        typeof row.horse.jockeyRideSample?.winRate === "number" &&
        typeof row.horse.prevJockeyRideSample?.winRate === "number" &&
        row.horse.jockeyRideSample.winRate - row.horse.prevJockeyRideSample.winRate >= 8
      const isPrevHighPace =
        row.evaluation.tags.includes("前走ハイペース善戦") ||
        (typeof row.horse.prevPci === "number" &&
          Number.isFinite(row.horse.prevPci) &&
          row.horse.prevPci < 50 &&
          ((row.horse.prevFinish !== null && row.horse.prevFinish > 0 && row.horse.prevFinish <= 3) ||
            (row.horse.prevMarginSec !== null && Number.isFinite(row.horse.prevMarginSec) && row.horse.prevMarginSec <= 0.3)))
      const hasMudAptitude = Boolean(
        (row.evaluation.cushionPedigree?.isCushionPedigreeGood && !row.evaluation.cushionPedigree?.isCushionMine) ||
          row.evaluation.heavyTurfPci?.isMatch
      )
      let chuanGoldenTier = 9
      if (hasEmpiricalTreasure) chuanGoldenTier = 0
      else if (hotCnt >= 2 && trainBonus >= 2 && inEv100to149) chuanGoldenTier = 0
      else if (isHotCluster && inEv100to149) chuanGoldenTier = 1
      else if (pureModalScore >= 6 && (isUpgradeTennori || isPrevHighPace) && evUnder150) chuanGoldenTier = 2
      else if (isTurfHeavy && hasMudAptitude && inEv100to149) chuanGoldenTier = 2
      else if (isHotCluster && evUnder150) chuanGoldenTier = 3
      else if ((pureModalScore >= 6 || hasNewTreasure) && inEv100to149) chuanGoldenTier = 4
      else if ((pureModalScore >= 6 || hasNewTreasure) && evUnder150) chuanGoldenTier = 5

      const extraTags = [
        ...empiricalTreasureLabels,
        hitGradedPace ? GRADED_PACE_TREASURE_BADGE_LABEL : "",
        hitDirtOuterDebut ? DIRT_OUTER_DEBUT_BADGE_LABEL : "",
        ...row.evaluation.tags,
      ].filter(Boolean)
      allCandidates.push({
        place: 0,
        venue: race.venue,
        raceNo: race.raceNo,
        raceName: race.raceName,
        number: row.horse.number,
        name: row.horse.name,
        rank: row.evaluation.rank,
        score: row.evaluation.score,
        reasons: reasonLine(extraTags, row.horse.rideStreak, winProb > 0 ? winProb : null),
        winProb,
        teppanPriorityScore,
        ev,
        winOdds,
        popularity: Number.isFinite(row.horse.popularity) ? row.horse.popularity : 0,
        pureModalScore,
        chuanGoldenTier,
        treasureBoost: effectiveTreasureBoost,
        hasNewTreasure: hasNewTreasure || hasEmpiricalTreasure,
        hasEmpiricalTreasure,
        empiricalTreasureLabels,
        hasBaselinePlus3,
        safeRank,
        coldCount: coldCnt,
        isDanger,
        isCompleteMinefield: completeMinefield,
        isPrevDoubleDigitExcluded,
      })
    }
  }

  const toPick = (cand: Candidate, tier: ExpectancyTier, place: number): ExpectancyPick => ({
    place,
    venue: cand.venue,
    raceNo: cand.raceNo,
    raceName: cand.raceName,
    number: cand.number,
    name: cand.name,
    rank: cand.rank,
    score: cand.score,
    reasons: reasonLine(
      cand.reasons.split("・").filter((part) => !part.startsWith("AI勝率") && !part.startsWith("期待値") && !part.startsWith("純粋15軸")),
      "",
      cand.winProb > 0 ? cand.winProb : null,
      cand.ev > 0 ? cand.ev : null,
      tier,
      cand.pureModalScore
    ),
    tier,
  })

  const raceKeyOf = (cand: Candidate) => `${cand.venue}|${cand.raceNo}`

  if (!hasAnyAi) {
    const seen = new Map<string, Candidate>()
    for (const cand of allCandidates) {
      if (cand.isDanger || cand.isPrevDoubleDigitExcluded) continue
      const prev = seen.get(cand.name)
      if (!prev || cand.score > prev.score) seen.set(cand.name, cand)
    }
    const sorted = [...seen.values()].sort(
      (a, b) => b.score - a.score || RANK_ORDER[a.rank] - RANK_ORDER[b.rank] || a.raceNo - b.raceNo || a.number - b.number
    )
    const picked: Candidate[] = []
    const pickedNames = new Set<string>()
    const pickedRaces = new Set<string>()
    for (const cand of sorted) {
      if (picked.length >= 10) break
      const rk = raceKeyOf(cand)
      if (pickedRaces.has(rk)) continue
      pickedRaces.add(rk)
      pickedNames.add(cand.name)
      picked.push(cand)
    }
    return picked.map((cand, idx) => toPick(cand, idx < 5 ? "teppan" : "chuan", idx + 1))
  }

  // 前半5頭 [鉄板軸]：完全地雷・注意3軸以上（未免除）・前走二桁着順×人気薄を除外 × エンジンA上位（◎○優先・最大3位）× AI勝率15%以上 × 5年実測優先スコア順（1レース最大1頭厳守）
  const teppanMap = new Map<string, Candidate>()
  for (const cand of allCandidates) {
    if (cand.isDanger || cand.isCompleteMinefield || cand.isPrevDoubleDigitExcluded || cand.safeRank > 3 || cand.winProb < 0.15) continue
    const prev = teppanMap.get(cand.name)
    if (
      !prev ||
      cand.teppanPriorityScore > prev.teppanPriorityScore ||
      (cand.teppanPriorityScore === prev.teppanPriorityScore && cand.score > prev.score)
    ) {
      teppanMap.set(cand.name, cand)
    }
  }
  const teppanSorted = [...teppanMap.values()].sort(
    (a, b) =>
      Number(a.safeRank <= 2 ? 0 : 1) - Number(b.safeRank <= 2 ? 0 : 1) ||
      Number(a.coldCount <= 1 ? 0 : 1) - Number(b.coldCount <= 1 ? 0 : 1) ||
      b.teppanPriorityScore - a.teppanPriorityScore ||
      b.winProb - a.winProb ||
      b.score - a.score ||
      RANK_ORDER[a.rank] - RANK_ORDER[b.rank] ||
      a.raceNo - b.raceNo ||
      a.number - b.number
  )
  const teppan5: Candidate[] = []
  const usedNames = new Set<string>()
  const usedRaces = new Set<string>()
  for (const cand of teppanSorted) {
    if (teppan5.length >= 5) break
    const rk = raceKeyOf(cand)
    if (usedRaces.has(rk)) continue
    usedRaces.add(rk)
    usedNames.add(cand.name)
    teppan5.push(cand)
  }

  // 後半5頭 [純粋15軸・妙味穴]：
  // 1) 最優先：5年PIT黄金ティア(0〜4) × 単勝8.0〜50.0倍 × 非完全地雷・非危険（裏付けなしEV150%以上単独を除外）
  // 2) 次点補完：5年PIT黄金ティア(0〜5) × 単勝6.0〜50.0倍 × 非完全地雷・非危険
  // 3) 不足時補完：単勝6.0〜25.0倍 × AI勝率5%以上（EV100〜149%優先）
  const primaryPureMap = new Map<string, Candidate>()
  const fallbackPureMap = new Map<string, Candidate>()
  const legacyChuanMap = new Map<string, Candidate>()

  for (const cand of allCandidates) {
    if (usedNames.has(cand.name) || cand.isDanger || cand.isCompleteMinefield || cand.isPrevDoubleDigitExcluded) continue
    const boostedScore = cand.pureModalScore + cand.treasureBoost
    const empiricalOddsOk = cand.hasEmpiricalTreasure && cand.winOdds >= 6.0 && cand.winOdds < MAX_HONMEI_ODDS
    if (empiricalOddsOk || (cand.chuanGoldenTier <= 4 && cand.winOdds >= 8.0 && cand.winOdds <= 50.0)) {
      const prev = primaryPureMap.get(cand.name)
      if (
        !prev ||
        Number(cand.hasEmpiricalTreasure) > Number(prev.hasEmpiricalTreasure) ||
        (cand.hasEmpiricalTreasure === prev.hasEmpiricalTreasure &&
          (cand.chuanGoldenTier < prev.chuanGoldenTier ||
            (cand.chuanGoldenTier === prev.chuanGoldenTier && boostedScore > prev.pureModalScore + prev.treasureBoost)))
      ) {
        primaryPureMap.set(cand.name, cand)
      }
      continue
    }
    if (cand.chuanGoldenTier <= 5 && cand.winOdds >= 6.0 && cand.winOdds <= 50.0) {
      const prev = fallbackPureMap.get(cand.name)
      if (
        !prev ||
        cand.chuanGoldenTier < prev.chuanGoldenTier ||
        (cand.chuanGoldenTier === prev.chuanGoldenTier && boostedScore > prev.pureModalScore + prev.treasureBoost)
      ) {
        fallbackPureMap.set(cand.name, cand)
      }
    }
    if (cand.safeRank <= 3 && cand.winOdds >= 6.0 && cand.winOdds <= 25.0 && cand.winProb >= 0.05) {
      const prev = legacyChuanMap.get(cand.name)
      if (!prev || cand.ev > prev.ev || (cand.ev === prev.ev && cand.score > prev.score)) {
        legacyChuanMap.set(cand.name, cand)
      }
    }
  }

  const effectiveChuanEv = (c: Candidate) => (c.hasEmpiricalTreasure || c.ev < 150 ? c.ev : 0)
  const sortByPure = (a: Candidate, b: Candidate) =>
    Number(b.hasEmpiricalTreasure) - Number(a.hasEmpiricalTreasure) ||
    a.chuanGoldenTier - b.chuanGoldenTier ||
    (b.pureModalScore + b.treasureBoost) - (a.pureModalScore + a.treasureBoost) ||
    Number(b.hasNewTreasure) - Number(a.hasNewTreasure) ||
    effectiveChuanEv(b) - effectiveChuanEv(a) ||
    b.score - a.score ||
    a.raceNo - b.raceNo ||
    a.number - b.number

  const chuan5: Candidate[] = []
  const addChuan = (list: Candidate[]) => {
    for (const cand of list) {
      if (chuan5.length >= 5) break
      if (usedNames.has(cand.name)) continue
      const rk = raceKeyOf(cand)
      if (usedRaces.has(rk)) continue
      usedNames.add(cand.name)
      usedRaces.add(rk)
      chuan5.push(cand)
    }
  }
  const primaryPureSorted = [...primaryPureMap.values()].sort(sortByPure)
  const fallbackPureSorted = [...fallbackPureMap.values()].sort(sortByPure)
  const legacyChuanSorted = [...legacyChuanMap.values()].sort(
    (a, b) =>
      Number(a.ev >= 100 && a.ev < 150 ? 0 : 1) - Number(b.ev >= 100 && b.ev < 150 ? 0 : 1) ||
      effectiveChuanEv(b) - effectiveChuanEv(a) ||
      b.score - a.score ||
      b.winProb - a.winProb ||
      a.raceNo - b.raceNo ||
      a.number - b.number
  )
  addChuan(primaryPureSorted)
  addChuan(fallbackPureSorted)
  addChuan(legacyChuanSorted)
  const chuanRescueEligible = (c: Candidate) =>
    !c.isDanger && !c.isCompleteMinefield && !c.isPrevDoubleDigitExcluded && c.winOdds >= 6.0 && c.winOdds < MAX_HONMEI_ODDS && c.winProb >= 0.05
  if (chuan5.length < 5) {
    addChuan(
      allCandidates
        .filter(chuanRescueEligible)
        .sort(
          (a, b) =>
            (b.pureModalScore + b.treasureBoost) - (a.pureModalScore + a.treasureBoost) ||
            b.ev - a.ev ||
            b.score - a.score ||
            a.raceNo - b.raceNo ||
            a.number - b.number
        )
    )
  }
  if (chuan5.length < 5) {
    addChuan(
      allCandidates
        .filter((c) => chuanRescueEligible(c) && c.winOdds <= 25.0)
        .sort(
          (a, b) => b.ev - a.ev || b.winProb - a.winProb || b.score - a.score || a.raceNo - b.raceNo || a.number - b.number
        )
    )
  }
  if (chuan5.length < 5) {
    addChuan(
      allCandidates
        .filter(chuanRescueEligible)
        .sort(
          (a, b) =>
            b.score - a.score ||
            b.ev - a.ev ||
            RANK_ORDER[a.rank] - RANK_ORDER[b.rank] ||
            a.raceNo - b.raceNo ||
            a.number - b.number
        )
    )
  }

  const combined: ExpectancyPick[] = [
    ...teppan5.map((cand, idx) => toPick(cand, "teppan", idx + 1)),
    ...chuan5.map((cand, idx) => toPick(cand, "chuan", teppan5.length + idx + 1)),
  ]
  return combined
}

export function expectancyCaption(_dateLabel: string, _picks: ExpectancyPick[]) {
  return "#競馬予想 #データ競馬 #高期待値 #特注馬 #翠蹄 #JRA"
}

function chuanCount(picks: ExpectancyPick[]) {
  let count = 0
  for (const pick of picks) {
    if (pick.tier === "chuan" || (!pick.tier && pick.place > 5)) count += 1
  }
  return count
}

/** 注目馬10選が前半5＋後半5のハイブリッド構成かつ1レース最大1頭（重複0件）になっているか。 */
export function isHybridTop10Complete(picks: ExpectancyPick[]) {
  if (picks.length < 10) return false
  const uniqueRaces = new Set(picks.map((pick) => `${pick.venue}|${pick.raceNo}`))
  if (uniqueRaces.size !== picks.length) return false
  return chuanCount(picks) >= 5 && picks.length - chuanCount(picks) >= 5
}

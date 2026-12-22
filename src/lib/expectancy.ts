// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { evaluateRace, MAX_HONMEI_ODDS, type CardRank } from "@/lib/card"
import { buildStatBoard, emptyMaterials, isCompletePassSelection, isMaidenOrJumpRace, resolveStatPlanSelection, type StatBoard } from "@/lib/stat-plan"
import { selectMarks } from "@/lib/forecast"
import {
  buildCautionRescueContext,
  extractColdAxes,
  extractCourseHotCount,
  isDangerPopularHorse,
  isModalMinefield,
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
 * ハイブリッド注目馬10選（本番統計開始日以降のみ集計対象・同名馬重複除外・単勝50倍未満）：
 * ・前半5頭 [鉄板軸]（最大5頭）：非危険 × エンジンA上位（◎○優先・最大3位） × AI勝率15%以上 × 基準指数+3超優先・AI勝率順
 * ・後半5頭 [純粋15軸・妙味穴]（最大5頭）：エンジンB（純粋モーダル15軸合計点+6点以上） × 6番人気以下（単勝10.0〜50.0倍） × 非危険の上位5頭（不足時のみ単勝6.0倍以上の純粋15軸上位・EV上位で補完）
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
    popularity: number
    pureModalScore: number
    treasureBoost: number
    hasNewTreasure: boolean
    hasBaselinePlus3: boolean
    safeRank: number
    isDanger: boolean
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
    const activeNonDanger = evaluated
      .filter((row) => !row.horse.scratched && !row.evaluation.lowRoi && !row.evaluation.jockeyGateDanger && !(row.horse.winOdds >= 100))
      .sort((a, b) => {
        const diff = b.evaluation.score - a.evaluation.score
        if (diff !== 0) return diff
        const probA = (a.horse.number > 0 ? aiByNumber.get(a.horse.number) : aiByName.get(a.horse.name.trim()))?.aiWinProb ?? 0
        const probB = (b.horse.number > 0 ? aiByNumber.get(b.horse.number) : aiByName.get(b.horse.name.trim()))?.aiWinProb ?? 0
        return probB - probA || a.horse.number - b.horse.number
      })
    // stat-plan.ts（resolveStatPlanSelection）を唯一の正とし、完全見送り（data-pass）および重賞統計見送り（graded-pass）は注目馬10選から完全除外
    if (activeNonDanger.length > 0) {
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
        const snap = {
          lowRoiCount: row.evaluation.lowRoiCount ?? 0,
          highRoiCount: row.evaluation.highRoiCount ?? 0,
          goodFactorCount: row.evaluation.goodFactorCount ?? 0,
          modalHotCount: row.evaluation.modal15?.hotCount,
          modalColdCount: row.evaluation.modal15?.coldCount,
          modalColdAxes: extractColdAxes(row.evaluation),
          modalCourseHotCount: extractCourseHotCount(row.evaluation),
          pureModalScore: row.evaluation.modal15?.pureScore,
          cautionRescue: buildCautionRescueContext(row.evaluation),
        }
        if (row.horse.number > 0) evalByKey[String(row.horse.number)] = snap
        evalByKey[`name:${row.horse.name}`] = snap
      }
      const raceMarks = selectMarks(evaluated, aiBundle, {
        surface: race.surface,
        distance: race.distance,
        chaosLevel: aiBundle?.racePrediction?.upsetTier ?? undefined,
        venue: race.venue,
        trackCondition: (race.surface === "ダート" ? race.goingDirt : race.goingTurf) ?? race.trackCondition,
        meetingDate: race.meetingDate,
      })
      const statBoard = precomputed?.statBoard ?? buildStatBoard(race, evalByKey, aiBundle, emptyMaterials(), raceMarks)
      const sel = resolveStatPlanSelection(statBoard)
      if (isCompletePassSelection(sel) || sel.mode === "graded-pass") {
        continue
      }
      // 注目馬10選の[鉄板軸]優先順位を、プラス案2反映後の最終◎・○と完全一致させる
      const honmeiMarkName = raceMarks.find((m) => m.mark === "◎")?.name.trim()
      const taikouMarkName = raceMarks.find((m) => m.mark === "○")?.name.trim()
      if (honmeiMarkName || taikouMarkName) {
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
    const safeRankByName = new Map<string, number>()
    activeNonDanger.forEach((row, idx) => safeRankByName.set(row.horse.name, idx + 1))

    for (const row of evaluated) {
      if (row.horse.scratched) continue
      if (row.horse.winOdds >= MAX_HONMEI_ODDS) continue
      const named = aiByName.get(row.horse.name.trim())
      const aiHorse = row.horse.number > 0 ? (aiByNumber.get(row.horse.number) ?? named ?? null) : (named ?? null)
      const winProb = aiHorse && Number.isFinite(aiHorse.aiWinProb) ? aiHorse.aiWinProb : 0
      if (winProb > 0) hasAnyAi = true
      const winOdds = Number.isFinite(row.horse.winOdds) && row.horse.winOdds > 0 ? row.horse.winOdds : 0
      const ev = winProb > 0 && winOdds > 0 ? winProb * winOdds * 100 : 0
      const isDanger = Boolean(row.evaluation.lowRoi || row.evaluation.jockeyGateDanger)
      const hasBaselinePlus3 = Boolean(
        row.evaluation.scoreBreakdown?.plusItems.some((item) => item.label === "基準指数+3超" || item.label === "基準点+3超")
      )
      const safeRank = safeRankByName.get(row.horse.name) ?? 99
      const pureModalScore = row.evaluation.modal15?.pureScore ?? row.evaluation.scoreBreakdown?.modal15Points ?? 0
      const coldCnt = row.evaluation.modal15?.coldCount ?? row.evaluation.lowRoiCount ?? 0
      const rescueCtx = buildCautionRescueContext(row.evaluation)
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
      const extraTags = [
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
        ev,
        winOdds,
        popularity: Number.isFinite(row.horse.popularity) ? row.horse.popularity : 0,
        pureModalScore,
        treasureBoost,
        hasNewTreasure,
        hasBaselinePlus3,
        safeRank,
        isDanger,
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
      if (cand.isDanger) continue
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

  // 前半5頭 [鉄板軸]：非危険 × エンジンA上位（◎○優先・最大3位） × AI勝率15%以上 × 基準指数+3超優先・AI勝率順（1レース最大1頭厳守）
  const teppanMap = new Map<string, Candidate>()
  for (const cand of allCandidates) {
    if (cand.isDanger || cand.safeRank > 3 || cand.winProb < 0.15) continue
    const prev = teppanMap.get(cand.name)
    if (!prev || cand.winProb > prev.winProb || (cand.winProb === prev.winProb && cand.score > prev.score)) {
      teppanMap.set(cand.name, cand)
    }
  }
  const teppanSorted = [...teppanMap.values()].sort(
    (a, b) =>
      Number(a.safeRank <= 2 ? 0 : 1) - Number(b.safeRank <= 2 ? 0 : 1) ||
      Number(b.hasBaselinePlus3) - Number(a.hasBaselinePlus3) ||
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
  // 1) 最優先：エンジンB（純粋モーダル15軸合計点+6点以上）× 6番人気以下（単勝10.0〜50.0倍）× 非危険
  // 2) 不足時補完：単勝6.0倍以上（50.0倍未満）× 非危険の純粋15軸上位、さらに不足時は単勝6.0〜25.0倍×AI勝率5%以上×EV降順
  const primaryPureMap = new Map<string, Candidate>()
  const fallbackPureMap = new Map<string, Candidate>()
  const legacyChuanMap = new Map<string, Candidate>()

  for (const cand of allCandidates) {
    if (usedNames.has(cand.name) || cand.isDanger) continue
    const isMidHoleBand =
      (cand.popularity >= 6 && cand.winOdds >= 10.0 && cand.winOdds <= 50.0) ||
      (cand.popularity === 0 && cand.winOdds >= 10.0 && cand.winOdds <= 50.0)
    const boostedScore = cand.pureModalScore + cand.treasureBoost
    if ((cand.pureModalScore >= 6 || cand.hasNewTreasure) && (isMidHoleBand || (cand.hasNewTreasure && cand.winOdds >= 6.0 && cand.winOdds <= 50.0))) {
      const prev = primaryPureMap.get(cand.name)
      if (!prev || boostedScore > prev.pureModalScore + prev.treasureBoost || (boostedScore === prev.pureModalScore + prev.treasureBoost && cand.ev > prev.ev)) {
        primaryPureMap.set(cand.name, cand)
      }
      continue
    }
    if ((cand.pureModalScore > 0 || cand.hasNewTreasure) && cand.winOdds >= 6.0 && cand.winOdds <= 50.0) {
      const prev = fallbackPureMap.get(cand.name)
      if (!prev || boostedScore > prev.pureModalScore + prev.treasureBoost || (boostedScore === prev.pureModalScore + prev.treasureBoost && cand.ev > prev.ev)) {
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

  const sortByPure = (a: Candidate, b: Candidate) =>
    (b.pureModalScore + b.treasureBoost) - (a.pureModalScore + a.treasureBoost) ||
    Number(b.hasNewTreasure) - Number(a.hasNewTreasure) ||
    b.ev - a.ev ||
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
    (a, b) => b.ev - a.ev || b.score - a.score || b.winProb - a.winProb || a.raceNo - b.raceNo || a.number - b.number
  )
  addChuan(primaryPureSorted)
  addChuan(fallbackPureSorted)
  addChuan(legacyChuanSorted)
  const chuanRescueEligible = (c: Candidate) =>
    !c.isDanger && c.winOdds >= 6.0 && c.winOdds < MAX_HONMEI_ODDS && c.winProb >= 0.05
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

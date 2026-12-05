import type { HorseEvaluation } from "@/lib/card"
import courseChaosStats from "@/lib/course-chaos-stats.json"
import { summarize } from "@/lib/stats"
import type { RaceEntry } from "@/lib/types"
import { hasPopularityData, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"

export type ChaosLevel = "本命戦" | "中波乱" | "波乱含み" | "大警戒"

export type ChaosDiagnosis = {
  level: ChaosLevel
  comment: string
}

type ScoredHorse = {
  horse: UpcomingHorse
  evaluation: HorseEvaluation
}

type CourseStatBucket = {
  totalRaces: number
  favWinRate: number
  favPlaceRate: number
  avgWinPayout: number
  highPayoutRate: number
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function levelOf(points: number): ChaosLevel {
  if (points >= 4.5) return "大警戒"
  if (points >= 3.2) return "波乱含み"
  if (points >= 1.2) return "中波乱"
  return "本命戦"
}

function lookupCourseStats(race: UpcomingRace, fieldSize: number): CourseStatBucket | null {
  const key = `${race.venue}_${race.surface}_${race.distance}`
  const courses = (courseChaosStats as { courses: Record<string, Record<string, CourseStatBucket | null>> }).courses
  const entry = courses[key]
  if (!entry) return null
  const sizeKey = fieldSize <= 10 ? "small" : fieldSize <= 14 ? "medium" : "large"
  const sized = entry[sizeKey]
  if (sized && sized.totalRaces >= 20) return sized
  return entry.overall ?? null
}

export function diagnoseField(
  race: UpcomingRace,
  rows: ScoredHorse[],
  entries: RaceEntry[]
): ChaosDiagnosis {
  const active = rows.filter((row) => !row.horse.scratched)
  const scores = active.map((row) => row.evaluation.score).sort((a, b) => b - a)
  const top = scores[0] ?? 0
  const second = scores[1] ?? top
  const gap = top - second
  const near = scores.filter((score) => top - score <= 4).length
  const contenders = active.filter((row) => row.evaluation.rank === "S" || row.evaluation.rank === "A").length
  const field = active.length
  const reasons: string[] = []
  let points = 0

  if (near >= 5) {
    points += 2.8
    reasons.push(`上位${near}頭が4点以内に分散`)
  } else if (near >= 3) {
    points += 1.8
    reasons.push(`上位${near}頭のスコア差は4点以内`)
  } else if (near === 2) {
    points += 0.9
    reasons.push(`上位2頭の差が${gap}点`)
  } else {
    reasons.push(`トップと2番手の差が${gap}点`)
  }
  if (contenders >= 5) {
    points += 0.8
    reasons.push(`S/A評価が${contenders}頭に分散`)
  } else if (contenders >= 4) {
    points += 0.4
    reasons.push(`S/A評価が${contenders}頭`)
  } else if (contenders >= 3) {
    reasons.push(`S/A評価が${contenders}頭`)
  } else {
    reasons.push(`S/A評価が${contenders}頭に集中`)
  }

  const hasPopularity = hasPopularityData(race.horses)
  const favorite = hasPopularity ? active.find((row) => row.horse.popularity === 1) : undefined
  if (!hasPopularity) {
    reasons.push("人気順データ取得前（想定人気未確定）")
  } else if (favorite) {
    const favoriteGap = top - favorite.evaluation.score
    if (favoriteGap >= 10) {
      points += 2.0
      reasons.push(`1番人気想定馬はトップと${favoriteGap}点差`)
    } else if (favoriteGap >= 6) {
      points += 1.0
      reasons.push(`1番人気想定馬はトップと${favoriteGap}点差`)
    } else if (near <= 2 && favoriteGap <= 3) {
      points -= 0.8
      reasons.push("1番人気がスコアでも抜けている")
    }
  }

  if (field >= 18) {
    points += 1.5
    reasons.push(`${field}頭立ての多頭数`)
  } else if (field >= 16) {
    points += 0.9
    reasons.push(`${field}頭立ての多頭数`)
  } else if (field <= 10) {
    points -= 0.6
  }

  const stat = lookupCourseStats(race, field)
  const exact = entries.filter(
    (entry) => entry.venue === race.venue && entry.surface === race.surface && entry.distance === race.distance
  )
  const history = exact.length >= 8 ? exact : entries.filter((entry) => entry.venue === race.venue && entry.surface === race.surface)
  const favoriteHistory = summarize(history.filter((entry) => entry.popularity === 1))
  const condition = summarize(history)

  const favWinRate = stat ? stat.favWinRate : favoriteHistory.starts >= 5 ? favoriteHistory.winRate : null
  const avgWinPayout = stat ? stat.avgWinPayout : condition.wins >= 3 ? condition.avgWinPayout : null
  const highPayoutRate = stat ? stat.highPayoutRate : null

  if (favWinRate !== null) {
    const rate = Math.round(favWinRate)
    points += clamp((33.8 - favWinRate) * 0.12, -1.2, 1.8)
    if (favWinRate < 24) {
      reasons.push(`過去同条件の1番人気勝率${rate}%・荒れ傾向あり`)
    } else {
      reasons.push(`過去同条件の1番人気勝率${rate}%`)
    }
  } else {
    reasons.push("過去同条件の1番人気データが少ない")
  }
  if ((highPayoutRate !== null && highPayoutRate >= 18) || (avgWinPayout !== null && avgWinPayout >= 1300)) {
    points += 0.9
    reasons.push("過去同条件の平均配当が高め")
  } else if (highPayoutRate !== null && highPayoutRate >= 15) {
    points += 0.4
  } else if (avgWinPayout !== null && avgWinPayout < 750) {
    points -= 0.5
  }

  const riskyFavorites = hasPopularity
    ? active.filter((row) => row.horse.popularity > 0 && row.horse.popularity <= 3 && row.evaluation.lowRoi).length
    : 0
  if (riskyFavorites >= 2) {
    points += 1.0
    reasons.push("人気馬に回収率が低い傾向の条件あり")
  } else if (riskyFavorites === 1) {
    points += 0.5
    reasons.push("人気馬に回収率が低い傾向の条件あり")
  }

  return {
    level: levelOf(Math.max(0, points)),
    comment: reasons.join("・"),
  }
}

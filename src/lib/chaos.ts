import type { HorseEvaluation } from "@/lib/card"
import { summarize } from "@/lib/stats"
import type { RaceEntry } from "@/lib/types"
import type { UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

export type ChaosLevel = "本命戦" | "中波乱" | "波乱含み" | "大警戒"

export type ChaosDiagnosis = {
  level: ChaosLevel
  comment: string
}

type ScoredHorse = {
  horse: UpcomingHorse
  evaluation: HorseEvaluation
}

function levelOf(points: number): ChaosLevel {
  if (points >= 6) return "大警戒"
  if (points >= 4) return "波乱含み"
  if (points >= 2) return "中波乱"
  return "本命戦"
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
    points += 3
    reasons.push(`上位${near}頭が4点以内に分散`)
  } else if (near >= 3) {
    points += 2
    reasons.push(`上位${near}頭のスコア差は4点以内`)
  } else if (near === 2) {
    points += 1
    reasons.push(`上位2頭の差が${gap}点`)
  } else {
    reasons.push(`トップと2番手の差が${gap}点`)
  }
  if (contenders >= 5) {
    points += 1
    reasons.push(`S/A評価が${contenders}頭に分散`)
  } else if (contenders >= 3) {
    reasons.push(`S/A評価が${contenders}頭`)
  } else {
    reasons.push(`S/A評価が${contenders}頭に集中`)
  }

  const favorite = active.find((row) => row.horse.popularity === 1)
  if (favorite) {
    const favoriteGap = top - favorite.evaluation.score
    if (favoriteGap >= 10) {
      points += 2
      reasons.push(`1番人気想定馬はトップと${favoriteGap}点差`)
    } else if (favoriteGap >= 6) {
      points += 1
      reasons.push(`1番人気想定馬はトップと${favoriteGap}点差`)
    } else if (near <= 2 && favoriteGap <= 3) {
      points -= 1
      reasons.push("1番人気がスコアでも抜けている")
    }
  }

  if (field >= 18) {
    points += 2
    reasons.push(`${field}頭立ての多頭数`)
  } else if (field >= 16) {
    points += 1
    reasons.push(`${field}頭立ての多頭数`)
  }

  const exact = entries.filter(
    (entry) => entry.venue === race.venue && entry.surface === race.surface && entry.distance === race.distance
  )
  const history = exact.length >= 8 ? exact : entries.filter((entry) => entry.venue === race.venue && entry.surface === race.surface)
  const favorites = history.filter((entry) => entry.popularity === 1)
  const favoriteHistory = summarize(favorites)
  const condition = summarize(history)
  if (favoriteHistory.starts >= 5) {
    const rate = Math.round(favoriteHistory.winRate)
    if (favoriteHistory.winRate < 20) {
      points += 2
      reasons.push(`過去同条件の1番人気勝率${rate}%・荒れ傾向あり`)
    } else if (favoriteHistory.winRate < 30) {
      points += 1
      reasons.push(`過去同条件の1番人気勝率${rate}%`)
    } else if (favoriteHistory.winRate >= 40) {
      points -= 1
      reasons.push(`過去同条件の1番人気勝率${rate}%`)
    } else {
      reasons.push(`過去同条件の1番人気勝率${rate}%`)
    }
  } else {
    reasons.push("過去同条件の1番人気データが少ない")
  }
  if (condition.wins >= 3 && condition.avgWinPayout >= 1800) {
    points += 1
    reasons.push("過去同条件の平均配当が高め")
  }

  const riskyFavorites = active.filter((row) => row.horse.popularity <= 3 && row.evaluation.lowRoi).length
  if (riskyFavorites >= 1) {
    points += 1
    reasons.push("人気馬に回収率が低い傾向の条件あり")
  }

  return {
    level: levelOf(Math.max(0, points)),
    comment: reasons.join("・"),
  }
}

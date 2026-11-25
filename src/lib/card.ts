import { summarize, type Summary } from "@/lib/stats"
import type { RaceEntry } from "@/lib/types"
import type { UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

export type CardRank = "S" | "A" | "B" | "C"
export type ValueBadge =
  | "軸候補"
  | "単勝妙味あり"
  | "複勝妙味あり"
  | "人気ほどの裏付け薄"
  | "様子見"

export type FactorDetail = {
  label: string
  score: number
  note: string
}

export type HorseEvaluation = {
  score: number
  rank: CardRank
  badge: ValueBadge
  tags: string[]
  blood: FactorDetail
  jockey: FactorDetail
  course: FactorDetail
  rotation: FactorDetail
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function scoreOf(summary: Summary) {
  if (summary.starts === 0) return 50
  const raw =
    40 +
    (summary.winRate - 7) * 2.4 +
    (summary.showRate - 24) * 0.7 +
    (Math.min(summary.placeRoi, 200) - 80) * 0.22
  const confidence = Math.min(1, summary.starts / 8)
  return clamp(50 * (1 - confidence) + clamp(raw, 0, 100) * confidence, 0, 100)
}

function noteOf(scope: string, summary: Summary) {
  if (summary.starts === 0) return `${scope}の該当成績がありません`
  return `${scope} ${summary.starts}走・勝率${summary.winRate.toFixed(1)}%・複勝回収${summary.placeRoi.toFixed(0)}%`
}

function blended(primary: RaceEntry[], wider: RaceEntry[], exactLabel: string, wideLabel: string) {
  const exact = summarize(primary)
  const broad = summarize(wider)
  if (exact.starts >= 6 || broad.starts === 0) {
    return { score: scoreOf(exact), note: noteOf(exactLabel, exact) }
  }
  if (exact.starts === 0) {
    return { score: scoreOf(broad), note: noteOf(wideLabel, broad) }
  }
  const weight = exact.starts / 6
  return {
    score: scoreOf(exact) * weight + scoreOf(broad) * (1 - weight),
    note: `${noteOf(exactLabel, exact)}。頭数が少ないため${wideLabel}も加えています`,
  }
}

function sameCourse(entry: RaceEntry, race: UpcomingRace) {
  return entry.venue === race.venue && entry.surface === race.surface && entry.distance === race.distance
}

function sameTrack(entry: RaceEntry, race: UpcomingRace) {
  return entry.venue === race.venue && entry.surface === race.surface
}

function factor(label: string, score: number, note: string): FactorDetail {
  return { label, score: Math.round(score), note }
}

function rankOf(score: number): CardRank {
  if (score >= 76) return "S"
  if (score >= 64) return "A"
  if (score >= 54) return "B"
  return "C"
}

function badgeOf(score: number, horse: UpcomingHorse, placeLean: number): ValueBadge {
  if (score >= 76) return "軸候補"
  if (horse.winOdds >= 8 && score >= 64) return "単勝妙味あり"
  if (score >= 60 && placeLean >= 68) return "複勝妙味あり"
  if (horse.popularity <= 3 && score < 58) return "人気ほどの裏付け薄"
  return "様子見"
}

export function evaluateHorse(
  horse: UpcomingHorse,
  race: UpcomingRace,
  entries: RaceEntry[]
): HorseEvaluation {
  const courseRows = entries.filter((entry) => sameCourse(entry, race))
  const trackRows = entries.filter((entry) => sameTrack(entry, race))
  const blood = blended(
    courseRows.filter((entry) => entry.sire === horse.sire),
    entries.filter((entry) => entry.sire === horse.sire),
    "同コースの種牡馬",
    "種牡馬全体"
  )
  const rider = blended(
    trackRows.filter((entry) => entry.jockey === horse.jockey),
    entries.filter((entry) => entry.jockey === horse.jockey),
    "同競馬場の騎手",
    "騎手全体"
  )
  const gate = blended(
    courseRows.filter((entry) => entry.gate === horse.gate),
    trackRows.filter((entry) => entry.gate === horse.gate),
    `${horse.gate}枠の同コース`,
    `${horse.gate}枠の同競馬場`
  )
  const style = blended(
    courseRows.filter((entry) => entry.runningStyle === horse.runningStyle),
    trackRows.filter((entry) => entry.runningStyle === horse.runningStyle),
    `${horse.runningStyle}の同コース`,
    `${horse.runningStyle}の同競馬場`
  )
  const courseScore = (gate.score + style.score) / 2
  const previous = previousScore(horse, entries)
  const spacing = simpleFactor(entries.filter((entry) => entry.interval === horse.interval), horse.interval)
  const route = simpleFactor(
    entries.filter((entry) => entry.distanceChange === horse.distanceChange),
    horse.distanceChange
  )
  const rotationScore = (previous.score + spacing.score + route.score) / 3
  const score = Math.round(blood.score * 0.3 + rider.score * 0.25 + courseScore * 0.25 + rotationScore * 0.2)
  const tags = [
    blood.score >= 68 ? "種牡馬好走" : "",
    rider.score >= 68 ? "騎手好相性" : "",
    gate.score >= 68 ? "枠順プラス" : "",
    style.score >= 68 ? "脚質合致" : "",
    previous.score >= 68 ? "前走好走" : "",
    spacing.score >= 68 ? "間隔良好" : "",
    route.score >= 68 ? "ローテ好転" : "",
  ].filter(Boolean).slice(0, 4)

  return {
    score,
    rank: rankOf(score),
    badge: badgeOf(score, horse, (style.score + spacing.score) / 2),
    tags: tags.length > 0 ? tags : ["突出材料なし"],
    blood: factor("血統点", blood.score, blood.note),
    jockey: factor("騎手点", rider.score, rider.note),
    course: factor(
      "コース適性点",
      courseScore,
      `枠 ${Math.round(gate.score)}点（${gate.note}） / 脚質 ${Math.round(style.score)}点（${style.note}）`
    ),
    rotation: factor(
      "ローテ点",
      rotationScore,
      `前走 ${Math.round(previous.score)}点（${previous.note}） / 間隔 ${Math.round(spacing.score)}点 / 距離変化 ${Math.round(route.score)}点`
    ),
  }
}

function simpleFactor(rows: RaceEntry[], label: string) {
  const summary = summarize(rows)
  return { score: scoreOf(summary), note: noteOf(label, summary) }
}

function previousScore(horse: UpcomingHorse, entries: RaceEntry[]) {
  if (horse.prevFinish === null) {
    return { score: 48, note: "初出走のため前走比較はありません" }
  }
  const bucket =
    horse.prevFinish === 1
      ? (entry: RaceEntry) => entry.prevFinish === 1
      : horse.prevFinish <= 3
        ? (entry: RaceEntry) => entry.prevFinish !== null && entry.prevFinish >= 2 && entry.prevFinish <= 3
        : horse.prevFinish <= 5
          ? (entry: RaceEntry) => entry.prevFinish !== null && entry.prevFinish >= 4 && entry.prevFinish <= 5
          : (entry: RaceEntry) => entry.prevFinish !== null && entry.prevFinish >= 6
  return simpleFactor(entries.filter(bucket), `前走${horse.prevFinish}着付近`)
}

export function evaluateRace(race: UpcomingRace, entries: RaceEntry[]) {
  return race.horses.map((horse) => ({
    horse,
    evaluation: evaluateHorse(horse, race, entries),
  }))
}

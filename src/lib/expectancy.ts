import { evaluateRace, type CardRank } from "@/lib/card"
import type { RaceEntry } from "@/lib/types"
import type { UpcomingRace } from "@/lib/upcoming"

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
}

const RANK_ORDER: Record<CardRank, number> = { S: 0, A: 1, B: 2, C: 3 }

function reasonLine(tags: string[], rideStreak: string) {
  const labels = tags.map((tag) => (tag === "継続好走" ? rideStreak : tag)).filter((tag) => tag !== "突出材料なし")
  return (labels.length > 0 ? labels : ["総合スコア上位"]).slice(0, 3).join("・")
}

/** 選択中の開催日の全場・全レースから、総合スコア上位10頭を選ぶ。同名馬は高スコアの1頭だけ残す。 */
export function topExpectancy(races: UpcomingRace[], entries: RaceEntry[]): ExpectancyPick[] {
  const seen = new Map<string, ExpectancyPick>()
  for (const race of races) {
    for (const row of evaluateRace(race, entries)) {
      const candidate: ExpectancyPick = {
        place: 0,
        venue: race.venue,
        raceNo: race.raceNo,
        raceName: race.raceName,
        number: row.horse.number,
        name: row.horse.name,
        rank: row.evaluation.rank,
        score: row.evaluation.score,
        reasons: reasonLine(row.evaluation.tags, row.horse.rideStreak),
      }
      const current = seen.get(candidate.name)
      if (!current || candidate.score > current.score) seen.set(candidate.name, candidate)
    }
  }
  return [...seen.values()]
    .sort((a, b) => b.score - a.score || RANK_ORDER[a.rank] - RANK_ORDER[b.rank] || a.raceNo - b.raceNo || a.number - b.number)
    .slice(0, 10)
    .map((pick, index) => ({ ...pick, place: index + 1 }))
}

export function expectancyCaption(dateLabel: string, picks: ExpectancyPick[]) {
  const lines = picks.map(
    (pick) => `${pick.place}位 ${pick.venue}${pick.raceNo}R ${pick.number}番 ${pick.name} ${pick.rank} ${pick.score}\n${pick.reasons}`
  )
  return [
    `本日の高期待値馬・注目馬10選（${dateLabel}）`,
    "",
    ...lines,
    "",
    "#競馬予想 #データ競馬 #高期待値 #特注馬 #翠蹄 #JRA",
  ].join("\n")
}

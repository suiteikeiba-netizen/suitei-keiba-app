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
  /** 結果確定後の着順（未確定は null/undefined） */
  finish?: number | null
  /** 結果確定後の単勝払戻金（円・未的中は 0・未確定は null/undefined） */
  winPayout?: number | null
  /** 結果確定後の複勝払戻金（円・未的中は 0・未確定は null/undefined） */
  placePayout?: number | null
}

const RANK_ORDER: Record<CardRank, number> = { S: 0, A: 1, B: 2, C: 3 }

function reasonLine(tags: string[], rideStreak: string) {
  const labels = tags.map((tag) => (tag === "継続好走" ? rideStreak : tag)).filter((tag) => tag !== "突出材料なし")
  return (labels.length > 0 ? labels : ["総合スコア上位"]).slice(0, 3).join("・")
}

/** 選択中の開催日の全場・全レースから、総合スコア上位10頭を選ぶ。同名馬は高スコアの1頭だけ残す。 */
export function topExpectancy(races: UpcomingRace[], entries: RaceEntry[]): ExpectancyPick[] {
  const byRace = new Map<string, RaceEntry[]>()
  for (const race of races) byRace.set(race.id, entries)
  return topExpectancyByRace(races, byRace)
}

/** レースごとの専用過去データマップを使い、重複走査を避けながら上位10頭を高速選出する。 */
export function topExpectancyByRace(
  races: UpcomingRace[],
  entriesByRaceId: Map<string, RaceEntry[]>
): ExpectancyPick[] {
  const seen = new Map<string, ExpectancyPick>()
  for (const race of races) {
    const entries = entriesByRaceId.get(race.id) ?? []
    for (const row of evaluateRace(race, entries)) {
      if (row.horse.scratched) continue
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

export function expectancyCaption(_dateLabel: string, _picks: ExpectancyPick[]) {
  return "#競馬予想 #データ競馬 #高期待値 #特注馬 #翠蹄 #JRA"
}

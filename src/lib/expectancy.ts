// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { evaluateRace, MAX_HONMEI_ODDS, type CardRank } from "@/lib/card"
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
  /** 出走取消・競走除外。ロック済みの選出はそのまま、表示だけ返す。 */
  scratched?: boolean
}

const RANK_ORDER: Record<CardRank, number> = { S: 0, A: 1, B: 2, C: 3 }

function reasonLine(tags: string[], rideStreak: string, winProb?: number | null) {
  const labels = tags.map((tag) => (tag === "継続好走" ? rideStreak : tag)).filter((tag) => tag !== "突出材料なし")
  const head = typeof winProb === "number" && winProb > 0 ? [`AI勝率${(winProb * 100).toFixed(1)}%`] : []
  const merged = [...head, ...labels]
  return (merged.length > 0 ? merged : ["新AI総合スコア上位"]).slice(0, 3).join("・")
}

/** 選択中の開催日の全場・全レースから、新AI総合スコア上位10頭を選ぶ。同名馬は高スコアの1頭だけ残す。 */
export function topExpectancy(
  races: UpcomingRace[],
  entries: RaceEntry[],
  aiByRaceId?: Map<string, RaceAiPredictionBundle>
): ExpectancyPick[] {
  const byRace = new Map<string, RaceEntry[]>()
  for (const race of races) byRace.set(race.id, entries)
  return topExpectancyByRace(races, byRace, aiByRaceId)
}

/** レースごとの専用過去データマップと新AI予測を使い、重複走査を避けながら上位10頭を高速選出する。 */
export function topExpectancyByRace(
  races: UpcomingRace[],
  entriesByRaceId: Map<string, RaceEntry[]>,
  aiByRaceId?: Map<string, RaceAiPredictionBundle>
): ExpectancyPick[] {
  type RankedPick = ExpectancyPick & { winProb: number }
  const seen = new Map<string, RankedPick>()
  for (const race of races) {
    const entries = entriesByRaceId.get(race.id) ?? []
    const aiBundle = aiByRaceId?.get(race.id) ?? null
    const aiByNumber = new Map<number, NonNullable<typeof aiBundle>["horses"][number]>()
    const aiByName = new Map<string, NonNullable<typeof aiBundle>["horses"][number]>()
    for (const horse of aiBundle?.horses ?? []) {
      if (horse.horseNumber > 0) aiByNumber.set(horse.horseNumber, horse)
      const name = horse.horse.trim()
      if (name) aiByName.set(name, horse)
    }
    for (const row of evaluateRace(race, entries, aiBundle)) {
      if (row.horse.scratched) continue
      // 50倍以上の無理な大穴は注目馬10選から除外
      if (row.horse.winOdds >= MAX_HONMEI_ODDS) continue
      const named = aiByName.get(row.horse.name.trim())
      const aiHorse = row.horse.number > 0 ? (aiByNumber.get(row.horse.number) ?? named ?? null) : (named ?? null)
      const candidate: RankedPick = {
        place: 0,
        venue: race.venue,
        raceNo: race.raceNo,
        raceName: race.raceName,
        number: row.horse.number,
        name: row.horse.name,
        rank: row.evaluation.rank,
        score: row.evaluation.score,
        reasons: reasonLine(row.evaluation.tags, row.horse.rideStreak, aiHorse?.aiWinProb ?? null),
        winProb: aiHorse?.aiWinProb ?? 0,
      }
      const current = seen.get(candidate.name)
      if (!current || candidate.score > current.score || (candidate.score === current.score && candidate.winProb > current.winProb)) {
        seen.set(candidate.name, candidate)
      }
    }
  }
  return [...seen.values()]
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.winProb - a.winProb ||
        RANK_ORDER[a.rank] - RANK_ORDER[b.rank] ||
        a.raceNo - b.raceNo ||
        a.number - b.number
    )
    .slice(0, 10)
    .map(({ winProb: _winProb, ...pick }, index) => ({ ...pick, place: index + 1 }))
}

export function expectancyCaption(_dateLabel: string, _picks: ExpectancyPick[]) {
  return "#競馬予想 #データ競馬 #高期待値 #特注馬 #翠蹄 #JRA"
}

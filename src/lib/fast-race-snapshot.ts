import rawSnapshot from "@/data/fast-race-cards-snapshot.json"
import { readBundledAiPredictionForRace } from "@/lib/ai-predictions"
import { isOpenMeetingCalendarDate } from "@/lib/locked-history-through"
import { isPreDrawRace, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"

type FastRaceCardsSnapshot = {
  generatedAt?: string
  dates?: string[]
  races?: Record<string, UpcomingRace>
}

const SNAPSHOT = rawSnapshot as FastRaceCardsSnapshot

/**
 * デプロイ時点の同梱JSONが枠順・オッズ確定後に古くなっている場合は使わない。
 * 12/13以降の開催で枠順未確定の同梱データは Supabase 正本へフォールバックする（オッズ未発売は枠順表示と分離）。
 */
export function isBundledFastRaceSnapshotStale(race: UpcomingRace): boolean {
  if (!isOpenMeetingCalendarDate(race.meetingDate)) return false
  return isPreDrawRace(race)
}

/** ビルド同梱の fast=1 出走表スナップショット。DB 応答待ちを避ける。 */
export function readFastRaceCardSnapshot(raceId: string): UpcomingRace | null {
  if (!raceId || !SNAPSHOT.races) return null
  const race = SNAPSHOT.races[raceId]
  if (!race?.horses?.some((horse) => String(horse.name ?? "").trim() !== "")) return null
  const body = { ...race, horseCount: race.horses.length }
  if (isBundledFastRaceSnapshotStale(body)) return null
  return body
}

/** JRA標準の枠番割当（8枠制・頭数と馬番から算出） */
function inferJraGate(horseNumber: number, fieldSize: number): number {
  if (!Number.isFinite(horseNumber) || horseNumber <= 0) return 0
  if (fieldSize <= 8) return Math.min(8, horseNumber)
  const extra = fieldSize - 8
  const singleGates = Math.max(0, 8 - extra)
  if (horseNumber <= singleGates) return horseNumber
  const rem = horseNumber - singleGates
  if (fieldSize <= 16) {
    return Math.min(8, singleGates + Math.ceil(rem / 2))
  }
  const tripleGates = fieldSize - 16
  const doubleGates = 8 - tripleGates
  if (horseNumber <= doubleGates * 2) {
    return Math.ceil(horseNumber / 2)
  }
  return Math.min(8, doubleGates + Math.ceil((horseNumber - doubleGates * 2) / 3))
}

function hydrateSnapshotWithBundledAi(race: UpcomingRace): UpcomingRace {
  const ai = readBundledAiPredictionForRace(race.id, { includeModels: false })
  if (!ai || ai.horses.length === 0) {
    return { ...race, horseCount: race.horses.length }
  }
  const byName = new Map<string, (typeof ai.horses)[number]>()
  const byNumber = new Map<number, (typeof ai.horses)[number]>()
  for (const h of ai.horses) {
    const key = h.horse.replace(/[\s\u3000]+/g, "").trim()
    if (key) byName.set(key, h)
    if (h.horseNumber > 0) byNumber.set(h.horseNumber, h)
  }

  const fieldSize = Math.max(race.horses.length, ai.horses.length)
  const updated: UpcomingHorse[] = race.horses.map((horse) => {
    const nameKey = horse.name.replace(/[\s\u3000]+/g, "").trim()
    const matched = (horse.number > 0 ? byNumber.get(horse.number) : undefined) ?? byName.get(nameKey)
    if (!matched) return horse
    const nextNumber = horse.number > 0 ? horse.number : matched.horseNumber > 0 ? matched.horseNumber : horse.number
    const nextGate = horse.gate > 0 ? horse.gate : inferJraGate(nextNumber, fieldSize)
    const nextOdds = horse.winOdds > 0 ? horse.winOdds : matched.winOdds && matched.winOdds > 0 ? matched.winOdds : horse.winOdds
    const nextScratched = horse.scratched || matched.isScratched
    return {
      ...horse,
      number: nextNumber,
      gate: nextGate,
      winOdds: nextOdds,
      scratched: nextScratched,
    }
  })

  // 単勝オッズから人気順位を補完（既存 popularity が0の馬のみ）
  const rankedForPop = updated
    .filter((h) => !h.scratched && h.winOdds > 0)
    .sort((a, b) => a.winOdds - b.winOdds || a.number - b.number)
  const popByKey = new Map<string, number>()
  rankedForPop.forEach((h, idx) => {
    popByKey.set(h.number > 0 ? `#${h.number}` : h.name, idx + 1)
  })
  const withPop = updated
    .map((h) => {
      if (h.popularity > 0) return h
      const pop = popByKey.get(h.number > 0 ? `#${h.number}` : h.name) ?? 0
      return pop > 0 ? { ...h, popularity: pop } : h
    })
    .sort((a, b) => {
      if (a.number > 0 && b.number > 0) return a.number - b.number
      if (a.number > 0) return -1
      if (b.number > 0) return 1
      return a.name.localeCompare(b.name, "ja")
    })

  const hydrated: UpcomingRace = {
    ...race,
    horses: withPop,
    horseCount: withPop.length,
    preDraw: withPop.some((h) => h.number <= 0),
  }
  return hydrated
}

/**
 * Supabase 無応答・タイムアウト時専用の最終フォールバック。
 * 枠順前の同梱スナップショットも破棄せず、同梱AI推論データから確定馬番・オッズ・人気を補完して返す。
 */
export function readFastRaceCardSnapshotFallback(raceId: string): UpcomingRace | null {
  if (!raceId || !SNAPSHOT.races) return null
  const race = SNAPSHOT.races[raceId]
  if (!race?.horses?.some((horse) => String(horse.name ?? "").trim() !== "")) return null
  return hydrateSnapshotWithBundledAi({ ...race, horseCount: race.horses.length })
}

/** Supabase 無応答・タイムアウト時専用。指定開催日の全レースを同梱スナップショットから復元する。 */
export function readFastRaceCardSnapshotsForDateFallback(date: string): UpcomingRace[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !SNAPSHOT.races) return []
  const prefix = `${date}|`
  const out: UpcomingRace[] = []
  for (const [id, race] of Object.entries(SNAPSHOT.races)) {
    if (!id.startsWith(prefix)) continue
    if (!race?.horses?.some((horse) => String(horse.name ?? "").trim() !== "")) continue
    out.push(hydrateSnapshotWithBundledAi({ ...race, horseCount: race.horses.length }))
  }
  return out.sort((a, b) => a.venue.localeCompare(b.venue, "ja") || a.raceNo - b.raceNo)
}
import rawSnapshot from "@/data/fast-race-cards-snapshot.json"
import { isOpenMeetingCalendarDate } from "@/lib/locked-history-through"
import { hasPopularityData, isPreDrawRace, type UpcomingRace } from "@/lib/upcoming"

type FastRaceCardsSnapshot = {
  generatedAt?: string
  dates?: string[]
  races?: Record<string, UpcomingRace>
}

const SNAPSHOT = rawSnapshot as FastRaceCardsSnapshot

/**
 * デプロイ時点の同梱JSONが枠順・オッズ確定後に古くなっている場合は使わない。
 * 12/13以降の開催で枠順前またはオッズ未発表の同梱データは Supabase 正本へフォールバックする。
 */
export function isBundledFastRaceSnapshotStale(race: UpcomingRace): boolean {
  if (!isOpenMeetingCalendarDate(race.meetingDate)) return false
  return isPreDrawRace(race) || !hasPopularityData(race.horses)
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
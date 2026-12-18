import rawSnapshot from "@/data/fast-race-cards-snapshot.json"
import type { UpcomingRace } from "@/lib/upcoming"

type FastRaceCardsSnapshot = {
  generatedAt?: string
  dates?: string[]
  races?: Record<string, UpcomingRace>
}

const SNAPSHOT = rawSnapshot as FastRaceCardsSnapshot

/** ビルド同梱の fast=1 出走表スナップショット。DB 応答待ちを避ける。 */
export function readFastRaceCardSnapshot(raceId: string): UpcomingRace | null {
  if (!raceId || !SNAPSHOT.races) return null
  const race = SNAPSHOT.races[raceId]
  if (!race?.horses?.some((horse) => String(horse.name ?? "").trim() !== "")) return null
  return { ...race, horseCount: race.horses.length }
}
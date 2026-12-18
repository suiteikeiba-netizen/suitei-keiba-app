import rawSnapshot from "@/data/board-meeting-index-snapshot.json"
import type { UpcomingRace } from "@/lib/upcoming"

type BoardMeetingIndexSnapshot = {
  generatedAt?: string
  dates?: string[]
  summaries: UpcomingRace[]
}

const SNAPSHOT = rawSnapshot as BoardMeetingIndexSnapshot

/** ビルド同梱の開催一覧スナップショット。DB負荷時はこれを即時返す。 */
export function readBoardMeetingIndexSnapshot(): UpcomingRace[] {
  return Array.isArray(SNAPSHOT.summaries) ? SNAPSHOT.summaries : []
}

export function boardMeetingIndexSnapshotDates(): string[] {
  return Array.isArray(SNAPSHOT.dates) ? SNAPSHOT.dates : []
}
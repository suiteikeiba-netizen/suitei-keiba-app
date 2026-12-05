import { loadRaceEntries, loadRacePayouts, loadScoreSamples, type MeetingSpan } from "@/lib/race-entries"
import { loadUpcomingRaces } from "@/lib/upcoming-load"
import type { RacePayout } from "@/lib/expectancy-roi"
import type { RaceEntry } from "@/lib/types"
import type { UpcomingRace } from "@/lib/upcoming"

const TTL_MS = 5 * 60 * 1000

type MeetingCache = {
  at: number
  entries: RaceEntry[]
  error: string | null
  span: MeetingSpan | null
}

let meetingCache: MeetingCache | null = null

/** 直近開催週の出走。サーバーインスタンス内で再利用し、同じ画面の再検索でDBへ戻らない。 */
export async function cachedMeetingEntries(): Promise<MeetingCache> {
  if (meetingCache && Date.now() - meetingCache.at < TTL_MS) return meetingCache
  const loaded = await loadRaceEntries({ payouts: false })
  meetingCache = { at: Date.now(), entries: loaded.entries, error: loaded.error, span: loaded.span }
  return meetingCache
}

export async function cachedCardBundle(): Promise<{
  entries: RaceEntry[]
  scoreEntries: RaceEntry[]
  payouts: RacePayout[]
  races: UpcomingRace[]
  source: "database" | "sample"
  error: string | null
}> {
  // 週末の出走表データ（upcoming_races）のみを最優先で高速取得
  const upcoming = await loadUpcomingRaces()
  return {
    entries: [],
    scoreEntries: [],
    payouts: [],
    races: upcoming.races,
    source: upcoming.source,
    error: null,
  }
}

/** 注目馬10選。週末の出走表データのみを最優先で取得。 */
export async function cachedSpotlight(): Promise<{
  entries: RaceEntry[]
  races: UpcomingRace[]
  source: "database" | "sample"
}> {
  const upcoming = await loadUpcomingRaces()
  return {
    entries: [],
    races: upcoming.races,
    source: upcoming.source,
  }
}

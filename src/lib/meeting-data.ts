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
  const [meeting, upcoming] = await Promise.all([cachedMeetingEntries(), loadUpcomingRaces()])
  const payouts = meeting.span ? await loadRacePayouts(meeting.span).catch(() => []) : []
  const scoreEntries = await loadScoreSamples(upcoming.races).catch(() => meeting.entries)
  return {
    entries: meeting.entries,
    scoreEntries: scoreEntries.length > 0 ? scoreEntries : meeting.entries,
    payouts,
    races: upcoming.races,
    source: upcoming.source,
    error: meeting.error,
  }
}

/** 注目馬10選。出馬表が無い週は出走明細を取らない。 */
export async function cachedSpotlight(): Promise<{
  entries: RaceEntry[]
  races: UpcomingRace[]
  source: "database" | "sample"
}> {
  const upcoming = await loadUpcomingRaces()
  if (upcoming.races.length === 0) return { entries: [], races: [], source: upcoming.source }
  const meeting = await cachedMeetingEntries()
  const scoreEntries = await loadScoreSamples(upcoming.races).catch(() => meeting.entries)
  return {
    entries: scoreEntries.length > 0 ? scoreEntries : meeting.entries,
    races: upcoming.races,
    source: upcoming.source,
  }
}

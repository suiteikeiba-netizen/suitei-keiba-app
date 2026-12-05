import { loadRaceEntries, loadSpotlightScoreEntries, type MeetingSpan } from "@/lib/race-entries"
import { loadUpcomingFullRaces, loadUpcomingRaces } from "@/lib/upcoming-load"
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

type SpotlightCache = {
  at: number
  entries: RaceEntry[]
  races: UpcomingRace[]
  source: "database" | "sample"
}

let spotlightCache: SpotlightCache | null = null
let spotlightPending: Promise<{ entries: RaceEntry[]; races: UpcomingRace[]; source: "database" | "sample" }> | null = null

/** 注目馬10選。全開催・全レースの詳細出走表＋過去走＋スコア計算用データを一括取得する。 */
export async function cachedSpotlight(): Promise<{
  entries: RaceEntry[]
  races: UpcomingRace[]
  source: "database" | "sample"
}> {
  if (spotlightCache && Date.now() - spotlightCache.at < TTL_MS) {
    return { entries: spotlightCache.entries, races: spotlightCache.races, source: spotlightCache.source }
  }
  if (spotlightPending) return spotlightPending

  spotlightPending = (async () => {
    const upcoming = await loadUpcomingFullRaces()
    const entries = upcoming.races.length > 0 ? await loadSpotlightScoreEntries(upcoming.races).catch(() => []) : []
    const body = { entries, races: upcoming.races, source: upcoming.source }
    if (upcoming.races.length > 0) {
      spotlightCache = { at: Date.now(), ...body }
    }
    return body
  })().finally(() => {
    spotlightPending = null
  })

  return spotlightPending
}

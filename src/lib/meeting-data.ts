import { topExpectancyByRace, type ExpectancyPick } from "@/lib/expectancy"
import { attachHorseForm } from "@/lib/horse-form-load"
import { loadRaceEntries, loadSpotlightScoreMap, type MeetingSpan } from "@/lib/race-entries"
import { loadUpcomingRaces, loadUpcomingWeekRaw } from "@/lib/upcoming-load"
import type { RacePayout } from "@/lib/expectancy-roi"
import type { RaceEntry } from "@/lib/types"
import { meetingDays, type UpcomingRace } from "@/lib/upcoming"
import { inDataWindow, todayInTokyo } from "@/lib/window"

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

export type SpotlightDayResult = {
  date: string
  label: string
  picks: ExpectancyPick[]
}

type SpotlightBody = {
  days: SpotlightDayResult[]
  source: "database" | "sample"
}

type SpotlightCache = SpotlightBody & { at: number }

let spotlightCache: SpotlightCache | null = null
let spotlightPending: Promise<SpotlightBody> | null = null

/**
 * 注目馬10選。
 * サーバー側で全開催日の上位10頭を計算して結果だけ（約5KB）返すことで、
 * 数万件（約30MB）の過去成績生データの送信を完全廃止する。
 */
export async function cachedSpotlight(): Promise<SpotlightBody> {
  if (spotlightCache && Date.now() - spotlightCache.at < TTL_MS) {
    return { days: spotlightCache.days, source: spotlightCache.source }
  }
  if (spotlightPending) return spotlightPending

  spotlightPending = (async (): Promise<SpotlightBody> => {
    const week = await loadUpcomingWeekRaw()
    if (week.rawRaces.length === 0) {
      return { days: [], source: week.source }
    }
    const [enrichedRaces, scoreMap] = await Promise.all([
      attachHorseForm(week.rawRaces),
      loadSpotlightScoreMap(week.rawRaces).catch(() => new Map<string, RaceEntry[]>()),
    ])
    const asOf = todayInTokyo()
    const recentByRace = new Map<string, RaceEntry[]>()
    for (const [raceId, list] of scoreMap) {
      recentByRace.set(
        raceId,
        list.filter((entry) => inDataWindow(entry, "standard", asOf))
      )
    }
    const groupedDays = meetingDays(enrichedRaces)
    const days: SpotlightDayResult[] = groupedDays.map((day) => {
      const dayRaces = day.venues.flatMap((v) => v.races)
      return {
        date: day.date,
        label: day.label,
        picks: topExpectancyByRace(dayRaces, recentByRace),
      }
    })
    const body: SpotlightBody = { days, source: week.source }
    spotlightCache = { at: Date.now(), ...body }
    return body
  })().finally(() => {
    spotlightPending = null
  })

  return spotlightPending
}

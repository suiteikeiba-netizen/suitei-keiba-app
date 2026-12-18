import { loadAiPredictionsForDate } from "@/lib/ai-predictions"
import { isHybridTop10Complete, topExpectancy, type ExpectancyPick } from "@/lib/expectancy"
import { ROI_STATS_START } from "@/lib/expectancy-roi"
import { attachHorseForm } from "@/lib/horse-form-load"
import { loadRaceEntries, loadScoreEntriesForRaces, type MeetingSpan } from "@/lib/race-entries"
import { loadFrozenTop10ForDates } from "@/lib/roi-records"
import { loadBoardMeetingIndex, loadUpcomingRaces, loadUpcomingVenueRacesRaw } from "@/lib/upcoming-load"
import type { RacePayout } from "@/lib/expectancy-roi"
import type { RaceEntry } from "@/lib/types"
import { meetingDays, type UpcomingRace } from "@/lib/upcoming"
import { todayInTokyo } from "@/lib/window"

const TTL_MS = 5 * 60 * 1000
const SPOTLIGHT_TTL_MS = 45 * 1000
const SPOTLIGHT_LOCKED_TTL_MS = 6 * 60 * 60 * 1000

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

let spotlightCache: { at: number; ttl: number; body: SpotlightBody } | null = null
let spotlightPending: Promise<SpotlightBody> | null = null

const TOP10_REGEN_DATES = new Set(["2026-12-19", "2026-12-20"])

async function recomputeTop10ForDate(date: string, summaries: UpcomingRace[]): Promise<ExpectancyPick[]> {
  const venues = [...new Set(summaries.filter((race) => race.meetingDate === date).map((race) => race.venue))]
  const races: UpcomingRace[] = []
  for (const venue of venues) {
    const batch = await loadUpcomingVenueRacesRaw(date, venue)
    races.push(...batch)
  }
  if (races.length === 0) return []
  const withForm = await attachHorseForm(races)
  const scoreMap = await loadScoreEntriesForRaces(withForm).catch(() => new Map<string, RaceEntry[]>())
  const entries = withForm.flatMap((race) => scoreMap.get(race.id) ?? [])
  const aiByRaceId = await loadAiPredictionsForDate(date).catch(() => new Map())
  return topExpectancy(withForm, entries, aiByRaceId)
}

/**
 * 本日の高期待値・注目馬10選。
 * 保存済みの ai_mark_logs（top10）だけを読む。リクエスト内では再計算しない。
 * 開催日がすべて過去なら長時間キャッシュし、当日以降は45秒で更新する。
 */
export async function cachedSpotlight(): Promise<SpotlightBody> {
  const now = Date.now()
  if (spotlightCache && now - spotlightCache.at < spotlightCache.ttl) return spotlightCache.body
  if (spotlightPending) return spotlightPending

  const task = (async (): Promise<SpotlightBody> => {
    const index = await loadBoardMeetingIndex()
    const groupedDays = meetingDays(index.summaries)
    const dates = groupedDays.map((day) => day.date).filter((date) => date >= ROI_STATS_START)
    const stored =
      dates.length > 0
        ? await loadFrozenTop10ForDates(dates).catch(() => new Map<string, ExpectancyPick[]>())
        : new Map<string, ExpectancyPick[]>()
    const days: SpotlightDayResult[] = []
    for (const day of groupedDays) {
      let picks = stored.get(day.date) ?? []
      const needsRegen =
        day.date >= ROI_STATS_START &&
        (TOP10_REGEN_DATES.has(day.date) || !isHybridTop10Complete(picks))
      if (needsRegen) {
        const refreshed = await recomputeTop10ForDate(day.date, index.summaries).catch(() => [])
        if (isHybridTop10Complete(refreshed)) picks = refreshed
      }
      days.push({ date: day.date, label: day.label, picks })
    }
    const body: SpotlightBody = {
      source: index.source,
      days,
    }
    const today = todayInTokyo()
    const locked = groupedDays.length > 0 && groupedDays.every((day) => day.date < today)
    spotlightCache = { at: Date.now(), ttl: locked ? SPOTLIGHT_LOCKED_TTL_MS : SPOTLIGHT_TTL_MS, body }
    return body
  })().finally(() => {
    spotlightPending = null
  })

  spotlightPending = task
  return task
}

import { loadAiPredictionsForDate } from "@/lib/ai-predictions"
import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { readCardCacheMeeting } from "@/lib/card-warmup"
import { isHybridTop10Complete, topExpectancy, type ExpectancyPick } from "@/lib/expectancy"
import { ROI_STATS_START } from "@/lib/expectancy-roi"
import { attachHorseForm } from "@/lib/horse-form-load"
import { loadRaceEntries, loadScoreEntriesForRaces, type MeetingSpan } from "@/lib/race-entries"
import {
  loadFrozenTop10ForDates,
  saveFrozenTop10ForDate,
  type FrozenTop10Snapshot,
} from "@/lib/roi-records"
import { loadBoardMeetingIndex, loadUpcomingRaces, loadUpcomingVenueRacesRaw } from "@/lib/upcoming-load"
import type { RacePayout } from "@/lib/expectancy-roi"
import type { RaceEntry } from "@/lib/types"
import { meetingDays, type UpcomingRace } from "@/lib/upcoming"
import { todayInTokyo } from "@/lib/window"

const TTL_MS = 5 * 60 * 1000
const SPOTLIGHT_TTL_MS = 45 * 1000
const SPOTLIGHT_COMPLETE_TTL_MS = 15 * 60 * 1000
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

function mergeLiveOntoCachedRace(cached: UpcomingRace, live: UpcomingRace): UpcomingRace {
  const byNumber = new Map(live.horses.map((horse) => [horse.number, horse]))
  const byName = new Map(live.horses.map((horse) => [horse.name, horse]))
  return {
    ...cached,
    trackCondition: live.trackCondition,
    goingTurf: live.goingTurf,
    goingDirt: live.goingDirt,
    cushionValue: live.cushionValue,
    moisture: live.moisture,
    payouts: live.payouts,
    results: live.results,
    weather: live.weather,
    horseCount: cached.horses.length,
    horses: cached.horses.map((horse) => {
      const next = (horse.number > 0 ? byNumber.get(horse.number) : undefined) ?? byName.get(horse.name)
      if (!next) return horse
      return {
        ...horse,
        winOdds: next.winOdds,
        popularity: next.popularity,
        bodyWeight: next.bodyWeight,
        bodyWeightDiff: next.bodyWeightDiff,
        scratched: next.scratched,
      }
    }),
  }
}

function raceFromCardCache(row: { id: string; payload: unknown }): {
  race: UpcomingRace
  aiPrediction: RaceAiPredictionBundle | null
} | null {
  if (!row.payload || typeof row.payload !== "object") return null
  const payload = row.payload as {
    race?: UpcomingRace
    aiPrediction?: RaceAiPredictionBundle | null
    analysis?: { evaluated?: unknown[] }
  }
  if (!payload.race?.id || payload.race.id !== row.id) return null
  if (!Array.isArray(payload.analysis?.evaluated) || payload.analysis.evaluated.length === 0) return null
  return { race: payload.race, aiPrediction: payload.aiPrediction ?? null }
}

async function recomputeTop10ForDate(date: string, summaries: UpcomingRace[]): Promise<ExpectancyPick[]> {
  const venues = [...new Set(summaries.filter((race) => race.meetingDate === date).map((race) => race.venue))]
  const races: UpcomingRace[] = []
  for (const venue of venues) {
    const batch = await loadUpcomingVenueRacesRaw(date, venue)
    races.push(...batch)
  }
  if (races.length === 0) return []

  const rawById = new Map(races.map((race) => [race.id, race]))
  const cachedRaceById = new Map<string, UpcomingRace>()
  const aiByRaceId = new Map<string, RaceAiPredictionBundle>()
  await Promise.all(
    venues.map(async (venue) => {
      const rows = await readCardCacheMeeting(date, venue).catch(() => [])
      for (const row of rows) {
        const hit = raceFromCardCache(row)
        const live = hit ? rawById.get(hit.race.id) : undefined
        if (!hit || !live) continue
        cachedRaceById.set(hit.race.id, mergeLiveOntoCachedRace(hit.race, live))
        if (hit.aiPrediction) aiByRaceId.set(hit.race.id, hit.aiPrediction)
      }
    })
  )

  const needsForm = races.filter((race) => !cachedRaceById.has(race.id))
  const formed = needsForm.length > 0 ? await attachHorseForm(needsForm) : []
  const formedById = new Map(formed.map((race) => [race.id, race]))
  const withForm = races.map((race) => cachedRaceById.get(race.id) ?? formedById.get(race.id) ?? race)

  const scoreMap = await loadScoreEntriesForRaces(withForm).catch(() => new Map<string, RaceEntry[]>())
  const entries = withForm.flatMap((race) => scoreMap.get(race.id) ?? [])
  const aiLoaded = await loadAiPredictionsForDate(date).catch(() => new Map<string, RaceAiPredictionBundle>())
  for (const [raceId, bundle] of aiLoaded) {
    if (!aiByRaceId.has(raceId)) aiByRaceId.set(raceId, bundle)
  }
  return topExpectancy(withForm, entries, aiByRaceId)
}

/**
 * 本日の高期待値・注目馬10選。
 * 保存済みの ai_mark_logs（top10）を優先し、不完全なときだけ1回再計算して即保存する。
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
        ? await loadFrozenTop10ForDates(dates).catch(() => new Map<string, FrozenTop10Snapshot>())
        : new Map<string, FrozenTop10Snapshot>()
    const days: SpotlightDayResult[] = []
    for (const day of groupedDays) {
      let picks: ExpectancyPick[] = []
      const snap = stored.get(day.date)
      if (snap) picks = snap.picks
      const needsRegen =
        day.date >= ROI_STATS_START &&
        !snap?.locked &&
        !snap?.runtimeCached &&
        picks.length > 0 &&
        !isHybridTop10Complete(picks)
      const needsBootstrap = day.date >= ROI_STATS_START && !snap?.locked && picks.length === 0
      if (needsRegen || needsBootstrap) {
        const refreshed = await recomputeTop10ForDate(day.date, index.summaries).catch(() => [])
        if (refreshed.length > 0) {
          picks = refreshed
          await saveFrozenTop10ForDate(day.date, refreshed).catch(() => {})
        }
      }
      days.push({ date: day.date, label: day.label, picks })
    }
    const body: SpotlightBody = {
      source: index.source,
      days,
    }
    const today = todayInTokyo()
    const locked = groupedDays.length > 0 && groupedDays.every((day) => day.date < today)
    const spotlightReady =
      locked ||
      days.every((day) => day.date < ROI_STATS_START || isHybridTop10Complete(day.picks) || day.picks.length > 0)
    spotlightCache = {
      at: Date.now(),
      ttl: locked ? SPOTLIGHT_LOCKED_TTL_MS : spotlightReady ? SPOTLIGHT_COMPLETE_TTL_MS : SPOTLIGHT_TTL_MS,
      body,
    }
    return body
  })().finally(() => {
    spotlightPending = null
  })

  spotlightPending = task
  return task
}
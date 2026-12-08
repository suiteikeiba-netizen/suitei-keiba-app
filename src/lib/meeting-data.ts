import { loadAiPredictionsForDate, type RaceAiPredictionBundle } from "@/lib/ai-predictions"
import { topExpectancyByRace, type ExpectancyPick } from "@/lib/expectancy"
import { SERVICE_START } from "@/lib/expectancy-roi"
import { attachHorseForm } from "@/lib/horse-form-load"
import { loadRaceEntries, loadSpotlightScoreMap, type MeetingSpan } from "@/lib/race-entries"
import { attachConfirmedToTop10Picks, loadFrozenTop10ForDates } from "@/lib/roi-records"
import { loadUpcomingRaces, loadUpcomingWeekRaw } from "@/lib/upcoming-load"
import type { RacePayout } from "@/lib/expectancy-roi"
import type { RaceEntry } from "@/lib/types"
import { isPreDrawRace, meetingDays, type UpcomingRace } from "@/lib/upcoming"
import { inDataWindow, todayInTokyo } from "@/lib/window"

const TTL_MS = 5 * 60 * 1000
const SPOTLIGHT_TTL_MS = 60 * 1000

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
 * 本日の高期待値・注目馬10選。
 * 2026-12-12以降は発走前固定ログ（ai_mark_logs）を優先採用して回収率実績と完全一致させ、
 * 調整期間（2026-12-12より前）や未固定日は新AI基準で即時算出して返す（累積回収率には2026-12-12以降のみ集計）。
 */
export async function cachedSpotlight(): Promise<SpotlightBody> {
  if (spotlightCache && Date.now() - spotlightCache.at < SPOTLIGHT_TTL_MS) {
    return { days: spotlightCache.days, source: spotlightCache.source }
  }
  if (spotlightPending) return spotlightPending

  spotlightPending = (async (): Promise<SpotlightBody> => {
    const week = await loadUpcomingWeekRaw()
    // 枠順確定前（馬番未確定）のレースは注目馬10選および実績集計の対象外とする
    const eligibleRaces = week.rawRaces.filter((r) => !isPreDrawRace(r))
    if (eligibleRaces.length === 0) {
      return { days: [], source: week.source }
    }
    const groupedDays = meetingDays(eligibleRaces)
    const freezeEligibleDates = groupedDays.map((d) => d.date).filter((d) => d >= SERVICE_START)
    const frozenByDate =
      freezeEligibleDates.length > 0
        ? await loadFrozenTop10ForDates(freezeEligibleDates).catch(() => new Map<string, ExpectancyPick[]>())
        : new Map<string, ExpectancyPick[]>()

    const missingDays = groupedDays.filter((d) => !frozenByDate.has(d.date))
    let computedByRace = new Map<string, RaceEntry[]>()
    let enrichedById = new Map<string, UpcomingRace>()
    const aiByRaceId = new Map<string, RaceAiPredictionBundle>()
    if (missingDays.length > 0) {
      const missingRaces = missingDays.flatMap((d) => d.venues.flatMap((v) => v.races))
      const [enrichedList, scoreMap, ...aiMaps] = await Promise.all([
        attachHorseForm(missingRaces),
        loadSpotlightScoreMap(missingRaces).catch(() => new Map<string, RaceEntry[]>()),
        ...missingDays.map((d) =>
          loadAiPredictionsForDate(d.date).catch(() => new Map<string, RaceAiPredictionBundle>())
        ),
      ])
      const asOf = todayInTokyo()
      enrichedById = new Map(enrichedList.map((r) => [r.id, r]))
      computedByRace = new Map()
      for (const [raceId, list] of scoreMap) {
        computedByRace.set(
          raceId,
          list.filter((entry) => inDataWindow(entry, "standard", asOf))
        )
      }
      for (const map of aiMaps) {
        for (const [raceId, bundle] of map) {
          aiByRaceId.set(raceId, bundle)
        }
      }
    }

    const days: SpotlightDayResult[] = groupedDays.map((day) => {
      const dayRawRaces = day.venues.flatMap((v) => v.races)
      const frozenPicks = frozenByDate.get(day.date)
      const basePicks =
        frozenPicks ??
        topExpectancyByRace(
          dayRawRaces.map((r) => enrichedById.get(r.id) ?? r),
          computedByRace,
          aiByRaceId
        )
      const picks = attachConfirmedToTop10Picks(day.date, basePicks, dayRawRaces)
      return {
        date: day.date,
        label: day.label,
        picks,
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

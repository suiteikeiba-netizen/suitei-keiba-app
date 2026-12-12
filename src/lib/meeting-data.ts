import { loadAiPredictionsForDate, type RaceAiPredictionBundle } from "@/lib/ai-predictions"
import { topExpectancyByRace, type ExpectancyPick } from "@/lib/expectancy"
import { SERVICE_START } from "@/lib/expectancy-roi"
import { attachHorseForm } from "@/lib/horse-form-load"
import { loadRaceEntries, loadScoreEntriesForRaces, type MeetingSpan } from "@/lib/race-entries"
import { attachConfirmedToTop10Picks, loadFrozenTop10ForDates } from "@/lib/roi-records"
import { applyLiveRacePatch, loadLiveRacePatches, loadUpcomingRaces, loadUpcomingWeekIndex, loadUpcomingWeekRaw } from "@/lib/upcoming-load"
import type { RacePayout } from "@/lib/expectancy-roi"
import type { RaceEntry } from "@/lib/types"
import { isPreDrawRace, meetingDays, type UpcomingRace } from "@/lib/upcoming"
import { inDataWindow, todayInTokyo } from "@/lib/window"

const TTL_MS = 5 * 60 * 1000
/** 過去成績とフォームだけ。オッズ・馬体重・払戻はこのキャッシュに載せない。 */
const SPOTLIGHT_HEAVY_MS = 15 * 60 * 1000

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

type SpotlightHeavyDay = {
  date: string
  label: string
  races: UpcomingRace[]
  frozenPicks: ExpectancyPick[] | null
  scoreByRace: Map<string, RaceEntry[]>
  aiByRaceId: Map<string, RaceAiPredictionBundle>
}

type SpotlightHeavy = {
  at: number
  source: "database" | "sample"
  days: SpotlightHeavyDay[]
}

let spotlightHeavy: SpotlightHeavy | null = null
let spotlightHeavyPending: Promise<SpotlightHeavy> | null = null

async function loadSpotlightHeavy(): Promise<SpotlightHeavy> {
  const index = await loadUpcomingWeekIndex()
  // 枠順確定前（馬番未確定）のレースは注目馬10選および実績集計の対象外とする
  const eligibleRaces = index.summaries.filter((race) => !isPreDrawRace(race))
  if (eligibleRaces.length === 0) {
    return { at: Date.now(), source: index.source, days: [] }
  }
  const groupedDays = meetingDays(eligibleRaces)
  const freezeEligibleDates = groupedDays.map((day) => day.date).filter((date) => date >= SERVICE_START)
  const frozenByDate =
    freezeEligibleDates.length > 0
      ? await loadFrozenTop10ForDates(freezeEligibleDates).catch(() => new Map<string, ExpectancyPick[]>())
      : new Map<string, ExpectancyPick[]>()

  const missingDays = groupedDays.filter((day) => !frozenByDate.has(day.date))
  const scoreByRace = new Map<string, RaceEntry[]>()
  const enrichedById = new Map<string, UpcomingRace>()
  const aiByRaceId = new Map<string, RaceAiPredictionBundle>()
  if (missingDays.length > 0) {
    const week = await loadUpcomingWeekRaw()
    const missingIds = new Set(missingDays.flatMap((day) => day.venues.flatMap((venue) => venue.races.map((race) => race.id))))
    const missingRaces = week.rawRaces.filter((race) => missingIds.has(race.id) && !isPreDrawRace(race))
    const [enrichedList, scoreMap, ...aiMaps] = await Promise.all([
      attachHorseForm(missingRaces),
      loadScoreEntriesForRaces(missingRaces).catch(() => new Map<string, RaceEntry[]>()),
      ...missingDays.map((day) =>
        loadAiPredictionsForDate(day.date).catch(() => new Map<string, RaceAiPredictionBundle>())
      ),
    ])
    const asOf = todayInTokyo()
    for (const race of enrichedList) enrichedById.set(race.id, race)
    for (const [raceId, list] of scoreMap) {
      scoreByRace.set(
        raceId,
        list.filter((entry) => inDataWindow(entry, "standard", asOf))
      )
    }
    for (const map of aiMaps) {
      for (const [raceId, bundle] of map) aiByRaceId.set(raceId, bundle)
    }
  }

  return {
    at: Date.now(),
    source: index.source,
    days: groupedDays.map((day) => {
      const races = day.venues.flatMap((venue) => venue.races)
      const frozenPicks = frozenByDate.get(day.date) ?? null
      return {
        date: day.date,
        label: day.label,
        races: frozenPicks ? races : races.map((race) => enrichedById.get(race.id) ?? race),
        frozenPicks,
        scoreByRace,
        aiByRaceId,
      }
    }),
  }
}

async function spotlightHeavyCached(): Promise<SpotlightHeavy> {
  const fresh = spotlightHeavy && Date.now() - spotlightHeavy.at < SPOTLIGHT_HEAVY_MS ? spotlightHeavy : null
  if (fresh) return fresh
  if (!spotlightHeavyPending) {
    spotlightHeavyPending = loadSpotlightHeavy()
      .then((heavy) => {
        spotlightHeavy = heavy
        return heavy
      })
      .finally(() => {
        spotlightHeavyPending = null
      })
  }
  // 事前計算または直前の重い集計があれば、再集計を待たずにそれを返し、裏側で最新化する。
  if (spotlightHeavy) return spotlightHeavy
  return spotlightHeavyPending
}

/**
 * 過去成績は使い回し、馬体重・オッズ・人気・払戻は毎回最新行で上書きしてから順位を出す。
 * 発走前固定済みの日は保存した10頭を返し、着順と払戻だけを重ねる。
 */
async function materializeSpotlight(heavy: SpotlightHeavy): Promise<SpotlightBody> {
  const ids = heavy.days.flatMap((day) => day.races.map((race) => race.id))
  const unlockedDates = [...new Set(heavy.days.filter((day) => !day.frozenPicks).map((day) => day.date))]
  const [patches, ...aiMaps] = await Promise.all([
    loadLiveRacePatches(ids).catch(() => new Map()),
    ...unlockedDates.map((date) => loadAiPredictionsForDate(date).catch(() => new Map<string, RaceAiPredictionBundle>())),
  ])
  const freshAi = new Map<string, RaceAiPredictionBundle>()
  for (const map of aiMaps) {
    for (const [raceId, bundle] of map) freshAi.set(raceId, bundle)
  }
  const days: SpotlightDayResult[] = heavy.days.map((day) => {
    const races = day.races.map((race) => applyLiveRacePatch(race, patches.get(race.id)))
    const aiByRaceId = freshAi.size > 0 ? freshAi : day.aiByRaceId
    const basePicks = day.frozenPicks ?? topExpectancyByRace(races, day.scoreByRace, aiByRaceId)
    return {
      date: day.date,
      label: day.label,
      picks: attachConfirmedToTop10Picks(day.date, basePicks, races),
    }
  })
  return { days, source: heavy.source }
}

/**
 * 本日の高期待値・注目馬10選。
 * 2026-12-12以降は発走前固定ログ（ai_mark_logs）を優先採用して回収率実績と完全一致させ、
 * 調整期間（2026-12-12より前）や未固定日は新AI基準で即時算出して返す（累積回収率には2026-12-12以降のみ集計）。
 */
export async function cachedSpotlight(): Promise<SpotlightBody> {
  return materializeSpotlight(await spotlightHeavyCached())
}

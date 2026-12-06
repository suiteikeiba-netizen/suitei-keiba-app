import { topExpectancyByRace, type ExpectancyPick } from "@/lib/expectancy"
import { SERVICE_START } from "@/lib/expectancy-roi"
import { attachHorseForm } from "@/lib/horse-form-load"
import { loadRaceEntries, loadSpotlightScoreMap, type MeetingSpan } from "@/lib/race-entries"
import { attachConfirmedToTop10Picks, loadFrozenTop10ForDates } from "@/lib/roi-records"
import { loadUpcomingRaces, loadUpcomingWeekRaw } from "@/lib/upcoming-load"
import type { RacePayout } from "@/lib/expectancy-roi"
import type { RaceEntry } from "@/lib/types"
import { meetingDays, type UpcomingRace } from "@/lib/upcoming"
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
 * 注目馬10選（2026-12-06以降のみ対象）。
 * 発走前固定ログ（ai_mark_logs）がある開催日はそれを優先採用して回収率実績と完全一致させ、
 * 確定済みレースの着順・単勝払戻・複勝払戻を自動付与して超軽量(約2KB)で返す。
 */
export async function cachedSpotlight(): Promise<SpotlightBody> {
  if (spotlightCache && Date.now() - spotlightCache.at < SPOTLIGHT_TTL_MS) {
    return { days: spotlightCache.days, source: spotlightCache.source }
  }
  if (spotlightPending) return spotlightPending

  spotlightPending = (async (): Promise<SpotlightBody> => {
    const week = await loadUpcomingWeekRaw()
    const eligibleRaces = week.rawRaces.filter((r) => r.meetingDate >= SERVICE_START)
    if (eligibleRaces.length === 0) {
      return { days: [], source: week.source }
    }
    const groupedDays = meetingDays(eligibleRaces)
    const frozenByDate = await loadFrozenTop10ForDates(groupedDays.map((d) => d.date)).catch(
      () => new Map<string, ExpectancyPick[]>()
    )

    const missingDays = groupedDays.filter((d) => !frozenByDate.has(d.date))
    let computedByRace = new Map<string, RaceEntry[]>()
    let enrichedById = new Map<string, UpcomingRace>()
    if (missingDays.length > 0) {
      const missingRaces = missingDays.flatMap((d) => d.venues.flatMap((v) => v.races))
      const [enrichedList, scoreMap] = await Promise.all([
        attachHorseForm(missingRaces),
        loadSpotlightScoreMap(missingRaces).catch(() => new Map<string, RaceEntry[]>()),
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
    }

    const days: SpotlightDayResult[] = groupedDays.map((day) => {
      const dayRawRaces = day.venues.flatMap((v) => v.races)
      const frozenPicks = frozenByDate.get(day.date)
      const basePicks =
        frozenPicks ??
        topExpectancyByRace(
          dayRawRaces.map((r) => enrichedById.get(r.id) ?? r),
          computedByRace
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

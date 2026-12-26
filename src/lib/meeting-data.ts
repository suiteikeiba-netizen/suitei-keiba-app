import { loadAiPredictionsForDate, readBundledAiPredictionsForDate } from "@/lib/ai-predictions"
import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { readCardCacheMeeting } from "@/lib/card-warmup"
import { isHybridTop10Complete, topExpectancy, type ExpectancyPick, type PrecomputedRaceForExpectancy } from "@/lib/expectancy"
import type { StatBoard } from "@/lib/stat-plan"
import { ROI_STATS_START, SERVICE_START } from "@/lib/expectancy-roi"
import { readFastRaceCardSnapshotsForDateFallback } from "@/lib/fast-race-snapshot"
import { readBundledFrozenTop10 } from "@/lib/frozen-top10-snapshot"
import { attachHorseForm } from "@/lib/horse-form-load"
import { LOCKED_HISTORY_THROUGH } from "@/lib/locked-history-through"
import { isPastLockCutoff } from "@/lib/race-lock"
import { loadRaceEntries, loadScoreEntriesForRaces, type MeetingSpan } from "@/lib/race-entries"
import {
  attachConfirmedToTop10Picks,
  loadFrozenTop10ForDates,
  saveFrozenTop10ForDate,
  type FrozenTop10Snapshot,
} from "@/lib/roi-records"
import { createServerSupabase } from "@/lib/supabase-server"
import { loadBoardMeetingIndex, loadLiveRacePatches, loadUpcomingRaces, loadUpcomingVenueRacesRaw } from "@/lib/upcoming-load"
import type { RacePayout } from "@/lib/expectancy-roi"
import type { RaceEntry } from "@/lib/types"
import {
  hasPopularityData,
  isPreDrawRace,
  meetingDays,
  racesFromRows,
  type UpcomingRace,
} from "@/lib/upcoming"
import { addIsoDays, todayInTokyo } from "@/lib/window"

const TTL_MS = 5 * 60 * 1000
const SPOTLIGHT_TTL_MS = 45 * 1000
const SPOTLIGHT_COMPLETE_TTL_MS = 15 * 60 * 1000
const SPOTLIGHT_LOCKED_TTL_MS = 6 * 60 * 60 * 1000
const ODDS_PENDING_PROBE_TTL_MS = 15 * 1000
const ODDS_PUBLISHED_PROBE_TTL_MS = 60 * 1000
const SPOTLIGHT_COMPUTE_COOLDOWN_MS = 10 * 60 * 1000
const SPOTLIGHT_DB_TIMEOUT_MS = 3_000
const SPOTLIGHT_CARD_CACHE_TIMEOUT_MS = 12_000

function withSpotlightTimeout<T>(promise: PromiseLike<T>, fallback: T, ms = SPOTLIGHT_DB_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(fallback)
      }
    )
  })
}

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
  /** 確定ロック済みの注目馬10選のとき true */
  locked?: boolean
  /** JRA公式単勝オッズ未発表のとき true（0頭表示） */
  oddsPending?: boolean
}

export type SpotlightBody = {
  days: SpotlightDayResult[]
  source: "database" | "sample"
  /** いずれかの対象日がオッズ待機のとき true */
  oddsPending?: boolean
}

let spotlightCache: { at: number; ttl: number; body: SpotlightBody } | null = null
let spotlightPending: Promise<SpotlightBody> | null = null
const oddsPublishedProbeCache = new Map<string, { at: number; value: boolean }>()
const spotlightComputeCooldown = new Map<string, number>()

/** テスト・軽量判定用：レース一覧からJRA公式オッズ発表済みかどうか。 */
export function daySpotlightOddsPublishedFromRaces(races: UpcomingRace[]): boolean {
  for (const race of races) {
    if (isPreDrawRace(race)) continue
    if (hasPopularityData(race.horses)) return true
  }
  return false
}

function picksFromSnapshot(snap: FrozenTop10Snapshot | undefined): ExpectancyPick[] {
  if (!snap) return []
  if (snap.locked) return snap.picks
  if (isHybridTop10Complete(snap.picks)) return snap.picks
  return []
}

async function meetingDayOddsPublished(date: string): Promise<boolean> {
  const hit = oddsPublishedProbeCache.get(date)
  const now = Date.now()
  if (hit && now - hit.at < (hit.value ? ODDS_PUBLISHED_PROBE_TTL_MS : ODDS_PENDING_PROBE_TTL_MS)) {
    return hit.value
  }
  const fallbackCheck = () => {
    const fallbackRaces = readFastRaceCardSnapshotsForDateFallback(date)
    return fallbackRaces.length > 0 && daySpotlightOddsPublishedFromRaces(fallbackRaces)
  }
  try {
    const supabase = createServerSupabase()
    const nextDate = addIsoDays(date, 1)
    const res = await withSpotlightTimeout(
      supabase
        .from("upcoming_races")
        .select("race_id,race_label,horse_number,win_odds,popularity,is_scratched,venue,race_no,surface,distance,direction,track_condition")
        .gte("race_id", `${date}|`)
        .lt("race_id", `${nextDate}|`)
        .limit(800),
      null
    )
    if (!res || res.error || !res.data) {
      const published = fallbackCheck()
      oddsPublishedProbeCache.set(date, { at: now, value: published })
      return published
    }
    const published = daySpotlightOddsPublishedFromRaces(
      racesFromRows(res.data as Record<string, unknown>[])
    )
    oddsPublishedProbeCache.set(date, { at: now, value: published })
    return published
  } catch {
    const published = fallbackCheck()
    oddsPublishedProbeCache.set(date, { at: now, value: published })
    return published
  }
}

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
  evaluated: NonNullable<PrecomputedRaceForExpectancy["evaluated"]>
  statBoard: StatBoard | null
} | null {
  if (!row.payload || typeof row.payload !== "object") return null
  const payload = row.payload as {
    race?: UpcomingRace
    aiPrediction?: RaceAiPredictionBundle | null
    analysis?: {
      evaluated?: Array<{
        horse?: UpcomingRace["horses"][number]
        horseNumber?: number
        horseName?: string
        evaluation?: NonNullable<PrecomputedRaceForExpectancy["evaluated"]>[number]["evaluation"]
      }>
    }
    statBoard?: StatBoard | null
  }
  if (!payload.race?.id || payload.race.id !== row.id) return null
  if (!Array.isArray(payload.analysis?.evaluated) || payload.analysis.evaluated.length === 0) return null
  const byNumber = new Map(payload.race.horses.map((h) => [h.number, h]))
  const byName = new Map(payload.race.horses.map((h) => [h.name, h]))
  const hydrated: NonNullable<PrecomputedRaceForExpectancy["evaluated"]> = []
  for (const item of payload.analysis.evaluated) {
    if (!item?.evaluation) continue
    const horse =
      item.horse ??
      (typeof item.horseNumber === "number" && item.horseNumber > 0 ? byNumber.get(item.horseNumber) : undefined) ??
      (typeof item.horseName === "string" ? byName.get(item.horseName) : undefined)
    if (!horse) continue
    hydrated.push({ horse, evaluation: item.evaluation })
  }
  if (hydrated.length === 0) return null
  return {
    race: payload.race,
    aiPrediction: payload.aiPrediction ?? null,
    evaluated: hydrated,
    statBoard: payload.statBoard ?? null,
  }
}

async function recomputeTop10ForDate(date: string, summaries: UpcomingRace[]): Promise<ExpectancyPick[]> {
  const venues = [...new Set(summaries.filter((race) => race.meetingDate === date).map((race) => race.venue))]
  const venueBatches = await Promise.all(
    venues.map((venue) => withSpotlightTimeout(loadUpcomingVenueRacesRaw(date, venue), [] as UpcomingRace[]))
  )
  const races: UpcomingRace[] = venueBatches.flat()
  if (races.length === 0) {
    const fallbackRaces = readFastRaceCardSnapshotsForDateFallback(date)
    if (fallbackRaces.length === 0) return []
    const bundledAi = readBundledAiPredictionsForDate(date)
    return topExpectancy(fallbackRaces, [], bundledAi)
  }

  const rawById = new Map(races.map((race) => [race.id, race]))
  const cachedRaceById = new Map<string, UpcomingRace>()
  const aiByRaceId = new Map<string, RaceAiPredictionBundle>()
  const precomputedByRaceId = new Map<string, PrecomputedRaceForExpectancy>()
  await Promise.all(
    venues.map(async (venue) => {
      const rows = await withSpotlightTimeout(
        readCardCacheMeeting(date, venue).catch(() => []),
        [],
        SPOTLIGHT_CARD_CACHE_TIMEOUT_MS
      )
      for (const row of rows) {
        const hit = raceFromCardCache(row)
        const live = hit ? rawById.get(hit.race.id) : undefined
        if (!hit || !live) continue
        cachedRaceById.set(hit.race.id, mergeLiveOntoCachedRace(hit.race, live))
        if (hit.aiPrediction) aiByRaceId.set(hit.race.id, hit.aiPrediction)
        precomputedByRaceId.set(hit.race.id, {
          evaluated: hit.evaluated,
          statBoard: hit.statBoard,
        })
      }
    })
  )

  const needsForm = races.filter((race) => !cachedRaceById.has(race.id))
  const formed = needsForm.length > 0 ? await withSpotlightTimeout(attachHorseForm(needsForm), needsForm) : []
  const formedById = new Map(formed.map((race) => [race.id, race]))
  const withForm = races.map((race) => cachedRaceById.get(race.id) ?? formedById.get(race.id) ?? race)

  const needsEntries = withForm.filter((race) => !precomputedByRaceId.has(race.id))
  const scoreMap =
    needsEntries.length > 0
      ? await withSpotlightTimeout(
          loadScoreEntriesForRaces(needsEntries).catch(() => new Map<string, RaceEntry[]>()),
          new Map<string, RaceEntry[]>()
        )
      : new Map<string, RaceEntry[]>()
  const entries = withForm.flatMap((race) => scoreMap.get(race.id) ?? [])
  const aiLoaded =
    aiByRaceId.size < withForm.length
      ? await withSpotlightTimeout(
          loadAiPredictionsForDate(date).catch(() => new Map<string, RaceAiPredictionBundle>()),
          readBundledAiPredictionsForDate(date)
        )
      : new Map<string, RaceAiPredictionBundle>()
  for (const [raceId, bundle] of aiLoaded) {
    if (!aiByRaceId.has(raceId)) aiByRaceId.set(raceId, bundle)
  }
  return topExpectancy(withForm, entries, aiByRaceId, precomputedByRaceId)
}

/**
 * 本日の高期待値・注目馬10選。
 * オッズ未発表時は重い計算をせず0頭で待機。発表後は完成10頭のみ保存・表示する。
 */
async function attachSpotlightConfirmedResults(
  date: string,
  picks: ExpectancyPick[]
): Promise<ExpectancyPick[]> {
  if (picks.length === 0) return picks
  const raceIds = [...new Set(picks.map((pick) => `${date}|${pick.venue}|${pick.raceNo}`))]
  const patches = await withSpotlightTimeout(
    loadLiveRacePatches(raceIds).catch(() => null),
    null,
    SPOTLIGHT_DB_TIMEOUT_MS
  )

  let nextPicks = picks
  let dbReached = false
  if (patches && patches.size > 0) {
    dbReached = true
    const racesOfDay = raceIds
      .map((raceId) => {
        const patch = patches.get(raceId)
        if (!patch) return null
        const parts = raceId.split("|")
        const venue = parts[1] ?? ""
        const raceNo = Number(parts[2] ?? 0)
        if (!venue || !Number.isFinite(raceNo) || raceNo <= 0) return null
        return {
          venue,
          raceNo,
          payouts: patch.hasPayouts ? patch.payouts : null,
          results: patch.hasPayouts ? patch.results : null,
          horses: patch.horses,
        }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
    if (racesOfDay.length > 0) {
      nextPicks = attachConfirmedToTop10Picks(date, nextPicks, racesOfDay)
    }
  }

  const needsEntrySupplement = nextPicks.some((pick) => !pick.finish && !pick.scratched)
  if (needsEntrySupplement) {
    const entryRows = await withSpotlightTimeout(
      (async () => {
        const supabase = createServerSupabase()
        const { data, error } = await supabase
          .from("race_entries")
          .select("venue,horse,finish,win_payout,place_payout")
          .eq("date", date)
          .limit(600)
        if (error || !Array.isArray(data)) return null
        return data as {
          venue?: string | null
          horse?: string | null
          finish?: number | null
          win_payout?: number | null
          place_payout?: number | null
        }[]
      })().catch(() => null),
      null,
      SPOTLIGHT_DB_TIMEOUT_MS
    )
    if (entryRows && entryRows.length > 0) {
      dbReached = true
      const byVenueHorse = new Map<string, { finish: number; winPayout: number; placePayout: number }>()
      for (const row of entryRows) {
        const venue = String(row.venue ?? "").trim()
        const horse = String(row.horse ?? "").replace(/[\s\u3000]+/g, "").trim()
        const finish = Number(row.finish ?? 0)
        if (!venue || !horse || !Number.isFinite(finish) || finish <= 0) continue
        const winPayout = Number(row.win_payout ?? 0)
        const placePayout = Number(row.place_payout ?? 0)
        byVenueHorse.set(`${venue}|${horse}`, {
          finish,
          winPayout: Number.isFinite(winPayout) && winPayout > 0 ? winPayout : 0,
          placePayout: Number.isFinite(placePayout) && placePayout > 0 ? placePayout : 0,
        })
      }
      if (byVenueHorse.size > 0) {
        nextPicks = nextPicks.map((pick) => {
          if (pick.finish || pick.scratched) return pick
          const key = `${pick.venue}|${String(pick.name ?? "").replace(/[\s\u3000]+/g, "").trim()}`
          const found = byVenueHorse.get(key)
          if (!found) return pick
          return {
            ...pick,
            finish: found.finish,
            winPayout: found.winPayout,
            placePayout: found.placePayout,
          }
        })
      }
    }
  }

  if (!dbReached) {
    const snapshotRaces = readFastRaceCardSnapshotsForDateFallback(date)
    if (snapshotRaces.length > 0) {
      nextPicks = attachConfirmedToTop10Picks(
        date,
        nextPicks,
        snapshotRaces.map((race) => ({
          venue: race.venue,
          raceNo: race.raceNo,
          payouts: race.payouts ?? null,
          results: race.results ?? null,
          horses: race.horses,
        }))
      )
    }
  }
  return nextPicks
}

export async function cachedSpotlight(): Promise<SpotlightBody> {
  const now = Date.now()
  if (spotlightCache && now - spotlightCache.at < spotlightCache.ttl) return spotlightCache.body
  if (spotlightPending) return spotlightPending

  const task = (async (): Promise<SpotlightBody> => {
    const today = todayInTokyo()
    const index = await loadBoardMeetingIndex()
    const groupedDays = meetingDays(index.summaries)
    const displayDates = groupedDays.map((day) => day.date).filter((date) => date >= SERVICE_START)
    const bundled = new Map<string, FrozenTop10Snapshot>()
    for (const date of displayDates) {
      const hit = readBundledFrozenTop10(date)
      if (hit) bundled.set(date, hit)
    }
    const datesNeedingDb = displayDates.filter((date) => !bundled.has(date))
    const oddsPublishedByDate = new Map<string, boolean>()
    for (const date of bundled.keys()) {
      oddsPublishedByDate.set(date, true)
    }
    await Promise.all(
      datesNeedingDb.map(async (date) => {
        oddsPublishedByDate.set(date, await meetingDayOddsPublished(date))
      })
    )
    let storedLoadFailed = false
    const stored =
      datesNeedingDb.length > 0
        ? await withSpotlightTimeout(
            loadFrozenTop10ForDates(datesNeedingDb).catch(() => {
              storedLoadFailed = true
              return new Map<string, FrozenTop10Snapshot>()
            }),
            (() => {
              return null as Map<string, FrozenTop10Snapshot> | null
            })()
          )
        : new Map<string, FrozenTop10Snapshot>()
    if (stored === null) storedLoadFailed = true
    const storedMap = stored ?? new Map<string, FrozenTop10Snapshot>()
    const days: SpotlightDayResult[] = []
    for (const day of groupedDays) {
      let picks: ExpectancyPick[] = []
      let oddsPending = false
      const snap = bundled.get(day.date) ?? storedMap.get(day.date)
      const daySummaries = index.summaries.filter((race) => race.meetingDate === day.date)
      const pastDayFirstRaceCutoff = daySummaries.some((race) => {
        const hasResult = Boolean((race.payouts && race.payouts.length > 0) || (race.results && race.results.length > 0))
        return isPastLockCutoff(race.meetingDate, race.postTime, now, hasResult)
      })
      const isClosedDay = day.date <= LOCKED_HISTORY_THROUGH || day.date < today || pastDayFirstRaceCutoff
      if (day.date >= SERVICE_START) {
        if (snap?.locked && snap.picks.length > 0) {
          picks = snap.picks
        } else {
          const oddsPublished = oddsPublishedByDate.get(day.date) === true
          if (!oddsPublished) {
            oddsPending = true
          } else {
            picks = picksFromSnapshot(snap)
            const cooldownAt = spotlightComputeCooldown.get(day.date) ?? 0
            const onCooldown = now - cooldownAt < SPOTLIGHT_COMPUTE_COOLDOWN_MS
            // ロック通過後・終了済み開催日・DB読込失敗時は仮の10頭を絶対に再計算しない
            if (picks.length === 0 && !snap?.locked && !isClosedDay && !storedLoadFailed && !onCooldown) {
              const refreshed = await recomputeTop10ForDate(day.date, index.summaries).catch(() => [])
              spotlightComputeCooldown.set(day.date, Date.now())
              if (isHybridTop10Complete(refreshed)) {
                picks = refreshed
                if (day.date >= ROI_STATS_START) {
                  void saveFrozenTop10ForDate(day.date, refreshed).catch(() => {})
                }
              }
            }
          }
        }
      }
      if (picks.length > 0) {
        picks = await attachSpotlightConfirmedResults(day.date, picks)
      }
      days.push({
        date: day.date,
        label: day.label,
        picks,
        locked: snap?.locked === true && picks.length > 0 ? true : undefined,
        oddsPending: oddsPending || undefined,
      })
    }
    const body: SpotlightBody = {
      source: index.source,
      days,
      oddsPending: days.some((day) => day.date >= SERVICE_START && day.oddsPending) || undefined,
    }
    const allLockedComplete =
      days.length > 0 &&
      days.every(
        (day) =>
          day.date < SERVICE_START ||
          (day.date < today && day.locked === true && day.picks.length > 0)
      )
    const allReady = days.every(
      (day) =>
        day.date < SERVICE_START ||
        day.oddsPending ||
        isHybridTop10Complete(day.picks) ||
        (day.picks.length > 0 && day.locked === true)
    )
    const hasUnconfirmedToday = days.some(
      (day) => day.date === today && day.picks.some((pick) => !pick.finish && !pick.scratched)
    )
    if (allLockedComplete || allReady) {
      spotlightCache = {
        at: Date.now(),
        ttl: allLockedComplete
          ? SPOTLIGHT_LOCKED_TTL_MS
          : hasUnconfirmedToday
            ? SPOTLIGHT_TTL_MS
            : allReady
              ? SPOTLIGHT_COMPLETE_TTL_MS
              : SPOTLIGHT_TTL_MS,
        body,
      }
    }
    return body
  })().finally(() => {
    spotlightPending = null
  })

  spotlightPending = task
  return task
}
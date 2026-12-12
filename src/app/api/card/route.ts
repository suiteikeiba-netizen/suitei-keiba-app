import { unstable_cache } from "next/cache"
import { connection } from "next/server"
import { loadAiPredictionsForDate, loadAiPredictionsForRace, type RaceAiPredictionBundle } from "@/lib/ai-predictions"
import { SERVICE_START } from "@/lib/expectancy-roi"
import { attachHorseForm } from "@/lib/horse-form-load"
import { cachedSpotlight } from "@/lib/meeting-data"
import { annotateJockeySamples, jockeySampleNames } from "@/lib/card"
import { computeRaceAnalysis, type ComputedRaceAnalysis } from "@/lib/race-analysis"
import { loadFrozenRaceSnapshot, loadFrozenRaceSnapshotsForDate } from "@/lib/race-lock-server"
import { loadJockeyRideSampleMap, loadRaceScoreEntries, loadScoreEntriesForRaces, warmCourseHistory } from "@/lib/race-entries"
import { loadRoiRecords } from "@/lib/roi-records"
import { isGradedRace } from "@/lib/stakes"
import {
  loadFeaturedUpcomingRaceId,
  loadUpcomingRaceRaw,
  loadUpcomingVenueRacesRaw,
  loadUpcomingWeekRaw,
} from "@/lib/upcoming-load"
import type { UpcomingRace } from "@/lib/upcoming"
import { todayInTokyo } from "@/lib/window"

// 【変更厳禁】当日の速報馬体重・最新オッズ・確定払い戻しのリアルタイム反映を維持するため、120秒を超えるキャッシュ延長は禁止。
const CARD_HTTP_MAX_AGE_SECONDS = 0
if (CARD_HTTP_MAX_AGE_SECONDS > 120) {
  throw new Error("出馬表APIのブラウザキャッシュは120秒を超えられません。当日の馬体重・オッズ・払い戻しが古いままになります。")
}
const CACHE_CONTROL = CARD_HTTP_MAX_AGE_SECONDS === 0 ? "private, no-store" : `private, max-age=${CARD_HTTP_MAX_AGE_SECONDS}`
const RESPONSE_CACHE_MS = 60 * 1000
/** 初期表示。オッズを含むため短めに再検証する。 */
const LIVE_REVALIDATE_SECONDS = 120
/**
 * 他開催場の出走表・全頭評価。過去成績集計と未閲覧レースの計算結果で、
 * 120秒で捨てると次の人が再び数秒待つ。オッズもこの計算スナップショットに含まれる。
 */
// 【変更厳禁】当日の速報馬体重・最新オッズ・確定払い戻しのリアルタイム反映を維持するため、120秒を超えるキャッシュ延長は禁止。
const CARD_REVALIDATE_SECONDS = 120
if (CARD_REVALIDATE_SECONDS > 120) {
  throw new Error("CARD_REVALIDATE_SECONDS は120秒を超えられません。当日の速報馬体重・最新オッズ・確定払い戻しが古いままになります。")
}
const RACE_ID = /^(\d{4}-\d{2}-\d{2})\|[^|]+\|\d{1,2}$/

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error ?? "")
}

function json(body: unknown) {
  return Response.json(body, { headers: { "Cache-Control": CACHE_CONTROL } })
}

export const maxDuration = 60

type RacePayload = {
  race: UpcomingRace
  analysis: ComputedRaceAnalysis
  aiPrediction: RaceAiPredictionBundle | null
}

const computedRaceCache = new Map<string, { at: number; data: RacePayload }>()
const computedMeetingCache = new Map<string, { at: number; items: RacePayload[] }>()

/**
 * 1レース分の過去走補完(attachHorseForm)・スコア用過去成績(loadRaceScoreEntries)・AI予測(loadAiPredictionsForRace)を
 * 3並列で実行し、計算済みの超軽量ペイロード（約25〜40KB）を生成する。
 */
async function buildSingleRacePayloadFromRaw(rawRace: UpcomingRace, asOf = todayInTokyo()): Promise<RacePayload> {
  const now = Date.now()
  const hit = computedRaceCache.get(rawRace.id)
  if (hit && now - hit.at < RESPONSE_CACHE_MS) return hit.data

  const [enrichedList, scoreEntries, aiPrediction, frozenSnapshot] = await Promise.all([
    attachHorseForm([rawRace]),
    loadRaceScoreEntries(rawRace).catch(() => []),
    loadAiPredictionsForRace(rawRace.id, { includeModels: false }).catch(() => null),
    loadFrozenRaceSnapshot(rawRace.id).catch(() => null),
  ])
  const enriched = enrichedList[0] ?? rawRace
  const samples = await loadJockeyRideSampleMap(enriched.meetingDate, jockeySampleNames([enriched])).catch(
    () => new Map()
  )
  const race = { ...annotateJockeySamples(enriched, samples), horseCount: enriched.horses.length }
  const analysis = computeRaceAnalysis(race, scoreEntries, asOf, aiPrediction, frozenSnapshot)
  const effectiveAiPrediction =
    analysis.lockStatus.locked && analysis.aiPrediction ? analysis.aiPrediction : aiPrediction
  const data: RacePayload = { race, analysis, aiPrediction: effectiveAiPrediction }
  computedRaceCache.set(race.id, { at: Date.now(), data })
  return data
}

function emptyBoard(source: "database" | "sample") {
  return {
    entries: [] as never[],
    scoreEntries: [] as never[],
    payouts: [] as never[],
    races: [] as UpcomingRace[],
    initialRace: null as UpcomingRace | null,
    initialAnalysis: null as ComputedRaceAnalysis | null,
    initialAiPrediction: null as RaceAiPredictionBundle | null,
    source,
    error: null as null,
  }
}

/** 開催週の全件を待たず、表示レースのスコア計算を先に始める。週一覧と id が一致したときだけ採用する。 */
async function loadEarlyRacePayload(target: string, asOf: string): Promise<RacePayload | null> {
  try {
    const preferred = RACE_ID.test(target) ? target : ""
    const raceId = preferred || (await loadFeaturedUpcomingRaceId())
    if (!raceId) return null
    const raw = await loadUpcomingRaceRaw(raceId)
    if (!raw) return null
    return await buildSingleRacePayloadFromRaw(raw, asOf)
  } catch {
    return null
  }
}

async function buildBoardPayload(target: string, asOf: string) {
  const [week, early] = await Promise.all([loadUpcomingWeekRaw(), loadEarlyRacePayload(target, asOf)])
  if (week.summaries.length === 0) return emptyBoard(week.source)

  let targetId = ""
  if (target && week.racesById.has(target)) {
    targetId = target
  } else {
    const graded = week.summaries.find((race) => isGradedRace(race.raceName))
    targetId = graded ? graded.id : (week.summaries[0]?.id ?? "")
  }
  let initial = early && early.race.id === targetId ? early : null
  if (!initial && targetId) {
    const raw = week.racesById.get(targetId) ?? null
    if (raw) initial = await buildSingleRacePayloadFromRaw(raw, asOf)
  }
  return {
    entries: [] as never[],
    scoreEntries: [] as never[],
    payouts: [] as never[],
    races: week.summaries,
    initialRace: initial?.race ?? null,
    initialAnalysis: initial?.analysis ?? null,
    initialAiPrediction: initial?.aiPrediction ?? null,
    source: week.source,
    error: null as null,
  }
}

async function buildMeetingItems(date: string, venue: string, asOf: string): Promise<RacePayload[]> {
  const rawRaces = await loadUpcomingVenueRacesRaw(date, venue)
  if (rawRaces.length === 0) return []

  const [enrichedRaces, scoreMap, aiByRaceId, frozenMap] = await Promise.all([
    attachHorseForm(rawRaces),
    loadScoreEntriesForRaces(rawRaces).catch(() => new Map()),
    loadAiPredictionsForDate(date).catch(() => new Map<string, RaceAiPredictionBundle>()),
    loadFrozenRaceSnapshotsForDate(date).catch(() => new Map()),
  ])

  const samples = await loadJockeyRideSampleMap(date, jockeySampleNames(enrichedRaces)).catch(() => new Map())
  const stamped = Date.now()
  return enrichedRaces
    .map((race) => ({ ...annotateJockeySamples(race, samples), horseCount: race.horses.length }))
    .sort((a, b) => a.raceNo - b.raceNo)
    .map((race) => {
      const scoreEntries = scoreMap.get(race.id) ?? []
      const aiPrediction = aiByRaceId.get(race.id) ?? null
      const frozenSnapshot = frozenMap.get(race.id) ?? null
      const analysis = computeRaceAnalysis(race, scoreEntries, asOf, aiPrediction, frozenSnapshot)
      const effectiveAiPrediction =
        analysis.lockStatus.locked && analysis.aiPrediction ? analysis.aiPrediction : aiPrediction
      const payload: RacePayload = { race, analysis, aiPrediction: effectiveAiPrediction }
      computedRaceCache.set(race.id, { at: stamped, data: payload })
      return payload
    })
}

const getCachedBoard = unstable_cache(
  async (target: string, asOf: string) => {
    const body = await buildBoardPayload(target, asOf)
    if (body.races.length === 0) throw new Error("EMPTY_BOARD")
    return body
  },
  ["card-board-v1"],
  { revalidate: LIVE_REVALIDATE_SECONDS }
)

const getCachedRace = unstable_cache(
  async (raceId: string, asOf: string) => {
    const raw = await loadUpcomingRaceRaw(raceId)
    if (!raw) throw new Error("EMPTY_RACE")
    return buildSingleRacePayloadFromRaw(raw, asOf)
  },
  // 【変更厳禁】当日の速報馬体重・最新オッズ・確定払い戻しのリアルタイム反映を維持するため、120秒を超えるキャッシュ延長は禁止。
  ["card-race-v2"],
  { revalidate: CARD_REVALIDATE_SECONDS }
)

const getCachedMeeting = unstable_cache(
  async (date: string, venue: string, asOf: string) => {
    const items = await buildMeetingItems(date, venue, asOf)
    if (items.length === 0) throw new Error("EMPTY_MEETING")
    return items
  },
  // 【変更厳禁】当日の速報馬体重・最新オッズ・確定払い戻しのリアルタイム反映を維持するため、120秒を超えるキャッシュ延長は禁止。
  ["card-meeting-v2"],
  { revalidate: CARD_REVALIDATE_SECONDS }
)

export async function GET(request: Request) {
  await connection()
  const url = new URL(request.url)
  const part = url.searchParams.get("part")

  if (part === "race") {
    const raceId = url.searchParams.get("race") ?? ""
    const cached = computedRaceCache.get(raceId)
    if (cached && Date.now() - cached.at < RESPONSE_CACHE_MS) {
      return json(cached.data)
    }
    const asOf = todayInTokyo()
    try {
      const rawRace = await loadUpcomingRaceRaw(raceId)
      if (rawRace) await warmCourseHistory([rawRace]).catch(() => {})
      const payload = await getCachedRace(raceId, asOf)
      computedRaceCache.set(raceId, { at: Date.now(), data: payload })
      return json(payload)
    } catch (error) {
      if (errorText(error).includes("EMPTY_RACE")) {
        return json({ race: null, analysis: null, aiPrediction: null })
      }
      const rawRace = await loadUpcomingRaceRaw(raceId)
      if (!rawRace) return json({ race: null, analysis: null, aiPrediction: null })
      return json(await buildSingleRacePayloadFromRaw(rawRace, asOf))
    }
  }

  if (part === "meeting") {
    const date = url.searchParams.get("date") ?? ""
    const venue = url.searchParams.get("venue") ?? ""
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !venue) {
      return json({ items: [] })
    }
    const cacheKey = `${date}|${venue}`
    const hit = computedMeetingCache.get(cacheKey)
    if (hit && Date.now() - hit.at < RESPONSE_CACHE_MS) {
      return json({ items: hit.items })
    }
    const asOf = todayInTokyo()
    try {
      const rawRaces = await loadUpcomingVenueRacesRaw(date, venue)
      if (rawRaces.length > 0) await warmCourseHistory(rawRaces).catch(() => {})
      const items = await getCachedMeeting(date, venue, asOf)
      computedMeetingCache.set(cacheKey, { at: Date.now(), items })
      return json({ items })
    } catch (error) {
      if (errorText(error).includes("EMPTY_MEETING")) return json({ items: [] })
      const items = await buildMeetingItems(date, venue, asOf)
      if (items.length > 0) computedMeetingCache.set(cacheKey, { at: Date.now(), items })
      return json({ items })
    }
  }

  if (part === "spotlight") {
    const body = await cachedSpotlight()
    return Response.json(body, { headers: { "Cache-Control": CACHE_CONTROL } })
  }

  if (part === "roi") {
    const body = await loadRoiRecords().catch(() => ({
      fromDate: SERVICE_START,
      top10Records: [],
      ticketRaces: [],
    }))
    return Response.json(body, { headers: { "Cache-Control": CACHE_CONTROL } })
  }

  const target = url.searchParams.get("target") ?? ""
  const asOf = todayInTokyo()
  try {
    return json(await getCachedBoard(target, asOf))
  } catch (error) {
    if (errorText(error).includes("EMPTY_BOARD")) return json(emptyBoard("database"))
    try {
      return json(await buildBoardPayload(target, asOf))
    } catch {
      return json(emptyBoard("database"))
    }
  }
}

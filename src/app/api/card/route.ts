import { connection } from "next/server"
import { loadAiPredictionsForDate, loadAiPredictionsForRace, type RaceAiPredictionBundle } from "@/lib/ai-predictions"
import { SERVICE_START } from "@/lib/expectancy-roi"
import { attachHorseForm } from "@/lib/horse-form-load"
import { cachedSpotlight } from "@/lib/meeting-data"
import { computeRaceAnalysis, type ComputedRaceAnalysis } from "@/lib/race-analysis"
import { loadFrozenRaceSnapshot, loadFrozenRaceSnapshotsForDate } from "@/lib/race-lock-server"
import { loadRaceScoreEntries, loadScoreEntriesForRaces } from "@/lib/race-entries"
import { loadRoiRecords } from "@/lib/roi-records"
import { isGradedRace } from "@/lib/stakes"
import {
  loadUpcomingRaceRaw,
  loadUpcomingVenueRacesRaw,
  loadUpcomingWeekRaw,
} from "@/lib/upcoming-load"
import type { UpcomingRace } from "@/lib/upcoming"
import { todayInTokyo } from "@/lib/window"

const CACHE_CONTROL = "public, max-age=60, s-maxage=60, stale-while-revalidate=120"
const RESPONSE_CACHE_MS = 60 * 1000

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
async function buildSingleRacePayloadFromRaw(rawRace: UpcomingRace): Promise<RacePayload> {
  const now = Date.now()
  const hit = computedRaceCache.get(rawRace.id)
  if (hit && now - hit.at < RESPONSE_CACHE_MS) return hit.data

  const [enrichedList, scoreEntries, aiPrediction, frozenSnapshot] = await Promise.all([
    attachHorseForm([rawRace]),
    loadRaceScoreEntries(rawRace).catch(() => []),
    loadAiPredictionsForRace(rawRace.id, { includeModels: false }).catch(() => null),
    loadFrozenRaceSnapshot(rawRace.id).catch(() => null),
  ])
  const race = enrichedList[0] ? { ...enrichedList[0], horseCount: enrichedList[0].horses.length } : rawRace
  const analysis = computeRaceAnalysis(race, scoreEntries, todayInTokyo(), aiPrediction, frozenSnapshot)
  const effectiveAiPrediction =
    analysis.lockStatus.locked && analysis.aiPrediction ? analysis.aiPrediction : aiPrediction
  const data: RacePayload = { race, analysis, aiPrediction: effectiveAiPrediction }
  computedRaceCache.set(race.id, { at: Date.now(), data })
  return data
}

export async function GET(request: Request) {
  await connection()
  const url = new URL(request.url)
  const part = url.searchParams.get("part")

  if (part === "race") {
    const raceId = url.searchParams.get("race") ?? ""
    const cached = computedRaceCache.get(raceId)
    if (cached && Date.now() - cached.at < RESPONSE_CACHE_MS) {
      return Response.json(cached.data, { headers: { "Cache-Control": CACHE_CONTROL } })
    }
    const rawRace = await loadUpcomingRaceRaw(raceId)
    if (!rawRace) {
      return Response.json(
        { race: null, analysis: null, aiPrediction: null },
        { headers: { "Cache-Control": CACHE_CONTROL } }
      )
    }
    const payload = await buildSingleRacePayloadFromRaw(rawRace)
    return Response.json(payload, { headers: { "Cache-Control": CACHE_CONTROL } })
  }

  if (part === "meeting") {
    const date = url.searchParams.get("date") ?? ""
    const venue = url.searchParams.get("venue") ?? ""
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !venue) {
      return Response.json({ items: [] }, { headers: { "Cache-Control": CACHE_CONTROL } })
    }
    const cacheKey = `${date}|${venue}`
    const hit = computedMeetingCache.get(cacheKey)
    if (hit && Date.now() - hit.at < RESPONSE_CACHE_MS) {
      return Response.json({ items: hit.items }, { headers: { "Cache-Control": CACHE_CONTROL } })
    }

    const rawRaces = await loadUpcomingVenueRacesRaw(date, venue)
    if (rawRaces.length === 0) {
      return Response.json({ items: [] }, { headers: { "Cache-Control": CACHE_CONTROL } })
    }

    // 過去走補完・過去成績スライス・AI予測日次一括・確定ロックログを並列で一気に取得
    const [enrichedRaces, scoreMap, aiByRaceId, frozenMap] = await Promise.all([
      attachHorseForm(rawRaces),
      loadScoreEntriesForRaces(rawRaces).catch(() => new Map()),
      loadAiPredictionsForDate(date).catch(() => new Map<string, RaceAiPredictionBundle>()),
      loadFrozenRaceSnapshotsForDate(date).catch(() => new Map()),
    ])

    const asOf = todayInTokyo()
    const stamped = Date.now()
    const items: RacePayload[] = enrichedRaces
      .map((r) => ({ ...r, horseCount: r.horses.length }))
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

    computedMeetingCache.set(cacheKey, { at: stamped, items })
    return Response.json({ items }, { headers: { "Cache-Control": CACHE_CONTROL } })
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

  const target = url.searchParams.get("target")
  const week = await loadUpcomingWeekRaw()
  if (week.summaries.length === 0) {
    return Response.json(
      {
        entries: [],
        scoreEntries: [],
        payouts: [],
        races: [],
        initialRace: null,
        initialAnalysis: null,
        initialAiPrediction: null,
        source: week.source,
        error: null,
      },
      { headers: { "Cache-Control": CACHE_CONTROL } }
    )
  }

  let targetId = ""
  if (target && week.racesById.has(target)) {
    targetId = target
  } else {
    const graded = week.summaries.find((r) => isGradedRace(r.raceName))
    targetId = graded ? graded.id : (week.summaries[0]?.id ?? "")
  }
  const initialRaw = targetId ? (week.racesById.get(targetId) ?? null) : null
  const initialPayload = initialRaw ? await buildSingleRacePayloadFromRaw(initialRaw) : null

  return Response.json(
    {
      entries: [],
      scoreEntries: [],
      payouts: [],
      races: week.summaries,
      initialRace: initialPayload?.race ?? null,
      initialAnalysis: initialPayload?.analysis ?? null,
      initialAiPrediction: initialPayload?.aiPrediction ?? null,
      source: week.source,
      error: null,
    },
    { headers: { "Cache-Control": CACHE_CONTROL } }
  )
}

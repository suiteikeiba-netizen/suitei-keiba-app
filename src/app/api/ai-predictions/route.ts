import { connection } from "next/server"
import {
  loadActiveAiModels,
  loadAiMeetingPredictions,
  loadAiPredictionsForRace,
} from "@/lib/ai-predictions"
import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { withSuiteiEdgeCache } from "@/lib/suitei-edge-cache"

const CACHE_CONTROL_OK = "public, max-age=20, s-maxage=20, stale-while-revalidate=40"
const CACHE_CONTROL_NO_STORE = "private, no-store"

function cacheControlForAi(source: string | undefined): string {
  if (source === "database" || source === "local-cache") return CACHE_CONTROL_OK
  return CACHE_CONTROL_NO_STORE
}

function cacheControlForBundle(bundle: RaceAiPredictionBundle): string {
  return cacheControlForAi(bundle.source)
}

function cacheControlForMeeting(body: { source?: string }): string {
  return cacheControlForAi(body.source)
}

export async function GET(request: Request) {
  return withSuiteiEdgeCache(request, () => handleAiPredictionsGet(request))
}

async function handleAiPredictionsGet(request: Request) {
  await connection()
  const url = new URL(request.url)
  const part = url.searchParams.get("part")

  if (part === "models") {
    const body = await loadActiveAiModels()
    return Response.json(body, { headers: { "Cache-Control": cacheControlForAi(body.source) } })
  }

  const raceId = url.searchParams.get("race")
  if (raceId) {
    const body = await loadAiPredictionsForRace(raceId)
    return Response.json(body, { headers: { "Cache-Control": cacheControlForBundle(body) } })
  }

  const date = url.searchParams.get("date") ?? undefined
  const body = await loadAiMeetingPredictions(date)
  return Response.json(body, { headers: { "Cache-Control": cacheControlForMeeting(body) } })
}
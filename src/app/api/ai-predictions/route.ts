import { connection } from "next/server"
import {
  loadActiveAiModels,
  loadAiMeetingPredictions,
  loadAiPredictionsForRace,
} from "@/lib/ai-predictions"

const CACHE_CONTROL = "public, max-age=60, s-maxage=60, stale-while-revalidate=120"

export async function GET(request: Request) {
  await connection()
  const url = new URL(request.url)
  const part = url.searchParams.get("part")

  if (part === "models") {
    const body = await loadActiveAiModels()
    return Response.json(body, { headers: { "Cache-Control": CACHE_CONTROL } })
  }

  const raceId = url.searchParams.get("race")
  if (raceId) {
    const body = await loadAiPredictionsForRace(raceId)
    return Response.json(body, { headers: { "Cache-Control": CACHE_CONTROL } })
  }

  const date = url.searchParams.get("date") ?? undefined
  const body = await loadAiMeetingPredictions(date)
  return Response.json(body, { headers: { "Cache-Control": CACHE_CONTROL } })
}

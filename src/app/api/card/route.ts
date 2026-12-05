import { connection } from "next/server"
import { cachedSpotlight } from "@/lib/meeting-data"
import { loadUpcomingInitialBundle, loadUpcomingRace } from "@/lib/upcoming-load"

const CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=120"

export async function GET(request: Request) {
  await connection()
  const url = new URL(request.url)
  const part = url.searchParams.get("part")

  if (part === "race") {
    const raceId = url.searchParams.get("race") ?? ""
    const race = await loadUpcomingRace(raceId)
    return Response.json({ race }, { headers: { "Cache-Control": CACHE_CONTROL } })
  }

  if (part === "spotlight") {
    const body = await cachedSpotlight()
    return Response.json(body, { headers: { "Cache-Control": CACHE_CONTROL } })
  }

  const target = url.searchParams.get("target")
  const bundle = await loadUpcomingInitialBundle(target)
  return Response.json(
    {
      entries: [],
      scoreEntries: [],
      payouts: [],
      races: bundle.races,
      initialRace: bundle.initialRace,
      source: bundle.source,
      error: bundle.error,
    },
    { headers: { "Cache-Control": CACHE_CONTROL } }
  )
}

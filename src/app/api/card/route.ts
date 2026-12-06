import { connection } from "next/server"
import { loadAiPredictionsForRace } from "@/lib/ai-predictions"
import { cachedSpotlight } from "@/lib/meeting-data"
import { loadRaceScoreEntries } from "@/lib/race-entries"
import { loadUpcomingInitialBundle, loadUpcomingRace } from "@/lib/upcoming-load"

const CACHE_CONTROL = "public, max-age=60, s-maxage=60, stale-while-revalidate=120"

export async function GET(request: Request) {
  await connection()
  const url = new URL(request.url)
  const part = url.searchParams.get("part")

  if (part === "race") {
    const raceId = url.searchParams.get("race") ?? ""
    const race = await loadUpcomingRace(raceId)
    const [scoreEntries, aiPrediction] = race
      ? await Promise.all([
          loadRaceScoreEntries(race).catch(() => []),
          loadAiPredictionsForRace(race.id).catch(() => null),
        ])
      : [[], null]
    return Response.json({ race, scoreEntries, aiPrediction }, { headers: { "Cache-Control": CACHE_CONTROL } })
  }

  if (part === "spotlight") {
    const body = await cachedSpotlight()
    return Response.json(body, { headers: { "Cache-Control": CACHE_CONTROL } })
  }

  const target = url.searchParams.get("target")
  const bundle = await loadUpcomingInitialBundle(target)
  const [scoreEntries, initialAiPrediction] = bundle.initialRace
    ? await Promise.all([
        loadRaceScoreEntries(bundle.initialRace).catch(() => []),
        loadAiPredictionsForRace(bundle.initialRace.id).catch(() => null),
      ])
    : [[], null]
  return Response.json(
    {
      entries: [],
      scoreEntries,
      payouts: [],
      races: bundle.races,
      initialRace: bundle.initialRace,
      initialAiPrediction,
      source: bundle.source,
      error: bundle.error,
    },
    { headers: { "Cache-Control": CACHE_CONTROL } }
  )
}

import { connection } from "next/server"
import { cachedCardBundle, cachedSpotlight } from "@/lib/meeting-data"
import { loadUpcomingRace } from "@/lib/upcoming-load"

const CACHE_CONTROL = "private, max-age=60, must-revalidate"

export async function GET(request: Request) {
  await connection()
  const url = new URL(request.url)
  const part = url.searchParams.get("part")
  if (part === "race") {
    const race = await loadUpcomingRace(url.searchParams.get("race") ?? "")
    return Response.json({ race }, { headers: { "Cache-Control": CACHE_CONTROL } })
  }
  const body = part === "spotlight" ? await cachedSpotlight() : await cachedCardBundle()
  return Response.json(body, { headers: { "Cache-Control": CACHE_CONTROL } })
}

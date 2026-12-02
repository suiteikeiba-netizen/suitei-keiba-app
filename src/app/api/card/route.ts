import { connection } from "next/server"
import { cachedCardBundle, cachedSpotlight } from "@/lib/meeting-data"

const CACHE_CONTROL = "private, max-age=120, stale-while-revalidate=600"

export async function GET(request: Request) {
  await connection()
  const part = new URL(request.url).searchParams.get("part")
  const body = part === "spotlight" ? await cachedSpotlight() : await cachedCardBundle()
  return Response.json(body, { headers: { "Cache-Control": CACHE_CONTROL } })
}

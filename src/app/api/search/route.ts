import { connection } from "next/server"
import { buildSearchResponse, parseRank } from "@/lib/search-response"

const CACHE_CONTROL = "private, max-age=60, stale-while-revalidate=300"

export async function GET(request: Request) {
  await connection()
  const url = new URL(request.url)
  const part = url.searchParams.get("part") ?? "summary"
  const rank = parseRank(url.searchParams.get("rank"))
  const result = await buildSearchResponse(url.search, part, rank)
  return Response.json(result.body, {
    status: result.status,
    headers: { "Cache-Control": CACHE_CONTROL },
  })
}

import { connection } from "next/server"
import { rankStakes } from "@/lib/name-rank"
import { buildSearchResponse, parseRank } from "@/lib/search-response"

const CACHE_CONTROL = "private, max-age=60, must-revalidate"

export async function GET(request: Request) {
  await connection()
  const url = new URL(request.url)
  const part = url.searchParams.get("part") ?? "summary"
  const rank = parseRank(url.searchParams.get("rank"))
  if (part === "names") {
    try {
      const result = await buildSearchResponse(url.search, part, rank)
      const body = result.body as { stakes?: unknown }
      if (result.status === 200 && Array.isArray(body.stakes) && body.stakes.length > 0) {
        return Response.json(result.body, { headers: { "Cache-Control": CACHE_CONTROL } })
      }
    } catch {
      // 成績の取得に失敗しても、下の固定名簿を返す。
    }
    return Response.json(
      { jockeys: [], sires: [], stakes: rankStakes([]) },
      { headers: { "Cache-Control": CACHE_CONTROL } }
    )
  }
  try {
    const result = await buildSearchResponse(url.search, part, rank)
    return Response.json(result.body, {
      status: result.status,
      headers: { "Cache-Control": CACHE_CONTROL },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "取得に失敗しました。"
    return Response.json({ error: message }, { status: 500, headers: { "Cache-Control": CACHE_CONTROL } })
  }
}

import { connection } from "next/server"
import { loadJockeyNameCatalog } from "@/lib/name-catalog"
import { rankStakes } from "@/lib/name-rank"
import { buildSearchResponse, parseRank } from "@/lib/search-response"
import { loadStakesProfile } from "@/lib/stakes-profile"
import { supabaseFailureDetail } from "@/lib/supabase"

const CACHE_CONTROL = "public, max-age=120, s-maxage=1800, stale-while-revalidate=3600"

export const maxDuration = 90

export async function GET(request: Request) {
  await connection()
  const url = new URL(request.url)
  const part = url.searchParams.get("part") ?? "summary"
  const rank = parseRank(url.searchParams.get("rank"))
  if (part === "stakes") {
    try {
      const profile = await loadStakesProfile(url.searchParams.get("name") ?? "")
      return Response.json({ profile }, { headers: { "Cache-Control": CACHE_CONTROL } })
    } catch (error) {
      return Response.json(
        { profile: null, error: supabaseFailureDetail(error) },
        { headers: { "Cache-Control": CACHE_CONTROL } }
      )
    }
  }
  if (part === "names") {
    const scope = url.searchParams.get("scope")
    if (scope === "jockeys") {
      try {
        const jockeys = await loadJockeyNameCatalog()
        return Response.json({ jockeys }, { headers: { "Cache-Control": CACHE_CONTROL } })
      } catch (error) {
        return Response.json(
          { jockeys: [], error: supabaseFailureDetail(error) },
          { headers: { "Cache-Control": CACHE_CONTROL } }
        )
      }
    }
    try {
      const result = await buildSearchResponse(url.search, part, rank)
      const body = result.body as { stakes?: unknown; error?: unknown }
      if (result.status === 200 && Array.isArray(body.stakes) && body.stakes.length > 0) {
        return Response.json(result.body, { headers: { "Cache-Control": CACHE_CONTROL } })
      }
      const failure = typeof body.error === "string" ? body.error : supabaseFailureDetail()
      return Response.json(
        { jockeys: [], sires: [], stakes: rankStakes([]), error: failure },
        { headers: { "Cache-Control": CACHE_CONTROL } }
      )
    } catch (error) {
      return Response.json(
        { jockeys: [], sires: [], stakes: rankStakes([]), error: supabaseFailureDetail(error) },
        { headers: { "Cache-Control": CACHE_CONTROL } }
      )
    }
  }
  try {
    const result = await buildSearchResponse(url.search, part, rank)
    return Response.json(result.body, {
      status: result.status,
      headers: { "Cache-Control": CACHE_CONTROL },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : "取得に失敗しました。"
    return Response.json(
      { error: `${message} / ${supabaseFailureDetail(error)}` },
      { status: 500, headers: { "Cache-Control": CACHE_CONTROL } }
    )
  }
}

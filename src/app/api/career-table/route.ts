import { connection } from "next/server"
import { formatCareerTableErrorMessage, loadCareerTableWithMeta } from "@/lib/career-table-load"
import { withSuiteiEdgeCache } from "@/lib/suitei-edge-cache"

export const maxDuration = 30

const CACHE_CONTROL = "public, s-maxage=3600, stale-while-revalidate=86400"
const CACHE_NO_STORE = "private, no-store"

function safeHorseName(value: string | null) {
  const name = (value ?? "").normalize("NFKC").trim()
  if (!name || name.length > 40) return ""
  if (/[\u0000-\u001f%]/.test(name)) return ""
  return name
}

function safeThrough(value: string | null) {
  const text = (value ?? "").trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : ""
}

async function handleCareerTableGet(request: Request) {
  await connection()
  const url = new URL(request.url)
  const name = safeHorseName(url.searchParams.get("name"))
  if (!name) {
    return Response.json({ error: "馬名を指定してください。" }, { status: 400, headers: { "Cache-Control": CACHE_NO_STORE } })
  }
  const through = safeThrough(url.searchParams.get("through"))
  try {
    const { starts, fromFallback } = await loadCareerTableWithMeta(name, through)
    const cacheControl = !fromFallback && starts.length > 0 ? CACHE_CONTROL : CACHE_NO_STORE
    const headers: Record<string, string> = { "Cache-Control": cacheControl }
    if (process.env.SUITEI_EDGE_HOST === "cloudflare") {
      headers["CDN-Cache-Control"] = cacheControl
    }
    return Response.json(
      { horse: name, count: starts.length, starts, ...(fromFallback ? { fallback: true } : {}) },
      { headers }
    )
  } catch (error) {
    const message = formatCareerTableErrorMessage(error)
    return Response.json({ error: message }, { status: 503, headers: { "Cache-Control": CACHE_NO_STORE } })
  }
}

export async function GET(request: Request) {
  try {
    return await withSuiteiEdgeCache(request, () => handleCareerTableGet(request))
  } catch (error) {
    const message = formatCareerTableErrorMessage(error)
    return Response.json({ error: message }, { status: 503, headers: { "Cache-Control": CACHE_NO_STORE } })
  }
}

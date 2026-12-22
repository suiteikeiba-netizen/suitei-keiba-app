import { unstable_cache } from "next/cache"
import { connection } from "next/server"
import { canonicalSurface, isKnownVenue } from "@/lib/courses"
import { loadCourseReport, loadJockeyReport } from "@/lib/profile-load"
import { withSuiteiEdgeCache } from "@/lib/suitei-edge-cache"
import { supabaseFailureDetail } from "@/lib/supabase"

const CACHE_CONTROL = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400"
const CACHE_NO_STORE = "private, no-store"

export const maxDuration = 60

const PROFILE_REVALIDATE_SECONDS = 6 * 60 * 60

const readSharedJockeyReport = unstable_cache(
  async (name: string) => loadJockeyReport(name),
  ["profile-jockey-v12"],
  { revalidate: PROFILE_REVALIDATE_SECONDS }
)

const readSharedCourseReport = unstable_cache(
  async (venue: string, surface: string, distance: number) => loadCourseReport(venue, surface, distance),
  ["profile-course-v12"],
  { revalidate: PROFILE_REVALIDATE_SECONDS }
)

function safeJockeyName(value: string | null) {
  const name = (value ?? "").trim()
  if (!name || name.length > 40) return ""
  if (/[\u0000-\u001f%]/.test(name)) return ""
  return name
}

function safeName(value: string | null) {
  const name = (value ?? "").normalize("NFKC").trim()
  if (!name || name.length > 40) return ""
  if (/[\u0000-\u001f%]/.test(name)) return ""
  return name
}

function profileJson(body: unknown, status = 200, cacheControl = CACHE_CONTROL) {
  const headers: Record<string, string> = { "Cache-Control": cacheControl }
  if (process.env.SUITEI_EDGE_HOST === "cloudflare") {
    headers["CDN-Cache-Control"] = cacheControl
  }
  return Response.json(body, { status, headers })
}

async function handleProfileGet(request: Request) {
  await connection()
  const url = new URL(request.url)
  const kind = url.searchParams.get("kind")
  try {
    if (kind === "jockey") {
      const name = safeJockeyName(url.searchParams.get("name"))
      if (!name) {
        return profileJson({ error: "騎手名を指定してください。" }, 400, CACHE_NO_STORE)
      }
      const report = await readSharedJockeyReport(name)
      return profileJson({ report }, 200, CACHE_CONTROL)
    }
    if (kind === "course") {
      const venue = safeName(url.searchParams.get("venue"))
      const surface = canonicalSurface(url.searchParams.get("surface") ?? "")
      const distance = Number(url.searchParams.get("distance"))
      if (!isKnownVenue(venue) || !surface || !Number.isInteger(distance) || distance < 800 || distance > 4500) {
        return profileJson({ error: "コースの指定を確認してください。" }, 400, CACHE_NO_STORE)
      }
      const report = await readSharedCourseReport(venue, surface, distance)
      return profileJson({ report }, 200, CACHE_CONTROL)
    }
    return profileJson({ error: "集計の種類を指定してください。" }, 400, CACHE_NO_STORE)
  } catch (error) {
    const message = error instanceof Error ? error.message : "取得に失敗しました。"
    return profileJson({ error: `${message} / ${supabaseFailureDetail(error)}` }, 500, CACHE_NO_STORE)
  }
}

export async function GET(request: Request) {
  try {
    return await withSuiteiEdgeCache(request, () => handleProfileGet(request))
  } catch (error) {
    const message = error instanceof Error ? error.message : "取得に失敗しました。"
    return profileJson({ error: `${message} / ${supabaseFailureDetail(error)}` }, 500, CACHE_NO_STORE)
  }
}

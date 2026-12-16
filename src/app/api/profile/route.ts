import { unstable_cache } from "next/cache"
import { connection } from "next/server"
import { canonicalSurface, isKnownVenue } from "@/lib/courses"
import { loadCourseReport, loadJockeyReport } from "@/lib/profile-load"
import { supabaseFailureDetail } from "@/lib/supabase"

const CACHE_CONTROL = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400"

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

export async function GET(request: Request) {
  await connection()
  const url = new URL(request.url)
  const kind = url.searchParams.get("kind")
  try {
    if (kind === "jockey") {
      const name = safeJockeyName(url.searchParams.get("name"))
      if (!name) {
        return Response.json({ error: "騎手名を指定してください。" }, { status: 400, headers: { "Cache-Control": CACHE_CONTROL } })
      }
      const report = await readSharedJockeyReport(name)
      return Response.json({ report }, { headers: { "Cache-Control": CACHE_CONTROL } })
    }
    if (kind === "course") {
      const venue = safeName(url.searchParams.get("venue"))
      const surface = canonicalSurface(url.searchParams.get("surface") ?? "")
      const distance = Number(url.searchParams.get("distance"))
      if (!isKnownVenue(venue) || !surface || !Number.isInteger(distance) || distance < 800 || distance > 4500) {
        return Response.json({ error: "コースの指定を確認してください。" }, { status: 400, headers: { "Cache-Control": CACHE_CONTROL } })
      }
      const report = await readSharedCourseReport(venue, surface, distance)
      return Response.json({ report }, { headers: { "Cache-Control": CACHE_CONTROL } })
    }
    return Response.json({ error: "集計の種類を指定してください。" }, { status: 400, headers: { "Cache-Control": CACHE_CONTROL } })
  } catch (error) {
    const message = error instanceof Error ? error.message : "取得に失敗しました。"
    return Response.json(
      { error: `${message} / ${supabaseFailureDetail(error)}` },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    )
  }
}

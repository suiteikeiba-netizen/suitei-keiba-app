import "server-only"
import { canonicalSurface } from "@/lib/courses"
import { jockeyCanonicalKey, jockeyCoreName, jockeyQueryVariants } from "@/lib/jockey-name"
import { buildCourseReport, buildJockeyReport, type CourseReport, type JockeyReport, type SlimStart } from "@/lib/profile-agg"
import { raceKeyFromId } from "@/lib/speed-rank"
import { createServerSupabase } from "@/lib/supabase-server"
import { todayInTokyo, yearsAgo, addIsoDays } from "@/lib/window"

const PAGE_SIZE = 1000
const TTL_MS = 10 * 60 * 1000
const COLUMNS = "id, date, horse, finish, win_odds, place_odds, gate, running_style, popularity, race_class, prev_finish, weight_diff, jockey, jockey_change, sire, broodmare_sire, venue, surface, prev_surface, distance, interval, distance_change, ride_streak"
const COLUMNS_FALLBACK = "id, date, horse, finish, win_odds, place_odds, gate, running_style, popularity, race_class, prev_finish, weight_diff, jockey, jockey_change, sire, broodmare_sire, venue, surface, distance, interval, distance_change, ride_streak"

function isMissingPrevSurfaceError(message: string) {
  return message.includes("prev_surface") || message.includes("42703")
}

type CacheEntry<T> = { at: number; body: T }

const jockeyCache = new Map<string, CacheEntry<JockeyReport>>()
const courseCache = new Map<string, CacheEntry<CourseReport>>()
const jockeyInflight = new Map<string, Promise<JockeyReport>>()
const courseInflight = new Map<string, Promise<CourseReport>>()

function finite(value: unknown) {
  const number = typeof value === "number" ? value : Number(value)
  return Number.isFinite(number) ? number : 0
}

function optionalFinite(value: unknown) {
  if (value === null || value === undefined || value === "") return null
  const number = typeof value === "number" ? value : Number(value)
  return Number.isFinite(number) ? number : null
}

function slim(row: Record<string, unknown>): SlimStart | null {
  const finish = finite(row.finish)
  if (finish <= 0) return null
  const id = String(row.id ?? "")
  return {
    id,
    date: String(row.date ?? "").slice(0, 10),
    horse: String(row.horse ?? "").trim(),
    raceKey: raceKeyFromId(id),
    speedRank: "",
    finish,
    winOdds: finite(row.win_odds),
    placeOdds: finite(row.place_odds),
    gate: finite(row.gate),
    runningStyle: String(row.running_style ?? ""),
    popularity: finite(row.popularity),
    raceClass: String(row.race_class ?? ""),
    prevFinish: optionalFinite(row.prev_finish),
    weightDiff: finite(row.weight_diff),
    jockey: String(row.jockey ?? ""),
    jockeyChange: String(row.jockey_change ?? "").trim(),
    sire: String(row.sire ?? ""),
    broodmareSire: String(row.broodmare_sire ?? ""),
    venue: String(row.venue ?? ""),
    surface: canonicalSurface(String(row.surface ?? "")) || String(row.surface ?? ""),
    prevSurface: canonicalSurface(String(row.prev_surface ?? "")) || String(row.prev_surface ?? "").trim(),
    distance: finite(row.distance),
    interval: String(row.interval ?? "").trim(),
    distanceChange: String(row.distance_change ?? "").trim(),
    rideStreak: String(row.ride_streak ?? "").trim(),
  }
}

function halfYearSpans(from: string, to: string) {
  const spans: { from: string; to: string }[] = []
  let year = Number(from.slice(0, 4))
  let half = Number(from.slice(5, 7)) <= 6 ? 0 : 1
  const end = to.slice(0, 10)
  while (true) {
    const spanStart = half === 0 ? `${year}-01-01` : `${year}-07-01`
    const spanEnd = half === 0 ? `${year}-06-30` : `${year}-12-31`
    if (spanStart > end) break
    const actualFrom = spanStart < from ? from : spanStart
    const actualTo = spanEnd > end ? end : spanEnd
    if (actualFrom <= actualTo) spans.push({ from: actualFrom, to: actualTo })
    if (half === 0) {
      half = 1
    } else {
      half = 0
      year += 1
    }
  }
  return spans
}

async function mapPool<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length)
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await task(items[index] as T)
    }
  }
  const workers = Math.min(limit, items.length)
  if (workers <= 0) return results
  await Promise.all(Array.from({ length: workers }, () => worker()))
  return results
}

async function readWindow(
  apply: (
    cols: string,
    fromDate: string,
    toDate: string,
    ordered: boolean,
    start: number,
    end: number
  ) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
  from: string,
  to: string
) {
  const spans = halfYearSpans(from, to)
  let truncated = false
  let activeCols = COLUMNS
  const parts = await mapPool(spans, 5, async (s) => {
    let first = await apply(activeCols, s.from, s.to, false, 0, PAGE_SIZE - 1)
    if (first.error && activeCols === COLUMNS && isMissingPrevSurfaceError(first.error.message)) {
      activeCols = COLUMNS_FALLBACK
      first = await apply(activeCols, s.from, s.to, false, 0, PAGE_SIZE - 1)
    }
    if (first.error) {
      await new Promise((resolve) => setTimeout(resolve, 200))
      first = await apply(activeCols, s.from, s.to, false, 0, PAGE_SIZE - 1)
    }
    if (first.error) throw new Error(first.error.message)
    const initialChunk = first.data ?? []
    if (initialChunk.length < PAGE_SIZE) {
      const out: SlimStart[] = []
      for (const row of initialChunk) {
        if (!row || typeof row !== "object") continue
        const parsed = slim(row as Record<string, unknown>)
        if (parsed) out.push(parsed)
      }
      return out
    }
    // 半年で1000件以上ある場合のみ id 順のページをまとめて取る
    const pages = await Promise.all(
      [0, 1, 2, 3].map(async (page) => {
        const start = page * PAGE_SIZE
        let res = await apply(activeCols, s.from, s.to, true, start, start + PAGE_SIZE - 1)
        if (res.error) {
          await new Promise((resolve) => setTimeout(resolve, 200))
          res = await apply(activeCols, s.from, s.to, true, start, start + PAGE_SIZE - 1)
        }
        if (res.error) throw new Error(res.error.message)
        return res.data ?? []
      })
    )
    const out: SlimStart[] = []
    for (let page = 0; page < pages.length; page += 1) {
      const chunk = pages[page] ?? []
      for (const row of chunk) {
        if (!row || typeof row !== "object") continue
        const parsed = slim(row as Record<string, unknown>)
        if (parsed) out.push(parsed)
      }
      if (chunk.length < PAGE_SIZE) break
      if (page === 3) truncated = true
    }
    return out
  })
  return { rows: parts.flat(), truncated }
}

function span() {
  const to = todayInTokyo()
  return { from: yearsAgo(to, 5), to }
}

export async function loadJockeyReport(name: string): Promise<JockeyReport> {
  const { from, to } = span()
  const canonical = jockeyCanonicalKey(name) || name
  const key = `${canonical}|${from}|v12`
  const cached = jockeyCache.get(key)
  if (cached && Date.now() - cached.at < TTL_MS) return { ...cached.body, name }
  const pending = jockeyInflight.get(key)
  if (pending) return pending

  const task = loadJockeyReportUncached(name, key, from, to).finally(() => {
    if (jockeyInflight.get(key) === task) jockeyInflight.delete(key)
  })
  jockeyInflight.set(key, task)
  return task
}

async function loadJockeyReportUncached(name: string, key: string, from: string, to: string) {
  const supabase = createServerSupabase()
  const variants = jockeyQueryVariants(name)
  let loaded =
    variants.length > 0
      ? await readWindow(
          (cols, fromDate, toDate, ordered, start, end) => {
            let query = supabase
              .from("race_entries")
              .select(cols)
              .in("jockey", variants)
              .gte("date", fromDate)
              .lte("date", toDate)
              .gt("finish", 0)
            if (ordered) query = query.order("id", { ascending: true })
            return query.range(start, end)
          },
          from,
          to
        )
      : { rows: [], truncated: false }

  const core = jockeyCoreName(name)
  if (loaded.rows.length === 0 && core.length >= 2) {
    // 1) 前方一致（B-tree 索引使用）で試す
    const prefixMatch = await readWindow(
      (cols, fromDate, toDate, ordered, start, end) => {
        let query = supabase
          .from("race_entries")
          .select(cols)
          .ilike("jockey", `${core}%`)
          .gte("date", fromDate)
          .lte("date", toDate)
          .gt("finish", 0)
        if (ordered) query = query.order("id", { ascending: true })
        return query.range(start, end)
      },
      from,
      to
    ).catch(() => ({ rows: [] as SlimStart[], truncated: false }))
    if (prefixMatch.rows.length > 0) {
      loaded = prefixMatch
    } else {
      // 2) 直近90日から部分一致で正確なDB表記を特定し、見つかった実名で5年分を引く（41万行の全表スキャン回避）
      const recentFrom = addIsoDays(to, -90)
      const probe = await supabase
        .from("race_entries")
        .select("jockey")
        .ilike("jockey", `%${core}%`)
        .gte("date", recentFrom)
        .lte("date", to)
        .limit(50)
      const matchedNames = [
        ...new Set(
          (probe.data ?? [])
            .map((r) => String((r as { jockey?: unknown }).jockey ?? "").trim())
            .filter(Boolean)
        ),
      ]
      if (matchedNames.length > 0) {
        loaded = await readWindow(
          (cols, fromDate, toDate, ordered, start, end) => {
            let query = supabase
              .from("race_entries")
              .select(cols)
              .in("jockey", matchedNames)
              .gte("date", fromDate)
              .lte("date", toDate)
              .gt("finish", 0)
            if (ordered) query = query.order("id", { ascending: true })
            return query.range(start, end)
          },
          from,
          to
        )
      }
    }
  }

  const body = buildJockeyReport(name, loaded.rows, from, to, loaded.truncated, false)
  jockeyCache.set(key, { at: Date.now(), body })
  return body
}

export async function loadCourseReport(venue: string, surface: string, distance: number): Promise<CourseReport> {
  const { from, to } = span()
  const key = `${venue}|${surface}|${distance}|${from}|v12`
  const cached = courseCache.get(key)
  if (cached && Date.now() - cached.at < TTL_MS) return cached.body
  const pending = courseInflight.get(key)
  if (pending) return pending
  const task = loadCourseReportUncached(venue, surface, distance, key, from, to).finally(() => {
    if (courseInflight.get(key) === task) courseInflight.delete(key)
  })
  courseInflight.set(key, task)
  return task
}

async function loadCourseReportUncached(
  venue: string,
  surface: string,
  distance: number,
  key: string,
  from: string,
  to: string
) {
  const supabase = createServerSupabase()
  const loaded = await readWindow(
    (cols, fromDate, toDate, ordered, start, end) => {
      let query = supabase
        .from("race_entries")
        .select(cols)
        .eq("venue", venue)
        .eq("surface", surface)
        .eq("distance", distance)
        .gte("date", fromDate)
        .lte("date", toDate)
        .gt("finish", 0)
      if (ordered) query = query.order("id", { ascending: true })
      return query.range(start, end)
    },
    from,
    to
  )
  const body = buildCourseReport(venue, surface, distance, loaded.rows, from, to, loaded.truncated, false)
  courseCache.set(key, { at: Date.now(), body })
  return body
}

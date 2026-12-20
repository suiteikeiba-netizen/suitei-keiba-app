import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..")

function readCardLiveCacheVersion(): string {
  const raw = readFileSync(resolve(root, "src/data/card-live-cache-version.json"), "utf8")
  const parsed = JSON.parse(raw) as { version?: string }
  const version = parsed.version?.trim() ?? ""
  if (!version) throw new Error("card-live-cache-version.json の version が空です")
  return version
}

const CARD_LIVE_CACHE_VERSION = readCardLiveCacheVersion()
const GET_CONCURRENCY = 12
const POST_VENUE_CONCURRENCY = 2

function readEnv(name: string): string {
  const envPath = resolve(root, ".env.local")
  if (existsSync(envPath)) {
    const line = readFileSync(envPath, "utf8")
      .split(/\r?\n/)
      .find((item) => item.startsWith(`${name}=`))
    if (line) {
      return line
        .slice(name.length + 1)
        .trim()
        .replace(/^["']|["']$/g, "")
    }
  }
  return process.env[name]?.trim() ?? ""
}

function siteUrl(): string {
  const explicit =
    process.env.WARMUP_SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    readEnv("WARMUP_SITE_URL") ||
    readEnv("NEXT_PUBLIC_SITE_URL")
  if (explicit) return explicit.replace(/\/$/, "")
  const vercel = readEnv("VERCEL_URL")
  if (vercel) return `https://${vercel.replace(/\/$/, "")}`
  return "https://suitei-keiba.jp"
}

function warmupKey(): string {
  return process.env.BLOG_ADMIN_PASSWORD?.trim() || readEnv("BLOG_ADMIN_PASSWORD")
}

type TimedJson = {
  status: number
  ms: number
  body: unknown
  edgeCache: string
  cfCache: string
}

async function timedFetch(url: string, init: RequestInit, timeoutMs: number): Promise<TimedJson> {
  const started = performance.now()
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
    const body = await response.json().catch(() => null)
    return {
      status: response.status,
      ms: Math.round(performance.now() - started),
      body,
      edgeCache: response.headers.get("x-suitei-edge-cache") ?? "-",
      cfCache: response.headers.get("cf-cache-status") ?? "-",
    }
  } catch {
    return { status: 0, ms: Math.round(performance.now() - started), body: null, edgeCache: "-", cfCache: "-" }
  }
}

function raceEdgeWarmUrls(site: string, raceId: string, lv: string): string[] {
  const encoded = encodeURIComponent(raceId)
  const lvQuery = `lv=${encodeURIComponent(lv)}`
  return [
    `${site}/api/card?part=race&race=${encoded}&fast=1&${lvQuery}`,
    `${site}/api/card?part=stat&race=${encoded}&${lvQuery}`,
  ]
}

async function warmSingleRaceEdge(
  site: string,
  raceId: string,
  lv: string,
  init: RequestInit,
  timeoutMs: number
) {
  const [fast, stat] = await Promise.all(
    raceEdgeWarmUrls(site, raceId, lv).map((url) => timedFetch(url, init, timeoutMs))
  )
  return { raceId, fast, stat }
}

function raceIdsFromBoard(body: unknown): string[] {
  if (!body || typeof body !== "object") return []
  const races = (body as { races?: { id?: string }[] }).races
  if (!Array.isArray(races)) return []
  const ids: string[] = []
  const seen = new Set<string>()
  for (const race of races) {
    const id = typeof race?.id === "string" ? race.id : ""
    if (!id || seen.has(id) || !id.includes("|")) continue
    seen.add(id)
    ids.push(id)
  }
  return ids
}

function payloadComplete(body: unknown): boolean {
  if (!body || typeof body !== "object") return false
  const row = body as {
    race?: unknown
    partial?: boolean
    statBoard?: { baseline?: { value?: number | null; source?: string } }
  }
  const baseline = row.statBoard?.baseline
  const statReady = baseline?.source === "skipped" || (baseline?.value !== null && baseline?.value !== undefined && Number.isFinite(baseline.value))
  return Boolean(row.race) && statReady && row.partial !== true
}

async function mapPool<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await task(items[index] as T)
    }
  }
  const workers = Math.min(Math.max(limit, 1), Math.max(items.length, 1))
  await Promise.all(Array.from({ length: workers }, () => worker()))
  return results
}

async function warmVenues(site: string, dates: string[], key: string) {
  const rev = new Date().toISOString().replace(/\D/g, "").slice(0, 14)
  const headers = {
    Accept: "application/json",
    "Content-Type": "application/json",
    "x-warmup-key": key,
    "User-Agent": "suitei-post-deploy-warmup/2.0",
  }
  const jobs: { date: string; venue: string; url: string }[] = []
  for (const date of dates) {
    const listed = await timedFetch(
      `${site}/api/card?part=warmup&phase=list&date=${encodeURIComponent(date)}`,
      { method: "POST", headers, body: "{}" },
      45_000
    )
    if (listed.status !== 200 || !listed.body || typeof listed.body !== "object") {
      console.log(`post-deploy-warmup: 開催場一覧 ${date} status=${listed.status} (${listed.ms}ms)`)
      continue
    }
    const venues = (listed.body as { venues?: unknown[] }).venues ?? []
    for (const venue of venues) {
      const name = String(venue ?? "")
      if (!name) continue
      jobs.push({
        date,
        venue: name,
        url: `${site}/api/card?part=warmup&phase=venue&date=${encodeURIComponent(date)}&venue=${encodeURIComponent(name)}&rev=${rev}`,
      })
    }
  }
  if (jobs.length === 0) return
  await mapPool(jobs, POST_VENUE_CONCURRENCY, async (job) => {
    const result = await timedFetch(job.url, { method: "POST", headers, body: "{}" }, 280_000)
    const body = result.body && typeof result.body === "object" ? (result.body as { races?: number }) : null
    console.log(
      `post-deploy-warmup: 開催場事前完成 ${job.date} ${job.venue} status=${result.status} (${result.ms}ms) レース=${body?.races ?? 0}`
    )
    return result
  })
  const spot = await timedFetch(
    `${site}/api/card?part=warmup&phase=spotlight&rev=${rev}`,
    { method: "POST", headers, body: "{}" },
    240_000
  )
  console.log(`post-deploy-warmup: 注目馬事前完成 status=${spot.status} (${spot.ms}ms)`)
}

async function main() {
  if (process.env.SKIP_POST_DEPLOY_WARMUP === "1") {
    console.log("post-deploy-warmup: スキップ指定のため省略")
    return
  }
  const site = siteUrl()
  if (!site) {
    console.log("post-deploy-warmup: サイトURL未設定のためスキップ")
    return
  }
  const lv = `lv=${CARD_LIVE_CACHE_VERSION}`
  const boardPath = `/api/card?part=board&${lv}`
  const board = await timedFetch(`${site}${boardPath}`, { headers: { Accept: "application/json", "User-Agent": "suitei-post-deploy-warmup/2.0" } }, 120_000)
  const raceIds = raceIdsFromBoard(board.body)
  const dates = [...new Set(raceIds.map((id) => id.slice(0, 10)).filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)))]
  console.log(`post-deploy-warmup: 一覧 status=${board.status} (${board.ms}ms) レース=${raceIds.length}`)

  const key = warmupKey()
  if (key && dates.length > 0) {
    await warmVenues(site, dates, key)
  }

  for (const [label, path] of [
    ["一覧", boardPath],
    ["成績", `/api/card?part=roi&${lv}`],
    ["注目馬", `/api/card?part=spotlight&${lv}`],
  ] as const) {
    const result = await timedFetch(`${site}${path}`, { headers: { Accept: "application/json", "User-Agent": "suitei-post-deploy-warmup/2.0" } }, 60_000)
    console.log(`post-deploy-warmup: ${label} status=${result.status} (${result.ms}ms)`)
  }

  const fetchInit: RequestInit = {
    headers: { Accept: "application/json", "User-Agent": "suitei-post-deploy-warmup/2.0" },
  }
  const firstPass = await mapPool(raceIds, GET_CONCURRENCY, async (raceId) =>
    warmSingleRaceEdge(site, raceId, CARD_LIVE_CACHE_VERSION, fetchInit, 60_000)
  )
  const complete = firstPass.filter((item) => item.fast.status === 200 && payloadComplete(item.fast.body)).length
  const avgFirst =
    firstPass.length > 0
      ? Math.round(firstPass.reduce((sum, item) => sum + item.fast.ms + item.stat.ms, 0) / (firstPass.length * 2))
      : 0
  console.log(
    `post-deploy-warmup: レース初回GET ${firstPass.length}R×2 (fast/stat) 全項目一発=${complete}/${firstPass.length} 平均${avgFirst}ms`
  )

  const secondPass = await mapPool(raceIds, GET_CONCURRENCY, async (raceId) =>
    warmSingleRaceEdge(site, raceId, CARD_LIVE_CACHE_VERSION, fetchInit, 45_000)
  )
  const avgWarm =
    secondPass.length > 0
      ? Math.round(secondPass.reduce((sum, item) => sum + item.fast.ms, 0) / secondPass.length)
      : 0
  const minWarm = secondPass.length > 0 ? Math.min(...secondPass.map((item) => item.fast.ms)) : 0
  const edgeHits = secondPass.filter((item) => item.fast.edgeCache === "HIT").length
  const statHits = secondPass.filter((item) => item.stat.edgeCache === "HIT").length
  console.log(
    `post-deploy-warmup: レース再GET fast平均${avgWarm}ms 最速${minWarm}ms ／ Suitei-Edge HIT fast=${edgeHits} stat=${statHits}/${secondPass.length}`
  )
}

main().catch((error) => {
  console.warn("post-deploy-warmup: 警告のみ（ビルドは継続）", error instanceof Error ? error.message : error)
})

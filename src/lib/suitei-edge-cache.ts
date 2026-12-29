import cardLiveCacheVersion from "@/data/card-live-cache-version.json"

const EDGE_CACHE_HEADER = "X-Suitei-Edge-Cache"
const ROI_BROWSER_NO_STORE = "no-store, no-cache, max-age=0, must-revalidate"
const CARD_LIVE_VERSION = String(cardLiveCacheVersion.version).trim()
const SUITEI_EDGE_CACHE_KEY = `v${CARD_LIVE_VERSION}`

function isRoiCardRequest(url: URL): boolean {
  return url.pathname === "/api/card" && url.searchParams.get("part") === "roi"
}

function applyRoiBrowserNoStoreHeader(url: URL, headers: Headers): void {
  if (!isRoiCardRequest(url)) return
  headers.set("Cache-Control", ROI_BROWSER_NO_STORE)
}

type WorkersCacheStorage = CacheStorage & { default: Cache }

function suiteiDefaultCache(): Cache | null {
  if (typeof caches === "undefined") return null
  const storage = caches as WorkersCacheStorage
  if (!storage.default) return null
  return storage.default
}

export function suiteiEdgeCacheEnabled(): boolean {
  return suiteiDefaultCache() !== null
}

export function suiteiEdgeCacheKey(request: Request): Request {
  const url = new URL(request.url)
  url.searchParams.set("suitei_edge_key", SUITEI_EDGE_CACHE_KEY)
  return new Request(url.toString(), { method: "GET" })
}

export function suiteiEdgeCacheKeyVersion(): string {
  return SUITEI_EDGE_CACHE_KEY
}

function suiteiPublicOrigin(): string {
  const fromEnv = (process.env.NEXT_PUBLIC_SITE_URL ?? "").trim().replace(/\/$/, "")
  return fromEnv || "https://suitei-keiba.jp"
}

export function suiteiEdgeCacheUrlsForRace(origin: string, raceId: string): string[] {
  const base = origin.replace(/\/$/, "")
  const enc = encodeURIComponent(raceId)
  const lv = encodeURIComponent(CARD_LIVE_VERSION)
  return [
    `${base}/api/card?part=race&race=${enc}`,
    `${base}/api/card?part=race&race=${enc}&lv=${lv}`,
    `${base}/api/card?part=race&fast=1&race=${enc}`,
    `${base}/api/card?part=race&race=${enc}&fast=1`,
    `${base}/api/card?part=race&race=${enc}&fast=1&lv=${lv}`,
    `${base}/api/card?part=race&fast=1&race=${enc}&lv=${lv}`,
    `${base}/api/card?part=stat&race=${enc}`,
    `${base}/api/card?part=stat&race=${enc}&lv=${lv}`,
    `${base}/api/card?part=live&race=${enc}`,
    `${base}/api/card?part=live&race=${enc}&lv=${lv}`,
    `${base}/api/ai-predictions?race=${enc}`,
  ]
}

export function suiteiEdgeCacheUrlsForMeeting(origin: string, date: string, venue: string): string[] {
  const base = origin.replace(/\/$/, "")
  const dateEnc = encodeURIComponent(date)
  const venueEnc = encodeURIComponent(venue)
  const lv = encodeURIComponent(CARD_LIVE_VERSION)
  return [
    `${base}/api/card?part=meeting&date=${dateEnc}&venue=${venueEnc}`,
    `${base}/api/card?part=meeting&date=${dateEnc}&venue=${venueEnc}&lv=${lv}`,
  ]
}

export function suiteiEdgeCacheSpotlightUrl(origin?: string): string {
  const base = (origin ?? suiteiPublicOrigin()).replace(/\/$/, "")
  return `${base}/api/card?part=spotlight`
}

export function suiteiEdgeCacheUrlsForSpotlight(origin?: string): string[] {
  const base = (origin ?? suiteiPublicOrigin()).replace(/\/$/, "")
  const lv = encodeURIComponent(CARD_LIVE_VERSION)
  return [`${base}/api/card?part=spotlight`, `${base}/api/card?part=spotlight&lv=${lv}`]
}

export function suiteiEdgeCacheUrlsForRoi(origin?: string): string[] {
  const base = (origin ?? suiteiPublicOrigin()).replace(/\/$/, "")
  const lv = encodeURIComponent(CARD_LIVE_VERSION)
  return [`${base}/api/card?part=roi`, `${base}/api/card?part=roi&lv=${lv}`]
}

export async function purgeSuiteiEdgeCacheUrls(urls: string[]): Promise<void> {
  const cache = suiteiDefaultCache()
  if (!cache || urls.length === 0) return
  await Promise.all(
    urls.map((url) => cache.delete(suiteiEdgeCacheKey(new Request(url, { method: "GET" }))).catch(() => false))
  )
}

export async function purgeSuiteiEdgeCacheForRace(raceId: string, origin?: string): Promise<void> {
  const base = origin ?? suiteiPublicOrigin()
  await purgeSuiteiEdgeCacheUrls(suiteiEdgeCacheUrlsForRace(base, raceId))
}

function cacheControlNoStore(cacheControl: string): boolean {
  const lower = cacheControl.toLowerCase()
  return lower.includes("no-store") || lower.includes("private")
}

function isSuiteiEdgeCachePath(pathname: string): boolean {
  return (
    pathname === "/api/card" ||
    pathname === "/api/ai-predictions" ||
    pathname === "/api/career-table" ||
    pathname === "/api/profile"
  )
}

function hasRealStatBoardBaseline(board: unknown): boolean {
  if (!board || typeof board !== "object" || Array.isArray(board)) return false
  const baseline = (board as { baseline?: { source?: unknown; value?: unknown; races?: unknown } }).baseline
  if (!baseline || typeof baseline !== "object") return false
  if (baseline.source === "skipped") return true
  if (typeof baseline.value !== "number" || !Number.isFinite(baseline.value)) return false
  return typeof baseline.races === "number" && Number.isFinite(baseline.races) && baseline.races > 0
}

function isUnlockedWithoutScoreHistory(analysis: unknown): boolean {
  if (!analysis || typeof analysis !== "object" || Array.isArray(analysis)) return false
  const rec = analysis as { referenceCount?: unknown; lockStatus?: { locked?: unknown } }
  if (rec.lockStatus?.locked === true) return false
  return typeof rec.referenceCount === "number" && rec.referenceCount <= 0
}

function suiteiEdgeAbnormalEmpty(url: URL, body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false
  const record = body as Record<string, unknown>
  if ("error" in record && record.error != null && record.error !== "") return true
  if (url.pathname === "/api/career-table") {
    if (record.fallback === true) return true
    return !Array.isArray(record.starts) || record.starts.length === 0
  }
  if (url.pathname === "/api/profile") {
    return !record.report || typeof record.report !== "object"
  }
  const part = url.searchParams.get("part")
  if (part === "race") {
    if (!record.race) return true
    if (record.partial === true) return true
    if (isUnlockedWithoutScoreHistory(record.analysis)) return true
    if (record.statBoard != null && !hasRealStatBoardBaseline(record.statBoard)) return true
  }
  if (part === "stat") {
    if (!hasRealStatBoardBaseline(record.statBoard)) return true
    if (isUnlockedWithoutScoreHistory(record.analysis)) return true
  }
  if (part === "spotlight") {
    if (record.oddsPending === true) return true
    const days = Array.isArray(record.days)
      ? (record.days as { picks?: { venue?: string; raceNo?: number }[]; oddsPending?: boolean }[])
      : []
    if (
      !days.some((day) => {
        if (day.oddsPending || !Array.isArray(day.picks) || day.picks.length === 0 || day.picks.length > 10) return false
        const uniq = new Set(day.picks.map((p) => `${p.venue ?? ""}|${p.raceNo ?? ""}`))
        return uniq.size === day.picks.length
      })
    ) {
      return true
    }
  }
  if (part === "roi") {
    const top10 = Array.isArray(record.top10Records) ? record.top10Records : []
    const plans = Array.isArray(record.planRaces) ? record.planRaces : []
    if (top10.length === 0 || plans.length === 0) return true
  }
  if (part === "meeting" && Array.isArray(record.items) && record.items.length === 0) return true
  if (!part && Array.isArray(record.races) && record.races.length === 0) return true
  return false
}

export function suiteiEdgeResponseStorable(url: URL, status: number, cacheControl: string, body: unknown): boolean {
  if (status < 200 || status >= 400) return false
  if (!cacheControl || cacheControlNoStore(cacheControl)) return false
  if (suiteiEdgeAbnormalEmpty(url, body)) return false
  return true
}

export function isEdgeCachedLockExpired(url: URL, body: unknown, nowMs = Date.now()): boolean {
  if (url.pathname !== "/api/card") return false
  const part = url.searchParams.get("part")
  if (part !== "race" && part !== "stat") return false
  if (!body || typeof body !== "object" || Array.isArray(body)) return false
  const analysis = (body as { analysis?: { lockStatus?: { locked?: unknown; lockCutoffAt?: unknown } } }).analysis
  const lockStatus = analysis?.lockStatus
  if (!lockStatus || lockStatus.locked !== false || typeof lockStatus.lockCutoffAt !== "string") return false
  const cutoffMs = Date.parse(lockStatus.lockCutoffAt)
  return Number.isFinite(cutoffMs) && nowMs >= cutoffMs
}

export async function trySuiteiEdgeCacheHit(request: Request): Promise<Response | null> {
  const cache = suiteiDefaultCache()
  if (!cache || request.method !== "GET") return null
  const url = new URL(request.url)
  if (!isSuiteiEdgeCachePath(url.pathname)) return null
  try {
    const cacheKey = suiteiEdgeCacheKey(request)
    const cached = await cache.match(cacheKey)
    if (!cached) return null
    const part = url.searchParams.get("part")
    if (url.pathname === "/api/card" && (part === "race" || part === "stat")) {
      const rawText = await cached.text()
      let body: unknown = null
      try {
        body = JSON.parse(rawText)
      } catch {
        body = null
      }
      if (isEdgeCachedLockExpired(url, body)) {
        await cache.delete(cacheKey).catch(() => false)
        return null
      }
      const headers = new Headers(cached.headers)
      headers.set(EDGE_CACHE_HEADER, "HIT")
      return new Response(rawText, { status: cached.status, statusText: cached.statusText, headers })
    }
    const headers = new Headers(cached.headers)
    headers.set(EDGE_CACHE_HEADER, "HIT")
    applyRoiBrowserNoStoreHeader(url, headers)
    return new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers })
  } catch {
    return null
  }
}

export async function storeSuiteiEdgeCache(request: Request, response: Response): Promise<Response> {
  const cache = suiteiDefaultCache()
  const url = new URL(request.url)
  const headers = new Headers(response.headers)
  headers.set(EDGE_CACHE_HEADER, "MISS")

  if (!cache || request.method !== "GET") {
    applyRoiBrowserNoStoreHeader(url, headers)
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  }
  if (!isSuiteiEdgeCachePath(url.pathname)) {
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  }

  const cacheControl = headers.get("Cache-Control") ?? ""
  if (response.status < 200 || response.status >= 400 || !cacheControl || cacheControlNoStore(cacheControl)) {
    applyRoiBrowserNoStoreHeader(url, headers)
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
  }

  let rawText: string
  try {
    rawText = await response.text()
  } catch {
    return new Response(null, { status: response.status, statusText: response.statusText, headers })
  }

  let body: unknown = null
  try {
    body = JSON.parse(rawText)
  } catch {
    body = null
  }
  if (!suiteiEdgeResponseStorable(url, response.status, cacheControl, body)) {
    applyRoiBrowserNoStoreHeader(url, headers)
    return new Response(rawText, { status: response.status, statusText: response.statusText, headers })
  }

  try {
    await cache.put(
      suiteiEdgeCacheKey(request),
      new Response(rawText, {
        status: response.status,
        statusText: response.statusText,
        headers: new Headers(headers),
      })
    )
  } catch {
    // ignore cache write errors
  }
  applyRoiBrowserNoStoreHeader(url, headers)
  return new Response(rawText, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export async function withSuiteiEdgeCache(request: Request, handler: () => Promise<Response>): Promise<Response> {
  const hit = await trySuiteiEdgeCacheHit(request)
  if (hit) return hit
  const response = await handler()
  return storeSuiteiEdgeCache(request, response)
}
import { pickRaceAiBundle, raceAiBundleHasUsableProbs } from "@/lib/ai-bundle"
import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { isHybridTop10Complete, type ExpectancyPick } from "@/lib/expectancy"
import { isOpenMeetingCalendarDate } from "@/lib/locked-history-through"
import type { ComputedRaceAnalysis } from "@/lib/race-analysis"
import { isPreDrawRace, type UpcomingRace } from "@/lib/upcoming"
import cardLiveCacheVersion from "@/data/card-live-cache-version.json"
import { todayInTokyo } from "@/lib/window"

type CacheEntry = { at: number; data: unknown }

const memory = new Map<string, CacheEntry>()
const inflight = new Map<string, Promise<unknown>>()

// 未ロック（発走10分前まで）の出走表・AI評価は10分間メモリに保持し、再訪問時のDB往復を減らす。ロック済み確定データは別経路で即反映。
const LIVE_TTL_MS = 600 * 1000
if (LIVE_TTL_MS > 600 * 1000) {
  throw new Error("出走表の画面側キャッシュは600秒を超えられません。")
}
const CARD_LIVE_CACHE_VERSION = cardLiveCacheVersion.version
const STATIC_TTL_MS = 15 * 60 * 1000
/** 未確定のライブ差分・当日注目馬・回収率応答は長期固定せず短TTLにする。 */
const UNCONFIRMED_LIVE_TTL_MS = 15 * 1000
/** fast=1 で AI・評価未同梱の出走馬のみ応答を短期保持（再読み込みは dropCachedJson で破棄）。 */
const FAST_PARTIAL_RACE_TTL_MS = 25_000
export const RACE_FAST_FETCH_TIMEOUT_MS = 15_000
export const STAT_BOARD_FETCH_TIMEOUT_MS = 30_000
const FAST_FETCH_TIMEOUT_MS = 25_000
const DEFAULT_FETCH_TIMEOUT_MS = 25_000
const FAST_FETCH_MAX_ATTEMPTS = 2
const DEFAULT_FETCH_MAX_ATTEMPTS = 1
const SESSION_CACHE_PREFIX = "suitei_cc_v1:"
const SESSION_FALLBACK_MAX_AGE_MS = 30 * 60 * 1000
const SESSION_CACHE_MAX_CHARS = 350_000
const FINISHED_TTL_MS = 7 * 24 * 60 * 60 * 1000
const FINISHED_PREFIX = "suitei_cc_done_v1:"
const FINISHED_MAX_CHARS = 1_500_000

function raceDateFromUrl(url: string): string {
  const match = /[?&]race=([^&]+)/.exec(url)
  if (!match) return ""
  try {
    return /^(\d{4}-\d{2}-\d{2})\|/.exec(decodeURIComponent(match[1]))?.[1] ?? ""
  } catch {
    return ""
  }
}

function isPastMeetingDate(date: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date < todayInTokyo()
}

function payloadIsFinished(data: unknown): boolean {
  if (!data || typeof data !== "object") return false
  const races = (data as { races?: { meetingDate?: string }[] }).races
  if (!Array.isArray(races) || races.length === 0) return false
  return races.every((race) => isPastMeetingDate(race.meetingDate ?? ""))
}

function isFinishedCache(url: string, data?: unknown): boolean {
  if (url.includes("part=live")) return false
  // 開催一覧は次の出馬表公開で差し替わる。過去日だけの暫定表示を確定キャッシュにすると、登録後も前週のままになる。
  if (url.includes("part=board") || url.includes("part=spotlight") || url.includes("part=roi")) return false
  if (isPastMeetingDate(raceDateFromUrl(url))) return true
  return data !== undefined && payloadIsFinished(data)
}

function readFinishedCache(requestUrl: string): CacheEntry | undefined {
  if (typeof window === "undefined") return undefined
  try {
    const raw = window.localStorage.getItem(`${FINISHED_PREFIX}${requestUrl}`)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<CacheEntry>
    if (typeof parsed.at !== "number" || parsed.data === undefined) return undefined
    if (Date.now() - parsed.at > FINISHED_TTL_MS) return undefined
    if (!isFinishedCache(requestUrl, parsed.data)) return undefined
    if (!shouldRetainCardJsonInMemory(requestUrl, parsed.data)) {
      window.localStorage.removeItem(`${FINISHED_PREFIX}${requestUrl}`)
      return undefined
    }
    return { at: parsed.at, data: parsed.data }
  } catch {
    return undefined
  }
}

function writeFinishedCache(requestUrl: string, entry: CacheEntry): void {
  if (typeof window === "undefined" || !isFinishedCache(requestUrl, entry.data)) return
  if (!shouldRetainCardJsonInMemory(requestUrl, entry.data)) return
  try {
    const serialized = JSON.stringify(entry)
    if (serialized.length > FINISHED_MAX_CHARS) return
    window.localStorage.setItem(`${FINISHED_PREFIX}${requestUrl}`, serialized)
  } catch {
    // 容量超過時はメモリ上の結果だけ使う
  }
}

function isSessionPersistable(url: string): boolean {
  return (
    url.startsWith("/api/card?part=board") ||
    url.startsWith("/api/card?part=spotlight") ||
    url.startsWith("/api/card?part=roi")
  )
}

let staleSessionPurged = false

function purgeStaleVersionSessionCache(): void {
  if (typeof window === "undefined" || staleSessionPurged) return
  staleSessionPurged = true
  try {
    const expectedToken = `lv=${CARD_LIVE_CACHE_VERSION}`
    const keysToRemove: string[] = []
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i)
      if (!key || !key.startsWith(SESSION_CACHE_PREFIX)) continue
      if (key.includes("/api/card") && !key.includes(expectedToken)) {
        keysToRemove.push(key)
      }
    }
    for (const key of keysToRemove) {
      window.sessionStorage.removeItem(key)
    }
  } catch {
    // ストレージアクセス不可時は無視
  }
}

function readSessionCache(requestUrl: string): CacheEntry | undefined {
  if (typeof window === "undefined" || !isSessionPersistable(requestUrl)) return undefined
  purgeStaleVersionSessionCache()
  if (requestUrl.includes("/api/card")) {
    const match = /[?&]lv=([^&]+)/.exec(requestUrl)
    if (!match || match[1] !== CARD_LIVE_CACHE_VERSION) return undefined
  }
  try {
    const storageKey = `${SESSION_CACHE_PREFIX}${requestUrl}`
    const raw = window.sessionStorage.getItem(storageKey)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<CacheEntry>
    if (typeof parsed.at !== "number" || parsed.data === undefined) return undefined
    if (Date.now() - parsed.at > SESSION_FALLBACK_MAX_AGE_MS) {
      window.sessionStorage.removeItem(storageKey)
      return undefined
    }
    if (isUnconfirmedLivePayload(requestUrl, parsed.data)) {
      window.sessionStorage.removeItem(storageKey)
      return undefined
    }
    return { at: parsed.at, data: parsed.data }
  } catch {
    return undefined
  }
}

function writeSessionCache(requestUrl: string, entry: CacheEntry): void {
  if (typeof window === "undefined" || !isSessionPersistable(requestUrl)) return
  if (isUnconfirmedLivePayload(requestUrl, entry.data)) return
  try {
    const serialized = JSON.stringify(entry)
    if (serialized.length > SESSION_CACHE_MAX_CHARS) return
    window.sessionStorage.setItem(`${SESSION_CACHE_PREFIX}${requestUrl}`, serialized)
  } catch {
    // ストレージ上限やプライベートブラウズ時は無視
  }
}

function defaultTtlFor(url: string): number {
  if (url.startsWith("/api/card") || url.startsWith("/api/ai-predictions")) {
    return LIVE_TTL_MS
  }
  return STATIC_TTL_MS
}

type CardRaceJson = {
  race?: (Pick<UpcomingRace, "id" | "meetingDate" | "horses" | "preDraw"> & { horses?: { name?: string }[] }) | null
  analysis?: ComputedRaceAnalysis | null
  aiPrediction?: RaceAiPredictionBundle | null
  statBoard?: { baseline?: { source?: string; value?: number | null; races?: number } | null } | null
  source?: string
}

function hasRealBaseline(board: CardRaceJson["statBoard"]): boolean {
  const baseline = board?.baseline
  if (!baseline) return false
  if (baseline.source === "skipped") return true
  return (
    typeof baseline.value === "number" &&
    Number.isFinite(baseline.value) &&
    typeof baseline.races === "number" &&
    Number.isFinite(baseline.races) &&
    baseline.races > 0
  )
}

function isUnlockedWithoutHistory(analysis: ComputedRaceAnalysis | null | undefined): boolean {
  if (!analysis) return false
  if (analysis.lockStatus?.locked === true) return false
  return typeof analysis.referenceCount === "number" && analysis.referenceCount <= 0
}

function openMeetingPreDrawPayload(data: unknown): boolean {
  if (!data || typeof data !== "object") return false
  const race = (data as CardRaceJson).race
  if (!race?.meetingDate || !race.horses?.length) return false
  return isOpenMeetingCalendarDate(race.meetingDate) && isPreDrawRace(race as UpcomingRace)
}

function fastPartialRacePayload(url: string, data: unknown): boolean {
  if (!url.includes("fast=1") || !data || typeof data !== "object") return false
  const payload = data as CardRaceJson
  if (!payload.race?.horses?.some((horse) => String(horse.name ?? "").trim() !== "")) return false
  const ai = pickRaceAiBundle(payload.aiPrediction, payload.analysis?.aiPrediction)
  if (raceAiBundleHasUsableProbs(ai)) return false
  const evaluated = payload.analysis?.evaluated
  if (Array.isArray(evaluated) && evaluated.length > 0) return false
  return true
}

function hasConfirmedLivePatch(data: unknown): boolean {
  if (!data || typeof data !== "object") return false
  const patch = (data as { patch?: { hasPayouts?: unknown; payouts?: unknown; results?: unknown } | null }).patch
  if (!patch || typeof patch !== "object") return false
  if (patch.hasPayouts !== true) return false
  const hasPayouts = Array.isArray(patch.payouts) && patch.payouts.length > 0
  const hasResults = Array.isArray(patch.results) && patch.results.length > 0
  return hasPayouts || hasResults
}

function isUnconfirmedLivePayload(url: string, data: unknown): boolean {
  if (!url.includes("/api/card") || !data || typeof data !== "object") return false
  if (url.includes("part=live")) {
    return !hasConfirmedLivePatch(data)
  }
  if (url.includes("part=spotlight")) {
    const today = todayInTokyo()
    const days = (data as { days?: { date?: string; picks?: { finish?: number; scratched?: boolean }[] }[] }).days
    if (!Array.isArray(days)) return true
    return days.some(
      (day) =>
        day.date === today &&
        Array.isArray(day.picks) &&
        day.picks.some((pick) => !pick.finish && !pick.scratched)
    )
  }
  if (url.includes("part=roi")) {
    return true
  }
  return false
}

function unlockedCutoffRemainingMs(data: unknown, nowMs = Date.now()): number | null {
  if (!data || typeof data !== "object") return null
  const lockStatus = (data as CardRaceJson).analysis?.lockStatus
  if (!lockStatus || lockStatus.locked === true || typeof lockStatus.lockCutoffAt !== "string") return null
  const cutoffMs = Date.parse(lockStatus.lockCutoffAt)
  if (!Number.isFinite(cutoffMs)) return null
  return cutoffMs - nowMs
}

export function isClientCachedLockExpired(data: unknown, nowMs = Date.now()): boolean {
  const remaining = unlockedCutoffRemainingMs(data, nowMs)
  return remaining !== null && remaining <= 0
}

function resolveCardJsonTtl(url: string, data: unknown, ttlMs?: number): number {
  const baseTtl =
    ttlMs !== undefined
      ? ttlMs
      : isFinishedCache(url, data)
        ? FINISHED_TTL_MS
        : isUnconfirmedLivePayload(url, data)
          ? UNCONFIRMED_LIVE_TTL_MS
          : fastPartialRacePayload(url, data)
            ? FAST_PARTIAL_RACE_TTL_MS
            : defaultTtlFor(url)
  const remaining = unlockedCutoffRemainingMs(data)
  if (remaining !== null) {
    return Math.min(baseTtl, Math.max(0, remaining))
  }
  return baseTtl
}

/** AI 未同梱・評価未算出・仮基準値・過去走未取得のレスポンスを長期保持しない。 */
export function shouldRetainCardJsonInMemory(url: string, data: unknown): boolean {
  if (!data || typeof data !== "object") return false
  if (url.includes("/api/career-table")) {
    const body = data as { starts?: unknown[]; fallback?: boolean; error?: string }
    if (body.fallback === true || body.error) return false
    return Array.isArray(body.starts) && body.starts.length > 0
  }
  if (url.includes("/api/ai-predictions")) {
    const bundle = data as RaceAiPredictionBundle
    if (bundle.source === "error" || bundle.source === "database-empty" || bundle.source === "unavailable") {
      return false
    }
    return raceAiBundleHasUsableProbs(bundle)
  }
  if (!url.includes("/api/card")) return true
  if (url.includes("part=spotlight")) {
    const body = data as { days?: { picks?: ExpectancyPick[]; oddsPending?: boolean }[]; oddsPending?: boolean }
    if (body.oddsPending === true) return false
    if (!Array.isArray(body.days) || body.days.length === 0) return false
    return body.days.some((day) => !day.oddsPending && Array.isArray(day.picks) && isHybridTop10Complete(day.picks))
  }
  if (url.includes("part=stat")) {
    const statPayload = data as { statBoard?: CardRaceJson["statBoard"]; analysis?: ComputedRaceAnalysis | null }
    if (!hasRealBaseline(statPayload.statBoard)) return false
    if (isUnlockedWithoutHistory(statPayload.analysis)) return false
    return true
  }
  if (url.includes("part=live")) {
    return hasConfirmedLivePatch(data)
  }
  if (url.includes("part=roi")) {
    const body = data as { top10Records?: unknown[]; planRaces?: unknown[] }
    const hasTop10 = Array.isArray(body.top10Records) && body.top10Records.length > 0
    const hasPlans = Array.isArray(body.planRaces) && body.planRaces.length > 0
    return hasTop10 && hasPlans
  }
  if (url.includes("part=board")) {
    return true
  }
  const payload = data as CardRaceJson
  if (!payload.race?.horses?.some((horse) => String(horse.name ?? "").trim() !== "")) return false
  if (openMeetingPreDrawPayload(data)) return false
  if (!url.includes("fast=1")) {
    if (isUnlockedWithoutHistory(payload.analysis)) return false
    if (payload.statBoard !== undefined && payload.statBoard !== null && !hasRealBaseline(payload.statBoard)) {
      return false
    }
  }
  const ai = pickRaceAiBundle(payload.aiPrediction, payload.analysis?.aiPrediction)
  if (raceAiBundleHasUsableProbs(ai)) return true
  const evaluated = payload.analysis?.evaluated
  if (Array.isArray(evaluated) && evaluated.length > 0) return true
  if (url.includes("fast=1")) {
    return !isPreDrawRace(payload.race as UpcomingRace)
  }
  return false
}

function isFastFetchUrl(url: string): boolean {
  return url.includes("fast=1") || url.startsWith("/api/card?part=board") || url.startsWith("/api/card?part=spotlight")
}

function defaultTimeoutFor(url: string): number {
  if (url.includes("/api/career-table")) return 12_000
  if (url.includes("fast=1")) return RACE_FAST_FETCH_TIMEOUT_MS
  if (url.includes("part=stat")) return STAT_BOARD_FETCH_TIMEOUT_MS
  if (url.includes("part=race") && !url.includes("fast=1")) return 45_000
  if (url.startsWith("/api/card?part=board") || url.startsWith("/api/card?part=spotlight")) {
    return FAST_FETCH_TIMEOUT_MS
  }
  return DEFAULT_FETCH_TIMEOUT_MS
}

function maxAttemptsFor(url: string): number {
  if (url.includes("/api/career-table")) return 2
  if (isFastFetchUrl(url)) return FAST_FETCH_MAX_ATTEMPTS
  if (url.includes("part=stat") || url.includes("part=roi")) return 2
  return DEFAULT_FETCH_MAX_ATTEMPTS
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms)
  })
}

/**
 * 同じURLの取得結果を一時保存して再利用する。
 * 当日更新される出走表・オッズ・AI予測は120秒で自動更新し、過去集計は15分間再利用する。
 * fast=1 の初回出走表は10秒、それ以外の追い込み取得は25秒で打ち切り、無限読み込みフリーズを防止する。
 */
function liveCardUrl(url: string): string {
  if (!url.startsWith("/api/card") || /[?&]lv=/.test(url)) return url
  return `${url}${url.includes("?") ? "&" : "?"}lv=${CARD_LIVE_CACHE_VERSION}`
}

/** 期限切れでも直前の応答を返す。画面はこれを先に描き、cachedJson の更新で差し替える。 */
/** 再試行時に失敗済みの取得待ちを捨てる。 */
export function dropCachedJson(url: string): void {
  const requestUrl = liveCardUrl(url)
  memory.delete(requestUrl)
  inflight.delete(requestUrl)
  if (typeof window === "undefined") return
  try {
    window.sessionStorage.removeItem(`${SESSION_CACHE_PREFIX}${requestUrl}`)
  } catch {
    // ignore
  }
}

export function peekCachedJson<T>(url: string): T | undefined {
  const requestUrl = liveCardUrl(url)
  let stored = memory.get(requestUrl) ?? readSessionCache(requestUrl) ?? readFinishedCache(requestUrl)
  if (stored && (!shouldRetainCardJsonInMemory(requestUrl, stored.data) || isClientCachedLockExpired(stored.data))) {
    memory.delete(requestUrl)
    stored = undefined
  }
  if (stored && !memory.has(requestUrl)) {
    memory.set(requestUrl, stored)
  }
  return stored ? (stored.data as T) : undefined
}

export function cachedJson<T>(
  url: string,
  priority?: "high" | "low" | "auto",
  ttlMs?: number,
  timeoutMs?: number,
  shouldCache?: (data: T) => boolean
): Promise<T> {
  const requestUrl = liveCardUrl(url)
  let stored = memory.get(requestUrl) ?? readSessionCache(requestUrl) ?? readFinishedCache(requestUrl)
  if (stored && (!shouldRetainCardJsonInMemory(requestUrl, stored.data) || isClientCachedLockExpired(stored.data))) {
    memory.delete(requestUrl)
    stored = undefined
  }
  const ttl = resolveCardJsonTtl(requestUrl, stored?.data, ttlMs)
  if (stored !== undefined && Date.now() - stored.at < ttl) {
    if (!memory.has(requestUrl)) memory.set(requestUrl, stored)
    return Promise.resolve(stored.data as T)
  }
  const pending = inflight.get(requestUrl)
  // fast=1 の初回出走表は共有待ちにぶら下がると打ち切りが効かずスピナーが固まるため、常に独立して15秒打ち切りする。
  if (pending && !url.includes("fast=1")) return pending as Promise<T>

  const limitMs = timeoutMs ?? defaultTimeoutFor(url)
  const attempts = maxAttemptsFor(url)

  const task = (async (): Promise<T> => {
    let lastError: unknown
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null
      const timer =
        controller && typeof globalThis.setTimeout === "function"
          ? globalThis.setTimeout(() => controller.abort(), limitMs)
          : null
      try {
        const response = await fetch(requestUrl, {
          headers: { Accept: "application/json" },
          cache: requestUrl.includes("part=roi") ? "no-store" : undefined,
          priority,
          signal: controller?.signal,
        })
        if (response.status === 202) {
          await sleepMs(3000)
          lastError = new Error("処理中")
          continue
        }
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as { error?: unknown } | null
          const detail =
            body && typeof body.error === "string" ? body.error : `リクエストに失敗しました (${response.status})`
          throw new Error(detail)
        }
        const data = (await response.json()) as T
        const retain =
          shouldRetainCardJsonInMemory(requestUrl, data) && (!shouldCache || shouldCache(data))
        if (retain) {
          const entry = { at: Date.now(), data }
          memory.set(requestUrl, entry)
          writeSessionCache(requestUrl, entry)
          writeFinishedCache(requestUrl, entry)
        }
        return data
      } catch (error) {
        lastError = error
        let fallback = memory.get(requestUrl) ?? readSessionCache(requestUrl) ?? readFinishedCache(requestUrl)
        if (fallback && (!shouldRetainCardJsonInMemory(requestUrl, fallback.data) || isClientCachedLockExpired(fallback.data))) {
          memory.delete(requestUrl)
          fallback = undefined
        }
        if (fallback !== undefined) {
          return fallback.data as T
        }
        const timedOut = error instanceof Error && error.name === "AbortError"
        if (timedOut && attempt + 1 < attempts) {
          await sleepMs(350 + attempt * 250)
          continue
        }
        if (timedOut) {
          throw new Error("読み込みがタイムアウトしました。時間をおいて再度お試しください。")
        }
        throw error
      } finally {
        if (timer !== null) globalThis.clearTimeout(timer)
      }
    }
    if (lastError instanceof Error && lastError.name === "AbortError") {
      throw new Error("読み込みがタイムアウトしました。時間をおいて再度お試しください。")
    }
    throw lastError
  })().finally(() => {
    inflight.delete(requestUrl)
  })
  inflight.set(requestUrl, task)
  return task
}

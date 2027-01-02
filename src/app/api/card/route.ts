import { timingSafeEqual } from "node:crypto"
import { unstable_cache } from "next/cache"
import { connection } from "next/server"
import {
  pickRaceAiBundle,
  raceAiBundleHasUsableProbs,
  raceAiPredictedAtMs,
  racePayloadAiPredictedAtMs,
  racePayloadHasUsableAi,
} from "@/lib/ai-bundle"
import {
  isFastRaceCardFetch,
  loadAiPredictionsForDate,
  loadAiPredictionsForRace,
  readBundledAiPredictionForRace,
  setFastRaceCardFetch,
  type RaceAiPredictionBundle,
} from "@/lib/ai-predictions"
import { LOCKED_HISTORY_THROUGH } from "@/lib/locked-history-through"
import { configuredPassword } from "@/lib/blog-auth"
import {
  listMeetingVenues,
  markWarmSpotlight,
  meetingKey,
  mergeWarmMeeting,
  readCardCacheMeeting,
  discardCardCacheEntry,
  readCompletePackEntry,
  readCompletePackMemory,
  readCompletePacksForDate,
  readWarmIndex,
  warmRaceRef,
  writeCardCacheEntries,
  writeCompletePackEntries,
  isCompletePackPayload,
  WARM_HOLD_SECONDS,
} from "@/lib/card-warmup"
import { isHybridTop10Complete } from "@/lib/expectancy"
import { ROI_STATS_START, SERVICE_START } from "@/lib/expectancy-roi"
import { attachCachedHorseForm, attachHorseForm } from "@/lib/horse-form-load"
import { cachedSpotlight, type SpotlightBody } from "@/lib/meeting-data"
import { annotateJockeySamples, applyStatBadgesToEvaluated, jockeySampleNames } from "@/lib/card"
import { jockeyCanonicalKey } from "@/lib/jockey-name"
import { selectMarks } from "@/lib/forecast"
import { applyVenueDistanceSixMarkHybrid } from "@/lib/venue-distance-hybrid-marks"
import { canServeFrozenAnalysis, buildOddsByNumber, computeRaceAnalysis, type ComputedRaceAnalysis } from "@/lib/race-analysis"
import { buildRaceLockStatus, isPastLockCutoff } from "@/lib/race-lock"
import { loadFrozenRaceSnapshot, loadFrozenRaceSnapshotsForDate, type FrozenRaceSnapshot } from "@/lib/race-lock-server"
import { loadJockeyRideSampleMap, loadRaceScoreEntries, loadScoreEntriesForRaces, warmCourseHistory } from "@/lib/race-entries"
import { attachConfirmedToTop10Picks, loadRoiRecords } from "@/lib/roi-records"
import {
  buildCautionRescueContext,
  extractColdAxes,
  extractCourseHotCount,
  resolveEffectiveOdds,
} from "@/lib/recovery-judgment"
import { loadStatBoardForRace } from "@/lib/stat-context"
import { loadPlanRoiBundle } from "@/lib/stat-roi"
import {
  buildStatBoard,
  emptyMaterials,
  isStatBoardBaselineReady,
  isStatBoardConsistentWithMarks,
  marksSignature,
  reconcileStatBoardWithMarks,
  type StatBoard,
} from "@/lib/stat-plan"
import { readBoardMeetingIndexSnapshot } from "@/lib/board-index-snapshot"
import { readFastRaceCardSnapshotFallback, readFastRaceCardSnapshotsForDateFallback } from "@/lib/fast-race-snapshot"
import { readBundledFrozenRaceSnapshot } from "@/lib/frozen-race-snapshot"
import { readBundledFrozenTop10 } from "@/lib/frozen-top10-snapshot"
import {
  applyLiveRacePatch,
  defaultFeaturedRaceId,
  loadLiveRacePatches,
  BOARD_MEETING_INDEX_CACHE_TAG,
  loadBoardMeetingIndex,
  loadUpcomingRaceRaw,
  loadUpcomingRaceRawLean,
  reloadUpcomingRaceDrawFromDatabase,
  loadUpcomingVenueRacesRaw,
} from "@/lib/upcoming-load"
import type { RaceEntry } from "@/lib/types"
import { horseIdentityKey, isPreDrawRace, type UpcomingRace } from "@/lib/upcoming"
import {
  purgeSuiteiEdgeCacheForRace,
  purgeSuiteiEdgeCacheUrls,
  suiteiEdgeCacheUrlsForMeeting,
  suiteiEdgeCacheUrlsForRace,
  suiteiEdgeCacheUrlsForRoi,
  suiteiEdgeCacheUrlsForSpotlight,
  withSuiteiEdgeCache,
} from "@/lib/suitei-edge-cache"
import { todayInTokyo } from "@/lib/window"

// Edge CDNキャッシュ設定（未確定・当日レースは短TTL、確定ロック済・過去開催は長期CDNキャッシュ。ブラウザ側には常に max-age=0 を明示する）
const EDGE_CACHE_LIVE = "public, s-maxage=20, stale-while-revalidate=40"
const EDGE_CACHE_UNCONFIRMED = "public, max-age=0, s-maxage=15, stale-while-revalidate=15"
const EDGE_CACHE_BOARD = "public, max-age=0, s-maxage=60, stale-while-revalidate=120"
const EDGE_CACHE_LOCKED = "public, s-maxage=3600, stale-while-revalidate=86400"
const CACHE_NO_STORE = "private, no-store"
const RESPONSE_CACHE_MS = 60 * 1000
/**
 * 他開催場の出走表・全頭評価。過去成績集計と未閲覧レースの計算結果で、
 * 120秒で捨てると次の人が再び数秒待つ。オッズもこの計算スナップショットに含まれる。
 */
// 確定結果の即時自動反映のため未ロック・当日データのサーバーキャッシュ有効期限は60秒。DB無応答時フォールバック保護・ロック済データ保護は維持。
const CARD_REVALIDATE_SECONDS = 60
if (CARD_REVALIDATE_SECONDS > 60) {
  throw new Error("CARD_REVALIDATE_SECONDS は60秒を超えられません。")
}
/** 1レース payload 計算時の各 Supabase スライス。超過時は空で続行し part=race 全体のハングを防ぐ。 */
const RACE_DB_STEP_TIMEOUT_MS = 10_000

function withRaceDbTimeout<T>(promise: Promise<T>, fallback: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => {
      setTimeout(() => resolve(fallback), RACE_DB_STEP_TIMEOUT_MS)
    }),
  ]).catch(() => fallback)
}
/** 開催一覧だけは長めに保持。個別レースのオッズ・馬体重は CARD_REVALIDATE_SECONDS のまま。 */
const BOARD_INDEX_REVALIDATE_SECONDS = 3600
const RACE_ID = /^(\d{4}-\d{2}-\d{2})\|[^|]+\|\d{1,2}$/

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error ?? "")
}

function normalizeBrowserCacheControl(cacheControl: string): string {
  if (!cacheControl.includes("public") || /\bmax-age=/.test(cacheControl)) {
    return cacheControl
  }
  return cacheControl.replace(/^public,\s*/, "public, max-age=0, ")
}

function json(body: unknown, cacheControl: string = EDGE_CACHE_LIVE) {
  const browserCacheControl = normalizeBrowserCacheControl(cacheControl)
  const headers: Record<string, string> = { "Cache-Control": browserCacheControl }
  if (process.env.SUITEI_EDGE_HOST === "cloudflare") {
    headers["CDN-Cache-Control"] = cacheControl
  }
  return Response.json(body, { headers })
}

// 1開催場の事前計算が60秒を超えることがある。馬体重・オッズの再検証秒数とは別。
export const maxDuration = 300

type RacePayload = {
  race: UpcomingRace
  analysis: ComputedRaceAnalysis
  aiPrediction: RaceAiPredictionBundle | null
  statBoard?: StatBoard | null
}

/**
 * 過去成績・馬フォーム・騎手統計など、レース中に変わらない入力。
 * 単勝オッズ・人気・馬体重・馬場・確定着順はここへ入れず、毎回の差分で上書きする。
 */
const HEAVY_INPUT_TTL_MS = 6 * 60 * 60 * 1000

type HeavyRaceInputs = {
  at: number
  signature: string
  scoreEntries: RaceEntry[]
  aiPrediction: RaceAiPredictionBundle | null
  frozenSnapshot: FrozenRaceSnapshot | null
  formedRace: UpcomingRace
}

const heavyRaceInputs = new Map<string, HeavyRaceInputs>()
const raceRefreshInflight = new Map<string, Promise<void>>()
const meetingRefreshInflight = new Map<string, Promise<void>>()

function lineupSignature(race: UpcomingRace) {
  return race.horses
    .map((horse) =>
      [horse.number, horse.name, horse.jockey, horse.gate, horse.sire, horse.impost, horse.scratched ? 1 : 0].join("|")
    )
    .join("\n")
}

function heavyInputsFresh(race: UpcomingRace) {
  const heavy = heavyRaceInputs.get(race.id)
  if (!heavy || Date.now() - heavy.at >= HEAVY_INPUT_TTL_MS) return false
  if (heavy.signature !== lineupSignature(race)) return false
  // 斤量列の参照失敗で過去走が空のまま残った未ロックレースは、再取得する。
  if (isOpenMeetingDate(race.meetingDate) && heavy.scoreEntries.length === 0) return false
  // AI 推論後に ai_win_prob が入っても、空の aiPrediction 付き heavy は6時間再利用しない。
  if (isOpenMeetingDate(race.meetingDate) && !raceAiBundleHasUsableProbs(heavy.aiPrediction)) return false
  return true
}

function rememberHeavyInputs(
  race: UpcomingRace,
  scoreEntries: RaceEntry[],
  aiPrediction: RaceAiPredictionBundle | null,
  frozenSnapshot: FrozenRaceSnapshot | null
) {
  if (isOpenMeetingDate(race.meetingDate) && !raceAiBundleHasUsableProbs(aiPrediction)) return
  heavyRaceInputs.set(race.id, {
    at: Date.now(),
    signature: lineupSignature(race),
    scoreEntries,
    aiPrediction,
    frozenSnapshot,
    formedRace: race,
  })
}

/** 12/13以降の未ロックは AI 勝率が無いオッズのみペイロードをキャッシュしない。 */
function openRaceCacheable(payload: RacePayload) {
  if (!isOpenMeetingDate(payload.race.meetingDate)) return true
  if (payload.analysis.lockStatus.locked) return true
  return racePayloadHasUsableAi(payload)
}

function purgePreparedRaceSlots(raceId: string) {
  for (const key of preparedRaces.keys()) {
    if (key.endsWith(`|${raceId}`)) preparedRaces.delete(key)
  }
}

function discardLocalRaceCaches(raceId: string) {
  computedRaceCache.delete(raceId)
  heavyRaceInputs.delete(raceId)
  purgePreparedRaceSlots(raceId)
}

async function discardRaceCaches(raceId: string) {
  discardLocalRaceCaches(raceId)
  await discardCardCacheEntry(raceId).catch(() => {})
  await purgeSuiteiEdgeCacheForRace(raceId).catch(() => {})
}

function fastRacePayloadHasHorseRows(payload: RacePayload): boolean {
  return Boolean(payload.race?.horses?.some((horse) => String(horse.name ?? "").trim() !== ""))
}

async function isRacePayloadAiStale(raceId: string, payload: RacePayload): Promise<boolean> {
  if (isFastRaceCardFetch()) return false
  if (!isOpenMeetingDate(raceId.slice(0, 10))) return false
  if (payload.analysis.lockStatus.locked) return false
  const cacheMs = racePayloadAiPredictedAtMs(payload)
  if (cacheMs <= 0) return true
  const freshAi = await loadAiPredictionsForRace(raceId, { includeModels: false }).catch(() => null)
  if (!raceAiBundleHasUsableProbs(freshAi)) return false
  return raceAiPredictedAtMs(freshAi) > cacheMs + 500
}

function staleOpenDrawPayload(payload: RacePayload): boolean {
  return (
    isOpenMeetingDate(payload.race.meetingDate) &&
    !payload.analysis.lockStatus.locked &&
    isPreDrawRace(payload.race)
  )
}

/** 過去走スライスに pci3 が無かった世代の完成／ウォームパック（RPCI だけ有効で PCI3 行が欠落）を再計算へ戻す。 */
function isRacePayloadPci3DisplayStale(payload: RacePayload): boolean {
  if (payload.analysis.lockStatus.locked) return false
  if (!isOpenMeetingDate(payload.race.meetingDate)) return false
  let horsePciCount = 0
  let pci3Count = 0
  for (const row of payload.analysis.evaluated ?? []) {
    const pace = row.evaluation?.pciPace
    if (!pace) continue
    const horsePci = pace.horsePci
    if (typeof horsePci === "number" && Number.isFinite(horsePci) && horsePci > 20 && horsePci < 85) {
      horsePciCount += 1
    }
    const horsePci3 = pace.horsePci3
    const coursePci3 = pace.coursePci3
    if (
      (typeof horsePci3 === "number" && Number.isFinite(horsePci3) && horsePci3 > 20 && horsePci3 < 85) ||
      (typeof coursePci3 === "number" && Number.isFinite(coursePci3) && coursePci3 > 20 && coursePci3 < 85)
    ) {
      pci3Count += 1
    }
  }
  return horsePciCount >= 3 && pci3Count === 0
}

async function acceptCachedRacePayload(raceId: string, payload: RacePayload): Promise<RacePayload | null> {
  if (staleOpenDrawPayload(payload)) return null
  if (isFastRaceCardFetch()) {
    if (isRacePayloadPci3DisplayStale(payload)) {
      await discardRaceCaches(raceId)
      return null
    }
    return fastRacePayloadHasHorseRows(payload) ? payload : null
  }
  if (!hasScoreHistory(payload)) return null
  if (!openRaceCacheable(payload)) {
    await discardRaceCaches(raceId)
    return null
  }
  if (await isRacePayloadAiStale(raceId, payload)) {
    await discardRaceCaches(raceId)
    return null
  }
  if (isRacePayloadPci3DisplayStale(payload)) {
    await discardRaceCaches(raceId)
    return null
  }
  return payload
}

/** キャッシュ済みの過去走・評価用レースへ、変化する列だけを載せ替える。 */
function copyLiveOntoFormed(formed: UpcomingRace, live: UpcomingRace): UpcomingRace {
  const byNumber = new Map(live.horses.map((horse) => [horse.number, horse]))
  const byName = new Map(live.horses.map((horse) => [horse.name, horse]))
  return {
    ...formed,
    trackCondition: live.trackCondition,
    goingTurf: live.goingTurf,
    goingDirt: live.goingDirt,
    cushionValue: live.cushionValue,
    moisture: live.moisture,
    payouts: live.payouts,
    results: live.results,
    weather: live.weather,
    horseCount: formed.horses.length,
    horses: formed.horses.map((horse) => {
      const next = (horse.number > 0 ? byNumber.get(horse.number) : undefined) ?? byName.get(horse.name)
      if (!next) return horse
      return {
        ...horse,
        number: next.number > 0 ? next.number : horse.number,
        gate: next.gate > 0 ? next.gate : horse.gate,
        winOdds: next.winOdds,
        popularity: next.popularity,
        bodyWeight: next.bodyWeight,
        bodyWeightDiff: next.bodyWeightDiff,
        scratched: next.scratched,
      }
    }),
  }
}

function payloadFromHeavy(heavy: HeavyRaceInputs, rawRace: UpcomingRace, asOf: string): RacePayload {
  const race = copyLiveOntoFormed(heavy.formedRace, rawRace)
  const analysis = computeRaceAnalysis(race, heavy.scoreEntries, asOf, heavy.aiPrediction, heavy.frozenSnapshot)
  const aiPrediction = analysis.lockStatus.locked && analysis.aiPrediction ? analysis.aiPrediction : heavy.aiPrediction
  return holdOpenRace({ race, analysis, aiPrediction })
}

const sealedOpenRaces = new Map<string, RacePayload>()

function isOpenMeetingDate(date: string) {
  return date > LOCKED_HISTORY_THROUGH
}

/** 終わった開催日は裏で再計算しない。当日とこれから先の開催だけ更新する。 */
function allowBackgroundRefresh(date: string) {
  const today = todayInTokyo()
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= today
}

/**
 * 12/13以降の未ロック評価で過去走0件は、存在しない斤量列を読んだ失敗結果。
 * 12/12以前の確定ロックはここを通さない。
 */
function hasScoreHistory(payload: RacePayload): boolean {
  if (!isOpenMeetingDate(payload.race.meetingDate)) return true
  if (payload.analysis.lockStatus.locked) return true
  return payload.analysis.referenceCount > 0
}

function isRacePastCutoff(race: UpcomingRace) {
  const hasConfirmedResult = Boolean((race.payouts && race.payouts.length > 0) || (race.results && race.results.length > 0))
  return isPastLockCutoff(race.meetingDate, race.postTime, Date.now(), hasConfirmedResult)
}

const transientSealedRaceIds = new Set<string>()

function sealOpenRace(payload: RacePayload): RacePayload {
  const race = payload.race
  const hasConfirmedResult = Boolean((race.payouts && race.payouts.length > 0) || (race.results && race.results.length > 0))
  const lockStatus = buildRaceLockStatus({
    meetingDate: race.meetingDate,
    postTime: race.postTime,
    hasConfirmedResult,
    lockedFromDb: false,
    hasVerifiedSnapshot: true,
    lockedAt: new Date().toISOString(),
    updatedAt: payload.analysis.lockStatus.timestampAt,
  })
  transientSealedRaceIds.add(race.id)
  return {
    ...payload,
    analysis: {
      ...payload.analysis,
      lockStatus,
      lockedOddsByNumber: buildOddsByNumber(race),
    },
  }
}

function holdOpenRace(payload: RacePayload): RacePayload {
  if (!isOpenMeetingDate(payload.race.meetingDate)) return payload
  if (payload.analysis.lockStatus.locked) return payload
  const pinned = sealedOpenRaces.get(payload.race.id)
  if (pinned) return pinned
  if (!isRacePastCutoff(payload.race)) return payload
  const sealed = sealOpenRace(payload)
  sealedOpenRaces.set(payload.race.id, sealed)
  return sealed
}

function withLiveMarks(payload: RacePayload): RacePayload {
  const evaluated = payload.analysis.evaluated
  if (evaluated.length === 0) return payload
  const byNumber = new Map<number, (typeof evaluated)[number]["evaluation"]>()
  const byName = new Map<string, (typeof evaluated)[number]["evaluation"]>()
  for (const item of evaluated) {
    if (item.horseNumber > 0) byNumber.set(item.horseNumber, item.evaluation)
    if (item.horseName) byName.set(item.horseName, item.evaluation)
  }
  const rows: { horse: (typeof payload.race.horses)[number]; evaluation: (typeof evaluated)[number]["evaluation"] }[] = []
  for (const horse of payload.race.horses) {
    const evaluation = (horse.number > 0 ? byNumber.get(horse.number) : undefined) ?? byName.get(horse.name)
    if (!evaluation) return payload
    rows.push({ horse, evaluation })
  }
  const race = payload.race
  const ai = payload.aiPrediction ?? payload.analysis.aiPrediction ?? null
  const baseMarks = selectMarks(rows, ai, {
    surface: race.surface,
    distance: race.distance,
    chaosLevel: ai?.racePrediction?.upsetTier ?? payload.analysis.diagnosis?.level ?? null,
    venue: race.venue,
    trackCondition: (race.surface === "ダート" ? race.goingDirt : race.goingTurf) ?? race.trackCondition,
    meetingDate: race.meetingDate,
    diagnosisLevel: payload.analysis.diagnosis?.level ?? null,
    coursePci3: payload.analysis.forecast?.coursePci3 ?? null,
    courseRpci: payload.analysis.forecast?.courseRpci ?? null,
    raceName: race.raceName,
    raceCondition: race.raceCondition,
    raceLabel: race.label,
  })
  const marks = applyVenueDistanceSixMarkHybrid(
    race,
    baseMarks,
    rows.map((row) => ({ horse: row.horse, evaluation: row.evaluation }))
  )
  return {
    ...payload,
    analysis: {
      ...payload.analysis,
      forecast: { ...payload.analysis.forecast, marks },
    },
  }
}

const computedRaceCache = new Map<string, { at: number; data: RacePayload }>()
const computedMeetingCache = new Map<string, { at: number; items: RacePayload[] }>()
const preparedRaces = new Map<string, RacePayload>()
let preparedSpotlight: { rev: string; value: WarmSpotlight } | null = null

type WarmSpotlight = {
  body: Awaited<ReturnType<typeof cachedSpotlight>>
  races: { id: string; date: string; venue: string; raceNo: number }[]
}
const raceInflight = new Map<string, Promise<RacePayload>>()
const meetingInflight = new Map<string, Promise<RacePayload[]>>()

function rememberRace(payload: RacePayload) {
  if (openRaceCacheable(payload)) {
    computedRaceCache.set(payload.race.id, { at: Date.now(), data: payload })
  }
  return payload
}

function shouldPersistRace(payload: RacePayload) {
  if (!isOpenMeetingDate(payload.race.meetingDate)) return false
  if (isPreDrawRace(payload.race)) return false
  if (!racePayloadHasUsableAi(payload)) return false
  if (transientSealedRaceIds.has(payload.race.id)) return false
  if (payload.analysis.lockStatus.locked) {
    return (
      (payload.analysis.forecast?.marks?.length ?? 0) > 0 &&
      (payload.analysis.evaluated?.length ?? 0) > 0
    )
  }
  return payload.analysis.referenceCount > 0
}

/** 過去走0件ガードを通過した評価を、その場で共有キャッシュへ上書きする。 */
function publishRace(payload: RacePayload) {
  rememberRace(payload)
  if (!transientSealedRaceIds.has(payload.race.id) && payload.analysis.lockStatus.locked && isFullyImmutableSnapshot(payload)) {
    saveImmutableSnapshot(payload)
  }
  if (!shouldPersistRace(payload)) return payload
  void writeCardCacheEntries([{ raceId: payload.race.id, payload }]).catch(() => {})
  return payload
}

function publishRaces(items: RacePayload[]) {
  const rows = items.filter(shouldPersistRace).map((item) => ({ raceId: item.race.id, payload: item }))
  if (rows.length > 0) void writeCardCacheEntries(rows).catch(() => {})
  return items
}

function frozenRacePayload(rawRace: UpcomingRace, asOf: string, frozenSnapshot: FrozenRaceSnapshot | null): RacePayload {
  const seeded = attachCachedHorseForm([rawRace])[0] ?? rawRace
  const race = { ...seeded, horseCount: seeded.horses.length }
  const analysis = computeRaceAnalysis(race, [], asOf, frozenSnapshot?.analysis?.aiPrediction ?? null, frozenSnapshot)
  return { race, analysis, aiPrediction: analysis.aiPrediction ?? null }
}

/**
 * ロック済みは保存スナップショットだけを返す。未確定レースだけ過去走・スコア・騎手統計を計算する。
 * 同時に来た同じレースは1本にまとめる。
 */
function buildSingleRacePayloadFromRaw(rawRace: UpcomingRace, asOf = todayInTokyo()): Promise<RacePayload> {
  const now = Date.now()
  const hit = computedRaceCache.get(rawRace.id)
  if (hit && now - hit.at < RESPONSE_CACHE_MS) {
    const pastOpenCutoff =
      isOpenMeetingDate(rawRace.meetingDate) &&
      !hit.data.analysis.lockStatus.locked &&
      isRacePastCutoff(rawRace)
    const openWithoutAi =
      isOpenMeetingDate(rawRace.meetingDate) &&
      !hit.data.analysis.lockStatus.locked &&
      !racePayloadHasUsableAi(hit.data)
    if (openWithoutAi) {
      discardLocalRaceCaches(rawRace.id)
    } else if (!pastOpenCutoff) {
      return Promise.resolve(hit.data)
    }
  }
  const pending = raceInflight.get(rawRace.id)
  if (pending) return pending
  const task = computeSingleRacePayload(rawRace, asOf)
    .then(publishRace)
    .finally(() => {
      if (raceInflight.get(rawRace.id) === task) raceInflight.delete(rawRace.id)
    })
  raceInflight.set(rawRace.id, task)
  return task
}

const LOCKED_RETRY_MESSAGE = "確定ロックデータの読み込みが混み合っています。少し時間をおいて再度お試しください。"

async function loadFrozenRaceSnapshotWithBundled(raceId: string): Promise<FrozenRaceSnapshot | null> {
  const bundled = readBundledFrozenRaceSnapshot(raceId)
  if (bundled) return bundled
  return loadFrozenRaceSnapshot(raceId)
}

async function computeSingleRacePayload(
  rawRace: UpcomingRace,
  asOf: string,
  preloadedFrozen?: FrozenRaceSnapshot | null
): Promise<RacePayload> {
  const pastLock = !isOpenMeetingDate(rawRace.meetingDate) || isRacePastCutoff(rawRace)
  if (pastLock) {
    const sealedPack = await readSealedCompletePackFast(rawRace.id)
    if (sealedPack) {
      if (hasConfirmedRaceResult(rawRace) && !hasConfirmedRaceResult(sealedPack.race)) {
        const mergedPack = mergeLiveOddsIntoPinned(sealedPack, rawRace)
        rememberRace(mergedPack)
        persistCompletePack(mergedPack, true)
        return mergedPack
      }
      rememberRace(sealedPack)
      saveImmutableSnapshot(sealedPack)
      return sealedPack
    }
  }
  let frozenLoadFailed = false
  const frozenSnapshot =
    preloadedFrozen !== undefined
      ? (preloadedFrozen ?? readBundledFrozenRaceSnapshot(rawRace.id))
      : await loadFrozenRaceSnapshotWithBundled(rawRace.id).catch(() => {
          frozenLoadFailed = true
          return readBundledFrozenRaceSnapshot(rawRace.id)
        })
  if (pastLock && frozenLoadFailed && !frozenSnapshot) {
    throw new Error("LOCKED_SNAPSHOT_UNAVAILABLE")
  }
  if (canServeFrozenAnalysis(rawRace, frozenSnapshot)) {
    transientSealedRaceIds.delete(rawRace.id)
    sealedOpenRaces.delete(rawRace.id)
    return publishRace(frozenRacePayload(rawRace, asOf, frozenSnapshot))
  }
  if (isOpenMeetingDate(rawRace.meetingDate)) {
    const pinned = sealedOpenRaces.get(rawRace.id)
    if (pinned) return pinned
  }
  if (heavyInputsFresh(rawRace)) {
    const heavy = heavyRaceInputs.get(rawRace.id)
    if (heavy) {
      const patches = await loadLiveRacePatches([rawRace.id]).catch(() => new Map())
      return payloadFromHeavy(heavy, applyLiveRacePatch(rawRace, patches.get(rawRace.id)), asOf)
    }
  }

  const [enrichedList, scoreEntriesRaw, aiPrediction, samples] = await Promise.all([
    withRaceDbTimeout(attachHorseForm([rawRace]), [rawRace]),
    withRaceDbTimeout(loadRaceScoreEntries(rawRace), []),
    withRaceDbTimeout(loadAiPredictionsForRace(rawRace.id, { includeModels: false }), null),
    withRaceDbTimeout(loadJockeyRideSampleMap(rawRace.meetingDate, jockeySampleNames([rawRace])), new Map()),
  ])
  let scoreEntries = scoreEntriesRaw
  if (scoreEntries.length === 0 && isOpenMeetingDate(rawRace.meetingDate)) {
    scoreEntries = await withRaceDbTimeout(loadRaceScoreEntries(rawRace), [])
  }
  if (scoreEntries.length === 0 && isOpenMeetingDate(rawRace.meetingDate)) {
    // 未ロック時に過去走0件（タイムアウト等）のまま modal15 全0点の仮印を返すことを完全遮断する
    throw new Error("SCORE_ENTRIES_UNAVAILABLE")
  }
  const enriched = enrichedList[0] ?? rawRace
  const extraNames = jockeySampleNames([enriched]).filter((name) => {
    const key = jockeyCanonicalKey(name)
    return Boolean(key && !samples.has(key))
  })
  if (extraNames.length > 0) {
    const extra = await withRaceDbTimeout(loadJockeyRideSampleMap(enriched.meetingDate, extraNames), new Map())
    for (const [key, value] of extra) samples.set(key, value)
  }
  const race = { ...annotateJockeySamples(enriched, samples), horseCount: enriched.horses.length }
  const analysis = computeRaceAnalysis(race, scoreEntries, asOf, aiPrediction, frozenSnapshot)
  const effectiveAiPrediction =
    pickRaceAiBundle(
      analysis.lockStatus.locked ? analysis.aiPrediction : null,
      aiPrediction,
      analysis.aiPrediction
    ) ?? aiPrediction
  rememberHeavyInputs(race, scoreEntries, effectiveAiPrediction, frozenSnapshot)
  return holdOpenRace({ race, analysis, aiPrediction: effectiveAiPrediction })
}

function emptyBoard(source: "database" | "sample") {
  return {
    entries: [] as never[],
    scoreEntries: [] as never[],
    payouts: [] as never[],
    races: [] as UpcomingRace[],
    initialRace: null as UpcomingRace | null,
    initialAnalysis: null as ComputedRaceAnalysis | null,
    initialAiPrediction: null as RaceAiPredictionBundle | null,
    source,
    error: null as null,
  }
}

/**
 * 開催一覧と出馬表の基本行だけを返す。過去成績・14項目・AIスコアはここでは計算しない。
 * 成績表は馬ごとのモーダル取得に任せ、初回応答には載せない。
 */
async function buildBoardPayload(
  target: string,
  asOf: string,
  preloaded?: { summaries: UpcomingRace[]; source: "database" | "sample" }
) {
  const week = preloaded ?? (await loadBoardMeetingIndex())
  if (week.summaries.length === 0) return emptyBoard(week.source)

  let targetId = ""
  if (target && week.summaries.some((race) => race.id === target)) {
    targetId = target
  } else {
    targetId = defaultFeaturedRaceId(week.summaries, asOf)
  }
  const featured = targetId ? (week.summaries.find((race) => race.id === targetId) ?? null) : null
  const initialRace = featured && featured.horses.some((horse) => horse.name !== "") ? featured : null
  return {
    entries: [] as never[],
    scoreEntries: [] as never[],
    payouts: [] as never[],
    races: week.summaries,
    initialRace,
    initialAnalysis: null as ComputedRaceAnalysis | null,
    initialAiPrediction: null as RaceAiPredictionBundle | null,
    source: week.source,
    error: null as null,
  }
}

function needsLiveSeal(payload: RacePayload) {
  return (
    isOpenMeetingDate(payload.race.meetingDate) &&
    !payload.analysis.lockStatus.locked &&
    isRacePastCutoff(payload.race)
  )
}

function buildMeetingItems(date: string, venue: string, asOf: string, refresh = false): Promise<RacePayload[]> {
  const cacheKey = `${date}|${venue}`
  if (!refresh) {
    const hit = computedMeetingCache.get(cacheKey)
    if (
      hit &&
      Date.now() - hit.at < RESPONSE_CACHE_MS &&
      !hit.items.some((item) => needsLiveSeal(item)) &&
      hit.items.every(hasScoreHistory)
    ) {
      return Promise.resolve(hit.items)
    }
  }
  const pending = meetingInflight.get(cacheKey)
  if (pending) return pending
  const task = computeMeetingItems(date, venue, asOf)
    .then((items) => {
      if (items.length > 0) computedMeetingCache.set(cacheKey, { at: Date.now(), items })
      return items
    })
    .finally(() => {
      if (meetingInflight.get(cacheKey) === task) meetingInflight.delete(cacheKey)
    })
  meetingInflight.set(cacheKey, task)
  return task
}

async function computeMeetingItems(date: string, venue: string, asOf: string): Promise<RacePayload[]> {
  const rawRaces = await loadUpcomingVenueRacesRaw(date, venue)
  if (rawRaces.length === 0) return []
  const [frozenMap, packRows] = await Promise.all([
    loadFrozenRaceSnapshotsForDate(date).catch(() => new Map<string, FrozenRaceSnapshot>()),
    readCompletePacksForDate(date).catch(() => [] as { id: string; payload: unknown; at: number }[]),
  ])
  const packById = new Map<string, RacePayload>()
  for (const row of packRows) {
    const payload = asRacePayload(row.payload)
    if (payload && payload.race.id === row.id && isSealedCompletePack(payload, asOf)) {
      packById.set(row.id, payload)
    }
  }

  const ready: Promise<RacePayload>[] = []
  const todo: UpcomingRace[] = []
  const now = Date.now()
  for (const race of rawRaces) {
    const packed = packById.get(race.id)
    if (packed) {
      rememberRace(packed)
      saveImmutableSnapshot(packed)
      ready.push(Promise.resolve(packed))
      continue
    }
    const hit = computedRaceCache.get(race.id)
    if (hit && now - hit.at < RESPONSE_CACHE_MS && !needsLiveSeal(hit.data) && hasScoreHistory(hit.data)) {
      const openWithoutAi =
        isOpenMeetingDate(race.meetingDate) &&
        !hit.data.analysis.lockStatus.locked &&
        !racePayloadHasUsableAi(hit.data)
      if (!openWithoutAi) {
        ready.push(Promise.resolve(hit.data))
        continue
      }
      discardLocalRaceCaches(race.id)
    }
    const pending = raceInflight.get(race.id)
    if (pending) {
      ready.push(pending)
      continue
    }
    todo.push(race)
  }

  const locked = todo.filter((race) => canServeFrozenAnalysis(race, frozenMap.get(race.id) ?? null))
  const unlocked = todo.filter((race) => !canServeFrozenAnalysis(race, frozenMap.get(race.id) ?? null))
  const pinnedPayloads: RacePayload[] = []
  const heavyTodo: UpcomingRace[] = []
  const open: UpcomingRace[] = []
  for (const race of unlocked) {
    const pinned = isOpenMeetingDate(race.meetingDate) ? sealedOpenRaces.get(race.id) : undefined
    if (pinned) {
      pinnedPayloads.push(rememberRace(pinned))
      continue
    }
    if (heavyInputsFresh(race)) heavyTodo.push(race)
    else open.push(race)
  }
  const lockedPayloads = locked.map((race) => rememberRace(frozenRacePayload(race, asOf, frozenMap.get(race.id) ?? null)))
  const heavyPayloads = await Promise.all(
    heavyTodo.map(async (race) => rememberRace(await computeSingleRacePayload(race, asOf, frozenMap.get(race.id) ?? null)))
  )

  let openPayloads: RacePayload[] = []
  if (open.length > 0) {
    const [enrichedRaces, scoreMap, aiByRaceId, samples] = await Promise.all([
      attachHorseForm(open),
      loadScoreEntriesForRaces(open).catch(() => new Map()),
      loadAiPredictionsForDate(date).catch(() => new Map<string, RaceAiPredictionBundle>()),
      loadJockeyRideSampleMap(date, jockeySampleNames(open)).catch(() => new Map()),
    ])
    const extraNames = jockeySampleNames(enrichedRaces).filter((name) => {
      const key = jockeyCanonicalKey(name)
      return Boolean(key && !samples.has(key))
    })
    if (extraNames.length > 0) {
      const extra = await loadJockeyRideSampleMap(date, extraNames).catch(() => new Map())
      for (const [key, value] of extra) samples.set(key, value)
    }
    openPayloads = enrichedRaces
      .map((race) => ({ ...annotateJockeySamples(race, samples), horseCount: race.horses.length }))
      .sort((a, b) => a.raceNo - b.raceNo)
      .map((race) => {
        const scoreEntries = scoreMap.get(race.id) ?? []
        const aiPrediction = aiByRaceId.get(race.id) ?? null
        const frozenSnapshot = frozenMap.get(race.id) ?? null
        const analysis = computeRaceAnalysis(race, scoreEntries, asOf, aiPrediction, frozenSnapshot)
        const effectiveAiPrediction =
          pickRaceAiBundle(
            analysis.lockStatus.locked ? analysis.aiPrediction : null,
            aiPrediction,
            analysis.aiPrediction
          ) ?? aiPrediction
        rememberHeavyInputs(race, scoreEntries, effectiveAiPrediction, frozenSnapshot)
        return holdOpenRace(rememberRace({ race, analysis, aiPrediction: effectiveAiPrediction }))
      })
  }

  const waited = await Promise.all(ready)
  const items = [...waited, ...lockedPayloads, ...pinnedPayloads, ...heavyPayloads, ...openPayloads].sort(
    (a, b) => a.race.raceNo - b.race.raceNo
  )
  publishRaces(items)
  return items
}

const getCachedRace = unstable_cache(
  async (raceId: string, asOf: string) => {
    const raw = await loadUpcomingRaceRaw(raceId)
    if (!raw) throw new Error("EMPTY_RACE")
    const heavy = heavyRaceInputs.get(raceId)
    // 重い過去成績が無いときはここで集計しない。呼び出し側がキャッシュの外で計算する。
    if (!heavy || !heavyInputsFresh(raw)) throw new Error("HEAVY_MISS")
    const patches = await loadLiveRacePatches([raceId]).catch(() => new Map())
    return payloadFromHeavy(heavy, applyLiveRacePatch(raw, patches.get(raceId)), asOf)
  },
  // 【変更厳禁】当日の速報馬体重・最新オッズ・確定払い戻しのリアルタイム反映を維持するため、120秒を超えるキャッシュ延長は禁止。
  ["card-race-v3-csi15"],
  { revalidate: CARD_REVALIDATE_SECONDS }
)

const getCachedMeeting = unstable_cache(
  async (date: string, venue: string, asOf: string) => {
    const rawRaces = await loadUpcomingVenueRacesRaw(date, venue)
    if (rawRaces.length === 0) throw new Error("EMPTY_MEETING")
    const frozenMap = await loadFrozenRaceSnapshotsForDate(date).catch(() => new Map<string, FrozenRaceSnapshot>())
    const pendingHeavy = rawRaces.some((race) => {
      if (sealedOpenRaces.has(race.id)) return false
      if (canServeFrozenAnalysis(race, frozenMap.get(race.id) ?? null)) return false
      return !heavyInputsFresh(race)
    })
    if (pendingHeavy) throw new Error("HEAVY_MISS")
    const items = await buildMeetingItems(date, venue, asOf)
    if (items.length === 0) throw new Error("EMPTY_MEETING")
    return items
  },
  // 【変更厳禁】当日の速報馬体重・最新オッズ・確定払い戻しのリアルタイム反映を維持するため、120秒を超えるキャッシュ延長は禁止。
  ["card-meeting-v3-csi15"],
  { revalidate: CARD_REVALIDATE_SECONDS }
)

const getSharedRace = unstable_cache(
  async (raceId: string, asOf: string) => {
    const raw = await loadUpcomingRaceRaw(raceId)
    if (!raw) throw new Error("EMPTY_RACE")
    return computeSingleRacePayload(raw, asOf)
  },
  ["card-shared-race-v2-csi15"],
  { revalidate: CARD_REVALIDATE_SECONDS }
)

const getSharedMeeting = unstable_cache(
  async (date: string, venue: string, asOf: string) => {
    const items = await computeMeetingItems(date, venue, asOf)
    if (items.length === 0) throw new Error("EMPTY_MEETING")
    return items
  },
  ["card-shared-meeting-v2-csi15"],
  { revalidate: CARD_REVALIDATE_SECONDS }
)

const getSharedBoardIndex = unstable_cache(
  async (_asOf: string) => {
    const result = await loadBoardMeetingIndex()
    if (result.summaries.length === 0) {
      const snapshot = readBoardMeetingIndexSnapshot()
      if (snapshot.length > 0) return { summaries: snapshot, source: "database" as const }
      throw new Error("EMPTY_BOARD_INDEX")
    }
    return result
  },
  [BOARD_MEETING_INDEX_CACHE_TAG, "board-index-v5-snapshot-fallback"],
  { revalidate: BOARD_INDEX_REVALIDATE_SECONDS }
)

async function warmOpenRaces(races: UpcomingRace[]) {
  if (races.length === 0) return
  const dates = [...new Set(races.map((race) => race.meetingDate).filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)))]
  const maps = await Promise.all(dates.map((date) => loadFrozenRaceSnapshotsForDate(date).catch(() => new Map())))
  const frozenById = new Map<string, FrozenRaceSnapshot>()
  for (const map of maps) {
    for (const [id, snapshot] of map) frozenById.set(id, snapshot)
  }
  const open: UpcomingRace[] = []
  for (const race of races) {
    const frozen = frozenById.get(race.id) ?? (races.length === 1 ? await loadFrozenRaceSnapshot(race.id).catch(() => null) : null)
    if (!canServeFrozenAnalysis(race, frozen)) open.push(race)
  }
  if (open.length > 0) await warmCourseHistory(open).catch(() => {})
}

/** ロック済みキャッシュへ、後から到着した最新オッズ・人気・払戻・結果だけを重ねる（印・スコアの analysis は固定維持）。 */
function mergeLiveOddsIntoPinned(pinned: RacePayload, liveRace: UpcomingRace): RacePayload {
  const byNumber = new Map(liveRace.horses.map((horse) => [horse.number, horse]))
  const byName = new Map(liveRace.horses.map((horse) => [horse.name, horse]))
  let changed = false
  const horses = pinned.race.horses.map((horse) => {
    const next = (horse.number > 0 ? byNumber.get(horse.number) : undefined) ?? byName.get(horse.name)
    if (!next) return horse
    const winOdds = next.winOdds > 0 ? next.winOdds : horse.winOdds
    const popularity = next.popularity > 0 ? next.popularity : horse.popularity
    if (winOdds === horse.winOdds && popularity === horse.popularity && next.scratched === horse.scratched) return horse
    changed = true
    return { ...horse, winOdds, popularity, scratched: next.scratched }
  })
  const payouts = liveRace.payouts && liveRace.payouts.length > 0 ? liveRace.payouts : pinned.race.payouts
  const results = liveRace.results && liveRace.results.length > 0 ? liveRace.results : pinned.race.results
  if (!changed && payouts === pinned.race.payouts && results === pinned.race.results) return pinned
  return {
    ...pinned,
    race: {
      ...pinned.race,
      horses,
      payouts,
      results,
    },
  }
}

function finishDisplayedRace(payload: RacePayload): RacePayload {
  if (!isOpenMeetingDate(payload.race.meetingDate)) return payload
  const pinned = sealedOpenRaces.get(payload.race.id)
  if (pinned) return mergeLiveOddsIntoPinned(pinned, payload.race)
  if (payload.analysis.lockStatus.locked) return payload
  if (isRacePastCutoff(payload.race)) return holdOpenRace(payload)
  return withLiveMarks(payload)
}

const statBoardCache = new Map<string, { at: number; signature: string; board: StatBoard }>()
const statBoardInflight = new Map<string, Promise<StatBoard>>()
const statBoardInputs = new Map<
  string,
  {
    race: UpcomingRace
    evaluated: RacePayload["analysis"]["evaluated"]
    ai: RaceAiPredictionBundle | null
    locked: RacePayload["analysis"]["lockedOddsByNumber"] | null
    marks: RacePayload["analysis"]["forecast"]["marks"]
  }
>()

const readSharedStatBoard = unstable_cache(
  async (raceId: string, bucket: string, signature: string) => {
    const input = statBoardInputs.get(`${raceId}|${bucket}|${signature}`)
    if (!input) throw new Error("STAT_INPUT_MISS")
    return loadStatBoardForRace(input.race, input.evaluated, input.ai, input.locked ?? null, input.marks)
  },
  ["card-stat-board-shared-v2-baseline-ready"],
  { revalidate: CARD_REVALIDATE_SECONDS }
)
const IMMUTABLE_CACHE_MAX = 500
const immutableSnapshotCache = new Map<string, RacePayload>()
const immutableStatBoardCache = new Map<string, StatBoard>()

function hasConfirmedRaceResult(race: UpcomingRace) {
  return Boolean((race.payouts && race.payouts.length > 0) || (race.results && race.results.length > 0))
}

function isImmutableRace(payload: RacePayload, asOf = todayInTokyo()) {
  return payload.analysis.lockStatus.locked || payload.race.meetingDate < asOf
}

function isFullyImmutableSnapshot(payload: RacePayload, asOf = todayInTokyo()) {
  return hasConfirmedRaceResult(payload.race) && (payload.race.meetingDate < asOf || payload.analysis.lockStatus.locked)
}

function isStatBoardRealReady(board: StatBoard | null | undefined): boolean {
  if (!isStatBoardBaselineReady(board)) return false
  if (board?.baseline?.source === "skipped") return true
  const races = board?.baseline?.races
  return typeof races === "number" && Number.isFinite(races) && races > 0
}

function isCompleteDisplayPack(payload: RacePayload) {
  return (
    Boolean(payload.race?.id) &&
    Boolean(payload.analysis?.forecast) &&
    (payload.analysis.evaluated?.length ?? 0) > 0 &&
    isStatBoardRealReady(payload.statBoard ?? null) &&
    isCompletePackPayload(payload)
  )
}

function isSealedCompletePack(payload: RacePayload, asOf = todayInTokyo()) {
  if (!isCompleteDisplayPack(payload)) return false
  return (
    payload.analysis.lockStatus.locked ||
    hasConfirmedRaceResult(payload.race) ||
    payload.race.meetingDate < asOf
  )
}

const completePackWritten = new Set<string>()

function persistCompletePack(payload: RacePayload, force = false) {
  if (transientSealedRaceIds.has(payload.race.id)) return
  if (!isSealedCompletePack(payload)) return
  saveImmutableSnapshot(payload)
  if (!force && completePackWritten.has(payload.race.id)) return
  completePackWritten.add(payload.race.id)
  void writeCompletePackEntries([{ raceId: payload.race.id, payload }]).catch(() => {})
}

function asRacePayload(value: unknown): RacePayload | null {
  if (!value || typeof value !== "object") return null
  const payload = value as RacePayload
  if (!payload.race?.id || !payload.analysis) return null
  if (!isCompleteDisplayPack(payload)) return null
  return payload
}

const PACK_READ_TIMEOUT_MS = 2_000

const readSharedCompletePack = unstable_cache(
  async (raceId: string) => {
    const row = await readCompletePackEntry(raceId)
    if (!row || !isCompletePackPayload(row.payload)) throw new Error("PACK_MISS")
    return row.payload
  },
  ["card-complete-pack-v1"],
  { revalidate: 3600 }
)

async function readSealedCompletePackFast(raceId: string): Promise<RacePayload | null> {
  const remembered = asRacePayload(readCompletePackMemory(raceId))
  if (remembered && isSealedCompletePack(remembered)) {
    const accepted = await acceptCachedRacePayload(raceId, remembered)
    if (accepted) return accepted
  }
  try {
    const raw = await Promise.race([
      readSharedCompletePack(raceId),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), PACK_READ_TIMEOUT_MS)),
    ])
    const payload = asRacePayload(raw)
    if (!payload || payload.race.id !== raceId || !isSealedCompletePack(payload)) return null
    const accepted = await acceptCachedRacePayload(raceId, payload)
    return accepted
  } catch {
    return null
  }
}

async function restoreMeetingFromCompletePacks(date: string, venue: string): Promise<RacePayload[] | null> {
  const [rawRaces, packs] = await Promise.all([
    loadUpcomingVenueRacesRaw(date, venue),
    readCompletePacksForDate(date).catch(() => []),
  ])
  if (rawRaces.length === 0) return null
  const byId = new Map(packs.map((row) => [row.id, row.payload]))
  const items: RacePayload[] = []
  for (const race of rawRaces) {
    const payload = asRacePayload(byId.get(race.id))
    if (!payload || payload.race.id !== race.id || !isSealedCompletePack(payload)) return null
    const accepted = await acceptCachedRacePayload(race.id, payload)
    if (!accepted) return null
    if (hasConfirmedRaceResult(race) && !hasConfirmedRaceResult(accepted.race)) {
      const mergedPack = mergeLiveOddsIntoPinned(accepted, race)
      rememberRace(mergedPack)
      persistCompletePack(mergedPack, true)
      items.push(mergedPack)
      continue
    }
    items.push(accepted)
  }
  return items
}

function hasAllRaceBodyWeights(race: UpcomingRace | null | undefined): boolean {
  if (!race || !Array.isArray(race.horses) || race.horses.length === 0) return false
  const runners = race.horses.filter((horse) => !horse.scratched)
  return runners.length > 0 && runners.every((horse) => horse.bodyWeight !== null)
}

function unlockedRaceCacheControl(
  lockStatus: { locked?: boolean; lockCutoffAt?: string | null } | null | undefined,
  defaultHeader: string,
  nowMs = Date.now()
): string {
  if (!lockStatus || lockStatus.locked === true || !lockStatus.lockCutoffAt) return defaultHeader
  const cutoffMs = Date.parse(lockStatus.lockCutoffAt)
  if (!Number.isFinite(cutoffMs)) return defaultHeader
  const remainSec = Math.floor((cutoffMs - nowMs) / 1000)
  if (remainSec <= 0) return CACHE_NO_STORE
  if (remainSec < 60) {
    return `public, max-age=0, s-maxage=${remainSec}, stale-while-revalidate=0`
  }
  return defaultHeader
}

function raceCacheControl(payload: { race?: UpcomingRace | null; analysis?: ComputedRaceAnalysis | null } | null | undefined) {
  if (!payload?.race || !payload.analysis) return EDGE_CACHE_UNCONFIRMED
  const lockedOrPast = payload.analysis.lockStatus.locked || payload.race.meetingDate < todayInTokyo()
  if (lockedOrPast && hasAllRaceBodyWeights(payload.race) && hasConfirmedRaceResult(payload.race)) {
    return EDGE_CACHE_LOCKED
  }
  return payload.analysis.lockStatus.locked
    ? EDGE_CACHE_UNCONFIRMED
    : unlockedRaceCacheControl(payload.analysis.lockStatus, EDGE_CACHE_UNCONFIRMED)
}

function saveImmutableSnapshot(payload: RacePayload) {
  if (!isStatBoardRealReady(payload.statBoard ?? null)) return
  if (!isSealedCompletePack(payload) && !isFullyImmutableSnapshot(payload)) return
  if (immutableSnapshotCache.size >= IMMUTABLE_CACHE_MAX && !immutableSnapshotCache.has(payload.race.id)) {
    const firstKey = immutableSnapshotCache.keys().next().value
    if (firstKey) immutableSnapshotCache.delete(firstKey)
  }
  immutableSnapshotCache.set(payload.race.id, payload)
}

function saveImmutableStatBoard(raceId: string, board: StatBoard) {
  if (!isStatBoardRealReady(board)) return
  if (immutableStatBoardCache.size >= IMMUTABLE_CACHE_MAX && !immutableStatBoardCache.has(raceId)) {
    const firstKey = immutableStatBoardCache.keys().next().value
    if (firstKey) immutableStatBoardCache.delete(firstKey)
  }
  immutableStatBoardCache.set(raceId, board)
}

function statBoardOddsSignature(
  race: RacePayload["race"],
  locked: RacePayload["analysis"]["lockedOddsByNumber"] | null,
  marks: RacePayload["analysis"]["forecast"]["marks"],
  ai: RaceAiPredictionBundle | null
) {
  const parts = race.horses
    .filter((horse) => !horse.scratched)
    .map((horse) => {
      const lk = locked?.[horseIdentityKey(horse)]
      const resolved = resolveEffectiveOdds({
        liveWinOdds: horse.winOdds,
        livePopularity: horse.popularity,
        lockedWinOdds: lk?.winOdds,
        lockedPopularity: lk?.popularity,
        isLocked: Boolean(locked),
      })
      return `${horse.number}:${resolved.popularity}:${resolved.winOdds}`
    })
  const markSig = marksSignature(marks)
  const aiPredictedAt = raceAiPredictedAtMs(ai)
  return `${locked ? "L" : "U"}|${parts.join(",")}|M:${markSig}|A:${aiPredictedAt}`
}

function loadCachedStatBoard(
  race: RacePayload["race"],
  evaluated: RacePayload["analysis"]["evaluated"],
  ai: RaceAiPredictionBundle | null,
  locked: RacePayload["analysis"]["lockedOddsByNumber"] | null,
  marks: RacePayload["analysis"]["forecast"]["marks"]
) {
  const isImmutable = Boolean(locked) || race.meetingDate < todayInTokyo()
  const signature = statBoardOddsSignature(race, locked, marks, ai)
  if (isImmutable) {
    const pinnedBoard = immutableStatBoardCache.get(race.id)
    if (
      pinnedBoard &&
      isStatBoardBaselineReady(pinnedBoard) &&
      isStatBoardConsistentWithMarks(pinnedBoard, marks, exemptAxisNumbersOf(evaluated))
    ) {
      return Promise.resolve(pinnedBoard)
    }
  }
  const hit = statBoardCache.get(race.id)
  if (
    hit &&
    isStatBoardBaselineReady(hit.board) &&
    hit.signature === signature &&
    (isImmutable || Date.now() - hit.at < CARD_REVALIDATE_SECONDS * 1000)
  ) {
    if (isImmutable) saveImmutableStatBoard(race.id, hit.board)
    return Promise.resolve(hit.board)
  }
  const bucket = isImmutable ? "locked" : String(Math.floor(Date.now() / (CARD_REVALIDATE_SECONDS * 1000)))
  const inflightKey = `${race.id}|${bucket}|${signature}`
  const pending = statBoardInflight.get(inflightKey)
  if (pending) return pending
  statBoardInputs.set(inflightKey, { race, evaluated, ai, locked: locked ?? null, marks })
  const task = readSharedStatBoard(race.id, bucket, signature)
    .catch((error) => {
      if (!errorText(error).includes("STAT_INPUT_MISS")) throw error
      return loadStatBoardForRace(race, evaluated, ai, locked ?? null, marks)
    })
    .then((board) => {
      if (isStatBoardRealReady(board)) {
        statBoardCache.set(race.id, { at: Date.now(), signature, board })
        if (isImmutable) saveImmutableStatBoard(race.id, board)
      }
      return board
    })
    .finally(() => {
      statBoardInputs.delete(inflightKey)
      if (statBoardInflight.get(inflightKey) === task) statBoardInflight.delete(inflightKey)
    })
  statBoardInflight.set(inflightKey, task)
  return task
}

function buildEvalSnapByKey(evaluated: RacePayload["analysis"]["evaluated"]): Parameters<typeof buildStatBoard>[1] {
  const evalByKey: Parameters<typeof buildStatBoard>[1] = {}
  for (const row of evaluated) {
    const snap = {
      score: row.evaluation.score,
      rank: row.evaluation.rank,
      isTopJockeyAxisBoost: Boolean(row.evaluation.target5?.isTopJockeyAxisBoost),
      lowRoiCount: row.evaluation.lowRoiCount ?? 0,
      highRoiCount: row.evaluation.highRoiCount ?? 0,
      goodFactorCount: row.evaluation.goodFactorCount ?? 0,
      modalHotCount: row.evaluation.modal15?.hotCount,
      modalColdCount: row.evaluation.modal15?.coldCount,
      modalColdAxes: extractColdAxes(row.evaluation),
      modalCourseHotCount: extractCourseHotCount(row.evaluation),
      pureModalScore: row.evaluation.modal15?.pureScore,
      pedigreeTurf: row.evaluation.pedigreeTurf,
      cushionPedigree: row.evaluation.cushionPedigree,
      firstTimeTreasure: row.evaluation.firstTimeTreasure,
      speedIndexTreasure: row.evaluation.speedIndexTreasure,
      heavyTurfPci: row.evaluation.heavyTurfPci,
      paceTreasure: row.evaluation.paceTreasure,
      reboundFrontRunner: row.evaluation.reboundFrontRunner,
      gradedPaceTreasure: row.evaluation.gradedPaceTreasure,
      dirtOuterDebut: row.evaluation.dirtOuterDebut,
      cautionRescue: buildCautionRescueContext(row.evaluation),
    }
    if (row.horseNumber > 0) evalByKey[String(row.horseNumber)] = snap
    if (row.horseName) evalByKey[`name:${row.horseName.trim()}`] = snap
  }
  return evalByKey
}

function exemptAxisNumbersOf(evaluated: RacePayload["analysis"]["evaluated"]): Set<number> {
  const exempt = new Set<number>()
  for (const row of evaluated) {
    if (row.horseNumber <= 0) continue
    if (row.evaluation.lowRoi || row.evaluation.jockeyGateDanger) {
      exempt.add(row.horseNumber)
    }
  }
  return exempt
}

function ensureConsistentStatBoard(payload: RacePayload): RacePayload {
  const board = payload.statBoard
  if (!board) return payload
  const marks = payload.analysis?.forecast?.marks ?? []
  const exempt = exemptAxisNumbersOf(payload.analysis?.evaluated ?? [])
  const reconciled = reconcileStatBoardWithMarks(
    board,
    payload.race,
    buildEvalSnapByKey(payload.analysis?.evaluated ?? []),
    payload.analysis?.aiPrediction ?? payload.aiPrediction ?? null,
    marks,
    exempt
  )
  return reconciled === board ? payload : { ...payload, statBoard: reconciled }
}

function hasTrainingMetaEntries(meta: Record<string, unknown> | null | undefined): boolean {
  if (!meta || typeof meta !== "object") return false
  const byNum = meta.trainingByHorse
  if (byNum && typeof byNum === "object" && !Array.isArray(byNum) && Object.keys(byNum).length > 0) return true
  const byName = meta.trainingByHorseName
  if (byName && typeof byName === "object" && !Array.isArray(byName) && Object.keys(byName).length > 0) return true
  return false
}

/** 保存済みスナップショットや旧キャッシュに調教メタデータが欠けている場合、同梱推論データの調教フィールドのみ非破壊で補完する。 */
function mergeBundledTrainingIntoAi(
  raceId: string,
  ai: RaceAiPredictionBundle | null | undefined
): RaceAiPredictionBundle | null {
  if (!raceId) return ai ?? null
  if (hasTrainingMetaEntries(ai?.racePrediction?.metadata)) return ai ?? null
  const bundled = readBundledAiPredictionForRace(raceId, { includeModels: false })
  const bundledMeta = bundled?.racePrediction?.metadata
  if (!bundled?.racePrediction || !hasTrainingMetaEntries(bundledMeta)) return ai ?? null
  const trainingPatch: Record<string, unknown> = {}
  if (bundledMeta?.trainingByHorse && typeof bundledMeta.trainingByHorse === "object") {
    trainingPatch.trainingByHorse = bundledMeta.trainingByHorse
  }
  if (bundledMeta?.trainingByHorseName && typeof bundledMeta.trainingByHorseName === "object") {
    trainingPatch.trainingByHorseName = bundledMeta.trainingByHorseName
  }
  if (!ai) {
    return {
      racePrediction: {
        ...bundled.racePrediction,
        metadata: trainingPatch,
      },
      horses: [],
      models: [],
      source: bundled.source,
    }
  }
  if (!ai.racePrediction) {
    return {
      ...ai,
      racePrediction: {
        ...bundled.racePrediction,
        metadata: trainingPatch,
      },
    }
  }
  return {
    ...ai,
    racePrediction: {
      ...ai.racePrediction,
      metadata: {
        ...ai.racePrediction.metadata,
        ...trainingPatch,
      },
    },
  }
}

/** レース1件の返却形。基準指数・バッジ付き statBoard が揃うまで partial=true とし、後出し描画を防ぐ。 */
function fastRaceBody(payload: RacePayload) {
  const shown = finishDisplayedRace(payload)
  const enrichedAi = mergeBundledTrainingIntoAi(shown.race.id, shown.aiPrediction)
  const enrichedAnalysisAi = shown.analysis?.aiPrediction
    ? mergeBundledTrainingIntoAi(shown.race.id, shown.analysis.aiPrediction)
    : enrichedAi
  const enrichedAnalysis =
    shown.analysis && enrichedAnalysisAi !== shown.analysis.aiPrediction
      ? { ...shown.analysis, aiPrediction: enrichedAnalysisAi }
      : shown.analysis
  const cachedCandidate =
    shown.statBoard ??
    immutableStatBoardCache.get(shown.race.id) ??
    statBoardCache.get(shown.race.id)?.board ??
    null
  const cachedBoard = isStatBoardBaselineReady(cachedCandidate) ? cachedCandidate : null
  const hasAnalysis = Boolean(enrichedAnalysis?.forecast && enrichedAnalysis.evaluated?.length)
  const statReady = isStatBoardBaselineReady(cachedBoard)
  if (cachedBoard) {
    const safePayload = ensureConsistentStatBoard({
      race: shown.race,
      analysis: enrichedAnalysis,
      aiPrediction: enrichedAi,
      statBoard: cachedBoard,
    })
    return {
      race: safePayload.race,
      analysis: safePayload.analysis,
      aiPrediction: safePayload.aiPrediction,
      statBoard: safePayload.statBoard ?? cachedBoard,
      partial: !hasAnalysis || (!statReady && !safePayload.analysis.lockStatus.locked),
    }
  }
  return {
    race: shown.race,
    analysis: enrichedAnalysis,
    aiPrediction: enrichedAi,
    partial: !hasAnalysis || !enrichedAnalysis.lockStatus.locked,
  }
}

const STAT_BOARD_OVERLAY_TIMEOUT_MS = 25_000

function applySpeedIndexFromStatBoard(race: UpcomingRace, statBoard: StatBoard): UpcomingRace {
  let changed = false
  const horses = race.horses.map((horse) => {
    if (horse.scratched || (horse.prevSpeedIndex !== null && Number.isFinite(horse.prevSpeedIndex))) {
      return horse
    }
    const statHorse = statBoard.horses.find((item) =>
      horse.number > 0 ? item.number === horse.number : item.name.trim() === horse.name.trim()
    )
    if (
      statHorse?.prevSpeedIndex !== undefined &&
      statHorse.prevSpeedIndex !== null &&
      Number.isFinite(statHorse.prevSpeedIndex)
    ) {
      changed = true
      return { ...horse, prevSpeedIndex: Math.round(statHorse.prevSpeedIndex) }
    }
    return horse
  })
  return changed ? { ...race, horses } : race
}

async function overlayRacePayload(payload: RacePayload, skipLivePatch = false): Promise<RacePayload> {
  const immutableHit = immutableSnapshotCache.get(payload.race.id)
  if (immutableHit && isStatBoardBaselineReady(immutableHit.statBoard ?? null)) {
    persistCompletePack(immutableHit)
    return immutableHit
  }
  if (isSealedCompletePack(payload)) {
    persistCompletePack(payload)
    return payload
  }
  let base = payload
  if (
    isOpenMeetingDate(payload.race.meetingDate) &&
    !payload.analysis.lockStatus.locked &&
    isPreDrawRace(payload.race)
  ) {
    const fresh = await reloadUpcomingRaceDrawFromDatabase(payload.race.id)
    if (fresh && !isPreDrawRace(fresh)) {
      base = { ...payload, race: { ...payload.race, ...fresh, horses: fresh.horses, preDraw: fresh.preDraw } }
    }
  }
  let finished = base
  const skipPatch = skipLivePatch || isFullyImmutableSnapshot(base)
  if (skipPatch) {
    finished = finishDisplayedRace(base)
  } else {
    try {
      const patches = await withRaceDbTimeout(loadLiveRacePatches([base.race.id]), new Map())
      const patch = patches.get(base.race.id)
      const next = patch ? { ...base, race: applyLiveRacePatch(base.race, patch) } : base
      finished = finishDisplayedRace(next)
    } catch {
      finished = finishDisplayedRace(base)
    }
  }
  try {
    const locked = finished.analysis.lockStatus.locked ? (finished.analysis.lockedOddsByNumber ?? null) : null
    const ai = finished.analysis.aiPrediction ?? finished.aiPrediction
    const statTask = loadCachedStatBoard(
      finished.race,
      finished.analysis.evaluated,
      ai,
      locked,
      finished.analysis.forecast.marks
    )
    const statBoard = await Promise.race([
      statTask,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), STAT_BOARD_OVERLAY_TIMEOUT_MS)),
    ])
    if (statBoard && isStatBoardRealReady(statBoard)) {
      const raceWithSpeed = applySpeedIndexFromStatBoard(finished.race, statBoard)
      const lockedRace = finished.analysis.lockStatus.locked === true
      const badgesByKey: Record<string, readonly { id?: string; label: string }[]> = {}
      if (!lockedRace) {
        for (const horseView of statBoard.horses) {
          if (horseView.number > 0) badgesByKey[String(horseView.number)] = horseView.badges
          if (horseView.name) badgesByKey[`name:${horseView.name.trim()}`] = horseView.badges
        }
      }
      const nextEvaluated = lockedRace
        ? finished.analysis.evaluated
        : applyStatBadgesToEvaluated(raceWithSpeed, finished.analysis.evaluated, ai, badgesByKey)
      const updated: RacePayload = lockedRace
        ? {
            ...finished,
            race: raceWithSpeed,
          }
        : {
            ...finished,
            race: raceWithSpeed,
            analysis: {
              ...finished.analysis,
              evaluated: nextEvaluated,
            },
          }
      const withFinalMarks = lockedRace ? updated : withLiveMarks(updated)
      const finalMarks = withFinalMarks.analysis.forecast.marks
      const marksChanged = marksSignature(finalMarks) !== marksSignature(finished.analysis.forecast.marks)
      const needsFinalBoard =
        marksChanged ||
        !isStatBoardConsistentWithMarks(statBoard, finalMarks, exemptAxisNumbersOf(withFinalMarks.analysis.evaluated))
      let finalStatBoard = statBoard
      if (needsFinalBoard) {
        const rebuiltBoard = await Promise.race([
          loadCachedStatBoard(
            withFinalMarks.race,
            withFinalMarks.analysis.evaluated,
            ai,
            locked,
            finalMarks
          ),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), STAT_BOARD_OVERLAY_TIMEOUT_MS)),
        ]).catch(() => null)
        if (rebuiltBoard && isStatBoardRealReady(rebuiltBoard)) {
          finalStatBoard = rebuiltBoard
        }
      }
      const merged = ensureConsistentStatBoard({ ...withFinalMarks, statBoard: finalStatBoard })
      if (isImmutableRace(merged) && merged.statBoard) saveImmutableStatBoard(merged.race.id, merged.statBoard)
      saveImmutableSnapshot(merged)
      persistCompletePack(merged)
      return merged
    }
    void statTask.catch(() => {})
    return finished
  } catch {
    return finished
  }
}

async function overlayMeetingItems(items: RacePayload[]): Promise<RacePayload[]> {
  if (items.length === 0) return items
  const openMeeting = items.some((item) => isOpenMeetingDate(item.race.meetingDate))
  try {
    const patches = await loadLiveRacePatches(items.map((item) => item.race.id))
    const patched = items.map((item) => {
      const patch = patches.get(item.race.id)
      return patch ? { ...item, race: applyLiveRacePatch(item.race, patch) } : item
    })
    if (!openMeeting) return patched
    return patched.map((item) => finishDisplayedRace(item))
  } catch {
    return items
  }
}

function isRacePayload(value: unknown): value is RacePayload {
  if (!value || typeof value !== "object") return false
  const payload = value as RacePayload
  return Boolean(payload.race?.id && payload.analysis)
}

function cachedPreparedRace(raceId: string, rev: string) {
  return unstable_cache(
    async () => {
      const prepared = preparedRaces.get(`${rev}|${raceId}`)
      if (prepared) return prepared
      throw new Error("WARM_MISS")
    },
    ["card-warm-race-v2-csi15", raceId, rev],
    { revalidate: WARM_HOLD_SECONDS }
  )
}

function cachedPreparedSpotlight(rev: string) {
  return unstable_cache(
    async () => {
      if (preparedSpotlight?.rev === rev) return preparedSpotlight.value
      throw new Error("WARM_MISS")
    },
    ["card-warm-spotlight-v2-csi15", rev],
    { revalidate: WARM_HOLD_SECONDS }
  )
}

/** 同期直後に保存した評価・印・過去走。未保存や欠落は null で、従来の計算に任せる。 */
async function readWarmRace(raceId: string): Promise<RacePayload | null> {
  if (!RACE_ID.test(raceId)) return null
  const index = await readWarmIndex()
  if (!index) return null
  const known = Object.values(index.meetings).some((ids) => ids.includes(raceId))
  if (!known) return null
  try {
    const payload = await cachedPreparedRace(raceId, index.rev)()
    if (!isRacePayload(payload) || payload.race.id !== raceId) {
      await discardRaceCaches(raceId)
      return null
    }
    return await acceptCachedRacePayload(raceId, payload)
  } catch {
    return null
  }
}

async function readWarmMeeting(date: string, venue: string): Promise<RacePayload[] | null> {
  const index = await readWarmIndex()
  const ids = index?.meetings[meetingKey(date, venue)]
  if (!index || !ids || ids.length === 0) return null
  const settled = await Promise.all(
    ids.map(async (id) => {
      try {
        return await cachedPreparedRace(id, index.rev)()
      } catch {
        return null
      }
    })
  )
  const items = settled.filter(isRacePayload)
  if (items.length !== ids.length) return null
  const accepted: RacePayload[] = []
  for (const item of items) {
    const ok = await acceptCachedRacePayload(item.race.id, item)
    if (!ok) return null
    accepted.push(ok)
  }
  return accepted
}

async function restoreMeetingFromCardCache(date: string, venue: string): Promise<{ items: RacePayload[]; stale: boolean } | null> {
  const [rawRaces, saved, frozenMap] = await Promise.all([
    loadUpcomingVenueRacesRaw(date, venue),
    readCardCacheMeeting(date, venue),
    loadFrozenRaceSnapshotsForDate(date).catch(() => new Map<string, FrozenRaceSnapshot>()),
  ])
  if (rawRaces.length === 0) return null
  const byId = new Map(saved.map((row) => [row.id, row]))
  const asOf = todayInTokyo()
  const items: RacePayload[] = []
  let stale = false
  for (const race of rawRaces) {
    const frozen = frozenMap.get(race.id) ?? null
    if (canServeFrozenAnalysis(race, frozen)) {
      items.push(frozenRacePayload(race, asOf, frozen))
      continue
    }
    const row = byId.get(race.id)
    if (!row || !isRacePayload(row.payload) || row.payload.race.id !== race.id) return null
    const accepted = await acceptCachedRacePayload(race.id, row.payload)
    if (!accepted) return null
    if (Date.now() - row.at >= CARD_REVALIDATE_SECONDS * 1000) stale = true
    items.push(accepted)
  }
  return { items, stale }
}

async function readWarmSpotlight(): Promise<WarmSpotlight | null> {
  const index = await readWarmIndex()
  if (!index?.spotlight) return null
  try {
    const value = await cachedPreparedSpotlight(index.rev)()
    if (!value || !Array.isArray(value.body?.days) || !Array.isArray(value.races)) return null
    return value
  } catch {
    return null
  }
}

/** 事前ウォームの注目馬が「オッズ待機・0件」の古い下書きのときは使わず、当日分を再計算する。 */
function warmSpotlightReadyForServe(body: SpotlightBody): boolean {
  if (body.oddsPending) return false
  for (const day of body.days) {
    if (day.date < SERVICE_START) continue
    if (day.oddsPending) return false
    if (!isHybridTop10Complete(day.picks)) return false
  }
  return body.days.some((day) => day.date >= SERVICE_START)
}

/** 注目馬の順位は事前計算のまま、確定着順と払戻だけを最新行で重ねる。 */
async function overlayWarmSpotlight(value: WarmSpotlight) {
  try {
    const patches = await loadLiveRacePatches(value.races.map((race) => race.id))
    return {
      ...value.body,
      days: value.body.days.map((day) => ({
        ...day,
        picks: attachConfirmedToTop10Picks(
          day.date,
          day.picks,
          value.races
            .filter((race) => race.date === day.date)
            .map((race) => {
              const patch = patches.get(race.id)
              return {
                venue: race.venue,
                raceNo: race.raceNo,
                payouts: patch?.hasPayouts ? patch.payouts : null,
                results: patch?.hasPayouts ? patch.results : null,
              }
            })
        ),
      })),
    }
  } catch {
    return value.body
  }
}

function warmupAuthorized(request: Request) {
  const expected = configuredPassword()
  if (!expected) return false
  const header = (request.headers.get("x-warmup-key") ?? "").trim()
  const left = Buffer.from(header)
  const right = Buffer.from(expected)
  if (left.length === 0 || left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

function warmupError(error: string, status: number) {
  return Response.json(
    { error },
    { status, headers: { "Cache-Control": CACHE_NO_STORE, "Content-Type": "application/json; charset=utf-8" } }
  )
}

function warmupJson(body: unknown) {
  return Response.json(body, {
    headers: { "Cache-Control": CACHE_NO_STORE, "Content-Type": "application/json; charset=utf-8" },
  })
}

const LAST_GOOD_BOARD_TTL_MS = 10 * 60 * 1000
const lastGoodBoardCache = new Map<string, { at: number; data: Awaited<ReturnType<typeof buildBoardPayload>> }>()

function revalidateRaceInBackground(raceId: string) {
  if (!RACE_ID.test(raceId)) return
  const cached = computedRaceCache.get(raceId)
  if (!allowBackgroundRefresh(raceId.slice(0, 10))) return
  if (cached?.data.analysis.lockStatus.locked || sealedOpenRaces.has(raceId)) return
  if (raceRefreshInflight.has(raceId)) return
  const task = (async () => {
    try {
      const asOf = todayInTokyo()
      const raw = await loadUpcomingRaceRaw(raceId)
      if (!raw) return
      const frozen = await loadFrozenRaceSnapshot(raw.id).catch(() => null)
      if (canServeFrozenAnalysis(raw, frozen)) return
      try {
        publishRace(await getSharedRace(raceId, asOf))
        return
      } catch (error) {
        if (errorText(error).includes("EMPTY_RACE")) return
      }
      if (heavyInputsFresh(raw)) {
        try {
          rememberRace(await getCachedRace(raceId, asOf))
          return
        } catch (error) {
          if (!errorText(error).includes("HEAVY_MISS")) return
        }
      }
      await warmOpenRaces([raw])
      publishRace(await computeSingleRacePayload(raw, asOf, frozen))
    } catch {
      // 表示中のキャッシュは残す
    }
  })().finally(() => {
    if (raceRefreshInflight.get(raceId) === task) raceRefreshInflight.delete(raceId)
  })
  raceRefreshInflight.set(raceId, task)
}

function revalidateMeetingInBackground(date: string, venue: string) {
  const cacheKey = `${date}|${venue}`
  if (!allowBackgroundRefresh(date)) return
  if (meetingRefreshInflight.has(cacheKey)) return
  const task = (async () => {
    const asOf = todayInTokyo()
    try {
      try {
        const shared = await getSharedMeeting(date, venue, asOf)
        if (shared.length > 0) {
          computedMeetingCache.set(cacheKey, { at: Date.now(), items: shared })
          publishRaces(shared)
        }
        return
      } catch (error) {
        if (errorText(error).includes("EMPTY_MEETING")) return
      }
      const rawRaces = await loadUpcomingVenueRacesRaw(date, venue)
      if (rawRaces.length === 0) return
      const heavyReady = rawRaces.every((race) => heavyInputsFresh(race) || sealedOpenRaces.has(race.id))
      if (heavyReady) {
        const items = await getCachedMeeting(date, venue, asOf)
        if (items.length > 0) computedMeetingCache.set(cacheKey, { at: Date.now(), items })
        return
      }
      await warmOpenRaces(rawRaces)
      const items = await buildMeetingItems(date, venue, asOf, true)
      if (items.length > 0) {
        computedMeetingCache.set(cacheKey, { at: Date.now(), items })
        publishRaces(items)
      }
    } catch {
      // 表示中のキャッシュは残す
    }
  })().finally(() => {
    if (meetingRefreshInflight.get(cacheKey) === task) meetingRefreshInflight.delete(cacheKey)
  })
  meetingRefreshInflight.set(cacheKey, task)
}

const FAST_RACE_WARM_WAIT_MS = 300
const FAST_RACE_DB_FALLBACK_TIMEOUT_MS = 2_500
const FAST_RACE_TOTAL_TIMEOUT_MS = 5_000
const FAST_LIVE_PATCH_TIMEOUT_MS = 1_500
const STAT_DB_RAW_TIMEOUT_MS = 4_000
const STAT_ENDPOINT_TIMEOUT_MS = 25_000

/** fast=1 全体がタイムアウトした際の即時フォールバック応答（同梱スナップショット＋確定ロック優先＋同梱AI予測） */
function buildFastRaceFallbackBody(raceId: string) {
  const fallbackRaw = readFastRaceCardSnapshotFallback(raceId)
  if (!fallbackRaw) return { race: null, analysis: null, aiPrediction: null }
  const race = { ...fallbackRaw, horseCount: fallbackRaw.horses.length }
  const bundledFrozen = readBundledFrozenRaceSnapshot(raceId)
  if (canServeFrozenAnalysis(race, bundledFrozen)) {
    return fastRaceBody(frozenRacePayload(race, todayInTokyo(), bundledFrozen))
  }
  const bundledAi = readBundledAiPredictionForRace(raceId, { includeModels: false })
  const usableAi = raceAiBundleHasUsableProbs(bundledAi) ? bundledAi : null
  const hasConfirmedResult = Boolean((race.payouts && race.payouts.length > 0) || (race.results && race.results.length > 0))
  const lockStatus = isPreDrawRace(race)
    ? {
        locked: false,
        pastCutoff: false,
        hasVerifiedSnapshot: false,
        lockCutoffAt: null,
        timestampAt: null,
        timeLabel: "",
        statusText: "枠順確定前（AI暫定評価）※金曜の枠順確定後に最終評価へ自動更新されます",
      }
    : buildRaceLockStatus({
        meetingDate: race.meetingDate,
        postTime: race.postTime,
        hasConfirmedResult,
        lockedFromDb: false,
        hasVerifiedSnapshot: false,
        lockedAt: null,
        updatedAt: null,
      })
  const analysis: ComputedRaceAnalysis = {
    evaluated: [],
    diagnosis: { level: "本命戦", comment: "" },
    forecast: { marks: [], commentary: "", tickets: [], best: "単勝", plan: "", basis: "" },
    referenceCount: 0,
    lockStatus,
    aiPrediction: usableAi,
    lockedOddsByNumber: null,
    alertsByNumber: null,
  }
  return { race, analysis, aiPrediction: usableAi, partial: true as const }
}

/** Supabase 無応答・タイムアウト時専用。確定ロック同梱データがあれば元の確定印・評価をそのまま返し、ロック通過後の未取得時は仮再計算を完全禁止する。 */
function buildFallbackStatPayload(raceId: string, asOf: string): RacePayload | null {
  const fallbackRace = readFastRaceCardSnapshotFallback(raceId)
  if (!fallbackRace) return null
  const bundledFrozen = readBundledFrozenRaceSnapshot(raceId)
  const hasBundledFrozen = canServeFrozenAnalysis(fallbackRace, bundledFrozen)
  // 確定ロック同梱データが無い場合（未ロック時のタイムアウト含む）は scoreEntries=[] での仮印生成を完全遮断する。
  if (!hasBundledFrozen) {
    return null
  }
  const bundledAi = readBundledAiPredictionForRace(raceId, { includeModels: false })
  const usableAi =
    (bundledFrozen?.analysis?.aiPrediction && raceAiBundleHasUsableProbs(bundledFrozen.analysis.aiPrediction)
      ? bundledFrozen.analysis.aiPrediction
      : null) ?? (raceAiBundleHasUsableProbs(bundledAi) ? bundledAi : null)
  const analysis = hasBundledFrozen
    ? computeRaceAnalysis(fallbackRace, [], asOf, usableAi, bundledFrozen)
    : computeRaceAnalysis(fallbackRace, [], asOf, usableAi, null)
  const evalByKey = buildEvalSnapByKey(analysis.evaluated)
  const initialStatBoard = buildStatBoard(
    fallbackRace,
    evalByKey,
    usableAi,
    emptyMaterials(),
    analysis.forecast.marks
  )
  const raceWithSpeed = applySpeedIndexFromStatBoard(fallbackRace, initialStatBoard)
  const badgesByKey: Record<string, readonly { id?: string; label: string }[]> = {}
  for (const horseView of initialStatBoard.horses) {
    if (horseView.number > 0) badgesByKey[String(horseView.number)] = horseView.badges
    if (horseView.name) badgesByKey[`name:${horseView.name.trim()}`] = horseView.badges
  }
  const nextEvaluated = analysis.lockStatus.locked
    ? analysis.evaluated
    : applyStatBadgesToEvaluated(raceWithSpeed, analysis.evaluated, usableAi, badgesByKey)
  const updated: RacePayload = {
    race: raceWithSpeed,
    analysis: {
      ...analysis,
      evaluated: nextEvaluated,
    },
    aiPrediction: usableAi,
    statBoard: initialStatBoard,
  }
  const withFinalMarks = updated.analysis.lockStatus.locked ? updated : withLiveMarks(updated)
  const finalStatBoard = buildStatBoard(
    withFinalMarks.race,
    buildEvalSnapByKey(withFinalMarks.analysis.evaluated),
    usableAi,
    emptyMaterials(),
    withFinalMarks.analysis.forecast.marks
  )
  return ensureConsistentStatBoard({ ...withFinalMarks, statBoard: finalStatBoard })
}

function withTimeoutFallback<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(fallback)
      }
    )
  })
}

/** ウォームインデックス経由の保存済みペイロード（fast=1 では短タイムアウトで同時取得のみ）。 */
async function warmPreparedPayload(raceId: string): Promise<RacePayload | null> {
  try {
    const index = await Promise.race([
      readWarmIndex(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), FAST_RACE_WARM_WAIT_MS)),
    ])
    if (!index) return null
    const known = Object.values(index.meetings).some((ids) => ids.includes(raceId))
    if (!known) return null
    const payload = await Promise.race([
      cachedPreparedRace(raceId, index.rev)(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), FAST_RACE_WARM_WAIT_MS)),
    ])
    if (isRacePayload(payload) && payload.race.id === raceId) {
      return await acceptCachedRacePayload(raceId, payload)
    }
    if (isRacePayload(payload)) await discardRaceCaches(raceId)
  } catch {
    /* ウォーム未取得時は次の経路へ */
  }
  return null
}

/**
 * キャッシュ未作成の初回表示用。過去走・騎手統計・馬フォームは読まず、
 * 出馬表・確定ロック・保存済みAI予測を同時に1往復で読む。確定ロックと再計算結果はここへ書かない。
 */
/** fast=1 専用。DBの出走表列とロック状態のみ。15軸・買い目・過去走集計は part=stat へ任せる。 */
async function buildFastRaceLeanFromDb(raceId: string) {
  const [leanRaw, aiPrediction, frozen] = await Promise.all([
    withTimeoutFallback(loadUpcomingRaceRawLean(raceId), FAST_RACE_DB_FALLBACK_TIMEOUT_MS, null),
    withTimeoutFallback(loadAiPredictionsForRace(raceId, { includeModels: false }), FAST_RACE_DB_FALLBACK_TIMEOUT_MS, null),
    withTimeoutFallback(
      loadFrozenRaceSnapshotWithBundled(raceId),
      FAST_RACE_DB_FALLBACK_TIMEOUT_MS,
      readBundledFrozenRaceSnapshot(raceId)
    ),
  ])
  const rawFromDb =
    leanRaw ??
    (await withTimeoutFallback(reloadUpcomingRaceDrawFromDatabase(raceId), FAST_RACE_DB_FALLBACK_TIMEOUT_MS, null)) ??
    (await withTimeoutFallback(loadUpcomingRaceRaw(raceId), FAST_RACE_DB_FALLBACK_TIMEOUT_MS, null))
  const raw = rawFromDb?.horses?.some((horse) => String(horse.name ?? "").trim() !== "")
    ? rawFromDb
    : readFastRaceCardSnapshotFallback(raceId)
  if (!raw?.horses?.some((horse) => String(horse.name ?? "").trim() !== "")) {
    return { race: null, analysis: null, aiPrediction: null }
  }
  const race = { ...raw, horseCount: raw.horses.length }
  if (canServeFrozenAnalysis(race, frozen)) {
    return fastRaceBody(frozenRacePayload(race, todayInTokyo(), frozen))
  }
  const fallbackAi = raceAiBundleHasUsableProbs(aiPrediction)
    ? aiPrediction
    : readBundledAiPredictionForRace(raceId, { includeModels: false })
  const usableAi = mergeBundledTrainingIntoAi(raceId, raceAiBundleHasUsableProbs(fallbackAi) ? fallbackAi : null)
  const hasConfirmedResult = Boolean((race.payouts && race.payouts.length > 0) || (race.results && race.results.length > 0))
  const lockStatus = isPreDrawRace(race)
    ? {
        locked: false,
        pastCutoff: false,
        hasVerifiedSnapshot: false,
        lockCutoffAt: null,
        timestampAt: null,
        timeLabel: "",
        statusText: "枠順確定前（AI暫定評価）※金曜の枠順確定後に最終評価へ自動更新されます",
      }
    : buildRaceLockStatus({
        meetingDate: race.meetingDate,
        postTime: race.postTime,
        hasConfirmedResult,
        lockedFromDb: frozen?.locked === true,
        hasVerifiedSnapshot: Boolean(frozen),
        lockedAt: frozen?.locked ? frozen.lockedAt : null,
        updatedAt: frozen?.updatedAt ?? frozen?.frozenAt ?? null,
      })
  const analysis: ComputedRaceAnalysis = {
    evaluated: [],
    diagnosis: { level: "本命戦", comment: "" },
    forecast: { marks: [], commentary: "", tickets: [], best: "単勝", plan: "", basis: "" },
    referenceCount: 0,
    lockStatus,
    aiPrediction: usableAi,
    lockedOddsByNumber: lockStatus.locked ? (frozen?.analysis?.oddsByNumber ?? null) : null,
    alertsByNumber: null,
  }
  return { race, analysis, aiPrediction: usableAi, partial: true as const }
}

async function attachLiveRaceFields<
  T extends { race: UpcomingRace | null; analysis?: ComputedRaceAnalysis | null },
>(body: T): Promise<T> {
  if (!body.race) return body
  try {
    let race = body.race
    const locked = Boolean(body.analysis?.lockStatus?.locked)
    if (isOpenMeetingDate(race.meetingDate) && !locked && isPreDrawRace(race)) {
      const fresh = await withTimeoutFallback(reloadUpcomingRaceDrawFromDatabase(race.id), FAST_LIVE_PATCH_TIMEOUT_MS, null)
      if (fresh && !isPreDrawRace(fresh)) {
        race = { ...race, ...fresh, horses: fresh.horses, preDraw: fresh.preDraw }
      }
    }
    const patches = await withTimeoutFallback(loadLiveRacePatches([race.id]), FAST_LIVE_PATCH_TIMEOUT_MS, new Map())
    const patch = patches.get(race.id)
    let merged = patch ? applyLiveRacePatch(race, patch) : race
    if (isOpenMeetingDate(merged.meetingDate) && !locked && isPreDrawRace(merged)) {
      const retry = await withTimeoutFallback(reloadUpcomingRaceDrawFromDatabase(merged.id), FAST_LIVE_PATCH_TIMEOUT_MS, null)
      if (retry && !isPreDrawRace(retry)) {
        merged = { ...merged, ...retry, horses: retry.horses, preDraw: retry.preDraw }
        if (patch) merged = applyLiveRacePatch(merged, patch)
      }
    }
    if (merged === body.race) return body
    return { ...body, race: merged }
  } catch {
    return body
  }
}

async function buildRacePartJson(payload: RacePayload) {
  const published = publishRace(payload)
  if (isSealedCompletePack(published)) {
    if (hasConfirmedRaceResult(published.race)) {
      persistCompletePack(published)
      return fastRaceBody(published)
    }
    const patched = await attachLiveRaceFields(published)
    if (hasConfirmedRaceResult(patched.race)) {
      rememberRace(patched)
      persistCompletePack(patched, true)
    } else {
      persistCompletePack(patched)
    }
    return fastRaceBody(patched)
  }
  const overlaid = await overlayRacePayload(published, isFullyImmutableSnapshot(published))
  persistCompletePack(overlaid, hasConfirmedRaceResult(overlaid.race))
  return fastRaceBody(overlaid)
}

async function buildFastRaceResponse(raceId: string) {
  if (!RACE_ID.test(raceId)) return { race: null, analysis: null, aiPrediction: null }
  try {
    setFastRaceCardFetch(true)
    const liveTask = (async () => {
      const body = await buildFastRaceResponseInner(raceId)
      return await attachLiveRaceFields(body)
    })()
    const resolved = await withTimeoutFallback(liveTask, FAST_RACE_TOTAL_TIMEOUT_MS, null)
    if (resolved?.race) return resolved
    return buildFastRaceFallbackBody(raceId)
  } catch {
    return buildFastRaceFallbackBody(raceId)
  } finally {
    setFastRaceCardFetch(false)
  }
}

async function buildFastRaceResponseInner(raceId: string) {
  const immutable = immutableSnapshotCache.get(raceId)
  if (immutable && isCompleteDisplayPack(immutable)) {
    const acceptedImmutable = await acceptCachedRacePayload(raceId, immutable)
    if (acceptedImmutable) return fastRaceBody(acceptedImmutable)
  }
  const sealedPack = await readSealedCompletePackFast(raceId)
  if (sealedPack) {
    rememberRace(sealedPack)
    saveImmutableSnapshot(sealedPack)
    persistCompletePack(sealedPack)
    return fastRaceBody(sealedPack)
  }
  const cachedPayload = computedRaceCache.get(raceId)?.data ?? null
  if (cachedPayload) {
    const accepted = await acceptCachedRacePayload(raceId, cachedPayload)
    if (accepted) return fastRaceBody(accepted)
  }
  const warmPrepared = await Promise.race([
    warmPreparedPayload(raceId),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), FAST_RACE_WARM_WAIT_MS)),
  ])
  if (warmPrepared) {
    const acceptedWarm = await acceptCachedRacePayload(raceId, warmPrepared)
    if (acceptedWarm) return fastRaceBody(acceptedWarm)
  }
  return await buildFastRaceLeanFromDb(raceId)
}

function enforceBundledLockedTop10(body: SpotlightBody): SpotlightBody {
  let changed = false
  const days = body.days.map((day) => {
    const bundled = readBundledFrozenTop10(day.date)
    if (!bundled) return day
    const snapshotRaces = readFastRaceCardSnapshotsForDateFallback(day.date)
    const picks =
      snapshotRaces.length > 0
        ? attachConfirmedToTop10Picks(
            day.date,
            bundled.picks,
            snapshotRaces.map((race) => ({
              venue: race.venue,
              raceNo: race.raceNo,
              payouts: race.payouts ?? null,
              results: race.results ?? null,
              horses: race.horses,
            }))
          )
        : bundled.picks
    changed = true
    return {
      ...day,
      picks,
      locked: true as const,
      oddsPending: undefined,
    }
  })
  return changed ? { ...body, days } : body
}

const readSharedSpotlight = unstable_cache(
  async (asOf: string) => {
    void asOf
    const warm = await withTimeoutFallback(readWarmSpotlight(), 2_000, null)
    if (warm) {
      const overlaid = await withTimeoutFallback(overlayWarmSpotlight(warm), 2_000, warm.body)
      if (warmSpotlightReadyForServe(overlaid)) return enforceBundledLockedTop10(overlaid)
    }
    return enforceBundledLockedTop10(await cachedSpotlight())
  },
  ["card-spotlight-response-v4-locked-bundled"],
  { revalidate: CARD_REVALIDATE_SECONDS }
)

async function fetchRoiPayloadOnce() {
  const [body, planBundle] = await Promise.all([
    withTimeoutFallback(
      loadRoiRecords().catch(() => ({
        fromDate: ROI_STATS_START,
        top10Records: [],
        ticketRaces: [],
      })),
      10_000,
      {
        fromDate: ROI_STATS_START,
        top10Records: [],
        ticketRaces: [],
      }
    ),
    withTimeoutFallback(
      loadPlanRoiBundle().catch(() => ({ planRaces: [], gradedDetails: [] })),
      10_000,
      { planRaces: [], gradedDetails: [] }
    ),
  ])
  return { ...body, planRaces: planBundle.planRaces, gradedDetails: planBundle.gradedDetails }
}

const readSharedRoi = unstable_cache(
  async (asOf: string) => {
    void asOf
    const payload = await fetchRoiPayloadOnce()
    if (payload.top10Records.length === 0 || payload.planRaces.length === 0) {
      throw new Error("EMPTY_ROI_DATA")
    }
    return payload
  },
  ["card-roi-response-v4-20261226"],
  { revalidate: 60 }
)

export async function GET(request: Request) {
  try {
    return await withSuiteiEdgeCache(request, () => handleCardGet(request))
  } catch {
    return json({ race: null, analysis: null, aiPrediction: null, statBoard: null, error: "一時的な通信エラーが発生しました" }, CACHE_NO_STORE)
  }
}

async function handleCardGet(request: Request) {
  const url = new URL(request.url)
  const part = url.searchParams.get("part")

  if (part === "race" && url.searchParams.get("fast") === "1") {
    const raceId = url.searchParams.get("race") ?? ""
    try {
      const body = await buildFastRaceResponse(raceId)
      if (!body.race) {
        return json(body, CACHE_NO_STORE)
      }
      if ("partial" in body && body.partial === true) {
        return json(body, CACHE_NO_STORE)
      }
      const lockStatus = body.analysis && "lockStatus" in body.analysis ? body.analysis.lockStatus : null
      const locked = Boolean(lockStatus?.locked)
      const cacheControl = locked
        ? hasAllRaceBodyWeights(body.race) && hasConfirmedRaceResult(body.race)
          ? EDGE_CACHE_LOCKED
          : EDGE_CACHE_LIVE
        : unlockedRaceCacheControl(lockStatus, EDGE_CACHE_BOARD)
      return json(body, cacheControl)
    } catch {
      return json({ race: null, analysis: null, aiPrediction: null }, CACHE_NO_STORE)
    }
  }

  await connection()

  if (part === "stat") {
    const raceId = url.searchParams.get("race") ?? ""
    if (!RACE_ID.test(raceId)) {
      return json({ raceId, statBoard: null, locked: false }, CACHE_NO_STORE)
    }
    const immutable = immutableSnapshotCache.get(raceId)
    if (immutable?.statBoard && isStatBoardBaselineReady(immutable.statBoard)) {
      const safeImmutable = ensureConsistentStatBoard(immutable)
      return json(
        {
          raceId,
          statBoard: safeImmutable.statBoard ?? null,
          analysis: safeImmutable.analysis,
          locked: true,
        },
        EDGE_CACHE_LOCKED
      )
    }
    const sealedPack = await readSealedCompletePackFast(raceId)
    if (sealedPack?.statBoard && isStatBoardBaselineReady(sealedPack.statBoard)) {
      const safePack = ensureConsistentStatBoard(sealedPack)
      rememberRace(safePack)
      saveImmutableSnapshot(safePack)
      return json(
        {
          raceId,
          statBoard: safePack.statBoard ?? null,
          analysis: safePack.analysis,
          locked: true,
        },
        EDGE_CACHE_LOCKED
      )
    }
    const statTask = (async () => {
      const asOf = todayInTokyo()
      let base: RacePayload | null = computedRaceCache.get(raceId)?.data ?? null
      if (base) {
        base = await acceptCachedRacePayload(raceId, base)
      }
      if (!base) {
        const rawRace = await withTimeoutFallback(loadUpcomingRaceRaw(raceId), STAT_DB_RAW_TIMEOUT_MS, null)
        if (!rawRace) {
          const fallback = buildFallbackStatPayload(raceId, asOf)
          if (fallback) {
            return json(
              {
                raceId,
                statBoard: fallback.statBoard ?? null,
                analysis: fallback.analysis,
                locked: fallback.analysis.lockStatus.locked,
              },
              CACHE_NO_STORE
            )
          }
          return json(
            { raceId, statBoard: null, locked: false, retryable: true, error: LOCKED_RETRY_MESSAGE },
            CACHE_NO_STORE
          )
        }
        const frozen = await withRaceDbTimeout(
          loadFrozenRaceSnapshotWithBundled(raceId),
          readBundledFrozenRaceSnapshot(raceId)
        )
        if (canServeFrozenAnalysis(rawRace, frozen)) {
          base = rememberRace(frozenRacePayload(rawRace, asOf, frozen))
        } else if (!isOpenMeetingDate(rawRace.meetingDate) || isRacePastCutoff(rawRace)) {
          return json(
            { raceId, statBoard: null, locked: false, retryable: true, error: LOCKED_RETRY_MESSAGE },
            CACHE_NO_STORE
          )
        } else {
          try {
            base = await buildSingleRacePayloadFromRaw(rawRace, asOf)
          } catch (error) {
            if (errorText(error).includes("SCORE_ENTRIES_UNAVAILABLE")) {
              return json(
                { raceId, statBoard: null, locked: false, retryable: true, error: LOCKED_RETRY_MESSAGE },
                CACHE_NO_STORE
              )
            }
            throw error
          }
        }
      }
      const overlaid = await overlayRacePayload(base, isFullyImmutableSnapshot(base))
      const hasStat = isStatBoardRealReady(overlaid.statBoard ?? null)
      if (!hasStat) {
        const fallback = buildFallbackStatPayload(raceId, asOf)
        if (fallback) {
          return json(
            {
              raceId,
              statBoard: fallback.statBoard ?? null,
              analysis: fallback.analysis,
              locked: fallback.analysis.lockStatus.locked,
            },
            CACHE_NO_STORE
          )
        }
      }
      const safeOverlaid = ensureConsistentStatBoard(overlaid)
      const unlockedWithoutHistory =
        !safeOverlaid.analysis.lockStatus.locked && safeOverlaid.analysis.referenceCount <= 0
      if (unlockedWithoutHistory) {
        return json(
          { raceId, statBoard: null, locked: false, retryable: true, error: LOCKED_RETRY_MESSAGE },
          CACHE_NO_STORE
        )
      }
      const cacheHeader = hasStat ? raceCacheControl(safeOverlaid) : CACHE_NO_STORE
      return json(
        {
          raceId,
          statBoard: safeOverlaid.statBoard ?? null,
          analysis: safeOverlaid.analysis,
          locked: safeOverlaid.analysis.lockStatus.locked,
        },
        cacheHeader
      )
    })()
    const statTimeoutResult = await withTimeoutFallback(statTask, STAT_ENDPOINT_TIMEOUT_MS, null)
    if (statTimeoutResult) return statTimeoutResult
    const fallback = buildFallbackStatPayload(raceId, todayInTokyo())
    if (fallback) {
      return json(
        {
          raceId,
          statBoard: fallback.statBoard ?? null,
          analysis: fallback.analysis,
          locked: fallback.analysis.lockStatus.locked,
        },
        CACHE_NO_STORE
      )
    }
    return json({ raceId, statBoard: null, locked: false }, CACHE_NO_STORE)
  }

  if (part === "live") {
    const raceId = url.searchParams.get("race") ?? ""
    if (!RACE_ID.test(raceId)) return json({ raceId, patch: null }, EDGE_CACHE_UNCONFIRMED)
    const patches = await withTimeoutFallback(loadLiveRacePatches([raceId]).catch(() => new Map()), 3_000, new Map())
    const dbPatch = patches.get(raceId) ?? null
    if (dbPatch) {
      const hasConfirmedLive =
        dbPatch.hasPayouts &&
        Boolean((dbPatch.payouts && dbPatch.payouts.length > 0) || (dbPatch.results && dbPatch.results.length > 0))
      return json({ raceId, patch: dbPatch }, hasConfirmedLive ? EDGE_CACHE_LIVE : EDGE_CACHE_UNCONFIRMED)
    }
    const fallbackRace = readFastRaceCardSnapshotFallback(raceId)
    if (fallbackRace) {
      const hasPayouts = Boolean((fallbackRace.payouts && fallbackRace.payouts.length > 0) || (fallbackRace.results && fallbackRace.results.length > 0))
      const fallbackPatch = {
        horses: fallbackRace.horses.map((horse) => ({
          number: horse.number,
          name: horse.name,
          gate: horse.gate,
          winOdds: horse.winOdds,
          popularity: horse.popularity,
          bodyWeight: horse.bodyWeight,
          bodyWeightDiff: horse.bodyWeightDiff,
          scratched: horse.scratched,
        })),
        payouts: hasPayouts ? (fallbackRace.payouts ?? null) : null,
        results: hasPayouts ? (fallbackRace.results ?? null) : null,
        hasBodyWeight: fallbackRace.horses.some((h) => h.bodyWeight !== null),
        hasScratched: true,
        hasPayouts,
        hasTrack: Boolean(fallbackRace.trackCondition),
        trackCondition: fallbackRace.trackCondition ?? null,
        hasGoingTurf: Boolean(fallbackRace.goingTurf),
        goingTurf: fallbackRace.goingTurf ?? null,
        hasGoingDirt: Boolean(fallbackRace.goingDirt),
        goingDirt: fallbackRace.goingDirt ?? null,
        hasCushion: fallbackRace.cushionValue !== null,
        cushionValue: fallbackRace.cushionValue ?? null,
        hasMoisture: fallbackRace.moisture !== null,
        moisture: fallbackRace.moisture ?? null,
      }
      return json({ raceId, patch: fallbackPatch }, CACHE_NO_STORE)
    }
    return json({ raceId, patch: null }, CACHE_NO_STORE)
  }

  if (part === "race") {
    const raceId = url.searchParams.get("race") ?? ""
    const asOf = todayInTokyo()
    if (!RACE_ID.test(raceId)) {
      return json({ race: null, analysis: null, aiPrediction: null }, EDGE_CACHE_BOARD)
    }
    const sealedPack = await readSealedCompletePackFast(raceId)
    if (sealedPack) {
      rememberRace(sealedPack)
      saveImmutableSnapshot(sealedPack)
      const body = await buildRacePartJson(sealedPack)
      return json(
        body,
        hasAllRaceBodyWeights(body.race) && hasConfirmedRaceResult(body.race) ? EDGE_CACHE_LOCKED : EDGE_CACHE_LIVE
      )
    }
    const warm = await withTimeoutFallback(readWarmRace(raceId), 2_000, null)
    if (warm && openRaceCacheable(warm)) {
      const body = await buildRacePartJson(warm)
      const lockStatus = body.analysis && "lockStatus" in body.analysis ? body.analysis.lockStatus : null
      const locked = Boolean(lockStatus?.locked)
      return json(
        body,
        locked
          ? hasAllRaceBodyWeights(body.race) && hasConfirmedRaceResult(body.race)
            ? EDGE_CACHE_LOCKED
            : EDGE_CACHE_LIVE
          : unlockedRaceCacheControl(lockStatus, EDGE_CACHE_BOARD)
      )
    }
    const rawRace = await withTimeoutFallback(loadUpcomingRaceRaw(raceId), STAT_DB_RAW_TIMEOUT_MS, null)
    if (!rawRace) {
      const fallback = buildFallbackStatPayload(raceId, asOf)
      if (fallback) {
        return json(
          fastRaceBody(fallback),
          fallback.analysis.lockStatus.locked && hasConfirmedRaceResult(fallback.race)
            ? EDGE_CACHE_LOCKED
            : CACHE_NO_STORE
        )
      }
      return json(
        { race: null, analysis: null, aiPrediction: null, retryable: true, error: LOCKED_RETRY_MESSAGE },
        CACHE_NO_STORE
      )
    }
    let payload: RacePayload
    try {
      payload = await buildSingleRacePayloadFromRaw(rawRace, asOf)
    } catch (error) {
      if (errorText(error).includes("LOCKED_SNAPSHOT_UNAVAILABLE") || errorText(error).includes("SCORE_ENTRIES_UNAVAILABLE")) {
        return json(
          { race: null, analysis: null, aiPrediction: null, retryable: true, error: LOCKED_RETRY_MESSAGE },
          CACHE_NO_STORE
        )
      }
      throw error
    }
    const body = await buildRacePartJson(payload)
    const lockStatus = body.analysis && "lockStatus" in body.analysis ? body.analysis.lockStatus : null
    const locked = Boolean(lockStatus?.locked)
    const unlockedWithoutHistory = !locked && (body.analysis?.referenceCount ?? 0) <= 0
    const statReal = !("statBoard" in body) || !body.statBoard || isStatBoardRealReady(body.statBoard)
    const cacheHeader =
      unlockedWithoutHistory || !statReal || body.partial === true
        ? CACHE_NO_STORE
        : locked
          ? hasAllRaceBodyWeights(body.race) && hasConfirmedRaceResult(body.race)
            ? EDGE_CACHE_LOCKED
            : EDGE_CACHE_LIVE
          : unlockedRaceCacheControl(lockStatus, EDGE_CACHE_BOARD)
    return json(body, cacheHeader)
  }

  if (part === "meeting") {
    const date = url.searchParams.get("date") ?? ""
    const venue = url.searchParams.get("venue") ?? ""
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !venue) {
      return json({ items: [] })
    }
    const meetingCacheHeader = (items: RacePayload[]) =>
      items.length > 0 && items.every((item) => isFullyImmutableSnapshot(item)) ? EDGE_CACHE_LOCKED : EDGE_CACHE_LIVE
    const cacheKey = `${date}|${venue}`
    const hit = computedMeetingCache.get(cacheKey)
    if (hit && !hit.items.some((item) => needsLiveSeal(item)) && hit.items.every(hasScoreHistory)) {
      if (Date.now() - hit.at >= CARD_REVALIDATE_SECONDS * 1000) revalidateMeetingInBackground(date, venue)
      const overlaid = await overlayMeetingItems(hit.items)
      return json({ items: overlaid }, meetingCacheHeader(overlaid))
    }
    const packedMeeting = await restoreMeetingFromCompletePacks(date, venue).catch(() => null)
    if (packedMeeting && packedMeeting.length > 0 && packedMeeting.every((item) => isSealedCompletePack(item))) {
      const allConfirmed = packedMeeting.every((item) => hasConfirmedRaceResult(item.race))
      const resolvedMeeting = allConfirmed ? packedMeeting : await overlayMeetingItems(packedMeeting)
      if (!allConfirmed) {
        for (const item of resolvedMeeting) {
          if (hasConfirmedRaceResult(item.race)) persistCompletePack(item, true)
        }
      }
      computedMeetingCache.set(cacheKey, { at: Date.now(), items: resolvedMeeting })
      return json({ items: resolvedMeeting }, meetingCacheHeader(resolvedMeeting))
    }
    const warmItems = await readWarmMeeting(date, venue)
    if (warmItems && warmItems.length > 0 && !warmItems.some((item) => needsLiveSeal(item) || !hasScoreHistory(item))) {
      computedMeetingCache.set(cacheKey, { at: Date.now(), items: warmItems })
      revalidateMeetingInBackground(date, venue)
      const overlaid = await overlayMeetingItems(warmItems)
      return json({ items: overlaid }, meetingCacheHeader(overlaid))
    }
    if (isOpenMeetingDate(date)) {
      const restored = await restoreMeetingFromCardCache(date, venue).catch(() => null)
      if (restored && restored.items.length > 0 && !restored.items.some((item) => needsLiveSeal(item) || !hasScoreHistory(item))) {
        computedMeetingCache.set(cacheKey, { at: Date.now(), items: restored.items })
        if (restored.stale) revalidateMeetingInBackground(date, venue)
        const overlaid = await overlayMeetingItems(restored.items)
        return json({ items: overlaid }, meetingCacheHeader(overlaid))
      }
    }
    const asOf = todayInTokyo()
    try {
      const sharedItems = await getSharedMeeting(date, venue, asOf)
      if (sharedItems.length > 0 && !sharedItems.some((item) => needsLiveSeal(item))) {
        computedMeetingCache.set(cacheKey, { at: Date.now(), items: sharedItems })
        publishRaces(sharedItems)
        const overlaid = await overlayMeetingItems(sharedItems)
        return json({ items: overlaid }, meetingCacheHeader(overlaid))
      }
    } catch (error) {
      if (errorText(error).includes("EMPTY_MEETING")) return json({ items: [] })
    }
    const rawRaces = await loadUpcomingVenueRacesRaw(date, venue)
    if (rawRaces.length === 0) return json({ items: [] })
    const heavyReady = rawRaces.every((race) => heavyInputsFresh(race) || sealedOpenRaces.has(race.id))
    if (heavyReady) {
      try {
        const items = await getCachedMeeting(date, venue, asOf)
        if (items.length > 0) computedMeetingCache.set(cacheKey, { at: Date.now(), items })
        const overlaid = await overlayMeetingItems(items)
        return json({ items: overlaid }, meetingCacheHeader(overlaid))
      } catch (error) {
        if (errorText(error).includes("EMPTY_MEETING")) return json({ items: [] })
      }
    }
    await warmOpenRaces(rawRaces)
    const items = await buildMeetingItems(date, venue, asOf)
    if (items.length > 0) computedMeetingCache.set(cacheKey, { at: Date.now(), items })
    const overlaid = await overlayMeetingItems(items)
    return json({ items: overlaid }, meetingCacheHeader(overlaid))
  }

  if (part === "spotlight") {
    const today = todayInTokyo()
    let body: SpotlightBody = await readSharedSpotlight(today)
    const unconfirmedRaceIds = [
      ...new Set(
        body.days
          .filter((day) => day.date >= SERVICE_START && day.date <= today)
          .flatMap((day) =>
            day.picks
              .filter((pick) => !pick.finish && !pick.scratched)
              .map((pick) => `${day.date}|${pick.venue}|${pick.raceNo}`)
          )
      ),
    ]
    if (unconfirmedRaceIds.length > 0) {
      const livePatches = await withTimeoutFallback(
        loadLiveRacePatches(unconfirmedRaceIds).catch(() => new Map()),
        2_000,
        new Map()
      )
      if (livePatches.size > 0) {
        body = {
          ...body,
          days: body.days.map((day) => {
            if (day.date < SERVICE_START || day.date > today || day.picks.length === 0) return day
            const racesOfDay = [...new Set(day.picks.map((pick) => `${day.date}|${pick.venue}|${pick.raceNo}`))]
              .map((raceId) => {
                const patch = livePatches.get(raceId)
                if (!patch) return null
                const parts = raceId.split("|")
                const venue = parts[1] ?? ""
                const raceNo = Number(parts[2] ?? 0)
                if (!venue || !Number.isFinite(raceNo) || raceNo <= 0) return null
                return {
                  venue,
                  raceNo,
                  payouts: patch.hasPayouts ? patch.payouts : null,
                  results: patch.hasPayouts ? patch.results : null,
                  horses: patch.horses,
                }
              })
              .filter((item): item is NonNullable<typeof item> => item !== null)
            if (racesOfDay.length === 0) return day
            return {
              ...day,
              picks: attachConfirmedToTop10Picks(day.date, day.picks, racesOfDay),
            }
          }),
        }
      }
    }
    const complete =
      !body.oddsPending &&
      Array.isArray(body.days) &&
      body.days.some((day) => !day.oddsPending && isHybridTop10Complete(day.picks))
    return json(body, complete ? EDGE_CACHE_LIVE : CACHE_NO_STORE)
  }

  if (part === "roi") {
    try {
      const body = await readSharedRoi(todayInTokyo())
      const isEmpty = body.top10Records.length === 0 || body.planRaces.length === 0
      return json(body, isEmpty ? EDGE_CACHE_UNCONFIRMED : EDGE_CACHE_LIVE)
    } catch {
      const fresh = await fetchRoiPayloadOnce().catch(() => ({
        fromDate: ROI_STATS_START,
        top10Records: [],
        ticketRaces: [],
        planRaces: [],
        gradedDetails: [],
      }))
      const isEmpty = fresh.top10Records.length === 0 || fresh.planRaces.length === 0
      return json(fresh, isEmpty ? EDGE_CACHE_UNCONFIRMED : EDGE_CACHE_LIVE)
    }
  }

  const target = url.searchParams.get("target") ?? ""
  const asOf = todayInTokyo()
  const boardCacheKey = `${asOf}|${target}`
  const fallbackBoard = () => {
    const hit = lastGoodBoardCache.get(boardCacheKey) ?? lastGoodBoardCache.get(`${asOf}|`)
    if (hit && Date.now() - hit.at < LAST_GOOD_BOARD_TTL_MS && hit.data.races.length > 0) {
      return hit.data
    }
    return null
  }
  const emergencySnapshotBoard = async () => {
    const snapshotSummaries = readBoardMeetingIndexSnapshot()
    if (snapshotSummaries.length === 0) return null
    const week = { summaries: snapshotSummaries, source: "database" as const }
    const board = await buildBoardPayload(target, asOf, week)
    return board.races.length > 0 ? board : null
  }
  try {
    // 枠順と出馬表の基本列だけ。過去成績・事前計算・ライブ差分の待ちは初回応答に載せない。
    // DB からの最新データ取得を最優先し、同梱スナップショットは DB 取得失敗・0件時の緊急フォールバックのみに使用する。
    let week = await getSharedBoardIndex(asOf).catch((error: unknown) => {
      if (errorText(error).includes("EMPTY_BOARD_INDEX")) return null
      throw error
    })
    if (!week || week.summaries.length === 0) week = await loadBoardMeetingIndex()
    const board = await buildBoardPayload(target, asOf, week)
    if (board.races.length === 0) {
      const stale = fallbackBoard() ?? (await emergencySnapshotBoard())
      return json(stale ?? emptyBoard(board.source), EDGE_CACHE_BOARD)
    }
    lastGoodBoardCache.set(boardCacheKey, { at: Date.now(), data: board })
    if (target) lastGoodBoardCache.set(`${asOf}|`, { at: Date.now(), data: board })
    return json(board, EDGE_CACHE_BOARD)
  } catch {
    const fallback = fallbackBoard() ?? (await emergencySnapshotBoard().catch(() => null))
    return json(fallback ?? emptyBoard("database"), EDGE_CACHE_BOARD)
  }
}

const WARMUP_STAT_CONCURRENCY = 2
const WARMUP_STAT_BATCH = 4

async function warmVenueStatBoards(items: RacePayload[]): Promise<{
  warmed: RacePayload[]
  skippedLocked: number
  computedStat: number
}> {
  const results = new Array<RacePayload>(items.length)
  let skippedLocked = 0
  let computedStat = 0

  for (let start = 0; start < items.length; start += WARMUP_STAT_BATCH) {
    const end = Math.min(start + WARMUP_STAT_BATCH, items.length)
    let nextIndex = start
    async function worker() {
      while (true) {
        const idx = nextIndex
        nextIndex += 1
        if (idx >= end) return
        const item = items[idx]!
        const snap = immutableSnapshotCache.get(item.race.id)
        if (snap?.statBoard && isStatBoardBaselineReady(snap.statBoard)) {
          const next = hasConfirmedRaceResult(snap.race) ? snap : await attachLiveRaceFields(snap).catch(() => snap)
          if (hasConfirmedRaceResult(next.race) && !hasConfirmedRaceResult(snap.race)) {
            persistCompletePack(next, true)
          }
          results[idx] = next
          skippedLocked += 1
          continue
        }
        if (isSealedCompletePack(item) || isCompleteDisplayPack(item)) {
          const next = hasConfirmedRaceResult(item.race) ? item : await attachLiveRaceFields(item).catch(() => item)
          results[idx] = next
          persistCompletePack(next, true)
          skippedLocked += 1
          continue
        }
        const packed = await readSealedCompletePackFast(item.race.id).catch(() => null)
        if (packed) {
          const next = hasConfirmedRaceResult(packed.race) ? packed : await attachLiveRaceFields(packed).catch(() => packed)
          if (hasConfirmedRaceResult(next.race) && !hasConfirmedRaceResult(packed.race)) {
            persistCompletePack(next, true)
          }
          results[idx] = next
          skippedLocked += 1
          continue
        }
        const overlaid = await overlayRacePayload(item, isFullyImmutableSnapshot(item)).catch(() => item)
        results[idx] = overlaid
        if (isStatBoardBaselineReady(overlaid.statBoard ?? null)) computedStat += 1
      }
    }
    const workers = Array.from({ length: Math.min(WARMUP_STAT_CONCURRENCY, end - start) }, () => worker())
    await Promise.all(workers)
  }
  return { warmed: results, skippedLocked, computedStat }
}

export async function POST(request: Request) {
  await connection()
  const url = new URL(request.url)
  if (url.searchParams.get("part") !== "warmup") return warmupError("not-found", 404)
  if (!warmupAuthorized(request)) return warmupError("unauthorized", 401)

  const phase = url.searchParams.get("phase") ?? ""
  const rev = url.searchParams.get("rev") ?? ""
  try {
    if (phase === "list") {
      const date = url.searchParams.get("date") ?? ""
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return warmupError("bad-date", 400)
      const meetings = await listMeetingVenues(date)
      return warmupJson({
        venues: meetings.map((meeting) => meeting.venue),
        meetings,
      })
    }

    if (!/^\d{8,20}$/.test(rev)) return warmupError("bad-rev", 400)

    if (phase === "venue") {
      const date = url.searchParams.get("date") ?? ""
      const venue = url.searchParams.get("venue") ?? ""
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !venue || venue.length > 20) return warmupError("bad-meeting", 400)
      const items = await buildMeetingItems(date, venue, todayInTokyo())
      if (items.length === 0) return warmupJson({ date, venue, races: 0, raceIds: [], skippedLocked: 0, computedStat: 0 })
      const { warmed, skippedLocked, computedStat } = await warmVenueStatBoards(items)
      for (const item of warmed) {
        if (!openRaceCacheable(item)) continue
        preparedRaces.set(`${rev}|${item.race.id}`, item)
      }
      const sealedRows = warmed
        .filter((item) => isSealedCompletePack(item) || (isCompleteDisplayPack(item) && item.analysis.lockStatus.locked))
        .map((item) => ({ raceId: item.race.id, payload: item }))
      if (sealedRows.length > 0) {
        await writeCompletePackEntries(sealedRows).catch(() => {})
        for (const row of sealedRows) completePackWritten.add(row.raceId)
      }
      try {
        await Promise.all(warmed.map((item) => cachedPreparedRace(item.race.id, rev)()))
      } finally {
        for (const item of warmed) preparedRaces.delete(`${rev}|${item.race.id}`)
      }
      await mergeWarmMeeting(
        rev,
        date,
        venue,
        warmed.filter((item) => openRaceCacheable(item)).map((item) => item.race.id)
      )
      const warmupOrigin = new URL(request.url).origin
      const purgeUrls = [
        ...suiteiEdgeCacheUrlsForMeeting(warmupOrigin, date, venue),
        ...warmed.flatMap((item) => suiteiEdgeCacheUrlsForRace(warmupOrigin, item.race.id)),
        ...suiteiEdgeCacheUrlsForSpotlight(warmupOrigin),
        ...suiteiEdgeCacheUrlsForRoi(warmupOrigin),
      ]
      await purgeSuiteiEdgeCacheUrls(purgeUrls).catch(() => {})
      return warmupJson({
        date,
        venue,
        races: warmed.length,
        raceIds: warmed.map((item) => item.race.id),
        skippedLocked,
        computedStat,
      })
    }

    if (phase === "spotlight") {
      let body: Awaited<ReturnType<typeof cachedSpotlight>>
      try {
        body = await cachedSpotlight()
      } catch {
        return warmupJson({ days: 0, races: 0 })
      }
      const races: WarmSpotlight["races"] = []
      for (const day of body.days) {
        const meetings = await listMeetingVenues(day.date)
        for (const meeting of meetings) {
          for (const id of meeting.raceIds) {
            const ref = warmRaceRef(id)
            if (ref) races.push(ref)
          }
        }
      }
      preparedSpotlight = { rev, value: { body, races } }
      try {
        await cachedPreparedSpotlight(rev)()
      } finally {
        preparedSpotlight = null
      }
      try {
        await markWarmSpotlight(rev)
      } catch (error) {
        if (body.days.length === 0 || errorText(error).includes("開催場の事前計算が終わっていません")) {
          return warmupJson({ days: body.days.length, races: races.length })
        }
        throw error
      }
      const spotlightOrigin = new URL(request.url).origin
      await purgeSuiteiEdgeCacheUrls([
        ...suiteiEdgeCacheUrlsForSpotlight(spotlightOrigin),
        ...suiteiEdgeCacheUrlsForRoi(spotlightOrigin),
      ]).catch(() => {})
      return warmupJson({ days: body.days.length, races: races.length })
    }

    return warmupError("bad-phase", 400)
  } catch (error) {
    if (phase === "spotlight") return warmupJson({ days: 0, races: 0 })
    return warmupError(errorText(error), 500)
  }
}

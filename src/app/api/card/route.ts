import { timingSafeEqual } from "node:crypto"
import { unstable_cache } from "next/cache"
import { connection } from "next/server"
import { loadAiPredictionsForDate, loadAiPredictionsForRace, type RaceAiPredictionBundle } from "@/lib/ai-predictions"
import { configuredPassword } from "@/lib/blog-auth"
import {
  listMeetingVenues,
  markWarmSpotlight,
  meetingKey,
  mergeWarmMeeting,
  readWarmIndex,
  warmRaceRef,
  WARM_HOLD_SECONDS,
} from "@/lib/card-warmup"
import { SERVICE_START } from "@/lib/expectancy-roi"
import { attachCachedHorseForm, attachHorseForm } from "@/lib/horse-form-load"
import { cachedSpotlight } from "@/lib/meeting-data"
import { annotateJockeySamples, jockeySampleNames } from "@/lib/card"
import { selectMarks } from "@/lib/forecast"
import { canServeFrozenAnalysis, buildOddsByNumber, computeRaceAnalysis, type ComputedRaceAnalysis } from "@/lib/race-analysis"
import { buildRaceLockStatus, isPastLockCutoff } from "@/lib/race-lock"
import { loadFrozenRaceSnapshot, loadFrozenRaceSnapshotsForDate, type FrozenRaceSnapshot } from "@/lib/race-lock-server"
import { loadJockeyRideSampleMap, loadRaceScoreEntries, loadScoreEntriesForRaces, warmCourseHistory } from "@/lib/race-entries"
import { attachConfirmedToTop10Picks, loadRoiRecords } from "@/lib/roi-records"
import { isGradedRace } from "@/lib/stakes"
import {
  applyLiveRacePatch,
  loadLiveRacePatches,
  loadUpcomingRaceRaw,
  loadUpcomingVenueRacesRaw,
  loadUpcomingWeekIndex,
} from "@/lib/upcoming-load"
import type { UpcomingRace } from "@/lib/upcoming"
import { todayInTokyo } from "@/lib/window"

// 【変更厳禁】当日の速報馬体重・最新オッズ・確定払い戻しのリアルタイム反映を維持するため、120秒を超えるキャッシュ延長は禁止。
const CARD_HTTP_MAX_AGE_SECONDS = 0
if (CARD_HTTP_MAX_AGE_SECONDS > 120) {
  throw new Error("出馬表APIのブラウザキャッシュは120秒を超えられません。当日の馬体重・オッズ・払い戻しが古いままになります。")
}
const CACHE_CONTROL = CARD_HTTP_MAX_AGE_SECONDS === 0 ? "private, no-store" : `private, max-age=${CARD_HTTP_MAX_AGE_SECONDS}`
const RESPONSE_CACHE_MS = 60 * 1000
/** 初期表示。オッズを含むため短めに再検証する。 */
const LIVE_REVALIDATE_SECONDS = 120
/**
 * 他開催場の出走表・全頭評価。過去成績集計と未閲覧レースの計算結果で、
 * 120秒で捨てると次の人が再び数秒待つ。オッズもこの計算スナップショットに含まれる。
 */
// 【変更厳禁】当日の速報馬体重・最新オッズ・確定払い戻しのリアルタイム反映を維持するため、120秒を超えるキャッシュ延長は禁止。
const CARD_REVALIDATE_SECONDS = 120
if (CARD_REVALIDATE_SECONDS > 120) {
  throw new Error("CARD_REVALIDATE_SECONDS は120秒を超えられません。当日の速報馬体重・最新オッズ・確定払い戻しが古いままになります。")
}
const RACE_ID = /^(\d{4}-\d{2}-\d{2})\|[^|]+\|\d{1,2}$/

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error ?? "")
}

function json(body: unknown) {
  return Response.json(body, { headers: { "Cache-Control": CACHE_CONTROL } })
}

// 1開催場の事前計算が60秒を超えることがある。馬体重・オッズの再検証秒数とは別。
export const maxDuration = 300

type RacePayload = {
  race: UpcomingRace
  analysis: ComputedRaceAnalysis
  aiPrediction: RaceAiPredictionBundle | null
}

/** この日以前の確定ロックは配信も再計算も変えない。 */
const LOCKED_HISTORY_THROUGH = "2026-12-12"
const sealedOpenRaces = new Map<string, RacePayload>()

function isOpenMeetingDate(date: string) {
  return date > LOCKED_HISTORY_THROUGH
}

function isRacePastCutoff(race: UpcomingRace) {
  const hasConfirmedResult = Boolean((race.payouts && race.payouts.length > 0) || (race.results && race.results.length > 0))
  return isPastLockCutoff(race.meetingDate, race.postTime, Date.now(), hasConfirmedResult)
}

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
  const marks = selectMarks(rows, payload.aiPrediction ?? payload.analysis.aiPrediction ?? null)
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
  computedRaceCache.set(payload.race.id, { at: Date.now(), data: payload })
  return payload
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
    if (!pastOpenCutoff) return Promise.resolve(hit.data)
  }
  const pending = raceInflight.get(rawRace.id)
  if (pending) return pending
  const task = computeSingleRacePayload(rawRace, asOf)
    .then(rememberRace)
    .finally(() => {
      if (raceInflight.get(rawRace.id) === task) raceInflight.delete(rawRace.id)
    })
  raceInflight.set(rawRace.id, task)
  return task
}

async function computeSingleRacePayload(
  rawRace: UpcomingRace,
  asOf: string,
  preloadedFrozen?: FrozenRaceSnapshot | null
): Promise<RacePayload> {
  const frozenSnapshot =
    preloadedFrozen !== undefined ? preloadedFrozen : await loadFrozenRaceSnapshot(rawRace.id).catch(() => null)
  if (canServeFrozenAnalysis(rawRace, frozenSnapshot)) return frozenRacePayload(rawRace, asOf, frozenSnapshot)
  if (isOpenMeetingDate(rawRace.meetingDate)) {
    const pinned = sealedOpenRaces.get(rawRace.id)
    if (pinned) return pinned
  }

  const [enrichedList, scoreEntries, aiPrediction] = await Promise.all([
    attachHorseForm([rawRace]),
    loadRaceScoreEntries(rawRace).catch(() => []),
    loadAiPredictionsForRace(rawRace.id, { includeModels: false }).catch(() => null),
  ])
  const enriched = enrichedList[0] ?? rawRace
  const samples = await loadJockeyRideSampleMap(enriched.meetingDate, jockeySampleNames([enriched])).catch(
    () => new Map()
  )
  const race = { ...annotateJockeySamples(enriched, samples), horseCount: enriched.horses.length }
  const analysis = computeRaceAnalysis(race, scoreEntries, asOf, aiPrediction, frozenSnapshot)
  const effectiveAiPrediction =
    analysis.lockStatus.locked && analysis.aiPrediction ? analysis.aiPrediction : aiPrediction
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
 * 開催一覧は軽量クエリだけを返す。過去走・14項目・AIスコアはここでは計算しない。
 * 同期直後の事前計算があるレースだけ、そのスナップショットを添える。
 */
async function buildBoardPayload(target: string, asOf: string) {
  void asOf
  const week = await loadUpcomingWeekIndex()
  if (week.summaries.length === 0) return emptyBoard(week.source)

  let targetId = ""
  if (target && week.summaries.some((race) => race.id === target)) {
    targetId = target
  } else {
    const graded = week.summaries.find((race) => isGradedRace(race.raceName))
    targetId = graded ? graded.id : (week.summaries[0]?.id ?? "")
  }
  let initial: RacePayload | null = null
  if (targetId) {
    const hit = computedRaceCache.get(targetId)
    if (hit && Date.now() - hit.at < RESPONSE_CACHE_MS) initial = hit.data
    else initial = await readWarmRace(targetId)
  }
  return {
    entries: [] as never[],
    scoreEntries: [] as never[],
    payouts: [] as never[],
    races: week.summaries,
    initialRace: initial?.race ?? null,
    initialAnalysis: initial?.analysis ?? null,
    initialAiPrediction: initial?.aiPrediction ?? null,
    source: week.source,
    error: null as null,
  }
}

function buildMeetingItems(date: string, venue: string, asOf: string): Promise<RacePayload[]> {
  const cacheKey = `${date}|${venue}`
  const hit = computedMeetingCache.get(cacheKey)
  if (hit && Date.now() - hit.at < RESPONSE_CACHE_MS) return Promise.resolve(hit.items)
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
  const frozenMap = await loadFrozenRaceSnapshotsForDate(date).catch(() => new Map<string, FrozenRaceSnapshot>())

  const ready: Promise<RacePayload>[] = []
  const todo: UpcomingRace[] = []
  const now = Date.now()
  for (const race of rawRaces) {
    const hit = computedRaceCache.get(race.id)
    if (hit && now - hit.at < RESPONSE_CACHE_MS) {
      ready.push(Promise.resolve(hit.data))
      continue
    }
    const pending = raceInflight.get(race.id)
    if (pending) {
      ready.push(pending)
      continue
    }
    todo.push(race)
  }

  const placeholders = new Map<string, Promise<RacePayload>>()
  const resolvers = new Map<string, (payload: RacePayload) => void>()
  const rejecters = new Map<string, (error: unknown) => void>()
  for (const race of todo) {
    let resolve!: (payload: RacePayload) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<RacePayload>((res, rej) => {
      resolve = res
      reject = rej
    })
    placeholders.set(race.id, promise)
    resolvers.set(race.id, resolve)
    rejecters.set(race.id, reject)
    raceInflight.set(race.id, promise)
  }

  const releasePlaceholders = () => {
    for (const [id, promise] of placeholders) {
      if (raceInflight.get(id) === promise) raceInflight.delete(id)
    }
  }

  try {
    const locked = todo.filter((race) => canServeFrozenAnalysis(race, frozenMap.get(race.id) ?? null))
    const unlocked = todo.filter((race) => !canServeFrozenAnalysis(race, frozenMap.get(race.id) ?? null))
    const pinnedPayloads: RacePayload[] = []
    const open: UpcomingRace[] = []
    for (const race of unlocked) {
      const pinned = isOpenMeetingDate(race.meetingDate) ? sealedOpenRaces.get(race.id) : undefined
      if (!pinned) {
        open.push(race)
        continue
      }
      const payload = rememberRace(pinned)
      resolvers.get(race.id)?.(payload)
      pinnedPayloads.push(payload)
    }
    const lockedPayloads = locked.map((race) => {
      const payload = rememberRace(frozenRacePayload(race, asOf, frozenMap.get(race.id) ?? null))
      resolvers.get(race.id)?.(payload)
      return payload
    })

    let openPayloads: RacePayload[] = []
    if (open.length > 0) {
      const [enrichedRaces, scoreMap, aiByRaceId] = await Promise.all([
        attachHorseForm(open),
        loadScoreEntriesForRaces(open).catch(() => new Map()),
        loadAiPredictionsForDate(date).catch(() => new Map<string, RaceAiPredictionBundle>()),
      ])
      const samples = await loadJockeyRideSampleMap(date, jockeySampleNames(enrichedRaces)).catch(() => new Map())
      openPayloads = enrichedRaces
        .map((race) => ({ ...annotateJockeySamples(race, samples), horseCount: race.horses.length }))
        .sort((a, b) => a.raceNo - b.raceNo)
        .map((race) => {
          const scoreEntries = scoreMap.get(race.id) ?? []
          const aiPrediction = aiByRaceId.get(race.id) ?? null
          const frozenSnapshot = frozenMap.get(race.id) ?? null
          const analysis = computeRaceAnalysis(race, scoreEntries, asOf, aiPrediction, frozenSnapshot)
          const effectiveAiPrediction =
            analysis.lockStatus.locked && analysis.aiPrediction ? analysis.aiPrediction : aiPrediction
          const payload = holdOpenRace(rememberRace({ race, analysis, aiPrediction: effectiveAiPrediction }))
          resolvers.get(race.id)?.(payload)
          return payload
        })
    }

    releasePlaceholders()
    const waited = await Promise.all(ready)
    return [...waited, ...lockedPayloads, ...pinnedPayloads, ...openPayloads].sort((a, b) => a.race.raceNo - b.race.raceNo)
  } catch (error) {
    for (const race of todo) rejecters.get(race.id)?.(error)
    releasePlaceholders()
    throw error
  }
}

const getCachedBoard = unstable_cache(
  async (target: string, asOf: string) => {
    const body = await buildBoardPayload(target, asOf)
    if (body.races.length === 0) throw new Error("EMPTY_BOARD")
    return body
  },
  ["card-board-v1"],
  { revalidate: LIVE_REVALIDATE_SECONDS }
)

const getCachedRace = unstable_cache(
  async (raceId: string, asOf: string) => {
    const raw = await loadUpcomingRaceRaw(raceId)
    if (!raw) throw new Error("EMPTY_RACE")
    return buildSingleRacePayloadFromRaw(raw, asOf)
  },
  // 【変更厳禁】当日の速報馬体重・最新オッズ・確定払い戻しのリアルタイム反映を維持するため、120秒を超えるキャッシュ延長は禁止。
  ["card-race-v2"],
  { revalidate: CARD_REVALIDATE_SECONDS }
)

const getCachedMeeting = unstable_cache(
  async (date: string, venue: string, asOf: string) => {
    const items = await buildMeetingItems(date, venue, asOf)
    if (items.length === 0) throw new Error("EMPTY_MEETING")
    return items
  },
  // 【変更厳禁】当日の速報馬体重・最新オッズ・確定払い戻しのリアルタイム反映を維持するため、120秒を超えるキャッシュ延長は禁止。
  ["card-meeting-v2"],
  { revalidate: CARD_REVALIDATE_SECONDS }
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

function finishDisplayedRace(payload: RacePayload): RacePayload {
  if (!isOpenMeetingDate(payload.race.meetingDate)) return payload
  const pinned = sealedOpenRaces.get(payload.race.id)
  if (pinned) return pinned
  if (payload.analysis.lockStatus.locked) return payload
  if (isRacePastCutoff(payload.race)) return holdOpenRace(payload)
  return withLiveMarks(payload)
}

async function overlayRacePayload(payload: RacePayload): Promise<RacePayload> {
  try {
    const patches = await loadLiveRacePatches([payload.race.id])
    const patch = patches.get(payload.race.id)
    const next = patch ? { ...payload, race: applyLiveRacePatch(payload.race, patch) } : payload
    return finishDisplayedRace(next)
  } catch {
    return finishDisplayedRace(payload)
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
    ["card-warm-race-v1", raceId, rev],
    { revalidate: WARM_HOLD_SECONDS }
  )
}

function cachedPreparedSpotlight(rev: string) {
  return unstable_cache(
    async () => {
      if (preparedSpotlight?.rev === rev) return preparedSpotlight.value
      throw new Error("WARM_MISS")
    },
    ["card-warm-spotlight-v1", rev],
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
    if (!isRacePayload(payload) || payload.race.id !== raceId) return null
    return payload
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
  return items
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
  return Response.json({ error }, { status, headers: { "Cache-Control": CACHE_CONTROL } })
}

async function overlayBoard<T extends { initialRace: UpcomingRace | null }>(body: T): Promise<T> {
  if (!body.initialRace?.id) return body
  try {
    const patches = await loadLiveRacePatches([body.initialRace.id])
    const patch = patches.get(body.initialRace.id)
    return patch ? { ...body, initialRace: applyLiveRacePatch(body.initialRace, patch) } : body
  } catch {
    return body
  }
}

export async function GET(request: Request) {
  await connection()
  const url = new URL(request.url)
  const part = url.searchParams.get("part")

  if (part === "race") {
    const raceId = url.searchParams.get("race") ?? ""
    const openDate = isOpenMeetingDate(raceId.slice(0, 10))
    const cached = computedRaceCache.get(raceId)
    if (cached && Date.now() - cached.at < RESPONSE_CACHE_MS) {
      const pastOpenCutoff =
        openDate && !cached.data.analysis.lockStatus.locked && isRacePastCutoff(cached.data.race)
      if (!pastOpenCutoff) return json(await overlayRacePayload(cached.data))
    }
    if (!openDate) {
      const warm = await readWarmRace(raceId)
      if (warm) {
        rememberRace(warm)
        return json(await overlayRacePayload(warm))
      }
    }
    const asOf = todayInTokyo()
    try {
      const rawRace = await loadUpcomingRaceRaw(raceId)
      if (rawRace) await warmOpenRaces([rawRace])
      const payload = await getCachedRace(raceId, asOf)
      computedRaceCache.set(raceId, { at: Date.now(), data: payload })
      return json(await overlayRacePayload(payload))
    } catch (error) {
      if (errorText(error).includes("EMPTY_RACE")) {
        return json({ race: null, analysis: null, aiPrediction: null })
      }
      const rawRace = await loadUpcomingRaceRaw(raceId)
      if (!rawRace) return json({ race: null, analysis: null, aiPrediction: null })
      return json(await overlayRacePayload(await buildSingleRacePayloadFromRaw(rawRace, asOf)))
    }
  }

  if (part === "meeting") {
    const date = url.searchParams.get("date") ?? ""
    const venue = url.searchParams.get("venue") ?? ""
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !venue) {
      return json({ items: [] })
    }
    const cacheKey = `${date}|${venue}`
    const openDate = isOpenMeetingDate(date)
    const hit = computedMeetingCache.get(cacheKey)
    if (hit && Date.now() - hit.at < RESPONSE_CACHE_MS) {
      const needsFreshLock =
        openDate && hit.items.some((item) => !item.analysis.lockStatus.locked && isRacePastCutoff(item.race))
      if (!needsFreshLock) return json({ items: await overlayMeetingItems(hit.items) })
    }
    if (!openDate) {
      const warmItems = await readWarmMeeting(date, venue)
      if (warmItems && warmItems.length > 0) {
        computedMeetingCache.set(cacheKey, { at: Date.now(), items: warmItems })
        return json({ items: await overlayMeetingItems(warmItems) })
      }
    }
    const asOf = todayInTokyo()
    try {
      const rawRaces = await loadUpcomingVenueRacesRaw(date, venue)
      await warmOpenRaces(rawRaces)
      const items = await getCachedMeeting(date, venue, asOf)
      computedMeetingCache.set(cacheKey, { at: Date.now(), items })
      return json({ items: await overlayMeetingItems(items) })
    } catch (error) {
      if (errorText(error).includes("EMPTY_MEETING")) return json({ items: [] })
      const items = await buildMeetingItems(date, venue, asOf)
      if (items.length > 0) computedMeetingCache.set(cacheKey, { at: Date.now(), items })
      return json({ items: await overlayMeetingItems(items) })
    }
  }

  if (part === "spotlight") {
    const warm = await readWarmSpotlight()
    const body = warm ? await overlayWarmSpotlight(warm) : await cachedSpotlight()
    return Response.json(body, { headers: { "Cache-Control": CACHE_CONTROL } })
  }

  if (part === "roi") {
    const body = await loadRoiRecords().catch(() => ({
      fromDate: SERVICE_START,
      top10Records: [],
      ticketRaces: [],
    }))
    return Response.json(body, { headers: { "Cache-Control": CACHE_CONTROL } })
  }

  const target = url.searchParams.get("target") ?? ""
  const asOf = todayInTokyo()
  try {
    // 事前計算があるときは 120 秒キャッシュの中で読まない。内側のキャッシュが無視されるため。
    const index = await readWarmIndex()
    const board = index ? await buildBoardPayload(target, asOf) : await getCachedBoard(target, asOf)
    if (board.races.length === 0) return json(emptyBoard(board.source))
    return json(await overlayBoard(board))
  } catch (error) {
    if (errorText(error).includes("EMPTY_BOARD")) return json(emptyBoard("database"))
    try {
      return json(await overlayBoard(await buildBoardPayload(target, asOf)))
    } catch {
      return json(emptyBoard("database"))
    }
  }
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
      return json({ venues: meetings.map((meeting) => meeting.venue) })
    }

    if (!/^\d{8,20}$/.test(rev)) return warmupError("bad-rev", 400)

    if (phase === "venue") {
      const date = url.searchParams.get("date") ?? ""
      const venue = url.searchParams.get("venue") ?? ""
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !venue || venue.length > 20) return warmupError("bad-meeting", 400)
      const items = await buildMeetingItems(date, venue, todayInTokyo())
      if (items.length === 0) return json({ date, venue, races: 0 })
      for (const item of items) preparedRaces.set(`${rev}|${item.race.id}`, item)
      try {
        await Promise.all(items.map((item) => cachedPreparedRace(item.race.id, rev)()))
      } finally {
        for (const item of items) preparedRaces.delete(`${rev}|${item.race.id}`)
      }
      await mergeWarmMeeting(
        rev,
        date,
        venue,
        items.map((item) => item.race.id)
      )
      return json({ date, venue, races: items.length })
    }

    if (phase === "spotlight") {
      const body = await cachedSpotlight()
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
      await markWarmSpotlight(rev)
      return json({ days: body.days.length, races: races.length })
    }

    return warmupError("bad-phase", 400)
  } catch (error) {
    return warmupError(errorText(error), 500)
  }
}

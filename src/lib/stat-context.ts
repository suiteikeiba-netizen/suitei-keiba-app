// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import "server-only"

import { unstable_cache } from "next/cache"
import type { RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import type { MarkPick } from "@/lib/forecast"
import { priorSpeed, type PriorStart } from "@/lib/horse-form"
import { jockeyCanonicalKey, jockeyQueryVariants } from "@/lib/jockey-name"
import type { EvaluatedHorseEntry } from "@/lib/race-analysis"
import type { PedigreeTurfSummary } from "@/lib/pedigree-turf-filter"
import type { CushionPedigreeSummary } from "@/lib/cushion-pedigree-filter"
import type { FirstTimeTreasureSummary } from "@/lib/first-time-treasure"
import type { SpeedIndexTreasureSummary } from "@/lib/speed-index-filter"
import type { HeavyTurfPciSummary } from "@/lib/heavy-turf-pci-filter"
import type { PaceTreasureSummary } from "@/lib/pace-treasure-filter"
import type { ReboundFrontRunnerSummary } from "@/lib/rebound-front-runner-filter"
import type { GradedPaceTreasureSummary } from "@/lib/graded-pace-treasure-filter"
import type { DirtOuterDebutSummary } from "@/lib/dirt-outer-debut-filter"
import { extractColdAxes, extractCourseHotCount, resolveEffectiveOdds } from "@/lib/recovery-judgment"
import { createServerSupabase as createSupabase } from "@/lib/supabase-server"
import {
  buildStatBoard,
  emptyMaterials,
  isBaselinePodiumSufficient,
  isGradedCard,
  isMaidenOrJumpRace,
  raceClassKey,
  type HorseStartSnap,
  type JockeyRunSnap,
  type PedigreeRunSnap,
  type PodiumSnap,
  type StatBoard,
  type StatMaterials,
  type TrainerRunSnap,
} from "@/lib/stat-plan"
import { horseIdentityKey, type UpcomingRace } from "@/lib/upcoming"
import { yearsAgo } from "@/lib/window"

const LONG_MS = 6 * 60 * 60 * 1000
const MISS_MS = 30 * 1000
const MATERIALS_REVALIDATE_SECONDS = 6 * 60 * 60

type Row = Record<string, unknown>
type CacheHit<T> = { at: number; ttl: number; value: T }

const cache = new Map<string, CacheHit<unknown>>()
const pending = new Map<string, Promise<unknown>>()

function remember<T>(key: string, value: T, empty: boolean) {
  cache.set(key, { at: Date.now(), ttl: empty ? MISS_MS : LONG_MS, value })
  return value
}

async function cached<T>(
  key: string,
  load: () => Promise<T>,
  empty: (value: T) => boolean,
  fallback: T,
  cacheOnError = true
): Promise<T> {
  const hit = cache.get(key) as CacheHit<T> | undefined
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value
  const inflight = pending.get(key) as Promise<T> | undefined
  if (inflight) return inflight
  const task = load()
    .then((value) => remember(key, value, empty(value)))
    .catch(() => (cacheOnError ? remember(key, fallback, true) : fallback))
  pending.set(key, task)
  try {
    return await task
  } finally {
    if (pending.get(key) === task) pending.delete(key)
  }
}

function text(row: Row, key: string) {
  const value = row[key]
  return value === null || value === undefined ? "" : String(value).trim()
}

function num(row: Row, key: string) {
  const value = row[key]
  if (value === null || value === undefined || value === "") return null
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function compact(value: string) {
  return value.replace(/[\s\u3000]+/g, "").trim()
}

function raceKeyOf(id: string) {
  const parts = id.split("-")
  return parts.length >= 4 ? parts.slice(0, 3).join("-") : id
}

function bandRange(distance: number): [number, number] {
  if (distance <= 1400) return [1000, 1400]
  if (distance <= 1800) return [1401, 1800]
  if (distance <= 2400) return [1801, 2400]
  return [2401, 4000]
}

async function readRows(
  filter: (query: ReturnType<ReturnType<typeof createSupabase>["from"]>) => PromiseLike<{ data: unknown[] | null; error: unknown }>
) {
  const { data, error } = await filter(createSupabase().from("race_entries"))
  if (error) throw new Error("stat read failed")
  return (data ?? []) as Row[]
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
  const workers = Math.min(Math.max(limit, 0), items.length)
  if (workers === 0) return results
  await Promise.all(Array.from({ length: workers }, () => worker()))
  return results
}

function computeRowCsi15(row: Row) {
  const distance = num(row, "distance") ?? 0
  const finishTimeSec = num(row, "finish_time_sec")
  const surface = text(row, "surface")
  const going = text(row, "track_condition") || "良"
  return priorSpeed({
    date: text(row, "date").slice(0, 10),
    horse: "",
    jockey: "",
    finish: num(row, "finish") ?? 0,
    distance,
    venue: text(row, "venue"),
    surface,
    runningStyle: "",
    finishTimeSec,
    speedIndex: null,
    impost: num(row, "impost"),
    going,
    interval: "",
    pci: null,
  })
}

function toPodium(rows: Row[]): PodiumSnap[] {
  const snaps: PodiumSnap[] = []
  for (const row of rows) {
    const finish = num(row, "finish")
    if (finish === null || finish < 1 || finish > 3) continue
    const speed = computeRowCsi15(row)
    if (speed === null) continue
    snaps.push({ raceKey: raceKeyOf(text(row, "id")), speed })
  }
  return snaps
}

function toJockey(rows: Row[]): JockeyRunSnap[] {
  const snaps: JockeyRunSnap[] = []
  for (const row of rows) {
    const finish = num(row, "finish")
    const distance = num(row, "distance")
    if (finish === null || finish <= 0 || distance === null || distance <= 0) continue
    snaps.push({
      jockeyKey: jockeyCanonicalKey(text(row, "jockey")),
      distance,
      gate: num(row, "gate") ?? 0,
      runningStyle: text(row, "running_style"),
      finish,
      winOdds: num(row, "win_odds") ?? 0,
      placeOdds: num(row, "place_odds") ?? 0,
    })
  }
  return snaps
}

function toPedigree(rows: Row[], field: "sire" | "broodmare_sire"): PedigreeRunSnap[] {
  const snaps: PedigreeRunSnap[] = []
  for (const row of rows) {
    const finish = num(row, "finish")
    const distance = num(row, "distance")
    const name = text(row, field)
    if (!name || finish === null || finish <= 0 || distance === null || distance <= 0) continue
    const rpci = num(row, "rpci")
    snaps.push({
      name,
      distance,
      finish,
      winOdds: num(row, "win_odds") ?? 0,
      placeOdds: num(row, "place_odds") ?? 0,
      rpci: rpci !== null && rpci > 5 && rpci < 100 ? rpci : null,
    })
  }
  return snaps
}

function toStart(row: Row): { horse: string; start: HorseStartSnap } | null {
  const horse = text(row, "horse")
  const date = text(row, "date").slice(0, 10)
  const finish = num(row, "finish")
  if (!horse || date.length !== 10 || finish === null || finish <= 0) return null
  const pciRaw = num(row, "pci")
  const prior: PriorStart = {
    date,
    horse,
    jockey: "",
    finish,
    distance: num(row, "distance") ?? 0,
    venue: text(row, "venue"),
    surface: text(row, "surface"),
    runningStyle: "",
    finishTimeSec: num(row, "finish_time_sec"),
    // 旧DB speed_index 列は一切読まず、常に新 csi15 ロジックで算出する。
    speedIndex: null,
    impost: num(row, "impost"),
    going: text(row, "track_condition"),
    interval: "",
    pci: pciRaw !== null && pciRaw > 5 && pciRaw < 100 ? pciRaw : null,
  }
  return {
    horse: compact(horse),
    start: {
      date,
      surface: prior.surface,
      finish,
      speed: priorSpeed(prior),
      pci: prior.pci,
      broodmareSire: text(row, "broodmare_sire"),
    },
  }
}

async function loadPodium(day: string, from: string, venue: string, surface: string, distance: number, raceClass: string) {
  const key = `podium-csi15-baseline-v3|${day}|${from}|${venue}|${surface}|${distance}|${raceClass}`
  return cached(
    key,
    async () => {
      const rows = await readRows((table) =>
        table
          .select("id,date,venue,surface,distance,race_class,track_condition,finish_time_sec,finish")
          .eq("venue", venue)
          .eq("surface", surface)
          .eq("distance", distance)
          .eq("race_class", raceClass)
          .gte("date", from)
          .lt("date", day)
          .gte("finish", 1)
          .lte("finish", 3)
          .not("finish_time_sec", "is", null)
          .limit(900)
      )
      return toPodium(rows)
    },
    (rows) => rows.length === 0,
    [],
    false
  )
}

async function loadPodiumBand(day: string, from: string, surface: string, distance: number, raceClass: string) {
  const [lo, hi] = bandRange(distance)
  const key = `podium-band-csi15-baseline-v3|${day}|${from}|${surface}|${lo}|${hi}|${raceClass}`
  return cached(
    key,
    async () => {
      const rows = await readRows((table) =>
        table
          .select("id,date,venue,surface,distance,race_class,track_condition,finish_time_sec,finish")
          .eq("surface", surface)
          .eq("race_class", raceClass)
          .gte("distance", lo)
          .lte("distance", hi)
          .gte("date", from)
          .lt("date", day)
          .gte("finish", 1)
          .lte("finish", 3)
          .not("finish_time_sec", "is", null)
          .limit(900)
      )
      return toPodium(rows)
    },
    (rows) => rows.length === 0,
    [],
    false
  )
}

/** 優先2：同競馬場・同トラック・同距離（新馬除く） */
async function loadPodiumVenueOpen(day: string, from: string, venue: string, surface: string, distance: number) {
  const key = `podium-venue-open-csi15-baseline-v3|${day}|${from}|${venue}|${surface}|${distance}`
  return cached(
    key,
    async () => {
      const rows = await readRows((table) =>
        table
          .select("id,date,venue,surface,distance,race_class,track_condition,finish_time_sec,finish")
          .eq("venue", venue)
          .eq("surface", surface)
          .eq("distance", distance)
          .neq("race_class", "新馬")
          .gte("date", from)
          .lt("date", day)
          .gte("finish", 1)
          .lte("finish", 3)
          .not("finish_time_sec", "is", null)
          .limit(900)
      )
      return toPodium(rows)
    },
    (rows) => rows.length === 0,
    [],
    false
  )
}

/** 優先3：同トラック・同距離（全場・新馬除く） */
async function loadPodiumSurfaceOpen(day: string, from: string, surface: string, distance: number) {
  const key = `podium-surface-open-csi15-baseline-v3|${day}|${from}|${surface}|${distance}`
  return cached(
    key,
    async () => {
      const rows = await readRows((table) =>
        table
          .select("id,date,venue,surface,distance,race_class,track_condition,finish_time_sec,finish")
          .eq("surface", surface)
          .eq("distance", distance)
          .neq("race_class", "新馬")
          .gte("date", from)
          .lt("date", day)
          .gte("finish", 1)
          .lte("finish", 3)
          .not("finish_time_sec", "is", null)
          .limit(900)
      )
      return toPodium(rows)
    },
    (rows) => rows.length === 0,
    [],
    false
  )
}

/** 優先4：同トラック・距離±200m（新馬除く） */
async function loadPodiumNear(day: string, from: string, surface: string, distance: number) {
  const lo = Math.max(800, distance - 200)
  const hi = distance + 200
  const key = `podium-near-csi15-baseline-v3|${day}|${from}|${surface}|${lo}|${hi}`
  return cached(
    key,
    async () => {
      const rows = await readRows((table) =>
        table
          .select("id,date,venue,surface,distance,race_class,track_condition,finish_time_sec,finish")
          .eq("surface", surface)
          .gte("distance", lo)
          .lte("distance", hi)
          .neq("race_class", "新馬")
          .gte("date", from)
          .lt("date", day)
          .gte("finish", 1)
          .lte("finish", 3)
          .not("finish_time_sec", "is", null)
          .limit(900)
      )
      return toPodium(rows)
    },
    (rows) => rows.length === 0,
    [],
    false
  )
}

/** 最終：同トラック全距離（新馬除く） */
async function loadPodiumSurfaceWide(day: string, from: string, surface: string) {
  const key = `podium-surface-wide-csi15-baseline-v3|${day}|${from}|${surface}`
  return cached(
    key,
    async () => {
      const rows = await readRows((table) =>
        table
          .select("id,date,venue,surface,distance,race_class,track_condition,finish_time_sec,finish")
          .eq("surface", surface)
          .neq("race_class", "新馬")
          .gte("date", from)
          .lt("date", day)
          .gte("finish", 1)
          .lte("finish", 3)
          .not("finish_time_sec", "is", null)
          .limit(1200)
      )
      return toPodium(rows)
    },
    (rows) => rows.length === 0,
    [],
    false
  )
}

function hasBaselinePodiumData(
  materials: Pick<
    StatMaterials,
    "podiumExact" | "podiumBand" | "podiumVenueOpen" | "podiumSurfaceOpen" | "podiumNear" | "podiumSurfaceWide"
  >
) {
  return (
    materials.podiumExact.length > 0 ||
    materials.podiumBand.length > 0 ||
    materials.podiumVenueOpen.length > 0 ||
    materials.podiumSurfaceOpen.length > 0 ||
    materials.podiumNear.length > 0 ||
    materials.podiumSurfaceWide.length > 0
  )
}

type BaselinePodiumBundle = Pick<
  StatMaterials,
  | "podiumExact"
  | "podiumBand"
  | "podiumVenueOpen"
  | "podiumSurfaceOpen"
  | "podiumNear"
  | "podiumSurfaceWide"
>

/** 基準指数の過去データは最軽量クエリから順に足し、十分なら残りは引かない。 */
async function fetchBaselinePodiumMaterialsTiered(
  meetingDate: string,
  from: string,
  venue: string,
  surface: string,
  distance: number,
  classKey: string
): Promise<BaselinePodiumBundle> {
  const bundle: BaselinePodiumBundle = {
    podiumExact: [],
    podiumBand: [],
    podiumVenueOpen: [],
    podiumSurfaceOpen: [],
    podiumNear: [],
    podiumSurfaceWide: [],
  }
  bundle.podiumExact = await loadPodium(meetingDate, from, venue, surface, distance, classKey)
  if (isBaselinePodiumSufficient(bundle)) return bundle

  bundle.podiumBand = await loadPodiumBand(meetingDate, from, surface, distance, classKey)
  if (isBaselinePodiumSufficient(bundle)) return bundle

  bundle.podiumVenueOpen = await loadPodiumVenueOpen(meetingDate, from, venue, surface, distance)
  if (isBaselinePodiumSufficient(bundle)) return bundle

  bundle.podiumSurfaceOpen = await loadPodiumSurfaceOpen(meetingDate, from, surface, distance)
  if (isBaselinePodiumSufficient(bundle)) return bundle

  bundle.podiumNear = await loadPodiumNear(meetingDate, from, surface, distance)
  if (isBaselinePodiumSufficient(bundle)) return bundle

  bundle.podiumSurfaceWide = await loadPodiumSurfaceWide(meetingDate, from, surface)
  return bundle
}

const readSharedBaselinePodiums = unstable_cache(
  async (
    meetingDate: string,
    from: string,
    venue: string,
    surface: string,
    distance: number,
    classKey: string
  ) => fetchBaselinePodiumMaterialsTiered(meetingDate, from, venue, surface, distance, classKey),
  ["stat-baseline-podium-tiered-v4"],
  { revalidate: MATERIALS_REVALIDATE_SECONDS }
)

async function loadJockey(day: string, from: string, venue: string, surface: string, distance: number, name: string) {
  const canon = jockeyCanonicalKey(name)
  const variants = jockeyQueryVariants(name)
  if (!canon || variants.length === 0) return [] as JockeyRunSnap[]
  const [lo, hi] = bandRange(distance)
  const key = `jockey|${day}|${from}|${venue}|${surface}|${lo}|${hi}|${canon}`
  return cached(
    key,
    async () => {
      const rows = await readRows((table) => {
        const selected = table.select("distance,finish,win_odds,place_odds,gate,running_style,jockey")
        const named = variants.length === 1 ? selected.eq("jockey", variants[0]!) : selected.in("jockey", variants)
        return named
          .eq("venue", venue)
          .eq("surface", surface)
          .gte("distance", lo)
          .lte("distance", hi)
          .gte("date", from)
          .lt("date", day)
          .gt("finish", 0)
          .order("date", { ascending: false })
          .limit(400)
      })
      return toJockey(rows).map((run) => ({ ...run, jockeyKey: canon }))
    },
    (rows) => rows.length === 0,
    []
  )
}

async function loadTrainer(day: string, from: string, venue: string, surface: string, distance: number, name: string) {
  const label = name.trim()
  if (!label) return [] as TrainerRunSnap[]
  const [lo, hi] = bandRange(distance)
  const key = `trainer|${day}|${from}|${venue}|${surface}|${lo}|${hi}|${compact(label)}`
  return cached(
    key,
    async () => {
      const rows = await readRows((table) =>
        table
          .select("distance,finish,win_odds,place_odds,trainer")
          .eq("trainer", label)
          .eq("venue", venue)
          .eq("surface", surface)
          .gte("distance", lo)
          .lte("distance", hi)
          .gte("date", from)
          .lt("date", day)
          .gt("finish", 0)
          .order("date", { ascending: false })
          .limit(300)
      )
      const snaps: TrainerRunSnap[] = []
      for (const row of rows) {
        const finish = num(row, "finish")
        const dist = num(row, "distance")
        const tr = text(row, "trainer")
        if (!tr || finish === null || finish <= 0 || dist === null || dist <= 0) continue
        snaps.push({
          name: tr,
          distance: dist,
          finish,
          winOdds: num(row, "win_odds") ?? 0,
          placeOdds: num(row, "place_odds") ?? 0,
        })
      }
      return snaps
    },
    (rows) => rows.length === 0,
    []
  )
}

async function loadSire(day: string, from: string, venue: string, surface: string, name: string) {
  const label = name.trim()
  if (!label) return [] as PedigreeRunSnap[]
  const key = `sire|${day}|${from}|${venue}|${surface}|${compact(label)}`
  return cached(
    key,
    async () => {
      const rows = await readRows((table) =>
        table
          .select("distance,finish,win_odds,place_odds,rpci,sire")
          .eq("sire", label)
          .eq("venue", venue)
          .eq("surface", surface)
          .gte("date", from)
          .lt("date", day)
          .gt("finish", 0)
          .order("date", { ascending: false })
          .limit(400)
      )
      return toPedigree(rows, "sire")
    },
    (rows) => rows.length === 0,
    []
  )
}

async function loadBroodmare(day: string, from: string, venue: string, surface: string, distance: number, name: string) {
  const label = name.trim()
  if (!label) return [] as PedigreeRunSnap[]
  const [lo, hi] = bandRange(distance)
  const key = `brood|${day}|${from}|${venue}|${surface}|${lo}|${hi}|${compact(label)}`
  return cached(
    key,
    async () => {
      const rows = await readRows((table) =>
        table
          .select("distance,finish,win_odds,place_odds,broodmare_sire")
          .eq("broodmare_sire", label)
          .eq("venue", venue)
          .eq("surface", surface)
          .gte("distance", lo)
          .lte("distance", hi)
          .gte("date", from)
          .lt("date", day)
          .gt("finish", 0)
          .order("date", { ascending: false })
          .limit(250)
      )
      return toPedigree(rows, "broodmare_sire")
    },
    (rows) => rows.length === 0,
    []
  )
}

async function loadCourseRpci(day: string, from: string, venue: string, surface: string, distance: number) {
  const key = `rpci|${day}|${from}|${venue}|${surface}|${distance}`
  const exact = await cached(
    key,
    async () => {
      const rows = await readRows((table) =>
        table
          .select("rpci")
          .eq("venue", venue)
          .eq("surface", surface)
          .eq("distance", distance)
          .gte("date", from)
          .lt("date", day)
          .not("rpci", "is", null)
          .limit(400)
      )
      return rows
        .map((row) => num(row, "rpci"))
        .filter((value): value is number => value !== null && value > 5 && value < 100)
    },
    (rows) => rows.length === 0,
    []
  )
  if (exact.length >= 20) return exact
  const [lo, hi] = bandRange(distance)
  const bandKey = `rpci-band|${day}|${from}|${venue}|${surface}|${lo}|${hi}`
  return cached(
    bandKey,
    async () => {
      const rows = await readRows((table) =>
        table
          .select("rpci")
          .eq("venue", venue)
          .eq("surface", surface)
          .gte("distance", lo)
          .lte("distance", hi)
          .gte("date", from)
          .lt("date", day)
          .not("rpci", "is", null)
          .limit(400)
      )
      return rows
        .map((row) => num(row, "rpci"))
        .filter((value): value is number => value !== null && value > 5 && value < 100)
    },
    (rows) => rows.length === 0,
    []
  )
}

async function loadStarts(day: string, names: string[]) {
  const unique = [...new Set(names.map((name) => name.trim()).filter(Boolean))].sort()
  const empty = { ok: false, byHorse: {} as Record<string, HorseStartSnap[]> }
  if (unique.length === 0) return { ok: true, byHorse: {} as Record<string, HorseStartSnap[]> }
  const key = `starts-csi15|${day}|${unique.join("\n")}`
  return cached(
    key,
    async () => {
      const rows = await readRows((table) =>
        table
          .select("date,horse,surface,finish,distance,finish_time_sec,track_condition,pci,broodmare_sire,venue")
          .in("horse", unique)
          .lt("date", day)
          .gt("finish", 0)
          .order("date", { ascending: false })
          .limit(900)
      )
      const grouped: Record<string, HorseStartSnap[]> = {}
      for (const row of rows) {
        const start = toStart(row)
        if (!start) continue
        const list = grouped[start.horse] ?? []
        if (list.length >= 40) continue
        list.push(start.start)
        grouped[start.horse] = list
      }
      return { ok: true, byHorse: grouped }
    },
    (value) => !value.ok,
    empty
  )
}

function oddsRace(race: UpcomingRace, locked: Record<string, { winOdds: number; popularity: number }> | null) {
  if (!locked) return race
  let changed = false
  const horses = race.horses.map((horse) => {
    const odds = locked[horseIdentityKey(horse)]
    if (!odds) return horse
    const resolved = resolveEffectiveOdds({
      liveWinOdds: horse.winOdds,
      livePopularity: horse.popularity,
      lockedWinOdds: odds.winOdds,
      lockedPopularity: odds.popularity,
      isLocked: true,
    })
    if (resolved.winOdds === horse.winOdds && resolved.popularity === horse.popularity) return horse
    changed = true
    return { ...horse, winOdds: resolved.winOdds, popularity: resolved.popularity }
  })
  return changed ? { ...race, horses } : race
}

function evalMap(rows: EvaluatedHorseEntry[]) {
  const map: Record<
    string,
    {
      score?: number
      rank?: "S" | "A" | "B" | "C"
      isTopJockeyAxisBoost?: boolean
      lowRoiCount: number
      highRoiCount: number
      goodFactorCount: number
      pureModalScore?: number
      modalHotCount?: number
      modalColdCount?: number
      modalColdAxes?: string[]
      modalCourseHotCount?: number
      pedigreeTurf?: PedigreeTurfSummary
      cushionPedigree?: CushionPedigreeSummary
      firstTimeTreasure?: FirstTimeTreasureSummary
      speedIndexTreasure?: SpeedIndexTreasureSummary
      heavyTurfPci?: HeavyTurfPciSummary
      paceTreasure?: PaceTreasureSummary
      reboundFrontRunner?: ReboundFrontRunnerSummary
      gradedPaceTreasure?: GradedPaceTreasureSummary
      dirtOuterDebut?: DirtOuterDebutSummary
      v2027?: EvaluatedHorseEntry["evaluation"]["v2027"]
    }
  > = {}
  for (const row of rows) {
    const snap = {
      score: row.evaluation.score,
      rank: row.evaluation.rank,
      isTopJockeyAxisBoost: Boolean(row.evaluation.target5?.isTopJockeyAxisBoost),
      lowRoiCount: row.evaluation.lowRoiCount ?? 0,
      highRoiCount: row.evaluation.highRoiCount ?? 0,
      goodFactorCount: row.evaluation.goodFactorCount ?? 0,
      pureModalScore: row.evaluation.modal15?.pureScore ?? row.evaluation.scoreBreakdown?.modal15Points ?? 0,
      modalHotCount: row.evaluation.modal15?.hotCount ?? 0,
      modalColdCount: row.evaluation.modal15?.coldCount ?? 0,
      modalColdAxes: extractColdAxes(row.evaluation),
      modalCourseHotCount: extractCourseHotCount(row.evaluation),
      pedigreeTurf: row.evaluation.pedigreeTurf,
      cushionPedigree: row.evaluation.cushionPedigree,
      firstTimeTreasure: row.evaluation.firstTimeTreasure,
      speedIndexTreasure: row.evaluation.speedIndexTreasure,
      heavyTurfPci: row.evaluation.heavyTurfPci,
      paceTreasure: row.evaluation.paceTreasure,
      reboundFrontRunner: row.evaluation.reboundFrontRunner,
      gradedPaceTreasure: row.evaluation.gradedPaceTreasure,
      dirtOuterDebut: row.evaluation.dirtOuterDebut,
      v2027: row.evaluation.v2027,
    }
    if (row.horseNumber > 0) map[String(row.horseNumber)] = snap
    if (row.horseName) map[`name:${row.horseName}`] = snap
  }
  return map
}

const BATCH_ROW_CAP = 1000

function sortByDateDesc(rows: Row[]): Row[] {
  return [...rows].sort((a, b) => text(b, "date").localeCompare(text(a, "date")))
}

async function loadJockeysBatch(
  day: string,
  from: string,
  venue: string,
  surface: string,
  distance: number,
  names: string[]
): Promise<JockeyRunSnap[]> {
  const [lo, hi] = bandRange(distance)
  const out: JockeyRunSnap[] = []
  const missing: { name: string; canon: string; variants: string[]; key: string }[] = []
  const seenCanon = new Set<string>()
  const now = Date.now()

  for (const name of names) {
    const canon = jockeyCanonicalKey(name)
    const variants = jockeyQueryVariants(name)
    if (!canon || variants.length === 0 || seenCanon.has(canon)) continue
    seenCanon.add(canon)
    const key = `jockey|${day}|${from}|${venue}|${surface}|${lo}|${hi}|${canon}`
    const hit = cache.get(key) as CacheHit<JockeyRunSnap[]> | undefined
    if (hit && now - hit.at < hit.ttl) {
      out.push(...hit.value)
    } else {
      missing.push({ name, canon, variants, key })
    }
  }
  if (missing.length === 0) return out

  const spanYears = Math.max(1, Number(day.slice(0, 4)) - Number(from.slice(0, 4)))
  const chunkSize = spanYears >= 8 ? 2 : 4
  const chunks: typeof missing[] = []
  for (let i = 0; i < missing.length; i += chunkSize) chunks.push(missing.slice(i, i + chunkSize))

  const fetched = await mapPool(chunks, 4, async (chunk) => {
    if (chunk.length === 1) {
      return loadJockey(day, from, venue, surface, distance, chunk[0]!.name)
    }
    const allVariants = [...new Set(chunk.flatMap((item) => item.variants))]
    try {
      const rows = await readRows((table) =>
        table
          .select("distance,finish,win_odds,place_odds,gate,running_style,jockey,date")
          .in("jockey", allVariants)
          .eq("venue", venue)
          .eq("surface", surface)
          .gte("distance", lo)
          .lte("distance", hi)
          .gte("date", from)
          .lt("date", day)
          .gt("finish", 0)
          .limit(BATCH_ROW_CAP)
      )
      if (rows.length >= BATCH_ROW_CAP) {
        const fallback = await mapPool(chunk, 4, (item) =>
          loadJockey(day, from, venue, surface, distance, item.name)
        )
        return fallback.flat()
      }
      const grouped = new Map<string, Row[]>()
      for (const item of chunk) grouped.set(item.canon, [])
      for (const row of rows) {
        const canon = jockeyCanonicalKey(text(row, "jockey"))
        const bucket = grouped.get(canon)
        if (bucket) bucket.push(row)
      }
      const chunkOut: JockeyRunSnap[] = []
      for (const item of chunk) {
        const sorted = sortByDateDesc(grouped.get(item.canon) ?? []).slice(0, 400)
        const snaps = toJockey(sorted).map((run) => ({ ...run, jockeyKey: item.canon }))
        remember(item.key, snaps, snaps.length === 0)
        chunkOut.push(...snaps)
      }
      return chunkOut
    } catch {
      const fallback = await mapPool(chunk, 4, (item) =>
        loadJockey(day, from, venue, surface, distance, item.name)
      )
      return fallback.flat()
    }
  })

  for (const list of fetched) out.push(...list)
  return out
}

async function loadTrainersBatch(
  day: string,
  from: string,
  venue: string,
  surface: string,
  distance: number,
  names: string[]
): Promise<TrainerRunSnap[]> {
  const [lo, hi] = bandRange(distance)
  const out: TrainerRunSnap[] = []
  const missing: { label: string; key: string }[] = []
  const seen = new Set<string>()
  const now = Date.now()

  for (const name of names) {
    const label = name.trim()
    if (!label || seen.has(label)) continue
    seen.add(label)
    const key = `trainer|${day}|${from}|${venue}|${surface}|${lo}|${hi}|${compact(label)}`
    const hit = cache.get(key) as CacheHit<TrainerRunSnap[]> | undefined
    if (hit && now - hit.at < hit.ttl) {
      out.push(...hit.value)
    } else {
      missing.push({ label, key })
    }
  }
  if (missing.length === 0) return out

  const chunks: typeof missing[] = []
  for (let i = 0; i < missing.length; i += 6) chunks.push(missing.slice(i, i + 6))

  const fetched = await mapPool(chunks, 4, async (chunk) => {
    if (chunk.length === 1) {
      return loadTrainer(day, from, venue, surface, distance, chunk[0]!.label)
    }
    try {
      const rows = await readRows((table) =>
        table
          .select("distance,finish,win_odds,place_odds,trainer,date")
          .in("trainer", chunk.map((item) => item.label))
          .eq("venue", venue)
          .eq("surface", surface)
          .gte("distance", lo)
          .lte("distance", hi)
          .gte("date", from)
          .lt("date", day)
          .gt("finish", 0)
          .limit(BATCH_ROW_CAP)
      )
      if (rows.length >= BATCH_ROW_CAP) {
        const fallback = await mapPool(chunk, 4, (item) =>
          loadTrainer(day, from, venue, surface, distance, item.label)
        )
        return fallback.flat()
      }
      const grouped = new Map<string, Row[]>()
      for (const item of chunk) grouped.set(item.label, [])
      for (const row of rows) {
        const bucket = grouped.get(text(row, "trainer"))
        if (bucket) bucket.push(row)
      }
      const chunkOut: TrainerRunSnap[] = []
      for (const item of chunk) {
        const sorted = sortByDateDesc(grouped.get(item.label) ?? []).slice(0, 300)
        const snaps: TrainerRunSnap[] = []
        for (const row of sorted) {
          const finish = num(row, "finish")
          const dist = num(row, "distance")
          const tr = text(row, "trainer")
          if (!tr || finish === null || finish <= 0 || dist === null || dist <= 0) continue
          snaps.push({
            name: tr,
            distance: dist,
            finish,
            winOdds: num(row, "win_odds") ?? 0,
            placeOdds: num(row, "place_odds") ?? 0,
          })
        }
        remember(item.key, snaps, snaps.length === 0)
        chunkOut.push(...snaps)
      }
      return chunkOut
    } catch {
      const fallback = await mapPool(chunk, 4, (item) =>
        loadTrainer(day, from, venue, surface, distance, item.label)
      )
      return fallback.flat()
    }
  })

  for (const list of fetched) out.push(...list)
  return out
}

async function loadSiresBatch(
  day: string,
  from: string,
  venue: string,
  surface: string,
  names: string[]
): Promise<PedigreeRunSnap[]> {
  const out: PedigreeRunSnap[] = []
  const missing: { label: string; key: string }[] = []
  const seen = new Set<string>()
  const now = Date.now()

  for (const name of names) {
    const label = name.trim()
    if (!label || seen.has(label)) continue
    seen.add(label)
    const key = `sire|${day}|${from}|${venue}|${surface}|${compact(label)}`
    const hit = cache.get(key) as CacheHit<PedigreeRunSnap[]> | undefined
    if (hit && now - hit.at < hit.ttl) {
      out.push(...hit.value)
    } else {
      missing.push({ label, key })
    }
  }
  if (missing.length === 0) return out

  const chunks: typeof missing[] = []
  for (let i = 0; i < missing.length; i += 6) chunks.push(missing.slice(i, i + 6))

  const fetched = await mapPool(chunks, 4, async (chunk) => {
    if (chunk.length === 1) {
      return loadSire(day, from, venue, surface, chunk[0]!.label)
    }
    try {
      const rows = await readRows((table) =>
        table
          .select("distance,finish,win_odds,place_odds,rpci,sire,date")
          .in("sire", chunk.map((item) => item.label))
          .eq("venue", venue)
          .eq("surface", surface)
          .gte("date", from)
          .lt("date", day)
          .gt("finish", 0)
          .limit(BATCH_ROW_CAP)
      )
      if (rows.length >= BATCH_ROW_CAP) {
        const fallback = await mapPool(chunk, 4, (item) => loadSire(day, from, venue, surface, item.label))
        return fallback.flat()
      }
      const grouped = new Map<string, Row[]>()
      for (const item of chunk) grouped.set(item.label, [])
      for (const row of rows) {
        const bucket = grouped.get(text(row, "sire"))
        if (bucket) bucket.push(row)
      }
      const chunkOut: PedigreeRunSnap[] = []
      for (const item of chunk) {
        const sorted = sortByDateDesc(grouped.get(item.label) ?? []).slice(0, 400)
        const snaps = toPedigree(sorted, "sire")
        remember(item.key, snaps, snaps.length === 0)
        chunkOut.push(...snaps)
      }
      return chunkOut
    } catch {
      const fallback = await mapPool(chunk, 4, (item) => loadSire(day, from, venue, surface, item.label))
      return fallback.flat()
    }
  })

  for (const list of fetched) out.push(...list)
  return out
}

async function loadBroodmaresBatch(
  day: string,
  from: string,
  venue: string,
  surface: string,
  distance: number,
  names: string[]
): Promise<PedigreeRunSnap[]> {
  const [lo, hi] = bandRange(distance)
  const out: PedigreeRunSnap[] = []
  const missing: { label: string; key: string }[] = []
  const seen = new Set<string>()
  const now = Date.now()

  for (const name of names) {
    const label = name.trim()
    if (!label || seen.has(label)) continue
    seen.add(label)
    const key = `brood|${day}|${from}|${venue}|${surface}|${lo}|${hi}|${compact(label)}`
    const hit = cache.get(key) as CacheHit<PedigreeRunSnap[]> | undefined
    if (hit && now - hit.at < hit.ttl) {
      out.push(...hit.value)
    } else {
      missing.push({ label, key })
    }
  }
  if (missing.length === 0) return out

  const chunks: typeof missing[] = []
  for (let i = 0; i < missing.length; i += 6) chunks.push(missing.slice(i, i + 6))

  const fetched = await mapPool(chunks, 4, async (chunk) => {
    if (chunk.length === 1) {
      return loadBroodmare(day, from, venue, surface, distance, chunk[0]!.label)
    }
    try {
      const rows = await readRows((table) =>
        table
          .select("distance,finish,win_odds,place_odds,broodmare_sire,date")
          .in("broodmare_sire", chunk.map((item) => item.label))
          .eq("venue", venue)
          .eq("surface", surface)
          .gte("distance", lo)
          .lte("distance", hi)
          .gte("date", from)
          .lt("date", day)
          .gt("finish", 0)
          .limit(BATCH_ROW_CAP)
      )
      if (rows.length >= BATCH_ROW_CAP) {
        const fallback = await mapPool(chunk, 4, (item) =>
          loadBroodmare(day, from, venue, surface, distance, item.label)
        )
        return fallback.flat()
      }
      const grouped = new Map<string, Row[]>()
      for (const item of chunk) grouped.set(item.label, [])
      for (const row of rows) {
        const bucket = grouped.get(text(row, "broodmare_sire"))
        if (bucket) bucket.push(row)
      }
      const chunkOut: PedigreeRunSnap[] = []
      for (const item of chunk) {
        const sorted = sortByDateDesc(grouped.get(item.label) ?? []).slice(0, 250)
        const snaps = toPedigree(sorted, "broodmare_sire")
        remember(item.key, snaps, snaps.length === 0)
        chunkOut.push(...snaps)
      }
      return chunkOut
    } catch {
      const fallback = await mapPool(chunk, 4, (item) =>
        loadBroodmare(day, from, venue, surface, distance, item.label)
      )
      return fallback.flat()
    }
  })

  for (const list of fetched) out.push(...list)
  return out
}

async function fetchStatMaterials(
  meetingDate: string,
  from: string,
  venue: string,
  surface: string,
  distance: number,
  classKey: string,
  names: string[],
  jockeys: string[],
  trainers: string[],
  sires: string[]
): Promise<StatMaterials> {
  const podiumTask = readSharedBaselinePodiums(meetingDate, from, venue, surface, distance, classKey)

  const startsAndBroodTask = (async () => {
    const startsByHorse = await loadStarts(meetingDate, names)
    const broodNames = [
      ...new Set(
        Object.values(startsByHorse.byHorse).flatMap((starts) =>
          starts.map((start) => start.broodmareSire.trim()).filter(Boolean)
        )
      ),
    ]
    const broodmareRuns =
      broodNames.length > 0
        ? await loadBroodmaresBatch(meetingDate, from, venue, surface, distance, broodNames)
        : []
    return { startsByHorse, broodmareRuns }
  })()

  const [podiumResult, startsResult, jockeyRuns, trainerRuns, sireRuns, courseRpci] = await Promise.all([
    podiumTask,
    startsAndBroodTask,
    loadJockeysBatch(meetingDate, from, venue, surface, distance, jockeys),
    loadTrainersBatch(meetingDate, from, venue, surface, distance, trainers),
    loadSiresBatch(meetingDate, from, venue, surface, sires),
    loadCourseRpci(meetingDate, from, venue, surface, distance),
  ])

  return {
    podiumExact: podiumResult.podiumExact,
    podiumBand: podiumResult.podiumBand,
    podiumVenueOpen: podiumResult.podiumVenueOpen,
    podiumSurfaceOpen: podiumResult.podiumSurfaceOpen,
    podiumNear: podiumResult.podiumNear,
    podiumSurfaceWide: podiumResult.podiumSurfaceWide,
    jockeyRuns,
    trainerRuns,
    sireRuns,
    broodmareRuns: startsResult.broodmareRuns,
    courseRpci,
    startsLoaded: startsResult.startsByHorse.ok,
    startsByHorse: startsResult.startsByHorse.byHorse,
  }
}

/** 過去成績（厳密PIT: 当日未満）のみを Next.js Data Cache に保持する。オッズ・馬体重・払戻は含まない。 */
const readCachedStatMaterials = unstable_cache(
  async (
    meetingDate: string,
    from: string,
    venue: string,
    surface: string,
    distance: number,
    classKey: string,
    namesKey: string,
    jockeysKey: string,
    trainersKey: string,
    siresKey: string
  ): Promise<StatMaterials> => {
    const materials = await fetchStatMaterials(
      meetingDate,
      from,
      venue,
      surface,
      distance,
      classKey,
      namesKey ? namesKey.split("\n") : [],
      jockeysKey ? jockeysKey.split("\n") : [],
      trainersKey ? trainersKey.split("\n") : [],
      siresKey ? siresKey.split("\n") : []
    )
    return materials
  },
  ["stat-materials-v4-baseline-tiered"],
  { revalidate: MATERIALS_REVALIDATE_SECONDS }
)

/** スコア計算とは別クエリ。失敗しても空の材料で返し、出走表自体は落とさない。 */
export async function loadStatBoardForRace(
  race: UpcomingRace,
  evaluated: EvaluatedHorseEntry[],
  ai: RaceAiPredictionBundle | null,
  lockedOdds: Record<string, { winOdds: number; popularity: number }> | null,
  marks: MarkPick[] = []
): Promise<StatBoard> {
  const viewed = oddsRace(race, lockedOdds)
  if (!viewed.meetingDate || viewed.horses.length === 0) {
    return buildStatBoard(viewed, evalMap(evaluated), ai, emptyMaterials(), marks)
  }
  if (isMaidenOrJumpRace(viewed)) {
    return buildStatBoard(viewed, evalMap(evaluated), ai, emptyMaterials(), marks)
  }
  const from = yearsAgo(viewed.meetingDate, isGradedCard(viewed) ? 10 : 5)
  const classKey = raceClassKey(viewed)
  const names = [...new Set(viewed.horses.map((horse) => horse.name.trim()).filter(Boolean))].sort()
  const jockeys = [...new Set(viewed.horses.map((horse) => horse.jockey.trim()).filter(Boolean))].sort()
  const trainers = [...new Set(viewed.horses.map((horse) => horse.trainer.trim()).filter(Boolean))].sort()
  const sires = [...new Set(viewed.horses.map((horse) => horse.sire.trim()).filter(Boolean))].sort()

  const materialsKey = `materials-csi15|${viewed.id}|${from}|${viewed.distance}|${classKey}|${jockeys.join(",")}|${trainers.join(",")}|${sires.join(",")}`
  const materials = await cached<StatMaterials>(
    materialsKey,
    async () => {
      try {
        return await readCachedStatMaterials(
          viewed.meetingDate,
          from,
          viewed.venue,
          viewed.surface,
          viewed.distance,
          classKey,
          names.join("\n"),
          jockeys.join("\n"),
          trainers.join("\n"),
          sires.join("\n")
        )
      } catch (error) {
        if (error instanceof Error && error.message === "EMPTY_STAT_MATERIALS") {
          return emptyMaterials()
        }
        return fetchStatMaterials(
          viewed.meetingDate,
          from,
          viewed.venue,
          viewed.surface,
          viewed.distance,
          classKey,
          names,
          jockeys,
          trainers,
          sires
        )
      }
    },
    (value) => !hasBaselinePodiumData(value),
    emptyMaterials(),
    false
  )
  return buildStatBoard(viewed, evalMap(evaluated), ai, materials, marks)
}

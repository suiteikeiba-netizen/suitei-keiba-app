// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import "server-only"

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
import { extractColdAxes, resolveEffectiveOdds } from "@/lib/recovery-judgment"
import { createServerSupabase as createSupabase } from "@/lib/supabase-server"
import {
  buildStatBoard,
  emptyMaterials,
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
  const key = `podium-csi15|${day}|${from}|${venue}|${surface}|${distance}|${raceClass}`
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
  const key = `podium-band-csi15|${day}|${from}|${surface}|${lo}|${hi}|${raceClass}`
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
      lowRoiCount: number
      highRoiCount: number
      goodFactorCount: number
      pureModalScore?: number
      modalHotCount?: number
      modalColdCount?: number
      modalColdAxes?: string[]
      pedigreeTurf?: PedigreeTurfSummary
      cushionPedigree?: CushionPedigreeSummary
      firstTimeTreasure?: FirstTimeTreasureSummary
      speedIndexTreasure?: SpeedIndexTreasureSummary
      heavyTurfPci?: HeavyTurfPciSummary
      paceTreasure?: PaceTreasureSummary
      reboundFrontRunner?: ReboundFrontRunnerSummary
    }
  > = {}
  for (const row of rows) {
    const snap = {
      lowRoiCount: row.evaluation.lowRoiCount ?? 0,
      highRoiCount: row.evaluation.highRoiCount ?? 0,
      goodFactorCount: row.evaluation.goodFactorCount ?? 0,
      pureModalScore: row.evaluation.modal15?.pureScore ?? row.evaluation.scoreBreakdown?.modal15Points ?? 0,
      modalHotCount: row.evaluation.modal15?.hotCount ?? 0,
      modalColdCount: row.evaluation.modal15?.coldCount ?? 0,
      modalColdAxes: extractColdAxes(row.evaluation),
      pedigreeTurf: row.evaluation.pedigreeTurf,
      cushionPedigree: row.evaluation.cushionPedigree,
      firstTimeTreasure: row.evaluation.firstTimeTreasure,
      speedIndexTreasure: row.evaluation.speedIndexTreasure,
      heavyTurfPci: row.evaluation.heavyTurfPci,
      paceTreasure: row.evaluation.paceTreasure,
      reboundFrontRunner: row.evaluation.reboundFrontRunner,
    }
    if (row.horseNumber > 0) map[String(row.horseNumber)] = snap
    if (row.horseName) map[`name:${row.horseName}`] = snap
  }
  return map
}

/** スコア計算とは別クエリ。失敗しても空の材料で返し、出走表自体は落とさない。 */
export async function loadStatBoardForRace(
  race: UpcomingRace,
  evaluated: EvaluatedHorseEntry[],
  ai: RaceAiPredictionBundle | null,
  lockedOdds: Record<string, { winOdds: number; popularity: number }> | null,
  marks: MarkPick[] = []
): Promise<StatBoard> {
  const viewed = oddsRace(race, lockedOdds)
  if (isMaidenOrJumpRace(viewed) || !viewed.meetingDate || viewed.horses.length === 0) {
    return buildStatBoard(viewed, evalMap(evaluated), ai, emptyMaterials(), marks)
  }
  const from = yearsAgo(viewed.meetingDate, isGradedCard(viewed) ? 10 : 5)
  const classKey = raceClassKey(viewed)
  const names = viewed.horses.map((horse) => horse.name)
  const jockeys = [...new Set(viewed.horses.map((horse) => horse.jockey.trim()).filter(Boolean))]
  const trainers = [...new Set(viewed.horses.map((horse) => horse.trainer.trim()).filter(Boolean))]
  const sires = [...new Set(viewed.horses.map((horse) => horse.sire.trim()).filter(Boolean))]

  const materialsKey = `materials-csi15|${viewed.id}|${from}|${viewed.distance}|${classKey}|${jockeys.join(",")}|${trainers.join(",")}|${sires.join(",")}`
  const materials = await cached<StatMaterials>(
    materialsKey,
    async () => {
      const podiumTask = (async () => {
        const podiumExact = await loadPodium(viewed.meetingDate, from, viewed.venue, viewed.surface, viewed.distance, classKey)
        const exactRaces = new Set(podiumExact.map((row) => row.raceKey)).size
        const podiumBand =
          exactRaces >= 8
            ? ([] as PodiumSnap[])
            : await loadPodiumBand(viewed.meetingDate, from, viewed.surface, viewed.distance, classKey)
        return { podiumExact, podiumBand }
      })()

      const startsAndBroodTask = (async () => {
        const startsByHorse = await loadStarts(viewed.meetingDate, names)
        const broodNames = [
          ...new Set(
            Object.values(startsByHorse.byHorse).flatMap((starts) =>
              starts.map((start) => start.broodmareSire.trim()).filter(Boolean)
            )
          ),
        ]
        const broodGroups = await mapPool(broodNames, 10, (name) =>
          loadBroodmare(viewed.meetingDate, from, viewed.venue, viewed.surface, viewed.distance, name)
        )
        return { startsByHorse, broodGroups }
      })()

      const [podiumResult, startsResult, jockeyGroups, trainerGroups, sireGroups, courseRpci] = await Promise.all([
        podiumTask,
        startsAndBroodTask,
        mapPool(jockeys, 10, (name) => loadJockey(viewed.meetingDate, from, viewed.venue, viewed.surface, viewed.distance, name)),
        mapPool(trainers, 10, (name) => loadTrainer(viewed.meetingDate, from, viewed.venue, viewed.surface, viewed.distance, name)),
        mapPool(sires, 10, (name) => loadSire(viewed.meetingDate, from, viewed.venue, viewed.surface, name)),
        loadCourseRpci(viewed.meetingDate, from, viewed.venue, viewed.surface, viewed.distance),
      ])

      return {
        podiumExact: podiumResult.podiumExact,
        podiumBand: podiumResult.podiumBand,
        jockeyRuns: jockeyGroups.flat(),
        trainerRuns: trainerGroups.flat(),
        sireRuns: sireGroups.flat(),
        broodmareRuns: startsResult.broodGroups.flat(),
        courseRpci,
        startsLoaded: startsResult.startsByHorse.ok,
        startsByHorse: startsResult.startsByHorse.byHorse,
      }
    },
    (value) => !value.startsLoaded || (value.podiumExact.length === 0 && value.podiumBand.length === 0),
    emptyMaterials(),
    false
  )
  return buildStatBoard(viewed, evalMap(evaluated), ai, materials, marks)
}

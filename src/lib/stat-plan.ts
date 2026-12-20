// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import type { AiHorsePredictionRecord, RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { isRideStreakGe4, rideFamiliarity } from "@/lib/card"
import type { PedigreeTurfSummary } from "@/lib/pedigree-turf-filter"
import {
  CUSHION_KENKON_TAG,
  isCushionKenkonPriorityHit,
  type CushionPedigreeSummary,
} from "@/lib/cushion-pedigree-filter"
import {
  FIRST_TIME_TREASURE_KENKON_TAG,
  isFirstTimeTreasureHit,
  type FirstTimeTreasureSummary,
} from "@/lib/first-time-treasure"
import {
  SPEED_INDEX_TREASURE_KENKON_TAG,
  isSpeedIndexTreasureHit,
  type SpeedIndexTreasureSummary,
} from "@/lib/speed-index-filter"
import {
  HEAVY_TURF_PCI_KENKON_TAG,
  isHeavyTurfPciSuperHoleHit,
  type HeavyTurfPciSummary,
} from "@/lib/heavy-turf-pci-filter"
import {
  PACE_TREASURE_KENKON_TAG,
  formatPaceTreasureBadge,
  isPaceTreasureSuperHoleHit,
  type PaceTreasureSummary,
} from "@/lib/pace-treasure-filter"
import {
  REBOUND_FRONT_RUNNER_KENKON_TAG,
  isReboundFrontRunnerSuperHoleHit,
  type ReboundFrontRunnerSummary,
} from "@/lib/rebound-front-runner-filter"
import {
  GRADED_PACE_TREASURE_KENKON_TAG,
  isGradedPaceTreasureHit,
  type GradedPaceTreasureSummary,
} from "@/lib/graded-pace-treasure-filter"
import {
  DIRT_OUTER_DEBUT_KENKON_TAG,
  isDirtOuterDebutTreasureHit,
  type DirtOuterDebutSummary,
} from "@/lib/dirt-outer-debut-filter"
import type { ForecastMark, MarkPick } from "@/lib/forecast"
import {
  isDangerPopularHorse,
  isDirtHoleCaution3RouteCException,
  isHoleCaution2Rescued,
  isModalMinefield,
  isPopularCaution2Rescued,
  isRecoveryOrMeasuredDanger,
  type CautionRescueContext,
} from "@/lib/recovery-judgment"
import { jockeyCanonicalKey } from "@/lib/jockey-name"
import { resolveGraded } from "@/lib/race-grade"
import { formatStatTicketLines } from "@/lib/ticket-lines"
import { pciBand } from "@/lib/time"
import { distanceBand, type PciBand } from "@/lib/types"
import { horseIdentityKey, type ConfirmedPayout, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"

/**
 * 既存のAIスコア・印・14項目・買い目プランとは独立した統計レイヤー。
 * ここを変えても evaluateRace / selectMarks / 発走ロックの中身は動かない。
 */

const BASELINE_MIN_RACES = 8
const BASELINE_FALLBACK_MIN_RACES = 3
const BASELINE_LAST_RESORT_MIN_RACES = 1
/** DBが全滅した極端ケースのみ。通常は podiumSurfaceWide で必ず上書きされる。 */
const BASELINE_TRACK_DEFAULT: Record<string, number> = { 芝: 64, ダート: 62, 障害: 60 }

/** 画面・APIキャッシュが「基準指数の処理完了」とみなす条件。新馬・障害の計算スキップ(source=skipped)も完了扱い。null基準の古いstatBoardは除外する。 */
export function isStatBoardBaselineReady(board: StatBoard | null | undefined) {
  if (board?.baseline?.source === "skipped") return true
  const value = board?.baseline?.value
  return value !== null && value !== undefined && Number.isFinite(value)
}

function mergePodiumSnaps(lists: PodiumSnap[][]) {
  const byRace = new Map<string, number[]>()
  for (const list of lists) {
    for (const snap of list) {
      if (!Number.isFinite(snap.speed) || snap.speed <= 1) continue
      const speeds = byRace.get(snap.raceKey) ?? []
      speeds.push(snap.speed)
      byRace.set(snap.raceKey, speeds)
    }
  }
  const merged: PodiumSnap[] = []
  for (const [raceKey, speeds] of byRace) {
    if (speeds.length === 0) continue
    const mean = speeds.reduce((sum, value) => sum + value, 0) / speeds.length
    merged.push({ raceKey, speed: mean })
  }
  return merged
}
const SIRE_COURSE_MIN = 20
const JOCKEY_COURSE_MIN = 15
const JOCKEY_DANGER_MIN = 10
const SIRE_RPCI_MIN = 15
const PCI_GOOD_MIN = 3
const HOLE_ODDS_MIN = 10
const HOLE_ODDS_MAX = 100

export type StatBadge = {
  id: string
  label: string
  detail: string
  tone: "hot" | "danger"
}

export type StatHorseView = {
  number: number
  name: string
  badges: StatBadge[]
  prevSpeedIndex?: number | null
}

export type StatTicketKind = "単勝" | "複勝" | "ワイド" | "馬連" | "馬単" | "3連複" | "3連単"

export type StatTicket = {
  kind: StatTicketKind
  horses: number[]
  text: string
}

export type StatPlanView = {
  id: "kenkon" | "ai"
  title: string
  active: boolean
  summary: string
  lines: string[]
  tickets: StatTicket[]
  pointCount: number
}

export type StatBoard = {
  baseline: {
    value: number | null
    races: number
    source: "exact" | "band" | "venue-open" | "surface-open" | "near" | "surface-wide" | "none" | "skipped"
    label: string
  }
  upset: { on: boolean; guard: string; reasons: string[] }
  horses: StatHorseView[]
  kenkon: StatPlanView
  aiPlan: StatPlanView
  graded: boolean
  /** 新馬・障害・期待値不足による完全見送り判定（平場のみ・印非表示） */
  dataPass?: { on: boolean; reason: string }
  /** 重賞の期待値不足による統計見送り判定（参考印は必ず公開・3区分統計除外） */
  gradedStatPass?: { on: boolean; reason: string }
}

export type HorseStartSnap = {
  date: string
  surface: string
  finish: number
  speed: number | null
  pci: number | null
  broodmareSire: string
}

export type JockeyRunSnap = {
  jockeyKey: string
  distance: number
  gate: number
  runningStyle: string
  finish: number
  winOdds: number
  placeOdds: number
}

export type PedigreeRunSnap = {
  name: string
  distance: number
  finish: number
  winOdds: number
  placeOdds: number
  rpci: number | null
}

export type PodiumSnap = {
  raceKey: string
  speed: number
}

export type TrainerRunSnap = {
  name: string
  distance: number
  finish: number
  winOdds: number
  placeOdds: number
}

export type StatMaterials = {
  podiumExact: PodiumSnap[]
  podiumBand: PodiumSnap[]
  /** 優先2：同場・同トラック・同距離（新馬除く・全クラス） */
  podiumVenueOpen: PodiumSnap[]
  /** 優先3：同トラック・同距離（全場・新馬除く） */
  podiumSurfaceOpen: PodiumSnap[]
  /** 優先4：同トラック・距離±200m（新馬除く） */
  podiumNear: PodiumSnap[]
  /** 最終：同トラック全距離（新馬除く） */
  podiumSurfaceWide: PodiumSnap[]
  jockeyRuns: JockeyRunSnap[]
  trainerRuns?: TrainerRunSnap[]
  sireRuns: PedigreeRunSnap[]
  broodmareRuns: PedigreeRunSnap[]
  courseRpci: number[]
  startsLoaded: boolean
  startsByHorse: Record<string, HorseStartSnap[]>
}

type EvalSnap = {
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
}

type Signal = {
  horse: UpcomingHorse
  key: string
  label: string
  badges: StatBadge[]
  trackSpeed: number | null
  prevSpeedIndex: number | null
  belowBaseline: boolean
  rebound: boolean
  plus3Rebound: boolean
  pciFit: boolean
  youngBlood: boolean
  broodmareFit: boolean
  jockeyDanger: boolean
  affinity: number
  ev: number | null
  familiar: boolean
  mark: ForecastMark | null
  measuredDanger: boolean
  dangerPopular: boolean
  popularCaution2Rescued: boolean
  holeCaution2Rescued: boolean
  dirtCaution3RouteC: boolean
  hotBadgeCount: number
  aiProb: number
  pureModalScore: number
  modalHotCount: number
  modalColdCount: number
  pedigreeTurf?: PedigreeTurfSummary
  cushionPedigree?: CushionPedigreeSummary
  firstTimeTreasure?: FirstTimeTreasureSummary
  isFirstTimeTreasure: boolean
  speedIndexTreasure?: SpeedIndexTreasureSummary
  isSpeedIndexTreasure: boolean
  heavyTurfPci?: HeavyTurfPciSummary
  isHeavyTurfPciSuperHole: boolean
  paceTreasure?: PaceTreasureSummary
  isPaceTreasureSuperHole: boolean
  reboundFrontRunner?: ReboundFrontRunnerSummary
  isReboundFrontRunnerSuperHole: boolean
  gradedPaceTreasure?: GradedPaceTreasureSummary
  isGradedPaceTreasure: boolean
  dirtOuterDebut?: DirtOuterDebutSummary
  isDirtOuterDebutTreasure: boolean
  isCushionKenkonPriority: boolean
}

function compactName(value: string) {
  return value.replace(/[\s\u3000]+/g, "").trim()
}

export function raceClassKey(race: Pick<UpcomingRace, "raceName" | "raceCondition" | "gradeCode">) {
  if (resolveGraded(race)) return "重賞"
  const text = `${race.raceCondition ?? ""} ${race.raceName}`
  if (text.includes("新馬") || text.includes("メイクデビュー")) return "新馬"
  if (text.includes("未勝利") || text.includes("未出走")) return "未勝利"
  if (text.includes("1勝") || text.includes("500万") || text.includes("５００万")) return "1勝"
  if (text.includes("2勝") || text.includes("1000万") || text.includes("１０００万")) return "2勝"
  if (text.includes("3勝") || text.includes("1600万") || text.includes("１６００万")) return "3勝"
  return "OP"
}

/** 新馬戦（メイクデビュー）または障害戦（障害未勝利・障害OP・障害重賞）を無条件の完全見送り対象として判定する。 */
export function isMaidenOrJumpRace(
  race: Pick<UpcomingRace, "surface" | "raceName" | "raceCondition" | "gradeCode">
): boolean {
  if (race.surface === "障害") return true
  const text = `${race.raceCondition ?? ""} ${race.raceName}`
  if (text.includes("障害") || text.includes("ジャンプ")) return true
  return raceClassKey(race) === "新馬"
}

/** 平場の期待値不足・赤字ゾーン見送り判定。 */
export function flatLowEvPassReason(input: {
  ev: number | null
  winOdds: number
  hotBadgeCount: number
}): string {
  const { ev, winOdds, hotBadgeCount } = input
  if (winOdds >= 1.0 && winOdds <= 1.9 && ev !== null && ev < 85) {
    return `軸候補が単勝${winOdds.toFixed(1)}倍・期待値${Math.round(ev)}%（85%未満の赤字ゾーン）のため完全見送り`
  }
  if (winOdds >= 5.0 && winOdds <= 9.9 && hotBadgeCount === 0) {
    return `軸候補が単勝${winOdds.toFixed(1)}倍（5.0〜9.9倍の赤字ゾーン）かつ実測プラス根拠なしのため完全見送り`
  }
  if (ev !== null && ev < 100 && hotBadgeCount === 0) {
    return `軸候補の期待値${Math.round(ev)}%（100%未満）かつ実測プラス根拠なしのため完全見送り`
  }
  return ""
}

export function isHandicapRace(race: Pick<UpcomingRace, "raceName" | "raceCondition">) {
  return `${race.raceCondition ?? ""} ${race.raceName}`.includes("ハンデ")
}

export function isTwoYearOldRace(race: Pick<UpcomingRace, "raceName" | "raceCondition">) {
  return /2歳|２歳/.test(`${race.raceCondition ?? ""} ${race.raceName}`)
}

export function isOpenRace(race: Pick<UpcomingRace, "raceName" | "raceCondition" | "gradeCode">) {
  if (resolveGraded(race)) return false
  const grade = (race.gradeCode ?? "").trim().toUpperCase()
  if (grade === "L") return true
  return raceClassKey(race) === "OP"
}

export function isGradedCard(race: Pick<UpcomingRace, "raceName" | "raceCondition" | "gradeCode">) {
  return resolveGraded(race) !== null
}

function inHoleOdds(odds: number) {
  return Number.isFinite(odds) && odds >= HOLE_ODDS_MIN && odds < HOLE_ODDS_MAX
}

function pairRoi(runs: { finish: number; winOdds: number; placeOdds: number }[]) {
  const starts = runs.length
  if (starts === 0) return null
  let winReturn = 0
  let placeReturn = 0
  for (const run of runs) {
    if (run.finish === 1 && run.winOdds > 0) winReturn += run.winOdds * 100
    if (run.finish >= 1 && run.finish <= 3 && run.placeOdds > 0) placeReturn += run.placeOdds * 100
  }
  const stake = starts * 100
  const winRoi = (winReturn / stake) * 100
  const placeRoi = (placeReturn / stake) * 100
  return { starts, winRoi, placeRoi, avg: (winRoi + placeRoi) / 2 }
}

function baselineFrom(runs: PodiumSnap[]) {
  const byRace = new Map<string, number[]>()
  for (const run of runs) {
    if (!Number.isFinite(run.speed) || run.speed <= 1) continue
    const list = byRace.get(run.raceKey) ?? []
    list.push(run.speed)
    byRace.set(run.raceKey, list)
  }
  const means: number[] = []
  for (const speeds of byRace.values()) {
    if (speeds.length === 0) continue
    means.push(speeds.reduce((sum, value) => sum + value, 0) / speeds.length)
  }
  if (means.length === 0) return { value: null as number | null, races: 0 }
  const avg = means.reduce((sum, value) => sum + value, 0) / means.length
  return { value: Math.round(avg), races: means.length }
}

function resolveCourseBaseline(
  race: Pick<UpcomingRace, "venue" | "surface" | "distance">,
  classKey: string,
  band: ReturnType<typeof distanceBand>,
  materials: Pick<
    StatMaterials,
    | "podiumExact"
    | "podiumBand"
    | "podiumVenueOpen"
    | "podiumSurfaceOpen"
    | "podiumNear"
    | "podiumSurfaceWide"
  >
): StatBoard["baseline"] {
  const tiers: {
    source: StatBoard["baseline"]["source"]
    snaps: PodiumSnap[]
    min: number
    label: (races: number, sparse: boolean) => string
  }[] = [
    {
      source: "exact",
      snaps: materials.podiumExact,
      min: BASELINE_MIN_RACES,
      label: (races, sparse) =>
        `${race.venue}${race.surface}${race.distance}m・${classKey}（${races}レースの上位3頭平均${sparse ? "・少数サンプル" : ""}）`,
    },
    {
      source: "band",
      snaps: materials.podiumBand,
      min: BASELINE_MIN_RACES,
      label: (races, sparse) =>
        `${race.surface}${band}・${classKey}で補完（${races}レースの上位3頭平均${sparse ? "・少数サンプル" : ""}）`,
    },
    {
      source: "venue-open",
      snaps: materials.podiumVenueOpen,
      min: BASELINE_FALLBACK_MIN_RACES,
      label: (races, sparse) =>
        `${race.venue}${race.surface}${race.distance}m・クラス横断（新馬除く・${races}レース${sparse ? "・少数サンプル" : ""}）`,
    },
    {
      source: "surface-open",
      snaps: materials.podiumSurfaceOpen,
      min: BASELINE_FALLBACK_MIN_RACES,
      label: (races, sparse) =>
        `全場${race.surface}${race.distance}m・クラス横断（新馬除く・${races}レース${sparse ? "・少数サンプル" : ""}）`,
    },
    {
      source: "near",
      snaps: materials.podiumNear,
      min: BASELINE_FALLBACK_MIN_RACES,
      label: (races, sparse) =>
        `${race.surface}${Math.max(800, race.distance - 200)}〜${race.distance + 200}m・クラス横断（新馬除く・${races}レース${sparse ? "・少数サンプル" : ""}）`,
    },
    {
      source: "surface-wide",
      snaps: materials.podiumSurfaceWide,
      min: BASELINE_LAST_RESORT_MIN_RACES,
      label: (races, sparse) =>
        `全場${race.surface}・距離横断（新馬除く・${races}レースの上位3頭平均${sparse ? "・少数サンプル" : ""}）`,
    },
  ]
  for (const tier of tiers) {
    const stats = baselineFrom(tier.snaps)
    if (stats.value !== null && stats.races >= tier.min) {
      return {
        value: stats.value,
        races: stats.races,
        source: tier.source,
        label: tier.label(stats.races, false),
      }
    }
  }
  for (const tier of tiers) {
    const stats = baselineFrom(tier.snaps)
    if (stats.value !== null && stats.races >= BASELINE_LAST_RESORT_MIN_RACES) {
      return {
        value: stats.value,
        races: stats.races,
        source: tier.source,
        label: tier.label(stats.races, true),
      }
    }
  }
  const merged = mergePodiumSnaps(tiers.map((tier) => tier.snaps))
  const mergedStats = baselineFrom(merged)
  if (mergedStats.value !== null) {
    return {
      value: mergedStats.value,
      races: mergedStats.races,
      source: "surface-wide" as const,
      label: `全場${race.surface}・距離横断で最終補完（${mergedStats.races}レースの上位3頭平均・少数サンプル）`,
    }
  }
  const trackDefault = BASELINE_TRACK_DEFAULT[race.surface] ?? BASELINE_TRACK_DEFAULT.芝
  return {
    value: trackDefault,
    races: 0,
    source: "surface-wide" as const,
    label: `全場${race.surface}の代表基準値（過去データ未取得時の同トラック平均）`,
  }
}

type BaselinePodiumMaterials = Pick<
  StatMaterials,
  | "podiumExact"
  | "podiumBand"
  | "podiumVenueOpen"
  | "podiumSurfaceOpen"
  | "podiumNear"
  | "podiumSurfaceWide"
>

/** 基準指数用の過去指数を、次の段階フォールバックを引かずに確定できるか。 */
export function isBaselinePodiumSufficient(materials: BaselinePodiumMaterials) {
  const tiers: { snaps: PodiumSnap[]; min: number }[] = [
    { snaps: materials.podiumExact, min: BASELINE_MIN_RACES },
    { snaps: materials.podiumBand, min: BASELINE_MIN_RACES },
    { snaps: materials.podiumVenueOpen, min: BASELINE_FALLBACK_MIN_RACES },
    { snaps: materials.podiumSurfaceOpen, min: BASELINE_FALLBACK_MIN_RACES },
    { snaps: materials.podiumNear, min: BASELINE_FALLBACK_MIN_RACES },
    { snaps: materials.podiumSurfaceWide, min: BASELINE_LAST_RESORT_MIN_RACES },
  ]
  for (const tier of tiers) {
    const stats = baselineFrom(tier.snaps)
    if (stats.value !== null && stats.races >= tier.min) return true
  }
  for (const tier of tiers) {
    const stats = baselineFrom(tier.snaps)
    if (stats.value !== null && stats.races >= BASELINE_LAST_RESORT_MIN_RACES) return true
  }
  const merged = mergePodiumSnaps(tiers.map((tier) => tier.snaps))
  const mergedStats = baselineFrom(merged)
  return mergedStats.value !== null
}

function styleGroup(style: string): "front" | "back" | null {
  if (style === "逃げ" || style === "先行") return "front"
  if (style === "差し" || style === "追込") return "back"
  return null
}

function gateGroup(gate: number): "in" | "mid" | "out" | null {
  if (gate >= 1 && gate <= 2) return "in"
  if (gate >= 3 && gate <= 6) return "mid"
  if (gate >= 7 && gate <= 8) return "out"
  return null
}

const GATE_LABEL = { in: "内枠", mid: "中枠", out: "外枠" } as const
const STYLE_LABEL = { front: "前目", back: "後ろ" } as const

function sameBand(distance: number, target: number) {
  return distanceBand(distance) === distanceBand(target)
}

function horsePast(starts: HorseStartSnap[] | undefined, surface: string, known: boolean) {
  if (!known) {
    return {
      career: null as number | null,
      trackSpeed: null as number | null,
      prevSpeed: null as number | null,
      goodPci: [] as PciBand[],
      broodmare: "",
    }
  }
  const ordered = [...(starts ?? [])].sort((a, b) => b.date.localeCompare(a.date))
  const recent = ordered.slice(0, 5)
  let trackSpeed: number | null = null
  for (const start of recent) {
    if (start.surface !== surface || start.speed === null) continue
    if (trackSpeed === null || start.speed > trackSpeed) trackSpeed = start.speed
  }
  const prevSpeed = ordered[0]?.speed ?? null
  const bands = new Map<PciBand, number>()
  for (const start of ordered) {
    if (start.finish < 1 || start.finish > 3) continue
    const band = pciBand(start.pci)
    if (!band) continue
    bands.set(band, (bands.get(band) ?? 0) + 1)
  }
  const goodPci = [...bands.entries()].filter(([, count]) => count >= PCI_GOOD_MIN).map(([band]) => band)
  const broodmare = ordered.find((start) => start.broodmareSire.trim())?.broodmareSire.trim() ?? ""
  return { career: ordered.length as number | null, trackSpeed, prevSpeed, goodPci, broodmare }
}

function bestRpciBand(runs: PedigreeRunSnap[]) {
  const groups = new Map<PciBand, PedigreeRunSnap[]>()
  for (const run of runs) {
    const band = pciBand(run.rpci)
    if (!band) continue
    const list = groups.get(band) ?? []
    list.push(run)
    groups.set(band, list)
  }
  let best: { band: PciBand; placeRoi: number; starts: number } | null = null
  for (const [band, list] of groups) {
    if (list.length < SIRE_RPCI_MIN) continue
    const roi = pairRoi(list)
    if (!roi) continue
    if (!best || roi.placeRoi > best.placeRoi || (roi.placeRoi === best.placeRoi && roi.starts > best.starts)) {
      best = { band, placeRoi: roi.placeRoi, starts: roi.starts }
    }
  }
  return best?.band ?? null
}

function meanBand(values: number[]) {
  if (values.length === 0) return null
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  return pciBand(mean)
}

function favoriteHorse(horses: UpcomingHorse[]) {
  const active = horses.filter((horse) => !horse.scratched && horse.winOdds > 0)
  const marked = active.find((horse) => horse.popularity === 1)
  if (marked) return marked
  return [...active].sort((a, b) => a.winOdds - b.winOdds || a.number - b.number)[0] ?? null
}

function aiLookup(bundle: RaceAiPredictionBundle | null) {
  const byNumber = new Map<number, AiHorsePredictionRecord>()
  const byName = new Map<string, AiHorsePredictionRecord>()
  for (const horse of bundle?.horses ?? []) {
    if (horse.isScratched) continue
    if (horse.horseNumber > 0) byNumber.set(horse.horseNumber, horse)
    if (horse.horse) byName.set(horse.horse.trim(), horse)
  }
  return (horse: UpcomingHorse) =>
    (horse.number > 0 ? byNumber.get(horse.number) : undefined) ?? byName.get(horse.name.trim()) ?? null
}

function markLookup(marks: MarkPick[]) {
  const byNumber = new Map<number, ForecastMark>()
  const byName = new Map<string, ForecastMark>()
  for (const item of marks) {
    if (item.number > 0 && !byNumber.has(item.number)) byNumber.set(item.number, item.mark)
    const name = item.name.trim()
    if (name && !byName.has(name)) byName.set(name, item.mark)
  }
  return (horse: UpcomingHorse): ForecastMark | null =>
    (horse.number > 0 ? byNumber.get(horse.number) : undefined) ?? byName.get(horse.name.trim()) ?? null
}

const AXIS_MARKS: readonly ForecastMark[] = ["◎", "○", "▲", "☆"]
const FALLBACK_AXIS_MARKS: readonly ForecastMark[] = ["○", "▲", "☆"]
const PARTNER_MARKS: readonly ForecastMark[] = ["◎", "○", "▲", "☆", "△"]

function selectAiAxis(signals: Signal[]): Signal | null {
  const honmei = signals.find((item) => item.mark === "◎") ?? null
  if (honmei && !honmei.dangerPopular && !honmei.measuredDanger) return honmei
  for (const candidateMark of FALLBACK_AXIS_MARKS) {
    const nextAxis = signals.find((item) => item.mark === candidateMark && !item.measuredDanger)
    if (nextAxis) return nextAxis
  }
  return null
}

function selectAiPartners(head: Signal, signals: Signal[]): Signal[] {
  const isNewTreasure = (item: Signal) => item.isGradedPaceTreasure || item.isDirtOuterDebutTreasure
  const markedPartners = signals
    .filter(
      (item) =>
        item.key !== head.key &&
        !item.measuredDanger &&
        item.mark !== null &&
        PARTNER_MARKS.includes(item.mark)
    )
    .sort((a, b) => {
      const aTop = a.mark === "◎" || a.mark === "○" ? 0 : 1
      const bTop = b.mark === "◎" || b.mark === "○" ? 0 : 1
      if (aTop !== bTop) return aTop - bTop
      if (aTop === 1) {
        const tDiff = Number(isNewTreasure(b)) - Number(isNewTreasure(a))
        if (tDiff !== 0) return tDiff
      }
      return (
        PARTNER_MARKS.indexOf(a.mark!) - PARTNER_MARKS.indexOf(b.mark!) ||
        b.aiProb - a.aiProb ||
        b.hotBadgeCount - a.hotBadgeCount ||
        a.horse.number - b.horse.number
      )
    })
  const markedKeys = new Set(markedPartners.map((item) => item.key))
  const statPartners = signals
    .filter(
      (item) =>
        item.key !== head.key &&
        !markedKeys.has(item.key) &&
        !item.measuredDanger &&
        !(item.horse.winOdds >= HOLE_ODDS_MAX) &&
        (isNewTreasure(item) || (item.hotBadgeCount > 0 && !item.belowBaseline))
    )
    .sort(
      (a, b) =>
        Number(isNewTreasure(b)) - Number(isNewTreasure(a)) ||
        b.aiProb - a.aiProb ||
        b.hotBadgeCount - a.hotBadgeCount ||
        (b.ev ?? 0) - (a.ev ?? 0) ||
        a.horse.number - b.horse.number
    )
  return [...markedPartners, ...statPartners]
}

function buildFormationTrioTickets(axis: Signal, partners: Signal[]): StatTicket[] {
  const tickets: StatTicket[] = []
  const validPartners = partners.filter((p) => p.horse.number > 0 && p.horse.number !== axis.horse.number).slice(0, 5)
  if (axis.horse.number <= 0 || validPartners.length < 2) return tickets
  const secondRow = validPartners.slice(0, 2)
  const thirdRow = validPartners

  // 3連複フォーメーション：◎ － ○, ▲ － ○, ▲, ☆, △, ×（最大7点）
  const seenTrio = new Set<string>()
  for (const s of secondRow) {
    for (const t of thirdRow) {
      if (s.horse.number === t.horse.number) continue
      const key = [axis.horse.number, s.horse.number, t.horse.number].sort((a, b) => a - b).join("-")
      if (seenTrio.has(key)) continue
      seenTrio.add(key)
      tickets.push({
        kind: "3連複",
        horses: [axis.horse.number, s.horse.number, t.horse.number],
        text: `3連複 ${axis.label}-${s.label}-${t.label}`,
      })
    }
  }

  // 3連単フォーメーション：◎ → ○, ▲ → ○, ▲, ☆, △, ×（最大8点）
  for (const s of secondRow) {
    for (const t of thirdRow) {
      if (s.horse.number === t.horse.number) continue
      tickets.push({
        kind: "3連単",
        horses: [axis.horse.number, s.horse.number, t.horse.number],
        text: `3連単 ${axis.label}→${s.label}→${t.label}`,
      })
    }
  }

  return tickets
}

function buildGraded27Tickets(head: Signal, partnerPool: Signal[]): StatTicket[] {
  if (head.horse.number <= 0) return []
  const partners = partnerPool.filter((p) => p.horse.number > 0 && p.horse.number !== head.horse.number).slice(0, 5)
  if (partners.length === 0) return []
  const tickets: StatTicket[] = []

  // 単勝：◎（1点）
  tickets.push({
    kind: "単勝",
    horses: [head.horse.number],
    text: `単勝 ${head.label}`,
  })
  // 複勝：○（1点）
  const taikou = partners[0]!
  tickets.push({
    kind: "複勝",
    horses: [taikou.horse.number],
    text: `複勝 ${taikou.label}`,
  })
  // 馬連流し：◎ － ○, ▲, ☆, △, ×（最大5点）
  for (const p of partners) {
    tickets.push({
      kind: "馬連",
      horses: [head.horse.number, p.horse.number],
      text: `馬連 ${head.label}-${p.label}`,
    })
  }
  // 馬単流し：◎ → ○, ▲, ☆, △, ×（最大5点）
  for (const p of partners) {
    tickets.push({
      kind: "馬単",
      horses: [head.horse.number, p.horse.number],
      text: `馬単 ${head.label}→${p.label}`,
    })
  }
  // 3連複フォーメーション（7点）＋ 3連単フォーメーション（8点）
  tickets.push(...buildFormationTrioTickets(head, partners))
  return tickets
}

function buildAiPlanFromAxis(
  head: Signal | null,
  signals: Signal[],
  aiTitle: string,
  aiTarget: number,
  graded: boolean,
  pocketNote = "",
  pure15WinPick: Signal | null = null
): StatPlanView {
  if (head === null) {
    return emptyPlan("ai", aiTitle, "軸にできる印馬がいないため見送り")
  }
  const prependPure15Win = (baseTickets: StatTicket[]) => {
    if (!pure15WinPick || pure15WinPick.horse.number <= 0) return baseTickets
    const hasAlready = baseTickets.some(
      (t) => t.kind === "単勝" && t.horses.length === 1 && t.horses[0] === pure15WinPick.horse.number
    )
    if (hasAlready) return baseTickets
    const winTicket: StatTicket = {
      kind: "単勝",
      horses: [pure15WinPick.horse.number],
      text: `単勝 ${pure15WinPick.label}`,
    }
    return [winTicket, ...baseTickets]
  }
  const partnerPool = selectAiPartners(head, signals)
  if (graded) {
    // 重賞（GI・GII・GIII）専用27点構成：単勝1・複勝1・馬連流し5・馬単流し5・3連複フォーメーション7・3連単フォーメーション8＝27点
    const gradedPartners: Signal[] = []
    const usedKeys = new Set<string>([head.key])
    const addCandidate = (sig: Signal) => {
      if (gradedPartners.length >= 5) return
      if (usedKeys.has(sig.key) || sig.measuredDanger || sig.horse.number <= 0) return
      usedKeys.add(sig.key)
      gradedPartners.push(sig)
    }
    for (const sig of partnerPool) addCandidate(sig)
    // 6番手印「×」の安全馬を優先追加
    for (const sig of signals) {
      if (sig.mark === "×") addCandidate(sig)
    }
    // 危険馬除外等で5頭未満の場合は残りの安全馬からAI勝率・期待値順に補充（危険馬は厳格除外）
    if (gradedPartners.length < 5) {
      const safeRest = signals
        .filter((sig) => !usedKeys.has(sig.key) && !sig.measuredDanger && sig.horse.number > 0)
        .sort((a, b) => b.aiProb - a.aiProb || (b.ev ?? 0) - (a.ev ?? 0) || a.horse.number - b.horse.number)
      for (const sig of safeRest) addCandidate(sig)
    }
    const topFivePartners = gradedPartners.slice(0, 5)
    const tickets = buildGraded27Tickets(head, topFivePartners)
    const lines = planLines(tickets)
    if (tickets.length >= 2 && lines.length > 1) {
      const treasureNotes: string[] = []
      for (const sig of [head, ...topFivePartners]) {
        if (sig.isGradedPaceTreasure) {
          treasureNotes.push(`${GRADED_PACE_TREASURE_KENKON_TAG}${sig.horse.number}番${sig.horse.name}`)
        } else if (sig.isDirtOuterDebutTreasure) {
          treasureNotes.push(`${DIRT_OUTER_DEBUT_KENKON_TAG}${sig.horse.number}番${sig.horse.name}`)
        }
      }
      const baseLabel =
        pocketNote
          ? pocketNote
          : head.ev !== null && head.ev >= 100
            ? "【重賞EV100%超・単勝期待値特化軸】重賞専用27点構成（単勝1・複勝1・馬連5・馬単5・3連複7・3連単8）"
            : "重賞専用27点構成（単勝1・複勝1・馬連5・馬単5・3連複7・3連単8）"
      const evLabel = treasureNotes.length > 0 ? `${treasureNotes.join(" ／ ")} ／ ${baseLabel}` : baseLabel
      return {
        id: "ai",
        title: aiTitle,
        active: true,
        summary: evLabel,
        lines,
        tickets,
        pointCount: tickets.length,
      }
    }
    return emptyPlan("ai", aiTitle, "買い目を組めませんでした")
  }
  const valueHolePartners = partnerPool.filter(
    (item) => item.familiar && item.ev !== null && item.ev >= 100 && inHoleOdds(item.horse.winOdds)
  )
  const baseTickets = fitTickets([head], partnerPool, aiTarget, valueHolePartners.length >= 2).filter(
    (ticket) => ticket.horses.length > 0
  )
  const tickets = prependPure15Win(baseTickets)
  const lines = planLines(tickets)
  if (tickets.length >= 2 && lines.length > 1) {
    const includedNums = new Set(tickets.flatMap((t) => t.horses))
    const treasureNotes = signals
      .filter((sig) => includedNums.has(sig.horse.number) && (sig.isGradedPaceTreasure || sig.isDirtOuterDebutTreasure))
      .map((sig) =>
        sig.isDirtOuterDebutTreasure
          ? `${DIRT_OUTER_DEBUT_KENKON_TAG}${sig.horse.number}番${sig.horse.name}`
          : `${GRADED_PACE_TREASURE_KENKON_TAG}${sig.horse.number}番${sig.horse.name}`
      )
    const summaryText =
      treasureNotes.length > 0
        ? [treasureNotes.join(" ／ "), pocketNote].filter(Boolean).join(" ／ ")
        : pocketNote
    return {
      id: "ai",
      title: aiTitle,
      active: true,
      summary: summaryText,
      lines,
      tickets,
      pointCount: tickets.length,
    }
  }
  return emptyPlan("ai", aiTitle, "買い目を組めませんでした")
}

/**
 * 出力前自動検閲ガード（アサーション・強制矯正）。
 * 1. 重賞レース（G1〜G3）は必ず重賞専用プランとして判定・タイトル付与する。
 * 2. 通常・重賞プランの軸馬は必ず有効な印馬（◎・○・▲・☆）であることを保証する。
 * 3. 通常・重賞プランの軸・相手に危険条件該当馬（3/14以上 OR 騎手枠脚質危険）が1頭も含まれないことを保証する。
 */
function guardStatBoardOutput(
  board: StatBoard,
  signals: Signal[],
  race: UpcomingRace,
  aiTarget: number
): StatBoard {
  if (board.dataPass?.on) {
    return {
      ...board,
      graded: false,
      kenkon: emptyPlan("kenkon", "【データ見送りレース（印・買い目なし）】", board.dataPass.reason),
      aiPlan: emptyPlan("ai", "【データ見送りレース（印・買い目なし）】", board.dataPass.reason),
    }
  }
  if (board.gradedStatPass?.on) {
    return {
      ...board,
      graded: true,
      aiPlan: emptyPlan("ai", "【重賞・統計見送り（参考印のみ公開）】", board.gradedStatPass.reason),
    }
  }
  const gradeInfo = resolveGraded(race)
  const expectedGraded = gradeInfo !== null
  const expectedTitle = gradeInfo
    ? `【重賞専用プラン】${gradeInfo.label}`
    : "【AI推奨・最適買い目プラン】"

  let aiPlan = board.aiPlan
  let graded = board.graded
  let needsRebuild = false

  if (graded !== expectedGraded) {
    graded = expectedGraded
    needsRebuild = true
  }
  if (aiPlan.title !== expectedTitle) {
    aiPlan = { ...aiPlan, title: expectedTitle }
  }

  if (aiPlan.active) {
    const byNumber = new Map<number, Signal>()
    for (const signal of signals) {
      if (signal.horse.number > 0) byNumber.set(signal.horse.number, signal)
    }
    const axisNumbers = new Set<number>()
    const allNumbers = new Set<number>()
    for (const ticket of aiPlan.tickets) {
      // 純粋15軸単勝特注の追加単勝や重賞の複勝○は別馬番の単発券として許可（軸チェックは連系馬券で行う）
      if (ticket.horses.length > 0 && ticket.kind !== "単勝" && ticket.kind !== "複勝") {
        axisNumbers.add(ticket.horses[0]!)
      }
      for (const num of ticket.horses) allNumbers.add(num)
    }
    if (axisNumbers.size === 0) {
      for (const ticket of aiPlan.tickets) {
        if (ticket.horses.length > 0) axisNumbers.add(ticket.horses[0]!)
      }
    }

    const expectedAxis = selectAiAxis(signals)
    if (axisNumbers.size !== 1 || !expectedAxis) {
      needsRebuild = true
    } else {
      const [axisNum] = [...axisNumbers]
      const axisSignal = byNumber.get(axisNum!)
      if (
        !axisSignal ||
        axisSignal.mark === null ||
        !AXIS_MARKS.includes(axisSignal.mark) ||
        axisSignal.measuredDanger ||
        (axisSignal.mark === "◎" && axisSignal.dangerPopular) ||
        axisSignal.key !== expectedAxis.key
      ) {
        needsRebuild = true
      }
    }

    if (!needsRebuild) {
      for (const num of allNumbers) {
        const sig = byNumber.get(num)
        if (!sig || sig.measuredDanger) {
          needsRebuild = true
          break
        }
      }
    }
  }

  if (needsRebuild) {
    const safeAxis = selectAiAxis(signals)
    const safeTarget = pointTarget(signals.length, expectedGraded ? "graded" : "normal")
    aiPlan = buildAiPlanFromAxis(safeAxis, signals, expectedTitle, Math.min(aiTarget, safeTarget), expectedGraded)
  }

  return {
    ...board,
    graded: expectedGraded,
    aiPlan,
  }
}

function expectedRoi(prob: number, odds: number) {
  if (!Number.isFinite(prob) || prob <= 0 || !Number.isFinite(odds) || odds <= 0) return null
  return Math.round(prob * 100 * odds)
}

function emptyPlan(id: "kenkon" | "ai", title: string, summary: string): StatPlanView {
  return { id, title, active: false, summary, lines: [], tickets: [], pointCount: 0 }
}

function ticketCount(axisCount: number, partners: number, trio: boolean) {
  const pairs = (axisCount >= 2 ? 1 : 0) + axisCount * partners
  const trioPoints = trio && partners >= 2 ? (partners * (partners - 1)) / 2 : 0
  return axisCount * 2 + pairs * 2 + trioPoints
}

function horseLabel(horse: Pick<UpcomingHorse, "number" | "name">) {
  return horse.number > 0 ? String(horse.number) : horse.name
}

function buildTickets(axes: Signal[], partners: Signal[], trio: boolean): StatTicket[] {
  const tickets: StatTicket[] = []
  for (const axis of axes) {
    tickets.push({ kind: "単勝", horses: axis.horse.number > 0 ? [axis.horse.number] : [], text: `単勝 ${axis.label}` })
  }
  for (const axis of axes) {
    tickets.push({ kind: "複勝", horses: axis.horse.number > 0 ? [axis.horse.number] : [], text: `複勝 ${axis.label}` })
  }
  const pairs: [Signal, Signal][] = []
  if (axes.length >= 2) pairs.push([axes[0]!, axes[1]!])
  for (const axis of axes) {
    for (const partner of partners) {
      if (partner.key === axis.key) continue
      pairs.push([axis, partner])
    }
  }
  for (const [left, right] of pairs) {
    const nums = [left.horse.number, right.horse.number].filter((num) => num > 0)
    tickets.push({
      kind: "馬連",
      horses: nums.length === 2 ? nums : [],
      text: `馬連 ${left.label}-${right.label}`,
    })
  }
  for (const [left, right] of pairs) {
    const nums = [left.horse.number, right.horse.number].filter((num) => num > 0)
    tickets.push({
      kind: "ワイド",
      horses: nums.length === 2 ? nums : [],
      text: `ワイド ${left.label}-${right.label}`,
    })
  }
  if (trio && axes.length >= 1 && partners.length >= 2) {
    const head = axes[0]!
    for (let i = 0; i < partners.length; i += 1) {
      for (let j = i + 1; j < partners.length; j += 1) {
        const a = partners[i]!
        const b = partners[j]!
        const nums = [head.horse.number, a.horse.number, b.horse.number].filter((num) => num > 0)
        tickets.push({
          kind: "3連複",
          horses: nums.length === 3 ? nums : [],
          text: `3連複 ${head.label}-${a.label}-${b.label}`,
        })
      }
    }
  }
  return tickets
}

function fitTickets(axes: Signal[], pool: Signal[], target: number, allowTrio: boolean) {
  let best: StatTicket[] = []
  let bestCount = -1
  const trioOptions = allowTrio ? [false, true] : [false]
  for (let count = 0; count <= pool.length; count += 1) {
    for (const trio of trioOptions) {
      const points = ticketCount(axes.length, count, trio)
      if (points > target || points < axes.length * 2) continue
      if (points < bestCount) continue
      const tickets = buildTickets(axes, pool.slice(0, count), trio)
      if (tickets.length !== points) continue
      best = tickets
      bestCount = points
    }
  }
  return best
}

function planLines(tickets: StatTicket[]) {
  return formatStatTicketLines(tickets)
}

function pointTarget(field: number, mode: "kenkon" | "normal" | "graded") {
  if (mode === "kenkon") {
    if (field >= 16) return 12
    if (field >= 13) return 10
    return 8
  }
  if (mode === "graded") {
    return 6
  }
  if (field >= 16) return 10
  if (field >= 13) return 8
  return 6
}

export function buildStatBoard(
  race: UpcomingRace,
  evalByKey: Record<string, EvalSnap>,
  ai: RaceAiPredictionBundle | null,
  materials: StatMaterials,
  marks: MarkPick[] = []
): StatBoard {
  const maidenOrJump = isMaidenOrJumpRace(race)
  const gradeInfo = maidenOrJump ? null : resolveGraded(race)
  const graded = gradeInfo !== null
  const aiTitle = gradeInfo ? `【重賞専用プラン】${gradeInfo.label}` : "【AI推奨・最適買い目プラン】"
  const classKey = raceClassKey(race)
  const band = distanceBand(race.distance)
  const baseline = maidenOrJump
    ? {
        value: null,
        races: 0,
        source: "skipped" as const,
        label: "新馬戦・障害戦は基準指数対象外",
      }
    : resolveCourseBaseline(race, classKey, band, materials)

  const active = race.horses.filter((horse) => !horse.scratched)
  const pasts = new Map(
    active.map((horse) => [
      horseIdentityKey(horse),
      horsePast(materials.startsByHorse[compactName(horse.name)], race.surface, materials.startsLoaded),
    ])
  )
  const rankedSpeeds = active
    .map((horse) => ({ key: horseIdentityKey(horse), speed: pasts.get(horseIdentityKey(horse))?.trackSpeed ?? null }))
    .filter((item): item is { key: string; speed: number } => item.speed !== null)
  const speedRank = new Map<string, number>()
  const orderedSpeeds = [...rankedSpeeds].sort((a, b) => b.speed - a.speed || a.key.localeCompare(b.key))
  let lastSpeed = Number.POSITIVE_INFINITY
  let rank = 0
  orderedSpeeds.forEach((item, index) => {
    if (item.speed !== lastSpeed) rank = index + 1
    lastSpeed = item.speed
    speedRank.set(item.key, rank)
  })

  const jockeyKey = (name: string) => jockeyCanonicalKey(name)
  const sireKey = (name: string) => compactName(name)
  const courseJockey = materials.jockeyRuns.filter((run) => sameBand(run.distance, race.distance))
  const courseTrainer = (materials.trainerRuns ?? []).filter((run) => sameBand(run.distance, race.distance))
  const courseSire = materials.sireRuns.filter((run) => sameBand(run.distance, race.distance))
  const courseBrood = materials.broodmareRuns.filter((run) => sameBand(run.distance, race.distance))
  const expectedBand = meanBand(materials.courseRpci)

  const findAi = aiLookup(ai)
  const findMark = markLookup(marks)
  const signals: Signal[] = active.map((horse) => {
    const key = horseIdentityKey(horse)
    const past = pasts.get(key)
    const trackSpeed = past?.trackSpeed ?? null
    const belowBaseline = baseline.value !== null && trackSpeed !== null && trackSpeed < baseline.value
    const plus3 = baseline.value !== null && trackSpeed !== null && trackSpeed >= baseline.value + 3
    const over = baseline.value !== null && trackSpeed !== null && trackSpeed >= baseline.value
    const speedPlace = speedRank.get(key) ?? null
    const prevSpeed = past?.prevSpeed ?? horse.prevSpeedIndex
    const prevSpeedIndex =
      prevSpeed !== null && Number.isFinite(prevSpeed) ? Math.round(prevSpeed) : null
    const gap = trackSpeed !== null && prevSpeed !== null ? trackSpeed - prevSpeed : null
    const reboundCore = speedPlace !== null && speedPlace <= 3 && (horse.prevFinish ?? 0) >= 6 && gap !== null && gap >= 10
    const rebound = reboundCore && inHoleOdds(horse.winOdds)
    const plus3Rebound = plus3 && (horse.prevFinish ?? 0) >= 6 && gap !== null && gap >= 10
    const evalSnap = evalByKey[key] ?? { lowRoiCount: 0, highRoiCount: 0, goodFactorCount: 0 }
    const aiHorse = findAi(horse)
    const prob = aiHorse && Number.isFinite(aiHorse.aiWinProb) ? aiHorse.aiWinProb : 0
    const ev = expectedRoi(prob, horse.winOdds)
    const goodPci = past?.goodPci ?? []
    const horseSireAllRuns = materials.sireRuns.filter((run) => sireKey(run.name) === sireKey(horse.sire))
    const sireRpci = bestRpciBand(horseSireAllRuns)
    const pciFit =
      expectedBand !== null &&
      inHoleOdds(horse.winOdds) &&
      (goodPci.includes(expectedBand) || (sireRpci !== null && sireRpci === expectedBand))
    const sireRuns = courseSire.filter((run) => sireKey(run.name) === sireKey(horse.sire))
    const sireRoi = pairRoi(sireRuns)
    const youngClass = classKey === "未勝利" || classKey === "1勝"
    const career = past?.career ?? null
    const youngBlood =
      youngClass &&
      career !== null &&
      career <= 3 &&
      inHoleOdds(horse.winOdds) &&
      sireRoi !== null &&
      sireRoi.starts >= SIRE_COURSE_MIN &&
      sireRoi.placeRoi >= 100
    const broodName = past?.broodmare ?? ""
    const broodRuns = broodName ? courseBrood.filter((run) => sireKey(run.name) === sireKey(broodName)) : []
    const broodRoi = pairRoi(broodRuns)
    const broodmareFit = broodRoi !== null && broodRoi.starts >= SIRE_COURSE_MIN && broodRoi.placeRoi >= 100
    const jk = jockeyKey(horse.jockey)
    const jockeyRuns = courseJockey.filter((run) => run.jockeyKey === jk)
    const jockeyRoi = pairRoi(jockeyRuns)
    const jockeyFit = jockeyRoi !== null && jockeyRoi.starts >= JOCKEY_COURSE_MIN && jockeyRoi.avg >= 100
    const trName = sireKey(horse.trainer)
    const trainerRuns = trName ? courseTrainer.filter((run) => sireKey(run.name) === trName) : []
    const trainerRoi = pairRoi(trainerRuns)
    const trainerFit = trainerRoi !== null && trainerRoi.starts >= JOCKEY_COURSE_MIN && trainerRoi.avg >= 100
    const sireFit = sireRoi !== null && sireRoi.starts >= SIRE_COURSE_MIN && sireRoi.placeRoi >= 100
    const gate = gateGroup(horse.gate)
    const style = styleGroup(horse.runningStyle)
    const dangerRuns =
      gate && style
        ? jockeyRuns.filter((run) => gateGroup(run.gate) === gate && styleGroup(run.runningStyle) === style)
        : []
    const dangerRoi = pairRoi(dangerRuns)
    const jockeyDanger = dangerRoi !== null && dangerRoi.starts >= JOCKEY_DANGER_MIN && dangerRoi.avg <= 50
    const affinity = evalSnap.highRoiCount + evalSnap.goodFactorCount + (ev !== null && ev >= 100 ? 1 : 0)
    const familiarKind = rideFamiliarity(horse)
    const familiar = familiarKind === "continue" || familiarKind === "return"
    const mark = findMark(horse)
    const unifiedCold = evalSnap.modalColdCount ?? evalSnap.lowRoiCount
    const unifiedHot = evalSnap.modalHotCount ?? evalSnap.highRoiCount
    const hasTreasureFilter = Boolean(
      evalSnap.pedigreeTurf?.isSpecial ||
        (evalSnap.cushionPedigree?.isCushionPedigreeGood && !evalSnap.cushionPedigree?.isCushionMine) ||
        evalSnap.firstTimeTreasure?.baseQualified ||
        evalSnap.firstTimeTreasure?.hasFirstTimeJockeyMatch
    )
    const rescueCtx: CautionRescueContext | undefined =
      evalSnap.modalColdAxes || typeof evalSnap.modalCourseHotCount === "number"
        ? {
            coldAxes: evalSnap.modalColdAxes,
            hotCount: unifiedHot,
            courseHotCount: evalSnap.modalCourseHotCount,
            hasTreasureFilter,
          }
        : undefined
    const popularCaution2Rescued = isPopularCaution2Rescued(
      unifiedCold,
      jockeyDanger,
      horse.winOdds,
      horse.popularity,
      rescueCtx
    )
    const measuredDanger = isRecoveryOrMeasuredDanger(unifiedCold, jockeyDanger, horse.winOdds, rescueCtx)
    const dangerPopular = isDangerPopularHorse(horse.popularity, unifiedCold, jockeyDanger, horse.winOdds, rescueCtx)
    const minefield = isModalMinefield(unifiedCold, rescueCtx)
    const holeCaution2Rescued = isHoleCaution2Rescued({
      coldCount: unifiedCold,
      jockeyGateDanger: jockeyDanger,
      winOdds: horse.winOdds,
      surface: race.surface,
      ev,
      pedigreeTurfSpecial: evalSnap.pedigreeTurf?.isSpecial,
      firstTimeJockeyHot: evalSnap.firstTimeTreasure?.hasFirstTimeJockeyMatch,
    })
    const dirtCaution3RouteC = isDirtHoleCaution3RouteCException({
      coldCount: unifiedCold,
      jockeyGateDanger: jockeyDanger,
      surface: race.surface,
      winOdds: horse.winOdds,
      ev,
    })
    const badges: StatBadge[] = []
    if (plus3) {
      badges.push({
        id: "baseline-plus3",
        label: "基準点+3超",
        tone: "hot",
        detail: `過去5走以内の同トラック最高指数${trackSpeed}が基準点${baseline.value}を${(trackSpeed ?? 0) - (baseline.value ?? 0)}上回る`,
      })
    } else if (over) {
      badges.push({
        id: "baseline-over",
        label: "基準点超え",
        tone: "hot",
        detail: `過去5走以内の同トラック最高指数${trackSpeed}が基準点${baseline.value}以上`,
      })
    }
    if (rebound) {
      badges.push({
        id: "rebound",
        label: "巻き返し穴",
        tone: "hot",
        detail: `同トラック最高指数がメンバー${speedPlace}位、前走${horse.prevFinish}着、指数差${gap}、単勝${horse.winOdds.toFixed(1)}倍（実測単回収84.64%）`,
      })
    }
    if (pciFit && expectedBand) {
      badges.push({
        id: "pci-fit",
        label: "PCI適性合致",
        tone: "hot",
        detail: `好走PCI帯または種牡馬の得意RPCI帯が今走予想RPCI帯（${expectedBand}）と一致、単勝${horse.winOdds.toFixed(1)}倍（実測単回収85.18〜88.23%）`,
      })
    }
    if (youngBlood && sireRoi) {
      badges.push({
        id: "young-blood",
        label: "若駒得意血統",
        tone: "hot",
        detail: `${classKey}・キャリア${past?.career ?? 0}戦、種牡馬×コース複勝回収${sireRoi.placeRoi.toFixed(0)}%（${sireRoi.starts}走）、単勝${horse.winOdds.toFixed(1)}倍（実測単回収99.65%）`,
      })
    }
    if (broodmareFit && broodRoi) {
      badges.push({
        id: "broodmare-course",
        label: "母父コース得意",
        tone: "hot",
        detail: `母父×コース複勝回収${broodRoi.placeRoi.toFixed(0)}%（${broodRoi.starts}走）`,
      })
    }
    if (sireFit && sireRoi) {
      badges.push({
        id: "sire-course",
        label: "種牡馬コース得意",
        tone: "hot",
        detail: `種牡馬×コース複勝回収${sireRoi.placeRoi.toFixed(0)}%（${sireRoi.starts}走）`,
      })
    }
    if (trainerFit && trainerRoi) {
      badges.push({
        id: "trainer-course",
        label: "コース好相性調教師",
        tone: "hot",
        detail: `調教師×コース${trainerRoi.starts}走、単複平均${trainerRoi.avg.toFixed(0)}%`,
      })
    }
    if (jockeyFit && jockeyRoi) {
      badges.push({
        id: "jockey-course",
        label: "コース好相性騎手",
        tone: "hot",
        detail: `騎手×コース${jockeyRoi.starts}走、単複平均${jockeyRoi.avg.toFixed(0)}%`,
      })
    }
    if (jockeyDanger && dangerRoi && gate && style) {
      badges.push({
        id: "jockey-gate-danger",
        label: "騎手枠脚質危険",
        tone: "danger",
        detail: `騎手×コース×${GATE_LABEL[gate]}×${STYLE_LABEL[style]}が${dangerRoi.starts}走、単複平均${dangerRoi.avg.toFixed(0)}%（1〜3番人気時は単回収55〜59%台に急落）`,
      })
    }
    const hotBadgeCount = badges.filter((badge) => badge.tone === "hot").length
    const modalEvalSnap = evalByKey[key] ?? evalByKey[String(horse.number)]
    const markEntry = marks.find((m) => (horse.number > 0 ? m.number === horse.number : m.name.trim() === horse.name.trim()))
    const pureModalScore = modalEvalSnap?.pureModalScore ?? markEntry?.pureModalScore ?? 0
    const modalHotCount = modalEvalSnap?.modalHotCount ?? markEntry?.modalHotCount ?? 0
    const modalColdCount = modalEvalSnap?.modalColdCount ?? markEntry?.modalColdCount ?? 0
    return {
      horse,
      key,
      label: horseLabel(horse),
      badges,
      trackSpeed,
      prevSpeedIndex,
      belowBaseline,
      rebound,
      plus3Rebound,
      pciFit,
      youngBlood,
      broodmareFit,
      jockeyDanger,
      affinity,
      ev,
      familiar,
      mark,
      measuredDanger,
      dangerPopular,
      popularCaution2Rescued,
      holeCaution2Rescued,
      dirtCaution3RouteC,
      hotBadgeCount,
      aiProb: prob,
      pureModalScore,
      modalHotCount,
      modalColdCount,
      pedigreeTurf: modalEvalSnap?.pedigreeTurf,
      cushionPedigree: modalEvalSnap?.cushionPedigree,
      firstTimeTreasure: modalEvalSnap?.firstTimeTreasure,
      isFirstTimeTreasure:
        !measuredDanger &&
        isFirstTimeTreasureHit(modalEvalSnap?.firstTimeTreasure, horse, mark, dangerPopular),
      speedIndexTreasure: modalEvalSnap?.speedIndexTreasure,
      isSpeedIndexTreasure:
        !measuredDanger &&
        isSpeedIndexTreasureHit(modalEvalSnap?.speedIndexTreasure, horse, mark, dangerPopular),
      heavyTurfPci: modalEvalSnap?.heavyTurfPci,
      isHeavyTurfPciSuperHole:
        !measuredDanger &&
        isHeavyTurfPciSuperHoleHit(modalEvalSnap?.heavyTurfPci, horse, mark, dangerPopular),
      paceTreasure: modalEvalSnap?.paceTreasure,
      isPaceTreasureSuperHole:
        !measuredDanger &&
        isPaceTreasureSuperHoleHit(modalEvalSnap?.paceTreasure, horse, mark, dangerPopular),
      reboundFrontRunner: modalEvalSnap?.reboundFrontRunner,
      isReboundFrontRunnerSuperHole:
        !measuredDanger &&
        isReboundFrontRunnerSuperHoleHit(modalEvalSnap?.reboundFrontRunner, horse, dangerPopular),
      gradedPaceTreasure: modalEvalSnap?.gradedPaceTreasure,
      isGradedPaceTreasure:
        !measuredDanger &&
        isGradedPaceTreasureHit({
          summary: modalEvalSnap?.gradedPaceTreasure,
          horse,
          peers: active,
          aiWinProb: prob,
          expectedRoi: ev,
        }),
      dirtOuterDebut: modalEvalSnap?.dirtOuterDebut,
      isDirtOuterDebutTreasure:
        !measuredDanger &&
        isDirtOuterDebutTreasureHit({
          summary: modalEvalSnap?.dirtOuterDebut,
          horse,
          aiWinProb: prob,
          expectedRoi: ev,
          isDangerPopular: dangerPopular,
          isMinefield: minefield,
        }),
      isCushionKenkonPriority:
        !measuredDanger &&
        isCushionKenkonPriorityHit(modalEvalSnap?.cushionPedigree, horse, dangerPopular),
    }
  })

  const field = active.length
  const fav = favoriteHorse(active)
  const favOdds = fav?.winOdds ?? 0
  let guard = ""
  if (field > 0 && field <= 8) guard = "8頭以下"
  else if (isTwoYearOldRace(race)) guard = "2歳戦"
  else if (classKey === "新馬") guard = "新馬戦"
  else if (favOdds > 0 && favOdds <= 1.9) guard = "1番人気1.9倍以下"

  const reasons: string[] = []
  if (!guard && field > 0) {
    if (field >= 17 && field <= 18 && favOdds >= 3.5) reasons.push("17〜18頭で1番人気が3.5倍以上")
    if (field >= 15 && isHandicapRace(race) && race.surface === "芝") reasons.push("15頭以上の芝ハンデ")
    if (isHandicapRace(race) && favOdds >= 3.5) reasons.push("ハンデ戦で1番人気が3.5倍以上")
    if (isOpenRace(race) && favOdds >= 3.5) reasons.push("オープン（L含む）で1番人気が3.5倍以上")
    if (graded && isHandicapRace(race)) {
      const probs = [...signals].map((item) => item.aiProb).filter((prob) => prob > 0).sort((a, b) => b - a)
      if (probs.length >= 2 && (probs[0]! - probs[1]!) * 100 < 2) reasons.push("重賞ハンデでAI勝率1位と2位の差が2.0pt未満")
    }
    if (!graded && favOdds >= 3.5) {
      const dangerTop = signals.some(
        (item) =>
          item.horse.popularity >= 1 &&
          item.horse.popularity <= 2 &&
          item.measuredDanger
      )
      const valueHoles = signals.filter((item) => item.ev !== null && item.ev >= 100 && inHoleOdds(item.horse.winOdds)).length
      if (dangerTop && valueHoles >= 2) reasons.push("1番人気3.5倍以上で、1〜2番人気に危険人気馬があり、期待値100%超の穴馬候補が2頭以上")
      else if (dangerTop) reasons.push("1番人気3.5倍以上で、1〜2番人気に危険人気馬がある")
      else if (valueHoles >= 2) reasons.push("1番人気3.5倍以上で、期待値100%超の穴馬候補が2頭以上")
    }
    if (!graded && reasons.length > 0) {
      const hasTreasureRouteA = signals.some(
        (item) =>
          !item.cushionPedigree?.isCushionMine &&
          item.isFirstTimeTreasure &&
          !item.measuredDanger &&
          inHoleOdds(item.horse.winOdds)
      )
      const hasTreasureRouteB = signals.some(
        (item) =>
          !item.cushionPedigree?.isCushionMine &&
          item.isCushionKenkonPriority &&
          !item.measuredDanger &&
          inHoleOdds(item.horse.winOdds)
      )
      const hasTreasureRouteSpeed = signals.some(
        (item) =>
          !item.cushionPedigree?.isCushionMine &&
          item.isSpeedIndexTreasure &&
          !item.measuredDanger &&
          inHoleOdds(item.horse.winOdds)
      )
      const hasTreasureRouteHeavyTurfPci = signals.some(
        (item) =>
          !item.cushionPedigree?.isCushionMine &&
          item.isHeavyTurfPciSuperHole &&
          !item.measuredDanger &&
          inHoleOdds(item.horse.winOdds)
      )
      const hasTreasureRoutePace = signals.some(
        (item) =>
          !item.cushionPedigree?.isCushionMine &&
          item.isPaceTreasureSuperHole &&
          !item.measuredDanger &&
          inHoleOdds(item.horse.winOdds)
      )
      const hasTreasureRouteRebound = signals.some(
        (item) =>
          !item.cushionPedigree?.isCushionMine &&
          item.isReboundFrontRunnerSuperHole &&
          !item.measuredDanger &&
          inHoleOdds(item.horse.winOdds)
      )
      const hasTreasureRouteDirtOuterDebut = signals.some(
        (item) =>
          !item.cushionPedigree?.isCushionMine &&
          item.isDirtOuterDebutTreasure &&
          !item.measuredDanger &&
          inHoleOdds(item.horse.winOdds)
      )
      if (hasTreasureRouteA && hasTreasureRouteB) {
        reasons.push("お宝穴ルートA（厳密初条件）＋ルートB（クッション値血統特注）該当馬あり（優先発動）")
      } else if (hasTreasureRouteA) {
        reasons.push("お宝穴ルートA（厳密初条件）該当馬あり（優先発動）")
      } else if (hasTreasureRouteB) {
        reasons.push("お宝穴ルートB（クッション値血統特注）該当馬あり（優先発動）")
      }
      if (hasTreasureRouteSpeed) {
        reasons.push("お宝穴第4フィルター（穴・スピード指数上位）該当馬あり（優先発動）")
      }
      if (hasTreasureRouteHeavyTurfPci) {
        reasons.push("お宝穴第5フィルター（道悪消耗戦特注）該当馬あり（優先発動）")
      }
      if (hasTreasureRoutePace) {
        reasons.push("お宝穴第6フィルター（展開特注）該当馬あり（優先発動）")
      }
      if (hasTreasureRouteRebound) {
        reasons.push("お宝穴第7フィルター（出遅れ巻き返し特注）該当馬あり（優先発動）")
      }
      if (hasTreasureRouteDirtOuterDebut) {
        reasons.push("お宝穴フィルター（外枠初ダート特注）該当馬あり（優先発動）")
      }
    }
  }

  const usable = (item: Signal) => !item.belowBaseline && item.horse.winOdds < HOLE_ODDS_MAX && item.horse.winOdds > 0
  const kenkonPool = signals.filter(
    (item) =>
      !item.cushionPedigree?.isCushionMine &&
      ((item.isFirstTimeTreasure && !item.measuredDanger && inHoleOdds(item.horse.winOdds)) ||
        (item.isSpeedIndexTreasure && !item.measuredDanger && inHoleOdds(item.horse.winOdds)) ||
        (item.isHeavyTurfPciSuperHole && !item.measuredDanger && inHoleOdds(item.horse.winOdds)) ||
        (item.isPaceTreasureSuperHole && !item.measuredDanger && inHoleOdds(item.horse.winOdds)) ||
        (item.isReboundFrontRunnerSuperHole && !item.measuredDanger && inHoleOdds(item.horse.winOdds)) ||
        (item.isDirtOuterDebutTreasure && !item.measuredDanger && inHoleOdds(item.horse.winOdds)) ||
        (item.isGradedPaceTreasure && !item.measuredDanger && inHoleOdds(item.horse.winOdds)) ||
        (item.isCushionKenkonPriority && !item.measuredDanger && inHoleOdds(item.horse.winOdds)) ||
        (item.holeCaution2Rescued && inHoleOdds(item.horse.winOdds)) ||
        (item.dirtCaution3RouteC && inHoleOdds(item.horse.winOdds)) ||
        (!item.measuredDanger &&
          item.modalColdCount <= 1 &&
          usable(item) &&
          item.ev !== null &&
          item.ev >= 100 &&
          inHoleOdds(item.horse.winOdds) &&
          (item.modalHotCount >= 2 ||
            item.affinity >= 4 ||
            item.rebound ||
            item.plus3Rebound ||
            item.pciFit ||
            item.youngBlood ||
            item.broodmareFit)))
  )
  kenkonPool.sort((a, b) => {
    const priorityRank = (item: Signal) => {
      if (
        item.isFirstTimeTreasure ||
        item.isSpeedIndexTreasure ||
        item.isHeavyTurfPciSuperHole ||
        item.isPaceTreasureSuperHole ||
        item.isReboundFrontRunnerSuperHole ||
        item.isDirtOuterDebutTreasure ||
        item.isGradedPaceTreasure
      ) {
        return 0
      }
      if (item.isCushionKenkonPriority && item.cushionPedigree?.isStrongGood) return 1
      if (item.isCushionKenkonPriority) return 2
      if (item.holeCaution2Rescued) return 3
      if (item.dirtCaution3RouteC) return 4
      return 3
    }
    const prioDiff = priorityRank(a) - priorityRank(b)
    if (prioDiff !== 0) return prioDiff
    const score = (item: Signal) =>
      (item.rebound ? 4 : 0) +
      (item.plus3Rebound ? 4 : 0) +
      (item.pciFit ? 3 : 0) +
      (item.youngBlood ? 3 : 0) +
      (item.broodmareFit ? 3 : 0) +
      (item.affinity >= 5 ? 2 : item.affinity >= 4 ? 1 : 0) +
      (item.ev ?? 0) / 100
    return score(b) - score(a) || b.pureModalScore - a.pureModalScore || b.aiProb - a.aiProb || a.horse.number - b.horse.number
  })

  const isEligibleKenkonAxis = (item: Signal) =>
    item.mark !== null &&
    PARTNER_MARKS.includes(item.mark) &&
    Number.isFinite(item.horse.winOdds) &&
    item.horse.winOdds >= 10 &&
    item.horse.winOdds < 40 &&
    Number.isFinite(item.aiProb) &&
    item.aiProb >= 0.045 &&
    item.ev !== null &&
    item.ev >= 100
  const kenkonAxisPool = kenkonPool.filter(isEligibleKenkonAxis)

  const upsetOn = reasons.length > 0
  let kenkon = emptyPlan("kenkon", "【乾坤一擲プラン】", upsetOn ? "条件を満たす穴馬がいないため見送り" : "波乱スイッチがオフのため見送り")
  if (upsetOn && kenkonAxisPool.length > 0) {
    // 乾坤一擲（穴馬）専用15点構成：3連複フォーメーション7点＋3連単フォーメーション8点＝15点（単複ワイド等は廃止）
    const primaryAxis = kenkonAxisPool[0]!
    const axes = [primaryAxis]
    const axisKey = primaryAxis.key
    const topMarkPartners = (["◎", "○"] as const)
      .map((mk) => signals.find((item) => item.key !== axisKey && item.mark === mk && item.horse.number > 0))
      .filter((item): item is Signal => Boolean(item))
    const midMarkPartners = (["▲", "☆"] as const)
      .map((mk) =>
        signals.find(
          (item) => item.key !== axisKey && item.mark === mk && !item.measuredDanger && item.horse.number > 0
        )
      )
      .filter((item): item is Signal => Boolean(item))
    const fillers = signals
      .filter(
        (item) =>
          item.key !== axisKey &&
          (!item.measuredDanger || item.dirtCaution3RouteC) &&
          usable(item) &&
          item.horse.winOdds >= 5 &&
          !(item.horse.popularity === 1 && item.horse.winOdds < 3.5)
      )
      .sort((a, b) => (b.ev ?? 0) - (a.ev ?? 0) || b.aiProb - a.aiProb || a.horse.number - b.horse.number)
    const fallbackPartners = signals
      .filter((item) => item.key !== axisKey && !item.measuredDanger && item.horse.number > 0)
      .sort((a, b) => b.aiProb - a.aiProb || (b.ev ?? 0) - (a.ev ?? 0) || a.horse.number - b.horse.number)
    const seenKeys = new Set<string>([axisKey])
    const partnerPool: Signal[] = []
    for (const list of [topMarkPartners, kenkonPool, midMarkPartners, fillers, fallbackPartners]) {
      for (const item of list) {
        if (seenKeys.has(item.key) || item.horse.number <= 0) continue
        seenKeys.add(item.key)
        partnerPool.push(item)
        if (partnerPool.length >= 5) break
      }
      if (partnerPool.length >= 5) break
    }
    const tickets = buildFormationTrioTickets(primaryAxis, partnerPool)
    const lines = planLines(tickets)
    const treasureAxes = axes.filter((item) => item.isFirstTimeTreasure)
    const speedTreasureAxes = axes.filter((item) => item.isSpeedIndexTreasure)
    const heavyTurfPciAxes = axes.filter((item) => item.isHeavyTurfPciSuperHole)
    const paceTreasureAxes = axes.filter((item) => item.isPaceTreasureSuperHole)
    const reboundAxes = axes.filter((item) => item.isReboundFrontRunnerSuperHole)
    const dirtOuterAxes = axes.filter((item) => item.isDirtOuterDebutTreasure)
    const gradedPaceAxes = axes.filter((item) => item.isGradedPaceTreasure)
    const cushionAxes = axes.filter((item) => item.isCushionKenkonPriority)
    const summaryParts: string[] = []
    for (const item of treasureAxes) {
      const detail = item.firstTimeTreasure?.detailText || "初条件×騎手得意軸+3点 ／ 注意0軸"
      summaryParts.push(
        `${FIRST_TIME_TREASURE_KENKON_TAG}${item.horse.number}番${item.horse.name}（${detail}・純粋15軸+${item.pureModalScore}点・単勝${item.horse.winOdds.toFixed(1)}倍）を乾坤一擲最優先軸に選出`
      )
    }
    for (const item of speedTreasureAxes) {
      const detail = item.speedIndexTreasure?.detailText || "PIT独自スピード指数(近3走平均)レース内3位以内 ／ 注意0軸"
      summaryParts.push(
        `${SPEED_INDEX_TREASURE_KENKON_TAG}${item.horse.number}番${item.horse.name}（${detail}・純粋15軸+${item.pureModalScore}点・単勝${item.horse.winOdds.toFixed(1)}倍）を乾坤一擲最優先軸に選出`
      )
    }
    for (const item of heavyTurfPciAxes) {
      const detail = item.heavyTurfPci?.detailText || "本州8場・芝道悪×近3走平均PCI<50.0消耗戦適性合致"
      summaryParts.push(
        `${HEAVY_TURF_PCI_KENKON_TAG}${item.horse.number}番${item.horse.name}（${detail}・純粋15軸+${item.pureModalScore}点・単勝${item.horse.winOdds.toFixed(1)}倍）を乾坤一擲最優先軸に選出`
      )
    }
    for (const item of paceTreasureAxes) {
      const match = formatPaceTreasureBadge(item.paceTreasure, item.horse, item.mark, item.dangerPopular)
      const detail = match?.detailText || "展開お宝条件合致"
      summaryParts.push(
        `${PACE_TREASURE_KENKON_TAG}${item.horse.number}番${item.horse.name}（${detail}・純粋15軸+${item.pureModalScore}点・単勝${item.horse.winOdds.toFixed(1)}倍）を乾坤一擲最優先軸に選出`
      )
    }
    for (const item of reboundAxes) {
      const detail = item.reboundFrontRunner?.detailText || "2〜3走前連続先行→前走追込6着以下からの先行力巻き返し"
      summaryParts.push(
        `${REBOUND_FRONT_RUNNER_KENKON_TAG}${item.horse.number}番${item.horse.name}（${detail}・単勝${item.horse.winOdds.toFixed(1)}倍）を乾坤一擲最優先軸に選出`
      )
    }
    for (const item of dirtOuterAxes) {
      const detail = item.dirtOuterDebut?.detailText || "外枠(7〜8枠)×初ダート(前走芝差し追込)×EV100%超"
      summaryParts.push(
        `${DIRT_OUTER_DEBUT_KENKON_TAG}${item.horse.number}番${item.horse.name}（${detail}・単勝${item.horse.winOdds.toFixed(1)}倍）を乾坤一擲最優先軸に選出`
      )
    }
    for (const item of gradedPaceAxes) {
      const detail = item.gradedPaceTreasure?.detailText || "重賞展開バイアス×コース100%超×EV80%超"
      summaryParts.push(
        `${GRADED_PACE_TREASURE_KENKON_TAG}${item.horse.number}番${item.horse.name}（${detail}・単勝${item.horse.winOdds.toFixed(1)}倍）を乾坤一擲最優先軸に選出`
      )
    }
    for (const item of cushionAxes) {
      const cp = item.cushionPedigree
      const cVal = cp?.cushionValue !== null && cp?.cushionValue !== undefined ? cp.cushionValue.toFixed(1) : "-"
      const detail = cp?.detailText || `${cp?.bandLabel || "本州芝"}血統好相性`
      summaryParts.push(
        `${CUSHION_KENKON_TAG}${item.horse.number}番${item.horse.name}（クッション値${cVal}・${detail}・単勝${item.horse.winOdds.toFixed(1)}倍）を乾坤一擲最優先軸に選出`
      )
    }
    const dirtRouteCAxes = axes.filter((item) => item.dirtCaution3RouteC)
    for (const item of dirtRouteCAxes) {
      summaryParts.push(
        `【ダート一発穴ルートC例外】${item.horse.number}番${item.horse.name}（ダート×注意${item.modalColdCount}軸×EV${item.ev}%・単勝${item.horse.winOdds.toFixed(1)}倍・OOS単勝139%〜141%帯）を乾坤一擲候補に選出`
      )
    }
    const kenkonSummary = summaryParts.join(" ／ ")
    if (tickets.length >= 2 && lines.length > 1) {
      kenkon = {
        id: "kenkon",
        title: "【乾坤一擲プラン】",
        active: true,
        summary: kenkonSummary,
        lines,
        tickets,
        pointCount: tickets.length,
      }
    }
  }

  // 単勝黄金ポケット判定（4戦以上連続騎乗×EV1位100%+×6〜50倍を最優先、次いで芝×AI1〜3位×EV1位100%+×6〜30倍）
  let topEv = 0
  for (const sig of signals) {
    if (sig.ev !== null && sig.ev > topEv) topEv = sig.ev
  }
  const probSorted = [...signals].sort((a, b) => b.aiProb - a.aiProb)
  const aiRankMap = new Map<string, number>()
  probSorted.forEach((sig, idx) => aiRankMap.set(sig.key, idx + 1))

  const pocketB =
    topEv >= 100
      ? signals.find(
          (sig) =>
            !sig.measuredDanger &&
            sig.ev !== null &&
            sig.ev >= 100 &&
            Math.abs(sig.ev - topEv) < 1 &&
            isRideStreakGe4(sig.horse) &&
            sig.horse.winOdds >= 6 &&
            sig.horse.winOdds <= 50
        ) ?? null
      : null
  const pocketA =
    !pocketB && topEv >= 100 && race.surface === "芝"
      ? signals.find(
          (sig) =>
            !sig.measuredDanger &&
            sig.ev !== null &&
            sig.ev >= 100 &&
            Math.abs(sig.ev - topEv) < 1 &&
            (aiRankMap.get(sig.key) ?? 99) <= 3 &&
            sig.horse.winOdds >= 6 &&
            sig.horse.winOdds <= 30
        ) ?? null
      : null
  // 純粋モーダル15軸・単勝100%超えゾーン合致判定（▲・☆または上位印から最優先抽出）
  const isPure15ZoneA = (sig: Signal) =>
    !sig.measuredDanger &&
    sig.mark !== null &&
    AXIS_MARKS.includes(sig.mark) &&
    sig.pureModalScore >= 6 &&
    sig.modalColdCount <= 1 &&
    sig.ev !== null &&
    sig.ev >= 100 &&
    sig.horse.winOdds >= 10 &&
    sig.horse.winOdds < 100 &&
    (sig.horse.popularity === 0 || sig.horse.popularity >= 7)

  const isPure15ZoneB = (sig: Signal) =>
    !sig.measuredDanger &&
    sig.mark !== null &&
    AXIS_MARKS.includes(sig.mark) &&
    race.surface === "芝" &&
    sig.modalHotCount >= 2 &&
    sig.modalColdCount === 0 &&
    sig.ev !== null &&
    sig.ev >= 100 &&
    sig.horse.winOdds >= 6 &&
    sig.horse.winOdds <= 30

  const isTurfPedigreeZone = (sig: Signal) =>
    !sig.measuredDanger &&
    sig.mark !== null &&
    AXIS_MARKS.includes(sig.mark) &&
    race.surface === "芝" &&
    Boolean(sig.pedigreeTurf?.isSpecial) &&
    sig.ev !== null &&
    sig.ev >= 100 &&
    sig.horse.winOdds >= 10 &&
    sig.horse.winOdds < 100 &&
    (sig.horse.popularity === 0 || sig.horse.popularity >= 7) &&
    (sig.pureModalScore >= 6 || sig.mark === "▲" || sig.mark === "☆")

  const isHoleCaution2Zone = (sig: Signal) =>
    !sig.measuredDanger &&
    sig.holeCaution2Rescued &&
    sig.mark !== null &&
    AXIS_MARKS.includes(sig.mark)

  const pure15Candidates = signals
    .filter((sig) => isPure15ZoneA(sig) || isPure15ZoneB(sig) || isTurfPedigreeZone(sig) || isHoleCaution2Zone(sig))
    .sort((a, b) => {
      const holeMarkA = a.mark === "▲" || a.mark === "☆" ? 0 : 1
      const holeMarkB = b.mark === "▲" || b.mark === "☆" ? 0 : 1
      if (holeMarkA !== holeMarkB) return holeMarkA - holeMarkB
      const zoneA = isPure15ZoneA(a) || isTurfPedigreeZone(a) ? 0 : isPure15ZoneB(a) ? 1 : 2
      const zoneB = isPure15ZoneA(b) || isTurfPedigreeZone(b) ? 0 : isPure15ZoneB(b) ? 1 : 2
      if (zoneA !== zoneB) return zoneA - zoneB
      return b.pureModalScore - a.pureModalScore || (b.ev ?? 0) - (a.ev ?? 0) || a.horse.number - b.horse.number
    })
  const pure15WinPick = pure15Candidates[0] ?? null
  const pure15Note = (() => {
    if (!pure15WinPick) return ""
    const hitPure15 = isPure15ZoneA(pure15WinPick) || isPure15ZoneB(pure15WinPick)
    const hitTurfPed = isTurfPedigreeZone(pure15WinPick)
    const hitHoleCaution2 = isHoleCaution2Zone(pure15WinPick)
    const ped = pure15WinPick.pedigreeTurf
    if (hitPure15 && hitTurfPed && ped) {
      return `【純粋15軸・単勝100%超えゾーン合致】【芝血統特注・単勝100%超えゾーン合致】${pure15WinPick.horse.number}番${pure15WinPick.horse.name}（純粋15軸+${pure15WinPick.pureModalScore}点・芝血統+${ped.pureScore}点/注0・単勝${pure15WinPick.horse.winOdds.toFixed(1)}倍・EV${pure15WinPick.ev}%）`
    }
    if (hitTurfPed && ped) {
      return `【芝血統特注・単勝100%超えゾーン合致】${pure15WinPick.horse.number}番${pure15WinPick.horse.name}（芝厳選血統+${ped.pureScore}点・注意0・単勝${pure15WinPick.horse.winOdds.toFixed(1)}倍・EV${pure15WinPick.ev}%）`
    }
    if (hitHoleCaution2 && !hitPure15) {
      return `【注意2軸救済・穴単勝100%超えゾーン合致】${pure15WinPick.horse.number}番${pure15WinPick.horse.name}（注意2軸救済・単勝${pure15WinPick.horse.winOdds.toFixed(1)}倍・EV${pure15WinPick.ev ?? "-"}%）`
    }
    return `【純粋15軸・単勝100%超えゾーン合致】${pure15WinPick.horse.number}番${pure15WinPick.horse.name}（純粋15軸+${pure15WinPick.pureModalScore}点・狙${pure15WinPick.modalHotCount}/注${pure15WinPick.modalColdCount}・単勝${pure15WinPick.horse.winOdds.toFixed(1)}倍・EV${pure15WinPick.ev}%）`
  })()

  const pocketNote = pure15Note
    ? pure15Note
    : pocketB
      ? `【単勝黄金ポケット発動】${pocketB.horse.number}番${pocketB.horse.name}（4戦以上連続騎乗×EV1位${pocketB.ev}%×単勝${pocketB.horse.winOdds.toFixed(1)}倍・OOS単回収157.7%実測根拠）`
      : pocketA
        ? `【単勝黄金ポケット発動】${pocketA.horse.number}番${pocketA.horse.name}（芝×AI1〜3位×EV1位${pocketA.ev}%×単勝${pocketA.horse.winOdds.toFixed(1)}倍）`
        : ""

  const head = selectAiAxis(signals)
  const aiMode = graded ? "graded" : "normal"
  const aiTarget = pointTarget(field, aiMode)

  let dataPass: { on: boolean; reason: string } = { on: false, reason: "" }
  let gradedStatPass: { on: boolean; reason: string } = { on: false, reason: "" }
  if (maidenOrJump) {
    const isJump = race.surface === "障害" || `${race.raceCondition ?? ""} ${race.raceName}`.includes("障害")
    dataPass = {
      on: true,
      reason: isJump
        ? "障害戦（競技特性相違のため完全見送り）"
        : "新馬戦（過去走データ不足のため完全見送り）",
    }
  } else if (graded) {
    // 重賞ハイブリッド見送り：印（◎〜×）は必ず公開し、期待値不足の重賞のみ3区分統計から除外する
    const hasNewTreasureInRace = signals.some((sig) => sig.isGradedPaceTreasure || sig.isDirtOuterDebutTreasure)
    if (head && !pure15WinPick && !pocketB && !pocketA && !hasNewTreasureInRace) {
      const lowEvReason = flatLowEvPassReason({
        ev: head.ev,
        winOdds: head.horse.winOdds,
        hotBadgeCount: head.hotBadgeCount + (head.pureModalScore >= 6 ? 1 : 0),
      })
      if (lowEvReason) {
        gradedStatPass = { on: true, reason: lowEvReason }
      }
    }
  } else if (!(upsetOn && kenkon.active)) {
    if (head && !pure15WinPick) {
      const lowEvReason = flatLowEvPassReason({
        ev: head.ev,
        winOdds: head.horse.winOdds,
        hotBadgeCount: head.hotBadgeCount,
      })
      if (lowEvReason) {
        dataPass = { on: true, reason: lowEvReason }
      }
    }
  }

  const aiPlan = dataPass.on
    ? emptyPlan("ai", "【データ見送りレース（印・買い目なし）】", dataPass.reason)
    : gradedStatPass.on
      ? emptyPlan("ai", "【重賞・統計見送り（参考印のみ公開）】", gradedStatPass.reason)
      : buildAiPlanFromAxis(head, signals, aiTitle, aiTarget, graded, pocketNote, pure15WinPick)

  const kenkonQualified = !maidenOrJump && upsetOn && kenkon.active
  const rawBoard: StatBoard = {
    baseline,
    upset: { on: kenkonQualified, guard, reasons: kenkonQualified ? reasons : [] },
    horses: signals.map((item) => ({
      number: item.horse.number,
      name: item.horse.name,
      badges: item.badges,
      prevSpeedIndex: item.prevSpeedIndex,
    })),
    kenkon: maidenOrJump ? emptyPlan("kenkon", "【データ見送りレース（印・買い目なし）】", dataPass.reason) : kenkon,
    aiPlan,
    graded,
    dataPass,
    gradedStatPass,
  }
  return guardStatBoardOutput(rawBoard, signals, race, aiTarget)
}

export type PlanRoiCategory = "ai-normal" | "kenkon" | "graded"

export type ResolvedStatPlanMode = "graded" | "graded-pass" | "kenkon" | "kenkon-pass" | "data-pass" | "ai-normal"

export type ResolvedStatPlan = {
  mode: ResolvedStatPlanMode
  roiCategory: PlanRoiCategory | null
  title: string
  plan: StatPlanView
  upsetReasons: string[]
  /** 新馬・障害・平場期待値不足・波乱見送りによる完全見送りフラグ（印非表示・統計対象外） */
  isPass?: boolean
  /** 重賞の期待値不足による統計見送りフラグ（参考印は必ず公開・3区分統計除外） */
  isStatPass?: boolean
  passReason?: string
}

export function isCompletePassSelection(selected: ResolvedStatPlan | null | undefined): boolean {
  return Boolean(selected && (selected.isPass || selected.mode === "data-pass" || selected.mode === "kenkon-pass"))
}

/**
 * 出走表下部の最適1枠表示と3区分回収率統計の振り分けを完全一致させる唯一の判定関数。
 * 0. 新馬・障害・平場期待値不足 → 【データ見送りレース（印・買い目なし）】（統計見送り）
 * 1. 重賞レース → 【重賞専用プラン】1枠のみ（区分: graded）
 * 2. 波乱スイッチONかつ穴馬条件合致 → 【乾坤一擲プラン】1枠のみ（区分: kenkon）
 * 3. 波乱スイッチONだが穴馬条件なし → 【データ見送りレース（印・買い目なし）】（統計見送り）
 * 4. 上記以外の勝負対象通常レース → 【AI推奨・最適買い目プラン】1枠のみ（区分: ai-normal）
 */
export function resolveStatPlanSelection(board: StatBoard): ResolvedStatPlan {
  if (board.dataPass?.on) {
    return {
      mode: "data-pass",
      roiCategory: null,
      title: "【データ見送りレース（印・買い目なし）】",
      plan: emptyPlan(
        "ai",
        "【データ見送りレース（印・買い目なし）】",
        board.dataPass.reason || "新馬・障害または期待値不足のため購入を見送ります"
      ),
      upsetReasons: [],
      isPass: true,
      passReason: board.dataPass.reason || "新馬・障害または期待値不足のため購入を見送ります",
    }
  }
  if (board.graded) {
    if (board.gradedStatPass?.on) {
      return {
        mode: "graded-pass",
        roiCategory: null,
        title: "【重賞・統計見送り（参考印のみ公開）】",
        plan: emptyPlan(
          "ai",
          "【重賞・統計見送り（参考印のみ公開）】",
          board.gradedStatPass.reason || "期待値不足のため3区分統計からは見送り（参考印のみ公開）"
        ),
        upsetReasons: [],
        isPass: false,
        isStatPass: true,
        passReason: board.gradedStatPass.reason || "期待値不足のため3区分統計からは見送り",
      }
    }
    return {
      mode: "graded",
      roiCategory: "graded",
      title: board.aiPlan.title,
      plan: board.aiPlan,
      upsetReasons: [],
      isPass: false,
      isStatPass: false,
    }
  }
  if (board.upset.on) {
    if (board.kenkon.active) {
      return {
        mode: "kenkon",
        roiCategory: "kenkon",
        title: "【乾坤一擲プラン】",
        plan: { ...board.kenkon, title: "【乾坤一擲プラン】" },
        upsetReasons: board.upset.reasons,
        isPass: false,
      }
    }
    return {
      mode: "kenkon-pass",
      roiCategory: null,
      title: "【データ見送りレース（印・買い目なし）】",
      plan: {
        ...board.kenkon,
        title: "【データ見送りレース（印・買い目なし）】",
        summary: board.kenkon.summary || "条件を満たす穴馬がいないため購入を見送ります",
      },
      upsetReasons: board.upset.reasons,
      isPass: true,
      passReason: "波乱スイッチONだが穴馬条件未達のため完全見送り",
    }
  }
  return {
    mode: "ai-normal",
    roiCategory: "ai-normal",
    title: "【AI推奨・最適買い目プラン】",
    plan: { ...board.aiPlan, title: "【AI推奨・最適買い目プラン】" },
    upsetReasons: [],
    isPass: false,
  }
}

export type PlanRoiRace = {
  date: string
  category: PlanRoiCategory
  byKind: Partial<Record<StatTicketKind, { stake: number; returned: number }>>
}

function comboNumbers(combo: string) {
  return combo
    .split(/[-ー−→・,\s]+/)
    .map((part) => Number(part.trim()))
    .filter((num) => Number.isInteger(num) && num > 0)
}

function sameCombo(left: number[], right: number[]) {
  if (left.length !== right.length || left.length === 0) return false
  const a = [...left].sort((x, y) => x - y)
  const b = [...right].sort((x, y) => x - y)
  return a.every((num, index) => num === b[index])
}

function sameOrderedCombo(left: number[], right: number[]) {
  if (left.length !== right.length || left.length === 0) return false
  return left.every((num, index) => num === right[index])
}

function ticketReturn(payouts: ConfirmedPayout[], ticket: StatTicket) {
  if (ticket.horses.length === 0) return 0
  const ordered = ticket.kind === "馬単" || ticket.kind === "3連単"
  let total = 0
  for (const item of payouts) {
    if (item.type !== ticket.kind || !Number.isFinite(item.payout) || item.payout <= 0) continue
    const matched = ordered
      ? sameOrderedCombo(ticket.horses, comboNumbers(item.combo))
      : sameCombo(ticket.horses, comboNumbers(item.combo))
    if (matched) total += item.payout
  }
  return total
}

/** 確定払戻に対する別枠プランの投資・回収。馬番が無い券は集計しない。 */
export function settleStatPlan(plan: StatPlanView, payouts: ConfirmedPayout[] | null): PlanRoiRace["byKind"] | null {
  if (!plan.active || !payouts || payouts.length === 0) return null
  const byKind: PlanRoiRace["byKind"] = {}
  let used = 0
  for (const ticket of plan.tickets) {
    if (ticket.horses.length === 0) continue
    const cell = byKind[ticket.kind] ?? { stake: 0, returned: 0 }
    cell.stake += 100
    cell.returned += ticketReturn(payouts, ticket)
    byKind[ticket.kind] = cell
    used += 1
  }
  return used > 0 ? byKind : null
}

export function emptyMaterials(): StatMaterials {
  return {
    podiumExact: [],
    podiumBand: [],
    podiumVenueOpen: [],
    podiumSurfaceOpen: [],
    podiumNear: [],
    podiumSurfaceWide: [],
    jockeyRuns: [],
    trainerRuns: [],
    sireRuns: [],
    broodmareRuns: [],
    courseRpci: [],
    startsLoaded: false,
    startsByHorse: {},
  }
}

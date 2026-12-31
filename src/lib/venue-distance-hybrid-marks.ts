/**
 * Ver.61 印選出パターンA（8舞台ゼロベース selectMarks のみ）
 * 56コース上書きプロファイルは参照用に温存。表示印の上書きは VENUE_DISTANCE_SIX_MARK_HYBRID_ENABLED で制御（お宝経路とは独立）。
 */
/** false = パターンA（全コース8舞台モデル印）。true = Ver.60相当の56コースハイブリッド上書き。 */
export const VENUE_DISTANCE_SIX_MARK_HYBRID_ENABLED = false
import type { MarkPick, ForecastMark } from "@/lib/forecast"
import { MARKS } from "@/lib/forecast"
import type { CourseLoop, RaceEntry, RunningStyle } from "@/lib/types"
import type { UpcomingHorse, UpcomingRace } from "@/lib/upcoming"
import { resolveNiigataEffectiveLoop } from "@/lib/zero-base-engine"
import { VENUE_DISTANCE_MARK_PROFILES_V54 } from "@/lib/venue-distance-mark-profiles-ver54"
import { VENUE_DISTANCE_MARK_PROFILES_V60 } from "@/lib/venue-distance-mark-profiles-ver60"
import {
  buildTarget32AtomsPreRace,
  type AtomCtx,
  type PrevPitFull,
} from "@/lib/venue-distance-target32-atoms"

const ATOMS = buildTarget32AtomsPreRace()
const ATOM_BY_ID = new Map(ATOMS.map((a) => [a.id, a]))

export type HybridMarkRow = {
  horse: UpcomingHorse
  evaluation: { zeroBase?: { pWin: number; pPlace: number } | null; score: number }
}

export type HybridMarkPit = {
  pitPrevRunningStyleByNumber?: ReadonlyMap<number, RunningStyle | null>
  pitPrevLast3fSecByNumber?: ReadonlyMap<number, number | null>
}

function turfStartKyoto(venue: string, surface: string, distance: number) {
  return venue === "京都" && surface === "ダート" && distance === 1400
}
function turfStartNakayama(venue: string, surface: string, distance: number) {
  return venue === "中山" && surface === "ダート" && distance === 1200
}
function turfStartHanshin(surface: string, distance: number) {
  return surface === "ダート" && (distance === 1400 || distance === 2000)
}
function turfStartChukyo(surface: string, distance: number) {
  return surface === "ダート" && distance === 1400
}
function turfStartFukushima(surface: string, distance: number) {
  return surface === "ダート" && distance === 1150
}
function turfStartNiigata(surface: string, distance: number) {
  return surface === "ダート" && distance === 1200
}

function kyotoLoop(race: UpcomingRace): "内" | "外" | null {
  if (race.venue !== "京都" || race.surface !== "芝") return null
  if (race.courseLoop === "内" || race.courseLoop === "外") return race.courseLoop
  const d = race.distance
  if (d === 1200 || d === 2000 || d === 1400 || d === 1600) return "内"
  if (d === 1800 || d === 2200 || d === 2400 || d >= 3000) return "外"
  return null
}

function nakayamaLoop(race: UpcomingRace): "内" | "外" | null {
  if (race.venue !== "中山" || race.surface !== "芝") return null
  if (race.courseLoop === "内" || race.courseLoop === "外") return race.courseLoop
  const d = race.distance
  if (d === 1200 || d === 1600 || d === 2200) return "外"
  if (d === 1800 || d === 2000 || d === 2500 || d === 3600) return "内"
  return "内"
}

function hanshinLoopTurf(race: UpcomingRace): "内" | "外" | null {
  if (race.venue !== "阪神" || race.surface !== "芝") return null
  if (race.courseLoop === "内" || race.courseLoop === "外") return race.courseLoop
  const d = race.distance
  if (d === 1200 || d === 1400 || d === 2000 || d === 2200) return "内"
  if (d === 1600 || d === 1800 || d === 2400 || d === 2600 || d === 3000 || d === 3200) return "外"
  return null
}

function niigataLoopTurf(race: UpcomingRace): "内" | "外" | null {
  if (race.venue !== "新潟" || race.surface !== "芝") return null
  return resolveNiigataEffectiveLoop(race)
}

const VENUE_DISTANCE_MARK_PROFILES = {
  ...VENUE_DISTANCE_MARK_PROFILES_V54,
  ...VENUE_DISTANCE_MARK_PROFILES_V60,
}

function effectiveLoop(race: UpcomingRace): "内" | "外" | null {
  return kyotoLoop(race) ?? nakayamaLoop(race) ?? hanshinLoopTurf(race) ?? niigataLoopTurf(race)
}

export function resolveVer54SegmentId(race: UpcomingRace): string | null {
  const v = race.venue
  const s = race.surface
  const d = race.distance
  const loop = effectiveLoop(race)
  const checks: [string, boolean][] = [
    ["KYO_S1600I", v === "京都" && s === "芝" && d === 1600 && loop === "内"],
    ["KYO_S1600O", v === "京都" && s === "芝" && d === 1600 && loop === "外"],
    ["KYO_S1800O", v === "京都" && s === "芝" && d === 1800 && loop === "外"],
    ["KYO_S2000I", v === "京都" && s === "芝" && d === 2000 && loop === "内"],
    ["KYO_D1400TS", turfStartKyoto(v, s, d)],
    ["KYO_D1900", v === "京都" && s === "ダート" && d === 1900],
    ["NY_S1200O", v === "中山" && s === "芝" && d === 1200 && loop === "外"],
    ["NY_S1600O", v === "中山" && s === "芝" && d === 1600 && loop === "外"],
    ["NY_S1800I", v === "中山" && s === "芝" && d === 1800 && loop === "内"],
    ["NY_S2000I", v === "中山" && s === "芝" && d === 2000 && loop === "内"],
    ["NY_D1200TS", turfStartNakayama(v, s, d)],
    ["NY_D1800", v === "中山" && s === "ダート" && d === 1800],
    ["KOK_S1200", v === "小倉" && s === "芝" && d === 1200],
    ["KOK_S1800", v === "小倉" && s === "芝" && d === 1800],
    ["KOK_S2000", v === "小倉" && s === "芝" && d === 2000],
    ["KOK_D1000", v === "小倉" && s === "ダート" && d === 1000],
    ["HSN_S1200I", v === "阪神" && s === "芝" && d === 1200 && loop === "内"],
    ["HSN_S1600O", v === "阪神" && s === "芝" && d === 1600 && loop === "外"],
    ["HSN_S1800O", v === "阪神" && s === "芝" && d === 1800 && loop === "外"],
    ["HSN_S2000I", v === "阪神" && s === "芝" && d === 2000 && loop === "内"],
    ["HSN_D1200", v === "阪神" && s === "ダート" && d === 1200],
    ["HSN_D1400TS", v === "阪神" && turfStartHanshin(s, d)],
    ["HSN_D1800", v === "阪神" && s === "ダート" && d === 1800],
    ["CKY_S1200", v === "中京" && s === "芝" && d === 1200],
    ["CKY_S1600", v === "中京" && s === "芝" && d === 1600],
    ["CKY_S2000", v === "中京" && s === "芝" && d === 2000],
    ["CKY_S2200", v === "中京" && s === "芝" && d === 2200],
    ["CKY_D1800", v === "中京" && s === "ダート" && d === 1800],
    ["CKY_D1900", v === "中京" && s === "ダート" && d === 1900],
    ["FUK_S1200", v === "福島" && s === "芝" && d === 1200],
    ["FUK_S1800", v === "福島" && s === "芝" && d === 1800],
    ["FUK_D1150TS", v === "福島" && s === "ダート" && d === 1150 && turfStartFukushima(s, d)],
    ["FUK_D1700", v === "福島" && s === "ダート" && d === 1700],
    ["TKY_S1400", v === "東京" && s === "芝" && d === 1400],
    ["TKY_S1600", v === "東京" && s === "芝" && d === 1600],
    ["TKY_S1800", v === "東京" && s === "芝" && d === 1800],
    ["TKY_S2000", v === "東京" && s === "芝" && d === 2000],
    ["TKY_S2400", v === "東京" && s === "芝" && d === 2400],
    ["TKY_D1300", v === "東京" && s === "ダート" && d === 1300],
    ["TKY_D1400", v === "東京" && s === "ダート" && d === 1400],
    ["TKY_D1600", v === "東京" && s === "ダート" && d === 1600],
    ["TKY_D2100", v === "東京" && s === "ダート" && d === 2100],
    ["NII_S1000", v === "新潟" && s === "芝" && d === 1000],
    ["NII_S1400", v === "新潟" && s === "芝" && d === 1400],
    ["NII_S1600O", v === "新潟" && s === "芝" && d === 1600 && niigataLoopTurf(race) === "外"],
    ["NII_S1800O", v === "新潟" && s === "芝" && d === 1800 && niigataLoopTurf(race) === "外"],
    ["NII_D1200TS", v === "新潟" && s === "ダート" && d === 1200 && turfStartNiigata(s, d)],
    ["HAK_S1200", v === "函館" && s === "芝" && d === 1200],
    ["HAK_S1800", v === "函館" && s === "芝" && d === 1800],
    ["HAK_D1000", v === "函館" && s === "ダート" && d === 1000],
    ["HAK_D1700", v === "函館" && s === "ダート" && d === 1700],
    ["SAP_S1200", v === "札幌" && s === "芝" && d === 1200],
    ["SAP_S1500", v === "札幌" && s === "芝" && d === 1500],
    ["SAP_S1800", v === "札幌" && s === "芝" && d === 1800],
    ["SAP_S2000", v === "札幌" && s === "芝" && d === 2000],
    ["SAP_D1700", v === "札幌" && s === "ダート" && d === 1700],
  ]
  for (const [id, ok] of checks) {
    if (ok && id in VENUE_DISTANCE_MARK_PROFILES) return id
  }
  return null
}

function asRaceEntry(race: UpcomingRace, horse: UpcomingHorse): RaceEntry {
  return horse as unknown as RaceEntry
}

function asHeadEntry(race: UpcomingRace): RaceEntry {
  const fs = race.horses.filter((h) => !h.scratched && h.number > 0).length
  return {
    ...(race as unknown as RaceEntry),
    fieldSize: fs,
    date: race.meetingDate,
    raceClass: (race.raceCondition ?? "未勝利") as RaceEntry["raceClass"],
    courseCode: race.courseLoop ? "A" : "A",
  }
}

function defaultPit(): PrevPitFull {
  return {
    prevFinish: null,
    prevMargin: null,
    prevStyle: null,
    prevDistance: null,
    prevSurface: null,
    prevLoop: null,
    prevSpeedIndex: null,
    prevLast3f: null,
    prevLapType: null,
    prevPci: null,
    prevPci3: null,
    prevRpci: null,
  }
}

function pitForHorse(horse: UpcomingHorse, pit?: HybridMarkPit): PrevPitFull {
  const pitStyle = pit?.pitPrevRunningStyleByNumber?.get(horse.number) ?? null
  const last3f = pit?.pitPrevLast3fSecByNumber?.get(horse.number) ?? null
  return {
    ...defaultPit(),
    prevFinish: horse.prevFinish,
    prevStyle: pitStyle,
    prevPci: horse.prevPci,
    prevSpeedIndex: horse.prevSpeedIndex,
    prevLast3f: last3f,
  }
}

function distanceScore(race: UpcomingRace, horse: UpcomingHorse, segmentId: string, pit?: HybridMarkPit): number {
  const profile = VENUE_DISTANCE_MARK_PROFILES[segmentId]
  if (!profile) return 0
  const ctx: AtomCtx = {
    entry: asRaceEntry(race, horse),
    head: asHeadEntry(race),
    pit: pitForHorse(horse, pit),
    num: horse.number,
    effectiveLoop: effectiveLoop(race),
  }
  let score = 0
  for (const w of profile.weights) {
    const atom = ATOM_BY_ID.get(w.atomId)
    if (atom?.test(ctx)) score += w.weight
  }
  return score
}

function pickInfoByNumber(marks: MarkPick[]) {
  const m = new Map<number, MarkPick>()
  for (const x of marks) {
    if (x.number > 0) m.set(x.number, x)
  }
  return m
}

function buildMarkPick(mark: ForecastMark, horse: UpcomingHorse, template: MarkPick | undefined, score: number): MarkPick {
  return {
    mark,
    number: horse.number,
    name: horse.name,
    reason: template?.reason ?? "個別距離ベース印最適化Ver60",
    score: template?.score ?? score,
    pureModalScore: template?.pureModalScore ?? null,
    modalHotCount: template?.modalHotCount ?? null,
    modalColdCount: template?.modalColdCount ?? null,
    winProb: template?.winProb ?? null,
    expectedRoi: template?.expectedRoi ?? null,
    winOdds: horse.winOdds,
    popularity: horse.popularity,
    valueSpecial: template?.valueSpecial,
  }
}

/** お宝経路とは独立・表示印のみ上書き（pWinは変更しない） */
export function applyVenueDistanceSixMarkHybrid(
  race: UpcomingRace,
  marks: MarkPick[],
  rows: HybridMarkRow[],
  pit?: HybridMarkPit
): MarkPick[] {
  if (!VENUE_DISTANCE_SIX_MARK_HYBRID_ENABLED) return marks
  const segmentId = resolveVer54SegmentId(race)
  if (!segmentId) return marks
  const profile = VENUE_DISTANCE_MARK_PROFILES[segmentId]
  if (!profile) return marks

  const active = rows.filter((r) => !r.horse.scratched && r.horse.number > 0)
  if (active.length < 3) return marks

  const prevByNum = pickInfoByNumber(marks)

  const byPwin = [...active].sort(
    (a, b) =>
      (b.evaluation.zeroBase?.pWin ?? 0) - (a.evaluation.zeroBase?.pWin ?? 0) ||
      a.horse.popularity - b.horse.popularity
  )

  const byDist = [...active]
    .map((r) => ({ r, s: distanceScore(race, r.horse, segmentId, pit) }))
    .sort((a, b) => b.s - a.s || a.r.horse.popularity - b.r.horse.popularity)

  const used = new Set<number>()
  const takeRows = (list: HybridMarkRow[]): UpcomingHorse[] => {
    const out: UpcomingHorse[] = []
    for (const x of list) {
      if (used.has(x.horse.number)) continue
      used.add(x.horse.number)
      out.push(x.horse)
      if (out.length >= 6) break
    }
    return out
  }

  let ordered: UpcomingHorse[]
  if (profile.hybrid === "full6") {
    ordered = takeRows(byDist.map((x) => x.r))
  } else {
    const top2 = takeRows(byPwin.slice(0, 2))
    const rest = takeRows(byDist.map((x) => x.r))
    ordered = [...top2, ...rest].slice(0, 6)
  }

  const markLabels: ForecastMark[] = ["◎", "○", "▲", "☆", "△", "×"]
  const out: MarkPick[] = []
  for (let i = 0; i < markLabels.length && i < ordered.length; i++) {
    const horse = ordered[i]!
    const mk = markLabels[i]!
    const template = prevByNum.get(horse.number)
    const sc = byDist.find((x) => x.r.horse.number === horse.number)?.s ?? template?.score ?? 0
    out.push(buildMarkPick(mk, horse, template, sc))
  }
  return out
}
/**
 * 調査専用: 京都・中山・小倉 個別距離別ベース印 vs 8舞台モデル直接比較 ＆ 専用バッジ検証
 * 本番コード非変更・place_odds/当走脚質（探索軸）未使用
 */
import { mkdirSync, writeFileSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import {
  computeZeroBaseHorseProbabilities,
  resolveKyotoEffectiveLoop,
  resolveNakayamaEffectiveLoop,
} from "../src/lib/zero-base-engine"
import { canonicalGoing, canonicalSex, RIDE_STREAKS, type CourseLoop, type RaceEntry, type RideStreak } from "../src/lib/types"
import type { UpcomingHorse, UpcomingRace } from "../src/lib/upcoming"
import { enrichedRoiStats, type BetRowLike } from "./kyoto-research-metrics"
import { VENUE_DISTANCE_SEGMENTS, type VenueDistanceSegment } from "./venue-distance-audit-segments"
import {
  buildTarget32AtomsPreRace,
  type AtomCtx,
  type MarkAtom,
  type PrevPitFull,
} from "./venue-distance-target32-atoms"

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..")
const OUT = resolve(ROOT, "scripts", "output")
const FIVE_YEAR_FROM = "2021-12-01"
const OOS_FROM = "2025-01-01"
const TRAIN_END = "2024-12-31"
const AS_OF = "2026-12-30"
const VENUES = ["京都", "中山", "小倉"] as const

const SELECT_COLS = [
  "id",
  "date",
  "race_name",
  "horse",
  "venue",
  "surface",
  "distance",
  "direction",
  "loop",
  "course_code",
  "meeting_day",
  "race_class",
  "field_size",
  "sire",
  "sire_line",
  "broodmare_sire",
  "broodmare_sire_line",
  "farm",
  "speed_index",
  "first_3f",
  "last_3f",
  "lap_type",
  "pci",
  "pci3",
  "rpci",
  "sex",
  "age",
  "body_weight",
  "weight_diff",
  "prev_finish",
  "prev_margin_sec",
  "distance_change",
  "interval",
  "jockey",
  "jockey_change",
  "ride_streak",
  "trainer",
  "center",
  "gate",
  "running_style",
  "popularity",
  "track_condition",
  "cushion",
  "finish",
  "win_odds",
  "win_payout",
  "place_payout",
  "best_course_time_sec",
].join(",")

type DbRow = Record<string, unknown>
type RaceBundle = {
  raceId: string
  date: string
  head: RaceEntry
  horses: RaceEntry[]
  pit: Map<string, PrevPitFull>
  seg: VenueDistanceSegment
}

function loadEnv() {
  const raw = readFileSync(resolve(ROOT, ".env.local"), "utf8")
  const env: Record<string, string> = {}
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith("#") || !t.includes("=")) continue
    const i = t.indexOf("=")
    env[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^["']|["']$/g, "")
  }
  return env
}

function text(row: DbRow, key: string) {
  const v = row[key]
  return v === null || v === undefined ? "" : String(v)
}

function number(row: DbRow, key: string) {
  const v = row[key]
  return typeof v === "number" ? v : Number(v)
}

function optionalNumber(row: DbRow, key: string) {
  const v = row[key]
  if (v === null || v === undefined || v === "") return null
  return typeof v === "number" ? v : Number(v)
}

function rideStreakOf(value: string): RideStreak {
  return (RIDE_STREAKS as readonly string[]).includes(value) ? (value as RideStreak) : "テン乗り"
}

function entryFromRow(row: DbRow): RaceEntry {
  const loop = text(row, "loop")
  return {
    id: text(row, "id"),
    date: text(row, "date").slice(0, 10),
    raceName: text(row, "race_name"),
    horse: text(row, "horse"),
    venue: text(row, "venue") as RaceEntry["venue"],
    surface: text(row, "surface") as RaceEntry["surface"],
    distance: number(row, "distance"),
    direction: text(row, "direction") as RaceEntry["direction"],
    loop: loop === "内" || loop === "外" ? (loop as CourseLoop) : null,
    courseCode: text(row, "course_code") as RaceEntry["courseCode"],
    meetingDay: number(row, "meeting_day"),
    raceClass: text(row, "race_class") as RaceEntry["raceClass"],
    fieldSize: number(row, "field_size"),
    sire: text(row, "sire") as RaceEntry["sire"],
    sireLine: text(row, "sire_line") as RaceEntry["sireLine"],
    broodmareSire: text(row, "broodmare_sire") as RaceEntry["broodmareSire"],
    broodmareSireLine: text(row, "broodmare_sire_line") as RaceEntry["sireLine"],
    farm: (text(row, "farm") || "その他") as RaceEntry["farm"],
    sex: canonicalSex(text(row, "sex")),
    age: number(row, "age"),
    bodyWeight: number(row, "body_weight"),
    weightDiff: number(row, "weight_diff"),
    prevFinish: optionalNumber(row, "prev_finish"),
    finishTimeSec: optionalNumber(row, "finish_time_sec"),
    bestCourseTimeSec: optionalNumber(row, "best_course_time_sec"),
    bestCourseGoing: null,
    prevMarginSec: optionalNumber(row, "prev_margin_sec"),
    prevMarginLabel: null,
    distanceChange: text(row, "distance_change") as RaceEntry["distanceChange"],
    interval: text(row, "interval") as RaceEntry["interval"],
    speedIndex: optionalNumber(row, "speed_index"),
    jockey: text(row, "jockey"),
    jockeyChange: text(row, "jockey_change") as RaceEntry["jockeyChange"],
    rideStreak: rideStreakOf(text(row, "ride_streak") || "継続2戦目"),
    trainer: text(row, "trainer") as RaceEntry["trainer"],
    center: text(row, "center") as RaceEntry["center"],
    owner: "個人" as RaceEntry["owner"],
    gate: number(row, "gate"),
    impost: null,
    runningStyle: text(row, "running_style") as RaceEntry["runningStyle"],
    popularity: number(row, "popularity"),
    trackCondition: canonicalGoing(text(row, "track_condition")),
    cushion: optionalNumber(row, "cushion"),
    first3f: number(row, "first_3f"),
    last3f: number(row, "last_3f"),
    lapType: (text(row, "lap_type") || "ミドルペース") as RaceEntry["lapType"],
    pci: optionalNumber(row, "pci"),
    pci3: optionalNumber(row, "pci3"),
    rpci: optionalNumber(row, "rpci"),
    finish: number(row, "finish"),
    winOdds: number(row, "win_odds"),
    placeOdds: 0,
    winPayout: optionalNumber(row, "win_payout") ?? 0,
    placePayout: optionalNumber(row, "place_payout") ?? 0,
  }
}

function buildPrevMeta(entries: RaceEntry[]) {
  const byHorse = new Map<string, RaceEntry[]>()
  for (const e of entries) byHorse.set(e.horse, [...(byHorse.get(e.horse) ?? []), e])
  const meta = new Map<string, PrevPit>()
  for (const list of byHorse.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    let prev: RaceEntry | null = null
    for (const e of list) {
      if (prev) {
        meta.set(e.id, {
          prevFinish: prev.finish,
          prevMargin: prev.prevMarginSec,
          prevStyle: prev.runningStyle,
          prevDistance: prev.distance,
          prevSurface: prev.surface,
          prevLoop: prev.loop,
          prevSpeedIndex: prev.speedIndex,
          prevLast3f: prev.last3f,
          prevLapType: prev.lapType,
          prevPci: prev.pci,
          prevPci3: prev.pci3,
          prevRpci: prev.rpci,
        })
      }
      prev = e
    }
  }
  return meta
}

function horseNum(id: string) {
  return Number.parseInt(id.slice(-2), 10) || 0
}

function raceIdOf(id: string) {
  const i = id.lastIndexOf("-")
  return i > 0 ? id.slice(0, i) : id
}

function defaultPit(e: RaceEntry): PrevPitFull {
  return {
    prevFinish: e.prevFinish,
    prevMargin: e.prevMarginSec,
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

function effectiveLoopFor(head: RaceEntry): "内" | "外" | null {
  if (head.venue === "京都") {
    return resolveKyotoEffectiveLoop({
      venue: head.venue,
      surface: head.surface,
      distance: head.distance,
      courseLoop: head.loop,
    })
  }
  if (head.venue === "中山") {
    return resolveNakayamaEffectiveLoop({
      venue: head.venue,
      surface: head.surface,
      distance: head.distance,
      courseLoop: head.loop,
    })
  }
  return null
}

function atomCtx(race: RaceBundle, e: RaceEntry): AtomCtx {
  return {
    entry: e,
    head: race.head,
    pit: race.pit.get(e.id) ?? defaultPit(e),
    num: horseNum(e.id),
    effectiveLoop: effectiveLoopFor(race.head),
  }
}

async function fetchVenueEntries(url: string, key: string, venue: string) {
  const ranges = [
    ["2021-12-01", "2022-07-01"],
    ["2022-07-01", "2023-01-01"],
    ["2023-01-01", "2023-07-01"],
    ["2023-07-01", "2024-01-01"],
    ["2024-01-01", "2024-07-01"],
    ["2024-07-01", "2025-01-01"],
    ["2025-01-01", "2025-07-01"],
    ["2025-07-01", "2026-01-01"],
    ["2026-01-01", "2027-01-01"],
  ]
  const rows: DbRow[] = []
  for (const [from, to] of ranges) {
    let offset = 0
    while (true) {
      const q = `${url}/rest/v1/race_entries?select=${SELECT_COLS}&venue=eq.${encodeURIComponent(venue)}&date=gte.${from}&date=lt.${to}&order=date.asc,id.asc&offset=${offset}&limit=1000`
      const res = await fetch(q, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
      if (!res.ok) throw new Error(`fetch ${venue} ${res.status}`)
      const chunk = (await res.json()) as DbRow[]
      rows.push(...chunk)
      if (chunk.length < 1000) break
      offset += 1000
    }
  }
  return rows.map(entryFromRow)
}

function toUpcomingHorse(e: RaceEntry): UpcomingHorse {
  return {
    gate: e.gate,
    number: horseNum(e.id),
    name: e.horse,
    sex: e.sex,
    age: e.age,
    impost: 56,
    jockey: e.jockey,
    trainer: e.trainer,
    sire: e.sire,
    prevFinish: e.prevFinish,
    bestCourseTimeSec: e.bestCourseTimeSec,
    bestCourseGoing: null,
    prevMarginSec: e.prevMarginSec,
    prevMarginLabel: null,
    prevPci: e.prevPci,
    runningStyle: e.runningStyle,
    interval: e.interval,
    rideStreak: e.rideStreak,
    prevSpeedIndex: e.speedIndex,
    distanceChange: e.distanceChange,
    popularity: e.popularity,
    winOdds: e.winOdds,
    bodyWeight: e.bodyWeight,
    bodyWeightDiff: e.weightDiff,
    scratched: false,
    prevImpost: null,
    layoffStarts: null,
    layoffPlaces: null,
  }
}

function toUpcomingRace(head: RaceEntry, horses: RaceEntry[]): UpcomingRace {
  return {
    id: raceIdOf(head.id),
    label: `${head.raceName} || ${head.raceClass}`,
    meetingDate: head.date,
    venue: head.venue,
    raceNo: 1,
    surface: head.surface,
    distance: head.distance,
    direction: head.direction,
    trackCondition: head.trackCondition,
    cushionValue: head.cushion,
    courseLoop: head.loop,
    raceName: head.raceName,
    raceCondition: head.raceClass,
    gradeCode: "",
    horses: horses.map(toUpcomingHorse),
    preDraw: false,
  }
}

function pickMarksByPwin(race: RaceBundle): { m1: RaceEntry; m2: RaceEntry | null; m3: RaceEntry | null } | null {
  const upcoming = toUpcomingRace(race.head, race.horses)
  const inputs = race.horses.map((h) => ({ horse: toUpcomingHorse(h), ai: null, modalHotCount: 0, modalColdCount: 0 }))
  const probs = computeZeroBaseHorseProbabilities(upcoming, inputs)
  const ranked = [...race.horses].sort((a, b) => {
    const pa = probs.get(horseNum(a.id))?.pWin ?? 0
    const pb = probs.get(horseNum(b.id))?.pWin ?? 0
    return pb - pa || a.popularity - b.popularity
  })
  if (!ranked[0]) return null
  return { m1: ranked[0], m2: ranked[1] ?? null, m3: ranked[2] ?? null }
}

function scoreHorse(e: RaceEntry, race: RaceBundle, atoms: MarkAtom[], weights: Map<string, number>) {
  const ctx = atomCtx(race, e)
  let s = 0
  for (const a of atoms) {
    if (a.test(ctx)) s += weights.get(a.id) ?? 0
  }
  return s
}

function pickMarksBySegmentScore(race: RaceBundle, atoms: MarkAtom[], weights: Map<string, number>) {
  const scored = race.horses
    .map((h) => ({ h, s: scoreHorse(h, race, atoms, weights) }))
    .sort((a, b) => b.s - a.s || a.h.popularity - b.h.popularity)
  if (!scored[0] || scored[0].s <= 0) return null
  return { m1: scored[0].h, m2: scored[1]?.s ? scored[1].h : null, m3: scored[2]?.s ? scored[2].h : null }
}

function calibrateWeights(races: RaceBundle[], atoms: MarkAtom[]) {
  const scores = new Map<string, { n: number; placeRet: number }>()
  for (const a of atoms) scores.set(a.id, { n: 0, placeRet: 0 })
  for (const race of races) {
    if (race.date > TRAIN_END) continue
    for (const a of atoms) {
      const matches = race.horses.filter((h) => a.test(atomCtx(race, h)))
      if (matches.length === 0) continue
      const pick = matches.sort((x, y) => x.popularity - y.popularity)[0]!
      const row = scores.get(a.id)!
      row.n += 1
      row.placeRet += pick.placePayout
    }
  }
  const ranked = [...scores.entries()]
    .filter(([, v]) => v.n >= 25)
    .map(([id, v]) => ({ id, roi: v.n > 0 ? (v.placeRet / (v.n * 100)) * 100 : 0, n: v.n }))
    .sort((a, b) => b.roi - a.roi)
    .slice(0, 6)
  const weights = new Map<string, number>()
  ranked.forEach((r, i) => weights.set(r.id, 6 - i))
  return { weights, ranked }
}

type MarkMetrics = {
  n5: number
  top3Rate5: number
  winRoi5: number
  placeRoi5: number
  comboRoi5: number
  nOos: number
  top3RateOos: number
  winRoiOos: number
  placeRoiOos: number
  comboRoiOos: number
}

function round1(n: number) {
  return Math.round(n * 10) / 10
}

function measureMarkSlot(
  races: RaceBundle[],
  picker: (r: RaceBundle) => { m1: RaceEntry; m2: RaceEntry | null; m3: RaceEntry | null } | null,
  slot: 1 | 2 | 3
): MarkMetrics {
  const winBets: BetRowLike[] = []
  const placeBets: BetRowLike[] = []
  const comboBets: BetRowLike[] = []
  const top3: BetRowLike[] = []
  for (const race of races) {
    const marks = picker(race)
    if (!marks) continue
    const h = slot === 1 ? marks.m1 : slot === 2 ? marks.m2 : marks.m3
    if (!h) continue
    winBets.push({ date: race.date, invest: 100, ret: h.winPayout })
    placeBets.push({ date: race.date, invest: 100, ret: h.placePayout })
    comboBets.push({ date: race.date, invest: 200, ret: h.winPayout + h.placePayout })
    top3.push({ date: race.date, invest: 100, ret: h.finish <= 3 ? 100 : 0 })
  }
  const allW = enrichedRoiStats(winBets, OOS_FROM).all
  const oosW = enrichedRoiStats(winBets, OOS_FROM).oos
  const allP = enrichedRoiStats(placeBets, OOS_FROM).all
  const oosP = enrichedRoiStats(placeBets, OOS_FROM).oos
  const allC = enrichedRoiStats(comboBets, OOS_FROM).all
  const oosC = enrichedRoiStats(comboBets, OOS_FROM).oos
  const allT = enrichedRoiStats(top3, OOS_FROM).all
  const oosT = enrichedRoiStats(top3, OOS_FROM).oos
  return {
    n5: allW.n,
    top3Rate5: allT.hitRate,
    winRoi5: allW.roi,
    placeRoi5: allP.roi,
    comboRoi5: allC.roi,
    nOos: oosW.n,
    top3RateOos: oosT.hitRate,
    winRoiOos: oosW.roi,
    placeRoiOos: oosP.roi,
    comboRoiOos: oosC.roi,
  }
}

function serializeSlot(m: MarkMetrics) {
  return {
    n5: m.n5,
    top3_5y: round1(m.top3Rate5),
    winRoi_5y: round1(m.winRoi5),
    placeRoi_5y: round1(m.placeRoi5),
    comboRoi_5y: round1(m.comboRoi5),
    nOos: m.nOos,
    top3_oos: round1(m.top3RateOos),
    winRoi_oos: round1(m.winRoiOos),
    placeRoi_oos: round1(m.placeRoiOos),
    comboRoi_oos: round1(m.comboRoiOos),
  }
}

function adoptNew(base: MarkMetrics, neu: MarkMetrics): { ok: boolean; reason: string } {
  if (base.n5 < 100) return { ok: false, reason: "5年◎母数100R未満" }
  if (neu.nOos < 25) return { ok: false, reason: "OOS◎母数不足" }
  const top3Win =
    neu.top3Rate5 > base.top3Rate5 + 1.5 && neu.top3RateOos > base.top3RateOos + 1.5
  const placeRoiWin =
    neu.placeRoi5 >= base.placeRoi5 + 5 && neu.placeRoiOos >= base.placeRoiOos + 5 && neu.placeRoi5 >= 90
  const winRoiWin =
    neu.winRoi5 >= base.winRoi5 + 8 && neu.winRoiOos >= base.winRoiOos + 8 && neu.winRoi5 >= 95
  if (top3Win) return { ok: true, reason: "◎3着内率5年・OOS双方で+1.5pt超" }
  if (placeRoiWin) return { ok: true, reason: "◎複勝ROI5年・OOS双方で+5pt超かつ5年複勝90%以上" }
  if (winRoiWin) return { ok: true, reason: "◎単勝ROI5年・OOS双方で+8pt超かつ5年単勝95%以上" }
  return { ok: false, reason: "8舞台モデル維持" }
}

async function main() {
  const env = loadEnv()
  const url = env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/$/, "")
  const key = env.SUPABASE_SERVICE_ROLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  const atoms = buildTarget32AtomsPreRace()
  console.log("[1/3] fetch 3 venues...")
  const allEntries: RaceEntry[] = []
  for (const v of VENUES) {
    const chunk = await fetchVenueEntries(url, key, v)
    console.log(`  ${v}: ${chunk.length} rows`)
    allEntries.push(...chunk)
  }
  const prevMeta = buildPrevMeta(allEntries)
  const byRace = new Map<string, RaceEntry[]>()
  for (const e of allEntries) {
    if (e.date < FIVE_YEAR_FROM || e.date > AS_OF) continue
    const rid = raceIdOf(e.id)
    byRace.set(rid, [...(byRace.get(rid) ?? []), e])
  }

  const segRaces = new Map<string, RaceBundle[]>()
  for (const seg of VENUE_DISTANCE_SEGMENTS) segRaces.set(seg.id, [])

  for (const [raceId, horses] of byRace) {
    const head = horses[0]!
    for (const seg of VENUE_DISTANCE_SEGMENTS) {
      if (!seg.match(head, horses)) continue
      const pit = new Map<string, PrevPit>()
      for (const h of horses) {
        pit.set(
          h.id,
          prevMeta.get(h.id) ?? defaultPit(h)
        )
      }
      segRaces.get(seg.id)!.push({ raceId, date: head.date, head, horses, pit, seg })
      break
    }
  }

  console.log("[2/3] compare marks & badges...")
  const comparisons: Record<string, unknown>[] = []
  const adoptCandidates: Record<string, unknown>[] = []
  const targetBadges: Record<string, unknown>[] = []
  const dangerBadges: Record<string, unknown>[] = []

  for (const seg of VENUE_DISTANCE_SEGMENTS) {
    const races = segRaces.get(seg.id) ?? []
    const basePicker = (r: RaceBundle) => pickMarksByPwin(r)
    const baseM1 = measureMarkSlot(races, basePicker, 1)
    const baseM2 = measureMarkSlot(races, basePicker, 2)
    const baseM3 = measureMarkSlot(races, basePicker, 3)
    const { weights, ranked } = calibrateWeights(races, atoms)
    const picker = (r: RaceBundle) => pickMarksBySegmentScore(r, atoms, weights)
    const newM1 = measureMarkSlot(races, picker, 1)
    const newM2 = measureMarkSlot(races, picker, 2)
    const newM3 = measureMarkSlot(races, picker, 3)
    const adoptVerdict = adoptNew(baseM1, newM1)
    const adopt = adoptVerdict.ok
    const row = {
      segmentId: seg.id,
      venue: seg.venue,
      course: seg.label,
      raceCount5y: races.length,
      adoptReason: adoptVerdict.reason,
      stage8: {
        m1: serializeSlot(baseM1),
        m2: serializeSlot(baseM2),
        m3: serializeSlot(baseM3),
      },
      distanceNew: {
        m1: serializeSlot(newM1),
        m2: serializeSlot(newM2),
        m3: serializeSlot(newM3),
      },
      decision: adopt ? "個別距離新印・採用候補" : "8舞台モデル維持",
      adoptGate: adoptVerdict.reason,
      weightAtoms: ranked.map((r) => ({ atomId: r.id, trainPlaceRoi: round1(r.roi), trainN: r.n, weight: weights.get(r.id) })),
    }
    comparisons.push(row)
    if (adopt) adoptCandidates.push(row)

    const basePlaceBets: BetRowLike[] = []
    for (const race of races) {
      for (const h of race.horses) {
        basePlaceBets.push({ date: race.date, invest: 100, ret: h.placePayout })
      }
    }
    const basePlaceRoi = enrichedRoiStats(basePlaceBets, OOS_FROM)

    for (const atom of atoms) {
      const bets: BetRowLike[] = []
      for (const race of races) {
        for (const h of race.horses) {
          if (!atom.test(atomCtx(race, h))) continue
          bets.push({ date: race.date, invest: 100, ret: h.placePayout })
        }
      }
      const st = enrichedRoiStats(bets, OOS_FROM)
      const winBetsCombo: BetRowLike[] = []
      for (const race of races) {
        for (const h of race.horses) {
          if (!atom.test(atomCtx(race, h))) continue
          winBetsCombo.push({ date: race.date, invest: 100, ret: h.winPayout })
          winBetsCombo.push({ date: race.date, invest: 100, ret: h.placePayout })
        }
      }
      const stComboInv = winBetsCombo.reduce((s, r) => s + r.invest, 0)
      const stComboRet = winBetsCombo.reduce((s, r) => s + r.ret, 0)
      const comboRoi5 = stComboInv > 0 ? (stComboRet / stComboInv) * 100 : 0
      const oosCombo = winBetsCombo.filter((r) => r.date >= OOS_FROM)
      const oosInv = oosCombo.reduce((s, r) => s + r.invest, 0)
      const oosRet = oosCombo.reduce((s, r) => s + r.ret, 0)
      const comboRoiOos = oosInv > 0 ? (oosRet / oosInv) * 100 : 0
      const plusTen =
        st.all.n >= 80 && st.oos.n >= 25 && st.all.roi >= basePlaceRoi.all.roi + 10 && st.oos.roi >= basePlaceRoi.oos.roi + 10
      const combo95 =
        st.all.n >= 80 && st.oos.n >= 25 && comboRoi5 >= 95 && comboRoiOos >= 95
      if (plusTen || combo95) {
        targetBadges.push({
          venue: seg.venue,
          course: seg.label,
          kind: "狙い目",
          badgeId: `${seg.id}_${atom.id}`,
          label: atom.label,
          condition: atom.label,
          n5: st.all.n,
          placeRoi5y: round1(st.all.roi),
          winComboRoi5y: round1(comboRoi5),
          nOos: st.oos.n,
          placeRoiOos: round1(st.oos.roi),
          winComboRoiOos: round1(comboRoiOos),
        })
      }

      const favOut: BetRowLike[] = []
      const favAll: BetRowLike[] = []
      for (const race of races) {
        for (const h of race.horses) {
          if (h.popularity > 2) continue
          const out = h.finish > 3 ? 100 : 0
          favAll.push({ date: race.date, invest: 100, ret: out })
          if (atom.test(atomCtx(race, h))) favOut.push({ date: race.date, invest: 100, ret: out })
        }
      }
      const stOut = enrichedRoiStats(favOut, OOS_FROM)
      const stBase = enrichedRoiStats(favAll, OOS_FROM)
      if (stOut.all.n >= 60 && stOut.oos.n >= 20 && stOut.all.hitRate >= stBase.all.hitRate + 8 && stOut.oos.hitRate >= stBase.oos.hitRate + 8) {
        dangerBadges.push({
          venue: seg.venue,
          course: seg.label,
          kind: "危険注意",
          badgeId: `${seg.id}_D_${atom.id}`,
          label: `1-2人気×${atom.label}`,
          condition: atom.label,
          n5: stOut.all.n,
          outRate5y: round1(stOut.all.hitRate),
          baseOutRate5y: round1(stBase.all.hitRate),
          nOos: stOut.oos.n,
          outRateOos: round1(stOut.oos.hitRate),
        })
      }
    }
  }

  const payload = {
    asOf: AS_OF,
    scope: "京都08・中山06・小倉10・個別距離32・8舞台ベース印比較・専用バッジ検証",
    target32AtomCount: atoms.length,
    futureLeak: {
      place_odds: false,
      actualRunningStyleInMarkScore: false,
      note: "印スコア・バッジ条件は発走前TARGET32（当走脚質・place_odds未使用。前走脚質はPIT）",
    },
    periods: { fiveYearFrom: FIVE_YEAR_FROM, oosFrom: OOS_FROM, trainWeightsTo: TRAIN_END },
    comparisons,
    adoptCandidateCount: adoptCandidates.length,
    adoptCandidates,
    targetBadgeCount: targetBadges.length,
    targetBadges,
    dangerBadgeCount: dangerBadges.length,
    dangerBadges,
  }

  mkdirSync(OUT, { recursive: true })
  writeFileSync(resolve(OUT, "venue-distance-marks-badges-audit.json"), JSON.stringify(payload, null, 2), "utf8")

  const lines: string[] = []
  lines.push("# 京都・中山・小倉 個別距離別ベース印 ＆ 専用バッジ監査")
  lines.push("")
  lines.push("## 0. 監査条件")
  lines.push(`- 期間: 5年 ${FIVE_YEAR_FROM}〜${AS_OF} ／ OOS ${OOS_FROM}〜`)
  lines.push("- 8舞台ベース印: computeZeroBaseHorseProbabilities の pWin 順で ◎・○・▲（1〜3位）を割当（比較基準）")
  lines.push(`- 個別距離新印: TARGET32発走前原子 ${atoms.length}項目（当走脚質・place_odds除外）を2024年末まで重み校正、スコア1〜3位を◎○▲`)
  lines.push("- 差し替え候補: 5年◎母数100R以上かつ5年・OOS双方で◎3着内率または単複ROIが8舞台を明確上回る")
  lines.push("- 単複ROI: 各印1点あたり単勝100円＋複勝100円（計200円）投入の合成回収率")
  lines.push("- ☆△×: 本番は forecast 依存のため本比較では ◎○▲（8舞台＝pWin順／新印＝距離スコア順）までを数値化")
  lines.push("")
  lines.push("## 1. 現行8舞台 vs 個別距離新印 ◎比較（全32コース）")
  lines.push("")
  lines.push("| コース | 判定 | 8舞台◎3着内(5y/OOS) | 新印◎3着内(5y/OOS) | 8舞台◎単複ROI(5y/OOS) | 新印◎単複ROI(5y/OOS) | R数 |")
  lines.push("|--------|------|---------------------|---------------------|------------------------|------------------------|-----|")
  for (const c of comparisons) {
    const s8 = (c.stage8 as { m1: { top3_5y: number; top3_oos: number; comboRoi_5y: number; comboRoi_oos: number } }).m1
    const dn = (c.distanceNew as { m1: { top3_5y: number; top3_oos: number; comboRoi_5y: number; comboRoi_oos: number } }).m1
    lines.push(
      `| ${c.course} | ${c.decision} | ${s8.top3_5y}% / ${s8.top3_oos}% | ${dn.top3_5y}% / ${dn.top3_oos}% | ${s8.comboRoi_5y}% / ${s8.comboRoi_oos}% | ${dn.comboRoi_5y}% / ${dn.comboRoi_oos}% | ${c.raceCount5y} |`
    )
  }
  lines.push("")
  lines.push("## 1B. 8舞台ベースライン ○・▲成績（5年／OOS）")
  lines.push("")
  lines.push("| コース | ○3着内(5y/OOS) | ○複勝ROI(5y/OOS) | ▲3着内(5y/OOS) | ▲複勝ROI(5y/OOS) |")
  lines.push("|--------|----------------|------------------|----------------|------------------|")
  for (const c of comparisons) {
    const s8 = c.stage8 as { m2: { top3_5y: number; top3_oos: number; placeRoi_5y: number; placeRoi_oos: number }; m3: { top3_5y: number; top3_oos: number; placeRoi_5y: number; placeRoi_oos: number } }
    lines.push(
      `| ${c.course} | ${s8.m2.top3_5y}% / ${s8.m2.top3_oos}% | ${s8.m2.placeRoi_5y}% / ${s8.m2.placeRoi_oos}% | ${s8.m3.top3_5y}% / ${s8.m3.top3_oos}% | ${s8.m3.placeRoi_5y}% / ${s8.m3.placeRoi_oos}% |`
    )
  }
  lines.push("")
  lines.push("## 1C. 個別距離新印 ○・▲成績（5年／OOS）")
  lines.push("")
  lines.push("| コース | ○3着内(5y/OOS) | ○複勝ROI(5y/OOS) | ▲3着内(5y/OOS) | ▲複勝ROI(5y/OOS) |")
  lines.push("|--------|----------------|------------------|----------------|------------------|")
  for (const c of comparisons) {
    const dn = c.distanceNew as { m2: { top3_5y: number; top3_oos: number; placeRoi_5y: number; placeRoi_oos: number }; m3: { top3_5y: number; top3_oos: number; placeRoi_5y: number; placeRoi_oos: number } }
    lines.push(
      `| ${c.course} | ${dn.m2.top3_5y}% / ${dn.m2.top3_oos}% | ${dn.m2.placeRoi_5y}% / ${dn.m2.placeRoi_oos}% | ${dn.m3.top3_5y}% / ${dn.m3.top3_oos}% | ${dn.m3.placeRoi_5y}% / ${dn.m3.placeRoi_oos}% |`
    )
  }
  const emptySegs = comparisons.filter((c) => (c.raceCount5y as number) === 0)
  if (emptySegs.length > 0) {
    lines.push("")
    lines.push("### データ母数0のセグメント（5年DB該当レースなし・差し替え判定スキップ）")
    for (const c of emptySegs) lines.push(`- ${c.course}`)
  }
  lines.push("")
  lines.push("## 2. 採用候補コースの新印ロジック（重み付き原子）")
  if (adoptCandidates.length === 0) lines.push("- 該当なし")
  for (const c of adoptCandidates) {
    lines.push(`- 【${c.course}】合格理由: ${c.adoptGate}`)
    for (const w of (c.weightAtoms as { atomId: string; weight: number; trainPlaceRoi: number }[]).slice(0, 5)) {
      const atom = atoms.find((a) => a.id === w.atomId)
      lines.push(`  - 重み${w.weight}: ${atom?.label ?? w.atomId}（校正期間複勝ROI ${w.trainPlaceRoi}%）`)
    }
  }
  lines.push("")
  lines.push("## 3. 競馬場・個別距離専用バッジ 合格一覧")
  lines.push("### 狙い目専用バッジ")
  if (targetBadges.length === 0) lines.push("- 該当なし")
  for (const b of targetBadges.slice(0, 40)) {
    lines.push(`- 【${b.course}】${b.label} ／ n=${b.n5} 複勝ROI=${b.placeRoi5y}% ／ OOS n=${b.nOos} ROI=${b.placeRoiOos}%`)
  }
  if (targetBadges.length > 40) lines.push(`- ...他 ${targetBadges.length - 40} 件（JSON参照）`)
  lines.push("### 危険注意専用バッジ")
  if (dangerBadges.length === 0) lines.push("- 該当なし")
  for (const b of dangerBadges.slice(0, 40)) {
    lines.push(
      `-【${b.course}】${b.label} ／ 3着外率5y=${b.outRate5y}%（基準${b.baseOutRate5y}%） ／ OOS n=${b.nOos} 3着外=${b.outRateOos}%`
    )
  }
  if (dangerBadges.length > 40) lines.push(`- ...他 ${dangerBadges.length - 40} 件（JSON参照）`)
  lines.push("")
  lines.push("## 4. 次ステップ案内")
  lines.push("- 本レポートは調査専用。本番コード・キャッシュVer.51は未変更。")
  lines.push(`- 採用候補コース: ${adoptCandidates.length} / 32（ユーザ最終承認後に Ver.52 統合検討）`)

  writeFileSync(resolve(OUT, "venue-distance-marks-badges-audit.md"), lines.join("\n"), "utf8")
  console.log(`[3/3] done adopt=${adoptCandidates.length} targetBadges=${targetBadges.length} danger=${dangerBadges.length}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
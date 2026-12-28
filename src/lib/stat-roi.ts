// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import "server-only"

import { readBundledAiPredictionsForDate } from "@/lib/ai-predictions"
import { ROI_STATS_START } from "@/lib/expectancy-roi"
import { readFastRaceCardSnapshotsForDateFallback } from "@/lib/fast-race-snapshot"
import { attachHorseForm } from "@/lib/horse-form-load"
import { computeRaceAnalysis } from "@/lib/race-analysis"
import { loadFrozenRaceSnapshotsForDate } from "@/lib/race-lock-server"
import {
  buildCautionRescueContext,
  extractColdAxes,
  extractCourseHotCount,
} from "@/lib/recovery-judgment"
import { loadStatBoardForRace } from "@/lib/stat-context"
import { buildStatBoard, emptyMaterials, resolveStatPlanSelection, settleStatPlan, type PlanRoiRace, type StatBoard } from "@/lib/stat-plan"
import type { GradedRoiMarkItem, GradedRoiRaceDetail, GradedRoiTop3Item } from "@/lib/graded-roi-sns"
import { createServerSupabase as createSupabase } from "@/lib/supabase-server"
import { confirmedPayoutsOf, confirmedResultsOf, type ConfirmedPayout, type ConfirmedResult } from "@/lib/upcoming"
import { loadUpcomingVenueRacesRaw } from "@/lib/upcoming-load"
import { addIsoDays, todayInTokyo } from "@/lib/window"

const ROI_MS = 60 * 1000
const STAT_ROI_DB_TIMEOUT_MS = 3_000

function withStatRoiTimeout<T>(promise: PromiseLike<T>, fallback: T, ms = STAT_ROI_DB_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    Promise.resolve(promise).then(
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

function settleConfirmedPlansFromSnapshots(from: string, asOf: string): PlanRoiRace[] {
  const settled: PlanRoiRace[] = []
  let cursor = from
  for (let i = 0; i < 31 && cursor <= asOf; i += 1) {
    const races = readFastRaceCardSnapshotsForDateFallback(cursor).filter(
      (race) => race.surface !== "障害" && Boolean(race.payouts?.length) && Boolean(race.results?.length)
    )
    if (races.length > 0) {
      const aiByRaceId = readBundledAiPredictionsForDate(cursor)
      for (const race of races) {
        const ai = aiByRaceId.get(race.id) ?? null
        const analysis = computeRaceAnalysis(race, [], asOf, ai, null)
        const evalByKey: Parameters<typeof buildStatBoard>[1] = {}
        for (const row of analysis.evaluated) {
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
            v2027: row.evaluation.v2027,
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
        const board = buildStatBoard(race, evalByKey, ai, emptyMaterials(), analysis.forecast.marks)
        const selected = resolveStatPlanSelection(board)
        if (!selected.roiCategory) continue
        const settledPlan = settleStatPlan(selected.plan, race.payouts)
        if (settledPlan) {
          settled.push({
            date: race.meetingDate,
            category: selected.roiCategory,
            byKind: settledPlan,
          })
        }
      }
    }
    cursor = addIsoDays(cursor, 1)
  }
  return settled
}

let planCache: { at: number; races: PlanRoiRace[]; gradedDetails: GradedRoiRaceDetail[] } | null = null
let planPending: Promise<{ races: PlanRoiRace[]; gradedDetails: GradedRoiRaceDetail[] }> | null = null

/**
 * 本番統計開始日以降の確定レースについて、別枠プランだけの回収を読む。
 * 固定買い目の集計と発走ロックの保存内容は変更しない。
 */
export async function loadPlanRoiRaces(): Promise<PlanRoiRace[]> {
  const bundle = await loadPlanRoiBundle()
  return bundle.planRaces
}

export async function loadPlanRoiBundle(): Promise<{
  planRaces: PlanRoiRace[]
  gradedDetails: GradedRoiRaceDetail[]
}> {
  const now = Date.now()
  if (planCache && now - planCache.at < ROI_MS) {
    return { planRaces: planCache.races, gradedDetails: planCache.gradedDetails }
  }
  if (planPending) {
    const res = await planPending
    return { planRaces: res.races, gradedDetails: res.gradedDetails }
  }
  planPending = collectPlanRoi().finally(() => {
    planPending = null
  })
  const res = await planPending
  return { planRaces: res.races, gradedDetails: res.gradedDetails }
}

async function collectPlanRoi() {
  const asOf = todayInTokyo()
  if (asOf < ROI_STATS_START) {
    planCache = { at: Date.now(), races: [], gradedDetails: [] }
    return { races: [], gradedDetails: [] }
  }
  const result = await settleConfirmedPlans(ROI_STATS_START, asOf)
  planCache = { at: Date.now(), races: result.races, gradedDetails: result.gradedDetails }
  return result
}

type SealedStatBoardRow = {
  raceId: string
  date: string
  venue: string
  raceNo: number
  raceName: string
  surface: string
  locked: boolean
  statBoard: StatBoard
  marks: { mark: string; number: number; name: string }[]
}

const REPORT_MARKS = new Set(["◎", "○", "▲", "☆", "△"])

function parseReportMarks(raw: unknown): { mark: string; number: number; name: string }[] {
  if (!Array.isArray(raw)) return []
  const out: { mark: string; number: number; name: string }[] = []
  for (const item of raw) {
    if (!item || typeof item !== "object") continue
    const rec = item as Record<string, unknown>
    const mark = String(rec.mark ?? "").trim()
    const number = Number(rec.number ?? 0)
    const name = String(rec.name ?? "").trim()
    if (!REPORT_MARKS.has(mark) || !Number.isInteger(number) || number <= 0 || !name) continue
    out.push({ mark, number, name })
  }
  return out.slice(0, 5)
}

function buildGradedDetail(
  raceId: string,
  date: string,
  venue: string,
  raceNo: number,
  raceName: string,
  rawMarks: { mark: string; number: number; name: string }[],
  results: ConfirmedResult[],
  byKind: PlanRoiRace["byKind"]
): GradedRoiRaceDetail {
  const finishByNumber = new Map<number, number>()
  const nameByNumber = new Map<number, string>()
  for (const row of results) {
    if (row.number > 0 && row.finish > 0) {
      finishByNumber.set(row.number, row.finish)
      if (row.name) nameByNumber.set(row.number, row.name)
    }
  }
  const markByNumber = new Map(rawMarks.map((m) => [m.number, m.mark]))
  const marks: GradedRoiMarkItem[] = rawMarks
    .filter((m): m is { mark: GradedRoiMarkItem["mark"]; number: number; name: string } => REPORT_MARKS.has(m.mark))
    .map((m) => ({
      mark: m.mark,
      number: m.number,
      name: m.name,
      finish: finishByNumber.get(m.number) ?? null,
    }))
  const top3: GradedRoiTop3Item[] = results
    .filter((r) => r.finish >= 1 && r.finish <= 3)
    .sort((a, b) => a.finish - b.finish || a.number - b.number)
    .slice(0, 3)
    .map((r) => ({
      finish: r.finish,
      number: r.number,
      name: r.name || nameByNumber.get(r.number) || `${r.number}番`,
      mark: markByNumber.get(r.number) ?? null,
    }))
  return {
    raceId,
    date,
    venue,
    raceNo,
    raceName,
    marks,
    top3,
    byKind,
  }
}

async function loadSealedStatBoards(
  supabase: ReturnType<typeof createSupabase>,
  from: string,
  asOf: string
): Promise<Map<string, SealedStatBoardRow>> {
  const map = new Map<string, SealedStatBoardRow>()
  const selectCols =
    "id, race_date, stat_board:payload->statBoard, surface:payload->race->>surface, race_name:payload->race->>raceName, venue:payload->race->>venue, race_no:payload->race->>raceNo, forecast_marks:payload->analysis->forecast->marks, locked:payload->analysis->lockStatus->>locked"
  for (let page = 0; page < 8; page += 1) {
    const start = page * 100
    const res = await withStatRoiTimeout(
      supabase
        .from("ai_mark_logs")
        .select(selectCols)
        .eq("kind", "card-pack-v1")
        .gte("race_date", from)
        .lte("race_date", asOf)
        .order("race_date", { ascending: true })
        .range(start, start + 99),
      null,
      5_000
    )
    if (!res || res.error || !Array.isArray(res.data)) break
    const rows = res.data as unknown as Record<string, unknown>[]
    for (const row of rows) {
      const rawId = String(row.id ?? "")
      const raceId = rawId.startsWith("pack|") ? rawId.slice("pack|".length) : rawId
      if (!raceId) continue
      const locked = row.locked === true || row.locked === "true"
      const board = row.stat_board
      if (!locked || !board || typeof board !== "object" || Array.isArray(board)) continue
      const parts = raceId.split("|")
      const date = String(row.race_date ?? "").slice(0, 10) || (parts[0] ?? "")
      const venue = String(row.venue ?? "").trim() || (parts[1] ?? "")
      const raceNo = Number(row.race_no ?? parts[2] ?? 0)
      map.set(raceId, {
        raceId,
        date,
        venue,
        raceNo: Number.isFinite(raceNo) ? raceNo : 0,
        raceName: String(row.race_name ?? "").trim(),
        surface: String(row.surface ?? ""),
        locked: true,
        statBoard: board as StatBoard,
        marks: parseReportMarks(row.forecast_marks),
      })
    }
    if (rows.length < 100) break
  }
  return map
}

async function settleConfirmedPlans(from: string, asOf: string): Promise<{
  races: PlanRoiRace[]
  gradedDetails: GradedRoiRaceDetail[]
}> {
  const supabase = createSupabase()
  const res = await withStatRoiTimeout(
    supabase
      .from("upcoming_races")
      .select("race_id")
      .gte("race_id", from)
      .lt("race_id", addIsoDays(asOf, 1))
      .limit(4000),
    null
  )
  if (!res || res.error || !res.data) {
    return { races: settleConfirmedPlansFromSnapshots(from, asOf), gradedDetails: [] }
  }
  const { data } = res
  const meetings = new Map<string, { date: string; venue: string }>()
  const raceIds = new Set<string>()
  for (const row of data as { race_id?: string }[]) {
    const id = String(row.race_id ?? "")
    const [date, venue] = id.split("|")
    if (!date || !venue || date < from) continue
    meetings.set(`${date}|${venue}`, { date, venue })
    raceIds.add(id)
  }

  // 軽量化により loadUpcomingVenueRacesRaw は payouts 列を省くため、集計対象レースのみ確定払戻・着順を補完する。
  const payoutByRaceId = new Map<string, { payouts: ConfirmedPayout[]; results: ConfirmedResult[] }>()
  const idList = [...raceIds]
  const payoutChunks: string[][] = []
  for (let i = 0; i < idList.length; i += 30) {
    payoutChunks.push(idList.slice(i, i + 30))
  }
  const [payoutResults, sealedBoards] = await Promise.all([
    Promise.all(
      payoutChunks.map((chunk) =>
        withStatRoiTimeout(
          supabase
            .from("upcoming_races")
            .select("race_id, payouts")
            .in("race_id", chunk)
            .not("payouts", "is", null)
            .limit(800),
          null
        )
      )
    ),
    loadSealedStatBoards(supabase, from, asOf).catch(() => new Map<string, SealedStatBoardRow>()),
  ])
  for (const payRes of payoutResults) {
    if (!payRes || payRes.error || !payRes.data) continue
    for (const row of payRes.data as { race_id?: string; payouts?: unknown }[]) {
      const id = String(row.race_id ?? "")
      if (!id || payoutByRaceId.has(id)) continue
      const payouts = confirmedPayoutsOf(row.payouts)
      const results = confirmedResultsOf(row.payouts)
      if (payouts?.length && results?.length) {
        payoutByRaceId.set(id, { payouts, results })
      }
    }
  }

  const settled: PlanRoiRace[] = []
  const gradedDetails: GradedRoiRaceDetail[] = []
  const settledRaceIds = new Set<string>()
  for (const [raceId, confirmed] of payoutByRaceId) {
    const sealed = sealedBoards.get(raceId)
    if (!sealed) continue
    settledRaceIds.add(raceId)
    if (sealed.surface === "障害") continue
    const selected = resolveStatPlanSelection(sealed.statBoard)
    if (!selected.roiCategory) continue
    const settledPlan = settleStatPlan(selected.plan, confirmed.payouts)
    if (settledPlan) {
      settled.push({
        date: sealed.date,
        category: selected.roiCategory,
        byKind: settledPlan,
      })
      if (selected.roiCategory === "graded") {
        gradedDetails.push(
          buildGradedDetail(
            raceId,
            sealed.date,
            sealed.venue,
            sealed.raceNo,
            sealed.raceName || `${sealed.venue}${sealed.raceNo}R`,
            sealed.marks,
            confirmed.results,
            settledPlan
          )
        )
      }
    }
  }

  const remainingMeetings = new Map<string, { date: string; venue: string }>()
  for (const raceId of payoutByRaceId.keys()) {
    if (settledRaceIds.has(raceId)) continue
    const [date, venue] = raceId.split("|")
    if (!date || !venue) continue
    remainingMeetings.set(`${date}|${venue}`, { date, venue })
  }
  if (remainingMeetings.size === 0) {
    return { races: settled, gradedDetails }
  }

  const frozenByDate = new Map<string, Awaited<ReturnType<typeof loadFrozenRaceSnapshotsForDate>>>()
  for (const meeting of remainingMeetings.values()) {
    let frozen = frozenByDate.get(meeting.date)
    if (!frozen) {
      frozen = await loadFrozenRaceSnapshotsForDate(meeting.date).catch(() => new Map())
      frozenByDate.set(meeting.date, frozen)
    }
    const rawCard = await loadUpcomingVenueRacesRaw(meeting.date, meeting.venue).catch(() => [])
    const hydratedRaw = rawCard.map((race) => {
      if (race.payouts?.length && race.results?.length) return race
      const confirmed = payoutByRaceId.get(race.id)
      if (!confirmed) return race
      return { ...race, payouts: confirmed.payouts, results: confirmed.results }
    })
    const confirmedRaw = hydratedRaw.filter(
      (race) =>
        !settledRaceIds.has(race.id) &&
        race.surface !== "障害" &&
        Boolean(race.payouts?.length) &&
        Boolean(race.results?.length)
    )
    if (confirmedRaw.length === 0) continue
    const card = await attachHorseForm(confirmedRaw).catch(() => confirmedRaw)
    for (const race of card) {
      const snapshot = frozen.get(race.id)
      const evaluated = snapshot?.analysis?.evaluated ?? []
      const ai = snapshot?.analysis?.aiPrediction ?? null
      const locked = snapshot?.locked ? (snapshot.analysis?.oddsByNumber ?? null) : null
      const marks = snapshot?.analysis?.forecast?.marks ?? snapshot?.marks ?? []
      const board = await loadStatBoardForRace(race, evaluated, ai, locked, marks).catch(() => null)
      if (!board) continue
      const selected = resolveStatPlanSelection(board)
      if (!selected.roiCategory) continue
      const settledPlan = settleStatPlan(selected.plan, race.payouts)
      if (settledPlan) {
        settled.push({
          date: race.meetingDate,
          category: selected.roiCategory,
          byKind: settledPlan,
        })
        if (selected.roiCategory === "graded") {
          const parsedMarks = marks
            .filter((m) => REPORT_MARKS.has(m.mark))
            .slice(0, 5)
            .map((m) => ({ mark: m.mark, number: m.number, name: m.name }))
          gradedDetails.push(
            buildGradedDetail(
              race.id,
              race.meetingDate,
              race.venue,
              race.raceNo,
              race.raceName || `${race.venue}${race.raceNo}R`,
              parsedMarks,
              race.results ?? [],
              settledPlan
            )
          )
        }
      }
    }
  }
  return { races: settled, gradedDetails }
}

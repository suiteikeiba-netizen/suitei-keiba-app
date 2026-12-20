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
import { buildStatBoard, emptyMaterials, resolveStatPlanSelection, settleStatPlan, type PlanRoiRace } from "@/lib/stat-plan"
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

let planCache: { at: number; races: PlanRoiRace[] } | null = null
let planPending: Promise<PlanRoiRace[]> | null = null

/**
 * 本番統計開始日以降の確定レースについて、別枠プランだけの回収を読む。
 * 固定買い目の集計と発走ロックの保存内容は変更しない。
 */
export async function loadPlanRoiRaces(): Promise<PlanRoiRace[]> {
  const now = Date.now()
  if (planCache && now - planCache.at < ROI_MS) return planCache.races
  if (planPending) return planPending
  planPending = collectPlanRoi().finally(() => {
    planPending = null
  })
  return planPending
}

async function collectPlanRoi() {
  const asOf = todayInTokyo()
  if (asOf < ROI_STATS_START) {
    planCache = { at: Date.now(), races: [] }
    return []
  }
  const races = await settleConfirmedPlans(ROI_STATS_START, asOf)
  planCache = { at: Date.now(), races }
  return races
}

async function settleConfirmedPlans(from: string, asOf: string) {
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
    return settleConfirmedPlansFromSnapshots(from, asOf)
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
  for (let i = 0; i < idList.length; i += 30) {
    const chunk = idList.slice(i, i + 30)
    const payRes = await withStatRoiTimeout(
      supabase
        .from("upcoming_races")
        .select("race_id, payouts")
        .in("race_id", chunk)
        .not("payouts", "is", null)
        .limit(800),
      null
    )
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

  const frozenByDate = new Map<string, Awaited<ReturnType<typeof loadFrozenRaceSnapshotsForDate>>>()
  const settled: PlanRoiRace[] = []
  for (const meeting of meetings.values()) {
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
      (race) => race.surface !== "障害" && Boolean(race.payouts?.length) && Boolean(race.results?.length)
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
      }
    }
  }
  return settled
}

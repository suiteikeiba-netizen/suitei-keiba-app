// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import "server-only"

import { ROI_STATS_START } from "@/lib/expectancy-roi"
import { loadFrozenRaceSnapshotsForDate } from "@/lib/race-lock-server"
import { loadStatBoardForRace } from "@/lib/stat-context"
import { resolveStatPlanSelection, settleStatPlan, type PlanRoiRace } from "@/lib/stat-plan"
import { createServerSupabase as createSupabase } from "@/lib/supabase-server"
import { loadUpcomingVenueRaces } from "@/lib/upcoming-load"
import { addIsoDays, todayInTokyo } from "@/lib/window"

const ROI_MS = 60 * 1000

let planCache: { at: number; races: PlanRoiRace[] } | null = null
let planPending: Promise<PlanRoiRace[]> | null = null

/**
 * 2026-12-19以降の確定レースについて、別枠プランだけの回収を読む。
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
  const { data, error } = await supabase
    .from("upcoming_races")
    .select("race_id")
    .gte("race_id", from)
    .lt("race_id", addIsoDays(asOf, 1))
    .limit(4000)
  if (error || !data) return []
  const meetings = new Map<string, { date: string; venue: string }>()
  for (const row of data as { race_id?: string }[]) {
    const id = String(row.race_id ?? "")
    const [date, venue] = id.split("|")
    if (!date || !venue || date < from) continue
    meetings.set(`${date}|${venue}`, { date, venue })
  }

  const frozenByDate = new Map<string, Awaited<ReturnType<typeof loadFrozenRaceSnapshotsForDate>>>()
  const settled: PlanRoiRace[] = []
  for (const meeting of meetings.values()) {
    let frozen = frozenByDate.get(meeting.date)
    if (!frozen) {
      frozen = await loadFrozenRaceSnapshotsForDate(meeting.date).catch(() => new Map())
      frozenByDate.set(meeting.date, frozen)
    }
    const card = await loadUpcomingVenueRaces(meeting.date, meeting.venue).catch(() => [])
    for (const race of card) {
      if (race.surface === "障害") continue
      if (!race.payouts || race.payouts.length === 0 || !race.results || race.results.length === 0) continue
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

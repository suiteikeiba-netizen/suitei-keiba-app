"use client"

import dynamic from "next/dynamic"
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { actionButtonClass, infoBadgeClass } from "@/components/chrome"
import { modalBodyClass, modalHeaderClass, ModalFrame } from "@/components/modal-frame"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { CareerTableModal } from "@/components/career-table-modal"
import { HorseDetailModal, displayedExpectedRoi, formatMobileBodyWeight, formatRunningStyleLabel } from "@/components/horse-detail-modal"
import { WatchlistModal } from "@/components/watchlist-modal"
import { ConfirmedPayouts } from "@/components/confirmed-payouts"
import { RaceForecastPanel } from "@/components/race-forecast"
import { RaceQuickNav } from "@/components/race-nav"
import { pickRaceAiBundle, raceAiBundleHasUsableProbs, resolveRaceAiBundle } from "@/lib/ai-bundle"
import type { AiHorsePredictionRecord, RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { evaluateRace, rideDisplayLabel, type CardRank, type HorseEvaluation } from "@/lib/card"
import { diagnoseField, type ChaosLevel } from "@/lib/chaos"
import type { RacePayout } from "@/lib/expectancy-roi"
import {
  isCompletePassSelection,
  isMaidenOrJumpRace,
  isStatBoardBaselineReady,
  isStatBoardConsistentWithMarks,
  marksSignature,
  reconcileStatBoardWithMarks,
  resolveStatPlanSelection,
  type PlanRoiRace,
  type StatBoard,
} from "@/lib/stat-plan"
import { buildForecast, chaosLevelFromUpsetTier, resolvePublicUpsetTier, selectMarks } from "@/lib/forecast"
import { applyVenueDistanceSixMarkHybrid } from "@/lib/venue-distance-hybrid-marks"
import type { ComputedRaceAnalysis } from "@/lib/race-analysis"
import { buildRaceLockStatus, formatJstTimeHHMM, type RaceLockStatus } from "@/lib/race-lock"
import { resolveGraded } from "@/lib/race-grade"
import { BOARD_BUSY_MESSAGE } from "@/lib/board-user-messages"
import {
  cachedJson,
  dropCachedJson,
  peekCachedJson,
  RACE_FAST_FETCH_TIMEOUT_MS,
  STAT_BOARD_FETCH_TIMEOUT_MS,
  shouldRetainCardJsonInMemory,
} from "@/lib/client-cache"
import { prefetchCareerTable, prefetchMeetingVenue, prefetchRaceCard } from "@/lib/card-prefetch"
import { courseKey, isKnownVenue } from "@/lib/courses"
import type { JockeyReport } from "@/lib/profile-agg"
import { detectValueAlerts } from "@/lib/value-alerts"
import { toggleWatchlistEntry, useWatchlist, watchlistKey } from "@/lib/watchlist"
import { GateBadge } from "@/components/gate-badge"
import { StatPlanPanel } from "@/components/stat-plan-panel"
import { TicketRoiChart } from "@/components/ticket-roi-chart"
import { baseSpeedForDistance, formatBestTime, formatFinishTime, isCloseLoss } from "@/lib/time"
import { addIsoDays, todayInTokyo } from "@/lib/window"
import type { RaceEntry, Surface } from "@/lib/types"
import { formatPedigreeTurfBadge, isPedigreeTurfSuperHole } from "@/lib/pedigree-turf-filter"
import { formatCushionPedigreeBadge } from "@/lib/cushion-pedigree-filter"
import { formatFirstTimeTreasureBadge } from "@/lib/first-time-treasure"
import { formatSpeedIndexTreasureBadge } from "@/lib/speed-index-filter"
import { formatHeavyTurfPciBadge } from "@/lib/heavy-turf-pci-filter"
import { formatPaceTreasureBadge } from "@/lib/pace-treasure-filter"
import { formatReboundFrontRunnerBadge } from "@/lib/rebound-front-runner-filter"
import { formatGradedPaceTreasureBadge } from "@/lib/graded-pace-treasure-filter"
import { formatDirtOuterDebutBadge } from "@/lib/dirt-outer-debut-filter"
import {
  buildCautionRescueContext,
  extractColdAxes,
  extractCourseHotCount,
  formatModalCaution2RescuedBadge,
  formatModalDangerPopularBadge,
  formatModalHotClusterBadge,
  formatModalMinefieldBadge,
  isDangerPopularHorse,
  isModalHotCluster,
  isModalMinefield,
  isPopularCaution2Rescued,
  modalHotHitCount,
  recoveryHitCount,
  resolveJockeyGateDanger,
  resolveEffectiveOdds,
} from "@/lib/recovery-judgment"
import type { CareerMarginHint } from "@/lib/career-table"
import { isOpenMeetingCalendarDate } from "@/lib/locked-history-through"
import { applyLiveRacePatch, formatBodyWeight, formatImpostKg, formatTrack, hasPopularityData, horseIdentityKey, isPreDrawHorse, isPreDrawRace, meetingDateLabel, meetingDays, type LiveRacePatch, type MeetingDay, type MeetingGroup, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"
import type { GradedSnsSourceInput } from "@/lib/sns-post-data"
import { inDataWindow } from "@/lib/window"
import { cn } from "@/lib/utils"

function statBadgesFor(board: StatBoard, number: number, name: string) {
  const hit =
    board.horses.find((horse) => horse.number > 0 && horse.number === number) ??
    board.horses.find((horse) => horse.name === name)
  return hit?.badges ?? []
}

const GradedSnsModal = dynamic(
  () => import("@/components/graded-sns-modal").then((mod) => mod.GradedSnsModal),
  { ssr: false }
)
const BattleSnsModal = dynamic(
  () => import("@/components/battle-sns-modal").then((mod) => mod.BattleSnsModal),
  { ssr: false }
)

const JockeyLab = dynamic(() => import("@/components/lab-profiles").then((mod) => mod.JockeyLab), {
  loading: () => (
    <div
      role="status"
      className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-[#E2E8E4] bg-white px-4 py-10 text-center text-sm text-[#4A5568]"
    >
      <span aria-hidden className="inline-block size-5 animate-spin rounded-full border-2 border-[#DCE4DE] border-t-[#1B4332]" />
      <span>過去5年の騎乗成績を読み込み中…</span>
    </div>
  ),
})

const LIVE_LEGACY_PEDIGREE_UI_CUTOFF = "2027-01-04"

const RANK_CLASS: Record<CardRank, string> = {
  S: "bg-[#f4e4b3] text-[#6d5316]",
  A: "bg-primary text-primary-foreground",
  B: "bg-secondary text-secondary-foreground",
  C: "bg-muted text-muted-foreground",
}

const headCell =
  "px-1 py-2 text-left text-[10px] font-semibold leading-tight whitespace-nowrap text-muted-foreground"
const bodyCell = "px-1 py-1.5 align-middle leading-snug"

const PICK_MARKS = ["◎", "〇", "▲", "☆", "△", "×"] as const
const RESCUED_TOP_MARKS = new Set(["◎", "○", "〇", "▲", "☆"])
type PickedMark = (typeof PICK_MARKS)[number] | "消"
const MARK_CYCLE = ["", ...PICK_MARKS, "消"] as const
/** ユーザーが手動で上書きしたマイ印のみを保存するキー（未保存のレースは常にAI推奨印に自動連動） */
const MARK_KEY = "suitei-user-marks-v2"
// 【変更厳禁】当日の速報馬体重・最新オッズ・確定払い戻しのリアルタイム反映を維持するため、120秒を超えるキャッシュ延長は禁止。
const CARD_LIVE_REFRESH_MS = 120 * 1000
if (CARD_LIVE_REFRESH_MS > 120 * 1000) {
  throw new Error("出馬表の画面更新は120秒を超えられません。当日の馬体重・オッズ・払い戻しが古いままになります。")
}
const MARK_TONE: Record<PickedMark, string> = {
  "◎": "text-red-600",
  "〇": "text-blue-600",
  "▲": "text-emerald-700",
  "☆": "text-amber-600",
  "△": "text-orange-600",
  "×": "text-rose-700",
  消: "text-[#4A5568]",
}

type MarkMap = Record<string, Record<string, PickedMark>>

const markListeners = new Set<() => void>()

function subscribeMarks(onStoreChange: () => void) {
  markListeners.add(onStoreChange)
  window.addEventListener("storage", onStoreChange)
  return () => {
    markListeners.delete(onStoreChange)
    window.removeEventListener("storage", onStoreChange)
  }
}

function notifyMarks() {
  for (const listener of markListeners) listener()
}

function readMarksRaw() {
  return localStorage.getItem(MARK_KEY) ?? ""
}

function asPickedMark(value: unknown): PickedMark | null {
  if (value === "〇" || value === "○") return "〇"
  if (value === "◎" || value === "▲" || value === "☆" || value === "△" || value === "×" || value === "消") return value
  return null
}

function parseMarks(raw: string): MarkMap {
  if (!raw) return {}
  try {
    const data = JSON.parse(raw) as unknown
    if (!data || typeof data !== "object") return {}
    const next: MarkMap = {}
    for (const [raceId, value] of Object.entries(data)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue
      const marks: Record<string, PickedMark> = {}
      for (const [number, mark] of Object.entries(value)) {
        const picked = asPickedMark(mark)
        if (picked) marks[number] = picked
      }
      // 空オブジェクトも「ユーザーが明示的に印クリアした状態」として保持する
      next[raceId] = marks
    }
    return next
  } catch {
    return {}
  }
}

function writeMarks(map: MarkMap) {
  const compact: MarkMap = {}
  for (const [raceId, marks] of Object.entries(map)) {
    const kept: Record<string, PickedMark> = {}
    for (const [number, mark] of Object.entries(marks)) {
      if (mark) kept[number] = mark
    }
    compact[raceId] = kept
  }
  if (Object.keys(compact).length === 0) localStorage.removeItem(MARK_KEY)
  else localStorage.setItem(MARK_KEY, JSON.stringify(compact))
  notifyMarks()
}

function nextMark(current: string): (typeof MARK_CYCLE)[number] {
  const index = MARK_CYCLE.indexOf(current as (typeof MARK_CYCLE)[number])
  const start = index >= 0 ? index : 0
  return MARK_CYCLE[(start + 1) % MARK_CYCLE.length] ?? ""
}

type CardSort = "score" | "number" | "speed" | "time"

const SORTS: { id: CardSort; label: string }[] = [
  { id: "number", label: "馬番順" },
  { id: "score", label: "AI評価・印順" },
  { id: "speed", label: "スピード指数順" },
  { id: "time", label: "持ちタイム順" },
]

const PRE_DRAW_SORTS: { id: CardSort; label: string }[] = [
  { id: "score", label: "AI暫定評価順" },
  { id: "number", label: "馬名順" },
  { id: "speed", label: "スピード指数順" },
  { id: "time", label: "持ちタイム順" },
]

const MARK_SORT_ORDER: Record<string, number> = {
  "◎": 0,
  "〇": 1,
  "▲": 2,
  "☆": 3,
  "△": 4,
  "×": 5,
  "": 6,
  消: 7,
}

function compareRows(
  a: { horse: { number: number; name: string; scratched: boolean; prevSpeedIndex: number | null; bestCourseTimeSec: number | null }; evaluation: { score: number } },
  b: { horse: { number: number; name: string; scratched: boolean; prevSpeedIndex: number | null; bestCourseTimeSec: number | null }; evaluation: { score: number } },
  sort: CardSort,
  raceMarks: Record<string, PickedMark>,
  aiLookup: (horse: { number: number; name: string }) => AiHorsePredictionRecord | null,
  preDraw: boolean
) {
  const tieBreak = () =>
    preDraw ? a.horse.name.localeCompare(b.horse.name, "ja") : a.horse.number - b.horse.number || a.horse.name.localeCompare(b.horse.name, "ja")
  if (sort === "number") return tieBreak()
  if (sort === "speed") return compareHigh(a.horse.prevSpeedIndex, b.horse.prevSpeedIndex, tieBreak)
  if (sort === "time") return compareLow(a.horse.bestCourseTimeSec, b.horse.bestCourseTimeSec, tieBreak)
  if (a.horse.scratched !== b.horse.scratched) return a.horse.scratched ? 1 : -1
  const markA = MARK_SORT_ORDER[raceMarks[horseIdentityKey(a.horse)] ?? ""] ?? 6
  const markB = MARK_SORT_ORDER[raceMarks[horseIdentityKey(b.horse)] ?? ""] ?? 6
  if (markA !== markB) return markA - markB
  const scoreDiff = b.evaluation.score - a.evaluation.score
  if (scoreDiff !== 0) return scoreDiff
  const probA = aiLookup(a.horse)?.aiWinProb ?? 0
  const probB = aiLookup(b.horse)?.aiWinProb ?? 0
  if (probB !== probA) return probB - probA
  return tieBreak()
}

function compareHigh(a: number | null, b: number | null, fallback: () => number) {
  if (a === null && b === null) return fallback()
  if (a === null) return 1
  if (b === null) return -1
  return b - a || fallback()
}

function compareLow(a: number | null, b: number | null, fallback: () => number) {
  if (a === null && b === null) return fallback()
  if (a === null) return 1
  if (b === null) return -1
  return a - b || fallback()
}

function extractSpeedIndexFromNote(note: string | null | undefined): number | null {
  if (!note) return null
  const match = /^(\d{1,3})（/.exec(note.trim())
  if (!match) return null
  const parsed = Number(match[1])
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function resolveDisplaySpeedIndex(
  horse: Pick<UpcomingHorse, "number" | "name" | "scratched" | "prevSpeedIndex">,
  evaluation: Pick<HorseEvaluation, "prevSpeedIndex" | "speedTrain">,
  statBoard: StatBoard | null
): number | null {
  if (horse.scratched) return null
  if (horse.prevSpeedIndex !== null && Number.isFinite(horse.prevSpeedIndex)) {
    return Math.round(horse.prevSpeedIndex)
  }
  const statHorse = statBoard?.horses.find((item) =>
    horse.number > 0 ? item.number === horse.number : item.name.trim() === horse.name.trim()
  )
  if (
    statHorse?.prevSpeedIndex !== undefined &&
    statHorse.prevSpeedIndex !== null &&
    Number.isFinite(statHorse.prevSpeedIndex)
  ) {
    return Math.round(statHorse.prevSpeedIndex)
  }
  if (evaluation.prevSpeedIndex !== undefined && evaluation.prevSpeedIndex !== null && Number.isFinite(evaluation.prevSpeedIndex)) {
    return Math.round(evaluation.prevSpeedIndex)
  }
  return extractSpeedIndexFromNote(evaluation.speedTrain?.note)
}

const CHAOS_CLASS: Record<ChaosLevel, string> = {
  本命戦: "bg-[#ECFDF5] text-[#14532D] ring-[#86EFAC]",
  中波乱: "bg-[#F4F6F3] text-[#334155] ring-[#CBD5CE]",
  波乱含み: "bg-[#FFFBEB] text-[#92400E] ring-[#FCD34D]",
  大警戒: "bg-[#FEF2F2] text-[#991B1B] ring-[#FCA5A5]",
}

const SURFACE_CLASS: Record<Surface, string> = {
  芝: "border border-[#15803D]/35 bg-[#ECFDF5] text-[#14532D]",
  ダート: "border border-[#B7791F]/35 bg-[#FDF6E7] text-[#92400E]",
  障害: "border border-[#0369A1]/35 bg-[#F0F9FF] text-[#0C4A6E]",
}

function MarkButton({
  name,
  number,
  mark,
  onCycle,
  passMode = false,
}: {
  name: string
  number: number
  mark: PickedMark | ""
  onCycle: () => void
  passMode?: boolean
}) {
  const shown = passMode && !mark ? "－" : mark
  return (
    <button
      type="button"
      aria-label={`${number > 0 ? `${number}番` : ""}${name}の予想印。現在は${shown || "無印"}。タップで切り替え`}
      onClick={(event) => {
        event.stopPropagation()
        onCycle()
      }}
      className={cn(
        "mx-auto flex size-7 items-center justify-center rounded-md border bg-[#F8F9F6] leading-none transition-colors hover:border-[#B7791F] focus-visible:border-[#B7791F] focus-visible:outline-none",
        mark
          ? cn("border-[#B7791F]/55 text-base font-bold", MARK_TONE[mark])
          : "border-[#CBD5CE] text-xs font-medium text-[#4A5568]"
      )}
    >
      {shown || "印"}
    </button>
  )
}

/** 出走表ヘッダー用。重賞・リステッド・特別戦・新馬のクラス表記をわかりやすく返す（見出し名と重複する一般戦クラス名は省く）。 */
function headerClassLabel(race: Pick<UpcomingRace, "raceName" | "raceCondition" | "gradeCode">) {
  const graded = resolveGraded(race)
  if (graded) return `(${graded.tier})`
  const gradeCode = (race.gradeCode ?? "").trim().toUpperCase()
  if (gradeCode === "L") return "(L)"

  const name = race.raceName.normalize("NFKC").replace(/\s+/g, "")
  const cond = (race.raceCondition ?? "").normalize("NFKC").replace(/\s+/g, "")
  const source = `${name} ${cond}`

  if (/リステッド|Listed|[（(]L[）)]/i.test(source)) return "(L)"
  if (/新馬|メイクデビュー/.test(source)) {
    return name.includes("新馬") ? "" : "(新馬)"
  }
  if (source.includes("未勝利")) {
    return name.includes("未勝利") ? "" : "(未勝利)"
  }
  if (/3勝|1600万/.test(source)) {
    return name.includes("3勝") ? "" : "(3勝クラス)"
  }
  if (/2勝|1000万/.test(source)) {
    return name.includes("2勝") ? "" : "(2勝クラス)"
  }
  if (/1勝|500万/.test(source)) {
    return name.includes("1勝") ? "" : "(1勝クラス)"
  }
  if (/オープン|[（(]OP[）)]|(?:^|[^A-Z])OP(?:[^A-Z]|$)/.test(source)) {
    return name.includes("オープン") ? "" : "(OP)"
  }
  return ""
}

function GradeBadge({ race }: { race: Pick<UpcomingRace, "raceName" | "raceCondition" | "gradeCode"> }) {
  const label = headerClassLabel(race)
  if (!label) return null
  return (
    <span className="shrink-0 rounded-md bg-[#FDF6E7] px-1.5 py-0.5 text-[11px] leading-none font-semibold text-[#975A16] ring-1 ring-[#B7791F]/35">
      {label}
    </span>
  )
}

/** コース・回り・内外回り（例: `阪神 芝1600m (右・外)` / `中京 ダート1800m (左)`） */
function formatCourseWithTurn(race: Pick<UpcomingRace, "venue" | "surface" | "distance" | "direction" | "courseLoop">) {
  const turn = race.courseLoop ? `${race.direction}・${race.courseLoop}` : race.direction
  const suffix = turn ? ` (${turn})` : ""
  return `${race.venue} ${race.surface}${race.distance}m${suffix}`
}

/** 芝・ダートで距離があるときの基準タイム（秒）。障害や距離不明は null。 */
function courseBaselineSeconds(race: Pick<UpcomingRace, "surface" | "distance">): number | null {
  if (race.surface !== "芝" && race.surface !== "ダート") return null
  if (!Number.isFinite(race.distance) || race.distance <= 0) return null
  const seconds = race.distance / baseSpeedForDistance(race.distance, race.surface)
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  return seconds
}

function heldTimeLabel(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "なし"
  return formatFinishTime(seconds)
}

function careerMarginHint(horse: UpcomingHorse): CareerMarginHint | null {
  const margin = horse.prevMarginLabel?.trim() ?? ""
  if (horse.prevFinish === null || !Number.isFinite(horse.prevFinish) || horse.prevFinish <= 0 || !margin) return null
  const distance = horse.prevDistance ?? horse.careerHistory?.prev?.distance ?? 0
  return {
    finish: horse.prevFinish,
    margin,
    venue: horse.careerHistory?.prev?.venue ?? "",
    distance: Number.isFinite(distance) ? distance : 0,
  }
}

function beatsCourseBaseline(held: number | null, baseline: number | null) {
  if (held === null || baseline === null || !Number.isFinite(held) || !Number.isFinite(baseline)) return false
  return Math.round(held * 10) / 10 <= Math.round(baseline * 10) / 10
}

/** 天候・馬場状態（例: `天候:小雨 / 芝:重`） */
function formatWeatherAndTrack(
  race: Pick<UpcomingRace, "surface" | "trackCondition" | "goingTurf" | "goingDirt" | "cushionValue" | "moisture" | "weather">
) {
  const track = formatTrack(race)
  const trackLabel = `${race.surface}:${track}`
  return race.weather ? `天候:${race.weather} / ${trackLabel}` : trackLabel
}

/** 騎手モーダルのコース限定「狙い目（買い）」件数。算出済み buys の参照のみ。 */
function courseLimitedBuyCount(report: JockeyReport, key: string): number {
  const course = report.courses.find(
    (item) =>
      item.key === key &&
      isKnownVenue(item.venue) &&
      (item.surface === "芝" || item.surface === "ダート" || item.surface === "障害") &&
      item.distance >= 1000 &&
      item.distance <= 3600
  )
  if (!course) return 0
  return course.buys.filter((item) => item.axis !== "騎手").length
}

function ExpectedRoiBadge({ roi, className }: { roi: number | null; className?: string }) {
  const hot = roi !== null && roi >= 100
  return (
    <span
      className={cn(
        "rounded px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap tabular-nums ring-1",
        hot ? "bg-[#ECFDF5] text-[#14532D] ring-[#B7791F]" : "bg-[#F4F6F3] text-[#4A5568] ring-[#DCE4DE]",
        className
      )}
    >
      {roi !== null ? `期待${roi}%` : "期待—"}
    </span>
  )
}

function FinishBadge({ finish, className }: { finish: number; className?: string }) {
  return (
    <span
      className={cn(
        "ml-1.5 inline-flex h-4 shrink-0 items-center justify-center rounded px-1.5 text-[10px] leading-none font-bold tabular-nums align-middle",
        finish === 1
          ? "bg-[#F3E2A8] text-[#1C1408]"
          : finish === 2
            ? "bg-[#D8DCE2] text-[#1C1408]"
            : finish === 3
              ? "bg-[#D6A574] text-[#1C1408]"
              : "bg-[#F2F5F2] text-[#4A5568] ring-1 ring-[#DCE4DE]",
        className
      )}
    >
      {finish}着
    </span>
  )
}

function CourseBadge({ surface, distance }: { surface: Surface; distance: number }) {
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center rounded-md px-1.5 text-[11px] leading-none font-medium whitespace-nowrap md:text-xs", SURFACE_CLASS[surface])}>
      {surface}{distance}m
    </span>
  )
}

function ChaosBadge({ level }: { level: ChaosLevel }) {
  return (
    <span className={cn(infoBadgeClass, "h-6 w-full justify-center px-1 font-medium ring-1", CHAOS_CLASS[level])}>
      {level}
    </span>
  )
}

function MeetingTabs({
  days,
  venues,
  selectedDate,
  meetingKey,
  onSelectDay,
  onSelectVenue,
  onPrefetchVenue,
}: {
  days: MeetingDay[]
  venues: MeetingGroup[]
  selectedDate: string
  meetingKey: string
  onSelectDay: (day: MeetingDay) => void
  onSelectVenue: (venue: MeetingGroup) => void
  onPrefetchVenue?: (venue: MeetingGroup) => void
}) {
  const latestDay = days.reduce((max, item) => (item.date > max ? item.date : max), "")
  const isPastFallback = Boolean(latestDay && latestDay < todayInTokyo())
  return (
    <>
      {isPastFallback ? (
        <div className="border-b border-[#D8E2DC] bg-[#F4F7F5] px-3 py-1.5 text-[11px] font-semibold text-[#1B4332]">
          直近開催の確定出走表を表示中（次開催の出走馬確定まで継続表示）
        </div>
      ) : null}
      <div role="tablist" aria-label="開催日" className="flex w-full min-w-0 overflow-x-auto border-b">
        {days.map((day, index) => {
          const selected = day.date === selectedDate
          return (
            <button
              key={day.date || `day-${index}`}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onSelectDay(day)}
              className={cn(
                "flex h-10 min-w-[4.75rem] flex-1 basis-0 items-center justify-center px-2 text-center text-xs leading-none font-medium whitespace-nowrap sm:text-sm",
                index > 0 && "border-l border-foreground/10",
                selected ? "bg-primary text-primary-foreground" : "bg-card text-foreground hover:bg-accent"
              )}
            >
              {day.label}
            </button>
          )
        })}
      </div>
      <div
        role="tablist"
        aria-label="競馬場"
        className={cn("flex min-w-0", venues.length === 1 ? "w-fit max-w-full" : "w-full")}
      >
        {venues.map((item, index) => {
          const selected = item.key === meetingKey
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onSelectVenue(item)}
              onMouseEnter={() => {
                if (!selected) onPrefetchVenue?.(item)
              }}
              onPointerEnter={() => {
                if (!selected) onPrefetchVenue?.(item)
              }}
              onTouchStart={() => {
                if (!selected) onPrefetchVenue?.(item)
              }}
              className={cn(
                "flex h-10 min-w-0 items-center justify-center overflow-hidden text-center leading-none font-medium whitespace-nowrap",
                venues.length === 1 ? "min-w-28 px-8 text-xs sm:text-sm" : "flex-1 basis-0 px-1",
                venues.length >= 3 ? "text-[11px] sm:text-xs" : venues.length === 1 ? "" : "text-xs sm:text-sm",
                index > 0 && "border-l border-foreground/10",
                selected ? "bg-primary text-primary-foreground" : "bg-card text-foreground hover:bg-accent"
              )}
            >
              {item.key.split("|")[1] || item.label}
            </button>
          )
        })}
      </div>
    </>
  )
}

type RaceApiPayload = {
  race: UpcomingRace | null
  analysis?: ComputedRaceAnalysis | null
  scoreEntries?: RaceEntry[]
  aiPrediction?: RaceAiPredictionBundle | null
  statBoard?: StatBoard | null
  partial?: boolean
}

function racePayloadHasEvaluated(data: RaceApiPayload): boolean {
  return Boolean(data.analysis?.evaluated && data.analysis.evaluated.length > 0)
}

function racePayloadHasUsableAi(data: RaceApiPayload): boolean {
  return raceAiBundleHasUsableProbs(pickRaceAiBundle(data.aiPrediction, data.analysis?.aiPrediction))
}

/** 速報・差分取得で上書きしても、払戻・着順・馬体重・オッズを消さない。 */
function mergeUpcomingRaceSnapshot(prev: UpcomingRace | null | undefined, next: UpcomingRace): UpcomingRace {
  if (!prev || prev.id !== next.id) return next
  const prevByKey = new Map(prev.horses.map((horse) => [horseIdentityKey(horse), horse]))
  const horses = next.horses.map((horse) => {
    const old = prevByKey.get(horseIdentityKey(horse))
    if (!old) return horse
    return {
      ...old,
      ...horse,
      number: horse.number > 0 ? horse.number : old.number,
      gate: horse.gate > 0 ? horse.gate : old.gate,
      winOdds: horse.winOdds > 0 ? horse.winOdds : old.winOdds,
      popularity: horse.popularity > 0 ? horse.popularity : old.popularity,
      bodyWeight: horse.bodyWeight ?? old.bodyWeight,
      bodyWeightDiff: horse.bodyWeightDiff ?? old.bodyWeightDiff,
      scratched: horse.scratched ?? old.scratched,
    }
  })
  return {
    ...prev,
    ...next,
    payouts: next.payouts && next.payouts.length > 0 ? next.payouts : prev.payouts,
    results: next.results && next.results.length > 0 ? next.results : prev.results,
    horses: horses.length > 0 ? horses : prev.horses,
  }
}

function shouldApplyRacePayload(data: RaceApiPayload): boolean {
  return Boolean(data.race && (racePayloadHasEvaluated(data) || racePayloadHasUsableAi(data)))
}

function racePayloadNeedsDrawRefresh(race: UpcomingRace | null | undefined): boolean {
  return Boolean(race && isOpenMeetingCalendarDate(race.meetingDate) && isPreDrawRace(race))
}

function isRealStatBoard(board: StatBoard | null | undefined): boolean {
  if (!isStatBoardBaselineReady(board)) return false
  if (board?.baseline?.source === "skipped") return true
  const races = board?.baseline?.races
  return typeof races === "number" && Number.isFinite(races) && races > 0
}

function retainRaceCardJson(url: string, data: RaceApiPayload): boolean {
  if (!shouldRetainCardJsonInMemory(url, data)) return false
  if (url.includes("fast=1")) {
    return Boolean(
      data.race &&
        !isPreDrawRace(data.race) &&
        data.race.horses.some((horse) => String(horse.name ?? "").trim() !== "")
    )
  }
  if (data.analysis && !data.analysis.lockStatus.locked && data.analysis.referenceCount <= 0) {
    return false
  }
  if (data.statBoard && !isRealStatBoard(data.statBoard)) {
    return false
  }
  return shouldApplyRacePayload(data)
}

/** ブラウザ内インメモリSWRキャッシュ。再訪・再マウント時に0msで即時描画する。 */
const raceMemoryCache = new Map<string, { at: number; payload: RaceApiPayload }>()

function saveRaceMemory(id: string, data: RaceApiPayload) {
  const prev = raceMemoryCache.get(id)?.payload
  const nextRace = data.race ?? prev?.race ?? null
  const merged: RaceApiPayload = {
    race:
      nextRace && prev?.race
        ? mergeUpcomingRaceSnapshot(prev.race, nextRace)
        : nextRace,
    analysis: data.analysis ?? prev?.analysis ?? null,
    aiPrediction:
      pickRaceAiBundle(data.aiPrediction, data.analysis?.aiPrediction) ??
      pickRaceAiBundle(prev?.aiPrediction, prev?.analysis?.aiPrediction) ??
      data.aiPrediction ??
      prev?.aiPrediction ??
      null,
    statBoard: isStatBoardBaselineReady(data.statBoard ?? null)
      ? data.statBoard!
      : isStatBoardBaselineReady(prev?.statBoard ?? null)
        ? prev!.statBoard!
        : null,
    scoreEntries: data.scoreEntries ?? prev?.scoreEntries,
    partial: false,
  }
  if (data.partial === false) {
    merged.partial = false
  } else if (isStatBoardBaselineReady(merged.statBoard ?? null)) {
    merged.partial = false
  } else if (
    Boolean(merged.analysis?.forecast && merged.analysis.evaluated && merged.analysis.evaluated.length > 0) &&
    racePayloadHasUsableAi(merged)
  ) {
    merged.partial = false
  } else {
    merged.partial = data.partial ?? prev?.partial ?? false
  }
  raceMemoryCache.set(id, { at: Date.now(), payload: merged })
}

function openingRace(races: UpcomingRace[], meetings: MeetingGroup[], boardFocus: string | null) {
  const latestDate = races.reduce((max, item) => (item.meetingDate > max ? item.meetingDate : max), "")
  const isPastFallback = Boolean(latestDate && latestDate < todayInTokyo())
  const preferredRaces = isPastFallback ? races.filter((item) => item.meetingDate === latestDate) : races
  if (boardFocus !== null) {
    const target = boardFocus
      ? races.find((item) => item.id === boardFocus)
      : preferredRaces.find((item) => resolveGraded(item) !== null) ?? races.find((item) => resolveGraded(item) !== null)
    if (target) return target
  }
  if (isPastFallback) {
    const latestGraded = preferredRaces.find((item) => resolveGraded(item) !== null)
    if (latestGraded) return latestGraded
    const latestMeeting = meetings.find((item) => item.key.startsWith(`${latestDate}|`))
    if (latestMeeting?.races[0]) return latestMeeting.races[0]
  }
  return meetings[0]?.races[0] ?? null
}

export function CardBoard({
  entries,
  scoreEntries,
  payouts,
  planRoiRaces,
  races,
  initialRace = null,
  initialAnalysis = null,
  initialAiPrediction = null,
  source,
  asOf,
  boardFocus = null,
  onOpenJockey,
  onOpenCourse,
}: {
  entries: RaceEntry[]
  /** 総合スコア用。回収率グラフは entries のまま。 */
  scoreEntries?: RaceEntry[]
  payouts: RacePayout[]
  planRoiRaces?: PlanRoiRace[]
  races: UpcomingRace[]
  initialRace?: UpcomingRace | null
  initialAnalysis?: ComputedRaceAnalysis | null
  initialAiPrediction?: RaceAiPredictionBundle | null
  source: "database" | "sample"
  asOf: string
  /** 出走表リンク。race id、または空文字なら最初の重賞。null は通常表示。 */
  boardFocus?: string | null
  onOpenJockey?: (name: string) => void
  onOpenCourse?: (course: { venue: string; surface: string; distance: number }) => void
}) {
  const days = useMemo(() => meetingDays(races), [races])
  const meetings = useMemo(() => days.flatMap((day) => day.venues), [days])
  const marksRaw = useSyncExternalStore(subscribeMarks, readMarksRaw, () => "")
  const markMap = useMemo(() => parseMarks(marksRaw), [marksRaw])
  const watchlist = useWatchlist()
  const [watchlistOpen, setWatchlistOpen] = useState(false)
  const [listJockey, setListJockey] = useState<string | null>(null)
  const [listJockeyCourse, setListJockeyCourse] = useState("")

  const [racesCache, setRacesCache] = useState<Map<string, UpcomingRace>>(() => {
    const map = new Map<string, UpcomingRace>()
    for (const [id, entry] of raceMemoryCache) {
      if (entry.payload.race && entry.payload.race.horses.some((h) => h.name !== "")) {
        map.set(id, entry.payload.race)
      }
    }
    if (initialRace && initialRace.horses.some((h) => h.name !== "")) {
      map.set(initialRace.id, initialRace)
    }
    for (const r of races) {
      if (r.horses.some((h) => h.name !== "")) {
        map.set(r.id, r)
      }
    }
    return map
  })
  const [analysisCache, setAnalysisCache] = useState<Map<string, ComputedRaceAnalysis>>(() => {
    const map = new Map<string, ComputedRaceAnalysis>()
    for (const [id, entry] of raceMemoryCache) {
      if (entry.payload.analysis) map.set(id, entry.payload.analysis)
    }
    if (initialRace && initialAnalysis) {
      map.set(initialRace.id, initialAnalysis)
    }
    return map
  })
  const [statBoardCache, setStatBoardCache] = useState<Map<string, StatBoard>>(() => {
    const map = new Map<string, StatBoard>()
    for (const [id, entry] of raceMemoryCache) {
      if (isStatBoardBaselineReady(entry.payload.statBoard ?? null)) map.set(id, entry.payload.statBoard!)
    }
    return map
  })
  const [aiPredictionsCache, setAiPredictionsCache] = useState<Map<string, RaceAiPredictionBundle>>(() => {
    const map = new Map<string, RaceAiPredictionBundle>()
    for (const [id, entry] of raceMemoryCache) {
      if (raceAiBundleHasUsableProbs(entry.payload.aiPrediction)) map.set(id, entry.payload.aiPrediction!)
    }
    if (initialRace && raceAiBundleHasUsableProbs(initialAiPrediction)) {
      map.set(initialRace.id, initialAiPrediction!)
    }
    return map
  })
  const [loadingRaceId, setLoadingRaceId] = useState<string | null>(null)
  const [raceLoadError, setRaceLoadError] = useState<string>("")
  const [raceRetryTick, setRaceRetryTick] = useState(0)
  const [raceScoreEntries, setRaceScoreEntries] = useState<RaceEntry[]>(() => scoreEntries ?? entries)
  const [partialRaceIds, setPartialRaceIds] = useState<ReadonlySet<string>>(() => {
    const set = new Set<string>()
    for (const [id, entry] of raceMemoryCache) {
      if (entry.payload.partial) set.add(id)
    }
    return set
  })
  const [statFailedRaceIds, setStatFailedRaceIds] = useState<ReadonlySet<string>>(() => new Set())
  const raceLoadedAtRef = useRef<Map<string, number>>((() => {
    const map = new Map<string, number>()
    for (const [id, entry] of raceMemoryCache) {
      map.set(id, entry.at)
    }
    return map
  })())
  const statFetchStartedRef = useRef<Set<string>>(new Set())
  const fullRaceFetchStartedRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    setRacesCache((prev) => {
      let changed = false
      const next = new Map(prev)
      const incoming =
        initialRace && initialRace.horses.some((horse) => horse.name !== "") ? [initialRace, ...races] : races
      for (const race of incoming) {
        if (!race.horses.some((horse) => horse.name !== "")) continue
        const current = next.get(race.id)
        if (current?.horses.some((horse) => horse.name !== "")) continue
        next.set(race.id, race)
        changed = true
      }
      return changed ? next : prev
    })
    if (initialRace && initialAnalysis) {
      setAnalysisCache((prev) => {
        if (prev.has(initialRace.id)) return prev
        const next = new Map(prev)
        next.set(initialRace.id, initialAnalysis)
        return next
      })
    }
    if (initialRace && initialAiPrediction) {
      setAiPredictionsCache((prev) => {
        if (prev.has(initialRace.id)) return prev
        const next = new Map(prev)
        next.set(initialRace.id, initialAiPrediction)
        return next
      })
    }
  }, [initialAiPrediction, initialAnalysis, initialRace, races])

function formatDiagnosisReasons(comment: string, strategySummary?: string): string[] {
  const rawParts = comment
    .split("・")
    .map((item) => item.trim())
    .filter(Boolean)
  const merged: string[] = []
  for (const part of rawParts) {
    if (part === "荒れ傾向あり" && merged.length > 0 && merged[merged.length - 1]!.includes("1番人気勝率")) {
      merged[merged.length - 1] = `${merged[merged.length - 1]}（${part}）`
      continue
    }
    merged.push(part)
  }
  const summary = (strategySummary ?? "").trim()
  return merged.filter((item) => {
    if (/回収率が低|回収率が伸びにくい/.test(item)) return false
    if (summary && summary.includes(item)) return false
    return true
  })
}

const LAST_RACE_STORAGE_KEY = "suitei:lastRaceId"

function readSavedRaceId(): string | null {
  if (typeof window === "undefined") return null
  try {
    const val = window.sessionStorage.getItem(LAST_RACE_STORAGE_KEY)
    return val && val.trim() ? val.trim() : null
  } catch {
    return null
  }
}

function writeSavedRaceId(id: string) {
  if (typeof window === "undefined" || !id) return
  try {
    window.sessionStorage.setItem(LAST_RACE_STORAGE_KEY, id)
  } catch {
    // プライベートブラウジング等では無視
  }
}

function pushRaceHistory(id: string) {
  if (typeof window === "undefined" || !id) return
  try {
    const params = new URLSearchParams(window.location.search)
    if (params.get("view") !== "card" && params.get("tab") !== "comments") {
      params.set("view", "card")
    }
    params.set("race", id)
    const next = `${window.location.pathname}?${params.toString()}`
    const current = `${window.location.pathname}${window.location.search}`
    if (current !== next) {
      window.history.pushState({ ...(window.history.state ?? {}), __suiteiRace: id }, "", next)
    }
  } catch {
    // 履歴操作が制限される環境では無視
  }
}

  const opening = useMemo(() => {
    if (boardFocus) {
      const focused = races.find((r) => r.id === boardFocus)
      if (focused) return focused
    }
    if (!boardFocus) {
      const savedId = readSavedRaceId()
      if (savedId) {
        const saved = races.find((r) => r.id === savedId)
        if (saved) return saved
      }
    }
    return initialRace ?? openingRace(races, meetings, boardFocus)
  }, [boardFocus, initialRace, meetings, races])
  const [meetingKey, setMeetingKey] = useState(opening ? `${opening.meetingDate}|${opening.venue}` : (meetings[0]?.key ?? ""))
  const [raceId, setRaceId] = useState<string | null>(opening?.id ?? null)
  const seededRaceIdRef = useRef<string | null>(raceId)
  const [userSort, setUserSort] = useState<CardSort | null>(null)
  // 印タップ中は並びを固定する。自分の印順タブを選んだ時だけ、その時点の印で並べ直す。
  const [frozenSortMarks, setFrozenSortMarks] = useState<{ raceId: string; marks: Record<string, PickedMark> } | null>(null)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [detailKey, setDetailKey] = useState<string | null>(null)
  const [careerTarget, setCareerTarget] = useState<{
    name: string
    sex: string
    age: number
    through: string
    marginHint: CareerMarginHint | null
  } | null>(null)
  const tableScrollRef = useRef<HTMLDivElement>(null)
  const meeting = meetings.find((item) => item.key === meetingKey) ?? meetings[0]

  const targetRace = raceId ? (racesCache.get(raceId) ?? races.find((item) => item.id === raceId) ?? null) : null
  const isFullData = Boolean(targetRace && targetRace.horses.some((h) => h.name !== ""))
  const race = isFullData ? targetRace : null
  function openCareerTable(horse: UpcomingHorse) {
    const name = horse.name.trim()
    if (!name || name === "不明") return
    setCareerTarget({
      name,
      sex: horse.sex,
      age: horse.age,
      through: race?.meetingDate ?? "",
      marginHint: careerMarginHint(horse),
    })
  }
  function careerPrefetchProps(horse: UpcomingHorse) {
    const through = race?.meetingDate ?? ""
    const run = () => prefetchCareerTable(horse.name, through)
    return { onMouseEnter: run, onPointerEnter: run, onTouchStart: run }
  }
  const preDraw = Boolean(race && isPreDrawRace(race))
  const sort: CardSort = userSort ?? (preDraw ? "score" : "number")
  const sortOptions = preDraw ? PRE_DRAW_SORTS : SORTS
  const currentAnalysis = race ? (analysisCache.get(race.id) ?? null) : null
  const statBoard = race ? (statBoardCache.get(race.id) ?? null) : null
  const raceEvalReady = Boolean(currentAnalysis?.forecast && currentAnalysis.evaluated.length > 0)
  const raceStatReady =
    !race || statFailedRaceIds.has(race.id) || isStatBoardBaselineReady(statBoard)
  const raceCardWaiting = Boolean(
    raceId && race && raceEvalReady && !raceStatReady && !raceLoadError && loadingRaceId !== raceId
  )
  const selectedStatPlan = useMemo(
    () => (statBoard ? resolveStatPlanSelection(statBoard) : null),
    [statBoard]
  )
  const { dataPassRaceIds, gradedPassRaceIds } = useMemo(() => {
    const dataPass = new Set<string>()
    const gradedPass = new Set<string>()
    for (const [id, board] of statBoardCache.entries()) {
      const sel = resolveStatPlanSelection(board)
      if (isCompletePassSelection(sel)) dataPass.add(id)
      else if (sel.mode === "graded-pass") gradedPass.add(id)
    }
    return { dataPassRaceIds: dataPass, gradedPassRaceIds: gradedPass }
  }, [statBoardCache])
  const hasCustomMarks = Boolean(race && Object.prototype.hasOwnProperty.call(markMap, race.id))
  const customRaceMarks = useMemo(
    () => (race && hasCustomMarks ? (markMap[race.id] ?? {}) : {}),
    [hasCustomMarks, markMap, race]
  )
  const cachedAiBundle = race ? (aiPredictionsCache.get(race.id) ?? null) : null
  const currentAiBundle = useMemo(
    () =>
      resolveRaceAiBundle({
        locked: Boolean(currentAnalysis?.lockStatus.locked),
        cachedAi: cachedAiBundle,
        analysisAi: currentAnalysis?.aiPrediction ?? null,
      }),
    [cachedAiBundle, currentAnalysis]
  )
  const clientAiReady = raceAiBundleHasUsableProbs(currentAiBundle)
  const serverAnalysisHadAi = raceAiBundleHasUsableProbs(currentAnalysis?.aiPrediction)
  const shouldRecomputeEvaluated =
    Boolean(race && clientAiReady && !currentAnalysis?.lockStatus.locked && !serverAnalysisHadAi)
  const lockedOddsByNumber = currentAnalysis?.lockStatus.locked ? (currentAnalysis.lockedOddsByNumber ?? null) : null
  const alertsByNumber = currentAnalysis?.alertsByNumber ?? null
  const aiLookup = useMemo(() => {
    const byNumber = new Map<number, AiHorsePredictionRecord>()
    const byName = new Map<string, AiHorsePredictionRecord>()
    for (const h of currentAiBundle?.horses ?? []) {
      if (h.horseNumber > 0) byNumber.set(h.horseNumber, h)
      if (h.horse) byName.set(h.horse.trim(), h)
    }
    return (horse: { number: number; name: string }) =>
      horse.number > 0 ? (byNumber.get(horse.number) ?? null) : (byName.get(horse.name.trim()) ?? null)
  }, [currentAiBundle])
  const hasPopularity = useMemo(() => {
    if (!race) return false
    if (hasPopularityData(race.horses)) return true
    if (race.horses.some((horse) => !horse.scratched && horse.winOdds > 0)) return true
    if (lockedOddsByNumber) {
      return Object.values(lockedOddsByNumber).some((o) => o.winOdds > 0 || o.popularity > 0)
    }
    return false
  }, [lockedOddsByNumber, race])
  const finishByNumber = useMemo(() => {
    const map = new Map<number, number>()
    for (const item of race?.results ?? []) {
      map.set(item.number, item.finish)
    }
    return map
  }, [race])

  function writeRacePayload(data: RaceApiPayload, replace: boolean) {
    if (!data.race) return
    const id = data.race.id
    const prevAnalysis = analysisCache.get(id) ?? raceMemoryCache.get(id)?.payload.analysis ?? null
    const incomingAnalysis = data.analysis ?? null
    const marksChanged = Boolean(
      incomingAnalysis?.forecast?.marks &&
        prevAnalysis?.forecast?.marks &&
        marksSignature(incomingAnalysis.forecast.marks) !== marksSignature(prevAnalysis.forecast.marks)
    )
    const lockTransitioned = Boolean(incomingAnalysis?.lockStatus.locked && !prevAnalysis?.lockStatus.locked)
    const incomingHasReadyStat = isStatBoardBaselineReady(data.statBoard ?? null)
    const shouldInvalidateStat = (marksChanged || lockTransitioned) && !incomingHasReadyStat
    if (shouldInvalidateStat) {
      const statUrl = `/api/card?part=stat&race=${encodeURIComponent(id)}`
      dropCachedJson(statUrl)
      statFetchStartedRef.current.delete(id)
      statRetryCountRef.current.delete(id)
      const existingMem = raceMemoryCache.get(id)?.payload
      if (existingMem) {
        saveRaceMemory(id, { ...existingMem, statBoard: null })
      }
    }
    saveRaceMemory(id, shouldInvalidateStat ? { ...data, statBoard: null } : data)
    const merged = raceMemoryCache.get(id)?.payload ?? data
    raceLoadedAtRef.current.set(id, Date.now())
    setRacesCache((prev) => {
      const next = new Map(prev)
      if (merged.race) next.set(id, merged.race)
      return next
    })
    if (merged.analysis) {
      setAnalysisCache((prev) => {
        if (!replace && prev.has(id)) return prev
        const next = new Map(prev)
        next.set(id, merged.analysis!)
        return next
      })
    }
    const payloadAi = pickRaceAiBundle(merged.aiPrediction, merged.analysis?.aiPrediction)
    if (payloadAi) {
      setAiPredictionsCache((prev) => {
        if (!replace && raceAiBundleHasUsableProbs(prev.get(id))) return prev
        const next = new Map(prev)
        next.set(id, payloadAi)
        return next
      })
    } else if (replace && (merged.aiPrediction !== undefined || merged.analysis?.aiPrediction !== undefined)) {
      setAiPredictionsCache((prev) => {
        if (!prev.has(id)) return prev
        const next = new Map(prev)
        next.delete(id)
        return next
      })
    }
    if (shouldInvalidateStat) {
      setStatBoardCache((prev) => {
        if (!prev.has(id)) return prev
        const next = new Map(prev)
        next.delete(id)
        return next
      })
      if (isRaceAnalysisReady(merged)) {
        startStatBoardFetch(id)
      }
    } else if (isStatBoardBaselineReady(merged.statBoard ?? null)) {
      setStatBoardCache((prev) => {
        const next = new Map(prev)
        next.set(id, merged.statBoard!)
        return next
      })
      setStatFailedRaceIds((prev) => {
        if (!prev.has(id)) return prev
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
    if (merged.scoreEntries && merged.scoreEntries.length > 0) {
      setRaceScoreEntries((prev) => {
        const seen = new Set(prev.map((entry) => entry.id))
        const added = merged.scoreEntries!.filter((entry) => entry.id && !seen.has(entry.id))
        return added.length > 0 ? [...prev, ...added] : prev
      })
    }
  }

  const statRetryCountRef = useRef<Map<string, number>>(new Map())
  const isMissingRequiredStatBoard = (data: RaceApiPayload) =>
    Boolean(data.race && !isStatBoardBaselineReady(data.statBoard ?? null))

  const isRaceAnalysisReady = (data: RaceApiPayload) =>
    Boolean(data.race && data.analysis?.forecast && data.analysis.evaluated.length > 0)

  function markStatFailed(id: string) {
    setStatFailedRaceIds((prev) => {
      if (prev.has(id)) return prev
      const next = new Set(prev)
      next.add(id)
      return next
    })
  }

  function startStatBoardFetch(id: string) {
    if (statFetchStartedRef.current.has(id)) return
    statFetchStartedRef.current.add(id)
    setStatFailedRaceIds((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    type StatApiPayload = {
      raceId?: string
      statBoard?: StatBoard | null
      analysis?: ComputedRaceAnalysis | null
      locked?: boolean
    }
    cachedJson<StatApiPayload>(
      `/api/card?part=stat&race=${encodeURIComponent(id)}`,
      "low",
      undefined,
      STAT_BOARD_FETCH_TIMEOUT_MS,
      (data) =>
        isRealStatBoard(data.statBoard ?? null) &&
        !(data.analysis && !data.analysis.lockStatus.locked && data.analysis.referenceCount <= 0)
    )
      .then((data) => {
        if (!isStatBoardBaselineReady(data.statBoard ?? null)) {
          statFetchStartedRef.current.delete(id)
          const attempts = statRetryCountRef.current.get(id) ?? 0
          if (attempts < 2) {
            statRetryCountRef.current.set(id, attempts + 1)
            window.setTimeout(() => {
              startStatBoardFetch(id)
            }, 2500)
          } else {
            markStatFailed(id)
          }
          return
        }
        statRetryCountRef.current.delete(id)
        setStatBoardCache((prev) => {
          const next = new Map(prev)
          next.set(id, data.statBoard!)
          return next
        })
        if (data.analysis) {
          setAnalysisCache((prev) => {
            const next = new Map(prev)
            next.set(id, data.analysis!)
            return next
          })
        }
        const statAi = pickRaceAiBundle(data.analysis?.aiPrediction)
        if (statAi) {
          setAiPredictionsCache((prev) => {
            const next = new Map(prev)
            next.set(id, statAi)
            return next
          })
        }
        const existingMem = raceMemoryCache.get(id)?.payload
        if (existingMem?.race) {
          saveRaceMemory(id, {
            ...existingMem,
            statBoard: data.statBoard,
            analysis: data.analysis ?? existingMem.analysis,
            partial: false,
          })
        }
        setPartialRaceIds((prev) => {
          if (!prev.has(id)) return prev
          const next = new Set(prev)
          next.delete(id)
          return next
        })
        setLoadingRaceId((current) => (current === id ? null : current))
        statFetchStartedRef.current.delete(id)
      })
      .catch(() => {
        statFetchStartedRef.current.delete(id)
        const attempts = statRetryCountRef.current.get(id) ?? 0
        if (attempts < 3) {
          statRetryCountRef.current.set(id, attempts + 1)
          window.setTimeout(() => {
            startStatBoardFetch(id)
          }, 3000)
          return
        }
        markStatFailed(id)
        setLoadingRaceId((current) => (current === id ? null : current))
      })
  }

  function startFullRaceFetch(id: string, isLockedHint = false) {
    if (isLockedHint || analysisCache.get(id)?.lockStatus.locked) {
      startStatBoardFetch(id)
      return
    }
    if (fullRaceFetchStartedRef.current.has(id)) return
    fullRaceFetchStartedRef.current.add(id)
    setStatFailedRaceIds((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    const fullRaceUrl = `/api/card?part=race&race=${encodeURIComponent(id)}`
    cachedJson<RaceApiPayload>(
      fullRaceUrl,
      "low",
      undefined,
      undefined,
      (data) => retainRaceCardJson(fullRaceUrl, data)
    )
      .then((data) => {
        if (!data.race) {
          fullRaceFetchStartedRef.current.delete(id)
          return
        }
        if (!shouldApplyRacePayload(data)) {
          fullRaceFetchStartedRef.current.delete(id)
          return
        }
        writeRacePayload(data, true)
        if (isMissingRequiredStatBoard(data)) {
          if (isRaceAnalysisReady(data)) startStatBoardFetch(id)
          fullRaceFetchStartedRef.current.delete(id)
          return
        }
        statRetryCountRef.current.delete(id)
        if (isRaceAnalysisReady(data)) {
          setPartialRaceIds((prev) => {
            if (!prev.has(id)) return prev
            const next = new Set(prev)
            next.delete(id)
            return next
          })
        }
        fullRaceFetchStartedRef.current.delete(id)
      })
      .catch(() => {
        // 第2段階が失敗しても表示済みの出走表・印・買い目は絶対に保持し、エラー画面に落とさない
        fullRaceFetchStartedRef.current.delete(id)
        markStatFailed(id)
      })
  }

  useEffect(() => {
    if (!raceId) return
    let cancel = false
    let retryTimer: number | null = null
    const refreshLive = () => {
      const current = racesCache.get(raceId) ?? raceMemoryCache.get(raceId)?.payload.race ?? null
      const hasAnalysis = analysisCache.has(raceId) || Boolean(raceMemoryCache.get(raceId)?.payload.analysis)
      const needsDrawRefresh = racePayloadNeedsDrawRefresh(current)
      const pullRaceJson = (url: string) =>
        cachedJson<RaceApiPayload>(
          url,
          "high",
          undefined,
          undefined,
          (data) => retainRaceCardJson(url, data)
        )
      if (needsDrawRefresh) {
        const fastUrl = `/api/card?part=race&race=${encodeURIComponent(raceId)}&fast=1`
        const refreshRaceUrl = `/api/card?part=race&race=${encodeURIComponent(raceId)}`
        dropCachedJson(fastUrl)
        dropCachedJson(refreshRaceUrl)
        pullRaceJson(fastUrl)
          .then((data) => {
            if (cancel || !data.race) return
            if (!racePayloadNeedsDrawRefresh(data.race)) {
              writeRacePayload(data, true)
              return
            }
            return pullRaceJson(refreshRaceUrl).then((full) => {
              if (cancel || !full.race) return
              if (!racePayloadNeedsDrawRefresh(full.race) || shouldApplyRacePayload(full)) {
                writeRacePayload(full, true)
              }
            })
          })
          .catch(() => {})
        return
      }
      if (current && current.horses.some((horse) => horse.name !== "") && hasAnalysis) {
        const liveUrl = `/api/card?part=live&race=${encodeURIComponent(raceId)}`
        const hasConfirmedCurrent = Boolean(
          (current.payouts && current.payouts.length > 0) || (current.results && current.results.length > 0)
        )
        if (!hasConfirmedCurrent) {
          dropCachedJson(liveUrl)
        }
        cachedJson<{ patch: LiveRacePatch | null }>(liveUrl, "high")
          .then((data) => {
            if (cancel || !data.patch) return
            const nextRace = applyLiveRacePatch(current, data.patch)
            if (racePayloadNeedsDrawRefresh(nextRace)) return
            writeRacePayload({ race: nextRace }, false)
          })
          .catch(() => {})
        return
      }
      const refreshRaceUrl = `/api/card?part=race&race=${encodeURIComponent(raceId)}`
      cachedJson<RaceApiPayload>(
        refreshRaceUrl,
        "high",
        undefined,
        undefined,
        (data) => retainRaceCardJson(refreshRaceUrl, data)
      )
        .then((data) => {
          if (cancel || !data.race) return
          if (shouldApplyRacePayload(data) || racePayloadNeedsDrawRefresh(current)) writeRacePayload(data, true)
          else return
          if (isMissingRequiredStatBoard(data)) {
            if (isRaceAnalysisReady(data)) startStatBoardFetch(raceId)
            const attempts = statRetryCountRef.current.get(raceId) ?? 0
            if (attempts < 3) {
              statRetryCountRef.current.set(raceId, attempts + 1)
              if (retryTimer !== null) window.clearTimeout(retryTimer)
              retryTimer = window.setTimeout(() => {
                if (!cancel) refreshLive()
              }, 2500)
            }
            return
          }
          statRetryCountRef.current.delete(raceId)
          if (isRaceAnalysisReady(data)) {
            setPartialRaceIds((prev) => {
              if (!prev.has(raceId)) return prev
              const next = new Set(prev)
              next.delete(raceId)
              return next
            })
          }
        })
        .catch(() => {})
    }
    const memHit = raceMemoryCache.get(raceId)?.payload ?? null
    const fullRacePeekUrl = `/api/card?part=race&race=${encodeURIComponent(raceId)}`
    const fastRacePeekUrl = `/api/card?part=race&race=${encodeURIComponent(raceId)}&fast=1`
    const peekedFull = peekCachedJson<RaceApiPayload>(fullRacePeekUrl)
    const peekedFast = peekCachedJson<RaceApiPayload>(fastRacePeekUrl)
    if (racePayloadNeedsDrawRefresh(peekedFast?.race ?? null)) dropCachedJson(fastRacePeekUrl)
    if (racePayloadNeedsDrawRefresh(peekedFull?.race ?? null)) dropCachedJson(fullRacePeekUrl)
    const peekedStaleDraw = (payload: RaceApiPayload | null | undefined) =>
      Boolean(payload?.race && racePayloadNeedsDrawRefresh(payload.race))
    const peeked =
      (memHit?.race && !peekedStaleDraw(memHit) ? memHit : null) ??
      (peekedFull?.race && !peekedStaleDraw(peekedFull) ? peekedFull : null) ??
      (peekedFast?.race && !peekedStaleDraw(peekedFast) ? peekedFast : null)
    if (peeked?.race && peeked.race.horses.some((horse) => horse.name !== "")) {
      const currentStored = racesCache.get(raceId)
      if (!currentStored?.horses.some((horse) => horse.name !== "") || (!analysisCache.has(raceId) && peeked.analysis)) {
        writeRacePayload(peeked, false)
      }
    }
    const listed = races.find((item) => item.id === raceId)
    const listedRace = listed && listed.horses.some((horse) => horse.name !== "") ? listed : null
    const existing = racesCache.get(raceId) ?? peeked?.race ?? listedRace ?? null
    const existingAnalysis = analysisCache.get(raceId) ?? peeked?.analysis ?? null
    const hasConfirmedResult = Boolean(
      (existing?.payouts && existing.payouts.length > 0) || (existing?.results && existing.results.length > 0)
    )
    const isImmutableRace = Boolean(
      existing && hasConfirmedResult && (existing.meetingDate < asOf || existingAnalysis?.lockStatus.locked)
    )
    const isLiveRefreshRace = Boolean(
      existing?.meetingDate &&
        ((existing.meetingDate >= asOf && existing.meetingDate <= addIsoDays(asOf, 2)) ||
          (existing.meetingDate < asOf && !hasConfirmedResult))
    )
    let timer: number | null = null
    const stopTimer = () => {
      if (timer !== null) window.clearInterval(timer)
      timer = null
    }
    const armTimer = () => {
      stopTimer()
      if (isImmutableRace || !isLiveRefreshRace || document.visibilityState === "hidden") return
      timer = window.setInterval(refreshLive, CARD_LIVE_REFRESH_MS)
    }
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        stopTimer()
        return
      }
      if (!isImmutableRace && isLiveRefreshRace) refreshLive()
      armTimer()
    }
    armTimer()
    document.addEventListener("visibilitychange", onVisibility)
    const hasLockedSnapshotAi = Boolean(
      existingAnalysis?.lockStatus.locked && raceAiBundleHasUsableProbs(existingAnalysis.aiPrediction)
    )
    const hasAi =
      hasLockedSnapshotAi ||
      raceAiBundleHasUsableProbs(aiPredictionsCache.get(raceId)) ||
      raceAiBundleHasUsableProbs(peeked?.aiPrediction) ||
      raceAiBundleHasUsableProbs(peeked?.analysis?.aiPrediction)
    const loadedAt = raceLoadedAtRef.current.get(raceId) ?? raceMemoryCache.get(raceId)?.at ?? 0
    const liveStale = loadedAt === 0 || Date.now() - loadedAt >= CARD_LIVE_REFRESH_MS
    const hasFullRace = Boolean(existing && existing.horses.some((h) => h.name !== ""))
    const storedReady = Boolean(existingAnalysis?.forecast && existingAnalysis.evaluated.length > 0)
    const showingPartial = partialRaceIds.has(raceId) || Boolean(peeked?.partial && !statBoardCache.has(raceId))
    if (hasFullRace) {
      setLoadingRaceId((current) => (current === raceId ? null : current))
      const needsStatBoard = !isStatBoardBaselineReady(statBoardCache.get(raceId) ?? null) && !statFailedRaceIds.has(raceId)
      if (storedReady && needsStatBoard) {
        startStatBoardFetch(raceId)
      }
      if (!storedReady && showingPartial) {
        startFullRaceFetch(raceId, Boolean(existingAnalysis?.lockStatus.locked))
      } else if (!isImmutableRace && isLiveRefreshRace && liveStale) {
        refreshLive()
      }
      if (!hasAi) {
        let cancelAi = false
        const aiUrl = `/api/ai-predictions?race=${encodeURIComponent(raceId)}`
        cachedJson<RaceAiPredictionBundle>(
          aiUrl,
          "high",
          undefined,
          undefined,
          (bundle) => shouldRetainCardJsonInMemory(aiUrl, bundle)
        )
          .then((bundle) => {
            if (cancelAi) return
            if (!raceAiBundleHasUsableProbs(bundle)) {
              dropCachedJson(aiUrl)
              if (!fullRaceFetchStartedRef.current.has(raceId)) startFullRaceFetch(raceId)
              return
            }
            setAiPredictionsCache((prev) => {
              if (raceAiBundleHasUsableProbs(prev.get(raceId))) return prev
              const next = new Map(prev)
              next.set(raceId, bundle)
              return next
            })
          })
          .catch(() => {
            dropCachedJson(aiUrl)
            if (!fullRaceFetchStartedRef.current.has(raceId)) startFullRaceFetch(raceId)
          })
        return () => {
          cancel = true
          cancelAi = true
          if (retryTimer !== null) window.clearTimeout(retryTimer)
          stopTimer()
          document.removeEventListener("visibilitychange", onVisibility)
        }
      }
      return () => {
        cancel = true
        if (retryTimer !== null) window.clearTimeout(retryTimer)
        stopTimer()
        document.removeEventListener("visibilitychange", onVisibility)
      }
    }

    setLoadingRaceId(raceId)
    setRaceLoadError("")
    const fastUrl = `/api/card?part=race&race=${encodeURIComponent(raceId)}&fast=1`
    const showFastLoadFailure = () => {
      setRaceLoadError(BOARD_BUSY_MESSAGE)
      setLoadingRaceId((current) => (current === raceId ? null : current))
    }
    let fastUiSettled = false
    const settleFastUi = () => {
      fastUiSettled = true
    }
    let fastWatchdog: number | null = window.setTimeout(() => {
      fastWatchdog = null
      dropCachedJson(fastUrl)
      if (!fastUiSettled) {
        showFastLoadFailure()
        settleFastUi()
      }
    }, RACE_FAST_FETCH_TIMEOUT_MS)
    const clearFastWatchdog = () => {
      if (fastWatchdog !== null) {
        window.clearTimeout(fastWatchdog)
        fastWatchdog = null
      }
    }
    const applyFastPayload = (data: RaceApiPayload) => {
      clearFastWatchdog()
      settleFastUi()
      if (cancel) return
      const hasHorseRows = Boolean(data.race?.horses.some((horse) => horse.name !== ""))
      if (!data.race || !hasHorseRows) {
        setRaceLoadError("該当レースの出走表データが見つかりませんでした。")
        setLoadingRaceId((current) => (current === raceId ? null : current))
        return
      }
      const storedReady = Boolean(data.analysis?.forecast && data.analysis.evaluated.length > 0)
      const statReady = isStatBoardBaselineReady(data.statBoard ?? null)
      const needStage2 = !storedReady && Boolean(data.partial)
      setPartialRaceIds((prev) => {
        const has = prev.has(raceId)
        if (needStage2 === has) return prev
        const next = new Set(prev)
        if (needStage2) next.add(raceId)
        else next.delete(raceId)
        return next
      })
      if (storedReady && !statReady && !statFailedRaceIds.has(raceId)) {
        writeRacePayload(data, true)
        setLoadingRaceId(raceId)
        startStatBoardFetch(raceId)
        return
      }
      writeRacePayload(data, true)
      setLoadingRaceId((current) => (current === raceId ? null : current))
      if (needStage2) startFullRaceFetch(raceId, Boolean(data.analysis?.lockStatus.locked))
      else if (storedReady && isMissingRequiredStatBoard(data)) startStatBoardFetch(raceId)
    }
    let fastRetryUsed = false
    const fetchFastRace = (useFresh = false) => {
      const requestUrl = useFresh ? `${fastUrl}&fresh=1` : fastUrl
      if (useFresh) dropCachedJson(fastUrl)
      cachedJson<RaceApiPayload>(
        requestUrl,
        "high",
        undefined,
        RACE_FAST_FETCH_TIMEOUT_MS,
        (data) => retainRaceCardJson(requestUrl, data)
      )
        .then((data) => {
          applyFastPayload(data)
        })
        .catch(() => {
          if (!fastRetryUsed && !fastUiSettled && !cancel) {
            fastRetryUsed = true
            fetchFastRace(true)
            return
          }
          clearFastWatchdog()
          const peeked =
            peekCachedJson<RaceApiPayload>(fastUrl) ??
            peekCachedJson<RaceApiPayload>(`/api/card?part=race&race=${encodeURIComponent(raceId)}`)
          if (!cancel && peeked?.race?.horses.some((horse) => horse.name !== "")) {
            applyFastPayload(peeked)
            return
          }
          if (!fastUiSettled) {
            showFastLoadFailure()
            settleFastUi()
          }
        })
    }
    fetchFastRace()
    if (!isStatBoardBaselineReady(statBoardCache.get(raceId) ?? null) && !statFailedRaceIds.has(raceId)) {
      startStatBoardFetch(raceId)
    }
    return () => {
      cancel = true
      clearFastWatchdog()
      if (retryTimer !== null) window.clearTimeout(retryTimer)
      stopTimer()
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [raceId, raceRetryTick, races])

  const recent = useMemo(() => {
    const base = [...(scoreEntries ?? entries), ...raceScoreEntries]
    if (base.length === 0) return []
    const seen = new Set<string>()
    const merged: RaceEntry[] = []
    for (const entry of base) {
      if (!entry.id || seen.has(entry.id)) continue
      seen.add(entry.id)
      if (inDataWindow(entry, "standard", asOf)) merged.push(entry)
    }
    return merged
  }, [asOf, entries, raceScoreEntries, scoreEntries])
  const selectedDate = meeting?.key.split("|")[0] ?? ""
  const venues = days.find((day) => day.date === selectedDate)?.venues ?? []
  const diagnoses = useMemo(() => {
    const map = new Map<string, ReturnType<typeof diagnoseField>>()
    if (race) return map
    for (const item of meeting?.races ?? []) {
      const precomputed = analysisCache.get(item.id)?.diagnosis
      if (precomputed) {
        map.set(item.id, precomputed)
        continue
      }
      const full = racesCache.get(item.id)
      if (full && full.horses.some((h) => h.name !== "")) {
        map.set(item.id, diagnoseField(full, evaluateRace(full, recent), recent))
      }
    }
    return map
  }, [analysisCache, meeting, race, racesCache, recent])
  const evaluated = useMemo(() => {
    if (!race) return []
    if (!shouldRecomputeEvaluated && currentAnalysis) {
      const byKey = new Map<string, (typeof currentAnalysis.evaluated)[number]["evaluation"]>()
      for (const item of currentAnalysis.evaluated) {
        if (item.horseNumber > 0) byKey.set(String(item.horseNumber), item.evaluation)
        if (item.horseName) byKey.set(`name:${item.horseName}`, item.evaluation)
      }
      if (race.horses.every((h) => byKey.has(horseIdentityKey(h)))) {
        return race.horses.map((horse) => ({
          horse,
          evaluation: byKey.get(horseIdentityKey(horse))!,
        }))
      }
    }
    return evaluateRace(race, recent, currentAiBundle)
  }, [currentAiBundle, currentAnalysis, race, recent, shouldRecomputeEvaluated])
  const diagnosis = useMemo(() => {
    if (!race) return null
    if (!shouldRecomputeEvaluated && currentAnalysis?.diagnosis) return currentAnalysis.diagnosis
    return diagnoses.get(race.id) ?? diagnoseField(race, evaluated, recent)
  }, [currentAnalysis, diagnoses, evaluated, race, recent, shouldRecomputeEvaluated])
  const publicChaosLevel = useMemo(() => {
    if (!race || !diagnosis) return diagnosis?.level ?? null
    const tier = resolvePublicUpsetTier(evaluated, diagnosis, currentAiBundle)
    return chaosLevelFromUpsetTier(tier)
  }, [currentAiBundle, diagnosis, evaluated, race])
  const forecast = useMemo(() => {
    if (!race || !diagnosis) return null
    if (!shouldRecomputeEvaluated && currentAnalysis?.forecast) return currentAnalysis.forecast
    const dataPass =
      isMaidenOrJumpRace(race) || (selectedStatPlan ? isCompletePassSelection(selectedStatPlan) : false)
    return buildForecast(race, evaluated, diagnosis, recent, currentAiBundle, {
      certaintyPlanActive: Boolean(selectedStatPlan?.plan.active && !dataPass),
      certaintyPointCount: dataPass ? 0 : selectedStatPlan?.plan.pointCount ?? 0,
      statPlanMode: selectedStatPlan?.mode ?? null,
    })
  }, [
    currentAiBundle,
    currentAnalysis,
    diagnosis,
    evaluated,
    race,
    recent,
    selectedStatPlan,
    shouldRecomputeEvaluated,
  ])
  const isDataPassRace = Boolean(
    race && (isMaidenOrJumpRace(race) || isCompletePassSelection(selectedStatPlan))
  )
  const dataPassReason =
    selectedStatPlan?.passReason ||
    (race && isMaidenOrJumpRace(race)
      ? race.surface === "障害"
        ? "障害戦（競技特性相違のため完全見送り）"
        : "新馬戦（過去走データ不足のため完全見送り）"
      : "")
  const aiMarkByNumber = useMemo(() => {
    const map: Record<string, PickedMark> = {}
    if (isDataPassRace) return map
    const sourceMarks =
      forecast?.marks ??
      (race
        ? applyVenueDistanceSixMarkHybrid(
            race,
            selectMarks(evaluated, currentAiBundle, {
              surface: race.surface,
              distance: race.distance,
              chaosLevel: diagnosis?.level ?? null,
              venue: race.venue,
              trackCondition: (race.surface === "ダート" ? race.goingDirt : race.goingTurf) ?? race.trackCondition,
              meetingDate: race.meetingDate,
            }),
            evaluated.map((row) => ({ horse: row.horse, evaluation: row.evaluation }))
          )
        : [])
    for (const item of sourceMarks) {
      const picked = asPickedMark(item.mark)
      if (picked) map[horseIdentityKey(item)] = picked
    }
    return map
  }, [currentAiBundle, diagnosis, evaluated, forecast, isDataPassRace, race])
  const displayedStatBoard = useMemo(() => {
    if (!statBoard || !race) return statBoard
    const activeMarks =
      forecast?.marks ??
      applyVenueDistanceSixMarkHybrid(
        race,
        selectMarks(evaluated, currentAiBundle, {
          surface: race.surface,
          distance: race.distance,
          chaosLevel: diagnosis?.level ?? null,
          venue: race.venue,
          trackCondition: (race.surface === "ダート" ? race.goingDirt : race.goingTurf) ?? race.trackCondition,
          meetingDate: race.meetingDate,
        }),
        evaluated.map((row) => ({ horse: row.horse, evaluation: row.evaluation }))
      )
    const exemptAxes = new Set<number>()
    const evalByKey: Parameters<typeof reconcileStatBoardWithMarks>[2] = {}
    for (const row of evaluated) {
      const ev = row.evaluation
      if (row.horse.number > 0 && (ev.lowRoi || ev.jockeyGateDanger)) {
        exemptAxes.add(row.horse.number)
      }
      const snap = {
        lowRoiCount: ev.lowRoiCount ?? 0,
        highRoiCount: ev.highRoiCount ?? 0,
        goodFactorCount: ev.goodFactorCount ?? 0,
        modalHotCount: ev.modal15?.hotCount,
        modalColdCount: ev.modal15?.coldCount,
        modalColdAxes: extractColdAxes(ev),
        modalCourseHotCount: extractCourseHotCount(ev),
        pureModalScore: ev.modal15?.pureScore,
        pedigreeTurf: ev.pedigreeTurf,
        cushionPedigree: ev.cushionPedigree,
        firstTimeTreasure: ev.firstTimeTreasure,
        speedIndexTreasure: ev.speedIndexTreasure,
        heavyTurfPci: ev.heavyTurfPci,
        paceTreasure: ev.paceTreasure,
        reboundFrontRunner: ev.reboundFrontRunner,
        gradedPaceTreasure: ev.gradedPaceTreasure,
        dirtOuterDebut: ev.dirtOuterDebut,
        cautionRescue: buildCautionRescueContext(ev),
      }
      if (row.horse.number > 0) evalByKey[String(row.horse.number)] = snap
      if (row.horse.name) evalByKey[`name:${row.horse.name.trim()}`] = snap
    }
    if (isStatBoardConsistentWithMarks(statBoard, activeMarks, exemptAxes)) return statBoard
    return reconcileStatBoardWithMarks(statBoard, race, evalByKey, currentAiBundle, activeMarks, exemptAxes)
  }, [currentAiBundle, diagnosis, evaluated, forecast, race, statBoard])
  // 未編集は推奨印に合わせる。見送りのAI印は空（画面は－）。ユーザーが保存した印だけ手動表示する。
  const raceMarks = useMemo(
    () => (hasCustomMarks ? customRaceMarks : isDataPassRace ? {} : aiMarkByNumber),
    [aiMarkByNumber, customRaceMarks, hasCustomMarks, isDataPassRace]
  )
  const marksForSort = frozenSortMarks && frozenSortMarks.raceId === (race?.id ?? null) ? frozenSortMarks.marks : raceMarks
  const rows = useMemo(
    () => [...evaluated].sort((a, b) => compareRows(a, b, sort, marksForSort, aiLookup, preDraw)),
    [aiLookup, evaluated, marksForSort, preDraw, sort]
  )
  useEffect(() => {
    const scroller = tableScrollRef.current
    if (!scroller) return
    const mobile = window.matchMedia("(max-width: 767px)")
    let frame = 0
    const clipStraddlingTags = () => {
      frame = 0
      const tags = scroller.querySelectorAll<HTMLElement>("[data-reason-tag]")
      if (!mobile.matches) {
        tags.forEach((tag) => {
          tag.style.visibility = ""
        })
        return
      }
      const edge = scroller.querySelector<HTMLElement>("[data-sticky-edge]")
      if (!edge) return
      const boundary = edge.getBoundingClientRect().right
      tags.forEach((tag) => {
        const rect = tag.getBoundingClientRect()
        const straddles = rect.left < boundary - 0.5 && rect.right > boundary + 0.5
        tag.style.visibility = straddles ? "hidden" : ""
      })
    }
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(clipStraddlingTags)
    }
    clipStraddlingTags()
    scroller.addEventListener("scroll", schedule, { passive: true })
    mobile.addEventListener("change", schedule)
    window.addEventListener("resize", schedule)
    return () => {
      cancelAnimationFrame(frame)
      scroller.removeEventListener("scroll", schedule)
      mobile.removeEventListener("change", schedule)
      window.removeEventListener("resize", schedule)
    }
  }, [race?.id, rows])
  const [lockClockTick, setLockClockTick] = useState(0)
  const lockRefetchTriggeredRef = useRef<Set<string>>(new Set())
  const lockStatus = useMemo<RaceLockStatus | null>(() => {
    void lockClockTick
    if (!race) return null
    const hasConfirmedResult = Boolean((race.payouts?.length ?? 0) > 0 || (race.results?.length ?? 0) > 0)
    if (currentAnalysis?.lockStatus) {
      const serverLock = currentAnalysis.lockStatus
      if (!preDraw && !serverLock.locked && serverLock.lockCutoffAt) {
        const cutoffMs = Date.parse(serverLock.lockCutoffAt)
        if (Number.isFinite(cutoffMs) && Date.now() >= cutoffMs) {
          return buildRaceLockStatus({
            meetingDate: race.meetingDate,
            postTime: race.postTime,
            hasConfirmedResult,
            lockedFromDb: false,
            hasVerifiedSnapshot: true,
            lockedAt: serverLock.lockCutoffAt,
            updatedAt: serverLock.timestampAt,
          })
        }
      }
      return serverLock
    }
    if (preDraw) {
      return {
        locked: false,
        pastCutoff: false,
        hasVerifiedSnapshot: false,
        lockCutoffAt: null,
        timestampAt: currentAiBundle?.racePrediction?.predictedAt ?? null,
        timeLabel: "",
        statusText: "枠順確定前（AI暫定評価）※金曜の枠順確定後に最終評価へ自動更新されます",
      }
    }
    const meta = currentAiBundle?.racePrediction?.metadata ?? {}
    return buildRaceLockStatus({
      meetingDate: race.meetingDate,
      postTime: race.postTime,
      hasConfirmedResult,
      lockedFromDb: false,
      hasVerifiedSnapshot: false,
      lockedAt: null,
      updatedAt:
        typeof meta.updatedAt === "string"
          ? meta.updatedAt
          : (currentAiBundle?.racePrediction?.predictedAt ?? null),
    })
  }, [currentAiBundle, currentAnalysis, lockClockTick, preDraw, race])
  useEffect(() => {
    if (!race || preDraw) return
    const serverLock = currentAnalysis?.lockStatus
    if (!serverLock || serverLock.locked || !serverLock.lockCutoffAt) return
    const cutoffMs = Date.parse(serverLock.lockCutoffAt)
    if (!Number.isFinite(cutoffMs)) return
    let cancelled = false
    let timer: number | null = null
    const targetRaceId = race.id
    const triggerCutoffLock = () => {
      if (cancelled || Date.now() < cutoffMs) return
      setLockClockTick((n) => n + 1)
      if (lockRefetchTriggeredRef.current.has(targetRaceId)) return
      lockRefetchTriggeredRef.current.add(targetRaceId)
      const fastUrl = `/api/card?part=race&race=${encodeURIComponent(targetRaceId)}&fast=1`
      const fullUrl = `/api/card?part=race&race=${encodeURIComponent(targetRaceId)}`
      const statUrl = `/api/card?part=stat&race=${encodeURIComponent(targetRaceId)}`
      dropCachedJson(fastUrl)
      dropCachedJson(fullUrl)
      dropCachedJson(statUrl)
      statFetchStartedRef.current.delete(targetRaceId)
      statRetryCountRef.current.delete(targetRaceId)
      cachedJson<RaceApiPayload>(
        fullUrl,
        "high",
        undefined,
        undefined,
        (data) => retainRaceCardJson(fullUrl, data)
      )
        .then((data) => {
          if (cancelled || !data.race) return
          if (shouldApplyRacePayload(data)) {
            writeRacePayload(data, true)
            if (!isStatBoardBaselineReady(data.statBoard ?? null)) {
              startStatBoardFetch(targetRaceId)
            }
          }
        })
        .catch(() => {})
    }
    if (Date.now() >= cutoffMs) {
      triggerCutoffLock()
    } else {
      const waitMs = Math.min(Math.max(0, cutoffMs - Date.now()) + 250, 2_147_483_647)
      timer = window.setTimeout(triggerCutoffLock, waitMs)
    }
    const onVisibility = () => {
      if (document.visibilityState === "visible") triggerCutoffLock()
    }
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      cancelled = true
      if (timer !== null) window.clearTimeout(timer)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [currentAnalysis?.lockStatus, preDraw, race, retainRaceCardJson, shouldApplyRacePayload, writeRacePayload])
  const [headerSnsModal, setHeaderSnsModal] = useState<{ mode: "instagram" | "x"; scope: "pre-race" | "result" } | null>(null)
  const [battleSnsModal, setBattleSnsModal] = useState<{
    mode: "instagram" | "x"
    scope: "entry" | "result"
  } | null>(null)
  const gradeInfo = race ? resolveGraded(race) : null
  const graded = gradeInfo !== null
  const isGradedForSns = Boolean(
    race && (graded || ["A", "B", "C", "F", "G", "H"].includes((race.gradeCode ?? "").trim().toUpperCase()))
  )
  const gradedSnsSource = useMemo<GradedSnsSourceInput | null>(() => {
    if (!race || !diagnosis || !forecast || !isGradedForSns) return null
    return {
      race,
      evaluated,
      diagnosis,
      forecast,
      aiPrediction: currentAiBundle,
      alertsByNumber,
      lockedOddsByNumber,
      lockStatus,
      statBoard,
    }
  }, [
    alertsByNumber,
    currentAiBundle,
    diagnosis,
    evaluated,
    forecast,
    isGradedForSns,
    lockStatus,
    lockedOddsByNumber,
    race,
    statBoard,
  ])
  const battleSnsSource = useMemo(() => {
    if (!race || !diagnosis || !statBoard || isDataPassRace || isGradedForSns) return null
    if (!lockStatus?.locked) return null
    const picked = resolveStatPlanSelection(statBoard)
    if (!picked.plan.active || picked.plan.pointCount <= 0) return null
    return { race, diagnosis, statBoard }
  }, [diagnosis, isDataPassRace, isGradedForSns, lockStatus?.locked, race, statBoard])
  const battleRaceHasResult = Boolean(
    race && ((race.payouts?.length ?? 0) > 0 || (race.results?.length ?? 0) > 0)
  )
  useEffect(() => {
    if (!race) return
    const params = new URLSearchParams({
      kind: "course",
      venue: race.venue,
      surface: race.surface,
      distance: String(race.distance),
    })
    void cachedJson(`/api/profile?${params.toString()}`, "low").catch(() => {})
    void import("@/components/graded-sns-modal")
    void import("@/components/battle-sns-modal")
  }, [race])
  const jockeyNamesKey = race
    ? race.horses
        .map((horse) => horse.jockey.trim())
        .filter(Boolean)
        .sort()
        .join("\n")
    : ""
  const raceCourseKey = race ? courseKey(race.venue, race.surface, race.distance) : ""
  const [jockeyBuyCounts, setJockeyBuyCounts] = useState<Record<string, number>>({})
  useEffect(() => {
    if (!raceCourseKey || !jockeyNamesKey) {
      setJockeyBuyCounts({})
      return
    }
    const names = jockeyNamesKey.split("\n").filter(Boolean)
    const course = raceCourseKey
    let cancel = false
    setJockeyBuyCounts({})
    const queue = [...names]
    const workers = Math.min(4, queue.length)
    async function worker() {
      while (queue.length > 0) {
        if (cancel) return
        const name = queue.shift()
        if (!name) return
        try {
          const data = await cachedJson<{ report?: JockeyReport }>(
            `/api/profile?kind=jockey&name=${encodeURIComponent(name)}&v=12`,
            "low"
          )
          if (cancel || !data.report) continue
          const count = courseLimitedBuyCount(data.report, course)
          if (count <= 0) continue
          setJockeyBuyCounts((prev) => (prev[name] === count ? prev : { ...prev, [name]: count }))
        } catch {
          // 未取得の騎手はバッジを出さない
        }
      }
    }
    if (workers > 0) void Promise.all(Array.from({ length: workers }, () => worker()))
    return () => {
      cancel = true
    }
  }, [jockeyNamesKey, raceCourseKey])
  const boardLinkScroll = useRef(boardFocus !== null && opening?.id === raceId)
  const scrolledRace = useRef<string | null>(null)
  useEffect(() => {
    if (!raceId) return
    if (scrolledRace.current === null) {
      scrolledRace.current = raceId
      if (!boardLinkScroll.current) return
    } else if (scrolledRace.current === raceId) {
      return
    }
    scrolledRace.current = raceId
    boardLinkScroll.current = false
    document.getElementById("race-eval-top")?.scrollIntoView({ behavior: "smooth", block: "start" })
  }, [raceId])

  function selectSort(next: CardSort) {
    if (next === "score") setFrozenSortMarks(null)
    setUserSort(next)
  }

  function cycleHorseMark(key: string) {
    if (!race) return
    const next = nextMark(raceMarks[key] ?? "")
    const marks = { ...raceMarks }
    if (next) marks[key] = next
    else delete marks[key]
    const raceId = race.id
    const marksBefore = raceMarks
    setFrozenSortMarks((current) => (current && current.raceId === raceId ? current : { raceId, marks: marksBefore }))
    writeMarks({ ...markMap, [race.id]: marks })
  }

  function clearRaceMarks() {
    if (!race) return
    // 明示的に空のマイ印として保存し、自動同期を止めて全頭無印にする
    setFrozenSortMarks(null)
    writeMarks({ ...markMap, [race.id]: {} })
  }

  function applyAiMarks() {
    if (!race) return
    // マイ印の上書きを解除し、常に推奨印（forecast.marks）と完全一致させる
    setFrozenSortMarks(null)
    const next = { ...markMap }
    delete next[race.id]
    writeMarks(next)
  }

  function resolveDisplayOdds(horse: UpcomingRace["horses"][number], aiHorse: AiHorsePredictionRecord | null) {
    const lockedOdds = lockedOddsByNumber?.[horseIdentityKey(horse)] ?? null
    return resolveEffectiveOdds({
      liveWinOdds: horse.winOdds,
      livePopularity: horse.popularity,
      lockedWinOdds: lockedOdds?.winOdds,
      lockedPopularity: lockedOdds?.popularity,
      aiWinOdds: aiHorse?.winOdds,
      isLocked: Boolean(lockedOddsByNumber),
    })
  }

  function resolveEffectivePeers() {
    if (!race) return []
    return race.horses.map((item) => {
      const odds = resolveDisplayOdds(item, aiLookup(item))
      return {
        number: item.number,
        popularity: odds.popularity,
        winOdds: odds.winOdds,
        scratched: item.scratched,
      }
    })
  }

  function resolveHorseAlerts(horse: UpcomingRace["horses"][number]) {
    if (!race) return []
    const cached = alertsByNumber?.[horseIdentityKey(horse)]
    if (cached) return cached
    return detectValueAlerts(horse, race, race.horses, currentAiBundle)
  }

  useEffect(() => {
    if (!raceId) return
    writeSavedRaceId(raceId)
  }, [raceId])

  useEffect(() => {
    if (typeof window === "undefined") return
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search)
      const urlRaceId = params.get("race")
      if (!urlRaceId || urlRaceId === raceId) return
      const next = racesCache.get(urlRaceId) ?? races.find((item) => item.id === urlRaceId)
      if (!next) return
      setMeetingKey(`${next.meetingDate}|${next.venue}`)
      setRaceId(next.id)
      setOpenKey(null)
      setDetailKey(null)
    }
    window.addEventListener("popstate", onPopState)
    return () => window.removeEventListener("popstate", onPopState)
  }, [raceId, races, racesCache])

  function openRace(id: string, recordHistory = true) {
    const next = racesCache.get(id) ?? races.find((item) => item.id === id)
    if (!next) return
    setMeetingKey(`${next.meetingDate}|${next.venue}`)
    setRaceId(next.id)
    setOpenKey(null)
    setDetailKey(null)
    writeSavedRaceId(next.id)
    if (recordHistory) pushRaceHistory(next.id)
  }
  const detailRow = race && detailKey !== null ? (rows.find((item) => horseIdentityKey(item.horse) === detailKey) ?? null) : null
  const watchedRaceIds = useMemo(() => {
    const set = new Set<string>()
    if (watchlist.count === 0) return set
    for (const r of races) {
      if (r.horses.some((h) => Boolean(watchlist.map[watchlistKey(h.name)]))) {
        set.add(r.id)
      }
    }
    return set
  }, [races, watchlist.count, watchlist.map])

  const watchedHorsesThisWeek = useMemo(() => {
    if (watchlist.count === 0) return 0
    const seen = new Set<string>()
    for (const r of races) {
      for (const h of r.horses) {
        const key = watchlistKey(h.name)
        if (watchlist.map[key]) seen.add(key)
      }
    }
    return seen.size
  }, [races, watchlist.count, watchlist.map])

  const watchlistButton = (
    <button
      type="button"
      onClick={() => setWatchlistOpen(true)}
      className={cn(
        "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-bold whitespace-nowrap transition-colors",
        watchedHorsesThisWeek > 0
          ? "border-[#B7791F] bg-[#FDF6E7] text-[#975A16] hover:bg-[#FCECC9]"
          : "border-[#DCE4DE] bg-white text-[#1B4332] hover:border-[#1B4332]/40 hover:bg-[#EDF2EE]"
      )}
    >
      <span>My注目馬</span>
      <span
        className={cn(
          "rounded-full px-1.5 py-0.5 text-[10px] leading-none tabular-nums",
          watchedHorsesThisWeek > 0 ? "bg-[#B7791F] text-white" : "bg-[#E6ECE8] text-[#1B4332]"
        )}
      >
        {watchlist.count}
      </span>
      {watchedHorsesThisWeek > 0 ? (
        <span className="hidden rounded-full bg-[#1B4332] px-1.5 py-0.5 text-[10px] leading-none text-white sm:inline">
          今週{watchedHorsesThisWeek}頭
        </span>
      ) : null}
    </button>
  )

  const fastestTime = rows.reduce<number | null>((best, row) => {
    const time = row.horse.bestCourseTimeSec
    if (time === null || !Number.isFinite(time)) return best
    return best === null || time < best ? time : best
  }, null)

  if (!meeting) {
    return (
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E2E8E4] bg-white px-4 py-3 shadow-[0_2px_12px_rgba(27,67,50,0.05)]">
          <p className="text-sm text-muted-foreground">出走表がありません。</p>
          {watchlistButton}
        </div>
        {watchlistOpen ? (
          <WatchlistModal
            entries={watchlist.list}
            races={races}
            onSelectRace={(id) => openRace(id)}
            onClose={() => setWatchlistOpen(false)}
          />
        ) : null}
      </section>
    )
  }

  return (
    <section id="race-sheet" className="scroll-mt-4 space-y-4">
      {race ? (
        <div id="race-eval-top" className="scroll-mt-4 rounded-2xl border border-[#E2E8E4] bg-white p-4 text-[#1A202C] shadow-[0_2px_12px_rgba(27,67,50,0.06)] sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setMeetingKey(`${race.meetingDate}|${race.venue}`)
                setRaceId(null)
                setOpenKey(null)
                setDetailKey(null)
              }}
              className="rounded-lg bg-muted px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
            >
              ← レース一覧に戻る
            </button>
            {watchlistButton}
          </div>
          <div className="mb-3 overflow-hidden rounded-xl ring-1 ring-foreground/8">
            <MeetingTabs
              days={days}
              venues={venues}
              selectedDate={selectedDate}
              meetingKey={meeting.key}
              onSelectDay={(day) => {
                const current = race ?? (raceId ? races.find((r) => r.id === raceId) : null)
                const venueName = current ? current.venue : (meeting?.key.split("|")[1] ?? "")
                const currentNo = current ? current.raceNo : 1
                const nextVenue = day.venues.find((item) => item.key.endsWith(`|${venueName}`)) ?? day.venues[0]
                const next = nextVenue?.races.find((item) => item.raceNo === currentNo) ?? nextVenue?.races[0]
                if (next) openRace(next.id)
              }}
              onSelectVenue={(item) => {
                const current = race ?? (raceId ? races.find((r) => r.id === raceId) : null)
                const currentNo = current ? current.raceNo : 1
                const next = item.races.find((raceItem) => raceItem.raceNo === currentNo) ?? item.races[0]
                if (next) openRace(next.id)
              }}
              onPrefetchVenue={(item) => prefetchMeetingVenue(item.key)}
            />
          </div>
          <RaceQuickNav
            races={meeting.races}
            currentNo={race.raceNo}
            onSelect={openRace}
            onPrefetch={prefetchRaceCard}
            label="レース番号（上部）"
          />
          <div className="mt-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0 space-y-1">
              <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-1 font-heading text-lg leading-snug">
                <span className="shrink-0 font-bold tabular-nums">{race.raceNo}R</span>
                <span className="min-w-0 font-bold break-words">{race.raceName}</span>
                <GradeBadge race={race} />
                {preDraw ? (
                  <span className="shrink-0 rounded-md border border-[#B7791F]/45 bg-[#FDF6E7] px-1.5 py-0.5 text-[11px] leading-none font-bold text-[#975A16]">
                    枠順前
                  </span>
                ) : null}
              </p>
              {race.raceCondition ? (
                <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-5">
                  <span className="font-semibold text-[#975A16]">{race.raceCondition}</span>
                  <span aria-hidden className="text-[#CBD5CE]">/</span>
                  <span className="text-muted-foreground">
                    {meetingDateLabel(race.meetingDate)} · {race.horses.length}頭
                  </span>
                </p>
              ) : null}
              <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-5 text-muted-foreground">
                <button
                  type="button"
                  onClick={() => onOpenCourse?.({ venue: race.venue, surface: race.surface, distance: race.distance })}
                  className={cn(
                    "font-bold underline decoration-2 underline-offset-2",
                    race.surface === "ダート" ? "text-[#B45309]" : race.surface === "芝" ? "text-[#15803D]" : "text-[#0369A1]"
                  )}
                >
                  {formatCourseWithTurn(race)}
                </button>
                {race.postTime ? (
                  <>
                    <span aria-hidden className="text-[#CBD5CE]">/</span>
                    <span className="tabular-nums font-medium text-[#1A202C]">発走 {race.postTime}</span>
                  </>
                ) : null}
                <span aria-hidden className="text-[#CBD5CE]">/</span>
                <span>{formatWeatherAndTrack(race)}</span>
                {!race.raceCondition ? <span>{` · ${meetingDateLabel(race.meetingDate)} · ${race.horses.length}頭`}</span> : null}
                {source !== "database" ? <span> · デモ出馬表</span> : null}
              </p>
              {(() => {
                const baselineValue = race && isMaidenOrJumpRace(race) ? null : statBoard?.baseline?.value
                const baselineSeconds = courseBaselineSeconds(race)
                const baselineBadgeClass =
                  "inline-flex max-w-full shrink-0 items-center whitespace-nowrap rounded-md border border-[#1B4332]/25 bg-[#F2F7F4] px-1.5 py-1 text-[10px] leading-4 font-bold tabular-nums text-[#1B4332] min-[400px]:px-2 min-[400px]:text-[11px] sm:text-xs"
                const baselineBadge = (
                  <span className={baselineBadgeClass} title={statBoard?.baseline?.label}>
                    基準指数：{baselineValue != null ? baselineValue : "－"}
                  </span>
                )
                const baselineTimeBadge = (
                  <span
                    className={baselineBadgeClass}
                    title={`${race.venue}${race.surface}${race.distance}mの基準タイム`}
                  >
                    基準タイム：{baselineSeconds !== null ? formatFinishTime(baselineSeconds) : "－"}
                  </span>
                )
                const baselineRow = (
                  <div className="flex items-center gap-1.5">
                    {baselineTimeBadge}
                    {baselineBadge}
                  </div>
                )
                if (preDraw) {
                  return (
                    <div className="mt-1.5 flex max-w-full flex-col items-start gap-1">
                      {baselineRow}
                      <p className="inline-flex max-w-full items-center rounded-lg border border-[#B7791F]/45 bg-[#FDF6E7] px-2.5 py-1 text-[11px] leading-4 font-semibold text-[#975A16]">
                        枠順確定前（AI暫定評価）※金曜の枠順確定後に最終評価へ自動更新されます
                      </p>
                    </div>
                  )
                }
                if (!lockStatus) {
                  return <div className="mt-2">{baselineRow}</div>
                }
                const lockedTime = lockStatus.timeLabel || formatJstTimeHHMM(lockStatus.lockCutoffAt) || formatJstTimeHHMM(lockStatus.timestampAt)
                const cutoffTime = formatJstTimeHHMM(lockStatus.lockCutoffAt) || "発走10分前"
                return (
                  <div className="mt-2 flex max-w-full flex-col items-start gap-1">
                    {baselineRow}
                    <p
                      className={cn(
                        "inline-flex max-w-full shrink-0 items-center whitespace-nowrap rounded-lg border px-2 py-1 text-[10px] leading-4 font-bold tabular-nums shadow-xs min-[400px]:px-2.5 min-[400px]:text-[11px] sm:px-3 sm:py-1.5 sm:text-xs sm:leading-5",
                        lockStatus.locked
                          ? "border-red-300 bg-red-50 text-red-700"
                          : "border-amber-300 bg-amber-50 text-amber-800"
                      )}
                    >
                      {lockStatus.locked
                        ? `【確定ロック済】${lockedTime || "確定"}（発走10分前）`
                        : `【仮オッズ連動中】${cutoffTime}に最終確定`}
                    </p>
                  </div>
                )
              })()}
              {gradedSnsSource ? (
                <div className="mt-3 grid w-full grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setHeaderSnsModal({ mode: "instagram", scope: "pre-race" })}
                    className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-purple-600 via-pink-600 to-orange-500 px-2.5 text-xs font-bold whitespace-nowrap text-white shadow-xs transition hover:brightness-105"
                  >
                    <svg viewBox="0 0 24 24" aria-hidden className="h-3.5 w-3.5 shrink-0 fill-none stroke-current stroke-2">
                      <rect x="3" y="3" width="18" height="18" rx="5" />
                      <circle cx="12" cy="12" r="4" />
                      <circle cx="17.5" cy="6.5" r="1" className="fill-current stroke-none" />
                    </svg>
                    <span>Instagram</span>
                  </button>
                  <button
                    type="button"
                    aria-label="X SNS出力"
                    onClick={() => setHeaderSnsModal({ mode: "x", scope: "pre-race" })}
                    className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded-lg bg-[#0F1419] px-2.5 text-xs font-bold whitespace-nowrap text-white shadow-xs transition hover:bg-black"
                  >
                    <svg viewBox="0 0 24 24" aria-hidden className="h-3.5 w-3.5 shrink-0 fill-current">
                      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.744l7.727-8.835L1.254 2.25H8.08l4.253 5.622L18.244 2.25zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                    </svg>
                  </button>
                </div>
              ) : null}
              {battleSnsSource ? (
                <div className="mt-3 space-y-2 rounded-xl border border-[#1B4332]/25 bg-[#F8FAF9] p-2.5">
                  <p className="text-[10px] font-bold tracking-wide text-[#1B4332]">
                    勝負レース SNS画像（確定カード）
                  </p>
                  <div className="grid w-full grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setBattleSnsModal({ mode: "instagram", scope: "entry" })}
                      className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded-lg bg-gradient-to-r from-purple-600 via-pink-600 to-orange-500 px-2 text-xs font-bold text-white shadow-xs hover:brightness-105"
                    >
                      Instagram
                    </button>
                    <button
                      type="button"
                      aria-label="勝負レース確定 X画像"
                      onClick={() => setBattleSnsModal({ mode: "x", scope: "entry" })}
                      className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded-lg bg-[#0F1419] px-2 text-xs font-bold text-white shadow-xs hover:bg-black"
                    >
                      X 縦長
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : raceId && (loadingRaceId === raceId || raceCardWaiting || Boolean(raceLoadError)) ? (
        <div id="race-eval-top" className="scroll-mt-4 rounded-2xl border border-[#E2E8E4] bg-white p-4 text-[#1A202C] shadow-[0_2px_12px_rgba(27,67,50,0.06)] sm:p-5">
          <button
            type="button"
            onClick={() => {
              setRaceId(null)
              setRaceLoadError("")
              setOpenKey(null)
            }}
            className="mb-3 rounded-lg bg-muted px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
          >
            ← レース一覧に戻る
          </button>
          <div className="mb-3 overflow-hidden rounded-xl ring-1 ring-foreground/8">
            <MeetingTabs
              days={days}
              venues={venues}
              selectedDate={selectedDate}
              meetingKey={meeting.key}
              onSelectDay={(day) => {
                const current = raceId ? races.find((r) => r.id === raceId) : null
                const venueName = current ? current.venue : (meeting?.key.split("|")[1] ?? "")
                const currentNo = current ? current.raceNo : 1
                const nextVenue = day.venues.find((item) => item.key.endsWith(`|${venueName}`)) ?? day.venues[0]
                const next = nextVenue?.races.find((item) => item.raceNo === currentNo) ?? nextVenue?.races[0]
                if (next) openRace(next.id)
              }}
              onSelectVenue={(item) => {
                const current = raceId ? races.find((r) => r.id === raceId) : null
                const currentNo = current ? current.raceNo : 1
                const next = item.races.find((raceItem) => raceItem.raceNo === currentNo) ?? item.races[0]
                if (next) openRace(next.id)
              }}
              onPrefetchVenue={(item) => prefetchMeetingVenue(item.key)}
            />
          </div>
          <RaceQuickNav
            races={meeting.races}
            currentNo={races.find((r) => r.id === raceId)?.raceNo ?? 1}
            onSelect={openRace}
            onPrefetch={prefetchRaceCard}
            label="レース番号（上部）"
          />
          {raceLoadError ? (
            <div className="my-8 flex flex-col items-center justify-center gap-3 text-center">
              <p className="text-sm font-bold text-[#991B1B]">{raceLoadError}</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (raceId) {
                      dropCachedJson(`/api/card?part=race&race=${encodeURIComponent(raceId)}&fast=1`)
                      dropCachedJson(`/api/card?part=race&race=${encodeURIComponent(raceId)}`)
                    }
                    setRaceLoadError("")
                    setRaceRetryTick((prev) => prev + 1)
                  }}
                  className="cursor-pointer rounded-lg bg-[#1B4332] px-4 py-2 text-xs font-bold text-white hover:bg-[#143527]"
                >
                  再読み込み
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRaceId(null)
                    setRaceLoadError("")
                    setOpenKey(null)
                  }}
                  className="cursor-pointer rounded-lg border border-[#CBD5CE] bg-[#F8F9F6] px-4 py-2 text-xs font-semibold text-[#1A202C] hover:bg-[#E8F1EC]"
                >
                  レース一覧へ戻る
                </button>
              </div>
            </div>
          ) : (
            <div className="my-8 flex flex-col items-center justify-center gap-3 text-center">
              <div className="size-6 animate-spin rounded-full border-2 border-[#1B4332] border-t-transparent" />
              <p className="text-sm font-medium text-[#1A202C]">出走表・全頭評価を読み込んでいます...</p>
              <p className="text-xs text-muted-foreground">出走馬の過去成績・AIスコアを即時集計中</p>
            </div>
          )}
        </div>
      ) : (
        <>
        <div className="overflow-hidden rounded-2xl border border-[#E2E8E4] bg-white text-[#1A202C] shadow-[0_2px_12px_rgba(27,67,50,0.06)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <p className="font-heading text-lg">出馬表</p>
              <p className="text-xs leading-5 text-muted-foreground">
                開催日と競馬場を選ぶと、1Rから12Rの波乱度付き一覧が開きます。
              </p>
            </div>
            {watchlistButton}
          </div>
          <MeetingTabs
            days={days}
            venues={venues}
            selectedDate={selectedDate}
            meetingKey={meeting.key}
            onSelectDay={(day) => {
              const next = day.venues.find((item) => item.key === meeting.key) ?? day.venues[0]
              if (!next) return
              setMeetingKey(next.key)
              setRaceId(null)
              setOpenKey(null)
            }}
            onSelectVenue={(item) => {
              setMeetingKey(item.key)
              setRaceId(null)
              setOpenKey(null)
            }}
          />
          <div className="border-t">
            {meeting.races.map((item) => {
              const chaos = diagnoses.get(item.id)
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openRace(item.id)}
                  className="grid w-full grid-cols-[2.75rem_minmax(0,1fr)_4.75rem] items-center gap-x-2 border-b px-3 py-2 text-left last:border-b-0 hover:bg-accent/50 md:grid-cols-[5.5rem_minmax(0,1.4fr)_minmax(8.5rem,auto)_5.75rem_7.5rem] md:gap-x-3 md:px-4"
                >
                  <span className="flex w-11 shrink-0 flex-col leading-none md:w-auto md:flex-row md:items-baseline md:gap-2">
                    <span className="font-heading text-base font-bold tabular-nums">{item.raceNo}R</span>
                    <span className="mt-1 text-[10px] tabular-nums text-muted-foreground md:mt-0 md:text-sm md:text-foreground">
                      {item.postTime || "—"}
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="min-w-0 truncate text-sm font-medium">{item.raceName}</span>
                      <GradeBadge race={item} />
                      {isPreDrawRace(item) ? (
                        <span className="shrink-0 rounded border border-[#B7791F]/40 bg-[#FDF6E7] px-1.5 py-0.5 text-[10px] leading-none font-bold text-[#975A16]">
                          枠順前
                        </span>
                      ) : null}
                      {watchedRaceIds.has(item.id) ? (
                        <span className="shrink-0 rounded border border-[#B7791F]/55 bg-[#FDF6E7] px-1.5 py-0.5 text-[10px] leading-none font-bold text-[#975A16]">
                          [注目]
                        </span>
                      ) : null}
                      {isMaidenOrJumpRace(item) || dataPassRaceIds.has(item.id) ? (
                        <span className="shrink-0 rounded border border-[#94A3B8] bg-[#334155] px-1.5 py-0.5 text-[10px] leading-none font-bold text-white">
                          データ見送り
                        </span>
                      ) : gradedPassRaceIds.has(item.id) ? (
                        <span className="shrink-0 rounded border border-[#94A3B8] bg-[#1E293B] px-1.5 py-0.5 text-[10px] leading-none font-bold text-[#FEF3C7]">
                          重賞見送り
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 md:hidden">
                      <CourseBadge surface={item.surface} distance={item.distance} />
                      <span className="text-[11px] tabular-nums text-muted-foreground">{item.horseCount ?? item.horses.length}頭</span>
                      {item.raceCondition ? (
                        <span className="truncate text-xs text-[#4A5568]">{item.raceCondition}</span>
                      ) : null}
                    </span>
                  </span>
                  <span className="hidden min-w-0 items-center gap-2 md:flex">
                    <CourseBadge surface={item.surface} distance={item.distance} />
                    <span className="text-sm tabular-nums whitespace-nowrap text-muted-foreground">{item.horseCount ?? item.horses.length}頭</span>
                  </span>
                  <span className="flex h-7 items-center justify-center">
                    {chaos ? <ChaosBadge level={chaos.level} /> : null}
                  </span>
                  <span className="hidden h-9 items-center justify-center rounded-lg border border-[#B7791F]/35 bg-[#FDF6E7] text-xs font-semibold whitespace-nowrap text-[#975A16] md:flex">
                    全頭評価 →
                  </span>
                </button>
              )
            })}
          </div>
        </div>
        <TicketRoiChart planRaces={planRoiRaces} />
      </>
      )}

      {race && diagnosis ? (() => {
        const diagnosisReasons = formatDiagnosisReasons(diagnosis.comment)
        const hasReasons = diagnosisReasons.length > 0
        return (
          <div className="rounded-xl border border-[#B7791F]/30 bg-white px-3 py-2.5 text-[#1A202C] shadow-[0_2px_12px_rgba(27,67,50,0.06)] sm:px-4">
            {hasReasons ? (
              <details key={race.id} className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
                  <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
                    <h3 className="shrink-0 rounded-sm border border-[#B7791F]/40 bg-[#FDF6E7] px-2 py-1 text-xs leading-none font-semibold tracking-[0.1em] text-[#975A16] sm:px-2.5 sm:text-sm">
                      波乱度診断
                    </h3>
                    <div className="w-24 shrink-0">
                      <ChaosBadge level={publicChaosLevel ?? diagnosis.level} />
                    </div>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#B7791F]/35 bg-[#FDF6E7] px-2.5 py-1 text-xs font-semibold text-[#975A16] transition-colors hover:bg-[#FAF0D7]">
                    <span className="group-open:hidden">▼ 根拠を見る</span>
                    <span className="hidden group-open:inline">▲ 閉じる</span>
                  </span>
                </summary>
                <ul className="mt-2.5 space-y-1 border-t border-[#E2E8E4]/80 pt-2 text-xs leading-5 text-[#2D3748] sm:text-sm sm:leading-6">
                  {diagnosisReasons.map((reason, idx) => (
                    <li key={`${reason}-${idx}`} className="flex items-start gap-1.5">
                      <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-[#B7791F]" />
                      <span className="min-w-0 flex-1">{reason}</span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : (
              <div className="flex items-center gap-2 sm:gap-2.5">
                <h3 className="shrink-0 rounded-sm border border-[#B7791F]/40 bg-[#FDF6E7] px-2 py-1 text-xs leading-none font-semibold tracking-[0.1em] text-[#975A16] sm:px-2.5 sm:text-sm">
                  波乱度診断
                </h3>
                <div className="w-24 shrink-0">
                  <ChaosBadge level={publicChaosLevel ?? diagnosis.level} />
                </div>
              </div>
            )}
          </div>
        )
      })() : null}

      {race ? (
      <div className="overflow-hidden rounded-2xl border border-[#E2E8E4] bg-white text-[#1A202C] shadow-[0_2px_12px_rgba(27,67,50,0.06)]">
        <div className="flex flex-col gap-2 border-b border-[#E2E8E4] px-3 py-2.5 sm:px-5 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-x-3 md:gap-y-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            {isDataPassRace ||
            selectedStatPlan?.mode === "graded-pass" ||
            selectedStatPlan?.mode === "graded" ||
            graded ? (
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {isDataPassRace ? (
                  <span className="rounded-md border border-[#94A3B8] bg-[#334155] px-2 py-1 text-[11px] leading-none font-bold text-white shadow-xs sm:text-xs">
                    【データ見送り対象】
                  </span>
                ) : selectedStatPlan ? (
                  selectedStatPlan.mode === "graded-pass" ? (
                    <span className="rounded-md border border-[#94A3B8] bg-[#1E293B] px-2 py-1 text-[11px] leading-none font-bold text-[#FEF3C7] sm:text-xs">
                      【重賞・統計見送り（参考印のみ公開）】
                    </span>
                  ) : selectedStatPlan.mode === "graded" ? (
                    <span className="rounded-md border border-[#B7791F] bg-[#1B4332] px-2 py-1 text-[11px] leading-none font-bold text-[#FEF3C7] sm:text-xs">
                      【重賞専用対象】
                    </span>
                  ) : null
                ) : graded ? (
                  <span className="rounded-md border border-[#B7791F] bg-[#1B4332] px-2 py-1 text-[11px] leading-none font-bold text-[#FEF3C7] sm:text-xs">
                    【重賞専用対象】
                  </span>
                ) : null}
              </div>
            ) : null}
            <p className="max-w-full text-[11px] leading-4 text-[#4A5568] sm:text-xs">
              ※馬名タップで詳細・印欄タップで予想印を変更できます
            </p>
          </div>
          <div className="flex w-full min-w-0 flex-col items-stretch gap-2 md:ml-auto md:w-auto md:flex-row md:items-center md:justify-end">
            <div className="flex w-full min-w-0 flex-wrap items-center gap-1 md:w-auto">
              <div
                role="radiogroup"
                aria-label="出馬表並び替え"
                className="grid w-full min-w-0 grid-cols-4 gap-0.5 rounded-lg border border-[#DCE4DE] bg-[#F4F6F3] p-0.5"
              >
                {sortOptions.map((item) => {
                  const selected = sort === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => selectSort(item.id)}
                      className={cn(
                        "flex h-8 min-w-0 items-center justify-center rounded-md px-0.5 text-center text-[10px] leading-none font-medium whitespace-nowrap transition-colors sm:px-1.5 sm:text-[11px]",
                        selected ? "bg-[#1B4332] font-bold text-white" : "text-[#4A5568] hover:bg-white hover:text-[#1A202C]"
                      )}
                    >
                      {item.id === "score" && hasCustomMarks ? "自分の印順" : item.label}
                    </button>
                  )
                })}
              </div>
              {hasCustomMarks ? (
                <span className="rounded-md bg-[#FDF6E7] px-2 py-1 text-[10px] font-bold text-[#975A16] ring-1 ring-[#B7791F]/40">
                  マイ印編集中
                </span>
              ) : null}
            </div>
            <div className="grid w-full grid-cols-2 gap-1.5 md:flex md:w-auto">
              <Button type="button" variant="outline" size="sm" className={cn(actionButtonClass, "w-full min-w-0 shrink md:w-auto")} onClick={applyAiMarks}>
                {hasCustomMarks ? "AI印に戻す" : "AI印同期済"}
              </Button>
              <Button type="button" variant="outline" size="sm" className={cn(actionButtonClass, "w-full min-w-0 shrink md:w-auto")} onClick={clearRaceMarks}>
                印クリア
              </Button>
            </div>
          </div>
        </div>
        {/* スマホ表示: JRA公式スマホサイト風の縦並びカードレイアウト（横スクロールなし） */}
        <div className="divide-y divide-border overflow-x-hidden md:hidden">
          {(() => {
            const effectivePeers = resolveEffectivePeers()
            const raceBaselineSec = race ? courseBaselineSeconds(race) : null
            return rows.map(({ horse, evaluation }) => {
            const hKey = horseIdentityKey(horse)
            const horsePreDraw = isPreDrawHorse(horse)
            const aiHorse = aiLookup(horse)
            const mark = raceMarks[hKey] ?? ""
            const watchedEntry = watchlist.get(horse.name)
            const confirmedFinish = horse.number > 0 ? (finishByNumber.get(horse.number) ?? null) : null
            const { winOdds: displayWinOdds, popularity: displayPopularity } = resolveDisplayOdds(horse, aiHorse)
            const hasValidOdds = displayWinOdds > 0
            const displayedRoi = displayedExpectedRoi(aiHorse?.aiWinProb, displayWinOdds)
            const runningStyleLabel = formatRunningStyleLabel(horse)
            const mobileStatBadges = statBoard ? statBadgesFor(statBoard, horse.number, horse.name) : []
            const hasJockeyGateDanger = resolveJockeyGateDanger(evaluation, mobileStatBadges)
            return (
              <div
                key={hKey}
                onClick={() => setDetailKey(hKey)}
                className={cn(
                  "flex cursor-pointer items-stretch gap-2.5 px-3 py-2.5 transition-colors active:bg-accent/40",
                  horse.scratched && "opacity-45"
                )}
              >
                {/* 左側: 枠・馬番・印 */}
                <div className="flex w-[3.85rem] shrink-0 flex-col items-center justify-between gap-1.5 border-r border-border/70 pr-2">
                  {horsePreDraw ? (
                    <span className="inline-flex h-5 items-center justify-center rounded border border-[#B7791F]/45 bg-[#FDF6E7] px-1.5 text-[10px] leading-none font-bold whitespace-nowrap text-[#975A16]">
                      枠順前
                    </span>
                  ) : (
                    <div className="flex items-center gap-1">
                      <GateBadge gate={horse.gate} />
                      <span className="text-sm font-bold tabular-nums text-[#1A202C]">{horse.number}</span>
                    </div>
                  )}
                  <MarkButton
                    name={horse.name}
                    number={horse.number}
                    mark={mark}
                    passMode={isDataPassRace}
                    onCycle={() => cycleHorseMark(hKey)}
                  />
                  <button
                    type="button"
                    aria-label={watchedEntry ? `${horse.name}を注目馬から解除` : `${horse.name}を注目馬に登録`}
                    aria-pressed={Boolean(watchedEntry)}
                    onClick={(event) => {
                      event.stopPropagation()
                      toggleWatchlistEntry(horse.name)
                    }}
                    className={cn(
                      "inline-flex h-6 w-full items-center justify-center rounded border text-[11px] leading-none font-bold transition-colors",
                      watchedEntry
                        ? "border-[#B7791F] bg-[#FDF6E7] text-[#975A16]"
                        : "border-[#DCE4DE] bg-[#F8F9F6] text-[#94A3B8] hover:border-[#B7791F]/50 hover:text-[#975A16]"
                    )}
                  >
                    注目
                  </button>
                </div>

                {/* 中央〜右側: 馬名と数値バッジを段で分け、着順と操作行は全頭で統一配置 */}
                <div className="flex min-w-0 flex-1 flex-col justify-between gap-1.5">
                  <div className="space-y-1.5">
                  {/* 上段: 左に馬名、右端にオッズと着順バッジを固定配置 */}
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        setDetailKey(hKey)
                      }}
                      className="flex min-w-0 flex-col items-start gap-0.5 text-left text-[15px] leading-snug font-bold text-[#1B4332] underline decoration-[#B7791F]/45 underline-offset-2"
                    >
                      <span className="flex max-w-full flex-wrap items-center gap-x-1 gap-y-0.5">
                        {watchedEntry ? (
                          <span className="inline-flex items-center rounded border border-[#B7791F]/55 bg-[#FDF6E7] px-1 py-0.5 text-[10px] leading-none font-bold text-[#975A16] no-underline">
                            [注目]
                          </span>
                        ) : null}
                        <span className="whitespace-normal">{horse.name}</span>
                        {horse.scratched ? <span className="text-xs font-normal text-rose-600 no-underline">(取消)</span> : null}
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center justify-end gap-1.5 pt-0.5">
                      <p className="text-right text-[11px] leading-tight font-semibold whitespace-nowrap text-[#975A16] tabular-nums">
                        {horse.scratched
                          ? "取消"
                          : hasValidOdds
                            ? `${displayWinOdds.toFixed(1)}倍${displayPopularity > 0 ? ` (${displayPopularity}番人気)` : ""}`
                            : "オッズ未確定"}
                      </p>
                      {confirmedFinish !== null ? (
                        <FinishBadge finish={confirmedFinish} className="ml-0 min-w-[2.4rem]" />
                      ) : null}
                    </div>
                  </div>
                  {/* 中段: 勝率・期待値・スコア・スピード指数・脚質。馬名の行とは別段 */}
                  <div className="flex flex-wrap items-center gap-0.5">
                    {aiHorse && !horse.scratched ? (
                      <span className="inline-flex h-4 shrink-0 items-center rounded bg-[#ECFDF5] px-1 text-[10px] font-bold leading-none whitespace-nowrap text-[#14532D] tabular-nums ring-1 ring-[#86EFAC]">
                        勝率{(aiHorse.aiWinProb * 100).toFixed(1)}%
                      </span>
                    ) : null}
                    <ExpectedRoiBadge roi={displayedRoi} className="inline-flex h-4 shrink-0 items-center px-1 py-0 leading-none" />
                    <Badge className={cn("h-4 shrink-0 px-1 text-[10px] leading-none whitespace-nowrap", RANK_CLASS[evaluation.rank])}>
                      {evaluation.rank} {horse.scratched ? "－" : `${evaluation.score}点`}
                    </Badge>
                    {!horse.scratched ? (() => {
                      const spVal = resolveDisplaySpeedIndex(horse, evaluation, statBoard)
                      const baseVal = statBoard?.baseline.value ?? null
                      const isOverBaseline = spVal !== null && baseVal !== null && spVal >= baseVal
                      return (
                        <span
                          className={cn(
                            "inline-flex h-4 shrink-0 items-center rounded px-1 text-[10px] font-bold leading-none whitespace-nowrap tabular-nums ring-1",
                            isOverBaseline
                              ? "bg-[#FDF6E7] text-[#975A16] ring-[#B7791F]/50"
                              : spVal !== null
                                ? "bg-[#F8FAFC] text-[#334155] ring-[#CBD5E1]"
                                : "bg-[#F8FAFC] text-[#64748B] ring-[#CBD5E1]"
                          )}
                        >
                          指数 {spVal !== null ? spVal : "－"}
                        </span>
                      )
                    })() : null}
                    <span
                      className={cn(
                        "inline-flex h-4 shrink-0 items-center rounded px-1 text-[10px] font-bold leading-none whitespace-nowrap ring-1",
                        runningStyleLabel === "－"
                          ? "bg-[#F8FAFC] text-[#64748B] ring-[#CBD5E1]"
                          : "bg-[#F8FAFC] text-[#334155] ring-[#CBD5E1]"
                      )}
                    >
                      {runningStyleLabel}
                    </span>
                    <span
                      className={cn(
                        "inline-flex h-4 shrink-0 items-center rounded px-1 text-[10px] font-bold leading-none whitespace-nowrap tabular-nums ring-1",
                        beatsCourseBaseline(horse.bestCourseTimeSec, raceBaselineSec)
                          ? "bg-[#ECFDF5] text-[#14532D] ring-[#B7791F]"
                          : "bg-[#F8FAFC] text-[#334155] ring-[#CBD5E1]"
                      )}
                    >
                      タイム {heldTimeLabel(horse.bestCourseTimeSec)}
                    </span>
                  </div>

                  {/* 2行目: 性齢 / 馬体重(増減) / 騎手名(斤量) */}
                  {watchedEntry && watchedEntry.memo ? (
                    <p className="truncate rounded-md border border-[#B7791F]/40 bg-[#FDF6E7] px-2 py-0.5 text-[11px] leading-4 font-semibold text-[#975A16]">
                      [注目] {watchedEntry.memo}
                    </p>
                  ) : null}
                  <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-4 text-[#4A5568]">
                    <span>{horse.sex}{horse.age}</span>
                    <span aria-hidden className="text-[#CBD5CE]">／</span>
                    <span className="tabular-nums">{formatMobileBodyWeight(horse.bodyWeight, horse.bodyWeightDiff, horse.scratched)}</span>
                    <span aria-hidden className="text-[#CBD5CE]">／</span>
                    <span className="inline-flex items-center gap-0.5">
                      <button
                        type="button"
                        className="font-bold text-[#B7791F] underline decoration-[#B7791F]/60 underline-offset-2"
                        aria-label={`${horse.jockey}の騎手別データ`}
                        onClick={(event) => {
                          event.stopPropagation()
                          const name = horse.jockey.trim()
                          if (!name) return
                          setListJockeyCourse(raceCourseKey)
                          setListJockey(name)
                        }}
                      >
                        {horse.jockey}
                      </button>
                      <span className="tabular-nums">({formatImpostKg(horse.impost, true)})</span>
                    </span>
                  </p>

                  {/* 3行目: 回収率・地雷回避直結の精鋭バッジのみ表示 */}
                  <div className="flex min-w-0 flex-wrap items-center gap-1 empty:hidden">
                      {(() => {
                        const coldCnt = recoveryHitCount(evaluation)
                        const hotCnt = modalHotHitCount(evaluation)
                        const rescueCtx = buildCautionRescueContext(evaluation)
                        const isDangerPop = isDangerPopularHorse(displayPopularity, coldCnt, hasJockeyGateDanger, displayWinOdds, rescueCtx)
                        const isCaution2Rescued = !isDangerPop && isPopularCaution2Rescued(coldCnt, hasJockeyGateDanger, displayWinOdds, displayPopularity, rescueCtx)
                        const isMinefield = !isDangerPop && isModalMinefield(coldCnt, rescueCtx)
                        const isHotCluster = isModalHotCluster(hotCnt, coldCnt)
                        const pedTurf = evaluation.pedigreeTurf
                        const systemMark = isDataPassRace ? "" : (aiMarkByNumber[hKey] ?? "")
                        const isPedSuperHole = isPedigreeTurfSuperHole(
                          pedTurf,
                          { popularity: displayPopularity, winOdds: displayWinOdds },
                          evaluation.modal15?.pureScore ?? evaluation.scoreBreakdown?.modal15Points ?? 0,
                          mark === "▲" || mark === "☆"
                        )
                        const pedBadgeText =
                          !horse.scratched && race.meetingDate < LIVE_LEGACY_PEDIGREE_UI_CUTOFF
                            ? formatPedigreeTurfBadge(pedTurf, isPedSuperHole)
                            : ""
                        // 柱5：廃止特注バッジ5種はUI出力を完全停止（存続30項目のみ表示）
                        const firstTimeTreasure = evaluation.firstTimeTreasure
                        const firstTimeBadgeText = null as string | null
                        const speedIndexTreasure = evaluation.speedIndexTreasure
                        const speedIndexBadgeText = null as string | null
                        const heavyTurfPci = evaluation.heavyTurfPci
                        const heavyTurfPciBadge = null as ReturnType<typeof formatHeavyTurfPciBadge>
                        const paceTreasureBadge = null as ReturnType<typeof formatPaceTreasureBadge>
                        const reboundBadge = formatReboundFrontRunnerBadge(
                          evaluation.reboundFrontRunner,
                          { popularity: displayPopularity, winOdds: displayWinOdds, scratched: horse.scratched },
                          isDangerPop
                        )
                        const gradedPaceBadge = formatGradedPaceTreasureBadge({
                          summary: evaluation.gradedPaceTreasure,
                          horse: {
                            number: horse.number,
                            popularity: displayPopularity,
                            winOdds: displayWinOdds,
                            scratched: horse.scratched,
                          },
                          peers: effectivePeers,
                          aiWinProb: aiHorse?.aiWinProb,
                          expectedRoi: displayedRoi,
                        })
                        const dirtOuterBadge = formatDirtOuterDebutBadge({
                          summary: evaluation.dirtOuterDebut,
                          horse: { winOdds: displayWinOdds, scratched: horse.scratched },
                          aiWinProb: aiHorse?.aiWinProb,
                          expectedRoi: displayedRoi,
                          isDangerPopular: isDangerPop,
                          isMinefield,
                        })
                        const cushionPed = evaluation.cushionPedigree
                        const cushionBadge = null as ReturnType<typeof formatCushionPedigreeBadge>
                        void firstTimeTreasure
                        void speedIndexTreasure
                        void heavyTurfPci
                        void cushionPed
                        const isDangerPopRescued = isDangerPop && RESCUED_TOP_MARKS.has(systemMark)
                        return (
                          <>
                            {isDangerPop ? (
                              <span
                                className={
                                  isDangerPopRescued
                                    ? "rounded-full border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] leading-tight font-semibold text-slate-700"
                                    : "rounded-full bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] leading-tight font-bold text-[#991B1B] ring-1 ring-[#FCA5A5]"
                                }
                              >
                                {isDangerPopRescued
                                  ? coldCnt >= 2
                                    ? `注意${coldCnt}軸（実力救済）`
                                    : "騎手枠脚質注意（実力救済）"
                                  : formatModalDangerPopularBadge(coldCnt, hasJockeyGateDanger)}
                              </span>
                            ) : null}
                            {isCaution2Rescued ? (
                              <span className="rounded-full bg-[#FFFBEB] px-1.5 py-0.5 text-[10px] leading-tight font-semibold text-[#92400E] ring-1 ring-[#FCD34D]">
                                {formatModalCaution2RescuedBadge()}
                              </span>
                            ) : null}
                            {isMinefield ? (
                              <span className="rounded-full bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] leading-tight font-bold text-[#991B1B] ring-1 ring-[#FCA5A5]">
                                {formatModalMinefieldBadge(coldCnt)}
                              </span>
                            ) : null}
                            {cushionBadge && cushionBadge.tone === "mine" ? (
                              <span
                                title={
                                  cushionPed?.detailText
                                    ? `${cushionBadge.label}（クッション値${cushionPed.cushionValue?.toFixed(1) ?? "-"}）：${cushionPed.detailText}`
                                    : cushionBadge.label
                                }
                                className="rounded-full bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] leading-tight font-bold text-[#991B1B] ring-1 ring-[#FCA5A5]"
                              >
                                {cushionBadge.label}
                              </span>
                            ) : null}
                            {pedBadgeText ? (
                              <span
                                title={
                                  pedTurf && pedTurf.items.length > 0
                                    ? `芝・厳選血統6軸（独立フィルター）：${pedTurf.items.map((i) => i.label).join(" ／ ")}`
                                    : pedBadgeText
                                }
                                className="rounded-full bg-[#FDF6E7] px-1.5 py-0.5 text-[10px] leading-tight font-bold text-[#975A16] ring-1 ring-[#B7791F]"
                              >
                                {pedBadgeText}
                              </span>
                            ) : null}
                            {firstTimeBadgeText ? (
                              <span
                                title={firstTimeTreasure?.detailText ? `${firstTimeBadgeText}：${firstTimeTreasure.detailText}` : firstTimeBadgeText}
                                className="rounded-full bg-[#FDF6E7] px-1.5 py-0.5 text-[10px] leading-tight font-bold text-[#975A16] ring-1 ring-[#B7791F]"
                              >
                                {firstTimeBadgeText}
                              </span>
                            ) : null}
                            {speedIndexBadgeText ? (
                              <span
                                title={speedIndexTreasure?.detailText ? `${speedIndexBadgeText}：${speedIndexTreasure.detailText}` : speedIndexBadgeText}
                                className="rounded-full bg-[#FDF6E7] px-1.5 py-0.5 text-[10px] leading-tight font-bold text-[#975A16] ring-1 ring-[#B7791F]"
                              >
                                {speedIndexBadgeText}
                              </span>
                            ) : null}
                            {heavyTurfPciBadge ? (
                              <span
                                title={heavyTurfPci?.detailText ? `${heavyTurfPciBadge.label}：${heavyTurfPci.detailText}` : heavyTurfPciBadge.label}
                                className={cn(
                                  "rounded-full px-1.5 py-0.5 text-[10px] leading-tight font-bold ring-1",
                                  heavyTurfPciBadge.isSuperHole
                                    ? "bg-[#991B1B] text-[#FEF3C7] ring-[#B7791F]"
                                    : "bg-[#ECFDF5] text-[#14532D] ring-[#6EE7B7]"
                                )}
                              >
                                {heavyTurfPciBadge.label}
                              </span>
                            ) : null}
                            {paceTreasureBadge ? (
                              <span
                                title={`${paceTreasureBadge.label}：${paceTreasureBadge.detailText}`}
                                className={cn(
                                  "rounded-full px-1.5 py-0.5 text-[10px] leading-tight font-bold ring-1",
                                  paceTreasureBadge.isSuperHole
                                    ? "bg-[#991B1B] text-[#FEF3C7] ring-[#B7791F]"
                                    : "bg-[#ECFDF5] text-[#14532D] ring-[#6EE7B7]"
                                )}
                              >
                                {paceTreasureBadge.label}
                              </span>
                            ) : null}
                            {reboundBadge ? (
                              <span
                                title={`${reboundBadge.label}：${reboundBadge.detailText}`}
                                className={cn(
                                  "rounded-full px-1.5 py-0.5 text-[10px] leading-tight font-bold ring-1",
                                  reboundBadge.isSuperHole
                                    ? "bg-[#991B1B] text-[#FEF3C7] ring-[#B7791F]"
                                    : "bg-[#ECFDF5] text-[#14532D] ring-[#6EE7B7]"
                                )}
                              >
                                {reboundBadge.label}
                              </span>
                            ) : null}
                            {gradedPaceBadge ? (
                              <span
                                title={`${gradedPaceBadge.label}：${gradedPaceBadge.detailText}`}
                                className={cn(
                                  "rounded-full px-1.5 py-0.5 text-[10px] leading-tight font-bold ring-1",
                                  gradedPaceBadge.isSuperTreasure
                                    ? "bg-[#991B1B] text-[#FEF3C7] ring-[#B7791F]"
                                    : "bg-[#FDF6E7] text-[#975A16] ring-[#B7791F]"
                                )}
                              >
                                {gradedPaceBadge.label}
                              </span>
                            ) : null}
                            {dirtOuterBadge ? (
                              <span
                                title={`${dirtOuterBadge.label}：${dirtOuterBadge.detailText}`}
                                className="rounded-full bg-[#FDF6E7] px-1.5 py-0.5 text-[10px] leading-tight font-bold text-[#975A16] ring-1 ring-[#B7791F]"
                              >
                                {dirtOuterBadge.label}
                              </span>
                            ) : null}
                            {cushionBadge && cushionBadge.tone !== "mine" ? (
                              <span
                                title={
                                  cushionPed?.detailText
                                    ? `${cushionBadge.label}（クッション値${cushionPed.cushionValue?.toFixed(1) ?? "-"}）：${cushionPed.detailText}`
                                    : cushionBadge.label
                                }
                                className={cn(
                                  "rounded-full px-1.5 py-0.5 text-[10px] leading-tight font-bold ring-1",
                                  cushionBadge.tone === "strong"
                                    ? "bg-[#FDF6E7] text-[#975A16] ring-[#B7791F]"
                                    : "bg-[#FFF7ED] text-[#9A3412] ring-[#FDBA74]"
                                )}
                              >
                                {cushionBadge.label}
                              </span>
                            ) : null}
                            {isHotCluster || (jockeyBuyCounts[horse.jockey.trim()] ?? 0) > 0 ? (
                              <span
                                title={isHotCluster ? formatModalHotClusterBadge(hotCnt) : "狙い目"}
                                className="rounded-full bg-[#ECFDF5] px-1.5 py-0.5 text-[10px] leading-tight font-bold whitespace-nowrap text-[#14532D] ring-1 ring-[#86EFAC]"
                              >
                                狙い目
                              </span>
                            ) : null}
                          </>
                        )
                      })()}
                  </div>
                  </div>
                  {/* 最下段: 全頭で位置を揃える成績表・詳細の専用操作行 */}
                  <div className="flex items-center justify-end gap-2 border-t border-[#E2E8E4]/70 pt-1.5">
                    <button
                      type="button"
                      aria-label={`${horse.name}の成績表を開く`}
                      onClick={(event) => {
                        event.stopPropagation()
                        openCareerTable(horse)
                      }}
                      {...careerPrefetchProps(horse)}
                      className="inline-flex h-5 shrink-0 items-center rounded border border-[#1B4332] bg-white px-1.5 text-[10px] leading-none font-bold whitespace-nowrap text-[#1B4332]"
                    >
                      成績表
                    </button>
                    <span className="shrink-0 text-[11px] leading-none font-semibold whitespace-nowrap text-[#1B4332]">
                      詳細 →
                    </span>
                  </div>
                </div>
              </div>
            )
          })
          })()}
        </div>
        {/* デスクトップ表示: 標準PC画面幅（1280px〜）に全列が収まるコンパクトテーブル */}
        <div ref={tableScrollRef} className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[1080px] table-auto border-collapse text-left text-xs leading-tight">
            <thead className="border-b border-border bg-muted/50 text-[10px] tracking-wide text-muted-foreground">
              <tr>
                <th className={cn(headCell, "w-7 px-0.5 text-center")}>枠</th>
                <th className={cn(headCell, "w-7 px-0.5 text-center")}>馬番</th>
                <th className={cn(headCell, "w-8 px-0.5 text-center")}>印</th>
                <th className={cn(headCell, "w-[160px] max-w-[168px] px-1.5")}>馬名</th>
                <th className={cn(headCell, "w-9 text-center")}>
                  <span className="block">性齢</span>
                  <span className="block">脚質</span>
                </th>
                <th className={cn(headCell, "max-w-[78px]")}>騎手</th>
                <th className={cn(headCell)}>継続／間隔</th>
                <th className={cn(headCell, "text-right")}>斤量</th>
                <th className={cn(headCell, "text-right")}>馬体重</th>
                <th className={cn(headCell, "max-w-[66px]")}>調教師</th>
                <th className={cn(headCell, "max-w-[92px]")}>父馬</th>
                <th className={cn(headCell)}>前走／指数</th>
                <th className={cn(headCell)}>持ちタイム</th>
                <th className={cn(headCell, "text-right")}>
                  {lockStatus?.locked ? "人気／10分前オッズ（印固定）" : "人気／ライブオッズ"}
                </th>
                <th className={cn(headCell, "text-right")}>勝率</th>
                <th className={cn(headCell, "text-center")}>スコア／評価</th>
                <th className={cn(headCell)}>期待値／危険</th>
                <th className={cn(headCell, "w-14 text-center")}>詳細</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const effectivePeers = resolveEffectivePeers()
                return rows.map(({ horse, evaluation }) => {
                const hKey = horseIdentityKey(horse)
                const horsePreDraw = isPreDrawHorse(horse)
                const open = openKey === hKey
                const alerts = resolveHorseAlerts(horse)
                const watchedEntry = watchlist.get(horse.name)
                const confirmedFinish = horse.number > 0 ? (finishByNumber.get(horse.number) ?? null) : null
                const rowAi = aiLookup(horse)
                const rowOdds = resolveDisplayOdds(horse, rowAi)
                const hasRowOdds = rowOdds.winOdds > 0
                const rowRoi = displayedExpectedRoi(rowAi?.aiWinProb, rowOdds.winOdds)
                const rowStatBadges = statBoard ? statBadgesFor(statBoard, horse.number, horse.name) : []
                const rowHasJockeyGateDanger = resolveJockeyGateDanger(evaluation, rowStatBadges)
                return (
                  <Fragment key={hKey}>
                    <tr
                      className={cn("group cursor-pointer border-t border-border/80 transition-colors hover:bg-accent/40", horse.scratched && "opacity-45")}
                      onClick={() => setOpenKey(open ? null : hKey)}
                    >
                      <td className={cn(bodyCell, "w-7 px-0.5 text-center whitespace-nowrap")}>
                        <GateBadge gate={horsePreDraw ? 0 : horse.gate} />
                      </td>
                      <td className={cn(bodyCell, "w-7 px-0.5 text-center text-[11px] font-bold whitespace-nowrap tabular-nums text-[#1A202C]")}>
                        {horsePreDraw ? (
                          <span className="inline-flex rounded border border-[#B7791F]/40 bg-[#FDF6E7] px-0.5 py-0.5 text-[9px] leading-none font-bold text-[#975A16]">
                            未定
                          </span>
                        ) : (
                          horse.number
                        )}
                      </td>
                      <td className={cn(bodyCell, "w-8 px-0.5 text-center whitespace-nowrap")}>
                        <MarkButton
                          name={horse.name}
                          number={horse.number}
                          mark={raceMarks[hKey] ?? ""}
                          passMode={isDataPassRace}
                          onCycle={() => cycleHorseMark(hKey)}
                        />
                      </td>
                      <td data-sticky-edge className={cn(bodyCell, "w-[160px] max-w-[168px] px-1.5")}>
                        <div className="flex min-w-0 flex-col items-start gap-0.5">
                          <div className="flex max-w-full items-center gap-1 whitespace-nowrap">
                            <button
                              type="button"
                              title={watchedEntry ? "注目馬から解除" : "My注目馬に登録"}
                              aria-label={watchedEntry ? `${horse.name}を注目馬から解除` : `${horse.name}を注目馬に登録`}
                              aria-pressed={Boolean(watchedEntry)}
                              onClick={(event) => {
                                event.stopPropagation()
                                toggleWatchlistEntry(horse.name)
                              }}
                              className={cn(
                                "inline-flex h-4.5 min-w-4.5 shrink-0 cursor-pointer items-center justify-center rounded border px-0.5 text-[9px] leading-none transition-colors",
                                watchedEntry
                                  ? "border-[#B7791F] bg-[#FDF6E7] font-bold text-[#975A16]"
                                  : "border-[#DCE4DE] bg-[#F8F9F6] text-[#94A3B8] hover:border-[#B7791F]/50 hover:text-[#975A16]"
                              )}
                            >
                              注
                            </button>
                            <button
                              type="button"
                              title={horse.name}
                              className="inline-flex min-w-0 flex-1 items-center justify-between gap-1 text-left text-xs font-bold whitespace-nowrap text-[#1B4332] underline-offset-2 hover:underline"
                              aria-label={`${horse.name}の詳細データを開く`}
                              onClick={(event) => {
                                event.stopPropagation()
                                setDetailKey(hKey)
                              }}
                            >
                              <span className="inline-flex min-w-0 items-center">
                                {watchedEntry ? (
                                  <span className="mr-0.5 inline-flex shrink-0 items-center rounded border border-[#B7791F]/55 bg-[#FDF6E7] px-1 py-0.5 text-[9px] leading-none font-bold text-[#975A16]">
                                    [注目]
                                  </span>
                                ) : null}
                                <span className="truncate">{horse.name}</span>
                                {horse.scratched ? <span className="ml-0.5 shrink-0 text-[10px] font-normal text-rose-600">(取消)</span> : null}
                              </span>
                              {confirmedFinish !== null ? (
                                <FinishBadge finish={confirmedFinish} className="ml-0 min-w-[2.4rem]" />
                              ) : null}
                            </button>
                          </div>
                          {watchedEntry && watchedEntry.memo ? (
                            <span
                              title={watchedEntry.memo}
                              className="max-w-[154px] truncate rounded border border-[#B7791F]/40 bg-[#FDF6E7] px-1 py-0.5 text-[9px] leading-tight font-semibold text-[#975A16]"
                            >
                              {watchedEntry.memo}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className={cn(bodyCell, "w-9 text-center text-[11px] whitespace-nowrap text-[#4A5568]")}>
                        <div className="flex flex-col items-center leading-tight">
                          <span>{horse.sex}{horse.age}</span>
                          <span>{formatRunningStyleLabel(horse)}</span>
                        </div>
                      </td>
                      <td className={cn(bodyCell, "max-w-[78px] whitespace-nowrap")}>
                        <button
                          type="button"
                          title={horse.jockey}
                          className="block max-w-[70px] truncate text-left text-[11px] font-bold text-[#B7791F] underline decoration-[#B7791F]/60 underline-offset-2"
                          aria-label={`${horse.jockey}の騎手別データ`}
                          onClick={(event) => {
                            event.stopPropagation()
                            const name = horse.jockey.trim()
                            if (!name) return
                            setListJockeyCourse(raceCourseKey)
                            setListJockey(name)
                          }}
                        >
                          {horse.jockey}
                        </button>
                      </td>
                      <td className={cn(bodyCell, "whitespace-nowrap")}>
                        <div className="flex flex-col leading-tight">
                          <span className="text-[11px] font-medium whitespace-nowrap text-[#1A202C]">{rideDisplayLabel(horse)}</span>
                          <span className="text-[10px] whitespace-nowrap text-[#4A5568]">{horse.interval}</span>
                        </div>
                      </td>
                      <td className={cn(bodyCell, "text-right text-[11px] whitespace-nowrap tabular-nums text-[#1A202C]")}>
                        {formatImpostKg(horse.impost)}
                      </td>
                      <td className={cn(bodyCell, "text-right text-[11px] whitespace-nowrap tabular-nums text-[#1A202C]")}>
                        {horse.scratched ? "取消" : formatBodyWeight(horse.bodyWeight, horse.bodyWeightDiff)}
                      </td>
                      <td className={cn(bodyCell, "max-w-[66px] text-[11px] whitespace-nowrap text-[#4A5568]")}>
                        <span title={horse.trainer} className="block max-w-[58px] truncate">
                          {horse.trainer}
                        </span>
                      </td>
                      <td className={cn(bodyCell, "max-w-[92px] text-[11px] whitespace-nowrap text-[#4A5568]")}>
                        <span title={horse.sire} className="block max-w-[84px] truncate">
                          {horse.sire}
                        </span>
                      </td>
                      <td className={cn(bodyCell, "whitespace-nowrap tabular-nums")}>
                        <div className="flex flex-col leading-tight">
                          <span className="text-[11px] whitespace-nowrap text-[#1A202C]">
                            {horse.prevFinish === null ? "初出走" : `前走${horse.prevFinish}着`}
                          </span>
                          <span className="text-[10px] whitespace-nowrap text-[#4A5568]">
                            指数 {resolveDisplaySpeedIndex(horse, evaluation, statBoard) ?? "－"}
                          </span>
                        </div>
                      </td>
                      <td className={cn(bodyCell, "whitespace-nowrap")}>
                        <div className="flex flex-col items-start gap-0.5 leading-tight">
                          <span className="text-[11px] tabular-nums text-[#1A202C]">{formatBestTime(horse.bestCourseTimeSec, horse.bestCourseGoing)}</span>
                          {fastestTime !== null && horse.bestCourseTimeSec === fastestTime ? (
                            <Badge className="h-3.5 shrink-0 bg-[#f4e4b3] px-1 py-0 text-[9px] leading-none text-[#6d5316]">最速</Badge>
                          ) : null}
                        </div>
                      </td>
                      <td className={cn(bodyCell, "text-right whitespace-nowrap tabular-nums")}>
                        {horse.scratched ? (
                          <span className="text-[11px] font-semibold text-rose-600">取消</span>
                        ) : hasRowOdds ? (
                          <div className="flex flex-col items-end leading-tight">
                            <span className="text-[11px] font-semibold whitespace-nowrap text-[#975A16]">
                              {rowOdds.winOdds.toFixed(1)}倍
                            </span>
                            {rowOdds.popularity > 0 ? (
                              <span className="text-[10px] whitespace-nowrap text-[#4A5568]">
                                {rowOdds.popularity}番人気
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-[10px] text-muted-foreground">未確定</span>
                        )}
                      </td>
                      <td className={cn(bodyCell, "text-right whitespace-nowrap tabular-nums")}>
                        {rowAi && !horse.scratched ? (
                          <span className="inline-flex items-center rounded bg-[#ECFDF5] px-1 py-0.5 text-[10px] font-bold whitespace-nowrap text-[#14532D] ring-1 ring-[#86EFAC]">
                            {(rowAi.aiWinProb * 100).toFixed(1)}%
                          </span>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">－</span>
                        )}
                      </td>
                      <td className={cn(bodyCell, "text-center whitespace-nowrap tabular-nums")}>
                        {(() => {
                          const bd = evaluation.scoreBreakdown
                          const m15 = evaluation.modal15 ?? bd?.modal15
                          const m15Score = m15?.pureScore ?? bd?.modal15Points ?? 0
                          const plusSum = bd ? bd.plusItems.reduce((s, item) => s + item.points, 0) : 0
                          const minusSum = bd ? bd.minusItems.reduce((s, item) => s + item.points, 0) : 0
                          const tip = bd
                            ? [
                                `AI予測スコア: ${bd.total}点（基礎AI勝率点 ${bd.aiBasePoints ?? bd.basePoints}点 ＋ 環境＆適性補正 ${m15Score >= 0 ? `+${m15Score}` : m15Score}点）`,
                                ...(m15
                                  ? [
                                      `環境＆適性補正 合計点: ${m15.pureScore >= 0 ? `+${m15.pureScore}` : m15.pureScore}点（狙い目${m15.hotCount}件／注意${m15.coldCount}件）`,
                                      ...m15.items.map((i) => `${i.points > 0 ? `+${i.points}` : i.points}点：${i.label}`),
                                    ]
                                  : []),
                                ...(bd.courseProfileLabel ? [bd.courseProfileLabel] : []),
                                ...bd.plusItems.map((i) => `${i.label} +${i.points}点`),
                                ...bd.minusItems.map((i) => `${i.label} ${i.points}点`),
                              ].join(" ／ ")
                            : undefined
                          return (
                            <div className="inline-flex flex-col items-center justify-center gap-0.5 whitespace-nowrap" title={tip}>
                              <div className="inline-flex items-center justify-center gap-1 whitespace-nowrap">
                                <Badge className={cn("h-4.5 px-1 text-[10px] font-bold", RANK_CLASS[evaluation.rank])}>
                                  {evaluation.rank}
                                </Badge>
                                <span className="text-[11px] font-bold text-[#1A202C]">
                                  {horse.scratched ? "取消" : `${evaluation.score}点`}
                                </span>
                                {!horse.scratched ? (() => {
                                  const spVal = resolveDisplaySpeedIndex(horse, evaluation, statBoard)
                                  const baseVal = statBoard?.baseline.value ?? null
                                  const isOverBaseline = spVal !== null && baseVal !== null && spVal >= baseVal
                                  return (
                                    <span
                                      className={cn(
                                        "rounded px-1 py-0.5 text-[10px] font-bold whitespace-nowrap tabular-nums ring-1",
                                        isOverBaseline
                                          ? "bg-[#FDF6E7] text-[#975A16] ring-[#B7791F]/50"
                                          : spVal !== null
                                            ? "bg-[#F8FAFC] text-[#334155] ring-[#CBD5E1]"
                                            : "bg-[#F8FAFC] text-[#64748B] ring-[#CBD5E1]"
                                      )}
                                    >
                                      指数 {spVal !== null ? spVal : "－"}
                                    </span>
                                  )
                                })() : null}
                              </div>
                              {!horse.scratched && m15 && m15.validAxesCount > 0 ? (
                                <span
                                  className={cn(
                                    "rounded px-1 text-[9px] leading-tight font-bold",
                                    m15.pureScore >= 6
                                      ? "bg-[#ECFDF5] text-[#14532D] ring-1 ring-[#86EFAC]"
                                      : m15.pureScore <= -4
                                        ? "bg-[#FEF2F2] text-[#991B1B]"
                                        : "bg-[#F1F5F9] text-[#475569]"
                                  )}
                                >
                                  15軸 {m15.pureScore >= 0 ? `+${m15.pureScore}` : m15.pureScore}
                                </span>
                              ) : !horse.scratched && (plusSum > 0 || minusSum < 0) ? (
                                <span className="text-[9px] leading-none font-semibold">
                                  {plusSum > 0 ? <span className="text-[#15803D]">+{plusSum}</span> : null}
                                  {plusSum > 0 && minusSum < 0 ? <span className="mx-0.5 text-[#94A3B8]">／</span> : null}
                                  {minusSum < 0 ? <span className="text-[#B91C1C]">{minusSum}</span> : null}
                                </span>
                              ) : null}
                            </div>
                          )
                        })()}
                      </td>
                      <td className={cn(bodyCell, "whitespace-nowrap")}>
                        <div className="flex flex-col items-start gap-0.5">
                          <ExpectedRoiBadge roi={rowRoi} />
                          {(() => {
                            const coldCnt = recoveryHitCount(evaluation)
                            const hotCnt = modalHotHitCount(evaluation)
                            const rescueCtx = buildCautionRescueContext(evaluation)
                            const isDangerPop = isDangerPopularHorse(rowOdds.popularity, coldCnt, rowHasJockeyGateDanger, rowOdds.winOdds, rescueCtx)
                            const isCaution2Rescued = !isDangerPop && isPopularCaution2Rescued(coldCnt, rowHasJockeyGateDanger, rowOdds.winOdds, rowOdds.popularity, rescueCtx)
                            const isMinefield = !isDangerPop && isModalMinefield(coldCnt, rescueCtx)
                            const isHotCluster = isModalHotCluster(hotCnt, coldCnt)
                            const pedTurf = evaluation.pedigreeTurf
                            const rowMark = raceMarks[hKey] ?? ""
                            const systemMark = isDataPassRace ? "" : (aiMarkByNumber[hKey] ?? "")
                            const isPedSuperHole = isPedigreeTurfSuperHole(
                              pedTurf,
                              { popularity: rowOdds.popularity, winOdds: rowOdds.winOdds },
                              evaluation.modal15?.pureScore ?? evaluation.scoreBreakdown?.modal15Points ?? 0,
                              rowMark === "▲" || rowMark === "☆"
                            )
                            const pedBadgeText =
                          !horse.scratched && race.meetingDate < LIVE_LEGACY_PEDIGREE_UI_CUTOFF
                            ? formatPedigreeTurfBadge(pedTurf, isPedSuperHole)
                            : ""
                            // 柱5：廃止特注バッジ5種はUI出力を完全停止（存続30項目のみ表示）
                            const firstTimeTreasure = evaluation.firstTimeTreasure
                            const firstTimeBadgeText = null as string | null
                            const speedIndexTreasure = evaluation.speedIndexTreasure
                            const speedIndexBadgeText = null as string | null
                            const heavyTurfPci = evaluation.heavyTurfPci
                            const heavyTurfPciBadge = null as ReturnType<typeof formatHeavyTurfPciBadge>
                            const paceTreasureBadge = null as ReturnType<typeof formatPaceTreasureBadge>
                            const reboundBadge = formatReboundFrontRunnerBadge(
                              evaluation.reboundFrontRunner,
                              { popularity: rowOdds.popularity, winOdds: rowOdds.winOdds, scratched: horse.scratched },
                              isDangerPop
                            )
                            const gradedPaceBadge = formatGradedPaceTreasureBadge({
                              summary: evaluation.gradedPaceTreasure,
                              horse: {
                                number: horse.number,
                                popularity: rowOdds.popularity,
                                winOdds: rowOdds.winOdds,
                                scratched: horse.scratched,
                              },
                              peers: effectivePeers,
                              aiWinProb: rowAi?.aiWinProb,
                              expectedRoi: rowRoi,
                            })
                            const dirtOuterBadge = formatDirtOuterDebutBadge({
                              summary: evaluation.dirtOuterDebut,
                              horse: { winOdds: rowOdds.winOdds, scratched: horse.scratched },
                              aiWinProb: rowAi?.aiWinProb,
                              expectedRoi: rowRoi,
                              isDangerPopular: isDangerPop,
                              isMinefield,
                            })
                            const cushionPed = evaluation.cushionPedigree
                            const cushionBadge = null as ReturnType<typeof formatCushionPedigreeBadge>
                            void firstTimeTreasure
                            void speedIndexTreasure
                            void heavyTurfPci
                            void cushionPed
                            const isDangerPopRescued = isDangerPop && RESCUED_TOP_MARKS.has(systemMark)
                            return (
                              <>
                                {isDangerPop ? (
                                  <span
                                    data-reason-tag
                                    className={
                                      isDangerPopRescued
                                        ? "rounded-full border border-slate-300 bg-slate-100 px-1 py-0.5 text-[9px] leading-tight font-semibold whitespace-nowrap text-slate-700"
                                        : "rounded-full bg-[#FEF2F2] px-1 py-0.5 text-[9px] leading-tight font-bold whitespace-nowrap text-[#991B1B] ring-1 ring-[#FCA5A5]"
                                    }
                                  >
                                    {isDangerPopRescued
                                      ? coldCnt >= 2
                                        ? `注意${coldCnt}軸（実力救済）`
                                        : "騎手枠脚質注意（実力救済）"
                                      : formatModalDangerPopularBadge(coldCnt, rowHasJockeyGateDanger)}
                                  </span>
                                ) : null}
                                {isCaution2Rescued ? (
                                  <span data-reason-tag className="rounded-full bg-[#FFFBEB] px-1 py-0.5 text-[9px] leading-tight font-semibold whitespace-nowrap text-[#92400E] ring-1 ring-[#FCD34D]">
                                    {formatModalCaution2RescuedBadge()}
                                  </span>
                                ) : null}
                                {isMinefield ? (
                                  <span data-reason-tag className="rounded-full bg-[#FEF2F2] px-1 py-0.5 text-[9px] leading-tight font-bold whitespace-nowrap text-[#991B1B] ring-1 ring-[#FCA5A5]">
                                    {formatModalMinefieldBadge(coldCnt)}
                                  </span>
                                ) : null}
                                {cushionBadge && cushionBadge.tone === "mine" ? (
                                  <span
                                    data-reason-tag
                                    title={
                                      cushionPed?.detailText
                                        ? `${cushionBadge.label}（クッション値${cushionPed.cushionValue?.toFixed(1) ?? "-"}）：${cushionPed.detailText}`
                                        : cushionBadge.label
                                    }
                                    className="rounded-full bg-[#FEF2F2] px-1 py-0.5 text-[9px] leading-tight font-bold whitespace-nowrap text-[#991B1B] ring-1 ring-[#FCA5A5]"
                                  >
                                    {cushionBadge.label}
                                  </span>
                                ) : null}
                                {pedBadgeText ? (
                                  <span
                                    data-reason-tag
                                    title={
                                      pedTurf && pedTurf.items.length > 0
                                        ? `芝・厳選血統6軸（独立フィルター）：${pedTurf.items.map((i) => i.label).join(" ／ ")}`
                                        : pedBadgeText
                                    }
                                    className="rounded-full bg-[#FDF6E7] px-1 py-0.5 text-[9px] leading-tight font-bold whitespace-nowrap text-[#975A16] ring-1 ring-[#B7791F]"
                                  >
                                    {pedBadgeText}
                                  </span>
                                ) : null}
                                {firstTimeBadgeText ? (
                                  <span
                                    data-reason-tag
                                    title={
                                      firstTimeTreasure?.detailText
                                        ? `${firstTimeBadgeText}：${firstTimeTreasure.detailText}`
                                        : firstTimeBadgeText
                                    }
                                    className="rounded-full bg-[#FDF6E7] px-1 py-0.5 text-[9px] leading-tight font-bold whitespace-nowrap text-[#975A16] ring-1 ring-[#B7791F]"
                                  >
                                    {firstTimeBadgeText}
                                  </span>
                                ) : null}
                                {speedIndexBadgeText ? (
                                  <span
                                    data-reason-tag
                                    title={
                                      speedIndexTreasure?.detailText
                                        ? `${speedIndexBadgeText}：${speedIndexTreasure.detailText}`
                                        : speedIndexBadgeText
                                    }
                                    className="rounded-full bg-[#FDF6E7] px-1 py-0.5 text-[9px] leading-tight font-bold whitespace-nowrap text-[#975A16] ring-1 ring-[#B7791F]"
                                  >
                                    {speedIndexBadgeText}
                                  </span>
                                ) : null}
                                {heavyTurfPciBadge ? (
                                  <span
                                    data-reason-tag
                                    title={
                                      heavyTurfPci?.detailText
                                        ? `${heavyTurfPciBadge.label}：${heavyTurfPci.detailText}`
                                        : heavyTurfPciBadge.label
                                    }
                                    className={cn(
                                      "rounded-full px-1 py-0.5 text-[9px] leading-tight font-bold whitespace-nowrap ring-1",
                                      heavyTurfPciBadge.isSuperHole
                                        ? "bg-[#991B1B] text-[#FEF3C7] ring-[#B7791F]"
                                        : "bg-[#ECFDF5] text-[#14532D] ring-[#6EE7B7]"
                                    )}
                                  >
                                    {heavyTurfPciBadge.label}
                                  </span>
                                ) : null}
                                {paceTreasureBadge ? (
                                  <span
                                    data-reason-tag
                                    title={`${paceTreasureBadge.label}：${paceTreasureBadge.detailText}`}
                                    className={cn(
                                      "rounded-full px-1 py-0.5 text-[9px] leading-tight font-bold whitespace-nowrap ring-1",
                                      paceTreasureBadge.isSuperHole
                                        ? "bg-[#991B1B] text-[#FEF3C7] ring-[#B7791F]"
                                        : "bg-[#ECFDF5] text-[#14532D] ring-[#6EE7B7]"
                                    )}
                                  >
                                    {paceTreasureBadge.label}
                                  </span>
                                ) : null}
                                {reboundBadge ? (
                                  <span
                                    data-reason-tag
                                    title={`${reboundBadge.label}：${reboundBadge.detailText}`}
                                    className={cn(
                                      "rounded-full px-1 py-0.5 text-[9px] leading-tight font-bold whitespace-nowrap ring-1",
                                      reboundBadge.isSuperHole
                                        ? "bg-[#991B1B] text-[#FEF3C7] ring-[#B7791F]"
                                        : "bg-[#ECFDF5] text-[#14532D] ring-[#6EE7B7]"
                                    )}
                                  >
                                    {reboundBadge.label}
                                  </span>
                                ) : null}
                                {gradedPaceBadge ? (
                                  <span
                                    data-reason-tag
                                    title={`${gradedPaceBadge.label}：${gradedPaceBadge.detailText}`}
                                    className={cn(
                                      "rounded-full px-1 py-0.5 text-[9px] leading-tight font-bold whitespace-nowrap ring-1",
                                      gradedPaceBadge.isSuperTreasure
                                        ? "bg-[#991B1B] text-[#FEF3C7] ring-[#B7791F]"
                                        : "bg-[#FDF6E7] text-[#975A16] ring-[#B7791F]"
                                    )}
                                  >
                                    {gradedPaceBadge.label}
                                  </span>
                                ) : null}
                                {dirtOuterBadge ? (
                                  <span
                                    data-reason-tag
                                    title={`${dirtOuterBadge.label}：${dirtOuterBadge.detailText}`}
                                    className="rounded-full bg-[#FDF6E7] px-1 py-0.5 text-[9px] leading-tight font-bold whitespace-nowrap text-[#975A16] ring-1 ring-[#B7791F]"
                                  >
                                    {dirtOuterBadge.label}
                                  </span>
                                ) : null}
                                {cushionBadge && cushionBadge.tone !== "mine" ? (
                                  <span
                                    data-reason-tag
                                    title={
                                      cushionPed?.detailText
                                        ? `${cushionBadge.label}（クッション値${cushionPed.cushionValue?.toFixed(1) ?? "-"}）：${cushionPed.detailText}`
                                        : cushionBadge.label
                                    }
                                    className={cn(
                                      "rounded-full px-1 py-0.5 text-[9px] leading-tight font-bold whitespace-nowrap ring-1",
                                      cushionBadge.tone === "strong"
                                        ? "bg-[#FDF6E7] text-[#975A16] ring-[#B7791F]"
                                        : "bg-[#FFF7ED] text-[#9A3412] ring-[#FDBA74]"
                                    )}
                                  >
                                    {cushionBadge.label}
                                  </span>
                                ) : null}
                                {isHotCluster || (jockeyBuyCounts[horse.jockey.trim()] ?? 0) > 0 ? (
                                  <span
                                    data-reason-tag
                                    title={isHotCluster ? formatModalHotClusterBadge(hotCnt) : "狙い目"}
                                    className="rounded-full bg-[#ECFDF5] px-1 py-0.5 text-[9px] leading-tight font-bold whitespace-nowrap text-[#14532D] ring-1 ring-[#86EFAC]"
                                  >
                                    狙い目
                                  </span>
                                ) : null}
                              </>
                            )
                          })()}
                        </div>
                      </td>
                      <td className={cn(bodyCell, "w-14 px-0.5 text-center whitespace-nowrap")}>
                        <div className="flex flex-col items-center gap-1">
                          <button
                            type="button"
                            aria-label={`${horse.name}の詳細データを開く`}
                            onClick={(event) => {
                              event.stopPropagation()
                              setDetailKey(hKey)
                            }}
                            className="inline-flex h-6 cursor-pointer items-center justify-center rounded border border-[#DCE4DE] bg-[#F8F9F6] px-2 text-[10px] font-bold whitespace-nowrap text-[#1B4332] transition-colors hover:border-[#B7791F]/60 hover:bg-[#FDF6E7]"
                          >
                            詳細
                          </button>
                          <button
                            type="button"
                            aria-label={`${horse.name}の成績表を開く`}
                            onClick={(event) => {
                              event.stopPropagation()
                              openCareerTable(horse)
                            }}
                            {...careerPrefetchProps(horse)}
                            className="inline-flex h-6 cursor-pointer items-center justify-center rounded border border-[#1B4332] bg-white px-1.5 text-[10px] font-bold whitespace-nowrap text-[#1B4332] transition-colors hover:bg-[#E7EFEA]"
                          >
                            成績表
                          </button>
                        </div>
                      </td>
                    </tr>
                    {open ? (
                      <tr className="border-t bg-muted/30">
                        <td colSpan={18} className="px-3 py-3">
                          {alerts.length > 0 ? (
                            <div className="mb-2.5 flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold text-[#1B4332]">データアラート:</span>
                              {alerts.map((badge, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  title={badge.detail}
                                  onClick={(event) => {
                                    event.stopPropagation()
                                    if (badge.target === "jockey" && horse.jockey) {
                                      onOpenJockey?.(horse.jockey)
                                    } else if (badge.target === "course" && race) {
                                      onOpenCourse?.({ venue: race.venue, surface: race.surface, distance: race.distance })
                                    }
                                  }}
                                  className={cn(
                                    "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold ring-1 transition-all hover:scale-105 cursor-pointer",
                                    badge.type === "buy"
                                      ? "bg-[#ECFDF5] text-[#14532D] ring-[#86EFAC] hover:bg-[#DCFCE7]"
                                      : "bg-[#FFFBEB] text-[#92400E] ring-[#FCD34D] hover:bg-[#FEF3C7]"
                                  )}
                                >
                                  <span>{badge.text}</span>
                                  <span className="text-xs font-normal opacity-85">({badge.detail})</span>
                                  <span className="underline decoration-1 underline-offset-2">
                                    {badge.target === "jockey" ? "騎手別データ →" : "コース別データ →"}
                                  </span>
                                </button>
                              ))}
                            </div>
                          ) : null}
                          <div className="mb-2 flex flex-wrap gap-2 text-xs">
                            <span className="rounded-xl bg-card px-3 py-2 ring-1 ring-foreground/8">
                              {rideDisplayLabel(horse) === "リターン"
                                ? "リターン騎乗"
                                : rideDisplayLabel(horse) === "テン乗り"
                                  ? "テン乗り"
                                  : `継続 ${rideDisplayLabel(horse)}`}
                            </span>
                            <span className="rounded-xl bg-card px-3 py-2 ring-1 ring-foreground/8">
                              間隔 {horse.interval}
                            </span>
                            <span className="rounded-xl bg-card px-3 py-2 ring-1 ring-foreground/8">
                              前走スピード指数 {resolveDisplaySpeedIndex(horse, evaluation, statBoard) ?? "—"}
                            </span>
                            <span className="rounded-xl bg-card px-3 py-2 ring-1 ring-foreground/8">
                              同コース持ちタイム {formatBestTime(horse.bestCourseTimeSec, horse.bestCourseGoing)}
                              {fastestTime !== null && horse.bestCourseTimeSec === fastestTime ? " · 最速" : ""}
                            </span>
                            <span className="rounded-xl bg-card px-3 py-2 ring-1 ring-foreground/8">
                              前走着差 {horse.prevMarginLabel ?? "—"}
                              {isCloseLoss(horse.prevFinish, horse.prevMarginSec) ? " · 巻き返し注目" : ""}
                            </span>
                            <span className="inline-flex items-center gap-2 rounded-xl bg-card px-3 py-2 ring-1 ring-foreground/8">
                              期待値
                              <ExpectedRoiBadge roi={rowRoi} />
                            </span>
                          </div>
                          {!horse.scratched && evaluation.scoreBreakdown ? (
                            <div className="mb-2.5 rounded-xl border border-[#DCE4DE] bg-white px-3 py-2.5 text-xs">
                              {(() => {
                                const bd = evaluation.scoreBreakdown!
                                const m15 = evaluation.modal15 ?? bd.modal15
                                const m15Pts = m15?.pureScore ?? bd.modal15Points ?? 0
                                return (
                                  <div className="space-y-1.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-bold text-[#1B4332]">
                                        AI予測スコア：{bd.total}点（基礎AI勝率点 {bd.aiBasePoints ?? bd.basePoints}点 ＋ 環境＆適性補正 {m15Pts >= 0 ? `+${m15Pts}` : m15Pts}点）
                                      </span>
                                      <span className="font-bold tabular-nums text-[#14532D]">
                                        環境＆適性補正 合計点：{m15Pts >= 0 ? `+${m15Pts}点` : `${m15Pts}点`}（狙い目100%+該当数 {m15?.hotCount ?? 0}件 ／ 注意50%-該当数 {m15?.coldCount ?? 0}件）
                                      </span>
                                    </div>
                                    {m15 && m15.items.length > 0 ? (
                                      <div className="flex flex-wrap gap-1.5">
                                        {m15.items.map((item, idx) => (
                                          <span
                                            key={`${item.axis}-${idx}`}
                                            className={cn(
                                              "inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold",
                                              item.kind === "hot"
                                                ? "bg-[#ECFDF5] text-[#14532D] ring-1 ring-[#BBF7D0]"
                                                : "bg-[#FEF2F2] text-[#991B1B] ring-1 ring-[#FECACA]"
                                            )}
                                          >
                                            {item.points > 0 ? `+${item.points}点` : `${item.points}点`}：{item.label}
                                          </span>
                                        ))}
                                      </div>
                                    ) : (
                                      <p className="text-[11px] text-[#4A5568]">モーダル15軸：10〜15走以上の該当軸なし（0点）</p>
                                    )}
                                  </div>
                                )
                              })()}
                            </div>
                          ) : null}
                          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                            {[evaluation.blood, evaluation.jockey, evaluation.course, evaluation.rotation].map((item) => (
                              <div key={item.label} className="rounded-xl bg-card px-3 py-2 ring-1 ring-foreground/8">
                                <p className="flex items-baseline justify-between gap-2 text-xs font-semibold text-[#1B4332]">
                                  {item.label}
                                  <span className="tabular-nums text-[#975A16]">{item.score}</span>
                                </p>
                                <p className="mt-1 text-sm leading-relaxed text-[#4A5568]">{item.note}</p>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                )
              })
              })()}
            </tbody>
          </table>
        </div>
      </div>
      ) : null}

      {race ? (
        <StatPlanPanel
          board={displayedStatBoard}
          loading={!displayedStatBoard && !statFailedRaceIds.has(race.id) && !currentAnalysis?.forecast}
          failed={!displayedStatBoard && statFailedRaceIds.has(race.id)}
          onRetry={() => {
            statRetryCountRef.current.delete(race.id)
            statFetchStartedRef.current.delete(race.id)
            fullRaceFetchStartedRef.current.delete(race.id)
            startStatBoardFetch(race.id)
            startFullRaceFetch(race.id, Boolean(currentAnalysis?.lockStatus.locked))
          }}
          gradeLabel={gradeInfo?.label ?? null}
          lockStatus={lockStatus}
          raceDate={race.meetingDate}
        />
      ) : null}

      {race && forecast ? (
        <RaceForecastPanel
          key={`forecast-${race.id}`}
          forecast={forecast}
          lockStatus={lockStatus}
          preDraw={preDraw}
          horses={race.horses}
          lockedOddsByNumber={lockedOddsByNumber}
          isDataPassRace={isDataPassRace}
          passReason={dataPassReason}
          snsSource={gradedSnsSource}
        />
      ) : null}
      {headerSnsModal && gradedSnsSource ? (
        <GradedSnsModal
          source={gradedSnsSource}
          initialMode={headerSnsModal.mode}
          scope={headerSnsModal.scope}
          onClose={() => setHeaderSnsModal(null)}
        />
      ) : null}
      {battleSnsModal && battleSnsSource ? (
        <BattleSnsModal
          source={battleSnsSource}
          initialMode={battleSnsModal.mode}
          scope={battleSnsModal.scope}
          onClose={() => setBattleSnsModal(null)}
        />
      ) : null}
      {race ? (
        <ConfirmedPayouts
          tickets={race.payouts}
          results={race.results}
          horses={race.horses}
          forecast={forecast}
          userMarks={hasCustomMarks ? customRaceMarks : {}}
          isDataPassRace={isDataPassRace}
        />
      ) : null}
      {race && gradedSnsSource && Boolean((race.payouts?.length ?? 0) > 0 || (race.results?.length ?? 0) > 0) ? (
        <section
          aria-label="重賞結果報告"
          className="rounded-2xl border border-[#1B4332]/25 bg-white px-3.5 py-3.5 shadow-[0_2px_12px_rgba(27,67,50,0.06)] sm:px-5"
        >
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-1.5">
            <h3 className="text-xs font-bold tracking-[0.04em] text-[#1B4332] sm:text-sm">
              【重賞結果報告】SNS投稿・結果画像出力（{race.raceName}）
            </h3>
            <span className="text-[11px] font-semibold text-[#4A5568]">
              確定着順・払戻・AI印まとめ
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-label="重賞結果報告（Instagram）"
              onClick={() => setHeaderSnsModal({ mode: "instagram", scope: "result" })}
              className="inline-flex h-10 min-w-0 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-purple-600 via-pink-600 to-orange-500 px-2 text-xs font-bold whitespace-nowrap text-white shadow-xs transition hover:brightness-105"
            >
              <svg viewBox="0 0 24 24" aria-hidden className="h-3.5 w-3.5 shrink-0 fill-none stroke-current stroke-2">
                <rect x="3" y="3" width="18" height="18" rx="5" />
                <circle cx="12" cy="12" r="4" />
                <circle cx="17.5" cy="6.5" r="1" className="fill-current stroke-none" />
              </svg>
              <span>Instagram</span>
            </button>
            <button
              type="button"
              aria-label="重賞結果報告（X）"
              onClick={() => setHeaderSnsModal({ mode: "x", scope: "result" })}
              className="inline-flex h-10 min-w-0 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[#0F1419] px-2 text-xs font-bold whitespace-nowrap text-white shadow-xs transition hover:bg-black"
            >
              <svg viewBox="0 0 24 24" aria-hidden className="h-3.5 w-3.5 shrink-0 fill-current">
                <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.744l7.727-8.835L1.254 2.25H8.08l4.253 5.622L18.244 2.25zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
              </svg>
              <span>重賞結果報告</span>
            </button>
          </div>
        </section>
      ) : null}
      {race && battleSnsSource && battleRaceHasResult ? (
        <section
          aria-label="勝負レース結果SNS"
          className="rounded-2xl border border-[#1B4332]/25 bg-white px-3.5 py-3.5 shadow-[0_2px_12px_rgba(27,67,50,0.06)] sm:px-5"
        >
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-1.5">
            <h3 className="text-xs font-bold tracking-[0.04em] text-[#1B4332] sm:text-sm">
              【勝負レース結果】SNS投稿・結果画像（{race.raceName}）
            </h3>
            <span className="text-[11px] font-semibold text-[#4A5568]">払戻・収支・残高推移カード</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-label="勝負レース結果（Instagram）"
              onClick={() => setBattleSnsModal({ mode: "instagram", scope: "result" })}
              className="inline-flex h-10 min-w-0 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-purple-600 via-pink-600 to-orange-500 px-2 text-xs font-bold text-white shadow-xs hover:brightness-105"
            >
              Instagram
            </button>
            <button
              type="button"
              aria-label="勝負レース結果（X）"
              onClick={() => setBattleSnsModal({ mode: "x", scope: "result" })}
              className="inline-flex h-10 min-w-0 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[#0F1419] px-2 text-xs font-bold text-white shadow-xs hover:bg-black"
            >
              X 縦長
            </button>
          </div>
        </section>
      ) : null}
      {race ? (
        <div className="rounded-2xl border border-[#E2E8E4] bg-white p-3 shadow-[0_2px_12px_rgba(27,67,50,0.06)] sm:p-4">
          <RaceQuickNav
            races={meeting.races}
            currentNo={race.raceNo}
            onSelect={openRace}
            onPrefetch={prefetchRaceCard}
            label="レース番号（下部）"
          />
        </div>
      ) : null}
      {race && detailRow ? (() => {
        const detailHorseKey = horseIdentityKey(detailRow.horse)
        const detailAiHorse = aiLookup(detailRow.horse)
        const displayHorses = race.horses.map((horse) => {
          const odds = resolveDisplayOdds(horse, aiLookup(horse))
          const matchedRow = rows.find((row) => horseIdentityKey(row.horse) === horseIdentityKey(horse))
          const resolvedSpeed = matchedRow
            ? resolveDisplaySpeedIndex(horse, matchedRow.evaluation, statBoard)
            : horse.prevSpeedIndex
          const nextSpeed = resolvedSpeed ?? horse.prevSpeedIndex
          if (odds.winOdds === horse.winOdds && odds.popularity === horse.popularity && nextSpeed === horse.prevSpeedIndex) {
            return horse
          }
          return { ...horse, winOdds: odds.winOdds, popularity: odds.popularity, prevSpeedIndex: nextSpeed }
        })
        const displayDetailHorse = displayHorses.find((horse) => horseIdentityKey(horse) === detailHorseKey) ?? detailRow.horse
        const displayRace = { ...race, horses: displayHorses }
        return (
          <HorseDetailModal
            race={displayRace}
            horse={displayDetailHorse}
            evaluation={detailRow.evaluation}
            aiHorse={detailAiHorse}
            aiPrediction={currentAiBundle}
            alerts={resolveHorseAlerts(detailRow.horse)}
            statBadges={statBoard ? statBadgesFor(statBoard, detailRow.horse.number, detailRow.horse.name) : []}
            hasPopularity={hasPopularity}
            fastestTime={fastestTime}
            mark={raceMarks[detailHorseKey] ?? ""}
            systemMark={isDataPassRace ? "" : (aiMarkByNumber[detailHorseKey] ?? "")}
            onCycleMark={() => cycleHorseMark(detailHorseKey)}
            onClose={() => setDetailKey(null)}
            onOpenJockey={onOpenJockey}
            onOpenCourse={onOpenCourse}
          />
        )
      })() : null}
      {careerTarget ? (
        <CareerTableModal
          horseName={careerTarget.name}
          sex={careerTarget.sex}
          age={careerTarget.age}
          through={careerTarget.through}
          marginHint={careerTarget.marginHint}
          onClose={() => setCareerTarget(null)}
        />
      ) : null}
      {listJockey ? (
        <ModalFrame
          labelledBy="race-list-jockey-title"
          onClose={() => {
            setListJockey(null)
            setListJockeyCourse("")
          }}
          zClassName="z-[60]"
          panelClassName="md:w-[95vw] md:max-w-6xl border border-[#E2E8E4] bg-[#F8F9F6] text-[#1A202C] shadow-2xl"
        >
          <div className={cn(modalHeaderClass, "flex items-start justify-between gap-3 border-b border-[#E2E8E4] bg-white px-4 py-3 sm:px-5")}>
            <div className="min-w-0">
              <p className="text-[11px] font-bold tracking-wide text-[#B7791F]">騎手別データ</p>
              <h3 id="race-list-jockey-title" className="truncate font-heading text-lg font-bold text-[#1B4332]">
                {listJockey}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setListJockey(null)
                setListJockeyCourse("")
              }}
              aria-label="騎手データを閉じる"
              className="shrink-0 cursor-pointer rounded-lg border border-[#DCE4DE] bg-[#F4F6F3] px-3 py-1.5 text-xs font-bold text-[#1B4332] hover:bg-[#E7EFEA]"
            >
              × 閉じる
            </button>
          </div>
          <div className={cn(modalBodyClass, "p-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5 [&_.top-11]:static")}>
            <JockeyLab
              name={listJockey}
              courseKey={listJockeyCourse}
              onName={(next) => {
                setListJockeyCourse("")
                setListJockey(next)
              }}
              onCourse={setListJockeyCourse}
            />
          </div>
        </ModalFrame>
      ) : null}
      {watchlistOpen ? (
        <WatchlistModal
          entries={watchlist.list}
          races={races}
          onSelectRace={(id) => openRace(id)}
          onClose={() => setWatchlistOpen(false)}
        />
      ) : null}
    </section>
  )
}

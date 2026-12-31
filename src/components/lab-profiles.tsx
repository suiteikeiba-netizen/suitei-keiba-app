"use client"

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { NameSuggest } from "@/components/name-suggest"
import { cachedJson } from "@/lib/client-cache"
import { COURSE_CATALOG, courseLabel, isKnownVenue, surfaceShort } from "@/lib/courses"
import type { NameCount } from "@/lib/name-rank"
import type { BiasItem, CourseReport, CourseSlice, JockeyReport, StatLine } from "@/lib/profile-agg"
import {
  findPedigreeByName,
  pedigreeDataUrl,
  pedigreeIndexUrl,
  pedigreeNameCounts,
  type PedigreeIndex,
  type PedigreeKind,
} from "@/lib/pedigree-catalog"
import type { PedigreeReport, PedigreeTrackConditions } from "@/lib/pedigree-report"
import {
  findStakesById,
  STAKES_MONTHS,
  stakesByMonth,
  stakesDataUrl,
  type StakesCatalogItem,
  type StakesGrade,
} from "@/lib/stakes-catalog"
import {
  aggregateStakesDataset,
  decodeStakesDataset,
  mergeStakesJockeyOptions,
  type DecodedStakesDataset,
  type RawStakesDataset,
} from "@/lib/stakes-report"
import { recordLabel, type Summary } from "@/lib/stats"
import { cn } from "@/lib/utils"

type CourseTarget = { venue: string; surface: string; distance: number }
type LabTab = "jockey" | "course" | "stakes" | "pedigree"
type DashboardSection = "summary" | "course_trend" | "rotation" | "jockey_sire" | "search"

const LAB_TABS = [
  { id: "jockey", label: "騎手別" },
  { id: "pedigree", label: "血統別" },
  { id: "course", label: "コース別" },
  { id: "stakes", label: "重賞検索" },
] as const

type LabSwitchHandler = (value: LabTab) => void

let currentLabSwitchHandler: LabSwitchHandler | null = null
const labSwitchListeners = new Set<() => void>()

function registerLabSwitchHandler(handler: LabSwitchHandler | null) {
  currentLabSwitchHandler = handler
  for (const listener of labSwitchListeners) listener()
}

function subscribeLabSwitch(listener: () => void) {
  labSwitchListeners.add(listener)
  return () => {
    labSwitchListeners.delete(listener)
  }
}

function getLabSwitchHandler() {
  return currentLabSwitchHandler
}

function useLabSwitchHandler() {
  return useSyncExternalStore(subscribeLabSwitch, getLabSwitchHandler, () => null)
}

export function jockeyLabQuery(name: string, course: string) {
  const params = new URLSearchParams({ lab: "jockey" })
  if (name) params.set("jockey", name)
  if (course) params.set("jcourse", course)
  return params.toString()
}

export function courseLabQuery(course: CourseTarget | null) {
  const params = new URLSearchParams({ lab: "course" })
  if (!course) return params.toString()
  params.set("venue", course.venue)
  params.set("surface", course.surface)
  params.set("distance", String(course.distance))
  return params.toString()
}

export function stakesLabQuery(stakesId: string, jockeyName = "") {
  const params = new URLSearchParams({ lab: "stakes" })
  if (stakesId) params.set("stakes", stakesId)
  if (stakesId && jockeyName) params.set("sjockey", jockeyName)
  return params.toString()
}

export function pedigreeLabQuery(kind: PedigreeKind | "", name = "", course = "") {
  const params = new URLSearchParams({ lab: "pedigree" })
  if (kind) params.set("pkind", kind)
  if (name) params.set("pedigree", name)
  if (name && course) params.set("pcourse", course)
  return params.toString()
}

export function labQueryFrom(params: URLSearchParams) {
  const next = new URLSearchParams()
  for (const key of ["lab", "jockey", "jcourse", "venue", "surface", "distance", "stakes", "sjockey", "pkind", "pedigree", "pcourse"]) {
    const value = params.get(key)
    if (value) next.set(key, value)
  }
  return next.toString()
}

function slashDate(iso: string) {
  return iso.replaceAll("-", "/")
}

function roiTone(value: number, starts: number) {
  if (starts <= 0) return "empty" as const
  if (value >= 100) return "hot" as const
  if (value < 60) return "cold" as const
  return "flat" as const
}

function RoiNum({
  value,
  starts,
  kind,
  size = "table",
  zeroText = "—",
}: {
  value: number
  starts: number
  kind: "win" | "place"
  size?: "table" | "hero" | "card"
  zeroText?: string
}) {
  const tone = roiTone(value, starts)
  const hot = kind === "win" ? "font-bold text-[#15803D]" : "font-bold text-[#0369A1]"
  return (
    <span
      className={cn(
        "font-bold whitespace-nowrap tabular-nums",
        size === "hero" && "text-lg leading-none sm:text-xl xl:text-2xl",
        size === "card" && "text-[13px] leading-none sm:text-sm",
        size === "table" && "text-xs leading-none sm:text-sm",
        tone === "empty" && "text-[#718096]",
        tone === "flat" && "text-[#1A202C]",
        tone === "cold" && "text-[#B45309]",
        tone === "hot" && hot
      )}
      title={tone === "hot" ? "回収率100%以上" : tone === "cold" ? "回収率60%未満" : undefined}
    >
      {tone === "empty" ? zeroText : `${value.toFixed(1)}%`}
    </span>
  )
}

function RateNum({
  value,
  starts,
  className,
  zeroText = "—",
}: {
  value: number
  starts: number
  className?: string
  zeroText?: string
}) {
  return <span className={cn("whitespace-nowrap tabular-nums", className)}>{starts > 0 ? `${value.toFixed(1)}%` : zeroText}</span>
}

const EMPTY_SUMMARY: Summary = {
  starts: 0,
  wins: 0,
  seconds: 0,
  thirds: 0,
  outs: 0,
  winRate: 0,
  exactaRate: 0,
  showRate: 0,
  winRoi: 0,
  placeRoi: 0,
  avgWinPayout: 0,
  avgPlacePayout: 0,
}

function rowTone(summary: Summary) {
  if (summary.starts > 0 && (summary.winRoi >= 100 || summary.placeRoi >= 100)) {
    return { row: "bg-[#ECFDF5]", sticky: "bg-[#ECFDF5]", gridBorder: "border-[#86EFAC]/60" }
  }
  if (summary.starts > 0 && summary.winRoi < 60) {
    return { row: "bg-[#FFFBEB]", sticky: "bg-[#FFFBEB]", gridBorder: "border-[#FCD34D]/60" }
  }
  return { row: "bg-white", sticky: "bg-white", gridBorder: "border-[#E2E8E4]" }
}

export function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px] leading-none sm:gap-2 sm:text-xs">
      <span className="inline-flex items-center rounded-full bg-[#DCFCE7] px-2.5 py-1 font-bold text-[#14532D] ring-1 ring-[#86EFAC]">
        緑：単勝100%超（狙い目）
      </span>
      <span className="inline-flex items-center rounded-full bg-[#E0F2FE] px-2.5 py-1 font-bold text-[#0C4A6E] ring-1 ring-[#7DD3FC]">
        青：複勝100%超（狙い目）
      </span>
      <span className="inline-flex items-center rounded-full bg-[#FEF3C7] px-2.5 py-1 font-bold text-[#78350F] ring-1 ring-[#FCD34D]">
        琥珀：単勝60%未満
      </span>
    </div>
  )
}

function PeriodNote({ from, to, truncated }: { from: string; to: string; truncated: boolean }) {
  return (
    <p className="text-sm leading-relaxed text-[#4A5568]">
      {slashDate(from)} 〜 {slashDate(to)} の確定成績
      {truncated ? "。出走数が多いため直近分を優先して集計しています。" : "。"}
    </p>
  )
}

function NavIcon({ id, className }: { id: DashboardSection; className?: string }) {
  switch (id) {
    case "summary":
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" aria-hidden className={className}>
          <path d="M4 15.5V9.5M10 15.5V4.5M16 15.5V7.5" />
        </svg>
      )
    case "course_trend":
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
          <path d="M3.5 14.5l4-4.5 3.5 2.5 5.5-7" />
          <path d="M13 5.5h3.5V9" />
        </svg>
      )
    case "rotation":
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
          <path d="M4.5 10a5.5 5.5 0 1 1 1.6 3.9" />
          <path d="M4.5 6.5V10H8" />
          <path d="M10 7v3.2l2.2 1.3" />
        </svg>
      )
    case "jockey_sire":
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
          <circle cx="8" cy="7" r="2.8" />
          <path d="M3.2 16a4.8 4.8 0 0 1 9.6 0" />
          <path d="M13.2 5.2a2.4 2.4 0 0 1 0 4.6" />
          <path d="M14.8 11.8a3.8 3.8 0 0 1 2.4 4.2" />
        </svg>
      )
    case "search":
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden className={className}>
          <circle cx="9" cy="9" r="5" />
          <path d="M13 13l3.8 3.8" />
        </svg>
      )
  }
}

const LAB_INTRO_SUBTITLE =
  "過去5年の騎手別・コース別成績を、枠順・脚質・人気・血統など全10項目以上のデータから詳しく分析できます。"

const NAV_ITEMS: { id: DashboardSection; label: string; short: string }[] = [
  { id: "summary", label: "概要・狙い目", short: "概要・狙い目" },
  { id: "course_trend", label: "枠順・脚質・人気 ほか", short: "枠順・脚質・人気 ほか" },
  { id: "rotation", label: "前走着順・距離変更・馬体重 ほか", short: "前走着順・距離変更・馬体重 ほか" },
  { id: "jockey_sire", label: "騎手・種牡馬・母父", short: "騎手・種牡馬・母父" },
  { id: "search", label: "コース検索", short: "コース検索" },
]

const MOBILE_NAV_ITEMS: { id: DashboardSection; label: string }[] = [
  { id: "summary", label: "概要・狙い目" },
  { id: "course_trend", label: "枠順・脚質・人気 ほか" },
  { id: "rotation", label: "前走着順・距離変更・馬体重 ほか" },
  { id: "jockey_sire", label: "騎手・種牡馬・母父" },
]

function navItemsFor(labMode: LabTab, hideJockeyRanking = false) {
  return NAV_ITEMS.map((item) => {
    if (item.id === "jockey_sire") {
      if (labMode === "pedigree") {
        return { ...item, label: "相性（ニックス・騎手）", short: "相性（ニックス・騎手）" }
      }
      if (labMode === "jockey" || hideJockeyRanking) {
        return { ...item, label: "血統データ（種牡馬・母父）", short: "血統データ（種牡馬・母父）" }
      }
    }
    if (item.id === "search") {
      if (labMode === "jockey") {
        return { ...item, label: "騎手検索", short: "騎手検索" }
      }
      if (labMode === "stakes") {
        return { ...item, label: "重賞検索", short: "重賞検索" }
      }
      if (labMode === "pedigree") {
        return { ...item, label: "血統検索", short: "血統検索" }
      }
    }
    return item
  })
}

function mobileNavItemsFor(labMode: LabTab, hideJockeyRanking = false) {
  if (labMode === "pedigree") {
    return MOBILE_NAV_ITEMS.map((item) =>
      item.id === "jockey_sire" ? { ...item, label: "相性（ニックス・騎手）" } : item
    )
  }
  if (labMode !== "jockey" && !hideJockeyRanking) return MOBILE_NAV_ITEMS
  return MOBILE_NAV_ITEMS.map((item) =>
    item.id === "jockey_sire" ? { ...item, label: "血統データ（種牡馬・母父）" } : item
  )
}

function Hero({ summary }: { summary: Summary }) {
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
      {[
        {
          label: "勝率",
          node: <RateNum value={summary.winRate} starts={summary.starts} className="text-lg leading-none font-bold whitespace-nowrap tabular-nums text-[#1A202C] sm:text-xl xl:text-2xl" />,
        },
        {
          label: "複勝率",
          node: <RateNum value={summary.showRate} starts={summary.starts} className="text-lg leading-none font-bold whitespace-nowrap tabular-nums text-[#1A202C] sm:text-xl xl:text-2xl" />,
        },
        {
          label: "単回収率",
          node: <RoiNum value={summary.winRoi} starts={summary.starts} kind="win" size="hero" />,
        },
        {
          label: "複回収率",
          node: <RoiNum value={summary.placeRoi} starts={summary.starts} kind="place" size="hero" />,
        },
      ].map((item) => (
        <div key={item.label} className="flex flex-col items-center justify-center rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-2 py-3 text-center">
          <p className="whitespace-nowrap text-[11px] leading-none font-semibold tracking-wide text-[#4A5568]">{item.label}</p>
          <p className="mt-2 leading-none">{item.node}</p>
        </div>
      ))}
    </div>
  )
}

function DashboardCard({
  title,
  subtitle,
  tabs,
  activeTab,
  onTabChange,
  className,
  children,
}: {
  title: string
  subtitle?: ReactNode
  tabs?: { id: string; label: string; badge?: number }[]
  activeTab?: string
  onTabChange?: (id: string) => void
  className?: string
  children: ReactNode
}) {
  return (
    <section
      className={cn(
        "flex min-w-0 flex-col rounded-2xl border border-[#E2E8E4] bg-white p-3.5 shadow-[0_2px_12px_rgba(27,67,50,0.05)] sm:p-5",
        className
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-[#E2E8E4] pb-3">
        <div className="min-w-0">
          <h3 className="font-heading text-base font-bold tracking-wide text-[#1B4332] sm:text-[17px]">{title}</h3>
          {subtitle ? <div className="mt-1">{subtitle}</div> : null}
        </div>
        {tabs && tabs.length > 0 && onTabChange ? (
          <div
            role="tablist"
            aria-label={`${title}の切り替え`}
            className="flex max-w-full flex-wrap items-center gap-1 rounded-2xl border border-[#E2E8E4] bg-[#F4F6F3] p-1"
          >
            {tabs.map((tab) => {
              const selected = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => onTabChange(tab.id)}
                  className={cn(
                    "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs whitespace-nowrap transition-colors sm:px-3 sm:py-1",
                    selected
                      ? "bg-[#1B4332] font-bold text-white shadow-xs"
                      : "font-medium text-[#4A5568] hover:bg-white hover:text-[#1B4332]"
                  )}
                >
                  <span>{tab.label}</span>
                  {typeof tab.badge === "number" ? (
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-0.5 text-[10px] leading-none tabular-nums",
                        selected ? "bg-white/20 text-white" : "bg-[#E6ECE8] text-[#1B4332]"
                      )}
                    >
                      {tab.badge}
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
        ) : null}
      </div>
      <div className="mt-3.5 min-w-0 flex-1">{children}</div>
    </section>
  )
}

function SummaryCard({
  heading,
  badge,
  summary,
  from,
  to,
  truncated,
  className,
}: {
  heading: string
  badge?: string
  summary: Summary
  from: string
  to: string
  truncated: boolean
  className?: string
}) {
  return (
    <DashboardCard
      title="基本成績サマリー"
      subtitle={
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-[#B7791F] sm:text-sm">{heading}</span>
          {badge ? (
            <span className="rounded-full border border-[#B7791F]/35 bg-[#FDF6E7] px-2 py-0.5 text-[11px] font-semibold text-[#975A16]">
              {badge}
            </span>
          ) : null}
        </div>
      }
      className={className}
    >
      <div className="space-y-3.5">
        <Hero summary={summary} />
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-3 py-2.5 text-sm text-[#4A5568]">
          <p className="tabular-nums">
            <span className="font-bold text-[#1A202C]">{summary.starts}走</span>
            <span className="mx-1.5 text-[#CBD5CE]">·</span>
            着度数 <span className="font-semibold text-[#1A202C]">{summary.starts > 0 ? recordLabel(summary) : "—"}</span>
            <span className="mx-1.5 text-[#CBD5CE]">·</span>
            連対率 <RateNum value={summary.exactaRate} starts={summary.starts} className="font-bold text-[#1A202C]" />
          </p>
        </div>
        <PeriodNote from={from} to={to} truncated={truncated} />
      </div>
    </DashboardCard>
  )
}

function StatMetricsGrid({
  summary,
  borderClass,
  className,
  zeroAsPercent = false,
}: {
  summary: Summary
  borderClass: string
  className?: string
  zeroAsPercent?: boolean
}) {
  const zeroText = zeroAsPercent ? "0.0%" : "—"
  const rateColor = summary.starts > 0 ? "text-[#1A202C]" : "text-[#718096]"
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-y-1.5 rounded-lg border bg-white/80 px-2 py-1.5 sm:px-2.5 sm:py-2",
        borderClass,
        className
      )}
    >
      <div className="flex items-center justify-between gap-1 pr-2 whitespace-nowrap sm:pr-2.5">
        <span className="whitespace-nowrap text-[11px] leading-none font-medium text-[#4A5568]">勝率</span>
        <RateNum
          value={summary.winRate}
          starts={summary.starts}
          zeroText={zeroText}
          className={cn("text-[13px] leading-none font-bold whitespace-nowrap tabular-nums sm:text-sm", rateColor)}
        />
      </div>
      <div className="flex items-center justify-between gap-1 border-l border-[#DCE4DE] pl-2 whitespace-nowrap sm:pl-2.5">
        <span className="whitespace-nowrap text-[11px] leading-none font-medium text-[#4A5568]">複勝率</span>
        <RateNum
          value={summary.showRate}
          starts={summary.starts}
          zeroText={zeroText}
          className={cn("text-[13px] leading-none font-bold whitespace-nowrap tabular-nums sm:text-sm", rateColor)}
        />
      </div>
      <div className="flex items-center justify-between gap-1 pr-2 whitespace-nowrap sm:pr-2.5">
        <span className="whitespace-nowrap text-[11px] leading-none font-medium text-[#4A5568]">単回収率</span>
        <RoiNum value={summary.winRoi} starts={summary.starts} kind="win" size="card" zeroText={zeroText} />
      </div>
      <div className="flex items-center justify-between gap-1 border-l border-[#DCE4DE] pl-2 whitespace-nowrap sm:pl-2.5">
        <span className="whitespace-nowrap text-[11px] leading-none font-medium text-[#4A5568]">複回収率</span>
        <RoiNum value={summary.placeRoi} starts={summary.starts} kind="place" size="card" zeroText={zeroText} />
      </div>
    </div>
  )
}

function BiasCard({
  buys,
  fades,
  minStarts,
  className,
}: {
  buys: BiasItem[]
  fades: BiasItem[]
  minStarts: number
  className?: string
}) {
  const [tab, setTab] = useState<"buy" | "fade">("buy")
  const buy = tab === "buy"
  const items = buy ? buys : fades
  const empty = buy
    ? "回収率100%以上の条件は、この期間にはありません。"
    : "単勝も複勝も低い条件は、この期間にはありません。"

  return (
    <DashboardCard
      title="狙い目 / 注意 条件"
      tabs={[
        { id: "buy", label: "狙い目（買い）", badge: buys.length },
        { id: "fade", label: "注意（消し）", badge: fades.length },
      ]}
      activeTab={tab}
      onTabChange={(next) => setTab(next as "buy" | "fade")}
      className={className}
    >
      <div className="space-y-3">
        {items.length === 0 ? (
          <div className="rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-4 py-6 text-center text-sm leading-relaxed text-[#4A5568]">
            {empty}
          </div>
        ) : (
          <ul className="space-y-2">
            {items.map((item) => (
              <li
                key={`${item.axis}-${item.label}`}
                className={cn(
                  "rounded-xl border px-3 py-2.5",
                  buy
                    ? "border-[#86EFAC] bg-[#ECFDF5]"
                    : "border-[#FCD34D] bg-[#FFFBEB]"
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={cn(
                      "shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] leading-tight font-bold tracking-wide",
                      buy ? "bg-[#1B4332] text-white" : "bg-[#B45309] text-white"
                    )}
                  >
                    {item.axis}
                  </span>
                  <p className="min-w-0 truncate whitespace-nowrap text-[11px] leading-tight tabular-nums text-[#4A5568]">
                    {item.summary.starts}走・{recordLabel(item.summary)}
                  </p>
                </div>
                <p className="mt-1 truncate text-sm font-bold text-[#1A202C] sm:text-[15px]">{item.label}</p>
                <StatMetricsGrid
                  summary={item.summary}
                  borderClass={buy ? "border-[#86EFAC]/60" : "border-[#FCD34D]/60"}
                  className="mt-2"
                />
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm leading-relaxed text-[#4A5568]">
          出走{minStarts}未満の条件は、数字が振れやすいので一覧から外しています。
        </p>
      </div>
    </DashboardCard>
  )
}

function StatTableBody({ lines, head }: { lines: StatLine[]; head: string }) {
  return (
    <div className="overflow-hidden rounded-xl border border-[#E2E8E4] bg-white">
      <div className="max-h-[68vh] overflow-y-auto">
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 border-b border-[#E2E8E4] bg-[#F4F6F3] px-3 py-2 text-[10px] font-bold tracking-wide text-[#1B4332] sm:flex-nowrap sm:gap-4 sm:px-3.5 sm:text-xs">
          <span className="min-w-0 truncate">{head} / 出走・着度数</span>
          <span className="shrink-0 whitespace-nowrap sm:w-[300px] sm:text-center md:w-[340px] lg:w-[360px]">
            勝率・複勝率 / 単回収率・複回収率
          </span>
        </div>
        <ul className="divide-y divide-[#E2E8E4]">
          {lines.map((line) => {
            const tone = rowTone(line.summary)
            const hasStarts = line.summary.starts > 0
            return (
              <li
                key={line.key}
                className={cn(
                  "flex flex-col gap-2 px-3 py-2.5 transition-colors hover:bg-[#F4F6F3]/70 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-3.5",
                  tone.row
                )}
              >
                <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 sm:block sm:flex-1">
                  <p className="min-w-0 truncate text-sm font-bold text-[#1A202C]">{line.label}</p>
                  <p
                    className={cn(
                      "shrink-0 whitespace-nowrap text-xs tabular-nums sm:mt-0.5",
                      hasStarts ? "text-[#4A5568]" : "text-[#718096]"
                    )}
                  >
                    <span className={cn("font-semibold", hasStarts ? "text-[#1A202C]" : "text-[#718096]")}>
                      {line.summary.starts}走
                    </span>
                    <span className="mx-1.5 text-[#CBD5CE]">·</span>
                    <span>{recordLabel(line.summary)}</span>
                  </p>
                </div>
                <StatMetricsGrid
                  summary={line.summary}
                  borderClass={tone.gridBorder}
                  zeroAsPercent
                  className="w-full sm:w-[300px] sm:shrink-0 md:w-[340px] lg:w-[360px]"
                />
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}

function SpeedRankContent({ lines, ready }: { lines: StatLine[]; ready: boolean }) {
  const covered = lines.reduce((sum, line) => sum + line.summary.starts, 0)
  if (!ready || covered === 0) return null
  return (
    <div className="space-y-2.5">
      <StatTableBody head="指数順位" lines={lines} />
      <div className="space-y-2">
        <p className="text-sm leading-relaxed text-[#4A5568]">
          各レースの出走メンバーを、前走スピード指数が高い順に並べた順位です。同じ指数は同じ順位にしています。前走のタイムが残っておらず指数を出せない馬は含みません
          {covered > 0 ? `（対象 ${covered}走）` : ""}。
        </p>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px] leading-none sm:text-[11px]">
          <span className="inline-flex items-center rounded-full bg-[#DCFCE7] px-2 py-1 font-bold text-[#14532D] ring-1 ring-[#86EFAC]">
            緑：単勝100%超
          </span>
          <span className="inline-flex items-center rounded-full bg-[#E0F2FE] px-2 py-1 font-bold text-[#0C4A6E] ring-1 ring-[#7DD3FC]">
            青：複勝100%超
          </span>
        </div>
      </div>
    </div>
  )
}

function RaceTrendCard({
  gates,
  styles,
  popularities,
  classes,
  speedRanks,
  speedRankReady,
  className,
}: {
  gates: StatLine[]
  styles: StatLine[]
  popularities: StatLine[]
  classes?: StatLine[]
  speedRanks: StatLine[]
  speedRankReady: boolean
  className?: string
}) {
  const hasSpeedRanks = speedRankReady && speedRanks.some((line) => line.summary.starts > 0)
  const tabs = [
    { id: "gates", label: "枠順" },
    { id: "styles", label: "脚質" },
    { id: "popularities", label: "人気" },
    ...(classes ? [{ id: "classes", label: "クラス" }] : []),
    ...(hasSpeedRanks ? [{ id: "speedRanks", label: "スピード指数" }] : []),
  ]
  const [selectedTab, setSelectedTab] = useState("gates")
  const activeTab = tabs.some((tab) => tab.id === selectedTab) ? selectedTab : tabs[0].id

  return (
    <DashboardCard
      title="枠順・脚質・人気"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setSelectedTab}
      className={className}
    >
      {activeTab === "gates" ? <StatTableBody head="枠" lines={gates} /> : null}
      {activeTab === "styles" ? <StatTableBody head="脚質" lines={styles} /> : null}
      {activeTab === "popularities" ? <StatTableBody head="人気" lines={popularities} /> : null}
      {activeTab === "classes" && classes ? <StatTableBody head="クラス" lines={classes} /> : null}
      {activeTab === "speedRanks" ? <SpeedRankContent lines={speedRanks} ready={speedRankReady} /> : null}
    </DashboardCard>
  )
}

function RotationFormCard({
  prevFinishes,
  distanceChanges,
  surfaceChanges,
  weightDiffs,
  years,
  rotations,
  rideStreaks,
  className,
}: {
  prevFinishes: StatLine[]
  distanceChanges?: StatLine[]
  surfaceChanges?: StatLine[]
  weightDiffs: StatLine[]
  years?: StatLine[]
  rotations?: StatLine[]
  rideStreaks?: StatLine[]
  className?: string
}) {
  const tabs = [
    { id: "prevFinishes", label: "前走着順" },
    ...(distanceChanges ? [{ id: "distanceChanges", label: "距離変更" }] : []),
    ...(surfaceChanges ? [{ id: "surfaceChanges", label: "コース替わり" }] : []),
    { id: "weightDiffs", label: "馬体重" },
    ...(years ? [{ id: "years", label: "年別" }] : []),
    ...(rotations ? [{ id: "rotations", label: "ローテ" }] : []),
    ...(rideStreaks ? [{ id: "rideStreaks", label: "乗り替わり" }] : []),
  ]
  const [selectedTab, setSelectedTab] = useState("prevFinishes")
  const activeTab = tabs.some((tab) => tab.id === selectedTab) ? selectedTab : tabs[0].id

  const showFormNote = activeTab === "prevFinishes" || activeTab === "weightDiffs"
  const showSurfaceNote = activeTab === "surfaceChanges"

  return (
    <DashboardCard
      title="前走着順・距離変更・馬体重 ほか"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setSelectedTab}
      className={className}
    >
      <div className="space-y-2.5">
        {activeTab === "prevFinishes" ? <StatTableBody head="前走着順" lines={prevFinishes} /> : null}
        {activeTab === "distanceChanges" && distanceChanges ? <StatTableBody head="距離変更" lines={distanceChanges} /> : null}
        {activeTab === "surfaceChanges" && surfaceChanges ? <StatTableBody head="コース替わり" lines={surfaceChanges} /> : null}
        {activeTab === "weightDiffs" ? <StatTableBody head="馬体重" lines={weightDiffs} /> : null}
        {activeTab === "years" && years ? <StatTableBody head="年" lines={years} /> : null}
        {activeTab === "rotations" && rotations ? <StatTableBody head="ローテ" lines={rotations} /> : null}
        {activeTab === "rideStreaks" && rideStreaks ? <StatTableBody head="騎乗区分" lines={rideStreaks} /> : null}
        {showFormNote ? (
          <p className="text-sm leading-relaxed text-[#4A5568]">
            前走が無い馬は前走着順に含みません。馬体重の -9kg、-3kg、+3kg、+9kg は5区分のあいだなので、この表には入れていません。
          </p>
        ) : null}
        {showSurfaceNote ? (
          <p className="text-sm leading-relaxed text-[#4A5568]">
            前走が無い馬や障害戦が絡む出走はコース替わりに含みません。
          </p>
        ) : null}
      </div>
    </DashboardCard>
  )
}

function CourseRankingCard({
  jockeys,
  sires,
  broodmareSires,
  className,
}: {
  jockeys: StatLine[]
  sires: StatLine[]
  broodmareSires: StatLine[]
  className?: string
}) {
  const [activeTab, setActiveTab] = useState<"jockeys" | "sires" | "broodmareSires">("jockeys")
  const lines = activeTab === "jockeys" ? jockeys : activeTab === "sires" ? sires : broodmareSires
  const head = activeTab === "jockeys" ? "騎手" : activeTab === "sires" ? "種牡馬" : "母父"
  const note =
    activeTab === "jockeys"
      ? "出走数の多い順（最大15名）に表示しています。"
      : "出走数の多い順（最大15頭）に表示しています。"

  return (
    <DashboardCard
      title="騎手・種牡馬・母父"
      tabs={[
        { id: "jockeys", label: "騎手" },
        { id: "sires", label: "種牡馬" },
        { id: "broodmareSires", label: "母父" },
      ]}
      activeTab={activeTab}
      onTabChange={(next) => setActiveTab(next as "jockeys" | "sires" | "broodmareSires")}
      className={className}
    >
      {lines.length === 0 ? (
        <div className="rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-4 py-6 text-center text-sm leading-relaxed text-[#4A5568]">
          この条件のデータはありません。
        </div>
      ) : (
        <div className="space-y-2.5">
          <StatTableBody head={head} lines={lines} />
          <p className="text-sm leading-relaxed text-[#4A5568]">{note}</p>
        </div>
      )}
    </DashboardCard>
  )
}

function JockeyPedigreeCard({
  sires,
  broodmareSires,
  className,
}: {
  sires: StatLine[]
  broodmareSires: StatLine[]
  className?: string
}) {
  const [activeTab, setActiveTab] = useState<"sires" | "broodmareSires">("sires")
  const lines = activeTab === "sires" ? sires : broodmareSires
  const head = activeTab === "sires" ? "種牡馬" : "母父"

  return (
    <DashboardCard
      title="血統データ（種牡馬・母父）"
      tabs={[
        { id: "sires", label: "種牡馬" },
        { id: "broodmareSires", label: "母父" },
      ]}
      activeTab={activeTab}
      onTabChange={(next) => setActiveTab(next as "sires" | "broodmareSires")}
      className={className}
    >
      {lines.length === 0 ? (
        <div className="rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-4 py-6 text-center text-sm leading-relaxed text-[#4A5568]">
          この条件の血統データはありません。
        </div>
      ) : (
        <div className="space-y-2.5">
          <StatTableBody head={head} lines={lines} />
          <p className="text-sm leading-relaxed text-[#4A5568]">
            出走数の多い順（最大15頭）に表示しています。
          </p>
        </div>
      )}
    </DashboardCard>
  )
}

function TrackConditionCard({
  trackConditions,
  className,
}: {
  trackConditions: PedigreeTrackConditions
  className?: string
}) {
  const tabs = [
    { id: "all", label: "全体" },
    { id: "turf", label: "芝のみ" },
    { id: "dirt", label: "ダートのみ" },
  ] as const
  const [activeTab, setActiveTab] = useState<(typeof tabs)[number]["id"]>("all")
  const lines = trackConditions[activeTab] ?? []

  return (
    <DashboardCard
      title="馬場状態別"
      tabs={[...tabs]}
      activeTab={activeTab}
      onTabChange={(next) => setActiveTab(next as (typeof tabs)[number]["id"])}
      className={className}
    >
      {lines.every((line) => line.summary.starts === 0) ? (
        <div className="rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-4 py-6 text-center text-sm leading-relaxed text-[#4A5568]">
          この条件の馬場状態データはありません。
        </div>
      ) : (
        <div className="space-y-2.5">
          <StatTableBody head="馬場" lines={lines} />
          <p className="text-sm leading-relaxed text-[#4A5568]">
            良・稍重・重・不良の4区分です。芝のみ／ダートのみは対象馬場に絞った内訳です。
          </p>
        </div>
      )}
    </DashboardCard>
  )
}

function PedigreeAffinityCard({
  kind,
  nicks,
  jockeys,
  className,
}: {
  kind: PedigreeKind
  nicks: StatLine[]
  jockeys: StatLine[]
  className?: string
}) {
  const nickLabel = kind === "sire" ? "母父（ニックス）" : "種牡馬（ニックス）"
  const [activeTab, setActiveTab] = useState<"nicks" | "jockeys">("nicks")
  const lines = activeTab === "nicks" ? nicks : jockeys
  const head = activeTab === "nicks" ? nickLabel : "騎手"

  return (
    <DashboardCard
      title="相性（ニックス・騎手）"
      tabs={[
        { id: "nicks", label: nickLabel },
        { id: "jockeys", label: "騎手" },
      ]}
      activeTab={activeTab}
      onTabChange={(next) => setActiveTab(next as "nicks" | "jockeys")}
      className={className}
    >
      {lines.length === 0 ? (
        <div className="rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-4 py-6 text-center text-sm leading-relaxed text-[#4A5568]">
          この条件の相性データはありません。
        </div>
      ) : (
        <div className="space-y-2.5">
          <StatTableBody head={head} lines={lines} />
          <p className="text-sm leading-relaxed text-[#4A5568]">
            出走数の多い順（最大15件）です。種牡馬なら相手の母父、母父なら相手の種牡馬を表示します。
          </p>
        </div>
      )}
    </DashboardCard>
  )
}

function JockeyVenueDistanceCard({
  venues,
  distances,
  className,
}: {
  venues: StatLine[]
  distances: StatLine[]
  className?: string
}) {
  const [activeTab, setActiveTab] = useState<"venues" | "distances">("venues")

  return (
    <DashboardCard
      title="競馬場・距離別データ"
      tabs={[
        { id: "venues", label: "競馬場別" },
        { id: "distances", label: "距離別" },
      ]}
      activeTab={activeTab}
      onTabChange={(next) => setActiveTab(next as "venues" | "distances")}
      className={className}
    >
      {activeTab === "venues" ? (
        <StatTableBody head="競馬場" lines={venues} />
      ) : (
        <StatTableBody head="距離" lines={distances} />
      )}
    </DashboardCard>
  )
}

function listedCourse(course: { venue: string; surface: string; distance: number }) {
  return (
    isKnownVenue(course.venue) &&
    (course.surface === "芝" || course.surface === "ダート" || course.surface === "障害") &&
    course.distance >= 1000 &&
    course.distance <= 3600
  )
}

function surfaceOrder(surface: string) {
  if (surface === "芝") return 0
  if (surface === "ダート") return 1
  return 2
}

function surfaceChip(surface: string, selected: boolean) {
  if (surface === "ダート") {
    return selected
      ? "bg-[#B45309] text-white ring-2 ring-[#1B4332] shadow-xs"
      : "bg-[#FFF7ED] text-[#9A3412] ring-1 ring-[#EA580C]/30 hover:bg-[#FFEDD5]"
  }
  if (surface === "障害") {
    return selected
      ? "bg-[#4B5563] text-white ring-2 ring-[#B7791F] shadow-xs"
      : "bg-[#F3F4F6] text-[#374151] ring-1 ring-[#9CA3AF]/40 hover:bg-[#E5E7EB]"
  }
  return selected
    ? "bg-[#1B4332] text-white ring-2 ring-[#B7791F] shadow-xs"
    : "bg-[#ECFDF5] text-[#14532D] ring-1 ring-[#1B4332]/25 hover:bg-[#D1FAE5]"
}

function CourseChips({
  courses,
  selected,
  onSelect,
}: {
  courses: { key: string; venue: string; surface: string; distance: number; summary: Summary }[]
  selected: string
  onSelect: (key: string) => void
}) {
  const venues = COURSE_CATALOG.map((item) => item.venue)
  const venueSet = new Set(courses.map((course) => course.venue))

  const selectedVenue = courses.find((course) => course.key === selected)?.venue ?? ""
  const [pickedVenue, setPickedVenue] = useState(selectedVenue)
  const [lastSelected, setLastSelected] = useState(selected)
  if (lastSelected !== selected) {
    setLastSelected(selected)
    setPickedVenue(selectedVenue)
  }

  const activeVenue = (venues as readonly string[]).includes(pickedVenue) ? pickedVenue : ""
  const venueCourses = activeVenue
    ? courses
        .filter((course) => course.venue === activeVenue)
        .sort((a, b) => surfaceOrder(a.surface) - surfaceOrder(b.surface) || a.distance - b.distance)
    : []

  return (
    <section
      aria-label="コースを切り替える"
      className="rounded-2xl border border-[#E2E8E4] bg-white p-3 shadow-[0_2px_10px_rgba(27,67,50,0.05)] sm:p-4"
    >
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          aria-pressed={selected === "" && activeVenue === ""}
          onClick={() => {
            setPickedVenue("")
            if (selected !== "") onSelect("")
          }}
          className={cn(
            "min-h-9 cursor-pointer rounded-full px-3 py-1.5 text-xs transition-colors active:translate-y-px sm:min-h-10 sm:px-3.5 sm:text-sm",
            selected === "" && activeVenue === ""
              ? "bg-[#1B4332] font-bold text-white shadow-xs"
              : "border border-[#DCE4DE] bg-[#F8F9F6] font-semibold text-[#1B4332] hover:border-[#1B4332]/40 hover:bg-[#E8F1EC]"
          )}
        >
          全コース（通算）
        </button>
        {venues.map((venue) => {
          const isOpen = activeVenue === venue
          const hasSelectedCourse = selectedVenue === venue
          const hasCourses = venueSet.has(venue)
          return (
            <button
              key={venue}
              type="button"
              aria-expanded={isOpen}
              onClick={() => setPickedVenue((current) => (current === venue && !hasSelectedCourse ? "" : venue))}
              className={cn(
                "min-h-9 cursor-pointer rounded-full px-3 py-1.5 text-xs transition-colors active:translate-y-px sm:min-h-10 sm:px-3.5 sm:text-sm",
                isOpen
                  ? "bg-[#1B4332] font-bold text-white shadow-xs"
                  : hasSelectedCourse
                    ? "border border-[#B7791F] bg-[#FDF6E7] font-bold text-[#975A16]"
                    : hasCourses
                      ? "border border-[#DCE4DE] bg-[#F8F9F6] font-medium text-[#1A202C] hover:border-[#1B4332]/40 hover:bg-[#E8F1EC]"
                      : "border border-[#DCE4DE] bg-[#F8F9F6] font-medium text-[#718096] hover:border-[#1B4332]/40 hover:bg-[#E8F1EC]"
              )}
            >
              {venue}
            </button>
          )
        })}
      </div>

      {activeVenue ? (
        <div className="mt-3 border-t border-[#E2E8E4] pt-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-xs font-bold text-[#1B4332] sm:text-sm">
              <span aria-hidden className="h-3.5 w-1 rounded-full bg-[#B7791F]" />
              {activeVenue}の騎乗コース
            </p>
            <span className="text-xs font-medium tabular-nums text-[#4A5568]">{venueCourses.length}コース</span>
          </div>
          {venueCourses.length === 0 ? (
            <p className="rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-3 py-3 text-center text-xs text-[#4A5568] sm:text-sm">
              この期間の{activeVenue}での騎乗データはありません（0走）。
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4 sm:gap-2 md:grid-cols-5">
              {venueCourses.map((course) => {
                const on = selected === course.key
                return (
                  <button
                    key={course.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onSelect(course.key)}
                    className={cn(
                      "flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-xl px-1.5 py-1.5 text-center leading-tight tabular-nums transition-colors active:translate-y-px sm:min-h-12 sm:flex-row sm:gap-1 sm:px-2",
                      surfaceChip(course.surface, on)
                    )}
                  >
                    <span className="text-xs font-bold sm:text-sm">
                      {surfaceShort(course.surface)}
                      {course.distance}
                    </span>
                    <span className="text-[10px] font-medium opacity-85 sm:text-[11px]">
                      ({course.summary.starts}走)
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      ) : null}
    </section>
  )
}

function DashboardShell({
  labMode,
  title,
  badge,
  hideJockeyRanking = false,
  section,
  onSectionChange,
  showAnalysisNav,
  headerActions,
  children,
}: {
  labMode: LabTab
  title: string
  badge?: string
  hideJockeyRanking?: boolean
  section: DashboardSection
  onSectionChange: (section: DashboardSection) => void
  showAnalysisNav: boolean
  headerActions?: ReactNode
  children: ReactNode
}) {
  const shellRef = useRef<HTMLDivElement>(null)
  const mobileDropdownRef = useRef<HTMLDivElement>(null)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const switchLab = useLabSwitchHandler()
  const navItems = navItemsFor(labMode, hideJockeyRanking)
  const mobileNavItems = mobileNavItemsFor(labMode, hideJockeyRanking)
  const isMobileMenuOpen = showAnalysisNav && mobileMenuOpen
  const activeMobileItem =
    mobileNavItems.find((item) => item.id === section) ??
    navItems.find((item) => item.id === section) ??
    mobileNavItems[0]

  useEffect(() => {
    if (!isMobileMenuOpen) return
    function onPointerDown(event: PointerEvent) {
      if (mobileDropdownRef.current && !mobileDropdownRef.current.contains(event.target as Node)) {
        setMobileMenuOpen(false)
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMobileMenuOpen(false)
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [isMobileMenuOpen])

  function pickSection(next: DashboardSection) {
    onSectionChange(next)
    setMobileMenuOpen(false)
    const shell = shellRef.current
    if (shell && shell.getBoundingClientRect().top < 48 && !shell.closest("[role='dialog']")) {
      shell.scrollIntoView({ behavior: "smooth", block: "start" })
    }
  }

  function renderNavContent() {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-[#E2E8E4] px-4 py-4">
          <div className="min-w-0">
            <p className="text-[11px] font-bold tracking-[0.18em] text-[#B7791F]">SUITEI DATA LAB</p>
            <p className="mt-0.5 font-heading text-base font-bold tracking-wide text-[#1B4332]">競馬データ分析</p>
          </div>
        </div>

        {switchLab ? (
          <div className="border-b border-[#E2E8E4] px-3 py-3">
            <p className="mb-1.5 px-1 text-[11px] font-bold tracking-wider text-[#4A5568]">分析モード</p>
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#E2E8E4] bg-white p-1">
              {LAB_TABS.map((tab) => {
                const active = labMode === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => switchLab(tab.id)}
                    className={cn(
                      "cursor-pointer rounded-lg px-1.5 py-1.5 text-[11px] whitespace-nowrap transition-colors",
                      active
                        ? "bg-[#1B4332] font-bold text-white shadow-xs"
                        : "font-medium text-[#4A5568] hover:bg-[#EDF2EE] hover:text-[#1B4332]"
                    )}
                  >
                    {tab.label}
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}

        <nav aria-label="データ分析カテゴリ" className="flex-1 space-y-1 p-2">
          <p className="mb-1.5 px-2 text-[11px] font-bold tracking-wider text-[#4A5568]">表示カテゴリ</p>
          {navItems.map((item) => {
            const active = section === item.id
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => pickSection(item.id)}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-1.5 rounded-xl px-2 py-2.5 text-left text-xs tracking-tight whitespace-nowrap transition-colors",
                  active
                    ? "bg-[#1B4332] font-bold text-white shadow-xs"
                    : "font-medium text-[#1A202C] hover:bg-[#E8F1EC] hover:text-[#1B4332]"
                )}
              >
                <NavIcon id={item.id} className="size-4 shrink-0" />
                <span className="whitespace-nowrap">{item.label}</span>
              </button>
            )
          })}
        </nav>

        <div className="border-t border-[#E2E8E4] px-4 py-3 text-xs leading-5 text-[#4A5568]">
          <p className="font-bold text-[#1B4332]">回収率カラー目安</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px] leading-none">
            <span className="inline-flex items-center rounded-full bg-[#DCFCE7] px-2 py-1 font-bold text-[#14532D] ring-1 ring-[#86EFAC]">
              緑：単勝100%超
            </span>
            <span className="inline-flex items-center rounded-full bg-[#E0F2FE] px-2 py-1 font-bold text-[#0C4A6E] ring-1 ring-[#7DD3FC]">
              青：複勝100%超
            </span>
            <span className="inline-flex items-center rounded-full bg-[#FEF3C7] px-2 py-1 font-bold text-[#78350F] ring-1 ring-[#FCD34D]">
              琥珀：60%未満
            </span>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      ref={shellRef}
      className="scroll-mt-12 rounded-2xl border border-[#E2E8E4] bg-white text-[#1A202C] shadow-[0_4px_20px_rgba(27,67,50,0.06)] md:flex md:items-stretch"
    >
      {/* PC固定左サイドバー（768px以上・詳細データ表示時のみ） */}
      {showAnalysisNav ? (
        <aside className="hidden border-r border-[#E2E8E4] bg-[#F8F9F6] md:block md:w-60 md:shrink-0 md:rounded-l-2xl">
          <div className="sticky top-12 max-h-[calc(100vh-3.5rem)] overflow-y-auto">{renderNavContent()}</div>
        </aside>
      ) : null}

      {/* 右メインエリア */}
      <div className={cn("flex min-w-0 flex-1 flex-col rounded-2xl bg-[#F8F9F6]/60", showAnalysisNav && "md:rounded-l-none")}>
        {/* 上部ヘッダーバー */}
        <header
          className={cn(
            "rounded-t-2xl border-b border-[#E2E8E4] bg-white px-3.5 py-3.5 sm:px-5 sm:py-4",
            showAnalysisNav && "md:rounded-tl-none"
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="truncate font-heading text-lg font-bold tracking-wide text-[#1B4332] sm:text-2xl">
                {title}
              </h2>
              {badge ? (
                <span className="shrink-0 rounded-full border border-[#B7791F]/35 bg-[#FDF6E7] px-2.5 py-0.5 text-[11px] font-bold text-[#975A16]">
                  {badge}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              aria-expanded={guideOpen}
              onClick={() => setGuideOpen((prev) => !prev)}
              className={cn(
                "inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold whitespace-nowrap transition-colors sm:px-3 sm:text-xs",
                guideOpen
                  ? "border-[#1B4332] bg-[#E8F1EC] text-[#1B4332]"
                  : "border-[#DCE4DE] bg-[#F8F9F6] text-[#4A5568] hover:border-[#1B4332]/40 hover:text-[#1B4332]"
              )}
            >
              <span>データの見方・色の意味？</span>
            </button>
          </div>

          {guideOpen ? (
            <div className="mt-2.5 space-y-2.5 rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] p-3">
              <p className="text-sm leading-relaxed text-[#4A5568]">{LAB_INTRO_SUBTITLE}</p>
              <Legend />
              <p className="text-xs leading-relaxed text-[#4A5568] sm:text-sm">
                緑・青は回収率100%超の狙い目条件、琥珀は単勝回収率60%未満の注意条件の目安です。重賞検索では過去最大10年分のJRA重賞データを分析できます。
              </p>
            </div>
          ) : null}

          {switchLab || headerActions ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              {switchLab ? (
                <div className="min-w-0 max-w-full flex-1 sm:flex-none">
                  <div
                    role="tablist"
                    aria-label="データラボ"
                    className="flex max-w-full items-center gap-1 overflow-x-auto overscroll-x-contain rounded-full border border-[#E2E8E4] bg-[#F4F6F3] p-1 [-webkit-overflow-scrolling:touch] [scrollbar-width:thin]"
                  >
                    {LAB_TABS.map((tab) => {
                      const selected = labMode === tab.id
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          onClick={() => switchLab(tab.id)}
                          className={cn(
                            "shrink-0 cursor-pointer rounded-full px-2.5 py-1.5 text-[11px] whitespace-nowrap transition-colors sm:min-h-9 sm:px-3.5 sm:text-sm",
                            selected
                              ? "bg-[#1B4332] font-bold text-white shadow-xs"
                              : "font-medium text-[#4A5568] hover:text-[#1B4332]"
                          )}
                        >
                          {tab.label}
                        </button>
                      )
                    })}
                  </div>
                  <p className="mt-1 text-[10px] font-medium text-[#64748B] sm:hidden">左右にスワイプしてモードを切替</p>
                </div>
              ) : null}
              {headerActions ? <div className="flex flex-wrap items-center gap-2">{headerActions}</div> : null}
            </div>
          ) : null}
        </header>

        {/* スマホ用追従ナビバー（ドロップダウン切替・767px以下・詳細データ表示時のみ） */}
        {showAnalysisNav ? (
          <div className="sticky top-11 z-30 border-b border-[#E2E8E4] bg-white/95 px-3 py-2 shadow-xs backdrop-blur-md md:hidden">
            <div ref={mobileDropdownRef} className="relative">
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={isMobileMenuOpen}
                aria-controls="mobile-section-menu"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                className={cn(
                  "flex h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-xl border bg-[#F8F9F6] px-3.5 text-left transition-colors",
                  isMobileMenuOpen
                    ? "border-[#1B4332] ring-1 ring-[#1B4332]/25"
                    : "border-[#CBD5CE] hover:border-[#1B4332] hover:bg-[#EDF2EE]"
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <NavIcon id={activeMobileItem.id} className="size-4 shrink-0 text-[#1B4332]" />
                  <span className="truncate text-sm">
                    <span className="text-xs font-medium text-[#4A5568]">表示項目：</span>
                    <span className="font-bold text-[#1B4332]">{activeMobileItem.label}</span>
                  </span>
                </span>
                <svg
                  viewBox="0 0 20 20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                  className={cn(
                    "size-4 shrink-0 text-[#1B4332] transition-transform duration-150",
                    isMobileMenuOpen && "rotate-180"
                  )}
                >
                  <path d="M5.5 7.5L10 12l4.5-4.5" />
                </svg>
              </button>

              {isMobileMenuOpen ? (
                <div
                  id="mobile-section-menu"
                  role="listbox"
                  aria-label="表示項目を選択"
                  className="absolute inset-x-0 top-full z-40 mt-1.5 space-y-1 overflow-hidden rounded-xl border border-[#DCE4DE] bg-white p-1.5 shadow-[0_12px_28px_rgba(27,67,50,0.14)]"
                >
                  {mobileNavItems.map((item) => {
                    const active = section === item.id
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => pickSection(item.id)}
                        className={cn(
                          "flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors",
                          active
                            ? "bg-[#1B4332] font-bold text-white"
                            : "font-medium text-[#1A202C] hover:bg-[#EDF2EE]"
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <NavIcon id={item.id} className="size-4 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {active ? (
                          <svg
                            viewBox="0 0 20 20"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={2.2}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden
                            className="size-4 shrink-0"
                          >
                            <path d="M4.5 10.5l3.5 3.5 7.5-8" />
                          </svg>
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* メインカードエリア */}
        <div className="min-w-0 flex-1 space-y-4 p-3 sm:p-5">{children}</div>
      </div>
    </div>
  )
}

export function LabSwitch({ value, onChange }: { value: LabTab; onChange: (value: LabTab) => void }) {
  useEffect(() => {
    registerLabSwitchHandler(onChange)
    return () => {
      if (currentLabSwitchHandler === onChange) {
        registerLabSwitchHandler(null)
      }
    }
  }, [onChange])

  return <div id="lab-switch" data-lab={value} className="scroll-mt-14" />
}

function BackToCard({ onClick }: { onClick?: () => void }) {
  if (!onClick) return null
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-9 cursor-pointer items-center rounded-full border border-[#1B4332]/25 bg-white px-3.5 text-xs font-semibold text-[#1B4332] transition-colors hover:bg-[#E8F1EC]"
    >
      ← 出走表に戻る
    </button>
  )
}

export function JockeyLab({
  name,
  courseKey,
  onName,
  onCourse,
  onSearchOpenChange,
  onBackToCard,
}: {
  name: string
  courseKey: string
  onName: (name: string) => void
  onCourse: (key: string) => void
  onSearchOpenChange?: (open: boolean) => void
  onBackToCard?: () => void
}) {
  const [names, setNames] = useState<NameCount[]>([])
  const [namesLoaded, setNamesLoaded] = useState(false)
  const [namesLoading, setNamesLoading] = useState(false)
  const [namesError, setNamesError] = useState("")
  const [section, setSection] = useState<DashboardSection>("summary")
  const [lastName, setLastName] = useState(name)
  if (lastName !== name) {
    setLastName(name)
    setSection("summary")
  }
  const [state, setState] = useState<{
    key: string
    report: JockeyReport | null
    error: string
  }>({ key: "", report: null, error: "" })

  function ensureNamesLoaded() {
    if (namesLoaded || namesLoading) return
    setNamesLoading(true)
    setNamesError("")
    cachedJson<{ jockeys?: NameCount[]; error?: string }>("/api/search?part=names&scope=jockeys")
      .then((data) => {
        setNames(Array.isArray(data.jockeys) ? data.jockeys : [])
        if (data.error) setNamesError(data.error)
        setNamesLoaded(true)
      })
      .catch((reason: unknown) => {
        setNamesError(reason instanceof Error ? reason.message : "騎手名簿を取得できませんでした。")
      })
      .finally(() => {
        setNamesLoading(false)
      })
  }

  useEffect(() => {
    if (!name) return
    let cancel = false
    const requested = name
    cachedJson<{ report?: JockeyReport; error?: string }>(`/api/profile?kind=jockey&name=${encodeURIComponent(requested)}&v=12`)
      .then((data) => {
        if (cancel) return
        if (!data.report) {
          setState({ key: requested, report: null, error: data.error || "騎手成績を取得できませんでした。" })
          return
        }
        setState({ key: requested, report: data.report, error: "" })
      })
      .catch((reason: unknown) => {
        if (!cancel) {
          setState({
            key: requested,
            report: null,
            error: reason instanceof Error ? reason.message : "騎手成績を取得できませんでした。",
          })
        }
      })
    return () => {
      cancel = true
    }
  }, [name])

  const settled = Boolean(name) && state.key === name
  const loading = Boolean(name) && !settled
  const ready = settled ? state.report : null
  const error = settled ? state.error : ""

  const selected = ready?.courses.find((course) => course.key === courseKey && listedCourse(course)) ?? null
  const effectiveSection: DashboardSection = !name ? "search" : section

  const filteredVenues = ready
    ? (() => {
        const byVenue = new Map(ready.venues.map((line) => [line.key, line]))
        return COURSE_CATALOG.map(
          ({ venue }) => byVenue.get(venue) ?? { key: venue, label: venue, summary: EMPTY_SUMMARY }
        )
      })()
    : []
  const filteredDistances = ready
    ? ready.distances.filter((line) => {
        const [surface, distanceText] = line.key.split("|")
        const distance = Number(distanceText)
        return (surface === "芝" || surface === "ダート" || surface === "障害") && distance >= 1000 && distance <= 3600
      })
    : []

  const activeSlice = selected
    ? {
        heading: `${courseLabel(selected.venue, selected.surface, selected.distance)} に限定`,
        badge: "コース限定",
        summary: selected.summary,
        buys: selected.buys.filter((item) => item.axis !== "騎手"),
        fades: selected.fades.filter((item) => item.axis !== "騎手"),
        gates: selected.gates,
        styles: selected.styles,
        popularities: selected.popularities,
        classes: selected.classes,
        speedRanks: selected.speedRanks,
        speedRankReady: ready ? ready.speedRankReady : false,
        prevFinishes: selected.prevFinishes,
        weightDiffs: selected.weightDiffs,
        rideStreaks: selected.rideStreaks,
        rotations: selected.rotations,
        distanceChanges: selected.distanceChanges,
        surfaceChanges: selected.surfaceChanges,
        sires: selected.sires ?? [],
        broodmareSires: selected.broodmareSires ?? [],
        years: selected.years ?? [],
        venues: undefined as StatLine[] | undefined,
        distances: undefined as StatLine[] | undefined,
        minStarts: 8,
      }
    : ready
      ? {
          heading: "全コース（通算）",
          badge: "過去5年",
          summary: ready.summary,
          buys: ready.buys.filter((item) => item.axis !== "騎手"),
          fades: ready.fades.filter((item) => item.axis !== "騎手"),
          gates: ready.gates,
          styles: ready.styles,
          popularities: ready.popularities,
          classes: ready.classes,
          speedRanks: ready.speedRanks,
          speedRankReady: ready.speedRankReady,
          prevFinishes: ready.prevFinishes,
          weightDiffs: ready.weightDiffs,
          rideStreaks: ready.rideStreaks,
          rotations: ready.rotations,
          distanceChanges: ready.distanceChanges,
          surfaceChanges: ready.surfaceChanges,
          sires: ready.sires ?? [],
          broodmareSires: ready.broodmareSires ?? [],
          years: ready.years,
          venues: filteredVenues,
          distances: filteredDistances,
          minStarts: 20,
        }
      : null

  const searchPanel = (
    <DashboardCard title="騎手検索">
      <div className="space-y-3">
        <NameSuggest
          field="jockeys"
          label="騎手"
          placeholder="騎手名"
          stats={names}
          include={name ? [name] : []}
          excluded={[]}
          loading={namesLoading}
          onOpen={ensureNamesLoaded}
          onOpenChange={onSearchOpenChange}
          onPick={(next) => {
            if (next !== name) onName(next)
            setSection("summary")
          }}
        />
        {namesError ? <p className="text-sm font-medium text-[#B45309]">{namesError}</p> : null}
      </div>
    </DashboardCard>
  )

  const showAnalysisNav = Boolean(name && ready && !loading && ready.summary.starts > 0 && activeSlice && effectiveSection !== "search")

  return (
    <section aria-label={!name || effectiveSection === "search" ? "データ検索" : "騎手別データ"}>
      <DashboardShell
        labMode="jockey"
        title={!name || effectiveSection === "search" ? "データ検索" : name}
        badge={selected ? courseLabel(selected.venue, selected.surface, selected.distance) : name && effectiveSection !== "search" ? "過去5年" : undefined}
        section={effectiveSection}
        onSectionChange={setSection}
        showAnalysisNav={showAnalysisNav}
        headerActions={
          <>
            {name && effectiveSection !== "search" ? (
              <button
                type="button"
                onClick={() => setSection("search")}
                className="inline-flex min-h-9 cursor-pointer items-center rounded-full border border-[#1B4332]/25 bg-white px-3 text-xs font-semibold text-[#1B4332] transition-colors hover:bg-[#E8F1EC]"
              >
                騎手を変更
              </button>
            ) : name && effectiveSection === "search" ? (
              <button
                type="button"
                onClick={() => setSection("summary")}
                className="inline-flex min-h-9 cursor-pointer items-center rounded-full border border-[#1B4332]/25 bg-white px-3 text-xs font-semibold text-[#1B4332] transition-colors hover:bg-[#E8F1EC]"
              >
                ← {name}に戻る
              </button>
            ) : null}
            <BackToCard onClick={onBackToCard} />
          </>
        }
      >
        {effectiveSection === "search" ? (
          searchPanel
        ) : (
          <>
            {loading ? (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-[#E2E8E4] bg-white px-4 py-10 text-center text-sm text-[#4A5568]"
              >
                <span aria-hidden className="inline-block size-5 animate-spin rounded-full border-2 border-[#DCE4DE] border-t-[#1B4332]" />
                <span>過去5年の騎乗成績を読み込み中…</span>
              </div>
            ) : null}
            {error ? (
              <p className="rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                {error}
              </p>
            ) : null}
            {ready && !loading ? (
              ready.summary.starts === 0 ? (
                <p className="rounded-2xl border border-[#E2E8E4] bg-white px-4 py-10 text-center text-sm text-[#4A5568]">
                  この期間の騎乗データはありません。
                </p>
              ) : activeSlice ? (
                <div className="space-y-4">
                  <CourseChips
                    key={name}
                    courses={ready.courses.filter(listedCourse)}
                    selected={selected && listedCourse(selected) ? selected.key : ""}
                    onSelect={onCourse}
                  />

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    {effectiveSection === "summary" && (
                      <>
                        <SummaryCard
                          heading={activeSlice.heading}
                          badge={activeSlice.badge}
                          summary={activeSlice.summary}
                          from={ready.from}
                          to={ready.to}
                          truncated={ready.truncated}
                        />
                        <BiasCard
                          buys={activeSlice.buys}
                          fades={activeSlice.fades}
                          minStarts={activeSlice.minStarts}
                        />
                        {activeSlice.venues && activeSlice.distances ? (
                          <JockeyVenueDistanceCard
                            venues={activeSlice.venues}
                            distances={activeSlice.distances}
                            className="lg:col-span-2"
                          />
                        ) : null}
                      </>
                    )}

                    {effectiveSection === "course_trend" && (
                      <RaceTrendCard
                        gates={activeSlice.gates}
                        styles={activeSlice.styles}
                        popularities={activeSlice.popularities}
                        classes={activeSlice.classes}
                        speedRanks={activeSlice.speedRanks}
                        speedRankReady={activeSlice.speedRankReady}
                        className="lg:col-span-2"
                      />
                    )}

                    {effectiveSection === "rotation" && (
                      <RotationFormCard
                        prevFinishes={activeSlice.prevFinishes}
                        distanceChanges={activeSlice.distanceChanges}
                        surfaceChanges={activeSlice.surfaceChanges}
                        weightDiffs={activeSlice.weightDiffs}
                        years={activeSlice.years}
                        rotations={activeSlice.rotations}
                        rideStreaks={activeSlice.rideStreaks}
                        className="lg:col-span-2"
                      />
                    )}

                    {effectiveSection === "jockey_sire" && (
                      <JockeyPedigreeCard
                        sires={activeSlice.sires}
                        broodmareSires={activeSlice.broodmareSires}
                        className="lg:col-span-2"
                      />
                    )}
                  </div>
                </div>
              ) : null
            ) : null}
          </>
        )}
      </DashboardShell>
    </section>
  )
}

function CourseButtons({
  surface,
  distances,
  onPick,
}: {
  surface: "芝" | "ダート"
  distances: number[]
  onPick: (distance: number) => void
}) {
  const dirt = surface === "ダート"
  return (
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5">
      {distances.map((distance) => (
        <button
          key={distance}
          type="button"
          onClick={() => onPick(distance)}
          className={cn(
            "min-h-11 cursor-pointer rounded-xl text-xs font-bold tabular-nums transition-colors active:translate-y-px sm:min-h-12 sm:text-sm",
            dirt
              ? "bg-[#FFF7ED] text-[#9A3412] ring-1 ring-[#EA580C]/30 hover:bg-[#FFEDD5]"
              : "bg-[#ECFDF5] text-[#14532D] ring-1 ring-[#1B4332]/25 hover:bg-[#D1FAE5]"
          )}
        >
          {surfaceShort(surface)}
          {distance}
        </button>
      ))}
    </div>
  )
}

function CourseCatalogPanel({
  selectedVenue,
  onSelectVenue,
  onSelectCourse,
}: {
  selectedVenue: string
  onSelectVenue: (venue: string) => void
  onSelectCourse: (target: CourseTarget) => void
}) {
  const activeCatalog = COURSE_CATALOG.find((item) => item.venue === selectedVenue) ?? COURSE_CATALOG[0]

  return (
    <div className="space-y-3.5">
      <section aria-label="競馬場を選択" className="rounded-2xl border border-[#E2E8E4] bg-white p-3.5 shadow-[0_2px_10px_rgba(27,67,50,0.05)] sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <p className="text-xs font-bold tracking-wide text-[#1B4332]">1. 競馬場を選ぶ</p>
          <p className="text-xs font-medium text-[#4A5568]">全{COURSE_CATALOG.length}競馬場</p>
        </div>
        <div role="tablist" aria-label="競馬場一覧" className="mt-2.5 grid grid-cols-5 gap-1.5 sm:gap-2">
          {COURSE_CATALOG.map((item) => {
            const active = item.venue === activeCatalog.venue
            return (
              <button
                key={item.venue}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectVenue(item.venue)}
                className={cn(
                  "min-h-10 cursor-pointer rounded-full px-1 text-xs transition-colors active:translate-y-px sm:min-h-11 sm:text-sm",
                  active
                    ? "bg-[#1B4332] font-bold text-white shadow-xs"
                    : "border border-[#DCE4DE] bg-[#F8F9F6] font-medium text-[#1A202C] hover:border-[#1B4332]/40 hover:bg-[#E8F1EC]"
                )}
              >
                {item.venue}
              </button>
            )
          })}
        </div>
      </section>

      <section
        aria-label={`${activeCatalog.venue}のコース一覧`}
        className="rounded-2xl border border-[#E2E8E4] bg-white p-3.5 shadow-[0_2px_10px_rgba(27,67,50,0.05)] sm:p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-heading text-lg font-bold text-[#1B4332]">
            <span aria-hidden className="h-5 w-1 rounded-full bg-[#B7791F]" />
            {activeCatalog.venue}
          </h3>
          <p className="text-xs font-medium text-[#4A5568]">
            <span className="font-bold text-[#15803D]">芝</span> {activeCatalog.turf.length} ·{" "}
            <span className="font-bold text-[#B45309]">ダート</span> {activeCatalog.dirt.length}
          </p>
        </div>

        <p className="mt-3 text-xs font-bold tracking-[0.14em] text-[#15803D]">芝</p>
        <div className="mt-2">
          <CourseButtons
            surface="芝"
            distances={activeCatalog.turf}
            onPick={(distance) => {
              onSelectCourse({ venue: activeCatalog.venue, surface: "芝", distance })
            }}
          />
        </div>

        <p className="mt-4 text-xs font-bold tracking-[0.14em] text-[#B45309]">ダート</p>
        <div className="mt-2">
          <CourseButtons
            surface="ダート"
            distances={activeCatalog.dirt}
            onPick={(distance) => {
              onSelectCourse({ venue: activeCatalog.venue, surface: "ダート", distance })
            }}
          />
        </div>
      </section>
    </div>
  )
}

export function CourseLab({
  course,
  onCourse,
  onBackToCard,
}: {
  course: CourseTarget | null
  onCourse: (course: CourseTarget | null) => void
  onBackToCard?: () => void
}) {
  const [section, setSection] = useState<DashboardSection>("summary")
  const [selectedVenue, setSelectedVenue] = useState<string>(() => course?.venue ?? "東京")
  const [state, setState] = useState<{
    key: string
    report: CourseReport | null
    error: string
  }>({ key: "", report: null, error: "" })
  const requestKey = course ? `${course.venue}|${course.surface}|${course.distance}` : ""
  const [lastRequestKey, setLastRequestKey] = useState(requestKey)
  if (lastRequestKey !== requestKey) {
    setLastRequestKey(requestKey)
    setSection("summary")
  }

  useEffect(() => {
    if (!requestKey) return
    const [venue, surface, distanceText] = requestKey.split("|")
    const requested = requestKey
    let cancel = false
    const params = new URLSearchParams({
      kind: "course",
      venue,
      surface,
      distance: distanceText,
      v: "12",
    })
    cachedJson<{ report?: CourseReport; error?: string }>(`/api/profile?${params.toString()}`)
      .then((data) => {
        if (cancel) return
        if (!data.report) {
          setState({ key: requested, report: null, error: data.error || "コース成績を取得できませんでした。" })
          return
        }
        setState({ key: requested, report: data.report, error: "" })
      })
      .catch((reason: unknown) => {
        if (!cancel) {
          setState({
            key: requested,
            report: null,
            error: reason instanceof Error ? reason.message : "コース成績を取得できませんでした。",
          })
        }
      })
    return () => {
      cancel = true
    }
  }, [requestKey])

  const settled = Boolean(requestKey) && state.key === requestKey
  const loading = Boolean(requestKey) && !settled
  const ready = settled ? state.report : null
  const error = settled ? state.error : ""

  const effectiveSection: DashboardSection = !course ? "search" : section
  const courseTitle = course ? `${course.venue} ${surfaceShort(course.surface)}${course.distance}m` : "データ検索"
  const shellTitle = !course || effectiveSection === "search" ? "データ検索" : courseTitle
  const showAnalysisNav = Boolean(course && ready && !loading && ready.summary.starts > 0 && effectiveSection !== "search")

  return (
    <section aria-label={course && effectiveSection !== "search" ? "コース詳細" : "データ検索"}>
      <DashboardShell
        labMode="course"
        title={shellTitle}
        badge={course && effectiveSection !== "search" ? "過去5年" : undefined}
        section={effectiveSection}
        onSectionChange={(next) => {
          if (!course && next !== "search") return
          if (next === "search" && course) setSelectedVenue(course.venue)
          setSection(next)
        }}
        showAnalysisNav={showAnalysisNav}
        headerActions={
          <>
            {course && effectiveSection !== "search" ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedVenue(course.venue)
                  onCourse(null)
                  setSection("search")
                }}
                className="inline-flex min-h-9 cursor-pointer items-center rounded-full border border-[#1B4332]/25 bg-white px-3.5 text-xs font-semibold text-[#1B4332] transition-colors hover:bg-[#E8F1EC]"
              >
                ← コース一覧
              </button>
            ) : course && effectiveSection === "search" ? (
              <button
                type="button"
                onClick={() => setSection("summary")}
                className="inline-flex min-h-9 cursor-pointer items-center rounded-full border border-[#1B4332]/25 bg-white px-3.5 text-xs font-semibold text-[#1B4332] transition-colors hover:bg-[#E8F1EC]"
              >
                ← {courseTitle}に戻る
              </button>
            ) : null}
            <BackToCard onClick={onBackToCard} />
          </>
        }
      >
        {effectiveSection === "search" ? (
          <CourseCatalogPanel
            selectedVenue={selectedVenue}
            onSelectVenue={setSelectedVenue}
            onSelectCourse={(next) => {
              setSelectedVenue(next.venue)
              onCourse(next)
              setSection("summary")
            }}
          />
        ) : (
          <>
            {loading ? (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-[#E2E8E4] bg-white px-4 py-10 text-center text-sm text-[#4A5568]"
              >
                <span aria-hidden className="inline-block size-5 animate-spin rounded-full border-2 border-[#DCE4DE] border-t-[#1B4332]" />
                <span>コース成績を読み込み中…</span>
              </div>
            ) : null}
            {error ? (
              <p className="rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                {error}
              </p>
            ) : null}
            {ready && !loading ? (
              ready.summary.starts === 0 ? (
                <p className="rounded-2xl border border-[#E2E8E4] bg-white px-4 py-10 text-center text-sm text-[#4A5568]">
                  この期間の出走データはありません。
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {effectiveSection === "summary" && (
                    <>
                      <SummaryCard
                        heading="全レース通算"
                        badge={course?.surface}
                        summary={ready.summary}
                        from={ready.from}
                        to={ready.to}
                        truncated={ready.truncated}
                      />
                      <BiasCard buys={ready.buys} fades={ready.fades} minStarts={30} />
                    </>
                  )}

                  {effectiveSection === "course_trend" && (
                    <RaceTrendCard
                      gates={ready.gates}
                      styles={ready.styles}
                      popularities={ready.popularities}
                      classes={ready.classes}
                      speedRanks={ready.speedRanks}
                      speedRankReady={ready.speedRankReady}
                      className="lg:col-span-2"
                    />
                  )}

                  {effectiveSection === "rotation" && (
                    <RotationFormCard
                      prevFinishes={ready.prevFinishes}
                      distanceChanges={ready.distanceChanges}
                      surfaceChanges={ready.surfaceChanges}
                      weightDiffs={ready.weightDiffs}
                      years={ready.years}
                      rotations={ready.rotations}
                      rideStreaks={ready.rideStreaks}
                      className="lg:col-span-2"
                    />
                  )}

                  {effectiveSection === "jockey_sire" && (
                    <CourseRankingCard
                      jockeys={ready.jockeys}
                      sires={ready.sires}
                      broodmareSires={ready.broodmareSires ?? []}
                      className="lg:col-span-2"
                    />
                  )}
                </div>
              )
            ) : null}
          </>
        )}
      </DashboardShell>
    </section>
  )
}

function stakesGradeBadgeClass(grade: StakesGrade) {
  if (grade === "G1") return "bg-[#B7791F] text-white shadow-xs"
  if (grade === "G2") return "bg-[#1B4332] text-white shadow-xs"
  if (grade === "G3") return "border border-[#1B4332]/30 bg-[#E8F1EC] text-[#1B4332]"
  if (grade === "J・G1") return "border border-[#B7791F] bg-[#FDF6E7] text-[#975A16]"
  return "border border-[#CBD5CE] bg-[#F4F6F3] text-[#4A5568]"
}

function prefetchStakesData(id: string) {
  void cachedJson<RawStakesDataset>(stakesDataUrl(id), "low").catch(() => {})
}

function StakesCatalogPanel({
  selectedMonth,
  onSelectMonth,
  onSelectStakes,
}: {
  selectedMonth: number | null
  onSelectMonth: (month: number) => void
  onSelectStakes: (item: StakesCatalogItem) => void
}) {
  const listRef = useRef<HTMLElement>(null)
  const monthRaces = useMemo(
    () => (selectedMonth !== null ? stakesByMonth(selectedMonth) : []),
    [selectedMonth]
  )

  const monthCounts = useMemo(
    () =>
      STAKES_MONTHS.map((month) => {
        const list = stakesByMonth(month)
        const g1 = list.filter((item) => item.grade === "G1").length
        return { month, total: list.length, g1 }
      }),
    []
  )

  function handleMonthClick(month: number) {
    onSelectMonth(month)
    const races = stakesByMonth(month)
    for (const item of races.filter((r) => r.grade === "G1").slice(0, 3)) {
      prefetchStakesData(item.id)
    }
    window.requestAnimationFrame(() => {
      listRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" })
    })
  }

  return (
    <div className="space-y-3.5">
      <section
        aria-label="開催月を選択"
        className="rounded-2xl border border-[#E2E8E4] bg-white p-3.5 shadow-[0_2px_10px_rgba(27,67,50,0.05)] sm:p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <p className="text-xs font-bold tracking-wide text-[#1B4332] sm:text-sm">1. 開催月を選ぶ</p>
          <p className="text-xs font-medium text-[#4A5568]">JRA重賞（過去最大10年）</p>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:gap-2.5">
          {monthCounts.map(({ month, total, g1 }) => {
            const active = selectedMonth === month
            return (
              <button
                key={month}
                type="button"
                aria-pressed={active}
                onClick={() => handleMonthClick(month)}
                className={cn(
                  "flex min-h-12 cursor-pointer items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left transition-colors active:translate-y-px sm:min-h-[52px] sm:px-4",
                  active
                    ? "border-[#1B4332] bg-[#1B4332] text-white shadow-xs"
                    : "border-[#DCE4DE] bg-[#F8F9F6] text-[#1A202C] hover:border-[#1B4332]/45 hover:bg-[#E8F1EC]"
                )}
              >
                <span className="text-sm font-bold tabular-nums sm:text-base">{month}月</span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {g1 > 0 ? (
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-0.5 text-[10px] leading-none font-bold tabular-nums",
                        active
                          ? "bg-[#FDF6E7] text-[#975A16]"
                          : "border border-[#B7791F]/40 bg-[#FDF6E7] text-[#975A16]"
                      )}
                    >
                      G1 {g1}
                    </span>
                  ) : null}
                  <span
                    className={cn(
                      "text-[11px] font-medium tabular-nums sm:text-xs",
                      active ? "text-white/85" : "text-[#4A5568]"
                    )}
                  >
                    {total}重賞
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </section>

      {selectedMonth !== null ? (
        <section
          ref={listRef}
          aria-label={`${selectedMonth}月のJRA重賞一覧`}
          className="rounded-2xl border border-[#E2E8E4] bg-white p-3.5 shadow-[0_2px_10px_rgba(27,67,50,0.05)] sm:p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8E4] pb-3">
            <h3 className="flex items-center gap-2 font-heading text-base font-bold text-[#1B4332] sm:text-lg">
              <span aria-hidden className="h-5 w-1 rounded-full bg-[#B7791F]" />
              {selectedMonth}月のJRA重賞一覧
            </h3>
            <span className="text-xs font-medium tabular-nums text-[#4A5568]">全{monthRaces.length}レース</span>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {monthRaces.map((item) => {
              const isG1 = item.grade === "G1"
              return (
                <button
                  key={item.id}
                  type="button"
                  onPointerEnter={() => prefetchStakesData(item.id)}
                  onTouchStart={() => prefetchStakesData(item.id)}
                  onClick={() => {
                    onSelectStakes(item)
                  }}
                  className={cn(
                    "flex min-h-13 cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors active:translate-y-px",
                    isG1
                      ? "border-[#B7791F]/40 bg-[#FDF6E7]/55 hover:border-[#B7791F] hover:bg-[#FDF6E7]"
                      : "border-[#DCE4DE] bg-[#F8F9F6] hover:border-[#1B4332]/45 hover:bg-[#E8F1EC]"
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={cn(
                        "inline-flex min-w-11 shrink-0 items-center justify-center rounded-md px-1.5 py-1 text-[11px] leading-none font-bold tracking-wide",
                        stakesGradeBadgeClass(item.grade)
                      )}
                    >
                      {item.grade}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-[#1A202C]">{item.name}</p>
                      <p className="mt-0.5 text-[11px] font-medium tabular-nums text-[#4A5568]">
                        {item.venue} {surfaceShort(item.surface)}
                        {item.distance}m
                      </p>
                    </div>
                  </div>
                  <svg
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                    className="size-4 shrink-0 text-[#1B4332]/70"
                  >
                    <path d="M7.5 5.5L12.5 10l-5 4.5" />
                  </svg>
                </button>
              )
            })}
          </div>
          <p className="mt-3 text-xs leading-relaxed text-[#4A5568]">
            ※ 開催時期が年によって前後する重賞は代表的な開催月に分類しています。
          </p>
        </section>
      ) : null}
    </div>
  )
}

export function StakesLab({
  stakesId,
  jockeyName,
  onStakes,
  onJockey,
  onBackToCard,
}: {
  stakesId: string
  jockeyName: string
  onStakes: (id: string) => void
  onJockey: (name: string) => void
  onBackToCard?: () => void
}) {
  const item = stakesId ? findStakesById(stakesId) : null
  const [section, setSection] = useState<DashboardSection>("summary")
  const [selectedMonth, setSelectedMonth] = useState<number | null>(() => item?.month ?? null)
  const [lastStakesId, setLastStakesId] = useState(stakesId)
  if (lastStakesId !== stakesId) {
    setLastStakesId(stakesId)
    setSection("summary")
    if (item) setSelectedMonth(item.month)
  }

  const [state, setState] = useState<{
    key: string
    dataset: DecodedStakesDataset | null
    error: string
  }>({ key: "", dataset: null, error: "" })

  const [globalJockeys, setGlobalJockeys] = useState<NameCount[]>([])
  const [namesLoaded, setNamesLoaded] = useState(false)
  const [namesLoading, setNamesLoading] = useState(false)

  function ensureJockeyNamesLoaded() {
    if (namesLoaded || namesLoading) return
    setNamesLoading(true)
    cachedJson<{ jockeys?: NameCount[] }>("/api/search?part=names&scope=jockeys")
      .then((data) => {
        setGlobalJockeys(Array.isArray(data.jockeys) ? data.jockeys : [])
        setNamesLoaded(true)
      })
      .catch(() => {})
      .finally(() => {
        setNamesLoading(false)
      })
  }

  useEffect(() => {
    if (!item) return
    const requested = item.id
    let cancel = false
    cachedJson<RawStakesDataset>(stakesDataUrl(requested))
      .then((raw) => {
        if (cancel) return
        setState({ key: requested, dataset: decodeStakesDataset(raw), error: "" })
      })
      .catch((reason: unknown) => {
        if (!cancel) {
          setState({
            key: requested,
            dataset: null,
            error: reason instanceof Error ? reason.message : "重賞データを取得できませんでした。",
          })
        }
      })
    return () => {
      cancel = true
    }
  }, [item])

  const settled = Boolean(item) && state.key === item?.id
  const loading = Boolean(item) && !settled
  const dataset = settled ? state.dataset : null
  const error = settled ? state.error : ""

  const report = useMemo(() => {
    if (!dataset) return null
    return aggregateStakesDataset(dataset, jockeyName)
  }, [dataset, jockeyName])

  const jockeyOptions = useMemo(
    () => mergeStakesJockeyOptions(dataset?.raceJockeys ?? [], globalJockeys),
    [dataset, globalJockeys]
  )

  const effectiveSection: DashboardSection = !item ? "search" : section
  const isJockeyFiltered = Boolean(jockeyName.trim())
  const hasJockeyStarts = Boolean(report && report.summary.starts > 0)
  const showAnalysisNav = Boolean(item && report && !loading && hasJockeyStarts && effectiveSection !== "search")

  const shellTitle = !item || effectiveSection === "search" ? "データ検索" : item.name
  const periodBadge =
    item && effectiveSection !== "search"
      ? isJockeyFiltered
        ? `${item.grade}・${jockeyName}`
        : dataset && dataset.editions > 0
          ? `${item.grade}・過去${dataset.editions}年`
          : item.grade
      : undefined

  return (
    <section aria-label={item && effectiveSection !== "search" ? `${item.name}詳細` : "データ検索"}>
      <DashboardShell
        labMode="stakes"
        title={shellTitle}
        badge={periodBadge}
        hideJockeyRanking={isJockeyFiltered}
        section={effectiveSection}
        onSectionChange={(next) => {
          if (!item && next !== "search") return
          if (next === "search" && item) setSelectedMonth(item.month)
          setSection(next)
        }}
        showAnalysisNav={showAnalysisNav}
        headerActions={
          <>
            {item && effectiveSection !== "search" ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedMonth(item.month)
                  onStakes("")
                  setSection("search")
                }}
                className="inline-flex min-h-9 cursor-pointer items-center rounded-full border border-[#1B4332]/25 bg-white px-3.5 text-xs font-semibold text-[#1B4332] transition-colors hover:bg-[#E8F1EC]"
              >
                ← 重賞一覧
              </button>
            ) : item && effectiveSection === "search" ? (
              <button
                type="button"
                onClick={() => setSection("summary")}
                className="inline-flex min-h-9 cursor-pointer items-center rounded-full border border-[#1B4332]/25 bg-white px-3.5 text-xs font-semibold text-[#1B4332] transition-colors hover:bg-[#E8F1EC]"
              >
                ← {item.name}に戻る
              </button>
            ) : null}
            <BackToCard onClick={onBackToCard} />
          </>
        }
      >
        {effectiveSection === "search" ? (
          <StakesCatalogPanel
            selectedMonth={selectedMonth}
            onSelectMonth={setSelectedMonth}
            onSelectStakes={(next) => {
              setSelectedMonth(next.month)
              onStakes(next.id)
              setSection("summary")
            }}
          />
        ) : (
          <>
            {loading ? (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-[#E2E8E4] bg-white px-4 py-10 text-center text-sm text-[#4A5568]"
              >
                <span aria-hidden className="inline-block size-5 animate-spin rounded-full border-2 border-[#DCE4DE] border-t-[#1B4332]" />
                <span>重賞データを読み込み中…</span>
              </div>
            ) : null}
            {error ? (
              <p className="rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                {error}
              </p>
            ) : null}
            {dataset && report && !loading ? (
              <div className="space-y-4">
                <section
                  aria-label="この重賞での騎手別成績を検索"
                  className="rounded-2xl border border-[#E2E8E4] bg-white p-3.5 shadow-[0_2px_10px_rgba(27,67,50,0.05)] sm:p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#1B4332] sm:text-sm">
                      <span aria-hidden className="h-3.5 w-1 rounded-full bg-[#B7791F]" />
                      この重賞での騎手別成績を検索
                    </p>
                    {isJockeyFiltered ? (
                      <button
                        type="button"
                        onClick={() => {
                          onJockey("")
                          setSection("summary")
                        }}
                        className="inline-flex min-h-8 cursor-pointer items-center rounded-full border border-[#B7791F]/45 bg-[#FDF6E7] px-3 text-xs font-bold text-[#975A16] transition-colors hover:bg-[#FCECC9]"
                      >
                        全体成績に戻す
                      </button>
                    ) : null}
                  </div>
                  {isJockeyFiltered ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#4A5568]">
                      <span className="inline-flex items-center rounded-full bg-[#1B4332] px-2.5 py-1 font-bold text-white">
                        絞り込み中：{jockeyName}
                      </span>
                      <span className="tabular-nums">
                        {report.summary.starts > 0 ? `${report.summary.starts}走ヒット` : "騎乗実績なし"}
                      </span>
                    </div>
                  ) : null}
                  <div className="mt-2.5">
                    <NameSuggest
                      field="jockeys"
                      label="騎手"
                      placeholder="騎手名"
                      stats={jockeyOptions}
                      include={[]}
                      excluded={[]}
                      loading={namesLoading}
                      onOpen={ensureJockeyNamesLoaded}
                      onPick={(next) => {
                        onJockey(next)
                        setSection("summary")
                      }}
                    />
                  </div>
                </section>

                {report.summary.starts === 0 ? (
                  <div className="space-y-3 rounded-2xl border border-[#E2E8E4] bg-white px-4 py-10 text-center">
                    <p className="text-base font-bold text-[#1B4332]">
                      {isJockeyFiltered ? "この重賞での騎乗データがありません" : "この重賞の出走データはありません。"}
                    </p>
                    {isJockeyFiltered ? (
                      <>
                        <p className="text-xs leading-relaxed text-[#4A5568] sm:text-sm">
                          {jockeyName}騎手は、対象期間（{slashDate(dataset.from)} 〜 {slashDate(dataset.to)}）の{item?.name}での騎乗データがありません。
                        </p>
                        <div>
                          <button
                            type="button"
                            onClick={() => {
                              onJockey("")
                              setSection("summary")
                            }}
                            className="inline-flex min-h-10 cursor-pointer items-center rounded-full bg-[#1B4332] px-4 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#143527] sm:text-sm"
                          >
                            {item?.name}の全体成績に戻る
                          </button>
                        </div>
                      </>
                    ) : null}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    {effectiveSection === "summary" && (
                      <>
                        <SummaryCard
                          heading={
                            isJockeyFiltered
                              ? `${jockeyName}（${item?.name ?? ""}限定）`
                              : `${item?.venue ?? ""} ${surfaceShort(item?.surface ?? "芝")}${item?.distance ?? 0}m（全${dataset.editions}回）`
                          }
                          badge={isJockeyFiltered ? "騎手絞り込み" : item?.grade}
                          summary={report.summary}
                          from={report.from}
                          to={report.to}
                          truncated={report.truncated}
                        />
                        <BiasCard buys={report.buys} fades={report.fades} minStarts={report.minStarts} />
                      </>
                    )}

                    {effectiveSection === "course_trend" && (
                      <RaceTrendCard
                        gates={report.gates}
                        styles={report.styles}
                        popularities={report.popularities}
                        speedRanks={report.speedRanks}
                        speedRankReady={report.speedRankReady}
                        className="lg:col-span-2"
                      />
                    )}

                    {effectiveSection === "rotation" && (
                      <RotationFormCard
                        prevFinishes={report.prevFinishes}
                        distanceChanges={report.distanceChanges}
                        surfaceChanges={report.surfaceChanges}
                        weightDiffs={report.weightDiffs}
                        years={report.years}
                        rotations={report.rotations}
                        rideStreaks={report.rideStreaks}
                        className="lg:col-span-2"
                      />
                    )}

                    {effectiveSection === "jockey_sire" &&
                      (isJockeyFiltered ? (
                        <JockeyPedigreeCard
                          sires={report.sires}
                          broodmareSires={report.broodmareSires}
                          className="lg:col-span-2"
                        />
                      ) : (
                        <CourseRankingCard
                          jockeys={report.jockeys}
                          sires={report.sires}
                          broodmareSires={report.broodmareSires}
                          className="lg:col-span-2"
                        />
                      ))}
                  </div>
                )}
              </div>
            ) : null}
          </>
        )}
      </DashboardShell>
    </section>
  )
}

export function PedigreeLab({
  kind,
  name,
  courseKey,
  onKind,
  onName,
  onCourse,
  onBackToCard,
}: {
  kind: PedigreeKind
  name: string
  courseKey: string
  onKind: (kind: PedigreeKind) => void
  onName: (name: string) => void
  onCourse: (key: string) => void
  onBackToCard?: () => void
}) {
  const [index, setIndex] = useState<PedigreeIndex | null>(null)
  const [indexLoaded, setIndexLoaded] = useState(false)
  const [indexLoading, setIndexLoading] = useState(false)
  const [indexError, setIndexError] = useState("")
  const [section, setSection] = useState<DashboardSection>("summary")
  const [lastName, setLastName] = useState(name)
  if (lastName !== name) {
    setLastName(name)
    setSection("summary")
  }

  const [state, setState] = useState<{
    key: string
    report: PedigreeReport | null
    error: string
  }>({ key: "", report: null, error: "" })

  function ensureIndexLoaded() {
    if (indexLoaded || indexLoading) return
    setIndexLoading(true)
    setIndexError("")
    cachedJson<PedigreeIndex>(pedigreeIndexUrl())
      .then((data) => {
        setIndex(data)
        setIndexLoaded(true)
      })
      .catch((reason: unknown) => {
        setIndexError(reason instanceof Error ? reason.message : "血統名簿を取得できませんでした。")
      })
      .finally(() => {
        setIndexLoading(false)
      })
  }

  useEffect(() => {
    if (!name) return
    const item = findPedigreeByName(index, kind, name)
    if (!item && !indexLoaded) {
      ensureIndexLoaded()
      return
    }
    if (!item) {
      setState({ key: `${kind}:${name}`, report: null, error: "候補にない血統名です。" })
      return
    }
    let cancel = false
    const requested = `${kind}:${item.id}`
    cachedJson<PedigreeReport>(pedigreeDataUrl(kind, item.id))
      .then((report) => {
        if (cancel) return
        setState({ key: requested, report, error: "" })
      })
      .catch((reason: unknown) => {
        if (!cancel) {
          setState({
            key: requested,
            report: null,
            error: reason instanceof Error ? reason.message : "血統データを取得できませんでした。",
          })
        }
      })
    return () => {
      cancel = true
    }
  }, [kind, name, index, indexLoaded])

  const catalogItem = findPedigreeByName(index, kind, name)
  const stateKey = catalogItem ? `${kind}:${catalogItem.id}` : `${kind}:${name}`
  const settled = Boolean(name) && state.key === stateKey
  const loading = Boolean(name) && !settled
  const ready = settled ? state.report : null
  const error = settled ? state.error : ""
  const selected = ready?.courses.find((course) => course.key === courseKey && listedCourse(course)) ?? null
  const effectiveSection: DashboardSection = !name ? "search" : section
  const showAnalysisNav = Boolean(name && ready && !loading && ready.summary.starts > 0 && effectiveSection !== "search")

  const names = pedigreeNameCounts(kind === "sire" ? index?.sires ?? [] : index?.broodmareSires ?? [])
  const activeSlice = selected && ready
    ? {
        heading: courseLabel(selected.venue, selected.surface, selected.distance),
        badge: `${selected.summary.starts}走`,
        summary: selected.summary,
        buys: selected.buys,
        fades: selected.fades,
        minStarts: 8,
        venues: undefined as StatLine[] | undefined,
        distances: undefined as StatLine[] | undefined,
        gates: selected.gates,
        styles: selected.styles,
        popularities: selected.popularities,
        classes: selected.classes,
        prevFinishes: selected.prevFinishes,
        distanceChanges: selected.distanceChanges,
        surfaceChanges: selected.surfaceChanges,
        weightDiffs: selected.weightDiffs,
        years: selected.years.length > 0 ? selected.years : ready.years,
        rotations: selected.rotations,
        rideStreaks: selected.rideStreaks,
        trackConditions: selected.trackConditions,
        nicks: selected.nicks.length > 0 ? selected.nicks : ready.nicks,
        jockeys: selected.jockeys.length > 0 ? selected.jockeys : ready.jockeys,
      }
    : ready
      ? {
          heading: ready.name,
          badge: kind === "sire" ? "種牡馬・通算" : "母父・通算",
          summary: ready.summary,
          buys: ready.buys,
          fades: ready.fades,
          minStarts: 20,
          venues: ready.venues,
          distances: ready.distances,
          gates: ready.gates,
          styles: ready.styles,
          popularities: ready.popularities,
          classes: ready.classes,
          prevFinishes: ready.prevFinishes,
          distanceChanges: ready.distanceChanges,
          surfaceChanges: ready.surfaceChanges,
          weightDiffs: ready.weightDiffs,
          years: ready.years,
          rotations: ready.rotations,
          rideStreaks: ready.rideStreaks,
          trackConditions: ready.trackConditions,
          nicks: ready.nicks,
          jockeys: ready.jockeys,
        }
      : null

  const filteredVenues = ready
    ? COURSE_CATALOG.map(({ venue }) => {
        const found = ready.venues.find((line) => line.key === venue)
        return found ?? { key: venue, label: venue, summary: EMPTY_SUMMARY }
      })
    : []

  return (
    <section aria-label={name && effectiveSection !== "search" ? `${name}詳細` : "血統別データ"}>
      <DashboardShell
        labMode="pedigree"
        title={!name || effectiveSection === "search" ? "血統別データ" : name}
        badge={
          name && effectiveSection !== "search"
            ? kind === "sire"
              ? "種牡馬・過去5年"
              : "母父・過去5年"
            : undefined
        }
        section={effectiveSection}
        onSectionChange={(next) => {
          if (!name && next !== "search") return
          setSection(next)
        }}
        showAnalysisNav={showAnalysisNav}
        headerActions={<BackToCard onClick={onBackToCard} />}
      >
        {effectiveSection === "search" ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[#E2E8E4] bg-white p-3.5 shadow-[0_2px_10px_rgba(27,67,50,0.05)] sm:p-4">
              <p className="mb-2 text-xs font-bold tracking-wide text-[#1B4332] sm:text-sm">種牡馬 / 母父を選ぶ</p>
              <div className="mb-3 inline-flex rounded-full border border-[#E2E8E4] bg-[#F4F6F3] p-1">
                {(
                  [
                    { id: "sire" as const, label: "種牡馬" },
                    { id: "broodmareSire" as const, label: "母父" },
                  ]
                ).map((tab) => {
                  const active = kind === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        onKind(tab.id)
                        onName("")
                        ensureIndexLoaded()
                      }}
                      className={cn(
                        "min-h-8 cursor-pointer rounded-full px-3 text-xs font-medium transition-colors sm:min-h-9 sm:px-4 sm:text-sm",
                        active ? "bg-[#1B4332] font-bold text-white" : "text-[#4A5568] hover:text-[#1B4332]"
                      )}
                    >
                      {tab.label}
                    </button>
                  )
                })}
              </div>
              <NameSuggest
                field="sires"
                label={kind === "sire" ? "種牡馬" : "母父"}
                placeholder={kind === "sire" ? "種牡馬名" : "母父名"}
                stats={names}
                include={name ? [name] : []}
                excluded={[]}
                loading={indexLoading}
                onOpen={ensureIndexLoaded}
                onPick={(next) => {
                  onName(next)
                  setSection("summary")
                }}
              />
              {indexError ? <p className="mt-2 text-sm text-amber-700">{indexError}</p> : null}
              <p className="mt-3 text-xs leading-relaxed text-[#4A5568] sm:text-sm">
                過去5年・中央10場の出走数上位200頭（種牡馬・母父それぞれ）を静的データから表示します。
              </p>
            </div>
          </div>
        ) : (
          <>
            {loading ? (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-[#E2E8E4] bg-white px-4 py-10 text-center text-sm text-[#4A5568]"
              >
                <span aria-hidden className="inline-block size-5 animate-spin rounded-full border-2 border-[#DCE4DE] border-t-[#1B4332]" />
                <span>血統データを読み込み中…</span>
              </div>
            ) : null}
            {error ? (
              <p className="rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>
            ) : null}
            {ready && !loading ? (
              ready.summary.starts === 0 ? (
                <p className="rounded-2xl border border-[#E2E8E4] bg-white px-4 py-10 text-center text-sm text-[#4A5568]">
                  この期間の血統データはありません。
                </p>
              ) : activeSlice ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onName("")
                        setSection("search")
                      }}
                      className="inline-flex min-h-9 cursor-pointer items-center rounded-full border border-[#1B4332]/25 bg-white px-3.5 text-xs font-semibold text-[#1B4332] transition-colors hover:bg-[#E8F1EC]"
                    >
                      ← 血統一覧
                    </button>
                    <NameSuggest
                      field="sires"
                      label={kind === "sire" ? "種牡馬" : "母父"}
                      placeholder={kind === "sire" ? "種牡馬名" : "母父名"}
                      stats={names}
                      include={[name]}
                      excluded={[]}
                      loading={indexLoading}
                      onOpen={ensureIndexLoaded}
                      onPick={(next) => {
                        if (next !== name) onName(next)
                      }}
                    />
                  </div>

                  <CourseChips
                    key={`${kind}:${name}`}
                    courses={ready.courses.filter(listedCourse)}
                    selected={selected && listedCourse(selected) ? selected.key : ""}
                    onSelect={onCourse}
                  />

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    {effectiveSection === "summary" && (
                      <>
                        <SummaryCard
                          heading={activeSlice.heading}
                          badge={activeSlice.badge}
                          summary={activeSlice.summary}
                          from={ready.from}
                          to={ready.to}
                          truncated={false}
                        />
                        <BiasCard buys={activeSlice.buys} fades={activeSlice.fades} minStarts={activeSlice.minStarts} />
                        {activeSlice.venues && activeSlice.distances ? (
                          <JockeyVenueDistanceCard
                            venues={filteredVenues}
                            distances={activeSlice.distances}
                            className="lg:col-span-2"
                          />
                        ) : null}
                      </>
                    )}

                    {effectiveSection === "course_trend" && (
                      <>
                        <RaceTrendCard
                          gates={activeSlice.gates}
                          styles={activeSlice.styles}
                          popularities={activeSlice.popularities}
                          classes={activeSlice.classes}
                          speedRanks={[]}
                          speedRankReady={false}
                          className="lg:col-span-2"
                        />
                        <TrackConditionCard trackConditions={activeSlice.trackConditions} className="lg:col-span-2" />
                      </>
                    )}

                    {effectiveSection === "rotation" && (
                      <RotationFormCard
                        prevFinishes={activeSlice.prevFinishes}
                        distanceChanges={activeSlice.distanceChanges}
                        surfaceChanges={activeSlice.surfaceChanges}
                        weightDiffs={activeSlice.weightDiffs}
                        years={activeSlice.years}
                        rotations={activeSlice.rotations}
                        rideStreaks={activeSlice.rideStreaks}
                        className="lg:col-span-2"
                      />
                    )}

                    {effectiveSection === "jockey_sire" && (
                      <PedigreeAffinityCard
                        kind={kind}
                        nicks={activeSlice.nicks}
                        jockeys={activeSlice.jockeys}
                        className="lg:col-span-2"
                      />
                    )}
                  </div>
                </div>
              ) : null
            ) : null}
          </>
        )}
      </DashboardShell>
    </section>
  )
}

export type { CourseTarget }

"use client"

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { NameSuggest } from "@/components/name-suggest"
import { cachedJson } from "@/lib/client-cache"
import { COURSE_CATALOG, courseLabel, isKnownVenue, surfaceShort } from "@/lib/courses"
import type { NameCount } from "@/lib/name-rank"
import type { BiasItem, CourseReport, CourseSlice, JockeyReport, StatLine } from "@/lib/profile-agg"
import { recordLabel, type Summary } from "@/lib/stats"
import { cn } from "@/lib/utils"

type CourseTarget = { venue: string; surface: string; distance: number }
type LabTab = "jockey" | "course"
type DashboardSection = "summary" | "course_trend" | "rotation" | "jockey_sire" | "search"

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

export function labQueryFrom(params: URLSearchParams) {
  const next = new URLSearchParams()
  for (const key of ["lab", "jockey", "jcourse", "venue", "surface", "distance"]) {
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
}: {
  value: number
  starts: number
  kind: "win" | "place"
  size?: "table" | "hero" | "card"
}) {
  const tone = roiTone(value, starts)
  const hot = kind === "win" ? "font-bold text-[#15803D]" : "font-bold text-[#0369A1]"
  return (
    <span
      className={cn(
        "tabular-nums",
        size === "hero" && "text-xl leading-none sm:text-2xl xl:text-[26px]",
        size === "card" && "text-[13px] leading-none font-bold sm:text-sm",
        size === "table" && "text-xs leading-none sm:text-sm",
        tone === "empty" && "text-[#718096]",
        tone === "flat" && "text-[#1A202C]",
        tone === "cold" && "font-bold text-[#B45309]",
        tone === "hot" && hot
      )}
      title={tone === "hot" ? "回収率100%以上" : tone === "cold" ? "回収率60%未満" : undefined}
    >
      {tone === "empty" ? "—" : `${value.toFixed(1)}%`}
    </span>
  )
}

function RateNum({ value, starts, className }: { value: number; starts: number; className?: string }) {
  return <span className={cn("tabular-nums", className)}>{starts > 0 ? `${value.toFixed(1)}%` : "—"}</span>
}

function rowTone(summary: Summary) {
  if (summary.starts > 0 && (summary.winRoi >= 100 || summary.placeRoi >= 100)) {
    return { row: "bg-[#ECFDF5]", sticky: "bg-[#ECFDF5]" }
  }
  if (summary.starts > 0 && summary.winRoi < 60) {
    return { row: "bg-[#FFFBEB]", sticky: "bg-[#FFFBEB]" }
  }
  return { row: "bg-white", sticky: "bg-white" }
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

function navItemsFor(labMode: LabTab) {
  if (labMode !== "jockey") return NAV_ITEMS
  return NAV_ITEMS.map((item) => {
    if (item.id === "jockey_sire") {
      return { ...item, label: "血統データ（種牡馬・母父）", short: "血統データ（種牡馬・母父）" }
    }
    if (item.id === "search") {
      return { ...item, label: "騎手検索", short: "騎手検索" }
    }
    return item
  })
}

function mobileNavItemsFor(labMode: LabTab) {
  if (labMode !== "jockey") return MOBILE_NAV_ITEMS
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
          node: <RateNum value={summary.winRate} starts={summary.starts} className="text-xl leading-none font-bold text-[#1A202C] sm:text-2xl xl:text-[26px]" />,
        },
        {
          label: "複勝率",
          node: <RateNum value={summary.showRate} starts={summary.starts} className="text-xl leading-none font-bold text-[#1A202C] sm:text-2xl xl:text-[26px]" />,
        },
        {
          label: "単勝回収",
          node: <RoiNum value={summary.winRoi} starts={summary.starts} kind="win" size="hero" />,
        },
        {
          label: "複勝回収",
          node: <RoiNum value={summary.placeRoi} starts={summary.starts} kind="place" size="hero" />,
        },
      ].map((item) => (
        <div key={item.label} className="rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-2.5 py-3 text-center">
          <p className="text-xs font-semibold tracking-wide text-[#4A5568]">{item.label}</p>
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
                <div
                  className={cn(
                    "mt-2 grid grid-cols-2 gap-y-1.5 rounded-lg border bg-white/80 px-2 py-1.5 sm:px-2.5 sm:py-2",
                    buy ? "border-[#86EFAC]/60" : "border-[#FCD34D]/60"
                  )}
                >
                  <div className="flex items-baseline justify-between gap-1 pr-2 whitespace-nowrap sm:pr-2.5">
                    <span className="text-[11px] font-medium text-[#4A5568]">勝率</span>
                    <RateNum
                      value={item.summary.winRate}
                      starts={item.summary.starts}
                      className="text-[13px] leading-none font-bold text-[#1A202C] sm:text-sm"
                    />
                  </div>
                  <div className="flex items-baseline justify-between gap-1 border-l border-[#DCE4DE] pl-2 whitespace-nowrap sm:pl-2.5">
                    <span className="text-[11px] font-medium text-[#4A5568]">複勝率</span>
                    <RateNum
                      value={item.summary.showRate}
                      starts={item.summary.starts}
                      className="text-[13px] leading-none font-bold text-[#1A202C] sm:text-sm"
                    />
                  </div>
                  <div className="flex items-baseline justify-between gap-1 pr-2 whitespace-nowrap sm:pr-2.5">
                    <span className="text-[11px] font-medium text-[#4A5568]">単回収率</span>
                    <RoiNum value={item.summary.winRoi} starts={item.summary.starts} kind="win" size="card" />
                  </div>
                  <div className="flex items-baseline justify-between gap-1 border-l border-[#DCE4DE] pl-2 whitespace-nowrap sm:pl-2.5">
                    <span className="text-[11px] font-medium text-[#4A5568]">複回収率</span>
                    <RoiNum value={item.summary.placeRoi} starts={item.summary.starts} kind="place" size="card" />
                  </div>
                </div>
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
    <>
      {/* スマホ用：2段組コンパクト一覧（横スクロールなし） */}
      <div className="overflow-hidden rounded-xl border border-[#E2E8E4] bg-white sm:hidden">
        <div className="flex items-center justify-between gap-2 border-b border-[#E2E8E4] bg-[#F4F6F3] px-2.5 py-1.5 text-[11px] font-bold tracking-wide text-[#1B4332]">
          <span>{head} / 着度数</span>
          <span>勝率・複勝 / 単回・複回</span>
        </div>
        <ul className="divide-y divide-[#E2E8E4]">
          {lines.map((line) => {
            const tone = rowTone(line.summary)
            return (
              <li key={line.key} className={cn("px-2.5 py-2", tone.row)}>
                {/* 上段：項目名 ＋ 走数・勝率・複勝率 */}
                <div className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-xs leading-tight font-bold text-[#1A202C]">
                    {line.label}
                  </span>
                  <div className="flex shrink-0 items-baseline gap-2 tabular-nums">
                    <span className="text-[11px] leading-tight text-[#4A5568]">
                      {line.summary.starts > 0 ? `${line.summary.starts}走` : "—"}
                    </span>
                    <span className="inline-flex items-baseline gap-0.5 text-[11px] leading-tight">
                      <span className="text-[10px] text-[#4A5568]">勝率</span>
                      <RateNum value={line.summary.winRate} starts={line.summary.starts} className="font-semibold text-[#1A202C]" />
                    </span>
                    <span className="inline-flex items-baseline gap-0.5 text-[11px] leading-tight">
                      <span className="text-[10px] text-[#4A5568]">複勝</span>
                      <RateNum value={line.summary.showRate} starts={line.summary.starts} className="font-semibold text-[#1A202C]" />
                    </span>
                  </div>
                </div>
                {/* 下段：着度数 ＋ 単回・複回 */}
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-[11px] leading-tight tabular-nums text-[#4A5568]">
                    {line.summary.starts > 0 ? recordLabel(line.summary) : "—"}
                  </span>
                  <div className="flex shrink-0 items-baseline gap-2.5 tabular-nums">
                    <span className="inline-flex items-baseline gap-1 leading-tight">
                      <span className="text-[10px] text-[#4A5568]">単回</span>
                      <RoiNum value={line.summary.winRoi} starts={line.summary.starts} kind="win" />
                    </span>
                    <span className="inline-flex items-baseline gap-1 leading-tight">
                      <span className="text-[10px] text-[#4A5568]">複回</span>
                      <RoiNum value={line.summary.placeRoi} starts={line.summary.starts} kind="place" />
                    </span>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      </div>

      {/* タブレット・PC用：全列テーブル */}
      <div className="isolate hidden max-h-[68vh] overflow-auto rounded-xl border border-[#E2E8E4] bg-white sm:block">
        <table className="w-full border-separate border-spacing-0 text-left text-sm">
          <thead>
            <tr className="text-xs font-bold tracking-wide text-[#1B4332]">
              <th className="sticky top-0 left-0 z-30 border-b border-[#E2E8E4] bg-[#F4F6F3] px-3 py-2 text-left whitespace-nowrap">
                {head}
              </th>
              <th className="sticky top-0 z-20 border-b border-[#E2E8E4] bg-[#F4F6F3] px-2.5 py-2 text-right whitespace-nowrap">
                出走
              </th>
              <th className="sticky top-0 z-20 border-b border-[#E2E8E4] bg-[#F4F6F3] px-2.5 py-2 text-right whitespace-nowrap">
                着度数
              </th>
              <th className="sticky top-0 z-20 border-b border-[#E2E8E4] bg-[#F4F6F3] px-2.5 py-2 text-right whitespace-nowrap">
                勝率
              </th>
              <th className="sticky top-0 z-20 border-b border-[#E2E8E4] bg-[#F4F6F3] px-2.5 py-2 text-right whitespace-nowrap">
                連対率
              </th>
              <th className="sticky top-0 z-20 border-b border-[#E2E8E4] bg-[#F4F6F3] px-2.5 py-2 text-right whitespace-nowrap">
                複勝率
              </th>
              <th className="sticky top-0 z-20 border-b border-[#E2E8E4] bg-[#F4F6F3] px-2.5 py-2 text-right whitespace-nowrap">
                単勝回収
              </th>
              <th className="sticky top-0 z-20 border-b border-[#E2E8E4] bg-[#F4F6F3] px-3 py-2 text-right whitespace-nowrap">
                複勝回収
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => {
              const tone = rowTone(line.summary)
              return (
                <tr key={line.key} className={cn("transition-colors hover:bg-[#F4F6F3]", tone.row)}>
                  <th
                    className={cn(
                      "sticky left-0 z-10 border-b border-[#E2E8E4] px-3 py-2 text-left font-bold whitespace-nowrap text-[#1A202C]",
                      tone.sticky
                    )}
                  >
                    {line.label}
                  </th>
                  <td className="border-b border-[#E2E8E4] px-2.5 py-2 text-right whitespace-nowrap tabular-nums text-[#1A202C]">
                    {line.summary.starts > 0 ? line.summary.starts : "—"}
                  </td>
                  <td className="border-b border-[#E2E8E4] px-2.5 py-2 text-right text-xs whitespace-nowrap tabular-nums text-[#4A5568]">
                    {line.summary.starts > 0 ? recordLabel(line.summary) : "—"}
                  </td>
                  <td className="border-b border-[#E2E8E4] px-2.5 py-2 text-right whitespace-nowrap text-[#1A202C]">
                    <RateNum value={line.summary.winRate} starts={line.summary.starts} />
                  </td>
                  <td className="border-b border-[#E2E8E4] px-2.5 py-2 text-right whitespace-nowrap text-[#1A202C]">
                    <RateNum value={line.summary.exactaRate} starts={line.summary.starts} />
                  </td>
                  <td className="border-b border-[#E2E8E4] px-2.5 py-2 text-right whitespace-nowrap text-[#1A202C]">
                    <RateNum value={line.summary.showRate} starts={line.summary.starts} />
                  </td>
                  <td className="border-b border-[#E2E8E4] px-2.5 py-2 text-right whitespace-nowrap">
                    <RoiNum value={line.summary.winRoi} starts={line.summary.starts} kind="win" />
                  </td>
                  <td className="border-b border-[#E2E8E4] px-3 py-2 text-right whitespace-nowrap">
                    <RoiNum value={line.summary.placeRoi} starts={line.summary.starts} kind="place" />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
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
      title="枠順・脚質・人気 ほか"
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
  weightDiffs,
  years,
  rotations,
  rideStreaks,
  className,
}: {
  prevFinishes: StatLine[]
  distanceChanges?: StatLine[]
  weightDiffs: StatLine[]
  years?: StatLine[]
  rotations?: StatLine[]
  rideStreaks?: StatLine[]
  className?: string
}) {
  const tabs = [
    { id: "prevFinishes", label: "前走着順" },
    ...(distanceChanges ? [{ id: "distanceChanges", label: "距離変更" }] : []),
    { id: "weightDiffs", label: "馬体重" },
    ...(years ? [{ id: "years", label: "年別" }] : []),
    ...(rotations ? [{ id: "rotations", label: "ローテ" }] : []),
    ...(rideStreaks ? [{ id: "rideStreaks", label: "乗り替わり" }] : []),
  ]
  const [selectedTab, setSelectedTab] = useState("prevFinishes")
  const activeTab = tabs.some((tab) => tab.id === selectedTab) ? selectedTab : tabs[0].id

  const showFormNote = activeTab === "prevFinishes" || activeTab === "weightDiffs"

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
        {activeTab === "weightDiffs" ? <StatTableBody head="馬体重" lines={weightDiffs} /> : null}
        {activeTab === "years" && years ? <StatTableBody head="年" lines={years} /> : null}
        {activeTab === "rotations" && rotations ? <StatTableBody head="ローテ" lines={rotations} /> : null}
        {activeTab === "rideStreaks" && rideStreaks ? <StatTableBody head="騎乗区分" lines={rideStreaks} /> : null}
        {showFormNote ? (
          <p className="text-sm leading-relaxed text-[#4A5568]">
            前走が無い馬は前走着順に含みません。馬体重の -9kg、-3kg、+3kg、+9kg は5区分のあいだなので、この表には入れていません。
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
  courses: CourseSlice[]
  selected: string
  onSelect: (key: string) => void
}) {
  const catalogOrder = COURSE_CATALOG.map((item) => item.venue)
  const venueSet = new Set(courses.map((course) => course.venue))
  const venues = [
    ...catalogOrder.filter((venue) => venueSet.has(venue)),
    ...[...venueSet].filter((venue) => !(catalogOrder as readonly string[]).includes(venue)),
  ]

  const selectedVenue = courses.find((course) => course.key === selected)?.venue ?? ""
  const [pickedVenue, setPickedVenue] = useState(selectedVenue)
  const [lastSelected, setLastSelected] = useState(selected)
  if (lastSelected !== selected) {
    setLastSelected(selected)
    setPickedVenue(selectedVenue)
  }

  const activeVenue = venues.includes(pickedVenue) ? pickedVenue : ""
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
                    : "border border-[#DCE4DE] bg-[#F8F9F6] font-medium text-[#1A202C] hover:border-[#1B4332]/40 hover:bg-[#E8F1EC]"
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
        </div>
      ) : null}
    </section>
  )
}

function DashboardShell({
  labMode,
  title,
  subtitle,
  badge,
  section,
  onSectionChange,
  showAnalysisNav,
  headerActions,
  children,
}: {
  labMode: LabTab
  title: string
  subtitle?: string
  badge?: string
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
  const navItems = navItemsFor(labMode)
  const mobileNavItems = mobileNavItemsFor(labMode)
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
    if (shell && shell.getBoundingClientRect().top < 48) {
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
              {(
                [
                  { id: "jockey", label: "騎手別" },
                  { id: "course", label: "コース別" },
                ] as const
              ).map((tab) => {
                const active = labMode === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => switchLab(tab.id)}
                    className={cn(
                      "cursor-pointer rounded-lg px-2 py-1.5 text-xs transition-colors",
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

        <nav aria-label="データ分析カテゴリ" className="flex-1 space-y-1 p-3">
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
                  "flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm transition-colors",
                  active
                    ? "bg-[#1B4332] font-bold text-white shadow-xs"
                    : "font-medium text-[#1A202C] hover:bg-[#E8F1EC] hover:text-[#1B4332]"
                )}
              >
                <NavIcon id={item.id} className="size-4 shrink-0" />
                <span className="truncate">{item.label}</span>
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
      className="scroll-mt-12 rounded-2xl border border-[#E2E8E4] bg-white text-[#1A202C] shadow-[0_4px_20px_rgba(27,67,50,0.06)] lg:flex lg:items-stretch"
    >
      {/* PC固定左サイドバー（1024px以上・詳細データ表示時のみ） */}
      {showAnalysisNav ? (
        <aside className="hidden border-r border-[#E2E8E4] bg-[#F8F9F6] lg:block lg:w-[252px] lg:shrink-0 lg:rounded-l-2xl">
          <div className="sticky top-12 max-h-[calc(100vh-3.5rem)] overflow-y-auto">{renderNavContent()}</div>
        </aside>
      ) : null}

      {/* 右メインエリア */}
      <div className={cn("flex min-w-0 flex-1 flex-col rounded-2xl bg-[#F8F9F6]/60", showAnalysisNav && "lg:rounded-l-none")}>
        {/* 上部ヘッダーバー */}
        <header
          className={cn(
            "rounded-t-2xl border-b border-[#E2E8E4] bg-white px-3.5 py-3.5 sm:px-5 sm:py-4",
            showAnalysisNav && "lg:rounded-tl-none"
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate font-heading text-lg font-bold tracking-wide text-[#1B4332] sm:text-2xl">
                    {title}
                  </h2>
                  {badge ? (
                    <span className="shrink-0 rounded-full border border-[#B7791F]/35 bg-[#FDF6E7] px-2.5 py-0.5 text-[11px] font-bold text-[#975A16]">
                      {badge}
                    </span>
                  ) : null}
                </div>
                {subtitle ? <p className="mt-1.5 text-sm leading-relaxed text-[#4A5568]">{subtitle}</p> : null}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {switchLab ? (
                <div
                  role="tablist"
                  aria-label="データラボ"
                  className="inline-flex items-center gap-1 rounded-full border border-[#E2E8E4] bg-[#F4F6F3] p-1"
                >
                  {(
                    [
                      { id: "jockey", label: "騎手別データ", short: "騎手別" },
                      { id: "course", label: "コース別データ", short: "コース別" },
                    ] as const
                  ).map((tab) => {
                    const selected = labMode === tab.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => switchLab(tab.id)}
                        className={cn(
                          "min-h-8 cursor-pointer rounded-full px-3 text-xs transition-colors sm:px-3.5",
                          selected
                            ? "bg-[#1B4332] font-bold text-white shadow-xs"
                            : "font-medium text-[#4A5568] hover:text-[#1B4332]"
                        )}
                      >
                        <span className="sm:hidden">{tab.short}</span>
                        <span className="hidden sm:inline">{tab.label}</span>
                      </button>
                    )
                  })}
                </div>
              ) : null}
              <button
                type="button"
                aria-expanded={guideOpen}
                onClick={() => setGuideOpen((prev) => !prev)}
                className={cn(
                  "inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold whitespace-nowrap transition-colors sm:px-3 sm:text-xs",
                  guideOpen
                    ? "border-[#1B4332] bg-[#E8F1EC] text-[#1B4332]"
                    : "border-[#DCE4DE] bg-[#F8F9F6] text-[#4A5568] hover:border-[#1B4332]/40 hover:text-[#1B4332]"
                )}
              >
                <span>データの見方・色の意味？</span>
                <span aria-hidden className={cn("text-[9px] transition-transform duration-150", guideOpen && "rotate-180")}>
                  ▼
                </span>
              </button>
              {headerActions}
            </div>
          </div>
          {guideOpen ? (
            <div className="mt-2.5 space-y-2 rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] p-3">
              <Legend />
              <p className="text-sm leading-relaxed text-[#4A5568]">
                騎手別・コース別データでは、過去5年の確定成績を枠順・脚質・人気・クラス・血統など全10項目以上から分析できます。緑・青は回収率100%超の狙い目条件、琥珀は単勝回収率60%未満の注意条件の目安です。
              </p>
            </div>
          ) : null}
        </header>

        {/* スマホ用追従ナビバー（ドロップダウン切替・1023px以下・詳細データ表示時のみ） */}
        {showAnalysisNav ? (
          <div className="sticky top-11 z-30 border-b border-[#E2E8E4] bg-white/95 px-3 py-2 shadow-xs backdrop-blur-md lg:hidden">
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
  onBackToCard,
}: {
  name: string
  courseKey: string
  onName: (name: string) => void
  onCourse: (key: string) => void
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
    cachedJson<{ report?: JockeyReport; error?: string }>(`/api/profile?kind=jockey&name=${encodeURIComponent(requested)}&v=10`)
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

  const filteredVenues = ready ? ready.venues.filter((line) => isKnownVenue(line.key)) : []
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
    <section aria-label="騎手別データ">
      <DashboardShell
        labMode="jockey"
        title={name || "騎手別データ"}
        badge={selected ? courseLabel(selected.venue, selected.surface, selected.distance) : name ? "過去5年" : undefined}
        subtitle={!name || effectiveSection === "search" ? LAB_INTRO_SUBTITLE : undefined}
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
              document.getElementById("lab-switch")?.scrollIntoView({ behavior: "smooth", block: "start" })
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
              document.getElementById("lab-switch")?.scrollIntoView({ behavior: "smooth", block: "start" })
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
      v: "10",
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
  const courseTitle = course ? `${course.venue} ${surfaceShort(course.surface)}${course.distance}m` : "競馬場コース別データ"
  const showAnalysisNav = Boolean(course && ready && !loading && ready.summary.starts > 0 && effectiveSection !== "search")

  return (
    <section aria-label={course ? "コース詳細" : "競馬場コース別データ"}>
      <DashboardShell
        labMode="course"
        title={courseTitle}
        badge={course ? "過去5年" : undefined}
        subtitle={!course || effectiveSection === "search" ? LAB_INTRO_SUBTITLE : undefined}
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

export type { CourseTarget }

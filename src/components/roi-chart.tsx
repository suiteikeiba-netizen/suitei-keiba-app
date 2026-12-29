"use client"

import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import {
  ROI_STATS_PUBLIC_LABEL,
  expectancySummary,
  historicalExpectancyStarts,
  summarizeTop10Records,
  type Top10RoiRecord,
} from "@/lib/expectancy-roi"
import type { RaceEntry } from "@/lib/types"
import { todayInTokyo } from "@/lib/window"
import { cn } from "@/lib/utils"

const YEARS = ["2026", "2027", "2028", "2029", "2030"] as const
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const
const subscribeNoop = () => () => {}
const getClientToday = () => todayInTokyo()
const getServerToday = () => null

function arcColor(value: number, tone: "win" | "place") {
  if (value >= 100) return tone === "win" ? "#B7791F" : "#1B4332"
  return "#94A3B8"
}

function Gauge({ label, value, tone }: { label: string; value: number; tone: "win" | "place" }) {
  const radius = 52
  const length = 2 * Math.PI * radius
  const ratio = Math.max(0, Math.min(value, 200)) / 200
  return (
    <div className="flex min-w-0 flex-col items-center">
      <div className="relative aspect-square w-full max-w-[11.5rem]">
        <svg viewBox="0 0 140 140" className="h-full w-full" role="img" aria-label={`${label} ${value.toFixed(1)}%`}>
          <circle cx="70" cy="70" r={radius} fill="none" stroke="#E6ECE8" strokeWidth="14" />
          <circle
            cx="70"
            cy="70"
            r={radius}
            fill="none"
            stroke={arcColor(value, tone)}
            strokeWidth="14"
            strokeLinecap="round"
            strokeDasharray={`${(length * ratio).toFixed(2)} ${length.toFixed(2)}`}
            transform="rotate(-90 70 70)"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center px-4">
          <p className={cn("font-sans text-[1.65rem] leading-none font-bold tabular-nums sm:text-4xl", value >= 100 ? "text-[#1B4332]" : "text-[#1A202C]")}>
            {value.toFixed(1)}
            <span className="ml-0.5 text-base font-bold">%</span>
          </p>
          <p className="mt-1.5 text-xs font-medium text-muted-foreground">{label}</p>
        </div>
      </div>
    </div>
  )
}

export function RoiChart({
  entries,
  records,
}: {
  entries: RaceEntry[]
  records?: Top10RoiRecord[]
}) {
  const [asOf, setAsOf] = useState<string | null>(null)
  useEffect(() => {
    setAsOf(todayInTokyo())
  }, [])
  const starts = useMemo(
    () => (records ? [] : asOf ? historicalExpectancyStarts(entries, asOf) : []),
    [asOf, entries, records]
  )
  const [year, setYear] = useState("all")
  const [selectedYear, setSelectedYear] = useState<string | null>(null)
  const [month, setMonth] = useState(0)
  const [selectedMonth, setSelectedMonth] = useState<number | null>(null)
  const [descOpen, setDescOpen] = useState(false)
  const today = useSyncExternalStore(subscribeNoop, getClientToday, getServerToday)
  const defaultYear = today && (YEARS as readonly string[]).includes(today.slice(0, 4)) ? today.slice(0, 4) : YEARS[0]
  const parsedMonth = today ? Number(today.slice(5, 7)) : 0
  const defaultMonth = parsedMonth >= 1 && parsedMonth <= 12 ? parsedMonth : MONTHS[0]
  const displayYear = selectedYear ?? defaultYear
  const displayMonth = selectedMonth ?? defaultMonth
  const isAllPeriod = year === "all" && month === 0
  const summary = useMemo(
    () => (records ? summarizeTop10Records(records, year, month) : expectancySummary(starts, year, month)),
    [month, records, starts, year]
  )
  const period = year === "all" ? (month === 0 ? "全期間" : `全期間・${month}月`) : month === 0 ? `${year}年` : `${year}年・${month}月`

  return (
    <section className="relative mt-4 rounded-2xl border border-[#B7791F]/30 bg-white px-3.5 pt-4 pb-4 shadow-[0_4px_20px_rgba(27,67,50,0.06)] sm:px-5">
      <div className="mb-3 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="min-w-0 truncate whitespace-nowrap rounded-md border border-[#B7791F]/35 bg-[#FDF6E7] px-2.5 py-1 text-xs leading-tight font-bold tracking-[0.04em] text-[#975A16] shadow-xs sm:px-3 sm:py-1.5 sm:text-sm">
            高期待値・厳選注目馬の回収率実績
          </h2>
          <button
            type="button"
            aria-expanded={descOpen}
            onClick={() => setDescOpen((open) => !open)}
            className="inline-flex min-h-8 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-lg border border-[#1B4332]/25 bg-[#F4F6F3] px-2.5 py-1 text-xs font-semibold text-[#1B4332] transition-colors hover:bg-[#E8F1EC] sm:px-3"
          >
            {descOpen ? "説明を閉じる" : "説明を見る"}
          </button>
        </div>
        {descOpen ? (
          <div className="space-y-1.5 rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-3 py-2.5 text-xs leading-5 text-[#1A202C]">
            <p>
              <span className="font-bold text-[#1B4332]">集計開始時期：</span>
              {ROI_STATS_PUBLIC_LABEL}より集計（2026年12月以前の旧ロジック成績は集計対象外）。
            </p>
            <p>
              <span className="font-bold text-[#1B4332]">選出基準：</span>
              平場・特別・重賞（新馬・障害を除く）の中から、8舞台ゼロベースモデルの単勝3.5倍以上の◎および○▲☆（単勝3.5〜25.0倍・予測3着内率35%以上・単複いずれか期待値100%以上・存続狙い目1軸以上・注意0軸）を最大10頭（水増しなしの可変枠）で自動選出します。
            </p>
            <p>
              <span className="font-bold text-[#1B4332]">集計方法：</span>
              各日の確定ロック済み厳選注目馬（最大10頭）の単勝・複勝を各100円均等購入した場合の実測回収率を自動集計します。
            </p>
          </div>
        ) : null}
      </div>
      <div className="space-y-4">
        <div className="flex flex-nowrap items-center gap-2" aria-label="期間フィルター">
          <button
            type="button"
            aria-pressed={isAllPeriod}
            onClick={() => {
              setYear("all")
              setMonth(0)
            }}
            className={cn(
              "h-10 shrink-0 rounded-lg px-3.5 text-sm font-semibold whitespace-nowrap transition-colors",
              isAllPeriod ? "bg-primary text-primary-foreground shadow-sm" : "bg-muted text-foreground hover:bg-accent"
            )}
          >
            期間
          </button>
          <label className="shrink-0">
            <span className="relative block">
              <select
                aria-label="年"
                value={year === "all" ? displayYear : year}
                onClick={() => {
                  if (year === "all") setYear(displayYear)
                }}
                onChange={(event) => {
                  const nextYear = event.target.value
                  setSelectedYear(nextYear)
                  setYear(nextYear)
                }}
                className={cn(
                  "h-10 w-auto rounded-lg border pr-3 pl-3 text-base font-medium tabular-nums transition-colors",
                  year !== "all"
                    ? "border-[#1B4332] bg-[#F4F8F5] text-[#1B4332]"
                    : "border-[#CBD5CE] bg-[#F8F9F6] text-[#1A202C]"
                )}
              >
                {YEARS.map((item) => (
                  <option key={item} value={item}>
                    {item}年
                  </option>
                ))}
              </select>
            </span>
          </label>
          <label className="shrink-0">
            <span className="relative block">
              <select
                aria-label="月"
                value={month === 0 ? displayMonth : month}
                onClick={() => {
                  if (month === 0) {
                    setMonth(displayMonth)
                    if (year === "all") setYear(displayYear)
                  }
                }}
                onChange={(event) => {
                  const nextMonth = Number(event.target.value)
                  setSelectedMonth(nextMonth)
                  setMonth(nextMonth)
                  if (year === "all") setYear(displayYear)
                }}
                className={cn(
                  "h-10 w-auto rounded-lg border pr-3 pl-3 text-base font-medium tabular-nums transition-colors",
                  month !== 0
                    ? "border-[#1B4332] bg-[#F4F8F5] text-[#1B4332]"
                    : "border-[#CBD5CE] bg-[#F8F9F6] text-[#1A202C]"
                )}
              >
                {MONTHS.map((item) => (
                  <option key={item} value={item}>
                    {item}月
                  </option>
                ))}
              </select>
            </span>
          </label>
        </div>
        {summary.starts === 0 ? (
          <p className="py-8 text-center text-sm font-semibold leading-relaxed text-[#1A202C]">
            {`0レース（${ROI_STATS_PUBLIC_LABEL}より集計）`}
          </p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:gap-6">
              <Gauge label="単勝回収率" value={summary.winRoi} tone="win" />
              <Gauge label="複勝回収率" value={summary.placeRoi} tone="place" />
            </div>
            <p className="text-center text-sm leading-relaxed text-[#4A5568]">
              {period}
              <span className="mx-1.5 text-foreground/30">·</span>
              対象
              <span className="mx-1 font-heading text-lg font-bold text-foreground tabular-nums">{summary.starts}</span>
              走
              <span className="mx-1.5 text-foreground/30">·</span>
              勝率
              <span className="mx-1 font-heading text-lg font-bold text-foreground tabular-nums">{summary.winRate.toFixed(1)}%</span>
              <span className="mx-1.5 text-foreground/30">·</span>
              複勝率
              <span className="mx-1 font-heading text-lg font-bold text-foreground tabular-nums">{summary.showRate.toFixed(1)}%</span>
            </p>
          </>
        )}
      </div>
    </section>
  )
}

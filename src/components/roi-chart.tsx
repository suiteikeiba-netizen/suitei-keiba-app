"use client"

import { useEffect, useMemo, useState } from "react"
import { expectancySummary, historicalExpectancyStarts, retainedRoiYears, summarizeTop10Records, type Top10RoiRecord } from "@/lib/expectancy-roi"
import type { RaceEntry } from "@/lib/types"
import { todayInTokyo } from "@/lib/window"
import { cn } from "@/lib/utils"

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const

function arcColor(value: number, tone: "win" | "place") {
  if (value >= 100) return tone === "win" ? "#F3E2A8" : "#1F8A5B"
  return "#5C675F"
}

function Gauge({ label, value, tone }: { label: string; value: number; tone: "win" | "place" }) {
  const radius = 52
  const length = 2 * Math.PI * radius
  const ratio = Math.max(0, Math.min(value, 200)) / 200
  return (
    <div className="flex min-w-0 flex-col items-center">
      <div className="relative aspect-square w-full max-w-[11.5rem]">
        <svg viewBox="0 0 140 140" className="h-full w-full" role="img" aria-label={`${label} ${value.toFixed(1)}%`}>
          <circle cx="70" cy="70" r={radius} fill="none" stroke="#163028" strokeWidth="14" />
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
          <p className={cn("font-sans text-[1.65rem] leading-none font-medium tabular-nums sm:text-4xl", value >= 100 ? "text-[#F3E2A8]" : "text-foreground")}>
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
  const years = useMemo(() => (asOf ? retainedRoiYears(asOf) : ["2026"]), [asOf])
  const [year, setYear] = useState("all")
  const [month, setMonth] = useState(0)
  const summary = useMemo(
    () => (records ? summarizeTop10Records(records, year, month) : expectancySummary(starts, year, month)),
    [month, records, starts, year]
  )
  const period = `${year === "all" ? "全期間" : `${year}年`}・${month === 0 ? "全月" : `${month}月`}`

  return (
    <section className="relative mt-4 rounded-xl border border-[#C9A85C]/45 bg-gradient-to-b from-[#1E4635]/90 to-[#112A1F]/95 px-3 pt-4 pb-4 shadow-lg shadow-black/40 backdrop-blur-sm sm:px-4">
      <div className="mb-3 flex flex-col gap-1.5 sm:mb-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-2 sm:gap-y-1">
        <h2 className="-mt-7 w-fit max-w-full rounded-sm border border-[#C9A85C]/55 bg-[#0F271D] px-2.5 py-1.5 text-xs leading-tight font-medium tracking-[0.08em] text-[#F3E2A8] shadow-sm sm:-mt-8 sm:text-sm">
          高期待値・注目馬10選の回収率実績
        </h2>
        <p className="text-sm leading-relaxed font-medium text-[#F8FAF8]">
          2026年12月12日以降のレースを対象に、新AIモデルで選んだ注目馬10選の実績を集計します（直近5年分まで保持）。
        </p>
      </div>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5" aria-label="年">
          <button
            type="button"
            aria-pressed={year === "all"}
            onClick={() => setYear("all")}
            className={cn(
              "h-10 shrink-0 rounded-lg px-3.5 text-sm font-semibold whitespace-nowrap",
              year === "all" ? "bg-primary text-primary-foreground shadow-sm" : "bg-muted text-foreground hover:bg-accent"
            )}
          >
            全期間
          </button>
          {years.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={year === item}
              onClick={() => setYear(item)}
              className={cn(
                "h-10 shrink-0 rounded-lg px-3.5 text-sm font-semibold whitespace-nowrap tabular-nums",
                year === item ? "bg-primary text-primary-foreground shadow-sm" : "bg-muted text-foreground hover:bg-accent"
              )}
            >
              {item}年
            </button>
          ))}
        </div>
        <label className="block">
          <span className="relative block w-full sm:max-w-56">
            <select
              aria-label="月"
              value={month}
              onChange={(event) => setMonth(Number(event.target.value))}
              className="h-11 w-full appearance-none rounded-lg border border-border bg-[#132D22] pr-9 pl-3 text-base font-medium text-[#F8FAF8]"
            >
              <option value={0}>全月（通年）</option>
              {MONTHS.map((item) => (
                <option key={item} value={item}>
                  {item}月
                </option>
              ))}
            </select>
            <span aria-hidden className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted-foreground">
              ▼
            </span>
          </span>
        </label>
        {summary.starts === 0 ? (
          <p className="py-8 text-center text-sm leading-relaxed text-[#F8FAF8]">
            {period}に集計できる実績がありません（2026年12月12日以降のレースから新AIモデルの実績集計を開始します）。
          </p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:gap-6">
              <Gauge label="単勝回収率" value={summary.winRoi} tone="win" />
              <Gauge label="複勝回収率" value={summary.placeRoi} tone="place" />
            </div>
            <p className="text-center text-sm leading-relaxed text-[#F8FAF8]">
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

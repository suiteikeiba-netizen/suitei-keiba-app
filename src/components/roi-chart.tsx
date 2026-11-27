"use client"

import { useMemo, useState } from "react"
import { AccentTitle, ScrollHint } from "@/components/section-mark"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { expectancySummary, expectancyYears, historicalExpectancyStarts } from "@/lib/expectancy-roi"
import type { RaceEntry } from "@/lib/types"
import { cn } from "@/lib/utils"

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const

function arcColor(value: number, tone: "win" | "place") {
  if (value >= 100) return tone === "win" ? "oklch(0.32 0.055 163)" : "#b0893e"
  return "oklch(0.72 0.012 160)"
}

function Gauge({ label, value, tone }: { label: string; value: number; tone: "win" | "place" }) {
  const radius = 52
  const length = 2 * Math.PI * radius
  const ratio = Math.max(0, Math.min(value, 200)) / 200
  return (
    <div className="flex min-w-0 flex-col items-center">
      <div className="relative aspect-square w-full max-w-[11.5rem]">
        <svg viewBox="0 0 140 140" className="h-full w-full" role="img" aria-label={`${label} ${value.toFixed(1)}%`}>
          <circle cx="70" cy="70" r={radius} fill="none" stroke="oklch(0.93 0.012 155)" strokeWidth="14" />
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
          <p className="font-heading text-[1.65rem] leading-none font-bold tabular-nums sm:text-4xl">
            {value.toFixed(1)}
            <span className="ml-0.5 text-base font-bold">%</span>
          </p>
          <p className="mt-1.5 text-xs font-medium text-muted-foreground">{label}</p>
        </div>
      </div>
    </div>
  )
}

export function RoiChart({ entries }: { entries: RaceEntry[] }) {
  const starts = useMemo(() => historicalExpectancyStarts(entries), [entries])
  const years = useMemo(() => expectancyYears(starts, 2026), [starts])
  const [year, setYear] = useState("all")
  const [month, setMonth] = useState(0)
  const summary = useMemo(() => expectancySummary(starts, year, month), [starts, year, month])
  const period = `${year === "all" ? "全期間" : `${year}年`}・${month === 0 ? "全月" : `${month}月`}`

  return (
    <Card>
      <CardHeader className="gap-3">
        <AccentTitle
          title="高期待値・注目馬10選の回収率実績"
          description="各開催日に、出走表と同じ総合スコアで上位10頭へ入った馬の実成績です。新しいレースが増えると、同じルールで自動的に集計されます。"
        />
      </CardHeader>
      <CardContent className="space-y-4 border-t pt-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">年</p>
            <ScrollHint />
          </div>
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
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
        </div>
        <label className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-muted-foreground">月</span>
          <span className="relative min-w-0 flex-1 sm:max-w-56">
            <select
              aria-label="月"
              value={month}
              onChange={(event) => setMonth(Number(event.target.value))}
              className="h-10 w-full appearance-none rounded-lg border border-border bg-white pr-9 pl-3 text-sm font-medium text-foreground"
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
          <p className="py-8 text-center text-sm text-muted-foreground">{period}に集計できる実績がありません。</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:gap-6">
              <Gauge label="単勝回収率" value={summary.winRoi} tone="win" />
              <Gauge label="複勝回収率" value={summary.placeRoi} tone="place" />
            </div>
            <p className="text-center text-sm leading-6 text-muted-foreground">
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
      </CardContent>
    </Card>
  )
}

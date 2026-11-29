"use client"

import { useMemo, useState } from "react"
import { ScrollHint } from "@/components/section-mark"
import {
  aiTicketRaces,
  expectancyYears,
  summarizeAiTicket,
  type AiTicketName,
  type AiTicketSummary,
} from "@/lib/expectancy-roi"
import type { RaceEntry } from "@/lib/types"
import { cn } from "@/lib/utils"

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const

const GROUPS: { id: string; label: string; tickets: { name: AiTicketName; tone: "win" | "place" }[] }[] = [
  {
    id: "single",
    label: "単勝・複勝",
    tickets: [
      { name: "単勝", tone: "win" },
      { name: "複勝", tone: "place" },
    ],
  },
  {
    id: "pair",
    label: "馬単・馬連・ワイド",
    tickets: [
      { name: "馬単", tone: "win" },
      { name: "馬連", tone: "place" },
      { name: "ワイド", tone: "win" },
    ],
  },
  {
    id: "triple",
    label: "3連単・3連複",
    tickets: [
      { name: "3連単", tone: "win" },
      { name: "3連複", tone: "place" },
    ],
  },
]

function arcColor(value: number, tone: "win" | "place") {
  if (value >= 100) return tone === "win" ? "#F3E2A8" : "#1F8A5B"
  return "#5C675F"
}

function Gauge({
  label,
  value,
  tone,
  compact,
}: {
  label: string
  value: number
  tone: "win" | "place"
  compact: boolean
}) {
  const radius = 52
  const length = 2 * Math.PI * radius
  const ratio = Math.max(0, Math.min(value, 200)) / 200
  const figure = value.toFixed(1)
  return (
    <div className="flex min-w-0 flex-col items-center">
      <div className={cn("relative aspect-square w-full", compact ? "max-w-none" : "max-w-[11.5rem]")}>
        <svg viewBox="0 0 140 140" className="h-full w-full" role="img" aria-label={`${label} ${figure}%`}>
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
        <div className={cn("absolute inset-0 flex flex-col items-center justify-center", compact ? "px-0.5" : "px-4")}>
          <p
            className={cn(
              "font-sans leading-none font-medium tabular-nums",
              value >= 100 ? "text-[#F3E2A8]" : "text-foreground",
              compact ? (figure.length >= 6 ? "text-[11px] sm:text-2xl" : "text-sm sm:text-3xl") : "text-[1.65rem] sm:text-4xl"
            )}
          >
            {figure}
            <span className={cn("ml-0.5 font-bold", compact ? "text-[9px] sm:text-sm" : "text-base")}>%</span>
          </p>
          <p className={cn("text-center font-medium text-muted-foreground", compact ? "mt-0.5 text-[8px] leading-tight sm:mt-1 sm:text-xs" : "mt-1.5 text-xs")}>
            {label}
          </p>
        </div>
      </div>
    </div>
  )
}

export function TicketRoiChart({ entries }: { entries: RaceEntry[] }) {
  const races = useMemo(() => aiTicketRaces(entries), [entries])
  const years = useMemo(() => expectancyYears(races, 2026), [races])
  const [year, setYear] = useState("all")
  const [month, setMonth] = useState(0)
  const [groupId, setGroupId] = useState(GROUPS[0].id)
  const group = GROUPS.find((item) => item.id === groupId) ?? GROUPS[0]
  const compact = group.tickets.length === 3
  const summaries = useMemo(() => {
    const next = new Map<AiTicketName, AiTicketSummary>()
    for (const ticket of group.tickets) next.set(ticket.name, summarizeAiTicket(races, ticket.name, year, month))
    return next
  }, [races, group, year, month])
  const period = `${year === "all" ? "全期間" : `${year}年`}・${month === 0 ? "全月" : `${month}月`}`
  const counted = summaries.get(group.tickets[0].name)?.races ?? 0

  return (
    <section aria-label="AI算出買い目の累積回収率（検証実績）" className="relative w-full min-w-0 rounded-xl border border-[#C4A15A]/45 bg-[#0E1C16] px-3 pt-4 pb-4 shadow-[0_16px_40px_rgb(0_0_0/0.28)] sm:px-4">
      <div className="mb-3 flex flex-col gap-1.5">
        <h2 className="-mt-7 w-fit max-w-full rounded-sm border border-[#F3E2A8]/45 bg-[#07140F] px-2.5 py-1.5 text-[12px] leading-snug font-medium tracking-[0.06em] text-[#F3E2A8] sm:-mt-8 sm:text-sm">
          AI算出買い目の累積回収率（検証実績）
        </h2>
        <p className="text-[11px] leading-snug font-medium text-[#E6E2D8] sm:text-xs">
          独自スコアから自動算出した買い目の過去検証データ
        </p>
        <p className="text-[11px] leading-5 text-muted-foreground">
          各レースで、その日より前の成績だけを見てスコア上位へ100円を買った回収率です。単勝・複勝は実際の払戻、組み合わせ券は単勝オッズからの推定払戻です。
        </p>
      </div>
      <div className="space-y-4">
        <div className="space-y-2">
          <div className="flex justify-end md:hidden">
            <ScrollHint />
          </div>
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" aria-label="年">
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
        <label className="block">
          <span className="relative block w-full sm:max-w-56">
            <select
              aria-label="月"
              value={month}
              onChange={(event) => setMonth(Number(event.target.value))}
              className="h-11 w-full appearance-none rounded-lg border border-border bg-[#10241C] pr-9 pl-3 text-base font-medium text-foreground"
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
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="券種">
          {GROUPS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={group.id === item.id}
              onClick={() => setGroupId(item.id)}
              className={cn(
                "h-10 shrink-0 rounded-lg px-3.5 text-sm font-semibold whitespace-nowrap",
                group.id === item.id ? "bg-primary text-primary-foreground shadow-sm" : "bg-muted text-foreground hover:bg-accent"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        {counted === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">{period}に集計できる実績がありません。</p>
        ) : (
          <>
            <div className={cn("grid", compact ? "grid-cols-3 gap-1 sm:gap-3" : "grid-cols-2 gap-3 sm:gap-6")}>
              {group.tickets.map((ticket) => (
                <Gauge
                  key={ticket.name}
                  label={`${ticket.name}回収率`}
                  value={summaries.get(ticket.name)?.roi ?? 0}
                  tone={ticket.tone}
                  compact={compact}
                />
              ))}
            </div>
            <p className="text-center text-sm leading-6 text-muted-foreground">
              <span className="whitespace-nowrap">{period}</span>
              <span className="mx-1.5 text-foreground/30">·</span>
              <span className="whitespace-nowrap">
                対象
                <span className="mx-1 font-heading text-lg font-bold text-foreground tabular-nums">{counted}</span>
                レース
              </span>
              {group.tickets.map((ticket) => (
                <span key={ticket.name}>
                  <span className="mx-1.5 text-foreground/30">·</span>
                  <span className="whitespace-nowrap">
                    {ticket.name}的中率
                    <span className="mx-1 font-heading text-lg font-bold text-foreground tabular-nums">
                      {(summaries.get(ticket.name)?.hitRate ?? 0).toFixed(1)}%
                    </span>
                  </span>
                </span>
              ))}
            </p>
          </>
        )}
      </div>
    </section>
  )
}

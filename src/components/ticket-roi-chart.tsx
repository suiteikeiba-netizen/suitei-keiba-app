"use client"

import { useMemo, useState } from "react"
import {
  aiTicketRaces,
  expectancyYears,
  summarizeAiTicket,
  type AiTicketName,
  type AiTicketRace,
  type AiTicketSummary,
  type RacePayout,
} from "@/lib/expectancy-roi"
import type { RaceEntry } from "@/lib/types"
import { cn } from "@/lib/utils"

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const

const GROUPS: {
  id: string
  label: string
  tickets: { name: AiTicketName; tone: "win" | "place"; betLabel: string }[]
}[] = [
  {
    id: "single",
    label: "単勝・複勝",
    tickets: [
      { name: "単勝", tone: "win", betLabel: "単勝 ◎（1点）" },
      { name: "複勝", tone: "place", betLabel: "複勝 ◎（1点）" },
    ],
  },
  {
    id: "pair",
    label: "馬連・馬単",
    tickets: [
      { name: "馬連", tone: "win", betLabel: "馬連 ◎-○▲（2点）" },
      { name: "馬単", tone: "place", betLabel: "馬単 ◎→○▲（2点）" },
    ],
  },
  {
    id: "triple",
    label: "3連複・3連単",
    tickets: [
      { name: "3連複", tone: "place", betLabel: "3連複 ◎-○▲-○▲☆△×（7点）" },
      { name: "3連単", tone: "win", betLabel: "3連単 ◎→○▲→○▲☆△×（8点）" },
    ],
  },
]

function arcColor(value: number, tone: "win" | "place") {
  if (value >= 100) return tone === "win" ? "#F3E2A8" : "#1F8A5B"
  return "#5C675F"
}

function Gauge({
  label,
  betLabel,
  value,
  tone,
  compact,
}: {
  label: string
  betLabel: string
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
        <svg viewBox="0 0 140 140" className="h-full w-full" role="img" aria-label={`${betLabel} ${label} ${figure}%`}>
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
      <p className="mt-1.5 text-center text-[11px] leading-snug font-medium text-[#F3E2A8] sm:text-xs">
        {betLabel}
      </p>
    </div>
  )
}

export function TicketRoiChart({
  entries,
  payouts,
  precomputedRaces,
}: {
  entries: RaceEntry[]
  payouts: RacePayout[]
  precomputedRaces?: AiTicketRace[]
}) {
  const races = useMemo(
    () => (precomputedRaces ? precomputedRaces : aiTicketRaces(entries, payouts)),
    [entries, payouts, precomputedRaces]
  )
  const years = useMemo(() => expectancyYears(races), [races])
  const [year, setYear] = useState("all")
  const [month, setMonth] = useState(0)
  const [groupId, setGroupId] = useState(GROUPS[0].id)
  const [rulesOpen, setRulesOpen] = useState(false)
  const group = GROUPS.find((item) => item.id === groupId) ?? GROUPS[0]
  const summaries = useMemo(() => {
    const next = new Map<AiTicketName, AiTicketSummary>()
    for (const ticket of group.tickets) next.set(ticket.name, summarizeAiTicket(races, ticket.name, year, month))
    return next
  }, [races, group, year, month])
  const period = `${year === "all" ? "全期間" : `${year}年`}・${month === 0 ? "全月" : `${month}月`}`
  const counted = summaries.get(group.tickets[0].name)?.races ?? 0

  return (
    <section aria-label="AI算出買い目の回収率実績" className="relative w-full min-w-0 rounded-xl border border-[#C9A85C]/45 bg-gradient-to-b from-[#1E4635]/90 to-[#112A1F]/95 px-3 pt-4 pb-4 shadow-lg shadow-black/40 backdrop-blur-sm sm:px-4">
      <div className="mb-3 flex flex-col gap-1.5">
        <h2 className="-mt-7 w-fit max-w-full rounded-sm border border-[#C9A85C]/55 bg-[#0F271D] px-2.5 py-1.5 text-xs leading-snug font-medium tracking-[0.06em] text-[#F3E2A8] shadow-sm sm:-mt-8 sm:text-sm">
          AI算出買い目の回収率実績
        </h2>
        <p className="text-sm leading-relaxed text-[#F8FAF8]">
          2026年12月12日以降のレースのうち、見送り推奨レースを除外した勝負レース（堅実軸レース・通常レース・妙味一撃レース）のみを対象に、発走10分前までに確定したAI推奨印に基づく厳選買い目（各1点100円）で集計しています。JRA確定払戻金から自動算出しています。
        </p>
        <div>
          <button
            type="button"
            aria-expanded={rulesOpen}
            onClick={() => setRulesOpen((open) => !open)}
            className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-[#C4A15A]/45 bg-[#163025] px-3 py-1.5 text-xs font-medium text-[#F3E2A8] transition-colors hover:bg-[#1E3F31]"
          >
            <span>{rulesOpen ? "集計ルール・厳選買い目内訳を閉じる ▲" : "集計ルール・厳選買い目内訳を見る ▼"}</span>
          </button>
          {rulesOpen ? (
            <div className="mt-2 space-y-2 rounded-xl border border-[#C4A15A]/30 bg-[#132D22] px-3 py-2.5 text-xs text-[#F8FAF8]">
              <p className="text-[11px] font-semibold tracking-[0.06em] text-[#F3E2A8]">
                厳選買い目の内訳（見送り推奨除外・勝負レースのみ／すべて1点100円・JRA確定払戻金から自動集計）
              </p>
              <dl className="divide-y divide-[#F3E2A8]/12 text-[11px] leading-5 sm:text-xs">
                <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 py-1.5">
                  <dt className="font-semibold text-[#F3E2A8]">単勝・複勝</dt>
                  <dd className="min-w-0">
                    ◎（各1点・100円）
                  </dd>
                </div>
                <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 py-1.5">
                  <dt className="font-semibold text-[#F3E2A8]">馬連</dt>
                  <dd className="min-w-0">
                    ◎-○▲（厳選2点・200円）
                  </dd>
                </div>
                <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 py-1.5">
                  <dt className="font-semibold text-[#F3E2A8]">馬単</dt>
                  <dd className="min-w-0">
                    ◎→○▲（◎1着固定・厳選2点・200円）
                  </dd>
                </div>
                <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 py-1.5">
                  <dt className="font-semibold text-[#F3E2A8]">3連複</dt>
                  <dd className="min-w-0">
                    ◎-○▲-○▲☆△×（フォーメーション・7点・700円）
                  </dd>
                </div>
                <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 py-1.5">
                  <dt className="font-semibold text-[#F3E2A8]">3連単</dt>
                  <dd className="min-w-0">
                    ◎→○▲→○▲☆△×（1着◎固定フォーメーション・8点・800円）
                  </dd>
                </div>
              </dl>
              <p className="text-sm leading-relaxed text-[#F8FAF8]">
                ※ 2026年12月12日以降の確定レースのうち、見送り推奨レースを除外した勝負レース（堅実軸・通常・妙味一撃）のみが対象です。推奨印（6頭）に出走取消・除外馬が含まれるレースや6頭未満のレースは集計対象外としています。
              </p>
            </div>
          ) : null}
        </div>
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
              className="h-11 w-full appearance-none rounded-lg border border-border bg-[#163025] pr-9 pl-3 text-base font-medium text-foreground"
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
        <div className="grid grid-cols-3 gap-1" role="tablist" aria-label="券種">
          {GROUPS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={group.id === item.id}
              onClick={() => setGroupId(item.id)}
              className={cn(
                "min-h-10 rounded-lg px-1 py-1.5 text-[11px] leading-tight font-semibold sm:text-sm",
                group.id === item.id ? "bg-primary text-primary-foreground shadow-sm" : "bg-muted text-foreground hover:bg-accent"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        {counted === 0 ? (
          <div className="space-y-3 py-6 text-center">
            <div className="flex flex-wrap items-center justify-center gap-2">
              {group.tickets.map((ticket) => (
                <span
                  key={ticket.name}
                  className="inline-flex items-center rounded-lg border border-[#C4A15A]/35 bg-[#163025] px-2.5 py-1 text-xs font-medium text-[#F3E2A8]"
                >
                  {ticket.betLabel}
                </span>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              {period}に集計できる実績がありません（2026年12月12日以降の勝負レースから新AIモデルの厳選買い目実績を集計開始します）。
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:gap-6">
              {group.tickets.map((ticket) => (
                <Gauge
                  key={ticket.name}
                  label={`${ticket.name}回収率`}
                  betLabel={ticket.betLabel}
                  value={summaries.get(ticket.name)?.roi ?? 0}
                  tone={ticket.tone}
                  compact={false}
                />
              ))}
            </div>
            <p className="text-center text-sm leading-6 text-muted-foreground">
              <span className="whitespace-nowrap">{period}</span>
              <span className="mx-1.5 text-foreground/30">·</span>
              <span className="whitespace-nowrap">
                対象勝負レース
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

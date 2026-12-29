"use client"

import { useMemo, useState, useSyncExternalStore } from "react"
import { ROI_STATS_PUBLIC_LABEL } from "@/lib/expectancy-roi"
import type { GradedRoiRaceDetail } from "@/lib/graded-roi-sns"
import type { PlanRoiCategory, PlanRoiRace, StatTicketKind } from "@/lib/stat-plan"
import { todayInTokyo } from "@/lib/window"
import { cn } from "@/lib/utils"

const YEARS = ["2026", "2027", "2028", "2029", "2030"] as const
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const
const subscribeNoop = () => () => {}
const getClientToday = () => todayInTokyo()
const getServerToday = () => null

const CATEGORIES: { id: PlanRoiCategory; label: string }[] = [
  { id: "ai-normal", label: "AI推奨" },
  { id: "graded", label: "重賞専用" },
]

const EMPTY_RACES = `0レース（${ROI_STATS_PUBLIC_LABEL}より集計）`

type PlanGroup = {
  id: string
  label: string
  tickets: { name: StatTicketKind; tone: "win" | "place"; betLabel: string }[]
}

function planGroupsForCategory(category: PlanRoiCategory): PlanGroup[] {
  if (category === "graded") {
    return [
      {
        id: "single",
        label: "単勝",
        tickets: [{ name: "単勝", tone: "win", betLabel: "重賞単勝1点（1点100円）" }],
      },
      {
        id: "wide",
        label: "ワイド",
        tickets: [{ name: "ワイド", tone: "place", betLabel: "ワイド1〜2点（1点100円）" }],
      },
      {
        id: "pair",
        label: "馬連・馬単",
        tickets: [
          { name: "馬連", tone: "place", betLabel: "重賞馬連3点（1点100円）" },
          { name: "馬単", tone: "win", betLabel: "馬単1着固定3点（1点100円）" },
        ],
      },
      {
        id: "trio",
        label: "3連複",
        tickets: [{ name: "3連複", tone: "place", betLabel: "お宝3連複3点（1点100円）" }],
      },
    ]
  }

  return [
    {
      id: "single",
      label: "単勝",
      tickets: [{ name: "単勝", tone: "win", betLabel: "単勝1点（1点100円）" }],
    },
    {
      id: "wide",
      label: "ワイド",
      tickets: [{ name: "ワイド", tone: "place", betLabel: "ワイド1〜2点（1点100円）" }],
    },
    {
      id: "pair",
      label: "馬連・馬単",
      tickets: [
        { name: "馬連", tone: "place", betLabel: "馬連3点（1点100円）" },
        { name: "馬単", tone: "win", betLabel: "トップ14騎手替わり馬単3点（1点100円）" },
      ],
    },
    {
      id: "trio",
      label: "3連複",
      tickets: [{ name: "3連複", tone: "place", betLabel: "確実性ガード3連複・乾坤一擲（1点100円）" }],
    },
  ]
}

function arcColor(value: number, tone: "win" | "place") {
  if (value >= 100) return tone === "win" ? "#B7791F" : "#1B4332"
  return "#94A3B8"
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
        <div className={cn("absolute inset-0 flex flex-col items-center justify-center", compact ? "px-0.5" : "px-4")}>
          <p
            className={cn(
              "font-sans leading-none font-medium tabular-nums",
              value >= 100 ? "text-[#1B4332]" : "text-[#1A202C]",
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
      <p className="mt-1.5 text-center text-xs leading-snug font-bold text-[#1B4332]">
        {betLabel}
      </p>
    </div>
  )
}

function inPeriod(date: string, year: string, month: number) {
  if (year !== "all" && date.slice(0, 4) !== year) return false
  if (month !== 0 && Number(date.slice(5, 7)) !== month) return false
  return true
}

function summarizePlan(races: PlanRoiRace[], category: PlanRoiCategory, kind: StatTicketKind, year: string, month: number) {
  let count = 0
  let stake = 0
  let returned = 0
  let hits = 0
  for (const race of races) {
    if (race.category !== category || !inPeriod(race.date, year, month)) continue
    const cell = race.byKind[kind]
    if (!cell || cell.stake <= 0) continue
    count += 1
    stake += cell.stake
    returned += cell.returned
    if (cell.returned > 0) hits += 1
  }
  return {
    races: count,
    hits,
    hitRate: count ? (hits / count) * 100 : 0,
    roi: stake ? (returned / stake) * 100 : 0,
    stake,
    returned,
  }
}

export function TicketRoiChart({
  planRaces = [],
}: {
  planRaces?: PlanRoiRace[]
  gradedDetails?: GradedRoiRaceDetail[]
}) {
  const [year, setYear] = useState("all")
  const [selectedYear, setSelectedYear] = useState<string | null>(null)
  const [month, setMonth] = useState(0)
  const [selectedMonth, setSelectedMonth] = useState<number | null>(null)
  const today = useSyncExternalStore(subscribeNoop, getClientToday, getServerToday)
  const defaultYear = today && (YEARS as readonly string[]).includes(today.slice(0, 4)) ? today.slice(0, 4) : YEARS[0]
  const parsedMonth = today ? Number(today.slice(5, 7)) : 0
  const defaultMonth = parsedMonth >= 1 && parsedMonth <= 12 ? parsedMonth : MONTHS[0]
  const displayYear = selectedYear ?? defaultYear
  const displayMonth = selectedMonth ?? defaultMonth
  const isAllPeriod = year === "all" && month === 0
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]["id"]>("ai-normal")
  const activePlanGroups = planGroupsForCategory(category)
  const [planGroupId, setPlanGroupId] = useState("single")
  const [descOpen, setDescOpen] = useState(false)
  const planGroup = activePlanGroups.find((item) => item.id === planGroupId) ?? activePlanGroups[0]
  const period = year === "all" ? (month === 0 ? "全期間" : `全期間・${month}月`) : month === 0 ? `${year}年` : `${year}年・${month}月`
  const planStats = useMemo(() => {
    return planGroup.tickets.map((ticket) => ({
      ticket,
      summary: summarizePlan(planRaces, category, ticket.name, year, month),
    }))
  }, [category, planGroup, planRaces, year, month])
  const planCounted = planStats.reduce((max, item) => Math.max(max, item.summary.races), 0)

  return (
    <section aria-label="2区分回収率統計" className="relative w-full min-w-0 rounded-2xl border border-[#B7791F]/30 bg-white px-3.5 pt-4 pb-4 shadow-[0_4px_20px_rgba(27,67,50,0.06)] sm:px-5">
      <div className="mb-3 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="min-w-0 truncate whitespace-nowrap rounded-md border border-[#B7791F]/35 bg-[#FDF6E7] px-2.5 py-1 text-xs leading-snug font-bold tracking-[0.04em] text-[#975A16] shadow-xs sm:px-3 sm:py-1.5 sm:text-sm">
            2区分回収率統計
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
        <div className="grid grid-cols-2 gap-1" role="tablist" aria-label="回収率の区分">
          {CATEGORIES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={category === item.id}
              onClick={() => {
                setCategory(item.id)
              }}
              className={cn(
                "min-h-10 cursor-pointer rounded-lg px-1 py-1.5 text-xs leading-tight font-semibold sm:text-sm",
                category === item.id ? "bg-[#1B4332] text-white shadow-sm" : "bg-[#F4F6F3] text-[#1A202C] hover:bg-[#E7EFEA]"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        {descOpen ? (
          <div className="space-y-2 rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-3 py-2.5 text-xs leading-5 text-[#1A202C]">
            <p>
              <span className="font-bold text-[#1B4332]">集計ルール：</span>
              {ROI_STATS_PUBLIC_LABEL}より集計（2026年12月以前の旧ロジック成績は集計対象外）。発走10分前に確定ロックされた各区分の買い目を1点あたり100円均等購入した場合の「総払戻金 ÷ 総投資額 × 100」を自動集計します。
            </p>
            <div>
              <p className="font-bold text-[#1B4332]">各区分の特徴・狙い</p>
              <dl className="mt-1 divide-y divide-[#E2E8E4]">
                <div className="py-1.5">
                  <dt className="font-semibold text-[#975A16]">【AI推奨】</dt>
                  <dd>平場・特別における確実性ガード通過買い目（単勝・複勝・ワイド・馬連・馬単・3連複・3連単／根拠ある3連系には乾坤一擲バッジを表示）の回収率</dd>
                </div>
                <div className="py-1.5">
                  <dt className="font-semibold text-[#975A16]">【重賞専用】</dt>
                  <dd>重賞（G1・G2・G3）専用の確実性ガード通過買い目（単勝・複勝・ワイド・馬連・馬単・3連複・3連単／根拠ある3連系には乾坤一擲バッジを表示）の回収率</dd>
                </div>
              </dl>
            </div>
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
        <div
          className={cn(
            "grid gap-1",
            activePlanGroups.length === 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"
          )}
          role="tablist"
          aria-label="券種"
        >
          {activePlanGroups.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={planGroup.id === item.id}
              onClick={() => setPlanGroupId(item.id)}
              className={cn(
                "min-h-10 rounded-lg px-1.5 py-1.5 text-[11px] leading-tight font-semibold whitespace-nowrap sm:text-sm",
                planGroup.id === item.id ? "bg-primary text-primary-foreground shadow-sm" : "bg-muted text-foreground hover:bg-accent"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        {planCounted === 0 ? (
          <div className="space-y-3 py-6 text-center">
            <p className="text-sm font-semibold text-[#1A202C]">{EMPTY_RACES}</p>
          </div>
        ) : (
            <>
              <div className={cn("grid gap-3 sm:gap-6", planStats.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
                {planStats.map(({ ticket, summary }) => (
                  <Gauge
                    key={ticket.name}
                    label={`${ticket.name}回収率`}
                    betLabel={ticket.betLabel}
                    value={summary.roi}
                    tone={ticket.tone}
                    compact={false}
                  />
                ))}
              </div>
              <div className={cn("grid gap-2", planStats.length > 1 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1")}>
                {planStats.map(({ ticket, summary }) => (
                  <div
                    key={`detail-${ticket.name}`}
                    className="rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-3 py-2.5 text-xs text-[#1A202C]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1 border-b border-[#E2E8E4] pb-1.5">
                      <span className="font-bold text-[#1B4332]">【{ticket.name}】{period}</span>
                      <span className="tabular-nums text-[#4A5568]">
                        対象 <strong className="text-[#1A202C]">{summary.races}</strong>R ／ 的中率{" "}
                        <strong className="text-[#1A202C]">{summary.hitRate.toFixed(1)}%</strong>
                      </span>
                    </div>
                    <div className="mt-1.5 grid grid-cols-2 gap-2 tabular-nums">
                      <div>
                        <span className="text-[#4A5568]">総投資額：</span>
                        <span className="font-bold text-[#1A202C]">{summary.stake.toLocaleString("ja-JP")}円</span>
                      </div>
                      <div className="text-right">
                        <span className="text-[#4A5568]">総払戻金：</span>
                        <span className="font-bold text-[#1B4332]">{summary.returned.toLocaleString("ja-JP")}円</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
        )}
      </div>
    </section>
  )
}

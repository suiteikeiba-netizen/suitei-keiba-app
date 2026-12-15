"use client"

import { useMemo, useState, useSyncExternalStore } from "react"
import type { AiTicketRace, RacePayout } from "@/lib/expectancy-roi"
import type { PlanRoiCategory, PlanRoiRace, StatTicketKind } from "@/lib/stat-plan"
import type { RaceEntry } from "@/lib/types"
import { todayInTokyo } from "@/lib/window"
import { cn } from "@/lib/utils"

const YEARS = ["2026", "2027", "2028", "2029", "2030"] as const
const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const
const subscribeNoop = () => () => {}
const getClientToday = () => todayInTokyo()
const getServerToday = () => null

const CATEGORIES: { id: PlanRoiCategory; label: string }[] = [
  { id: "ai-normal", label: "AI推奨（通常）" },
  { id: "kenkon", label: "乾坤一擲（穴馬）" },
  { id: "graded", label: "重賞専用" },
]

const EMPTY_RACES = "0レース（2026年12月19日開催より集計開始）"

type PlanGroup = {
  id: string
  label: string
  tickets: { name: StatTicketKind; tone: "win" | "place"; betLabel: string }[]
}

const NORMAL_PLAN_GROUPS: PlanGroup[] = [
  {
    id: "single",
    label: "単勝・複勝",
    tickets: [
      { name: "単勝", tone: "win", betLabel: "単勝（1点100円）" },
      { name: "複勝", tone: "place", betLabel: "複勝（1点100円）" },
    ],
  },
  {
    id: "pair",
    label: "ワイド・馬連",
    tickets: [
      { name: "ワイド", tone: "place", betLabel: "ワイド（1点100円）" },
      { name: "馬連", tone: "win", betLabel: "馬連（1点100円）" },
    ],
  },
  {
    id: "trio",
    label: "3連複",
    tickets: [{ name: "3連複", tone: "win", betLabel: "3連複（1点100円）" }],
  },
]

const GRADED_PLAN_GROUPS: PlanGroup[] = [
  {
    id: "single",
    label: "単勝・複勝",
    tickets: [
      { name: "単勝", tone: "win", betLabel: "単勝（1点100円）" },
      { name: "複勝", tone: "place", betLabel: "複勝（1点100円）" },
    ],
  },
  {
    id: "pair",
    label: "馬連・馬単",
    tickets: [
      { name: "馬連", tone: "place", betLabel: "馬連流し（1点100円）" },
      { name: "馬単", tone: "win", betLabel: "馬単流し（1点100円）" },
    ],
  },
  {
    id: "trio",
    label: "3連複・3連単",
    tickets: [
      { name: "3連複", tone: "place", betLabel: "3連複フォーメーション（1点100円）" },
      { name: "3連単", tone: "win", betLabel: "3連単フォーメーション（1点100円）" },
    ],
  },
]

const KENKON_PLAN_GROUPS: PlanGroup[] = [
  {
    id: "trio",
    label: "3連複・3連単（15点）",
    tickets: [
      { name: "3連複", tone: "place", betLabel: "3連複フォーメーション（7点・1点100円）" },
      { name: "3連単", tone: "win", betLabel: "3連単フォーメーション（8点・1点100円）" },
    ],
  },
]

function planGroupsForCategory(category: PlanRoiCategory): PlanGroup[] {
  if (category === "graded") return GRADED_PLAN_GROUPS
  if (category === "kenkon") return KENKON_PLAN_GROUPS
  return NORMAL_PLAN_GROUPS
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
  entries: RaceEntry[]
  payouts: RacePayout[]
  precomputedRaces?: AiTicketRace[]
  planRaces?: PlanRoiRace[]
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
  const [planGroupId, setPlanGroupId] = useState(NORMAL_PLAN_GROUPS[0].id)
  const [rulesOpen, setRulesOpen] = useState(false)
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
    <section aria-label="3区分回収率統計" className="relative w-full min-w-0 rounded-2xl border border-[#B7791F]/30 bg-white px-3.5 pt-4 pb-4 shadow-[0_4px_20px_rgba(27,67,50,0.06)] sm:px-5">
      <div className="mb-3 flex flex-col gap-1.5">
        <h2 className="-mt-7 w-fit max-w-full rounded-md border border-[#B7791F]/35 bg-[#FDF6E7] px-3 py-1.5 text-xs leading-snug font-bold tracking-[0.06em] text-[#975A16] shadow-xs sm:-mt-8 sm:text-sm">
          3区分回収率統計
        </h2>
        <div className="grid grid-cols-3 gap-1" role="tablist" aria-label="回収率の区分">
          {CATEGORIES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={category === item.id}
              onClick={() => {
                setCategory(item.id)
                setPlanGroupId(planGroupsForCategory(item.id)[0].id)
              }}
              className={cn(
                "min-h-10 rounded-lg px-1 py-1.5 text-[11px] leading-tight font-semibold sm:text-xs",
                category === item.id ? "bg-[#1B4332] text-white shadow-sm" : "bg-[#F4F6F3] text-[#1A202C] hover:bg-[#E7EFEA]"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="space-y-1.5 text-sm leading-relaxed text-[#4A5568]">
          <p>
            集計開始時期：2026年12月19日（土）開催分より新規集計スタート（2026年12月13日実施の「21.9万走実測ロジック大刷新・オッズ連動完全化」後の純粋な新ロジック成績を正確に検証するため、プレ稼働期間の12月12日〜13日分は統計から除外しています）。
          </p>
          <p>
            方針改善（3区分への一本化）：オッズや期待値を考慮しない機械的な「基本の固定買い目」は廃止し、単勝オッズ・期待回収率・実測データ条件をすべて反映した「AI推奨（通常）」「乾坤一擲（穴馬）」「重賞専用」の3区分のみを、各買い目1点あたり100円均等購入の「総払戻金 ÷ 総投資額 × 100」で自動集計します。
          </p>
        </div>
        <div>
          <button
            type="button"
            aria-expanded={rulesOpen}
            onClick={() => setRulesOpen((open) => !open)}
            className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-[#1B4332]/25 bg-[#F4F6F3] px-3 py-1.5 text-xs font-semibold text-[#1B4332] transition-colors hover:bg-[#E8F1EC]"
          >
            <span>{rulesOpen ? "回収率の算出ルールを閉じる ▲" : "回収率の算出ルールを見る"}</span>
          </button>
          {rulesOpen ? (
            <div className="mt-2 space-y-2 rounded-xl border border-[#E2E8E4] bg-[#F8F9F6] px-3 py-2.5 text-xs leading-5 text-[#1A202C]">
              <p>
                <span className="font-bold text-[#1B4332]">集計開始時期：</span>
                2026年12月19日（土）開催分より新規集計スタート（2026年12月13日実施の「21.9万走実測ロジック大刷新・オッズ連動完全化」後の純粋な新ロジック成績を正確に検証するため、プレ稼働期間の12月12日〜13日分は統計から除外しています）。
              </p>
              <p>
                <span className="font-bold text-[#1B4332]">方針改善（3区分への一本化）：</span>
                オッズや期待値を考慮しない機械的な「基本の固定買い目」は廃止し、単勝オッズ・期待回収率・実測データ条件をすべて反映した「AI推奨（通常）」「乾坤一擲（穴馬）」「重賞専用」の3区分のみを、各買い目1点あたり100円均等購入の「総払戻金 ÷ 総投資額 × 100」で自動集計します。
              </p>
              <div>
                <p className="font-bold text-[#1B4332]">3区分の対象内訳</p>
                <dl className="mt-1 divide-y divide-[#E2E8E4]">
                  <div className="py-1.5">
                    <dt className="font-semibold text-[#975A16]">【AI推奨（通常）】</dt>
                    <dd>波乱判定外の通常レースにおけるAI最適買い目プランの回収率</dd>
                  </div>
                  <div className="py-1.5">
                    <dt className="font-semibold text-[#975A16]">【乾坤一擲（穴馬）】</dt>
                    <dd>波乱スイッチON＋期待値100%超穴馬（単勝10〜99.9倍）出現レース限定の15点構成（3連複7点・3連単8点）回収率</dd>
                  </div>
                  <div className="py-1.5">
                    <dt className="font-semibold text-[#975A16]">【重賞専用】</dt>
                    <dd>平地重賞（G1・G2・G3）専用の27点構成（単勝1・複勝1・馬連5・馬単5・3連複7・3連単8）回収率</dd>
                  </div>
                </dl>
              </div>
            </div>
          ) : null}
        </div>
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
          className={cn("grid gap-1", activePlanGroups.length === 1 ? "grid-cols-1" : "grid-cols-3")}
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
                "min-h-10 rounded-lg px-1 py-1.5 text-[11px] leading-tight font-semibold sm:text-sm",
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
              <p className="text-center text-sm leading-6 text-muted-foreground">
                <span className="whitespace-nowrap">{period}</span>
                <span className="mx-1.5 text-foreground/30">·</span>
                <span className="whitespace-nowrap">
                  対象レース
                  <span className="mx-1 font-heading text-lg font-bold text-foreground tabular-nums">{planCounted}</span>
                  レース
                </span>
                {planStats.map(({ ticket, summary }) => (
                  <span key={ticket.name}>
                    <span className="mx-1.5 text-foreground/30">·</span>
                    <span className="whitespace-nowrap">
                      {ticket.name}的中率
                      <span className="mx-1 font-heading text-lg font-bold text-foreground tabular-nums">{summary.hitRate.toFixed(1)}%</span>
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

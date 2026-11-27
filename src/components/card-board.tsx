"use client"

import { Fragment, useEffect, useMemo, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { RaceBoard } from "@/components/race-board"
import { RaceForecastPanel } from "@/components/race-forecast"
import { RaceQuickNav } from "@/components/race-nav"
import { ShareLink } from "@/components/share-link"
import { evaluateRace, type CardRank, type ValueBadge } from "@/lib/card"
import { diagnoseField, type ChaosLevel } from "@/lib/chaos"
import { buildForecast } from "@/lib/forecast"
import { buildTweetHref } from "@/lib/share"
import { isGradedRace } from "@/lib/stakes"
import { ExpectancyTen } from "@/components/expectancy-ten"
import { AccentTitle, ScrollHint } from "@/components/section-mark"
import { formatBestTime, isCloseLoss } from "@/lib/time"
import type { RaceEntry, Surface } from "@/lib/types"
import { courseSummary, groupMeetings, meetingDateLabel, meetingLabel, type UpcomingRace } from "@/lib/upcoming"
import type { ForecastCardInput } from "@/lib/forecast-image"
import { inDataWindow } from "@/lib/window"
import { cn } from "@/lib/utils"

const RANK_CLASS: Record<CardRank, string> = {
  S: "bg-[#f4e4b3] text-[#6d5316]",
  A: "bg-primary text-primary-foreground",
  B: "bg-secondary text-secondary-foreground",
  C: "bg-muted text-muted-foreground",
}

const headCell =
  "px-1 py-1.5 text-left font-medium leading-tight whitespace-nowrap md:whitespace-normal"
const bodyCell = "px-1 py-1.5 align-top leading-4 md:break-words"
const stickyNumber =
  "max-md:sticky max-md:left-0 max-md:z-20 max-md:min-w-11 max-md:bg-card max-md:group-hover:bg-accent"
const stickyName =
  "max-md:sticky max-md:left-11 max-md:z-20 max-md:min-w-20 max-md:bg-card max-md:shadow-[4px_0_8px_-6px_rgba(20,30,24,0.45)] max-md:group-hover:bg-accent"
const stickyHead = "max-md:bg-muted"

type CardSort = "score" | "number" | "speed" | "time"

const SORTS: { id: CardSort; label: string }[] = [
  { id: "score", label: "総合スコア順" },
  { id: "number", label: "馬番順" },
  { id: "speed", label: "スピード指数順" },
  { id: "time", label: "持ちタイム順" },
]

function compareRows(
  a: { horse: { number: number; prevSpeedIndex: number | null; bestCourseTimeSec: number | null }; evaluation: { score: number } },
  b: { horse: { number: number; prevSpeedIndex: number | null; bestCourseTimeSec: number | null }; evaluation: { score: number } },
  sort: CardSort
) {
  if (sort === "number") return a.horse.number - b.horse.number
  if (sort === "speed") return compareHigh(a.horse.prevSpeedIndex, b.horse.prevSpeedIndex, a.horse.number, b.horse.number)
  if (sort === "time") return compareLow(a.horse.bestCourseTimeSec, b.horse.bestCourseTimeSec, a.horse.number, b.horse.number)
  return b.evaluation.score - a.evaluation.score || a.horse.number - b.horse.number
}

function compareHigh(a: number | null, b: number | null, aNumber: number, bNumber: number) {
  if (a === null && b === null) return aNumber - bNumber
  if (a === null) return 1
  if (b === null) return -1
  return b - a || aNumber - bNumber
}

function compareLow(a: number | null, b: number | null, aNumber: number, bNumber: number) {
  if (a === null && b === null) return aNumber - bNumber
  if (a === null) return 1
  if (b === null) return -1
  return a - b || aNumber - bNumber
}

const CHAOS_CLASS: Record<ChaosLevel, string> = {
  本命戦: "bg-teal-50 text-teal-800 ring-teal-200",
  中波乱: "bg-stone-100 text-stone-600 ring-stone-200",
  波乱含み: "bg-orange-50 text-orange-800 ring-orange-200",
  大警戒: "bg-rose-50 text-rose-700 ring-rose-200",
}

const CHAOS_PANEL: Record<ChaosLevel, string> = {
  本命戦: "bg-teal-50/80",
  中波乱: "bg-stone-50",
  波乱含み: "bg-orange-50/80",
  大警戒: "bg-rose-50/80",
}

const SURFACE_CLASS: Record<Surface, string> = {
  芝: "bg-emerald-50 text-emerald-800 border border-emerald-200",
  ダート: "bg-amber-50 text-amber-900 border border-amber-200",
  障害: "bg-sky-50 text-sky-800 border border-sky-200",
}

function CourseBadge({ surface, distance }: { surface: Surface; distance: number }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[11px] leading-none font-medium whitespace-nowrap md:text-xs", SURFACE_CLASS[surface])}>
      {surface}{distance}m
    </span>
  )
}

function ChaosBadge({ level }: { level: ChaosLevel }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center justify-center rounded-full px-2 py-0.5 text-[11px] leading-none font-bold whitespace-nowrap ring-1", CHAOS_CLASS[level])}>
      {level}
    </span>
  )
}

const BADGE_CLASS: Record<ValueBadge, string> = {
  軸候補: "bg-primary text-primary-foreground",
  単勝妙味あり: "bg-profit text-profit-foreground",
  複勝妙味あり: "bg-accent text-accent-foreground",
  人気ほどの裏付け薄: "bg-destructive/10 text-destructive",
  様子見: "bg-muted text-muted-foreground",
}

export function CardBoard({
  entries,
  races,
  source,
  asOf,
}: {
  entries: RaceEntry[]
  races: UpcomingRace[]
  source: "database" | "sample"
  asOf: string
}) {
  const meetings = useMemo(() => groupMeetings(races), [races])
  const days = useMemo(() => {
    const groups = new Map<string, { date: string; label: string; venues: typeof meetings }>()
    for (const item of meetings) {
      const date = item.key.split("|")[0] ?? ""
      const day = groups.get(date) ?? { date, label: meetingDateLabel(date), venues: [] }
      day.venues.push(item)
      groups.set(date, day)
    }
    return [...groups.values()].slice(0, 2)
  }, [meetings])
  const [meetingKey, setMeetingKey] = useState(meetings[0]?.key ?? "")
  const [raceId, setRaceId] = useState<string | null>(null)
  const [sort, setSort] = useState<CardSort>("score")
  const [openNumber, setOpenNumber] = useState<number | null>(null)
  const meeting = meetings.find((item) => item.key === meetingKey) ?? meetings[0]
  const race = raceId ? (races.find((item) => item.id === raceId) ?? null) : null
  const recent = useMemo(
    () => entries.filter((entry) => inDataWindow(entry, "standard", asOf)),
    [asOf, entries]
  )
  const selectedDate = meeting?.key.split("|")[0] ?? ""
  const venues = days.find((day) => day.date === selectedDate)?.venues ?? []
  const dayRaces = useMemo(() => venues.flatMap((item) => item.races), [venues])
  const diagnoses = useMemo(() => {
    const map = new Map<string, ReturnType<typeof diagnoseField>>()
    for (const item of meeting?.races ?? []) {
      map.set(item.id, diagnoseField(item, evaluateRace(item, recent), recent))
    }
    return map
  }, [meeting, recent])
  const evaluated = useMemo(() => (race ? evaluateRace(race, recent) : []), [race, recent])
  const rows = useMemo(() => [...evaluated].sort((a, b) => compareRows(a, b, sort)), [evaluated, sort])
  const diagnosis = useMemo(
    () => (race ? (diagnoses.get(race.id) ?? diagnoseField(race, evaluated, recent)) : null),
    [diagnoses, evaluated, race, recent]
  )
  const forecast = useMemo(
    () => (race && diagnosis ? buildForecast(race, evaluated, diagnosis, recent) : null),
    [diagnosis, evaluated, race, recent]
  )
  const shareHref =
    race && diagnosis
      ? buildTweetHref({
          raceNo: race.raceNo,
          raceName: race.raceName,
          level: diagnosis.level,
          comment: diagnosis.comment,
        })
      : ""
  useEffect(() => {
    if (!raceId) return
    document.getElementById("race-eval-top")?.scrollIntoView({ behavior: "smooth", block: "start" })
  }, [raceId])

  function openRace(id: string) {
    const next = races.find((item) => item.id === id)
    if (!next) return
    setMeetingKey(`${next.meetingDate}|${next.venue}`)
    setRaceId(next.id)
    setOpenNumber(null)
  }
  const fastestTime = rows.reduce<number | null>((best, row) => {
    const time = row.horse.bestCourseTimeSec
    if (time === null || !Number.isFinite(time)) return best
    return best === null || time < best ? time : best
  }, null)

  if (!meeting) {
    return <p className="text-sm text-muted-foreground">出走表がありません。</p>
  }

  return (
    <section className="space-y-4">
      {race ? (
        <div id="race-eval-top" className="scroll-mt-4 rounded-2xl bg-card p-4 shadow-sm ring-1 ring-foreground/8 sm:p-5">
          <button
            type="button"
            onClick={() => {
              setMeetingKey(`${race.meetingDate}|${race.venue}`)
              setRaceId(null)
              setOpenNumber(null)
            }}
            className="mb-3 rounded-lg bg-muted px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
          >
            ← レース一覧に戻る
          </button>
          <RaceQuickNav
            races={meeting.races}
            currentNo={race.raceNo}
            onSelect={openRace}
            label="レース番号（上部）"
          />
          <div className="mt-4 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="font-heading text-lg">
                <span className="mr-2">{race.raceNo}R {race.postTime} {race.raceName}</span>
                {isGradedRace(race.raceName) ? (
                  <span className="inline-flex rounded-full bg-[#f4e4b3] px-2 py-0.5 align-middle text-[11px] font-bold text-[#6d5316]">
                    重賞・掲示板
                  </span>
                ) : null}
              </p>
              <p className="text-xs text-muted-foreground">
                {meetingLabel(race.meetingDate, race.venue)} · {courseSummary(race)} · {race.trackCondition}
                {source === "database" ? " · upcoming_races" : " · デモ出馬表"}
                {` · 参照 ${recent.length} 走`}
              </p>
              {shareHref ? (
                <div className="mt-3">
                  <ShareLink href={shareHref} label="𝕏 で予想・掲示板をシェア" />
                </div>
              ) : null}
            </div>
            <div role="radiogroup" aria-label="並び順" className="flex flex-wrap gap-1 rounded-xl bg-muted/80 p-1">
              {SORTS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={sort === item.id}
                  onClick={() => setSort(item.id)}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap",
                    sort === item.id ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground"
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl bg-card shadow-sm ring-1 ring-foreground/8">
          <div className="border-b px-4 py-3 sm:px-5">
            <p className="font-heading text-lg">出馬表</p>
            <p className="text-xs leading-5 text-muted-foreground">
              開催日と競馬場を選ぶと、1Rから12Rの波乱度付き一覧が開きます。
            </p>
          </div>
          <div
            role="tablist"
            aria-label="開催日"
            className={cn("grid w-full min-w-0 border-b", days.length >= 2 ? "grid-cols-2" : "grid-cols-1")}
          >
            {days.map((day, index) => {
              const selected = day.date === selectedDate
              return (
                <button
                  key={day.date || `day-${index}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    const next = day.venues.find((item) => item.key === meeting.key) ?? day.venues[0]
                    if (!next) return
                    setMeetingKey(next.key)
                    setRaceId(null)
                    setOpenNumber(null)
                  }}
                  className={cn(
                    "min-w-0 px-2 py-2 text-center text-xs leading-none font-medium whitespace-nowrap sm:text-sm",
                    index > 0 && "border-l border-foreground/10",
                    selected ? "bg-primary text-primary-foreground" : "bg-white text-foreground hover:bg-accent"
                  )}
                >
                  {day.label}
                </button>
              )
            })}
          </div>
          <ExpectancyTen
            dateLabel={days.find((day) => day.date === selectedDate)?.label ?? "開催日"}
            fileDate={selectedDate || "card"}
            races={dayRaces}
            entries={recent}
          />
          <div
            role="tablist"
            aria-label="競馬場"
            className={cn("flex min-w-0", venues.length === 1 ? "w-fit max-w-full" : "w-full")}
          >
            {venues.map((item, index) => {
              const selected = item.key === meeting.key
              return (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setMeetingKey(item.key)
                    setRaceId(null)
                    setOpenNumber(null)
                  }}
                  className={cn(
                    "min-w-0 overflow-hidden py-2 text-center leading-none font-medium whitespace-nowrap",
                    venues.length === 1 ? "min-w-28 px-8 text-xs sm:text-sm" : "flex-1 basis-0 px-1",
                    venues.length >= 3 ? "text-[11px] sm:text-xs" : venues.length === 1 ? "" : "text-xs sm:text-sm",
                    index > 0 && "border-l border-foreground/10",
                    selected ? "bg-primary text-primary-foreground" : "bg-white text-foreground hover:bg-accent"
                  )}
                >
                  {item.key.split("|")[1] || item.label}
                </button>
              )
            })}
          </div>
          <div className="border-t">
            {meeting.races.map((item) => {
              const chaos = diagnoses.get(item.id)
              const graded = isGradedRace(item.raceName)
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openRace(item.id)}
                  className="flex w-full items-center gap-2 border-b px-3 py-2.5 text-left last:border-b-0 hover:bg-accent/50 md:grid md:grid-cols-[5.75rem_minmax(0,1.4fr)_minmax(0,1fr)_6.5rem_7.75rem] md:gap-3 md:px-5"
                >
                  <span className="flex w-11 shrink-0 flex-col leading-none md:w-auto md:flex-row md:items-baseline md:gap-2">
                    <span className="font-heading text-base font-bold tabular-nums">{item.raceNo}R</span>
                    <span className="mt-1 text-[10px] tabular-nums text-muted-foreground md:mt-0 md:text-sm md:text-foreground">
                      {item.postTime || "—"}
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-sm font-medium">{item.raceName}</span>
                      {graded ? (
                        <span className="shrink-0 rounded-full bg-[#f4e4b3] px-1.5 py-0.5 text-[10px] leading-none font-bold text-[#6d5316]">
                          重賞・掲示板
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-1.5 md:hidden">
                      <CourseBadge surface={item.surface} distance={item.distance} />
                      <span className="text-[11px] tabular-nums text-muted-foreground">{item.horses.length}頭</span>
                    </span>
                  </span>
                  <span className="hidden min-w-0 items-center gap-2 md:flex">
                    <CourseBadge surface={item.surface} distance={item.distance} />
                    <span className="text-sm tabular-nums whitespace-nowrap text-muted-foreground">{item.horses.length}頭</span>
                  </span>
                  <span className="ml-auto flex shrink-0 items-center gap-1 md:ml-0 md:justify-end">
                    {chaos ? <ChaosBadge level={chaos.level} /> : <span className="hidden md:block" aria-hidden />}
                    <span className="text-sm leading-none text-muted-foreground md:hidden" aria-hidden>
                      ›
                    </span>
                  </span>
                  <span className="hidden items-center justify-center rounded-lg border border-primary/30 bg-white px-2 py-1.5 text-xs font-medium whitespace-nowrap text-primary md:inline-flex">
                    全頭評価 →
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {race && diagnosis ? (
        <div className={cn("rounded-2xl px-4 py-3 shadow-sm ring-1 ring-foreground/8 sm:px-5", CHAOS_PANEL[diagnosis.level])}>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-medium text-muted-foreground">波乱度診断</p>
            <ChaosBadge level={diagnosis.level} />
          </div>
          <p className="mt-1.5 text-sm leading-6 text-foreground">{diagnosis.comment}</p>
        </div>
      ) : null}

      {race ? (
      <div className="overflow-hidden rounded-2xl bg-card shadow-sm ring-1 ring-foreground/8">
        <div className="flex items-center justify-between gap-3 border-b px-4 py-3 sm:px-5">
          <AccentTitle as="span" title={`${race.raceNo}R ${race.raceName}`} titleClassName="text-lg" />
          <div className="flex items-center gap-2">
            <ScrollHint />
            <p className="text-xs text-muted-foreground">{race.horses.length}頭</p>
          </div>
        </div>
        <div className="max-md:overflow-x-auto md:overflow-x-hidden">
          <table className="w-full text-left text-[11px] leading-tight max-md:w-max max-md:table-auto md:table-fixed md:text-xs">
            <colgroup className="max-md:hidden">
              <col className="md:w-[3.2%]" />
              <col className="md:w-[3.6%]" />
              <col className="md:w-[8%]" />
              <col className="md:w-[4.2%]" />
              <col className="md:w-[7.4%]" />
              <col className="md:w-[7.6%]" />
              <col className="md:w-[5.6%]" />
              <col className="md:w-[4%]" />
              <col className="md:w-[7.2%]" />
              <col className="md:w-[10%]" />
              <col className="md:w-[5%]" />
              <col className="md:w-[9.2%]" />
              <col className="md:w-[4.6%]" />
              <col className="md:w-[4.8%]" />
              <col className="md:w-[3.6%]" />
              <col className="md:w-[12%]" />
            </colgroup>
            <thead className="bg-muted/50 text-[10px] tracking-wide text-muted-foreground md:text-[11px]">
              <tr>
                <th className={headCell}>枠</th>
                <th className={cn(headCell, stickyNumber, stickyHead)}>馬番</th>
                <th className={cn(headCell, stickyName, stickyHead)}>馬名</th>
                <th className={headCell}>性齢</th>
                <th className={headCell}>騎手</th>
                <th className={headCell}>継続回数</th>
                <th className={headCell}>間隔</th>
                <th className={headCell}>斤量</th>
                <th className={headCell}>調教師</th>
                <th className={headCell}>父</th>
                <th className={headCell}>前走</th>
                <th className={headCell}>同コース持ちタイム</th>
                <th className={headCell}>スピード指数</th>
                <th className={headCell}>総合スコア</th>
                <th className={headCell}>評価</th>
                <th className={cn(headCell, "max-md:min-w-[240px]")}>根拠</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ horse, evaluation }) => {
                const open = openNumber === horse.number
                return (
                  <Fragment key={horse.number}>
                    <tr
                      className="group cursor-pointer border-t hover:bg-accent/40"
                      onClick={() => setOpenNumber(open ? null : horse.number)}
                    >
                      <td className={cn(bodyCell, "tabular-nums")}>{horse.gate}</td>
                      <td className={cn(bodyCell, stickyNumber, "font-medium whitespace-nowrap tabular-nums")}>{horse.number}</td>
                      <td className={cn(bodyCell, stickyName, "whitespace-nowrap")}>
                        <button
                          type="button"
                          className="font-medium underline-offset-2 hover:underline"
                          aria-expanded={open}
                          onClick={(event) => {
                            event.stopPropagation()
                            setOpenNumber(open ? null : horse.number)
                          }}
                        >
                          {horse.name}
                        </button>
                      </td>
                      <td className={cn(bodyCell, "whitespace-nowrap")}>{horse.sex}{horse.age}</td>
                      <td className={bodyCell}>{horse.jockey}</td>
                      <td className={bodyCell}>{horse.rideStreak}</td>
                      <td className={cn(bodyCell, "whitespace-nowrap")}>{horse.interval}</td>
                      <td className={cn(bodyCell, "tabular-nums")}>{horse.impost}</td>
                      <td className={bodyCell}>{horse.trainer}</td>
                      <td className={bodyCell}>{horse.sire}</td>
                      <td className={cn(bodyCell, "whitespace-nowrap")}>{horse.prevFinish === null ? "初出走" : `${horse.prevFinish}着`}</td>
                      <td className={bodyCell}>
                        <span className="tabular-nums">{formatBestTime(horse.bestCourseTimeSec, horse.bestCourseGoing)}</span>
                        {fastestTime !== null && horse.bestCourseTimeSec === fastestTime ? (
                          <Badge className="mt-0.5 bg-[#f4e4b3] px-1 text-[9px] text-[#6d5316]">最速</Badge>
                        ) : null}
                      </td>
                      <td className={cn(bodyCell, "tabular-nums")}>{horse.prevSpeedIndex ?? "—"}</td>
                      <td className={cn(bodyCell, "font-semibold tabular-nums")}>{evaluation.score}</td>
                      <td className={bodyCell}>
                        <Badge className={cn("px-1.5", RANK_CLASS[evaluation.rank])}>{evaluation.rank}</Badge>
                      </td>
                      <td className={cn(bodyCell, "max-md:min-w-[240px] md:whitespace-normal")}>
                        <div className="flex min-w-0 flex-wrap gap-0.5">
                          {evaluation.lowRoi ? (
                            <span className="rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] leading-4 font-bold whitespace-nowrap text-rose-700 ring-1 ring-rose-200">
                              低回収条件あり
                            </span>
                          ) : null}
                          {evaluation.tags.map((tag) => (
                            <span key={tag} className="rounded-full bg-secondary px-1.5 py-0.5 text-[10px] leading-4 whitespace-nowrap text-secondary-foreground">
                              {tag}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                    {open ? (
                      <tr className="border-t bg-muted/30">
                        <td colSpan={16} className="px-3 py-3">
                          <div className="mb-2 flex flex-wrap gap-2 text-xs">
                            <span className="rounded-xl bg-card px-3 py-2 ring-1 ring-foreground/8">
                              継続 {horse.rideStreak}
                            </span>
                            <span className="rounded-xl bg-card px-3 py-2 ring-1 ring-foreground/8">
                              間隔 {horse.interval}
                            </span>
                            <span className="rounded-xl bg-card px-3 py-2 ring-1 ring-foreground/8">
                              前走スピード指数 {horse.prevSpeedIndex ?? "—"}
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
                              <Badge className={cn("whitespace-normal", BADGE_CLASS[evaluation.badge])}>{evaluation.badge}</Badge>
                            </span>
                          </div>
                          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                            {[evaluation.blood, evaluation.jockey, evaluation.course, evaluation.rotation].map((item) => (
                              <div key={item.label} className="rounded-xl bg-card px-3 py-2 ring-1 ring-foreground/8">
                                <p className="flex items-baseline justify-between gap-2 text-xs font-semibold text-primary">
                                  {item.label}
                                  <span className="tabular-nums text-foreground">{item.score}</span>
                                </p>
                                <p className="mt-1 text-[11px] leading-5 text-muted-foreground">{item.note}</p>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
      ) : null}

      {race && forecast ? (
        <RaceForecastPanel
          key={`forecast-${race.id}`}
          forecast={forecast}
          card={
            diagnosis && isGradedRace(race.raceName)
              ? ({
                  dateLabel: meetingDateLabel(race.meetingDate),
                  fileDate: race.meetingDate,
                  venue: race.venue,
                  raceNo: race.raceNo,
                  raceName: race.raceName,
                  level: diagnosis.level,
                  forecast,
                } satisfies ForecastCardInput)
              : null
          }
        />
      ) : null}
      {race && diagnosis && isGradedRace(race.raceName) ? (
        <RaceBoard key={`board-${race.id}`} race={race} shareHref={shareHref} />
      ) : null}
      {race ? (
        <div className="rounded-2xl bg-card p-3 shadow-sm ring-1 ring-foreground/8 sm:p-4">
          <RaceQuickNav
            races={meeting.races}
            currentNo={race.raceNo}
            onSelect={openRace}
            label="レース番号（下部）"
          />
        </div>
      ) : null}
    </section>
  )
}

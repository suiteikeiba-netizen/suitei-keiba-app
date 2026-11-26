"use client"

import { Fragment, useMemo, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { evaluateRace, type CardRank, type ValueBadge } from "@/lib/card"
import { ScrollHint } from "@/components/section-mark"
import { formatBestTime, isCloseLoss } from "@/lib/time"
import type { RaceEntry } from "@/lib/types"
import { courseSummary, groupMeetings, meetingLabel, type UpcomingRace } from "@/lib/upcoming"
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
  const meetingLayout = useMemo(() => {
    const rows: (typeof meetings)[] = []
    for (const item of meetings) {
      const date = item.key.split("|")[0] ?? ""
      const current = rows[rows.length - 1]
      const currentDate = current?.[0]?.key.split("|")[0]
      if (current && currentDate === date) {
        if (current.length < 3) current.push(item)
      } else rows.push([item])
    }
    const dayRows = rows.slice(0, 2)
    const perDay = dayRows.reduce((max, row) => Math.max(max, row.length), 0)
    const columns = perDay >= 3 ? 3 : 2
    const cells = dayRows.flatMap((row) => {
      const line: ((typeof meetings)[number] | null)[] = row.slice(0, columns)
      while (line.length < columns) line.push(null)
      return line
    })
    return { cells, columns }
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
  const rows = useMemo(() => {
    if (!race) return []
    const evaluated = evaluateRace(race, recent)
    return [...evaluated].sort((a, b) => compareRows(a, b, sort))
  }, [race, recent, sort])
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
        <div className="rounded-2xl bg-card p-4 shadow-sm ring-1 ring-foreground/8 sm:p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <button
                type="button"
                onClick={() => {
                  setMeetingKey(`${race.meetingDate}|${race.venue}`)
                  setRaceId(null)
                  setOpenNumber(null)
                }}
                className="mb-2 rounded-lg bg-muted px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
              >
                一覧に戻る
              </button>
              <p className="font-heading text-lg">
                {race.raceNo}R {race.postTime} {race.raceName}
              </p>
              <p className="text-xs text-muted-foreground">
                {meetingLabel(race.meetingDate, race.venue)} · {courseSummary(race)} · {race.trackCondition}
                {source === "database" ? " · upcoming_races" : " · デモ出馬表"}
                {` · 参照 ${recent.length} 走`}
              </p>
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
              開催場を選んでレースをタップすると、全頭スコア評価が開きます。
            </p>
          </div>
          <div
            role="tablist"
            aria-label="開催"
            className={cn("grid w-full min-w-0", meetingLayout.columns === 3 ? "grid-cols-3" : "grid-cols-2")}
          >
            {meetingLayout.cells.map((item, index) => {
              const selected = item?.key === meeting.key
              const columns = meetingLayout.columns
              const rowCount = Math.ceil(meetingLayout.cells.length / columns)
              const edge = cn(
                (index + 1) % columns !== 0 && "border-r border-foreground/10",
                index < columns * (rowCount - 1) && "border-b"
              )
              if (!item) {
                return <div key={`empty-${index}`} aria-hidden className={cn("min-h-9 bg-muted/30", edge)} />
              }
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
                    "min-w-0 overflow-hidden px-1 py-2 text-center leading-none font-medium whitespace-nowrap",
                    columns === 3 ? "text-[11px] sm:text-xs" : "text-xs sm:text-sm",
                    edge,
                    selected
                      ? "bg-primary text-primary-foreground"
                      : "bg-white text-foreground hover:bg-accent"
                  )}
                >
                  {item.label}
                </button>
              )
            })}
          </div>
          <div className="border-t">
            {meeting.races.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setRaceId(item.id)
                  setOpenNumber(null)
                }}
                className="grid w-full grid-cols-[3.25rem_3.5rem_minmax(0,1fr)] items-center gap-2 border-b px-4 py-3 text-left last:border-b-0 hover:bg-accent/50 sm:px-5"
              >
                <span className="font-heading text-base tabular-nums">{item.raceNo}R</span>
                <span className="text-sm tabular-nums text-foreground">{item.postTime || "—"}</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{item.raceName}</span>
                  <span className="block truncate text-xs text-muted-foreground">{courseSummary(item)}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {race ? (
      <div className="overflow-hidden rounded-2xl bg-card shadow-sm ring-1 ring-foreground/8">
        <div className="flex items-baseline justify-between gap-3 border-b px-4 py-3 sm:px-5">
          <p className="font-heading text-lg">
            {race.raceNo}R {race.raceName}
          </p>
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
    </section>
  )
}

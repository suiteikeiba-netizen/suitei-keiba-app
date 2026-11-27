"use client"

import { useMemo, useState } from "react"
import { expectancyCaption, topExpectancy } from "@/lib/expectancy"
import { downloadExpectancyCard } from "@/lib/expectancy-image"
import type { CardRank } from "@/lib/card"
import type { RaceEntry } from "@/lib/types"
import { meetingDays, type UpcomingRace } from "@/lib/upcoming"
import { inDataWindow } from "@/lib/window"
import { cn } from "@/lib/utils"

const RANK_CLASS: Record<CardRank, string> = {
  S: "bg-[#f4e4b3] text-[#6d5316]",
  A: "bg-primary text-primary-foreground",
  B: "bg-secondary text-secondary-foreground",
  C: "bg-muted text-muted-foreground",
}

export function ExpectancyTen({
  dateLabel,
  fileDate,
  races,
  entries,
}: {
  dateLabel: string
  fileDate: string
  races: UpcomingRace[]
  entries: RaceEntry[]
}) {
  const picks = useMemo(() => topExpectancy(races, entries), [races, entries])
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState("")

  async function copyCaption() {
    const text = expectancyCaption(dateLabel, picks)
    try {
      await navigator.clipboard.writeText(text)
      setNotice("コピーしました！")
    } catch {
      setNotice("コピーできませんでした")
    }
    window.setTimeout(() => setNotice(""), 2000)
  }

  return (
    <div>
      <div className="flex flex-col gap-3 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold tracking-[0.16em] text-[#8a6a24]">HIGH EXPECTANCY 10</p>
            <p className="font-heading text-lg leading-snug">本日の高期待値・注目馬10選</p>
            <p className="text-xs text-muted-foreground">{dateLabel}の全開催場・全レースから総合スコア上位10頭</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => downloadExpectancyCard({ dateLabel, picks, fileDate })}
              disabled={picks.length === 0}
              className="h-8 cursor-pointer rounded-lg bg-[oklch(0.32_0.055_163)] px-3 text-xs font-semibold text-white hover:bg-[oklch(0.38_0.06_163)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Instagram用画像を保存
            </button>
            <button
              type="button"
              onClick={() => void copyCaption()}
              disabled={picks.length === 0}
              className="h-8 cursor-pointer rounded-lg border border-[oklch(0.32_0.055_163)] bg-white px-3 text-xs font-semibold text-[oklch(0.32_0.055_163)] hover:bg-[#f4e4b3] disabled:cursor-not-allowed disabled:opacity-40"
            >
              投稿文をコピー
            </button>
          </div>
        </div>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className="gold-shimmer mx-auto inline-flex h-10 w-auto cursor-pointer items-center justify-center gap-2 self-center rounded-full px-6 text-sm font-bold text-white active:translate-y-px"
        >
          <span aria-hidden className="relative z-10">{open ? "▲" : "▼"}</span>
          <span className="relative z-10">{open ? "10頭の詳細を閉じる" : "10頭の詳細を見る"}</span>
        </button>
        {notice ? <p className="text-xs font-medium text-primary">{notice}</p> : null}
      </div>
      {open ? (
        <ol className="border-t border-foreground/10">
          {picks.map((pick) => (
            <li key={`${pick.venue}-${pick.raceNo}-${pick.number}`} className="flex items-center gap-3 border-b border-foreground/8 px-4 py-2.5 last:border-b-0 sm:px-5">
              <span
                className={cn(
                  "grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold",
                  pick.place <= 3 ? "bg-[#e4c56a] text-[#3d2d0c]" : "bg-[oklch(0.32_0.055_163)] text-white"
                )}
              >
                {pick.place}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-medium text-[#8a6a24]">
                  {pick.venue}
                  {pick.raceNo}R · {pick.number}番
                </p>
                <p className="truncate text-sm font-semibold">{pick.name}</p>
                <p className="truncate text-[11px] text-muted-foreground">{pick.reasons}</p>
              </div>
              <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold", RANK_CLASS[pick.rank])}>{pick.rank}</span>
              <span className="w-8 shrink-0 text-right font-heading text-lg tabular-nums">{pick.score}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  )
}

/** タブの外に置く無料の看板。開催日の選択はこのカードだけで完結する。 */
export function ExpectancySpotlight({
  entries,
  races,
  asOf,
}: {
  entries: RaceEntry[]
  races: UpcomingRace[]
  asOf: string
}) {
  const days = useMemo(() => meetingDays(races), [races])
  const [pickedDate, setPickedDate] = useState("")
  const selected = days.find((day) => day.date === pickedDate) ?? days[0]
  const dayRaces = useMemo(() => selected?.venues.flatMap((item) => item.races) ?? [], [selected])
  const recent = useMemo(
    () => entries.filter((entry) => inDataWindow(entry, "standard", asOf)),
    [asOf, entries]
  )

  if (!selected) return null

  return (
    <section aria-label="本日の高期待値・注目馬10選" className="relative z-10 mx-auto mb-3 w-full max-w-7xl px-4 sm:px-6 lg:px-8">
      <div className="overflow-hidden rounded-2xl bg-[#f7f4ea] text-foreground shadow-md ring-1 ring-black/10">
        <div
          role="tablist"
          aria-label="開催日"
          className={cn("grid w-full min-w-0 border-b border-foreground/10", days.length >= 2 ? "grid-cols-2" : "grid-cols-1")}
        >
          {days.map((day, index) => {
            const active = day.date === selected.date
            return (
              <button
                key={day.date || `day-${index}`}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setPickedDate(day.date)}
                className={cn(
                  "min-w-0 px-2 py-2 text-center text-xs leading-none font-medium whitespace-nowrap sm:text-sm",
                  index > 0 && "border-l border-foreground/10",
                  active ? "bg-primary text-primary-foreground" : "bg-white text-foreground hover:bg-accent"
                )}
              >
                {day.label}
              </button>
            )
          })}
        </div>
        <ExpectancyTen
          dateLabel={selected.label}
          fileDate={selected.date || "card"}
          races={dayRaces}
          entries={recent}
        />
      </div>
    </section>
  )
}

"use client"

import { useMemo, useState } from "react"
import { expectancyCaption, topExpectancy, type ExpectancyPick } from "@/lib/expectancy"
import { downloadExpectancyCard } from "@/lib/expectancy-image"
import type { CardRank } from "@/lib/card"
import type { SpotlightDayResult } from "@/lib/meeting-data"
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
  precomputedPicks,
}: {
  dateLabel: string
  fileDate: string
  races?: UpcomingRace[]
  entries?: RaceEntry[]
  precomputedPicks?: ExpectancyPick[]
}) {
  const picks = useMemo(
    () => precomputedPicks ?? topExpectancy(races ?? [], entries ?? []),
    [entries, precomputedPicks, races]
  )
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
      <div className="flex flex-col gap-2 px-4 py-2.5 sm:px-5">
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
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-[linear-gradient(45deg,#f09433_0%,#e6683c_25%,#dc2743_50%,#cc2366_75%,#bc1888_100%)] px-3 text-xs font-semibold text-white shadow-sm hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <svg viewBox="0 0 24 24" aria-hidden className="h-3.5 w-3.5 shrink-0 fill-none stroke-current stroke-[1.8]">
                <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
                <circle cx="12" cy="12" r="3.6" />
                <circle cx="17.2" cy="6.8" r="0.8" fill="currentColor" stroke="none" />
              </svg>
              Instagram用画像を保存
            </button>
            <button
              type="button"
              onClick={() => void copyCaption()}
              disabled={picks.length === 0}
              className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-[#bc1888]/50 bg-[#10241C] px-3 text-xs font-semibold text-[#f9a8d4] hover:bg-[#1A3328] disabled:cursor-not-allowed disabled:opacity-40"
            >
              投稿文をコピー
            </button>
          </div>
        </div>
        {notice ? <p className="text-xs font-medium text-primary">{notice}</p> : null}
      </div>
      {picks.length > 0 ? (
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
      ) : (
        <p className="border-t border-foreground/10 px-4 py-4 text-sm text-muted-foreground sm:px-5">この開催日の注目馬はまだありません</p>
      )}
    </div>
  )
}

/** タブの外に置く無料の看板。開催日の選択はこのカードだけで完結する。 */
export function ExpectancySpotlight({
  days: precomputedDays,
  entries = [],
  races = [],
  asOf,
}: {
  days?: SpotlightDayResult[]
  entries?: RaceEntry[]
  races?: UpcomingRace[]
  asOf: string
}) {
  const fallbackDays = useMemo(() => (precomputedDays ? [] : meetingDays(races)), [precomputedDays, races])
  const tabDays = useMemo(
    () =>
      precomputedDays
        ? precomputedDays.map((d) => ({ date: d.date, label: d.label, picks: d.picks, races: [] as UpcomingRace[] }))
        : fallbackDays.map((d) => ({
            date: d.date,
            label: d.label,
            picks: undefined as ExpectancyPick[] | undefined,
            races: d.venues.flatMap((v) => v.races),
          })),
    [fallbackDays, precomputedDays]
  )
  const [pickedDate, setPickedDate] = useState("")
  const selected = tabDays.find((day) => day.date === pickedDate) ?? tabDays[0]
  const recent = useMemo(
    () => (precomputedDays ? [] : asOf ? entries.filter((entry) => inDataWindow(entry, "standard", asOf)) : entries),
    [asOf, entries, precomputedDays]
  )

  if (!selected) return null

  return (
    <section id="expectancy-spotlight" aria-label="本日の高期待値・注目馬10選" className="panel-reveal w-full scroll-mt-4">
      <div className="overflow-hidden rounded-2xl bg-card text-foreground shadow-[0_16px_40px_rgb(0_0_0/0.28)] ring-1 ring-[#C4A15A]/40">
        <div role="tablist" aria-label="開催日" className="flex w-full min-w-0 overflow-x-auto border-b border-foreground/10">
          {tabDays.map((day, index) => {
            const active = day.date === selected.date
            return (
              <button
                key={day.date || `day-${index}`}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setPickedDate(day.date)}
                className={cn(
                  "min-w-[4.75rem] flex-1 basis-0 px-2 py-2 text-center text-xs leading-none font-medium whitespace-nowrap sm:text-sm",
                  index > 0 && "border-l border-foreground/10",
                  active ? "bg-primary text-primary-foreground" : "bg-card text-foreground hover:bg-accent"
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
          races={selected.races}
          entries={recent}
          precomputedPicks={selected.picks}
        />
      </div>
    </section>
  )
}

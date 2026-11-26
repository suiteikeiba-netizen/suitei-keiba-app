"use client"

import { Fragment, useMemo, useState } from "react"
import { Badge } from "@/components/ui/badge"
import { evaluateRace, type CardRank, type ValueBadge } from "@/lib/card"
import { ScrollHint } from "@/components/section-mark"
import { formatBestTime, isCloseLoss } from "@/lib/time"
import type { RaceEntry } from "@/lib/types"
import type { UpcomingRace } from "@/lib/upcoming"
import { inDataWindow } from "@/lib/window"
import { cn } from "@/lib/utils"

const RANK_CLASS: Record<CardRank, string> = {
  S: "bg-[#f4e4b3] text-[#6d5316]",
  A: "bg-primary text-primary-foreground",
  B: "bg-secondary text-secondary-foreground",
  C: "bg-muted text-muted-foreground",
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
  const [raceId, setRaceId] = useState(races[0]?.id ?? "")
  const [sort, setSort] = useState<"score" | "number">("score")
  const [openNumber, setOpenNumber] = useState<number | null>(null)
  const race = races.find((item) => item.id === raceId) ?? races[0]
  const recent = useMemo(
    () => entries.filter((entry) => inDataWindow(entry, "standard", asOf)),
    [asOf, entries]
  )
  const rows = useMemo(() => {
    if (!race) return []
    const evaluated = evaluateRace(race, recent)
    return [...evaluated].sort((a, b) =>
      sort === "number" ? a.horse.number - b.horse.number : b.evaluation.score - a.evaluation.score || a.horse.number - b.horse.number
    )
  }, [race, recent, sort])
  const fastestTime = rows.reduce<number | null>((best, row) => {
    const time = row.horse.bestCourseTimeSec
    if (time === null || !Number.isFinite(time)) return best
    return best === null || time < best ? time : best
  }, null)

  if (!race) {
    return <p className="text-sm text-muted-foreground">出走表がありません。</p>
  }

  return (
    <section className="space-y-4">
      <div className="rounded-2xl bg-card p-4 shadow-sm ring-1 ring-foreground/8 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="font-heading text-lg">対象レース</p>
            <p className="text-xs text-muted-foreground">
              {source === "database"
                ? "Supabase の upcoming_races を読み、平場5年・重賞10年の race_entries と照合しています。"
                : "テスト用のサンプル出走表です。スコアは平場5年・重賞10年の成績を参照します。"}
              {` 参照 ${recent.length} 走。`}
            </p>
          </div>
          <div role="radiogroup" aria-label="並び順" className="inline-flex rounded-xl bg-muted/80 p-1">
            <button
              type="button"
              role="radio"
              aria-checked={sort === "score"}
              onClick={() => setSort("score")}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs font-medium",
                sort === "score" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground"
              )}
            >
              総合スコア順
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={sort === "number"}
              onClick={() => setSort("number")}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs font-medium",
                sort === "number" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground"
              )}
            >
              馬番順
            </button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {races.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setRaceId(item.id)
                setOpenNumber(null)
              }}
              className={cn(
                "rounded-full px-3 py-1.5 text-xs font-medium ring-1",
                item.id === race.id
                  ? "bg-primary text-primary-foreground ring-primary"
                  : "bg-white text-foreground ring-foreground/10 hover:bg-accent"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl bg-card shadow-sm ring-1 ring-foreground/8">
        <div className="flex items-baseline justify-between gap-3 border-b px-4 py-3 sm:px-5">
          <p className="font-heading text-lg">{race.label}</p>
          <div className="flex items-center gap-2">
            <ScrollHint />
            <p className="text-xs text-muted-foreground">{race.horses.length}頭</p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1380px] text-left text-sm">
            <thead className="bg-muted/50 text-[11px] tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">枠</th>
                <th className="px-3 py-2 font-medium">馬番</th>
                <th className="px-3 py-2 font-medium">馬名</th>
                <th className="px-3 py-2 font-medium">性齢</th>
                <th className="px-3 py-2 font-medium">斤量</th>
                <th className="px-3 py-2 font-medium">騎手</th>
                <th className="px-3 py-2 font-medium">継続</th>
                <th className="px-3 py-2 font-medium">間隔</th>
                <th className="px-3 py-2 font-medium">前走指数</th>
                <th className="px-3 py-2 font-medium">調教師</th>
                <th className="px-3 py-2 font-medium">父</th>
                <th className="px-3 py-2 font-medium">前走</th>
                <th className="px-3 py-2 font-medium">同コース持ちタイム</th>
                <th className="px-3 py-2 font-medium">前走着差</th>
                <th className="px-3 py-2 font-medium">評価</th>
                <th className="px-3 py-2 font-medium">スコア</th>
                <th className="px-3 py-2 font-medium">期待値</th>
                <th className="px-3 py-2 font-medium">根拠</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ horse, evaluation }) => {
                const open = openNumber === horse.number
                return (
                  <Fragment key={horse.number}>
                    <tr
                      className="cursor-pointer border-t hover:bg-accent/40"
                      onClick={() => setOpenNumber(open ? null : horse.number)}
                    >
                      <td className="px-3 py-2.5 tabular-nums">{horse.gate}</td>
                      <td className="px-3 py-2.5 font-medium tabular-nums">{horse.number}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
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
                      <td className="px-3 py-2.5 whitespace-nowrap">{horse.sex}{horse.age}</td>
                      <td className="px-3 py-2.5 tabular-nums">{horse.impost}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{horse.jockey}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{horse.rideStreak}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{horse.interval}</td>
                      <td className="px-3 py-2.5 tabular-nums">{horse.prevSpeedIndex ?? "—"}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{horse.trainer}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{horse.sire}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{horse.prevFinish === null ? "初出走" : `${horse.prevFinish}着`}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="tabular-nums">{formatBestTime(horse.bestCourseTimeSec, horse.bestCourseGoing)}</span>
                        {fastestTime !== null && horse.bestCourseTimeSec === fastestTime ? (
                          <Badge className="ml-1.5 bg-[#f4e4b3] text-[#6d5316]">最速</Badge>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span>{horse.prevMarginLabel ?? "—"}</span>
                        {isCloseLoss(horse.prevFinish, horse.prevMarginSec) ? (
                          <Badge className="ml-1.5 bg-profit text-profit-foreground">巻き返し注目</Badge>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <Badge className={RANK_CLASS[evaluation.rank]}>{evaluation.rank}</Badge>
                      </td>
                      <td className="px-3 py-2.5 font-semibold tabular-nums">{evaluation.score}</td>
                      <td className="px-3 py-2.5">
                        <Badge className={cn("whitespace-nowrap", BADGE_CLASS[evaluation.badge])}>{evaluation.badge}</Badge>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex max-w-56 flex-wrap gap-1">
                          {evaluation.tags.map((tag) => (
                            <span key={tag} className="rounded-full bg-secondary px-2 py-0.5 text-[10px] text-secondary-foreground">
                              {tag}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                    {open ? (
                      <tr className="border-t bg-muted/30">
                        <td colSpan={18} className="px-4 py-3">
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
    </section>
  )
}

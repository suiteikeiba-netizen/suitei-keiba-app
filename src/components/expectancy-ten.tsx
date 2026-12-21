"use client"

import { useMemo, useState } from "react"
import { modalBodyClass, modalHeaderClass, ModalFrame } from "@/components/modal-frame"
import { expectancyCaption, topExpectancy, type ExpectancyPick } from "@/lib/expectancy"
import { downloadExpectancyCard } from "@/lib/expectancy-image"
import { buildExpectancyResultCaption, expectancyResultStats } from "@/lib/result-caption"
import { chunichiLockedCaption, downloadChunichiResultInstagram, downloadChunichiResultX, downloadExpectancyResultCard } from "@/lib/sns-result-image"
import type { CardRank } from "@/lib/card"
import type { SpotlightDayResult } from "@/lib/meeting-data"
import type { RaceEntry } from "@/lib/types"
import { meetingDays, type UpcomingRace } from "@/lib/upcoming"
import { inDataWindow, todayInTokyo } from "@/lib/window"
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
  const [snsModalOpen, setSnsModalOpen] = useState(false)
  const [notice, setNotice] = useState("")
  const dayResultStats = useMemo(() => expectancyResultStats(picks), [picks])
  const resultCaption = useMemo(
    () => (dayResultStats ? buildExpectancyResultCaption({ dateLabel, picks }) : null),
    [dateLabel, dayResultStats, picks]
  )
  const chunichiRace = useMemo(
    () => (races ?? []).find((race) => race.raceName.includes("中日新聞杯")) ?? null,
    [races]
  )
  const chunichiCaption = useMemo(
    () => (fileDate.slice(0, 10) === "2026-12-12" ? chunichiLockedCaption(chunichiRace) : null),
    [chunichiRace, fileDate]
  )

  async function copyText(text: string, done = "コピーしました") {
    try {
      await navigator.clipboard.writeText(text)
      setNotice(done)
    } catch {
      setNotice("コピーできませんでした")
    }
    window.setTimeout(() => setNotice(""), 2000)
  }

  return (
    <div>
      <div className="flex flex-col gap-2 px-4 py-2.5 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold tracking-[0.16em] text-[#B7791F]">HIGH EXPECTANCY 10</p>
            <p className="font-heading text-lg leading-snug text-[#1A202C]">本日の高期待値・注目馬10選</p>
          </div>
          <button
            type="button"
            onClick={() => setSnsModalOpen(true)}
            disabled={picks.length === 0 && !chunichiCaption}
            className="gold-shimmer inline-flex h-9 shrink-0 cursor-pointer items-center justify-center rounded-lg px-3.5 text-xs font-bold whitespace-nowrap text-white shadow-xs disabled:cursor-not-allowed disabled:opacity-40"
          >
            SNS出力
          </button>
        </div>
        {dayResultStats ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-[#B7791F]/30 bg-[#FDF6E7] px-3 py-2 text-xs text-[#1A202C] tabular-nums sm:text-sm">
            <span className="font-semibold text-[#975A16]">確定 {dayResultStats.settled}頭</span>
            <span>1着 {dayResultStats.wins}頭 · 複勝的中 {dayResultStats.places}頭</span>
            <span>単勝回収 {dayResultStats.winRoi.toFixed(1)}%</span>
            <span>複勝回収 {dayResultStats.placeRoi.toFixed(1)}%</span>
          </div>
        ) : null}
      </div>
      {picks.length > 0 ? (
        <ol className="border-t border-foreground/10">
          {picks.map((pick) => {
            const finish = typeof pick.finish === "number" && pick.finish > 0 ? pick.finish : null
            const winPay = typeof pick.winPayout === "number" ? pick.winPayout : 0
            const placePay = typeof pick.placePayout === "number" ? pick.placePayout : 0
            return (
              <li key={`${pick.venue}-${pick.raceNo}-${pick.number}`} className="flex items-center gap-3 border-b border-foreground/8 px-4 py-2.5 last:border-b-0 sm:px-5">
                <span
                  className={cn(
                    "grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold",
                    pick.place <= 3 ? "bg-[#e4c56a] text-[#3d2d0c]" : "bg-[#1B4332] text-white"
                  )}
                >
                  {pick.place}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#975A16]">
                    {pick.venue}
                    {pick.raceNo}R · {pick.number}番
                  </p>
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-[#1A202C]">
                    {pick.tier === "teppan" ? (
                      <span className="inline-flex h-4 shrink-0 items-center rounded border border-[#1B4332]/30 bg-[#E8F1EC] px-1.5 text-[10px] leading-none font-bold text-[#1B4332]">
                        [鉄板軸]
                      </span>
                    ) : pick.tier === "chuan" ? (
                      <span className="inline-flex h-4 shrink-0 items-center rounded border border-[#B7791F]/45 bg-[#FDF6E7] px-1.5 text-[10px] leading-none font-bold text-[#975A16]">
                        [純粋15軸・妙味穴]
                      </span>
                    ) : null}
                    <span className="truncate">{pick.name}</span>
                    {finish !== null ? (
                      <span
                        className={cn(
                          "inline-flex h-4 shrink-0 items-center rounded px-1.5 text-[10px] leading-none font-bold tabular-nums",
                          finish === 1
                            ? "bg-[#F3E2A8] text-[#1C1408]"
                            : finish === 2
                              ? "bg-[#D8DCE2] text-[#1C1408]"
                              : finish === 3
                                ? "bg-[#D6A574] text-[#1C1408]"
                                : "bg-[#F2F5F2] text-[#4A5568] ring-1 ring-[#DCE4DE]"
                        )}
                      >
                        {finish}着
                      </span>
                    ) : null}
                  </p>
                  <p className="truncate text-sm leading-relaxed text-[#4A5568]">{pick.reasons}</p>
                  {finish !== null && (winPay > 0 || placePay > 0) ? (
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] font-bold tabular-nums">
                      {winPay > 0 ? (
                        <span className="rounded border border-[#B7791F]/40 bg-[#FDF6E7] px-1.5 py-0.5 text-[#975A16]">
                          単勝的中 {winPay.toLocaleString("ja-JP")}円
                        </span>
                      ) : null}
                      {placePay > 0 ? (
                        <span className="rounded border border-[#86EFAC] bg-[#ECFDF5] px-1.5 py-0.5 text-[#14532D]">
                          複勝的中 {placePay.toLocaleString("ja-JP")}円
                        </span>
                      ) : null}
                    </p>
                  ) : null}
                </div>
                <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold", RANK_CLASS[pick.rank])}>{pick.rank}</span>
                <span className="w-8 shrink-0 text-right font-heading text-lg text-[#1A202C] tabular-nums">{pick.score}</span>
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="border-t border-foreground/10 px-4 py-4 text-sm text-muted-foreground sm:px-5">この開催日の注目馬はまだありません</p>
      )}
      {snsModalOpen ? (
        <ModalFrame
          labelledBy="expectancy-sns-modal-title"
          onClose={() => setSnsModalOpen(false)}
          panelClassName="max-w-2xl border border-[#B7791F]/40 bg-[#FAF9F5] text-[#1A202C] shadow-2xl"
        >
          <div className={cn(modalHeaderClass, "border-b border-[#E2DFD4] bg-[#14382F] px-4 py-3.5 text-[#F6F3EA] sm:px-6")}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2
                  id="expectancy-sns-modal-title"
                  className="flex flex-wrap items-center gap-2 font-heading text-lg font-bold text-white sm:text-xl"
                >
                  <span className="rounded bg-[#E4C56A] px-1.5 py-0.5 text-xs font-extrabold text-[#14382F]">
                    注目馬10選
                  </span>
                  <span className="rounded border border-[#E4C56A]/65 bg-white/10 px-2 py-0.5 text-xs font-bold text-[#E4C56A]">
                    {dayResultStats ? "【結果報告版】" : "【予想・注目馬】"}
                  </span>
                  <span>本日の高期待値・注目馬10選</span>
                  <span className="text-xs font-medium text-[#F6F3EA]/80">{dateLabel}</span>
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSnsModalOpen(false)}
                aria-label="閉じる"
                className="min-h-9 shrink-0 cursor-pointer rounded-md border border-[#E4C56A]/45 bg-white/10 px-2 py-1 text-[11px] font-bold leading-none text-[#F6F3EA] hover:bg-white/20"
              >
                × 閉じる
              </button>
            </div>
          </div>

          <div className={cn(modalBodyClass, "space-y-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6")}>
            {notice ? (
              <p className="rounded-xl border border-[#14382F]/25 bg-[#ECFDF5] px-3.5 py-2 text-xs font-bold text-[#14382F]">
                {notice}
              </p>
            ) : null}

            <section className="rounded-2xl border border-[#C6A15A]/45 bg-[#14382F] p-4 text-[#F6F3EA]">
              <h3 className="text-sm font-bold text-[#E4C56A]">注目馬10選 結果報告（Instagram・X用）</h3>
              <p className="mt-1 text-[11px] leading-5 text-[#F6F3EA]/80">
                確定着順・単複回収率をまとめた注目10頭の結果報告画像とSNS投稿文を出力します。
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => downloadExpectancyResultCard({ dateLabel, picks, fileDate })}
                  disabled={!dayResultStats}
                  className="cursor-pointer rounded-full bg-[#E4C56A] px-3.5 py-1.5 text-xs font-bold text-[#14382F] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  注目10頭結果（Instagram）
                </button>
              </div>
              {resultCaption ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void copyText(resultCaption.x)}
                    className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#14382F] transition hover:bg-[#F6F3EA]"
                  >
                    結果投稿文をコピー（X・140文字以内）
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyText(resultCaption.instagram)}
                    className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#14382F] transition hover:bg-[#F6F3EA]"
                  >
                    結果キャプションをコピー（Instagram用）
                  </button>
                </div>
              ) : null}
            </section>

            <section className="rounded-2xl border border-[#C6A15A]/45 bg-[#14382F] p-4 text-[#F6F3EA]">
              <h3 className="text-sm font-bold text-[#E4C56A]">本日の注目馬10選（開催前・予想投稿用）</h3>
              <p className="mt-1 text-[11px] leading-5 text-[#F6F3EA]/80">
                本日の注目馬10選の一覧画像とInstagram・X向け投稿文を出力します。
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => downloadExpectancyCard({ dateLabel, picks, fileDate })}
                  disabled={picks.length === 0}
                  className="cursor-pointer rounded-full bg-[#E4C56A] px-3.5 py-1.5 text-xs font-bold text-[#14382F] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Instagram用画像を保存
                </button>
                <button
                  type="button"
                  onClick={() => void copyText(expectancyCaption(dateLabel, picks), "コピーしました")}
                  disabled={picks.length === 0}
                  className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#14382F] transition hover:bg-[#F6F3EA] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  投稿文をコピー
                </button>
              </div>
            </section>

            {chunichiCaption ? (
              <section className="rounded-2xl border border-[#C6A15A]/45 bg-[#14382F] p-4 text-[#F6F3EA]">
                <h3 className="text-sm font-bold text-[#E4C56A]">中日新聞杯G3 結果報告（Instagram・X用）</h3>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => downloadChunichiResultInstagram()}
                    className="cursor-pointer rounded-full bg-[#E4C56A] px-3.5 py-1.5 text-xs font-bold text-[#14382F] transition hover:brightness-105"
                  >
                    中日新聞杯G3結果（Instagram）
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadChunichiResultX()}
                    className="cursor-pointer rounded-full border border-[#E4C56A]/70 bg-transparent px-3.5 py-1.5 text-xs font-bold text-[#E4C56A] transition hover:bg-white/10"
                  >
                    中日新聞杯G3結果（X）
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void copyText(chunichiCaption.x)}
                    className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#14382F] transition hover:bg-[#F6F3EA]"
                  >
                    結果投稿文をコピー（X・140文字以内）
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyText(chunichiCaption.instagram)}
                    className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-bold text-[#14382F] transition hover:bg-[#F6F3EA]"
                  >
                    結果キャプションをコピー（Instagram用）
                  </button>
                </div>
              </section>
            ) : null}
          </div>
        </ModalFrame>
      ) : null}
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
  const today = asOf || todayInTokyo()
  const latestDay = tabDays.reduce((max, item) => (item.date > max ? item.date : max), "")
  const isPastFallback = Boolean(latestDay && latestDay < today)
  const defaultDay = tabDays.find((day) => day.date >= today) ?? tabDays[tabDays.length - 1] ?? tabDays[0]
  const selected = tabDays.find((day) => day.date === pickedDate) ?? defaultDay
  const recent = useMemo(
    () => (precomputedDays ? [] : asOf ? entries.filter((entry) => inDataWindow(entry, "standard", asOf)) : entries),
    [asOf, entries, precomputedDays]
  )

  if (!selected) return null

  return (
    <section id="expectancy-spotlight" aria-label="本日の高期待値・注目馬10選" className="panel-reveal w-full scroll-mt-16">
      <div className="overflow-hidden rounded-2xl border border-[#B7791F]/30 bg-white text-[#1A202C] shadow-[0_2px_12px_rgba(27,67,50,0.06)]">
        {isPastFallback ? (
          <div className="border-b border-[#D8E2DC] bg-[#F4F7F5] px-3 py-1.5 text-[11px] font-semibold text-[#1B4332]">
            直近開催の確定出走表を表示中（次開催の出走馬確定まで継続表示）
          </div>
        ) : null}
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

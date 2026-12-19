"use client"

import { useMemo, useState } from "react"
import { displayedExpectedRoi } from "@/components/horse-detail-modal"
import { GradedSnsModal } from "@/components/graded-sns-modal"
import { AccentTitle, BubbleHeading } from "@/components/section-mark"
import type { RaceForecast, TicketName, TicketRoi } from "@/lib/forecast"
import type { LockedHorseOdds, RaceLockStatus } from "@/lib/race-lock"
import { resolveEffectiveOdds } from "@/lib/recovery-judgment"
import { resolveSnsRacePhase, snsPhaseLabels, type GradedSnsSourceInput } from "@/lib/sns-post-data"
import { buildGradedResultCaption, gradedMarksFromForecast, raceHasConfirmedResult } from "@/lib/result-caption"
import { chunichiLockedCaption, downloadChunichiResultInstagram, downloadChunichiResultX, showChunichiResultButtons } from "@/lib/sns-result-image"
import { horseIdentityKey, type UpcomingHorse } from "@/lib/upcoming"
import { cn } from "@/lib/utils"

function ForecastTicketRoiBars({ tickets, best }: { tickets: TicketRoi[]; best: TicketName }) {
  const rows = tickets.filter((item) => Number.isFinite(item.roi)).slice(0, 6)
  if (rows.length === 0) {
    return <p className="mt-2 text-sm font-medium text-[#4A5568]">集計中です</p>
  }
  const scale = Math.max(130, 100, ...rows.map((ticket) => ticket.roi))

  return (
    <ul className="mt-2 space-y-2.5" aria-label="券種別期待回収率">
      {rows.map((ticket) => {
        const roi = ticket.roi
        const hot = roi >= 100
        const isBest = ticket.name === best
        const fillWidth = `${Math.min(100, Math.max(0, (roi / scale) * 100)).toFixed(2)}%`
        const baselineLeft = `${Math.min(100, (100 / scale) * 100).toFixed(2)}%`
        return (
          <li key={ticket.name} className="grid grid-cols-[3.25rem_1fr_3.5rem] items-center gap-2 sm:grid-cols-[3.5rem_1fr_4rem]">
            <span
              className={cn(
                "text-xs font-bold leading-none",
                isBest ? "text-[#B7791F]" : "text-[#1A202C]",
              )}
            >
              {ticket.name}
            </span>
            <div className="relative h-3.5 overflow-hidden rounded-md bg-[#E8EDE6] ring-1 ring-[#C5D4CB]/80">
              <span
                className="absolute inset-y-0 left-0 rounded-md"
                style={{
                  width: fillWidth,
                  background: hot
                    ? "linear-gradient(90deg, #C59B27 0%, #9E7312 100%)"
                    : "linear-gradient(90deg, #D4AF37 0%, #C59B27 100%)",
                }}
              />
              <span
                className="pointer-events-none absolute bottom-0 top-0 z-10 w-0.5 -translate-x-1/2"
                style={{ left: baselineLeft, backgroundColor: "#7A5608" }}
                aria-hidden
              />
            </div>
            <span
              className={cn(
                "text-right text-xs font-bold tabular-nums leading-none",
                hot ? "text-[#7A5608]" : "text-[#4A5568]",
              )}
            >
              {roi.toFixed(1)}%
            </span>
          </li>
        )
      })}
    </ul>
  )
}

export function RaceForecastPanel({
  forecast,
  lockStatus,
  snsSource,
  preDraw = false,
  horses = [],
  lockedOddsByNumber = null,
  isDataPassRace = false,
}: {
  forecast: RaceForecast
  lockStatus?: RaceLockStatus | null
  snsSource?: GradedSnsSourceInput | null
  preDraw?: boolean
  horses?: UpcomingHorse[]
  lockedOddsByNumber?: Record<string, LockedHorseOdds> | null
  isDataPassRace?: boolean
  passReason?: string
}) {
  const [snsModalOpen, setSnsModalOpen] = useState(false)
  const [notice, setNotice] = useState("")
  const isPreDraw = preDraw || forecast.marks.some((item) => item.number <= 0)
  const snsPhase = snsSource ? resolveSnsRacePhase(snsSource.race) : null
  const snsPhaseInfo = snsPhase ? snsPhaseLabels(snsPhase) : null
  const showResultImages = Boolean(
    snsSource && showChunichiResultButtons(snsSource.race.raceName, snsSource.race.meetingDate)
  )
  const gradedCaption = useMemo(() => {
    if (!snsSource || !showResultImages) return null
    const confirmed = raceHasConfirmedResult(snsSource.race)
    const lockedMarks = confirmed
      ? gradedMarksFromForecast(forecast.marks, snsSource.race.horses)
      : []
    if (lockedMarks.length > 0) {
      return buildGradedResultCaption({
        raceName: snsSource.race.raceName,
        marks: lockedMarks,
        results: snsSource.race.results ?? [],
        horses: snsSource.race.horses,
        payouts: snsSource.race.payouts,
      })
    }
    if (snsSource.race.raceName.includes("中日新聞杯")) return chunichiLockedCaption(snsSource.race)
    return null
  }, [forecast.marks, showResultImages, snsSource])

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setNotice("コピーしました")
    } catch {
      setNotice("コピーできませんでした")
    }
    window.setTimeout(() => setNotice(""), 2000)
  }
  return (
    <section className="overflow-hidden rounded-2xl border border-[#E2E8E4] bg-white shadow-[0_2px_12px_rgba(27,67,50,0.06)]">
      <div className="flex flex-col gap-3 px-4 py-4 sm:px-5">
        <div className="min-w-0 flex-1 text-left">
          <AccentTitle
            as="span"
            title="AI分析・券種別回収率レポート"
            description="新AIの勝率（7割）とコース適性・買い条件（3割）をもとに自動生成します。"
            titleClassName="text-lg"
          />
        </div>
        <div className="flex w-full flex-wrap items-center justify-center gap-2">
          {snsSource ? (
            <button
              type="button"
              onClick={() => setSnsModalOpen(true)}
              className="gold-shimmer cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-bold text-white shadow-sm"
            >
              {snsPhaseInfo
                ? `重賞SNS投稿セット作成（${snsPhaseInfo.full}・Instagram / X）`
                : "重賞SNS投稿セット作成（Instagram / X）"}
            </button>
          ) : null}
          {showResultImages ? (
            <div className="flex flex-col items-center gap-1.5">
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadChunichiResultX()}
                  className="cursor-pointer rounded-full bg-[#14382F] px-3.5 py-1.5 text-xs font-bold text-[#E4C56A] ring-1 ring-[#E4C56A]/60"
                >
                  中日新聞杯G3結果（X縦長 1080×1350）
                </button>
                <button
                  type="button"
                  onClick={() => downloadChunichiResultInstagram()}
                  className="cursor-pointer rounded-full border border-[#C6A15A] bg-[#FDF6E7] px-3.5 py-1.5 text-xs font-bold text-[#14382F]"
                >
                  中日新聞杯G3結果（Instagram縦長 1080×1350）
                </button>
              </div>
              {gradedCaption ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copyText(gradedCaption.x)}
                    className="cursor-pointer rounded-full border border-[#14382F]/35 bg-white px-3.5 py-1.5 text-xs font-bold text-[#14382F]"
                  >
                    結果投稿文をコピー（X・URLなし1回完結）
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyText(gradedCaption.instagram)}
                    className="cursor-pointer rounded-full border border-[#14382F]/35 bg-white px-3.5 py-1.5 text-xs font-bold text-[#14382F]"
                  >
                    結果キャプションをコピー（Instagram用）
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        {notice ? <p className="text-center text-xs font-medium text-primary">{notice}</p> : null}
      </div>
      <div className="space-y-5 border-t px-4 py-4 sm:px-5">
          <section>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <BubbleHeading>{isPreDraw ? "推奨印（枠順確定前・暫定）" : "推奨印"}</BubbleHeading>
              {isPreDraw ? (
                <p className="inline-flex items-center rounded-lg border border-[#B7791F]/45 bg-[#FDF6E7] px-2.5 py-1 text-[11px] leading-4 font-semibold text-[#975A16]">
                  枠順確定前（AI暫定評価）※金曜の枠順確定後に最終評価へ自動更新されます
                </p>
              ) : null}
            </div>
            {isDataPassRace ? (
              <div className="mt-2 rounded-xl border border-[#CBD5CE] bg-[#F8FAFC] px-3.5 py-3">
                <p className="text-xs font-bold text-[#334155]">見送りレースのため推奨印なし</p>
              </div>
            ) : forecast.marks.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">印を付けられる馬がいません。</p>
            ) : (
              <ul className="mt-2 divide-y divide-border">
                {forecast.marks.map((item) => {
                  const matchedHorse = horses.find((h) =>
                    item.number > 0 ? h.number === item.number : h.name.trim() === item.name.trim()
                  )
                  const lockedOdds = matchedHorse
                    ? lockedOddsByNumber?.[horseIdentityKey(matchedHorse)] ?? null
                    : item.number > 0
                      ? lockedOddsByNumber?.[String(item.number)] ?? null
                      : null
                  const resolvedOdds = resolveEffectiveOdds({
                    liveWinOdds: matchedHorse?.winOdds,
                    livePopularity: matchedHorse?.popularity,
                    lockedWinOdds: lockedOdds?.winOdds ?? (lockStatus?.locked ? item.winOdds : null),
                    lockedPopularity: lockedOdds?.popularity ?? (lockStatus?.locked ? item.popularity : null),
                    aiWinOdds: item.winOdds,
                    isLocked: Boolean(lockStatus?.locked),
                  })
                  const displayOdds = resolvedOdds.winOdds > 0 ? resolvedOdds.winOdds : null
                  const displayExpectedRoi =
                    typeof item.expectedRoi === "number" && item.expectedRoi > 0
                      ? item.expectedRoi
                      : displayedExpectedRoi(item.winProb, displayOdds)
                  return (
                  <li key={item.mark} className="grid grid-cols-[1.5rem_2.5rem_minmax(0,1fr)] items-baseline gap-2 py-2">
                    <span className="font-heading text-lg text-primary">{item.mark}</span>
                    <span className="font-semibold tabular-nums">
                      {item.number > 0 ? (
                        item.number
                      ) : (
                        <span className="inline-flex rounded border border-[#B7791F]/40 bg-[#FDF6E7] px-1 py-0.5 text-[10px] leading-none font-bold text-[#975A16]">
                          未定
                        </span>
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-medium">{item.name}</span>
                        {item.valueSpecial ? (
                          <span className="rounded-full border border-[#B7791F]/45 bg-[#FDF6E7] px-2 py-0.5 text-[10px] font-bold text-[#975A16]">
                            妙味特注
                          </span>
                        ) : null}
                        <span className="text-[11px] text-[#4A5568] tabular-nums">新スコア {item.score}</span>
                        {typeof item.winProb === "number" && item.winProb > 0 ? (
                          <span className="text-[11px] font-bold text-[#15803D] tabular-nums">
                            勝率 {(item.winProb * 100).toFixed(1)}%
                          </span>
                        ) : null}
                        {typeof displayExpectedRoi === "number" && displayExpectedRoi > 0 ? (
                          <span
                            className={cn(
                              "text-[11px] font-bold tabular-nums",
                              displayExpectedRoi >= 100 ? "text-[#B7791F]" : "text-[#4A5568]"
                            )}
                          >
                            期待値 {displayExpectedRoi.toFixed(0)}%
                          </span>
                        ) : null}
                        {typeof displayOdds === "number" && displayOdds > 0 ? (
                          <span className="text-xs font-medium text-[#1A202C] tabular-nums">
                            {displayOdds.toFixed(1)}倍
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{item.reason}</span>
                    </span>
                  </li>
                  )
                })}
              </ul>
            )}
          </section>
          <section>
            <BubbleHeading>AI展開予想・分析見解</BubbleHeading>
            <p className="mt-2 text-sm leading-7 text-foreground">{forecast.commentary}</p>
          </section>
          <section>
            <BubbleHeading>券種別 期待回収率</BubbleHeading>
            <ForecastTicketRoiBars tickets={forecast.tickets} best={forecast.best} />
            {forecast.basis ? (
              <p className="mt-2 text-[11px] leading-relaxed text-[#4A5568]">{forecast.basis}</p>
            ) : null}
          </section>
      </div>
      {snsModalOpen && snsSource ? (
        <GradedSnsModal source={snsSource} onClose={() => setSnsModalOpen(false)} />
      ) : null}
    </section>
  )
}

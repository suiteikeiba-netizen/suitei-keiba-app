"use client"

import { useState } from "react"
import { AccentTitle, BubbleHeading } from "@/components/section-mark"
import { ShareLink } from "@/components/share-link"
import type { RaceForecast } from "@/lib/forecast"
import { downloadForecastCard, type ForecastCardInput } from "@/lib/forecast-image"
import { buildForecastTweetHref } from "@/lib/share"
import { cn } from "@/lib/utils"

export function RaceForecastPanel({
  forecast,
  card,
}: {
  forecast: RaceForecast
  card?: ForecastCardInput | null
}) {
  const [open, setOpen] = useState(false)
  const scale = Math.max(130, ...forecast.tickets.map((ticket) => ticket.roi), 100)
  const honmei = forecast.marks[0]
  const tweetHref = card
    ? buildForecastTweetHref({
        raceName: card.raceName,
        level: card.level,
        honmei: honmei ? `${honmei.number}番${honmei.name}` : "",
        bestTicket: forecast.best,
      })
    : ""
  return (
    <section className="overflow-hidden rounded-2xl bg-card shadow-sm ring-1 ring-foreground/8">
      <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
          className="min-w-0 flex-1 text-left"
        >
          <AccentTitle
            as="span"
            title="AI分析・券種別回収率レポート"
            description="蓄積した過去成績と全頭スコアをもとに自動生成します。外部のAI APIは使いません。"
            titleClassName="text-lg"
          />
        </button>
        <div className="flex flex-wrap items-center justify-end gap-2 sm:max-w-[28rem] sm:shrink-0">
          {card ? (
            <>
              <button
                type="button"
                onClick={() => downloadForecastCard(card)}
                className="cursor-pointer rounded-full bg-[oklch(0.32_0.055_163)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[oklch(0.38_0.06_163)]"
              >
                𝕏 投稿用レポート画像を保存
              </button>
              <ShareLink href={tweetHref} label="レポートを投稿" />
            </>
          ) : null}
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((current) => !current)}
            className="shrink-0 cursor-pointer rounded-full px-2 py-1.5 text-xs font-medium text-primary hover:bg-accent"
          >
            {open ? "閉じる" : "開く"}
          </button>
        </div>
      </div>
      {open ? (
        <div className="space-y-5 border-t px-4 py-4 sm:px-5">
          <section>
            <BubbleHeading>推奨印</BubbleHeading>
            {forecast.marks.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">印を付けられる馬がいません。</p>
            ) : (
              <ul className="mt-2 divide-y divide-border">
                {forecast.marks.map((item) => (
                  <li key={item.mark} className="grid grid-cols-[1.5rem_2.5rem_minmax(0,1fr)] items-baseline gap-2 py-2">
                    <span className="font-heading text-lg text-primary">{item.mark}</span>
                    <span className="font-semibold tabular-nums">{item.number}</span>
                    <span className="min-w-0">
                      <span className="font-medium">{item.name}</span>
                      <span className="ml-2 text-[11px] text-muted-foreground tabular-nums">スコア {item.score}</span>
                      <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{item.reason}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <BubbleHeading>データ分析見解</BubbleHeading>
            <p className="mt-2 text-sm leading-7 text-foreground">{forecast.commentary}</p>
          </section>
          <section>
            <BubbleHeading>券種別 期待回収率</BubbleHeading>
            <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
              {forecast.basis}金色の線が100%です。100%を超えた券種を金色で示します。
            </p>
            <div className="mt-3 space-y-2.5">
              {forecast.tickets.map((ticket) => {
                const hot = ticket.roi > 100
                return (
                  <div key={ticket.name} className="grid grid-cols-[3.5rem_minmax(0,1fr)_3.6rem] items-center gap-2">
                    <span className={cn("text-xs font-medium", hot && "text-[#F3E2A8]")}>{ticket.name}</span>
                    <div className="relative h-3 overflow-hidden rounded-full bg-[#163028]">
                      <div
                        className={cn("absolute inset-y-0 left-0 rounded-full", hot ? "bg-[#F3E2A8]" : "bg-[#3A4A42]")}
                        style={{ width: `${Math.min(100, (ticket.roi / scale) * 100)}%` }}
                      />
                      <div
                        className="absolute inset-y-0 w-px bg-[#b0893e]"
                        style={{ left: `${(100 / scale) * 100}%` }}
                      />
                    </div>
                    <span className={cn("text-right text-xs font-semibold tabular-nums", hot ? "text-[#F3E2A8]" : "text-foreground")}>
                      {ticket.roi.toFixed(1)}%
                    </span>
                  </div>
                )
              })}
            </div>
          </section>
          <section className="relative rounded-xl border border-[#C4A15A]/45 bg-[#0E1C16] px-3.5 pt-5 pb-3">
            <h3 className="absolute top-0 left-3 -translate-y-1/2 rounded-sm border border-[#F3E2A8]/45 bg-[#07140F] px-2.5 py-1 text-xs font-medium tracking-[0.08em] text-[#F3E2A8]">
              おすすめ買い目プラン
            </h3>
            <p className="text-xs font-medium text-[#F7F4EA]">中心は{forecast.best}</p>
            <p className="mt-1 text-sm leading-7 text-foreground">{forecast.plan}</p>
          </section>
        </div>
      ) : null}
    </section>
  )
}

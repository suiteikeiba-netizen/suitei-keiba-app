"use client"

import { useState } from "react"
import { AccentTitle } from "@/components/section-mark"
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
            title="AIデータ予想・券種別回収率レポートを見る"
            description="登録済みの成績と全頭スコアから自動生成します。外部のAI APIは使いません。"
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
              <a
                href={tweetHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex cursor-pointer items-center rounded-full border border-foreground/15 bg-white px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-accent"
              >
                𝕏 でレポートを投稿
              </a>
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
            <h3 className="text-sm font-semibold">① 推奨印</h3>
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
            <h3 className="text-sm font-semibold">② データ分析見解</h3>
            <p className="mt-2 text-sm leading-7 text-foreground">{forecast.commentary}</p>
          </section>
          <section>
            <h3 className="text-sm font-semibold">③ 券種別 期待回収率</h3>
            <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
              {forecast.basis}金色の線が100%です。100%を超えた券種をターフグリーンで示します。
            </p>
            <div className="mt-3 space-y-2.5">
              {forecast.tickets.map((ticket) => {
                const hot = ticket.roi > 100
                return (
                  <div key={ticket.name} className="grid grid-cols-[3.5rem_minmax(0,1fr)_3.6rem] items-center gap-2">
                    <span className={cn("text-xs font-medium", hot && "text-primary")}>{ticket.name}</span>
                    <div className="relative h-3 overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn("absolute inset-y-0 left-0 rounded-full", hot ? "bg-primary" : "bg-stone-300")}
                        style={{ width: `${Math.min(100, (ticket.roi / scale) * 100)}%` }}
                      />
                      <div
                        className="absolute inset-y-0 w-px bg-[#b0893e]"
                        style={{ left: `${(100 / scale) * 100}%` }}
                      />
                    </div>
                    <span className={cn("text-right text-xs font-semibold tabular-nums", hot ? "text-primary" : "text-foreground")}>
                      {ticket.roi.toFixed(1)}%
                    </span>
                  </div>
                )
              })}
            </div>
          </section>
          <section className="rounded-xl bg-accent/60 px-3 py-3 ring-1 ring-primary/15">
            <h3 className="text-sm font-semibold">④ おすすめ買い目プラン</h3>
            <p className="mt-1 text-xs font-medium text-primary">中心は{forecast.best}</p>
            <p className="mt-1 text-sm leading-7">{forecast.plan}</p>
          </section>
        </div>
      ) : null}
    </section>
  )
}

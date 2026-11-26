"use client"

import { useState } from "react"
import type { RaceForecast } from "@/lib/forecast"
import { cn } from "@/lib/utils"

export function RaceForecastPanel({ forecast }: { forecast: RaceForecast }) {
  const [open, setOpen] = useState(false)
  const scale = Math.max(130, ...forecast.tickets.map((ticket) => ticket.roi), 100)
  return (
    <section className="overflow-hidden rounded-2xl bg-card shadow-sm ring-1 ring-foreground/8">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left hover:bg-accent/40 sm:px-5"
      >
        <span>
          <span className="block text-sm font-semibold text-foreground">
            AIデータ予想・券種別回収率レポートを見る
          </span>
          <span className="mt-1 block text-[11px] leading-5 text-muted-foreground">
            登録済みの成績と全頭スコアから自動生成します。外部のAI APIは使いません。
          </span>
        </span>
        <span className="shrink-0 text-xs font-medium text-primary">{open ? "閉じる" : "開く"}</span>
      </button>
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

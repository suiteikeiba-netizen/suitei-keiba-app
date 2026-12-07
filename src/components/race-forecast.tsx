"use client"

import { AccentTitle, BubbleHeading } from "@/components/section-mark"
import { ShareLink } from "@/components/share-link"
import type { RaceForecast, RaceStrategyKind } from "@/lib/forecast"
import { downloadForecastCard, type ForecastCardInput } from "@/lib/forecast-image"
import type { RaceLockStatus } from "@/lib/race-lock"
import { buildForecastTweetHref } from "@/lib/share"
import { cn } from "@/lib/utils"

const STRATEGY_BADGE_CLASS: Record<RaceStrategyKind, string> = {
  strike: "border-[#F3E2A8]/70 bg-[#2A200C] text-[#F3E2A8]",
  solid: "border-emerald-400/60 bg-emerald-950/90 text-emerald-200",
  pass: "border-amber-400/50 bg-amber-950/70 text-amber-200",
  standard: "border-[#C4A15A]/40 bg-[#10241C] text-[#E6E2D8]",
}

const STRATEGY_BOX_CLASS: Record<RaceStrategyKind, string> = {
  strike: "border-[#F3E2A8]/55 bg-[#1B160B]",
  solid: "border-emerald-400/45 bg-[#163025]",
  pass: "border-amber-400/40 bg-[#1A160D]",
  standard: "border-[#C4A15A]/35 bg-[#163025]",
}

export function RaceForecastPanel({
  forecast,
  card,
  lockStatus,
}: {
  forecast: RaceForecast
  card?: ForecastCardInput | null
  lockStatus?: RaceLockStatus | null
}) {
  const honmei = forecast.marks[0]
  const tweetHref = card
    ? buildForecastTweetHref({
        raceName: card.raceName,
        level: card.level,
        honmei: honmei ? `${honmei.number}番${honmei.name}` : "",
        bestTicket: forecast.best,
      })
    : ""
  const strategy = forecast.strategy
  return (
    <section className="overflow-hidden rounded-2xl bg-card shadow-sm ring-1 ring-foreground/8">
      <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
        <div className="min-w-0 flex-1 text-left">
          <AccentTitle
            as="span"
            title="AI分析・券種別回収率レポート"
            description="新AIの勝率（7割）とコース適性・買い条件（3割）をもとに自動生成します。"
            titleClassName="text-lg"
          />
        </div>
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
        </div>
      </div>
      <div className="space-y-5 border-t px-4 py-4 sm:px-5">
          {strategy ? (
            <section className={cn("rounded-xl border px-3.5 py-3", STRATEGY_BOX_CLASS[strategy.kind])}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-medium text-muted-foreground">勝負度判定</span>
                <span
                  className={cn(
                    "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold",
                    STRATEGY_BADGE_CLASS[strategy.kind]
                  )}
                >
                  {strategy.label}
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-5 text-[#F7F4EA]">{strategy.summary}</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">{strategy.advice}</p>
            </section>
          ) : null}
          <section>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <BubbleHeading>推奨印</BubbleHeading>
              {lockStatus ? (
                <p
                  className={cn(
                    "inline-flex items-center rounded-lg border px-2.5 py-1 text-[11px] leading-4 font-medium tabular-nums",
                    lockStatus.locked
                      ? "border-[#C4A15A]/55 bg-[#1C170C] text-[#F3E2A8]"
                      : lockStatus.pastCutoff
                        ? "border-amber-400/35 bg-[#1E1A10] text-amber-200"
                        : "border-emerald-400/35 bg-[#132D22] text-emerald-200"
                  )}
                >
                  {lockStatus.statusText}
                </p>
              ) : null}
            </div>
            {forecast.marks.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">印を付けられる馬がいません。</p>
            ) : (
              <ul className="mt-2 divide-y divide-border">
                {forecast.marks.map((item) => (
                  <li key={item.mark} className="grid grid-cols-[1.5rem_2.5rem_minmax(0,1fr)] items-baseline gap-2 py-2">
                    <span className="font-heading text-lg text-primary">{item.mark}</span>
                    <span className="font-semibold tabular-nums">{item.number}</span>
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-medium">{item.name}</span>
                        {item.valueSpecial ? (
                          <span className="rounded-full border border-[#F3E2A8]/65 bg-[#2A200C] px-2 py-0.5 text-[10px] font-bold text-[#F3E2A8]">
                            妙味特注
                          </span>
                        ) : null}
                        <span className="text-[11px] text-muted-foreground tabular-nums">新スコア {item.score}</span>
                        {typeof item.winProb === "number" && item.winProb > 0 ? (
                          <span className="text-[11px] font-semibold text-emerald-300 tabular-nums">
                            勝率 {(item.winProb * 100).toFixed(1)}%
                          </span>
                        ) : null}
                        {typeof item.expectedRoi === "number" && item.expectedRoi > 0 ? (
                          <span
                            className={cn(
                              "text-[11px] font-semibold tabular-nums",
                              item.expectedRoi >= 100 ? "text-[#F3E2A8]" : "text-muted-foreground"
                            )}
                          >
                            期待値 {item.expectedRoi.toFixed(0)}%
                          </span>
                        ) : null}
                        {typeof item.winOdds === "number" && item.winOdds > 0 ? (
                          <span className="text-xs text-[#F8FAF8] tabular-nums">
                            {item.winOdds.toFixed(1)}倍
                          </span>
                        ) : null}
                      </span>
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
            <p className="mt-1.5 text-sm leading-relaxed text-[#F8FAF8]">{forecast.basis}</p>
          </section>
          <section className="relative rounded-xl border border-[#C9A85C]/45 bg-gradient-to-b from-[#1E4635]/90 to-[#112A1F]/95 px-3.5 pt-5 pb-3 shadow-lg shadow-black/40 backdrop-blur-sm">
            <h3 className="absolute top-0 left-3 -translate-y-1/2 rounded-sm border border-[#F3E2A8]/45 bg-[#0F261C] px-2.5 py-1 text-xs font-medium tracking-[0.08em] text-[#F3E2A8]">
              おすすめ買い目プラン
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-medium text-[#F7F4EA]">
                {strategy?.kind === "pass" ? "見送り目安（買うなら少額で" + forecast.best + "）" : `中心は${forecast.best}`}
              </p>
              {strategy ? (
                <span
                  className={cn(
                    "inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold",
                    STRATEGY_BADGE_CLASS[strategy.kind]
                  )}
                >
                  {strategy.label}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-sm leading-7 text-foreground">{forecast.plan}</p>
          </section>
      </div>
    </section>
  )
}

"use client"

import { useState } from "react"
import { GradedSnsModal } from "@/components/graded-sns-modal"
import { AccentTitle, BubbleHeading } from "@/components/section-mark"
import { ShareLink } from "@/components/share-link"
import type { RaceForecast, RaceStrategyKind } from "@/lib/forecast"
import { downloadForecastCard, type ForecastCardInput } from "@/lib/forecast-image"
import type { RaceLockStatus } from "@/lib/race-lock"
import { buildForecastTweetHref } from "@/lib/share"
import type { GradedSnsSourceInput } from "@/lib/sns-post-data"
import { cn } from "@/lib/utils"

const STRATEGY_BADGE_CLASS: Record<RaceStrategyKind, string> = {
  strike: "border-[#B7791F]/50 bg-[#FDF6E7] text-[#975A16]",
  solid: "border-[#86EFAC] bg-[#ECFDF5] text-[#14532D]",
  pass: "border-[#FCD34D] bg-[#FFFBEB] text-[#92400E]",
  standard: "border-[#DCE4DE] bg-[#F4F6F3] text-[#1B4332]",
}

const STRATEGY_BOX_CLASS: Record<RaceStrategyKind, string> = {
  strike: "border-[#B7791F]/40 bg-[#FDF6E7]/65",
  solid: "border-[#86EFAC] bg-[#ECFDF5]/70",
  pass: "border-[#FCD34D] bg-[#FFFBEB]/80",
  standard: "border-[#E2E8E4] bg-[#F8F9F6]",
}

export function RaceForecastPanel({
  forecast,
  card,
  lockStatus,
  snsSource,
  preDraw = false,
}: {
  forecast: RaceForecast
  card?: ForecastCardInput | null
  lockStatus?: RaceLockStatus | null
  snsSource?: GradedSnsSourceInput | null
  preDraw?: boolean
}) {
  const [snsModalOpen, setSnsModalOpen] = useState(false)
  const isPreDraw = preDraw || forecast.marks.some((item) => item.number <= 0)
  const honmei = forecast.marks[0]
  const tweetHref = card
    ? buildForecastTweetHref({
        raceName: card.raceName,
        level: card.level,
        honmei: honmei ? (honmei.number > 0 ? `${honmei.number}番${honmei.name}` : honmei.name) : "",
        bestTicket: forecast.best,
      })
    : ""
  const strategy = forecast.strategy
  return (
    <section className="overflow-hidden rounded-2xl border border-[#E2E8E4] bg-white shadow-[0_2px_12px_rgba(27,67,50,0.06)]">
      <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
        <div className="min-w-0 flex-1 text-left">
          <AccentTitle
            as="span"
            title="AI分析・券種別回収率レポート"
            description="新AIの勝率（7割）とコース適性・買い条件（3割）をもとに自動生成します。"
            titleClassName="text-lg"
          />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 sm:max-w-[36rem] sm:shrink-0">
          {snsSource ? (
            <button
              type="button"
              onClick={() => setSnsModalOpen(true)}
              className="gold-shimmer cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-bold text-white shadow-sm"
            >
              📸 重賞SNS投稿セット作成（Instagram / X）
            </button>
          ) : null}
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
              <p className="mt-1.5 text-xs font-medium leading-5 text-[#1A202C]">{strategy.summary}</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">{strategy.advice}</p>
            </section>
          ) : null}
          <section>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <BubbleHeading>{isPreDraw ? "推奨印（枠順確定前・暫定）" : "推奨印"}</BubbleHeading>
              {isPreDraw ? (
                <p className="inline-flex items-center rounded-lg border border-[#B7791F]/45 bg-[#FDF6E7] px-2.5 py-1 text-[11px] leading-4 font-semibold text-[#975A16]">
                  枠順確定前（AI暫定評価）※金曜の枠順確定後に最終評価へ自動更新されます
                </p>
              ) : lockStatus ? (
                <p
                  className={cn(
                    "inline-flex items-center rounded-lg border px-2.5 py-1 text-[11px] leading-4 font-medium tabular-nums",
                    lockStatus.locked
                      ? "border-[#B7791F]/45 bg-[#FDF6E7] text-[#975A16]"
                      : lockStatus.pastCutoff
                        ? "border-[#FCD34D] bg-[#FFFBEB] text-[#92400E]"
                        : "border-[#86EFAC] bg-[#ECFDF5] text-[#14532D]"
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
                        {typeof item.expectedRoi === "number" && item.expectedRoi > 0 ? (
                          <span
                            className={cn(
                              "text-[11px] font-bold tabular-nums",
                              item.expectedRoi >= 100 ? "text-[#B7791F]" : "text-[#4A5568]"
                            )}
                          >
                            期待値 {item.expectedRoi.toFixed(0)}%
                          </span>
                        ) : null}
                        {typeof item.winOdds === "number" && item.winOdds > 0 ? (
                          <span className="text-xs font-medium text-[#1A202C] tabular-nums">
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
            <BubbleHeading>AI展開予想・分析見解</BubbleHeading>
            <p className="mt-2 text-sm leading-7 text-foreground">{forecast.commentary}</p>
          </section>
          <section>
            <BubbleHeading>券種別 期待回収率</BubbleHeading>
            <p className="mt-1.5 text-sm leading-relaxed text-[#4A5568]">{forecast.basis}</p>
          </section>
          <section className="relative rounded-xl border border-[#B7791F]/35 bg-[#F8F9F6] px-3.5 pt-5 pb-3.5">
            <h3 className="absolute top-0 left-3 -translate-y-1/2 rounded-md border border-[#B7791F]/35 bg-[#FDF6E7] px-2.5 py-1 text-xs font-bold tracking-[0.08em] text-[#975A16]">
              おすすめ買い目プラン
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-bold text-[#1A202C]">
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
      {snsModalOpen && snsSource ? (
        <GradedSnsModal source={snsSource} onClose={() => setSnsModalOpen(false)} />
      ) : null}
    </section>
  )
}

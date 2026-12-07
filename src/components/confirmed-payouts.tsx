"use client"

import { GateBadge } from "@/components/gate-badge"
import type { RaceForecast, TicketName } from "@/lib/forecast"
import { formatFinishTime } from "@/lib/time"
import type { ConfirmedPayout, ConfirmedResult, UpcomingHorse } from "@/lib/upcoming"
import { cn } from "@/lib/utils"

function parseComboNumbers(combo: string): number[] {
  return combo
    .split(/[-ー−→・,\s]+/)
    .map((part) => Number(part.trim()))
    .filter((num) => Number.isInteger(num) && num > 0)
}

/**
 * おすすめ買い目プラン（forecast.ts の planOf と同じ組み合わせ）が
 * 確定払戻金に的中しているかを判定し、的中した払戻行のインデックス集合と最大払戻金を返す。
 */
function checkPlanHits(
  forecast: RaceForecast | null | undefined,
  tickets: ConfirmedPayout[]
): { hitIndexes: Set<number>; bestHitPayout: number; bestTicket: TicketName | null } {
  const hitIndexes = new Set<number>()
  if (!forecast || forecast.marks.length === 0 || tickets.length === 0) {
    return { hitIndexes, bestHitPayout: 0, bestTicket: null }
  }
  const nums = forecast.marks.map((item) => item.number)
  const [a, b, c, d, e, f] = nums
  if (!a) return { hitIndexes, bestHitPayout: 0, bestTicket: null }
  const opponents = [b, c, d, e, f].filter((n): n is number => typeof n === "number")
  const opponentSet = new Set(opponents)
  const best = forecast.best
  let bestHitPayout = 0

  tickets.forEach((ticket, index) => {
    if (ticket.type !== best) return
    const combo = parseComboNumbers(ticket.combo)
    let hit = false
    if (best === "単勝") {
      hit = combo.length === 1 && (combo[0] === a || (b !== undefined && combo[0] === b))
    } else if (best === "複勝") {
      const box = new Set([a, b, c].filter((n): n is number => typeof n === "number"))
      hit = combo.length === 1 && box.has(combo[0]!)
    } else if (best === "ワイド") {
      const pairKeys = new Set<string>()
      for (const [x, y] of [
        [a, b],
        [a, c],
        [b, c],
      ]) {
        if (x !== undefined && y !== undefined) {
          pairKeys.add(x < y ? `${x}-${y}` : `${y}-${x}`)
        }
      }
      if (combo.length === 2) {
        const key = combo[0]! < combo[1]! ? `${combo[0]}-${combo[1]}` : `${combo[1]}-${combo[0]}`
        hit = pairKeys.has(key)
      }
    } else if (best === "馬連") {
      if (combo.length === 2) {
        hit = (combo[0] === a && opponentSet.has(combo[1]!)) || (combo[1] === a && opponentSet.has(combo[0]!))
      }
    } else if (best === "3連複") {
      if (combo.length === 3) {
        const set = new Set(combo)
        const others = combo.filter((n) => n !== a)
        hit = set.has(a) && others.length === 2 && opponentSet.has(others[0]!) && opponentSet.has(others[1]!)
      }
    } else if (best === "3連単") {
      const secondSet = new Set([b, c].filter((n): n is number => typeof n === "number"))
      if (combo.length === 3) {
        hit = combo[0] === a && (secondSet.size === 0 || secondSet.has(combo[1]!)) && opponentSet.has(combo[2]!)
      }
    }
    if (hit) {
      hitIndexes.add(index)
      if (ticket.payout > bestHitPayout) bestHitPayout = ticket.payout
    }
  })

  return { hitIndexes, bestHitPayout, bestTicket: hitIndexes.size > 0 ? best : null }
}

function finishBadgeTone(finish: number) {
  if (finish === 1) return "bg-[#F3E2A8] text-[#1C1408]"
  if (finish === 2) return "bg-[#D8DCE2] text-[#1C1408]"
  if (finish === 3) return "bg-[#D6A574] text-[#1C1408]"
  return "bg-[#163025] text-[#F8FAF8] ring-1 ring-white/15"
}

/**
 * おすすめ買い目プランのすぐ下に表示する「確定レース結果・払戻金・答え合わせ」。
 * 結果未確定のレースでは控えめな1行案内のみ表示する。
 */
export function ConfirmedPayouts({
  tickets,
  results = null,
  horses = [],
  forecast = null,
  userMarks = {},
}: {
  tickets: ConfirmedPayout[] | null
  results?: ConfirmedResult[] | null
  horses?: UpcomingHorse[]
  forecast?: RaceForecast | null
  userMarks?: Record<string, string>
}) {
  const safeTickets = tickets ?? []
  const safeResults = results ?? []
  const hasConfirmed = safeTickets.length > 0 || safeResults.length > 0

  if (!hasConfirmed) {
    return (
      <p className="rounded-xl border border-[#C4A15A]/20 bg-[#163025]/60 px-3.5 py-2 text-xs text-muted-foreground">
        レース結果・払戻金は確定後に自動で表示されます。
      </p>
    )
  }

  const horseByNumber = new Map(horses.map((h) => [h.number, h]))
  const aiMarkByNumber = new Map((forecast?.marks ?? []).map((m) => [m.number, m.mark]))
  const top3 = safeResults.filter((item) => item.finish <= 3)

  // 答え合わせラベルの作成（絵文字なし・ゴールド／緑の落ち着いたラベル）
  const reviewBadges: { label: string; tone: "gold" | "green" }[] = []
  const planCheck = checkPlanHits(forecast, safeTickets)
  if (planCheck.bestTicket && planCheck.bestHitPayout > 0) {
    reviewBadges.push({
      label: `推奨買い目的中（${planCheck.bestTicket} ${planCheck.bestHitPayout.toLocaleString("ja-JP")}円）`,
      tone: "gold",
    })
  }

  const aiHonmei = forecast?.marks[0]
  if (aiHonmei) {
    const honmeiResult = safeResults.find((r) => r.number === aiHonmei.number)
    if (honmeiResult && honmeiResult.finish === 1) {
      reviewBadges.push({ label: "AI本命 1着", tone: "gold" })
    } else if (honmeiResult && honmeiResult.finish <= 3) {
      reviewBadges.push({ label: `AI本命 ${honmeiResult.finish}着`, tone: "green" })
    }
  }

  if (top3.length >= 3 && top3.every((r) => aiMarkByNumber.has(r.number))) {
    reviewBadges.push({ label: "AI推奨印 1〜3着独占", tone: "green" })
  }

  const userHonmeiEntry = Object.entries(userMarks).find(([, mark]) => mark === "◎")
  if (userHonmeiEntry) {
    const userHonmeiResult = safeResults.find((r) => r.number === Number(userHonmeiEntry[0]))
    if (userHonmeiResult && userHonmeiResult.finish <= 3) {
      reviewBadges.push({
        label: `マイ本命 ${userHonmeiResult.finish}着`,
        tone: userHonmeiResult.finish === 1 ? "gold" : "green",
      })
    }
  }

  return (
    <section
      aria-label="確定レース結果と払戻金"
      className="relative rounded-xl border border-[#C9A85C]/45 bg-gradient-to-b from-[#1E4635]/90 to-[#112A1F]/95 px-3.5 pt-5 pb-4 shadow-lg shadow-black/40 backdrop-blur-sm sm:px-4"
    >
      <h3 className="absolute top-0 left-3 -translate-y-1/2 rounded-sm border border-[#F3E2A8]/45 bg-[#0F261C] px-2.5 py-1 text-xs font-medium tracking-[0.08em] text-[#F3E2A8]">
        レース結果・払戻金
      </h3>

      {reviewBadges.length > 0 ? (
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          {reviewBadges.map((badge) => (
            <span
              key={badge.label}
              className={cn(
                "inline-flex items-center rounded-md border px-2.5 py-1 text-xs font-bold tracking-wide",
                badge.tone === "gold"
                  ? "border-[#F3E2A8]/70 bg-[#2A200C] text-[#F3E2A8]"
                  : "border-emerald-400/50 bg-emerald-950/85 text-emerald-200"
              )}
            >
              {badge.label}
            </span>
          ))}
        </div>
      ) : null}

      {top3.length > 0 ? (
        <div className="mb-4">
          <p className="mb-2 text-xs font-semibold tracking-[0.08em] text-[#F8FAF8]">確定着順（1〜3着）</p>
          <ul className="divide-y divide-[#F3E2A8]/15 rounded-lg border border-[#C4A15A]/25 bg-[#132D22]">
            {top3.map((row) => {
              const matchedHorse = horseByNumber.get(row.number)
              const name = row.name || matchedHorse?.name || `${row.number}番`
              const gate = row.gate || matchedHorse?.gate || 1
              const pop = row.popularity ?? (matchedHorse && matchedHorse.popularity > 0 ? matchedHorse.popularity : null)
              const aiMark = aiMarkByNumber.get(row.number)
              const myMark = userMarks[String(row.number)]
              return (
                <li
                  key={`${row.finish}-${row.number}`}
                  className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-2.5 py-2 text-xs sm:px-3"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        "inline-flex h-5 w-9 shrink-0 items-center justify-center rounded text-[11px] font-bold tabular-nums",
                        finishBadgeTone(row.finish)
                      )}
                    >
                      {row.finish}着
                    </span>
                    <GateBadge gate={gate} />
                    <span className="w-5 shrink-0 text-center font-bold tabular-nums text-[#F7F4EA]">{row.number}</span>
                    <span className="min-w-0 truncate font-bold text-[#F7F4EA]">{name}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-[11px] tabular-nums">
                    {row.timeSec !== null ? (
                      <span className="text-[#F8FAF8]">{formatFinishTime(row.timeSec)}</span>
                    ) : null}
                    {pop !== null ? <span className="text-[#F3E2A8]/90">{pop}番人気</span> : null}
                    {aiMark ? (
                      <span className="rounded border border-emerald-400/40 bg-emerald-950/80 px-1.5 py-0.5 text-[10px] font-bold text-emerald-200">
                        AI {aiMark}
                      </span>
                    ) : null}
                    {myMark ? (
                      <span className="rounded border border-[#C4A15A]/50 bg-[#1E3F31] px-1.5 py-0.5 text-[10px] font-bold text-[#F3E2A8]">
                        印 {myMark}
                      </span>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      {safeTickets.length > 0 ? (
        <div>
          <p className="mb-1.5 text-xs font-semibold tracking-[0.08em] text-[#F8FAF8]">確定払戻金</p>
          <div className="overflow-hidden rounded-lg border border-[#C4A15A]/25 bg-[#132D22]">
            <div className="grid grid-cols-[3.25rem_minmax(0,1fr)_5.25rem_minmax(4.25rem,auto)] gap-x-2 border-b border-[#F3E2A8]/15 bg-[#163025] px-2.5 py-1.5 text-[11px] font-medium text-[#F8FAF8] sm:px-3">
              <span className="whitespace-nowrap">券種</span>
              <span>組番</span>
              <span className="whitespace-nowrap text-right">払戻金</span>
              <span className="whitespace-nowrap text-right">人気</span>
            </div>
            <ul className="divide-y divide-[#F3E2A8]/12">
              {safeTickets.map((item, index) => {
                const isPlanHit = planCheck.hitIndexes.has(index)
                return (
                  <li
                    key={`${item.type}-${item.combo}-${index}`}
                    className={cn(
                      "grid grid-cols-[3.25rem_minmax(0,1fr)_5.25rem_minmax(4.25rem,auto)] items-baseline gap-x-2 px-2.5 py-1.5 text-xs sm:px-3",
                      isPlanHit && "bg-[#2A200C]/65"
                    )}
                  >
                    <span className="whitespace-nowrap font-semibold text-[#F3E2A8]">{item.type}</span>
                    <span className="truncate font-medium tabular-nums text-[#F7F4EA]">
                      {item.combo}
                      {isPlanHit ? (
                        <span className="ml-1.5 rounded border border-[#F3E2A8]/60 bg-[#0F261C] px-1 py-0.5 text-[9px] font-bold text-[#F3E2A8]">
                          的中
                        </span>
                      ) : null}
                    </span>
                    <span className="whitespace-nowrap text-right font-bold tabular-nums text-[#F7F4EA]">
                      {item.payout.toLocaleString("ja-JP")}円
                    </span>
                    <span className="whitespace-nowrap text-right tabular-nums text-[#F8FAF8]">
                      {item.popularity ? `${item.popularity}人気` : "—"}
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        </div>
      ) : null}
    </section>
  )
}

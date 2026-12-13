import type { StatBoard } from "@/lib/stat-plan"
import { cn } from "@/lib/utils"

export function StatPlanPanel({ board }: { board: StatBoard }) {
  const upset = board.upset
  return (
    <section className="space-y-3 rounded-2xl border border-[#E2E8E4] bg-white px-3.5 py-4 shadow-[0_2px_12px_rgba(27,67,50,0.06)] sm:px-5">
      <div
        className={cn(
          "rounded-xl border px-3.5 py-3",
          upset.on ? "border-[#B7791F]/45 bg-[#FDF6E7]" : "border-[#E2E8E4] bg-[#F8F9F6]",
        )}
      >
        <p className="text-xs font-bold tracking-[0.06em] text-[#975A16]">【波乱スイッチ】</p>
        <p className="mt-1 text-sm font-bold text-[#1A202C]">
          {upset.on ? "乾坤一擲チャンス" : upset.guard ? `対象外（${upset.guard}）` : "対象外"}
        </p>
        {upset.on ? <p className="mt-1 text-xs leading-5 text-[#1A202C]">{upset.reasons.join(" ／ ")}</p> : null}
        {board.baseline.value !== null ? (
          <p className="mt-1 text-[11px] leading-5 text-[#4A5568]" title={board.baseline.label}>
            基準点：{board.baseline.value}（{board.baseline.label}）
          </p>
        ) : null}
      </div>
      <PlanBlock plan={board.kenkon} />
      <PlanBlock plan={board.aiPlan} />
    </section>
  )
}

function PlanBlock({ plan }: { plan: StatBoard["kenkon"] }) {
  return (
    <div className="rounded-xl border border-[#B7791F]/30 bg-[#F8F9F6] px-3.5 py-3">
      <p className="text-xs font-bold tracking-[0.04em] text-[#975A16]">{plan.title}</p>
      {plan.summary ? <p className="mt-1 text-sm leading-6 text-[#1A202C]">{plan.summary}</p> : null}
      {plan.active ? (
        <ul className="mt-2 space-y-1">
          {plan.lines.map((line) => (
            <li key={line} className="text-sm leading-6 font-semibold text-[#1B4332]">
              {line}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

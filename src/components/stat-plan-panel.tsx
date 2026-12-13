import { resolveStatPlanSelection, type StatBoard } from "@/lib/stat-plan"
import { cn } from "@/lib/utils"

export function StatPlanPanel({ board }: { board: StatBoard }) {
  const selected = resolveStatPlanSelection(board)
  const isUpset = selected.mode === "kenkon" || selected.mode === "kenkon-pass"
  const isGraded = selected.mode === "graded"

  return (
    <section className="rounded-2xl border border-[#E2E8E4] bg-white px-3.5 py-4 shadow-[0_2px_12px_rgba(27,67,50,0.06)] sm:px-5">
      <div
        className={cn(
          "rounded-xl border px-3.5 py-3",
          isUpset
            ? "border-[#B7791F]/45 bg-[#FDF6E7]"
            : isGraded
              ? "border-[#1B4332]/35 bg-[#F4F8F5]"
              : "border-[#B7791F]/30 bg-[#F8F9F6]",
        )}
      >
        <p className="text-xs font-bold tracking-[0.04em] text-[#975A16]">{selected.title}</p>
        {isUpset && selected.upsetReasons.length > 0 ? (
          <p className="mt-1 text-xs leading-5 font-semibold text-[#1A202C]">
            波乱スイッチON：{selected.upsetReasons.join(" ／ ")}
          </p>
        ) : null}
        {selected.plan.summary ? (
          <p className="mt-1.5 text-sm leading-6 text-[#1A202C]">{selected.plan.summary}</p>
        ) : null}
        {selected.plan.active ? (
          <ul className="mt-2 space-y-1">
            {selected.plan.lines.map((line) => (
              <li key={line} className="text-sm leading-6 font-semibold text-[#1B4332]">
                {line}
              </li>
            ))}
          </ul>
        ) : null}
        {board.baseline.value !== null ? (
          <p className="mt-2 border-t border-[#E2E8E4]/80 pt-1.5 text-[11px] leading-5 text-[#4A5568]" title={board.baseline.label}>
            基準点：{board.baseline.value}（{board.baseline.label}）
          </p>
        ) : null}
      </div>
    </section>
  )
}

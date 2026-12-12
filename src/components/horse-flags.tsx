import { cn } from "@/lib/utils"

export function StatBadgePills({
  badges,
  compact = false,
}: {
  badges: { id: string; label: string; detail: string; tone: "hot" | "danger" }[]
  compact?: boolean
}) {
  if (badges.length === 0) return null
  return (
    <>
      {badges.map((badge) => (
        <span
          key={badge.id}
          title={badge.detail}
          className={cn(
            "inline-flex items-center rounded border font-bold whitespace-nowrap",
            compact ? "px-1 py-0.5 text-[9px] leading-none" : "px-1.5 py-0.5 text-[10px] leading-none",
            badge.tone === "danger"
              ? "border-[#FCA5A5] bg-[#FEF2F2] text-[#B91C1C]"
              : "border-[#86EFAC] bg-[#ECFDF5] text-[#14532D]",
          )}
        >
          {badge.label}
        </span>
      ))}
    </>
  )
}

export function OverpopularBadge({ detail, compact = false }: { detail: string; compact?: boolean }) {
  return (
    <span
      title={detail}
      className={cn(
        "inline-flex items-center gap-1 rounded border border-[#C5A059]/80 bg-[#102820] font-bold whitespace-nowrap text-[#E4C56A]",
        compact ? "px-1 py-0.5 text-[9px] leading-none" : "px-1.5 py-0.5 text-[10px] leading-tight",
      )}
    >
      <span aria-hidden className="inline-block h-2.5 w-0.5 shrink-0 rounded-sm bg-[#DC2626]" />
      過剰人気（危険人気馬）
    </span>
  )
}

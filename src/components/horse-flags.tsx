import { cn } from "@/lib/utils"

export function NextWatchBadge({ reason, compact = false }: { reason: string; compact?: boolean }) {
  return (
    <span
      title={reason}
      className={cn(
        "inline-flex items-center rounded border border-[#B7791F]/65 bg-[#FDF6E7] font-bold whitespace-nowrap text-[#8C5C15]",
        compact ? "px-1 py-0.5 text-[9px] leading-none" : "px-1.5 py-0.5 text-[10px] leading-none",
      )}
    >
      [AI次走注目]
    </span>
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

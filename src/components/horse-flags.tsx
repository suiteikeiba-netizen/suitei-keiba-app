import { cn } from "@/lib/utils"

/** 表示専用。判定文はそのまま title に残し、画面には前走の着順・着差・上がりだけを短く出す。 */
function watchFactLabel(reason: string) {
  const finishes = new Set<string>()
  const facts: string[] = []
  for (const part of reason.split(" / ")) {
    const finish = /前走(\d+着)/.exec(part)
    if (finish) finishes.add(finish[1])
    const gap = /勝馬と([\d.]+秒差)/.exec(part)
    if (gap) facts.push(`勝馬と${gap[1]}`)
    const agari = /上がり3F(最速|2位)/.exec(part)
    if (agari) facts.push(`上がり3F${agari[1]}`)
  }
  const body = [...finishes, ...facts]
  if (body.length === 0) return reason.replaceAll(" / ", "／")
  return body.join("・")
}

export function NextWatchBadge({ reason, compact = false }: { reason: string; compact?: boolean }) {
  const fact = watchFactLabel(reason)
  return (
    <span title={reason} className={cn("inline-flex max-w-full items-baseline gap-1", compact ? "" : "flex-wrap")}>
      <span
        className={cn(
          "inline-flex items-center rounded border border-[#B7791F]/65 bg-[#FDF6E7] font-bold whitespace-nowrap text-[#8C5C15]",
          compact ? "px-1 py-0.5 text-[9px] leading-none" : "px-1.5 py-0.5 text-[10px] leading-none",
        )}
      >
        [前走好内容]
      </span>
      {compact ? null : <span className="text-[10px] leading-snug font-semibold text-[#8C5C15]">{fact}</span>}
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

import { cn } from "@/lib/utils"

/** JRA公式出馬表の8色枠番。1白 2黒 3赤 4青 5黄 6緑 7橙 8桃 */
const GATE_TONE: Record<number, { bg: string; fg: string; ring?: string }> = {
  1: { bg: "#ffffff", fg: "#1a1a1a", ring: "inset 0 0 0 1px #737373" },
  2: { bg: "#111111", fg: "#ffffff" },
  3: { bg: "#e10600", fg: "#ffffff" },
  4: { bg: "#0033cc", fg: "#ffffff" },
  5: { bg: "#ffe100", fg: "#1a1a1a" },
  6: { bg: "#009639", fg: "#ffffff" },
  7: { bg: "#ff6600", fg: "#1a1a1a" },
  8: { bg: "#ff9ec6", fg: "#1a1a1a" },
}

export function GateBadge({ gate, className }: { gate: number; className?: string }) {
  if (!Number.isFinite(gate) || gate <= 0) {
    return (
      <span
        className={cn(
          "inline-flex h-5 min-w-5 items-center justify-center rounded-[3px] border border-[#B7791F]/40 bg-[#FDF6E7] px-1 text-[10px] leading-none font-bold text-[#975A16]",
          className,
        )}
        aria-label="枠順未定"
      >
        —
      </span>
    )
  }
  const tone = GATE_TONE[gate]
  if (!tone) {
    return <span className={cn("font-bold tabular-nums", className)}>{gate}</span>
  }
  return (
    <span
      className={cn(
        "inline-flex size-5 items-center justify-center rounded-[3px] text-[11px] leading-none font-bold tabular-nums",
        className,
      )}
      style={{ backgroundColor: tone.bg, color: tone.fg, boxShadow: tone.ring }}
      aria-label={`${gate}枠`}
    >
      {gate}
    </span>
  )
}

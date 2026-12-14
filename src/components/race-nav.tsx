"use client"

import type { UpcomingRace } from "@/lib/upcoming"
import { cn } from "@/lib/utils"

const RACE_NOS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const

export function RaceQuickNav({
  races,
  currentNo,
  onSelect,
  onPrefetch,
  label,
}: {
  races: UpcomingRace[]
  currentNo: number
  onSelect: (raceId: string) => void
  onPrefetch?: (raceId: string) => void
  label: string
}) {
  const byNo = new Map(races.map((race) => [race.raceNo, race]))
  return (
    <nav aria-label={label} className="grid grid-cols-6 gap-1">
      {RACE_NOS.map((raceNo) => {
        const race = byNo.get(raceNo)
        const selected = raceNo === currentNo
        return (
          <button
            key={raceNo}
            type="button"
            disabled={!race}
            aria-current={selected ? "page" : undefined}
            onClick={() => {
              if (race) onSelect(race.id)
            }}
            onMouseEnter={() => {
              if (race && !selected) onPrefetch?.(race.id)
            }}
            onPointerEnter={() => {
              if (race && !selected) onPrefetch?.(race.id)
            }}
            onTouchStart={() => {
              if (race && !selected) onPrefetch?.(race.id)
            }}
            className={cn(
              "relative flex h-10 items-center justify-center rounded-md text-center text-xs font-semibold tabular-nums sm:text-sm",
              selected
                ? "bg-[#1B4332] text-white shadow-xs"
                : "bg-white text-[#1A202C] ring-1 ring-[#DCE4DE] hover:bg-[#E8F1EC] hover:text-[#1B4332]",
              !race && "cursor-not-allowed opacity-40 hover:bg-card"
            )}
          >
            <span>{raceNo}R</span>
          </button>
        )
      })}
    </nav>
  )
}

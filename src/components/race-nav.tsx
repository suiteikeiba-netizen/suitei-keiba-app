"use client"

import type { UpcomingRace } from "@/lib/upcoming"
import { cn } from "@/lib/utils"

const RACE_NOS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const

export function RaceQuickNav({
  races,
  currentNo,
  onSelect,
  label,
}: {
  races: UpcomingRace[]
  currentNo: number
  onSelect: (raceId: string) => void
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
            className={cn(
              "rounded-md py-2 text-center text-xs font-semibold tabular-nums sm:text-sm",
              selected
                ? "bg-[oklch(0.32_0.055_163)] text-white shadow-sm"
                : "bg-white text-foreground ring-1 ring-border hover:bg-accent",
              !race && "cursor-not-allowed opacity-40 hover:bg-white"
            )}
          >
            {raceNo}R
          </button>
        )
      })}
    </nav>
  )
}

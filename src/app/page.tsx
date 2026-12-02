import { Suspense } from "react"
import { connection } from "next/server"
import { RaceExplorer } from "@/components/race-explorer"
import { loadRaceEntries } from "@/lib/race-entries"
import { loadUpcomingRaces } from "@/lib/upcoming-load"
import { todayInTokyo } from "@/lib/window"

export default function Home() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-full items-center justify-center px-6 py-24 text-sm text-muted-foreground">
          出走データを読み込んでいます
        </div>
      }
    >
      <RaceBoard />
    </Suspense>
  )
}

async function RaceBoard() {
  await connection()
  const [{ entries, payouts, error, span }, upcoming] = await Promise.all([loadRaceEntries(), loadUpcomingRaces()])
  return (
    <RaceExplorer
      entries={entries}
      payouts={payouts}
      loadError={error}
      loadedSpan={span}
      upcoming={upcoming.races}
      upcomingSource={upcoming.source}
      asOf={todayInTokyo()}
    />
  )
}

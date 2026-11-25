import { Suspense } from "react"
import { RaceExplorer } from "@/components/race-explorer"
import { loadRaceEntries } from "@/lib/race-entries"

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
  const { entries, error } = await loadRaceEntries()
  return <RaceExplorer entries={entries} loadError={error} />
}

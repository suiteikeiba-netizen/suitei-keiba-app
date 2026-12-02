import { Suspense } from "react"
import { connection } from "next/server"
import { RaceExplorer } from "@/components/race-explorer"
import { loadHeadline } from "@/lib/race-entries"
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
  const headline = await loadHeadline()
  return (
    <RaceExplorer
      headline={headline.summary}
      loadError={headline.error}
      loadedSpan={headline.span}
      asOf={todayInTokyo()}
    />
  )
}

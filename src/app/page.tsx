import { Suspense } from "react"
import { connection } from "next/server"
import { RaceExplorer } from "@/components/race-explorer"
import { todayInTokyo } from "@/lib/window"

export default function Home() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-full items-center justify-center px-6 py-24 text-sm text-muted-foreground">
          表示を準備しています
        </div>
      }
    >
      <RaceBoard />
    </Suspense>
  )
}

async function RaceBoard() {
  await connection()
  return <RaceExplorer loadError={null} asOf={todayInTokyo()} />
}

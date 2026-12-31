import { Suspense } from "react"
import { BattleSnsLanding } from "@/components/battle-sns-landing"

export default function BattleSnsPage() {
  return (
    <Suspense fallback={<main className="px-4 py-10 text-sm text-[#4A5568]">読み込み中...</main>}>
      <BattleSnsLanding />
    </Suspense>
  )
}
"use client"

import { useEffect, useMemo, useState } from "react"
import { useSearchParams } from "next/navigation"
import dynamic from "next/dynamic"
import { cachedJson } from "@/lib/client-cache"
import type { ComputedRaceAnalysis } from "@/lib/race-analysis"
import type { StatBoard } from "@/lib/stat-plan"
import type { UpcomingRace } from "@/lib/upcoming"
import type { BattleSnsSource } from "@/components/battle-sns-modal"

const BattleSnsModal = dynamic(
  () => import("@/components/battle-sns-modal").then((mod) => mod.BattleSnsModal),
  { ssr: false }
)

type RacePayload = {
  race: UpcomingRace | null
  analysis: ComputedRaceAnalysis | null
  statBoard?: StatBoard | null
}

type StatPayload = {
  statBoard: StatBoard | null
  analysis: ComputedRaceAnalysis | null
}

export function BattleSnsLanding() {
  const params = useSearchParams()
  const raceId = params.get("race") ?? ""
  const view = params.get("view") === "result" ? "result" : "entry"
  const mode = params.get("mode") === "instagram" ? "instagram" : "x"
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [source, setSource] = useState<BattleSnsSource | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let cancel = false
    if (!raceId) {
      setError("race パラメータがありません。")
      setLoading(false)
      return
    }
    const raceUrl = `/api/card?part=race&race=${encodeURIComponent(raceId)}`
    const statUrl = `/api/card?part=stat&race=${encodeURIComponent(raceId)}`
    setLoading(true)
    setError(null)
    Promise.all([
      cachedJson<RacePayload>(raceUrl, "high"),
      cachedJson<StatPayload>(statUrl, "high"),
    ])
      .then(([raceBody, statBody]) => {
        if (cancel) return
        const race = raceBody.race
        const analysis = statBody.analysis ?? raceBody.analysis
        const statBoard = statBody.statBoard ?? raceBody.statBoard ?? null
        if (!race || !analysis?.diagnosis) {
          setError("レースデータを取得できませんでした。レースIDを確認してください。")
          setSource(null)
          return
        }
        setSource({ race, diagnosis: analysis.diagnosis, statBoard })
        setOpen(true)
      })
      .catch(() => {
        if (cancel) return
        setError("通信エラーが発生しました。時間をおいて再度お試しください。")
      })
      .finally(() => {
        if (!cancel) setLoading(false)
      })
    return () => {
      cancel = true
    }
  }, [raceId])

  const scope = useMemo(() => view, [view])

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-lg flex-col justify-center gap-3 px-4 py-10 text-[#1A202C]">
      <h1 className="font-heading text-xl font-bold text-[#1B4332]">勝負レース SNS画像</h1>
      <p className="text-sm text-[#4A5568]">
        LINE通知から開いた専用ページです。画像を保存してX・Threadsへ投稿できます。
      </p>
      {loading ? <p className="text-sm font-medium text-[#4A5568]">読み込み中...</p> : null}
      {error ? <p className="text-sm font-semibold text-[#B91C1C]">{error}</p> : null}
      {source && !open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="h-11 rounded-lg bg-[#1B4332] text-sm font-bold text-white"
        >
          画像出力を開く
        </button>
      ) : null}
      {source && open ? (
        <BattleSnsModal
          source={source}
          scope={scope}
          initialMode={mode}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </main>
  )
}
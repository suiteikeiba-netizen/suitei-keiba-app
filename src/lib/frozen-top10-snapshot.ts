import rawFrozenTop10 from "@/data/frozen-top10-snapshots.json"
import type { ExpectancyPick } from "@/lib/expectancy"
import type { FrozenTop10Snapshot } from "@/lib/roi-records"

type BundledTop10Entry = {
  date?: string
  picks?: ExpectancyPick[]
  locked?: boolean
  frozenAt?: string
}

type BundledTop10Data = {
  dates?: string[]
  snapshots?: Record<string, BundledTop10Entry>
}

const BUNDLED = rawFrozenTop10 as unknown as BundledTop10Data

/** 終了済み開催日の注目馬10選確定ロックデータ（事前同梱）。DB遅延・無応答時も元の10頭をそのまま返す。 */
export function readBundledFrozenTop10(date: string): FrozenTop10Snapshot | null {
  if (!date || !BUNDLED.snapshots) return null
  const entry = BUNDLED.snapshots[date]
  if (!entry || entry.locked !== true || !Array.isArray(entry.picks) || entry.picks.length === 0) {
    return null
  }
  return {
    picks: entry.picks,
    locked: true,
    runtimeCached: false,
  }
}

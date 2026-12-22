import rawFrozenSnapshots from "@/data/frozen-race-snapshots.json"
import type { FrozenRaceSnapshot } from "@/lib/race-lock-server"

type BundledFrozenSnapshotsData = {
  dates?: string[]
  count?: number
  snapshots?: Record<string, FrozenRaceSnapshot>
}

const BUNDLED = rawFrozenSnapshots as unknown as BundledFrozenSnapshotsData

/** 終了済み開催日の発走10分前ロック確定データ（事前同梱）。DB無応答・遅延時も元の確定印・評価をそのまま返す。 */
export function readBundledFrozenRaceSnapshot(raceId: string): FrozenRaceSnapshot | null {
  if (!raceId || !BUNDLED.snapshots) return null
  const snap = BUNDLED.snapshots[raceId]
  if (!snap || !snap.locked || !snap.analysis) return null
  return snap
}

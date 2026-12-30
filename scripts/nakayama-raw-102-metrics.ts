/**
 * 調査専用: 中山TARGET32・回収率102%実資金合格基準（印・CSI・ゼロベース不使用）
 */
import type { BetRowLike, EnrichedPair, EnrichedPeriod } from "./kyoto-research-metrics"
import { enrichedRoiStats } from "./kyoto-research-metrics"

export { enrichedRoiStats }
export type { BetRowLike, EnrichedPair, EnrichedPeriod }

const MIN_HIT_102: Record<string, number> = {
  単勝: 10,
  複勝: 30,
  ワイド: 18,
  馬連: 10,
  馬単: 8,
  "3連複": 4,
  "3連単": 2.5,
}

const MAX_OOS_LOSE: Record<string, number> = {
  単勝: 15,
  複勝: 15,
  ワイド: 15,
  馬連: 15,
  馬単: 15,
  "3連複": 25,
  "3連単": 25,
}

export function minHit102(ticket: string) {
  return MIN_HIT_102[ticket] ?? 10
}

export function maxOosLose102(ticket: string) {
  return MAX_OOS_LOSE[ticket] ?? 15
}

export function passesRaw102(
  all: EnrichedPeriod,
  oos: EnrichedPeriod,
  ticket: string,
  opts?: { minN5?: number; patternC?: boolean }
) {
  const minN5 = opts?.patternC ? 60 : opts?.minN5 ?? 70
  const minHit = minHit102(ticket)
  const maxLose = maxOosLose102(ticket)
  return (
    all.n >= minN5 &&
    oos.n >= 25 &&
    all.roi >= 102 &&
    oos.roi >= 102 &&
    all.trim >= 98 &&
    oos.trim >= 98 &&
    all.noMax1Roi >= 100 &&
    oos.noMax1Roi >= 100 &&
    all.hitRate >= minHit &&
    oos.hitRate >= minHit &&
    oos.maxLoseStreak <= maxLose
  )
}

export function round1(n: number) {
  return Math.round(n * 10) / 10
}

export function statsFromBets(rows: BetRowLike[], oosFrom: string) {
  return enrichedRoiStats(rows, oosFrom)
}
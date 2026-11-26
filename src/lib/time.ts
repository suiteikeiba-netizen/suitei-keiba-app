import type { PciBand, PrevMargin, Surface, TrackCondition } from "@/lib/types"

const GOING_ADD: Record<TrackCondition, number> = { 良: 0, 稍重: 0.7, 重: 1.5, 不良: 2.4 }

/** 馬場を加えた、その距離・種別の基準タイム（秒）。 */
export function courseParSeconds(distance: number, surface: Surface, going: TrackCondition) {
  const speed = surface === "芝" ? 16.7 : surface === "ダート" ? 15.8 : 14
  return distance / speed + GOING_ADD[going]
}

/**
 * 基準タイムとの差を距離で換算した独自スピード指数。
 * 基準付近が70前後で、走破が遅いほど下がる。
 */
export function speedIndexFromClock(
  distance: number,
  surface: Surface,
  going: TrackCondition,
  finishTimeSec: number
) {
  const par = courseParSeconds(distance, surface, going)
  const scale = (2000 / distance) * 15
  const raw = 80 - (finishTimeSec - par) * scale
  return Math.round(Math.max(1, Math.min(120, raw)))
}

export function formatFinishTime(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "—"
  const safe = Math.max(0, seconds)
  const minutes = Math.floor(safe / 60)
  const remain = (safe - minutes * 60).toFixed(1).padStart(4, "0")
  return `${minutes}:${remain}`
}

export function formatBestTime(seconds: number | null, going: TrackCondition | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "—"
  const clock = formatFinishTime(seconds)
  return going ? `${clock} ${going}` : clock
}

export function prevMarginBand(finish: number | null, margin: number | null): PrevMargin | null {
  if (finish === null || margin === null || !Number.isFinite(margin)) return null
  if (finish === 1) {
    return margin >= 0.3 ? "前走1着(0.3秒以上圧勝)" : "前走1着(0.2秒以下)"
  }
  if (margin <= 0.2) return "前走惜敗(ハナ〜0.2秒差)"
  if (margin < 0.6) return "前走善戦(0.3〜0.5秒差)"
  return "前走0.6秒以上負け"
}

export function isCloseLoss(finish: number | null, margin: number | null) {
  return prevMarginBand(finish, margin) === "前走惜敗(ハナ〜0.2秒差)"
}

/** TARGET frontier JV の PCI。走破タイムと上がり3Fは秒、距離はメートル。 */
export function pciValue(finishTime: number | null, last3f: number | null, distance: number) {
  if (
    finishTime === null ||
    last3f === null ||
    !Number.isFinite(finishTime) ||
    !Number.isFinite(last3f) ||
    last3f <= 0 ||
    distance <= 600 ||
    finishTime <= last3f
  ) {
    return null
  }
  const value = (((finishTime - last3f) / (distance - 600)) * 600) / last3f * 50
  if (!Number.isFinite(value) || value <= 0) return null
  return Math.round(value * 10) / 10
}

export function pciBand(value: number | null): PciBand | null {
  if (value === null || !Number.isFinite(value)) return null
  if (value < 45) return "45.0未満(前傾/消耗)"
  if (value < 50) return "45.0〜49.9(やや前傾)"
  if (value < 55) return "50.0〜54.9(標準/やや後傾)"
  return "55.0以上(瞬発力戦)"
}

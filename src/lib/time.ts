import type { PciBand, PrevMargin, Surface, TrackCondition } from "@/lib/types"

export const GOING_ADD: Record<TrackCondition, number> = { 良: 0, 稍重: 0.7, 重: 1.5, 不良: 2.4 }
export const SPEED_INDEX_TURF_BASE_SPEED = 16.95
export const SPEED_INDEX_DIRT_BASE_SPEED = 16.05
export const SPEED_INDEX_JUMP_BASE_SPEED = 14.0
export const SPEED_INDEX_BASE_POINTS = 95
export const SPEED_INDEX_SCALE_FACTOR = 7
export const SPEED_INDEX_MIN = 1
export const SPEED_INDEX_MAX = 140
export const PCI_LAST3F_MIN = 20
export const PCI_LAST3F_MAX = 60
export const PCI_VALUE_MIN = 15
export const PCI_VALUE_MAX = 95

/** 距離・馬場種別に応じた現代JRA標準速度（m/s）。 */
export function baseSpeedForDistance(distance: number, surface: Surface) {
  if (surface === "芝") {
    return Math.max(16.0, Math.min(17.7, SPEED_INDEX_TURF_BASE_SPEED + (1600 - distance) * 0.00075))
  }
  if (surface === "ダート") {
    return Math.max(15.1, Math.min(16.9, SPEED_INDEX_DIRT_BASE_SPEED + (1600 - distance) * 0.00125))
  }
  return SPEED_INDEX_JUMP_BASE_SPEED
}

/** 馬場を加えた、その距離・種別の基準タイム（秒）。 */
export function courseParSeconds(distance: number, surface: Surface, going: TrackCondition) {
  const speed = baseSpeedForDistance(distance, surface)
  return distance / speed + GOING_ADD[going]
}

/**
 * 基準タイムとの差を距離で換算した独自スピード指数。
 * 現代の標準走破時計で95〜107前後、上限140で天井張り付き（デッドロック）を防ぐ。
 */
export function speedIndexFromClock(
  distance: number,
  surface: Surface,
  going: TrackCondition,
  finishTimeSec: number
) {
  const par = courseParSeconds(distance, surface, going)
  const scale = (2000 / distance) * SPEED_INDEX_SCALE_FACTOR
  const raw = SPEED_INDEX_BASE_POINTS - (finishTimeSec - par) * scale
  return Math.round(Math.max(SPEED_INDEX_MIN, Math.min(SPEED_INDEX_MAX, raw)))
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
    last3f <= PCI_LAST3F_MIN ||
    last3f >= PCI_LAST3F_MAX ||
    distance <= 600 ||
    finishTime <= last3f
  ) {
    return null
  }
  const value = (((finishTime - last3f) / (distance - 600)) * 600) / last3f * 50
  if (!Number.isFinite(value) || value < PCI_VALUE_MIN || value > PCI_VALUE_MAX) return null
  return Math.round(value * 10) / 10
}

export function pciBand(value: number | null): PciBand | null {
  if (value === null || !Number.isFinite(value)) return null
  if (value < 45) return "45.0未満(前傾/消耗)"
  if (value < 50) return "45.0〜49.9(やや前傾)"
  if (value < 55) return "50.0〜54.9(標準/やや後傾)"
  return "55.0以上(瞬発力戦)"
}

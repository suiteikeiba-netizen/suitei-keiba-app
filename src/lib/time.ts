import type { PciBand, PrevMargin, Surface, TrackCondition } from "@/lib/types"

export const GOING_ADD: Record<TrackCondition, number> = { 良: 0, 稍重: 0.7, 重: 1.5, 不良: 2.4 }
export const SPEED_INDEX_GOING_BIAS: Record<TrackCondition, number> = { 良: 0, 稍重: 5, 重: 11, 不良: 17 }
export const SPEED_INDEX_TURF_BASE_SPEED = 16.95
export const SPEED_INDEX_DIRT_BASE_SPEED = 16.05
export const SPEED_INDEX_JUMP_BASE_SPEED = 14.0
export const SPEED_INDEX_BASE_POINTS = 80
export const SPEED_INDEX_IMPOST_COEFF = 1.5
export const SPEED_INDEX_DEFAULT_IMPOST = 55
export const SPEED_INDEX_MIN = 1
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

/** 平地・障害の物理的に妥当な走破時計か判定する（2021〜2022年DB破損時計を確実に遮断）。 */
export function isPlausibleClock(distance: number, finishTimeSec: number | null, surface?: Surface | string): finishTimeSec is number {
  if (finishTimeSec === null || !Number.isFinite(finishTimeSec) || distance <= 0 || finishTimeSec <= 0) return false
  const pace = distance / finishTimeSec
  if (surface === "障害") return pace >= 11.0 && pace <= 16.0
  const maxPace = distance <= 1000 ? 18.8 : 18.2
  return pace >= 13.5 && pace <= maxPace
}

/**
 * 厳密PIT独自スピード指数（csi15）の時計換算式。
 * 基準値80・距離指数(1000/基準タイム)・馬場差補正・斤量補正((impost-55)*1.5)・上限120キャップ完全撤廃。
 */
export function speedIndexFromClock(
  distance: number,
  surface: Surface,
  going: TrackCondition,
  finishTimeSec: number,
  impost: number | null = null
) {
  const baseTime = distance / baseSpeedForDistance(distance, surface)
  const distIdx = 1000 / baseTime
  const biasPts = SPEED_INDEX_GOING_BIAS[going] ?? 0
  const imp = typeof impost === "number" && Number.isFinite(impost) ? impost : SPEED_INDEX_DEFAULT_IMPOST
  const raw =
    (baseTime - finishTimeSec) * distIdx +
    biasPts +
    (imp - SPEED_INDEX_DEFAULT_IMPOST) * SPEED_INDEX_IMPOST_COEFF +
    SPEED_INDEX_BASE_POINTS
  return Math.max(SPEED_INDEX_MIN, Math.round(raw))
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

/**
 * 低回収条件（危険人気馬）の唯一の判定。
 * 14項目の該当数と、実測の騎手枠脚質危険をここでだけ定義する。
 * 印のスコア計算式や発走ロックの保存内容はここを読んでも書き換えない。
 */

export const RECOVERY_ITEM_TOTAL = 14
/** バッジと◎除外。3/14項目以上。 */
export const RECOVERY_BADGE_HITS = 3
/** 印（◎〜×）から外す。4/14項目以上。 */
export const RECOVERY_EXCLUDE_HITS = 4
export const JOCKEY_GATE_DANGER_LABEL = "騎手枠脚質危険"

export function recoveryHitCount(input: { lowRoiCount?: number; lowRoiReasons?: string[] }) {
  if (typeof input.lowRoiCount === "number" && Number.isFinite(input.lowRoiCount)) return input.lowRoiCount
  return input.lowRoiReasons?.length ?? 0
}

export function isRecoveryBadge(hitCount: number) {
  return hitCount >= RECOVERY_BADGE_HITS
}

export function isRecoveryMarkExclude(hitCount: number) {
  return hitCount >= RECOVERY_EXCLUDE_HITS
}

/** ちょうど3/14はスコア減点かつ◎にしない。4/14以上は印から外す側。 */
export function isRecoveryHonmeiBlock(hitCount: number) {
  return hitCount >= RECOVERY_BADGE_HITS
}

/** 14項目が3以上、または実測の騎手枠脚質危険。 */
export function isRecoveryOrMeasuredDanger(hitCount: number, jockeyGateDanger: boolean) {
  return isRecoveryBadge(hitCount) || jockeyGateDanger
}

/** 1〜3番人気で、14項目が3以上または騎手枠脚質危険。 */
export function isDangerPopularHorse(popularity: number, hitCount: number, jockeyGateDanger: boolean) {
  return popularity >= 1 && popularity <= 3 && isRecoveryOrMeasuredDanger(hitCount, jockeyGateDanger)
}

export function formatRecoveryCondition(reasons: string[], measuredLabels: string[] = []) {
  const parts: string[] = []
  if (reasons.length > 0) {
    parts.push(`${reasons.length}/${RECOVERY_ITEM_TOTAL}項目該当：${reasons.join("・")}`)
  }
  if (measuredLabels.length > 0) parts.push(measuredLabels.join("・"))
  if (parts.length === 0) return "低回収条件あり"
  return `低回収条件あり（${parts.join("／")}）`
}

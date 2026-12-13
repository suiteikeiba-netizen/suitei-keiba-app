// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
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

/**
 * 画面・波乱スイッチ・買い目生成・3区分統計・SNS出力で共通使用する唯一のオッズ・人気解決関数。
 * ロック済み（lockedOdds が渡された場合）は確定ロック時のオッズ・人気を最優先し、
 * ロック時に未取得（0）だった場合のみロック後のライブオッズ／AIオッズで補完する。
 */
export function resolveEffectiveOdds(input: {
  liveWinOdds?: number | null
  livePopularity?: number | null
  lockedWinOdds?: number | null
  lockedPopularity?: number | null
  aiWinOdds?: number | null
  isLocked?: boolean
}): { winOdds: number; popularity: number } {
  const liveWin =
    typeof input.liveWinOdds === "number" && Number.isFinite(input.liveWinOdds) && input.liveWinOdds > 0
      ? input.liveWinOdds
      : 0
  const livePop =
    typeof input.livePopularity === "number" && Number.isFinite(input.livePopularity) && input.livePopularity > 0
      ? input.livePopularity
      : 0
  const lockedWin =
    input.isLocked && typeof input.lockedWinOdds === "number" && Number.isFinite(input.lockedWinOdds) && input.lockedWinOdds > 0
      ? input.lockedWinOdds
      : 0
  const lockedPop =
    input.isLocked && typeof input.lockedPopularity === "number" && Number.isFinite(input.lockedPopularity) && input.lockedPopularity > 0
      ? input.lockedPopularity
      : 0
  const aiWin =
    typeof input.aiWinOdds === "number" && Number.isFinite(input.aiWinOdds) && input.aiWinOdds > 0
      ? input.aiWinOdds
      : 0

  return {
    winOdds: lockedWin > 0 ? lockedWin : liveWin > 0 ? liveWin : aiWin,
    popularity: lockedPop > 0 ? lockedPop : livePop,
  }
}

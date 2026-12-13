// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
/**
 * 危険人気馬・地雷帯・狙い目バッジの唯一の判定（データ分析モーダル全15軸に完全一本化）。
 * 古い独自定義の「低回収14項目」判定は廃止し、モーダル15軸の注意(50%以下)軸数・狙い目(100%以上)軸数および
 * 実測の騎手枠脚質危険だけを単一ソースとしてここで定義する。
 */

export const MODAL15_TOTAL_AXES = 15
export const RECOVERY_ITEM_TOTAL = MODAL15_TOTAL_AXES
/** 単勝1.5〜9.9倍の人気馬で、危険人気馬（◎〜▲完全除外）とする注意軸しきい値（2軸以上）。 */
export const MODAL15_DANGER_POP_COLD_HITS = 2
export const RECOVERY_BADGE_HITS = MODAL15_DANGER_POP_COLD_HITS
/** 単勝10倍以上を含む全オッズ帯で、地雷帯バッジおよび印除外側とする注意軸しきい値（3軸以上）。 */
export const MODAL15_MINEFIELD_COLD_HITS = 3
export const RECOVERY_EXCLUDE_HITS = MODAL15_MINEFIELD_COLD_HITS
/** 狙い目集約バッジ（狙い目〇軸合致）のしきい値（狙い目3軸以上 かつ 注意0〜1軸）。 */
export const MODAL15_HOT_BADGE_HITS = 3
export const MODAL15_HOT_BADGE_MAX_COLD = 1

export const JOCKEY_GATE_DANGER_LABEL = "騎手枠脚質危険"

export function recoveryHitCount(input: {
  modal15?: { coldCount?: number } | null
  lowRoiCount?: number
  lowRoiReasons?: string[]
}) {
  if (input.modal15 && typeof input.modal15.coldCount === "number" && Number.isFinite(input.modal15.coldCount)) {
    return input.modal15.coldCount
  }
  if (typeof input.lowRoiCount === "number" && Number.isFinite(input.lowRoiCount)) return input.lowRoiCount
  return input.lowRoiReasons?.length ?? 0
}

export function modalHotHitCount(input: {
  modal15?: { hotCount?: number } | null
  highRoiCount?: number
}) {
  if (input.modal15 && typeof input.modal15.hotCount === "number" && Number.isFinite(input.modal15.hotCount)) {
    return input.modal15.hotCount
  }
  if (typeof input.highRoiCount === "number" && Number.isFinite(input.highRoiCount)) return input.highRoiCount
  return 0
}

export function isRecoveryBadge(hitCount: number) {
  return hitCount >= RECOVERY_BADGE_HITS
}

/** 全オッズ帯での地雷帯（注意3軸以上）：印から外す側。 */
export function isRecoveryMarkExclude(hitCount: number) {
  return hitCount >= RECOVERY_EXCLUDE_HITS
}

/** 注意2軸以上は◎にしない。 */
export function isRecoveryHonmeiBlock(hitCount: number) {
  return hitCount >= RECOVERY_BADGE_HITS
}

/** 単勝1.5〜9.9倍の人気帯判定（オッズ未確定時のみ1〜3番人気で代替）。 */
export function isPopularOddsZone(winOdds?: number | null, popularity?: number | null) {
  if (typeof winOdds === "number" && Number.isFinite(winOdds) && winOdds > 0) {
    return winOdds >= 1.5 && winOdds <= 9.9
  }
  return typeof popularity === "number" && Number.isFinite(popularity) && popularity >= 1 && popularity <= 3
}

/** (a) 危険人気馬：単勝1.5〜9.9倍（またはオッズ未確定時1〜3番人気）で、モーダル15軸の注意が2軸以上または騎手枠脚質危険。 */
export function isDangerPopularHorse(
  popularity: number,
  hitCount: number,
  jockeyGateDanger: boolean,
  winOdds?: number | null
) {
  return isPopularOddsZone(winOdds, popularity) && (hitCount >= MODAL15_DANGER_POP_COLD_HITS || jockeyGateDanger)
}

/** (b) 地雷注意帯：単勝10倍以上を含む全オッズ帯で、モーダル15軸の注意が3軸以上。 */
export function isModalMinefield(hitCount: number) {
  return hitCount >= MODAL15_MINEFIELD_COLD_HITS
}

/** (c) 狙い目集約バッジ：モーダル15軸の狙い目が3軸以上 かつ 注意が0〜1軸。 */
export function isModalHotCluster(hotCount: number, coldCount: number) {
  return hotCount >= MODAL15_HOT_BADGE_HITS && coldCount <= MODAL15_HOT_BADGE_MAX_COLD
}

/**
 * ◎・○・▲除外および買い目混入ガード用の統一危険判定。
 * ・実測の騎手枠脚質危険
 * ・モーダル15軸の注意3軸以上（全オッズ帯の地雷帯）
 * ・単勝1.5〜9.9倍（またはオッズ未指定・未確定）かつ モーダル15軸の注意2軸以上（危険人気馬）
 */
export function isRecoveryOrMeasuredDanger(
  hitCount: number,
  jockeyGateDanger: boolean,
  winOdds?: number | null
) {
  if (jockeyGateDanger) return true
  if (hitCount >= MODAL15_MINEFIELD_COLD_HITS) return true
  const inPopularOrUnknown =
    winOdds === undefined || winOdds === null || !Number.isFinite(winOdds) || winOdds <= 0 || (winOdds >= 1.5 && winOdds <= 9.9)
  return inPopularOrUnknown && hitCount >= MODAL15_DANGER_POP_COLD_HITS
}

export function formatModalDangerPopularBadge(coldCount: number, jockeyGateDanger: boolean) {
  if (coldCount >= MODAL15_DANGER_POP_COLD_HITS) return `危険人気馬（注意${coldCount}軸）`
  if (jockeyGateDanger) return "危険人気馬（騎手枠脚質危険）"
  return ""
}

export function formatModalMinefieldBadge(coldCount: number) {
  return coldCount >= MODAL15_MINEFIELD_COLD_HITS ? `注意${coldCount}軸（地雷帯）` : ""
}

export function formatModalHotClusterBadge(hotCount: number) {
  return hotCount >= MODAL15_HOT_BADGE_HITS ? `狙い目${hotCount}軸合致` : ""
}

export function formatRecoveryCondition(reasons: string[], measuredLabels: string[] = []) {
  const parts: string[] = []
  if (reasons.length > 0) {
    parts.push(`モーダル15軸・注意${reasons.length}軸：${reasons.join("・")}`)
  }
  if (measuredLabels.length > 0) parts.push(measuredLabels.join("・"))
  if (parts.length === 0) return "注意条件あり"
  return `注意条件あり（${parts.join("／")}）`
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

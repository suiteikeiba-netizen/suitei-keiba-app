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

/** 評価オブジェクトと統計バッジの両方から騎手枠脚質危険を判定（どちらか片方だけ参照すると表示が消える）。 */
export function resolveJockeyGateDanger(
  evaluation?: { jockeyGateDanger?: boolean } | null,
  statBadges?: readonly { label: string }[] | null
): boolean {
  if (evaluation?.jockeyGateDanger) return true
  return (statBadges ?? []).some((badge) => badge.label === JOCKEY_GATE_DANGER_LABEL)
}

/**
 * ピンポイントコース5軸（本番レースと同一の開催場×芝ダート×厳密同一距離・最低10走）。
 * この5軸のうち回収率100%超え（狙い目）が2軸以上ある馬は、
 * 厳密PIT OOSバックテスト（パターンC）に基づき危険人気馬・地雷帯の注意判定を免除する。
 */
export const PINPOINT_COURSE_AXES = [
  "騎手×コース",
  "種牡馬×コース",
  "母父×コース",
  "調教師×コース",
  "コース×枠×脚質",
] as const

const PINPOINT_COURSE_AXIS_SET = new Set<string>(PINPOINT_COURSE_AXES)

/** ピンポイントコース5軸の100%超え（狙い目）による注意免除しきい値（2軸以上）。 */
export const COURSE_HOT_EXEMPT_MIN_AXES = 2

/** ◎選出（プラス案2）：エンジンAスコア1位からの逆転許容スコア差（5点以内）。 */
export const HONMEI_COURSE_PRIORITY_SCORE_WINDOW = 5

export const JOCKEY_COURSE_AXIS_NAME = "騎手×コース" as const

/**
 * 81,967走OOS単体検証で単複回収率ワースト5と判明した真性危険注意軸。
 * これらを1つでも含む人気馬の注意2軸は救済せず危険人気馬として完全除外する。
 */
export const HAZARD_WORST_AXES = [
  "騎手×距離変更",
  "騎手×コース替わり",
  "騎手×前走着順",
  "騎手×馬体重増減",
  "騎手×人気帯",
] as const

const HAZARD_WORST_AXIS_MATCH_SET = new Set<string>([
  ...HAZARD_WORST_AXES,
  // evaluateModal15Axes の軸名表記との完全一致用
  "騎手×馬体重",
  "騎手×人気",
])

export type CautionRescueContext = {
  /** モーダル15軸で注意(-4点)に該当した軸名リスト */
  coldAxes?: readonly string[]
  /** モーダル15軸で狙い目(+3点)に該当した軸数 */
  hotCount?: number
  /** ピンポイントコース5軸（開催場×芝ダート×厳密同一距離）で回収率100%超え（狙い目）に該当した軸数 */
  courseHotCount?: number
  /** 3大お宝フィルター（芝厳選血統6軸特注 / 騎手得意×初条件 / 本州芝クッション好相性）いずれか点灯 */
  hasTreasureFilter?: boolean
  /** AI勝率レース内順位（1〜2位で危険人気馬を救済） */
  aiWinRank?: number | null
  /** 調教評価加点（+2/+4で危険人気馬を救済） */
  trainingBonus?: number | null
}

export function extractCourseHotCount(input: {
  modal15?: { items?: ReadonlyArray<{ axis: string; kind: string }> } | null
}): number {
  if (!input.modal15?.items || input.modal15.items.length === 0) return 0
  let count = 0
  for (const item of input.modal15.items) {
    if (item.kind === "hot" && PINPOINT_COURSE_AXIS_SET.has(item.axis.trim())) {
      count += 1
    }
  }
  return count
}

/** プラス案2必須条件：①騎手×コースが狙い目（単回収100%以上 または 複回収100%以上・最低10走以上）か。 */
export function hasJockeyCourseHot(input: {
  modal15?: { items?: ReadonlyArray<{ axis: string; kind: string }> } | null
}): boolean {
  if (!input.modal15?.items || input.modal15.items.length === 0) return false
  return input.modal15.items.some(
    (item) => item.kind === "hot" && item.axis.trim() === JOCKEY_COURSE_AXIS_NAME
  )
}

/** パターンC：ピンポイントコース5軸の100%超え（狙い目）が2軸以上なら危険人気馬・地雷帯の注意判定を免除。 */
export function isCourseHotCautionExempt(ctx?: CautionRescueContext | null): boolean {
  return (
    typeof ctx?.courseHotCount === "number" &&
    Number.isFinite(ctx.courseHotCount) &&
    ctx.courseHotCount >= COURSE_HOT_EXEMPT_MIN_AXES
  )
}

/**
 * 5年PIT実測に基づく危険人気馬の救済判定：
 * 「AI勝率1〜2位」「調教加点(+2/+4)あり」「コース実績2軸以上100%超」のいずれかを満たす場合、
 * 危険人気馬から救済し◎○候補へ復帰させる。
 */
export function isDangerPopularRescuedByEvidence(ctx?: CautionRescueContext | null): boolean {
  if (!ctx) return false
  if (isCourseHotCautionExempt(ctx)) return true
  if (typeof ctx.aiWinRank === "number" && Number.isFinite(ctx.aiWinRank) && ctx.aiWinRank >= 1 && ctx.aiWinRank <= 2) {
    return true
  }
  if (typeof ctx.trainingBonus === "number" && Number.isFinite(ctx.trainingBonus) && ctx.trainingBonus >= 2) {
    return true
  }
  return false
}

/**
 * 完全地雷判定（×確定・△補充からも完全排除）：
 * ・注意4軸以上（コース2軸+100%超の免除なし）
 * ・注意3軸以上 かつ 狙い目0 かつ EV80%未満（免除なし）
 */
export const COMPLETE_MINEFIELD_COLD_HITS = 4
export const COMPLETE_MINEFIELD_LOW_EV_THRESHOLD = 80

export function isCompleteMinefield(input: {
  coldCount: number
  hotCount: number
  ev?: number | null
  ctx?: CautionRescueContext | null
}): boolean {
  if (isCourseHotCautionExempt(input.ctx)) return false
  if (input.coldCount >= COMPLETE_MINEFIELD_COLD_HITS) return true
  if (input.coldCount >= MODAL15_MINEFIELD_COLD_HITS && input.hotCount <= 0) {
    return input.ev === undefined || input.ev === null || !Number.isFinite(input.ev) || input.ev < COMPLETE_MINEFIELD_LOW_EV_THRESHOLD
  }
  return false
}

export function hasHazardWorstAxis(coldAxes?: readonly string[] | null): boolean {
  if (!coldAxes || coldAxes.length === 0) return false
  for (const axis of coldAxes) {
    const trimmed = axis.trim()
    if (!trimmed) continue
    if (HAZARD_WORST_AXIS_MATCH_SET.has(trimmed)) return true
  }
  return false
}

export function extractColdAxes(input: {
  modal15?: { items?: ReadonlyArray<{ axis: string; kind: string }> } | null
}): string[] {
  if (!input.modal15?.items || input.modal15.items.length === 0) return []
  return input.modal15.items.filter((item) => item.kind === "cold").map((item) => item.axis)
}

function extractTrainingBonusFromBreakdown(
  scoreBreakdown?: { plusItems?: ReadonlyArray<{ label: string; points: number }> } | null
): number | null {
  const items = scoreBreakdown?.plusItems
  if (!items || items.length === 0) return null
  for (const item of items) {
    if (item.label.startsWith("調教評価") && Number.isFinite(item.points) && item.points > 0) {
      return item.points
    }
  }
  return null
}

export function buildCautionRescueContext(
  input: {
    modal15?: { hotCount?: number; items?: ReadonlyArray<{ axis: string; kind: string }> } | null
    pedigreeTurf?: { isSpecial?: boolean } | null
    cushionPedigree?: { isCushionPedigreeGood?: boolean; isCushionMine?: boolean } | null
    firstTimeTreasure?: { baseQualified?: boolean; hasFirstTimeJockeyMatch?: boolean } | null
    scoreBreakdown?: { plusItems?: ReadonlyArray<{ label: string; points: number }> } | null
  },
  extra?: { aiWinRank?: number | null; trainingBonus?: number | null }
): CautionRescueContext | undefined {
  const aiWinRank = extra?.aiWinRank ?? null
  const trainingBonus = extra?.trainingBonus ?? extractTrainingBonusFromBreakdown(input.scoreBreakdown)
  if (!input.modal15 && aiWinRank === null && trainingBonus === null) return undefined
  const coldAxes = extractColdAxes(input)
  const hotCount = typeof input.modal15?.hotCount === "number" && Number.isFinite(input.modal15.hotCount) ? input.modal15.hotCount : 0
  const courseHotCount = extractCourseHotCount(input)
  const hasTreasureFilter = Boolean(
    input.pedigreeTurf?.isSpecial ||
      (input.cushionPedigree?.isCushionPedigreeGood && !input.cushionPedigree?.isCushionMine) ||
      input.firstTimeTreasure?.baseQualified ||
      input.firstTimeTreasure?.hasFirstTimeJockeyMatch
  )
  return {
    coldAxes,
    hotCount,
    courseHotCount,
    hasTreasureFilter,
    ...(aiWinRank !== null ? { aiWinRank } : {}),
    ...(trainingBonus !== null ? { trainingBonus } : {}),
  }
}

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

/** 全オッズ帯での地雷帯（注意3軸以上）：印から外す側（コース100%超え2軸以上は免除）。 */
export function isRecoveryMarkExclude(hitCount: number, ctx?: CautionRescueContext) {
  if (isCourseHotCautionExempt(ctx)) return false
  return hitCount >= RECOVERY_EXCLUDE_HITS
}

/** 注意2軸以上は◎にしない（ただし完全地雷を除き、コース2軸+・AI勝率1〜2位・調教+2/+4による救済該当馬は◎○候補へ復帰）。 */
export function isRecoveryHonmeiBlock(hitCount: number, ctx?: CautionRescueContext) {
  if (isCourseHotCautionExempt(ctx)) return false
  if (hitCount >= COMPLETE_MINEFIELD_COLD_HITS) return true
  if (isDangerPopularRescuedByEvidence(ctx)) return false
  return hitCount >= RECOVERY_BADGE_HITS
}

/** 単勝1.5〜9.9倍の人気帯判定（オッズ未確定時のみ1〜3番人気で代替）。 */
export function isPopularOddsZone(winOdds?: number | null, popularity?: number | null) {
  if (typeof winOdds === "number" && Number.isFinite(winOdds) && winOdds > 0) {
    return winOdds >= 1.5 && winOdds <= 9.9
  }
  return typeof popularity === "number" && Number.isFinite(popularity) && popularity >= 1 && popularity <= 3
}

/**
 * 人気馬（単勝1.5〜9.9倍）× 注意2軸の条件付き救済判定（OOS複勝83.0%・単勝78.2%）。
 * 以下のすべてを満たす場合のみ危険人気馬除外を解除し、○・▲・△や買い目相手軸に残せる（◎は引き続きブロック）：
 * ・注意がちょうど2軸（3軸以上は絶対に救済しない）
 * ・騎手枠脚質危険に該当しない
 * ・HAZARD_WORST_AXES（危険ワースト5軸）を1つも含まない
 * ・狙い目(+3点)3軸以上 または 3大お宝フィルターいずれか点灯
 */
export function isPopularCaution2Rescued(
  hitCount: number,
  jockeyGateDanger: boolean,
  winOdds?: number | null,
  popularity?: number | null,
  ctx?: CautionRescueContext
): boolean {
  if (isCourseHotCautionExempt(ctx)) return false
  if (hitCount !== MODAL15_DANGER_POP_COLD_HITS) return false
  if (jockeyGateDanger) return false
  if (!isPopularOddsZone(winOdds, popularity)) return false
  if (!ctx || !Array.isArray(ctx.coldAxes)) return false
  if (hasHazardWorstAxis(ctx.coldAxes)) return false
  const hotOk = typeof ctx.hotCount === "number" && Number.isFinite(ctx.hotCount) && ctx.hotCount >= MODAL15_HOT_BADGE_HITS
  return hotOk || Boolean(ctx.hasTreasureFilter)
}

/**
 * 穴馬（単勝10.0〜99.9倍）× 注意2軸の救済判定（OOS単勝95.7%〜124.7%）。
 * 以下のいずれかに合致する場合は単勝100%超えゾーンおよび乾坤一擲の候補として救済する：
 * ・EV 100%〜119% の穴馬（OOS単勝124.7%・複勝87.2%）
 * ・芝厳選血統6軸特注（+6点以上・血統注意0）点灯
 * ・芝 × 騎手得意×初条件（+3点一致）点灯
 */
export function isHoleCaution2Rescued(input: {
  coldCount: number
  jockeyGateDanger?: boolean
  winOdds: number
  surface?: string
  ev?: number | null
  pedigreeTurfSpecial?: boolean
  firstTimeJockeyHot?: boolean
}): boolean {
  if (input.coldCount !== MODAL15_DANGER_POP_COLD_HITS) return false
  if (input.jockeyGateDanger) return false
  if (!Number.isFinite(input.winOdds) || input.winOdds < 10 || input.winOdds >= 100) return false
  const evOk = typeof input.ev === "number" && Number.isFinite(input.ev) && input.ev >= 100 && input.ev < 120
  const pedOk = Boolean(input.pedigreeTurfSpecial)
  const firstTimeTurfOk = input.surface === "芝" && Boolean(input.firstTimeJockeyHot)
  return evOk || pedOk || firstTimeTurfOk
}

/**
 * ダート穴馬（単勝10.0〜99.9倍）× 注意3軸以上の唯一例外許容判定（OOS単勝139.3%〜141.3%・複勝89.1%〜89.3%）。
 * 「ダート × 単勝10.0〜99.9倍 × EV 100%〜149%」の場合のみ乾坤一擲（ルートC）の一発穴候補として許容し、
 * それ以外の注意3軸以上（芝全馬・人気馬・ダートEV100%未満/EV150%以上/単勝100倍以上）は完全除外する。
 */
export function isDirtHoleCaution3RouteCException(input: {
  coldCount: number
  jockeyGateDanger?: boolean
  surface?: string
  winOdds: number
  ev?: number | null
}): boolean {
  if (input.coldCount < MODAL15_MINEFIELD_COLD_HITS) return false
  if (input.jockeyGateDanger) return false
  if (input.surface !== "ダート") return false
  if (!Number.isFinite(input.winOdds) || input.winOdds < 10 || input.winOdds >= 100) return false
  return typeof input.ev === "number" && Number.isFinite(input.ev) && input.ev >= 100 && input.ev < 150
}

/** 救済条件（AI勝率1〜2位・調教+2/+4・コース2軸+）適用前の危険人気馬ベース判定。 */
export function isDangerPopularBase(
  popularity: number,
  hitCount: number,
  jockeyGateDanger: boolean,
  winOdds?: number | null,
  ctx?: CautionRescueContext
): boolean {
  if (!isPopularOddsZone(winOdds, popularity)) return false
  if (jockeyGateDanger) return true
  if (hitCount >= MODAL15_MINEFIELD_COLD_HITS) return true
  if (hitCount >= MODAL15_DANGER_POP_COLD_HITS) {
    return !isPopularCaution2Rescued(hitCount, jockeyGateDanger, winOdds, popularity, ctx)
  }
  return false
}

/** (a) 危険人気馬：単勝1.5〜9.9倍（またはオッズ未確定時1〜3番人気）で、注意3軸以上・騎手枠脚質危険・または未救済の注意2軸。ただし完全地雷（注意4軸以上・免除なし）を除き、AI勝率1〜2位・調教加点(+2/+4)・コース2軸+100%超のいずれかに該当する場合は救済する。 */
export function isDangerPopularHorse(
  popularity: number,
  hitCount: number,
  jockeyGateDanger: boolean,
  winOdds?: number | null,
  ctx?: CautionRescueContext
) {
  if (!isPopularOddsZone(winOdds, popularity)) return false
  if (isCourseHotCautionExempt(ctx)) return false
  if (hitCount >= COMPLETE_MINEFIELD_COLD_HITS) return true
  if (isDangerPopularRescuedByEvidence(ctx)) return false
  if (jockeyGateDanger) return true
  if (hitCount >= MODAL15_MINEFIELD_COLD_HITS) return true
  if (hitCount >= MODAL15_DANGER_POP_COLD_HITS) {
    return !isPopularCaution2Rescued(hitCount, jockeyGateDanger, winOdds, popularity, ctx)
  }
  return false
}

/** (b) 地雷注意帯：単勝10倍以上を含む全オッズ帯で、モーダル15軸の注意が3軸以上（コース100%超え2軸以上は免除）。 */
export function isModalMinefield(hitCount: number, ctx?: CautionRescueContext) {
  if (isCourseHotCautionExempt(ctx)) return false
  return hitCount >= MODAL15_MINEFIELD_COLD_HITS
}

/** (c) 狙い目集約バッジ：モーダル15軸の狙い目が3軸以上 かつ 注意が0〜1軸。 */
export function isModalHotCluster(hotCount: number, coldCount: number) {
  return hotCount >= MODAL15_HOT_BADGE_HITS && coldCount <= MODAL15_HOT_BADGE_MAX_COLD
}

/**
 * ◎・○・▲除外および買い目混入ガード用の統一危険判定。
 * ・ピンポイントコース5軸の100%超え（狙い目）が2軸以上ある馬は注意・危険判定を完全免除（パターンC）
 * ・実測の騎手枠脚質危険
 * ・モーダル15軸の注意3軸以上（全オッズ帯の地雷帯・人気馬は無条件除外）
 * ・単勝1.5〜9.9倍（またはオッズ未指定・未確定）かつ 救済条件未達の注意2軸（危険人気馬）
 */
export function isRecoveryOrMeasuredDanger(
  hitCount: number,
  jockeyGateDanger: boolean,
  winOdds?: number | null,
  ctx?: CautionRescueContext
) {
  if (isCourseHotCautionExempt(ctx)) return false
  if (hitCount >= COMPLETE_MINEFIELD_COLD_HITS) return true
  const isKnownPopular = typeof winOdds === "number" && Number.isFinite(winOdds) && winOdds >= 1.5 && winOdds <= 9.9
  if (isKnownPopular && isDangerPopularRescuedByEvidence(ctx)) {
    return false
  }
  if (jockeyGateDanger) return true
  if (hitCount >= MODAL15_MINEFIELD_COLD_HITS) return true
  const inPopularOrUnknown =
    winOdds === undefined || winOdds === null || !Number.isFinite(winOdds) || winOdds <= 0 || isKnownPopular
  if (!inPopularOrUnknown) return false
  if (hitCount >= MODAL15_DANGER_POP_COLD_HITS) {
    if (isKnownPopular && isPopularCaution2Rescued(hitCount, jockeyGateDanger, winOdds, undefined, ctx)) {
      return false
    }
    return true
  }
  return false
}

export function formatModalDangerPopularBadge(coldCount: number, jockeyGateDanger: boolean) {
  if (coldCount >= MODAL15_DANGER_POP_COLD_HITS) return `危険人気馬（注意${coldCount}軸）`
  if (jockeyGateDanger) return "危険人気馬（騎手枠脚質危険）"
  return ""
}

export function formatModalCaution2RescuedBadge() {
  return "注意2軸（相手まで）"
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

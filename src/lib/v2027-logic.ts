// [LOCKED CORE LOGIC] AIスコア・印・判定・買い目・集計・ロック処理の心臓部。UI修正時の変更厳禁。
import type { AiHorsePredictionRecord } from "@/lib/ai-prediction-types"
import type { Surface, TrackCondition } from "@/lib/types"
import type { UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

/**
 * 2027年新ロジック（統合最終案）の中核定義。
 * 過去5年間実測（16,664R・全20テーマ）および12/26-27実測検証（回収率136.1%）で確定した
 * 加点11項目・減点10項目・最終見送りゲート・最強3連系フォーメーションを一本化管理する。
 */

export const V2027_TRIO_MAX_EST_ODDS = 100.0
export const V2027_TRIO_MIN_GOOD_FIELD_SIZE = 12
export const V2027_TRIFECTA_MAX_POINTS = 6
export const V2027_TRIO_F3_MAX_POINTS = 7
export const V2027_TRIO_BOX5_MAX_POINTS = 10
export const V2027_TRIO_DIRT_BAD_GOLD_MAX_POINTS = 7
export const V2027_EXACTA_BOTH_FAV_MIN_SCORE = 65
export const V2027_KENKON_TRIO_MAX_POINTS = 12
export const V2027_KENKON_MIN_FIELD_SIZE = 14
export const V2027_KENKON_MIN_FAV1_ODDS = 3.5

const FILLY_KIGO_CODES = new Set(["020", "023", "024", "A20", "A23", "A24", "N21", "N24"])
const SMALL_TURF_VENUES = new Set(["中山", "福島", "小倉", "函館", "札幌"])
export const LOCAL_SIX_VENUES = new Set(["札幌", "函館", "福島", "新潟", "中京", "小倉"])

export type V2027AdjustItem = {
  label: string
  points: number
  kind: "plus" | "minus"
}

export type V2027PitMeta = {
  prevSurface?: Surface | null
  prevRpci?: number | null
  prevCorner4?: number | null
  prevFieldSize?: number | null
  prevLast3fRank?: number | null
  daysSincePrev?: number | null
  isClassUpgrade?: boolean
  isFirst3yoVsOlder?: boolean
  isMixedRace?: boolean
  kigoCode?: string | null
  meetingDay?: number | null
  strengthBadgeCount?: number
}

export type V2027EvaluationSummary = {
  baseScore: number
  delta: number
  finalScore: number
  items: V2027AdjustItem[]
  isBadGoingGoldenCombo: boolean
  isNotLayoff: boolean
  isSlowCloserTreasure: boolean
  hasCorner4Treasure: boolean
  hasPrevAgari1FrontLoss: boolean
  hasExtremeGateBias: boolean
  hasFirst3yoVsOlder: boolean
  hasAnyNewFactor100: boolean
  isTreasureHole3rdCol: boolean
  isTurfHeavyFullPass: boolean
}

/**
 * 過去5年実測100%超え・4角通過順のお宝4条件を判定する。
 * お宝加点および前走二桁着順減点の免除対象として共通利用する。
 */
export function resolveCorner4Treasure(args: {
  race: Pick<UpcomingRace, "venue" | "surface" | "distance">
  horse: Pick<UpcomingHorse, "gate" | "prevFinish" | "prevMarginSec"> &
    Partial<Pick<UpcomingHorse, "distanceChange" | "prevDistance" | "prevSurface" | "prevCorner4" | "prevFieldSize">>
  meta?: Pick<V2027PitMeta, "prevSurface" | "prevCorner4" | "prevFieldSize"> | null
}): { hit: boolean; items: V2027AdjustItem[] } {
  const { race, horse, meta } = args
  const items: V2027AdjustItem[] = []
  const sf = race.surface
  if (sf !== "芝" && sf !== "ダート") return { hit: false, items }

  const pC4 = meta?.prevCorner4 ?? horse.prevCorner4 ?? null
  const pFs = meta?.prevFieldSize ?? horse.prevFieldSize ?? null
  const pFin = horse.prevFinish
  const pMargin = horse.prevMarginSec
  const pSurf = meta?.prevSurface ?? horse.prevSurface ?? null
  const gate = horse.gate
  const isDistShorten =
    horse.distanceChange === "距離短縮" ||
    (typeof horse.prevDistance === "number" && Number.isFinite(horse.prevDistance) && horse.prevDistance > race.distance)

  if (typeof pC4 !== "number" || !Number.isFinite(pC4) || pC4 <= 0) {
    return { hit: false, items }
  }

  const isBackC4 = pC4 >= 10 || (typeof pFs === "number" && Number.isFinite(pFs) && pFs > 0 && pC4 > pFs * 0.7)
  const isCloseLoss4to9 =
    pFin !== null &&
    Number.isFinite(pFin) &&
    pFin >= 4 &&
    pFin <= 9 &&
    pMargin !== null &&
    Number.isFinite(pMargin) &&
    pMargin >= 0 &&
    pMargin <= 0.3

  // 1. 前走4角後方(10番手以下または頭数0.7倍超) × 前走着差0.3秒以内(4〜9着) × ダート × 距離短縮
  if (isBackC4 && isCloseLoss4to9 && sf === "ダート" && isDistShorten) {
    items.push({ label: "4角後方惜敗×ダート距離短縮", points: 5, kind: "plus" })
  }
  // 2. 前走4角2〜3番手 × 前走着差0.3秒以内(4〜9着) × ダート × 距離短縮
  if (pC4 >= 2 && pC4 <= 3 && isCloseLoss4to9 && sf === "ダート" && isDistShorten) {
    items.push({ label: "4角好位惜敗×ダート距離短縮", points: 5, kind: "plus" })
  }
  // 3. 前走4角後方(12番手以下) × 前走6着以下 × 外枠(7〜8枠) × 芝→ダート替わり
  if (pC4 >= 12 && pFin !== null && pFin >= 6 && (gate === 7 || gate === 8) && pSurf === "芝" && sf === "ダート") {
    items.push({ label: "4角後方大敗×外枠×芝→ダート替わり", points: 5, kind: "plus" })
  }
  // 4. 前走4角後方(12番手以下) × 前走6着以下 × 内枠(1〜2枠) × 芝小回り
  if (pC4 >= 12 && pFin !== null && pFin >= 6 && (gate === 1 || gate === 2) && sf === "芝" && SMALL_TURF_VENUES.has(race.venue)) {
    items.push({ label: "4角後方大敗×内枠×芝小回り", points: 4, kind: "plus" })
  }

  return { hit: items.length > 0, items }
}

export function isBadTrackCondition(going: TrackCondition | string | null | undefined): boolean {
  return going === "稍重" || going === "重" || going === "不良"
}

export function isHeavyTrackCondition(going: TrackCondition | string | null | undefined): boolean {
  return going === "重" || going === "不良"
}

export function isTurfHeavyFullPassRace(
  race: Pick<UpcomingRace, "surface" | "trackCondition">
): boolean {
  return race.surface === "芝" && isHeavyTrackCondition(race.trackCondition)
}

export function parseRaceMonth(meetingDate: string | null | undefined): number | null {
  if (!meetingDate || meetingDate.length < 7) return null
  const m = Number(meetingDate.slice(5, 7))
  return Number.isInteger(m) && m >= 1 && m <= 12 ? m : null
}

export function inferRaceClassLevel(raceClass: string | null | undefined): number | null {
  const s = String(raceClass ?? "").trim()
  if (!s) return null
  if (/新馬/.test(s)) return 0
  if (/未勝利/.test(s)) return 1
  if (/1勝|500万/.test(s)) return 2
  if (/2勝|1000万/.test(s)) return 3
  if (/3勝|1600万/.test(s)) return 4
  if (/オープン|OP|リステッド|\(L\)/.test(s)) return 5
  if (/G1|G2|G3|Ｇ１|Ｇ２|Ｇ３|重賞/.test(s)) return 6
  return null
}

export function inferIsMixedRace(
  race: Pick<UpcomingRace, "horses" | "raceCondition" | "raceName">,
  kigoCode?: string | null
): boolean {
  const code = String(kigoCode ?? "").trim()
  if (code) return !FILLY_KIGO_CODES.has(code)
  const active = race.horses.filter((h) => !h.scratched)
  if (active.length > 0 && active.some((h) => h.sex === "牡" || h.sex === "セン")) {
    return true
  }
  const text = `${race.raceName ?? ""} ${race.raceCondition ?? ""}`
  if (/牝/.test(text) && !/牡/.test(text)) return false
  return active.length > 0 ? !active.every((h) => h.sex === "牝") : true
}

function resolveDaysSincePrev(horse: Pick<UpcomingHorse, "interval">, metaDays?: number | null): number | null {
  if (typeof metaDays === "number" && Number.isFinite(metaDays) && metaDays >= 0) {
    return metaDays
  }
  switch (horse.interval) {
    case "連闘":
      return 7
    case "中1週":
      return 14
    case "中2週":
      return 21
    case "中3週":
      return 28
    case "休み明け":
      return 70
    default:
      return null
  }
}

function clampScore(v: number): number {
  return Math.max(0, Math.min(100, Math.round(v)))
}

/**
 * 2027統合最終案の一本化スコア加減点（加点11項目・減点10項目のスコア層）。
 * 必ず印確定前（card.ts）の1箇所だけで呼び出し、買い目側で再計算・逆転させない。
 */
export function resolveV2027ScoreAdjustment(args: {
  race: Pick<
    UpcomingRace,
    "venue" | "surface" | "distance" | "trackCondition" | "cushionValue" | "meetingDate" | "horses" | "raceCondition" | "raceName" | "kigoCode"
  > & { cushion?: number | null; meetingDay?: number | null }
  horse: Pick<
    UpcomingHorse,
    | "gate"
    | "number"
    | "sex"
    | "popularity"
    | "winOdds"
    | "prevFinish"
    | "prevMarginSec"
    | "prevPci"
    | "prevSurface"
    | "runningStyle"
    | "interval"
    | "bestCourseTimeSec"
    | "bestCourseGoing"
  > &
    Partial<Pick<UpcomingHorse, "age" | "distanceChange" | "prevDistance" | "prevCorner4" | "prevFieldSize" | "prevLast3fRank">>
  baseScore: number
  ai: AiHorsePredictionRecord | null
  beatsBaseline: boolean
  isTopJockeyAxisBoost: boolean
  hotCount: number
  coldCount: number
  strengthCount: number
  prevRunningStyle?: string | null
  horsePci?: number | null
  meta?: V2027PitMeta | null
}): V2027EvaluationSummary {
  const { race, horse, baseScore, ai, beatsBaseline, isTopJockeyAxisBoost, hotCount, coldCount, strengthCount } = args
  const sf = race.surface
  const isFlat = sf === "芝" || sf === "ダート"
  const isBad = isBadTrackCondition(race.trackCondition)
  const isHeavy = isHeavyTrackCondition(race.trackCondition)
  const isTurfHeavyFullPass = isTurfHeavyFullPassRace(race)
  const meta = args.meta ?? {}
  const daysVal = resolveDaysSincePrev(horse, meta.daysSincePrev)
  const isNotLayoff = !(daysVal !== null && daysVal >= 60)

  if (!isFlat) {
    return {
      baseScore,
      delta: 0,
      finalScore: clampScore(baseScore),
      items: [],
      isBadGoingGoldenCombo: false,
      isNotLayoff,
      isSlowCloserTreasure: false,
      hasCorner4Treasure: false,
      hasPrevAgari1FrontLoss: false,
      hasExtremeGateBias: false,
      hasFirst3yoVsOlder: false,
      hasAnyNewFactor100: false,
      isTreasureHole3rdCol: false,
      isTurfHeavyFullPass: false,
    }
  }

  const items: V2027AdjustItem[] = []
  const addPlus = (label: string, points: number) => items.push({ label, points, kind: "plus" })
  const addMinus = (label: string, points: number) => items.push({ label, points, kind: "minus" })

  const prevStyle = String(args.prevRunningStyle ?? horse.runningStyle ?? "")
  const isFront = prevStyle === "逃げ" || prevStyle === "先行"
  const isCloser = prevStyle === "差し" || prevStyle === "追込"
  const bestGoing = horse.bestCourseGoing
  const beatsGood = beatsBaseline && bestGoing === "良"
  const beatsBad = beatsBaseline && bestGoing !== null && bestGoing !== "良"
  const pciVal =
    typeof args.horsePci === "number" && Number.isFinite(args.horsePci)
      ? args.horsePci
      : typeof horse.prevPci === "number" && Number.isFinite(horse.prevPci)
        ? horse.prevPci
        : null
  const pciOk = pciVal !== null && pciVal > 15.0 && pciVal <= 53.0
  const evPct =
    ai && typeof ai.expectedRoi === "number" && Number.isFinite(ai.expectedRoi)
      ? ai.expectedRoi * 100
      : ai && Number.isFinite(ai.aiWinProb) && ai.aiWinProb > 0 && horse.winOdds > 0
        ? ai.aiWinProb * horse.winOdds * 100
        : null
  const pop = horse.popularity
  const gate = horse.gate
  const month = parseRaceMonth(race.meetingDate)
  const isMixed = typeof meta.isMixedRace === "boolean" ? meta.isMixedRace : inferIsMixedRace(race, meta.kigoCode ?? race.kigoCode)
  const isClassUpgrade = Boolean(meta.isClassUpgrade)
  const rawCush = race.cushionValue ?? race.cushion ?? null
  const cush = typeof rawCush === "number" && Number.isFinite(rawCush) ? rawCush : null

  // === PLUS RULES (全11項目) ===
  // 1. コース枠順特化
  if (race.venue === "阪神" && sf === "ダート" && race.distance === 1400 && (gate === 7 || gate === 8)) {
    addPlus("阪神ダ1400m外枠(7-8枠)", 4)
  } else if (race.venue === "中山" && sf === "ダート" && race.distance === 1200 && (gate === 7 || gate === 8)) {
    addPlus("中山ダ1200m外枠(7-8枠)", 2)
  } else if (race.venue === "東京" && sf === "ダート" && race.distance === 1600 && (gate === 7 || gate === 8) && isFront) {
    addPlus("東京ダ1600m外枠先行", 4)
  }

  // 2. 前走スロー後方脚余し
  const pSurf = meta.prevSurface ?? horse.prevSurface ?? null
  const pRpci = meta.prevRpci ?? null
  const pC4 = meta.prevCorner4 ?? null
  const pFs = meta.prevFieldSize ?? null
  const pFin = horse.prevFinish
  const pMargin = horse.prevMarginSec
  const isBack4th =
    typeof pC4 === "number" && Number.isFinite(pC4) && typeof pFs === "number" && Number.isFinite(pFs) && pFs > 0
      ? pC4 > pFs * 0.6
      : pC4 === null && isCloser
  const isSlowCloserTreasure = Boolean(
    sf === "芝" &&
      pSurf === "芝" &&
      typeof pRpci === "number" &&
      Number.isFinite(pRpci) &&
      pRpci >= 53.0 &&
      isBack4th &&
      pFin !== null &&
      pFin >= 4 &&
      pFin <= 9 &&
      pMargin !== null &&
      Number.isFinite(pMargin) &&
      pMargin <= 0.6
  )
  if (isSlowCloserTreasure) {
    addPlus("芝前走スロー後方脚余し", 5)
  }

  // 3. 夏場混合戦芝牝馬（6-8月）
  if (month !== null && month >= 6 && month <= 8 && isMixed && horse.sex === "牝" && sf === "芝") {
    addPlus("夏場混合戦芝牝馬", 4)
  }

  // 4. ダート道悪×良馬場記録基準タイム超え
  if (sf === "ダート" && isBad && beatsGood) {
    addPlus(isHeavy ? "ダート重不良×良基準タイム超" : "ダート稍重×良基準タイム超", isHeavy ? 6 : 4)
  }

  // 5. 芝道悪×基準タイム超え×前走逃げ先行
  if (sf === "芝" && isBad && beatsBaseline && isFront) {
    addPlus("芝道悪×基準タイム超×先行", 5)
  }

  // 6. 芝道悪×馬個別PCI標準・持続型(<=53.0)×前走逃げ先行
  if (sf === "芝" && isBad && pciOk && isFront) {
    addPlus("芝道悪×PCI持続標準×先行", 3)
  }

  // 7. 道悪×トップ騎手乗替バッジ
  if (isBad && isTopJockeyAxisBoost) {
    addPlus(isHeavy ? "重不良×トップ騎手乗替" : "稍重×トップ騎手乗替", isHeavy ? 5 : 4)
  }

  // 8. 道悪バッジ特化
  if (sf === "ダート" && isBad && strengthCount >= 3 && coldCount <= 1) {
    addPlus("ダート道悪×実力3+注意0-1", 3)
  }
  if (sf === "芝" && isBad && hotCount >= 4 && strengthCount === 0) {
    addPlus("芝道悪×狙い目4+実力0", 4)
  }
  if (sf === "芝" && isBad && coldCount >= 3) {
    addPlus("芝道悪×注意3+減点解除", 4)
  }

  // 9. 道悪中穴EVゾーン
  if (sf === "ダート" && isHeavy && evPct !== null && evPct >= 100 && pop >= 7 && pop <= 9) {
    addPlus("ダート重不良×EV100+中穴", 4)
  }
  if (sf === "芝" && isBad && evPct !== null && evPct >= 80 && evPct < 100 && pop >= 4 && pop <= 6) {
    addPlus("芝道悪×EV80-99中穴", 4)
  }

  // 10. 硬め芝クッション値(>=10.0)×前走逃げ先行
  if (sf === "芝" && cush !== null && cush >= 10.0 && isFront) {
    const isOuter = gate === 7 || gate === 8
    addPlus(isOuter ? "硬芝クッション10+×外枠先行" : "硬芝クッション10+×先行", isOuter ? 5 : 3)
  }

  // 11. 道悪黄金コンボ＆芝道悪80+昇級初戦
  const goldCnt =
    (isFront ? 1 : 0) + (isTopJockeyAxisBoost ? 1 : 0) + (beatsGood ? 1 : 0) + (baseScore >= 80 ? 1 : 0)
  let isBadGoingGoldenCombo = false
  if (
    isBad &&
    (goldCnt >= 3 ||
      (sf === "芝" && isFront && pciOk && (baseScore >= 80 || isTopJockeyAxisBoost || beatsGood)) ||
      (sf === "ダート" && beatsGood && (isFront || baseScore >= 80 || isTopJockeyAxisBoost)))
  ) {
    isBadGoingGoldenCombo = true
    addPlus("道悪黄金コンボ", 6)
  }
  if (sf === "芝" && isBad && baseScore >= 80 && isClassUpgrade) {
    isBadGoingGoldenCombo = true
    addPlus("芝道悪×80点以上×昇級初戦", 5)
  }

  // 12. 過去5年実測100%超え・4角通過順お宝4条件
  const corner4Treasure = resolveCorner4Treasure({ race, horse, meta })
  for (const c4Item of corner4Treasure.items) {
    addPlus(c4Item.label, c4Item.points)
  }

  // 13. 3歳馬の古馬混合戦初挑戦（単勝104.1%）
  const raceCondText = `${race.raceCondition ?? ""} ${race.raceName ?? ""}`
  const hasOlderHorseInRace =
    /3歳以上|3歳上|３歳以上|３歳上/.test(raceCondText) ||
    race.horses.some((h) => !h.scratched && Number.isFinite(h.age) && h.age >= 4)
  const hasFirst3yoVsOlder = Boolean(horse.age === 3 && hasOlderHorseInRace && meta.isFirst3yoVsOlder === true)
  if (hasFirst3yoVsOlder) {
    addPlus("3歳馬・古馬混合戦初挑戦", 3)
  }

  // 14. 前走上がり3F 1位 × 前走逃げ先行4着以下（単勝138.1%）
  const pLast3fRank = meta.prevLast3fRank ?? horse.prevLast3fRank ?? null
  const hasPrevAgari1FrontLoss = Boolean(pLast3fRank === 1 && isFront && pFin !== null && pFin >= 4)
  if (hasPrevAgari1FrontLoss) {
    addPlus("前走上がり1位×逃げ先行4着以下", 5)
  }

  // 15. 極端枠順バイアス（開催後半内枠 ／ 開幕週東京芝短距離内枠 ／ 開幕週京都芝マイル外枠）
  let hasExtremeGateBias = false
  const mDay =
    typeof meta.meetingDay === "number" && Number.isFinite(meta.meetingDay)
      ? meta.meetingDay
      : typeof race.meetingDay === "number" && Number.isFinite(race.meetingDay)
        ? race.meetingDay
        : null
  if (mDay !== null && sf === "芝") {
    if (
      mDay >= 5 &&
      (gate === 1 || gate === 2) &&
      ((race.venue === "新潟" && race.distance >= 2000) ||
        (race.venue === "札幌" && race.distance >= 2000) ||
        (race.venue === "小倉" && race.distance >= 1600 && race.distance <= 1800))
    ) {
      hasExtremeGateBias = true
      addPlus("開催後半×内枠有利コース", 4)
    } else if (mDay >= 1 && mDay <= 2 && (gate === 1 || gate === 2) && race.venue === "東京" && race.distance <= 1400) {
      hasExtremeGateBias = true
      addPlus("開幕週×東京芝1400m以下内枠", 4)
    } else if (
      mDay >= 1 &&
      mDay <= 2 &&
      (gate === 7 || gate === 8) &&
      race.venue === "京都" &&
      race.distance >= 1600 &&
      race.distance <= 1800
    ) {
      hasExtremeGateBias = true
      addPlus("開幕週×京都芝1600-1800m外枠", 4)
    }
  }

  // === MINUS RULES (スコア層) ===
  // 3. 季節別混合戦牝馬割引（冬12-2月: 芝-3/ダ-4、春3-5月: 芝-2/ダ-2、秋9-11月: ダ-2）
  if (month !== null && isMixed && horse.sex === "牝") {
    if (month === 12 || month === 1 || month === 2) {
      addMinus(sf === "芝" ? "冬場混合戦芝牝馬割引" : "冬場混合戦ダート牝馬割引", sf === "芝" ? -3 : -4)
    } else if (month >= 3 && month <= 5) {
      addMinus(sf === "芝" ? "春場混合戦芝牝馬割引" : "春場混合戦ダート牝馬割引", -2)
    } else if (month >= 9 && month <= 11 && sf === "ダート") {
      addMinus("秋場混合戦ダート牝馬割引", -2)
    }
  }

  // 4. ダート道悪×道悪記録の基準タイム超え割引
  if (sf === "ダート" && isBad && beatsBad) {
    addMinus(isHeavy ? "ダート重不良×道悪記録基準超割引" : "ダート稍重×道悪記録基準超割引", isHeavy ? -5 : -3)
  }

  // 5. 地雷組み合わせ減点
  if (sf === "芝" && isBad && strengthCount >= 2 && coldCount === 1) {
    addMinus("芝道悪×実力2+注意1地雷", -4)
  }
  if (sf === "ダート" && isBad && hotCount >= 2 && hotCount <= 3 && strengthCount === 0 && coldCount <= 1) {
    addMinus("ダート道悪×狙2-3実力0地雷", -5)
  }
  if (sf === "ダート" && isBad && evPct !== null && evPct >= 100 && pop >= 4 && pop <= 6) {
    addMinus("ダート道悪×EV100+4-6人気地雷", -4)
  }
  if (sf === "芝" && cush !== null && cush <= 8.9 && isCloser && (gate === 4 || gate === 5 || gate === 6)) {
    addMinus("軟芝クッション8.9以下×差し中枠", -4)
  }

  // 6. ダート重不良×連闘-中2週(<=24日)
  if (sf === "ダート" && isHeavy && daysVal !== null && daysVal <= 24) {
    addMinus("ダート重不良×詰ローテ割引", -4)
  }

  // 7. ダート道悪×昇級初戦（80点以上も対象）
  if (sf === "ダート" && isBad && isClassUpgrade) {
    addMinus("ダート道悪×昇級初戦割引", -5)
  }

  // 8. ダート道悪×中8週以上(>=60日・非80点以上)
  if (sf === "ダート" && isBad && daysVal !== null && daysVal >= 60 && baseScore < 80) {
    addMinus("ダート道悪×休養明け割引", -3)
  }

  const delta = items.reduce((sum, item) => sum + item.points, 0)
  const finalScore = clampScore(baseScore + delta)
  const isTreasureHole3rdCol = Boolean(
    isSlowCloserTreasure || corner4Treasure.hit || (finalScore >= 70 && finalScore <= 79 && pop >= 7)
  )

  const hasAnyNewFactor100 = Boolean(
    corner4Treasure.hit || hasPrevAgari1FrontLoss || hasExtremeGateBias || hasFirst3yoVsOlder
  )

  return {
    baseScore,
    delta,
    finalScore,
    items,
    isBadGoingGoldenCombo,
    isNotLayoff,
    isSlowCloserTreasure,
    hasCorner4Treasure: corner4Treasure.hit,
    hasPrevAgari1FrontLoss,
    hasExtremeGateBias,
    hasFirst3yoVsOlder,
    hasAnyNewFactor100,
    isTreasureHole3rdCol,
    isTurfHeavyFullPass,
  }
}

/**
 * 単勝オッズからHarville正規化勝率マップを生成する（3連複オッズ100倍未満カット用）。
 */
export function buildHarvilleWinProbs(
  horses: readonly Pick<UpcomingHorse, "number" | "winOdds" | "popularity" | "scratched">[]
): Map<number, number> {
  const raw = new Map<number, number>()
  let total = 0
  for (const h of horses) {
    if (h.scratched || h.number <= 0) continue
    const odds = h.winOdds
    const w =
      typeof odds === "number" && Number.isFinite(odds) && odds > 0
        ? 1 / odds
        : 1 / Math.max(150, Math.max(1, h.popularity || 14) * 18)
    raw.set(h.number, w)
    total += w
  }
  const out = new Map<number, number>()
  const n = Math.max(1, raw.size)
  for (const [num, w] of raw) {
    out.set(num, total > 0 ? w / total : 1 / n)
  }
  return out
}

/**
 * Harville法による3連複の事前推定オッズ（控除率25%想定：0.75 / P）。
 */
export function estimateTrioOddsHarville(nums: readonly [number, number, number], probs: Map<number, number>): number {
  const [a, b, c] = nums
  const pa = probs.get(a) ?? 1e-4
  const pb = probs.get(b) ?? 1e-4
  const pc = probs.get(c) ?? 1e-4
  const p =
    pa * (pb / Math.max(1 - pa, 1e-6)) * (pc / Math.max(1 - pa - pb, 1e-6)) +
    pa * (pc / Math.max(1 - pa, 1e-6)) * (pb / Math.max(1 - pa - pc, 1e-6)) +
    pb * (pa / Math.max(1 - pb, 1e-6)) * (pc / Math.max(1 - pb - pa, 1e-6)) +
    pb * (pc / Math.max(1 - pb, 1e-6)) * (pa / Math.max(1 - pb - pc, 1e-6)) +
    pc * (pa / Math.max(1 - pc, 1e-6)) * (pb / Math.max(1 - pc - pa, 1e-6)) +
    pc * (pb / Math.max(1 - pc, 1e-6)) * (pa / Math.max(1 - pc - pb, 1e-6))
  return 0.75 / Math.max(p, 1e-9)
}

export type V2027TrioMode = "pass" | "good_f3" | "good_box5" | "dirt_bad_gold7"

export function resolveV2027TrioMode(args: {
  surface: Surface
  trackCondition: TrackCondition | string
  fieldSize: number
  top1Score: number
  gap12: number
  hasDirtBadGoldenNonLayoff: boolean
}): { mode: V2027TrioMode; reason: string } {
  const { surface, trackCondition, fieldSize, top1Score, gap12, hasDirtBadGoldenNonLayoff } = args
  if (surface !== "芝" && surface !== "ダート") {
    return { mode: "pass", reason: "障害・対象外のため3連複見送り" }
  }
  if (fieldSize < 8) {
    return { mode: "pass", reason: "少頭数（7頭以下）のため3連複見送り" }
  }
  const isBad = isBadTrackCondition(trackCondition)
  if (isBad) {
    if (surface === "ダート" && hasDirtBadGoldenNonLayoff) {
      return { mode: "dirt_bad_gold7", reason: "ダート道悪・黄金コンボ軸3連複（最大7点・100倍未満）" }
    }
    return { mode: "pass", reason: "道悪条件（黄金コンボ例外非該当）のため3連複見送り" }
  }
  if (fieldSize < V2027_TRIO_MIN_GOOD_FIELD_SIZE) {
    return { mode: "pass", reason: "良馬場少頭数（11頭以下）のため3連複見送り" }
  }
  if (top1Score >= 75 && top1Score <= 79 && fieldSize >= 15) {
    return { mode: "pass", reason: "良馬場75-79点×多頭数（15頭以上）のため3連複見送り" }
  }
  if (top1Score >= 80 && top1Score <= 84 && gap12 < 3) {
    return { mode: "pass", reason: "良馬場80-84点×接戦（差3点未満）のため3連複見送り" }
  }
  if (
    (top1Score >= 85 && gap12 < 3) ||
    (top1Score <= 74 && fieldSize >= 15) ||
    (top1Score >= 80 && top1Score <= 84 && fieldSize >= 12 && fieldSize <= 14)
  ) {
    return { mode: "good_f3", reason: "良馬場F3フォーメーション対象（最大7点・100倍未満）" }
  }
  return { mode: "good_box5", reason: "良馬場上位5頭BOX対象（最大10点・100倍未満）" }
}

export function resolveV2027TrifectaAllowed(_args: {
  surface: Surface
  trackCondition: TrackCondition | string
  fieldSize: number
  top1Score: number
  gap12: number
}): { enabled: boolean; reason: string } {
  return { enabled: false, reason: "3連単廃止（回収率100%超え券種限定方針のため見送り）" }
}

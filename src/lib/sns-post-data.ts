import type { AiHorsePredictionRecord, RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import type { HorseEvaluation } from "@/lib/card"
import type { ChaosDiagnosis, ChaosLevel } from "@/lib/chaos"
import courseChaosStats from "@/lib/course-chaos-stats.json"
import type { ForecastMark, RaceForecast } from "@/lib/forecast"
import { sameJockeyName } from "@/lib/jockey-name"
import type { BiasItem, CourseReport, StatLine } from "@/lib/profile-agg"
import type { LockedHorseOdds, RaceLockStatus } from "@/lib/race-lock"
import {
  buildCautionRescueContext,
  isDangerPopularHorse,
  isRecoveryOrMeasuredDanger,
  JOCKEY_GATE_DANGER_LABEL,
  recoveryHitCount,
  resolveJockeyGateDanger,
  resolveEffectiveOdds,
} from "@/lib/recovery-judgment"
import { siteUrl } from "@/lib/share"
import { resolveGraded } from "@/lib/race-grade"
import { buildGradedResultCaption, fitXNoUrl, gradedMarksFromForecast, raceHasConfirmedResult } from "@/lib/result-caption"
import { chunichiLockedCaption, showChunichiResultButtons } from "@/lib/sns-result-image"
import { raceGradeLabel } from "@/lib/stakes"
import { resolveStatPlanSelection, type StatBoard } from "@/lib/stat-plan"
import { formatTrack, hasPopularityData, horseIdentityKey, isPreDrawRace, meetingDateLabel, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"
import type { ValueAlertBadge } from "@/lib/value-alerts"

export type SnsRacePhase = "entries" | "drawn" | "result"

export function resolveSnsRacePhase(
  race: Pick<UpcomingRace, "raceName" | "meetingDate" | "horses" | "results" | "preDraw">
): SnsRacePhase {
  if (raceHasConfirmedResult(race) || showChunichiResultButtons(race.raceName, race.meetingDate)) {
    return "result"
  }
  if (isPreDrawRace(race)) {
    return "entries"
  }
  return "drawn"
}

export function snsPhaseLabels(phase: SnsRacePhase): { full: string; short: string } {
  if (phase === "result") return { full: "結果報告版", short: "結果報告" }
  if (phase === "entries") return { full: "出走馬確定版", short: "出走馬確定" }
  return { full: "枠番確定版", short: "枠番確定" }
}

export function xThreadReplyText() {
  const url = siteUrl()
  return url ? `▼ 全頭スコア・最新オッズ・買い目プランはこちら\n${url}` : "▼ 全頭スコア・最新オッズ・買い目プランはこちら"
}

export type GradedSnsSourceInput = {
  race: UpcomingRace
  evaluated: Array<{ horse: UpcomingHorse; evaluation: HorseEvaluation }>
  diagnosis: ChaosDiagnosis
  forecast: RaceForecast
  aiPrediction: RaceAiPredictionBundle | null
  alertsByNumber: Record<string, ValueAlertBadge[]> | null
  lockedOddsByNumber: Record<string, LockedHorseOdds> | null
  lockStatus: RaceLockStatus | null
  statBoard?: StatBoard | null
}

export type SnsBarStat = {
  key: string
  label: string
  gateNumber?: number
  starts: number
  winRate: number
  showRate: number
  winRoi: number
  placeRoi: number
  highlight?: boolean
}

export type SnsEliminationRow = {
  axis: string
  label: string
  starts: number
  showRate: number
  winRoi: number
  placeRoi: number
  matchedHorses: Array<{ number: number; gate: number; name: string }>
}

export type SnsBuyCondition = {
  axis: string
  label: string
  starts: number
  showRate: number
  winRoi: number
  placeRoi: number
}

export type SnsDangerHorse = {
  number: number
  gate: number
  name: string
  popularity: number | null
  winOdds: number | null
  lowRoi: boolean
  lowRoiCount: number
  lowRoiReasons: string[]
  fadeAlerts: string[]
  isPopularDanger: boolean
}

export type SnsMarkRow = {
  mark: ForecastMark
  number: number
  gate: number
  name: string
  jockey: string
  sire: string
  runningStyle: string
  score: number
  rank: string
  winProb: number | null
  expectedRoi: number | null
  winOdds: number | null
  popularity: number | null
  valueSpecial: boolean
  reason: string
  tags: string[]
  lowRoi: boolean
}

export type SnsHonmeiDetail = {
  mark: SnsMarkRow
  factors: Array<{ label: string; score: number; note: string }>
  tags: string[]
  buyAlerts: string[]
  prevSpeedIndex: number | null
}

export type SnsPlanStatusKind = "graded" | "graded-pass" | "pass" | "ai-normal"

export type SnsPlanStatus = {
  kind: SnsPlanStatusKind
  label: string
  shortLabel: string
  subLabel: string
  summary: string
}

export type GradedSnsBundle = {
  phase: SnsRacePhase
  phaseLabel: string
  phaseShortLabel: string
  raceId: string
  fileDate: string
  dateLabel: string
  venue: string
  raceNo: number
  raceName: string
  gradeBadge: string
  courseSummary: string
  courseDetail: string
  trackSummary: string
  horseCount: number
  postTime: string
  lockLabel: string
  hasPopularity: boolean
  chaos: {
    level: ChaosLevel
    meterValue: number
    upsetTier: string
    probFav1Loses: number | null
    probUpsetTop3: number | null
    courseFavWinRate: number | null
    courseAvgWinPayout: number | null
    comment: string
  }
  strategy: SnsPlanStatus
  courseTrends: {
    ready: boolean
    spanLabel: string
    totalStarts: number
    styles: SnsBarStat[]
    gates: SnsBarStat[]
    bestStyleLabel: string
    bestGateLabel: string
    eliminations: SnsEliminationRow[]
    buys: SnsBuyCondition[]
  }
  dangerHorses: SnsDangerHorse[]
  cautionHorses: SnsDangerHorse[]
  marks: SnsMarkRow[]
  honmei: SnsHonmeiDetail | null
  tickets: RaceForecast["tickets"]
  bestTicket: RaceForecast["best"]
  plan: string
  commentary: string
  xPostText: string
  xReplyText: string
  igCaptionText: string
}

type CourseStatBucket = {
  totalRaces: number
  favWinRate: number
  favPlaceRate: number
  avgWinPayout: number
  highPayoutRate: number
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function lookupCourseChaos(race: UpcomingRace, fieldSize: number): CourseStatBucket | null {
  const key = `${race.venue}_${race.surface}_${race.distance}`
  const courses = (courseChaosStats as { courses: Record<string, Record<string, CourseStatBucket | null>> }).courses
  const entry = courses[key]
  if (!entry) return null
  const sizeKey = fieldSize <= 10 ? "small" : fieldSize <= 14 ? "medium" : "large"
  const sized = entry[sizeKey]
  if (sized && sized.totalRaces >= 20) return sized
  return entry.overall ?? null
}

function resolveGradeBadge(race: Pick<UpcomingRace, "raceName" | "raceCondition" | "gradeCode">): string {
  const graded = resolveGraded(race)
  if (graded) return graded.tier
  const label = raceGradeLabel(race.raceName)
  return label ? label.replace(/[()]/g, "") : "重賞"
}

function resolveChaosMeterValue(
  level: ChaosLevel,
  aiPrediction: RaceAiPredictionBundle | null
): number {
  const raw = aiPrediction?.racePrediction?.upsetScore
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const scaled = raw > 0 && raw <= 1 ? raw * 100 : raw
    return Math.round(clamp(scaled, 6, 98))
  }
  if (level === "本命戦") return 22
  if (level === "中波乱") return 48
  if (level === "波乱含み") return 72
  return 90
}

function resolveOddsForHorse(
  horse: UpcomingHorse,
  aiHorse: AiHorsePredictionRecord | null,
  lockedOddsByNumber: Record<string, LockedHorseOdds> | null,
  locked: boolean
) {
  const lockedOdds = locked ? readHorseRecord(lockedOddsByNumber, horse.number, horse.name) : null
  const resolved = resolveEffectiveOdds({
    liveWinOdds: horse.winOdds,
    livePopularity: horse.popularity,
    lockedWinOdds: lockedOdds?.winOdds,
    lockedPopularity: lockedOdds?.popularity,
    aiWinOdds: locked ? aiHorse?.winOdds : null,
    isLocked: locked,
  })
  return {
    winOdds: resolved.winOdds > 0 ? resolved.winOdds : null,
    popularity: resolved.popularity > 0 ? resolved.popularity : null,
  }
}

function readHorseRecord<T>(map: Record<string, T> | null | undefined, number: number, name: string): T | null {
  if (!map) return null
  const key = horseIdentityKey({ number, name })
  if (Object.prototype.hasOwnProperty.call(map, key)) return map[key] ?? null
  if (number > 0 && Object.prototype.hasOwnProperty.call(map, String(number))) return map[String(number)] ?? null
  return null
}

function indexAiHorses(horses: AiHorsePredictionRecord[] | undefined) {
  const byNumber = new Map<number, AiHorsePredictionRecord>()
  const byName = new Map<string, AiHorsePredictionRecord>()
  for (const horse of horses ?? []) {
    if (horse.horseNumber > 0) byNumber.set(horse.horseNumber, horse)
    const name = horse.horse.trim()
    if (name) byName.set(name, horse)
  }
  return (number: number, name: string) => {
    const named = name.trim() ? byName.get(name.trim()) : undefined
    if (number > 0) return byNumber.get(number) ?? named ?? null
    return named ?? null
  }
}

function normalizeStyleBars(lines: StatLine[]): SnsBarStat[] {
  const order = ["逃げ", "先行", "差し", "追込"]
  const picked = order
    .map((key) => lines.find((item) => item.key === key || item.label === key))
    .filter((item): item is StatLine => Boolean(item && item.summary.starts > 0))
  const bestShow = Math.max(0, ...picked.map((item) => item.summary.showRate))
  return picked.map((item) => ({
    key: item.key,
    label: item.label,
    starts: item.summary.starts,
    winRate: item.summary.winRate,
    showRate: item.summary.showRate,
    winRoi: item.summary.winRoi,
    placeRoi: item.summary.placeRoi,
    highlight: item.summary.showRate >= bestShow - 0.05 && bestShow > 0,
  }))
}

function normalizeGateBars(lines: StatLine[]): SnsBarStat[] {
  const picked = lines.filter((item) => {
    const n = Number(item.key)
    return Number.isInteger(n) && n >= 1 && n <= 8 && item.summary.starts > 0
  })
  const bestShow = Math.max(0, ...picked.map((item) => item.summary.showRate))
  return picked.map((item) => ({
    key: item.key,
    label: item.label,
    gateNumber: Number(item.key),
    starts: item.summary.starts,
    winRate: item.summary.winRate,
    showRate: item.summary.showRate,
    winRoi: item.summary.winRoi,
    placeRoi: item.summary.placeRoi,
    highlight:
      (item.summary.showRate >= bestShow - 0.05 && bestShow > 0) ||
      item.summary.winRoi >= 100 ||
      item.summary.placeRoi >= 100,
  }))
}

function horseMatchesBias(
  horse: UpcomingHorse,
  popularity: number | null,
  hasPopularity: boolean,
  bias: BiasItem
): boolean {
  const { axis, label } = bias
  if (axis === "枠順") {
    return `${horse.gate}枠` === label
  }
  if (axis === "脚質") {
    return horse.runningStyle === label
  }
  if (axis === "人気") {
    if (!hasPopularity || popularity === null) return false
    if (label === "11番人気以下") return popularity >= 11
    return `${popularity}番人気` === label
  }
  if (axis === "前走着順") {
    const pf = horse.prevFinish
    if (pf === null || pf <= 0) return false
    if (label === "前走 1着") return pf === 1
    if (label === "前走 2〜3着") return pf >= 2 && pf <= 3
    if (label === "前走 4〜5着") return pf >= 4 && pf <= 5
    if (label === "前走 6〜9着") return pf >= 6 && pf <= 9
    if (label === "前走 10着以下") return pf >= 10
    return false
  }
  if (axis === "乗り替わり") {
    if (label.includes("テン乗り")) return horse.rideStreak === "テン乗り"
    if (label.includes("連続2戦目")) return horse.rideStreak === "継続2戦目"
    if (label.includes("連続3戦目以上")) return horse.rideStreak === "3〜4戦目" || horse.rideStreak === "5戦目以上"
    return false
  }
  if (axis === "ローテーション") {
    if (label === "連闘") return horse.interval === "連闘"
    if (label === "中1週") return horse.interval === "中1週"
    if (label === "中2〜3週") return horse.interval === "中2週" || horse.interval === "中3週"
    if (label.includes("中9週以上") || label.includes("休み明け")) return horse.interval === "休み明け"
    return false
  }
  if (axis === "距離変更") {
    if (label.startsWith("距離延長")) return horse.distanceChange === "距離延長"
    if (label.startsWith("距離短縮")) return horse.distanceChange === "距離短縮"
    if (label === "同距離") return horse.distanceChange === "同距離"
    return false
  }
  if (axis === "馬体重") {
    const diff = horse.bodyWeightDiff
    if (diff === null) return false
    if (label.includes("-10kg以下")) return diff <= -10
    if (label.includes("-4kg〜-8kg")) return diff >= -8 && diff <= -4
    if (label.includes("-2kg〜+2kg")) return diff >= -2 && diff <= 2
    if (label.includes("+4kg〜+8kg")) return diff >= 4 && diff <= 8
    if (label.includes("+10kg以上")) return diff >= 10
    return false
  }
  if (axis === "騎手") {
    return Boolean(horse.jockey) && sameJockeyName(horse.jockey, label)
  }
  if (axis === "種牡馬") {
    return Boolean(horse.sire) && horse.sire === label
  }
  return false
}

function buildEliminationRows(
  report: CourseReport | null,
  activeHorses: Array<{ horse: UpcomingHorse; popularity: number | null }>,
  hasPopularity: boolean
): SnsEliminationRow[] {
  if (!report || !Array.isArray(report.fades)) return []
  return report.fades.slice(0, 5).map((item) => {
    const matched = activeHorses
      .filter(({ horse, popularity }) => horseMatchesBias(horse, popularity, hasPopularity, item))
      .map(({ horse }) => ({
        number: horse.number,
        gate: horse.gate,
        name: horse.name,
      }))
    return {
      axis: item.axis,
      label: item.label,
      starts: item.summary.starts,
      showRate: item.summary.showRate,
      winRoi: item.summary.winRoi,
      placeRoi: item.summary.placeRoi,
      matchedHorses: matched,
    }
  })
}

export function cleanRaceHashtag(raceName: string) {
  return raceName
    .replace(/第\d+回/g, "")
    .replace(/[（(][J・･]?G[ⅠⅡⅢI123]+[）)]/gi, "")
    .replace(/[\s#＃|｜・、。,.，．/\\()（）「」『』【】[\]\-－]+/g, "")
    .trim()
}

/** X の公式ウェイト計算（半角1・全角/絵文字2・URL23、上限280）。 */
export function countXWeight(text: string, url = siteUrl()): number {
  const body = url ? text.split(url).join("\u0000") : text
  let weight = 0
  for (const char of body) {
    weight += char === "\u0000" ? 23 : char.charCodeAt(0) <= 0x7f ? 1 : 2
  }
  return weight
}

export function buildXIntentUrl(text: string): string {
  return `https://twitter.com/intent/tweet?${new URLSearchParams({ text }).toString()}`
}

const ODDS_UPDATE_NOTICE = "※オッズの変動により数値はリアルタイムで更新されます。最新データはこちら"

function drawnHorseNumber(number: number | null | undefined): number | null {
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1 || number > 18) return null
  return number
}

function scrubUnsetHorseNumber(text: string): string {
  return text.replace(/(?<![\d])0番(?!人気)/g, "未定")
}

function snsHorseSeat(number: number, name: string): string {
  const drawn = drawnHorseNumber(number)
  const horse = name.trim()
  if (!drawn) return horse ? `未定 ${horse}` : "未定"
  return horse ? `${drawn}番 ${horse}` : `${drawn}番`
}

function buildXPostText(args: {
  phase: SnsRacePhase
  raceName: string
  gradeBadge: string
  courseSummary: string
  chaosLevel: ChaosLevel
  strategyShort: string
  marks: SnsMarkRow[]
  dangerCount: number
  popularDangerNames: string[]
  resultXText?: string | null
}): string {
  // フェーズ3（結果報告時）：URLなし・1回完結の投稿文
  if (args.phase === "result" && args.resultXText) {
    return args.resultXText
  }

  const tag = cleanRaceHashtag(args.raceName)
  const fullTags = ["#競馬予想", "#データ競馬", tag ? `#${tag}` : "", "#翠蹄"].filter(Boolean).join(" ")
  const compactTags = ["#競馬予想", tag ? `#${tag}` : "", "#翠蹄"].filter(Boolean).join(" ")
  const minTags = "#競馬予想 #翠蹄"

  const honmei = args.marks[0]
  const taikou = args.marks[1]
  const tanana = args.marks[2]

  const gradeSuffix = args.gradeBadge && !args.raceName.includes(args.gradeBadge) ? `(${args.gradeBadge})` : ""
  const phaseTag = args.phase === "entries" ? "出走馬確定" : "枠番確定"
  const header = `【${args.raceName}${gradeSuffix}｜${phaseTag}】`
  const shortHeader = `【${args.raceName}${gradeSuffix}｜${phaseTag}】`
  const metaLine =
    args.phase === "entries"
      ? `${args.courseSummary}｜波乱度：${args.chaosLevel}（枠順確定前・暫定評価）`
      : `${args.courseSummary}｜波乱度：${args.chaosLevel}（${args.strategyShort}）`
  const shortMeta = `波乱度：${args.chaosLevel}`

  // フェーズ1（出走馬確定時）：枠番未確定のため馬名ベースの注目馬＋ハッシュタグのみ（URL・誘導文完全削除、140文字以内）
  if (args.phase === "entries") {
    const pickNames = args.marks.slice(0, 3).map((m) => m.name.trim()).filter(Boolean)
    const watchRich =
      pickNames.length > 0
        ? `注目馬：${pickNames.join("・")}`
        : "出走登録馬のコース適性・過去データを集計中"
    const honmeiLine = honmei ? `暫定筆頭：${honmei.name}（総合${honmei.score}点）` : ""
    const taikouLine = taikou ? `対抗候補：${taikou.name}` : ""
    const tananaLine = tanana ? `単穴候補：${tanana.name}` : ""

    const candidates = [
      [header, metaLine, honmeiLine, taikouLine, tananaLine, fullTags].filter(Boolean).join("\n"),
      [header, metaLine, watchRich, fullTags].filter(Boolean).join("\n"),
      [header, shortMeta, watchRich, compactTags].filter(Boolean).join("\n"),
      [shortHeader, watchRich, minTags].filter(Boolean).join("\n"),
    ]
    for (const text of candidates) {
      if (text.length <= 140) return text
    }
    return fitXNoUrl(shortHeader, watchRich, minTags)
  }

  // フェーズ2（枠番確定時）：1投稿目はURL・誘導文を完全削除し、レース名・枠番確定・推奨印・ハッシュタグのみ（140文字以内）
  const seat = (mark: SnsMarkRow) => snsHorseSeat(mark.number, mark.name)
  const honmeiRich = honmei
    ? honmei.winProb && honmei.winProb > 0
      ? `◎ ${seat(honmei)}（AI勝率${(honmei.winProb * 100).toFixed(1)}% / 総合${honmei.score}点）`
      : `◎ ${seat(honmei)}（総合${honmei.score}点）`
    : ""
  const honmeiSimple = honmei ? `◎ ${seat(honmei)}` : ""
  const taikouLine = taikou ? `○ ${seat(taikou)}` : ""
  const tananaLine = tanana ? `▲ ${seat(tanana)}` : ""

  const dangerLine =
    args.popularDangerNames.length > 0
      ? `注意：人気でも低回収条件に該当（${args.popularDangerNames.slice(0, 2).join("・")}）`
      : args.dangerCount > 0
        ? `注意：低回収条件の該当馬 ${args.dangerCount}頭`
        : ""

  const candidates = [
    [header, metaLine, honmeiRich, taikouLine, tananaLine, dangerLine, fullTags].filter(Boolean).join("\n"),
    [header, metaLine, honmeiRich, taikouLine, tananaLine, fullTags].filter(Boolean).join("\n"),
    [header, metaLine, honmeiRich, taikouLine, fullTags].filter(Boolean).join("\n"),
    [header, metaLine, honmeiSimple, taikouLine, compactTags].filter(Boolean).join("\n"),
    [header, shortMeta, honmeiSimple, compactTags].filter(Boolean).join("\n"),
    [shortHeader, shortMeta, honmeiSimple, minTags].filter(Boolean).join("\n"),
  ]

  for (const text of candidates) {
    if (text.length <= 140) return text
  }
  return fitXNoUrl(shortHeader, [shortMeta, honmeiSimple].filter(Boolean).join("\n"), minTags)
}

function buildIgCaptionText(args: {
  phase: SnsRacePhase
  raceName: string
  gradeBadge: string
  dateLabel: string
  courseSummary: string
  chaosLevel: ChaosLevel
  strategyLabel: string
  marks: SnsMarkRow[]
  dangerCount: number
  bestTicket: string
  resultIgText?: string | null
}): string {
  if (args.phase === "result" && args.resultIgText) {
    return args.resultIgText
  }

  const tag = cleanRaceHashtag(args.raceName)
  const honmei = args.marks[0]
  const taikou = args.marks[1]
  const tanana = args.marks[2]
  const gradeSuffix = args.gradeBadge && !args.raceName.includes(args.gradeBadge) ? `（${args.gradeBadge}）` : ""

  const seat = (mark: SnsMarkRow) =>
    args.phase === "entries" ? mark.name.trim() || "未定" : snsHorseSeat(mark.number, mark.name)
  const phaseHeading =
    args.phase === "entries"
      ? "出走馬確定・データ分析レポート"
      : args.phase === "result"
        ? "結果報告・データ振り返り"
        : "枠番確定・データ分析レポート"
  const topHeading =
    args.phase === "entries" ? "AI注目上位（枠順確定前・暫定評価）" : "AI上位"
  const lines = [
    `【${args.raceName}${gradeSuffix}｜${phaseHeading}】`,
    `${args.dateLabel} ${args.courseSummary}`,
    `波乱度: ${args.chaosLevel} / ${args.strategyLabel}`,
    "",
    "掲載内容（全7枚）",
    "1. 表紙と波乱度",
    "2. コース傾向（脚質・枠順）",
    "3. 過去5年の消去条件",
    `4. 低回収条件（14項目中3つ以上）${args.dangerCount > 0 ? ` 該当${args.dangerCount}頭` : ""}`,
    "5. AI推奨6頭（◎○▲☆△×）と総合スコア",
    `6. ◎本命の評価内訳と券種（中心: ${args.bestTicket}）`,
    "7. 数値の参照先",
    "",
    topHeading,
    honmei ? `◎ ${seat(honmei)}（総合${honmei.score}点${honmei.winProb && honmei.winProb > 0 ? ` / AI勝率${(honmei.winProb * 100).toFixed(1)}%` : ""}）` : "",
    taikou ? `○ ${seat(taikou)}（総合${taikou.score}点）` : "",
    tanana ? `▲ ${seat(tanana)}（総合${tanana.score}点）` : "",
    "",
    args.phase === "entries"
      ? "枠順確定前の予習用に保存できます。"
      : "発走前の確認用に保存できます。",
    "全頭のAIスコア、発走10分前までの馬体重、重賞の集計は『翠蹄 - SUITEI TURF LAB』で公開しています。",
    "",
    ODDS_UPDATE_NOTICE,
    siteUrl(),
    "",
    [
      "#競馬予想",
      "#データ競馬",
      "#AI競馬予想",
      "#重賞予想",
      tag ? `#${tag}` : "",
      "#翠蹄",
      "#SUITEITURFLAB",
    ]
      .filter(Boolean)
      .join(" "),
  ]
  return lines.filter((line, idx, arr) => !(line === "" && arr[idx - 1] === "")).join("\n")
}

export function buildGradedSnsBundle(
  input: GradedSnsSourceInput,
  courseReport: CourseReport | null,
  phaseOverride?: SnsRacePhase
): GradedSnsBundle {
  const { race, evaluated, diagnosis, forecast, aiPrediction, alertsByNumber, lockedOddsByNumber, lockStatus } = input
  const locked = Boolean(lockStatus?.locked)
  const aiFor = indexAiHorses(aiPrediction?.horses)
  const evalByKey = new Map<string, { horse: UpcomingHorse; evaluation: HorseEvaluation }>()
  for (const row of evaluated) {
    evalByKey.set(horseIdentityKey(row.horse), row)
  }

  const hasPop = locked && lockedOddsByNumber
    ? Object.values(lockedOddsByNumber).some((o) => o.winOdds > 0)
    : hasPopularityData(race.horses)

  const activePairs = evaluated
    .filter((row) => !row.horse.scratched)
    .map((row) => {
      const ai = aiFor(row.horse.number, row.horse.name)
      const odds = resolveOddsForHorse(row.horse, ai, lockedOddsByNumber, locked)
      return {
        horse: row.horse,
        evaluation: row.evaluation,
        ai,
        winOdds: odds.winOdds,
        popularity: odds.popularity,
      }
    })

  const gradeBadge = resolveGradeBadge(race)
  const dateLabel = meetingDateLabel(race.meetingDate)
  const turn = race.courseLoop ? `${race.direction}・${race.courseLoop}` : race.direction
  const courseSummary = `${race.venue} ${race.surface}${race.distance}m`
  const courseDetail = `${courseSummary}${turn ? ` (${turn})` : ""} · ${activePairs.length}頭`
  const trackSummary = `${race.surface}:${formatTrack(race)}${race.weather ? ` / 天候:${race.weather}` : ""}`
  const lockLabel = lockStatus?.locked
    ? `発走10分前確定済 (${lockStatus.timeLabel || "確定"})`
    : lockStatus?.timeLabel
      ? `更新 ${lockStatus.timeLabel}`
      : "データ集計済"

  const chaosStat = lookupCourseChaos(race, activePairs.length)
  const rp = aiPrediction?.racePrediction ?? null
  const chaosMeter = resolveChaosMeterValue(diagnosis.level, aiPrediction)

  const styles = courseReport ? normalizeStyleBars(courseReport.styles) : []
  const gates = courseReport ? normalizeGateBars(courseReport.gates) : []
  const bestStyle = [...styles].sort((a, b) => b.showRate - a.showRate)[0]
  const bestGate = [...gates].sort((a, b) => b.showRate - a.showRate)[0]
  const eliminations = buildEliminationRows(
    courseReport,
    activePairs.map((p) => ({ horse: p.horse, popularity: p.popularity })),
    hasPop
  )
  const buys: SnsBuyCondition[] = (courseReport?.buys ?? []).slice(0, 3).map((item) => ({
    axis: item.axis,
    label: item.label,
    starts: item.summary.starts,
    showRate: item.summary.showRate,
    winRoi: item.summary.winRoi,
    placeRoi: item.summary.placeRoi,
  }))

  const statBoard = input.statBoard ?? null
  const jockeyDangerSet = new Set<string>()
  if (statBoard) {
    for (const h of statBoard.horses) {
      if (h.badges.some((badge) => badge.label === JOCKEY_GATE_DANGER_LABEL)) {
        if (h.number > 0) jockeyDangerSet.add(`num:${h.number}`)
        if (h.name.trim()) jockeyDangerSet.add(`name:${h.name.trim()}`)
      }
    }
  }

  const allRiskCandidates: SnsDangerHorse[] = activePairs.map((item) => {
    const alerts = readHorseRecord(alertsByNumber, item.horse.number, item.horse.name) ?? []
    const fadeAlerts = alerts.filter((a) => a.type === "fade").map((a) => a.text)
    const statJockeyDanger =
      (item.horse.number > 0 && jockeyDangerSet.has(`num:${item.horse.number}`)) ||
      jockeyDangerSet.has(`name:${item.horse.name.trim()}`)
    const hasJockeyGateDanger = resolveJockeyGateDanger(item.evaluation, statJockeyDanger ? [{ label: JOCKEY_GATE_DANGER_LABEL }] : [])
    const count = recoveryHitCount(item.evaluation)
    const rescueCtx = buildCautionRescueContext(item.evaluation)
    const combinedLowRoi = isRecoveryOrMeasuredDanger(count, hasJockeyGateDanger, item.winOdds, rescueCtx)
    const isPopularDanger =
      hasPop &&
      item.popularity !== null &&
      (isDangerPopularHorse(item.popularity, count, hasJockeyGateDanger, item.winOdds, rescueCtx) ||
        (item.popularity >= 1 && item.popularity <= 3 && fadeAlerts.length > 0))
    const mergedFadeAlerts =
      hasJockeyGateDanger && !fadeAlerts.includes(JOCKEY_GATE_DANGER_LABEL)
        ? [JOCKEY_GATE_DANGER_LABEL, ...fadeAlerts]
        : fadeAlerts
    return {
      number: item.horse.number,
      gate: item.horse.gate,
      name: item.horse.name,
      popularity: item.popularity,
      winOdds: item.winOdds,
      lowRoi: combinedLowRoi,
      lowRoiCount: count,
      lowRoiReasons: item.evaluation.lowRoiReasons ?? [],
      fadeAlerts: mergedFadeAlerts,
      isPopularDanger,
    }
  })

  const dangerSort = (a: SnsDangerHorse, b: SnsDangerHorse) => {
    if (a.isPopularDanger !== b.isPopularDanger) return a.isPopularDanger ? -1 : 1
    if (b.lowRoiCount !== a.lowRoiCount) return b.lowRoiCount - a.lowRoiCount
    if (b.fadeAlerts.length !== a.fadeAlerts.length) return b.fadeAlerts.length - a.fadeAlerts.length
    const popA = a.popularity ?? 99
    const popB = b.popularity ?? 99
    if (popA !== popB) return popA - popB
    return a.number - b.number
  }

  // 低回収条件（14項目中3つ以上）または危険人気馬アラート点灯馬を優先表示
  const dangerHorses = allRiskCandidates
    .filter((h) => h.lowRoi || h.fadeAlerts.length > 0)
    .sort(dangerSort)

  // 該当0頭時のフォールバック注意馬（2/14該当など）
  const cautionHorses = allRiskCandidates
    .filter((h) => !h.lowRoi && h.fadeAlerts.length === 0 && h.lowRoiCount >= 2)
    .sort(dangerSort)
    .slice(0, 4)

  const phase = phaseOverride ?? resolveSnsRacePhase(race)
  const phaseInfo = snsPhaseLabels(phase)

  const fallbackMarkSymbols: ForecastMark[] = ["◎", "○", "▲", "☆", "△", "×"]
  const rawMarks =
    forecast.marks.length > 0
      ? forecast.marks.slice(0, 6)
      : [...activePairs]
          .sort((a, b) => (b.evaluation.score ?? 0) - (a.evaluation.score ?? 0))
          .slice(0, 6)
          .map((item, idx) => ({
            mark: fallbackMarkSymbols[idx] ?? "△",
            number: item.horse.number,
            name: item.horse.name,
            score: item.evaluation.score ?? 50,
            reason: item.evaluation.tags.filter((t) => t !== "突出材料なし").slice(0, 2).join("・") || "コース適性・過去走評価",
            winProb: item.ai?.aiWinProb ?? null,
            expectedRoi: item.ai?.evComputable ? item.ai.expectedRoi : null,
            winOdds: item.winOdds,
            popularity: item.popularity,
            valueSpecial: item.evaluation.badge === "妙味特注",
          }))

  const marks: SnsMarkRow[] = rawMarks.map((m) => {
    const pair = evalByKey.get(horseIdentityKey({ number: m.number, name: m.name }))
    const horse = pair?.horse
    const evaluation = pair?.evaluation
    const ai = aiFor(m.number, m.name)
    const resolved = horse
      ? resolveOddsForHorse(horse, ai, lockedOddsByNumber, locked)
      : { winOdds: m.winOdds ?? null, popularity: m.popularity ?? null }
    return {
      mark: m.mark,
      number: m.number,
      gate: horse?.gate ?? 0,
      name: m.name,
      jockey: horse?.jockey ?? "",
      sire: horse?.sire ?? "",
      runningStyle: horse?.runningStyle ?? "",
      score: m.score,
      rank: evaluation?.rank ?? "",
      winProb: m.winProb ?? ai?.aiWinProb ?? null,
      expectedRoi: m.expectedRoi ?? (ai?.evComputable ? ai.expectedRoi : null),
      winOdds: resolved.winOdds ?? m.winOdds ?? null,
      popularity: resolved.popularity ?? m.popularity ?? null,
      valueSpecial: Boolean(m.valueSpecial || evaluation?.badge === "妙味特注"),
      reason: scrubUnsetHorseNumber(m.reason),
      tags: evaluation?.tags ?? [],
      lowRoi: Boolean(evaluation?.lowRoi),
    }
  })

  const topMark = marks[0] ?? null
  const topPair = topMark ? evalByKey.get(horseIdentityKey({ number: topMark.number, name: topMark.name })) : undefined
  const topAlerts = topMark ? (readHorseRecord(alertsByNumber, topMark.number, topMark.name) ?? []) : []
  const honmei: SnsHonmeiDetail | null =
    topMark && topPair
      ? {
          mark: topMark,
          factors: [
            topPair.evaluation.blood,
            topPair.evaluation.jockey,
            topPair.evaluation.course,
            topPair.evaluation.rotation,
          ],
          tags: topPair.evaluation.tags.filter((t) => t !== "突出材料なし"),
          buyAlerts: topAlerts.filter((a) => a.type === "buy").map((a) => a.text),
          prevSpeedIndex: topPair.horse.prevSpeedIndex,
        }
      : null

  const popularDangerNames = dangerHorses
    .filter((h) => h.isPopularDanger)
    .map((h) => (drawnHorseNumber(h.number) ? `${h.number}番${h.name}` : `未定${h.name}`))

  const gradeInfo = resolveGraded(race)
  const selectedPlan = statBoard ? resolveStatPlanSelection(statBoard) : null
  const planStatus: SnsPlanStatus = (() => {
    if (selectedPlan?.mode === "graded") {
      return {
        kind: "graded",
        label: gradeInfo ? `${gradeInfo.label}（専用対象）` : "重賞専用対象",
        shortLabel: gradeInfo ? gradeInfo.tier : "重賞専用",
        subLabel: "2区分統計対象",
        summary: scrubUnsetHorseNumber(selectedPlan.plan.summary || "重賞専用プラン対象レースです。"),
      }
    }
    if (selectedPlan?.mode === "graded-pass") {
      return {
        kind: "graded-pass",
        label: "重賞・統計見送り（参考印）",
        shortLabel: "参考印のみ",
        subLabel: "統計見送り",
        summary: scrubUnsetHorseNumber(selectedPlan.passReason || "期待値不足のため統計見送り（参考印のみ公開）"),
      }
    }
    if (selectedPlan && selectedPlan.mode === "data-pass") {
      return {
        kind: "pass",
        label: "データ見送り対象",
        shortLabel: "見送り",
        subLabel: "投資対象外",
        summary: scrubUnsetHorseNumber(selectedPlan.passReason || "データ条件未達のため見送り対象です。"),
      }
    }
    return {
      kind: "ai-normal",
      label: gradeInfo ? gradeInfo.label : "AI推奨対象",
      shortLabel: gradeInfo ? gradeInfo.tier : "AI推奨",
      subLabel: "2区分統計対象",
      summary: scrubUnsetHorseNumber(selectedPlan?.plan.summary || "AI推奨・最適買い目プラン対象です。"),
    }
  })()
  const shownLabel = planStatus.label
  const shownShort = planStatus.shortLabel
  const shownPlan = selectedPlan
    ? selectedPlan.plan.active
      ? selectedPlan.plan.lines.join("\n")
      : selectedPlan.plan.summary || "条件を満たす買い目がないため見送り"
    : "買い目プランを集計中です。"

  const resultCaptionBundle = (() => {
    if (phase !== "result") return null
    if (showChunichiResultButtons(race.raceName, race.meetingDate)) {
      return chunichiLockedCaption(race) ?? null
    }
    const lockedMarks = gradedMarksFromForecast(forecast.marks, race.horses)
    return (
      buildGradedResultCaption({
        raceName: race.raceName,
        marks: lockedMarks.length > 0 ? lockedMarks : marks.map((m) => ({ mark: m.mark, number: m.number, name: m.name })),
        results: race.results ?? [],
        horses: race.horses,
        payouts: race.payouts,
      }) ?? null
    )
  })()

  const xPostText = buildXPostText({
    phase,
    raceName: race.raceName,
    gradeBadge,
    courseSummary,
    chaosLevel: diagnosis.level,
    strategyShort: shownShort,
    marks,
    dangerCount: dangerHorses.filter((h) => h.lowRoi).length,
    popularDangerNames,
    resultXText: resultCaptionBundle?.x ?? null,
  })
  const xReplyText = phase === "result" ? "" : xThreadReplyText()

  const igCaptionText = buildIgCaptionText({
    phase,
    raceName: race.raceName,
    gradeBadge,
    dateLabel,
    courseSummary,
    chaosLevel: diagnosis.level,
    strategyLabel: shownLabel,
    marks,
    dangerCount: dangerHorses.filter((h) => h.lowRoi).length,
    bestTicket: forecast.best,
    resultIgText: resultCaptionBundle?.instagram ?? null,
  })

  const spanLabel = courseReport
    ? `${courseReport.from.slice(0, 4)}〜${courseReport.to.slice(0, 4)}年`
    : "直近5年"

  return {
    phase,
    phaseLabel: phaseInfo.full,
    phaseShortLabel: phaseInfo.short,
    raceId: race.id,
    fileDate: race.meetingDate,
    dateLabel,
    venue: race.venue,
    raceNo: race.raceNo,
    raceName: race.raceName,
    gradeBadge,
    courseSummary,
    courseDetail,
    trackSummary,
    horseCount: activePairs.length,
    postTime: race.postTime,
    lockLabel,
    hasPopularity: hasPop,
    chaos: {
      level: diagnosis.level,
      meterValue: chaosMeter,
      upsetTier: rp?.upsetTier ?? (diagnosis.level === "本命戦" ? "低波乱" : diagnosis.level === "中波乱" ? "中波乱" : "高波乱"),
      probFav1Loses: rp && Number.isFinite(rp.probFav1Loses) && rp.probFav1Loses > 0 ? rp.probFav1Loses : null,
      probUpsetTop3: rp && Number.isFinite(rp.probUpsetTop3) && rp.probUpsetTop3 > 0 ? rp.probUpsetTop3 : null,
      courseFavWinRate: chaosStat ? chaosStat.favWinRate : null,
      courseAvgWinPayout: chaosStat ? chaosStat.avgWinPayout : null,
      comment: diagnosis.comment,
    },
    strategy: planStatus,
    courseTrends: {
      ready: Boolean(courseReport && (styles.length > 0 || gates.length > 0)),
      spanLabel,
      totalStarts: courseReport?.summary.starts ?? 0,
      styles,
      gates,
      bestStyleLabel: bestStyle ? `${bestStyle.label}（複勝${bestStyle.showRate.toFixed(1)}%）` : "—",
      bestGateLabel: bestGate ? `${bestGate.label}（複勝${bestGate.showRate.toFixed(1)}%）` : "—",
      eliminations,
      buys,
    },
    dangerHorses,
    cautionHorses,
    marks,
    honmei,
    tickets: forecast.tickets,
    bestTicket: forecast.best,
    plan: scrubUnsetHorseNumber(shownPlan),
    commentary: scrubUnsetHorseNumber(forecast.commentary),
    xPostText,
    xReplyText,
    igCaptionText,
  }
}

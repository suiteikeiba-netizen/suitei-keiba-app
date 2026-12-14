/**
 * 厳密お宝条件（穴馬×注意0×騎手得意軸一致の初条件）独立判定モジュール。
 *
 * 現行モーダル15軸・エンジンA/Bの点数計算・◎○▲☆△×印選出ロジック・
 * 危険人気馬判定には一切影響を与えない完全独立レイヤー。
 *
 * 4条件すべてANDで該当した馬のみ「騎手得意×初条件穴」として点灯し、
 * 乾坤一擲プランで最優先軸として優先組み込みする。
 */

import { sameJockeyName } from "@/lib/jockey-name"
import type { RaceEntry } from "@/lib/types"
import type { HorseCareerHistory, UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

export const FIRST_TIME_TREASURE_BADGE_LABEL = "騎手得意×初条件穴" as const
export const FIRST_TIME_TREASURE_KENKON_TAG = "【騎手得意軸×初条件お宝穴合致】" as const
export const FIRST_TIME_TREASURE_MIN_POP = 7
export const FIRST_TIME_TREASURE_MIN_ODDS = 10
export const FIRST_TIME_TREASURE_MAX_ODDS = 100
export const FIRST_TIME_TREASURE_MIN_MODAL15_SCORE = 6

export type FirstTimeMatchKind = "first_distance" | "first_course_or_direction" | "first_jockey"

export type FirstTimeMatchItem = {
  kind: FirstTimeMatchKind
  /** 例: "初距離×騎手距離変更+3点" */
  label: string
  /** 例: "キャリア初距離（1600m）× 騎手×距離変更(+3点)" */
  detail: string
  axis: string
  bucket: string
}

export type FirstTimeTreasureModal15Input = {
  pureScore: number
  hotCount: number
  coldCount: number
  items: ReadonlyArray<{
    axis: string
    bucket: string
    points: number
    kind: "hot" | "cold"
  }>
}

export type FirstTimeTreasureSummary = {
  /** 平地レースかつ新馬戦・障害戦除外の対象レースか */
  eligible: boolean
  /** 対象馬に過去確定走破履歴があるか（厳密PIT） */
  hasHistory: boolean
  /** 条件④：前走同条件リピート（同場・同サーフェス・同距離・同騎手）か */
  isRepeat: boolean
  /** 条件②：純粋モーダル15軸合計点 >= +6点 かつ 注意（-4点）が 0軸 */
  passesModal15: boolean
  /** 条件③：初条件 × 騎手該当得意軸(+3点) の一致明細 */
  matchedItems: FirstTimeMatchItem[]
  /** 過去履歴あり・リピート除外・初条件×騎手得意軸(+3点)一致（注意2軸の条件付き救済判定用・注意0制限なし） */
  hasFirstTimeJockeyMatch?: boolean
  /** 条件②・③・④をすべて満たすか（条件①のオッズ・人気・印▲☆は動的/確定値で最終判定） */
  baseQualified: boolean
  /** モーダル・乾坤一擲表示用の詳細テキスト（例: "初距離×騎手距離変更+3点 ／ 注意0軸"） */
  detailText: string
}

function named(value: string | null | undefined): string {
  const text = (value ?? "").trim()
  return text && text !== "不明" ? text : ""
}

function compactHorseKey(value: string): string {
  return named(value).replace(/[\s\u3000]+/g, "")
}

function isMaidenOrJump(race: Pick<UpcomingRace, "surface" | "raceName" | "raceCondition">): boolean {
  if (race.surface === "障害") return true
  const text = `${race.raceCondition ?? ""} ${race.raceName}`
  return text.includes("障害") || text.includes("ジャンプ") || text.includes("新馬") || text.includes("メイクデビュー")
}

export function mergeCareerHistory(
  entries: readonly RaceEntry[],
  horse: Pick<UpcomingHorse, "name" | "jockey" | "priorJockeys" | "careerHistory" | "prevFinish" | "prevDistance" | "prevSurface">,
  raceDate: string
): HorseCareerHistory {
  const venues = new Set<string>()
  const directions = new Set<string>()
  const flatDistances = new Set<number>()
  const jockeys: string[] = []
  let prev: HorseCareerHistory["prev"] = null

  if (horse.careerHistory) {
    for (const v of horse.careerHistory.venues) {
      const nv = named(v)
      if (nv) venues.add(nv)
    }
    for (const d of horse.careerHistory.directions) {
      if (d === "右" || d === "左") directions.add(d)
    }
    for (const dist of horse.careerHistory.flatDistances) {
      if (Number.isFinite(dist) && dist > 0) flatDistances.add(dist)
    }
    for (const j of horse.careerHistory.jockeys) {
      const nj = named(j)
      if (nj) jockeys.push(nj)
    }
    if (horse.careerHistory.prev) {
      prev = { ...horse.careerHistory.prev }
    }
  }

  // 厳密PIT: 対象レース発走日（raceDate）より前の確定走破のみ entries からも補完マージ
  const targetHorseKey = compactHorseKey(horse.name)
  const cutoffDate = (raceDate ?? "").slice(0, 10)
  if (targetHorseKey && entries.length > 0) {
    const pastRows: RaceEntry[] = []
    for (const entry of entries) {
      if (!entry || entry.finish <= 0) continue
      if (compactHorseKey(entry.horse) !== targetHorseKey) continue
      const entryDate = (entry.date ?? "").slice(0, 10)
      if (cutoffDate.length === 10 && entryDate.length === 10 && entryDate >= cutoffDate) continue
      pastRows.push(entry)
    }
    pastRows.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
    for (const row of pastRows) {
      const v = named(row.venue)
      if (v) venues.add(v)
      const j = named(row.jockey)
      if (j) jockeys.push(j)
      if (row.surface !== "障害") {
        if (row.direction === "右" || row.direction === "左") directions.add(row.direction)
        if (Number.isFinite(row.distance) && row.distance > 0) flatDistances.add(row.distance)
      }
    }
    if (!prev && pastRows.length > 0) {
      const latest = pastRows[0]!
      prev = {
        venue: named(latest.venue),
        surface: named(latest.surface),
        distance: Number.isFinite(latest.distance) ? latest.distance : 0,
        jockey: named(latest.jockey),
      }
    }
  }

  if (horse.priorJockeys && horse.priorJockeys.length > 0) {
    for (const j of horse.priorJockeys) {
      const nj = named(j)
      if (nj) jockeys.push(nj)
    }
  }

  return {
    venues: [...venues],
    directions: [...directions],
    flatDistances: [...flatDistances],
    jockeys,
    prev,
  }
}

export function emptyFirstTimeTreasureSummary(eligible = false): FirstTimeTreasureSummary {
  return {
    eligible,
    hasHistory: false,
    isRepeat: false,
    passesModal15: false,
    matchedItems: [],
    hasFirstTimeJockeyMatch: false,
    baseQualified: false,
    detailText: "",
  }
}

/**
 * 厳密PITベースで条件②（15軸+6点以上・注意0軸）・条件③（初条件×騎手得意軸+3点）・
 * 条件④（前走同条件リピート除外）を評価する。
 * 条件①（7番人気以下・単勝10.0〜99.9倍・エンジンB▲☆・危険人気馬除外）は
 * 発走前オッズ連動およびロック確定値に対応するため isFirstTimeTreasureHit で最終判定する。
 */
export function evaluateFirstTimeTreasure(
  entries: readonly RaceEntry[],
  horse: Pick<
    UpcomingHorse,
    "name" | "jockey" | "priorJockeys" | "careerHistory" | "prevFinish" | "prevDistance" | "prevSurface" | "scratched"
  >,
  race: Pick<UpcomingRace, "meetingDate" | "venue" | "surface" | "distance" | "direction" | "raceName" | "raceCondition">,
  modal15: FirstTimeTreasureModal15Input | null | undefined
): FirstTimeTreasureSummary {
  if (horse.scratched || isMaidenOrJump(race)) {
    return emptyFirstTimeTreasureSummary(false)
  }

  const history = mergeCareerHistory(entries, horse, race.meetingDate)
  const hasHistory =
    history.venues.length > 0 ||
    history.flatDistances.length > 0 ||
    history.jockeys.length > 0 ||
    history.prev !== null

  const currentVenue = named(race.venue)
  const currentSurface = named(race.surface)
  const currentDistance = Number.isFinite(race.distance) ? race.distance : 0
  const currentDirection = race.direction
  const currentJockey = named(horse.jockey)

  // 条件④：前走同条件リピート（開催場・芝/ダート・距離・騎手がすべて完全一致）
  const isRepeat = Boolean(
    history.prev &&
      currentVenue &&
      history.prev.venue === currentVenue &&
      history.prev.surface === currentSurface &&
      history.prev.distance === currentDistance &&
      currentJockey &&
      sameJockeyName(history.prev.jockey, currentJockey)
  )

  // 条件②：純粋モーダル15軸合計点 >= +6点 かつ 注意（-4点）が 0軸
  const passesModal15 = Boolean(
    modal15 &&
      modal15.pureScore >= FIRST_TIME_TREASURE_MIN_MODAL15_SCORE &&
      modal15.coldCount === 0
  )

  if (!hasHistory || isRepeat || !modal15) {
    return {
      eligible: true,
      hasHistory,
      isRepeat,
      passesModal15,
      matchedItems: [],
      hasFirstTimeJockeyMatch: false,
      baseQualified: false,
      detailText: "",
    }
  }

  const hotByAxis = new Map<string, { axis: string; bucket: string }>()
  for (const item of modal15.items) {
    if (item.kind === "hot" && item.points > 0) {
      hotByAxis.set(item.axis, { axis: item.axis, bucket: item.bucket })
    }
  }

  const matchedItems: FirstTimeMatchItem[] = []

  // 条件③-1：初距離一致（キャリア初距離 かつ ⑦騎手×距離変更 が +3点）
  const hotDistChange = hotByAxis.get("騎手×距離変更")
  if (hotDistChange && currentDistance > 0 && history.flatDistances.length > 0 && !history.flatDistances.includes(currentDistance)) {
    matchedItems.push({
      kind: "first_distance",
      label: "初距離×騎手距離変更+3点",
      detail: `初距離（${currentDistance}m）× 騎手距離変更+3点`,
      axis: hotDistChange.axis,
      bucket: hotDistChange.bucket,
    })
  }

  // 条件③-2：初コース・初回り一致（キャリア初開催場 または 初回り かつ ①騎手×コース が +3点）
  const hotCourse = hotByAxis.get("騎手×コース")
  if (hotCourse) {
    const isFirstVenue = Boolean(currentVenue && history.venues.length > 0 && !history.venues.includes(currentVenue))
    const isFirstDirection = Boolean(
      (currentDirection === "右" || currentDirection === "左") &&
        history.directions.length > 0 &&
        !history.directions.includes(currentDirection)
    )
    if (isFirstVenue || isFirstDirection) {
      const condName =
        isFirstVenue && isFirstDirection
          ? "初場・初回り"
          : isFirstVenue
            ? "初コース"
            : `初回り（${currentDirection}）`
      matchedItems.push({
        kind: "first_course_or_direction",
        label: `${condName}×騎手コース+3点`,
        detail: `${condName} × 騎手コース+3点`,
        axis: hotCourse.axis,
        bucket: hotCourse.bucket,
      })
    }
  }

  // 条件③-3：テン乗り一致（キャリア初騎手 かつ ⑪騎手×乗り替わり が +3点）
  const hotRideChange = hotByAxis.get("騎手×乗り替わり")
  if (
    hotRideChange &&
    currentJockey &&
    history.jockeys.length > 0 &&
    !history.jockeys.some((past) => sameJockeyName(past, currentJockey))
  ) {
    matchedItems.push({
      kind: "first_jockey",
      label: "テン乗り×騎手乗り替わり+3点",
      detail: "テン乗り（初コンビ）× 騎手乗り替わり+3点",
      axis: hotRideChange.axis,
      bucket: hotRideChange.bucket,
    })
  }

  const hasFirstTimeJockeyMatch = matchedItems.length > 0
  const baseQualified = passesModal15 && hasFirstTimeJockeyMatch
  const detailText = baseQualified
    ? `${matchedItems.map((item) => item.label).join("・")} ／ 注意0軸`
    : ""

  return {
    eligible: true,
    hasHistory,
    isRepeat,
    passesModal15,
    matchedItems,
    hasFirstTimeJockeyMatch,
    baseQualified,
    detailText,
  }
}

/**
 * 厳密4条件すべての最終AND判定。
 * 条件①：7番人気以下（単勝10.0〜99.9倍）かつ エンジンB選出（▲または☆）かつ 危険人気馬除外
 * 条件②〜④：summary.baseQualified が true
 */
export function isFirstTimeTreasureHit(
  summary: FirstTimeTreasureSummary | null | undefined,
  horse: Pick<UpcomingHorse, "popularity" | "winOdds"> & { scratched?: boolean },
  mark: string | null | undefined,
  isDangerPopular = false
): boolean {
  if (!summary || !summary.eligible || !summary.baseQualified || summary.isRepeat) return false
  if (horse.scratched || isDangerPopular) return false
  if (mark !== "▲" && mark !== "☆") return false
  const pop = Number(horse.popularity)
  const odds = Number(horse.winOdds)
  if (!Number.isFinite(pop) || pop < FIRST_TIME_TREASURE_MIN_POP) return false
  if (!Number.isFinite(odds) || odds < FIRST_TIME_TREASURE_MIN_ODDS || odds >= FIRST_TIME_TREASURE_MAX_ODDS) {
    return false
  }
  return true
}

export function formatFirstTimeTreasureBadge(
  summary: FirstTimeTreasureSummary | null | undefined,
  horse: Pick<UpcomingHorse, "popularity" | "winOdds"> & { scratched?: boolean },
  mark: string | null | undefined,
  isDangerPopular = false
): string {
  return isFirstTimeTreasureHit(summary, horse, mark, isDangerPopular)
    ? FIRST_TIME_TREASURE_BADGE_LABEL
    : ""
}

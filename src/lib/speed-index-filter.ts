/**
 * 第4の独立お宝フィルター「スピード指数上位穴馬フィルター」（厳密PIT・独立判定モジュール）。
 *
 * 現行モーダル15軸・エンジンA/Bの点数計算・◎○▲☆△×印選出ロジック・
 * 危険人気馬判定・既存3大お宝フィルターには一切影響を与えない完全独立レイヤー。
 *
 * OOS厳密PIT検証（81,967走 / 2025〜2026年）で実証された高再現性シグナル：
 *   エンジンB（▲/☆）× 7番人気以下（10.0〜99.9倍）× 純粋15軸+6点以上・注意0軸
 *   × 厳密PIT独自スピード指数(csi15_avg3) レース内3位以内
 *   （単勝回収率 91.11% / 2025年 90.9%・2026年 91.3% / 最大DD 36,420円）
 */

import type { RaceEntry } from "@/lib/types"
import { horseIdentityKey, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"

export const SPEED_INDEX_TREASURE_BADGE_LABEL = "【穴・スピード指数上位】" as const
export const SPEED_INDEX_TREASURE_KENKON_TAG = "【穴・スピード指数上位合致】" as const
export const SPEED_INDEX_TREASURE_MIN_POP = 7
export const SPEED_INDEX_TREASURE_MIN_ODDS = 10
export const SPEED_INDEX_TREASURE_MAX_ODDS = 100
export const SPEED_INDEX_TREASURE_MIN_MODAL15_SCORE = 6
export const SPEED_INDEX_TREASURE_MAX_RANK = 3
export const SPEED_INDEX_TREASURE_IMPOST_COEFF = 1.5
export const SPEED_INDEX_TREASURE_BASE_CONST = 80

const BASE_WINDOW_DAYS = 1826
const BASE_MIN_OBS = 15
const RECENT_BIAS_DAYS = 14

export type SpeedIndexModal15Input = {
  pureScore: number
  hotCount: number
  coldCount: number
}

export type SpeedIndexTreasureSummary = {
  /** 平地レースかつ新馬戦・障害戦除外の対象レースか */
  eligible: boolean
  /** 厳密PIT独自スピード指数（近3走平均・斤量係数k=1.5） */
  csi15Avg3: number | null
  /** レース出走馬内での csi15Avg3 相対順位（1始まり・同点同順位） */
  rankInRace: number | null
  /** 有効指数を持つ出走頭数 */
  validFieldCount: number
  /** 条件③：純粋モーダル15軸合計点 >= +6点 かつ 注意（-4点）が 0軸 */
  passesModal15: boolean
  /** 条件④：csi15Avg3 がレース内3位以内（相対順位のみ・絶対値足切りなし） */
  passesSpeedRank: boolean
  /** 条件③・④をすべて満たすか（条件①②の印▲☆・人気・オッズ・危険除外は isSpeedIndexTreasureHit で最終判定） */
  baseQualified: boolean
  /** モーダル・乾坤一擲表示用の詳細テキスト */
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

function normalizeClassLabel(raw: string): string {
  const value = raw.normalize("NFKC").trim()
  if (!value) return ""
  if (value.includes("新馬") || value.includes("メイクデビュー")) return "新馬"
  if (value.includes("未勝利")) return "未勝利"
  if (value.includes("1勝") || value.includes("500万")) return "1勝"
  if (value.includes("2勝") || value.includes("1000万")) return "2勝"
  if (value.includes("3勝") || value.includes("1600万")) return "3勝"
  if (value === "重賞" || value.includes("重賞") || /(?:J\.?)?G[1-3ⅠⅡⅢ]/i.test(value)) return "重賞"
  if (value === "OP" || value === "L" || value.includes("オープン") || value.includes("リステッド")) return "OP"
  return value
}

function parseDateDays(iso: string): number {
  const ms = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)
  return Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : NaN
}

function parseRaceNoFromId(id: string): number {
  const match = /^\d{8}-\d{2}-(\d{2})-\d{2}$/.exec(id)
  return match ? Number(match[1]) : 0
}

function trimmedMean(values: number[]): number | null {
  if (values.length < BASE_MIN_OBS) return null
  let sum = 0
  for (const v of values) sum += v
  const mean = sum / values.length
  let sq = 0
  for (const v of values) {
    const d = v - mean
    sq += d * d
  }
  const sd = Math.sqrt(sq / values.length)
  if (sd <= 0) return mean
  const upper = mean + 2 * sd
  const lower = mean - 3 * sd
  let fSum = 0
  let fCount = 0
  for (const v of values) {
    if (v <= upper && v >= lower) {
      fSum += v
      fCount += 1
    }
  }
  return fCount >= 5 ? fSum / fCount : mean
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

function fallbackGoingBias(going: string): number {
  if (going === "良") return 0
  if (going === "稍重") return 5
  if (going === "重") return 11
  if (going === "不良") return 17
  return 0
}

function computeBaseTimePit(
  goodPodiums: readonly { dayOrd: number; venue: string; surface: string; distance: number; cls: string; timeSec: number }[],
  targetDayOrd: number,
  venue: string,
  surface: string,
  distance: number,
  cls: string
): number {
  const minOrd = targetDayOrd - BASE_WINDOW_DAYS
  const l1: number[] = []
  const l2: number[] = []
  const l3: number[] = []
  const l4: number[] = []
  for (const row of goodPodiums) {
    if (row.dayOrd >= targetDayOrd || row.dayOrd < minOrd) continue
    if (row.surface !== surface || row.distance !== distance) continue
    l4.push(row.timeSec)
    if (row.cls === cls) l3.push(row.timeSec)
    if (row.venue === venue) {
      l2.push(row.timeSec)
      if (row.cls === cls) l1.push(row.timeSec)
    }
  }
  const val = trimmedMean(l1) ?? trimmedMean(l2) ?? trimmedMean(l3) ?? trimmedMean(l4)
  if (val !== null) return val
  const speed = surface === "芝" ? 16.95 : 16.05
  return distance / speed
}

/**
 * 厳密PITで各出走馬の独自スピード指数近3走平均（csi15_avg3）を算出する。
 * 既にバッチパイプライン（import_jravan.py / predict_upcoming.py）で算出済みの
 * `horse.pitSpeedIndexAvg3` または `precomputedByKey` がある場合はそれを優先使用する。
 */
export function computeRacePitSpeedIndexAvg3(
  entries: readonly RaceEntry[],
  race: Pick<UpcomingRace, "meetingDate" | "horses">,
  precomputedByKey?: Readonly<Record<string, number | null | undefined>>
): Map<string, number> {
  const result = new Map<string, number>()
  const active = race.horses.filter((h) => !h.scratched)
  if (active.length === 0) return result

  const missingHorses: UpcomingHorse[] = []
  for (const horse of active) {
    const key = horseIdentityKey(horse)
    const pre =
      (precomputedByKey && Number.isFinite(precomputedByKey[key] ?? NaN) ? (precomputedByKey[key] as number) : null) ??
      (typeof horse.pitSpeedIndexAvg3 === "number" && Number.isFinite(horse.pitSpeedIndexAvg3)
        ? horse.pitSpeedIndexAvg3
        : null)
    if (pre !== null) {
      result.set(key, Math.round(pre * 10) / 10)
    } else {
      missingHorses.push(horse)
    }
  }

  if (missingHorses.length === 0 || entries.length === 0) return result

  const cutoffDate = (race.meetingDate ?? "").slice(0, 10)
  const targetNames = new Set(missingHorses.map((h) => compactHorseKey(h.name)).filter(Boolean))

  // 厳密PIT: 対象レース開催日より前の確定平地走のみ抽出
  const goodPodiums: { dayOrd: number; venue: string; surface: string; distance: number; cls: string; timeSec: number }[] = []
  const pastByHorse = new Map<string, RaceEntry[]>()
  const podiumByRaceKey = new Map<
    string,
    { date: string; dayOrd: number; venue: string; surface: string; raceNo: number; distance: number; cls: string; going: string; times: number[] }
  >()

  for (const entry of entries) {
    if (!entry || entry.finish <= 0) continue
    if (entry.surface !== "芝" && entry.surface !== "ダート") continue
    const eDate = (entry.date ?? "").slice(0, 10)
    if (cutoffDate.length === 10 && eDate.length === 10 && eDate >= cutoffDate) continue
    const dayOrd = parseDateDays(eDate)
    if (!Number.isFinite(dayOrd)) continue

    const tSec = entry.finishTimeSec
    const dist = entry.distance
    const validClock =
      tSec !== null &&
      Number.isFinite(tSec) &&
      tSec > 0 &&
      dist > 0 &&
      dist / tSec >= 13.5 &&
      dist / tSec <= (dist <= 1000 ? 18.8 : 18.2)

    const cls = normalizeClassLabel(entry.raceClass)
    if (validClock && tSec !== null && entry.finish <= 3) {
      if (entry.trackCondition === "良") {
        goodPodiums.push({ dayOrd, venue: entry.venue, surface: entry.surface, distance: dist, cls, timeSec: tSec })
      }
      const rk = entry.id.slice(0, 14)
      let bucket = podiumByRaceKey.get(rk)
      if (!bucket) {
        bucket = {
          date: eDate,
          dayOrd,
          venue: entry.venue,
          surface: entry.surface,
          raceNo: parseRaceNoFromId(entry.id),
          distance: dist,
          cls,
          going: entry.trackCondition,
          times: [],
        }
        podiumByRaceKey.set(rk, bucket)
      }
      bucket.times.push(tSec)
    }

    const hKey = compactHorseKey(entry.horse)
    if (validClock && targetNames.has(hKey)) {
      const list = pastByHorse.get(hKey)
      if (list) list.push(entry)
      else pastByHorse.set(hKey, [entry])
    }
  }

  const baseCache = new Map<string, number>()
  const getBase = (dayOrd: number, venue: string, surface: string, dist: number, cls: string) => {
    const ck = `${dayOrd}|${venue}|${surface}|${dist}|${cls}`
    const hit = baseCache.get(ck)
    if (hit !== undefined) return hit
    const computed = computeBaseTimePit(goodPodiums, dayOrd, venue, surface, dist, cls)
    baseCache.set(ck, computed)
    return computed
  }

  const raceList = [...podiumByRaceKey.values()]

  for (const horse of missingHorses) {
    const hKey = compactHorseKey(horse.name)
    const runs = pastByHorse.get(hKey)
    if (!runs || runs.length === 0) continue
    runs.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
    const recent3 = runs.slice(0, 3)

    const csiValues: number[] = []
    for (const run of recent3) {
      if (run.finishTimeSec === null) continue
      const rDate = run.date.slice(0, 10)
      const rOrd = parseDateDays(rDate)
      if (!Number.isFinite(rOrd)) continue
      const rNo = parseRaceNoFromId(run.id)
      const cls = normalizeClassLabel(run.raceClass)
      const baseTime = getBase(rOrd, run.venue, run.surface, run.distance, cls)
      const distIdx = 1000 / baseTime

      // 厳密PIT馬場差: 同日・同場・同馬場種別の発走前レース (raceNo < rNo) + 直近14日同馬場状態
      const sameDayDiffs: number[] = []
      const recentDiffs: number[] = []
      for (const peer of raceList) {
        if (peer.venue !== run.venue || peer.surface !== run.surface) continue
        if (peer.date === rDate && peer.raceNo > 0 && rNo > 0 && peer.raceNo < rNo) {
          const pb = getBase(peer.dayOrd, peer.venue, peer.surface, peer.distance, peer.cls)
          const pDistIdx = 1000 / pb
          const med = medianOf(peer.times.map((t) => (t - pb) * pDistIdx))
          if (med >= -35 && med <= 55) sameDayDiffs.push(med)
        } else if (peer.dayOrd < rOrd && peer.dayOrd >= rOrd - RECENT_BIAS_DAYS && peer.going === run.trackCondition) {
          const pb = getBase(peer.dayOrd, peer.venue, peer.surface, peer.distance, peer.cls)
          const pDistIdx = 1000 / pb
          const med = medianOf(peer.times.map((t) => (t - pb) * pDistIdx))
          if (med >= -35 && med <= 55) recentDiffs.push(med)
        }
      }

      const muPrior = recentDiffs.length >= 2 ? medianOf(recentDiffs) : fallbackGoingBias(run.trackCondition)
      let biasPts = muPrior
      if (sameDayDiffs.length > 0) {
        const wToday = sameDayDiffs.length / (sameDayDiffs.length + 2)
        const meanToday = sameDayDiffs.reduce((s, v) => s + v, 0) / sameDayDiffs.length
        biasPts = wToday * meanToday + (1 - wToday) * muPrior
      }
      biasPts = Math.max(-25, Math.min(45, biasPts))

      const impost = typeof run.impost === "number" && Number.isFinite(run.impost) ? run.impost : 55.0
      const csi15 =
        (baseTime - run.finishTimeSec) * distIdx +
        biasPts +
        (impost - 55.0) * SPEED_INDEX_TREASURE_IMPOST_COEFF +
        SPEED_INDEX_TREASURE_BASE_CONST
      if (Number.isFinite(csi15)) csiValues.push(csi15)
    }

    if (csiValues.length > 0) {
      const avg3 = csiValues.reduce((s, v) => s + v, 0) / csiValues.length
      result.set(horseIdentityKey(horse), Math.round(avg3 * 10) / 10)
    }
  }

  return result
}

export function emptySpeedIndexTreasureSummary(eligible = false): SpeedIndexTreasureSummary {
  return {
    eligible,
    csi15Avg3: null,
    rankInRace: null,
    validFieldCount: 0,
    passesModal15: false,
    passesSpeedRank: false,
    baseQualified: false,
    detailText: "",
  }
}

/**
 * レース全出走馬の厳密PIT独自スピード指数（csi15_avg3）相対順位を算出し、
 * 第4のお宝フィルター基礎条件（純粋15軸+6点以上・注意0軸 ＆ レース内3位以内）を評価する。
 */
export function evaluateRaceSpeedIndexFilter(
  entries: readonly RaceEntry[],
  race: Pick<UpcomingRace, "meetingDate" | "surface" | "raceName" | "raceCondition" | "horses">,
  modal15ByKey: ReadonlyMap<string, SpeedIndexModal15Input>,
  precomputedByKey?: Readonly<Record<string, number | null | undefined>>
): Map<string, SpeedIndexTreasureSummary> {
  const out = new Map<string, SpeedIndexTreasureSummary>()
  const eligible = !isMaidenOrJump(race)
  if (!eligible) {
    for (const horse of race.horses) {
      out.set(horseIdentityKey(horse), emptySpeedIndexTreasureSummary(false))
    }
    return out
  }

  const avg3ByKey = computeRacePitSpeedIndexAvg3(entries, race, precomputedByKey)
  const rankedList = [...avg3ByKey.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const rankByKey = new Map<string, number>()
  let curRank = 0
  let prevVal = Number.POSITIVE_INFINITY
  rankedList.forEach(([key, val], idx) => {
    if (val !== prevVal) curRank = idx + 1
    prevVal = val
    rankByKey.set(key, curRank)
  })
  const validFieldCount = rankedList.length

  for (const horse of race.horses) {
    const key = horseIdentityKey(horse)
    if (horse.scratched) {
      out.set(key, emptySpeedIndexTreasureSummary(false))
      continue
    }
    const csi15Avg3 = avg3ByKey.get(key) ?? null
    const rankInRace = rankByKey.get(key) ?? null
    const modal15 = modal15ByKey.get(key)
    const passesModal15 = Boolean(
      modal15 && modal15.pureScore >= SPEED_INDEX_TREASURE_MIN_MODAL15_SCORE && modal15.coldCount === 0
    )
    const passesSpeedRank = rankInRace !== null && rankInRace <= SPEED_INDEX_TREASURE_MAX_RANK
    const baseQualified = passesModal15 && passesSpeedRank
    const detailText =
      csi15Avg3 !== null && rankInRace !== null
        ? `PIT独自スピード指数(近3走平均) ${csi15Avg3.toFixed(1)}（レース内${rankInRace}位/${validFieldCount}頭） ／ 注意0軸`
        : ""

    out.set(key, {
      eligible: true,
      csi15Avg3,
      rankInRace,
      validFieldCount,
      passesModal15,
      passesSpeedRank,
      baseQualified,
      detailText,
    })
  }

  return out
}

/**
 * 厳密4条件すべての最終AND判定。
 * 1. エンジンB選出馬（▲ または ☆）
 * 2. 7番人気以下 かつ 単勝オッズ 10.0〜99.9倍
 * 3. 純粋モーダル15軸合計点 +6点以上 かつ 注意（-4点）0軸（summary.passesModal15）
 * 4. 厳密PIT独自スピード指数（csi15_avg3）がレース内3位以内（summary.passesSpeedRank）
 */
export function isSpeedIndexTreasureHit(
  summary: SpeedIndexTreasureSummary | null | undefined,
  horse: Pick<UpcomingHorse, "popularity" | "winOdds"> & { scratched?: boolean },
  mark: string | null | undefined,
  isDangerPopular = false
): boolean {
  if (!summary || !summary.eligible || !summary.baseQualified) return false
  if (horse.scratched || isDangerPopular) return false
  if (mark !== "▲" && mark !== "☆") return false
  const pop = Number(horse.popularity)
  const odds = Number(horse.winOdds)
  if (!Number.isFinite(pop) || pop < SPEED_INDEX_TREASURE_MIN_POP) return false
  if (!Number.isFinite(odds) || odds < SPEED_INDEX_TREASURE_MIN_ODDS || odds >= SPEED_INDEX_TREASURE_MAX_ODDS) {
    return false
  }
  return true
}

export function formatSpeedIndexTreasureBadge(
  summary: SpeedIndexTreasureSummary | null | undefined,
  horse: Pick<UpcomingHorse, "popularity" | "winOdds"> & { scratched?: boolean },
  mark: string | null | undefined,
  isDangerPopular = false
): string {
  return isSpeedIndexTreasureHit(summary, horse, mark, isDangerPopular)
    ? SPEED_INDEX_TREASURE_BADGE_LABEL
    : ""
}

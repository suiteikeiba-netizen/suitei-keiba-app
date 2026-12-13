/**
 * 芝の特定場×厳選血統6軸 深掘りOOS厳密PIT検証スクリプト
 *
 * 対象データ: ml/data/raw_race_entries.parquet（2016-12〜2026-12）
 * 評価期間（OOS）: 2025-01-01〜2026-12-13（新馬戦・障害戦除外）
 * 集計窓: 厳密Point-in-Time（対象レース発走日Dより前の直近5年間 [D-5年, D) の確定走破のみ集計）
 *
 * 厳選血統6軸（+3点 / -4点）:
 *   1. 種牡馬×コース（既存）
 *   2. 母父×コース（既存）
 *   3. 種牡馬×距離変更（5区分）
 *   4. 母父×距離変更（5区分）
 *   5. 種牡馬×前走脚質（4区分）
 *   6. 種牡馬×馬場状態（2区分：良 vs 道悪）
 *
 * 本番コード・ロック済みファイル・DBデータは一切変更しない独立検証スクリプト。
 */

import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const PARQUET_PATH = resolve(ROOT, "ml/data/raw_race_entries.parquet")
const PYTHON_EXE = existsSync(resolve(ROOT, "ml/.venv/Scripts/python.exe"))
  ? resolve(ROOT, "ml/.venv/Scripts/python.exe")
  : "python"

const OOS_START = "2025-01-01"
const HISTORY_LOAD_START = "2019-01-01"

const MAJOR_VENUES = ["札幌", "函館", "福島", "新潟", "東京", "中山", "中京", "京都", "阪神", "小倉"] as const
const FOCUS_VENUES = new Set(["阪神", "京都", "札幌"])

type RawRow = {
  id: string
  date: string
  raceKey: string
  horse: string
  venue: string
  surface: string
  distance: number
  raceClass: string
  sire: string
  broodmareSire: string
  jockey: string
  trainer: string
  gate: number
  runningStyle: string
  popularity: number
  trackCondition: string
  weightDiff: number | null
  finish: number
  winOdds: number
  placeOdds: number
  winPayout: number
  placePayout: number
  prevFinishRaw: number | null
  jockeyChangeRaw: string
  rideStreakRaw: string
  intervalRaw: string
  distanceChangeRaw: string
}

type EnrichedRow = RawRow & {
  isJump: boolean
  isShinba: boolean
  courseKey: string
  normClass: string
  prevFinish: number | null
  prevSurface: string
  prevDistance: number
  prevRunningStyle: string
  rideStreakBucket: string
  rotationBucket: string
  distChange3: string
  distChange5: string
  jockeySurfaceChange: string
  trackCond2: string
  popBucket: string
  weightBucket: string
  prevFinishBucket: string
  winReturn: number
  placeReturn: number
}

type BucketStat = {
  starts: number
  wins: number
  top3: number
  winReturn: number
  placeReturn: number
}

type MetricAgg = {
  starts: number
  wins: number
  top3: number
  winReturn: number
  placeReturn: number
}

function emptyAgg(): MetricAgg {
  return { starts: 0, wins: 0, top3: 0, winReturn: 0, placeReturn: 0 }
}

function addAgg(agg: MetricAgg, row: EnrichedRow) {
  agg.starts += 1
  if (row.finish === 1) agg.wins += 1
  if (row.finish <= 3) agg.top3 += 1
  agg.winReturn += row.winReturn
  agg.placeReturn += row.placeReturn
}

function fmtPct(num: number, den: number): string {
  if (den <= 0) return "  -  "
  return `${((num / den) * 100).toFixed(1)}%`
}

function fmtRoi(ret: number, starts: number): string {
  if (starts <= 0) return "  -  "
  return `${(ret / starts).toFixed(1)}%`
}

function padL(s: string, w: number): string {
  return s.length >= w ? s : " ".repeat(w - s.length) + s
}

function padR(s: string, w: number): string {
  return s.length >= w ? s : s + " ".repeat(w - s.length)
}

function formatTableRow(cols: string[], widths: number[]): string {
  return "| " + cols.map((c, i) => (i === 0 ? padR(c, widths[i]!) : padL(c, widths[i]!))).join(" | ") + " |"
}

function normalizeName(s: string): string {
  return s.replace(/[\s\u3000]+/g, "").trim()
}

function normalizeRaceClass(raw: string): string {
  const value = raw.normalize("NFKC").trim()
  if (!value) return ""
  if (value === "新馬" || value.includes("新馬") || value.includes("メイクデビュー")) return "新馬"
  if (value === "未勝利" || value.includes("未勝利") || value.includes("未出走")) return "未勝利"
  if (value === "1勝" || value.includes("1勝") || value.includes("500万")) return "1勝"
  if (value === "2勝" || value.includes("2勝") || value.includes("1000万")) return "2勝"
  if (value === "3勝" || value.includes("3勝") || value.includes("1600万")) return "3勝"
  if (value === "OP" || value === "L" || value.includes("オープン") || value.includes("リステッド")) return "OP"
  if (value === "重賞" || /^(?:J\.?)?G(?:1|2|3|I|II|III)$/i.test(value)) return "重賞"
  return value
}

function modalPopBucket(popularity: number): string {
  if (!Number.isFinite(popularity) || popularity <= 0) return ""
  return popularity <= 10 ? String(Math.trunc(popularity)) : "11+"
}

function modalWeightBucket(diff: number | null): string {
  if (diff === null || !Number.isFinite(diff)) return ""
  if (diff <= -10) return "m10"
  if (diff <= -4) return "m4"
  if (diff <= 3) return "even"
  if (diff <= 9) return "p4"
  return "p10"
}

function prevFinishBucket(finish: number | null): string {
  if (finish === null || !Number.isFinite(finish) || finish <= 0) return ""
  if (finish === 1) return "1"
  if (finish <= 3) return "2-3"
  if (finish <= 5) return "4-5"
  if (finish <= 9) return "6-9"
  return "10+"
}

function daysBetweenIso(earlier: string, later: string): number | null {
  const s = Date.parse(`${earlier.slice(0, 10)}T00:00:00Z`)
  const e = Date.parse(`${later.slice(0, 10)}T00:00:00Z`)
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null
  return Math.round((e - s) / 86_400_000)
}

function yearsAgoIso(isoDate: string, years: number): string {
  const y = Number(isoDate.slice(0, 4)) - years
  return `${y}${isoDate.slice(4, 10)}`
}

function loadRowsFromParquet(): RawRow[] {
  const pyCode = [
    "import sys, pandas as pd",
    "sys.stdout.reconfigure(encoding='utf-8')",
    `df = pd.read_parquet(r'${PARQUET_PATH.replace(/\\/g, "\\\\")}')`,
    `df = df[df['date'] >= '${HISTORY_LOAD_START}'].copy()`,
    "cols = ['id','date','horse','venue','surface','distance','race_class','sire','broodmare_sire','jockey','trainer','gate','running_style','popularity','track_condition','weight_diff','finish','win_odds','place_odds','win_payout','place_payout','prev_finish','jockey_change','ride_streak','interval','distance_change']",
    "df = df[cols]",
    "out = sys.stdout.write",
    "for row in df.itertuples(index=False, name=None):",
    "    parts = []",
    "    for v in row:",
    "        if v is None or (isinstance(v, float) and v != v):",
    "            parts.append('')",
    "        else:",
    "            parts.append(str(v).replace('\\t', ' ').replace('\\n', ' ').replace('\\r', ' '))",
    "    out('\\t'.join(parts) + '\\n')",
  ].join("\n")

  const proc = spawnSync(PYTHON_EXE, ["-c", pyCode], {
    encoding: "utf-8",
    maxBuffer: 512 * 1024 * 1024,
  })
  if (proc.status !== 0) {
    throw new Error(`parquet読み込みエラー: ${proc.stderr || proc.error?.message || "unknown"}`)
  }

  const lines = proc.stdout.split("\n")
  const rows: RawRow[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line) continue
    const c = line.split("\t")
    if (c.length < 26) continue
    const id = c[0]!
    const idParts = id.split("-")
    const raceKey = idParts.length >= 4 ? idParts.slice(0, 3).join("-") : id
    const finish = Number(c[16]) || 0
    if (finish <= 0) continue

    const weightDiffNum = c[15] === "" ? null : Number(c[15])
    const prevFinishNum = c[21] === "" ? null : Number(c[21])

    rows.push({
      id,
      date: c[1]!.slice(0, 10),
      raceKey,
      horse: normalizeName(c[2]!),
      venue: c[3]!.trim(),
      surface: c[4]!.trim(),
      distance: Number(c[5]) || 0,
      raceClass: c[6]!.trim(),
      sire: normalizeName(c[7]!),
      broodmareSire: normalizeName(c[8]!),
      jockey: normalizeName(c[9]!),
      trainer: normalizeName(c[10]!),
      gate: Number(c[11]) || 0,
      runningStyle: c[12]!.trim(),
      popularity: Number(c[13]) || 0,
      trackCondition: c[14]!.trim(),
      weightDiff: weightDiffNum !== null && Number.isFinite(weightDiffNum) ? weightDiffNum : null,
      finish,
      winOdds: Number(c[17]) || 0,
      placeOdds: Number(c[18]) || 0,
      winPayout: Number(c[19]) || 0,
      placePayout: Number(c[20]) || 0,
      prevFinishRaw: prevFinishNum !== null && Number.isFinite(prevFinishNum) && prevFinishNum > 0 ? prevFinishNum : null,
      jockeyChangeRaw: c[22]!.trim(),
      rideStreakRaw: c[23]!.trim(),
      intervalRaw: c[24]!.trim(),
      distanceChangeRaw: c[25]!.trim(),
    })
  }
  return rows
}

function enrichChronologically(rawRows: RawRow[]): EnrichedRow[] {
  rawRows.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))

  type HorsePrev = {
    date: string
    surface: string
    distance: number
    finish: number
    runningStyle: string
    jockey: string
    streakCount: number
  }
  const prevByHorse = new Map<string, HorsePrev>()
  const out: EnrichedRow[] = new Array(rawRows.length)

  for (let i = 0; i < rawRows.length; i += 1) {
    const r = rawRows[i]!
    const prev = r.horse ? prevByHorse.get(r.horse) : undefined

    const normClass = normalizeRaceClass(r.raceClass)
    const isJump = r.surface === "障害"
    const isShinba = normClass === "新馬"

    const prevFinish = prev ? prev.finish : r.prevFinishRaw
    const prevSurface = prev ? prev.surface : ""
    const prevDistance = prev ? prev.distance : 0
    const prevRunningStyle = prev ? prev.runningStyle : ""

    let rideStreakBucket = "テン乗り"
    let nextStreak = 1
    if (r.rideStreakRaw === "継続2戦目") {
      rideStreakBucket = "継続2戦目"
      nextStreak = 2
    } else if (r.rideStreakRaw === "3〜4戦目" || r.rideStreakRaw === "5戦目以上") {
      rideStreakBucket = "継続3戦目以上"
      nextStreak = Math.max(3, (prev && prev.jockey === r.jockey ? prev.streakCount : 2) + 1)
    } else if (prev && r.jockey && prev.jockey === r.jockey) {
      nextStreak = prev.streakCount + 1
      rideStreakBucket = nextStreak >= 3 ? "継続3戦目以上" : "継続2戦目"
    } else if (r.jockeyChangeRaw === "なし") {
      nextStreak = 2
      rideStreakBucket = "継続2戦目"
    }

    let rotationBucket = ""
    if (prev) {
      const days = daysBetweenIso(prev.date, r.date)
      if (days !== null && days >= 0) {
        if (days <= 10) rotationBucket = "連闘"
        else if (days <= 17) rotationBucket = "中1週"
        else if (days <= 31) rotationBucket = "中2〜3週"
        else if (days <= 66) rotationBucket = "中4〜8週"
        else rotationBucket = "休み明け"
      }
    } else if (r.intervalRaw) {
      if (r.intervalRaw === "中2週" || r.intervalRaw === "中3週") rotationBucket = "中2〜3週"
      else rotationBucket = r.intervalRaw
    }

    let distChange3 = ""
    let distChange5 = ""
    if (prev && prevDistance > 0 && r.distance > 0) {
      const diff = r.distance - prevDistance
      if (diff >= 400) {
        distChange3 = "距離延長"
        distChange5 = "大幅延長"
      } else if (diff > 0) {
        distChange3 = "距離延長"
        distChange5 = "延長"
      } else if (diff === 0) {
        distChange3 = "同距離"
        distChange5 = "同距離"
      } else if (diff <= -400) {
        distChange3 = "距離短縮"
        distChange5 = "大幅短縮"
      } else {
        distChange3 = "距離短縮"
        distChange5 = "短縮"
      }
    } else if (r.distanceChangeRaw) {
      distChange3 = r.distanceChangeRaw
      if (r.distanceChangeRaw === "同距離") distChange5 = "同距離"
      else if (r.distanceChangeRaw === "距離延長") distChange5 = "延長"
      else if (r.distanceChangeRaw === "距離短縮") distChange5 = "短縮"
    }

    let jockeySurfaceChange = ""
    if (prevSurface === "芝" && r.surface === "ダート") jockeySurfaceChange = "芝→ダート"
    else if (prevSurface === "ダート" && r.surface === "芝") jockeySurfaceChange = "ダート→芝"
    else if (prevSurface === "芝" && r.surface === "芝") jockeySurfaceChange = "芝→芝"
    else if (prevSurface === "ダート" && r.surface === "ダート") jockeySurfaceChange = "ダート→ダート"

    const tc = r.trackCondition
    const trackCond2 = tc === "良" ? "良" : tc === "稍重" || tc === "重" || tc === "不良" ? "道悪" : ""

    const winReturn = r.finish === 1 ? (r.winPayout > 0 ? r.winPayout : r.winOdds * 100) : 0
    const placeReturn = r.finish <= 3 ? (r.placePayout > 0 ? r.placePayout : r.placeOdds * 100) : 0

    out[i] = {
      ...r,
      isJump,
      isShinba,
      courseKey: `${r.venue}|${r.surface}|${r.distance}`,
      normClass,
      prevFinish,
      prevSurface,
      prevDistance,
      prevRunningStyle,
      rideStreakBucket,
      rotationBucket,
      distChange3,
      distChange5,
      jockeySurfaceChange,
      trackCond2,
      popBucket: modalPopBucket(r.popularity),
      weightBucket: prevFinish !== null ? modalWeightBucket(r.weightDiff) : "",
      prevFinishBucket: prevFinishBucket(prevFinish),
      winReturn,
      placeReturn,
    }

    if (r.horse) {
      prevByHorse.set(r.horse, {
        date: r.date,
        surface: r.surface,
        distance: r.distance,
        finish: r.finish,
        runningStyle: r.runningStyle,
        jockey: r.jockey,
        streakCount: nextStreak,
      })
    }
  }

  return out
}

/**
 * 現行15軸 + 厳選血統追加4軸（計19マップ：厳選血統6軸 = index 11, 12, 15, 16, 17, 18）
 */
class RollingPitIndex {
  private maps: Map<string, BucketStat>[] = Array.from({ length: 19 }, () => new Map<string, BucketStat>())
  public activeRows = 0

  private keysForHistory(r: EnrichedRow): (string | null)[] {
    const j = r.jockey
    const s = r.sire
    const b = r.broodmareSire
    const t = r.trainer
    const c = r.courseKey
    return [
      // 0..10 騎手11軸
      j ? `${j}|${c}` : null,
      j && r.gate >= 1 && r.gate <= 8 ? `${j}|${r.gate}` : null,
      j && r.runningStyle ? `${j}|${r.runningStyle}` : null,
      j && r.popBucket ? `${j}|${r.popBucket}` : null,
      j && r.normClass ? `${j}|${r.normClass}` : null,
      j && r.prevFinishBucket ? `${j}|${r.prevFinishBucket}` : null,
      j && r.distChange3 && r.prevFinish !== null ? `${j}|${r.distChange3}` : null,
      j && r.jockeySurfaceChange ? `${j}|${r.jockeySurfaceChange}` : null,
      j && r.weightBucket ? `${j}|${r.weightBucket}` : null,
      j && r.rotationBucket && r.prevFinish !== null ? `${j}|${r.rotationBucket}` : null,
      j && r.rideStreakBucket ? `${j}|${r.rideStreakBucket}` : null,
      // 11..14 コース4軸（11=種牡馬×コース、12=母父×コース）
      s ? `${s}|${c}` : null,
      b ? `${b}|${c}` : null,
      t ? `${t}|${c}` : null,
      r.gate >= 1 && r.gate <= 8 && r.runningStyle ? `${c}|${r.gate}|${r.runningStyle}` : null,
      // 15..18 厳選血統追加4軸
      s && r.distChange5 ? `${s}|${r.distChange5}` : null, // 15: 種牡馬×距離変更(5区分)
      b && r.distChange5 ? `${b}|${r.distChange5}` : null, // 16: 母父×距離変更(5区分)
      s && r.prevRunningStyle ? `${s}|${r.prevRunningStyle}` : null, // 17: 種牡馬×前走脚質(4区分)
      s && r.trackCond2 ? `${s}|${r.trackCond2}` : null, // 18: 種牡馬×馬場状態(2区分)
    ]
  }

  public keysForTarget(r: EnrichedRow): (string | null)[] {
    const j = r.jockey
    const s = r.sire
    const b = r.broodmareSire
    const t = r.trainer
    const c = r.courseKey
    const estStyle = r.prevRunningStyle
    return [
      j ? `${j}|${c}` : null,
      j && r.gate >= 1 && r.gate <= 8 ? `${j}|${r.gate}` : null,
      j && estStyle ? `${j}|${estStyle}` : null,
      j && r.popBucket ? `${j}|${r.popBucket}` : null,
      j && r.normClass ? `${j}|${r.normClass}` : null,
      j && r.prevFinishBucket ? `${j}|${r.prevFinishBucket}` : null,
      j && r.distChange3 && r.prevFinish !== null ? `${j}|${r.distChange3}` : null,
      j && r.jockeySurfaceChange ? `${j}|${r.jockeySurfaceChange}` : null,
      j && r.weightBucket ? `${j}|${r.weightBucket}` : null,
      j && r.rotationBucket && r.prevFinish !== null ? `${j}|${r.rotationBucket}` : null,
      j && r.rideStreakBucket ? `${j}|${r.rideStreakBucket}` : null,
      s ? `${s}|${c}` : null,
      b ? `${b}|${c}` : null,
      t ? `${t}|${c}` : null,
      r.gate >= 1 && r.gate <= 8 && estStyle ? `${c}|${r.gate}|${estStyle}` : null,
      s && r.distChange5 ? `${s}|${r.distChange5}` : null,
      b && r.distChange5 ? `${b}|${r.distChange5}` : null,
      s && r.prevRunningStyle ? `${s}|${r.prevRunningStyle}` : null,
      s && r.trackCond2 ? `${s}|${r.trackCond2}` : null,
    ]
  }

  public add(r: EnrichedRow) {
    if (r.isJump) return
    this.activeRows += 1
    const keys = this.keysForHistory(r)
    const w = r.finish === 1 ? 1 : 0
    const p = r.finish <= 3 ? 1 : 0
    for (let idx = 0; idx < keys.length; idx += 1) {
      const k = keys[idx]
      if (!k) continue
      const m = this.maps[idx]!
      const cur = m.get(k)
      if (cur) {
        cur.starts += 1
        cur.wins += w
        cur.top3 += p
        cur.winReturn += r.winReturn
        cur.placeReturn += r.placeReturn
      } else {
        m.set(k, { starts: 1, wins: w, top3: p, winReturn: r.winReturn, placeReturn: r.placeReturn })
      }
    }
  }

  public remove(r: EnrichedRow) {
    if (r.isJump) return
    this.activeRows -= 1
    const keys = this.keysForHistory(r)
    const w = r.finish === 1 ? 1 : 0
    const p = r.finish <= 3 ? 1 : 0
    for (let idx = 0; idx < keys.length; idx += 1) {
      const k = keys[idx]
      if (!k) continue
      const m = this.maps[idx]!
      const cur = m.get(k)
      if (!cur) continue
      cur.starts -= 1
      if (cur.starts <= 0) {
        m.delete(k)
      } else {
        cur.wins -= w
        cur.top3 -= p
        cur.winReturn -= r.winReturn
        cur.placeReturn -= r.placeReturn
      }
    }
  }

  public lookup(axisIdx: number, key: string | null): BucketStat | undefined {
    if (!key) return undefined
    return this.maps[axisIdx]!.get(key)
  }
}

type HorseSnap = {
  row: EnrichedRow
  score15: number
  cold15: number
  avgRoi15: number
  pedScore: number
  pedHot: number
  pedCold: number
}

function isPopularZone(r: EnrichedRow): boolean {
  return r.winOdds >= 1.5 && r.winOdds <= 9.9
}

function isDanger15(s: HorseSnap): boolean {
  return s.cold15 >= 3 || (isPopularZone(s.row) && s.cold15 >= 2)
}

function selectEngineAAndB(snaps: HorseSnap[]): { top2Ids: Set<string>; engineBId: string | null } {
  const byPop = [...snaps].sort((a, b) => {
    const pa = a.row.popularity > 0 ? a.row.popularity : 99
    const pb = b.row.popularity > 0 ? b.row.popularity : 99
    return pa - pb || a.row.id.localeCompare(b.row.id)
  })
  const top2Ids = new Set<string>()
  for (const s of byPop) {
    if (top2Ids.size >= 2) break
    if (!isDanger15(s) && s.row.winOdds > 0 && s.row.winOdds < 100) {
      top2Ids.add(s.row.id)
    }
  }

  let best: HorseSnap | null = null
  for (const s of snaps) {
    if (top2Ids.has(s.row.id)) continue
    if (s.score15 <= 0) continue
    if (s.row.winOdds <= 0 || s.row.winOdds >= 100) continue
    if (isDanger15(s)) continue
    if (!best || s.score15 > best.score15 || (s.score15 === best.score15 && s.avgRoi15 > best.avgRoi15)) {
      best = s
    }
  }
  return { top2Ids, engineBId: best ? best.row.id : null }
}

type TurfBandStats = {
  base: MetricAgg
  p6Any: MetricAgg
  p6Zero: MetricAgg
  p9Any: MetricAgg
  p9Zero: MetricAgg
}

function emptyTurfBand(): TurfBandStats {
  return { base: emptyAgg(), p6Any: emptyAgg(), p6Zero: emptyAgg(), p9Any: emptyAgg(), p9Zero: emptyAgg() }
}

type DeepCutoffReport = {
  minStarts: number
  // 検証A
  turfAll10: TurfBandStats
  turfFocus3: TurfBandStats
  turfByVenue: Record<string, TurfBandStats>
  // 検証B: 芝×3場 人気・オッズ帯別（base vs 厳選血統+6点以上・注意0軸）
  zoneB: {
    pop1_3_base: MetricAgg
    pop1_3_hit: MetricAgg
    pop4_6_base: MetricAgg
    pop4_6_hit: MetricAgg
    pop7_49_base: MetricAgg
    pop7_49_hit: MetricAgg
    pop7_99_base: MetricAgg
    pop7_99_hit: MetricAgg
    all_base: MetricAgg
    all_hit: MetricAgg
  }
  // 検証C: 現行15軸との独立AND掛け合わせ（芝×3場 ＋ 参考：芝全10場）
  crossC3: {
    top2_base: MetricAgg
    top2_and: MetricAgg
    m6All_base: MetricAgg
    m6All_and: MetricAgg
    m6Hole_base: MetricAgg
    m6Hole_and: MetricAgg
    m9All_base: MetricAgg
    m9All_and: MetricAgg
    m9Hole_base: MetricAgg
    m9Hole_and: MetricAgg
    ebAll_base: MetricAgg
    ebAll_and: MetricAgg
    ebHole_base: MetricAgg
    ebHole_and: MetricAgg
  }
  crossC10: {
    top2_base: MetricAgg
    top2_and: MetricAgg
    m6All_base: MetricAgg
    m6All_and: MetricAgg
    m6Hole_base: MetricAgg
    m6Hole_and: MetricAgg
    m9Hole_base: MetricAgg
    m9Hole_and: MetricAgg
    ebAll_base: MetricAgg
    ebAll_and: MetricAgg
    ebHole_base: MetricAgg
    ebHole_and: MetricAgg
  }
  // 検証D: 道悪（稍重・重・不良）限定 × 厳選血統+6点以上
  badTrack: {
    allBase: MetricAgg
    allP6Any: MetricAgg
    allP6Zero: MetricAgg
    turfBase: MetricAgg
    turfP6Any: MetricAgg
    turfP6Zero: MetricAgg
    turfFocus3Base: MetricAgg
    turfFocus3P6Any: MetricAgg
    turfFocus3P6Zero: MetricAgg
    dirtBase: MetricAgg
    dirtP6Any: MetricAgg
    dirtP6Zero: MetricAgg
  }
}

function createDeepReport(minStarts: number): DeepCutoffReport {
  const turfByVenue: Record<string, TurfBandStats> = {}
  for (const v of MAJOR_VENUES) turfByVenue[v] = emptyTurfBand()
  return {
    minStarts,
    turfAll10: emptyTurfBand(),
    turfFocus3: emptyTurfBand(),
    turfByVenue,
    zoneB: {
      pop1_3_base: emptyAgg(),
      pop1_3_hit: emptyAgg(),
      pop4_6_base: emptyAgg(),
      pop4_6_hit: emptyAgg(),
      pop7_49_base: emptyAgg(),
      pop7_49_hit: emptyAgg(),
      pop7_99_base: emptyAgg(),
      pop7_99_hit: emptyAgg(),
      all_base: emptyAgg(),
      all_hit: emptyAgg(),
    },
    crossC3: {
      top2_base: emptyAgg(),
      top2_and: emptyAgg(),
      m6All_base: emptyAgg(),
      m6All_and: emptyAgg(),
      m6Hole_base: emptyAgg(),
      m6Hole_and: emptyAgg(),
      m9All_base: emptyAgg(),
      m9All_and: emptyAgg(),
      m9Hole_base: emptyAgg(),
      m9Hole_and: emptyAgg(),
      ebAll_base: emptyAgg(),
      ebAll_and: emptyAgg(),
      ebHole_base: emptyAgg(),
      ebHole_and: emptyAgg(),
    },
    crossC10: {
      top2_base: emptyAgg(),
      top2_and: emptyAgg(),
      m6All_base: emptyAgg(),
      m6All_and: emptyAgg(),
      m6Hole_base: emptyAgg(),
      m6Hole_and: emptyAgg(),
      m9Hole_base: emptyAgg(),
      m9Hole_and: emptyAgg(),
      ebAll_base: emptyAgg(),
      ebAll_and: emptyAgg(),
      ebHole_base: emptyAgg(),
      ebHole_and: emptyAgg(),
    },
    badTrack: {
      allBase: emptyAgg(),
      allP6Any: emptyAgg(),
      allP6Zero: emptyAgg(),
      turfBase: emptyAgg(),
      turfP6Any: emptyAgg(),
      turfP6Zero: emptyAgg(),
      turfFocus3Base: emptyAgg(),
      turfFocus3P6Any: emptyAgg(),
      turfFocus3P6Zero: emptyAgg(),
      dirtBase: emptyAgg(),
      dirtP6Any: emptyAgg(),
      dirtP6Zero: emptyAgg(),
    },
  }
}

function recordTurfBand(tb: TurfBandStats, r: EnrichedRow, pedScore: number, pedCold: number) {
  addAgg(tb.base, r)
  if (pedScore >= 6) {
    addAgg(tb.p6Any, r)
    if (pedCold === 0) addAgg(tb.p6Zero, r)
  }
  if (pedScore >= 9) {
    addAgg(tb.p9Any, r)
    if (pedCold === 0) addAgg(tb.p9Zero, r)
  }
}

function emitMetricLine(label: string, a: MetricAgg, widths: number[]): string {
  return formatTableRow(
    [label, String(a.starts), fmtPct(a.wins, a.starts), fmtPct(a.top3, a.starts), fmtRoi(a.winReturn, a.starts), fmtRoi(a.placeReturn, a.starts)],
    widths
  )
}

function main() {
  const t0 = Date.now()
  const lines: string[] = []
  const log = (s = "") => {
    console.log(s)
    lines.push(s)
  }

  log("【芝の特定場×厳選血統6軸 深掘りOOS厳密PIT検証レポート】")
  log(`実行日時: ${new Date().toISOString().slice(0, 19).replace("T", " ")}`)
  log("データソース: ml/data/raw_race_entries.parquet")
  log("厳選血統6軸(+3/-4): 種牡馬×コース・母父×コース・種牡馬×距離変更5区分・母父×距離変更5区分・種牡馬×前走脚質4区分・種牡馬×馬場状態2区分")
  log("")

  const rawRows = loadRowsFromParquet()
  const allRows = enrichChronologically(rawRows)

  const datesOrder: string[] = []
  const byDate = new Map<string, EnrichedRow[]>()
  for (const r of allRows) {
    let list = byDate.get(r.date)
    if (!list) {
      list = []
      byDate.set(r.date, list)
      datesOrder.push(r.date)
    }
    list.push(r)
  }

  const index = new RollingPitIndex()
  const reports: DeepCutoffReport[] = [createDeepReport(10), createDeepReport(15)]

  let leftDateIdx = 0
  let oosEvalRunners = 0
  let oosEvalRaces = 0
  let oosTurfRunners = 0
  let oosTurfFocus3Runners = 0
  let windowSizeSum = 0
  let windowDaysCount = 0

  for (let dIdx = 0; dIdx < datesOrder.length; dIdx += 1) {
    const date = datesOrder[dIdx]!
    const cutoff5y = yearsAgoIso(date, 5)

    while (leftDateIdx < dIdx && datesOrder[leftDateIdx]! < cutoff5y) {
      const oldRows = byDate.get(datesOrder[leftDateIdx]!)!
      for (const oldRow of oldRows) index.remove(oldRow)
      leftDateIdx += 1
    }

    const dayRows = byDate.get(date)!

    if (date >= OOS_START) {
      windowSizeSum += index.activeRows
      windowDaysCount += 1

      const races = new Map<string, EnrichedRow[]>()
      for (const r of dayRows) {
        if (r.isJump || r.isShinba) continue
        let list = races.get(r.raceKey)
        if (!list) {
          list = []
          races.set(r.raceKey, list)
        }
        list.push(r)
      }

      for (const raceRows of races.values()) {
        oosEvalRaces += 1
        oosEvalRunners += raceRows.length

        for (const r of raceRows) {
          if (r.surface === "芝") {
            oosTurfRunners += 1
            if (FOCUS_VENUES.has(r.venue)) oosTurfFocus3Runners += 1
          }
        }

        for (const rep of reports) {
          const minS = rep.minStarts
          const snaps: HorseSnap[] = []

          for (const r of raceRows) {
            const keys = index.keysForTarget(r)

            let hot15 = 0
            let cold15 = 0
            let valid15 = 0
            let roiSum15 = 0

            let pedHot = 0
            let pedCold = 0

            for (let ax = 0; ax < 19; ax += 1) {
              const stat = index.lookup(ax, keys[ax] ?? null)
              if (!stat || stat.starts < minS) continue
              const winRoi = stat.winReturn / stat.starts
              const placeRoi = stat.placeReturn / stat.starts
              const isHot = winRoi >= 100 || placeRoi >= 100
              const isCold = !isHot && winRoi <= 50 && placeRoi <= 50

              if (ax < 15) {
                valid15 += 1
                roiSum15 += (winRoi + placeRoi) / 2
                if (isHot) hot15 += 1
                else if (isCold) cold15 += 1
              }
              if (ax === 11 || ax === 12 || ax >= 15) {
                if (isHot) pedHot += 1
                else if (isCold) pedCold += 1
              }
            }

            snaps.push({
              row: r,
              score15: hot15 * 3 - cold15 * 4,
              cold15,
              avgRoi15: valid15 > 0 ? roiSum15 / valid15 : 0,
              pedScore: pedHot * 3 - pedCold * 4,
              pedHot,
              pedCold,
            })
          }

          const { top2Ids, engineBId } = selectEngineAAndB(snaps)

          for (const s of snaps) {
            const r = s.row
            const isTurf = r.surface === "芝"
            const isDirt = r.surface === "ダート"
            const isFocus3 = FOCUS_VENUES.has(r.venue)
            const pedHit6Zero = s.pedScore >= 6 && s.pedCold === 0
            const isHole99 = r.popularity >= 7 && r.winOdds >= 10.0 && r.winOdds <= 99.9
            const isTop2 = top2Ids.has(r.id)
            const isEb = engineBId === r.id

            // 検証A: 芝限定
            if (isTurf) {
              recordTurfBand(rep.turfAll10, r, s.pedScore, s.pedCold)
              if (isFocus3) recordTurfBand(rep.turfFocus3, r, s.pedScore, s.pedCold)
              const vb = rep.turfByVenue[r.venue]
              if (vb) recordTurfBand(vb, r, s.pedScore, s.pedCold)
            }

            // 検証B: 芝 × 阪神・京都・札幌 × 人気帯・オッズ帯別（厳選血統+6点以上・注意0軸）
            if (isTurf && isFocus3) {
              addAgg(rep.zoneB.all_base, r)
              if (pedHit6Zero) addAgg(rep.zoneB.all_hit, r)

              if (r.popularity >= 1 && r.popularity <= 3 && r.winOdds >= 1.5 && r.winOdds <= 9.9) {
                addAgg(rep.zoneB.pop1_3_base, r)
                if (pedHit6Zero) addAgg(rep.zoneB.pop1_3_hit, r)
              }
              if (r.popularity >= 4 && r.popularity <= 6 && r.winOdds >= 5.0 && r.winOdds <= 19.9) {
                addAgg(rep.zoneB.pop4_6_base, r)
                if (pedHit6Zero) addAgg(rep.zoneB.pop4_6_hit, r)
              }
              if (r.popularity >= 7 && r.winOdds >= 10.0 && r.winOdds <= 49.9) {
                addAgg(rep.zoneB.pop7_49_base, r)
                if (pedHit6Zero) addAgg(rep.zoneB.pop7_49_hit, r)
              }
              if (isHole99) {
                addAgg(rep.zoneB.pop7_99_base, r)
                if (pedHit6Zero) addAgg(rep.zoneB.pop7_99_hit, r)
              }
            }

            // 検証C: 現行15軸スコアとの独立AND掛け合わせ
            if (isTurf && isFocus3) {
              if (isTop2) {
                addAgg(rep.crossC3.top2_base, r)
                if (pedHit6Zero) addAgg(rep.crossC3.top2_and, r)
              }
              if (s.score15 >= 6) {
                addAgg(rep.crossC3.m6All_base, r)
                if (pedHit6Zero) addAgg(rep.crossC3.m6All_and, r)
                if (isHole99) {
                  addAgg(rep.crossC3.m6Hole_base, r)
                  if (pedHit6Zero) addAgg(rep.crossC3.m6Hole_and, r)
                }
              }
              if (s.score15 >= 9) {
                addAgg(rep.crossC3.m9All_base, r)
                if (pedHit6Zero) addAgg(rep.crossC3.m9All_and, r)
                if (isHole99) {
                  addAgg(rep.crossC3.m9Hole_base, r)
                  if (pedHit6Zero) addAgg(rep.crossC3.m9Hole_and, r)
                }
              }
              if (isEb) {
                addAgg(rep.crossC3.ebAll_base, r)
                if (pedHit6Zero) addAgg(rep.crossC3.ebAll_and, r)
                if (isHole99) {
                  addAgg(rep.crossC3.ebHole_base, r)
                  if (pedHit6Zero) addAgg(rep.crossC3.ebHole_and, r)
                }
              }
            }
            if (isTurf) {
              if (isTop2) {
                addAgg(rep.crossC10.top2_base, r)
                if (pedHit6Zero) addAgg(rep.crossC10.top2_and, r)
              }
              if (s.score15 >= 6) {
                addAgg(rep.crossC10.m6All_base, r)
                if (pedHit6Zero) addAgg(rep.crossC10.m6All_and, r)
                if (isHole99) {
                  addAgg(rep.crossC10.m6Hole_base, r)
                  if (pedHit6Zero) addAgg(rep.crossC10.m6Hole_and, r)
                }
              }
              if (s.score15 >= 9 && isHole99) {
                addAgg(rep.crossC10.m9Hole_base, r)
                if (pedHit6Zero) addAgg(rep.crossC10.m9Hole_and, r)
              }
              if (isEb) {
                addAgg(rep.crossC10.ebAll_base, r)
                if (pedHit6Zero) addAgg(rep.crossC10.ebAll_and, r)
                if (isHole99) {
                  addAgg(rep.crossC10.ebHole_base, r)
                  if (pedHit6Zero) addAgg(rep.crossC10.ebHole_and, r)
                }
              }
            }

            // 検証D: 道悪（稍重・重・不良）限定 × 厳選血統+6点以上
            if (r.trackCond2 === "道悪") {
              addAgg(rep.badTrack.allBase, r)
              if (s.pedScore >= 6) {
                addAgg(rep.badTrack.allP6Any, r)
                if (s.pedCold === 0) addAgg(rep.badTrack.allP6Zero, r)
              }
              if (isTurf) {
                addAgg(rep.badTrack.turfBase, r)
                if (s.pedScore >= 6) {
                  addAgg(rep.badTrack.turfP6Any, r)
                  if (s.pedCold === 0) addAgg(rep.badTrack.turfP6Zero, r)
                }
                if (isFocus3) {
                  addAgg(rep.badTrack.turfFocus3Base, r)
                  if (s.pedScore >= 6) {
                    addAgg(rep.badTrack.turfFocus3P6Any, r)
                    if (s.pedCold === 0) addAgg(rep.badTrack.turfFocus3P6Zero, r)
                  }
                }
              } else if (isDirt) {
                addAgg(rep.badTrack.dirtBase, r)
                if (s.pedScore >= 6) {
                  addAgg(rep.badTrack.dirtP6Any, r)
                  if (s.pedCold === 0) addAgg(rep.badTrack.dirtP6Zero, r)
                }
              }
            }
          }
        }
      }
    }

    for (const r of dayRows) index.add(r)
  }

  const avgWindow = windowDaysCount > 0 ? Math.round(windowSizeSum / windowDaysCount) : 0
  log("【検証条件サマリー】")
  log(`・OOS評価期間: ${OOS_START} 〜 ${datesOrder[datesOrder.length - 1]} (${windowDaysCount}開催日)`)
  log(`・OOS評価対象（新馬・障害除外）: ${oosEvalRunners.toLocaleString()}走（${oosEvalRaces.toLocaleString()}レース）`)
  log(`・うち芝全10場: ${oosTurfRunners.toLocaleString()}走 ／ 芝×阪神・京都・札幌3場: ${oosTurfFocus3Runners.toLocaleString()}走`)
  log(`・直近5年厳密PIT参照データ平均: ${avgWindow.toLocaleString()}走（date < 対象日・前走脚質参照）`)
  log("")

  const w6 = [38, 9, 8, 8, 8, 8]
  const sep6 = "|" + w6.map((w) => "-".repeat(w + 2)).join("|") + "|"

  for (const rep of reports) {
    log("================================================================================")
    log(`【足切り条件：最低 ${rep.minStarts}走以上】 芝×特定場×厳選血統6軸 深掘り結果`)
    log("================================================================================")
    log("")

    // 検証A
    log(`■ 検証A：芝限定 × 厳選血統6軸スコア帯別（全10場 ／ 阪神・京都・札幌3場 ／ 10場別内訳）`)
    log(formatTableRow(["区分・条件", "該当頭数", "勝率", "複勝率", "単回収", "複回収"], w6))
    log(sep6)
    const emitBandGroup = (prefix: string, tb: TurfBandStats) => {
      log(emitMetricLine(`${prefix} 全体ベースライン`, tb.base, w6))
      log(emitMetricLine(`${prefix} +6点以上（注意制限なし）`, tb.p6Any, w6))
      log(emitMetricLine(`${prefix} +6点以上（注意0軸）`, tb.p6Zero, w6))
      log(emitMetricLine(`${prefix} +9点以上（注意制限なし）`, tb.p9Any, w6))
      log(emitMetricLine(`${prefix} +9点以上（注意0軸）`, tb.p9Zero, w6))
    }
    emitBandGroup("芝・全10場", rep.turfAll10)
    emitBandGroup("芝・阪神/京都/札幌3場", rep.turfFocus3)
    log("")

    log(`■ 検証A（内訳）：芝・主要10場別（厳選血統 +6点以上・注意0軸 ／ +9点以上・注意0軸）`)
    const wVenue = [12, 9, 8, 8, 8, 8, 9, 8, 8]
    log(formatTableRow(["競馬場", "+6頭数", "+6勝率", "+6複勝率", "+6単回収", "+6複回収", "+9頭数", "+9単回収", "+9複回収"], wVenue))
    log("|" + wVenue.map((w) => "-".repeat(w + 2)).join("|") + "|")
    for (const v of MAJOR_VENUES) {
      const tb = rep.turfByVenue[v]!
      const tag = FOCUS_VENUES.has(v) ? `${v}(3場)` : v
      log(
        formatTableRow(
          [
            tag,
            String(tb.p6Zero.starts),
            fmtPct(tb.p6Zero.wins, tb.p6Zero.starts),
            fmtPct(tb.p6Zero.top3, tb.p6Zero.starts),
            fmtRoi(tb.p6Zero.winReturn, tb.p6Zero.starts),
            fmtRoi(tb.p6Zero.placeReturn, tb.p6Zero.starts),
            String(tb.p9Zero.starts),
            fmtRoi(tb.p9Zero.winReturn, tb.p9Zero.starts),
            fmtRoi(tb.p9Zero.placeReturn, tb.p9Zero.starts),
          ],
          wVenue
        )
      )
    }
    log("")

    // 検証B
    log(`■ 検証B：芝 × 阪神・京都・札幌3場 × 人気帯・オッズ帯別（厳選血統+6点以上・注意0軸）`)
    log(formatTableRow(["人気帯・オッズ帯（ベース vs 厳選血統）", "該当頭数", "勝率", "複勝率", "単回収", "複回収"], w6))
    log(sep6)
    log(emitMetricLine("全人気帯（芝3場ベース）", rep.zoneB.all_base, w6))
    log(emitMetricLine("全人気帯 × 厳選血統+6(注意0)", rep.zoneB.all_hit, w6))
    log(emitMetricLine("1〜3人気・1.5-9.9倍（ベース）", rep.zoneB.pop1_3_base, w6))
    log(emitMetricLine("1〜3人気・1.5-9.9倍 × 厳選血統+6(注0)", rep.zoneB.pop1_3_hit, w6))
    log(emitMetricLine("4〜6人気・5.0-19.9倍（ベース）", rep.zoneB.pop4_6_base, w6))
    log(emitMetricLine("4〜6人気・5.0-19.9倍 × 厳選血統+6(注0)", rep.zoneB.pop4_6_hit, w6))
    log(emitMetricLine("7人気以下・10.0-49.9倍（ベース）", rep.zoneB.pop7_49_base, w6))
    log(emitMetricLine("7人気以下・10.0-49.9倍 × 厳選血統+6(注0)", rep.zoneB.pop7_49_hit, w6))
    log(emitMetricLine("7人気以下・10.0-99.9倍（ベース）", rep.zoneB.pop7_99_base, w6))
    log(emitMetricLine("7人気以下・10.0-99.9倍 × 厳選血統+6(注0)", rep.zoneB.pop7_99_hit, w6))
    log("")

    // 検証C
    log(`■ 検証C：現行15軸スコアとの独立AND掛け合わせ（芝 × 阪神・京都・札幌3場）`)
    log(formatTableRow(["現行15軸条件（単体 vs AND厳選血統+6・注0）", "該当頭数", "勝率", "複勝率", "単回収", "複回収"], w6))
    log(sep6)
    const c3 = rep.crossC3
    log(emitMetricLine("エンジンA上位◎○相当（単体）", c3.top2_base, w6))
    log(emitMetricLine("エンジンA上位◎○ × 厳選血統+6(注0)", c3.top2_and, w6))
    log(emitMetricLine("現行15軸+6点以上・全人気（単体）", c3.m6All_base, w6))
    log(emitMetricLine("現行15軸+6点以上・全人気 × 厳選血統+6(注0)", c3.m6All_and, w6))
    log(emitMetricLine("現行15軸+6点以上・7人気10-99倍（単体）", c3.m6Hole_base, w6))
    log(emitMetricLine("現行15軸+6点以上・7人気10-99倍 × 血統+6(注0)", c3.m6Hole_and, w6))
    log(emitMetricLine("現行15軸+9点以上・全人気（単体）", c3.m9All_base, w6))
    log(emitMetricLine("現行15軸+9点以上・全人気 × 厳選血統+6(注0)", c3.m9All_and, w6))
    log(emitMetricLine("現行15軸+9点以上・7人気10-99倍（単体）", c3.m9Hole_base, w6))
    log(emitMetricLine("現行15軸+9点以上・7人気10-99倍 × 血統+6(注0)", c3.m9Hole_and, w6))
    log(emitMetricLine("エンジンB選出▲相当・全対象（単体）", c3.ebAll_base, w6))
    log(emitMetricLine("エンジンB選出▲相当・全対象 × 血統+6(注0)", c3.ebAll_and, w6))
    log(emitMetricLine("エンジンB選出▲相当・7人気10-99倍（単体）", c3.ebHole_base, w6))
    log(emitMetricLine("エンジンB選出▲相当・7人気10-99倍 × 血統+6(注0)", c3.ebHole_and, w6))
    log("")

    log(`■ 検証C（参考）：現行15軸スコアとの独立AND掛け合わせ（芝・全10場）`)
    log(formatTableRow(["現行15軸条件（芝全10場：単体 vs AND）", "該当頭数", "勝率", "複勝率", "単回収", "複回収"], w6))
    log(sep6)
    const c10 = rep.crossC10
    log(emitMetricLine("エンジンA上位◎○相当（単体）", c10.top2_base, w6))
    log(emitMetricLine("エンジンA上位◎○ × 厳選血統+6(注0)", c10.top2_and, w6))
    log(emitMetricLine("現行15軸+6点以上・全人気（単体）", c10.m6All_base, w6))
    log(emitMetricLine("現行15軸+6点以上・全人気 × 厳選血統+6(注0)", c10.m6All_and, w6))
    log(emitMetricLine("現行15軸+6点以上・7人気10-99倍（単体）", c10.m6Hole_base, w6))
    log(emitMetricLine("現行15軸+6点以上・7人気10-99倍 × 血統+6(注0)", c10.m6Hole_and, w6))
    log(emitMetricLine("現行15軸+9点以上・7人気10-99倍（単体）", c10.m9Hole_base, w6))
    log(emitMetricLine("現行15軸+9点以上・7人気10-99倍 × 血統+6(注0)", c10.m9Hole_and, w6))
    log(emitMetricLine("エンジンB選出▲相当・全対象（単体）", c10.ebAll_base, w6))
    log(emitMetricLine("エンジンB選出▲相当・全対象 × 血統+6(注0)", c10.ebAll_and, w6))
    log(emitMetricLine("エンジンB選出▲相当・7人気10-99倍（単体）", c10.ebHole_base, w6))
    log(emitMetricLine("エンジンB選出▲相当・7人気10-99倍 × 血統+6(注0)", c10.ebHole_and, w6))
    log("")

    // 検証D
    log(`■ 検証D：道悪（稍重・重・不良）限定 × 厳選血統6軸スコア +6点以上`)
    log(formatTableRow(["道悪区分・条件", "該当頭数", "勝率", "複勝率", "単回収", "複回収"], w6))
    log(sep6)
    const bt = rep.badTrack
    log(emitMetricLine("道悪全体（ベースライン）", bt.allBase, w6))
    log(emitMetricLine("道悪全体 × 厳選血統+6（制限なし）", bt.allP6Any, w6))
    log(emitMetricLine("道悪全体 × 厳選血統+6（注意0軸）", bt.allP6Zero, w6))
    log(emitMetricLine("芝・道悪（ベースライン）", bt.turfBase, w6))
    log(emitMetricLine("芝・道悪 × 厳選血統+6（制限なし）", bt.turfP6Any, w6))
    log(emitMetricLine("芝・道悪 × 厳選血統+6（注意0軸）", bt.turfP6Zero, w6))
    log(emitMetricLine("芝・道悪×3場（ベースライン）", bt.turfFocus3Base, w6))
    log(emitMetricLine("芝・道悪×3場 × 厳選血統+6（制限なし）", bt.turfFocus3P6Any, w6))
    log(emitMetricLine("芝・道悪×3場 × 厳選血統+6（注意0軸）", bt.turfFocus3P6Zero, w6))
    log(emitMetricLine("ダート・道悪（ベースライン）", bt.dirtBase, w6))
    log(emitMetricLine("ダート・道悪 × 厳選血統+6（制限なし）", bt.dirtP6Any, w6))
    log(emitMetricLine("ダート・道悪 × 厳選血統+6（注意0軸）", bt.dirtP6Zero, w6))
    log("")
  }

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1)
  log(`検証完了（所要時間: ${elapsed}秒）`)

  const docsDir = resolve(ROOT, "docs")
  if (!existsSync(docsDir)) mkdirSync(docsDir, { recursive: true })
  const outPath = resolve(docsDir, "pedigree-turf-deep-report.txt")
  writeFileSync(outPath, lines.join("\n") + "\n", "utf-8")
  console.log(`\nレポート保存先: ${outPath}`)
}

main()

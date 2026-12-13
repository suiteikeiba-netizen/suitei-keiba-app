/**
 * 血統条件別統計軸（6軸追加・全21軸）OOS厳密PITバックテスト検証スクリプト
 *
 * 対象データ: ml/data/raw_race_entries.parquet（2016-12〜2026-12）
 * 評価期間（OOS）: 2025-01-01〜2026-12-13（新馬戦・障害戦除外）
 * 集計窓: 厳密Point-in-Time（対象レース発走日Dより前の直近5年間 [D-5年, D) の確定走破のみ集計）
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
const HISTORY_LOAD_START = "2019-01-01" // 2020-01-01以降の5年窓＋前走情報復元用に余裕を持って読み込み

const MAJOR_VENUES = ["札幌", "函館", "福島", "新潟", "東京", "中山", "中京", "京都", "阪神", "小倉"] as const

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
  // PITで確定済みの前走由来特徴量（対象レース発走前に入手可能）
  prevFinish: number | null
  prevSurface: string
  prevVenue: string
  prevDistance: number
  prevRunningStyle: string
  rideStreakBucket: string
  rotationBucket: string
  distChange3: string // 現行15軸（騎手×距離変更）用
  distChange5: string // 拡張血統軸（種牡馬/母父×距離変更 5区分）用
  jockeySurfaceChange: string // 現行15軸（騎手×コース替わり）用
  sireCourseChange4: string // 拡張血統軸（種牡馬×コース替わり 4区分）用
  trackCond2: string // 良 / 道悪
  trackCond4: string // 良 / 稍重 / 重 / 不良
  gate3: string // 内枠(1-3) / 中枠(4-6) / 外枠(7-8)
  popBucket: string
  weightBucket: string
  prevFinishBucket: string
  winReturn: number // 100円あたりの単勝払戻（円）
  placeReturn: number // 100円あたりの複勝払戻（円）
}

type BucketStat = {
  starts: number
  wins: number
  top3: number
  winReturn: number
  placeReturn: number
}

type AxisEval = {
  id: number
  name: string
  isPedigree6: boolean
  isPedigreeAll: boolean
  valid: boolean
  kind: "hot" | "cold" | "neutral"
  starts: number
  winRoi: number
  placeRoi: number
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
    venue: string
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
    const prevVenue = prev ? prev.venue : ""
    const prevDistance = prev ? prev.distance : 0
    const prevRunningStyle = prev ? prev.runningStyle : ""

    // 乗り替わり・継続騎乗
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

    // ローテーション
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

    // 距離変更（3区分＆5区分）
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

    // 騎手×コース替わり（現行4区分：芝→ダート／ダート→芝／芝→芝／ダート→ダート）
    let jockeySurfaceChange = ""
    if (prevSurface === "芝" && r.surface === "ダート") jockeySurfaceChange = "芝→ダート"
    else if (prevSurface === "ダート" && r.surface === "芝") jockeySurfaceChange = "ダート→芝"
    else if (prevSurface === "芝" && r.surface === "芝") jockeySurfaceChange = "芝→芝"
    else if (prevSurface === "ダート" && r.surface === "ダート") jockeySurfaceChange = "ダート→ダート"

    // 血統⑰ 種牡馬×コース替わり（4区分：同コース／芝→ダート／ダート→芝／同種別内替わり）
    let sireCourseChange4 = ""
    if (prev && (prevSurface === "芝" || prevSurface === "ダート") && (r.surface === "芝" || r.surface === "ダート")) {
      if (prevSurface === "芝" && r.surface === "ダート") sireCourseChange4 = "芝→ダート"
      else if (prevSurface === "ダート" && r.surface === "芝") sireCourseChange4 = "ダート→芝"
      else if (prevVenue === r.venue && prevDistance === r.distance) sireCourseChange4 = "同コース"
      else sireCourseChange4 = "同種別替わり"
    }

    // 馬場状態（2区分・4区分）
    const tc = r.trackCondition
    const trackCond2 = tc === "良" ? "良" : tc === "稍重" || tc === "重" || tc === "不良" ? "道悪" : ""
    const trackCond4 = tc === "良" || tc === "稍重" || tc === "重" || tc === "不良" ? tc : ""

    // 枠順3区分
    const gate3 = r.gate >= 1 && r.gate <= 3 ? "内枠" : r.gate >= 4 && r.gate <= 6 ? "中枠" : r.gate >= 7 && r.gate <= 8 ? "外枠" : ""

    // 100円あたり払戻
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
      prevVenue,
      prevDistance,
      prevRunningStyle,
      rideStreakBucket,
      rotationBucket,
      distChange3,
      distChange5,
      jockeySurfaceChange,
      sireCourseChange4,
      trackCond2,
      trackCond4,
      gate3,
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
        venue: r.venue,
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
 * 21軸 + 参考用(⑱4区分)のハッシュマップ管理（スライディング5年窓・厳密PIT）
 */
class RollingPitIndex {
  // 軸1..22 (22は⑱馬場状態4区分参考用)
  private maps: Map<string, BucketStat>[] = Array.from({ length: 22 }, () => new Map<string, BucketStat>())
  public activeRows = 0

  private keysForHistory(r: EnrichedRow): (string | null)[] {
    const j = r.jockey
    const s = r.sire
    const b = r.broodmareSire
    const t = r.trainer
    const c = r.courseKey
    return [
      // 1..11 騎手11軸
      j ? `${j}|${c}` : null, // 1. 騎手×コース
      j && r.gate >= 1 && r.gate <= 8 ? `${j}|${r.gate}` : null, // 2. 騎手×枠順
      j && r.runningStyle ? `${j}|${r.runningStyle}` : null, // 3. 騎手×脚質（過去走は確定脚質）
      j && r.popBucket ? `${j}|${r.popBucket}` : null, // 4. 騎手×人気
      j && r.normClass ? `${j}|${r.normClass}` : null, // 5. 騎手×クラス
      j && r.prevFinishBucket ? `${j}|${r.prevFinishBucket}` : null, // 6. 騎手×前走着順
      j && r.distChange3 && r.prevFinish !== null ? `${j}|${r.distChange3}` : null, // 7. 騎手×距離変更
      j && r.jockeySurfaceChange ? `${j}|${r.jockeySurfaceChange}` : null, // 8. 騎手×コース替わり
      j && r.weightBucket ? `${j}|${r.weightBucket}` : null, // 9. 騎手×馬体重
      j && r.rotationBucket && r.prevFinish !== null ? `${j}|${r.rotationBucket}` : null, // 10. 騎手×ローテ
      j && r.rideStreakBucket ? `${j}|${r.rideStreakBucket}` : null, // 11. 騎手×乗り替わり
      // 12..15 コース4軸
      s ? `${s}|${c}` : null, // 12. 種牡馬×コース
      b ? `${b}|${c}` : null, // 13. 母父×コース
      t ? `${t}|${c}` : null, // 14. 調教師×コース
      r.gate >= 1 && r.gate <= 8 && r.runningStyle ? `${c}|${r.gate}|${r.runningStyle}` : null, // 15. コース×枠×脚質
      // 16..21 血統追加6軸
      s && r.distChange5 ? `${s}|${r.distChange5}` : null, // 16. 種牡馬×距離変更(5区分)
      s && r.sireCourseChange4 ? `${s}|${r.sireCourseChange4}` : null, // 17. 種牡馬×コース替わり(4区分)
      s && r.trackCond2 ? `${s}|${r.trackCond2}` : null, // 18. 種牡馬×馬場状態(2区分)
      s && r.gate3 ? `${s}|${r.gate3}` : null, // 19. 種牡馬×枠順(3区分)
      s && r.prevRunningStyle ? `${s}|${r.prevRunningStyle}` : null, // 20. 種牡馬×前走脚質(4区分)
      b && r.distChange5 ? `${b}|${r.distChange5}` : null, // 21. 母父×距離変更(5区分)
      // 22. 参考：種牡馬×馬場状態(4区分)
      s && r.trackCond4 ? `${s}|${r.trackCond4}` : null,
    ]
  }

  /** 対象レース（発走前PIT）の参照キー：脚質は必ず前走脚質(prevRunningStyle)を使い未来リークをゼロにする */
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
      j && estStyle ? `${j}|${estStyle}` : null, // PIT: 前走脚質で照合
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
      r.gate >= 1 && r.gate <= 8 && estStyle ? `${c}|${r.gate}|${estStyle}` : null, // PIT: 前走脚質
      s && r.distChange5 ? `${s}|${r.distChange5}` : null,
      s && r.sireCourseChange4 ? `${s}|${r.sireCourseChange4}` : null,
      s && r.trackCond2 ? `${s}|${r.trackCond2}` : null,
      s && r.gate3 ? `${s}|${r.gate3}` : null,
      s && r.prevRunningStyle ? `${s}|${r.prevRunningStyle}` : null,
      b && r.distChange5 ? `${b}|${r.distChange5}` : null,
      s && r.trackCond4 ? `${s}|${r.trackCond4}` : null,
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

const AXIS_NAMES = [
  "01_騎手×コース",
  "02_騎手×枠順",
  "03_騎手×脚質",
  "04_騎手×人気",
  "05_騎手×クラス",
  "06_騎手×前走着順",
  "07_騎手×距離変更",
  "08_騎手×コース替わり",
  "09_騎手×馬体重",
  "10_騎手×ローテ",
  "11_騎手×乗り替わり",
  "12_種牡馬×コース",
  "13_母父×コース",
  "14_調教師×コース",
  "15_コース×枠×脚質",
  "16_種牡馬×距離変更(5区分)",
  "17_種牡馬×コース替わり(4区分)",
  "18_種牡馬×馬場状態(2区分)",
  "19_種牡馬×枠順(3区分)",
  "20_種牡馬×前走脚質(4区分)",
  "21_母父×距離変更(5区分)",
  "18b_種牡馬×馬場状態(4区分参考)",
] as const

type ModelId = "A" | "B" | "C"

type ModelResultBucket = {
  score6All: MetricAgg
  score6Hole: MetricAgg
  score9All: MetricAgg
  score9Hole: MetricAgg
  score12All: MetricAgg
  score12Hole: MetricAgg
  engineBAll: MetricAgg
  engineBHole: MetricAgg
  dangerPop: MetricAgg
  allPop: MetricAgg
}

function emptyModelBucket(): ModelResultBucket {
  return {
    score6All: emptyAgg(),
    score6Hole: emptyAgg(),
    score9All: emptyAgg(),
    score9Hole: emptyAgg(),
    score12All: emptyAgg(),
    score12Hole: emptyAgg(),
    engineBAll: emptyAgg(),
    engineBHole: emptyAgg(),
    dangerPop: emptyAgg(),
    allPop: emptyAgg(),
  }
}

type PedigreeSoloBucket = {
  all: MetricAgg
  turf: MetricAgg
  dirt: MetricAgg
  byVenue: Record<string, MetricAgg>
}

function emptyPedigreeSoloBucket(): PedigreeSoloBucket {
  const byVenue: Record<string, MetricAgg> = {}
  for (const v of MAJOR_VENUES) byVenue[v] = emptyAgg()
  return { all: emptyAgg(), turf: emptyAgg(), dirt: emptyAgg(), byVenue }
}

type CutoffReport = {
  minStarts: number
  models: Record<ModelId, ModelResultBucket>
  axisHot: MetricAgg[] // index 0..21
  axisCold: MetricAgg[] // index 0..21
  pedSoloB: PedigreeSoloBucket // 12+13+16..21 (+3/-4) >= +6
  pedSoloC: PedigreeSoloBucket // 12+13(+3/-4) + 16..21(+2/-3) >= +6
}

function createCutoffReport(minStarts: number): CutoffReport {
  return {
    minStarts,
    models: { A: emptyModelBucket(), B: emptyModelBucket(), C: emptyModelBucket() },
    axisHot: Array.from({ length: 22 }, () => emptyAgg()),
    axisCold: Array.from({ length: 22 }, () => emptyAgg()),
    pedSoloB: emptyPedigreeSoloBucket(),
    pedSoloC: emptyPedigreeSoloBucket(),
  }
}

type HorseScoreSnap = {
  row: EnrichedRow
  scoreA: number
  coldA: number
  avgRoiA: number
  scoreB: number
  coldB: number
  avgRoiB: number
  scoreC: number
  coldC: number
  avgRoiC: number
}

function isHoleZone(r: EnrichedRow): boolean {
  return r.popularity >= 7 && r.winOdds >= 10.0 && r.winOdds <= 99.9
}

function isPopularZone(r: EnrichedRow): boolean {
  return r.winOdds >= 1.5 && r.winOdds <= 9.9
}

function pickEngineB(snaps: HorseScoreSnap[], model: ModelId): HorseScoreSnap | null {
  // ◎○相当として単勝人気上位2頭（非危険）を除外し、残りの非危険・100倍未満から純粋合計スコア1位を選出
  const byPop = [...snaps].sort((a, b) => {
    const pa = a.row.popularity > 0 ? a.row.popularity : 99
    const pb = b.row.popularity > 0 ? b.row.popularity : 99
    return pa - pb || a.row.id.localeCompare(b.row.id)
  })
  const top2Ids = new Set<string>()
  for (const s of byPop) {
    if (top2Ids.size >= 2) break
    const cold = model === "A" ? s.coldA : model === "B" ? s.coldB : s.coldC
    const inPop = isPopularZone(s.row)
    const isDanger = cold >= 3 || (inPop && cold >= 2)
    if (!isDanger && (s.row.winOdds <= 0 || s.row.winOdds < 100)) {
      top2Ids.add(s.row.id)
    }
  }

  let best: HorseScoreSnap | null = null
  let bestScore = 0
  let bestAvgRoi = -1

  for (const s of snaps) {
    if (top2Ids.has(s.row.id)) continue
    const score = model === "A" ? s.scoreA : model === "B" ? s.scoreB : s.scoreC
    const cold = model === "A" ? s.coldA : model === "B" ? s.coldB : s.coldC
    const avgRoi = model === "A" ? s.avgRoiA : model === "B" ? s.avgRoiB : s.avgRoiC
    if (score <= 0) continue
    // 100倍以上（winOdds === 0 は100倍超）または地雷帯・危険人気馬は除外
    if (s.row.winOdds <= 0 || s.row.winOdds >= 100) continue
    if (cold >= 3 || (isPopularZone(s.row) && cold >= 2)) continue

    if (score > bestScore || (score === bestScore && avgRoi > bestAvgRoi)) {
      best = s
      bestScore = score
      bestAvgRoi = avgRoi
    }
  }
  return best
}

function formatTableRow(cols: string[], widths: number[]): string {
  return "| " + cols.map((c, i) => (i === 0 ? padR(c, widths[i]!) : padL(c, widths[i]!))).join(" | ") + " |"
}

function main() {
  const t0 = Date.now()
  const lines: string[] = []
  const log = (s = "") => {
    console.log(s)
    lines.push(s)
  }

  log("【血統条件別統計軸（6軸追加・全21軸）OOS厳密PITバックテスト検証レポート】")
  log(`実行日時: ${new Date().toISOString().slice(0, 19).replace("T", " ")}`)
  log(`データソース: ml/data/raw_race_entries.parquet`)
  log("")

  const rawRows = loadRowsFromParquet()
  const allRows = enrichChronologically(rawRows)

  // 日付ごとにグループ化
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
  const reports: CutoffReport[] = [createCutoffReport(10), createCutoffReport(15)]

  let leftDateIdx = 0
  let oosTotalRaw = 0
  let oosNonJump = 0
  let oosEvalRunners = 0
  let oosEvalRaces = 0
  let windowSizeSum = 0
  let windowDaysCount = 0

  for (let dIdx = 0; dIdx < datesOrder.length; dIdx += 1) {
    const date = datesOrder[dIdx]!
    const cutoff5y = yearsAgoIso(date, 5)

    // 5年より古いデータを厳密に除外
    while (leftDateIdx < dIdx && datesOrder[leftDateIdx]! < cutoff5y) {
      const oldRows = byDate.get(datesOrder[leftDateIdx]!)!
      for (const oldRow of oldRows) index.remove(oldRow)
      leftDateIdx += 1
    }

    const dayRows = byDate.get(date)!

    // OOS期間（2025-01-01以降）の評価（発走日Dより前のデータのみ格納された状態で評価＝厳密PIT）
    if (date >= OOS_START) {
      windowSizeSum += index.activeRows
      windowDaysCount += 1

      // レース単位にグルーピング
      const races = new Map<string, EnrichedRow[]>()
      for (const r of dayRows) {
        oosTotalRaw += 1
        if (!r.isJump) oosNonJump += 1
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

        // 各足切りパターン（10走 / 15走）で評価
        for (const rep of reports) {
          const minS = rep.minStarts
          const snaps: HorseScoreSnap[] = []

          for (const r of raceRows) {
            const keys = index.keysForTarget(r)

            let hot15 = 0
            let cold15 = 0
            let valid15 = 0
            let roiSum15 = 0

            let hot6 = 0
            let cold6 = 0
            let valid6 = 0
            let roiSum6 = 0

            // 血統単独（⑫種牡馬×コース、⑬母父×コース、⑯〜㉑）
            let pedHotBase = 0
            let pedColdBase = 0

            for (let ax = 0; ax < 22; ax += 1) {
              const stat = index.lookup(ax, keys[ax] ?? null)
              if (!stat || stat.starts < minS) continue
              const winRoi = stat.winReturn / stat.starts
              const placeRoi = stat.placeReturn / stat.starts
              const isHot = winRoi >= 100 || placeRoi >= 100
              const isCold = !isHot && winRoi <= 50 && placeRoi <= 50

              if (isHot) addAgg(rep.axisHot[ax]!, r)
              else if (isCold) addAgg(rep.axisCold[ax]!, r)

              if (ax === 21) continue // 18b(4区分参考)はモデルスコアには入れない

              const avg = (winRoi + placeRoi) / 2
              if (ax < 15) {
                valid15 += 1
                roiSum15 += avg
                if (isHot) hot15 += 1
                else if (isCold) cold15 += 1
                if (ax === 11 || ax === 12) {
                  if (isHot) pedHotBase += 1
                  else if (isCold) pedColdBase += 1
                }
              } else {
                valid6 += 1
                roiSum6 += avg
                if (isHot) hot6 += 1
                else if (isCold) cold6 += 1
              }
            }

            const scoreA = hot15 * 3 - cold15 * 4
            const coldA = cold15
            const avgRoiA = valid15 > 0 ? roiSum15 / valid15 : 0

            const scoreB = scoreA + hot6 * 3 - cold6 * 4
            const coldB = cold15 + cold6
            const avgRoiB = valid15 + valid6 > 0 ? (roiSum15 + roiSum6) / (valid15 + valid6) : 0

            const scoreC = scoreA + hot6 * 2 - cold6 * 3
            const coldC = cold15 + cold6
            const avgRoiC = avgRoiB

            snaps.push({ row: r, scoreA, coldA, avgRoiA, scoreB, coldB, avgRoiB, scoreC, coldC, avgRoiC })

            const hole = isHoleZone(r)
            const pop = isPopularZone(r)

            const recordModel = (m: ModelId, score: number, cold: number) => {
              const b = rep.models[m]
              if (score >= 6) {
                addAgg(b.score6All, r)
                if (hole) addAgg(b.score6Hole, r)
              }
              if (score >= 9) {
                addAgg(b.score9All, r)
                if (hole) addAgg(b.score9Hole, r)
              }
              if (score >= 12) {
                addAgg(b.score12All, r)
                if (hole) addAgg(b.score12Hole, r)
              }
              if (pop) {
                addAgg(b.allPop, r)
                if (cold >= 2) addAgg(b.dangerPop, r)
              }
            }

            recordModel("A", scoreA, coldA)
            recordModel("B", scoreB, coldB)
            recordModel("C", scoreC, coldC)

            // 血統単独スコア（⑫+⑬+⑯〜㉑）
            const pedScoreB = (pedHotBase + hot6) * 3 - (pedColdBase + cold6) * 4
            const pedScoreC = pedHotBase * 3 - pedColdBase * 4 + hot6 * 2 - cold6 * 3

            if (pedScoreB >= 6) {
              addAgg(rep.pedSoloB.all, r)
              if (r.surface === "芝") addAgg(rep.pedSoloB.turf, r)
              else if (r.surface === "ダート") addAgg(rep.pedSoloB.dirt, r)
              const vb = rep.pedSoloB.byVenue[r.venue]
              if (vb) addAgg(vb, r)
            }
            if (pedScoreC >= 6) {
              addAgg(rep.pedSoloC.all, r)
              if (r.surface === "芝") addAgg(rep.pedSoloC.turf, r)
              else if (r.surface === "ダート") addAgg(rep.pedSoloC.dirt, r)
              const vc = rep.pedSoloC.byVenue[r.venue]
              if (vc) addAgg(vc, r)
            }
          }

          // エンジンB選出馬（◎○以外の純粋合計スコア1位＝▲相当）
          for (const m of ["A", "B", "C"] as const) {
            const pick = pickEngineB(snaps, m)
            if (pick) {
              addAgg(rep.models[m].engineBAll, pick.row)
              if (isHoleZone(pick.row)) addAgg(rep.models[m].engineBHole, pick.row)
            }
          }
        }
      }
    }

    // 対象日Dの確定走破データをローリング窓に追加（翌日以降のPIT集計に使用）
    for (const r of dayRows) index.add(r)
  }

  const avgWindow = windowDaysCount > 0 ? Math.round(windowSizeSum / windowDaysCount) : 0
  log("【1. 検証データ・厳密PIT条件サマリー】")
  log(`・OOS評価期間: ${OOS_START} 〜 ${datesOrder[datesOrder.length - 1]} (${windowDaysCount}開催日)`)
  log(`・OOS総出走数: ${oosTotalRaw.toLocaleString()}走 ／ 平地総走数（障害除外）: ${oosNonJump.toLocaleString()}走`)
  log(`・OOS評価対象（新馬戦・障害戦除外）: ${oosEvalRunners.toLocaleString()}走（${oosEvalRaces.toLocaleString()}レース）`)
  log(`・各評価日時点の直近5年PIT参照データ平均: ${avgWindow.toLocaleString()}走（厳密 date < 対象日）`)
  log(`・未来リーク防止: 対象レースの脚質は全軸で前走脚質(prevRunningStyle)を使用`)
  log(`・エンジンB選出基準: 各レース人気上位2頭(非危険)を◎○相当として除外し、残りの非危険・100倍未満から純粋スコア1位(▲相当)を選出`)
  log("")

  for (const rep of reports) {
    log("================================================================================")
    log(`【足切り条件：最低 ${rep.minStarts}走以上】 OOS実測比較レポート`)
    log("================================================================================")
    log("")

    // (1) 追加血統6軸の単体有効性
    log(`■ 追加血統6軸（⑯〜㉑ ＋ ⑱4区分参考）単体有効性（最低${rep.minStarts}走）`)
    const axWidths = [30, 9, 8, 8, 8, 8, 9, 8, 8]
    log(formatTableRow(["軸名", "狙い頭数", "勝率", "複勝率", "単回収", "複回収", "注意頭数", "注単回収", "注複回収"], axWidths))
    log("|" + axWidths.map((w) => "-".repeat(w + 2)).join("|") + "|")
    for (const ax of [11, 12, 15, 16, 17, 21, 18, 19, 20]) {
      const h = rep.axisHot[ax]!
      const c = rep.axisCold[ax]!
      log(
        formatTableRow(
          [
            AXIS_NAMES[ax]!,
            String(h.starts),
            fmtPct(h.wins, h.starts),
            fmtPct(h.top3, h.starts),
            fmtRoi(h.winReturn, h.starts),
            fmtRoi(h.placeReturn, h.starts),
            String(c.starts),
            fmtRoi(c.winReturn, c.starts),
            fmtRoi(c.placeReturn, c.starts),
          ],
          axWidths
        )
      )
    }
    log("（注：12_種牡馬×コース・13_母父×コースは現行軸の比較基準として併記）")
    log("")

    // (2) 純粋合計スコア帯別（モデルA vs B vs C）
    log(`■ 純粋合計スコア帯別 成績比較（モデルA現行15軸 vs モデルB同配点21軸 vs モデルC調整21軸）`)
    const scWidths = [24, 8, 9, 8, 8, 8, 8]
    log(formatTableRow(["スコア帯・対象ゾーン", "モデル", "該当頭数", "勝率", "複勝率", "単回収", "複回収"], scWidths))
    log("|" + scWidths.map((w) => "-".repeat(w + 2)).join("|") + "|")

    const scoreRows: { label: string; pick: (b: ModelResultBucket) => MetricAgg }[] = [
      { label: "+6点以上（全人気帯）", pick: (b) => b.score6All },
      { label: "+6点以上（7人気以下・10-99倍）", pick: (b) => b.score6Hole },
      { label: "+9点以上（全人気帯）", pick: (b) => b.score9All },
      { label: "+9点以上（7人気以下・10-99倍）", pick: (b) => b.score9Hole },
      { label: "+12点以上（全人気帯）", pick: (b) => b.score12All },
      { label: "+12点以上（7人気以下・10-99倍）", pick: (b) => b.score12Hole },
    ]
    for (const sr of scoreRows) {
      for (const m of ["A", "B", "C"] as const) {
        const a = sr.pick(rep.models[m])
        log(
          formatTableRow(
            [
              sr.label,
              `モデル${m}`,
              String(a.starts),
              fmtPct(a.wins, a.starts),
              fmtPct(a.top3, a.starts),
              fmtRoi(a.winReturn, a.starts),
              fmtRoi(a.placeReturn, a.starts),
            ],
            scWidths
          )
        )
      }
    }
    log("")

    // (3) エンジンB選出馬（▲相当）
    log(`■ エンジンB選出馬（◎○以外の純粋合計スコア1位＝▲相当）比較`)
    const ebRows: { label: string; pick: (b: ModelResultBucket) => MetricAgg }[] = [
      { label: "エンジンB選出（全対象）", pick: (b) => b.engineBAll },
      { label: "エンジンB選出（7人気以下・10-99倍）", pick: (b) => b.engineBHole },
    ]
    log(formatTableRow(["選出区分", "モデル", "該当頭数", "勝率", "複勝率", "単回収", "複回収"], scWidths))
    log("|" + scWidths.map((w) => "-".repeat(w + 2)).join("|") + "|")
    for (const er of ebRows) {
      for (const m of ["A", "B", "C"] as const) {
        const a = er.pick(rep.models[m])
        log(
          formatTableRow(
            [
              er.label,
              `モデル${m}`,
              String(a.starts),
              fmtPct(a.wins, a.starts),
              fmtPct(a.top3, a.starts),
              fmtRoi(a.winReturn, a.starts),
              fmtRoi(a.placeReturn, a.starts),
            ],
            scWidths
          )
        )
      }
    }
    log("")

    // (4) 血統単独スコア（⑫+⑬+⑯〜㉑）+6点以上
    log(`■ 血統単独スコア（⑫種牡馬×コース＋⑬母父×コース＋⑯〜㉑）が +6点以上 の成績内訳`)
    const pedWidths = [16, 12, 9, 8, 8, 8, 8]
    log(formatTableRow(["区分", "配点版", "該当頭数", "勝率", "複勝率", "単回収", "複回収"], pedWidths))
    log("|" + pedWidths.map((w) => "-".repeat(w + 2)).join("|") + "|")

    const emitPedRow = (label: string, bAgg: MetricAgg, cAgg: MetricAgg) => {
      log(
        formatTableRow(
          [label, "B(+3/-4)", String(bAgg.starts), fmtPct(bAgg.wins, bAgg.starts), fmtPct(bAgg.top3, bAgg.starts), fmtRoi(bAgg.winReturn, bAgg.starts), fmtRoi(bAgg.placeReturn, bAgg.starts)],
          pedWidths
        )
      )
      log(
        formatTableRow(
          [label, "C(+2/-3)", String(cAgg.starts), fmtPct(cAgg.wins, cAgg.starts), fmtPct(cAgg.top3, cAgg.starts), fmtRoi(cAgg.winReturn, cAgg.starts), fmtRoi(cAgg.placeReturn, cAgg.starts)],
          pedWidths
        )
      )
    }
    emitPedRow("全体", rep.pedSoloB.all, rep.pedSoloC.all)
    emitPedRow("芝", rep.pedSoloB.turf, rep.pedSoloC.turf)
    emitPedRow("ダート", rep.pedSoloB.dirt, rep.pedSoloC.dirt)
    for (const v of MAJOR_VENUES) {
      emitPedRow(`場別:${v}`, rep.pedSoloB.byVenue[v]!, rep.pedSoloC.byVenue[v]!)
    }
    log("")

    // (5) 危険人気馬除外の精度変化
    log(`■ 危険人気馬除外（単勝1.5〜9.9倍で注意軸2軸以上該当）の精度変化`)
    const dpWidths = [12, 10, 8, 8, 8, 8, 8]
    log(formatTableRow(["モデル", "除外頭数", "除外率", "勝率", "複勝率", "単回収", "複回収"], dpWidths))
    log("|" + dpWidths.map((w) => "-".repeat(w + 2)).join("|") + "|")
    const popBase = rep.models.A.allPop
    log(
      formatTableRow(
        [
          "人気馬全体",
          String(popBase.starts),
          "100.0%",
          fmtPct(popBase.wins, popBase.starts),
          fmtPct(popBase.top3, popBase.starts),
          fmtRoi(popBase.winReturn, popBase.starts),
          fmtRoi(popBase.placeReturn, popBase.starts),
        ],
        dpWidths
      )
    )
    for (const m of ["A", "B", "C"] as const) {
      const d = rep.models[m].dangerPop
      log(
        formatTableRow(
          [
            `モデル${m}除外`,
            String(d.starts),
            fmtPct(d.starts, popBase.starts),
            fmtPct(d.wins, d.starts),
            fmtPct(d.top3, d.starts),
            fmtRoi(d.winReturn, d.starts),
            fmtRoi(d.placeReturn, d.starts),
          ],
          dpWidths
        )
      )
    }
    log("")
  }

  const elapsed = ((Date.now() - t0) / 1000).toFixed(1)
  log(`検証完了（所要時間: ${elapsed}秒）`)

  // 結果サマリーを docs/ 配下に保存
  const docsDir = resolve(ROOT, "docs")
  if (!existsSync(docsDir)) mkdirSync(docsDir, { recursive: true })
  const outPath = resolve(docsDir, "pedigree-expansion-oos-report.txt")
  writeFileSync(outPath, lines.join("\n") + "\n", "utf-8")
  console.log(`\nレポート保存先: ${outPath}`)
}

main()

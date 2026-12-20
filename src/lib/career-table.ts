import { canonicalGoing, type Surface, type TrackCondition } from "@/lib/types"
import { resolveGraded } from "@/lib/race-grade"
import { isPlausibleClock, speedIndexFromClock } from "@/lib/time"

/** 成績表に出す確定過去走の上限。評価・印・フィルターには使わない。 */
export const CAREER_TABLE_LIMIT = 10

const GOINGS = ["良", "稍重", "重", "不良"] as const
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"] as const

export type CareerOpponentKind = "1着馬" | "2着馬"

export type CareerStart = {
  date: string
  venue: string
  raceName: string
  raceClass: string
  raceGrade: string
  isLocal: boolean
  fieldSize: number | null
  gate: number | null
  number: number | null
  surface: string
  distance: number | null
  direction: string
  loop: string
  going: string
  finish: number
  popularity: number | null
  timeSec: number | null
  marginLabel: string
  jockey: string
  impost: number | null
  bodyWeight: number | null
  weightDiff: number | null
  last3f: number | null
  opponent: string
  opponentKind: CareerOpponentKind
  speedIndex: number | null
}

export type CareerEntryRow = {
  id: string
  date: string
  raceName: string
  raceClass?: string
  age?: number | null
  gradeCode?: string
  isLocal?: boolean
  horseNumber?: number | null
  opponentName?: string
  timeDiffSec?: number | null
  horse: string
  venue: string
  surface: string
  distance: number
  direction: string
  loop: string
  fieldSize: number | null
  gate: number | null
  finish: number
  popularity: number | null
  timeSec: number | null
  jockey: string
  impost: number | null
  bodyWeight: number | null
  weightDiff: number | null
  going: string
  last3f: number | null
  prevFinish: number | null
  prevMarginLabel: string
  prevMarginSec: number | null
}

export type CareerOpponentRow = {
  date: string
  venue: string
  raceName: string
  surface: string
  distance: number
  horse: string
  finish: number
  timeSec: number | null
}

export type CareerMarginHint = {
  finish: number
  margin: string
  venue: string
  distance: number
}

function asSurface(value: string): Surface | null {
  if (value === "芝" || value === "ダート" || value === "障害") return value
  return null
}

function asGoing(value: string): TrackCondition | null {
  const going = canonicalGoing(value)
  return (GOINGS as readonly string[]).includes(going) ? (going as TrackCondition) : null
}

export function careerRaceKey(row: { date: string; venue: string; raceName: string; surface: string; distance: number | null }) {
  return [row.date, row.venue.trim(), row.raceName.trim(), row.surface.trim(), String(row.distance ?? 0)].join("|")
}

/** 成績ID `YYYYMMDD-場コード-R-馬番` の末尾を馬番にする。形が違うIDは空。 */
export function horseNumberFromEntryId(id: string): number | null {
  const parts = id.split("-")
  if (parts.length < 4 || !/^\d{8}$/.test(parts[0] ?? "")) return null
  const last = parts[parts.length - 1] ?? ""
  if (!/^\d{1,2}$/.test(last)) return null
  const number = Number(last)
  if (number < 1 || number > 18) return null
  return number
}

function marginText(finish: number, label: string, seconds: number | null) {
  const stored = label.trim()
  if (stored) return stored
  if (seconds === null || !Number.isFinite(seconds)) return ""
  const gap = Math.round(Math.max(seconds, 0) * 10) / 10
  const text = gap.toFixed(1)
  return finish === 1 ? `+${text}秒` : `${text}秒差`
}

const GENERIC_COURSE_RACE_RE =
  /^(?:札幌|函館|福島|新潟|東京|中山|中京|京都|阪神|小倉)(?:芝|ダート|ダ|障害|障)\d{3,4}(?:\s+(?:新馬|未勝利|1勝|2勝|3勝|OP|重賞))?$/

const FLAT_CONDITION_NAME_RE =
  /^(?:障害)?(?:[234]歳(?:以上)?)?(?:新馬|未勝利|未出走|[123]勝クラス|オープン|500万下|1000万下|1600万下)$/

function normalizeClassLabel(raceClass: string): string {
  const c = raceClass.trim()
  if (c === "1勝" || c === "1勝クラス") return "1勝クラス"
  if (c === "2勝" || c === "2勝クラス") return "2勝クラス"
  if (c === "3勝" || c === "3勝クラス") return "3勝クラス"
  if (c === "OP" || c === "オープン") return "オープン"
  if (c === "新馬" || c === "未勝利" || c === "重賞") return c
  return c
}

function classBadgeLabel(raceClass: string): string {
  const c = raceClass.trim()
  if (c === "1勝" || c === "1勝クラス") return "1勝"
  if (c === "2勝" || c === "2勝クラス") return "2勝"
  if (c === "3勝" || c === "3勝クラス") return "3勝"
  if (c === "OP" || c === "オープン") return "OP"
  if (c === "新馬" || c === "未勝利" || c === "重賞") return c
  return ""
}

function flatConditionTitle(raceClass: string, age: number | null | undefined, surface: string): string {
  const cls = normalizeClassLabel(raceClass)
  const isJump = surface.trim() === "障害"
  if (!cls) return ""
  if (isJump) {
    if (cls === "未勝利" || cls === "オープン" || cls === "重賞") return `障害${cls}`
    return `障害${cls}`
  }
  if (cls === "新馬") {
    if (age === 2) return "2歳新馬"
    if (age === 3) return "3歳新馬"
    return "新馬"
  }
  if (cls === "未勝利") {
    if (age === 2) return "2歳未勝利"
    if (age === 3) return "3歳未勝利"
    return "未勝利"
  }
  if (cls === "1勝クラス" || cls === "2勝クラス" || cls === "3勝クラス" || cls === "オープン") {
    if (age === 2) return `2歳${cls}`
    return cls
  }
  return cls
}

/**
 * 成績表の左列2行目向けに、正式レース名とグレード・クラス表示を整える。
 * - 平場戦の「場名＋芝ダ＋距離」仮名は「2歳新馬」「3歳未勝利」「1勝クラス」等へ変換する
 * - 重賞・リステッド・特別戦は正式レース名とグレード／クラスバッジを併記できるように返す
 */
export function resolveCareerRaceDisplay(row: {
  raceName: string
  raceClass?: string
  age?: number | null
  surface: string
  gradeCode?: string
  isLocal?: boolean
}): { raceName: string; raceClass: string; raceGrade: string } {
  const rawName = row.raceName.normalize("NFKC").replace(/\s+/g, " ").trim()
  const rawClass = (row.raceClass ?? "").trim()
  const gradeCode = (row.gradeCode ?? "").trim().toUpperCase()
  const isLocal = Boolean(row.isLocal)

  if (isLocal) {
    const graded = resolveGraded({ raceName: rawName, gradeCode })
    const cleanName = rawName || "地方競走"
    const grade = graded?.tier ?? (gradeCode === "L" ? "L" : "")
    return { raceName: cleanName, raceClass: rawClass || "地方", raceGrade: grade }
  }

  const isGenericFallback = !rawName || GENERIC_COURSE_RACE_RE.test(rawName)
  if (isGenericFallback) {
    const condTitle = flatConditionTitle(rawClass, row.age, row.surface)
    return {
      raceName: condTitle || rawName || "－",
      raceClass: rawClass,
      raceGrade: "",
    }
  }

  const isFlatConditionName = FLAT_CONDITION_NAME_RE.test(rawName.replace(/\s+/g, ""))
  if (isFlatConditionName) {
    return {
      raceName: rawName,
      raceClass: rawClass,
      raceGrade: "",
    }
  }

  const graded = resolveGraded({ raceName: rawName, gradeCode })
  if (graded) {
    return {
      raceName: rawName,
      raceClass: rawClass || "重賞",
      raceGrade: graded.tier,
    }
  }

  if (gradeCode === "L" || /[(（]L[)）]|リステッド/.test(rawName)) {
    return {
      raceName: rawName,
      raceClass: rawClass || "OP",
      raceGrade: "L",
    }
  }

  const badge = classBadgeLabel(rawClass)
  return {
    raceName: rawName,
    raceClass: rawClass,
    raceGrade: badge,
  }
}

function speedOf(row: CareerEntryRow): number | null {
  if (row.isLocal) return null
  const surface = asSurface(row.surface)
  const going = asGoing(row.going)
  const distance = row.distance
  if (!surface || !going || distance <= 0 || !isPlausibleClock(distance, row.timeSec, surface)) return null
  const index = speedIndexFromClock(distance, surface, going, row.timeSec, row.impost)
  if (!Number.isFinite(index) || index < 1) return null
  return index
}

/** 新しい順の確定過去走を最大10件に整え、着差と1着馬・2着馬を付ける。 */
export function buildCareerStarts(entries: CareerEntryRow[], opponents: CareerOpponentRow[]): CareerStart[] {
  const ordered = [...entries].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
  const seen = new Set<string>()
  const unique: CareerEntryRow[] = []
  for (const row of ordered) {
    if (!row.date || row.finish <= 0) continue
    const key = `${row.date}|${row.venue}|${row.raceName}|${row.distance}|${row.finish}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(row)
    if (unique.length >= CAREER_TABLE_LIMIT) break
  }

  const margins = unique.map(() => "")
  for (let index = 1; index < unique.length; index += 1) {
    const newer = unique[index - 1]
    const older = unique[index]
    if (!newer || !older) continue
    if (newer.prevFinish === null || newer.prevFinish !== older.finish) continue
    margins[index] = marginText(older.finish, newer.prevMarginLabel, newer.prevMarginSec)
  }

  const rivals = new Map<string, { winner: string; second: string; winnerTime: number | null; secondTime: number | null }>()
  for (const row of opponents) {
    const key = careerRaceKey(row)
    const slot = rivals.get(key) ?? { winner: "", second: "", winnerTime: null, secondTime: null }
    const name = row.horse.trim()
    const clock = row.timeSec !== null && Number.isFinite(row.timeSec) && row.timeSec > 0 ? row.timeSec : null
    if (!name) continue
    if (row.finish === 1 && !slot.winner) {
      slot.winner = name
      if (clock !== null) slot.winnerTime = clock
    }
    if (row.finish === 2 && !slot.second) {
      slot.second = name
      if (clock !== null) slot.secondTime = clock
    }
    rivals.set(key, slot)
  }

  function marginFromLaterRun(row: CareerEntryRow) {
    const later = [...entries]
      .filter((item) => item.date > row.date)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    for (const next of later) {
      if (next.prevFinish === null || next.prevFinish !== row.finish) continue
      const label = marginText(row.finish, next.prevMarginLabel, next.prevMarginSec)
      if (label) return label
    }
    return ""
  }

  function marginForRace(row: CareerEntryRow, chained: string, slot: { winnerTime: number | null; secondTime: number | null } | undefined) {
    const stored = chained.trim()
    if (stored) return stored
    const fromLater = marginFromLaterRun(row)
    if (fromLater) return fromLater
    if (row.timeDiffSec !== undefined && row.timeDiffSec !== null && Number.isFinite(row.timeDiffSec)) {
      return marginText(row.finish, "", Math.abs(row.timeDiffSec))
    }
    if (!slot) return ""
    if (row.finish === 1) {
      const winTime = row.timeSec
      const secondTime = slot.secondTime
      if (winTime !== null && secondTime !== null && secondTime >= winTime) {
        const gap = Math.round(Math.max(secondTime - winTime, 0) * 10) / 10
        return marginText(1, "", gap)
      }
      return ""
    }
    const winTime = slot.winnerTime
    if (row.timeSec !== null && winTime !== null && row.timeSec >= winTime) {
      const gap = Math.round(Math.max(row.timeSec - winTime, 0) * 10) / 10
      return marginText(row.finish, "", gap)
    }
    return ""
  }

  return unique.map((row, index) => {
    const slot = rivals.get(careerRaceKey({ ...row, distance: row.distance > 0 ? row.distance : 0 }))
    const self = row.horse.trim()
    const won = row.finish === 1
    const opponentKind: CareerOpponentKind = won ? "2着馬" : "1着馬"
    const directOpponent = (row.opponentName ?? "").trim()
    const rival = directOpponent || (won ? slot?.second ?? "" : slot?.winner ?? "")
    const opponent = rival && rival !== self ? rival : ""
    const display = resolveCareerRaceDisplay(row)
    return {
      date: row.date,
      venue: row.venue.trim(),
      raceName: display.raceName,
      raceClass: display.raceClass,
      raceGrade: display.raceGrade,
      isLocal: Boolean(row.isLocal),
      fieldSize: row.fieldSize,
      gate: row.gate,
      number: row.horseNumber ?? horseNumberFromEntryId(row.id),
      surface: row.surface.trim(),
      distance: row.distance > 0 ? row.distance : null,
      direction: row.direction.trim(),
      loop: row.loop === "内" || row.loop === "外" ? row.loop : "",
      going: row.going.trim(),
      finish: row.finish,
      popularity: row.popularity,
      timeSec: row.timeSec,
      marginLabel: marginForRace(row, margins[index] ?? "", slot),
      jockey: row.jockey.trim(),
      impost: row.impost,
      bodyWeight: row.bodyWeight,
      weightDiff: row.weightDiff,
      last3f: row.last3f,
      opponent,
      opponentKind,
      speedIndex: speedOf(row),
    }
  })
}

/** 直近走の着差が次走側にしか無いとき、出馬表が持っている前走着差で先頭行だけ補う。 */
export function applyLatestMarginHint(starts: CareerStart[], hint: CareerMarginHint | null): CareerStart[] {
  if (!hint || starts.length === 0) return starts
  const first = starts[0]
  if (!first || first.marginLabel.trim()) return starts
  const margin = hint.margin.trim()
  if (!margin || first.finish !== hint.finish) return starts
  if (hint.venue && first.venue && hint.venue !== first.venue) return starts
  if (hint.distance > 0 && first.distance !== null && first.distance > 0 && hint.distance !== first.distance) return starts
  return [{ ...first, marginLabel: margin }, ...starts.slice(1)]
}

export function formatCareerDate(iso: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!match) return iso.trim() || "－"
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? ""
  return weekday ? `${year}/${month}/${day}(${weekday})` : `${year}/${month}/${day}`
}

export function formatCareerClock(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return "－"
  const safe = Math.max(0, seconds)
  const minutes = Math.floor(safe / 60)
  const remain = (safe - minutes * 60).toFixed(1).padStart(4, "0")
  return `${minutes}:${remain}`
}

export function formatCareerCourse(start: Pick<CareerStart, "surface" | "distance" | "direction" | "loop" | "going">) {
  const distance = start.distance && start.distance > 0 ? `${start.distance}m` : ""
  const base = `${start.surface}${distance}`.trim()
  const turn = [start.direction, start.loop].filter((part) => part.length > 0).join("・")
  const course = turn && base ? `${base}（${turn}）` : base || turn
  const going = start.going.trim() || "－"
  return course ? `${course} ／ ${going}` : going
}

export function formatCareerDistance(start: Pick<CareerStart, "surface" | "distance" | "direction" | "loop">) {
  const distance = start.distance && start.distance > 0 ? `${start.distance}m` : ""
  const base = `${start.surface}${distance}`.trim()
  const turn = [start.direction, start.loop].filter((part) => part.length > 0).join("・")
  return turn && base ? `${base}（${turn}）` : base || turn || "－"
}

export function formatCareerGoing(start: Pick<CareerStart, "going">) {
  return start.going.trim() || "－"
}

export function formatCareerWinnerLine(start: Pick<CareerStart, "finish" | "opponent">) {
  const name = start.opponent.trim()
  if (start.finish === 1) return name ? `（${name}）` : "－"
  return name || "－"
}

export function formatCareerRaceMargin(start: Pick<CareerStart, "finish" | "marginLabel">) {
  const label = start.marginLabel.trim()
  if (!label) return "－"
  if (start.finish !== 1) return label
  const plusSec = /^\+(\d+(?:\.\d+)?)秒/.exec(label)
  if (plusSec) return `(-${plusSec[1]})`
  return `(${label})`
}

export function formatCareerGateCompact(start: Pick<CareerStart, "gate" | "number">) {
  const gate = start.gate && start.gate > 0 ? String(start.gate) : "－"
  const number = start.number && start.number > 0 ? String(start.number) : "－"
  return `${gate} ／ ${number}`
}

export function formatCareerGate(start: Pick<CareerStart, "gate" | "number">) {
  const gate = start.gate && start.gate > 0 ? String(start.gate) : "－"
  const number = start.number && start.number > 0 ? String(start.number) : "－"
  return `${gate}枠 ／ ${number}番`
}

export function formatCareerWeight(start: Pick<CareerStart, "bodyWeight" | "weightDiff">) {
  if (start.bodyWeight === null) return "－"
  if (start.weightDiff === null) return `${start.bodyWeight}kg`
  const signed = start.weightDiff > 0 ? `+${start.weightDiff}` : String(start.weightDiff)
  return `${start.bodyWeight}kg (${signed})`
}

export function formatCareerImpost(impost: number | null) {
  if (impost === null || !Number.isFinite(impost) || impost <= 0) return "－"
  const text = Number.isInteger(impost) ? String(impost) : impost.toFixed(1)
  return `${text}kg`
}

export function formatCareerLast3f(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return "－"
  return seconds.toFixed(1)
}

export function formatCareerCount(value: number | null, suffix: string) {
  if (value === null || !Number.isFinite(value) || value <= 0) return "－"
  return `${value}${suffix}`
}

export function formatCareerText(value: string) {
  const text = value.trim()
  return text || "－"
}

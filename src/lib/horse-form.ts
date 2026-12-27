import { jockeyCanonicalKey } from "@/lib/jockey-name"
import { isPlausibleClock, speedIndexFromClock } from "@/lib/time"
import { canonicalGoing, RUNNING_STYLES, type DistanceChange, type Interval, type RideStreak, type RunningStyle, type Surface, type TrackCondition } from "@/lib/types"
import { addIsoDays } from "@/lib/window"
import type { RecentStartView, UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

/** 継続判定に使う直近走数。5戦目以上まで数える。 */
const STREAK_STARTS = 6
const WINDOW_DAYS = 120
/** 約16か月。空の期間が2回続いた馬はそこで打ち切る。 */
const MAX_WINDOWS = 4
const NAME_CHUNK = 25

export type PriorStart = {
  date: string
  horse: string
  jockey: string
  finish: number
  distance: number
  venue: string
  surface: string
  runningStyle: string
  finishTimeSec: number | null
  speedIndex: number | null
  impost?: number | null
  going: string
  interval: string
  pci: number | null
}

export type FormTarget = {
  date: string
  name: string
  jockey: string
}

const GOINGS = ["良", "稍重", "重", "不良"] as const

export function normalizeHorseName(name: string) {
  return name.replace(/[\s\u3000]+/g, "").trim()
}

export function formKey(date: string, name: string) {
  return `${date}|${normalizeHorseName(name)}`
}

function text(row: Record<string, unknown>, key: string) {
  const value = row[key]
  return value === null || value === undefined ? "" : String(value).trim()
}

function optionalNum(row: Record<string, unknown>, key: string) {
  const value = row[key]
  if (value === null || value === undefined || value === "") return null
  const parsed = typeof value === "number" ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function priorFromRow(row: Record<string, unknown>): PriorStart | null {
  const horse = text(row, "horse")
  const date = text(row, "date").slice(0, 10)
  const finish = optionalNum(row, "finish")
  if (!horse || date.length !== 10 || finish === null || finish <= 0) return null
  const rawPci = optionalNum(row, "pci")
  return {
    date,
    horse,
    jockey: text(row, "jockey"),
    finish,
    distance: optionalNum(row, "distance") ?? 0,
    venue: text(row, "venue"),
    surface: text(row, "surface"),
    runningStyle: text(row, "running_style"),
    finishTimeSec: optionalNum(row, "finish_time_sec"),
    // 旧DB speed_index 列（上限120張り付き）は一切読まず、常に新 csi15 ロジックで算出する。
    speedIndex: null,
    impost: optionalNum(row, "impost"),
    going: text(row, "track_condition"),
    interval: text(row, "interval"),
    pci: rawPci !== null && rawPci > 5 && rawPci < 100 ? rawPci : null,
  }
}

export function daysBetween(earlier: string, later: string) {
  const start = Date.parse(`${earlier.slice(0, 10)}T00:00:00Z`)
  const end = Date.parse(`${later.slice(0, 10)}T00:00:00Z`)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  return Math.round((end - start) / 86_400_000)
}

/** 取り込み側の interval_label と同じ区切り。前走が無いときは休み明け。 */
export function intervalFromDays(days: number | null): Interval {
  if (days === null || days > 34) return "休み明け"
  if (days <= 13) return "連闘"
  if (days <= 20) return "中1週"
  if (days <= 27) return "中2週"
  return "中3週"
}

export function rideStreakCountFromHistory(jockey: string, pastJockeysNewestFirst: string[]): number {
  if (pastJockeysNewestFirst.length === 0) return 1
  const current = jockeyCanonicalKey(jockey)
  if (!current) return 1
  let same = 0
  for (const name of pastJockeysNewestFirst) {
    const past = jockeyCanonicalKey(name)
    if (!past || past !== current) break
    same += 1
  }
  return same + 1
}

export function rideStreakFromHistory(jockey: string, pastJockeysNewestFirst: string[]): RideStreak {
  const total = rideStreakCountFromHistory(jockey, pastJockeysNewestFirst)
  if (total <= 1) return "テン乗り"
  if (total === 2) return "継続2戦目"
  if (total <= 4) return "3〜4戦目"
  return "5戦目以上"
}

export function distanceChangeOf(previous: number | null, current: number): DistanceChange {
  if (previous === null || !previous || previous === current) return "同距離"
  return current > previous ? "距離延長" : "距離短縮"
}

function asSurface(value: string): Surface | null {
  if (value === "芝" || value === "ダート" || value === "障害") return value
  return null
}

function asGoing(value: string): TrackCondition | null {
  const going = canonicalGoing(value)
  return (GOINGS as readonly string[]).includes(going) ? (going as TrackCondition) : null
}

function asStyle(value: string): RunningStyle | null {
  return (RUNNING_STYLES as readonly string[]).includes(value) ? (value as RunningStyle) : null
}

/**
 * 直近最大5走（日付降順）の runningStyle の最頻値を返す。
 * 出現回数が同数の場合はより直近（インデックスが小さい方）に出現した脚質を優先する。
 * 有効な過去走脚質が1件もない場合は null を返す。
 */
export function resolveDominantRunningStyle(
  history: readonly Pick<PriorStart, "runningStyle">[]
): RunningStyle | null {
  const counts = new Map<RunningStyle, number>()
  const firstIndex = new Map<RunningStyle, number>()
  const recent = history.slice(0, 5)
  for (let idx = 0; idx < recent.length; idx += 1) {
    const style = asStyle(recent[idx]?.runningStyle ?? "")
    if (!style) continue
    counts.set(style, (counts.get(style) ?? 0) + 1)
    if (!firstIndex.has(style)) firstIndex.set(style, idx)
  }
  if (counts.size === 0) return null
  let best: RunningStyle | null = null
  let bestCount = -1
  let bestFirst = Number.POSITIVE_INFINITY
  for (const [style, count] of counts) {
    const first = firstIndex.get(style) ?? Number.POSITIVE_INFINITY
    if (count > bestCount || (count === bestCount && first < bestFirst)) {
      best = style
      bestCount = count
      bestFirst = first
    }
  }
  return best
}

/**
 * 厳密PIT独自スピード指数（csi15）で過去走指数を算出する。
 * 旧DB `speed_index` 列（120張り付き）は一切参照せず、上限120キャップも撤廃。
 */
export function priorSpeed(start: PriorStart) {
  const surface = asSurface(start.surface)
  const going = asGoing(start.going)
  if (!surface || !going || !isPlausibleClock(start.distance, start.finishTimeSec, surface)) return null
  const index = speedIndexFromClock(start.distance, surface, going, start.finishTimeSec, start.impost ?? null)
  if (!Number.isFinite(index) || index < 1) return null
  return index
}

async function mapPool<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>) {
  const results: R[] = []
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await task(items[index] as T)
    }
  }
  const workers = Math.min(limit, items.length)
  await Promise.all(Array.from({ length: workers }, () => worker()))
  return results
}

export function dedupeStarts(list: PriorStart[]) {
  const seen = new Set<string>()
  const ordered = [...list].sort((a, b) => b.date.localeCompare(a.date) || b.finish - a.finish)
  const unique: PriorStart[] = []
  for (const start of ordered) {
    const key = `${start.date}|${start.venue}|${start.distance}|${start.finish}|${start.jockey}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(start)
  }
  return unique.slice(0, 8)
}

/** 画面の近走折りたたみ用。評価用の withForm は変えず、既に集めた直近走だけを最大5件に切る。 */
const RECENT_START_LIMIT = 5

export function recentStartViews(starts: PriorStart[]): RecentStartView[] {
  const views: RecentStartView[] = []
  for (const start of dedupeStarts(starts)) {
    if (views.length >= RECENT_START_LIMIT) break
    views.push({
      date: start.date,
      venue: start.venue,
      surface: start.surface,
      distance: start.distance > 0 ? start.distance : 0,
      going: start.going,
      finish: start.finish,
      timeSec: start.finishTimeSec,
      jockey: start.jockey,
      speedIndex: priorSpeed(start),
    })
  }
  return views
}

function withForm(race: UpcomingRace, horse: UpcomingHorse, starts: PriorStart[]): UpcomingHorse {
  const history = dedupeStarts(starts)
  const latest = history[0]
  if (!latest) return horse
  const days = daysBetween(latest.date, race.meetingDate)
  const interval = intervalFromDays(days)
  const style = resolveDominantRunningStyle(history)
  const speed = priorSpeed(latest)
  const sameCourse = history.filter((start) => {
    if (start.venue !== race.venue || start.surface !== race.surface || start.distance !== race.distance) return false
    const indexed = priorSpeed(start)
    return start.finishTimeSec !== null && indexed !== null && indexed > 1
  })
  const best = sameCourse.reduce<PriorStart | null>((picked, start) => {
    if (!picked || (start.finishTimeSec ?? Infinity) < (picked.finishTimeSec ?? Infinity)) return start
    return picked
  }, null)
  const layoff = history.filter((start) => start.interval === "休み明け")
  const pastJockeys = history.map((start) => start.jockey)
  const streakCount = rideStreakCountFromHistory(horse.jockey, pastJockeys)
  const JRA_VENUES = new Set(["東京", "中山", "京都", "阪神", "札幌", "函館", "福島", "新潟", "中京", "小倉"])
  const prevVenue = latest.venue.trim()
  const isOverseasReturn = Boolean(prevVenue && !JRA_VENUES.has(prevVenue))
  return {
    ...horse,
    interval,
    rideStreak: rideStreakFromHistory(horse.jockey, pastJockeys),
    rideStreakCount: streakCount,
    prevFinish: latest.finish,
    prevDistance: latest.distance > 0 ? latest.distance : (horse.prevDistance ?? null),
    prevSurface: asSurface(latest.surface) ?? horse.prevSurface ?? null,
    isOverseasReturn: horse.isOverseasReturn ?? isOverseasReturn,
    distanceChange: distanceChangeOf(latest.distance, race.distance),
    runningStyle: style ?? horse.runningStyle,
    // 常に新 csi15 算出値で上書きし、旧 upcoming_races.prev_speed_index へのフォールバック逆転を遮断する。
    prevSpeedIndex: speed,
    prevPci: latest.pci ?? horse.prevPci,
    bestCourseTimeSec: best?.finishTimeSec ?? horse.bestCourseTimeSec,
    bestCourseGoing: best ? (asGoing(best.going) ?? horse.bestCourseGoing) : horse.bestCourseGoing,
    layoffStarts: interval === "休み明け" ? layoff.length : horse.layoffStarts,
    layoffPlaces: interval === "休み明け" ? layoff.filter((start) => start.finish <= 3).length : horse.layoffPlaces,
  }
}

function asDebut(horse: UpcomingHorse): UpcomingHorse {
  return {
    ...horse,
    interval: "休み明け",
    rideStreak: "テン乗り",
    prevFinish: null,
    prevSpeedIndex: null,
    prevPci: null,
    distanceChange: "同距離",
  }
}

/**
 * 日付索引で遡って各馬の直近走を集める。
 * 馬名だけの検索は索引が無く、全件走査で時間切れになる。
 */
export async function collectPriors(
  targets: FormTarget[],
  fetchWindow: (from: string, to: string, names: string[]) => Promise<Record<string, unknown>[]>
) {
  const priors = new Map<string, PriorStart[]>()
  const complete = new Set<string>()
  const groups = new Map<string, FormTarget[]>()
  for (const target of targets) {
    if (!target.date || !target.name) continue
    const list = groups.get(target.date) ?? []
    if (!list.some((item) => item.name === target.name)) list.push(target)
    groups.set(target.date, list)
  }

  for (const [date, group] of groups) {
    let pending = group.map((item) => item.name)
    let cursor = date
    let failed = false
    const quiet = new Map<string, number>()
    for (let step = 0; step < MAX_WINDOWS && pending.length > 0; step += 1) {
      const from = addIsoDays(cursor, -WINDOW_DAYS)
      const chunks: string[][] = []
      for (let index = 0; index < pending.length; index += NAME_CHUNK) chunks.push(pending.slice(index, index + NAME_CHUNK))
      const gained = new Set<string>()
      try {
        const pages = await mapPool(chunks, 6, (names) => fetchWindow(from, cursor, names))
        for (const rows of pages) {
          for (const row of rows) {
            const start = priorFromRow(row)
            if (!start || !pending.includes(start.horse)) continue
            gained.add(start.horse)
            const key = formKey(date, start.horse)
            const list = priors.get(key) ?? []
            list.push(start)
            priors.set(key, list)
          }
        }
      } catch {
        failed = true
        break
      }
      const still: string[] = []
      for (const name of pending) {
        const key = formKey(date, name)
        const list = dedupeStarts(priors.get(key) ?? [])
        priors.set(key, list)
        if (list.length >= STREAK_STARTS) {
          complete.add(key)
          continue
        }
        if (list.length > 0 && !gained.has(name)) {
          const skips = (quiet.get(name) ?? 0) + 1
          quiet.set(name, skips)
          if (skips >= 2) {
            complete.add(key)
            continue
          }
        } else if (gained.has(name)) {
          quiet.set(name, 0)
        }
        still.push(name)
      }
      pending = still
      cursor = from
    }
    if (!failed) {
      for (const name of pending) complete.add(formKey(date, name))
    }
  }
  return { priors, complete }
}

export function applyHorseForm(
  races: UpcomingRace[],
  priors: Map<string, PriorStart[]>,
  complete: Set<string>
): UpcomingRace[] {
  return races.map((race) => ({
    ...race,
    horses: race.horses.map((horse) => {
      const key = formKey(race.meetingDate, horse.name)
      const starts = priors.get(key) ?? []
      if (starts.length > 0) return withForm(race, horse, starts)
      if (complete.has(key)) return asDebut(horse)
      return horse
    }),
  }))
}

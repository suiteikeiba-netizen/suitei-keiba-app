import type { DataWindow, RaceClass } from "@/lib/types"

const STAKES_CLASS: RaceClass = "重賞"

/** 日本時間の今日。集計期間の起点を画面とサーバーで揃える。 */
export function todayInTokyo(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now)
}

/** YYYY-MM-DD に日数を足す。月をまたいでも日付だけを返す。 */
export function addIsoDays(iso: string, days: number) {
  const [year, month, day] = iso.slice(0, 10).split("-").map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** 最新開催日とその6日前。土日開催と月曜の変則開催を同じ週として読む。 */
export function recentMeetingSpan(latest: string) {
  const to = latest.slice(0, 10)
  return { from: addIsoDays(to, -6), to }
}

/** asOf（YYYY-MM-DD）から years 年前の同じ月日。2月29日は存在しなければ2月28日。 */
export function yearsAgo(asOf: string, years: number) {
  const [year, month, day] = asOf.split("-").map(Number)
  const anchor = new Date(Date.UTC(year, month - 1, day))
  const targetYear = anchor.getUTCFullYear() - years
  const lastDay = new Date(Date.UTC(targetYear, month, 0)).getUTCDate()
  const safeDay = Math.min(day, lastDay)
  return new Date(Date.UTC(targetYear, month - 1, safeDay)).toISOString().slice(0, 10)
}

export function inDataWindow(
  entry: { date: string; raceClass: string },
  window: DataWindow,
  asOf: string
) {
  if (window === "all") return true
  const years =
    window === "standard" ? (entry.raceClass === STAKES_CLASS ? 10 : 5) : Number(window)
  return entry.date.slice(0, 10) >= yearsAgo(asOf, years)
}

export function windowCaption(window: DataWindow, asOf: string) {
  const slash = (years: number) => yearsAgo(asOf, years).replaceAll("-", "/")
  if (window === "all") {
    return "登録されている全期間を集計します。取り込み後は重賞10年、それ以外は5年です。"
  }
  if (window === "standard") {
    return `平場・特別は ${slash(5)} 以降、重賞（G1・G2・G3・J.G1・J.G2・J.G3）は ${slash(10)} 以降を集計します。`
  }
  return `${slash(Number(window))} 以降の全クラスを集計します。`
}

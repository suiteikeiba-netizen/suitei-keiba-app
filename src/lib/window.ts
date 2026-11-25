import type { DataWindow } from "@/lib/types"

/** 日本時間の今日。集計期間の起点を画面とサーバーで揃える。 */
export function todayInTokyo(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now)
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

export function windowStart(window: DataWindow, asOf: string) {
  if (window === "all") return null
  return yearsAgo(asOf, Number(window))
}

export function inDataWindow(date: string, window: DataWindow, asOf: string) {
  const start = windowStart(window, asOf)
  if (!start) return true
  return date.slice(0, 10) >= start
}

/** レース結果からの次走注目馬。AIスコア・印の選出には使わない。 */

export const NEXT_WATCH_CLOSE_SEC = 0.5

export type NextWatchEntry = {
  id: string
  date: string
  horse: string
  finish: number
  finishTimeSec: number | null
  last3f: number | null
}

export type NextWatchPick = {
  horse: string
  date: string
  raceKey: string
  finish: number
  reason: string
}

export function normalizeWatchName(name: string) {
  return name.replace(/[\s\u3000]+/g, "").trim()
}

/** `YYYYMMDD-場コード-R-馬番` からレース単位のキーを返す。形式が違う id は比較対象にしない。 */
export function nextWatchRaceKey(id: string): string | null {
  const parts = id.split("-")
  if (parts.length < 4 || !/^\d{8}$/.test(parts[0] ?? "")) return null
  return parts.slice(0, 3).join("-")
}

function finiteTime(value: number | null) {
  return value !== null && Number.isFinite(value) && value > 0 ? value : null
}

/**
 * 確定済みの1開催日（または複数レース）から次走注目馬を抽出する。
 * - 勝利馬との着差が 0.5 秒以内の敗戦
 * - 上がり3Fが最速または2位で、着順が4着以下
 */
export function extractNextWatch(rows: readonly NextWatchEntry[]): NextWatchPick[] {
  const grouped = new Map<string, NextWatchEntry[]>()
  for (const row of rows) {
    const raceKey = nextWatchRaceKey(row.id)
    if (!raceKey || !Number.isFinite(row.finish) || row.finish <= 0) continue
    const horse = normalizeWatchName(row.horse)
    if (!horse) continue
    const list = grouped.get(raceKey)
    if (list) list.push({ ...row, horse })
    else grouped.set(raceKey, [{ ...row, horse }])
  }

  const picks: NextWatchPick[] = []
  for (const [raceKey, members] of grouped) {
    if (members.length < 4) continue
    const winnerTimes = members
      .filter((item) => item.finish === 1)
      .map((item) => finiteTime(item.finishTimeSec))
      .filter((item): item is number => item !== null)
    const winnerTime = winnerTimes.length > 0 ? Math.min(...winnerTimes) : null

    const agariValues = members
      .map((item) => finiteTime(item.last3f))
      .filter((item): item is number => item !== null && item > 30 && item < 45)
    const agariCounts = new Map<number, number>()
    for (const value of agariValues) {
      const key = Math.round(value * 10) / 10
      agariCounts.set(key, (agariCounts.get(key) ?? 0) + 1)
    }
    const filledDefault =
      agariValues.length > 0 && Math.max(...agariCounts.values()) / members.length > 0.4
    const ordered = [...agariCounts.keys()].sort((a, b) => a - b)
    const rankOf = new Map<number, number>()
    ordered.forEach((value, index) => rankOf.set(value, index + 1))

    for (const item of members) {
      const reasons: string[] = []
      const time = finiteTime(item.finishTimeSec)
      if (winnerTime !== null && item.finish >= 2 && time !== null) {
        const gap = time - winnerTime
        if (gap >= -0.05 && gap <= NEXT_WATCH_CLOSE_SEC) {
          reasons.push(`前走${item.finish}着・勝馬と${Math.max(0, gap).toFixed(1)}秒差`)
        }
      }
      if (!filledDefault && item.finish >= 4) {
        const agari = finiteTime(item.last3f)
        if (agari !== null && agari > 30 && agari < 45) {
          const rank = rankOf.get(Math.round(agari * 10) / 10)
          if (rank === 1 || rank === 2) {
            reasons.push(`前走${item.finish}着・上がり3F${rank === 1 ? "最速" : "2位"}`)
          }
        }
      }
      if (reasons.length === 0) continue
      picks.push({
        horse: item.horse,
        date: item.date.slice(0, 10),
        raceKey,
        finish: item.finish,
        reason: reasons.join(" / "),
      })
    }
  }
  return picks
}

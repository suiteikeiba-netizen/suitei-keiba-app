/** 出走メンバー内の前走スピード指数順位。同指数は同じ順位（1位が2頭なら次は3位）。 */
export const SPEED_RANK_KEYS = ["1", "2", "3", "4", "6"] as const

export type SpeedPrior = {
  date: string
  speed: number | null
}

export function raceKeyFromId(id: string) {
  const match = /^(\d{8}-\d{2}-\d{2})-\d{2}$/.exec(id)
  return match?.[1] ?? ""
}

export function speedRankLabel(key: string) {
  if (key === "1") return "指数 1位"
  if (key === "2") return "指数 2位"
  if (key === "3") return "指数 3位"
  if (key === "4") return "指数 4〜5位"
  return "指数 6位以下"
}

export function speedRankKey(rank: number) {
  if (rank <= 1) return "1"
  if (rank === 2) return "2"
  if (rank === 3) return "3"
  if (rank <= 5) return "4"
  return "6"
}

export function indexPriors(rows: { horse: string; date: string; speed: number | null }[], horses?: Set<string>) {
  const map = new Map<string, SpeedPrior[]>()
  for (const row of rows) {
    if (!row.horse || !row.date) continue
    if (horses && !horses.has(row.horse)) continue
    const prior = { date: row.date.slice(0, 10), speed: row.speed }
    const list = map.get(row.horse)
    if (list) list.push(prior)
    else map.set(row.horse, [prior])
  }
  for (const list of map.values()) list.sort((a, b) => a.date.localeCompare(b.date))
  return map
}

/** そのレースより前の直近走。直前走に指数が無ければ、さらに前の走では埋めない。 */
export function previousSpeed(list: SpeedPrior[] | undefined, date: string) {
  if (!list || list.length === 0) return null
  const day = date.slice(0, 10)
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid].date < day) lo = mid + 1
    else hi = mid
  }
  const prior = list[lo - 1]
  return prior ? prior.speed : null
}

export function speedRankById(
  members: { id: string; horse: string; date: string; raceKey: string }[],
  priors: Map<string, SpeedPrior[]>
) {
  const ranks = new Map<string, string>()
  const groups = new Map<string, { id: string; horse: string; date: string }[]>()
  for (const member of members) {
    if (!member.raceKey || !member.id) continue
    const list = groups.get(member.raceKey)
    const item = { id: member.id, horse: member.horse, date: member.date }
    if (list) list.push(item)
    else groups.set(member.raceKey, [item])
  }
  for (const group of groups.values()) {
    const scored: { id: string; speed: number }[] = []
    for (const member of group) {
      const speed = previousSpeed(priors.get(member.horse), member.date)
      if (speed === null) continue
      scored.push({ id: member.id, speed })
    }
    scored.sort((a, b) => b.speed - a.speed || a.id.localeCompare(b.id))
    let rank = 0
    let last = Number.NaN
    for (let index = 0; index < scored.length; index += 1) {
      const item = scored[index]
      if (item.speed !== last) {
        rank = index + 1
        last = item.speed
      }
      ranks.set(item.id, speedRankKey(rank))
    }
  }
  return ranks
}

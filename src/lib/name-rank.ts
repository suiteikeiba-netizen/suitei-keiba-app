import { GRADED_RACE_NAMES, isJraVenue, stakesRosterName } from "@/lib/stakes"

export type NameCount = {
  name: string
  starts: number
  wins: number
}

type NamedRow = {
  finish: number
  jockey: string
  sire: string
}

/** 勝利数、同数なら出走数の多い順。表記は登録データそのものを使う。 */
export function rankNames(rows: readonly NamedRow[], key: "jockey" | "sire"): NameCount[] {
  const map = new Map<string, NameCount>()
  for (const row of rows) {
    const name = row[key].trim()
    if (!name) continue
    const current = map.get(name) ?? { name, starts: 0, wins: 0 }
    current.starts += 1
    if (row.finish === 1) current.wins += 1
    map.set(name, current)
  }
  return [...map.values()].sort(
    (a, b) => b.wins - a.wins || b.starts - a.starts || a.name.localeCompare(b.name, "ja")
  )
}

/** 重賞名簿。勝利数は持たせても画面には出さず、名前の五十音順。 */
export function rankStakes(
  rows: readonly { finish: number; raceName: string; raceClass: string; venue: string }[]
): NameCount[] {
  const map = new Map<string, NameCount>()
  for (const name of GRADED_RACE_NAMES) map.set(name, { name, starts: 0, wins: 0 })
  for (const row of rows) {
    if (row.raceClass !== "重賞" || !isJraVenue(row.venue)) continue
    const name = stakesRosterName(row.raceName)
    if (!name) continue
    const current = map.get(name) ?? { name, starts: 0, wins: 0 }
    current.starts += 1
    if (row.finish === 1) current.wins += 1
    map.set(name, current)
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "ja"))
}

export function uniqueHorseNames(
  horses: readonly { number: number; jockey: string; sire: string }[],
  key: "jockey" | "sire"
) {
  const seen = new Set<string>()
  const names: string[] = []
  for (const horse of [...horses].sort((a, b) => a.number - b.number)) {
    const name = horse[key].trim()
    if (!name || seen.has(name)) continue
    seen.add(name)
    names.push(name)
  }
  return names
}

import { canonicalSurface } from "@/lib/courses"
import { jockeyCanonicalKey, sameJockeyName } from "@/lib/jockey-name"
import type { NameCount } from "@/lib/name-rank"
import { buildStakesReport, type SlimStart, type StakesReport } from "@/lib/profile-agg"
import { raceKeyFromId } from "@/lib/speed-rank"

/** public/data/stakes/<id>.json の軽量タプル形式 */
export type CompactStakesRow = [
  id: string,
  date: string,
  horse: string,
  finish: number,
  winOdds: number,
  placeOdds: number,
  gate: number,
  runningStyle: string,
  popularity: number,
  prevFinish: number | null,
  weightDiff: number,
  jockey: string,
  jockeyChange: string,
  sire: string,
  broodmareSire: string,
  venue: string,
  surface: string,
  distance: number,
  interval: string,
  distanceChange: string,
  rideStreak: string,
  prevSurface?: string,
]

export type RawStakesDataset = {
  id: string
  name: string
  grade: string
  from: string
  to: string
  editions: number
  rows: CompactStakesRow[]
}

export type DecodedStakesDataset = {
  id: string
  name: string
  grade: string
  from: string
  to: string
  editions: number
  rows: SlimStart[]
  raceJockeys: NameCount[]
}

export function decodeStakesDataset(raw: RawStakesDataset): DecodedStakesDataset {
  const rows: SlimStart[] = []
  const jockeyTallies = new Map<string, { name: string; starts: number; wins: number }>()

  for (const r of raw.rows) {
    const finish = Number(r[3])
    if (!Number.isFinite(finish) || finish <= 0) continue
    const id = String(r[0] ?? "")
    const jockey = String(r[11] ?? "").trim()
    const item: SlimStart = {
      id,
      date: String(r[1] ?? "").slice(0, 10),
      horse: String(r[2] ?? "").trim(),
      raceKey: raceKeyFromId(id),
      speedRank: "",
      finish,
      winOdds: Number(r[4]) || 0,
      placeOdds: Number(r[5]) || 0,
      gate: Number(r[6]) || 0,
      runningStyle: String(r[7] ?? ""),
      popularity: Number(r[8]) || 0,
      raceClass: "重賞",
      prevFinish: r[9] === null || r[9] === undefined ? null : Number(r[9]),
      weightDiff: (() => {
        const wd = Number(r[10]) || 0
        return Math.abs(wd) >= 100 ? 3 : wd
      })(),
      jockey,
      jockeyChange: String(r[12] ?? "").trim(),
      sire: String(r[13] ?? "").trim(),
      broodmareSire: String(r[14] ?? "").trim(),
      venue: String(r[15] ?? "").trim(),
      surface: canonicalSurface(String(r[16] ?? "")) || String(r[16] ?? ""),
      prevSurface: canonicalSurface(String(r[21] ?? "")) || String(r[21] ?? "").trim(),
      distance: Number(r[17]) || 0,
      interval: String(r[18] ?? "").trim(),
      distanceChange: String(r[19] ?? "").trim(),
      rideStreak: String(r[20] ?? "").trim(),
    }
    rows.push(item)

    if (jockey && jockey !== "不明") {
      const key = jockeyCanonicalKey(jockey) || jockey
      const cur = jockeyTallies.get(key)
      if (!cur) {
        jockeyTallies.set(key, { name: jockey, starts: 1, wins: finish === 1 ? 1 : 0 })
      } else {
        cur.starts += 1
        if (finish === 1) cur.wins += 1
      }
    }
  }

  const raceJockeys: NameCount[] = [...jockeyTallies.values()].sort(
    (a, b) => b.starts - a.starts || b.wins - a.wins || a.name.localeCompare(b.name, "ja")
  )

  return {
    id: raw.id,
    name: raw.name,
    grade: raw.grade,
    from: raw.from,
    to: raw.to,
    editions: raw.editions,
    rows,
    raceJockeys,
  }
}

export function aggregateStakesDataset(dataset: DecodedStakesDataset, jockeyFilter = ""): StakesReport {
  const trimmed = jockeyFilter.trim()
  const filteredRows = trimmed
    ? dataset.rows.filter((row) => sameJockeyName(row.jockey, trimmed))
    : dataset.rows
  return buildStakesReport(
    dataset.id,
    dataset.name,
    dataset.grade,
    dataset.editions,
    filteredRows,
    dataset.from,
    dataset.to,
    trimmed
  )
}

/** 重賞騎乗騎手＋全体騎手名簿を重複なくマージ（この重賞での騎乗数が多い順を優先） */
export function mergeStakesJockeyOptions(
  raceJockeys: readonly NameCount[],
  globalJockeys: readonly NameCount[]
): NameCount[] {
  const seen = new Set<string>()
  const merged: NameCount[] = []
  for (const item of raceJockeys) {
    const key = jockeyCanonicalKey(item.name) || item.name
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(item)
  }
  for (const item of globalJockeys) {
    const key = jockeyCanonicalKey(item.name) || item.name
    if (seen.has(key)) continue
    seen.add(key)
    merged.push({ name: item.name, starts: 0, wins: 0 })
  }
  return merged
}

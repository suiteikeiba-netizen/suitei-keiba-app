import "server-only"

import { readFileSync } from "node:fs"
import path from "node:path"

import { createServerSupabase as createSupabase } from "@/lib/supabase-server"
import { addIsoDays } from "@/lib/window"
import type { UpcomingRace } from "@/lib/upcoming"
import {
  extractNextWatch,
  normalizeWatchName,
  type NextWatchEntry,
  type NextWatchPick,
} from "@/lib/next-watch"

const LOOKBACK_DAYS = 21
const PAGE = 1000

function asEntry(row: Record<string, unknown>): NextWatchEntry | null {
  const id = String(row.id ?? "")
  const date = String(row.date ?? "").slice(0, 10)
  const horse = normalizeWatchName(String(row.horse ?? ""))
  const finish = Number(row.finish)
  if (!id || date.length !== 10 || !horse || !Number.isFinite(finish) || finish <= 0) return null
  const time = row.finish_time_sec
  const agari = row.last_3f
  const finishTimeSec = typeof time === "number" ? time : time == null || time === "" ? null : Number(time)
  const last3f = typeof agari === "number" ? agari : agari == null || agari === "" ? null : Number(agari)
  return {
    id,
    date,
    horse,
    finish,
    finishTimeSec: Number.isFinite(finishTimeSec) ? finishTimeSec : null,
    last3f: Number.isFinite(last3f) ? last3f : null,
  }
}

async function readPages(
  run: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>
) {
  const rows: Record<string, unknown>[] = []
  for (let page = 0; page < 6; page += 1) {
    const from = page * PAGE
    const result = await run(from, from + PAGE - 1)
    if (result.error || !result.data || result.data.length === 0) break
    rows.push(...(result.data as Record<string, unknown>[]))
    if (result.data.length < PAGE) break
  }
  return rows
}

async function fetchOwnStarts(names: string[], from: string, before: string) {
  const supabase = createSupabase()
  const chunks: string[][] = []
  for (let index = 0; index < names.length; index += 40) chunks.push(names.slice(index, index + 40))
  const pages = await Promise.all(
    chunks.map((chunk) =>
      readPages((start, end) =>
        supabase
          .from("race_entries")
          .select("id,date,horse,finish,finish_time_sec,last_3f")
          .in("horse", chunk)
          .gte("date", from)
          .lt("date", before)
          .gt("finish", 0)
          .order("date", { ascending: false })
          .range(start, end)
      )
    )
  )
  return pages.flat().map(asEntry).filter((row): row is NextWatchEntry => row !== null)
}

async function fetchDates(dates: string[]) {
  if (dates.length === 0) return []
  const supabase = createSupabase()
  const rows = await readPages((start, end) =>
    supabase
      .from("race_entries")
      .select("id,date,horse,finish,finish_time_sec,last_3f")
      .in("date", dates)
      .gt("finish", 0)
      .order("id", { ascending: true })
      .range(start, end)
  )
  return rows.map(asEntry).filter((row): row is NextWatchEntry => row !== null)
}

function readSnapshot(): NextWatchPick[] {
  try {
    const file = path.join(process.cwd(), "data", "next-watch.json")
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { horses?: NextWatchPick[] }
    if (!Array.isArray(parsed.horses)) return []
    return parsed.horses.filter(
      (item) => item && typeof item.horse === "string" && typeof item.date === "string" && typeof item.reason === "string"
    )
  } catch {
    return []
  }
}

/**
 * 各馬の直前走が次走注目条件なら理由を付ける。
 * スコア計算やキャッシュ秒数は触らない。失敗しても出馬表自体は返す。
 */
export async function attachNextWatch(races: UpcomingRace[]): Promise<UpcomingRace[]> {
  if (races.length === 0) return races
  try {
    const names = [...new Set(races.flatMap((race) => race.horses.map((horse) => horse.name.trim()).filter(Boolean)))]
    const meetingDates = races.map((race) => race.meetingDate).filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)).sort()
    if (names.length === 0 || meetingDates.length === 0) return races
    const from = addIsoDays(meetingDates[0], -LOOKBACK_DAYS)
    const before = addIsoDays(meetingDates[meetingDates.length - 1], 0)
    const own = await fetchOwnStarts(names, from, before)
    const latest = new Map<string, { date: string; raceKey: string }>()
    const neededDates = new Set<string>()
    for (const race of races) {
      for (const horse of race.horses) {
        const name = normalizeWatchName(horse.name)
        if (!name) continue
        let best: { date: string; raceKey: string } | null = null
        for (const row of own) {
          if (row.horse !== name || row.date >= race.meetingDate) continue
          const raceKey = row.id.split("-").slice(0, 3).join("-")
          if (!/^\d{8}-\d+-\d+$/.test(raceKey)) continue
          if (!best || row.date > best.date) best = { date: row.date, raceKey }
        }
        if (!best) continue
        latest.set(`${race.meetingDate}|${name}`, best)
        neededDates.add(best.date)
      }
    }
    const field = await fetchDates([...neededDates])
    const picks = extractNextWatch(field)
    const byRace = new Map<string, string>()
    for (const pick of picks) byRace.set(`${pick.raceKey}|${pick.horse}`, pick.reason)
    const snapshot = new Map<string, NextWatchPick>()
    for (const pick of readSnapshot()) {
      const name = normalizeWatchName(pick.horse)
      const prev = snapshot.get(name)
      if (!prev || pick.date > prev.date) snapshot.set(name, { ...pick, horse: name })
    }

    return races.map((race) => ({
      ...race,
      horses: race.horses.map((horse) => {
        const name = normalizeWatchName(horse.name)
        const prior = latest.get(`${race.meetingDate}|${name}`)
        let reason = prior ? (byRace.get(`${prior.raceKey}|${name}`) ?? null) : null
        if (!reason) {
          const saved = snapshot.get(name)
          if (saved && saved.date < race.meetingDate && (!prior || prior.date <= saved.date)) reason = saved.reason
        }
        if (!reason) return horse.nextWatchReason ? { ...horse, nextWatchReason: null } : horse
        return { ...horse, nextWatchReason: reason }
      }),
    }))
  } catch {
    return races
  }
}

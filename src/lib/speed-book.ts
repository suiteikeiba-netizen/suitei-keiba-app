import "server-only"
import { priorFromRow, priorSpeed } from "@/lib/horse-form"
import { indexPriors, raceKeyFromId, speedRankById } from "@/lib/speed-rank"
import type { SlimStart } from "@/lib/profile-agg"
import { createServerSupabase } from "@/lib/supabase-server"
import { addIsoDays } from "@/lib/window"

const PAGE_SIZE = 1000
const PAGE_CAP = 20
const TTL_MS = 10 * 60 * 1000
const LOOKBACK_DAYS = 400
const COLUMNS = "horse, date, finish, finish_time_sec, speed_index, distance, surface, track_condition"

type PriorRow = { horse: string; date: string; speed: number | null }
type MonthCache = { at: number; rows: PriorRow[] }

const monthCache = new Map<string, MonthCache>()
const monthInflight = new Map<string, Promise<PriorRow[]>>()

function monthSpans(from: string, to: string) {
  const spans: { from: string; to: string; key: string }[] = []
  let cursor = `${from.slice(0, 7)}-01`
  const end = to.slice(0, 10)
  while (cursor <= end) {
    const [yearText, monthText] = cursor.split("-")
    const year = Number(yearText)
    const month = Number(monthText)
    const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`
    const last = addIsoDays(next, -1)
    const spanFrom = cursor < from ? from : cursor
    const spanTo = last > end ? end : last
    spans.push({ from: spanFrom, to: spanTo, key: `${spanFrom}|${spanTo}` })
    cursor = next
  }
  return spans
}

async function mapPool<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length)
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await task(items[index] as T)
    }
  }
  const workers = Math.min(limit, items.length)
  if (workers <= 0) return results
  await Promise.all(Array.from({ length: workers }, () => worker()))
  return results
}

async function readMonth(from: string, to: string) {
  const supabase = createServerSupabase()
  const rows: PriorRow[] = []
  for (let page = 0; page < PAGE_CAP; page += 1) {
    const start = page * PAGE_SIZE
    const run = () =>
      supabase
        .from("race_entries")
        .select(COLUMNS)
        .gte("date", from)
        .lte("date", to)
        .gt("finish", 0)
        .order("date", { ascending: true })
        .order("id", { ascending: true })
        .range(start, start + PAGE_SIZE - 1)
    let result = await run()
    if (result.error) result = await run()
    if (result.error) throw new Error(result.error.message)
    const chunk = result.data ?? []
    for (const row of chunk) {
      if (!row || typeof row !== "object") continue
      const startRow = priorFromRow(row as Record<string, unknown>)
      if (!startRow) continue
      rows.push({ horse: startRow.horse, date: startRow.date, speed: priorSpeed(startRow) })
    }
    if (chunk.length < PAGE_SIZE) return rows
  }
  throw new Error("前走指数の読み込みが月の上限に達しました。")
}

function monthRows(from: string, to: string, key: string) {
  const cached = monthCache.get(key)
  if (cached && Date.now() - cached.at < TTL_MS) return Promise.resolve(cached.rows)
  const pending = monthInflight.get(key)
  if (pending) return pending
  const task = readMonth(from, to)
    .then((rows) => {
      monthCache.set(key, { at: Date.now(), rows })
      monthInflight.delete(key)
      return rows
    })
    .catch((error) => {
      monthInflight.delete(key)
      throw error
    })
  monthInflight.set(key, task)
  return task
}

async function loadBook(from: string, to: string) {
  const spans = monthSpans(from, to)
  const parts = await mapPool(spans, 4, (span) => monthRows(span.from, span.to, span.key))
  return parts.flat()
}

async function loadRaceFields(raceKeys: string[]) {
  const unique = [...new Set(raceKeys)]
  const supabase = createServerSupabase()
  const members: { id: string; horse: string; date: string; raceKey: string }[] = []
  const batches: string[][] = []
  for (let index = 0; index < unique.length; index += 30) batches.push(unique.slice(index, index + 30))
  const parts = await mapPool(batches, 6, async (keys) => {
    const filter = keys.map((key) => `and(id.gte.${key}-00,id.lte.${key}-99)`).join(",")
    const found: { id: string; horse: string; date: string; raceKey: string }[] = []
    for (let page = 0; page < 5; page += 1) {
      const start = page * PAGE_SIZE
      const run = () =>
        supabase
          .from("race_entries")
          .select("id, horse, date")
          .gt("finish", 0)
          .or(filter)
          .order("id", { ascending: true })
          .range(start, start + PAGE_SIZE - 1)
      let result = await run()
      if (result.error) result = await run()
      if (result.error) throw new Error(result.error.message)
      const chunk = result.data ?? []
      for (const row of chunk) {
        if (!row || typeof row !== "object") continue
        const id = String((row as { id?: unknown }).id ?? "")
        const raceKey = raceKeyFromId(id)
        const horse = String((row as { horse?: unknown }).horse ?? "").trim()
        const date = String((row as { date?: unknown }).date ?? "").slice(0, 10)
        if (!raceKey || !horse || date.length !== 10) continue
        found.push({ id, horse, date, raceKey })
      }
      if (chunk.length < PAGE_SIZE) break
    }
    return found
  })
  for (const part of parts) members.push(...part)
  return members
}

function dateSpan(rows: { date: string }[]) {
  let from = rows[0]?.date ?? ""
  let to = from
  for (const row of rows) {
    if (!row.date) continue
    if (!from || row.date < from) from = row.date
    if (row.date > to) to = row.date
  }
  return { from, to }
}

/**
 * 各行へ、そのレースの出走メンバー内での前走スピード指数順位を付ける。
 * 騎手は自分の騎乗馬だけでは順位が決まらないので、同じレースの全頭を読む。
 * 失敗したときは順位を空のまま返し、ほかの集計は続ける。
 */
export async function fillSpeedRanks(rows: SlimStart[], scope: "jockey" | "course") {
  if (rows.length === 0) return true
  try {
    const keyed = rows.filter((row) => row.raceKey)
    if (keyed.length === 0) return true
    const span = dateSpan(rows)
    if (!span.from || !span.to) return true
    const fieldPromise =
      scope === "jockey"
        ? loadRaceFields(keyed.map((row) => row.raceKey))
        : Promise.resolve(
            keyed.map((row) => ({ id: row.id, horse: row.horse, date: row.date, raceKey: row.raceKey }))
          )
    const bookPromise = loadBook(addIsoDays(span.from, -LOOKBACK_DAYS), span.to)
    const [field, book] = await Promise.all([fieldPromise, bookPromise])
    const horses = new Set<string>()
    for (const member of field) horses.add(member.horse)
    const priors = indexPriors(book, horses)
    const ranks = speedRankById(field, priors)
    for (const row of rows) row.speedRank = ranks.get(row.id) ?? ""
    return true
  } catch (error) {
    console.error("近走指数の順位を集計できませんでした。", error)
    for (const row of rows) row.speedRank = ""
    return false
  }
}

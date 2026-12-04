import { createServerSupabase as createSupabase } from "@/lib/supabase-server"
import {
  applyHorseForm,
  collectPriors,
  formKey,
  type FormTarget,
  type PriorStart,
} from "@/lib/horse-form"
import type { UpcomingRace } from "@/lib/upcoming"

const CACHE_MS = 10 * 60 * 1000
const COLUMNS = [
  "date",
  "horse",
  "jockey",
  "finish",
  "distance",
  "venue",
  "surface",
  "running_style",
  "finish_time_sec",
  "speed_index",
  "track_condition",
  "interval",
  "pci",
].join(",")

const cache = new Map<string, { at: number; starts: PriorStart[]; known: boolean }>()

async function fetchWindow(from: string, to: string, names: string[]) {
  const supabase = createSupabase()
  const rows: Record<string, unknown>[] = []
  for (let page = 0; page < 4; page += 1) {
    const start = page * 1000
    const { data, error } = await supabase
      .from("race_entries")
      .select(COLUMNS)
      .gte("date", from)
      .lt("date", to)
      .in("horse", names)
      .gt("finish", 0)
      .order("date", { ascending: false })
      .range(start, start + 999)
    if (error) throw new Error(error.message)
    const chunk = (data ?? []) as unknown as Record<string, unknown>[]
    rows.push(...chunk)
    if (chunk.length < 1000) break
  }
  return rows
}

function targetsOf(races: UpcomingRace[]) {
  const targets: FormTarget[] = []
  const seen = new Set<string>()
  for (const race of races) {
    for (const horse of race.horses) {
      if (!race.meetingDate || !horse.name || horse.name === "不明") continue
      const key = formKey(race.meetingDate, horse.name)
      if (seen.has(key)) continue
      seen.add(key)
      targets.push({ date: race.meetingDate, name: horse.name, jockey: horse.jockey })
    }
  }
  return targets
}

/** 出馬表の初期値（テン乗り・休み明け・前走なし）を、成績テーブルの直近走で上書きする。 */
export async function attachHorseForm(races: UpcomingRace[]) {
  if (races.length === 0) return races
  const now = Date.now()
  const targets = targetsOf(races)
  const missing = targets.filter((target) => {
    const hit = cache.get(formKey(target.date, target.name))
    return !hit || now - hit.at >= CACHE_MS
  })
  if (missing.length > 0) {
    try {
      const loaded = await collectPriors(missing, fetchWindow)
      for (const target of missing) {
        const key = formKey(target.date, target.name)
        const starts = loaded.priors.get(key) ?? []
        const known = loaded.complete.has(key) || starts.length > 0
        if (!known) continue
        cache.set(key, { at: now, starts, known: loaded.complete.has(key) || starts.length > 0 })
      }
    } catch {
      // 過去走が取れないときも出馬表自体は出す。継続・間隔は保存値のまま。
    }
  }
  const priors = new Map<string, PriorStart[]>()
  const complete = new Set<string>()
  for (const target of targets) {
    const hit = cache.get(formKey(target.date, target.name))
    if (!hit || now - hit.at >= CACHE_MS) continue
    const key = formKey(target.date, target.name)
    priors.set(key, hit.starts)
    if (hit.known) complete.add(key)
  }
  return applyHorseForm(races, priors, complete)
}

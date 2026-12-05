import { rankStakes, type NameCount } from "@/lib/name-rank"
import { isGradedRace, stakesRosterName } from "@/lib/stakes"
import { createServerSupabase } from "@/lib/supabase-server"
import { loadUpcomingRaces } from "@/lib/upcoming-load"

const TTL_MS = 30 * 60 * 1000
const PAGE_SIZE = 1000
const PAGE_LIMIT = 80
const WORKERS = 4

/** 文字コード順の分割点。五十音と漢字を並行に読み、全件の走査にしない。 */
const SPLITS = ["カ", "サ", "タ", "ナ", "ハ", "マ", "ヤ", "ラ", "ワ", "一", "中", "人", "大", "小", "山", "川", "木", "村", "田", "石", "藤", "馬"].sort(
  (a, b) => (a < b ? -1 : a > b ? 1 : 0)
)

type Catalog = { jockeys: NameCount[]; sires: NameCount[]; stakes: NameCount[] }

let cached: { at: number; body: Catalog } | null = null
let pending: Promise<Catalog> | null = null

function ranges() {
  const points = ["", ...SPLITS, ""]
  const chunks: { start: string; end: string }[] = []
  for (let index = 0; index < points.length - 1; index += 1) {
    chunks.push({ start: points[index], end: points[index + 1] })
  }
  return chunks
}

async function mapPool<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>) {
  let cursor = 0
  async function worker() {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      await task(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()))
}

function columnPage(column: "jockey" | "sire", cursor: string, start: string, end: string) {
  const supabase = createServerSupabase()
  let query = supabase.from("race_entries").select(column).order(column, { ascending: true }).limit(PAGE_SIZE)
  if (cursor) query = query.gt(column, cursor)
  else if (start) query = query.gte(column, start)
  if (end) query = query.lt(column, end)
  return query
}

async function readRange(column: "jockey" | "sire", start: string, end: string) {
  const names = new Set<string>()
  let cursor = ""
  for (let page = 0; page < PAGE_LIMIT; page += 1) {
    let result = await columnPage(column, cursor, start, end)
    if (result.error) result = await columnPage(column, cursor, start, end)
    if (result.error) throw new Error(result.error.message)
    const rows = result.data ?? []
    if (rows.length === 0) break
    let last = ""
    for (const row of rows) {
      const name = String((row as Record<string, unknown>)[column] ?? "").trim()
      if (name) names.add(name)
      last = name || last
    }
    if (!last || last === cursor || rows.length < PAGE_SIZE) break
    cursor = last
  }
  return names
}

async function readColumn(column: "jockey" | "sire") {
  const names = new Set<string>()
  await mapPool(ranges(), WORKERS, async (range) => {
    for (const name of await readRange(column, range.start, range.end)) names.add(name)
  })
  return [...names]
    .map((name) => ({ name, starts: 0, wins: 0 }))
    .sort((a, b) => a.name.localeCompare(b.name, "ja"))
}

async function readStakes() {
  const supabase = createServerSupabase()
  const rows: { finish: number; raceName: string; raceClass: string; venue: string }[] = []
  let cursor = ""
  for (let page = 0; page < PAGE_LIMIT; page += 1) {
    const pageQuery = () => {
      let query = supabase
        .from("race_entries")
        .select("id, race_name, finish, venue")
        .eq("race_class", "重賞")
        .order("id", { ascending: true })
        .limit(PAGE_SIZE)
      if (cursor) query = query.gt("id", cursor)
      return query
    }
    let result = await pageQuery()
    if (result.error) result = await pageQuery()
    if (result.error) break
    const chunk = result.data ?? []
    if (chunk.length === 0) break
    for (const row of chunk) {
      rows.push({
        finish: Number(row.finish),
        raceName: String(row.race_name ?? ""),
        raceClass: "重賞",
        venue: String(row.venue ?? ""),
      })
    }
    const last = String(chunk[chunk.length - 1]?.id ?? "")
    if (!last || last === cursor || chunk.length < PAGE_SIZE) break
    cursor = last
  }
  return rankStakes(rows)
}

function addUpcomingNames(catalog: Catalog, races: Awaited<ReturnType<typeof loadUpcomingRaces>>["races"]) {
  const jockeys = new Set(catalog.jockeys.map((item) => item.name))
  const sires = new Set(catalog.sires.map((item) => item.name))
  for (const race of races) {
    for (const horse of race.horses) {
      const jockey = horse.jockey.trim()
      if (jockey && !jockeys.has(jockey)) {
        jockeys.add(jockey)
        catalog.jockeys.push({ name: jockey, starts: 0, wins: 0 })
      }
      const sire = horse.sire.trim()
      if (sire && !sires.has(sire)) {
        sires.add(sire)
        catalog.sires.push({ name: sire, starts: 0, wins: 0 })
      }
    }
    if (!isGradedRace(race.raceName)) continue
    const stakes = stakesRosterName(race.raceName)
    if (!stakes || catalog.stakes.some((item) => item.name === stakes)) continue
    catalog.stakes.push({ name: stakes, starts: 0, wins: 0 })
  }
  catalog.jockeys.sort((a, b) => a.name.localeCompare(b.name, "ja"))
  catalog.sires.sort((a, b) => a.name.localeCompare(b.name, "ja"))
  catalog.stakes.sort((a, b) => a.name.localeCompare(b.name, "ja"))
}

async function buildCatalog(): Promise<Catalog> {
  const [jockeys, sires, stakes, upcoming] = await Promise.all([
    readColumn("jockey"),
    readColumn("sire"),
    readStakes(),
    loadUpcomingRaces().catch(() => ({ races: [] })),
  ])
  const catalog = { jockeys, sires, stakes }
  addUpcomingNames(catalog, upcoming.races)
  if (catalog.jockeys.length === 0 && catalog.sires.length === 0) {
    throw new Error("騎手と種牡馬の名簿を取得できませんでした。")
  }
  return catalog
}

/** 条件検索の候補。直近開催の出走表とは別に覚え、画面を開いたときだけ読む。 */
export function loadNameCatalog() {
  if (cached && Date.now() - cached.at < TTL_MS) return Promise.resolve(cached.body)
  if (!pending) {
    pending = buildCatalog()
      .then((body) => {
        cached = { at: Date.now(), body }
        return body
      })
      .finally(() => {
        pending = null
      })
  }
  return pending
}

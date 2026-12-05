import { isKnownVenue } from "@/lib/courses"
import { rankStakes, type NameCount } from "@/lib/name-rank"
import { isGradedRace, stakesRosterName } from "@/lib/stakes"
import { createServerSupabase } from "@/lib/supabase-server"
import { VENUES } from "@/lib/types"
import { loadUpcomingRaces } from "@/lib/upcoming-load"
import { todayInTokyo } from "@/lib/window"

const TTL_MS = 30 * 60 * 1000
const PAGE_SIZE = 1000
const PAGE_LIMIT = 80
const WORKERS = 4
/** 中央競馬での通算騎乗。これ未満は、今年デビューの日本人騎手だけ残す。 */
const JOCKEY_MIN_STARTS = 50
const JOCKEY_VENUES = new Set<string>(VENUES)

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

function hasKanji(name: string) {
  return /[\u3400-\u9fff]/.test(name)
}

const JOCKEY_PAGE_LIMIT = 40
const JOCKEY_WORKERS = 8

function quarterBounds(year: number, quarter: number) {
  const startMonth = quarter * 3 + 1
  const start = `${year}${String(startMonth).padStart(2, "0")}01`
  const endMonth = startMonth + 3
  const end = `${endMonth > 12 ? year + 1 : year}${String(endMonth > 12 ? 1 : endMonth).padStart(2, "0")}01`
  return { start, end }
}

function jockeySlicePage(start: string, end: string, cursor: string) {
  const supabase = createServerSupabase()
  let query = supabase
    .from("race_entries")
    .select("id, jockey, venue, date, finish")
    .lt("id", end)
    .order("id", { ascending: true })
    .limit(PAGE_SIZE)
  query = cursor ? query.gt("id", cursor) : query.gte("id", start)
  return query
}

function tallyJockeyRow(tallies: Map<string, { starts: number; first: string }>, row: { jockey: unknown; venue: unknown; date: unknown; finish: unknown }) {
  const name = String(row.jockey ?? "").trim()
  const finish = Number(row.finish)
  const venue = String(row.venue ?? "")
  if (!name || name === "不明" || !Number.isFinite(finish) || finish <= 0 || !JOCKEY_VENUES.has(venue)) return
  const date = String(row.date ?? "").slice(0, 10)
  const current = tallies.get(name)
  if (!current) tallies.set(name, { starts: 1, first: date })
  else {
    current.starts += 1
    if (date && (!current.first || date < current.first)) current.first = date
  }
}

/** 中央10場の騎乗だけを数える。名前順のページ送りは多出走の騎手を途中で飛ばすため、id で全行を読む。 */
async function readJockeyRoster() {
  const tallies = new Map<string, { starts: number; first: string }>()
  const thisYear = Number(todayInTokyo().slice(0, 4))
  const slices: { start: string; end: string }[] = []
  for (let year = 2012; year <= thisYear; year += 1) {
    for (let quarter = 0; quarter < 4; quarter += 1) slices.push(quarterBounds(year, quarter))
  }
  await mapPool(slices, JOCKEY_WORKERS, async (slice) => {
    let cursor = ""
    for (let page = 0; page < JOCKEY_PAGE_LIMIT; page += 1) {
      let result = await jockeySlicePage(slice.start, slice.end, cursor)
      if (result.error) result = await jockeySlicePage(slice.start, slice.end, cursor)
      if (result.error) throw new Error(result.error.message)
      const rows = result.data ?? []
      if (rows.length === 0) break
      for (const row of rows) tallyJockeyRow(tallies, row)
      const last = String(rows[rows.length - 1]?.id ?? "")
      if (!last || last === cursor || rows.length < PAGE_SIZE) break
      cursor = last
    }
  })
  const year = String(thisYear)
  return [...tallies.entries()]
    .filter(([name, tally]) => tally.starts >= JOCKEY_MIN_STARTS || (hasKanji(name) && tally.first.slice(0, 4) === year))
    .map(([name, tally]) => ({ name, starts: tally.starts, wins: 0 }))
    .sort((a, b) => b.starts - a.starts || a.name.localeCompare(b.name, "ja"))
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
      if (jockey && !jockeys.has(jockey) && hasKanji(jockey) && isKnownVenue(race.venue)) {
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
  catalog.jockeys.sort((a, b) => b.starts - a.starts || a.name.localeCompare(b.name, "ja"))
  catalog.sires.sort((a, b) => a.name.localeCompare(b.name, "ja"))
  catalog.stakes.sort((a, b) => a.name.localeCompare(b.name, "ja"))
}

async function buildCatalog(): Promise<Catalog> {
  const [jockeys, sires, stakes, upcoming] = await Promise.all([
    readJockeyRoster(),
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

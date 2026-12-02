import { filtersFromSearch } from "@/lib/conditions"
import { cachedMeetingEntries } from "@/lib/meeting-data"
import { rankNames, rankStakes, type NameCount } from "@/lib/name-rank"
import {
  breakdown,
  filterRaces,
  isLowRecovery,
  summarize,
  type BreakdownKind,
  type BreakdownRow,
  type Summary,
} from "@/lib/stats"
import { EMPTY_FILTERS, type Filters, type RaceEntry } from "@/lib/types"
import { todayInTokyo } from "@/lib/window"

const RANK_KINDS = new Set<BreakdownKind>(["course", "pedigree", "connections", "style", "popularity"])
const RACE_LIMIT = 50

export function parseRank(value: string | null): BreakdownKind {
  return value && RANK_KINDS.has(value as BreakdownKind) ? (value as BreakdownKind) : "course"
}

function withoutNames(filters: Filters): Filters {
  return {
    ...filters,
    jockeys: [],
    sires: [],
    stakesNames: [],
    exclude: { ...filters.exclude, jockeys: [], sires: [], stakesNames: [] },
  }
}

function latestRaces(entries: RaceEntry[]) {
  return [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)).slice(0, RACE_LIMIT)
}

export async function buildSearchResponse(search: string, part: string, rank: BreakdownKind) {
  const meeting = await cachedMeetingEntries()
  if (meeting.error) return { status: 500 as const, body: { error: meeting.error } }
  const filters = filtersFromSearch(search.startsWith("?") ? search : `?${search}`) ?? EMPTY_FILTERS
  const asOf = todayInTokyo()
  if (part === "names") {
    const pool = filterRaces(meeting.entries, withoutNames(filters), asOf, { keepStakes: true })
    const body: { jockeys: NameCount[]; sires: NameCount[]; stakes: NameCount[] } = {
      jockeys: rankNames(pool, "jockey"),
      sires: rankNames(pool, "sire"),
      stakes: rankStakes(pool),
    }
    return { status: 200 as const, body }
  }
  const matched = filterRaces(meeting.entries, filters, asOf)
  if (part === "races") {
    return { status: 200 as const, body: { total: matched.length, races: latestRaces(matched) } }
  }
  const groups = breakdown(matched, rank)
  if (part === "ranking") {
    const body: { ranking: BreakdownRow[] } = { ranking: groups }
    return { status: 200 as const, body }
  }
  const summary: Summary = summarize(matched)
  return {
    status: 200 as const,
    body: {
      summary,
      lowRoiCount: groups.filter((row) => isLowRecovery(row.summary)).length,
    },
  }
}

import {
  AGE_LABELS,
  BROODMARE_SIRES,
  CENTERS,
  COURSE_CODES,
  DIRECTIONS,
  DISTANCE_BANDS,
  DISTANCE_CHANGES,
  FARMS,
  FIELD_SIZES,
  GATES,
  INTERVALS,
  JOCKEY_CHANGES,
  RIDE_STREAKS,
  SPEED_BANDS,
  LAP_TYPES,
  PCI_BANDS,
  MEETING_DAYS,
  OWNER_TYPES,
  POPULARITIES,
  PREV_FINISHES,
  PREV_MARGINS,
  RACE_CLASSES,
  RUNNING_STYLES,
  SEXES,
  SIRE_LINES,
  SURFACES,
  TRACK_CONDITIONS,
  TRAINERS,
  VENUES,
  WEIGHT_BANDS,
  WEIGHT_DELTAS,
  DATA_WINDOWS,
  emptyFilters,
  type ChipFilters,
  type DataWindow,
  type Filters,
} from "@/lib/types"

const STORAGE_KEY = "suitei-my-conditions"
const SAVED_EVENT = "suitei-saved"

const RANGE_KEYS = [
  "cushionMin",
  "cushionMax",
  "first3fMin",
  "first3fMax",
  "last3fMin",
  "last3fMax",
  "oddsMin",
  "oddsMax",
] as const

const ALLOWED = {
  venues: VENUES,
  surfaces: SURFACES,
  distances: "distance",
  bands: DISTANCE_BANDS,
  directions: DIRECTIONS,
  loops: ["内", "外"],
  courseCodes: COURSE_CODES,
  conditions: TRACK_CONDITIONS,
  meetingDays: MEETING_DAYS,
  classes: RACE_CLASSES,
  fieldSizes: FIELD_SIZES,
  lapTypes: LAP_TYPES,
  pciBands: PCI_BANDS,
  rpciBands: PCI_BANDS,
  runningStyles: RUNNING_STYLES,
  gates: GATES,
  sires: "name",
  broodmareSires: BROODMARE_SIRES,
  sireLines: SIRE_LINES,
  broodmareSireLines: SIRE_LINES,
  farms: FARMS,
  sexes: SEXES,
  ages: AGE_LABELS,
  weightBands: WEIGHT_BANDS,
  weightDeltas: WEIGHT_DELTAS,
  prevFinishes: PREV_FINISHES,
  prevMargins: PREV_MARGINS,
  distanceChanges: DISTANCE_CHANGES,
  intervals: INTERVALS,
  speedBands: SPEED_BANDS,
  jockeys: "name",
  jockeyChanges: JOCKEY_CHANGES,
  rideStreaks: RIDE_STREAKS,
  trainers: TRAINERS,
  centers: CENTERS,
  owners: OWNER_TYPES,
  popularities: POPULARITIES,
} as const satisfies Record<keyof ChipFilters, readonly (string | number)[] | "distance" | "name">

export type SavedCondition = {
  id: string
  name: string
  filters: Filters
  savedAt: string
}

function fillChips(target: ChipFilters, raw: Record<string, unknown>) {
  for (const key of Object.keys(ALLOWED) as (keyof ChipFilters)[]) {
    const incoming = raw[key]
    if (!Array.isArray(incoming)) continue
    const allowed = ALLOWED[key]
    if (allowed === "distance") {
      target.distances = incoming.filter(
        (item): item is number =>
          typeof item === "number" && Number.isInteger(item) && item >= 1000 && item <= 3600
      )
      continue
    }
    if (allowed === "name") {
      const seen = new Set<string>()
      const names: string[] = []
      for (const item of incoming) {
        if (typeof item !== "string") continue
        const name = item.trim()
        if (!name || name.length > 40 || seen.has(name)) continue
        seen.add(name)
        names.push(name)
      }
      if (key === "sires") target.sires = names
      if (key === "jockeys") target.jockeys = names
      continue
    }
    const picked = incoming.filter((item): item is string | number =>
      (allowed as readonly (string | number)[]).some((option) => option === item)
    )
    ;(target as Record<string, (string | number)[]>)[key] = picked
  }
}

export function normalizeFilters(value: unknown): Filters {
  const next = emptyFilters()
  if (!value || typeof value !== "object") return next
  const raw = value as Record<string, unknown>
  fillChips(next, raw)
  if (raw.exclude && typeof raw.exclude === "object") {
    fillChips(next.exclude, raw.exclude as Record<string, unknown>)
  }
  for (const key of RANGE_KEYS) {
    const item = raw[key]
    if (typeof item === "string" && item.length <= 16) next[key] = item
  }
  if (raw.window === "5" || raw.window === "standard") next.window = "standard"
  else if (typeof raw.window === "string" && (DATA_WINDOWS as readonly string[]).includes(raw.window)) {
    next.window = raw.window as DataWindow
  }
  return next
}

export function filtersToQuery(filters: Filters) {
  const payload: Record<string, unknown> = {}
  for (const key of Object.keys(ALLOWED) as (keyof ChipFilters)[]) {
    if (filters[key].length > 0) payload[key] = filters[key]
  }
  const exclude: Record<string, unknown> = {}
  for (const key of Object.keys(ALLOWED) as (keyof ChipFilters)[]) {
    if (filters.exclude[key].length > 0) exclude[key] = filters.exclude[key]
  }
  if (Object.keys(exclude).length > 0) payload.exclude = exclude
  for (const key of RANGE_KEYS) {
    if (filters[key].trim()) payload[key] = filters[key]
  }
  if (filters.window !== "standard") payload.window = filters.window
  if (Object.keys(payload).length === 0) return ""
  return `q=${encodeURIComponent(JSON.stringify(payload))}`
}

export function filtersFromSearch(search: string) {
  const params = new URLSearchParams(search)
  const raw = params.get("q")
  if (!raw) return null
  try {
    return normalizeFilters(JSON.parse(raw))
  } catch {
    return null
  }
}

export function shareHref(filters: Filters) {
  const query = filtersToQuery(filters)
  return `${window.location.origin}${window.location.pathname}${query ? `?${query}` : ""}`
}

export function readSavedConditions(): SavedCondition[] {
  if (typeof window === "undefined") return []
  return parseSavedConditions(window.localStorage.getItem(STORAGE_KEY) ?? "")
}

export function parseSavedConditions(raw: string): SavedCondition[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .flatMap((item) => {
        if (!item || typeof item !== "object") return []
        const record = item as Record<string, unknown>
        if (typeof record.name !== "string" || !record.name.trim()) return []
        return [
          {
            id: typeof record.id === "string" ? record.id : crypto.randomUUID(),
            name: record.name.trim().slice(0, 40),
            filters: normalizeFilters(record.filters),
            savedAt: typeof record.savedAt === "string" ? record.savedAt : "",
          },
        ]
      })
      .slice(0, 20)
  } catch {
    return []
  }
}

export function subscribeSavedConditions(onChange: () => void) {
  window.addEventListener(SAVED_EVENT, onChange)
  window.addEventListener("storage", onChange)
  return () => {
    window.removeEventListener(SAVED_EVENT, onChange)
    window.removeEventListener("storage", onChange)
  }
}

export function savedConditionsSnapshot() {
  return window.localStorage.getItem(STORAGE_KEY) ?? ""
}

export function writeSavedConditions(items: SavedCondition[]) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, 20)))
  window.dispatchEvent(new Event(SAVED_EVENT))
}

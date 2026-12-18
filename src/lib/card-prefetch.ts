import { cachedJson } from "@/lib/client-cache"

export function prefetchBoardBundle(boardFocus?: string | null) {
  const targetQuery = boardFocus ? `&target=${encodeURIComponent(boardFocus)}` : ""
  void cachedJson(
    `/api/card?part=board${targetQuery}`,
    "low",
    undefined,
    undefined,
    (data) => {
      if (!data || typeof data !== "object") return false
      const races = (data as { races?: unknown[] }).races
      return Array.isArray(races) && races.length > 0
    }
  ).catch(() => {})
}

export function prefetchSpotlightBundle() {
  void cachedJson("/api/card?part=spotlight", "low").catch(() => {})
}

export function prefetchRaceCard(raceId: string) {
  if (!raceId) return
  const encoded = encodeURIComponent(raceId)
  void cachedJson(`/api/card?part=race&race=${encoded}&fast=1`, "high").catch(() => {})
  void cachedJson(`/api/card?part=race&race=${encoded}`, "low").catch(() => {})
  void cachedJson(`/api/ai-predictions?race=${encoded}`, "low").catch(() => {})
}

export function prefetchMeetingVenue(meetingKey: string) {
  const [date, venue] = meetingKey.split("|")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "") || !venue) return
  void cachedJson(
    `/api/card?part=meeting&date=${encodeURIComponent(date)}&venue=${encodeURIComponent(venue)}`,
    "low"
  ).catch(() => {})
}

export function prefetchCareerTable(name: string, through?: string) {
  const trimmed = name.trim()
  if (!trimmed || trimmed === "不明") return
  const params = new URLSearchParams({ name: trimmed })
  if (through && /^\d{4}-\d{2}-\d{2}$/.test(through)) params.set("through", through)
  void cachedJson(`/api/career-table?${params.toString()}`, "low").catch(() => {})
}
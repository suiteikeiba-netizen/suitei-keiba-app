import { VENUES, type Venue } from "@/lib/types"

/** 平地の開催コース。芝とダートは画面の色分けに使う。 */
export const COURSE_CATALOG: { venue: Venue; turf: number[]; dirt: number[] }[] = [
  { venue: "札幌", turf: [1200, 1500, 1800, 2000, 2600], dirt: [1000, 1700, 2400] },
  { venue: "函館", turf: [1000, 1200, 1800, 2000, 2600], dirt: [1000, 1700, 2400] },
  { venue: "福島", turf: [1200, 1800, 2000, 2600], dirt: [1150, 1700, 2400] },
  { venue: "新潟", turf: [1000, 1200, 1400, 1600, 1800, 2000, 2200, 2400], dirt: [1200, 1800, 2500] },
  { venue: "東京", turf: [1400, 1600, 1800, 2000, 2300, 2400, 2500, 3400], dirt: [1300, 1400, 1600, 2100] },
  { venue: "中山", turf: [1200, 1600, 1800, 2000, 2200, 2500, 3600], dirt: [1200, 1800, 2400, 2500] },
  { venue: "中京", turf: [1200, 1400, 1600, 2000, 2200], dirt: [1200, 1400, 1800, 1900] },
  { venue: "京都", turf: [1200, 1400, 1600, 1800, 2000, 2200, 2400, 3000, 3200], dirt: [1200, 1400, 1800, 1900] },
  { venue: "阪神", turf: [1200, 1400, 1600, 1800, 2000, 2200, 2400, 2600, 3000, 3200], dirt: [1200, 1400, 1800, 2000] },
  { venue: "小倉", turf: [1200, 1800, 2000, 2600], dirt: [1000, 1700, 2400] },
]

export function canonicalSurface(value: string) {
  const text = value.normalize("NFKC").trim()
  if (text === "ダ" || text.startsWith("ダ")) return "ダート"
  if (text === "障" || text.startsWith("障")) return "障害"
  if (text.startsWith("芝")) return "芝"
  return ""
}

export function surfaceShort(surface: string) {
  if (surface === "ダート") return "ダ"
  if (surface === "障害") return "障"
  return "芝"
}

export function courseKey(venue: string, surface: string, distance: number) {
  return `${venue}|${surface}|${distance}`
}

export function courseLabel(venue: string, surface: string, distance: number) {
  return `${venue}${surfaceShort(surface)}${distance}`
}

export function isKnownVenue(value: string): value is Venue {
  return (VENUES as readonly string[]).includes(value)
}

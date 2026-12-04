import { RACE_CLASSES, VENUES, type Filters, type RaceClass, type Venue } from "@/lib/types"

/** 重賞の直近開催から、条件検索へ入れる4項目。 */
export type StakesProfile = {
  venue: Venue | null
  surface: "芝" | "ダート" | null
  distance: number | null
  raceClass: RaceClass
}

export function stakesProfileFromParts(
  venue: string,
  surface: string,
  distance: number,
  raceClass: string
): StakesProfile | null {
  const venueValue = (VENUES as readonly string[]).includes(venue) ? (venue as Venue) : null
  const surfaceText = surface.normalize("NFKC").trim()
  const surfaceValue = surfaceText.startsWith("芝") ? "芝" : surfaceText.startsWith("ダ") ? "ダート" : null
  const rounded = Number.isFinite(distance) ? Math.round(distance) : null
  const distanceValue = rounded !== null && rounded >= 1000 && rounded <= 4000 ? rounded : null
  if (!venueValue && !surfaceValue && !distanceValue) return null
  const raceClassValue = (RACE_CLASSES as readonly string[]).includes(raceClass) ? (raceClass as RaceClass) : "重賞"
  return {
    venue: venueValue,
    surface: surfaceValue,
    distance: distanceValue,
    raceClass: raceClassValue,
  }
}

/** 競馬場・芝ダート・距離・クラスだけを直近開催の値にする。性別や騎手などは残す。 */
export function withStakesConditions(filters: Filters, profile: StakesProfile): Filters {
  const venues = profile.venue ? [profile.venue] : filters.venues
  const surfaces = profile.surface ? [profile.surface] : filters.surfaces
  const distances = profile.distance ? [profile.distance] : filters.distances
  const classes = [profile.raceClass]
  return {
    ...filters,
    venues,
    surfaces,
    distances,
    classes,
    exclude: {
      ...filters.exclude,
      venues: profile.venue ? filters.exclude.venues.filter((item) => item !== profile.venue) : filters.exclude.venues,
      surfaces: profile.surface
        ? filters.exclude.surfaces.filter((item) => item !== profile.surface)
        : filters.exclude.surfaces,
      distances: profile.distance
        ? filters.exclude.distances.filter((item) => item !== profile.distance)
        : filters.exclude.distances,
      classes: filters.exclude.classes.filter((item) => item !== profile.raceClass),
    },
  }
}

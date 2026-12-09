import type { BiasItem, StatLine } from "@/lib/profile-agg"
import type { Summary } from "@/lib/stats"
import type { PedigreeKind } from "@/lib/pedigree-catalog"

export type PedigreeTrackConditions = {
  all: StatLine[]
  turf: StatLine[]
  dirt: StatLine[]
}

export type PedigreeCourseSlice = {
  key: string
  venue: string
  surface: string
  distance: number
  summary: Summary
  years: StatLine[]
  gates: StatLine[]
  styles: StatLine[]
  popularities: StatLine[]
  classes: StatLine[]
  prevFinishes: StatLine[]
  weightDiffs: StatLine[]
  rideStreaks: StatLine[]
  rotations: StatLine[]
  distanceChanges: StatLine[]
  surfaceChanges: StatLine[]
  trackConditions: PedigreeTrackConditions
  nicks: StatLine[]
  jockeys: StatLine[]
  buys: BiasItem[]
  fades: BiasItem[]
}

export type PedigreeReport = {
  kind: PedigreeKind
  name: string
  from: string
  to: string
  summary: Summary
  years: StatLine[]
  venues: StatLine[]
  distances: StatLine[]
  gates: StatLine[]
  styles: StatLine[]
  popularities: StatLine[]
  classes: StatLine[]
  prevFinishes: StatLine[]
  weightDiffs: StatLine[]
  rideStreaks: StatLine[]
  rotations: StatLine[]
  distanceChanges: StatLine[]
  surfaceChanges: StatLine[]
  trackConditions: PedigreeTrackConditions
  nicks: StatLine[]
  jockeys: StatLine[]
  buys: BiasItem[]
  fades: BiasItem[]
  courses: PedigreeCourseSlice[]
}

export function emptyTrackConditions(): PedigreeTrackConditions {
  return { all: [], turf: [], dirt: [], }
}

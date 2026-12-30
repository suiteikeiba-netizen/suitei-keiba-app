import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

const j = JSON.parse(
  readFileSync(resolve("scripts/output/all5venues-full6marks-badges-audit.json"), "utf8")
) as {
  adoptCandidates: {
    segmentId: string
    course: string
    adoptReason: string
    weightAtoms: { atomId: string; weight: number }[]
  }[]
}

const lines: string[] = []
lines.push("/** Ver.54 採用候補29コース・監査JSON由来（自動生成） */")
lines.push("export type ProfileRow = { label: string; hybrid: \"full6\" | \"himoOnly\"; weights: { atomId: string; weight: number }[] }")
lines.push("")
lines.push("export const VENUE_DISTANCE_MARK_PROFILES_V54: Record<string, ProfileRow> = {")

for (const x of j.adoptCandidates) {
  const hybrid = x.adoptReason.includes("◎が") ? "full6" : "himoOnly"
  const weights = x.weightAtoms.map((w) => ({ atomId: w.atomId, weight: w.weight }))
  lines.push(`  ${JSON.stringify(x.segmentId)}: {`)
  lines.push(`    label: ${JSON.stringify(x.course)},`)
  lines.push(`    hybrid: ${JSON.stringify(hybrid)},`)
  lines.push(`    weights: ${JSON.stringify(weights)},`)
  lines.push("  },")
}
lines.push("}")
lines.push("")
lines.push("export type VenueDistanceMarkProfileIdV54 = keyof typeof VENUE_DISTANCE_MARK_PROFILES_V54")
lines.push("export const VENUE_DISTANCE_MARK_PROFILE_IDS_V54 = Object.keys(VENUE_DISTANCE_MARK_PROFILES_V54) as VenueDistanceMarkProfileIdV54[]")
lines.push("")

writeFileSync(resolve("src/lib/venue-distance-mark-profiles-ver54.ts"), lines.join("\n"), "utf8")
console.log("wrote", j.adoptCandidates.length, "profiles")
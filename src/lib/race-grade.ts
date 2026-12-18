import { STAKES_CATALOG, type StakesGrade } from "@/lib/stakes-catalog"
import { raceGradeLabel } from "@/lib/stakes"

export type GradedTier = "G1" | "G2" | "G3" | "Jpn1" | "Jpn2" | "Jpn3"

export type GradedIdentity = {
  tier: GradedTier
  label: string
}

const CODE_TIER: Record<string, GradedTier> = {
  A: "G1",
  B: "G2",
  C: "G3",
  F: "Jpn1",
  G: "Jpn2",
  H: "Jpn3",
  G1: "G1",
  G2: "G2",
  G3: "G3",
  GI: "G1",
  GII: "G2",
  GIII: "G3",
  JPN1: "Jpn1",
  JPN2: "Jpn2",
  JPN3: "Jpn3",
  "J.G1": "Jpn1",
  "J.G2": "Jpn2",
  "J.G3": "Jpn3",
  "J・G1": "Jpn1",
  "J・G2": "Jpn2",
  "J・G3": "Jpn3",
}

const CATALOG_TIER: Record<StakesGrade, GradedTier> = {
  G1: "G1",
  G2: "G2",
  G3: "G3",
  "J・G1": "Jpn1",
  "J・G2": "Jpn2",
  "J・G3": "Jpn3",
}

function identity(tier: GradedTier): GradedIdentity {
  return { tier, label: `重賞レース（${tier}）` }
}

function fold(value: string) {
  return value.normalize("NFKC").replace(/[\s\u3000]+/g, "").trim()
}

/** ステークス→S、カップ→C など、番組表の略称に揃える。 */
function abbreviate(value: string) {
  return fold(value)
    .replace(/ステークス/g, "S")
    .replace(/カップ/g, "C")
    .replace(/トロフィー/g, "T")
    .replace(/ハンデキャップ/g, "H")
}

function tierFromText(raw: string): GradedTier | null {
  const text = fold(raw).toUpperCase()
  if (!text) return null
  if (/J(?:PN)?[・.]?G1(?!\d)|JPN1(?!\d)/.test(text)) return "Jpn1"
  if (/J(?:PN)?[・.]?G2(?!\d)|JPN2(?!\d)/.test(text)) return "Jpn2"
  if (/J(?:PN)?[・.]?G3(?!\d)|JPN3(?!\d)/.test(text)) return "Jpn3"
  if (/GⅢ|GIII|G3(?!\d)/.test(text)) return "G3"
  if (/GⅡ|GII(?!I)|G2(?!\d)/.test(text)) return "G2"
  if (/GⅠ|GI(?!I)|G1(?!\d)/.test(text)) return "G1"
  return null
}

/** 番組表の冠レース名の末尾だけが重賞名と一致するときだけ採用（クリスマスローズS→ローズS誤認を防ぐ）。 */
function catalogNameMatchesRace(raceFolded: string, raceAbbr: string, aliasFolded: string, aliasAbbr: string) {
  if (aliasFolded.length < 3) return 0
  if (raceFolded === aliasFolded || raceAbbr === aliasAbbr) return 10000 + aliasFolded.length
  if (raceFolded.endsWith(aliasFolded)) return 8000 + aliasFolded.length
  if (aliasAbbr.length >= 5 && aliasAbbr !== aliasFolded && raceAbbr.endsWith(aliasAbbr)) return 6000 + aliasAbbr.length
  return 0
}

function tierFromCatalog(raceName: string): GradedTier | null {
  const name = fold(raceName)
  const abbr = abbreviate(raceName)
  if (!name) return null
  let best: { score: number; tier: GradedTier } | null = null
  for (const item of STAKES_CATALOG) {
    const tier = CATALOG_TIER[item.grade]
    for (const alias of [item.name, ...item.aliases]) {
      const full = fold(alias)
      const short = abbreviate(alias)
      const score = catalogNameMatchesRace(name, abbr, full, short)
      if (score > 0 && (!best || score > best.score)) best = { score, tier }
    }
  }
  return best?.tier ?? null
}

function tierFromGradeLabel(raceName: string): GradedTier | null {
  const label = raceGradeLabel(raceName)
  if (label.includes("Ⅲ") || label.includes("III") || label.includes("G3")) return "G3"
  if (label.includes("Ⅱ") || label.includes("II") || label.includes("G2")) return "G2"
  if (label.includes("Ⅰ") || label.includes("I") || label.includes("G1")) return "G1"
  return null
}

/** グレードコード、レース名、略称（ステイヤーズS、チャレンジC）から G1〜G3 / Jpn1〜Jpn3 を決める。 */
export function resolveGraded(race: {
  raceName?: string | null
  raceCondition?: string | null
  gradeCode?: string | null
}): GradedIdentity | null {
  const code = fold(race.gradeCode ?? "").toUpperCase()
  if (code === "L" || code === "E") return null
  if (CODE_TIER[code]) return identity(CODE_TIER[code])
  const written = tierFromText(`${race.raceName ?? ""} ${race.raceCondition ?? ""}`)
  if (written) return identity(written)
  const catalog = tierFromCatalog(race.raceName ?? "")
  if (catalog) return identity(catalog)
  const listed = tierFromGradeLabel(race.raceName ?? "")
  return listed ? identity(listed) : null
}

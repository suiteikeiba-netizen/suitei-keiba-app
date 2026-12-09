import type { NameCount } from "@/lib/name-rank"

export type PedigreeKind = "sire" | "broodmareSire"

export type PedigreeCatalogItem = {
  id: string
  name: string
  starts: number
  wins: number
  kind: PedigreeKind
}

export type PedigreeIndex = {
  from: string
  to: string
  generatedAt: string
  sires: PedigreeCatalogItem[]
  broodmareSires: PedigreeCatalogItem[]
}

export function pedigreeIndexUrl() {
  return "/data/pedigree/index.json"
}

export function pedigreeDataUrl(kind: PedigreeKind, id: string) {
  const folder = kind === "sire" ? "sire" : "broodmare"
  return `/data/pedigree/${folder}/${id}.json`
}

export function pedigreeNameCounts(items: readonly PedigreeCatalogItem[]): NameCount[] {
  return items.map((item) => ({ name: item.name, starts: item.starts, wins: item.wins }))
}

export function findPedigreeByName(index: PedigreeIndex | null, kind: PedigreeKind, name: string) {
  if (!index || !name) return null
  const list = kind === "sire" ? index.sires : index.broodmareSires
  return list.find((item) => item.name === name) ?? null
}

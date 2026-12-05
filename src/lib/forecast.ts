import type { HorseEvaluation } from "@/lib/card"
import type { ChaosDiagnosis, ChaosLevel } from "@/lib/chaos"
import { summarize } from "@/lib/stats"
import type { RaceEntry } from "@/lib/types"
import { hasPopularityData, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"

export const MARKS = ["◎", "○", "▲", "☆", "△", "×"] as const
export type ForecastMark = (typeof MARKS)[number]

export const TICKETS = ["単勝", "複勝", "ワイド", "馬連", "3連複", "3連単"] as const
export type TicketName = (typeof TICKETS)[number]

export type MarkPick = {
  mark: ForecastMark
  number: number
  name: string
  reason: string
  score: number
}

export type TicketRoi = {
  name: TicketName
  roi: number
}

export type RaceForecast = {
  marks: MarkPick[]
  commentary: string
  tickets: TicketRoi[]
  best: TicketName
  plan: string
  basis: string
}

type ScoredHorse = {
  horse: UpcomingHorse
  evaluation: HorseEvaluation
}

const POSITIVE = new Set(["軸候補", "単勝妙味あり", "複勝妙味あり"])

const DEFAULT_UPSET: Record<ChaosLevel, number> = {
  本命戦: 0.52,
  中波乱: 0.64,
  波乱含み: 0.74,
  大警戒: 0.84,
}

/** 波乱度ごとに、どの券種が構造的に向きやすいか。過去回収で上下させる土台。 */
const TICKET_BASE: Record<ChaosLevel, Record<TicketName, number>> = {
  本命戦: { 単勝: 96, 複勝: 90, ワイド: 84, 馬連: 78, "3連複": 74, "3連単": 68 },
  中波乱: { 単勝: 84, 複勝: 88, ワイド: 98, 馬連: 102, "3連複": 96, "3連単": 90 },
  波乱含み: { 単勝: 76, 複勝: 84, ワイド: 104, 馬連: 110, "3連複": 114, "3連単": 108 },
  大警戒: { 単勝: 68, 複勝: 80, ワイド: 110, 馬連: 118, "3連複": 126, "3連単": 120 },
}

function popularityBand(level: ChaosLevel) {
  if (level === "本命戦") return (popularity: number) => popularity === 1
  if (level === "中波乱") return (popularity: number) => popularity <= 3
  if (level === "波乱含み") return (popularity: number) => popularity >= 2 && popularity <= 6
  return (popularity: number) => popularity >= 4 && popularity <= 9
}

function similarPool(race: UpcomingRace, entries: RaceEntry[]) {
  const exact = entries.filter(
    (entry) => entry.venue === race.venue && entry.surface === race.surface && entry.distance === race.distance
  )
  if (exact.length >= 24) return { rows: exact, scope: "同競馬場・同距離" }
  const track = entries.filter((entry) => entry.venue === race.venue && entry.surface === race.surface)
  if (track.length >= 24) return { rows: track, scope: "同競馬場・同種別" }
  const surface = entries.filter((entry) => entry.surface === race.surface)
  if (surface.length > 0) return { rows: surface, scope: "同種別" }
  return { rows: entries, scope: "登録済み全体" }
}

function clampRoi(value: number) {
  return Math.round(Math.max(42, Math.min(168, value)) * 10) / 10
}

function reasonOf(row: ScoredHorse) {
  const tags = row.evaluation.tags.filter((tag) => tag !== "突出材料なし")
  const head = tags.slice(0, 2).join("・")
  if (head && row.evaluation.badge !== "様子見") return `${head}（${row.evaluation.badge}）`
  if (head) return head
  return row.evaluation.badge
}

function take(chosen: ScoredHorse[], row: ScoredHorse | undefined) {
  if (!row || chosen.includes(row) || chosen.length >= MARKS.length) return
  chosen.push(row)
}

/** 総合スコアが高い順を土台に、基礎能力上位5位以内を条件に◎○を選出する。 */
export function selectMarks(rows: ScoredHorse[]): MarkPick[] {
  const active = rows.filter((row) => !row.horse.scratched)
  const ranked = [...active].sort(
    (a, b) => b.evaluation.score - a.evaluation.score || a.horse.number - b.horse.number
  )
  const top5Base = new Set(
    [...active]
      .sort(
        (a, b) =>
          b.evaluation.baseScore - a.evaluation.baseScore ||
          b.evaluation.score - a.evaluation.score ||
          a.horse.number - b.horse.number
      )
      .slice(0, 5)
  )
  const chosen: ScoredHorse[] = []
  take(
    chosen,
    ranked.find((row) => top5Base.has(row) && row.evaluation.badge === "軸候補") ??
      ranked.find((row) => top5Base.has(row)) ??
      ranked[0]
  )
  take(
    chosen,
    ranked.find((row) => !chosen.includes(row) && top5Base.has(row) && POSITIVE.has(row.evaluation.badge)) ??
      ranked.find((row) => !chosen.includes(row) && top5Base.has(row))
  )
  for (const row of ranked) {
    if (chosen.length >= 3) break
    take(chosen, row)
  }
  take(
    chosen,
    ranked.find((row) => row.evaluation.badge === "単勝妙味あり")
  )
  for (const row of ranked) take(chosen, row)
  return chosen.map((row, index) => ({
    mark: MARKS[index],
    number: row.horse.number,
    name: row.horse.name,
    reason: reasonOf(row),
    score: row.evaluation.score,
  }))
}

function sentence(part: string) {
  const text = part.trim()
  if (!text) return ""
  return /[。！？]$/.test(text) ? text : `${text}。`
}

function commentary(race: UpcomingRace, rows: ScoredHorse[], diagnosis: ChaosDiagnosis, marks: MarkPick[]) {
  const reasons = diagnosis.comment
    .split("・")
    .map((part) => sentence(part))
    .join("")
  const top = marks[0]
  const honmei = top
    ? `本命は${top.number}番${top.name}です。総合スコア${top.score}で、${top.reason}を主な根拠に◎へ回しました。`
    : ""
  const hasPopularity = hasPopularityData(race.horses)
  const dangers = hasPopularity
    ? rows
        .filter((row) => !row.horse.scratched && row.horse.popularity > 0 && row.horse.popularity <= 3 && row.evaluation.lowRoi)
        .sort((a, b) => a.horse.popularity - b.horse.popularity)
    : []
  const caution = !hasPopularity
    ? "人気順データ取得前（想定人気未確定）のため、人気別の危険馬判定はオッズ確定後に反映されます。"
    : dangers.length > 0
      ? `${dangers
          .map((row) => `${row.horse.number}番${row.horse.name}（${row.horse.popularity}番人気）`)
          .join("、")}は低回収条件に該当する危険人気馬です。人気だけで軸にすると回収が沈みやすいので、印の外に置くか、相手の一部に留める方が無難です。`
      : "人気上位に、低回収条件へはっきり当たる馬は見当たりません。"
  return `${race.venue}${race.surface}${race.distance}m、${race.horses.length}頭立ては「${diagnosis.level}」です。${reasons}${honmei}${caution}`
}

function ticketRois(race: UpcomingRace, level: ChaosLevel, entries: RaceEntry[]) {
  const pool = similarPool(race, entries)
  const band = popularityBand(level)
  const picked = summarize(pool.rows.filter((entry) => band(entry.popularity)))
  const favorite = summarize(pool.rows.filter((entry) => entry.popularity === 1))
  const base = picked.starts >= 8 ? picked : summarize(pool.rows)
  const win = base.starts > 0 ? base.winRoi : 80
  const place = base.starts > 0 ? base.placeRoi : 80
  const upset =
    favorite.starts >= 8
      ? Math.min(0.92, Math.max(0.35, 1 - favorite.winRate / 100))
      : DEFAULT_UPSET[level]
  const prior = TICKET_BASE[level]
  const winDelta = (win - 80) * 0.35
  const placeDelta = (place - 80) * 0.28
  const upsetDelta = (upset - 0.62) * 18
  const crowded = race.horses.length >= 16 ? 4 : race.horses.length <= 10 ? -3 : 0
  const sprint = race.distance <= 1400 ? 3 : race.distance >= 2200 ? -2 : 0
  const tickets: TicketRoi[] = [
    { name: "単勝", roi: clampRoi(prior.単勝 + winDelta + sprint - crowded * 0.4) },
    { name: "複勝", roi: clampRoi(prior.複勝 + placeDelta) },
    { name: "ワイド", roi: clampRoi(prior.ワイド + placeDelta * 0.6 + upsetDelta * 0.4) },
    { name: "馬連", roi: clampRoi(prior.馬連 + winDelta * 0.5 + upsetDelta + crowded * 0.4 - sprint * 0.3) },
    { name: "3連複", roi: clampRoi(prior["3連複"] + placeDelta * 0.5 + upsetDelta + crowded * 0.6) },
    { name: "3連単", roi: clampRoi(prior["3連単"] + winDelta * 0.4 + upsetDelta * 1.2 + crowded - sprint) },
  ]
  const best = tickets.reduce((lead, item) => (item.roi > lead.roi ? item : lead), tickets[0]).name
  const bandLabel =
    level === "本命戦" ? "1番人気" : level === "中波乱" ? "1〜3番人気" : level === "波乱含み" ? "2〜6番人気" : "4〜9番人気"
  const basis = `${level}の券種傾向に、${pool.scope} ${pool.rows.length}走のうち${bandLabel} ${base.starts}走の単勝回収${win.toFixed(0)}%・複勝回収${place.toFixed(0)}%と、1番人気の勝率${
    favorite.starts > 0 ? `${favorite.winRate.toFixed(0)}%` : "サンプル不足"
  }を重ねて換算しています。`
  return { tickets, best, basis }
}

function joinNumbers(values: Array<number | undefined>) {
  return values.filter((value): value is number => typeof value === "number").join("・")
}

function planOf(best: TicketName, marks: MarkPick[]) {
  const numbers = marks.map((item) => item.number)
  const [a, b, c, d, e, f] = numbers
  if (!a) return "出走馬がいないため、買い目は作れません。"
  const pairs = [
    b ? `${a}-${b}` : "",
    c ? `${a}-${c}` : "",
    b && c ? `${b}-${c}` : "",
  ].filter(Boolean)
  if (best === "単勝") {
    return b
      ? `単勝は◎${a}を本線にし、抑えに○${b}を少額。このレースで期待回収が最も高い券種です。`
      : `単勝 ${a} の1点。◎を本線にします。`
  }
  if (best === "複勝") {
    return `複勝 ${joinNumbers([a, b, c])}。◎${a}を厚めにして、○▲まで広げます。`
  }
  if (best === "ワイド") {
    return `ワイド ${pairs.join("、") || a}。◎${a}から相手を広げる買い目です。`
  }
  if (best === "馬連") {
    return `馬連 ${pairs.slice(0, 2).join("、") || a}。◎${a}を軸に、相手は${joinNumbers([b, c, d, e, f]) || "上位印"}です。`
  }
  if (best === "3連複") {
    const box = [a, b, c].filter((value): value is number => typeof value === "number")
    return box.length >= 3
      ? `3連複は ${box.join("-")} を中心に、軸${a}・相手${joinNumbers([b, c, d, e, f])}。`
      : `3連複は ${a} を軸に、印の馬で組み立てます。`
  }
  const second = joinNumbers([b, c])
  const third = joinNumbers([b, c, d, e, f])
  return second
    ? `3連単は1着${a}、2着${second}、3着${third}のフォーメーション。◎${a}を頭固定にします。`
    : `3連単は ${a} を1着に固定します。`
}

export function buildForecast(
  race: UpcomingRace,
  rows: ScoredHorse[],
  diagnosis: ChaosDiagnosis,
  entries: RaceEntry[]
): RaceForecast {
  const marks = selectMarks(rows)
  const priced = ticketRois(race, diagnosis.level, entries)
  return {
    marks,
    commentary: commentary(race, rows, diagnosis, marks),
    tickets: priced.tickets,
    best: priced.best,
    plan: planOf(priced.best, marks),
    basis: priced.basis,
  }
}

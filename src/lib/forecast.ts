import type { AiHorsePredictionRecord, RaceAiPredictionBundle } from "@/lib/ai-prediction-types"
import { MAX_HONMEI_ODDS, type HorseEvaluation } from "@/lib/card"
import type { ChaosDiagnosis, ChaosLevel } from "@/lib/chaos"
import { summarize } from "@/lib/stats"
import type { RaceEntry } from "@/lib/types"
import { hasPopularityData, isPreDrawRace, type UpcomingHorse, type UpcomingRace } from "@/lib/upcoming"

export const MARKS = ["◎", "○", "▲", "☆", "△", "×"] as const
export type ForecastMark = (typeof MARKS)[number]

export const TICKETS = ["単勝", "複勝", "ワイド", "馬連", "3連複", "3連単"] as const
export type TicketName = (typeof TICKETS)[number]

export type RaceStrategyKind = "strike" | "solid" | "pass" | "standard"

export type RaceStrategy = {
  kind: RaceStrategyKind
  label: string
  shortLabel: string
  summary: string
  advice: string
}

export type MarkPick = {
  mark: ForecastMark
  number: number
  name: string
  reason: string
  score: number
  winProb?: number | null
  expectedRoi?: number | null
  winOdds?: number | null
  popularity?: number | null
  valueSpecial?: boolean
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
  strategy: RaceStrategy
}

type ScoredHorse = {
  horse: UpcomingHorse
  evaluation: HorseEvaluation
}

const POSITIVE = new Set(["軸候補", "妙味特注", "単勝妙味あり", "複勝妙味あり"])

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

function reasonOf(row: ScoredHorse, ai?: AiHorsePredictionRecord | null) {
  const tags = row.evaluation.tags.filter((tag) => tag !== "突出材料なし" && tag !== "妙味特注")
  const parts: string[] = []
  if (row.evaluation.badge === "妙味特注") {
    parts.push("妙味特注（上位評価×10〜49倍帯）")
  }
  if (ai && ai.aiWinProb > 0) {
    const rankText = ai.aiWinRank ? `・AI勝率${ai.aiWinRank}位` : ""
    parts.push(`勝率${(ai.aiWinProb * 100).toFixed(1)}%${rankText}`)
  }
  const head = tags.slice(0, 2).join("・")
  if (head) parts.push(head)
  else if (parts.length === 0) parts.push(row.evaluation.badge)
  return parts.join(" / ")
}

function take(chosen: ScoredHorse[], row: ScoredHorse | undefined) {
  if (!row || chosen.includes(row) || chosen.length >= MARKS.length) return
  chosen.push(row)
}

function buildAiLookup(aiPrediction?: RaceAiPredictionBundle | null) {
  const byNumber = new Map<number, AiHorsePredictionRecord>()
  const byName = new Map<string, AiHorsePredictionRecord>()
  for (const item of aiPrediction?.horses ?? []) {
    if (item.horseNumber > 0) byNumber.set(item.horseNumber, item)
    if (item.horse) byName.set(item.horse.trim(), item)
  }
  return (horse: { number: number; name: string }) =>
    horse.number > 0 ? byNumber.get(horse.number) : byName.get(horse.name.trim())
}

function horseRef(number: number, name: string) {
  return number > 0 ? `${number}番${name}` : name
}

function effectiveUpsetTier(
  diagnosis: ChaosDiagnosis,
  aiPrediction?: RaceAiPredictionBundle | null
): "低波乱" | "中波乱" | "高波乱" {
  if (aiPrediction?.racePrediction?.upsetTier) {
    return aiPrediction.racePrediction.upsetTier
  }
  if (diagnosis.level === "本命戦") return "低波乱"
  if (diagnosis.level === "中波乱") return "中波乱"
  return "高波乱"
}

/**
 * 新AI勝率（7割）＋コース適性・買い条件（3割）の総合スコア順に印を選出する。
 * 単勝50倍以上の無理な大穴は◎にせず、1〜2位評価かつ10〜49.9倍の馬は妙味特注として強調する。
 */
export function selectMarks(
  rows: ScoredHorse[],
  aiPrediction?: RaceAiPredictionBundle | null
): MarkPick[] {
  const aiFor = buildAiLookup(aiPrediction)
  const active = rows.filter((row) => !row.horse.scratched)
  const hasAi = active.some((row) => {
    const ai = aiFor(row.horse)
    return Boolean(ai && Number.isFinite(ai.aiWinProb) && ai.aiWinProb > 0)
  })

  const ranked = [...active].sort((a, b) => {
    const scoreDiff = b.evaluation.score - a.evaluation.score
    if (scoreDiff !== 0) return scoreDiff
    const probA = aiFor(a.horse)?.aiWinProb ?? 0
    const probB = aiFor(b.horse)?.aiWinProb ?? 0
    if (probB !== probA) return probB - probA
    const baseDiff = b.evaluation.baseScore - a.evaluation.baseScore
    if (baseDiff !== 0) return baseDiff
    return a.horse.number - b.horse.number || a.horse.name.localeCompare(b.horse.name, "ja")
  })

  const honmeiEligible = (row: ScoredHorse) => !(row.horse.winOdds >= MAX_HONMEI_ODDS)
  const chosen: ScoredHorse[] = []

  if (hasAi) {
    // ◎は50倍以上の大穴を避け、新AI総合スコア最上位を選出
    take(chosen, ranked.find(honmeiEligible) ?? ranked[0])
    for (const row of ranked) take(chosen, row)
  } else {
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
    take(
      chosen,
      ranked.find((row) => honmeiEligible(row) && top5Base.has(row) && row.evaluation.badge === "軸候補") ??
        ranked.find((row) => honmeiEligible(row) && top5Base.has(row)) ??
        ranked.find(honmeiEligible) ??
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
      ranked.find((row) => row.evaluation.badge === "妙味特注" || row.evaluation.badge === "単勝妙味あり")
    )
    for (const row of ranked) take(chosen, row)
  }

  return chosen.map((row, index) => {
    const ai = aiFor(row.horse) ?? null
    return {
      mark: MARKS[index],
      number: row.horse.number,
      name: row.horse.name,
      reason: reasonOf(row, ai),
      score: row.evaluation.score,
      winProb: ai ? ai.aiWinProb : null,
      expectedRoi: ai && ai.evComputable ? ai.expectedRoi : null,
      winOdds: row.horse.winOdds > 0 ? row.horse.winOdds : null,
      popularity: row.horse.popularity > 0 ? row.horse.popularity : null,
      valueSpecial: row.evaluation.badge === "妙味特注",
    }
  })
}

export function evaluateRaceStrategy(
  race: UpcomingRace,
  rows: ScoredHorse[],
  marks: MarkPick[],
  diagnosis: ChaosDiagnosis,
  aiPrediction?: RaceAiPredictionBundle | null
): RaceStrategy {
  const aiFor = buildAiLookup(aiPrediction)
  const active = rows.filter((row) => !row.horse.scratched)
  const aiHorses = active
    .map((row) => aiFor(row.horse))
    .filter((item): item is AiHorsePredictionRecord => Boolean(item && item.aiWinProb > 0))
    .sort((a, b) => b.aiWinProb - a.aiWinProb)

  const topAi = aiHorses[0] ?? null
  const secondAi = aiHorses[1] ?? null
  const topAiProb = topAi ? topAi.aiWinProb : null
  const top2Gap =
    aiPrediction?.racePrediction?.topWinGap ??
    (topAi && secondAi ? Math.max(0, topAi.aiWinProb - secondAi.aiWinProb) : null)
  const upsetTier = effectiveUpsetTier(diagnosis, aiPrediction)

  const honmei = marks[0] ?? null
  const honmeiRow = honmei
    ? active.find((r) => (honmei.number > 0 ? r.horse.number === honmei.number : r.horse.name === honmei.name)) ?? null
    : null
  const honmeiOdds = honmeiRow && honmeiRow.horse.winOdds > 0 ? honmeiRow.horse.winOdds : null
  const honmeiAi = honmei ? aiFor(honmei) ?? null : null
  const secondMark = marks[1] ?? null

  const isSprintChaos = race.distance <= 1400 && upsetTier === "高波乱"
  const isLowConfidenceChaos = topAiProb !== null && topAiProb < 0.15
  const isMidOddsTrap = honmeiOdds !== null && honmeiOdds >= 5.0 && honmeiOdds < 10.0

  // パターンA: 勝負レース（一撃勝負）— 新AI1〜2位評価かつ単勝10.0〜49.9倍の妙味特注◎
  const isStrikeZone =
    honmei !== null &&
    honmeiOdds !== null &&
    honmeiOdds >= 10.0 &&
    honmeiOdds < MAX_HONMEI_ODDS &&
    (honmeiAi === null || (honmeiAi.aiWinRank !== null && honmeiAi.aiWinRank <= 2)) &&
    !isLowConfidenceChaos &&
    !isSprintChaos

  if (isStrikeZone && honmei) {
    const distanceNote =
      race.distance >= 1500
        ? `距離${race.distance}mで過去2年連続プラス回収の狙い目ゾーンです。`
        : "人気以上に勝つ力が見込める狙い目ゾーンです。"
    const probText = honmeiAi ? `（AI勝率${(honmeiAi.aiWinProb * 100).toFixed(1)}%）` : ""
    const advice =
      upsetTier !== "低波乱"
        ? `◎${honmei.number}番${honmei.name}の単勝を本線にしつつ、${upsetTier}のため頭固定（馬単・3連単）は控えて馬連・3連複流しで相手へ広げる形が向きます。`
        : `◎${honmei.number}番${honmei.name}の単勝を本線に、馬連・馬単で相手へ流す一撃狙いが向きます。`
    return {
      kind: "strike",
      label: "勝負レース（一撃勝負）",
      shortLabel: "一撃勝負",
      summary: `◎${honmei.number}番${honmei.name}${probText}が単勝${honmeiOdds.toFixed(1)}倍の妙味特注。${distanceNote}`,
      advice,
    }
  }

  // パターンB: 勝負レース（堅実軸）— 低波乱かつ新AI1位の勝率40%以上（または2位と15%以上差）
  const isSolidZone =
    honmei !== null &&
    upsetTier === "低波乱" &&
    topAiProb !== null &&
    (topAiProb >= 0.4 || (top2Gap !== null && top2Gap >= 0.15)) &&
    !isMidOddsTrap

  if (isSolidZone && honmei) {
    const gapText = top2Gap !== null && top2Gap >= 0.15 ? `2位と${(top2Gap * 100).toFixed(1)}%差の` : ""
    const honmeiLabel = horseRef(honmei.number, honmei.name)
    return {
      kind: "solid",
      label: "勝負レース（堅実軸）",
      shortLabel: "堅実軸",
      summary: `低波乱かつ◎${honmeiLabel}が${gapText}予測勝率${(topAiProb * 100).toFixed(1)}%と抜けた評価。複勝圏の安定感が高い軸向きレースです。`,
      advice: honmei.number > 0
        ? `◎${honmei.number}番を軸に、馬連・3連複や少点数の馬単・3連単まで組み立てやすい条件です。`
        : `◎${honmei.name}を暫定軸候補として、金曜の枠順確定後に買い目を組み立てやすい条件です。`,
    }
  }

  // 見送り推奨（ケン目安）— 過去2年で回収率が大きく沈んだ3条件
  const passReasons: string[] = []
  if (isLowConfidenceChaos && topAiProb !== null) {
    passReasons.push(`1位馬の予測勝率が${(topAiProb * 100).toFixed(1)}%（15%未満）の大混戦`)
  }
  if (isSprintChaos) {
    passReasons.push(`${race.distance}mの短距離かつ高波乱で紛れが大きい条件`)
  }
  if (isMidOddsTrap && honmei && honmeiOdds !== null) {
    passReasons.push(`◎${honmei.number}番が単勝${honmeiOdds.toFixed(1)}倍の中途半端な人気帯（5〜9倍台は過去回収率が伸びにくいゾーン）`)
  }

  if (passReasons.length > 0) {
    const valueNote =
      secondMark?.valueSpecial && secondMark.winOdds
        ? `なお、○${secondMark.number}番${secondMark.name}（${secondMark.winOdds.toFixed(1)}倍）は妙味特注に該当しているため、買うなら少額の単複・ワイドに絞るのが無難です。`
        : "無理に買わず見送り（ケン）か、購入する場合も頭固定を避けて少額の複勝・ワイドに抑えるのが無難です。"
    return {
      kind: "pass",
      label: "見送り推奨（ケン目安）",
      shortLabel: "見送り推奨",
      summary: `${passReasons.join("・")}のため、回収率が伸びにくい条件です。`,
      advice: valueNote,
    }
  }

  // 通常レース
  const valueSecondNote =
    secondMark?.valueSpecial && secondMark.winOdds
      ? ` ○${secondMark.number}番${secondMark.name}（${secondMark.winOdds.toFixed(1)}倍）が妙味特注に該当しています。`
      : ""
  const advice =
    upsetTier === "低波乱"
      ? `低波乱寄りのため、◎${honmei ? (honmei.number > 0 ? `${honmei.number}番` : honmei.name) : ""}を中心に単勝・馬連・3連複で手堅く狙えます。${valueSecondNote}`
      : `${upsetTier}のため頭固定（馬単・3連単）は控え、複勝・馬連・3連複流しで相手へ広げる買い方が無難です。${valueSecondNote}`

  return {
    kind: "standard",
    label: "通常レース",
    shortLabel: "通常",
    summary: `${upsetTier}の標準的なレース条件です。波乱度に合わせて券種を選ぶのがポイントです。`,
    advice,
  }
}

function sentence(part: string) {
  const text = part.trim()
  if (!text) return ""
  return /[。！？]$/.test(text) ? text : `${text}。`
}

function commentary(
  race: UpcomingRace,
  rows: ScoredHorse[],
  diagnosis: ChaosDiagnosis,
  marks: MarkPick[],
  strategy: RaceStrategy
) {
  const reasons = diagnosis.comment
    .split("・")
    .map((part) => sentence(part))
    .join("")
  const preDraw = isPreDrawRace(race)
  const top = marks[0]
  const probBit = top?.winProb ? `（AI勝率${(top.winProb * 100).toFixed(1)}%）` : ""
  const honmei = top
    ? `${preDraw ? "暫定本命" : "本命"}は${horseRef(top.number, top.name)}です。新AI総合スコア${top.score}${probBit}で、${top.reason}を根拠に◎としました。`
    : ""
  const hasPopularity = hasPopularityData(race.horses)
  const dangers = hasPopularity
    ? rows
        .filter((row) => !row.horse.scratched && row.horse.popularity > 0 && row.horse.popularity <= 3 && row.evaluation.lowRoi)
        .sort((a, b) => a.horse.popularity - b.horse.popularity)
    : []
  const caution = preDraw
    ? "枠順確定前のため枠順以外の要素（過去10年学習AI・コース適性・調教・前走データ等）で暫定算出しています。金曜の枠順確定後に最終評価へ自動更新されます。"
    : !hasPopularity
      ? "人気順データ取得前（想定人気未確定）のため、オッズ連動の妙味・見送り判定は確定後に更新されます。"
      : dangers.length > 0
        ? `${dangers
            .map((row) => `${horseRef(row.horse.number, row.horse.name)}（${row.horse.popularity}番人気）`)
            .join("、")}は低回収条件に該当する危険人気馬です。人気だけで軸にするのは避け、相手の一部に留める方が無難です。`
        : "人気上位に、低回収条件へはっきり当たる馬は見当たりません。"
  return `${race.venue}${race.surface}${race.distance}m、${race.horses.length}頭立ては「${diagnosis.level}」、勝負度判定は「${strategy.label}」です。${reasons}${honmei}${caution}`
}

function ticketRois(
  race: UpcomingRace,
  level: ChaosLevel,
  entries: RaceEntry[],
  strategy: RaceStrategy,
  upsetTier: "低波乱" | "中波乱" | "高波乱"
) {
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
  const strikeWinBoost = strategy.kind === "strike" ? 28 : 0
  const trifectaPenalty = upsetTier !== "低波乱" || strategy.kind === "pass" ? -28 : 0

  const tickets: TicketRoi[] = [
    { name: "単勝", roi: clampRoi(prior.単勝 + winDelta + sprint - crowded * 0.4 + strikeWinBoost) },
    { name: "複勝", roi: clampRoi(prior.複勝 + placeDelta) },
    { name: "ワイド", roi: clampRoi(prior.ワイド + placeDelta * 0.6 + upsetDelta * 0.4) },
    { name: "馬連", roi: clampRoi(prior.馬連 + winDelta * 0.5 + upsetDelta + crowded * 0.4 - sprint * 0.3) },
    { name: "3連複", roi: clampRoi(prior["3連複"] + placeDelta * 0.5 + upsetDelta + crowded * 0.6) },
    { name: "3連単", roi: clampRoi(prior["3連単"] + winDelta * 0.4 + upsetDelta * 1.2 + crowded - sprint + trifectaPenalty) },
  ]

  let best: TicketName
  if (strategy.kind === "strike") {
    best = "単勝"
  } else if (strategy.kind === "pass") {
    const safeTickets = tickets.filter((t) => t.name === "複勝" || t.name === "ワイド")
    best = safeTickets.reduce((lead, item) => (item.roi > lead.roi ? item : lead), safeTickets[0]!).name
  } else {
    const poolTickets = upsetTier !== "低波乱" ? tickets.filter((t) => t.name !== "3連単") : tickets
    best = poolTickets.reduce((lead, item) => (item.roi > lead.roi ? item : lead), poolTickets[0]!).name
  }

  const bandLabel =
    level === "本命戦" ? "1番人気" : level === "中波乱" ? "1〜3番人気" : level === "波乱含み" ? "2〜6番人気" : "4〜9番人気"
  const basis = `${level}（AI波乱度：${upsetTier}）の傾向に、${pool.scope} ${pool.rows.length}走のうち${bandLabel} ${base.starts}走の単勝回収${win.toFixed(0)}%・複勝回収${place.toFixed(0)}%と、1番人気の勝率${
    favorite.starts > 0 ? `${favorite.winRate.toFixed(0)}%` : "サンプル不足"
  }を重ねて換算しています。`
  return { tickets, best, basis }
}

function joinNumbers(values: Array<number | undefined>) {
  return values.filter((value): value is number => typeof value === "number").join("・")
}

function planOf(
  best: TicketName,
  marks: MarkPick[],
  strategy: RaceStrategy,
  upsetTier: "低波乱" | "中波乱" | "高波乱",
  preDraw = false
) {
  if (preDraw || marks.some((item) => item.number <= 0)) {
    const topNames = marks
      .slice(0, 3)
      .map((item) => `${item.mark}${item.name}`)
      .join("・")
    if (!topNames) return "出走馬がいないため、暫定評価は作れません。"
    return `枠順確定前（AI暫定評価）のため買い目番号は未確定です。現時点の上位候補は ${topNames}（中心券種目安：${best}）。金曜の枠順確定後に最終評価と買い目プランへ自動更新されます。`
  }
  const numbers = marks.map((item) => item.number)
  const [a, b, c, d, e, f] = numbers
  if (!a) return "出走馬がいないため、買い目は作れません。"
  const pairs = [
    b ? `${a}-${b}` : "",
    c ? `${a}-${c}` : "",
    b && c ? `${b}-${c}` : "",
  ].filter(Boolean)
  const opponents = joinNumbers([b, c, d, e, f]) || "上位印"

  if (strategy.kind === "strike") {
    if (upsetTier !== "低波乱") {
      return `単勝 ◎${a}（妙味特注）を本線に一撃狙い。${upsetTier}のため頭固定（馬単・3連単）は控え、相手は馬連・3連複流し（軸${a}・相手${opponents}）で広げる組み立てが有効です。`
    }
    return `単勝 ◎${a}（妙味特注）を本線に一撃狙い。押さえで馬連・馬単（軸${a}・相手${opponents}）を組み合わせるのが有効です。`
  }

  if (strategy.kind === "pass") {
    return `見送り推奨（ケン目安）のレースです。購入する場合も頭固定は避け、複勝 ${joinNumbers([a, b])} やワイド ${pairs.slice(0, 2).join("、") || a} など少額に抑えるのが無難です。`
  }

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
    return `馬連 ${pairs.slice(0, 2).join("、") || a}。◎${a}を軸に、相手は${opponents}です。${upsetTier !== "低波乱" ? "（波乱含みのため頭固定は控え、流し中心）" : ""}`
  }
  if (best === "3連複") {
    const box = [a, b, c].filter((value): value is number => typeof value === "number")
    return box.length >= 3
      ? `3連複は ${box.join("-")} を中心に、軸${a}・相手${opponents}。${upsetTier !== "低波乱" ? "（波乱含みのため頭固定を避けて流し中心）" : ""}`
      : `3連複は ${a} を軸に、印の馬で組み立てます。`
  }
  const second = joinNumbers([b, c])
  const third = joinNumbers([b, c, d, e, f])
  return second
    ? `3連単は1着${a}、2着${second}、3着${third}のフォーメーション。低波乱かつ軸の信頼度が高いため◎${a}を頭固定にします。`
    : `3連単は ${a} を1着に固定します。`
}

export function buildForecast(
  race: UpcomingRace,
  rows: ScoredHorse[],
  diagnosis: ChaosDiagnosis,
  entries: RaceEntry[],
  aiPrediction?: RaceAiPredictionBundle | null
): RaceForecast {
  const marks = selectMarks(rows, aiPrediction)
  const upsetTier = effectiveUpsetTier(diagnosis, aiPrediction)
  const strategy = evaluateRaceStrategy(race, rows, marks, diagnosis, aiPrediction)
  const priced = ticketRois(race, diagnosis.level, entries, strategy, upsetTier)
  return {
    marks,
    commentary: commentary(race, rows, diagnosis, marks, strategy),
    tickets: priced.tickets,
    best: priced.best,
    plan: planOf(priced.best, marks, strategy, upsetTier, isPreDrawRace(race)),
    basis: priced.basis,
    strategy,
  }
}

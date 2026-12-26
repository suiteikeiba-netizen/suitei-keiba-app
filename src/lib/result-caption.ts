import type { ExpectancyPick } from "@/lib/expectancy"
import type { ForecastMark } from "@/lib/forecast"
import { siteUrl } from "@/lib/share"
import type { ConfirmedResult, UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

function resultSiteUrl() {
  const base = siteUrl()
  return base ? `${base}/` : ""
}

const MARKS = ["◎", "○", "▲", "☆", "△", "×"] as const

export type ResultCaption = {
  instagram: string
  x: string
}

export type ExpectancyResultStats = {
  field: number
  settled: number
  wins: number
  places: number
  placeRate: number
  winRoi: number
  placeRoi: number
}

type LockedMark = {
  mark: string
  number: number
  name: string
}

/** 画面の注目馬10選バーと同じ回収率。複勝率だけは全頭を分母にする。 */
export function expectancyResultStats(picks: ExpectancyPick[]): ExpectancyResultStats | null {
  const settled = picks.filter((pick) => typeof pick.finish === "number" && pick.finish > 0)
  if (settled.length === 0) return null
  const wins = settled.filter((pick) => pick.finish === 1).length
  const places = settled.filter((pick) => (pick.finish ?? 99) <= 3).length
  const winReturn = settled.reduce((sum, pick) => sum + (pick.finish === 1 ? (pick.winPayout ?? 0) : 0), 0)
  const placeReturn = settled.reduce((sum, pick) => sum + ((pick.finish ?? 99) <= 3 ? (pick.placePayout ?? 0) : 0), 0)
  const stake = settled.length * 100
  const field = picks.length > 0 ? picks.length : settled.length
  return {
    field,
    settled: settled.length,
    wins,
    places,
    placeRate: field ? (places / field) * 100 : 0,
    winRoi: stake ? (winReturn / stake) * 100 : 0,
    placeRoi: stake ? (placeReturn / stake) * 100 : 0,
  }
}

export function buildExpectancyResultCaption(input: {
  dateLabel: string
  picks: ExpectancyPick[]
}): ResultCaption | null {
  const stats = expectancyResultStats(input.picks)
  if (!stats) return null
  const picks = input.picks.slice(0, 10)
  const rate = stats.placeRate.toFixed(1)
  const placeRoi = stats.placeRoi.toFixed(1)
  const winRoi = stats.winRoi.toFixed(1)
  const lines = picks.map((pick) => {
    const seat = `${pick.place}. ${pick.venue}${pick.raceNo}R ${numberLabel(pick.number)} ${pick.name}`
    return `${seat} ${finishPayout(pick)}`
  })
  const instagram = [
    `【${input.dateLabel}】AI注目馬10選 結果報告`,
    "",
    `全${stats.field}頭基準／複勝率${rate}%／複勝回収率${placeRoi}%／単勝回収率${winRoi}%`,
    "",
    ...lines,
    "",
    resultSiteUrl(),
    "#競馬AI #中央競馬 #競馬予想 #期待値 #データ競馬",
  ].join("\n")
  const x = fitXNoUrl(
    `【${input.dateLabel}】AI注目馬10選 結果報告`,
    `複勝率${rate}%／複勝回収${placeRoi}%／単勝回収${winRoi}%`,
    "#競馬AI #中央競馬 #翠蹄"
  )
  return { instagram, x }
}

export function buildGradedResultReflection(input: {
  marks: LockedMark[]
  results: ConfirmedResult[]
  horses?: ReadonlyArray<Pick<UpcomingHorse, "number" | "name" | "scratched" | "runningStyle" | "popularity" | "winOdds">>
}): string[] {
  const results = input.results
    .filter((row) => row.finish > 0)
    .sort((a, b) => a.finish - b.finish || a.number - b.number)
  const top3 = results.filter((row) => row.finish <= 3).slice(0, 3)
  if (top3.length === 0) {
    return ["確定着順データをもとにAI評価と展開傾向を検証中です。"]
  }

  const horseByNum = new Map((input.horses ?? []).map((h) => [h.number, h]))
  const markByNum = new Map(input.marks.map((m) => [m.number, m.mark]))
  const honmei = input.marks.find((m) => m.mark === "◎")
  const topMarks = new Set(input.marks.filter((m) => ["◎", "○", "▲", "☆"].includes(m.mark)).map((m) => m.number))

  const first = top3.find((r) => r.finish === 1) ?? top3[0]!
  const firstHorse = horseByNum.get(first.number)
  const firstPop = first.popularity ?? firstHorse?.popularity ?? null
  const firstStyle = firstHorse?.runningStyle?.trim() || ""

  const top3Styles = top3
    .map((r) => horseByNum.get(r.number)?.runningStyle?.trim() || "")
    .filter(Boolean)
  const frontCount = top3Styles.filter((s) => s === "逃げ" || s === "先行").length
  const closerCount = top3Styles.filter((s) => s === "差し" || s === "追込").length
  const paceNote =
    frontCount >= 2
      ? "逃げ・先行勢が残る前残り決着"
      : closerCount >= 2
        ? "差し・追込勢が台頭する末脚勝負"
        : firstStyle
          ? `勝ち馬は${firstStyle}脚質で展開が噛み合った決着`
          : "コース適性と展開の噛み合わせが明暗を分けた決着"

  const upsetTop3 = top3.filter((r) => {
    const pop = r.popularity ?? horseByNum.get(r.number)?.popularity ?? null
    return pop !== null && pop >= 6
  })
  const outsiders = top3.filter((r) => !markByNum.has(r.number))
  const hitPartners = top3.filter((r) => r.finish > 1 && markByNum.has(r.number))

  const honmeiResult = honmei ? results.find((r) => r.number === honmei.number) : undefined
  const honmeiScratched = honmei ? isScratched(honmei.number, input.horses) : false
  const honmeiSeat = honmei ? `◎${numberLabel(honmei.number)}${horseName(honmei.number, honmei.name, input.horses)}` : "◎本命"
  const firstSeat = `${numberLabel(first.number)}${first.name}${firstPop ? `（${firstPop}人気）` : ""}`

  // パターンA: ◎が1着的中
  if (honmei && honmeiResult?.finish === 1) {
    if (hitPartners.length > 0) {
      const partnerStr = hitPartners
        .map((r) => `${markByNum.get(r.number) ?? ""}${numberLabel(r.number)}（${r.finish}着）`)
        .join("・")
      return [
        `${honmeiSeat}が1着的中。相手印の${partnerStr}も馬券内に入りAI上位評価が機能。`,
        `${paceNote}を読み切り、コース適性と上位印の序列が噛み合った好結果。`,
      ]
    }
    const outStr = outsiders.slice(0, 2).map((r) => `${r.finish}着${numberLabel(r.number)}${r.name}`).join("・")
    return [
      `${honmeiSeat}は1着的中したものの、${outStr || "相手馬"}を印外で取りこぼし。`,
      `${paceNote}。${upsetTop3.length > 0 ? "人気薄の台頭に対する相手拾いの精度向上が課題。" : "2〜3着の展開適性評価を次走へ反映。"}`,
    ]
  }

  // パターンB: ◎が2〜3着（複勝的中・頭抜け）
  if (honmei && honmeiResult && honmeiResult.finish <= 3) {
    const firstMark = markByNum.get(first.number)
    return [
      `${honmeiSeat}は${honmeiResult.finish}着で馬券内を確保。勝ち馬は${firstMark ? `${firstMark}` : "印外"}${firstSeat}。`,
      `${paceNote}となり、勝ち切り候補の展開・脚質バランス評価を次走検証へ反映。`,
    ]
  }

  // パターンC: ◎は凡走だが上位印（○▲☆）が1着
  const firstMark = markByNum.get(first.number)
  if (firstMark && topMarks.has(first.number)) {
    const honmeiStat = honmeiScratched
      ? "取消・除外"
      : honmeiResult
        ? `${honmeiResult.finish}着`
        : "馬券外"
    return [
      `${honmeiSeat}は${honmeiStat}に敗れたが、${firstMark}${firstSeat}が1着と上位印から勝ち馬を選出。`,
      `${paceNote}。◎と上位印の序列判断・展開利の比重を見直し次走へ活用。`,
    ]
  }

  // パターンD: 波乱・不的中
  const honmeiStat = honmeiScratched
    ? "取消・除外"
    : honmeiResult
      ? `${honmeiResult.finish}着`
      : "馬券外"
  const upsetLabel =
    upsetTop3.length > 0
      ? upsetTop3
          .slice(0, 2)
          .map((r) => {
            const pop = r.popularity ?? horseByNum.get(r.number)?.popularity
            return `${r.finish}着${numberLabel(r.number)}（${pop}人気）`
          })
          .join("・")
      : `1着${firstSeat}`
  return [
    `${honmeiSeat}は${honmeiStat}。${upsetLabel}が好走する波乱決着に対応し切れず不的中。`,
    `${paceNote}。人気薄の激走条件とコース展開バイアスを再検証し次走へ改善。`,
  ]
}

export function buildGradedResultCaption(input: {
  raceName: string
  marks: LockedMark[]
  results: ConfirmedResult[]
  horses?: ReadonlyArray<Pick<UpcomingHorse, "number" | "name" | "scratched" | "runningStyle" | "popularity" | "winOdds">>
  payouts?: UpcomingRace["payouts"]
}): ResultCaption | null {
  const results = input.results.filter((row) => row.finish > 0).sort((a, b) => a.finish - b.finish || a.number - b.number)
  if (results.length === 0 || input.marks.length === 0) return null
  const tag = hashtagName(input.raceName)
  const top3 = results.filter((row) => row.finish <= 3).slice(0, 3)
  const orderLines = top3.map((row) => `${row.finish}着 ${numberLabel(row.number)} ${row.name}`)
  const markLines = input.marks.map((mark) => markLine(mark, results, input.horses))
  const reflectionLines = buildGradedResultReflection({
    marks: input.marks,
    results,
    horses: input.horses,
  })
  const review = reflectionLines.join("\n")
  const payoutSummaryLines = (["単勝", "複勝", "馬連", "ワイド", "3連複", "3連単"] as const)
    .map((kind) => {
      const items = (input.payouts ?? []).filter((p) => p.type === kind && Number.isFinite(p.payout) && p.payout > 0)
      if (items.length === 0) return ""
      const text = items
        .slice(0, kind === "複勝" || kind === "ワイド" ? 3 : 1)
        .map((p) => `${p.combo} ${Math.round(p.payout).toLocaleString("ja-JP")}円`)
        .join(" ／ ")
      return `・${kind}：${text}`
    })
    .filter(Boolean)

  const instagram = [
    `【${tag || input.raceName} 結果報告】発走10分前ロック済`,
    "",
    "確定着順（1着〜3着）",
    ...orderLines,
    "",
    "AI確定印（着順照合）",
    ...markLines,
    ...(payoutSummaryLines.length > 0 ? ["", "確定払戻金（100円あたり）", ...payoutSummaryLines] : []),
    "",
    "AIデータ振り返り",
    review,
    "",
    "翠蹄 - SUITEI TURF LAB",
    resultSiteUrl(),
    `#${tag || "重賞"} #競馬AI #中央競馬 #競馬予想 #データ競馬`,
  ].join("\n")

  // X用結果報告投稿文は【URLなし・1回完結】
  const orderCompact = top3.map((row) => `${row.finish}着${numberLabel(row.number)}${row.name}`).join(" → ")
  const winPayout = (input.payouts ?? []).find((p) => p.type === "単勝" && p.payout > 0)
  const umarenPayout = (input.payouts ?? []).find((p) => p.type === "馬連" && p.payout > 0)
  const payoutParts = [
    winPayout ? `単勝${Math.round(winPayout.payout).toLocaleString("ja-JP")}円` : "",
    umarenPayout ? `馬連${Math.round(umarenPayout.payout).toLocaleString("ja-JP")}円` : "",
  ].filter(Boolean)
  const payoutLine = payoutParts.length > 0 ? `払戻：${payoutParts.join("／")}` : ""
  const shortReview = reflectionLines[0] ?? reviewSentence(input.marks, results, input.horses)
  const xBody = [orderCompact, payoutLine, shortReview].filter(Boolean).join("\n")
  const x = fitXNoUrl(`【${tag || "重賞"}｜結果報告】`, xBody, `#${tag || "重賞"} #競馬予想 #翠蹄`)
  return { instagram, x }
}

export function isLockedForecastMark(mark: string): mark is ForecastMark {
  return (MARKS as readonly string[]).includes(mark)
}

function numberLabel(number: number): string {
  return Number.isInteger(number) && number >= 1 && number <= 18 ? `${number}番` : "未定"
}

function finishPayout(pick: ExpectancyPick) {
  if (pick.scratched) return "取消・除外 返還"
  if (typeof pick.finish !== "number" || pick.finish <= 0) return "未確定"
  return `${pick.finish}着 単勝${yen(pick.winPayout)}／複勝${yen(pick.placePayout)}`
}

function yen(value: number | null | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "0円"
  return `${Math.round(value).toLocaleString("ja-JP")}円`
}

function horseName(
  number: number,
  fallback: string,
  horses?: ReadonlyArray<Pick<UpcomingHorse, "number" | "name">>
) {
  const found = horses?.find((horse) => horse.number === number)?.name?.trim()
  return found || fallback.trim()
}

function isScratched(
  number: number,
  horses?: ReadonlyArray<Pick<UpcomingHorse, "number" | "scratched">>
) {
  return horses?.some((horse) => horse.number === number && horse.scratched) ?? false
}

function markLine(
  mark: LockedMark,
  results: ConfirmedResult[],
  horses?: ReadonlyArray<Pick<UpcomingHorse, "number" | "name" | "scratched">>
) {
  const name = horseName(mark.number, mark.name, horses)
  const seat = `${mark.mark}${numberLabel(mark.number)}${name ? ` ${name}` : ""}`
  if (isScratched(mark.number, horses)) return `${seat} 取消・除外`
  const result = results.find((row) => row.number === mark.number)
  if (!result) return `${seat} 馬券外 不的中`
  if (result.finish === 1) return `${seat} 1着 的中`
  if (result.finish <= 3) return `${seat} ${result.finish}着 馬券内`
  return `${seat} ${result.finish}着 不的中`
}

function honmeiBitText(
  mark: LockedMark,
  results: ConfirmedResult[],
  horses?: ReadonlyArray<Pick<UpcomingHorse, "number" | "scratched">>
) {
  if (isScratched(mark.number, horses)) return `◎${numberLabel(mark.number)}は取消・除外`
  const result = results.find((row) => row.number === mark.number)
  if (result?.finish === 1) return `◎${numberLabel(mark.number)}1着的中`
  if (result && result.finish <= 3) return `◎${numberLabel(mark.number)}${result.finish}着で不的中`
  return `◎${numberLabel(mark.number)}は不的中`
}

function reviewSentence(
  marks: LockedMark[],
  results: ConfirmedResult[],
  horses?: ReadonlyArray<Pick<UpcomingHorse, "number" | "name" | "scratched">>
) {
  const honmei = marks.find((mark) => mark.mark === "◎")
  const head = honmei ? `${honmeiBitText(honmei, results, horses)}。` : ""
  const marked = new Set(marks.map((mark) => mark.number))
  const outsiders = results
    .filter((row) => row.finish <= 3 && !marked.has(row.number))
    .map((row) => `${row.finish}着${numberLabel(row.number)}${row.name}`)
  const tail = outsiders.length > 0 ? `${outsiders.join("・")}は印外。` : ""
  return `${head}${tail}`.trim()
}

function hashtagName(raceName: string) {
  return raceName
    .replace(/第\d+回/g, "")
    .replace(/[（(][J・･]?G[ⅠⅡⅢI123]+[）)]/gi, "")
    .replace(/[\s#＃|｜・、。,.，．/\\()（）「」『』【】[\]\-－]+/g, "")
    .trim()
}

/** URLを含めず改行・ハッシュタグ込みで140文字を超えない1回完結X投稿文。 */
export function fitXNoUrl(headline: string, body: string, tags: string) {
  let tagLine = tags.trim()
  while (`\n${tagLine}`.length > 130 && tagLine.length > 4) {
    tagLine = tagLine.slice(0, -1).trimEnd()
  }
  const tail = tagLine ? `\n${tagLine}` : ""
  let head = headline.trim()
  let detail = body.trim()
  const text = () => (detail ? `${head}\n${detail}` : head) + tail
  while (text().length > 140 && detail.length > 0) detail = detail.slice(0, -1).trimEnd()
  while (text().length > 140 && head.length > 1) head = head.slice(0, -1).trimEnd()
  const out = text()
  return out.length <= 140 ? out : out.slice(0, 140)
}

/** 改行・URL・ハッシュタグを含めて140文字を超えない。 */
export function fitX(headline: string, body: string, tags: string) {
  let tagLine = tags.trim()
  const url = resultSiteUrl()
  const urlTail = url ? `\n${url}` : ""
  while (`${urlTail}\n${tagLine}`.length > 130 && tagLine.length > 4) {
    tagLine = tagLine.slice(0, -1).trimEnd()
  }
  const tail = `${urlTail}\n${tagLine}`
  let head = headline.trim()
  let detail = body.trim()
  const text = () => (detail ? `${head}\n${detail}` : head) + tail
  while (text().length > 140 && detail.length > 0) detail = detail.slice(0, -1).trimEnd()
  while (text().length > 140 && head.length > 1) head = head.slice(0, -1).trimEnd()
  const out = text()
  return out.length <= 140 ? out : out.slice(0, 140)
}

export function gradedMarksFromForecast(
  marks: ReadonlyArray<{ mark: string; number: number; name: string }>,
  horses?: ReadonlyArray<Pick<UpcomingHorse, "number" | "name">>
): LockedMark[] {
  return marks
    .filter((mark) => isLockedForecastMark(mark.mark) && mark.number > 0)
    .slice(0, 6)
    .map((mark) => ({
      mark: mark.mark,
      number: mark.number,
      name: horseName(mark.number, mark.name, horses),
    }))
}

export function raceHasConfirmedResult(race: Pick<UpcomingRace, "results">) {
  return (race.results ?? []).some((row) => row.finish > 0)
}

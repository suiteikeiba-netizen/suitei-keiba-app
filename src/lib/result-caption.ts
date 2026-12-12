import type { ExpectancyPick } from "@/lib/expectancy"
import type { ForecastMark } from "@/lib/forecast"
import type { ConfirmedResult, UpcomingHorse, UpcomingRace } from "@/lib/upcoming"

export const RESULT_SITE_URL = "https://suitei-keiba-app.vercel.app/"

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
    RESULT_SITE_URL,
    "#競馬AI #中央競馬 #競馬予想 #期待値 #データ競馬",
  ].join("\n")
  const x = fitX(
    `【${input.dateLabel}】AI注目馬10選`,
    `複勝率${rate}%／複勝回収${placeRoi}%／単勝回収${winRoi}%`,
    "#競馬AI #中央競馬"
  )
  return { instagram, x }
}

export function buildGradedResultCaption(input: {
  raceName: string
  marks: LockedMark[]
  results: ConfirmedResult[]
  horses?: ReadonlyArray<Pick<UpcomingHorse, "number" | "name" | "scratched">>
}): ResultCaption | null {
  const results = input.results.filter((row) => row.finish > 0).sort((a, b) => a.finish - b.finish || a.number - b.number)
  if (results.length === 0 || input.marks.length === 0) return null
  const tag = hashtagName(input.raceName)
  const top3 = results.filter((row) => row.finish <= 3).slice(0, 3)
  const orderLines = top3.map((row) => `${row.finish}着 ${numberLabel(row.number)} ${row.name}`)
  const markLines = input.marks.map((mark) => markLine(mark, results, input.horses))
  const review = reviewSentence(input.marks, results, input.horses)
  const instagram = [
    `【${tag || input.raceName}】AI全頭評価 結果報告`,
    "",
    "発走約60分前の馬体重・最新オッズを反映し、発走10分前に印を完全ロックしています。",
    "",
    "確定着順",
    ...orderLines,
    "",
    "AI確定印",
    ...markLines,
    "",
    review,
    "",
    RESULT_SITE_URL,
    `#${tag || "重賞"} #競馬AI #中央競馬 #競馬予想 #データ競馬`,
  ].join("\n")
  const honmei = input.marks.find((mark) => mark.mark === "◎")
  const honmeiBit = honmei ? honmeiBitText(honmei, results, input.horses) : "結果確定"
  const x = fitX(`【${tag || "重賞"}】AI結果`, honmeiBit, `#${tag || "重賞"} #競馬AI`)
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

/** 改行・URL・ハッシュタグを含めて140文字を超えない。 */
export function fitX(headline: string, body: string, tags: string) {
  let tagLine = tags.trim()
  while (`\n${RESULT_SITE_URL}\n${tagLine}`.length > 130 && tagLine.length > 4) {
    tagLine = tagLine.slice(0, -1).trimEnd()
  }
  const tail = `\n${RESULT_SITE_URL}\n${tagLine}`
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

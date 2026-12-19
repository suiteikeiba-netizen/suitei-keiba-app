function cleanSiteUrl(value: string) {
  return value.trim().replace(/^['"]|['"]$/g, "").replace(/\/+$/, "")
}

const DEFAULT_SITE_URL = "https://suitei-keiba.jp"

function deploymentSiteUrl() {
  if (typeof window !== "undefined") return ""
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() ?? ""
  const vercel = production || process.env.VERCEL_URL?.trim() || ""
  if (vercel) return `https://${vercel.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`
  return DEFAULT_SITE_URL
}

/** 公開URL。環境変数、今開いているアドレス、Vercelの公開先の順で決める。 */
export function siteUrl() {
  const configured = cleanSiteUrl(process.env.NEXT_PUBLIC_SITE_URL ?? "")
  if (configured) return configured
  if (typeof window !== "undefined" && window.location?.origin) return cleanSiteUrl(window.location.origin)
  return deploymentSiteUrl()
}

export function siteHostLabel() {
  const url = siteUrl()
  if (!url) return ""
  try {
    return new URL(url).host
  } catch {
    return url.replace(/^https?:\/\//, "")
  }
}

function raceTag(raceName: string) {
  return raceName.replace(/[\s#＃|｜・、。,.，．/\\()（）「」『』【】[\]\-－]+/g, "")
}

/** 出走表へ直行する URL。raceId は `YYYY-MM-DD|場|レース番号`。 */
export function boardPageUrl(raceId: string) {
  const params = new URLSearchParams({ view: "card", race: raceId })
  const base = siteUrl()
  return base ? `${base}/?${params.toString()}` : `/?${params.toString()}`
}

/** 出走表リンクなら raceId、レース指定が無ければ空文字、無関係なら null。 */
export function boardTargetFromLocation(search: string, _hash: string) {
  const params = new URLSearchParams(search)
  if (params.get("view") !== "card") return null
  return params.get("race") ?? ""
}

export function buildTweetHref(input: {
  raceNo: number
  raceName: string
  level: string
  comment: string
  board?: boolean
  raceId?: string
}) {
  const detail = input.comment.length > 120 ? `${input.comment.slice(0, 119)}…` : input.comment
  const closer = "翠蹄で全頭評価を見る"
  const text = [`${input.raceNo}R ${input.raceName}`, `波乱度：${input.level}`, detail, closer].join("\n")
  const hashtags = ["競馬予想", "翠蹄", raceTag(input.raceName)].filter((tag) => tag.length > 0)
  const shareUrl = input.raceId ? boardPageUrl(input.raceId) : siteUrl()
  const params = new URLSearchParams({
    text,
    url: shareUrl,
    hashtags: hashtags.join(","),
  })
  return `https://twitter.com/intent/tweet?${params.toString()}`
}

export function buildForecastTweetHref(input: {
  raceName: string
  level: string
  honmei: string
  bestTicket: string
}) {
  const text = [input.raceName, `波乱度：${input.level}`, input.honmei ? `◎ ${input.honmei}` : "", `期待回収率が高い券種：${input.bestTicket}`]
    .filter(Boolean)
    .join("\n")
  const hashtags = ["競馬予想", "データ競馬", "翠蹄", raceTag(input.raceName)].filter((tag) => tag.length > 0)
  const params = new URLSearchParams({
    text,
    url: siteUrl(),
    hashtags: hashtags.join(","),
  })
  return `https://twitter.com/intent/tweet?${params.toString()}`
}

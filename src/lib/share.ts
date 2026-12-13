export const SITE_URL = "https://suitei-keiba-app.vercel.app"

function raceTag(raceName: string) {
  return raceName.replace(/[\s#＃|｜・、。,.，．/\\()（）「」『』【】[\]\-－]+/g, "")
}

/** 出走表へ直行する URL。raceId は `YYYY-MM-DD|場|レース番号`。 */
export function boardPageUrl(raceId: string) {
  const params = new URLSearchParams({ view: "card", race: raceId })
  return `${SITE_URL}/?${params.toString()}`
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
  const shareUrl = input.raceId ? boardPageUrl(input.raceId) : SITE_URL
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
    url: SITE_URL,
    hashtags: hashtags.join(","),
  })
  return `https://twitter.com/intent/tweet?${params.toString()}`
}

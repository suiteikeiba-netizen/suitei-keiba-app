export const SITE_URL = "https://suitei-keiba-app.vercel.app"

function raceTag(raceName: string) {
  return raceName.replace(/[\s#＃|｜・、。,.，．/\\()（）「」『』【】[\]\-－]+/g, "")
}

/** X から掲示板へ直行する URL。raceId は `YYYY-MM-DD|場|レース番号`。 */
export function boardPageUrl(raceId: string) {
  const params = new URLSearchParams({ view: "card", tab: "comments", race: raceId })
  return `${SITE_URL}/?${params.toString()}#race-board`
}

/** 掲示板リンクなら raceId、レース指定が無ければ空文字、無関係なら null。 */
export function boardTargetFromLocation(search: string, hash: string) {
  const params = new URLSearchParams(search)
  const id = hash.replace(/^#/, "")
  const wants =
    id === "race-board" ||
    id === "comments" ||
    params.get("tab") === "comments" ||
    params.get("view") === "card"
  if (!wants) return null
  return params.get("race") ?? ""
}

export function buildTweetHref(input: {
  raceNo: number
  raceName: string
  level: string
  comment: string
  /** 重賞だけ掲示板への案内を付ける。条件戦は予想文だけにする。 */
  board?: boolean
  raceId?: string
}) {
  const detail = input.comment.length > 120 ? `${input.comment.slice(0, 119)}…` : input.comment
  const closer = input.board ? "翠蹄で全頭評価と重賞掲示板を見る" : "翠蹄で全頭評価を見る"
  const text = [`${input.raceNo}R ${input.raceName}`, `波乱度：${input.level}`, detail, closer].join("\n")
  const hashtags = ["競馬予想", "翠蹄", raceTag(input.raceName)].filter((tag) => tag.length > 0)
  const params = new URLSearchParams({
    text,
    url: input.board && input.raceId ? boardPageUrl(input.raceId) : SITE_URL,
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

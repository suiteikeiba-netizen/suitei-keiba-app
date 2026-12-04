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

/** X のカウント。半角・改行は 1、全角と絵文字は 2、URL は実長に関係なく 23。 */
function xCount(text: string, url: string) {
  const body = text.split(url).join("\u0000")
  let weight = 0
  for (const char of body) {
    weight += char === "\u0000" ? 23 : char.charCodeAt(0) <= 0x7f ? 1 : 2
  }
  return weight
}

/** 掲示板シェアの文面。URL は boardPageUrl のまま、全体は X カウント 240 以内。 */
function boardShareText(raceName: string, url: string) {
  const limit = 240
  const tag = raceName.replace(/\s+/g, "")
  const compose = (name: string, withTag: boolean) => {
    const tags = withTag && tag ? `#競馬予想 #${tag} #翠蹄` : `#競馬予想 #翠蹄`
    const title = name ? `【${name} 予想掲示板】` : "【予想掲示板】"
    return `${title}\nAI全頭評価＆みんなの注目馬を公開中🏇\n予想の投稿も募集中！👇\n\n${url}\n${tags}`
  }
  const full = compose(raceName, true)
  if (xCount(full, url) <= limit) return full
  const withoutTag = compose(raceName, false)
  if (xCount(withoutTag, url) <= limit) return withoutTag
  const chars = [...raceName]
  for (let length = chars.length - 1; length >= 0; length -= 1) {
    const text = compose(`${chars.slice(0, length).join("")}...`, false)
    if (xCount(text, url) <= limit) return text
  }
  return compose("", false)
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
  if (input.board && input.raceId) {
    const text = boardShareText(input.raceName, boardPageUrl(input.raceId))
    return `https://twitter.com/intent/tweet?${new URLSearchParams({ text }).toString()}`
  }
  const detail = input.comment.length > 120 ? `${input.comment.slice(0, 119)}…` : input.comment
  const closer = input.board ? "翠蹄で全頭評価と重賞掲示板を見る" : "翠蹄で全頭評価を見る"
  const text = [`${input.raceNo}R ${input.raceName}`, `波乱度：${input.level}`, detail, closer].join("\n")
  const hashtags = ["競馬予想", "翠蹄", raceTag(input.raceName)].filter((tag) => tag.length > 0)
  const params = new URLSearchParams({
    text,
    url: SITE_URL,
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

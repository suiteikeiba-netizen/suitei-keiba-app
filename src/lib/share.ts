export const SITE_URL = "https://suitei-keiba-app.vercel.app"

function raceTag(raceName: string) {
  return raceName.replace(/[\s#＃|｜・、。,.，．/\\()（）「」『』【】[\]\-－]+/g, "")
}

export function buildTweetHref(input: {
  raceNo: number
  raceName: string
  level: string
  comment: string
}) {
  const detail = input.comment.length > 120 ? `${input.comment.slice(0, 119)}…` : input.comment
  const text = [`${input.raceNo}R ${input.raceName}`, `波乱度：${input.level}`, detail, "翠蹄で全頭評価と重賞掲示板を見る"].join("\n")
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

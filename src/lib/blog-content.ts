import icons from "@/lib/blog-icons.json"

export const CATEGORIES = [
  {
    id: "stakes",
    label: "重賞データ分析",
    color: "#2563EB",
    cover: "/images/blog/category-stakes.webp",
    description: "過去の重賞から、人気・脚質・コースの好走パターンを読む。",
  },
  {
    id: "review",
    label: "レース回顧・反省",
    color: "#15803D",
    cover: "/images/blog/category-review.webp",
    description: "負けたレースを、次の買い目に活かす振り返り方。",
  },
  {
    id: "guide",
    label: "データの歩き方",
    color: "#EA580C",
    cover: "/images/blog/category-guide.webp",
    description: "勝率・回収率・スコアの見方を、画面の順に解説。",
  },
  {
    id: "diary",
    label: "運営・開発日記",
    color: "#7C3AED",
    cover: "/images/blog/category-diary.webp",
    description: "翠蹄の裏側と、これから足す機能の話。",
  },
] as const

export type CategoryId = (typeof CATEGORIES)[number]["id"]
export type Speaker = "admin" | "boy" | "girl"

export type BlogBlock =
  | { id: string; type: "heading"; level: 2 | 3; text: string }
  | { id: string; type: "paragraph"; text: string }
  | { id: string; type: "point"; title: string; text: string }
  | { id: string; type: "image"; src: string; alt: string }
  | { id: string; type: "bubble"; speaker: Speaker; mood: string; text: string }

export type BlogPost = {
  slug: string
  title: string
  excerpt: string
  category: CategoryId
  cover: string
  body: BlogBlock[]
  status: "draft" | "published"
  publishedAt: string
  updatedAt: string
}

export const SPEAKERS: Record<Speaker, { label: string; moods: { id: string; label: string; src: string }[] }> = {
  admin: { label: "管理人", moods: icons.admin },
  boy: { label: "とら", moods: icons.boy },
  girl: { label: "りん", moods: icons.girl },
}

const SPEAKER_NAMES: Record<string, Speaker> = {
  管理人: "admin",
  とら: "boy",
  男の子: "boy",
  りん: "girl",
  女の子: "girl",
}

/** 表示名から話者を決める。古い「男の子」「女の子」も受け付ける。 */
export function speakerFromName(name: string): Speaker | null {
  return SPEAKER_NAMES[name.trim()] ?? null
}

export function moodIdFromLabel(speaker: Speaker, label: string) {
  const moods = SPEAKERS[speaker].moods
  const found = moods.find((item) => item.label === label || item.id === label)
  return found?.id ?? moods[0]?.id ?? ""
}

function newBlockId() {
  return Math.random().toString(36).slice(2, 10)
}

/** 原稿の一括貼り付けを、見出し・本文・ポイント・吹き出しに分ける。 */
export function blocksFromManuscript(source: string): BlogBlock[] {
  const blocks: BlogBlock[] = []
  const chunks = source.replace(/\r\n/g, "\n").split(/\n{2,}/)
  for (const chunk of chunks) {
    const lines = chunk.split("\n").map((line) => line.trim()).filter(Boolean)
    if (lines.length === 0) continue
    const [head, ...rest] = lines
    const heading = /^(#{1,3})\s+(.+)$/.exec(head)
    if (heading) {
      blocks.push({
        id: newBlockId(),
        type: "heading",
        level: heading[1].length >= 3 ? 3 : 2,
        text: [heading[2], ...rest].join("\n"),
      })
      continue
    }
    const point = /^【ポイント】\s*(.*)$/.exec(head)
    if (point) {
      blocks.push({ id: newBlockId(), type: "point", title: point[1] || "ポイント", text: rest.join("\n") })
      continue
    }
    const speech = /^(管理人|とら|りん|男の子|女の子)(?:[（(]([^）)]+)[）)])?(?:[:：]\s*([\s\S]*))?$/.exec(head)
    if (speech) {
      const speaker = speakerFromName(speech[1])
      if (speaker) {
        const inline = speech[3]?.trim() ?? ""
        blocks.push({
          id: newBlockId(),
          type: "bubble",
          speaker,
          mood: moodIdFromLabel(speaker, speech[2]?.trim() || ""),
          text: [inline, ...rest].filter(Boolean).join("\n"),
        })
        continue
      }
    }
    blocks.push({ id: newBlockId(), type: "paragraph", text: lines.join("\n") })
  }
  return blocks.filter((block) => block.type !== "bubble" || block.text.trim() !== "")
}

export const PROFILE_SRC = "/images/blog/admin_profile_new.webp"
export const BANNER_SRC = "/images/blog/banner-blog.webp"

/** カテゴリー画像を差し替えたとき、同じファイル名でもブラウザと画像最適化のキャッシュを外す。 */
const CATEGORY_COVER_VERSION = "20261203"

/** 以前の PNG パスが記事データに残っていても、変換後の WebP を読む。 */
export function blogImageSrc(src: string) {
  const split = src.indexOf("?")
  const path = split === -1 ? src : src.slice(0, split)
  const query = split === -1 ? "" : src.slice(split + 1)
  let next = path
  if (next.startsWith("/images/blog/") && next.endsWith(".png")) next = `${next.slice(0, -4)}.webp`
  if (!/^\/images\/blog\/category-[a-z0-9-]+\.webp$/.test(next)) return query ? `${next}?${query}` : next
  const params = new URLSearchParams(query)
  params.set("v", CATEGORY_COVER_VERSION)
  return `${next}?${params.toString()}`
}

export function categoryOf(id: string) {
  return CATEGORIES.find((item) => item.id === id) ?? CATEGORIES[0]
}

export function iconSrc(speaker: Speaker, mood: string) {
  const moods = SPEAKERS[speaker].moods
  return moods.find((item) => item.id === mood)?.src ?? moods[0]?.src ?? PROFILE_SRC
}

export function formatBlogDate(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeZone: "Asia/Tokyo" }).format(date)
}

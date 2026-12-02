import icons from "@/lib/blog-icons.json"

export const CATEGORIES = [
  {
    id: "stakes",
    label: "重賞データ分析",
    color: "#2563EB",
    cover: "/images/blog/category-stakes.png",
    description: "過去の重賞から、人気・脚質・コースの好走パターンを読む。",
  },
  {
    id: "review",
    label: "レース回顧・反省",
    color: "#15803D",
    cover: "/images/blog/category-review.png",
    description: "負けたレースを、次の買い目に活かす振り返り方。",
  },
  {
    id: "guide",
    label: "データの歩き方",
    color: "#EA580C",
    cover: "/images/blog/category-guide.png",
    description: "勝率・回収率・スコアの見方を、画面の順に解説。",
  },
  {
    id: "diary",
    label: "運営・開発日記",
    color: "#7C3AED",
    cover: "/images/blog/category-diary.png",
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
  boy: { label: "男の子", moods: icons.boy },
  girl: { label: "女の子", moods: icons.girl },
}

export const PROFILE_SRC = "/images/blog/admin_profile_new.png"
export const BANNER_SRC = "/images/blog/banner.png"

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

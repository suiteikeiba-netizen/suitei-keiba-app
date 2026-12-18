import { BANNER_SRC, blogImageSrc } from "@/lib/blog-content"
import { siteUrl } from "@/lib/share"

export function blogPostUrl(slug: string) {
  const base = siteUrl()
  return base ? `${base}/blog/${encodeURIComponent(slug)}` : `/blog/${encodeURIComponent(slug)}`
}

/** Xシェア1投稿目用（URLはツリー2投稿目へ。intentのtext／urlパラメータに記事URLは含めない） */
export function blogTweetText(post: { title: string }) {
  const title = post.title || "無題"
  return `【ブログ更新】\n${title}\n\n（詳細はリプライ欄のURLからご覧ください）\n\n#競馬データ #翠蹄 #JRA`
}

export function blogTweetHref(post: { title: string; slug: string }) {
  const text = blogTweetText(post)
  return `https://twitter.com/intent/tweet?${new URLSearchParams({ text }).toString()}`
}

/** 公開できる画像だけ絶対URLにする。未設定や端末内データは共通バナー。 */
export function blogShareImage(cover: string) {
  const src = blogImageSrc(cover.trim())
  const base = siteUrl()
  const path = !src || src.startsWith("data:") || src.startsWith("blob:") ? BANNER_SRC : src.startsWith("/") ? src : `/${src}`
  if (/^https?:\/\//i.test(src)) return src
  return base ? `${base}${path}` : path
}

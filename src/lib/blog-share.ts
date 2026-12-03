import { BANNER_SRC, blogImageSrc } from "@/lib/blog-content"
import { SITE_URL } from "@/lib/share"

export function blogPostUrl(slug: string) {
  return `${SITE_URL}/blog/${encodeURIComponent(slug)}`
}

export function blogTweetHref(post: { title: string; slug: string }) {
  const url = blogPostUrl(post.slug)
  const text = `【ブログ更新】\n${post.title || "無題"}\n\n▼記事はこちらから\n${url}\n\n#競馬データ #翠蹄 #JRA`
  return `https://twitter.com/intent/tweet?${new URLSearchParams({ text }).toString()}`
}

/** 公開できる画像だけ絶対URLにする。未設定や端末内データは共通バナー。 */
export function blogShareImage(cover: string) {
  const src = blogImageSrc(cover.trim())
  if (!src || src.startsWith("data:") || src.startsWith("blob:")) return `${SITE_URL}${BANNER_SRC}`
  if (/^https?:\/\//i.test(src)) return src
  return `${SITE_URL}${src.startsWith("/") ? src : `/${src}`}`
}

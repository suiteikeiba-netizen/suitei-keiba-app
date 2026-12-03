import type { Metadata } from "next"
import { BlogCatalog } from "@/components/blog-catalog"
import { BlogChrome } from "@/components/blog-chrome"
import { listPublishedPosts } from "@/lib/blog"

export const metadata: Metadata = {
  title: "公式ブログ | 翠蹄 SUITEI TURF LAB",
  description: "翠蹄のデータの歩き方、重賞の見方、レース回顧、開発日記。",
  alternates: { canonical: "/blog" },
}

export default async function BlogPage() {
  const posts = await listPublishedPosts()
  return (
    <BlogChrome banner>
      <BlogCatalog posts={posts} />
    </BlogChrome>
  )
}

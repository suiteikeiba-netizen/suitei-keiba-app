import { Suspense } from "react"
import type { Metadata } from "next"
import { BlogCatalog } from "@/components/blog-catalog"
import { BlogChrome } from "@/components/blog-chrome"
import { listPublishedPosts } from "@/lib/blog"

export const metadata: Metadata = {
  title: "公式ブログ | 翠蹄 SUITEI TURF LAB",
  description: "翠蹄のデータの歩き方、重賞の見方、レース回顧、開発日記。",
  alternates: { canonical: "/blog" },
}

export default function BlogPage() {
  return (
    <BlogChrome banner>
      <Suspense fallback={<p className="px-4 py-10 text-center text-sm text-[#64748B]">記事を読み込んでいます</p>}>
        <BlogIndex />
      </Suspense>
    </BlogChrome>
  )
}

async function BlogIndex() {
  const posts = await listPublishedPosts()
  return <BlogCatalog posts={posts} />
}

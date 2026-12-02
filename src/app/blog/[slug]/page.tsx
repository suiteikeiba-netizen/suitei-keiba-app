import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { BlogArticle } from "@/components/blog-article"
import { BlogChrome } from "@/components/blog-chrome"
import { getPublishedPost, listPublishedPosts } from "@/lib/blog"

type Params = { slug: string }

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params
  const post = await getPublishedPost(slug)
  if (!post) return { title: "記事 | 翠蹄" }
  return {
    title: `${post.title} | 翠蹄ブログ`,
    description: post.excerpt,
    alternates: { canonical: `/blog/${post.slug}` },
    openGraph: { title: post.title, description: post.excerpt, images: post.cover ? [post.cover] : undefined },
  }
}

export default function BlogPostPage({ params }: { params: Promise<Params> }) {
  return (
    <BlogChrome>
      <Suspense fallback={<p className="px-4 py-10 text-center text-sm text-[#64748B]">記事を読み込んでいます</p>}>
        <Post params={params} />
      </Suspense>
    </BlogChrome>
  )
}

async function Post({ params }: { params: Promise<Params> }) {
  const { slug } = await params
  const post = await getPublishedPost(slug)
  if (!post) notFound()
  return (
    <>
      <div className="mx-auto w-full max-w-3xl px-4 pt-4 sm:px-6">
        <Link href="/blog" className="text-sm font-bold text-[#14532D]">
          ← ブログトップ
        </Link>
      </div>
      <BlogArticle post={post} />
    </>
  )
}

export async function generateStaticParams() {
  const posts = await listPublishedPosts()
  return posts.map((post) => ({ slug: post.slug }))
}

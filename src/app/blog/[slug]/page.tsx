import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { BlogArticle } from "@/components/blog-article"
import { BlogChrome } from "@/components/blog-chrome"
import { getPublishedPost, listPublishedPosts } from "@/lib/blog"
import { blogPostUrl, blogShareImage } from "@/lib/blog-share"

type Params = { slug: string }

export const instant = false

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params
  const post = await getPublishedPost(slug)
  if (!post) return { title: "記事 | 翠蹄" }
  const description = post.excerpt || post.title
  const image = blogShareImage(post.cover)
  return {
    title: `${post.title} | 翠蹄ブログ`,
    description,
    alternates: { canonical: `/blog/${post.slug}` },
    openGraph: {
      title: post.title,
      description,
      url: blogPostUrl(post.slug),
      type: "article",
      images: [{ url: image, alt: post.title }],
    },
    twitter: {
      card: "summary_large_image",
      title: post.title,
      description,
      images: [image],
    },
  }
}

export default async function BlogPostPage({ params }: { params: Promise<Params> }) {
  const { slug } = await params
  const post = await getPublishedPost(slug)
  if (!post) notFound()
  return (
    <BlogChrome navTitle={post.title}>
      <div className="mx-auto w-full max-w-3xl px-4 pt-4 sm:px-6">
        <Link href="/blog" className="text-sm font-bold text-[#14532D]">
          ← ブログトップ
        </Link>
      </div>
      <BlogArticle post={post} />
    </BlogChrome>
  )
}

export async function generateStaticParams() {
  const posts = await listPublishedPosts()
  return posts.map((post) => ({ slug: post.slug }))
}

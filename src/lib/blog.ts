import { cacheLife, cacheTag } from "next/cache"
import type { SupabaseClient } from "@supabase/supabase-js"
import { BLOG_SEED, BLOG_SEED_REVISION } from "@/lib/blog-seed"
import { blogImageSrc, CATEGORIES, type BlogBlock, type BlogPost, type CategoryId } from "@/lib/blog-content"
import { createServerSupabaseClient } from "@/lib/supabase-server"
import { supabaseEnv } from "@/lib/supabase"

const LIST_FIELDS = "slug,title,excerpt,category,cover,status,published_at,updated_at"

function publicSupabaseKey() {
  return supabaseEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY") || supabaseEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
}

function supabaseClient(key: string) {
  return createServerSupabaseClient(key)
}

function anonClient() {
  return supabaseClient(publicSupabaseKey())
}

export function serviceClient() {
  return supabaseClient(supabaseEnv("SUPABASE_SERVICE_ROLE_KEY"))
}

/** 管理画面の保存・削除。サービスロールが無い本番では公開キーで書く。 */
export function blogWriteClient() {
  return serviceClient() ?? anonClient()
}

function isCategory(value: string): value is CategoryId {
  return CATEGORIES.some((item) => item.id === value)
}

function asBlocks(value: unknown): BlogBlock[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is BlogBlock => {
    if (!item || typeof item !== "object") return false
    const block = item as { id?: unknown; type?: unknown }
    return typeof block.id === "string" && typeof block.type === "string"
  })
}

function mapRow(row: Record<string, unknown>): BlogPost | null {
  const category = String(row.category ?? "")
  const slug = String(row.slug ?? "")
  if (!slug || !isCategory(category)) return null
  return {
    slug,
    title: String(row.title ?? ""),
    excerpt: String(row.excerpt ?? ""),
    category,
    cover: blogImageSrc(String(row.cover ?? "")),
    body: asBlocks(row.body),
    status: row.status === "draft" ? "draft" : "published",
    publishedAt: row.published_at ? String(row.published_at) : new Date().toISOString(),
    updatedAt: row.updated_at ? String(row.updated_at) : new Date().toISOString(),
  }
}

async function readTable(client: SupabaseClient, publishedOnly: boolean, columns = "*") {
  const query = client.from("blog_posts").select(columns)
  const { data, error } = publishedOnly ? await query.eq("status", "published") : await query
  if (error) return null
  return (data ?? []).map((row) => mapRow(row as unknown as Record<string, unknown>)).filter((post): post is BlogPost => post !== null)
}

function withoutBody(post: BlogPost): BlogPost {
  return post.body.length === 0 ? post : { ...post, body: [] }
}

function merge(stored: BlogPost[] | null) {
  const posts = new Map<string, BlogPost>()
  for (const post of BLOG_SEED) {
    if (post.status === "published") posts.set(post.slug, post)
  }
  for (const post of stored ?? []) {
    if (post.status === "published") posts.set(post.slug, post)
  }
  return [...posts.values()].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
}

function duringProductionBuild() {
  return process.env.NEXT_PHASE === "phase-production-build"
}

export async function listPublishedPosts() {
  "use cache"
  // ビルドでは接続しない。接続待ちが 50 秒を超えると Vercel のデプロイ自体が失敗する。
  cacheLife({ stale: 360, revalidate: 360, expire: 86_400 })
  cacheTag("blog-posts", `blog-seed-${BLOG_SEED_REVISION}`)
  if (duringProductionBuild()) return merge(null).map(withoutBody)
  try {
    const client = anonClient()
    if (!client) return BLOG_SEED.filter((post) => post.status === "published").map(withoutBody)
    const stored = await readTable(client, true, LIST_FIELDS)
    return merge(stored).filter((post) => post.status === "published").map(withoutBody)
  } catch {
    return BLOG_SEED.filter((post) => post.status === "published").map(withoutBody)
  }
}

export async function listAllPosts() {
  try {
    const client = serviceClient() ?? anonClient()
    if (!client) return BLOG_SEED
    const stored = await readTable(client, !serviceClient())
    return merge(stored)
  } catch {
    return BLOG_SEED
  }
}

export async function getPublishedPost(slug: string) {
  "use cache"
  cacheLife({ stale: 360, revalidate: 360, expire: 86_400 })
  cacheTag("blog-posts", `blog-seed-${BLOG_SEED_REVISION}`, `blog-post-${slug}`)
  if (duringProductionBuild()) return BLOG_SEED.find((post) => post.slug === slug && post.status === "published") ?? null
  try {
    const client = anonClient()
    if (client) {
      const { data, error } = await client
        .from("blog_posts")
        .select("slug,title,excerpt,category,cover,body,status,published_at,updated_at")
        .eq("slug", slug)
        .maybeSingle()
      if (!error && data) {
        const post = mapRow(data as Record<string, unknown>)
        if (!post || post.status !== "published") return null
        return post
      }
    }
  } catch {
    // 接続できないときは同梱の記事に戻す。ビルドをここで止めない。
  }
  return BLOG_SEED.find((post) => post.slug === slug && post.status === "published") ?? null
}

export function toRow(post: BlogPost) {
  return {
    slug: post.slug,
    title: post.title,
    excerpt: post.excerpt,
    category: post.category,
    cover: post.cover || categoryCover(post.category),
    body: post.body,
    status: post.status,
    published_at: post.publishedAt,
    updated_at: new Date().toISOString(),
  }
}

function categoryCover(category: CategoryId) {
  return CATEGORIES.find((item) => item.id === category)?.cover ?? ""
}

export function normalizePost(input: BlogPost): { post: BlogPost } | { error: string } {
  const slug = input.slug.trim().toLowerCase()
  if (!/^[a-z0-9-]{3,80}$/.test(slug)) return { error: "スラッグは半角英数字とハイフンで3〜80文字にしてください。" }
  if (!input.title.trim()) return { error: "タイトルを入力してください。" }
  if (!isCategory(input.category)) return { error: "カテゴリーを選んでください。" }
  const body = JSON.stringify(input.body)
  if (body.length > 1_500_000) return { error: "画像が大きすぎます。枚数を減らすか、小さい画像にしてください。" }
  const now = new Date().toISOString()
  return {
    post: {
      ...input,
      slug,
      title: input.title.trim(),
      excerpt: input.excerpt.trim(),
      cover: input.cover || categoryCover(input.category),
      publishedAt: input.publishedAt || now,
      updatedAt: now,
    },
  }
}

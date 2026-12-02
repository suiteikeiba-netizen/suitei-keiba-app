import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { BLOG_SEED } from "@/lib/blog-seed"
import { CATEGORIES, type BlogBlock, type BlogPost, type CategoryId } from "@/lib/blog-content"

function anonClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

export function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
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
    cover: String(row.cover ?? ""),
    body: asBlocks(row.body),
    status: row.status === "draft" ? "draft" : "published",
    publishedAt: row.published_at ? String(row.published_at) : new Date().toISOString(),
    updatedAt: row.updated_at ? String(row.updated_at) : new Date().toISOString(),
  }
}

async function readTable(client: SupabaseClient, publishedOnly: boolean) {
  const query = client.from("blog_posts").select("*")
  const { data, error } = publishedOnly ? await query.eq("status", "published") : await query
  if (error) return null
  return (data ?? []).map((row) => mapRow(row as Record<string, unknown>)).filter((post): post is BlogPost => post !== null)
}

function merge(stored: BlogPost[] | null) {
  const posts = new Map<string, BlogPost>()
  for (const post of stored ?? []) posts.set(post.slug, post)
  for (const post of BLOG_SEED) {
    if (!posts.has(post.slug)) posts.set(post.slug, post)
  }
  return [...posts.values()].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
}

export async function listPublishedPosts() {
  const client = anonClient()
  if (!client) return BLOG_SEED.filter((post) => post.status === "published")
  const stored = await readTable(client, true)
  return merge(stored).filter((post) => post.status === "published")
}

export async function listAllPosts() {
  const client = serviceClient() ?? anonClient()
  if (!client) return BLOG_SEED
  const stored = await readTable(client, !serviceClient())
  return merge(stored)
}

export async function getPublishedPost(slug: string) {
  const posts = await listPublishedPosts()
  return posts.find((post) => post.slug === slug) ?? null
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

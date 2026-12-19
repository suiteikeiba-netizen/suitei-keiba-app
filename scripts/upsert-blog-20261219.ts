import { createClient } from "@supabase/supabase-js"
import { config } from "dotenv"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { BLOG_POSTS_20261219 } from "../src/lib/blog-seed-20261219"
import { cleanEnvValue } from "../src/lib/supabase"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
config({ path: resolve(root, ".env.local") })

async function main() {
  const url = cleanEnvValue(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "")
  const key = cleanEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "")
  if (!url || !key) {
    console.error("接続情報が不足しています。")
    process.exit(1)
  }
  const client = createClient(url, key)
  for (const post of BLOG_POSTS_20261219) {
    const row = {
      slug: post.slug,
      title: post.title,
      excerpt: post.excerpt,
      category: post.category,
      cover: post.cover,
      body: post.body,
      status: post.status,
      published_at: post.publishedAt,
      updated_at: new Date().toISOString(),
    }
    const { error } = await client.from("blog_posts").upsert(row)
    if (error) {
      console.error(post.slug, error.message)
      process.exit(1)
    }
    console.log("ok", post.category, post.slug)
  }
  console.log("done", BLOG_POSTS_20261219.length)
}

main()
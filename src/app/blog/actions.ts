"use server"

import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { revalidatePath, updateTag } from "next/cache"
import { adminCookieValue, BLOG_ADMIN_COOKIE, isAdmin, passwordMatches } from "@/lib/blog-auth"
import { blogWriteClient, normalizePost, toRow } from "@/lib/blog"
import { supabaseFailureDetail } from "@/lib/supabase"
import type { BlogPost } from "@/lib/blog-content"

function cookieSecure() {
  if (process.env.SUITEI_EDGE_HOST === "cloudflare") return true
  if (process.env.VERCEL) return true
  return process.env.NODE_ENV === "production"
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: cookieSecure(),
    path: "/",
    maxAge: 60 * 60 * 24 * 14,
  }
}

export async function login(formData: FormData) {
  const password = String(formData.get("password") ?? "")
  if (!passwordMatches(password)) redirect("/blog/admin?e=1")
  const jar = await cookies()
  jar.set(BLOG_ADMIN_COOKIE, adminCookieValue(), cookieOptions())
  redirect("/blog/admin")
}

export async function logout() {
  const jar = await cookies()
  jar.delete(BLOG_ADMIN_COOKIE)
  redirect("/blog/admin")
}

function refreshBlog(slug: string) {
  updateTag("blog-posts")
  updateTag(`blog-post-${slug}`)
  revalidatePath("/blog")
  revalidatePath(`/blog/${slug}`)
  revalidatePath("/blog/admin")
}

function tableMessage(message: string) {
  if (/blog_posts|schema cache|does not exist|PGRST205/i.test(message)) {
    return "blog_posts テーブルがありません。SupabaseのSQL Editorで supabase/blog.sql を実行してください。"
  }
  return message
}

export async function savePost(input: BlogPost): Promise<{ ok: boolean; message: string }> {
  if (!(await isAdmin())) return { ok: false, message: "ログインが必要です。" }
  const normalized = normalizePost(input)
  if ("error" in normalized) return { ok: false, message: normalized.error }
  const client = blogWriteClient()
  if (!client) return { ok: false, message: `Supabaseの接続情報がありません。${supabaseFailureDetail()}` }
  try {
    const { error } = await client.from("blog_posts").upsert(toRow(normalized.post))
    if (error) return { ok: false, message: tableMessage(`${error.message} / ${supabaseFailureDetail(error)}`) }
  } catch (error) {
    const message = error instanceof Error ? error.message : "公開に失敗しました。"
    return { ok: false, message: tableMessage(`${message} / ${supabaseFailureDetail(error)}`) }
  }
  refreshBlog(normalized.post.slug)
  return { ok: true, message: normalized.post.status === "published" ? "公開しました。" : "下書きを保存しました。" }
}

export async function deletePost(slug: string): Promise<{ ok: boolean; message: string }> {
  if (!(await isAdmin())) return { ok: false, message: "ログインが必要です。" }
  const client = blogWriteClient()
  if (!client) return { ok: false, message: `Supabaseの接続情報がありません。${supabaseFailureDetail()}` }
  try {
    const { error } = await client.from("blog_posts").delete().eq("slug", slug)
    if (error) return { ok: false, message: tableMessage(`${error.message} / ${supabaseFailureDetail(error)}`) }
  } catch (error) {
    const message = error instanceof Error ? error.message : "削除に失敗しました。"
    return { ok: false, message: tableMessage(`${message} / ${supabaseFailureDetail(error)}`) }
  }
  refreshBlog(slug)
  return { ok: true, message: "削除しました。" }
}

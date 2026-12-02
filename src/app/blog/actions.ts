"use server"

import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import { adminCookieValue, adminPassword, BLOG_ADMIN_COOKIE, isAdmin, passwordMatches } from "@/lib/blog-auth"
import { normalizePost, serviceClient, toRow } from "@/lib/blog"
import type { BlogPost } from "@/lib/blog-content"

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 14,
  }
}

export async function login(formData: FormData) {
  if (!adminPassword()) redirect("/blog/admin?e=missing")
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
  const client = serviceClient()
  if (!client) return { ok: false, message: "サーバーに SUPABASE_SERVICE_ROLE_KEY がありません。" }
  const { error } = await client.from("blog_posts").upsert(toRow(normalized.post))
  if (error) return { ok: false, message: tableMessage(error.message) }
  revalidatePath("/blog")
  revalidatePath(`/blog/${normalized.post.slug}`)
  revalidatePath("/blog/admin")
  return { ok: true, message: normalized.post.status === "published" ? "公開しました。" : "下書きを保存しました。" }
}

export async function deletePost(slug: string): Promise<{ ok: boolean; message: string }> {
  if (!(await isAdmin())) return { ok: false, message: "ログインが必要です。" }
  const client = serviceClient()
  if (!client) return { ok: false, message: "サーバーに SUPABASE_SERVICE_ROLE_KEY がありません。" }
  const { error } = await client.from("blog_posts").delete().eq("slug", slug)
  if (error) return { ok: false, message: tableMessage(error.message) }
  revalidatePath("/blog")
  revalidatePath(`/blog/${slug}`)
  revalidatePath("/blog/admin")
  return { ok: true, message: "削除しました。" }
}

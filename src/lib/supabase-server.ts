import "server-only"
import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { Agent, fetch as undiciFetch, type RequestInit as UndiciRequestInit } from "undici"
import { supabaseEnv, supabaseProjectUrl } from "@/lib/supabase"

// 本番の Next が差し替える fetch は、Vercel から Supabase へ繋ぐときに
// TypeError: fetch failed になる。Node の fetch を IPv4 指定でそのまま使う。
const dispatcher = new Agent({ connect: { family: 4 } })

export function supabaseServerFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = undiciFetch(input as Parameters<typeof undiciFetch>[0], {
    ...(init as UndiciRequestInit | undefined),
    dispatcher,
  })
  return request as unknown as Promise<Response>
}

export function createServerSupabaseClient(key: string) {
  const url = supabaseProjectUrl()
  const cleaned = key.replace(/^\uFEFF/, "").trim().replace(/^['"]+|['"]+$/g, "")
  if (!url || !cleaned) return null
  return createClient(url, cleaned, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: supabaseServerFetch },
  })
}

let client: SupabaseClient | null = null

export function createServerSupabase() {
  if (client) return client
  const key = supabaseEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") || supabaseEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
  const created = createServerSupabaseClient(key)
  if (!created) throw new Error("Supabaseの接続情報がありません。")
  client = created
  return client
}

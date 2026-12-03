import { createClient, type SupabaseClient } from "@supabase/supabase-js"

let client: SupabaseClient | null = null

/** 環境変数の前後の空白・引用符・末尾スラッシュを除く。Vercel に貼った値でも URL が壊れないようにする。 */
export function supabaseEnv(name: string) {
  return (process.env[name] ?? "").replace(/^\uFEFF/, "").trim().replace(/^['"]+|['"]+$/g, "")
}

export function supabaseProjectUrl() {
  return supabaseEnv("NEXT_PUBLIC_SUPABASE_URL").replace(/\/+$/, "")
}

export function createSupabase() {
  if (client) return client
  const url = supabaseProjectUrl()
  const key = supabaseEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
  if (!url || !key) {
    throw new Error("Supabaseの接続情報がありません。")
  }
  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return client
}

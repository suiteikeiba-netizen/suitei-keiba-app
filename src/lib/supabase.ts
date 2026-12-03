import { createClient, type SupabaseClient } from "@supabase/supabase-js"

let client: SupabaseClient | null = null

const SUPABASE_ENV_NAMES = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const

/** 環境変数の前後の空白・引用符を除く。Vercel に貼った値でも URL が壊れないようにする。 */
export function cleanEnvValue(value: string) {
  return value.replace(/^\uFEFF/, "").trim().replace(/^["']|["']$/g, "")
}

export function supabaseEnv(name: string) {
  return cleanEnvValue(process.env[name] ?? "")
}

function causeDetail(error: unknown): string {
  if (!error || typeof error !== "object" || !("cause" in error)) return ""
  const cause = (error as { cause?: unknown }).cause
  if (!cause) return ""
  if (cause instanceof Error) {
    const code = "code" in cause && cause.code ? ` code=${String(cause.code)}` : ""
    const nested = causeDetail(cause)
    return `${cause.message}${code}${nested ? ` / cause: ${nested}` : ""}`
  }
  return typeof cause === "string" ? cause : ""
}

/** 接続失敗時に、未設定の変数名・ホスト名・cause を秘密値なしで返す。 */
export function supabaseFailureDetail(error?: unknown) {
  const missing = SUPABASE_ENV_NAMES.filter((name) => supabaseEnv(name) === "")
  const url = supabaseProjectUrl()
  let host = "未設定"
  if (url) {
    try {
      host = new URL(url).host
    } catch {
      host = "URLとして解釈できません"
    }
  }
  return `未設定: ${missing.length ? missing.join(", ") : "なし"} / 接続先ホスト: ${host} / cause: ${causeDetail(error) || "なし"}`
}

export function supabaseProjectUrl() {
  return supabaseEnv("NEXT_PUBLIC_SUPABASE_URL").replace(/\/+$/, "")
}

export function createSupabase() {
  if (client) return client
  const url = supabaseProjectUrl()
  const key = supabaseEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
  if (!url || !key) {
    throw new Error(`Supabaseの接続情報がありません。${supabaseFailureDetail()}`)
  }
  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return client
}

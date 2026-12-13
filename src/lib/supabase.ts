import { createClient, type SupabaseClient } from "@supabase/supabase-js"

let client: SupabaseClient | null = null

/** 環境変数の前後の空白・引用符を除く。Vercel に貼った値でも URL が壊れないようにする。 */
export function cleanEnvValue(value: string) {
  return value.replace(/^\uFEFF/, "").trim().replace(/^["']|["']$/g, "")
}

// ブラウザへ渡るのは NEXT_PUBLIC_ だけ。process.env[変数] の動的参照は
// ビルド時に埋め込まれず、クライアント側では URL もキーも空になる。
const PUBLIC_SUPABASE_ENV = {
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
}

export function supabaseEnv(name: string) {
  const known = name in PUBLIC_SUPABASE_ENV ? PUBLIC_SUPABASE_ENV[name as keyof typeof PUBLIC_SUPABASE_ENV] : process.env[name]
  return cleanEnvValue(known ?? "")
}

function field(error: object, key: string) {
  const value = (error as Record<string, unknown>)[key]
  return typeof value === "string" && value ? value : ""
}

/** fetch が投げたオブジェクトの name, message, stack, cause を落とさず文字列にする。 */
export function describeError(error: unknown, depth = 0): string {
  if (depth > 4 || error == null) return ""
  if (typeof error === "string") return error
  if (typeof error !== "object") return String(error)
  const parts = [
    field(error, "name") && `name: ${field(error, "name")}`,
    field(error, "message") && `message: ${field(error, "message")}`,
    field(error, "code") && `code: ${field(error, "code")}`,
    field(error, "details") && `details: ${field(error, "details")}`,
    field(error, "hint") && `hint: ${field(error, "hint")}`,
    field(error, "stack") && `stack: ${field(error, "stack")}`,
  ].filter(Boolean)
  if ("cause" in error && error.cause) parts.push(`cause: { ${describeError(error.cause, depth + 1)} }`)
  return parts.join(" / ")
}

/** 読み取りに必要な変数が空のときだけ名前を返す。任意の ANON_KEY は数えない。 */
export function supabaseFailureDetail(error?: unknown) {
  const missing: string[] = []
  if (!supabaseEnv("NEXT_PUBLIC_SUPABASE_URL")) missing.push("NEXT_PUBLIC_SUPABASE_URL")
  if (!supabaseEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") && !supabaseEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY")) {
    missing.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
  }
  const url = supabaseProjectUrl()
  let host = "未設定"
  if (url) {
    try {
      host = new URL(url).host
    } catch {
      host = "URLとして解釈できません"
    }
  }
  return `未設定の必須変数: ${missing.length ? missing.join(", ") : "なし"} / 接続先ホスト: ${host} / ${describeError(error) || "name: なし / message: なし / stack: なし / cause: なし"}`
}

export function supabaseProjectUrl() {
  return supabaseEnv("NEXT_PUBLIC_SUPABASE_URL").replace(/\/+$/, "")
}

export function createSupabase() {
  if (client) return client
  const url = supabaseProjectUrl()
  const key = supabaseEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") || supabaseEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY")
  if (!url || !key) {
    throw new Error(`Supabaseの接続情報がありません。${supabaseFailureDetail()}`)
  }
  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return client
}

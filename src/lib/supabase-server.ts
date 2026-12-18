import "server-only"
import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { Agent, fetch as undiciFetch, type RequestInit as UndiciRequestInit } from "undici"
import { cleanEnvValue, describeError, supabaseEnv, supabaseFailureDetail, supabaseProjectUrl } from "@/lib/supabase"

// 本番の Next が差し替える fetch は、Vercel から Supabase へ繋ぐときに
// TypeError: fetch failed になる。Node の fetch を IPv4 指定でそのまま使う。
// 既定のヘッダ待ちは 300 秒。ビルド中の use cache は 50 秒で打ち切られデプロイが失敗する。
const SUPABASE_FETCH_TIMEOUT_MS = 25_000

const dispatcher = new Agent({
  connect: { family: 4 },
  connectTimeout: 12_000,
  headersTimeout: SUPABASE_FETCH_TIMEOUT_MS,
  bodyTimeout: SUPABASE_FETCH_TIMEOUT_MS,
})

export async function supabaseServerFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const timeout = AbortSignal.timeout(SUPABASE_FETCH_TIMEOUT_MS)
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout
  try {
    const request = await undiciFetch(input as Parameters<typeof undiciFetch>[0], {
      ...(init as UndiciRequestInit | undefined),
      dispatcher,
      signal,
    })
    return request as unknown as Response
  } catch (error) {
    const wrapped = new Error(describeError(error) || "fetch failed")
    wrapped.name = error instanceof Error ? error.name : "FetchError"
    wrapped.cause = error
    throw wrapped
  }
}

export function createServerSupabaseClient(key: string) {
  const url = supabaseProjectUrl()
  const cleaned = cleanEnvValue(key)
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
  if (!created) throw new Error(`Supabaseの接続情報がありません。${supabaseFailureDetail()}`)
  client = created
  return client
}

import "server-only"
import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import type { RequestInit as UndiciRequestInit } from "undici"
import { cleanEnvValue, describeError, supabaseEnv, supabaseFailureDetail, supabaseProjectUrl } from "@/lib/supabase"

// 従来の公開サーバー（Vercel）から保存場所へ繋ぐときだけ、IPv4 固定の通信層を使う。
// 新月額5ドルの Edge 公開では標準の fetch を使う（専用通信層は初期化時に落ちるため）。
const SUPABASE_FETCH_TIMEOUT_MS = 25_000

function isCloudflareWorkersHost(): boolean {
  return cleanEnvValue(process.env.SUITEI_EDGE_HOST ?? "") === "cloudflare"
}

function requestAbortSignal(init?: RequestInit): AbortSignal {
  const timeout = AbortSignal.timeout(SUPABASE_FETCH_TIMEOUT_MS)
  const incoming = init?.signal
  if (!incoming) return timeout
  if (typeof AbortSignal.any === "function") return AbortSignal.any([incoming, timeout])
  return timeout
}

type UndiciAgent = import("undici").Agent
type UndiciFetch = typeof import("undici").fetch

let undiciAgent: UndiciAgent | null | undefined
let undiciFetchImpl: UndiciFetch | null | undefined

function loadUndici(): { agent: UndiciAgent; fetch: UndiciFetch } | null {
  if (isCloudflareWorkersHost()) return null
  if (undiciAgent && undiciFetchImpl) return { agent: undiciAgent, fetch: undiciFetchImpl }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const undici = require("undici") as typeof import("undici")
    undiciAgent = new undici.Agent({
      connect: { family: 4 },
      connectTimeout: 12_000,
      headersTimeout: SUPABASE_FETCH_TIMEOUT_MS,
      bodyTimeout: SUPABASE_FETCH_TIMEOUT_MS,
    })
    undiciFetchImpl = undici.fetch
    return { agent: undiciAgent, fetch: undiciFetchImpl }
  } catch {
    undiciAgent = null
    undiciFetchImpl = null
    return null
  }
}

export async function supabaseServerFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const signal = requestAbortSignal(init)
  const undici = loadUndici()
  try {
    if (!undici) {
      return fetch(input, { ...init, signal })
    }
    const request = await undici.fetch(input as Parameters<UndiciFetch>[0], {
      ...(init as UndiciRequestInit | undefined),
      dispatcher: undici.agent,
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
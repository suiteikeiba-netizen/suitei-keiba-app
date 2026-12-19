import { timingSafeEqual } from "node:crypto"
import { connection } from "next/server"
import { configuredPassword } from "@/lib/blog-auth"
import { createServerSupabaseClient } from "@/lib/supabase-server"
import { supabaseEnv } from "@/lib/supabase"

export const maxDuration = 300

const CACHE_NO_STORE = "private, no-store"

type SyncBody = {
  models?: Record<string, unknown>[]
  races: Record<string, unknown>[]
  horses: Record<string, unknown>[]
  skipModels?: boolean
}

function authorized(request: Request): boolean {
  const expected = configuredPassword()
  if (!expected) return false
  const header = (request.headers.get("x-warmup-key") ?? "").trim()
  const left = Buffer.from(header)
  const right = Buffer.from(expected)
  if (left.length === 0 || left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

async function upsertTable(
  label: string,
  table: "ai_model_runs" | "ai_race_predictions" | "ai_horse_predictions",
  rows: Record<string, unknown>[],
  onConflict: string,
  chunkSize: number
): Promise<number> {
  const key = supabaseEnv("SUPABASE_SERVICE_ROLE_KEY")
  const client = createServerSupabaseClient(key)
  if (!client) throw new Error("SUPABASE_SERVICE_ROLE_KEY が設定されていません")
  let done = 0
  for (let index = 0; index < rows.length; index += chunkSize) {
    const chunk = rows.slice(index, index + chunkSize)
    const { error } = await client.from(table).upsert(chunk, { onConflict })
    if (error) throw new Error(`${label}: ${error.message}`)
    done += chunk.length
  }
  return done
}

export async function POST(request: Request) {
  await connection()
  if (!authorized(request)) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": CACHE_NO_STORE } })
  }

  let body: SyncBody
  try {
    body = (await request.json()) as SyncBody
  } catch {
    return Response.json({ error: "bad-json" }, { status: 400, headers: { "Cache-Control": CACHE_NO_STORE } })
  }

  if (!Array.isArray(body.races) || !Array.isArray(body.horses)) {
    return Response.json({ error: "bad-body" }, { status: 400, headers: { "Cache-Control": CACHE_NO_STORE } })
  }

  const result: Record<string, number | string> = {}
  try {
    if (!body.skipModels && Array.isArray(body.models) && body.models.length > 0) {
      result.ai_model_runs = await upsertTable("ai_model_runs", "ai_model_runs", body.models, "model_version", 50)
    } else {
      result.ai_model_runs = "skipped"
    }
    result.ai_race_predictions = await upsertTable(
      "ai_race_predictions",
      "ai_race_predictions",
      body.races,
      "race_id",
      36
    )
    result.ai_horse_predictions = await upsertTable(
      "ai_horse_predictions",
      "ai_horse_predictions",
      body.horses,
      "id",
      100
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : "sync-failed"
    return Response.json({ error: message, partial: result }, { status: 502, headers: { "Cache-Control": CACHE_NO_STORE } })
  }

  return Response.json({ ok: true, counts: result }, { headers: { "Cache-Control": CACHE_NO_STORE } })
}
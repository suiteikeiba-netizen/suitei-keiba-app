/**
 * Supabase に supabase/apply_board_indexes_bundle.sql を適用する。
 * 要: .env.local に SUPABASE_DB_PASSWORD または DATABASE_URL（Postgres 直結）
 * 例: DATABASE_URL=postgresql://postgres.[ref]:[password]@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres
 */
import { readFileSync, existsSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..")

function readEnv(name: string): string {
  const envPath = resolve(root, ".env.local")
  if (existsSync(envPath)) {
    const line = readFileSync(envPath, "utf8")
      .split(/\r?\n/)
      .find((item) => item.startsWith(`${name}=`))
    if (line) {
      return line
        .slice(name.length + 1)
        .trim()
        .replace(/^["']|["']$/g, "")
    }
  }
  return process.env[name]?.trim() ?? ""
}

function connectionString(): string {
  const direct = readEnv("DATABASE_URL")
  if (direct) return direct
  const password = readEnv("SUPABASE_DB_PASSWORD")
  const url = readEnv("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "")
  const ref = /^https:\/\/([^.]+)\./.exec(url)?.[1] ?? ""
  const region = readEnv("SUPABASE_DB_REGION") || "ap-northeast-1"
  if (!password || !ref) {
    throw new Error(
      "DATABASE_URL または SUPABASE_DB_PASSWORD（＋ NEXT_PUBLIC_SUPABASE_URL）が .env.local にありません。SQL Editor で apply_board_indexes_bundle.sql を実行してください。"
    )
  }
  return `postgresql://postgres.${ref}:${encodeURIComponent(password)}@aws-0-${region}.pooler.supabase.com:6543/postgres`
}

async function main() {
  const sql = readFileSync(resolve(root, "supabase/apply_board_indexes_bundle.sql"), "utf8")
  const { default: pg } = await import("pg")
  const client = new pg.Client({ connectionString: connectionString(), connectionTimeoutMillis: 15_000 })
  await client.connect()
  try {
    await client.query(sql)
    console.log("apply_supabase_indexes: インデックス一括適用完了")
  } finally {
    await client.end()
  }
}

main().catch((error) => {
  console.error("apply_supabase_indexes:", error instanceof Error ? error.message : error)
  process.exit(1)
})
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(fileURLToPath(new URL(".", import.meta.url)), "..")
const CARD_LIVE_CACHE_VERSION = "10"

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

function siteUrl(): string {
  const explicit =
    process.env.WARMUP_SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    readEnv("WARMUP_SITE_URL") ||
    readEnv("NEXT_PUBLIC_SITE_URL")
  if (explicit) return explicit.replace(/\/$/, "")
  const vercel = readEnv("VERCEL_URL")
  if (vercel) return `https://${vercel.replace(/\/$/, "")}`
  return "https://suitei-keiba.jp"
}

async function warmGet(path: string, timeoutMs: number): Promise<{ status: number; ms: number }> {
  const site = siteUrl()
  const started = performance.now()
  const response = await fetch(`${site}${path}`, {
    headers: { Accept: "application/json", "User-Agent": "suitei-post-deploy-warmup/1.0" },
    signal: AbortSignal.timeout(timeoutMs),
  })
  await response.arrayBuffer().catch(() => null)
  return { status: response.status, ms: Math.round(performance.now() - started) }
}

async function main() {
  if (process.env.SKIP_POST_DEPLOY_WARMUP === "1") {
    console.log("post-deploy-warmup: スキップ指定のため省略")
    return
  }
  const site = siteUrl()
  if (!site) {
    console.log("post-deploy-warmup: サイトURL未設定のためスキップ")
    return
  }
  const lv = `lv=${CARD_LIVE_CACHE_VERSION}`
  const boardPath = `/api/card?part=board&${lv}`
  let raceId = ""
  try {
    const started = performance.now()
    const res = await fetch(`${site}${boardPath}`, {
      headers: { Accept: "application/json", "User-Agent": "suitei-post-deploy-warmup/1.0" },
      signal: AbortSignal.timeout(120_000),
    })
    const boardMs = Math.round(performance.now() - started)
    const body = (await res.json()) as { races?: { id?: string }[] }
    raceId = body.races?.find((race) => typeof race.id === "string" && race.id.includes("|"))?.id ?? ""
    console.log(`post-deploy-warmup: board status=${res.status} (${boardMs}ms)`)
  } catch (error) {
    console.warn("post-deploy-warmup: board 失敗", error instanceof Error ? error.message : error)
  }
  if (raceId) {
    const encoded = encodeURIComponent(raceId)
    const path = `/api/card?part=race&race=${encoded}&fast=1&${lv}`
    const started = performance.now()
    const res = await fetch(`${site}${path}`, {
      headers: { Accept: "application/json", "User-Agent": "suitei-post-deploy-warmup/1.0" },
      signal: AbortSignal.timeout(45_000),
    })
    const fastMs = Math.round(performance.now() - started)
    const body = (await res.json().catch(() => null)) as {
      statBoard?: { baseline?: { value?: number | null; source?: string } }
      partial?: boolean
    } | null
    const baseline = body?.statBoard?.baseline
    const statReady =
      baseline?.source === "skipped" ||
      (baseline?.value !== null && baseline?.value !== undefined && Number.isFinite(baseline.value))
    const complete = Boolean(body && statReady && body.partial !== true)
    console.log(
      `post-deploy-warmup: 出走表1レース status=${res.status} (${fastMs}ms) id=${raceId} 全項目一発=${complete ? "OK" : "未完"}`
    )
  }

  await warmGet(`/api/card?part=spotlight&${lv}`, 45_000).catch(() => null)
}

main().catch((error) => {
  console.warn("post-deploy-warmup: 警告のみ（ビルドは継続）", error instanceof Error ? error.message : error)
})
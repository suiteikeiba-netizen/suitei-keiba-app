import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { adminCookieValue, configuredPassword, passwordMatches } from "../src/lib/blog-auth"

const root = resolve(import.meta.dirname, "..")
const envPath = resolve(root, ".env.local")

function readEnv(name: string): string {
  if (!existsSync(envPath)) return ""
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith(`${name}=`)) continue
    return trimmed.slice(name.length + 1).trim().replace(/^["']|["']$/g, "")
  }
  return ""
}

const fromFile = readEnv("BLOG_ADMIN_PASSWORD")
process.env.BLOG_ADMIN_PASSWORD = process.env.BLOG_ADMIN_PASSWORD || fromFile

const secret = configuredPassword()
if (!secret) {
  console.error("verify_blog_auth: BLOG_ADMIN_PASSWORD が未設定です。")
  process.exit(1)
}
if (!passwordMatches(secret)) {
  console.error("verify_blog_auth: パスワード照合に失敗しました。")
  process.exit(1)
}
const token = adminCookieValue()
if (!token || token.length < 32) {
  console.error("verify_blog_auth: 管理用クッキー値の生成に失敗しました。")
  process.exit(1)
}
console.log("verify_blog_auth: OK（ログイン用秘密設定と署名が一致）")
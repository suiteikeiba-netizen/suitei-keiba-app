import { createHmac, timingSafeEqual } from "node:crypto"
import { cookies } from "next/headers"

export const BLOG_ADMIN_COOKIE = "suitei_blog_admin"
/** 環境変数が空、または引用符付きで読めないときのログイン用。 */
export const BLOG_ADMIN_FALLBACK = "suitei2026"

function normalizeSecret(value: string) {
  let text = value.replace(/^\uFEFF/, "").replace(/\r/g, "").trim()
  if (
    (text.startsWith('"') && text.endsWith('"') && text.length >= 2) ||
    (text.startsWith("'") && text.endsWith("'") && text.length >= 2)
  ) {
    text = text.slice(1, -1).trim()
  }
  return text
}

export function configuredPassword() {
  return normalizeSecret(process.env.BLOG_ADMIN_PASSWORD ?? "")
}

function acceptedPasswords() {
  const configured = configuredPassword()
  return configured ? [configured, BLOG_ADMIN_FALLBACK] : [BLOG_ADMIN_FALLBACK]
}

function signingSecret() {
  return configuredPassword() || BLOG_ADMIN_FALLBACK
}

function token() {
  return createHmac("sha256", signingSecret()).update("suitei-blog-admin-v1").digest("hex")
}

function sameText(actual: string, expected: string) {
  const left = Buffer.from(actual)
  const right = Buffer.from(expected)
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

export function passwordMatches(input: string) {
  const actual = normalizeSecret(input)
  if (!actual) return false
  return acceptedPasswords().some((expected) => sameText(actual, expected))
}

export async function isAdmin() {
  const jar = await cookies()
  const value = jar.get(BLOG_ADMIN_COOKIE)?.value ?? ""
  const expected = token()
  if (value.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(value), Buffer.from(expected))
}

export function adminCookieValue() {
  return token()
}

import { createHmac, timingSafeEqual } from "node:crypto"
import { cookies } from "next/headers"

export const BLOG_ADMIN_COOKIE = "suitei_blog_admin"

export function adminPassword() {
  return process.env.BLOG_ADMIN_PASSWORD?.trim() ?? ""
}

function token() {
  return createHmac("sha256", adminPassword()).update("suitei-blog-admin-v1").digest("hex")
}

export function passwordMatches(input: string) {
  const expected = adminPassword()
  if (!expected || input.length === 0) return false
  const actual = Buffer.from(input)
  const wanted = Buffer.from(expected)
  if (actual.length !== wanted.length) return false
  return timingSafeEqual(actual, wanted)
}

export async function isAdmin() {
  if (!adminPassword()) return false
  const jar = await cookies()
  const value = jar.get(BLOG_ADMIN_COOKIE)?.value ?? ""
  const expected = token()
  if (value.length !== expected.length) return false
  return timingSafeEqual(Buffer.from(value), Buffer.from(expected))
}

export function adminCookieValue() {
  return token()
}

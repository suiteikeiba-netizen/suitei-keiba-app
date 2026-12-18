import { connection } from "next/server"
import { loadCareerTable } from "@/lib/career-table-load"

export const maxDuration = 30

const CACHE_CONTROL = "public, s-maxage=3600, stale-while-revalidate=86400"

function safeHorseName(value: string | null) {
  const name = (value ?? "").normalize("NFKC").trim()
  if (!name || name.length > 40) return ""
  if (/[\u0000-\u001f%]/.test(name)) return ""
  return name
}

function safeThrough(value: string | null) {
  const text = (value ?? "").trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : ""
}

export async function GET(request: Request) {
  await connection()
  const url = new URL(request.url)
  const name = safeHorseName(url.searchParams.get("name"))
  if (!name) {
    return Response.json({ error: "馬名を指定してください。" }, { status: 400, headers: { "Cache-Control": "no-store" } })
  }
  const through = safeThrough(url.searchParams.get("through"))
  try {
    const starts = await loadCareerTable(name, through)
    return Response.json({ horse: name, count: starts.length, starts }, { headers: { "Cache-Control": CACHE_CONTROL } })
  } catch (error) {
    const message = error instanceof Error ? error.message : "成績表を取得できませんでした。"
    return Response.json({ error: message }, { status: 500, headers: { "Cache-Control": "no-store" } })
  }
}

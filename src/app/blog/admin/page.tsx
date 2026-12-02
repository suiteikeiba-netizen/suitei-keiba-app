import { Suspense } from "react"
import type { Metadata } from "next"
import { BlogAdmin } from "@/components/blog-admin"
import { BlogChrome } from "@/components/blog-chrome"
import { login } from "@/app/blog/actions"
import { isAdmin } from "@/lib/blog-auth"
import { listAllPosts } from "@/lib/blog"

export const metadata: Metadata = {
  title: "ブログ管理 | 翠蹄",
  robots: { index: false, follow: false },
}

export default function AdminPage({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  return (
    <BlogChrome>
      <Suspense fallback={<p className="px-4 py-10 text-center text-sm text-[#64748B]">管理画面を開いています</p>}>
        <Gate searchParams={searchParams} />
      </Suspense>
    </BlogChrome>
  )
}

async function Gate({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const authed = await isAdmin()
  if (!authed) {
    const { e } = await searchParams
    const notice =
      e === "missing"
        ? "サーバーの環境変数 BLOG_ADMIN_PASSWORD を設定してください。"
        : e === "1"
          ? "パスワードが違います。"
          : ""
    return (
      <form action={login} className="mx-auto w-full max-w-md px-4 py-10">
        <h1 className="font-heading text-2xl font-bold text-[#0B281E]">記事の管理</h1>
        <p className="mt-2 text-sm leading-6 text-[#1E293B]">スマホからも、パスワードで記事の作成と編集ができます。</p>
        <label className="mt-4 block text-xs font-bold text-[#14532D]">
          パスワード
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            className="mt-1 min-h-12 w-full rounded-xl border border-[#0B281E]/15 bg-white px-3 text-base"
          />
        </label>
        {notice ? <p className="mt-3 text-sm font-bold text-red-700">{notice}</p> : null}
        <button type="submit" className="mt-4 min-h-12 w-full rounded-xl bg-[#14532D] text-sm font-bold text-white">
          ログイン
        </button>
      </form>
    )
  }
  const posts = await listAllPosts()
  return <BlogAdmin posts={posts} />
}

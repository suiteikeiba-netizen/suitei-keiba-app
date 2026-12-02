"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { CATEGORIES, categoryOf, formatBlogDate, PROFILE_SRC, type BlogPost, type CategoryId } from "@/lib/blog-content"
import { cn } from "@/lib/utils"

export function BlogCatalog({ posts }: { posts: BlogPost[] }) {
  const [category, setCategory] = useState<CategoryId | "all">("all")
  const visible = useMemo(
    () => (category === "all" ? posts : posts.filter((post) => post.category === category)),
    [posts, category]
  )

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
      <section className="flex items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-[#0B281E]/10">
        <img src={PROFILE_SRC} alt="" className="size-16 rounded-full bg-[#F9FBFA] ring-2 ring-[#D4AF37]" />
        <div>
          <p className="text-sm font-bold text-[#0B281E]">サイト管理人</p>
          <p className="mt-1 text-sm leading-6 text-[#1E293B]">翠蹄の数字の見方と、レース後の振り返りを書いています。</p>
        </div>
      </section>

      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {CATEGORIES.map((item) => {
          const selected = category === item.id
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={selected}
              onClick={() => setCategory(selected ? "all" : item.id)}
              className={cn("overflow-hidden rounded-2xl bg-white text-left shadow-sm ring-2", selected ? "ring-[#D4AF37]" : "ring-transparent")}
            >
              <img src={item.cover} alt="" className="aspect-[16/10] w-full object-cover" />
              <span className="block px-2.5 py-2 text-xs font-bold" style={{ color: item.color }}>
                {item.label}
              </span>
            </button>
          )
        })}
      </div>

      <div className="mt-6 space-y-3">
        {visible.length === 0 ? <p className="py-10 text-center text-sm text-[#64748B]">このカテゴリーの記事はまだありません。</p> : null}
        {visible.map((post) => {
          const item = categoryOf(post.category)
          return (
            <Link key={post.slug} href={`/blog/${post.slug}`} className="flex gap-3 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-[#0B281E]/10">
              <img src={post.cover || item.cover} alt="" className="h-20 w-28 shrink-0 rounded-xl object-cover sm:h-24 sm:w-36" />
              <span className="min-w-0">
                <span className="text-[11px] font-bold" style={{ color: item.color }}>
                  {item.label}
                </span>
                <span className="mt-1 block text-sm leading-snug font-bold text-[#0B281E]">{post.title}</span>
                <span className="mt-1 block text-[11px] text-[#64748B]">{formatBlogDate(post.publishedAt)}</span>
              </span>
            </Link>
          )
        })}
      </div>
    </div>
  )
}

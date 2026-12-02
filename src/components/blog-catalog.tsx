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
      <section className="flex items-start gap-3 rounded-2xl bg-white px-4 py-4 shadow-sm ring-1 ring-[#0B281E]/10 sm:gap-4">
        <div className="shrink-0 rounded-full bg-[#D4AF37] p-[3px]">
          <div className="rounded-full bg-[#14532D] p-[3px]">
            <img
              src={PROFILE_SRC}
              alt="サイト管理人"
              className="size-[76px] rounded-full bg-white object-cover object-[center_18%] sm:size-24"
            />
          </div>
        </div>
        <div className="min-w-0">
          <p className="text-sm font-bold text-[#0B281E]">サイト管理人</p>
          <p className="mt-1 inline-flex rounded-full bg-[#0B281E] px-2 py-0.5 text-[10px] font-bold tracking-wide text-[#D4AF37]">
            SITE ADMIN / データ分析担当
          </p>
          <p className="mt-2 text-sm leading-7 text-[#1E293B]">
            競馬データラボ『翠蹄（SUITEI TURF LAB）』の管理人です。感覚や印象だけに頼らず、過去5年〜重賞10年のJRA公式データ（PCI・スピード指数・回収率）をもとに『本当に期待値のある馬』を探求しています。助手たちと一緒に、データの見方や重賞の狙い目を分かりやすくお届けします！
          </p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {["#JRAデータ分析", "#回収率重視", "#重賞攻略", "#レース回顧"].map((tag) => (
              <li key={tag} className="rounded-full bg-[#F3E2A8]/70 px-2 py-0.5 text-[11px] font-bold text-[#14532D]">
                {tag}
              </li>
            ))}
          </ul>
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

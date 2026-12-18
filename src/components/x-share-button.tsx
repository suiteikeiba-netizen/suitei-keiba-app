"use client"

import { useCallback, useState } from "react"
import { blogPostUrl, blogTweetHref } from "@/lib/blog-share"

function XLogo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 shrink-0 fill-current">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.744l7.727-8.835L1.254 2.25H8.08l4.253 5.622L18.244 2.25zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  )
}

function resolveBlogPostFullUrl(slug: string) {
  const path = blogPostUrl(slug)
  if (/^https?:\/\//i.test(path)) return path
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`
  }
  return path
}

async function copyBlogPostUrl(slug: string) {
  const text = resolveBlogPostFullUrl(slug)
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return
    }
  } catch {
    // clipboard API失敗時は従来手段へ
  }
  try {
    const ta = document.createElement("textarea")
    ta.value = text
    ta.setAttribute("readonly", "")
    ta.style.position = "fixed"
    ta.style.left = "-9999px"
    document.body.appendChild(ta)
    ta.select()
    document.execCommand("copy")
    document.body.removeChild(ta)
  } catch {
    // コピー失敗でもX遷移は妨げない
  }
}

export function XShareButton({
  title,
  slug,
  label,
}: {
  title: string
  slug: string
  label: string
}) {
  const [copyFeedback, setCopyFeedback] = useState(false)

  const handleShareClick = useCallback(() => {
    void copyBlogPostUrl(slug)
  }, [slug])

  const handleCopySecondPost = useCallback(async () => {
    await copyBlogPostUrl(slug)
    setCopyFeedback(true)
    window.setTimeout(() => setCopyFeedback(false), 3000)
  }, [slug])

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={blogTweetHref({ title, slug })}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleShareClick}
          className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-black px-5 py-3 text-sm font-bold text-white"
        >
          <XLogo />
          {label}
        </a>
        <button
          type="button"
          onClick={() => void handleCopySecondPost()}
          className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-full border border-[#CBD5CE] bg-white px-4 py-3 text-sm font-bold text-[#0B281E] hover:bg-[#F8FAFC]"
        >
          {copyFeedback ? "コピー済み（Xのツリー2投稿目に貼り付け）" : "2投稿目用URLをコピー"}
        </button>
      </div>
      <p className="text-[11px] leading-4 text-[#64748B]">
        ※1投稿目はURLなしで開きます。コピーされたURLをツリー2投稿目に貼り付けてください
      </p>
    </div>
  )
}
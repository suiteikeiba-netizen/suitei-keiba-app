import { blogTweetHref } from "@/lib/blog-share"

function XLogo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 shrink-0 fill-current">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.744l7.727-8.835L1.254 2.25H8.08l4.253 5.622L18.244 2.25zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  )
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
  return (
    <a
      href={blogTweetHref({ title, slug })}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-black px-5 py-3 text-sm font-bold text-white"
    >
      <XLogo />
      {label}
    </a>
  )
}

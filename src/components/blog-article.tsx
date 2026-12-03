import { BlogImage } from "@/components/blog-image"
import { XShareButton } from "@/components/x-share-button"
import { categoryOf, formatBlogDate, iconSrc, SPEAKERS, type BlogBlock, type BlogPost } from "@/lib/blog-content"

function RichText({ text, className }: { text: string; className?: string }) {
  const lines = text.split("\n")
  return (
    <span className={className}>
      {lines.map((line, lineIndex) => (
        <span key={lineIndex}>
          {lineIndex > 0 ? <br /> : null}
          {line.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
            part.startsWith("**") && part.endsWith("**") && part.length >= 4 ? (
              <strong key={index} className="font-bold text-[#0B281E]">
                {part.slice(2, -2)}
              </strong>
            ) : (
              <span key={index}>{part}</span>
            )
          )}
        </span>
      ))}
    </span>
  )
}

function BlockView({ block }: { block: BlogBlock }) {
  if (block.type === "heading") {
    const Tag = block.level === 3 ? "h3" : "h2"
    return <Tag className="mt-8 font-heading text-xl leading-snug font-bold text-[#0B281E] first:mt-0">{block.text}</Tag>
  }
  if (block.type === "paragraph") {
    return (
      <p className="mt-4 text-[15px] leading-8 text-[#1E293B]">
        <RichText text={block.text} />
      </p>
    )
  }
  if (block.type === "point") {
    return (
      <aside className="mt-5 rounded-2xl border border-[#D4AF37] bg-[#FFF9EB] px-4 py-3">
        <p className="text-sm font-bold text-[#14532D]">{block.title || "ポイント"}</p>
        <p className="mt-1 text-sm leading-7 text-[#1E293B]">
          <RichText text={block.text} />
        </p>
      </aside>
    )
  }
  if (block.type === "image") {
    if (!block.src) return null
    return <BlogImage src={block.src} alt={block.alt || ""} width={1200} height={800} sizes="(max-width: 768px) 100vw, 768px" className="mt-5 h-auto w-full rounded-2xl bg-white" />
  }
  const speaker = SPEAKERS[block.speaker]
  const mine = block.speaker === "girl"
  return (
    <div className={`mt-4 flex items-end gap-2 ${mine ? "flex-row-reverse" : ""}`}>
      <BlogImage src={iconSrc(block.speaker, block.mood)} alt="" width={256} height={256} sizes="56px" frameClassName="size-14 shrink-0 rounded-full bg-white ring-2 ring-[#D4AF37]/70" className="object-cover" />
      <div className={`max-w-[85%] rounded-2xl bg-white px-3 py-2 shadow-sm ring-1 ring-[#0B281E]/10 ${mine ? "rounded-br-sm" : "rounded-bl-sm"}`}>
        <p className="text-[11px] font-bold text-[#14532D]">{speaker.label}</p>
        <p className="mt-0.5 text-sm leading-6 text-[#1E293B]">
          <RichText text={block.text} />
        </p>
      </div>
    </div>
  )
}

export function BlogArticle({ post }: { post: BlogPost }) {
  const category = categoryOf(post.category)
  return (
    <article className="mx-auto w-full max-w-3xl px-4 py-5 sm:px-6 sm:py-6">
      <p className="text-xs font-bold" style={{ color: category.color }}>
        {category.label}
      </p>
      <h1 className="mt-2 font-heading text-xl leading-snug font-bold break-words text-[#0B281E] sm:text-3xl">{post.title}</h1>
      <p className="mt-2 text-xs text-[#64748B]">{formatBlogDate(post.publishedAt)}</p>
      {post.cover ? <BlogImage src={post.cover} alt="" width={1200} height={800} sizes="(max-width: 768px) 100vw, 768px" eager className="mt-4 h-auto w-full rounded-2xl" /> : null}
      <div className="mt-2">
        {post.body.map((block) => (
          <BlockView key={block.id} block={block} />
        ))}
      </div>
      {post.status === "published" ? (
        <div className="mt-8">
          <XShareButton title={post.title} slug={post.slug} label="Xで記事をシェア" />
        </div>
      ) : null}
    </article>
  )
}

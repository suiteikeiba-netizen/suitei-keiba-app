import Image from "next/image"
import { blogImageSrc } from "@/lib/blog-content"

type BlogImageProps = {
  src: string
  alt: string
  width: number
  height: number
  sizes: string
  className?: string
  /** 最初に見えるメイン画像だけ true。それ以外は画面に入ってから読む。 */
  preload?: boolean
  /** ヘッダーロゴなど、すぐ見えるがプリロードは不要な画像。 */
  eager?: boolean
  frameClassName?: string
}

function isRemoteOrInline(src: string) {
  return src.startsWith("data:") || src.startsWith("blob:") || src.startsWith("http://") || src.startsWith("https://")
}

export function BlogImage({ src, alt, width, height, sizes, className, preload = false, eager = false, frameClassName }: BlogImageProps) {
  const resolved = blogImageSrc(src)
  if (!resolved) return null
  const loading: "eager" | "lazy" = preload || eager ? "eager" : "lazy"
  if (isRemoteOrInline(resolved)) {
    return <img src={resolved} alt={alt} width={width} height={height} className={className} loading={loading} decoding="async" />
  }
  const timing = preload ? { preload: true as const } : { loading }
  if (frameClassName) {
    return (
      <span className={`relative block overflow-hidden ${frameClassName}`}>
        <Image src={resolved} alt={alt} fill sizes={sizes} className={className} {...timing} />
      </span>
    )
  }
  return <Image src={resolved} alt={alt} width={width} height={height} sizes={sizes} className={className} {...timing} />
}

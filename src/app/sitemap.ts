import type { MetadataRoute } from "next"
import { listPublishedPosts } from "@/lib/blog"
import { siteUrl } from "@/lib/share"

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const posts = await listPublishedPosts()
  const base = siteUrl()
  return [
    {
      url: base,
      lastModified: "2026-12-02",
      changeFrequency: "daily",
      priority: 1,
      images: [`${base}/ogp.png?v=2`],
    },
    {
      url: `${base}/blog`,
      lastModified: "2026-12-02",
      changeFrequency: "weekly",
      priority: 0.8,
    },
    ...posts.map((post) => ({
      url: `${base}/blog/${post.slug}`,
      lastModified: post.updatedAt,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
  ]
}

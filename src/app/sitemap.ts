import type { MetadataRoute } from "next"
import { listPublishedPosts } from "@/lib/blog"
import { SITE_URL } from "@/lib/share"

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const posts = await listPublishedPosts()
  return [
    {
      url: SITE_URL,
      lastModified: "2026-12-02",
      changeFrequency: "daily",
      priority: 1,
      images: [`${SITE_URL}/og-image.png`],
    },
    {
      url: `${SITE_URL}/blog`,
      lastModified: "2026-12-02",
      changeFrequency: "weekly",
      priority: 0.8,
    },
    ...posts.map((post) => ({
      url: `${SITE_URL}/blog/${post.slug}`,
      lastModified: post.updatedAt,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
  ]
}

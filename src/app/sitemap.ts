import type { MetadataRoute } from "next"
import { SITE_URL } from "@/lib/share"

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: SITE_URL,
      lastModified: "2026-11-28",
      changeFrequency: "daily",
      priority: 1,
      images: [`${SITE_URL}/og-image.png`],
    },
  ]
}

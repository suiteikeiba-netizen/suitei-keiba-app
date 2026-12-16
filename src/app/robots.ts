import type { MetadataRoute } from "next"
import { siteUrl } from "@/lib/share"

export default function robots(): MetadataRoute.Robots {
  const base = siteUrl()
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/blog/admin"],
    },
    sitemap: `${base}/sitemap.xml`,
    host: base,
  }
}

import type { NextConfig } from "next";

const cloudflareBuild = process.env.OPENNEXT_CLOUDFLARE === "1"

const nextConfig: NextConfig = {
  /* config options here */
  images: {
    localPatterns: [
      { pathname: "/images/blog/category-*.webp", search: "?v=20261203" },
      { pathname: "**", search: "" },
    ],
  },
  // 新サーバー向け変換ビルドではプレビュー設定読込が落ちるためオフ。従来の公開先は従来どおり。
  cacheComponents: !cloudflareBuild,
  partialPrefetching: !cloudflareBuild,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

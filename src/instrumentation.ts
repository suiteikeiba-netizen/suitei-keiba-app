export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // 初回HTTPと同時に DB を叩くとコールド時に二重待ちになるため、本番は遅延して温める。
    const onVercel = Boolean(process.env.VERCEL)
    const onCloudflare = process.env.SUITEI_EDGE_HOST === "cloudflare"
    const delayMs = onVercel ? 15_000 : onCloudflare ? 8_000 : 0
    globalThis.setTimeout(() => {
      void import("./lib/upcoming-load").then((mod) => mod.primeServerCardCaches())
    }, delayMs)
  }
}
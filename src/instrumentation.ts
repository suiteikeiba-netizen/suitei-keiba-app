export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.SUITEI_EDGE_HOST !== "cloudflare") {
    // 初回HTTPと同時に DB を叩くとコールド時に二重待ちになるため、本番は遅延して温める。
    const delayMs = process.env.VERCEL ? 15_000 : 0
    globalThis.setTimeout(() => {
      void import("./lib/upcoming-load").then((mod) => mod.primeServerCardCaches())
    }, delayMs)
  }
}
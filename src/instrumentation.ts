export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { primeServerCardCaches } = await import("./lib/upcoming-load")
    primeServerCardCaches()
  }
}
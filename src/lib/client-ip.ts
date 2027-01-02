/** The IP address a request came from, for rate limits. */
export function clientIp(request: Request) {
  // Vercel overwrites x-forwarded-for, so clients can't spoof it there.
  const forwarded = request.headers
    .get("x-forwarded-for")
    ?.split(",")[0]
    ?.trim();
  const ip = forwarded || request.headers.get("x-real-ip")?.trim();
  return ip ? ip.slice(0, 64) : "unknown";
}

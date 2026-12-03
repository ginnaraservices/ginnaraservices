/** Only allow returning to a page on our own site (blocks "//evil.com", "/\evil.com" and full URLs) */
export function safeNext(next: string | null | undefined, fallback = "/account") {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\") || /\s/.test(next)) return fallback;
  return next;
}

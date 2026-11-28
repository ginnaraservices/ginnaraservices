import "server-only";

/**
 * UK postcode lookup via postcodes.io (free, no key; official ONS data).
 * Only the postcode is sent — never names or addresses.
 * Results are cached in memory for a day. If postcodes.io is slow or down we return
 * "unavailable" and callers fall back to the postcode-area letters, so bookings never stop.
 */
export type PostcodeLookup =
  | { status: "ok"; postcode: string; outcode: string; region: string | null; district: string | null; country: string | null }
  | { status: "invalid" }
  | { status: "unavailable" };

const TTL = 24 * 3600_000;
const TIMEOUT = 2500;
const cache = new Map<string, { at: number; value: PostcodeLookup }>();

export async function lookupPostcode(input: string): Promise<PostcodeLookup> {
  const key = input.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(key)) return { status: "invalid" };
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;

  try {
    const res = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(TIMEOUT), cache: "no-store" });
    if (res.status === 404) return remember(key, { status: "invalid" });
    if (!res.ok) return { status: "unavailable" };
    const json = (await res.json()) as { result?: { postcode: string; outcode: string; region: string | null; admin_district: string | null; country: string | null } };
    const r = json.result;
    if (!r) return { status: "unavailable" };
    return remember(key, { status: "ok", postcode: r.postcode, outcode: r.outcode, region: r.region, district: r.admin_district, country: r.country });
  } catch {
    return { status: "unavailable" };
  }
}

function remember(key: string, value: PostcodeLookup) {
  if (cache.size > 5000) cache.clear();
  cache.set(key, { at: Date.now(), value });
  return value;
}

import type { Location } from "@/types";

/** What a postcode lookup tells us (subset of lib/postcodes PostcodeLookup, safe to share with the browser). */
export type PostcodeFacts = { status: "ok"; region: string | null; district: string | null } | { status: "invalid" } | { status: "unavailable" };

export type Coverage =
  | { kind: "covered"; location: string; message: string }
  | { kind: "soon"; location: string; message: string }
  | { kind: "none"; message: string }
  | { kind: "invalid"; message: string };

const norm = (s: string) => s.trim().toLowerCase();
const outwardLetters = (pc: string) => pc.trim().toUpperCase().match(/^([A-Z]{1,2})\d/)?.[1] ?? "";

/** Does this location claim the postcode? Uses its official area (region/boroughs) when set and known, else its area letters. */
function claims(loc: Location, pc: string, facts: PostcodeFacts) {
  const hasOfficial = (loc.regions?.length ?? 0) + (loc.districts?.length ?? 0) > 0;
  if (hasOfficial && facts.status === "ok") {
    return (!!facts.region && (loc.regions ?? []).some((r) => norm(r) === norm(facts.region!))) || (!!facts.district && (loc.districts ?? []).some((d) => norm(d) === norm(facts.district!)));
  }
  return loc.postcodes.map((p) => p.toUpperCase()).includes(outwardLetters(pc));
}

/** One rule for the whole site: is this postcode bookable, coming soon, outside our areas, or not a real postcode? */
export function resolveCoverage(pc: string, locations: Location[], facts: PostcodeFacts): Coverage {
  const openNames = locations.filter((l) => l.active).map((l) => l.name);
  const now = openNames.length ? ` Right now we clean homes across ${openNames.join(", ")}.` : "";
  if (facts.status === "invalid") return { kind: "invalid", message: "We couldn't find this postcode — please check it." };
  const open = locations.find((l) => l.active && claims(l, pc, facts));
  if (open) return { kind: "covered", location: open.name, message: "" };
  const soon = locations.find((l) => !l.active && claims(l, pc, facts));
  if (soon) return { kind: "soon", location: soon.name, message: `We're not in ${soon.name} yet — coming soon!${now}` };
  const where = facts.status === "ok" && facts.district ? ` (${facts.district})` : "";
  return { kind: "none", message: `Sorry, we don't cover this area${where} yet.${now}` };
}

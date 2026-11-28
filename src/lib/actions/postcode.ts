"use server";

import type { Location } from "@/types";
import { supabaseAdmin } from "@/lib/supabase/server";
import { lookupPostcode } from "@/lib/postcodes";
import { resolveCoverage, type Coverage } from "@/lib/coverage";
import { clientIp, withinLimit } from "@/lib/spam";

export async function loadLocations(): Promise<Location[]> {
  const { data } = await supabaseAdmin().from("locations").select("data").order("sort");
  return (data ?? []).map((r) => r.data as Location);
}

/** Can we clean at this postcode? Used by the postcode search, the booking form and the admin checker. */
export async function checkCoverageAction(postcode: string): Promise<Coverage & { district?: string | null; region?: string | null }> {
  const pc = String(postcode ?? "").slice(0, 10);
  // Generous limit — stops scripts from hammering the lookup, never a real visitor
  if (!(await withinLimit(`postcode:ip:${await clientIp()}`, 120, 600))) {
    return { kind: "none", message: "Too many postcode checks — please wait a few minutes." };
  }
  const [facts, locations] = await Promise.all([lookupPostcode(pc), loadLocations()]);
  const result = resolveCoverage(pc, locations, facts);
  return { ...result, district: facts.status === "ok" ? facts.district : null, region: facts.status === "ok" ? facts.region : null };
}

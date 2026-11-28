/**
 * Loads Ginnara's starting content into Supabase and creates the first accounts.
 *
 *   npm run db:seed
 *
 * Safe to run more than once: content rows are upserted, existing accounts are kept.
 * Account passwords are generated here and saved to .env.local (never printed, never committed).
 */
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { SEED_SERVICES, EXTRAS } from "@/data/mock-services";
import { SEED_CATEGORIES, SEED_LOCATIONS, SEED_PACKAGES, SEED_TEMPLATES } from "@/data/mock-admin";
import { BLOG_POSTS, FAQS, SEED_CONTENT } from "@/data/mock-content";
import { SEED_REVIEWS } from "@/data/mock-reviews";
import { SEED_COUPONS } from "@/data/mock-bookings";
import { DEFAULT_SETTINGS } from "@/data/mock-settings";
import { AVATARS } from "@/data/images";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secret = process.env.SUPABASE_SECRET_KEY;
if (!url || !secret) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY in .env.local");
const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

const ENV_FILE = ".env.local";

async function upsert(table: string, rows: { id: string; data: unknown; sort?: number }[]) {
  if (!rows.length) return;
  const { error } = await db.from(table).upsert(rows.map((r, i) => ({ sort: i, ...r })));
  if (error) throw new Error(`${table}: ${error.message}`);
  console.log(`  ${table.padEnd(12)} ${rows.length} rows`);
}

function envValue(name: string) {
  const m = readFileSync(ENV_FILE, "utf8").match(new RegExp(`^${name}=(.*)$`, "m"));
  return m?.[1]?.trim();
}

function strongPassword() {
  return `Gn-${randomBytes(12).toString("base64url")}9!`;
}

/** Create (or reuse) a confirmed auth user; its password lives only in .env.local */
async function ensureUser(prefix: string, email: string, accountType: "customer" | "pro") {
  let password = envValue(`${prefix}_PASSWORD`);
  const { data: list, error: listError } = await db.auth.admin.listUsers({ perPage: 1000 });
  if (listError) throw listError;
  const existing = list.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (existing) {
    if (!password) {
      password = strongPassword();
      await db.auth.admin.updateUserById(existing.id, { password });
      appendFileSync(ENV_FILE, `${prefix}_EMAIL=${email}\n${prefix}_PASSWORD=${password}\n`);
    }
    return existing.id;
  }
  password = password ?? strongPassword();
  const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { account_type: accountType } });
  if (error || !data.user) throw error ?? new Error("createUser failed");
  if (!envValue(`${prefix}_PASSWORD`)) appendFileSync(ENV_FILE, `${prefix}_EMAIL=${email}\n${prefix}_PASSWORD=${password}\n`);
  return data.user.id;
}

async function main() {
  console.log("Seeding content…");
  await upsert("services", SEED_SERVICES.map((s) => ({ id: s.id, data: s })));
  await upsert("categories", SEED_CATEGORIES.map((c) => ({ id: c.id, data: c })));
  await upsert("extras", EXTRAS.map((e) => ({ id: e.id, data: e })));
  await upsert("locations", SEED_LOCATIONS.map((l) => ({ id: l.id, data: l })));
  await upsert("packages", SEED_PACKAGES.map((p) => ({ id: p.id, data: p })));
  await upsert("faqs", FAQS.map((f, i) => ({ id: `faq-${i + 1}`, data: { ...f, id: `faq-${i + 1}` } })));
  await upsert("posts", BLOG_POSTS.map((p) => ({ id: p.slug, data: { ...p, published: true } })));
  await upsert("templates", SEED_TEMPLATES.map((t) => ({ id: t.id, data: t })));
  await upsert("coupons", SEED_COUPONS.map((c) => ({ id: c.id, data: c })));
  await upsert("reviews", SEED_REVIEWS.map((r) => ({ id: r.id, data: r })));
  await upsert("site_config", [
    { id: "content", data: SEED_CONTENT },
    { id: "settings", data: DEFAULT_SETTINGS },
  ]);

  console.log("Creating accounts…");
  const now = new Date().toISOString();

  const ownerEmail = envValue("SEED_OWNER_EMAIL") ?? "admin@ginnaracleaning.com";
  const ownerId = await ensureUser("SEED_OWNER", ownerEmail, "customer");
  await db.from("profiles").upsert({ id: ownerId, role: "owner" });
  await upsert("admins", [{ id: ownerId, data: { id: ownerId, name: "Ginnara Owner", email: ownerEmail, role: "owner", active: true, createdAt: now } }]);
  console.log(`  owner        ${ownerEmail}`);

  const custEmail = envValue("SEED_CUSTOMER_EMAIL") ?? "test.customer@ginnaracleaning.com";
  const custId = await ensureUser("SEED_CUSTOMER", custEmail, "customer");
  const { data: existingCustomer } = await db.from("customers").select("id").eq("id", custId).maybeSingle();
  if (!existingCustomer) {
    await upsert("customers", [{
      id: custId,
      data: {
        id: custId, title: "Ms/Mrs", firstName: "Test", lastName: "Customer", name: "Test Customer", email: custEmail, phone: "07700 900123",
        addresses: [{ id: "adr-test", label: "Home", street: "14 Elmhurst Road", city: "London", postcode: "SW4 7AA", unit: "" }],
        createdAt: now, marketing: false, smsReminders: true, status: "active",
      },
    }]);
  }
  console.log(`  customer     ${custEmail}`);

  const proEmail = envValue("SEED_PRO_EMAIL") ?? "test.pro@ginnaracleaning.com";
  const proId = await ensureUser("SEED_PRO", proEmail, "pro");
  const { data: existingPro } = await db.from("pros").select("id").eq("id", proId).maybeSingle();
  if (!existingPro) {
    await upsert("pros", [{
      id: proId,
      data: {
        id: proId, name: "Test Cleaner", email: proEmail, phone: "07700 900456", postcode: "SW9 8HQ",
        services: SEED_SERVICES.filter((s) => s.kind === "cleaning" && s.bookingMode !== "quote").map((s) => s.id),
        experience: "3-5 years", qualifications: "Test account", availability: ["Mon", "Tue", "Wed", "Thu", "Fri"], blockedDates: [],
        avatar: AVATARS[4], bio: "Test cleaner account for checking the cleaner dashboard.", rating: 0, jobs: 0, status: "approved", createdAt: now,
      },
    }]);
  }
  console.log(`  cleaner      ${proEmail}`);
  console.log("\nDone. Account passwords are in .env.local (SEED_*_PASSWORD).");
}

main().catch((e) => {
  console.error("\nSeed failed:", e.message ?? e);
  process.exit(1);
});

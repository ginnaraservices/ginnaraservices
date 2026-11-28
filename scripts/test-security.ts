/**
 * Checks the database security rules by acting as each kind of user.   npm run db:test-security
 * Uses the test accounts from .env.local. Leaves no data behind.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const admin = createClient(URL, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
let failures = 0;

function check(label: string, pass: boolean, detail = "") {
  if (!pass) failures++;
  console.log(`  ${pass ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);
}

async function as(email?: string, password?: string) {
  const c = createClient(URL, KEY, { auth: { persistSession: false } });
  if (email && password) {
    const { error } = await c.auth.signInWithPassword({ email, password });
    if (error) throw new Error(`sign-in failed for ${email}: ${error.message}`);
  }
  return c;
}

const count = async (c: SupabaseClient, table: string) => (await c.from(table).select("id")).data?.length ?? 0;

(async () => {
  const env = process.env;
  // Always use the seeded test accounts' own records (other real accounts may exist too)
  const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const idOf = (email?: string) => list.users.find((u) => u.email?.toLowerCase() === email?.toLowerCase())?.id ?? "";
  const owner = { id: idOf(env.SEED_OWNER_EMAIL) };
  const { data: cust } = await admin.from("customers").select("id, data").eq("id", idOf(env.SEED_CUSTOMER_EMAIL)).single();
  const pro = { id: idOf(env.SEED_PRO_EMAIL) };
  const otherCustomer = (await admin.from("customers").select("id, data").neq("id", cust!.id).limit(1).maybeSingle()).data;

  console.log("\nVisitor (not signed in)");
  const anon = await as();
  check("can read services", (await count(anon, "services")) === 8);
  check("can read approved cleaners (public view)", (await count(anon, "pros_public")) >= 1);
  check("cannot read cleaners' private records", (await count(anon, "pros")) === 0);
  check("cannot read customers", (await count(anon, "customers")) === 0);
  check("cannot read bookings", (await count(anon, "bookings")) === 0);
  check("cannot read coupons", (await count(anon, "coupons")) === 0);
  check("cannot read admin notifications", (await count(anon, "notifications")) === 0);
  const svcWrite = await anon.from("services").update({ sort: 99 }).eq("id", "svc-deep").select();
  check("cannot change services", !svcWrite.data?.length);
  const contactId = `test-${Date.now()}`;
  const sent = await anon.from("contacts").insert({ id: contactId, data: { id: contactId, name: "Security test", email: "t@example.com", topic: "Test", message: "test", createdAt: new Date().toISOString(), status: "new" } });
  check("cannot write enquiries directly (contact form goes through the server)", !!sent.error);
  await admin.from("contacts").delete().eq("id", contactId);
  const ntf = await anon.from("notifications").insert({ id: contactId, data: { id: contactId, title: "fake", body: "fake" } });
  check("cannot create admin notifications", !!ntf.error);
  await admin.from("notifications").delete().eq("id", contactId);
  const { error: rpcError } = await anon.rpc("rate_limit_hit", { p_key: "x", p_max: 1, p_window_seconds: 1 });
  check("cannot touch the rate-limit counters", !!rpcError);

  console.log("\nCustomer");
  const c = await as(env.SEED_CUSTOMER_EMAIL, env.SEED_CUSTOMER_PASSWORD);
  check("sees only their own customer record", (await count(c, "customers")) === 1);
  check("cannot read admins", (await count(c, "admins")) === 0);
  check("cannot read coupons", (await count(c, "coupons")) === 0);
  const own = (cust!.data as { status: string; phone: string });
  await c.from("customers").update({ data: { ...(cust!.data as object), status: "suspended", phone: "07700 900999" } }).eq("id", cust!.id);
  const after = (await admin.from("customers").select("data").eq("id", cust!.id).single()).data!.data as { status: string; phone: string };
  check("can edit own phone", after.phone === "07700 900999");
  await c.from("customers").update({ data: { ...(cust!.data as object), email: "hacker@example.com" } }).eq("id", cust!.id);
  const afterEmail = (await admin.from("customers").select("data").eq("id", cust!.id).single()).data!.data as { email: string };
  check("cannot change own email", afterEmail.email !== "hacker@example.com");
  const fakeReview = await c.from("reviews").insert({ id: "rev-SECTST", data: { id: "rev-SECTST", customerId: cust!.id, rating: 5, published: true } });
  check("cannot post reviews directly (must use the server)", !!fakeReview.error);
  await admin.from("reviews").delete().eq("id", "rev-SECTST");
  if (otherCustomer) {
    const sneaky = await c.from("customers").update({ data: { ...(otherCustomer.data as object), phone: "07000 000000" } }).eq("id", otherCustomer.id).select();
    check("cannot edit another customer's profile", !sneaky.data?.length);
  }
  check("cannot change own account status", after.status === own.status);
  await admin.from("customers").update({ data: cust!.data }).eq("id", cust!.id);
  const fakeBooking = await c.from("bookings").insert({ id: "GN-HACK01", data: { ref: "GN-HACK01", customerId: cust!.id, status: "confirmed", pricing: { total: 0 } } });
  check("cannot create bookings directly (must use the server)", !!fakeBooking.error);
  const role = await c.from("profiles").select("role").single();
  check("role is customer", role.data?.role === "customer");

  console.log("\nCleaner");
  const p = await as(env.SEED_PRO_EMAIL, env.SEED_PRO_PASSWORD);
  check("sees own record", (await count(p, "pros")) === 1);
  check("cannot read customers", (await count(p, "customers")) === 0);
  await admin.from("bookings").insert({ id: "GN-SECTST", data: { ref: "GN-SECTST", customerId: cust!.id, status: "pending", serviceId: "svc-residential", date: "2099-01-01", time: "10:00" } });
  const visible = (await p.from("bookings").select("id, pro_id")).data ?? [];
  check("cannot see unassigned bookings (customer addresses)", !visible.some((b) => b.id === "GN-SECTST"));
  check("sees only bookings assigned to them", visible.every((b) => b.pro_id === pro!.id), `${visible.length} visible`);
  await admin.from("bookings").delete().eq("id", "GN-SECTST");
  const proRow = (await admin.from("pros").select("data").eq("id", pro!.id).single()).data!.data as Record<string, unknown>;
  await p.from("pros").update({ data: { ...proRow, rating: 5, jobs: 999, bio: "Updated bio" } }).eq("id", pro!.id);
  const proAfter = (await admin.from("pros").select("data").eq("id", pro!.id).single()).data!.data as Record<string, unknown>;
  check("can edit own bio", proAfter.bio === "Updated bio");
  check("cannot change own rating or jobs", proAfter.rating === proRow.rating && proAfter.jobs === proRow.jobs);
  await admin.from("pros").update({ data: proRow }).eq("id", pro!.id);

  console.log("\nOwner admin");
  const o = await as(env.SEED_OWNER_EMAIL, env.SEED_OWNER_PASSWORD);
  check("role is owner", (await o.from("profiles").select("role").eq("id", owner!.id).single()).data?.role === "owner");
  check("reads all customers", (await count(o, "customers")) >= 1);
  check("reads coupons", (await count(o, "coupons")) === 5);
  check("reads cleaners' full records", (await count(o, "pros")) >= 1);
  const upd = await o.from("services").update({ sort: 2 }).eq("id", "svc-deep").select();
  check("can change services", !!upd.data?.length, upd.error?.message);

  console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll security checks passed.");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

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

  console.log("\nRescheduling & partner assignment");
  const job = (ref: string, time: string, proId?: string) => ({ ref, customerId: cust!.id, status: "confirmed", serviceId: "svc-residential", date: "2099-01-01", time, options: { hours: 2 }, proId });
  await admin.from("bookings").insert([
    { id: "GN-SECJA1", data: job("GN-SECJA1", "10:00", pro!.id) },
    { id: "GN-SECJA2", data: job("GN-SECJA2", "15:00") },
  ]);
  const ev = { kind: "assigned", partner_outcome: "assigned", actor_role: "test" };
  const anonRpc = await anon.rpc("apply_booking_change", { p_ref: "GN-SECJA2", p_expected_updated: null, p_data: job("GN-SECJA2", "15:00"), p_event: null });
  check("visitors cannot call the booking update", !!anonRpc.error);
  const custRpc = await c.rpc("apply_booking_change", { p_ref: "GN-SECJA2", p_expected_updated: null, p_data: { ...job("GN-SECJA2", "15:00"), pricing: { total: 0 } }, p_event: null });
  check("customers cannot call the booking update directly", !!custRpc.error);
  const clash = await admin.rpc("apply_booking_change", { p_ref: "GN-SECJA2", p_expected_updated: null, p_data: job("GN-SECJA2", "11:00", pro!.id), p_event: ev });
  check("double-booking a partner is refused (overlap)", !!clash.error?.message.includes("partner_busy"), clash.error?.message);
  const tight = await admin.rpc("apply_booking_change", { p_ref: "GN-SECJA2", p_expected_updated: null, p_data: job("GN-SECJA2", "12:15", pro!.id), p_event: ev });
  check("30-minute travel buffer is enforced", !!tight.error?.message.includes("partner_busy"), tight.error?.message);
  const okRpc = await admin.rpc("apply_booking_change", { p_ref: "GN-SECJA2", p_expected_updated: null, p_data: job("GN-SECJA2", "12:30", pro!.id), p_event: ev });
  check("a free slot can be assigned", !okRpc.error, okRpc.error?.message);
  const stale = await admin.rpc("apply_booking_change", { p_ref: "GN-SECJA2", p_expected_updated: "2000-01-01T00:00:00Z", p_data: job("GN-SECJA2", "16:00"), p_event: null });
  check("stale edits are rejected", !!stale.error?.message.includes("booking_changed"), stale.error?.message);
  check("customer reads the history of their own booking", (await c.from("booking_events").select("id").eq("booking_ref", "GN-SECJA2")).data?.length === 1);
  check("partners cannot read booking history", ((await p.from("booking_events").select("id")).data ?? []).length === 0);
  check("visitors cannot read booking history", ((await anon.from("booking_events").select("id")).data ?? []).length === 0);
  const fakeEvent = await c.from("booking_events").insert({ booking_ref: "GN-SECJA2", customer_id: cust!.id, kind: "rescheduled" });
  check("customers cannot write booking history", !!fakeEvent.error);
  await admin.from("bookings").delete().in("id", ["GN-SECJA1", "GN-SECJA2"]);

  console.log("\nRepeat bookings");
  await admin.from("booking_series").upsert({ id: "ser-SECTST", data: { id: "ser-SECTST", customerId: cust!.id, frequency: "weekly", active: true } });
  check("customer reads their own repeat bookings", ((await c.from("booking_series").select("id").eq("id", "ser-SECTST")).data ?? []).length === 1);
  check("partners cannot read repeat bookings", ((await p.from("booking_series").select("id")).data ?? []).length === 0);
  check("visitors cannot read repeat bookings", ((await anon.from("booking_series").select("id")).data ?? []).length === 0);
  const fakeSeries = await c.from("booking_series").insert({ id: "ser-HACK01", data: { id: "ser-HACK01", customerId: cust!.id } });
  check("customers cannot create repeat bookings directly", !!fakeSeries.error);
  const stopSeries = await c.from("booking_series").update({ data: { id: "ser-SECTST", customerId: cust!.id, active: false } }).eq("id", "ser-SECTST").select();
  check("customers cannot change repeat bookings directly", !stopSeries.data?.length);
  const v = (i: number) => ({ ref: `GN-SECV0${i}`, customerId: cust!.id, status: "pending", date: "2099-01-01", time: "10:00", options: { hours: 2 }, series: { id: "ser-SECTST", index: 1, frequency: "weekly" } });
  await admin.from("bookings").insert({ id: "GN-SECV01", data: v(1) });
  const dup = await admin.from("bookings").insert({ id: "GN-SECV02", data: v(2) });
  check("the same visit can't be created twice", !!dup.error);
  await admin.from("bookings").delete().in("id", ["GN-SECV01", "GN-SECV02"]);
  await admin.from("booking_series").delete().eq("id", "ser-SECTST");

  console.log("\nCancellations & refunds");
  check("visitors cannot read refunds", ((await anon.from("refunds").select("id")).data ?? []).length === 0);
  check("partners cannot read refunds", ((await p.from("refunds").select("id")).data ?? []).length === 0);
  const fakeRefund = await c.from("refunds").insert({ booking_ref: "GN-NOPE01", original_pence: 100, refund_pct: 100, amount_pence: 100, fee_pence: 0, status: "completed" });
  check("customers cannot create refunds", !!fakeRefund.error);
  const custCancel = await c.rpc("cancel_booking", { p_ref: "GN-NOPE01", p_expected_updated: null, p_data: {}, p_event: {}, p_refund: null });
  check("customers cannot call the cancellation step directly", !!custCancel.error);
  const custRefund = await c.rpc("update_refund", { p_id: "00000000-0000-0000-0000-000000000000", p_status: "completed", p_reference: "x", p_failure: null, p_actor: {} });
  check("customers cannot settle refunds", !!custRefund.error);
  const anonRefund = await anon.rpc("update_refund", { p_id: "00000000-0000-0000-0000-000000000000", p_status: "completed", p_reference: "x", p_failure: null, p_actor: {} });
  check("visitors cannot settle refunds", !!anonRefund.error);
  await admin.from("partner_notices").insert({ id: "pn-SECTST", pro_id: pro!.id, data: { title: "Test", body: "Test" } });
  check("partner reads their own notices", ((await p.from("partner_notices").select("id").eq("id", "pn-SECTST")).data ?? []).length === 1);
  check("customers cannot read partner notices", ((await c.from("partner_notices").select("id")).data ?? []).length === 0);
  const fakeNotice = await c.from("partner_notices").insert({ id: "pn-HACK01", pro_id: pro!.id, data: {} });
  check("customers cannot write partner notices", !!fakeNotice.error);
  const editNotice = await p.from("partner_notices").update({ data: { title: "edited" } }).eq("id", "pn-SECTST").select();
  check("partners cannot edit notices", !editNotice.data?.length);
  await admin.from("partner_notices").delete().eq("id", "pn-SECTST");

  console.log("\nEmails");
  check("visitors cannot read the email log", ((await anon.from("email_log").select("id")).data ?? []).length === 0);
  check("customers cannot read the email log", ((await c.from("email_log").select("id")).data ?? []).length === 0);
  check("partners cannot read the email log", ((await p.from("email_log").select("id")).data ?? []).length === 0);
  const fakeLog = await c.from("email_log").insert({ key: "hack", kind: "test", to_email: "x@example.com", subject: "x", status: "sent" });
  check("customers cannot write to the email log", !!fakeLog.error);
  const settingsWrite = await c.from("site_config").upsert({ id: "email_settings", data: { disabled: ["cancelled"] } }).select();
  check("customers cannot switch emails off", !settingsWrite.data?.length);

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

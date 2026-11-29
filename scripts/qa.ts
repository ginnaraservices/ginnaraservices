/**
 * Test helper for checking the live database during QA. Never prints passwords.
 *   npm run qa -- booking GN-ABC123      show a booking
 *   npm run qa -- approve <email>        approve a cleaner application
 *   npm run qa -- make-owner <email>     give a test account owner admin access
 *   npm run qa -- cleanup                delete all qa.*@example.com test accounts and their data
 */
import { createClient } from "@supabase/supabase-js";

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
const [cmd, arg] = process.argv.slice(2);

async function userByEmail(email: string) {
  const { data } = await db.auth.admin.listUsers({ perPage: 1000 });
  return data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
}

(async () => {
  if (cmd === "booking") {
    const { data } = await db.from("bookings").select("data, customer_id, pro_id, status").eq("id", arg).maybeSingle();
    if (!data) return console.log("not found");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose JSON for a debug printout
    const b = data.data as Record<string, any>;
    console.log(JSON.stringify({ ref: b.ref, status: b.status, service: b.serviceName, date: b.date, time: b.time, total: b.pricing?.total, base: b.pricing?.base, extras: b.pricing?.extrasTotal, supplies: b.pricing?.suppliesFee, fee: b.pricing?.serviceFee, customerLinked: !!data.customer_id, proAssigned: !!data.pro_id, refundPct: b.refundPct, refundAmount: b.refundAmount, rescheduledFrom: b.rescheduledFrom, equipmentConfirmed: b.equipmentConfirmed }, null, 1));
    const { data: n } = await db.from("notifications").select("data").order("created_at", { ascending: false }).limit(3);
    console.log("latest notifications:", (n ?? []).map((x) => { const d = x.data as { title: string; body: string }; return `${d.title} — ${d.body}`; }));
  } else if (cmd === "approve") {
    const u = await userByEmail(arg);
    if (!u) return console.log("no such user");
    const { data } = await db.from("pros").select("data").eq("id", u.id).single();
    await db.from("pros").update({ data: { ...(data!.data as object), status: "approved" } }).eq("id", u.id);
    console.log("approved", arg);
  } else if (cmd === "make-owner") {
    const u = await userByEmail(arg);
    if (!u) return console.log("no such user");
    await db.from("profiles").upsert({ id: u.id, role: "owner" });
    await db.from("admins").upsert({ id: u.id, data: { id: u.id, name: "QA Owner", email: arg, role: "owner", active: true, createdAt: new Date().toISOString() } });
    console.log("owner access granted to", arg);
  } else if (cmd === "cleanup") {
    const { data } = await db.auth.admin.listUsers({ perPage: 1000 });
    const qa = data.users.filter((u) => /^qa\..+@example\.com$/i.test(u.email ?? ""));
    for (const u of qa) {
      await db.from("bookings").delete().eq("customer_id", u.id);
      await db.from("booking_series").delete().eq("customer_id", u.id);
      await db.from("partner_notices").delete().eq("pro_id", u.id);
      for (const t of ["customers", "pros", "admins"]) await db.from(t).delete().eq("id", u.id);
      await db.auth.admin.deleteUser(u.id);
    }
    const { data: msgs } = await db.from("contacts").select("id, data");
    const qaMsgs = (msgs ?? []).filter((m) => /qa\..+@example\.com/i.test(String((m.data as { email?: string }).email))).map((m) => m.id);
    if (qaMsgs.length) await db.from("contacts").delete().in("id", qaMsgs);
    const { data: notes } = await db.from("notifications").select("id, data");
    const qaNotes = (notes ?? []).filter((n) => /QA |qa\.|example\.com/.test(JSON.stringify(n.data))).map((n) => n.id);
    if (qaNotes.length) await db.from("notifications").delete().in("id", qaNotes);
    const { data: acts } = await db.from("activity").select("id, data");
    const qaActs = (acts ?? []).filter((a) => /QA /.test(JSON.stringify(a.data))).map((a) => a.id);
    if (qaActs.length) await db.from("activity").delete().in("id", qaActs);
    console.log(`removed ${qa.length} QA account(s), their bookings, ${qaNotes.length} notification(s), ${qaActs.length} log entr(ies)`);
  } else console.log("commands: booking <ref> | approve <email> | make-owner <email> | cleanup");
})();

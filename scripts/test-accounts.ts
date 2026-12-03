/**
 * Sign-up code and admin add/delete tests.
 *   npm run test:accounts
 * Uses throw-away qa.*@example.com accounts against Supabase, then deletes them. Never prints passwords or codes.
 */
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { createLogin, deletePerson, hasProfile, unknownPassword } from "@/lib/people-server";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const db = createClient(url, process.env.SUPABASE_SECRET_KEY!, opts);
const visitor = () => createClient(url, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, opts);
const tag = randomBytes(3).toString("hex");
const ids: string[] = [];
let failures = 0;
function check(label: string, pass: boolean, detail = "") {
  if (!pass) failures++;
  console.log(`  ${pass ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);
}
const tokenOf = (link: string) => new URL(link).searchParams.get("token_hash")!;

async function signup() {
  console.log("\nSign-up with an email code");
  const email = `qa.code-${tag}@example.com`;
  const temp = unknownPassword();
  const { data: made, error } = await db.auth.admin.createUser({ email, password: temp, email_confirm: false, user_metadata: { account_type: "customer" } });
  if (error) throw error;
  ids.push(made.user.id);
  const code = async () => (await db.auth.admin.generateLink({ type: "magiclink", email })).data.properties!.email_otp;

  const first = await code();
  check("the code is digits only", /^\d{6,10}$/.test(first), `${first.length} digits`);
  check("can't log in before confirming the email", !!(await visitor().auth.signInWithPassword({ email, password: temp })).error);
  const second = await code();
  check("a new code cancels the old one", first === second || !!(await visitor().auth.verifyOtp({ email, token: first, type: "email" })).error);
  const me = visitor();
  const ok = await me.auth.verifyOtp({ email, token: second, type: "email" });
  check("the right code confirms the email and signs in", !!ok.data.session && !!ok.data.user?.email_confirmed_at, ok.error?.message);
  check("the code works only once", !!(await visitor().auth.verifyOtp({ email, token: second, type: "email" })).error);
  const chosen = unknownPassword();
  const set = await me.auth.updateUser({ password: chosen });
  check("their own password is saved", !set.error && !(await visitor().auth.signInWithPassword({ email, password: chosen })).error, set.error?.message);
  const again = await me.auth.updateUser({ password: chosen });
  check("pressing Confirm again is harmless", !again.error || again.error.code === "same_password", again.error?.code);
}

async function people() {
  console.log("\nAdmin adds and deletes people");
  const email = `qa.person-${tag}@example.com`;
  const made = await createLogin(email, "pro");
  if ("error" in made) throw new Error(made.error);
  ids.push(made.id);
  check("a real login is created with the partner role", (await db.from("profiles").select("role").eq("id", made.id).single()).data?.role === "pro");
  const row = { id: made.id, name: "QA Person", email, status: "approved", services: [], availability: [] };
  const ins = await db.from("pros").insert({ id: made.id, data: row });
  check("profile saved under the same id", !ins.error && (await hasProfile(made.id)), ins.error?.message);
  const dup = await createLogin(email, "customer");
  check("the same email can't be added twice", "error" in dup);
  const fresh = (await db.auth.admin.generateLink({ type: "recovery", email })).data.properties!.hashed_token;
  const v = await visitor().auth.verifyOtp({ token_hash: fresh, type: "recovery" });
  check("the emailed link signs them in to choose a password", !!v.data.session, v.error?.message);

  const ref = `GN-Q${tag.slice(0, 5).toUpperCase()}`;
  const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
  await db.from("bookings").insert({ id: ref, data: { ref, proId: made.id, status: "confirmed", date: day, time: "10:00", options: { hours: 2 }, pricing: { total: 1 } } });
  const blocked = await deletePerson("pro", made.id);
  check("can't delete someone with an upcoming cleaning", !!blocked && (await hasProfile(made.id)), blocked ?? "");
  await db.from("bookings").delete().eq("id", ref);
  check("can't delete a partner as if they were a customer", !!(await deletePerson("customer", made.id)));
  const problem = await deletePerson("pro", made.id);
  const gone = await db.auth.admin.getUserById(made.id);
  check("deleting removes the profile and the login", !problem && !(await hasProfile(made.id)) && !gone.data.user, problem ?? "");

  // A login left behind by the old delete button: the email can be used again and the old password is dead
  const old = unknownPassword();
  const left = await db.auth.admin.createUser({ email, password: old, email_confirm: true });
  ids.push(left.data.user!.id);
  const reused = await createLogin(email, "customer");
  check("an email left over from an old deletion can be added again", !("error" in reused) && reused.id === left.data.user!.id && !reused.isNew);
  check("its old password no longer works", !!(await visitor().auth.signInWithPassword({ email, password: old })).error);
  if (!("error" in reused)) check("its new link works", !!(await visitor().auth.verifyOtp({ token_hash: tokenOf(reused.link), type: "recovery" })).data.session);
}

(async () => {
  try {
    await signup();
    await people();
  } finally {
    for (const id of ids) {
      await db.from("customers").delete().eq("id", id);
      await db.from("pros").delete().eq("id", id);
      await db.auth.admin.deleteUser(id);
    }
  }
  console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll account checks passed.");
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

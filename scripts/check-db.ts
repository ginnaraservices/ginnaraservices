/** Quick health check: are the tables there, is the seed loaded?   npm run db:check */
import { createClient } from "@supabase/supabase-js";

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });
const TABLES = ["profiles", "services", "categories", "extras", "locations", "packages", "faqs", "posts", "templates", "reviews", "coupons", "contacts", "notifications", "activity", "admins", "customers", "pros", "bookings", "site_config"];

(async () => {
  let missing = 0;
  for (const t of TABLES) {
    const { count, error } = await db.from(t).select("*", { count: "exact" }).limit(1);
    if (error || count === null) {
      missing++;
      console.log(`  ✗ ${t.padEnd(14)} ${error?.message ?? "not found"}`);
    } else console.log(`  ✓ ${t.padEnd(14)} ${count} rows`);
  }
  console.log(missing ? `\n${missing} table(s) missing — run supabase/migrations/0001_init.sql in the SQL Editor.` : "\nAll tables present.");
})();

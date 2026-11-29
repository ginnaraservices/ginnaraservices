/**
 * Central data layer — backed by Supabase.
 *
 * Components keep using `useStore(key)` and the helpers below (read / write / insert / patch / removeWhere).
 * Behind the scenes:
 *  - collections are loaded from Supabase for the signed-in role (security comes from Row Level Security);
 *  - local edits update the screen immediately and are saved to Supabase (and rolled back if refused);
 *  - changes made on other devices arrive live through Supabase Realtime.
 * `session` and `consent` stay in this browser only.
 */
import type { Booking, ConsentState, ContactMessage, Coupon, Customer, Pro, Review, Service, Session, SiteContent, SiteSettings, ActivityEntry, AdminUser, AppNotification, BlogPost, Faq, Location, MessageTemplate, ServiceCategory, ServiceExtra, ServicePackage } from "@/types";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { SEED_SERVICES, EXTRAS } from "@/data/mock-services";
import { SEED_REVIEWS } from "@/data/mock-reviews";
import { BLOG_POSTS, FAQS, SEED_CONTENT } from "@/data/mock-content";
import { DEFAULT_SETTINGS } from "@/data/mock-settings";
import { SEED_CATEGORIES, SEED_LOCATIONS, SEED_PACKAGES } from "@/data/mock-admin";
import { supabaseBrowser } from "./supabase/client";

export interface Store {
  services: Service[];
  customers: Customer[];
  pros: Pro[];
  bookings: Booking[];
  reviews: Review[];
  coupons: Coupon[];
  contacts: ContactMessage[];
  content: SiteContent;
  settings: SiteSettings;
  session: Session;
  consent: ConsentState;
  categories: ServiceCategory[];
  locations: Location[];
  packages: ServicePackage[];
  extras: ServiceExtra[];
  admins: AdminUser[];
  activity: ActivityEntry[];
  notifications: AppNotification[];
  templates: MessageTemplate[];
  posts: BlogPost[];
  faqs: Faq[];
}
export type StoreKey = keyof Store;
type ArrayKey = { [K in StoreKey]: Store[K] extends unknown[] ? K : never }[StoreKey];
type Item<K extends ArrayKey> = Store[K] extends (infer T)[] ? T : never;

export type Role = "customer" | "pro" | "owner" | "manager" | "staff";
export const isStaffRole = (r?: string | null) => r === "owner" || r === "manager" || r === "staff";

const LOCAL_PREFIX = "ginnara:v5:";
const LOCAL_KEYS: StoreKey[] = ["session", "consent"];
const SINGLE_ROW: StoreKey[] = ["content", "settings"]; // stored in the site_config table
/** Collections whose order is meaningful (saved in the `sort` column) */
const ORDERED = new Set<StoreKey>(["services", "categories", "extras", "locations", "packages", "faqs", "templates"]);

/** Public content is shown straight away from the built-in defaults until the live copy arrives */
const defaults: { [K in StoreKey]: () => Store[K] } = {
  services: () => structuredClone(SEED_SERVICES),
  categories: () => structuredClone(SEED_CATEGORIES),
  extras: () => structuredClone(EXTRAS),
  locations: () => structuredClone(SEED_LOCATIONS),
  packages: () => structuredClone(SEED_PACKAGES),
  faqs: () => FAQS.map((f, i) => ({ ...f, id: `faq-${i + 1}` })),
  posts: () => BLOG_POSTS.map((p) => ({ ...structuredClone(p), published: true })),
  reviews: () => structuredClone(SEED_REVIEWS),
  content: () => ({ ...SEED_CONTENT }),
  settings: () => ({ ...DEFAULT_SETTINGS }),
  customers: () => [],
  pros: () => [],
  bookings: () => [],
  coupons: () => [],
  contacts: () => [],
  admins: () => [],
  activity: () => [],
  notifications: () => [],
  templates: () => [],
  session: () => ({}),
  consent: () => ({ decided: false, preferences: false, statistics: false, marketing: false }),
};

const pkOf = (key: StoreKey, item: Record<string, unknown>) => String(key === "bookings" ? item.ref : key === "posts" ? item.slug : item.id);
const clean = (item: unknown) => {
  if (!item || typeof item !== "object") return item;
  const { password: _password, ...rest } = item as Record<string, unknown>;
  void _password;
  return rest;
};

const cache = new Map<StoreKey, unknown>();
const serverCache = new Map<StoreKey, unknown>();
const listeners = new Set<() => void>();
let ready = false;
let role: Role | null = null;
let channel: RealtimeChannel | null = null;

const isBrowser = () => typeof window !== "undefined";

if (isBrowser()) {
  try {
    Object.keys(window.localStorage)
      .filter((k) => k.startsWith("ginnara:") && !k.startsWith(LOCAL_PREFIX))
      .forEach((k) => window.localStorage.removeItem(k)); // leftovers from the browser-only demo
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */
export function readServer<K extends StoreKey>(key: K): Store[K] {
  if (!serverCache.has(key)) serverCache.set(key, defaults[key]());
  return serverCache.get(key) as Store[K];
}

export function read<K extends StoreKey>(key: K): Store[K] {
  if (!isBrowser()) return readServer(key);
  if (cache.has(key)) return cache.get(key) as Store[K];
  let value: Store[K] = defaults[key]();
  if (LOCAL_KEYS.includes(key)) {
    try {
      const raw = window.localStorage.getItem(LOCAL_PREFIX + key);
      if (raw) value = { ...value, ...JSON.parse(raw) };
    } catch {
      /* blocked storage — use defaults */
    }
  }
  cache.set(key, value);
  return value;
}

/** True once the login state and this role's data have loaded */
export const isReady = () => ready;
export const currentRole = () => role;

/* ------------------------------------------------------------------ */
/* Writing                                                             */
/* ------------------------------------------------------------------ */
function emit() {
  listeners.forEach((l) => l());
}

export function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Replace a key's value. Remote keys are saved to Supabase unless `push: false` (e.g. server already saved it). */
export function write<K extends StoreKey>(key: K, value: Store[K], opts: { push?: boolean } = {}) {
  const prev = read(key);
  cache.set(key, value);
  if (LOCAL_KEYS.includes(key)) {
    try {
      window.localStorage.setItem(LOCAL_PREFIX + key, JSON.stringify(value));
    } catch {
      /* ignore */
    }
  } else if (opts.push !== false && isBrowser()) {
    void pushChange(key, prev, value);
  }
  emit();
}

export function update<K extends StoreKey>(key: K, fn: (prev: Store[K]) => Store[K], opts?: { push?: boolean }) {
  write(key, fn(read(key)), opts);
}

export function insert<K extends ArrayKey>(key: K, item: Item<K>, atStart = true, opts?: { push?: boolean }) {
  update(key, (prev) => (atStart ? [item, ...(prev as Item<K>[])] : [...(prev as Item<K>[]), item]) as Store[K], opts);
}

export function patch<K extends ArrayKey>(key: K, match: (item: Item<K>) => boolean, changes: Partial<Item<K>>, opts?: { push?: boolean }) {
  update(key, (prev) => (prev as Item<K>[]).map((it) => (match(it) ? ({ ...(it as object), ...(changes as object) } as Item<K>) : it)) as Store[K], opts);
}

export function removeWhere<K extends ArrayKey>(key: K, match: (item: Item<K>) => boolean, opts?: { push?: boolean }) {
  update(key, (prev) => (prev as Item<K>[]).filter((it) => !match(it)) as Store[K], opts);
}

/** Put a record the server already saved into the local copy (no second save). */
export function upsertLocal<K extends ArrayKey>(key: K, item: Item<K>) {
  const id = pkOf(key, item as Record<string, unknown>);
  const list = read(key) as Item<K>[];
  const exists = list.some((x) => pkOf(key, x as Record<string, unknown>) === id);
  write(key, (exists ? list.map((x) => (pkOf(key, x as Record<string, unknown>) === id ? item : x)) : [item, ...list]) as Store[K], { push: false });
}

function syncError(message: string) {
  if (isBrowser()) window.dispatchEvent(new CustomEvent("ginnara:sync-error", { detail: message }));
}

async function pushChange(key: StoreKey, prev: unknown, next: unknown) {
  const sb = supabaseBrowser();
  try {
    if (SINGLE_ROW.includes(key)) {
      const { error } = await sb.from("site_config").update({ data: next }).eq("id", key);
      if (error) throw error;
      return;
    }
    const before = new Map((prev as Record<string, unknown>[]).map((it, i) => [pkOf(key, it), { it, i }]));
    const after = next as Record<string, unknown>[];
    const seen = new Set<string>();
    const inserts: Record<string, unknown>[] = [];
    const updates: Record<string, unknown>[] = [];
    after.forEach((it, i) => {
      const id = pkOf(key, it);
      seen.add(id);
      const old = before.get(id);
      const row = { id, data: clean(it), ...(ORDERED.has(key) ? { sort: i } : {}) };
      if (!old) inserts.push(row);
      else if (JSON.stringify(old.it) !== JSON.stringify(it) || (ORDERED.has(key) && old.i !== i)) updates.push(row);
    });
    const deletes = [...before.keys()].filter((id) => !seen.has(id));
    if (inserts.length) {
      const { error } = await sb.from(key).insert(inserts);
      if (error) throw error;
    }
    for (const row of updates) {
      const { error } = await sb.from(key).update({ data: row.data, ...("sort" in row ? { sort: row.sort } : {}) }).eq("id", row.id as string);
      if (error) throw error;
    }
    if (deletes.length) {
      const { error } = await sb.from(key).delete().in("id", deletes);
      if (error) throw error;
    }
  } catch (e) {
    syncError(e instanceof Error ? e.message : "Couldn't save your change.");
    await fetchKey(key); // restore the saved version
    emit();
  }
}

/* ------------------------------------------------------------------ */
/* Loading + live updates                                              */
/* ------------------------------------------------------------------ */
const PUBLIC_KEYS: StoreKey[] = ["services", "categories", "extras", "locations", "packages", "faqs", "posts", "reviews", "content", "pros"];
const CUSTOMER_KEYS: StoreKey[] = ["customers", "bookings"];
const PRO_KEYS: StoreKey[] = ["bookings"];
const STAFF_KEYS: StoreKey[] = ["customers", "bookings", "coupons", "contacts", "notifications", "activity", "admins", "templates"];

function keysFor(r: Role | null): StoreKey[] {
  if (isStaffRole(r)) return [...PUBLIC_KEYS, ...STAFF_KEYS];
  if (r === "pro") return [...PUBLIC_KEYS, ...PRO_KEYS];
  if (r === "customer") return [...PUBLIC_KEYS, ...CUSTOMER_KEYS];
  return PUBLIC_KEYS;
}

/** Load one key from Supabase into `target` (the live cache by default). */
async function fetchKey(key: StoreKey, target: Map<StoreKey, unknown> = cache, forRole: Role | null = role) {
  const sb = supabaseBrowser();
  if (key === "content" || key === "settings") {
    const { data, error } = await sb.from("site_config").select("id, data");
    if (error) throw error;
    for (const row of data ?? []) if (row.id === "content" || row.id === "settings") target.set(row.id, { ...defaults[row.id as "content"](), ...row.data });
    return;
  }
  if (key === "pros" && !isStaffRole(forRole)) {
    // Everyone sees approved cleaners' public profile; a cleaner also gets their own full record
    const [pub, own] = await Promise.all([
      sb.from("pros_public").select("id, data"),
      forRole === "pro" ? sb.from("pros").select("id, data") : Promise.resolve({ data: [], error: null }),
    ]);
    if (pub.error) throw pub.error;
    const mine = (own.data ?? []).map((r) => r.data as Pro);
    target.set("pros", [...mine, ...(pub.data ?? []).map((r) => r.data as Pro).filter((p) => !mine.some((m) => m.id === p.id))]);
    return;
  }
  const q = sb.from(key).select("id, data");
  const { data, error } = await (ORDERED.has(key) ? q.order("sort", { ascending: true }) : q.order("created_at", { ascending: false }));
  if (error) throw error;
  target.set(key, (data ?? []).map((r) => r.data));
}

function applyRealtime(table: string, event: string, row: { id?: string; data?: unknown } | null, oldRow: { id?: string } | null) {
  if (table === "site_config") {
    if (row?.id === "content" || row?.id === "settings") cache.set(row.id, { ...defaults[row.id as "content"](), ...(row.data as object) });
    emit();
    return;
  }
  const key = table as ArrayKey;
  if (!cache.has(key)) return;
  const list = read(key) as unknown as Record<string, unknown>[];
  if (event === "DELETE") {
    const id = oldRow?.id;
    cache.set(key, list.filter((it) => pkOf(key, it) !== id));
  } else if (row?.data) {
    const item = row.data as Record<string, unknown>;
    const id = pkOf(key, item);
    const exists = list.some((it) => pkOf(key, it) === id);
    cache.set(key, exists ? list.map((it) => (pkOf(key, it) === id ? item : it)) : ORDERED.has(key) ? [...list, item] : [item, ...list]);
  }
  emit();
}

function listen(keys: StoreKey[]) {
  const sb = supabaseBrowser();
  if (channel) void sb.removeChannel(channel);
  const tables = new Set(keys.map((k) => (k === "content" || k === "settings" ? "site_config" : k)));
  if (!isStaffRole(role) && role !== "pro") tables.delete("pros"); // public cleaner list comes from a view
  let ch = sb.channel(`ginnara-${Date.now()}`);
  for (const table of tables) {
    ch = ch.on("postgres_changes", { event: "*", schema: "public", table }, (payload) =>
      applyRealtime(table, payload.eventType, payload.new as { id?: string; data?: unknown }, payload.old as { id?: string }),
    );
  }
  channel = ch.subscribe();
}

let generation = 0;
/** The newest syncAuth run — older callers wait for it, so they never read a half-finished login */
let newest: Promise<void> = Promise.resolve();
let inFlight = 0;
/** True while the login/data is being (re)loaded */
export const isSyncing = () => inFlight > 0;

/**
 * Work out who is signed in, load their data and start live updates. Safe to call repeatedly:
 * data is gathered off to the side and swapped in at once, and only the newest call is applied.
 * Every caller resolves only after the NEWEST call has finished, so e.g. a sign-in never reads
 * the role before it's been loaded (even if another tab/focus check started a sync meanwhile).
 */
export function syncAuth(): Promise<void> {
  if (!isBrowser()) return Promise.resolve();
  const gen = ++generation;
  inFlight++;
  const run = (async () => {
    const sb = supabaseBrowser();
    const { data } = await sb.auth.getSession();
    const user = data.session?.user ?? null;
    let nextRole: Role | null = null;
    if (user) {
      const { data: profile } = await sb.from("profiles").select("role").eq("id", user.id).maybeSingle();
      nextRole = (profile?.role as Role) ?? "customer";
    }
    const keys = keysFor(nextRole);
    const fresh = new Map<StoreKey, unknown>();
    const results = await Promise.allSettled(keys.map((k) => fetchKey(k, fresh, nextRole)));
    if (gen !== generation) return; // a newer sign-in/out happened meanwhile
    if (results.some((r) => r.status === "rejected")) syncError("Some data couldn't be loaded. Please refresh the page.");
    role = nextRole;
    // Private data from a previous login is dropped; everything else is replaced in one go
    for (const k of [...STAFF_KEYS, ...CUSTOMER_KEYS, "pros"] as StoreKey[]) if (!fresh.has(k)) cache.set(k, defaults[k]());
    fresh.forEach((v, k) => cache.set(k, v));
    const id = user?.id;
    write("session", nextRole === "pro" ? { proId: id } : isStaffRole(nextRole) ? { adminId: id } : nextRole === "customer" ? { customerId: id } : {});
    ready = true;
    emit();
    listen(keys);
  })().finally(() => {
    inFlight--;
  });
  newest = run;
  return run.then(async () => {
    // A newer sync started meanwhile: wait until the newest one has finished
    for (let current = newest; ; current = newest) {
      await current.catch(() => undefined);
      if (current === newest) break;
    }
  });
}

/** Re-load data for the current login (e.g. the admin "refresh" button). */
export async function reloadAll() {
  await syncAuth();
}

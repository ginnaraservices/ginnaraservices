import type { Booking, Pro } from "@/types";
import { read, syncAuth, upsertLocal } from "./storage";
import { supabaseBrowser } from "./supabase/client";
import { registerProAction } from "./actions/auth";
import { completeJobAction } from "./actions/pros";
import { AVATARS } from "@/data/images";

/** Cleaner application: creates the login + a pending profile on the server, then signs in. */
export async function registerPro(data: Omit<Pro, "id" | "rating" | "jobs" | "status" | "createdAt" | "blockedDates" | "avatar"> & { avatar?: string; website?: string }) {
  const res = await registerProAction(data);
  if (!res.ok) return res;
  const { error } = await supabaseBrowser().auth.signInWithPassword({ email: data.email.trim().toLowerCase(), password: data.password });
  if (error) return { ok: false as const, error: "Application saved — please sign in with your new account." };
  await syncAuth();
  const pro = read("pros").find((p) => p.id === read("session").proId);
  return pro ? { ok: true as const, pro } : { ok: false as const, error: "Application saved — please sign in." };
}

async function run(action: Promise<{ ok: true; booking: Booking } | { ok: false; error: string }>) {
  const res = await action;
  if (!res.ok) throw new Error(res.error);
  upsertLocal("bookings", res.booking);
  return res.booking;
}

export const completeJob = (ref: string) => run(completeJobAction(ref));

export const PRO_SHARE = 0.8;

export const randomAvatar = () => AVATARS[Math.floor(Math.random() * AVATARS.length)];

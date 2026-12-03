import type { Booking } from "@/types";
import { upsertLocal } from "./storage";
import { registerProAction } from "./actions/auth";
import { completeJobAction } from "./actions/pros";
import { AVATARS } from "@/data/images";

/** Cleaner application: saved for the admin to review. No login is created. */
export const registerPro = registerProAction;

async function run(action: Promise<{ ok: true; booking: Booking } | { ok: false; error: string }>) {
  const res = await action;
  if (!res.ok) throw new Error(res.error);
  upsertLocal("bookings", res.booking);
  return res.booking;
}

export const completeJob = (ref: string) => run(completeJobAction(ref));

export const PRO_SHARE = 0.8;

export const randomAvatar = () => AVATARS[Math.floor(Math.random() * AVATARS.length)];

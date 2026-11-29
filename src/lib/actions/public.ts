"use server";

import { emailContact } from "@/lib/email/notify";
import { z } from "zod";
import type { Booking, ContactMessage, Pro, Review } from "@/types";
import { currentUser, supabaseAdmin } from "@/lib/supabase/server";
import { clientIp, HOUR, isBot, withinLimit } from "@/lib/spam";
import { uid } from "@/lib/utils";

type Result = { ok: true } | { ok: false; error: string };
const TOO_MANY = "You've sent a few messages already. Please try again in an hour, or call us.";

async function notify(type: "enquiry" | "review", title: string, body: string, section: string) {
  const id = uid("ntf");
  await supabaseAdmin().from("notifications").insert({ id, data: { id, type, title, body, createdAt: new Date().toISOString(), read: false, section } });
}

const contactInput = z.object({
  name: z.string().trim().min(2, "Enter your name").max(80),
  email: z.string().trim().toLowerCase().email("Enter a valid email").max(120),
  topic: z.string().trim().min(2, "Choose a topic").max(60),
  message: z.string().trim().min(10, "Add a few more details").max(2000),
  phone: z.string().trim().max(30).optional(),
  website: z.string().optional(), // honeypot
});

/** Contact / quote form — max 3 messages per hour per visitor and per email. */
export async function sendContactAction(input: z.input<typeof contactInput>): Promise<Result> {
  const parsed = contactInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Please check the form." };
  const v = parsed.data;
  if (isBot(v.website)) return { ok: true }; // silently ignore bots
  const ip = await clientIp();
  if (!(await withinLimit(`contact:ip:${ip}`, 3, HOUR)) || !(await withinLimit(`contact:email:${v.email}`, 3, HOUR))) return { ok: false, error: TOO_MANY };

  const type = v.topic === "Pricing & quotes" ? "quote" : "contact";
  const msg: ContactMessage = { id: uid("msg"), name: v.name, email: v.email, phone: v.phone || undefined, topic: v.topic, message: v.message, createdAt: new Date().toISOString(), status: "new", type };
  const { error } = await supabaseAdmin().from("contacts").insert({ id: msg.id, data: msg });
  if (error) return { ok: false, error: "We couldn't send your message. Please try again." };
  await notify("enquiry", type === "quote" ? "New quote request" : "New contact message", `${v.name}: ${v.topic}`, "enquiries");
  emailContact({ id: msg.id, name: msg.name, email: msg.email, phone: msg.phone, topic: msg.topic, message: msg.message });
  return { ok: true };
}

/** Footer newsletter — one sign-up per email, max 5 attempts per hour per visitor. */
export async function subscribeNewsletterAction(email: string, website?: string): Promise<Result & { already?: boolean }> {
  const parsed = z.string().trim().toLowerCase().email().max(120).safeParse(email);
  if (!parsed.success) return { ok: false, error: "Enter a valid email" };
  if (isBot(website)) return { ok: true };
  const mail = parsed.data;
  if (!(await withinLimit(`newsletter:ip:${await clientIp()}`, 5, HOUR))) return { ok: false, error: TOO_MANY };

  const db = supabaseAdmin();
  const { data: existing } = await db.from("contacts").select("data").filter("data->>type", "eq", "newsletter").filter("data->>email", "eq", mail).limit(1);
  if (existing?.length) return { ok: true, already: true };
  const msg: ContactMessage = { id: uid("msg"), name: "Newsletter subscriber", email: mail, topic: "Newsletter", message: "Subscribed to monthly cleaning tips from the footer form.", createdAt: new Date().toISOString(), status: "new", type: "newsletter" };
  const { error } = await db.from("contacts").insert({ id: msg.id, data: msg });
  if (error) return { ok: false, error: "We couldn't subscribe you. Please try again." };
  await notify("enquiry", "Newsletter sign-up", `${mail} subscribed to the newsletter.`, "enquiries");
  return { ok: true };
}

const reviewInput = z.object({
  ref: z.string().min(3).max(20),
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().min(3, "Add a short title").max(80),
  text: z.string().trim().min(10, "Add at least 10 characters of feedback").max(1000),
});

/** One review per completed booking, only by the customer who booked it. Published after admin approval. */
export async function submitReviewAction(input: z.input<typeof reviewInput>): Promise<Result & { review?: Review }> {
  const parsed = reviewInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Please check your review." };
  const v = parsed.data;
  const user = await currentUser();
  if (!user) return { ok: false, error: "Please sign in again." };
  const db = supabaseAdmin();
  const { data: row } = await db.from("bookings").select("data").eq("id", v.ref).maybeSingle();
  const b = row?.data as Booking | undefined;
  if (!b || b.customerId !== user.id) return { ok: false, error: "Booking not found." };
  if (b.status !== "completed") return { ok: false, error: "You can review a clean once it's completed." };
  const id = `rev-${b.ref}`;
  const { data: dup } = await db.from("reviews").select("id").eq("id", id).maybeSingle();
  if (dup) return { ok: false, error: "You've already reviewed this clean." };

  const { data: proRow } = b.proId ? await db.from("pros").select("data").eq("id", b.proId).maybeSingle() : { data: null };
  const pro = proRow?.data as Pro | undefined;
  const short = (n: string) => `${n.split(" ")[0]} ${n.split(" ")[1]?.[0] ?? ""}.`.trim();
  const review: Review = {
    id,
    name: short(b.customer.name),
    rating: v.rating,
    title: v.title,
    text: v.text,
    service: b.serviceName,
    city: b.address.city,
    date: new Date().toISOString().slice(0, 10),
    proName: pro ? short(pro.name) : "Ginnara pro",
    proId: b.proId,
    customerId: user.id,
    published: false,
  };
  const { error } = await db.from("reviews").insert({ id, data: review });
  if (error) return { ok: false, error: "We couldn't save your review. Please try again." };
  await notify("review", "Review awaiting approval", `${v.rating}★ review for ${b.serviceName} from ${b.customer.name}.`, "reviews");
  return { ok: true, review };
}

"use server";

import { z } from "zod";
import { currentUser, supabaseAdmin, STAFF_ROLES } from "@/lib/supabase/server";
import { sendEmail } from "@/lib/email/send";
import { brand } from "@/lib/email/notify";
import { applicantCode } from "@/lib/email/templates";
import { unknownPassword } from "@/lib/people-server";
import { clientIp, HOUR, isBot, withinLimit } from "@/lib/spam";
import * as S from "@/lib/applications-server";
import { ID_KINDS, ID_TYPES, type AdminSlot, type IdKind, type InterviewSlot, type AdminApplication, type AdminQuestion, type AppListRow, type AppStatus, type DocType, type MyApplication, type MyDocument, type QuizResult } from "@/types/applications";
import type { AdminRole, AdminUser } from "@/types";
import { uid } from "@/lib/utils";

type Ok = { ok: true };
type Fail = { ok: false; error: string };
const fail = (error: string): Fail => ({ ok: false, error });
const guard = async <T,>(fn: () => Promise<T | Fail>): Promise<T | Fail> => {
  try {
    return await fn();
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Something went wrong. Please try again.");
  }
};

/* ================================================================ applicant */

const email = z.string().trim().toLowerCase().email("Enter a valid email address");

/** Signed-in applicant (role "pro" login). Customers and staff can't apply with the same login. */
async function applicant() {
  const user = await currentUser();
  return user && user.role === "pro" ? user : null;
}

/** Step 0: email a one-time code. Creates the login on first use (it can't be used until the code is entered). */
export async function applicantCodeAction(input: string, website?: string): Promise<Ok | Fail> {
  return guard(async () => {
    const parsed = email.safeParse(input);
    if (!parsed.success) return fail("Enter a valid email address.");
    if (isBot(website)) return fail("We couldn't send your code. Please try again.");
    const mail = parsed.data;
    if (!(await withinLimit(`apply-code:ip:${await clientIp()}`, 10, HOUR)) || !(await withinLimit(`apply-code:email:${mail}`, 5, HOUR))) return fail("Too many codes requested. Please try again in an hour.");
    const db = supabaseAdmin();
    const created = await db.auth.admin.createUser({ email: mail, password: unknownPassword(), email_confirm: false, user_metadata: { account_type: "pro" } });
    if (created.error && !/already|registered|exists/i.test(created.error.message)) return fail("We couldn't send your code. Please try again.");
    const { data, error } = await db.auth.admin.generateLink({ type: "magiclink", email: mail });
    if (error || !data.user || !data.properties?.email_otp) return fail("We couldn't send your code. Please try again.");
    const { data: profile } = await db.from("profiles").select("role").eq("id", data.user.id).maybeSingle();
    const other = await Promise.all(["customers", "admins"].map((t) => db.from(t).select("id").eq("id", data.user!.id).maybeSingle()));
    if ((profile && profile.role !== "pro") || other.some((r) => r.data))
      return fail("This email is already used for a customer or staff account. Please apply with a different email address.");
    const sent = await sendEmail(applicantCode(mail, data.properties.email_otp, await brand()));
    return sent === "sent" || sent === "duplicate" ? { ok: true } : fail("We couldn't send your code. Check the email address and try again.");
  });
}

export async function myApplicationAction(): Promise<{ ok: true; signedIn: boolean; wrongAccount?: boolean; email?: string; app: MyApplication | null; docTypes: DocType[] } | Fail> {
  return guard(async () => {
    const user = await currentUser();
    const docTypes = await S.docTypes();
    if (!user) return { ok: true as const, signedIn: false, app: null, docTypes };
    if (user.role !== "pro") return { ok: true as const, signedIn: true, wrongAccount: true, email: user.email, app: null, docTypes };
    return { ok: true as const, signedIn: true, email: user.email, app: await S.myApplication(user.id, user.email), docTypes };
  });
}

const adult = (dob: string) => {
  const d = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return false;
  const now = new Date();
  const age = now.getUTCFullYear() - d.getUTCFullYear() - (now.getUTCMonth() < d.getUTCMonth() || (now.getUTCMonth() === d.getUTCMonth() && now.getUTCDate() < d.getUTCDate()) ? 1 : 0);
  return age >= 18 && age <= 90;
};

const detailsInput = z.object({
  firstName: z.string().trim().min(1, "Enter your first name").max(60),
  lastName: z.string().trim().min(1, "Enter your last name").max(60),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter your date of birth").refine(adult, "You must be 18 or over to apply"),
  phone: z.string().trim().min(6, "Enter a contact phone number").max(30).regex(/^[+\d][\d\s()-]{5,}$/, "Enter a valid phone number"),
  street: z.string().trim().min(3, "Enter your address").max(120),
  city: z.string().trim().min(2, "Enter your city").max(80),
  postcode: z.string().trim().toUpperCase().regex(/^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/, "Enter a valid UK postcode"),
  experience: z.string().min(1, "Choose your cleaning experience").max(60),
  previousWork: z.string().trim().min(10, "Tell us a little about your previous work (at least 10 characters)").max(1500),
  services: z.array(z.string().max(60)).min(1, "Choose at least one service").max(20),
  areas: z.string().trim().min(2, "Tell us the areas or postcodes you can work in").max(500),
  availability: z.array(z.enum(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"])).min(1, "Choose at least one day"),
  hours: z.array(z.string().max(40)).min(1, "Choose your preferred hours").max(4),
  intro: z.string().trim().max(1000).default(""),
  idType: z.enum(Object.keys(ID_TYPES) as [keyof typeof ID_TYPES, ...(keyof typeof ID_TYPES)[]]),
  idNumber: z
    .string()
    .trim()
    .min(5, "Enter your ID document number")
    .max(30)
    .refine((v) => /^[A-Z0-9]{5,20}$/.test(S.normaliseIdNumber(v)), "Enter the document number exactly as shown (letters and numbers)"),
});

/** Step 1: save personal details (and run the identity duplicate checks) */
export async function saveDetailsAction(input: z.input<typeof detailsInput>): Promise<{ ok: true; status: AppStatus; held?: boolean; message?: string } | Fail> {
  return guard(async () => {
    const user = await applicant();
    if (!user) return fail("Please sign in again.");
    const parsed = detailsInput.safeParse(input);
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Please check your details.");
    const { idNumber, ...d } = parsed.data;
    const r = await S.saveDetails(user, { ...d, intro: d.intro ?? "" }, idNumber);
    if (!r.ok) return r;
    return r.held ? { ok: true as const, status: r.status, held: true, message: S.DUPLICATE_MESSAGE } : r;
  });
}

/** Step 2a: get a one-time link to upload one document straight to private storage */
export async function startUploadAction(docType: string, fileName: string, size: number, mime: string) {
  return guard(async () => {
    const user = await applicant();
    if (!user) return fail("Please sign in again.");
    return S.startUpload(user.id, String(docType).slice(0, 40), String(fileName).slice(0, 200), Number(size), String(mime));
  });
}

/** Step 2b: the upload finished — check the file on the server and record it */
export async function finishUploadAction(docType: string, path: string, fileName: string, idKind?: string): Promise<{ ok: true; document: MyDocument; status: AppStatus } | Fail> {
  return guard(async () => {
    const user = await applicant();
    if (!user) return fail("Please sign in again.");
    const kind = idKind && idKind in ID_KINDS ? (idKind as IdKind) : undefined;
    return S.finishUpload(user.id, String(docType).slice(0, 40), String(path).slice(0, 300), String(fileName).slice(0, 200), kind ? { idKind: kind } : {});
  });
}

const verificationInput = z.object({
  ni: z.string().max(20).optional(),
  rtwRoute: z.enum(["share_code", "british_irish"]).optional(),
  shareCode: z.string().max(20).optional(),
  idKind: z.enum(Object.keys(ID_KINDS) as [IdKind, ...IdKind[]]).optional(),
  dbsIssueDate: z.string().max(10).optional(),
  dbsNumber: z.string().max(20).optional(),
});

/** Identity & Verification: save (submit=false) or "Save and continue" (submit=true). Never marks anything verified. */
export async function saveVerificationAction(input: z.input<typeof verificationInput>, submit: boolean): Promise<{ ok: true; status: AppStatus } | Fail> {
  return guard(async () => {
    const user = await applicant();
    if (!user) return fail("Please sign in again.");
    const p = verificationInput.safeParse(input);
    if (!p.success) return fail("Please check your details.");
    return S.saveVerification(user, p.data, !!submit);
  });
}

/** Interview times the applicant can choose from (only once their verification is submitted) */
export async function interviewSlotsAction(): Promise<{ ok: true; slots: InterviewSlot[] } | Fail> {
  return guard(async () => {
    const user = await applicant();
    if (!user) return fail("Please sign in again.");
    const app = await S.appOfUser(user.id);
    if (!app || (app.status !== "interview_pending" && app.status !== "interview_booked")) return fail("Interview booking isn't open yet.");
    return { ok: true as const, slots: await S.openSlots() };
  });
}

export async function bookInterviewAction(slotId: string): Promise<{ ok: true; slot: InterviewSlot } | Fail> {
  return guard(async () => {
    const user = await applicant();
    if (!user) return fail("Please sign in again.");
    return S.bookInterview(user, String(slotId));
  });
}

export async function startQuizAction(): Promise<Ok | Fail> {
  return guard(async () => {
    const user = await applicant();
    if (!user) return fail("Please sign in again.");
    return S.startQuiz(user.id);
  });
}

/** Step 3: submit answers (positions as shown). The server marks them; any score sent by the browser is ignored. */
export async function submitQuizAction(attemptId: string, answers: Record<string, number>): Promise<{ ok: true; result: QuizResult; status: AppStatus } | Fail> {
  return guard(async () => {
    const user = await applicant();
    if (!user) return fail("Please sign in again.");
    if (typeof answers !== "object" || !answers) return fail("Please answer every question.");
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(answers).slice(0, 200)) if (/^[0-9a-f-]{36}$/i.test(k)) clean[k] = Number(v);
    return S.submitQuiz(user, String(attemptId), clean);
  });
}

/* ================================================================ admin */

async function staff(roles: AdminRole[] = ["owner", "manager", "staff"]) {
  const user = await currentUser();
  if (!user || !STAFF_ROLES.includes(user.role)) return null;
  const { data } = await supabaseAdmin().from("admins").select("data").eq("id", user.id).maybeSingle();
  const admin = data?.data as AdminUser | undefined;
  return admin?.active && roles.includes(admin.role) ? admin : null;
}
const asActor = (a: AdminUser): S.Actor => ({ role: "admin", id: a.id, name: a.name });
const NO = "You don't have permission to do this.";
const DECIDERS: AdminRole[] = ["owner", "manager"];

async function record(admin: AdminUser, action: string, target: string) {
  const id = uid("act");
  await supabaseAdmin().from("activity").insert({ id, data: { id, at: new Date().toISOString(), actorId: admin.id, actorName: admin.name, category: "Cleaners", action, target } });
}

export async function adminListApplicationsAction(): Promise<{ ok: true; rows: AppListRow[] } | Fail> {
  return guard(async () => ((await staff()) ? { ok: true as const, rows: await S.listApplications() } : fail(NO)));
}

export async function adminApplicationAction(id: string): Promise<{ ok: true; app: AdminApplication } | Fail> {
  return guard(async () => {
    if (!(await staff())) return fail(NO);
    const app = await S.adminApplication(String(id));
    return app ? { ok: true as const, app } : fail("Application not found.");
  });
}

const REVIEW: S.ReviewStatus[] = ["pending", "verified", "rejected", "info_required"];

export async function adminDocumentStatusAction(docId: string, status: S.ReviewStatus, note = ""): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff();
    if (!a) return fail(NO);
    if (!REVIEW.includes(status)) return fail("Unknown status.");
    return (await S.setDocumentStatus(String(docId), status, String(note).slice(0, 500), asActor(a))) ? { ok: true as const } : fail("Document not found.");
  });
}

export async function adminReviewNiAction(appId: string, status: S.ReviewStatus, note = ""): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff();
    if (!a) return fail(NO);
    if (!REVIEW.includes(status)) return fail("Unknown status.");
    return S.reviewNi(String(appId), status, String(note).slice(0, 500), asActor(a));
  });
}

export async function adminReviewRtwAction(appId: string, r: { status: S.ReviewStatus; note?: string; checkedOn?: string; restrictions?: string; expiry?: string }): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff();
    if (!a) return fail(NO);
    if (!REVIEW.includes(r?.status)) return fail("Unknown status.");
    return S.reviewRtw(String(appId), { status: r.status, note: String(r.note ?? "").slice(0, 500), checkedOn: r.checkedOn ? String(r.checkedOn).slice(0, 10) : undefined, restrictions: String(r.restrictions ?? "").slice(0, 500), expiry: r.expiry ? String(r.expiry).slice(0, 10) : undefined }, asActor(a));
  });
}

/** Full NI number or share code: owners and managers only, and it's written in the application history */
export async function adminRevealAction(appId: string, what: "ni" | "share_code"): Promise<{ ok: true; value: string } | Fail> {
  return guard(async () => {
    const a = await staff(DECIDERS);
    if (!a) return fail("Only owners and managers can see the full number.");
    if (what !== "ni" && what !== "share_code") return fail("Unknown item.");
    const r = await S.revealSensitive(String(appId), what, asActor(a));
    if (r.ok) await record(a, what === "ni" ? "Viewed a cleaner applicant's NI number" : "Viewed a cleaner applicant's share code", String(appId));
    return r;
  });
}

export async function adminInterviewOutcomeAction(appId: string, outcome: "held" | "no_show" | "cancelled", note = ""): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff();
    if (!a) return fail(NO);
    if (!["held", "no_show", "cancelled"].includes(outcome)) return fail("Unknown outcome.");
    const r = await S.interviewOutcome(String(appId), outcome, String(note).slice(0, 1000), asActor(a));
    if (r.ok) await record(a, `Marked a cleaner interview as ${outcome.replace("_", "-")}`, String(appId));
    return r;
  });
}

/* ---------------- Interview times and meeting link (owner/manager) ---------------- */

export async function adminSlotsAction(): Promise<{ ok: true; slots: AdminSlot[]; meetLink: string } | Fail> {
  return guard(async () => ((await staff()) ? { ok: true as const, slots: await S.adminSlots(), meetLink: await S.meetLink() } : fail(NO)));
}

export async function adminAddSlotsAction(date: string, times: string[], minutes: number): Promise<{ ok: true; added: number } | Fail> {
  return guard(async () => {
    const a = await staff(DECIDERS);
    if (!a) return fail(NO);
    const r = await S.addSlots(String(date), (times ?? []).map(String).slice(0, 48), Math.round(Number(minutes)), asActor(a));
    if (r.ok) await record(a, `Added ${r.added} interview time${r.added === 1 ? "" : "s"}`, String(date));
    return r;
  });
}

export async function adminDeleteSlotAction(slotId: string): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff(DECIDERS);
    if (!a) return fail(NO);
    return S.deleteSlot(String(slotId));
  });
}

export async function adminSetMeetLinkAction(link: string): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff(DECIDERS);
    if (!a) return fail(NO);
    const l = String(link).trim().slice(0, 300);
    if (l && !/^https:\/\/[^\s]+$/.test(l)) return fail("Paste the full meeting link, starting with https://");
    if (!(await S.setAppConfig({ meetLink: l }))) return fail("Couldn't save the link.");
    await record(a, "Changed the cleaner interview meeting link", "Applications");
    return { ok: true as const };
  });
}

export async function adminNoteAction(appId: string, text: string): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff();
    if (!a) return fail(NO);
    const t = String(text).trim().slice(0, 2000);
    if (!t) return fail("Write a note first.");
    if (!(await S.appById(String(appId)))) return fail("Application not found.");
    await S.logEvent(String(appId), "note", asActor(a), { text: t });
    return { ok: true as const };
  });
}

export async function adminRequestInfoAction(appId: string, message: string, replaceDocs: string[] = []): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff(DECIDERS);
    if (!a) return fail(NO);
    const m = String(message).trim().slice(0, 2000);
    if (m.length < 5) return fail("Tell the applicant what you need.");
    const r = await S.requestInfo(String(appId), m, (replaceDocs ?? []).map(String).filter((x) => /^[a-z_]{2,40}$/.test(x)).slice(0, 10), asActor(a));
    if (r.ok) await record(a, "Asked a cleaner applicant for more information", String(appId));
    return r.ok ? { ok: true as const } : r;
  });
}

export async function adminApproveAction(appId: string): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff(DECIDERS);
    if (!a) return fail(NO);
    const r = await S.approve(String(appId), asActor(a));
    if (r.ok) await record(a, "Approved a cleaner application (added to Cleaners)", String(appId));
    return r.ok ? { ok: true as const } : r;
  });
}

export async function adminRejectAction(appId: string, reason: string): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff(DECIDERS);
    if (!a) return fail(NO);
    const why = String(reason).trim().slice(0, 1000);
    if (why.length < 3) return fail("Please give a reason.");
    const r = await S.reject(String(appId), why, asActor(a));
    if (r.ok) await record(a, "Rejected a cleaner application", String(appId));
    return r.ok ? { ok: true as const } : r;
  });
}

export async function adminResolveFlagAction(flagId: string, decision: "not_duplicate" | "confirmed", note = ""): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff(DECIDERS);
    if (!a) return fail(NO);
    if (decision !== "not_duplicate" && decision !== "confirmed") return fail("Unknown decision.");
    return S.resolveFlag(String(flagId), decision, String(note).slice(0, 1000), asActor(a));
  });
}

export async function adminAllowRetakeAction(appId: string): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff(DECIDERS);
    if (!a) return fail(NO);
    return S.allowRetake(String(appId), asActor(a));
  });
}

/* ---------------- Setup: documents, quiz questions (with answers), pass mark — owner/manager only ---------------- */

export async function adminSetupAction(): Promise<{ ok: true; docTypes: DocType[]; questions: AdminQuestion[]; passMark: number } | Fail> {
  return guard(async () => {
    if (!(await staff(DECIDERS))) return fail(NO);
    const db = supabaseAdmin();
    const { data } = await db.from("pro_quiz_questions").select("*").order("sort").order("created_at");
    const questions = ((data ?? []) as { id: string; topic: string; question: string; options: string[]; correct_index: number; active: boolean; sort: number }[]).map((q) => ({ id: q.id, topic: q.topic, question: q.question, options: q.options, correctIndex: q.correct_index, active: q.active, sort: q.sort }));
    return { ok: true as const, docTypes: await S.docTypes(false), questions, passMark: await S.passMark() };
  });
}

const questionInput = z.object({
  id: z.string().uuid().optional(),
  topic: z.string().trim().max(60).default(""),
  question: z.string().trim().min(5, "Write the question").max(500),
  options: z.array(z.string().trim().min(1, "Fill in all four answers").max(300)).length(4),
  correctIndex: z.number().int().min(0).max(3),
  active: z.boolean(),
  sort: z.number().int().min(0).max(1000),
});

export async function adminSaveQuestionAction(input: z.input<typeof questionInput>): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff(DECIDERS);
    if (!a) return fail(NO);
    const p = questionInput.safeParse(input);
    if (!p.success) return fail(p.error.issues[0]?.message ?? "Please check the question.");
    const q = p.data;
    const row = { topic: q.topic, question: q.question, options: q.options, correct_index: q.correctIndex, active: q.active, sort: q.sort };
    const db = supabaseAdmin();
    const { error } = q.id ? await db.from("pro_quiz_questions").update(row).eq("id", q.id) : await db.from("pro_quiz_questions").insert(row);
    if (error) return fail("Couldn't save the question.");
    await record(a, q.id ? "Edited a quiz question" : "Added a quiz question", q.question.slice(0, 60));
    return { ok: true as const };
  });
}

export async function adminSaveDocTypeAction(input: { id: string; name: string; description: string; required: boolean; active: boolean; sort: number }): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff(DECIDERS);
    if (!a) return fail(NO);
    const p = z
      .object({ id: z.string().regex(/^[a-z0-9_]{2,40}$/, "Use lowercase letters, numbers and _ for the id"), name: z.string().trim().min(2).max(80), description: z.string().trim().max(400), required: z.boolean(), active: z.boolean(), sort: z.number().int().min(0).max(100) })
      .safeParse(input);
    if (!p.success) return fail(p.error.issues[0]?.message ?? "Please check the document.");
    const { error } = await supabaseAdmin().from("pro_document_types").upsert(p.data);
    if (error) return fail("Couldn't save the document type.");
    await record(a, "Changed required applicant documents", p.data.name);
    return { ok: true as const };
  });
}

export async function adminSetPassMarkAction(mark: number): Promise<Ok | Fail> {
  return guard(async () => {
    const a = await staff(DECIDERS);
    if (!a) return fail(NO);
    const m = Math.round(Number(mark));
    if (!(m >= 50 && m <= 100)) return fail("Choose a pass mark between 50% and 100%.");
    if (!(await S.setAppConfig({ passMark: m }))) return fail("Couldn't save the pass mark.");
    await record(a, `Set the cleaner quiz pass mark to ${m}%`, "Applications");
    return { ok: true as const };
  });
}

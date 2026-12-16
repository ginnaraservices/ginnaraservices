import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomInt, randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/server";
import { sendEmail } from "@/lib/email/send";
import { brand } from "@/lib/email/notify";
import * as T from "@/lib/email/templates";
import { uid } from "@/lib/utils";
import { ID_KINDS, maskNi, maskShareCode, niError, normaliseNi, normaliseShareCode, shareCodeError, type AdminApplication, type AdminAttempt, type AdminSlot, type AdminVerification, type AppEvent, type AppListRow, type AppStatus, type ApplicantDetails, type DocType, type DuplicateFlag, type IdKind, type IdType, type InterviewSlot, type MyApplication, type MyDocument, type MyInterview, type MyVerification, type QuizResult, type VerifyStatus } from "@/types/applications";

/*
 * Become a Pro — everything that decides anything happens here, on the server:
 * who the applicant is (from their session, never from the browser), status changes, duplicate checks,
 * file checks and the quiz score. The browser only ever receives questions without answers.
 */

type Fail = { ok: false; error: string };
export const fail = (error: string): Fail => ({ ok: false, error });
export type Actor = { role: "applicant" | "admin" | "system"; id?: string; name?: string };

const db = () => supabaseAdmin();
export const BUCKET = "pro-documents";
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_BYTES = 5 * 1024 * 1024;
/** Photos are made smaller in the browser first, so this only matters if that didn't happen */
export const FILE_TYPES: Record<string, { ext: string[]; max: number; magic: (b: Uint8Array) => boolean }> = {
  "application/pdf": { ext: ["pdf"], max: MAX_PDF_BYTES, magic: (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 },
  "image/jpeg": { ext: ["jpg", "jpeg"], max: MAX_FILE_BYTES, magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/png": { ext: ["png"], max: MAX_FILE_BYTES, magic: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
};
export const DUPLICATE_MESSAGE = "Our records indicate that an application may already exist using these details. Please contact the Ginnara team if you believe this is an error.";

/* ---------------- Status rules (the only way a status changes) ---------------- */

const NEXT: Record<AppStatus, AppStatus[]> = {
  draft: ["details_completed", "on_hold"],
  details_completed: ["quiz_pending", "on_hold"],
  quiz_pending: ["documents_pending", "quiz_failed"],
  quiz_passed: ["documents_pending"],
  quiz_failed: ["details_completed", "rejected"],
  documents_pending: ["interview_pending", "on_hold", "rejected"],
  documents_completed: ["interview_pending", "rejected"],
  interview_pending: ["interview_booked", "more_information_required", "rejected"],
  interview_booked: ["interview_pending", "under_review", "more_information_required", "rejected"],
  under_review: ["more_information_required", "approved", "rejected"],
  more_information_required: ["interview_pending", "interview_booked", "under_review", "rejected"],
  on_hold: ["details_completed", "rejected"],
  approved: [],
  rejected: [],
};

/** Move an application from one status to another, only if allowed and only if nobody changed it meanwhile */
export async function moveStatus(appId: string, from: AppStatus, to: AppStatus, actor: Actor, detail: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  if (!NEXT[from]?.includes(to)) return false;
  const { data } = await db()
    .from("pro_applications")
    .update({ status: to, updated_at: new Date().toISOString(), ...extra })
    .eq("id", appId)
    .eq("status", from)
    .select("id");
  if (!data?.length) return false;
  await logEvent(appId, "status", actor, { from, to, ...detail });
  return true;
}

export async function logEvent(appId: string, kind: string, actor: Actor, detail: Record<string, unknown> = {}) {
  await db().from("pro_application_events").insert({ application_id: appId, kind, actor_role: actor.role, actor_id: actor.id ?? null, actor_name: actor.name ?? null, detail });
}

export async function notifyAdmins(title: string, body: string) {
  const id = uid("ntf");
  await db().from("notifications").insert({ id, data: { id, type: "pro", title, body, createdAt: new Date().toISOString(), read: false, section: "applications" } });
}

/* ---------------- Fingerprints (keyed HMAC — never the raw number) ---------------- */

function secret() {
  const s = process.env.APPLICANT_ID_SECRET;
  if (!s || s.length < 32) throw new Error("Applications are not set up yet (APPLICANT_ID_SECRET missing).");
  return s;
}
const hmac = (label: string, value: string) => createHmac("sha256", secret()).update(`${label}\u0000${value}`).digest("hex");

/** Same document number however it's typed: capitals, no spaces, dashes or dots */
export const normaliseIdNumber = (n: string) => n.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]/g, "");
export const idFingerprint = (type: IdType, number: string) => hmac("id-document", `${type}:${normaliseIdNumber(number)}`);
const normName = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
export const nameDobKey = (first: string, last: string, dob: string) => hmac("name-dob", `${normName(first)}|${normName(last)}|${dob}`);

/* ---------------- Reading ---------------- */

type AppRow = {
  id: string;
  user_id: string;
  email: string;
  status: AppStatus;
  data: Partial<ApplicantDetails> & { name?: string };
  id_fingerprint: string | null;
  held_fingerprint: string | null;
  name_dob_key: string | null;
  duplicate_flag: boolean;
  quiz_attempts_allowed: number;
  info_request: string | null;
  info_return_status: AppStatus | null;
  interview_reschedules: number;
  decision_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  pro_id: string | null;
  submitted_at: string | null;
  created_at: string;
};

export async function appOfUser(userId: string) {
  const { data } = await db().from("pro_applications").select("*").eq("user_id", userId).maybeSingle();
  return (data as AppRow | null) ?? null;
}
export async function appById(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await db().from("pro_applications").select("*").eq("id", id).maybeSingle();
  return (data as AppRow | null) ?? null;
}

export async function passMark() {
  const { data } = await db().from("site_config").select("data").eq("id", "applications").maybeSingle();
  const m = Number((data?.data as { passMark?: number } | undefined)?.passMark);
  return m >= 1 && m <= 100 ? m : 75;
}

export async function docTypes(activeOnly = true): Promise<DocType[]> {
  let q = db().from("pro_document_types").select("*").order("sort");
  if (activeOnly) q = q.eq("active", true);
  const { data } = await q;
  return (data ?? []) as DocType[];
}

type DocRow = { id: string; application_id: string; doc_type: string; file_name: string; storage_path: string; mime_type: string; size_bytes: number; sha256: string; status: MyDocument["status"]; admin_note: string | null; uploaded_at: string; reviewed_at: string | null; reviewed_by: string | null; meta: MyDocument["meta"] | null };
export async function docRows(appId: string) {
  const { data } = await db().from("pro_documents").select("*").eq("application_id", appId);
  return (data ?? []) as DocRow[];
}
const myDoc = (d: DocRow): MyDocument => ({ id: d.id, docType: d.doc_type, fileName: d.file_name, sizeBytes: d.size_bytes, status: d.status, adminNote: d.admin_note, uploadedAt: d.uploaded_at, meta: d.meta ?? {} });
const NEEDS_NEW: MyDocument["status"][] = ["rejected", "info_required", "replace_requested"];

/** Every required document is uploaded and not waiting for a replacement */
export async function docsComplete(appId: string) {
  const [types, docs] = await Promise.all([docTypes(), docRows(appId)]);
  return types.filter((t) => t.required).every((t) => docs.some((d) => d.doc_type === t.id && !NEEDS_NEW.includes(d.status)));
}

type AttemptRow = { id: string; application_id: string; attempt_no: number; question_ids: string[]; option_orders: number[][]; started_at: string; submitted_at: string | null; total: number | null; correct: number | null; percent: number | null; pass_mark: number | null; passed: boolean | null };
async function attempts(appId: string) {
  const { data } = await db().from("pro_quiz_attempts").select("*").eq("application_id", appId).order("attempt_no");
  return (data ?? []) as AttemptRow[];
}
const resultOf = (a: AttemptRow): QuizResult => ({ total: a.total ?? 0, correct: a.correct ?? 0, incorrect: (a.total ?? 0) - (a.correct ?? 0), percent: Number(a.percent ?? 0), passed: !!a.passed, passMark: Number(a.pass_mark ?? 75) });

type QRow = { id: string; topic: string; question: string; options: string[]; correct_index: number; active: boolean; sort: number };
async function questionsByIds(ids: string[]) {
  const { data } = await db().from("pro_quiz_questions").select("*").in("id", ids);
  const map = new Map(((data ?? []) as QRow[]).map((q) => [q.id, q]));
  return ids.map((id) => map.get(id)).filter(Boolean) as QRow[];
}

/** The applicant's own view. Questions only while their attempt is open, and never with answers. */
export async function myApplication(userId: string, email: string): Promise<MyApplication | null> {
  const a = await appOfUser(userId);
  const [types, mark] = await Promise.all([docTypes(), passMark()]);
  if (!a) return null;
  const [docs, tries] = await Promise.all([docRows(a.id), attempts(a.id)]);
  const last = tries[tries.length - 1];
  const quiz: MyApplication["quiz"] = {};
  if (last?.submitted_at) quiz.result = resultOf(last);
  else if (last && a.status === "quiz_pending") {
    const qs = await questionsByIds(last.question_ids);
    quiz.attemptId = last.id;
    quiz.questions = qs.map((q, i) => ({ id: q.id, question: q.question, options: (last.option_orders[i] ?? [0, 1, 2, 3]).map((o) => q.options[o]) }));
  }
  const details = { ...a.data };
  delete details.name;
  return {
    id: a.id,
    status: a.status,
    email: a.email || email,
    details: a.data.firstName ? (details as ApplicantDetails) : null,
    infoRequest: a.status === "more_information_required" ? a.info_request : null,
    decisionReason: a.status === "rejected" ? a.decision_reason : null,
    documents: docs.map(myDoc),
    docTypes: types,
    quiz,
    passMark: last?.pass_mark ? Number(last.pass_mark) : mark,
    verification: await myVerification(a.id),
    interview: await myInterview(a),
    infoItems: a.status === "more_information_required" ? await infoItemsOf(a.id) : [],
  };
}

/* ---------------- Duplicate flags ---------------- */

async function flag(appId: string, kind: DuplicateFlag["kind"], other: string | null, detail: Record<string, unknown>) {
  // One open flag per pair and kind
  let q = db().from("pro_duplicate_flags").select("id").eq("application_id", appId).eq("kind", kind);
  q = other ? q.eq("other_application_id", other) : q.is("other_application_id", null);
  const { data } = await q.limit(1);
  if (data?.length) return;
  await db().from("pro_duplicate_flags").insert({ application_id: appId, other_application_id: other, kind, detail });
  await db().from("pro_applications").update({ duplicate_flag: true }).eq("id", appId);
  await logEvent(appId, "duplicate_flag", { role: "system" }, { kind, ...detail });
}

/* ---------------- Step 1: details ---------------- */

export async function saveDetails(user: { id: string; email: string }, d: ApplicantDetails, idNumber: string): Promise<{ ok: true; status: AppStatus; held?: boolean } | Fail> {
  const existing = await appOfUser(user.id);
  if (existing && existing.status !== "draft" && existing.status !== "details_completed") return fail("Your details can't be changed at this stage. Please contact us if something is wrong.");
  const fp = idFingerprint(d.idType, idNumber);
  const nameKey = nameDobKey(d.firstName, d.lastName, d.dob);
  const data = { ...d, name: `${d.firstName} ${d.lastName}` };
  const actor: Actor = { role: "applicant", id: user.id, name: data.name };

  let app = existing;
  let held = false;
  if (!app) {
    const ins = await db().from("pro_applications").insert({ user_id: user.id, email: user.email.toLowerCase(), status: "details_completed", data, id_fingerprint: fp, name_dob_key: nameKey, submitted_at: new Date().toISOString() }).select("*").single();
    if (ins.error?.code === "23505" && /user_id/.test(ins.error.message)) return saveDetails(user, d, idNumber); // double click: it exists now
    if (ins.error?.code === "23505") {
      // Same identity document as an existing application: keep this one on hold for the team, never overwrite the other
      const held2 = await db().from("pro_applications").insert({ user_id: user.id, email: user.email.toLowerCase(), status: "on_hold", data, held_fingerprint: fp, name_dob_key: nameKey, duplicate_flag: true, submitted_at: new Date().toISOString() }).select("*").single();
      if (held2.error?.code === "23505") return saveDetails(user, d, idNumber);
      if (held2.error) return fail("We couldn't save your details. Please try again.");
      app = held2.data as AppRow;
      held = true;
    } else if (ins.error) return fail("We couldn't save your details. Please try again.");
    else app = ins.data as AppRow;
    await logEvent(app.id, "created", actor, {});
    if (!held) await logEvent(app.id, "status", actor, { from: "draft", to: "details_completed" });
    await notifyAdmins("New cleaner application started", `${data.name} (${app.email}) started an application.`);
  } else {
    const upd = await db().from("pro_applications").update({ data, id_fingerprint: fp, name_dob_key: nameKey, updated_at: new Date().toISOString() }).eq("id", app.id).select("*").single();
    if (upd.error?.code === "23505") {
      await db().from("pro_applications").update({ data, id_fingerprint: null, held_fingerprint: fp, name_dob_key: nameKey }).eq("id", app.id);
      held = await moveStatus(app.id, app.status, "on_hold", { role: "system" }, { reason: "same identity document as another application" });
      if (!held) return fail("We couldn't save your details. Please try again.");
    } else if (upd.error) return fail("We couldn't save your details. Please try again.");
    else app = upd.data as AppRow;
    await logEvent(app.id, "details_updated", actor, {});
  }

  if (held) {
    const { data: holder } = await db().from("pro_applications").select("id").eq("id_fingerprint", fp).neq("id", app.id).maybeSingle();
    await flag(app.id, "id_document", (holder?.id as string) ?? null, { note: "The same identity document number was used on another application." });
    if (holder?.id) await flag(holder.id as string, "id_document", app.id, { note: "Another account tried to apply with this identity document.", attemptedEmail: user.email });
    await notifyAdmins("Possible duplicate cleaner application", `${data.name} (${user.email}) used an identity document already on another application. It's on hold for your review.`);
  }

  // Warning signals only: same name and date of birth, or a cleaner already registered with this email
  const { data: same } = await db().from("pro_applications").select("id").eq("name_dob_key", nameKey).neq("id", app.id).limit(5);
  for (const o of same ?? []) {
    await flag(app.id, "name_dob", o.id as string, { note: "Same full name and date of birth as another application (could be a different person)." });
    await flag(o.id as string, "name_dob", app.id, { note: "Same full name and date of birth as a newer application." });
  }
  const { data: pro } = await db().from("pros").select("id").eq("data->>email", user.email.toLowerCase()).neq("id", user.id).limit(1);
  if (pro?.length) await flag(app.id, "email", null, { note: "A cleaner with this email is already in your Cleaners list.", proId: pro[0].id });

  return { ok: true, status: held ? "on_hold" : app.status, held };
}

/* ---------------- Step 2: documents ---------------- */

const UPLOAD_OPEN: AppStatus[] = ["documents_pending", "more_information_required"];
const PHOTO_MIN = 400;

/** Width × height from a PNG or JPEG header (no image library needed) */
export function imageSize(b: Uint8Array): { w: number; h: number } | null {
  if (b[0] === 0x89 && b[1] === 0x50) return { w: (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19], h: (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23] };
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return null;
}
const extOf = (name: string) => (name.split(".").pop() ?? "").toLowerCase();

/** A one-time upload link for one document. The file goes straight to the private bucket; it's checked in finishUpload. */
export async function startUpload(userId: string, docType: string, fileName: string, size: number, mime: string): Promise<{ ok: true; signedUrl: string; path: string } | Fail> {
  const app = await appOfUser(userId);
  if (!app) return fail("Please complete your details first.");
  if (!UPLOAD_OPEN.includes(app.status)) return fail("Documents can't be changed at this stage.");
  const t = (await docTypes()).find((x) => x.id === docType);
  if (!t) return fail("Unknown document.");
  const kind = FILE_TYPES[mime];
  if (docType === "profile_photo" && mime === "application/pdf") return fail("Your profile picture must be a JPG or PNG photo.");
  const cur = (await docRows(app.id)).find((d) => d.doc_type === docType);
  if (cur && (cur.status === "verified" || cur.status === "pending")) return fail(cur.status === "verified" ? "This document is already verified." : "This document is being checked. You can replace it if our team asks you to.");
  if (!kind || !kind.ext.includes(extOf(fileName))) return fail("Please upload a PDF, JPG or PNG file.");
  if (!(size > 0 && size <= kind.max)) return fail(mime === "application/pdf" ? "PDFs must be 5 MB or smaller. You can upload a photo of the document instead." : "Files must be 10 MB or smaller.");
  const path = `${userId}/${docType}-${randomUUID()}.${kind.ext[0]}`;
  const { data, error } = await db().storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) return fail("Upload isn't available right now. Please try again.");
  return { ok: true, signedUrl: data.signedUrl, path };
}

/** Check the uploaded file really is what it claims (size + file signature), then record it */
export async function finishUpload(userId: string, docType: string, path: string, fileName: string, meta: MyDocument["meta"] = {}): Promise<{ ok: true; document: MyDocument; status: AppStatus } | Fail> {
  const app = await appOfUser(userId);
  if (!app || !UPLOAD_OPEN.includes(app.status)) return fail("Documents can't be changed at this stage.");
  if (!path.startsWith(`${userId}/${docType}-`) || path.includes("..")) return fail("Upload not found.");
  const ext = extOf(path);
  const mime = Object.entries(FILE_TYPES).find(([, v]) => v.ext[0] === ext)?.[0];
  const { data: blob, error } = await db().storage.from(BUCKET).download(path);
  if (error || !blob || !mime) return fail("We couldn't find your upload. Please try again.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const bad = bytes.length === 0 || bytes.length > FILE_TYPES[mime].max ? (mime === "application/pdf" ? "PDFs must be 5 MB or smaller." : "Files must be 10 MB or smaller.") : !FILE_TYPES[mime].magic(bytes) ? "This file isn't a real PDF, JPG or PNG. Please upload a different file." : null;
  const size = docType === "profile_photo" ? imageSize(bytes) : null;
  const tooSmall = docType === "profile_photo" && (!size || size.w < PHOTO_MIN || size.h < PHOTO_MIN) ? `Your profile picture must be at least ${PHOTO_MIN} × ${PHOTO_MIN} pixels. Please choose a bigger, clearer photo.` : null;
  if (bad || tooSmall) {
    await db().storage.from(BUCKET).remove([path]);
    return fail((bad ?? tooSmall)!);
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const cleanName = fileName.replace(/[^\w .()-]/g, "_").slice(0, 120) || `document.${ext}`;
  const old = (await docRows(app.id)).find((d) => d.doc_type === docType);
  const keepMeta = { ...(old?.meta ?? {}), ...(meta.idKind && docType === "identity" ? { idKind: meta.idKind } : {}) };
  const row = { application_id: app.id, doc_type: docType, file_name: cleanName, storage_path: path, mime_type: mime, size_bytes: bytes.length, sha256, status: "uploaded", admin_note: null, uploaded_at: new Date().toISOString(), reviewed_at: null, reviewed_by: null, meta: keepMeta };
  const { data: saved, error: e2 } = await db().from("pro_documents").upsert(row, { onConflict: "application_id,doc_type" }).select("*").single();
  if (e2 || !saved) {
    await db().storage.from(BUCKET).remove([path]);
    return fail("We couldn't save your document. Please try again.");
  }
  if (old && old.storage_path !== path) await db().storage.from(BUCKET).remove([old.storage_path]);
  await logEvent(app.id, old ? "document_replaced" : "document_uploaded", { role: "applicant", id: userId }, { docType, fileName: cleanName });

  // The exact same file on someone else's application is worth a look (a different scan of it wouldn't match — that's what the ID number check is for)
  const { data: same } = await db().from("pro_documents").select("application_id").eq("sha256", sha256).neq("application_id", app.id).limit(3);
  for (const o of same ?? []) {
    await flag(app.id, "same_file", o.application_id as string, { note: "An identical file was uploaded on another application.", docType });
    await flag(o.application_id as string, "same_file", app.id, { note: "An identical file was uploaded on a newer application.", docType });
  }

  return { ok: true, document: myDoc(saved as DocRow), status: app.status };
}

/* ---------------- Step 3: quiz ---------------- */

function shuffled() {
  const a = [0, 1, 2, 3];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Open the quiz (once). Re-opening returns the same attempt; it never creates a second one. */
export async function startQuiz(userId: string): Promise<{ ok: true } | Fail> {
  const app = await appOfUser(userId);
  if (!app) return fail("Please complete your details first.");
  const tries = await attempts(app.id);
  const open = tries.find((t) => !t.submitted_at);
  if (open && app.status === "quiz_pending") return { ok: true };
  if (app.status !== "details_completed") return fail("The quiz isn't available at this stage.");
  if (tries.length >= app.quiz_attempts_allowed) return fail("You've already taken the assessment.");
  const { data: qs } = await db().from("pro_quiz_questions").select("id").eq("active", true).order("sort").order("created_at");
  const ids = (qs ?? []).map((q) => q.id as string);
  if (ids.length < 1) return fail("The assessment isn't ready yet. Please try again later.");
  const ins = await db()
    .from("pro_quiz_attempts")
    .insert({ application_id: app.id, attempt_no: tries.length + 1, question_ids: ids, option_orders: ids.map(() => shuffled()) });
  if (ins.error && ins.error.code !== "23505") return fail("We couldn't start the assessment. Please try again.");
  await moveStatus(app.id, "details_completed", "quiz_pending", { role: "applicant", id: userId }, { attempt: tries.length + 1 });
  return { ok: true };
}

/**
 * Score the quiz on the server. The attempt is "claimed" in one database step, so a second submit (double click,
 * refresh, another tab) can never score it twice or change the answers.
 */
export async function submitQuiz(user: { id: string; email: string }, attemptId: string, answers: Record<string, number>): Promise<{ ok: true; result: QuizResult; status: AppStatus } | Fail> {
  const app = await appOfUser(user.id);
  if (!app) return fail("Application not found.");
  const { data: att } = await db().from("pro_quiz_attempts").select("*").eq("id", attemptId).eq("application_id", app.id).maybeSingle();
  const a = att as AttemptRow | null;
  if (!a) return fail("Assessment not found.");
  if (a.submitted_at) return a.total != null ? { ok: true, result: resultOf(a), status: app.status } : fail("Your answers are being marked. Please refresh in a moment.");
  if (app.status !== "quiz_pending") return fail("The assessment isn't open.");
  const qs = await questionsByIds(a.question_ids);
  if (!qs.length) return fail("The assessment isn't available. Please contact us.");
  for (const q of qs) {
    const v = answers[q.id];
    if (!Number.isInteger(v) || v < 0 || v > 3) return fail("Please answer every question before submitting.");
  }
  const { data: claimed } = await db().from("pro_quiz_attempts").update({ submitted_at: new Date().toISOString() }).eq("id", a.id).is("submitted_at", null).select("id");
  if (!claimed?.length) {
    const again = (await attempts(app.id)).find((t) => t.id === a.id);
    return again?.total != null ? { ok: true, result: resultOf(again), status: (await appOfUser(user.id))!.status } : fail("Your answers are being marked. Please refresh in a moment.");
  }

  const mark = await passMark();
  const rows = qs.map((q, i) => {
    const order = a.option_orders[a.question_ids.indexOf(q.id)] ?? [0, 1, 2, 3];
    const chosen = order[answers[q.id]];
    return { attempt_id: a.id, question_id: q.id, position: i + 1, question: q.question, options: q.options, chosen_index: chosen, correct_index: q.correct_index, is_correct: chosen === q.correct_index };
  });
  await db().from("pro_quiz_answers").insert(rows);
  const total = rows.length;
  const correct = rows.filter((r) => r.is_correct).length;
  const percent = Math.round((correct / total) * 10000) / 100;
  const passed = percent >= mark;
  await db().from("pro_quiz_attempts").update({ total, correct, percent, pass_mark: mark, passed }).eq("id", a.id);
  const result: QuizResult = { total, correct, incorrect: total - correct, percent, passed, passMark: mark };
  const name = app.data.name ?? "";
  const actor: Actor = { role: "applicant", id: user.id, name };
  await logEvent(app.id, passed ? "quiz_passed" : "quiz_failed", actor, { correct, total, percent, passMark: mark, attempt: a.attempt_no });
  if (passed) {
    await moveStatus(app.id, "quiz_pending", "documents_pending", { role: "system" }, { step: "quiz passed → identity & verification" });
    await notifyAdmins("Cleaner applicant passed the quiz", `${name} passed the assessment with ${percent}% and is now sending their identity documents${app.duplicate_flag ? " — has a duplicate warning" : ""}.`);
  } else {
    await moveStatus(app.id, "quiz_pending", "quiz_failed", { role: "system" }, { percent });
  }
  return { ok: true, result, status: passed ? "documents_pending" : "quiz_failed" };
}

/* ---------------- Admin ---------------- */

export async function listApplications(): Promise<AppListRow[]> {
  const { data } = await db().from("pro_applications").select("id, email, status, data, duplicate_flag, created_at, submitted_at, reviewed_by").order("created_at", { ascending: false }).limit(500);
  const apps = (data ?? []) as Pick<AppRow, "id" | "email" | "status" | "data" | "duplicate_flag" | "created_at" | "submitted_at" | "reviewed_by">[];
  const ids = apps.map((a) => a.id);
  const [{ data: tries }, { data: flags }] = await Promise.all([
    ids.length ? db().from("pro_quiz_attempts").select("application_id, attempt_no, percent, passed, submitted_at").in("application_id", ids) : Promise.resolve({ data: [] }),
    ids.length ? db().from("pro_duplicate_flags").select("application_id, status").in("application_id", ids) : Promise.resolve({ data: [] }),
  ]);
  return apps.map((a) => {
    const mine = ((tries ?? []) as { application_id: string; attempt_no: number; percent: number | null; passed: boolean | null; submitted_at: string | null }[]).filter((t) => t.application_id === a.id && t.submitted_at).sort((x, y) => y.attempt_no - x.attempt_no)[0];
    const open = ((flags ?? []) as { application_id: string; status: string }[]).filter((f) => f.application_id === a.id && f.status === "open").length;
    return { id: a.id, name: a.data.name ?? a.email, email: a.email, status: a.status, createdAt: a.created_at, submittedAt: a.submitted_at, percent: mine?.percent != null ? Number(mine.percent) : null, passed: mine?.passed ?? null, duplicate: a.duplicate_flag, openFlags: open, reviewedBy: a.reviewed_by };
  });
}

export async function adminApplication(id: string): Promise<AdminApplication | null> {
  const a = await appById(id);
  if (!a) return null;
  const [docs, types, tries, { data: flags }, { data: events }] = await Promise.all([
    docRows(a.id),
    docTypes(false),
    attempts(a.id),
    db().from("pro_duplicate_flags").select("*").eq("application_id", a.id).order("created_at"),
    db().from("pro_application_events").select("*").eq("application_id", a.id).order("created_at"),
  ]);
  const attemptIds = tries.map((t) => t.id);
  const { data: ans } = attemptIds.length ? await db().from("pro_quiz_answers").select("*").in("attempt_id", attemptIds).order("position") : { data: [] };
  const others = [...new Set(((flags ?? []) as { other_application_id: string | null }[]).map((f) => f.other_application_id).filter(Boolean))] as string[];
  const { data: otherApps } = others.length ? await db().from("pro_applications").select("id, email, status, data").in("id", others) : { data: [] };
  const other = new Map(((otherApps ?? []) as Pick<AppRow, "id" | "email" | "status" | "data">[]).map((o) => [o.id, { id: o.id, name: o.data.name ?? o.email, email: o.email, status: o.status }]));
  const details = { ...a.data };
  delete details.name;
  return {
    id: a.id,
    userId: a.user_id,
    email: a.email,
    status: a.status,
    details: a.data.firstName ? (details as ApplicantDetails) : null,
    duplicate: a.duplicate_flag,
    quizAttemptsAllowed: a.quiz_attempts_allowed,
    infoRequest: a.info_request,
    decisionReason: a.decision_reason,
    reviewedBy: a.reviewed_by,
    reviewedAt: a.reviewed_at,
    proId: a.pro_id,
    createdAt: a.created_at,
    submittedAt: a.submitted_at,
    documents: docs.map((d) => ({ ...myDoc(d), mimeType: d.mime_type, sha256: d.sha256, reviewedAt: d.reviewed_at ?? null, reviewedBy: d.reviewed_by ?? null })),
    docTypes: types,
    attempts: tries.map(
      (t): AdminAttempt => ({
        id: t.id,
        attemptNo: t.attempt_no,
        startedAt: t.started_at,
        submittedAt: t.submitted_at,
        total: t.total,
        correct: t.correct,
        percent: t.percent != null ? Number(t.percent) : null,
        passMark: t.pass_mark != null ? Number(t.pass_mark) : null,
        passed: t.passed,
        answers: ((ans ?? []) as { attempt_id: string; position: number; question: string; options: string[]; chosen_index: number; correct_index: number; is_correct: boolean }[])
          .filter((x) => x.attempt_id === t.id)
          .map((x) => ({ position: x.position, question: x.question, options: x.options, chosenIndex: x.chosen_index, correctIndex: x.correct_index, isCorrect: x.is_correct })),
      }),
    ),
    flags: ((flags ?? []) as { id: string; kind: DuplicateFlag["kind"]; status: DuplicateFlag["status"]; detail: Record<string, unknown>; other_application_id: string | null; note: string | null; resolved_by: string | null; resolved_at: string | null; created_at: string }[]).map((f) => ({
      id: f.id,
      kind: f.kind,
      status: f.status,
      detail: f.detail,
      other: f.other_application_id ? (other.get(f.other_application_id) ?? null) : null,
      note: f.note,
      resolvedBy: f.resolved_by,
      resolvedAt: f.resolved_at,
      createdAt: f.created_at,
    })),
    events: ((events ?? []) as { id: number; kind: string; actor_role: string; actor_name: string | null; detail: Record<string, unknown>; created_at: string }[]).map((e): AppEvent => ({ id: e.id, kind: e.kind, actorRole: e.actor_role, actorName: e.actor_name, detail: e.detail, createdAt: e.created_at })),
    verification: await adminVerification(a.id),
    interview: { slot: await slotOf(a.id), reschedules: a.interview_reschedules ?? 0 },
  };
}

export type ReviewStatus = "pending" | "verified" | "rejected" | "info_required";
export async function setDocumentStatus(docId: string, status: ReviewStatus, note: string, actor: Actor) {
  if (!/^[0-9a-f-]{36}$/i.test(docId)) return false;
  const { data } = await db().from("pro_documents").update({ status, admin_note: note || null, reviewed_at: new Date().toISOString(), reviewed_by: actor.name ?? null }).eq("id", docId).select("application_id, doc_type").maybeSingle();
  if (!data) return false;
  await logEvent(data.application_id as string, "document_review", actor, { docType: data.doc_type, status, note });
  return true;
}

export const INFO_STAGES: AppStatus[] = ["interview_pending", "interview_booked", "under_review", "more_information_required"];
export async function requestInfo(appId: string, message: string, items: string[], actor: Actor) {
  const a = await appById(appId);
  if (!a) return fail("Application not found.");
  if (!INFO_STAGES.includes(a.status)) return fail("You can ask for more information once the applicant has submitted their verification.");
  const now = new Date().toISOString();
  for (const it of items) {
    if (it === "ni") await db().from("pro_verifications").update({ ni_status: "info_required", ni_note: message, ni_reviewed_at: now, ni_reviewed_by: actor.name ?? null }).eq("application_id", a.id);
    else if (it === "rtw") await db().from("pro_verifications").update({ rtw_status: "info_required", rtw_note: message, rtw_reviewed_at: now, rtw_reviewed_by: actor.name ?? null }).eq("application_id", a.id);
    else await db().from("pro_documents").update({ status: "info_required", admin_note: message, reviewed_at: now, reviewed_by: actor.name ?? null }).eq("application_id", a.id).eq("doc_type", it);
  }
  const moved =
    a.status === "more_information_required"
      ? (await db().from("pro_applications").update({ info_request: message }).eq("id", a.id), true)
      : await moveStatus(a.id, a.status, "more_information_required", actor, { message, items }, { info_request: message, info_return_status: a.status });
  if (!moved) return fail("The application changed meanwhile. Please refresh.");
  const label: Record<string, string> = { ni: "National Insurance number", rtw: "Right to work share code" };
  const names = [...items.filter((i) => label[i]).map((i) => label[i]), ...(await docTypes(false)).filter((t) => items.includes(t.id)).map((t) => t.name)];
  await sendEmail(T.appInfoRequested({ id: a.id, email: a.email, name: a.data.name ?? "" }, message, names, String(Date.now()), await brand())).catch(() => undefined);
  return { ok: true as const };
}

/**
 * Approve: add the applicant to the Cleaners list (using their login id, so it's never a second record).
 * Passing the quiz alone never does this.
 */
export async function approve(appId: string, actor: Actor) {
  const a = await appById(appId);
  if (!a) return fail("Application not found.");
  if (a.status !== "under_review") return fail("Approval opens after the video interview has been marked as held.");
  const last = (await attempts(a.id)).filter((t) => t.submitted_at).pop();
  if (!last?.passed) return fail("This applicant hasn't passed the quiz.");
  const { data: open } = await db().from("pro_duplicate_flags").select("id").eq("application_id", a.id).eq("status", "open").limit(1);
  if (open?.length) return fail("Please resolve the duplicate warnings first (Duplicate check tab).");
  const missing = await unverified(a.id);
  if (missing.length) return fail(`Please verify these first: ${missing.join(", ")}.`);
  const { data: sameEmail } = await db().from("pros").select("id").eq("data->>email", a.email).neq("id", a.user_id).limit(1);
  if (sameEmail?.length) return fail("A cleaner with this email is already in your Cleaners list. Remove or update that cleaner first.");
  const d = a.data as ApplicantDetails & { name: string };
  const { data: existing } = await db().from("pros").select("data").eq("id", a.user_id).maybeSingle();
  const pro = {
    ...((existing?.data as Record<string, unknown>) ?? {}),
    id: a.user_id,
    name: d.name,
    email: a.email,
    phone: d.phone,
    postcode: d.postcode.toUpperCase(),
    services: d.services,
    experience: d.experience,
    qualifications: d.previousWork,
    availability: d.availability,
    blockedDates: (existing?.data as { blockedDates?: string[] } | undefined)?.blockedDates ?? [],
    avatar: (await profilePhotoDataUrl(a.id)) ?? d.photo ?? "",
    bio: d.intro,
    rating: (existing?.data as { rating?: number } | undefined)?.rating ?? 0,
    jobs: (existing?.data as { jobs?: number } | undefined)?.jobs ?? 0,
    status: "approved",
    createdAt: (existing?.data as { createdAt?: string } | undefined)?.createdAt ?? new Date().toISOString(),
  };
  const { error } = await db().from("pros").upsert({ id: a.user_id, data: pro });
  if (error) return fail("We couldn't add the cleaner. Please try again.");
  const moved = await moveStatus(a.id, a.status, "approved", actor, {}, { reviewed_by: actor.name ?? null, reviewed_at: new Date().toISOString(), pro_id: a.user_id, decision_reason: null });
  if (!moved) return fail("The application changed meanwhile. Please refresh.");
  await sendEmail(T.appApproved({ id: a.id, email: a.email, name: d.name }, await brand())).catch(() => undefined);
  return { ok: true as const, proId: a.user_id };
}

export async function reject(appId: string, reason: string, actor: Actor) {
  const a = await appById(appId);
  if (!a) return fail("Application not found.");
  if (!NEXT[a.status].includes("rejected")) return fail("This application can't be rejected at this stage.");
  const moved = await moveStatus(a.id, a.status, "rejected", actor, { reason }, { reviewed_by: actor.name ?? null, reviewed_at: new Date().toISOString(), decision_reason: reason });
  if (!moved) return fail("The application changed meanwhile. Please refresh.");
  await sendEmail(T.appRejected({ id: a.id, email: a.email, name: a.data.name ?? "" }, reason, await brand())).catch(() => undefined);
  return { ok: true as const };
}

/** Admin decides on a duplicate warning. "Not a duplicate" on an identity match releases a held application. */
export async function resolveFlag(flagId: string, decision: "not_duplicate" | "confirmed", note: string, actor: Actor) {
  if (!/^[0-9a-f-]{36}$/i.test(flagId)) return fail("Warning not found.");
  const { data: f } = await db().from("pro_duplicate_flags").update({ status: decision, note: note || null, resolved_by: actor.name ?? null, resolved_at: new Date().toISOString() }).eq("id", flagId).select("application_id, kind").maybeSingle();
  if (!f) return fail("Warning not found.");
  const appId = f.application_id as string;
  await logEvent(appId, "duplicate_decision", actor, { kind: f.kind, decision, note });
  const { data: still } = await db().from("pro_duplicate_flags").select("id").eq("application_id", appId).eq("status", "open").limit(1);
  if (!still?.length) await db().from("pro_applications").update({ duplicate_flag: false }).eq("id", appId);
  const a = await appById(appId);
  if (a?.status === "on_hold" && f.kind === "id_document" && decision === "not_duplicate") await moveStatus(a.id, "on_hold", "details_completed", actor, { reason: "Duplicate warning cleared by admin" });
  return { ok: true as const };
}

/** Let a failed applicant take the quiz once more (for the future — off unless an admin uses it) */
export async function allowRetake(appId: string, actor: Actor) {
  const a = await appById(appId);
  if (!a || a.status !== "quiz_failed") return fail("Only applications that failed the quiz can be given a retake.");
  if (a.quiz_attempts_allowed >= 5) return fail("This applicant has had the maximum number of attempts.");
  await db().from("pro_applications").update({ quiz_attempts_allowed: a.quiz_attempts_allowed + 1 }).eq("id", a.id);
  const moved = await moveStatus(a.id, "quiz_failed", "details_completed", actor, { reason: "Retake allowed by admin" });
  return moved ? { ok: true as const } : fail("Please refresh and try again.");
}

/* ---------------- Clean-up (daily job) ---------------- */

export const KEEP_DOCUMENTS_DAYS = 90;

/**
 * Delete the uploaded files of applications that were rejected or failed the quiz more than 90 days ago (UK GDPR:
 * don't keep ID documents longer than needed). The application, quiz result, history and the secure ID fingerprint
 * stay, so a returning duplicate is still recognised. Approved cleaners' documents are never deleted.
 */
export async function purgeOldDocuments(days = KEEP_DOCUMENTS_DAYS) {
  const before = new Date(Date.now() - days * 86400000).toISOString();
  const { data: apps } = await db().from("pro_applications").select("id").in("status", ["rejected", "quiz_failed"]).lt("updated_at", before).limit(200);
  let files = 0;
  for (const a of apps ?? []) {
    const { data: v } = await db().from("pro_verifications").delete().eq("application_id", a.id).select("application_id");
    if (v?.length) await logEvent(a.id as string, "verification_deleted", { role: "system" }, { after: `${days} days` });
    const docs = await docRows(a.id as string);
    if (!docs.length) continue;
    const { error } = await db().storage.from(BUCKET).remove(docs.map((d) => d.storage_path));
    if (error) continue; // try again tomorrow; never drop the records while the files are still there
    await db().from("pro_documents").delete().eq("application_id", a.id);
    await logEvent(a.id as string, "documents_deleted", { role: "system" }, { count: docs.length, after: `${days} days`, files: docs.map((d) => d.doc_type) });
    files += docs.length;
  }
  return files;
}


/* ================================================================ Identity & Verification */

/*
 * NI numbers and share codes are encrypted here (AES-256-GCM) before they reach the database, with a key derived from
 * APPLICANT_ID_SECRET (so there's no second secret to manage). Browsers never receive them: applicants see statuses
 * only, staff see a masked copy, and owners/managers can reveal the full value — every reveal is logged.
 */
const dataKey = () => Buffer.from(hkdfSync("sha256", secret(), "ginnara-applicants", "pro-data-encryption-v1", 32));
export function encrypt(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", dataKey(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${body.toString("base64url")}`;
}
export function decrypt(box: string) {
  const [v, iv, tag, body] = box.split(".");
  if (v !== "v1" || !iv || !tag || !body) throw new Error("Unreadable value");
  const d = createDecipheriv("aes-256-gcm", dataKey(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
}

type VerRow = {
  application_id: string;
  ni_cipher: string | null;
  ni_masked: string | null;
  ni_status: VerifyStatus;
  ni_submitted_at: string | null;
  ni_reviewed_at: string | null;
  ni_reviewed_by: string | null;
  ni_note: string | null;
  rtw_route: "share_code" | "british_irish" | null;
  share_code_cipher: string | null;
  share_code_masked: string | null;
  share_code_deleted_at: string | null;
  rtw_status: VerifyStatus;
  rtw_submitted_at: string | null;
  rtw_checked_on: string | null;
  rtw_reviewed_at: string | null;
  rtw_reviewed_by: string | null;
  rtw_restrictions: string | null;
  rtw_expiry: string | null;
  rtw_note: string | null;
};
async function verRow(appId: string) {
  const { data } = await db().from("pro_verifications").select("*").eq("application_id", appId).maybeSingle();
  return (data as VerRow | null) ?? null;
}
const showNote = (s: VerifyStatus, n: string | null) => (s === "rejected" || s === "info_required" ? n : null);

async function myVerification(appId: string): Promise<MyVerification> {
  const v = await verRow(appId);
  return {
    ni: { masked: v?.ni_masked ?? null, status: v?.ni_status ?? "not_submitted", note: v ? showNote(v.ni_status, v.ni_note) : null },
    rtw: { route: v?.rtw_route ?? null, masked: v?.share_code_masked ?? null, status: v?.rtw_status ?? "not_submitted", note: v ? showNote(v.rtw_status, v.rtw_note) : null },
  };
}

async function adminVerification(appId: string): Promise<AdminVerification> {
  const v = await verRow(appId);
  return {
    ni: { masked: v?.ni_masked ?? null, status: v?.ni_status ?? "not_submitted", note: v?.ni_note ?? null, submittedAt: v?.ni_submitted_at ?? null, reviewedAt: v?.ni_reviewed_at ?? null, reviewedBy: v?.ni_reviewed_by ?? null },
    rtw: {
      route: v?.rtw_route ?? null,
      masked: v?.share_code_masked ?? null,
      shareCodeDeleted: !!v?.share_code_deleted_at,
      status: v?.rtw_status ?? "not_submitted",
      note: v?.rtw_note ?? null,
      submittedAt: v?.rtw_submitted_at ?? null,
      checkedOn: v?.rtw_checked_on ?? null,
      reviewedAt: v?.rtw_reviewed_at ?? null,
      reviewedBy: v?.rtw_reviewed_by ?? null,
      restrictions: v?.rtw_restrictions ?? null,
      expiry: v?.rtw_expiry ?? null,
    },
  };
}

/** What the team asked to be sent again */
async function infoItemsOf(appId: string) {
  const [v, docs] = await Promise.all([verRow(appId), docRows(appId)]);
  return [...(v?.ni_status === "info_required" ? ["ni"] : []), ...(v?.rtw_status === "info_required" ? ["rtw"] : []), ...docs.filter((d) => NEEDS_NEW.includes(d.status)).map((d) => d.doc_type)];
}

/** Required checks not yet verified by the team (blocks approval) */
async function unverified(appId: string) {
  const [v, docs, types] = await Promise.all([verRow(appId), docRows(appId), docTypes()]);
  const out: string[] = [];
  if (v?.ni_status !== "verified") out.push("National Insurance number");
  if (v?.rtw_status !== "verified") out.push("Right to work");
  for (const t of types) {
    const d = docs.find((x) => x.doc_type === t.id);
    if (t.required && d?.status !== "verified") out.push(t.name);
    else if (!t.required && d && d.status !== "verified" && d.status !== "rejected") out.push(`${t.name} (decide: verified or rejected)`);
  }
  return out;
}

/** The approved cleaner's picture for the Cleaners list (shrunk in the browser, so it's small) */
async function profilePhotoDataUrl(appId: string) {
  const d = (await docRows(appId)).find((x) => x.doc_type === "profile_photo");
  if (!d) return null;
  const { data } = await db().storage.from(BUCKET).download(d.storage_path);
  if (!data || data.size > 1.5 * 1024 * 1024) return null;
  return `data:${d.mime_type};base64,${Buffer.from(await data.arrayBuffer()).toString("base64")}`;
}

export type VerificationInput = { ni?: string; rtwRoute?: "share_code" | "british_irish"; shareCode?: string; idKind?: IdKind; dbsIssueDate?: string; dbsNumber?: string };
const EDITABLE: VerifyStatus[] = ["not_submitted", "submitted", "info_required", "rejected"];
const todayIso = () => new Date().toISOString().slice(0, 10);

/**
 * Save the Identity & Verification step. With submit=true it's "Save and continue": everything required must be there,
 * each item becomes "Pending verification" and the applicant moves on to booking the interview (or, after the team asked
 * for more information, back to where they were). Nothing here ever marks anything as verified.
 */
export async function saveVerification(user: { id: string; email: string }, input: VerificationInput, submit: boolean): Promise<{ ok: true; status: AppStatus } | Fail> {
  const app = await appOfUser(user.id);
  if (!app || !UPLOAD_OPEN.includes(app.status)) return fail("This step isn't open at the moment.");
  const actor: Actor = { role: "applicant", id: user.id, name: app.data.name };
  const now = new Date().toISOString();
  const v = await verRow(app.id);
  const patch: Record<string, unknown> = {};

  if (input.ni?.trim()) {
    const err = niError(input.ni);
    if (err) return fail(err);
    if (v && !EDITABLE.includes(v.ni_status)) return fail("Your National Insurance number is already being checked and can't be changed.");
    const n = normaliseNi(input.ni);
    Object.assign(patch, { ni_cipher: encrypt(n), ni_masked: maskNi(n), ni_status: "submitted", ni_submitted_at: now, ni_note: null });
  }
  if (input.rtwRoute) {
    if (v && !EDITABLE.includes(v.rtw_status)) return fail("Your right to work is already being checked and can't be changed.");
    if (input.rtwRoute === "share_code") {
      const code = input.shareCode?.trim() ?? "";
      if (code) {
        const err = shareCodeError(code);
        if (err) return fail(err);
        const c = normaliseShareCode(code);
        Object.assign(patch, { rtw_route: "share_code", share_code_cipher: encrypt(c), share_code_masked: maskShareCode(c), share_code_deleted_at: null, rtw_status: "submitted", rtw_submitted_at: now, rtw_note: null });
      } else if (!(v?.rtw_route === "share_code" && v.share_code_cipher)) return fail("Please enter your right to work share code.");
    } else Object.assign(patch, { rtw_route: "british_irish", share_code_cipher: null, share_code_masked: null, rtw_status: "submitted", rtw_submitted_at: now, rtw_note: null });
  }

  const docs = await docRows(app.id);
  const idDoc = docs.find((d) => d.doc_type === "identity");
  if (input.idKind) {
    if (!(input.idKind in ID_KINDS)) return fail("Please choose your photo ID.");
    if (idDoc) await db().from("pro_documents").update({ meta: { ...(idDoc.meta ?? {}), idKind: input.idKind } }).eq("id", idDoc.id);
  }
  const dbs = docs.find((d) => d.doc_type === "dbs");
  if (input.dbsIssueDate || input.dbsNumber) {
    if (!dbs) return fail("Please upload your DBS certificate before adding its details.");
    if (input.dbsIssueDate && (!/^\d{4}-\d{2}-\d{2}$/.test(input.dbsIssueDate) || input.dbsIssueDate > todayIso() || input.dbsIssueDate < "2002-01-01")) return fail("Please enter the date your DBS certificate was issued (not in the future).");
    const num = (input.dbsNumber ?? "").replace(/\s/g, "");
    if (num && !/^\d{12}$/.test(num)) return fail("A DBS certificate number is 12 digits, printed at the top of the certificate.");
    await db().from("pro_documents").update({ meta: { ...(dbs.meta ?? {}), issueDate: input.dbsIssueDate || undefined, certificateNumber: num || undefined } }).eq("id", dbs.id);
  }

  if (Object.keys(patch).length) {
    const { error } = await db().from("pro_verifications").upsert({ application_id: app.id, ...patch, updated_at: now });
    if (error) return fail("We couldn't save your details. Please try again.");
    await logEvent(app.id, "verification_saved", actor, { items: [patch.ni_status ? "ni" : null, patch.rtw_status ? "rtw" : null].filter(Boolean) });
  }
  if (!submit) return { ok: true, status: app.status };

  // "Save and continue": check everything required is there
  const [v2, docs2] = await Promise.all([verRow(app.id), docRows(app.id)]);
  const missing: string[] = [];
  if (!v2?.ni_cipher && v2?.ni_status !== "verified") missing.push("your National Insurance number");
  if (!v2?.rtw_route || (v2.rtw_route === "share_code" && !v2.share_code_cipher && v2.rtw_status !== "verified")) missing.push("your right to work");
  for (const t of (await docTypes()).filter((x) => x.required)) if (!docs2.some((d) => d.doc_type === t.id && !NEEDS_NEW.includes(d.status))) missing.push(t.name.toLowerCase());
  const id2 = docs2.find((d) => d.doc_type === "identity");
  if (v2?.rtw_route === "british_irish" && id2 && (id2.meta?.idKind ?? "passport") !== "passport") missing.push("a British or Irish passport (or use a share code instead)");
  if (v2?.ni_status === "info_required" || v2?.rtw_status === "info_required") missing.push("the updated details we asked for");
  if (missing.length) return fail(`Please add ${missing.join(", ")}.`);

  // Submitted items now wait for the team. Verified items stay verified.
  await db().from("pro_verifications").update({ ...(v2!.ni_status === "submitted" || v2!.ni_status === "rejected" ? { ni_status: "pending" } : {}), ...(v2!.rtw_status === "submitted" || v2!.rtw_status === "rejected" ? { rtw_status: "pending" } : {}) }).eq("application_id", app.id);
  await db().from("pro_documents").update({ status: "pending" }).eq("application_id", app.id).eq("status", "uploaded");
  const to: AppStatus = app.status === "more_information_required" ? (app.info_return_status && NEXT.more_information_required.includes(app.info_return_status) ? app.info_return_status : "interview_pending") : "interview_pending";
  if (!(await moveStatus(app.id, app.status, to, actor, { step: app.status === "more_information_required" ? "sent back for review" : "verification submitted" }, { info_return_status: null }))) return fail("Please refresh and try again.");
  if (app.status === "more_information_required") await notifyAdmins("Cleaner applicant sent the information", `${app.data.name ?? app.email} sent the information you asked for.`);
  return { ok: true, status: to };
}

/* ---------------- Admin: verification decisions ---------------- */

export async function reviewNi(appId: string, status: ReviewStatus, note: string, actor: Actor) {
  const v = await verRow(appId);
  if (!v?.ni_cipher && status === "verified") return fail("There's no National Insurance number to verify.");
  await db().from("pro_verifications").update({ ni_status: status, ni_note: note || null, ni_reviewed_at: new Date().toISOString(), ni_reviewed_by: actor.name ?? null }).eq("application_id", appId);
  await logEvent(appId, "verification_review", actor, { item: "ni", status, note });
  return { ok: true as const };
}

/** Right to work decision. Once it's verified or failed the share code itself is wiped (no longer needed). */
export async function reviewRtw(appId: string, r: { status: ReviewStatus; note: string; checkedOn?: string; restrictions?: string; expiry?: string }, actor: Actor) {
  const v = await verRow(appId);
  if (!v?.rtw_route) return fail("The applicant hasn't submitted their right to work yet.");
  const date = (x?: string) => (x && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null);
  if (r.status === "verified" && !date(r.checkedOn)) return fail("Please enter the date you checked their right to work.");
  const final = r.status === "verified" || r.status === "rejected";
  await db()
    .from("pro_verifications")
    .update({
      rtw_status: r.status,
      rtw_note: r.note || null,
      rtw_checked_on: date(r.checkedOn),
      rtw_restrictions: r.restrictions?.trim() || null,
      rtw_expiry: date(r.expiry),
      rtw_reviewed_at: new Date().toISOString(),
      rtw_reviewed_by: actor.name ?? null,
      ...(final && v.share_code_cipher ? { share_code_cipher: null, share_code_deleted_at: new Date().toISOString() } : {}),
    })
    .eq("application_id", appId);
  await logEvent(appId, "verification_review", actor, { item: "rtw", status: r.status, note: r.note, checkedOn: date(r.checkedOn), restrictions: r.restrictions || null, expiry: date(r.expiry), shareCodeWiped: final && !!v.share_code_cipher });
  return { ok: true as const };
}

/** Owners and managers only (checked in the action). Every reveal goes in the history. */
export async function revealSensitive(appId: string, what: "ni" | "share_code", actor: Actor) {
  const v = await verRow(appId);
  const box = what === "ni" ? v?.ni_cipher : v?.share_code_cipher;
  if (!box) return fail(what === "share_code" && v?.share_code_deleted_at ? "The share code was deleted after the right to work check." : "Nothing to show.");
  const value = decrypt(box);
  await logEvent(appId, "sensitive_viewed", actor, { item: what === "ni" ? "National Insurance number" : "Share code" });
  return { ok: true as const, value };
}

/* ================================================================ Video interview */

type SlotRow = { id: string; starts_at: string; minutes: number; application_id: string | null; booked_at: string | null };
const slot = (s: SlotRow): InterviewSlot => ({ id: s.id, startsAt: s.starts_at, minutes: s.minutes });
async function slotOf(appId: string) {
  const { data } = await db().from("pro_interview_slots").select("*").eq("application_id", appId).maybeSingle();
  return data ? slot(data as SlotRow) : null;
}
async function appConfig() {
  const { data } = await db().from("site_config").select("data").eq("id", "applications").maybeSingle();
  return (data?.data as { passMark?: number; meetLink?: string } | undefined) ?? {};
}
/** Change one setting without losing the others (pass mark, meeting link) */
export async function setAppConfig(patch: { passMark?: number; meetLink?: string }) {
  const { error } = await db().from("site_config").upsert({ id: "applications", data: { ...(await appConfig()), ...patch } });
  return !error;
}
export const meetLink = async () => (await appConfig()).meetLink ?? "";
const HOUR_MS = 3600000;

async function myInterview(a: AppRow): Promise<MyInterview> {
  const s = await slotOf(a.id);
  return {
    slot: s,
    meetLink: s ? (await meetLink()) || null : null,
    canReschedule: !!s && a.status === "interview_booked" && (a.interview_reschedules ?? 0) < 1 && new Date(s.startsAt).getTime() - Date.now() > 24 * HOUR_MS,
  };
}

/** Free times from 2 hours from now, for the next 60 days */
export async function openSlots(): Promise<InterviewSlot[]> {
  const { data } = await db()
    .from("pro_interview_slots")
    .select("*")
    .is("application_id", null)
    .gt("starts_at", new Date(Date.now() + 2 * HOUR_MS).toISOString())
    .lt("starts_at", new Date(Date.now() + 60 * 24 * HOUR_MS).toISOString())
    .order("starts_at")
    .limit(300);
  return ((data ?? []) as SlotRow[]).map(slot);
}

export const londonTime = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

/**
 * Book (or move, once) an interview. Taking a slot is one database step that only succeeds while it's still free,
 * so two people can never get the same time.
 */
export async function bookInterview(user: { id: string; email: string }, slotId: string): Promise<{ ok: true; slot: InterviewSlot } | Fail> {
  if (!/^[0-9a-f-]{36}$/i.test(slotId)) return fail("That time isn't available.");
  const app = await appOfUser(user.id);
  if (!app || (app.status !== "interview_pending" && app.status !== "interview_booked")) return fail("You can book an interview once your verification is submitted.");
  const current = await slotOf(app.id);
  if (current) {
    if (current.id === slotId) return { ok: true, slot: current };
    if ((app.interview_reschedules ?? 0) >= 1) return fail("You've already changed your interview time once. Please contact us if you need to change it again.");
    if (new Date(current.startsAt).getTime() - Date.now() < 24 * HOUR_MS) return fail("Interviews can only be moved up to 24 hours before. Please contact us.");
    await db().from("pro_interview_slots").update({ application_id: null, booked_at: null }).eq("id", current.id).eq("application_id", app.id);
  }
  const { data: got } = await db()
    .from("pro_interview_slots")
    .update({ application_id: app.id, booked_at: new Date().toISOString() })
    .eq("id", slotId)
    .is("application_id", null)
    .gt("starts_at", new Date(Date.now() + 2 * HOUR_MS).toISOString())
    .select("*");
  if (!got?.length) {
    if (current) await db().from("pro_interview_slots").update({ application_id: app.id, booked_at: new Date().toISOString() }).eq("id", current.id).is("application_id", null);
    return fail("Sorry, someone has just booked that time. Please choose another.");
  }
  const s = slot(got[0] as SlotRow);
  const actor: Actor = { role: "applicant", id: user.id, name: app.data.name };
  if (current) {
    await db().from("pro_applications").update({ interview_reschedules: (app.interview_reschedules ?? 0) + 1 }).eq("id", app.id);
    await logEvent(app.id, "interview_rescheduled", actor, { from: current.startsAt, to: s.startsAt });
  } else {
    await moveStatus(app.id, "interview_pending", "interview_booked", actor, { at: s.startsAt });
  }
  const who = { id: app.id, email: app.email, name: app.data.name ?? "" };
  const br = await brand();
  const link = await meetLink();
  await sendEmail(T.appInterviewBooked(who, londonTime(s.startsAt), s.minutes, link, `${s.id}:${s.startsAt}`, br)).catch(() => undefined);
  await sendEmail(T.adminInterviewBooked(who, londonTime(s.startsAt), !!current, `${s.id}:${s.startsAt}`, br)).catch(() => undefined);
  await notifyAdmins(current ? "Cleaner interview moved" : "Cleaner interview booked", `${who.name} — ${londonTime(s.startsAt)} (UK time).`);
  return { ok: true, slot: s };
}

/** After the interview: held → decision; no-show or cancelled → the applicant books a new time */
export async function interviewOutcome(appId: string, outcome: "held" | "no_show" | "cancelled", note: string, actor: Actor) {
  const a = await appById(appId);
  if (!a || a.status !== "interview_booked") return fail("There's no booked interview for this application.");
  const s = await slotOf(a.id);
  if (outcome === "held") {
    if (!(await moveStatus(a.id, "interview_booked", "under_review", actor, { interview: "held", note }))) return fail("Please refresh and try again.");
  } else {
    if (s) await db().from("pro_interview_slots").update({ application_id: null, booked_at: null }).eq("id", s.id);
    if (!(await moveStatus(a.id, "interview_booked", "interview_pending", actor, { interview: outcome, note, was: s?.startsAt }))) return fail("Please refresh and try again.");
    // A slot in the past can't be offered again
    if (s && new Date(s.startsAt).getTime() < Date.now() + 2 * HOUR_MS) await db().from("pro_interview_slots").delete().eq("id", s.id).is("application_id", null);
  }
  await logEvent(a.id, "interview_outcome", actor, { outcome, note, at: s?.startsAt });
  return { ok: true as const };
}

/** London wall-clock date + time → the exact moment (handles summer time) */
export function londonToIso(date: string, time: string) {
  const [y, m, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess)).map((p) => [p.type, p.value]));
  const shown = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return new Date(guess - (shown - guess)).toISOString();
}

export async function adminSlots(): Promise<AdminSlot[]> {
  const { data } = await db().from("pro_interview_slots").select("*").gt("starts_at", new Date(Date.now() - 14 * 24 * HOUR_MS).toISOString()).order("starts_at").limit(500);
  const rows = (data ?? []) as SlotRow[];
  const ids = rows.map((r) => r.application_id).filter(Boolean) as string[];
  const { data: apps } = ids.length ? await db().from("pro_applications").select("id, email, data").in("id", ids) : { data: [] };
  const by = new Map(((apps ?? []) as Pick<AppRow, "id" | "email" | "data">[]).map((a) => [a.id, a]));
  return rows.map((r) => {
    const a = r.application_id ? by.get(r.application_id) : undefined;
    return { ...slot(r), booked: a ? { applicationId: a.id, name: a.data.name ?? a.email, email: a.email } : null };
  });
}

export async function addSlots(date: string, times: string[], minutes: number, actor: Actor) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("Choose a date.");
  const good = [...new Set(times.filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)))];
  if (!good.length) return fail("Add at least one time, e.g. 10:00.");
  if (!(minutes >= 10 && minutes <= 180)) return fail("Interview length must be between 10 and 180 minutes.");
  const rows = good.map((t) => ({ starts_at: londonToIso(date, t), minutes, created_by: actor.name ?? null })).filter((r) => new Date(r.starts_at).getTime() > Date.now());
  if (!rows.length) return fail("Those times are in the past.");
  const { data: exist } = await db().from("pro_interview_slots").select("starts_at").in("starts_at", rows.map((r) => r.starts_at));
  const have = new Set(((exist ?? []) as { starts_at: string }[]).map((e) => new Date(e.starts_at).toISOString()));
  const fresh = rows.filter((r) => !have.has(r.starts_at));
  if (fresh.length) {
    const { error } = await db().from("pro_interview_slots").insert(fresh);
    if (error) return fail("Couldn't add the times. Please try again.");
  }
  return { ok: true as const, added: fresh.length };
}

export async function deleteSlot(slotId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(slotId)) return fail("Time not found.");
  const { data } = await db().from("pro_interview_slots").delete().eq("id", slotId).is("application_id", null).select("id");
  return data?.length ? { ok: true as const } : fail("This time is booked — mark the interview as cancelled first.");
}

/** Daily job: a reminder for interviews in the next ~day (one per booking, never twice) */
export async function interviewReminders() {
  const { data } = await db().from("pro_interview_slots").select("*").not("application_id", "is", null).gt("starts_at", new Date().toISOString()).lt("starts_at", new Date(Date.now() + 31 * HOUR_MS).toISOString());
  const link = await meetLink();
  const br = await brand();
  let n = 0;
  for (const s of (data ?? []) as SlotRow[]) {
    const a = await appById(s.application_id!);
    if (a?.status !== "interview_booked") continue;
    const r = await sendEmail(T.appInterviewReminder({ id: a.id, email: a.email, name: a.data.name ?? "" }, londonTime(s.starts_at), link, `${s.id}:${s.starts_at}`, br)).catch(() => undefined);
    if (r === "sent") n++;
  }
  return n;
}

/** The applicant's own file (passport preview, profile picture) */
export async function ownDocumentPath(userId: string, docId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(docId)) return null;
  const app = await appOfUser(userId);
  if (!app) return null;
  const { data } = await db().from("pro_documents").select("storage_path").eq("id", docId).eq("application_id", app.id).maybeSingle();
  return (data?.storage_path as string | undefined) ?? null;
}

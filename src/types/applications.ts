/** Become a Pro applications — shared by the applicant page, the admin panel and the server. */

export type AppStatus =
  | "draft"
  | "details_completed"
  | "documents_pending"
  | "documents_completed"
  | "quiz_pending"
  | "quiz_passed"
  | "quiz_failed"
  | "interview_pending"
  | "interview_booked"
  | "under_review"
  | "more_information_required"
  | "approved"
  | "rejected"
  | "on_hold";

export const APP_STATUS_LABEL: Record<AppStatus, string> = {
  draft: "Started",
  details_completed: "Ready for quiz",
  documents_pending: "Passed quiz — verification",
  documents_completed: "Verification submitted",
  quiz_pending: "Taking quiz",
  quiz_passed: "Quiz passed",
  quiz_failed: "Quiz failed",
  interview_pending: "Interview to book",
  interview_booked: "Interview booked",
  under_review: "Interviewed — decision",
  more_information_required: "More info requested",
  approved: "Approved",
  rejected: "Rejected",
  on_hold: "On hold — possible duplicate",
};

export const ID_TYPES = { passport: "Passport", driving_licence: "UK photo driving licence", national_id: "National ID card" } as const;
export type IdType = keyof typeof ID_TYPES;

export const EXPERIENCE = ["No paid experience yet", "Less than 1 year", "1–3 years", "3–5 years", "More than 5 years"] as const;
export const WORK_HOURS = ["Mornings (7am–12pm)", "Afternoons (12pm–5pm)", "Evenings (5pm–10pm)", "Flexible"] as const;
export const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** What the applicant fills in (the ID number itself is never stored — only a keyed fingerprint) */
export interface ApplicantDetails {
  firstName: string;
  lastName: string;
  dob: string; // YYYY-MM-DD
  phone: string;
  street: string;
  city: string;
  postcode: string;
  experience: string;
  previousWork: string;
  services: string[];
  areas: string;
  availability: string[];
  hours: string[];
  intro: string;
  photo?: string; // older applications only: the profile picture is now an uploaded document
  idType: IdType;
}

export interface DocType {
  id: string;
  name: string;
  description: string;
  required: boolean;
  active: boolean;
  sort: number;
}

export type DocStatus = "uploaded" | "pending" | "verified" | "rejected" | "info_required" | "replace_requested";

/* ---------------- Identity & Verification ---------------- */

/** One status vocabulary for every verification card (a submission is never the same as a verification) */
export type VerifyStatus = "not_submitted" | "submitted" | "pending" | "verified" | "rejected" | "info_required";
export const VERIFY_LABEL: Record<VerifyStatus, string> = {
  not_submitted: "Not submitted",
  submitted: "Submitted",
  pending: "Pending verification",
  verified: "Verified",
  rejected: "Rejected",
  info_required: "Additional information required",
};
/** What a document row's status means on a card */
export const docVerify = (s?: DocStatus | null): VerifyStatus => (!s ? "not_submitted" : s === "uploaded" ? "submitted" : s === "replace_requested" ? "info_required" : s);

/** Photo ID accepted on the passport card (for people without a passport) */
export const ID_KINDS = { passport: "Passport", driving_licence: "UK photo driving licence", national_id: "National identity card (EU/EEA)", brp: "Biometric residence permit (BRP)" } as const;
export type IdKind = keyof typeof ID_KINDS;

/** UK National Insurance number: spaces/dashes removed, capitals */
export const normaliseNi = (v: string) => v.toUpperCase().replace(/[\s-]/g, "");
/**
 * Standard HMRC format: 2 letters, 6 digits, 1 letter A–D. First letter isn't D, F, I, Q, U or V; second letter isn't
 * D, F, I, O, Q, U or V; and BG, GB, KN, NK, NT, TN, ZZ are never issued.
 */
export function niError(v: string): string | null {
  const n = normaliseNi(v);
  if (!n) return "Please enter your National Insurance number.";
  if (!/^[A-Z]{2}\d{6}[A-D]$/.test(n)) return "That doesn't look right. It's 2 letters, 6 numbers and 1 letter (A, B, C or D), e.g. AB 12 34 56 C.";
  if (!/^[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]/.test(n) || /^(BG|GB|KN|NK|NT|TN|ZZ)/.test(n)) return "Those first two letters aren't used in National Insurance numbers. Please check the number.";
  return null;
}
export const maskNi = (v: string) => {
  const n = normaliseNi(v);
  return `${n.slice(0, 2)} •• •• ${n.slice(6, 8)} ${n.slice(8)}`;
};

/** Right to work share code from gov.uk: 9 letters/numbers starting with W, often shown as "W12 345 678" */
export const normaliseShareCode = (v: string) => v.toUpperCase().replace(/[\s-]/g, "");
export function shareCodeError(v: string): string | null {
  const n = normaliseShareCode(v);
  if (!n) return "Please enter your share code.";
  if (!/^[A-Z0-9]{9}$/.test(n)) return "A share code is 9 letters and numbers, e.g. W12 345 678.";
  if (!n.startsWith("W")) return "Right to work share codes start with W. Codes starting with another letter are for other checks — please generate a right to work code.";
  return null;
}
export const formatShareCode = (v: string) => normaliseShareCode(v).replace(/^(.{3})(.{3})(.{3})$/, "$1 $2 $3");
export const maskShareCode = (v: string) => `${normaliseShareCode(v).slice(0, 1)}•• ••• ${normaliseShareCode(v).slice(6)}`;

export interface MyVerification {
  ni: { masked: string | null; status: VerifyStatus; note?: string | null };
  rtw: { route: "share_code" | "british_irish" | null; masked: string | null; status: VerifyStatus; note?: string | null };
}

export interface InterviewSlot {
  id: string;
  startsAt: string;
  minutes: number;
}
export interface MyInterview {
  slot: InterviewSlot | null;
  /** Only sent once a slot is booked */
  meetLink?: string | null;
  canReschedule: boolean;
}

export interface MyDocument {
  id: string;
  docType: string;
  fileName: string;
  sizeBytes: number;
  status: DocStatus;
  adminNote?: string | null;
  uploadedAt: string;
  meta: { idKind?: IdKind; issueDate?: string; certificateNumber?: string };
}

export interface QuizQuestionPublic {
  id: string;
  question: string;
  options: string[];
}

export interface QuizResult {
  total: number;
  correct: number;
  incorrect: number;
  percent: number;
  passed: boolean;
  passMark: number;
}

export interface MyApplication {
  id: string;
  status: AppStatus;
  email: string;
  details: ApplicantDetails | null;
  infoRequest?: string | null;
  decisionReason?: string | null;
  documents: MyDocument[];
  docTypes: DocType[];
  /** Questions are only sent while an attempt is open — never the answers */
  quiz: { attemptId?: string; questions?: QuizQuestionPublic[]; result?: QuizResult };
  passMark: number;
  verification: MyVerification;
  interview: MyInterview;
  /** Items the team asked to be sent again (more information required) */
  infoItems: string[];
}

/* ---------------- Admin views ---------------- */

export interface AppListRow {
  id: string;
  name: string;
  email: string;
  status: AppStatus;
  createdAt: string;
  submittedAt?: string | null;
  percent?: number | null;
  passed?: boolean | null;
  duplicate: boolean;
  openFlags: number;
  reviewedBy?: string | null;
}

export interface AdminDocument extends MyDocument {
  reviewedAt: string | null;
  reviewedBy: string | null;
  mimeType: string;
  sha256: string;
}

export interface AdminAnswer {
  position: number;
  question: string;
  options: string[];
  chosenIndex: number;
  correctIndex: number;
  isCorrect: boolean;
}

export interface AdminAttempt {
  id: string;
  attemptNo: number;
  startedAt: string;
  submittedAt?: string | null;
  total?: number | null;
  correct?: number | null;
  percent?: number | null;
  passMark?: number | null;
  passed?: boolean | null;
  answers: AdminAnswer[];
}

export interface DuplicateFlag {
  id: string;
  kind: "id_document" | "name_dob" | "same_file" | "email";
  status: "open" | "not_duplicate" | "confirmed";
  detail: Record<string, unknown>;
  other?: { id: string; name: string; email: string; status: AppStatus } | null;
  note?: string | null;
  resolvedBy?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
}

export interface AppEvent {
  id: number;
  kind: string;
  actorRole: string;
  actorName?: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface AdminApplication {
  id: string;
  userId: string;
  email: string;
  status: AppStatus;
  details: ApplicantDetails | null;
  duplicate: boolean;
  quizAttemptsAllowed: number;
  infoRequest?: string | null;
  decisionReason?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  proId?: string | null;
  createdAt: string;
  submittedAt?: string | null;
  documents: AdminDocument[];
  docTypes: DocType[];
  attempts: AdminAttempt[];
  flags: DuplicateFlag[];
  events: AppEvent[];
  verification: AdminVerification;
  interview: { slot: InterviewSlot | null; reschedules: number };
}

export interface AdminVerification {
  ni: { masked: string | null; status: VerifyStatus; note: string | null; submittedAt: string | null; reviewedAt: string | null; reviewedBy: string | null };
  rtw: {
    route: "share_code" | "british_irish" | null;
    masked: string | null;
    shareCodeDeleted: boolean;
    status: VerifyStatus;
    note: string | null;
    submittedAt: string | null;
    checkedOn: string | null;
    reviewedAt: string | null;
    reviewedBy: string | null;
    restrictions: string | null;
    expiry: string | null;
  };
}

export interface AdminSlot extends InterviewSlot {
  booked: { applicationId: string; name: string; email: string } | null;
}

export interface AdminQuestion {
  id: string;
  topic: string;
  question: string;
  options: string[];
  correctIndex: number;
  active: boolean;
  sort: number;
}

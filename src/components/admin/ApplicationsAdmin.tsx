"use client";

import { AlertTriangle, ArrowLeft, BadgeCheck, CalendarDays, CheckCircle2, Download, Eye, FileText, Hash, IdCard, Lock, Plus, RefreshCw, Search, ShieldAlert, ShieldCheck, Trash2, UserRound, Video, XCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/common/Button";
import { Checkbox, Input, Select, Textarea, Toggle } from "@/components/common/Field";
import { Modal } from "@/components/common/Modal";
import { useToast } from "@/components/common/Toast";
import { Badge, EmptyState, PillTabs, Spinner } from "@/components/common/ui";
import { Panel } from "@/components/dashboard/DashboardShell";
import { useStore } from "@/hooks/useStore";
import { VBadge, whenText } from "@/components/pro/ProVerification";
import {
  adminAddSlotsAction,
  adminAllowRetakeAction,
  adminDeleteSlotAction,
  adminInterviewOutcomeAction,
  adminRevealAction,
  adminReviewNiAction,
  adminReviewRtwAction,
  adminSetMeetLinkAction,
  adminSlotsAction,
  adminApplicationAction,
  adminApproveAction,
  adminDocumentStatusAction,
  adminListApplicationsAction,
  adminNoteAction,
  adminRejectAction,
  adminRequestInfoAction,
  adminResolveFlagAction,
  adminSaveDocTypeAction,
  adminSaveQuestionAction,
  adminSetPassMarkAction,
  adminSetupAction,
} from "@/lib/actions/applications";
import { cn, formatDate, formatDateTime } from "@/lib/utils";
import { APP_STATUS_LABEL, docVerify, ID_KINDS, ID_TYPES, type AdminApplication, type AdminDocument, type AdminQuestion, type AdminSlot, type AppListRow, type AppStatus, type DocType, type DuplicateFlag, type VerifyStatus } from "@/types/applications";
import type { AdminRole } from "@/types";

type Filter = "all" | "new" | "passed" | "failed" | "verify" | "interview" | "review" | "info" | "approved" | "rejected" | "duplicates";
const FILTERS: { value: Filter; label: string; test: (r: AppListRow) => boolean }[] = [
  { value: "all", label: "All", test: () => true },
  { value: "new", label: "New", test: (r) => ["draft", "details_completed", "quiz_pending"].includes(r.status) },
  { value: "passed", label: "Quiz passed", test: (r) => r.passed === true },
  { value: "failed", label: "Quiz failed", test: (r) => r.passed === false },
  { value: "verify", label: "Verification", test: (r) => ["documents_pending", "documents_completed", "interview_pending"].includes(r.status) },
  { value: "interview", label: "Interview booked", test: (r) => r.status === "interview_booked" },
  { value: "review", label: "Decision", test: (r) => r.status === "under_review" },
  { value: "info", label: "More info required", test: (r) => r.status === "more_information_required" },
  { value: "approved", label: "Approved", test: (r) => r.status === "approved" },
  { value: "rejected", label: "Rejected", test: (r) => r.status === "rejected" },
  { value: "duplicates", label: "Possible duplicates", test: (r) => r.openFlags > 0 || r.status === "on_hold" },
];

const TONE: Partial<Record<AppStatus, "success" | "danger" | "warning" | "brand" | "neutral">> = { approved: "success", rejected: "danger", quiz_failed: "danger", under_review: "brand", interview_booked: "brand", interview_pending: "brand", more_information_required: "warning", on_hold: "warning" };
const DECIDERS: AdminRole[] = ["owner", "manager"];
export const StatusPill = ({ s }: { s: AppStatus }) => <Badge tone={TONE[s] ?? "neutral"}>{APP_STATUS_LABEL[s]}</Badge>;

/* ================================================================ list */

export function ApplicationsAdmin({ role }: { role: AdminRole }) {
  const { error } = useToast();
  const [rows, setRows] = useState<AppListRow[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await adminListApplicationsAction().catch(() => ({ ok: false as const, error: "Please check your connection." }));
    if (!r.ok) return error("Couldn't load applications", r.error);
    setRows(r.rows);
  }, [error]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load
    void load();
  }, [load]);

  const shown = useMemo(() => {
    const f = FILTERS.find((x) => x.value === filter)!;
    const s = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => f.test(r) && (!s || `${r.name} ${r.email}`.toLowerCase().includes(s)));
  }, [rows, filter, q]);

  if (open) return <ApplicationDetail id={open} role={role} onBack={() => { setOpen(null); void load(); }} />;

  return (
    <Panel
      title="Cleaner applications"
      action={
        <div className="flex gap-2">
          <Input name="app-search" aria-label="Search applications" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} leading={<Search className="size-4" />} />
          <Button variant="outline" size="sm" icon={<RefreshCw className="size-4" />} onClick={load}>
            Refresh
          </Button>
        </div>
      }
    >
      <PillTabs className="mb-4" value={filter} onChange={setFilter} tabs={FILTERS.map((f) => ({ value: f.value, label: f.label, count: rows ? rows.filter(f.test).length || undefined : undefined }))} />
      {!rows ? (
        <Spinner label="Loading applications" />
      ) : !shown.length ? (
        <EmptyState title="No applications here" description="New applications from the Become a Pro page appear here." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="text-xs text-muted uppercase">
              <tr>
                <th className="py-2 pr-3">Applicant</th>
                <th className="py-2 pr-3">Applied</th>
                <th className="py-2 pr-3">Quiz</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Duplicates</th>
                <th className="py-2 pr-3">Reviewed by</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-cream/50" onClick={() => setOpen(r.id)}>
                  <td className="py-3 pr-3">
                    <p className="font-bold">{r.name}</p>
                    <p className="text-muted">{r.email}</p>
                  </td>
                  <td className="py-3 pr-3">{formatDate(r.createdAt.slice(0, 10))}</td>
                  <td className="py-3 pr-3">{r.percent == null ? <span className="text-muted">—</span> : <span className={cn("font-bold", r.passed ? "text-success" : "text-danger")}>{r.percent}% {r.passed ? "Pass" : "Fail"}</span>}</td>
                  <td className="py-3 pr-3"><StatusPill s={r.status} /></td>
                  <td className="py-3 pr-3">{r.openFlags > 0 || r.status === "on_hold" ? <Badge tone="warning"><AlertTriangle className="mr-1 inline size-3.5" />{r.openFlags || 1} to check</Badge> : r.duplicate ? <span className="text-muted">Resolved</span> : <span className="text-muted">None</span>}</td>
                  <td className="py-3 pr-3 text-muted">{r.reviewedBy ?? "—"}</td>
                  <td className="py-3 text-right"><Button size="sm" variant="soft">Open</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

/* ================================================================ detail */

type Tab = "details" | "verification" | "quiz" | "interview" | "duplicates" | "review" | "history";

function ApplicationDetail({ id, role, onBack }: { id: string; role: AdminRole; onBack: () => void }) {
  const { error } = useToast();
  const [app, setApp] = useState<AdminApplication | null>(null);
  const [tab, setTab] = useState<Tab>("details");
  const load = useCallback(async () => {
    const r = await adminApplicationAction(id).catch(() => ({ ok: false as const, error: "Please check your connection." }));
    if (!r.ok) return error("Couldn't load the application", r.error);
    setApp(r.app);
  }, [id, error]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load
    void load();
  }, [load]);

  if (!app) return <Spinner label="Loading application" />;
  const d = app.details;
  const lastTry = app.attempts.filter((a) => a.submittedAt).pop();
  const openFlags = app.flags.filter((f) => f.status === "open").length;

  return (
    <div className="space-y-5">
      <Button variant="ghost" size="sm" icon={<ArrowLeft className="size-4" />} onClick={onBack}>
        All applications
      </Button>
      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-extrabold">{d ? `${d.firstName} ${d.lastName}` : app.email}</h2>
            <p className="text-muted">{app.email} · applied {formatDateTime(app.createdAt)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill s={app.status} />
            {lastTry && <Badge tone={lastTry.passed ? "success" : "danger"}>Quiz {lastTry.percent}%</Badge>}
            {openFlags > 0 && <Badge tone="warning">{openFlags} duplicate warning{openFlags > 1 ? "s" : ""}</Badge>}
          </div>
        </div>
      </Panel>
      <PillTabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "details", label: "Personal details" },
          { value: "quiz", label: "Quiz results" },
          { value: "verification", label: "Identity & Verification", count: toCheck(app) || undefined },
          { value: "interview", label: "Interview" },
          { value: "duplicates", label: "Duplicate check", count: openFlags || undefined },
          { value: "review", label: "Admin review" },
          { value: "history", label: "Application history" },
        ]}
      />
      {tab === "details" && <DetailsTab app={app} />}
      {tab === "verification" && <VerificationTab app={app} role={role} onChange={load} />}
      {tab === "quiz" && <QuizTab app={app} />}
      {tab === "interview" && <InterviewTab app={app} onChange={load} />}
      {tab === "duplicates" && <DuplicatesTab app={app} onChange={load} />}
      {tab === "review" && <ReviewTab app={app} onChange={load} />}
      {tab === "history" && <HistoryTab app={app} />}
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-line py-2.5 sm:grid-cols-[200px_1fr]">
      <dt className="text-sm font-semibold text-muted">{k}</dt>
      <dd className="text-sm whitespace-pre-line">{v || "—"}</dd>
    </div>
  );
}

function DetailsTab({ app }: { app: AdminApplication }) {
  const services = useStore("services");
  const d = app.details;
  const pic = app.documents.find((x) => x.docType === "profile_photo");
  if (!d) return <Panel><p className="text-muted">The applicant hasn&apos;t filled in their details yet.</p></Panel>;
  return (
    <Panel title="Personal details">
      <div className="flex flex-col gap-6 sm:flex-row">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {pic ? <img src={fileUrl(pic)} alt={`${d.firstName} ${d.lastName}`} className="size-32 shrink-0 rounded-2xl object-cover" /> : d.photo ? <img src={d.photo} alt={`${d.firstName} ${d.lastName}`} className="size-32 shrink-0 rounded-2xl object-cover" /> : null}
        <dl className="min-w-0 flex-1">
          <Row k="Name" v={`${d.firstName} ${d.lastName}`} />
          <Row k="Date of birth" v={formatDate(d.dob)} />
          <Row k="Email" v={app.email} />
          <Row k="Phone" v={d.phone} />
          <Row k="Address" v={`${d.street}, ${d.city}, ${d.postcode}`} />
          <Row k="ID document type" v={`${ID_TYPES[d.idType]} (number stored only as a secure fingerprint)`} />
          <Row k="Cleaning experience" v={d.experience} />
          <Row k="Previous work" v={d.previousWork} />
          <Row k="Services" v={d.services.map((s) => services.find((x) => x.id === s)?.name ?? s).join(", ")} />
          <Row k="Areas / postcodes" v={d.areas} />
          <Row k="Days" v={d.availability.join(", ")} />
          <Row k="Preferred hours" v={d.hours.join(", ")} />
          <Row k="Introduction" v={d.intro} />
        </dl>
      </div>
    </Panel>
  );
}

/* ---------------- Identity & Verification (admin) ---------------- */

type Review = "pending" | "verified" | "rejected" | "info_required";
const REVIEW_OPTIONS: { value: Review; label: string }[] = [
  { value: "pending", label: "Pending verification" },
  { value: "verified", label: "Verified" },
  { value: "rejected", label: "Rejected / verification failed" },
  { value: "info_required", label: "Additional information required" },
];

/** How many items are waiting for a decision (shown on the tab) */
function toCheck(app: AdminApplication) {
  const waiting = (s: VerifyStatus) => s === "pending" || s === "submitted";
  return [app.verification.ni.status, app.verification.rtw.status, ...app.documents.map((d) => docVerify(d.status))].filter(waiting).length;
}

function ItemCard({ icon, title, status, sub, children }: { icon: React.ReactNode; title: string; status: VerifyStatus; sub?: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="rounded-2xl border border-line p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-bold">
            <span className="grid size-8 place-items-center rounded-xl bg-brand/10 text-brand">{icon}</span>
            {title}
          </p>
          {sub && <div className="mt-1 text-sm text-muted">{sub}</div>}
        </div>
        <VBadge s={status} />
      </div>
      <div className="mt-3">{children}</div>
    </li>
  );
}

/** Status + note (+ extra fields) for one item. Every save is written to the application history. */
function Decide({ initial, note: initialNote, onSave, children, disabled }: { initial: VerifyStatus; note?: string | null; onSave: (status: Review, note: string) => Promise<{ ok: true } | { ok: false; error: string }>; children?: React.ReactNode; disabled?: boolean }) {
  const { error, success } = useToast();
  const [status, setStatus] = useState<Review>(initial === "verified" || initial === "rejected" || initial === "info_required" ? initial : "pending");
  const [note, setNote] = useState(initialNote ?? "");
  const [busy, setBusy] = useState(false);
  if (disabled) return null;
  const save = async () => {
    setBusy(true);
    const r = await onSave(status, note).catch(() => ({ ok: false as const, error: "Please check your connection." }));
    setBusy(false);
    if (!r.ok) return error("Couldn't save", r.error);
    success("Saved", "Recorded in the application history.");
  };
  return (
    <div className="mt-3 rounded-2xl bg-cream/50 p-3">
      <div className="grid gap-3 sm:grid-cols-[240px_1fr]">
        <Select label="Decision" name="decision" value={status} options={REVIEW_OPTIONS} onChange={(e) => setStatus(e.target.value as Review)} />
        <Input label="Note (the applicant sees it if rejected or more info is needed)" name="decision-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </div>
      {children}
      <Button className="mt-3" size="sm" loading={busy} onClick={save}>
        Save decision
      </Button>
    </div>
  );
}

function Reveal({ appId, what, role }: { appId: string; what: "ni" | "share_code"; role: AdminRole }) {
  const { error } = useToast();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  if (!DECIDERS.includes(role)) return <span className="inline-flex items-center gap-1 text-xs text-muted"><Lock className="size-3.5" /> Full number: owners and managers only</span>;
  if (value)
    return (
      <span className="inline-flex items-center gap-2">
        <span className="font-mono font-bold tracking-wider select-all">{value}</span>
        <Button size="sm" variant="ghost" onClick={() => setValue("")}>Hide</Button>
      </span>
    );
  return (
    <Button
      size="sm"
      variant="soft"
      loading={busy}
      icon={<Eye className="size-4" />}
      onClick={async () => {
        setBusy(true);
        const r = await adminRevealAction(appId, what).catch(() => ({ ok: false as const, error: "Please check your connection." }));
        setBusy(false);
        if (!r.ok) return error("Couldn't show it", r.error);
        setValue(r.value);
      }}
    >
      Show full {what === "ni" ? "number" : "code"} (logged)
    </Button>
  );
}

function RtwDecide({ app }: { app: AdminApplication }) {
  const r = app.verification.rtw;
  const [checkedOn, setCheckedOn] = useState(r.checkedOn ?? "");
  const [restrictions, setRestrictions] = useState(r.restrictions ?? "");
  const [expiry, setExpiry] = useState(r.expiry ?? "");
  return (
    <Decide initial={r.status} note={r.note} disabled={!r.route} onSave={(status, note) => adminReviewRtwAction(app.id, { status, note, checkedOn: checkedOn || undefined, restrictions, expiry: expiry || undefined })}>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <Input label="Date you checked" name="rtw-checked" type="date" value={checkedOn} onChange={(e) => setCheckedOn(e.target.value)} hint="Needed to mark as verified." />
        <Input label="Work restrictions" optional name="rtw-restrictions" value={restrictions} maxLength={500} onChange={(e) => setRestrictions(e.target.value)} placeholder="e.g. 20 hours a week in term time" />
        <Input label="Permission expires" optional name="rtw-expiry" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} hint="Leave empty if no time limit." />
      </div>
    </Decide>
  );
}

const ICON: Record<string, React.ReactNode> = { identity: <IdCard className="size-4" />, dbs: <ShieldCheck className="size-4" />, profile_photo: <UserRound className="size-4" /> };

function VerificationTab({ app, role, onChange }: { app: AdminApplication; role: AdminRole; onChange: () => void }) {
  const v = app.verification;
  const who = (at: string | null, by: string | null) => (at ? `Last decision ${formatDateTime(at)}${by ? ` by ${by}` : ""}` : null);
  const types = app.docTypes.filter((t) => t.active || app.documents.some((d) => d.docType === t.id));
  return (
    <Panel title="Identity & Verification">
      <p className="mb-4 text-sm text-muted">
        Nothing is verified automatically — check each item and record your decision. Every decision, and every time someone views a full NI number or share code, is written to the application history. Files are private and only open for signed-in admins.
      </p>
      {app.events.some((e) => e.kind === "documents_deleted") && (
        <p className="mb-4 rounded-2xl bg-cream px-4 py-3 text-sm">This application was closed more than 90 days ago, so its documents and identity numbers were deleted automatically (data protection). The details, quiz result and history are kept.</p>
      )}
      <ul className="space-y-4">
        <ItemCard icon={<Hash className="size-4" />} title="National Insurance number" status={v.ni.status} sub={who(v.ni.reviewedAt, v.ni.reviewedBy)}>
          {v.ni.masked ? (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="font-mono font-bold tracking-wider">{v.ni.masked}</span>
              <Reveal appId={app.id} what="ni" role={role} />
            </div>
          ) : (
            <p className="text-sm text-muted">Not submitted yet.</p>
          )}
          <Decide key={`ni-${v.ni.reviewedAt}`} initial={v.ni.status} note={v.ni.note} disabled={!v.ni.masked} onSave={async (s, n) => { const r = await adminReviewNiAction(app.id, s, n); if (r.ok) onChange(); return r; }} />
        </ItemCard>

        <ItemCard icon={<BadgeCheck className="size-4" />} title="Right to work" status={v.rtw.status} sub={who(v.rtw.reviewedAt, v.rtw.reviewedBy)}>
          {!v.rtw.route ? (
            <p className="text-sm text-muted">Not submitted yet.</p>
          ) : v.rtw.route === "british_irish" ? (
            <p className="text-sm">Says they&apos;re a <strong>British or Irish citizen</strong> — check their passport below (a British or Irish passport is proof of right to work).</p>
          ) : (
            <div className="space-y-2 text-sm">
              <div className="flex flex-wrap items-center gap-3">
                Share code {v.rtw.masked ? <span className="font-mono font-bold tracking-wider">{v.rtw.masked}</span> : null}
                {v.rtw.shareCodeDeleted ? <span className="text-muted">(deleted after the check, as required)</span> : <Reveal appId={app.id} what="share_code" role={role} />}
              </div>
              {app.details?.dob && <p>Date of birth for the check: <strong>{formatDate(app.details.dob)}</strong></p>}
              <a href="https://www.gov.uk/view-right-to-work" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-brand underline">
                Check it on gov.uk/view-right-to-work
              </a>
            </div>
          )}
          {(v.rtw.checkedOn || v.rtw.restrictions || v.rtw.expiry) && (
            <p className="mt-2 text-sm">
              {v.rtw.checkedOn && <>Checked on {formatDate(v.rtw.checkedOn)}. </>}
              {v.rtw.restrictions && <>Restrictions: {v.rtw.restrictions}. </>}
              {v.rtw.expiry && <>Expires {formatDate(v.rtw.expiry)}.</>}
            </p>
          )}
          <RtwDecide key={`rtw-${v.rtw.reviewedAt}`} app={app} />
        </ItemCard>

        {types.map((t) => {
          const doc = app.documents.find((x) => x.docType === t.id);
          const meta = doc?.meta ?? {};
          return (
            <ItemCard
              key={t.id}
              icon={ICON[t.id] ?? <FileText className="size-4" />}
              title={`${t.id === "identity" && meta.idKind ? ID_KINDS[meta.idKind] : t.name}${t.required ? "" : " (optional)"}`}
              status={docVerify(doc?.status)}
              sub={doc ? `${doc.fileName} · ${(doc.sizeBytes / 1024).toFixed(0)} KB · uploaded ${formatDateTime(doc.uploadedAt)}${doc.reviewedAt ? ` · last decision ${formatDateTime(doc.reviewedAt)}` : ""}` : null}
            >
              {!doc ? (
                <p className="text-sm text-muted">Not uploaded.</p>
              ) : (
                <>
                  {t.id === "dbs" && (meta.issueDate || meta.certificateNumber) && (
                    <p className="text-sm">
                      {meta.issueDate && <>Issued {formatDate(meta.issueDate)}. </>}
                      {meta.certificateNumber && <>Certificate no. <span className="font-mono">{meta.certificateNumber}</span></>}
                    </p>
                  )}
                  {t.id === "dbs" && <p className="text-xs text-muted">Check the level (Basic / Standard / Enhanced) on the certificate itself — don&apos;t assume Enhanced.</p>}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <a href={fileUrl(doc)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-full bg-brand/10 px-3.5 py-2 text-sm font-semibold text-brand-dark hover:bg-brand/20">
                      <Eye className="size-4" /> Open full size
                    </a>
                    <a href={`${fileUrl(doc)}&download=1`} className="inline-flex items-center gap-1.5 rounded-full border border-line px-3.5 py-2 text-sm font-semibold hover:bg-cream">
                      <Download className="size-4" /> Download
                    </a>
                  </div>
                  <DocPreview doc={doc} />
                  <Decide key={`${doc.id}-${doc.reviewedAt}`} initial={docVerify(doc.status)} note={doc.adminNote} onSave={async (s, n) => { const r = await adminDocumentStatusAction(doc.id, s, n); if (r.ok) onChange(); return r; }} />
                </>
              )}
            </ItemCard>
          );
        })}
      </ul>
    </Panel>
  );
}

/* ---------------- Interview (admin) ---------------- */

function InterviewTab({ app, onChange }: { app: AdminApplication; onChange: () => void }) {
  const { error, success } = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const slot = app.interview.slot;
  const mark = async (o: "held" | "no_show" | "cancelled") => {
    setBusy(o);
    const r = await adminInterviewOutcomeAction(app.id, o, note).catch(() => ({ ok: false as const, error: "Please check your connection." }));
    setBusy("");
    if (!r.ok) return error("Couldn't save", r.error);
    success(o === "held" ? "Interview marked as held" : "Interview released", o === "held" ? "You can now make the final decision in Admin review." : "The applicant can book a new time.");
    setNote("");
    onChange();
  };
  const past = app.events.filter((e) => e.kind === "interview_outcome");
  return (
    <Panel title="Video interview">
      {slot ? (
        <div className="rounded-2xl bg-brand/5 p-4">
          <p className="flex items-center gap-2 font-bold"><Video className="size-5 text-brand" /> {whenText(slot.startsAt)} (UK time) · {slot.minutes} min</p>
          <p className="mt-1 text-sm text-muted">The applicant has moved it {app.interview.reschedules} time{app.interview.reschedules === 1 ? "" : "s"} (they can move it once).</p>
        </div>
      ) : (
        <p className="text-sm text-muted">{app.status === "interview_pending" ? "Verification submitted — waiting for the applicant to choose an interview time. Make sure there are free times in Applicant setup." : "No interview booked."}</p>
      )}
      {app.status === "interview_booked" && (
        <div className="mt-4 space-y-3">
          <Textarea label="Interview notes (internal)" name="iv-note" value={note} onChange={(e) => setNote(e.target.value)} className="min-h-24" placeholder="How did it go? Anything to follow up?" />
          <div className="flex flex-wrap gap-2">
            <Button loading={busy === "held"} icon={<CheckCircle2 className="size-4" />} onClick={() => mark("held")}>Interview held</Button>
            <Button variant="outline" loading={busy === "no_show"} onClick={() => mark("no_show")}>Didn&apos;t attend</Button>
            <Button variant="ghost" loading={busy === "cancelled"} onClick={() => mark("cancelled")}>Cancel — let them rebook</Button>
          </div>
        </div>
      )}
      {past.length > 0 && (
        <ul className="mt-5 space-y-2 border-t border-line pt-4 text-sm">
          {past.map((e) => {
            const d = e.detail as { outcome?: string; note?: string; at?: string };
            return (
              <li key={e.id}>
                <span className="font-bold">{d.outcome === "held" ? "Held" : d.outcome === "no_show" ? "Didn't attend" : "Cancelled"}</span>
                {d.at && <> · {whenText(d.at)}</>} <span className="text-muted">· {e.actorName}</span>
                {d.note && <span className="block text-ink-soft">{d.note}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/* ---------------- Interview times + meeting link (setup) ---------------- */

const TIME_CHOICES = Array.from({ length: 25 }, (_, i) => `${String(8 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

function InterviewSlotsSetup() {
  const { error, success } = useToast();
  const [data, setData] = useState<{ slots: AdminSlot[]; meetLink: string } | null>(null);
  const [link, setLink] = useState("");
  const [date, setDate] = useState("");
  const [times, setTimes] = useState<string[]>([]);
  const [minutes, setMinutes] = useState("30");
  const [busy, setBusy] = useState("");
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const load = useCallback(async () => {
    const r = await adminSlotsAction().catch(() => ({ ok: false as const, error: "Please check your connection." }));
    if (!r.ok) return error("Couldn't load interview times", r.error);
    setData(r);
    setLink(r.meetLink);
  }, [error]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load
    void load();
  }, [load]);
  const go = async (key: string, fn: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) => {
    setBusy(key);
    const r = await fn().catch(() => ({ ok: false as const, error: "Please check your connection." }));
    setBusy("");
    if (!r.ok) return error("Couldn't do that", r.error);
    success(done);
    void load();
  };
  if (!data) return <Spinner label="Loading interview times" />;
  return (
    <>
      <Panel title="Interview meeting link">
        <div className="flex flex-wrap items-end gap-3">
          <Input label="Video call link (Google Meet, Zoom, Teams…)" name="meet-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://meet.google.com/abc-defg-hij" wrapClassName="min-w-[280px] flex-1" />
          <Button loading={busy === "link"} onClick={() => go("link", () => adminSetMeetLinkAction(link), "Meeting link saved")}>Save</Button>
        </div>
        <p className="mt-2 text-sm text-muted">Applicants only see it after they book, in the confirmation email and on their application page.</p>
      </Panel>
      <Panel title="Interview times">
        <div className="grid gap-4 sm:grid-cols-[200px_160px]">
          <Input label="Day" name="slot-date" type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} />
          <Select label="Length" name="slot-length" value={minutes} options={[15, 20, 30, 45, 60].map((m) => ({ value: String(m), label: `${m} minutes` }))} onChange={(e) => setMinutes(e.target.value)} />
        </div>
        <p className="mt-4 mb-2 text-sm font-semibold">Start times (UK time)</p>
        <div className="flex flex-wrap gap-1.5">
          {TIME_CHOICES.map((t) => (
            <button key={t} type="button" aria-pressed={times.includes(t)} onClick={() => setTimes((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t].sort()))} className={cn("rounded-full border px-3 py-1.5 text-sm font-semibold", times.includes(t) ? "border-brand bg-brand text-white" : "border-line hover:border-brand")}>
              {t}
            </button>
          ))}
        </div>
        <Button className="mt-4" icon={<Plus className="size-4" />} disabled={!date || !times.length} loading={busy === "add"} onClick={() => go("add", async () => { const r = await adminAddSlotsAction(date, times, Number(minutes)); if (r.ok) setTimes([]); return r; }, "Interview times added")}>
          Add {times.length || ""} time{times.length === 1 ? "" : "s"}
        </Button>
        <div className="mt-6 border-t border-line pt-4">
          {!data.slots.length ? (
            <p className="text-sm text-muted">No upcoming interview times. Applicants who reach this step will see &quot;No interview times are free right now&quot;.</p>
          ) : (
            <ul className="divide-y divide-line">
              {data.slots.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                  <span className="flex items-center gap-2">
                    <CalendarDays className="size-4 text-brand" />
                    <strong>{whenText(s.startsAt)}</strong> · {s.minutes} min
                  </span>
                  {s.booked ? (
                    <Badge tone="brand">Booked: {s.booked.name}</Badge>
                  ) : (
                    <Button size="sm" variant="ghost" className="text-danger" icon={<Trash2 className="size-4" />} loading={busy === s.id} onClick={() => go(s.id, () => adminDeleteSlotAction(s.id), "Time removed")}>
                      Remove
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>
    </>
  );
}

/** Served through the site's own admin-only address, so it never expires and is never public */
const fileUrl = (d: AdminDocument) => `/api/admin/documents/${d.id}?v=${encodeURIComponent(d.uploadedAt)}`;

function DocPreview({ doc }: { doc: AdminDocument }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <p className="mt-3 rounded-2xl bg-danger/5 px-4 py-3 text-sm text-danger">This document couldn&apos;t be shown. Try &quot;Open full size&quot;, or refresh the page.</p>;
  return doc.mimeType === "application/pdf" ? (
    <iframe src={fileUrl(doc)} title={doc.fileName} className="mt-3 h-[480px] w-full rounded-2xl border border-line bg-cream/40" />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={fileUrl(doc)} alt={doc.fileName} loading="lazy" onError={() => setFailed(true)} className="mt-3 max-h-[480px] w-auto max-w-full rounded-2xl border border-line bg-cream/40 object-contain" />
  );
}

function QuizTab({ app }: { app: AdminApplication }) {
  if (!app.attempts.length) return <Panel><p className="text-muted">The applicant hasn&apos;t started the quiz yet.</p></Panel>;
  return (
    <div className="space-y-5">
      {app.attempts.map((a) => (
        <Panel key={a.id} title={`Attempt ${a.attemptNo}`} action={a.submittedAt ? <Badge tone={a.passed ? "success" : "danger"}>{a.passed ? "PASS" : "FAIL"} · {a.percent}%</Badge> : <Badge>In progress</Badge>}>
          {a.submittedAt ? (
            <>
              <p className="mb-4 text-sm text-muted">Submitted {formatDateTime(a.submittedAt)} · {a.correct} of {a.total} correct · {(a.total ?? 0) - (a.correct ?? 0)} incorrect · pass mark {a.passMark}%</p>
              <ol className="space-y-3">
                {a.answers.map((x) => (
                  <li key={x.position} className={cn("rounded-2xl p-4 ring-1", x.isCorrect ? "bg-success/5 ring-success/20" : "bg-danger/5 ring-danger/20")}>
                    <p className="font-bold">{x.position}. {x.question}</p>
                    <ul className="mt-2 space-y-1 text-sm">
                      {x.options.map((o, n) => (
                        <li key={n} className={cn(n === x.correctIndex && "font-bold text-success", n === x.chosenIndex && !x.isCorrect && "font-bold text-danger line-through")}>
                          {String.fromCharCode(65 + n)}. {o} {n === x.chosenIndex && "← chosen"} {n === x.correctIndex && "✓"}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p className="text-sm text-muted">Started {formatDateTime(a.startedAt)}, not submitted yet.</p>
          )}
        </Panel>
      ))}
    </div>
  );
}

const FLAG_LABEL: Record<DuplicateFlag["kind"], string> = { id_document: "Same identity document number", name_dob: "Same name and date of birth", same_file: "Identical uploaded file", email: "Email already in Cleaners list" };

function DuplicatesTab({ app, onChange }: { app: AdminApplication; onChange: () => void }) {
  const { error, success } = useToast();
  const [note, setNote] = useState("");
  const decide = async (f: DuplicateFlag, decision: "not_duplicate" | "confirmed") => {
    const r = await adminResolveFlagAction(f.id, decision, note);
    if (!r.ok) return error("Couldn't save", r.error);
    success(decision === "not_duplicate" ? "Marked as not a duplicate" : "Confirmed as duplicate", decision === "confirmed" ? "You can now reject the application in Admin review." : undefined);
    setNote("");
    onChange();
  };
  return (
    <Panel title="Duplicate check">
      <p className="mb-4 text-sm text-muted">Signals only — a matching name or date of birth can be a different person. Identity document matches use a secure fingerprint; the number itself is never stored.</p>
      {!app.flags.length ? (
        <EmptyState icon={<CheckCircle2 className="size-8 text-success" />} title="No duplicate warnings" />
      ) : (
        <ul className="space-y-3">
          {app.flags.map((f) => (
            <li key={f.id} className={cn("rounded-2xl p-4 ring-1", f.status === "open" ? "bg-[#fff4d6] ring-[#e8b400]/40" : "bg-cream/50 ring-line")}>
              <p className="flex items-center gap-2 font-bold"><ShieldAlert className="size-4" />{FLAG_LABEL[f.kind]} <Badge tone={f.status === "open" ? "warning" : f.status === "confirmed" ? "danger" : "success"}>{f.status === "open" ? "To check" : f.status === "confirmed" ? "Confirmed duplicate" : "Not a duplicate"}</Badge></p>
              <p className="mt-1 text-sm">{String(f.detail.note ?? "")}{f.detail.attemptedEmail ? ` Attempted with: ${String(f.detail.attemptedEmail)}.` : ""}</p>
              {f.other && <p className="mt-1 text-sm">Other application: <strong>{f.other.name}</strong> ({f.other.email}) — {APP_STATUS_LABEL[f.other.status]}</p>}
              {f.status !== "open" && <p className="mt-1 text-xs text-muted">Decided by {f.resolvedBy ?? "admin"} {f.resolvedAt ? formatDateTime(f.resolvedAt) : ""}{f.note ? ` — “${f.note}”` : ""}</p>}
              {f.status === "open" && (
                <div className="mt-3 flex flex-wrap items-end gap-2">
                  <Input name={`flag-note-${f.id}`} aria-label="Note" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} wrapClassName="min-w-60 flex-1" />
                  <Button size="sm" variant="outline" onClick={() => decide(f, "not_duplicate")}>Not a duplicate</Button>
                  <Button size="sm" variant="danger" onClick={() => decide(f, "confirmed")}>Confirm duplicate</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function ReviewTab({ app, onChange }: { app: AdminApplication; onChange: () => void }) {
  const { error, success } = useToast();
  const [note, setNote] = useState("");
  const [info, setInfo] = useState("");
  const [docs, setDocs] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState("");
  const [confirm, setConfirm] = useState<"approve" | "reject" | null>(null);
  const run = async (key: string, fn: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) => {
    setBusy(key);
    const r = await fn().catch(() => ({ ok: false as const, error: "Please check your connection." }));
    setBusy("");
    if (!r.ok) return error("Couldn't do that", r.error);
    success(done);
    setConfirm(null);
    onChange();
  };
  const decided = app.status === "approved" || app.status === "rejected";
  const reviewable = app.status === "under_review";
  const canAsk = ["interview_pending", "interview_booked", "under_review", "more_information_required"].includes(app.status);
  const v = app.verification;
  const missing = [
    v.ni.status !== "verified" && "National Insurance number",
    v.rtw.status !== "verified" && "Right to work",
    ...app.docTypes.filter((t) => t.active).map((t) => {
      const st = docVerify(app.documents.find((x) => x.docType === t.id)?.status);
      return (t.required ? st !== "verified" : st !== "not_submitted" && st !== "verified" && st !== "rejected") && t.name;
    }),
  ].filter(Boolean) as string[];
  const askable: { id: string; label: string }[] = [
    { id: "ni", label: "National Insurance number" },
    { id: "rtw", label: "Right to work / share code" },
    ...app.docTypes.filter((t) => t.active).map((t) => ({ id: t.id, label: t.name })),
  ];

  return (
    <div className="space-y-5">
      {app.status === "approved" && <Panel><p className="font-bold text-success">Approved by {app.reviewedBy} {app.reviewedAt ? formatDateTime(app.reviewedAt) : ""}. This cleaner is now in Cleaners and can be assigned to bookings.</p></Panel>}
      {app.status === "rejected" && <Panel><p className="font-bold text-danger">Rejected by {app.reviewedBy} {app.reviewedAt ? formatDateTime(app.reviewedAt) : ""}.</p>{app.decisionReason && <p className="mt-1 text-sm">Reason: {app.decisionReason}</p>}</Panel>}
      {!decided && (
        <Panel title="Decision">
          {!reviewable && <p className="mb-4 text-sm text-muted">{app.status === "quiz_failed" ? "This applicant didn't pass the quiz, so they can't be approved." : app.status === "on_hold" ? "On hold as a possible duplicate — check the Duplicate check tab." : "Approval opens after the video interview is marked as held (Interview tab)."}</p>}
          {reviewable && missing.length > 0 && (
            <p className="mb-4 rounded-2xl bg-[#fff4d6] px-4 py-3 text-sm text-[#7a5600]">
              Before approving, verify in Identity &amp; Verification: <strong>{missing.join(", ")}</strong>.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={!reviewable || missing.length > 0} icon={<CheckCircle2 className="size-4" />} onClick={() => setConfirm("approve")}>Approve and add to Cleaners</Button>
            <Button variant="danger" icon={<XCircle className="size-4" />} onClick={() => setConfirm("reject")}>Reject</Button>
            {app.status === "quiz_failed" && (
              <Button variant="outline" loading={busy === "retake"} onClick={() => run("retake", () => adminAllowRetakeAction(app.id), "Retake allowed — the applicant can take the quiz again")}>Allow one retake</Button>
            )}
          </div>
        </Panel>
      )}
      {canAsk && (
        <Panel title="Request more information">
          <Textarea label="What do you need?" name="info-msg" value={info} onChange={(e) => setInfo(e.target.value)} className="min-h-24" placeholder="e.g. Please upload a clearer photo of your passport." />
          <div className="mt-3 space-y-2">
            <p className="text-sm font-semibold">Items the applicant must update (optional)</p>
            {askable.map((d) => (
              <Checkbox key={d.id} label={d.label} checked={docs.includes(d.id)} onChange={(e) => setDocs((x) => (e.target.checked ? [...x, d.id] : x.filter((y) => y !== d.id)))} />
            ))}
          </div>
          <Button className="mt-4" loading={busy === "info"} onClick={() => run("info", () => adminRequestInfoAction(app.id, info, docs), "Request sent — the applicant has been emailed")}>Send request</Button>
        </Panel>
      )}
      <Panel title="Internal note">
        <Textarea name="app-note" label="Only the team sees this" value={note} onChange={(e) => setNote(e.target.value)} className="min-h-20" />
        <Button className="mt-3" variant="outline" loading={busy === "note"} onClick={() => run("note", async () => { const r = await adminNoteAction(app.id, note); if (r.ok) setNote(""); return r; }, "Note added")}>Add note</Button>
      </Panel>
      <Modal
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm === "approve" ? "Approve this applicant?" : "Reject this application?"}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
            {confirm === "approve" ? (
              <Button loading={busy === "approve"} onClick={() => run("approve", () => adminApproveAction(app.id), "Approved — added to Cleaners and emailed")}>Approve</Button>
            ) : (
              <Button variant="danger" loading={busy === "reject"} onClick={() => run("reject", () => adminRejectAction(app.id, reason), "Rejected — the applicant has been emailed")}>Reject</Button>
            )}
          </>
        }
      >
        {confirm === "approve" ? (
          <p className="text-ink-soft">They&apos;ll be added to your Cleaners list as approved (so you can assign them to bookings) and emailed. Their identity items are verified and the interview was held.</p>
        ) : (
          <Textarea label="Reason (sent to the applicant)" name="reject-reason" value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-24" />
        )}
      </Modal>
    </div>
  );
}

const EVENT_LABEL: Record<string, string> = {
  created: "Application started",
  details_updated: "Details updated",
  document_uploaded: "Document uploaded",
  document_replaced: "Document replaced",
  document_review: "Document reviewed",
  documents_deleted: "Old documents deleted",
  verification_saved: "Verification details submitted",
  verification_review: "Verification decision",
  verification_deleted: "Identity numbers deleted (90 days)",
  sensitive_viewed: "Full number viewed",
  interview_rescheduled: "Interview moved",
  interview_outcome: "Interview outcome",
  quiz_passed: "Quiz passed",
  quiz_failed: "Quiz failed",
  duplicate_flag: "Duplicate warning raised",
  duplicate_decision: "Duplicate warning decided",
  note: "Internal note",
  status: "Status changed",
};

function HistoryTab({ app }: { app: AdminApplication }) {
  return (
    <Panel title="Application history">
      <ol className="space-y-3">
        {[...app.events].reverse().map((e) => {
          const dt = e.detail as Record<string, unknown>;
          const text =
            e.kind === "status" ? `${APP_STATUS_LABEL[dt.from as AppStatus] ?? dt.from} → ${APP_STATUS_LABEL[dt.to as AppStatus] ?? dt.to}${dt.reason ? ` (${dt.reason})` : ""}${dt.message ? ` — “${dt.message}”` : ""}`
            : e.kind === "note" ? String(dt.text ?? "")
            : e.kind.startsWith("quiz") ? `${dt.correct}/${dt.total} correct (${dt.percent}%), pass mark ${dt.passMark}%`
            : e.kind.startsWith("document") ? `${String(dt.docType ?? "")}${dt.fileName ? ` — ${dt.fileName}` : ""}${dt.status ? ` → ${dt.status}` : ""}${dt.note ? ` (“${dt.note}”)` : ""}`
            : e.kind === "verification_review" ? `${dt.item === "ni" ? "NI number" : "Right to work"} → ${String(dt.status ?? "").replace("_", " ")}${dt.checkedOn ? `, checked ${dt.checkedOn}` : ""}${dt.expiry ? `, expires ${dt.expiry}` : ""}${dt.restrictions ? `, restrictions: ${dt.restrictions}` : ""}${dt.note ? ` (“${dt.note}”)` : ""}`
            : e.kind === "sensitive_viewed" ? String(dt.item ?? "")
            : e.kind === "interview_rescheduled" ? `${whenText(String(dt.from))} → ${whenText(String(dt.to))}`
            : e.kind === "interview_outcome" ? `${dt.outcome === "held" ? "Held" : dt.outcome === "no_show" ? "Didn't attend" : "Cancelled"}${dt.note ? ` — ${dt.note}` : ""}`
            : e.kind.startsWith("duplicate") ? `${FLAG_LABEL[dt.kind as DuplicateFlag["kind"]] ?? dt.kind}${dt.decision ? ` → ${dt.decision === "not_duplicate" ? "not a duplicate" : "confirmed"}` : ""}`
            : "";
          return (
            <li key={e.id} className="flex gap-3 text-sm">
              <span className="w-36 shrink-0 text-muted">{formatDateTime(e.createdAt)}</span>
              <span>
                <span className="font-bold">{EVENT_LABEL[e.kind] ?? e.kind}</span> <span className="text-muted">· {e.actorRole === "admin" ? e.actorName : e.actorRole === "applicant" ? "Applicant" : "System"}</span>
                {text && <span className="block text-ink-soft">{text}</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

/* ================================================================ setup: pass mark, documents, questions */

export function ApplicationSetupAdmin() {
  const { error, success } = useToast();
  const [data, setData] = useState<{ docTypes: DocType[]; questions: AdminQuestion[]; passMark: number } | null>(null);
  const [mark, setMark] = useState("75");
  const [editQ, setEditQ] = useState<AdminQuestion | null>(null);
  const [editD, setEditD] = useState<DocType | null>(null);
  const load = useCallback(async () => {
    const r = await adminSetupAction().catch(() => ({ ok: false as const, error: "Please check your connection." }));
    if (!r.ok) return error("Couldn't load", r.error);
    setData(r);
    setMark(String(r.passMark));
  }, [error]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load
    void load();
  }, [load]);
  if (!data) return <Spinner label="Loading" />;
  const active = data.questions.filter((q) => q.active).length;

  return (
    <div className="space-y-5">
      <Panel title="Pass mark">
        <div className="flex flex-wrap items-end gap-3">
          <Input label="Applicants need at least" name="pass-mark" type="number" min={50} max={100} value={mark} onChange={(e) => setMark(e.target.value)} trailing={<span className="text-muted">%</span>} wrapClassName="w-48" />
          <Button onClick={async () => { const r = await adminSetPassMarkAction(Number(mark)); if (!r.ok) return error("Couldn't save", r.error); success("Pass mark saved"); void load(); }}>Save</Button>
        </div>
        <p className="mt-2 text-sm text-muted">Default 75% (15 of 20). Changes apply to quizzes submitted from now on.</p>
      </Panel>

      <InterviewSlotsSetup />

      <Panel title="Documents applicants upload" action={<Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => setEditD({ id: "", name: "", description: "", required: false, active: true, sort: data.docTypes.length + 1 })}>Add document</Button>}>
        <ul className="divide-y divide-line">
          {data.docTypes.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="font-bold">{t.name} {!t.active && <Badge>Hidden</Badge>}</p>
                <p className="text-sm text-muted">{t.description}</p>
              </div>
              <div className="flex items-center gap-3">
                <Badge tone={t.required ? "brand" : "neutral"}>{t.required ? "Required" : "Optional"}</Badge>
                <Button size="sm" variant="soft" onClick={() => setEditD(t)}>Edit</Button>
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title={`Quiz questions (${active} in use)`} action={<Button size="sm" variant="outline" icon={<Plus className="size-4" />} onClick={() => setEditQ({ id: "", topic: "", question: "", options: ["", "", "", ""], correctIndex: 0, active: true, sort: data.questions.length + 1 })}>Add question</Button>}>
        <p className="mb-3 text-sm text-muted">Correct answers are only visible here and on the server — never to applicants. Answer order is shuffled for each applicant.</p>
        <ol className="space-y-2">
          {data.questions.map((q, i) => (
            <li key={q.id} className={cn("rounded-2xl border border-line p-3", !q.active && "opacity-60")}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold">{i + 1}. {q.question} {!q.active && <Badge>Not in use</Badge>}</p>
                  <p className="text-sm text-muted">{q.topic} · Answer: {String.fromCharCode(65 + q.correctIndex)}. {q.options[q.correctIndex]}</p>
                </div>
                <Button size="sm" variant="soft" onClick={() => setEditQ(q)}>Edit</Button>
              </div>
            </li>
          ))}
        </ol>
      </Panel>
      {editQ && <QuestionModal q={editQ} onClose={() => setEditQ(null)} onSaved={() => { setEditQ(null); void load(); }} />}
      {editD && <DocTypeModal d={editD} onClose={() => setEditD(null)} onSaved={() => { setEditD(null); void load(); }} />}
    </div>
  );
}

function QuestionModal({ q, onClose, onSaved }: { q: AdminQuestion; onClose: () => void; onSaved: () => void }) {
  const { error, success } = useToast();
  const [v, setV] = useState(q);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const r = await adminSaveQuestionAction({ ...v, id: v.id || undefined });
    setBusy(false);
    if (!r.ok) return error("Couldn't save", r.error);
    success("Question saved");
    onSaved();
  };
  return (
    <Modal open onClose={onClose} title={q.id ? "Edit question" : "Add question"} size="lg" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        <Input label="Topic" name="q-topic" value={v.topic} onChange={(e) => setV({ ...v, topic: e.target.value })} />
        <Textarea label="Question" name="q-text" value={v.question} onChange={(e) => setV({ ...v, question: e.target.value })} className="min-h-20" />
        {v.options.map((o, n) => (
          <Input key={n} label={`Answer ${String.fromCharCode(65 + n)}`} name={`q-opt-${n}`} value={o} onChange={(e) => setV({ ...v, options: v.options.map((x, m) => (m === n ? e.target.value : x)) })} />
        ))}
        <Select label="Correct answer" name="q-correct" value={String(v.correctIndex)} options={[0, 1, 2, 3].map((n) => ({ value: String(n), label: `Answer ${String.fromCharCode(65 + n)}` }))} onChange={(e) => setV({ ...v, correctIndex: Number(e.target.value) })} />
        <Input label="Order" name="q-sort" type="number" value={String(v.sort)} onChange={(e) => setV({ ...v, sort: Number(e.target.value) || 0 })} />
        <Toggle checked={v.active} onChange={(x: boolean) => setV({ ...v, active: x })} label="Use this question in the quiz" />
      </div>
    </Modal>
  );
}

function DocTypeModal({ d, onClose, onSaved }: { d: DocType; onClose: () => void; onSaved: () => void }) {
  const { error, success } = useToast();
  const [v, setV] = useState(d);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const r = await adminSaveDocTypeAction({ ...v, id: v.id || v.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) });
    setBusy(false);
    if (!r.ok) return error("Couldn't save", r.error);
    success("Document saved");
    onSaved();
  };
  return (
    <Modal open onClose={onClose} title={d.id ? "Edit document" : "Add document"} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        <Input label="Name" name="d-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        <Textarea label="Why we need it (applicants see this)" name="d-desc" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} className="min-h-20" />
        <Input label="Order" name="d-sort" type="number" value={String(v.sort)} onChange={(e) => setV({ ...v, sort: Number(e.target.value) || 0 })} />
        <Toggle checked={v.required} onChange={(x: boolean) => setV({ ...v, required: x })} label="Required" />
        <Toggle checked={v.active} onChange={(x: boolean) => setV({ ...v, active: x })} label="Ask applicants for this document" />
      </div>
    </Modal>
  );
}

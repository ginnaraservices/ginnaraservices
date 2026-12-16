"use client";

import { AlertTriangle, ArrowRight, BadgeCheck, CalendarDays, Camera, CheckCircle2, ChevronLeft, ChevronRight, Clock, ExternalLink, FileText, Hash, IdCard, Loader2, Lock, RefreshCw, ShieldCheck, Upload, UserRound, Video } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/common/Button";
import { Input, Select } from "@/components/common/Field";
import { useToast } from "@/components/common/Toast";
import { Spinner } from "@/components/common/ui";
import { bookInterviewAction, finishUploadAction, interviewSlotsAction, saveVerificationAction, startUploadAction } from "@/lib/actions/applications";
import { cn, formatDate } from "@/lib/utils";
import { docVerify, ID_KINDS, niError, shareCodeError, VERIFY_LABEL, type DocType, type IdKind, type InterviewSlot, type MyApplication, type MyDocument, type VerifyStatus } from "@/types/applications";

/* ================================================================ shared bits */

const TONE: Record<VerifyStatus, string> = {
  not_submitted: "bg-cream-2 text-muted",
  submitted: "bg-sky/40 text-[#22617a]",
  pending: "bg-sun/30 text-[#8a6100]",
  verified: "bg-success/15 text-success",
  rejected: "bg-danger/10 text-danger",
  info_required: "bg-[#fff4d6] text-[#7a5600]",
};
export function VBadge({ s }: { s: VerifyStatus }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold", TONE[s])}>{s === "verified" && <CheckCircle2 className="size-3.5" />}{VERIFY_LABEL[s]}</span>;
}

/** The applicant can still change an item in these states (never once it's being checked or verified) */
const OPEN: VerifyStatus[] = ["not_submitted", "submitted", "rejected", "info_required"];

function Card({ icon, title, tag, status, children, highlight }: { icon: React.ReactNode; title: string; tag: string; status: VerifyStatus; children: React.ReactNode; highlight?: boolean }) {
  return (
    <section className={cn("rounded-3xl border-2 bg-white p-5 sm:p-6", highlight ? "border-[#e8b400]" : "border-line")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 className="flex items-center gap-3 text-lg font-extrabold">
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-brand/10 text-brand">{icon}</span>
          <span>
            {title}
            <span className={cn("ml-2 rounded-full px-2 py-0.5 align-middle text-xs font-bold", tag === "Required" ? "bg-brand/10 text-brand" : "bg-cream-2 text-muted")}>{tag}</span>
          </span>
        </h3>
        <VBadge s={status} />
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

const TeamNote = ({ note }: { note?: string | null }) => (note ? <p className="mt-3 rounded-2xl bg-[#fff4d6] px-4 py-3 text-sm text-[#7a5600]">Note from our team: {note}</p> : null);

/* ---------------- file uploads (private storage, progress, photos shrunk first) ---------------- */

const MAX_PDF = 5 * 1024 * 1024;
const MAX_IMAGE = 10 * 1024 * 1024; // after shrinking (the server checks this too)
const MAX_ORIGINAL = 25 * 1024 * 1024; // the photo as picked
const PHOTO_MIN = 400;

/**
 * Make a phone photo smaller before it uploads (usually 3–5 MB → 300–600 KB), so uploads are fast and storage lasts.
 * Documents: longest side 2000px (still sharp enough to read). Profile pictures: 800px. PDFs are sent unchanged.
 */
async function shrinkImage(file: File, maxSide: number): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#ffffff"; // transparent PNG areas become white, not black
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "document"}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
  } catch {
    return file;
  }
}
async function imageDims(file: File) {
  try {
    const b = await createImageBitmap(file, { imageOrientation: "from-image" });
    const d = { w: b.width, h: b.height };
    b.close();
    return d;
  } catch {
    return null;
  }
}

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const ownUrl = (d: MyDocument) => `/api/pro/documents/${d.id}?v=${encodeURIComponent(d.uploadedAt)}`;

function UploadBox({ type, doc, onUploaded, photo, idKind, label }: { type: DocType; doc?: MyDocument; onUploaded: () => Promise<void>; photo?: boolean; idKind?: IdKind; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [err, setErr] = useState("");
  const [fresh, setFresh] = useState("");
  const [picked, setPicked] = useState<{ file: File; url: string } | null>(null);
  const st = docVerify(doc?.status);
  const locked = !OPEN.includes(st);

  useEffect(() => () => (picked ? URL.revokeObjectURL(picked.url) : undefined), [picked]);

  const choose = async (f: File) => {
    setErr("");
    setFresh("");
    const types = photo ? ["image/jpeg", "image/png"] : ["application/pdf", "image/jpeg", "image/png"];
    if (!types.includes(f.type)) return setErr(photo ? "Please choose a JPG or PNG photo." : "Please choose a PDF, JPG or PNG file.");
    if (f.type === "application/pdf" && f.size > MAX_PDF) return setErr("That PDF is over 5 MB. Please choose a smaller one, or upload a photo of the document instead.");
    if (f.size > MAX_ORIGINAL) return setErr("That file is over 25 MB. Please choose a smaller one.");
    if (photo) {
      const d = await imageDims(f);
      if (!d) return setErr("We couldn't read that photo. Please choose another one.");
      if (d.w < PHOTO_MIN || d.h < PHOTO_MIN) return setErr(`That photo is too small (${d.w} × ${d.h}). Please choose one at least ${PHOTO_MIN} × ${PHOTO_MIN} pixels.`);
      setPicked({ file: f, url: URL.createObjectURL(f) }); // preview before uploading
      return;
    }
    await upload(f);
  };

  const upload = async (original: File) => {
    setErr("");
    setProgress(0);
    setPreparing(true);
    const file = await shrinkImage(original, photo ? 800 : 2000);
    setPreparing(false);
    if (file.size > MAX_IMAGE) {
      setProgress(null);
      return setErr("That file is too large to upload (over 10 MB even after making it smaller). Please choose a smaller one.");
    }
    const start = await startUploadAction(type.id, file.name, file.size, file.type).catch(() => ({ ok: false as const, error: "Please check your connection and try again." }));
    if (!start.ok) {
      setProgress(null);
      return setErr(start.error);
    }
    const put = await new Promise<boolean>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", start.signedUrl);
      xhr.setRequestHeader("x-upsert", "false");
      xhr.setRequestHeader("content-type", file.type);
      xhr.setRequestHeader("cache-control", "max-age=3600");
      const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
      if (key) xhr.setRequestHeader("apikey", key);
      xhr.upload.onprogress = (e) => e.lengthComputable && setProgress(Math.round((e.loaded / e.total) * 95));
      xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300);
      xhr.onerror = () => resolve(false);
      xhr.send(file);
    });
    if (!put) {
      setProgress(null);
      return setErr("The upload didn't finish. Please try again.");
    }
    setProgress(97);
    const done = await finishUploadAction(type.id, start.path, file.name, idKind).catch(() => ({ ok: false as const, error: "Please check your connection and try again." }));
    setProgress(null);
    if (!done.ok) return setErr(done.error);
    setPicked(null);
    setFresh(original.name);
    await onUploaded();
  };

  const isImage = doc && doc.fileName.match(/\.(jpe?g|png)$/i);
  return (
    <div>
      {picked ? (
        <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-cream/60 p-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={picked.url} alt="Your new profile picture" className="size-28 rounded-2xl object-cover ring-2 ring-white" />
          <div className="space-y-2">
            <p className="text-sm font-semibold">{picked.file.name}</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" loading={progress !== null} icon={<Upload className="size-4" />} onClick={() => upload(picked.file)}>
                Use this photo
              </Button>
              <Button size="sm" variant="ghost" disabled={progress !== null} onClick={() => setPicked(null)}>
                Choose another
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-4">
          {doc && isImage && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={ownUrl(doc)} alt={photo ? "Your profile picture" : `Your ${type.name.toLowerCase()}`} className={cn("rounded-2xl bg-cream object-cover ring-1 ring-line", photo ? "size-28" : "h-28 w-40")} />
          )}
          {doc && !isImage && (
            <a href={ownUrl(doc)} target="_blank" rel="noopener noreferrer" className="grid h-28 w-40 place-items-center rounded-2xl bg-cream text-sm font-semibold text-brand ring-1 ring-line hover:bg-cream-2">
              <span className="text-center"><FileText className="mx-auto size-7" />Open PDF</span>
            </a>
          )}
          <div className="min-w-0 flex-1 space-y-2">
            {doc ? (
              <p className="text-sm">
                <span className="font-semibold break-all">{doc.fileName}</span> <span className="text-muted">· {kb(doc.sizeBytes)}</span>
              </p>
            ) : (
              <p className="text-sm text-muted">{photo ? "JPG or PNG, at least 400 × 400 pixels. You'll see a preview first." : "PDF, JPG or PNG. Photos are made smaller automatically; PDFs up to 5 MB."}</p>
            )}
            {!locked && (
              <Button size="sm" variant={doc ? "outline" : "primary"} icon={doc ? <RefreshCw className="size-4" /> : photo ? <Camera className="size-4" /> : <Upload className="size-4" />} disabled={progress !== null} onClick={() => input.current?.click()}>
                {doc ? "Replace" : (label ?? "Upload")}
              </Button>
            )}
            {locked && <p className="flex items-center gap-1 text-xs text-muted"><Lock className="size-3.5" /> {st === "verified" ? "Verified — no changes needed." : "Being checked by our team."}</p>}
          </div>
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept={photo ? "image/jpeg,image/png,.jpg,.jpeg,.png" : "application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"}
        className="hidden"
        aria-label={`Upload ${type.name}`}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void choose(f);
        }}
      />
      {progress !== null && (
        <div className="mt-3" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label={`Uploading ${type.name}`}>
          <div className="h-2 overflow-hidden rounded-full bg-cream-2">
            <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${progress}%` }} />
          </div>
          <p className="mt-1 flex items-center gap-1 text-xs text-muted">
            <Loader2 className="size-3 animate-spin" /> {preparing ? "Preparing your file…" : progress < 95 ? `Uploading… ${progress}%` : "Checking your file…"}
          </p>
        </div>
      )}
      {fresh && progress === null && <p className="mt-2 flex items-center gap-1 text-sm font-semibold text-success"><CheckCircle2 className="size-4" /> {fresh} uploaded</p>}
      {err && <p role="alert" className="mt-2 text-sm font-medium text-danger">{err}</p>}
      <TeamNote note={doc && (st === "rejected" || st === "info_required") ? doc.adminNote : null} />
    </div>
  );
}

/* ================================================================ Identity & Verification step */

export function VerificationStep({ app, onChange }: { app: MyApplication; onChange: () => Promise<void> }) {
  const { success } = useToast();
  const v = app.verification;
  const doc = (id: string) => app.documents.find((d) => d.docType === id);
  const type = (id: string) => app.docTypes.find((t) => t.id === id);
  const idDoc = doc("identity");
  const dbsDoc = doc("dbs");
  const [ni, setNi] = useState("");
  const [niTouched, setNiTouched] = useState(false);
  const [route, setRoute] = useState<"share_code" | "british_irish" | "">(v.rtw.route ?? "");
  const [code, setCode] = useState("");
  const [codeTouched, setCodeTouched] = useState(false);
  const [idKind, setIdKind] = useState<IdKind>(idDoc?.meta.idKind ?? "passport");
  const [dbsDate, setDbsDate] = useState(dbsDoc?.meta.issueDate ?? "");
  const [dbsNo, setDbsNo] = useState(dbsDoc?.meta.certificateNumber ?? "");
  const [busy, setBusy] = useState<"" | "save" | "submit">("");
  const [err, setErr] = useState("");
  const info = app.status === "more_information_required";
  const asked = (k: string) => app.infoItems.includes(k);
  const niOpen = OPEN.includes(v.ni.status);
  const rtwOpen = OPEN.includes(v.rtw.status);
  const extras = app.docTypes.filter((t) => !["identity", "dbs", "profile_photo"].includes(t.id));
  const dob = app.details?.dob;
  const [today] = useState(() => new Date().toISOString().slice(0, 10));

  const niMsg = ni.trim() && (niTouched || ni.replace(/\s/g, "").length >= 9) ? niError(ni) : null;
  const codeMsg = code.trim() && (codeTouched || code.replace(/\s/g, "").length >= 9) ? shareCodeError(code) : null;

  const save = async (submit: boolean) => {
    setErr("");
    if (ni.trim() && niError(ni)) return setErr(niError(ni)!);
    if (route === "share_code" && code.trim() && shareCodeError(code)) return setErr(shareCodeError(code)!);
    setBusy(submit ? "submit" : "save");
    const r = await saveVerificationAction(
      {
        ni: niOpen && ni.trim() ? ni : undefined,
        rtwRoute: rtwOpen && route ? route : undefined,
        shareCode: rtwOpen && route === "share_code" && code.trim() ? code : undefined,
        idKind: idDoc ? idKind : undefined,
        dbsIssueDate: dbsDoc && dbsDate ? dbsDate : undefined,
        dbsNumber: dbsDoc && dbsNo ? dbsNo : undefined,
      },
      submit,
    ).catch(() => ({ ok: false as const, error: "Please check your connection and try again." }));
    setBusy("");
    if (!r.ok) return setErr(r.error);
    setNi("");
    setCode("");
    success(submit ? (info ? "Sent back for review" : "Verification submitted") : "Saved", submit ? (info ? "Thanks — our team will check it again." : "Next, choose a time for your video interview.") : "Your details are saved. You can come back and finish later.");
    await onChange();
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="flex items-center gap-2 text-2xl font-extrabold"><ShieldCheck className="size-6 text-success" /> Identity &amp; Verification</h2>
        <p className="mt-1 text-ink-soft">Well done on passing the assessment. To keep our customers safe, we check every cleaner&apos;s identity and right to work in the UK. Your details are encrypted and only seen by the Ginnara team. Submitting something doesn&apos;t mean it&apos;s verified — our team checks each item and you&apos;ll see the status here.</p>
      </div>
      {info && (
        <div className="rounded-3xl bg-[#fff4d6] p-5 ring-2 ring-[#e8b400]/40" role="status">
          <p className="flex items-center gap-2 font-extrabold"><AlertTriangle className="size-5 text-[#b38600]" /> We need a little more information</p>
          <p className="mt-1 whitespace-pre-line text-sm">{app.infoRequest}</p>
          <p className="mt-2 text-sm">Update the items marked below, then press <strong>Send back for review</strong>.</p>
        </div>
      )}

      {/* 1. National Insurance number */}
      <Card icon={<Hash className="size-5" />} title="National Insurance number" tag="Required" status={v.ni.status} highlight={asked("ni")}>
        {v.ni.masked && <p className="mb-3 text-sm">Saved: <span className="font-mono font-bold tracking-wider">{v.ni.masked}</span></p>}
        {niOpen && (
          <Input
            label={v.ni.masked ? "Change your National Insurance number" : "National Insurance number"}
            name="ni-number"
            placeholder="Enter your National Insurance Number"
            autoComplete="off"
            spellCheck={false}
            value={ni}
            maxLength={16}
            onChange={(e) => setNi(e.target.value.toUpperCase())}
            onBlur={() => setNiTouched(true)}
            error={niMsg ?? undefined}
            hint="Find it on your payslip, P60, or in your HMRC app. It looks like AB 12 34 56 C."
          />
        )}
        <TeamNote note={v.ni.note} />
      </Card>

      {/* 2. Right to work */}
      <Card icon={<BadgeCheck className="size-5" />} title="Right to work in the UK" tag="Required" status={v.rtw.status} highlight={asked("rtw")}>
        {rtwOpen ? (
          <div className="space-y-4">
            <div role="radiogroup" aria-label="How you can prove your right to work" className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["share_code", "I have a share code", "Visa, EU Settlement Scheme, BRP or eVisa"],
                  ["british_irish", "I'm a British or Irish citizen", "We'll check your passport instead"],
                ] as const
              ).map(([val, title, sub]) => (
                <label key={val} className={cn("flex cursor-pointer gap-3 rounded-2xl border-2 p-3 transition focus-within:ring-2 focus-within:ring-brand", route === val ? "border-brand bg-brand/5" : "border-line hover:border-ink/40")}>
                  <input type="radio" name="rtw-route" aria-label={title} className="mt-1 size-4 accent-[var(--color-brand,#e85d2a)]" checked={route === val} onChange={() => setRoute(val)} />
                  <span>
                    <span className="block font-bold">{title}</span>
                    <span className="text-sm text-muted">{sub}</span>
                  </span>
                </label>
              ))}
            </div>
            {route === "share_code" && (
              <>
                {v.rtw.masked && <p className="text-sm">Saved: <span className="font-mono font-bold tracking-wider">{v.rtw.masked}</span></p>}
                <Input
                  label={v.rtw.masked ? "Change your share code" : "Share code"}
                  name="share-code"
                  placeholder="Enter your Right to Work Share Code"
                  autoComplete="off"
                  spellCheck={false}
                  value={code}
                  maxLength={14}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  onBlur={() => setCodeTouched(true)}
                  error={codeMsg ?? undefined}
                  hint="9 characters starting with W, e.g. W12 345 678. Share codes last 90 days."
                />
                <div className="rounded-2xl bg-cream/60 p-4 text-sm">
                  <p className="font-bold">How to get your share code</p>
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-ink-soft">
                    <li>Go to <a href="https://www.gov.uk/prove-right-to-work" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-brand underline">gov.uk/prove-right-to-work <ExternalLink className="size-3" /></a>.</li>
                    <li>Sign in with your UKVI account, or your BRP / passport details.</li>
                    <li>Choose to share your right to work with an employer, and copy the code it shows you.</li>
                  </ol>
                  <p className="mt-2 text-ink-soft">We use your date of birth{dob ? <> (<strong>{formatDate(dob)}</strong>)</> : null} with the code to do the official check.</p>
                </div>
              </>
            )}
            {route === "british_irish" && <p className="rounded-2xl bg-cream/60 p-4 text-sm text-ink-soft">British and Irish citizens don&apos;t get share codes. Please upload your <strong>British or Irish passport</strong> in the Passport section below — we&apos;ll use it to check your right to work.</p>}
          </div>
        ) : (
          <p className="text-sm">{v.rtw.route === "british_irish" ? "British or Irish citizen — checked with your passport." : v.rtw.masked ? <>Share code <span className="font-mono font-bold">{v.rtw.masked}</span></> : "Share code submitted."}</p>
        )}
        <TeamNote note={v.rtw.note} />
      </Card>

      {/* 3. DBS certificate */}
      {type("dbs") && (
        <Card icon={<ShieldCheck className="size-5" />} title="DBS certificate" tag={type("dbs")!.required ? "Required" : "Optional"} status={docVerify(dbsDoc?.status)} highlight={asked("dbs")}>
          {type("dbs")!.required ? (
            <p className="mb-3 text-sm text-ink-soft">
              Upload your DBS certificate — Basic, Standard or Enhanced are all accepted. Don&apos;t have one? You can apply for a Basic DBS check yourself at{" "}
              <a href="https://www.gov.uk/request-copy-criminal-record" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-brand underline">
                gov.uk <ExternalLink className="size-3" />
              </a>{" "}
              (it usually arrives within 2 weeks). Your progress is saved, so you can come back and add it when it arrives.
            </p>
          ) : (
            <p className="mb-3 text-sm text-ink-soft">If you already have a DBS certificate (Basic, Standard or Enhanced), add it here. Not everyone has one — you can still apply without it.</p>
          )}
          <UploadBox type={type("dbs")!} doc={dbsDoc} onUploaded={onChange} />
          {dbsDoc && OPEN.includes(docVerify(dbsDoc.status)) && (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Input label="Issue date" optional name="dbs-date" type="date" max={today} value={dbsDate} onChange={(e) => setDbsDate(e.target.value)} />
              <Input label="Certificate number" optional name="dbs-number" inputMode="numeric" placeholder="12 digits" value={dbsNo} maxLength={16} onChange={(e) => setDbsNo(e.target.value)} />
            </div>
          )}
        </Card>
      )}

      {/* 4. Passport (or another photo ID) */}
      {type("identity") && (
        <Card icon={<IdCard className="size-5" />} title={idKind === "passport" ? "Passport" : ID_KINDS[idKind]} tag="Required" status={docVerify(idDoc?.status)} highlight={asked("identity")}>
          <p className="mb-3 text-sm text-ink-soft">Upload the photo page — the page with your photo, name and date of birth. Make sure all four corners are visible and nothing is covered.</p>
          {OPEN.includes(docVerify(idDoc?.status)) && (
            <Select
              label="Your photo ID"
              name="id-kind"
              value={idKind}
              wrapClassName="mb-4 max-w-sm"
              options={Object.entries(ID_KINDS).map(([value, label]) => ({ value, label: value === "passport" ? label : `${label} — I don't have a passport` }))}
              onChange={(e) => setIdKind(e.target.value as IdKind)}
            />
          )}
          <UploadBox type={type("identity")!} doc={idDoc} onUploaded={onChange} idKind={idKind} label={`Upload ${idKind === "passport" ? "passport" : "photo ID"}`} />
        </Card>
      )}

      {/* 5. Profile picture */}
      {type("profile_photo") && (
        <Card icon={<UserRound className="size-5" />} title="Profile picture" tag="Required" status={docVerify(doc("profile_photo")?.status)} highlight={asked("profile_photo")}>
          <p className="mb-3 text-sm text-ink-soft">A clear, friendly photo of your face, on your own, with good light. Customers see it once you&apos;re approved.</p>
          <UploadBox type={type("profile_photo")!} doc={doc("profile_photo")} onUploaded={onChange} photo label="Choose photo" />
        </Card>
      )}

      {/* Anything else the team switched on in setup */}
      {extras.map((t) => (
        <Card key={t.id} icon={<FileText className="size-5" />} title={t.name} tag={t.required ? "Required" : "Optional"} status={docVerify(doc(t.id)?.status)} highlight={asked(t.id)}>
          <p className="mb-3 text-sm text-ink-soft">{t.description}</p>
          <UploadBox type={t} doc={doc(t.id)} onUploaded={onChange} />
        </Card>
      ))}

      {err && <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">{err}</p>}
      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-5">
        <Button variant="ghost" loading={busy === "save"} disabled={!!busy} onClick={() => save(false)}>
          Save for later
        </Button>
        <Button loading={busy === "submit"} disabled={!!busy} onClick={() => save(true)} iconRight={<ArrowRight className="size-4" />}>
          {info ? "Send back for review" : "Save and continue"}
        </Button>
      </div>
    </div>
  );
}

/* ================================================================ Video interview */

const LONDON = "Europe/London";
const dayOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: LONDON, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const timeOf = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
export const whenText = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function SlotCalendar({ slots, value, onChange }: { slots: InterviewSlot[]; value: string; onChange: (day: string) => void }) {
  const days = new Set(slots.map((s) => dayOf(s.startsAt)));
  const first = [...days].sort()[0] ?? dayOf(new Date().toISOString());
  const [cursor, setCursor] = useState(() => first.slice(0, 7));
  const [y, m] = cursor.split("-").map(Number);
  const count = new Date(y, m, 0).getDate();
  const offset = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const cells: (string | null)[] = [...Array(offset).fill(null), ...Array.from({ length: count }, (_, i) => `${cursor}-${String(i + 1).padStart(2, "0")}`)];
  const months = [...new Set([...days].map((d) => d.slice(0, 7)))].sort();
  const move = (n: number) => {
    const d = new Date(y, m - 1 + n, 1);
    setCursor(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  };
  return (
    <div className="rounded-3xl border border-line bg-white p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between">
        <button type="button" aria-label="Previous month" disabled={cursor <= (months[0] ?? cursor)} onClick={() => move(-1)} className="grid size-10 place-items-center rounded-full hover:bg-cream disabled:opacity-30">
          <ChevronLeft className="size-5" />
        </button>
        <p className="font-display text-lg font-extrabold">{new Date(y, m - 1, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</p>
        <button type="button" aria-label="Next month" disabled={cursor >= (months[months.length - 1] ?? cursor)} onClick={() => move(1)} className="grid size-10 place-items-center rounded-full hover:bg-cream disabled:opacity-30">
          <ChevronRight className="size-5" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-muted">
        {WEEKDAYS.map((d) => (
          <span key={d} className="py-1">{d}</span>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {cells.map((iso, i) => {
          if (!iso) return <span key={`e${i}`} />;
          const free = days.has(iso);
          return (
            <button
              key={iso}
              type="button"
              disabled={!free}
              onClick={() => onChange(iso)}
              aria-pressed={value === iso}
              aria-label={`${formatDate(iso)}${free ? ", times available" : ", no times"}`}
              className={cn("aspect-square rounded-2xl text-sm font-semibold transition", value === iso ? "bg-brand text-white" : free ? "bg-brand/10 text-brand-dark hover:bg-brand/20" : "text-muted/50")}
            >
              {Number(iso.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function InterviewStep({ app, onChange }: { app: MyApplication; onChange: () => Promise<void> }) {
  const { success } = useToast();
  const iv = app.interview;
  const [slots, setSlots] = useState<InterviewSlot[] | null>(null);
  const [day, setDay] = useState("");
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [changing, setChanging] = useState(false);
  const booked = app.status === "interview_booked" && iv.slot;
  const choosing = !booked || changing;

  const loadSlots = useCallback(async () => {
    const r = await interviewSlotsAction().catch(() => ({ ok: false as const, error: "Please check your connection." }));
    if (!r.ok) return setErr(r.error);
    setSlots(r.slots);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load the free times when choosing
    if (choosing) void loadSlots();
  }, [choosing, loadSlots]);

  const book = async () => {
    setErr("");
    setBusy(true);
    const r = await bookInterviewAction(pick).catch(() => ({ ok: false as const, error: "Please check your connection and try again." }));
    setBusy(false);
    if (!r.ok) {
      setErr(r.error);
      setPick("");
      return void loadSlots();
    }
    success(changing ? "Interview moved" : "Interview booked", whenText(r.slot.startsAt));
    setChanging(false);
    await onChange();
  };

  if (!choosing && iv.slot)
    return (
      <div className="space-y-5">
        <div className="rounded-3xl bg-success/10 p-6 ring-2 ring-success/30 sm:p-8" role="status">
          <Video className="size-10 text-success" />
          <h2 className="mt-3 text-2xl font-extrabold">Your video interview is booked</h2>
          <p className="mt-2 text-lg font-bold">{whenText(iv.slot.startsAt)} <span className="text-base font-semibold text-muted">(UK time) · about {iv.slot.minutes} minutes</span></p>
          {iv.meetLink ? (
            <a href={iv.meetLink} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-2 rounded-full bg-success px-5 py-3 font-bold text-white hover:opacity-90">
              <Video className="size-5" /> Join the video call
            </a>
          ) : (
            <p className="mt-3 text-ink-soft">We&apos;ll email you the video call link before your interview.</p>
          )}
          <ul className="mt-5 list-disc space-y-1 pl-5 text-sm text-ink-soft">
            <li>Join from a quiet place with your camera on.</li>
            <li>Have your photo ID with you.</li>
            <li>We&apos;ve emailed you the details, and we&apos;ll remind you the day before.</li>
          </ul>
          {iv.canReschedule ? (
            <Button className="mt-5" variant="outline" icon={<CalendarDays className="size-4" />} onClick={() => setChanging(true)}>
              Change time (once)
            </Button>
          ) : (
            <p className="mt-4 text-sm text-muted">Need to change it? Please contact us.</p>
          )}
        </div>
      </div>
    );

  const daySlots = (slots ?? []).filter((s) => dayOf(s.startsAt) === day);
  return (
    <div className="space-y-5">
      <div>
        <h2 className="flex items-center gap-2 text-2xl font-extrabold"><Video className="size-6 text-brand" /> Book your video interview</h2>
        <p className="mt-1 text-ink-soft">Thanks for sending your documents. The last step is a short online interview (about 20–30 minutes) with our team. Choose a day, then a time. Times are UK time.</p>
      </div>
      {!slots ? (
        <Spinner label="Loading available times" />
      ) : !slots.length ? (
        <div className="rounded-3xl bg-cream/60 p-6 text-center">
          <Clock className="mx-auto size-8 text-brand" />
          <p className="mt-2 font-bold">No interview times are free right now</p>
          <p className="mt-1 text-sm text-ink-soft">Our team adds new times every week. Please check back soon — we&apos;ll keep your application safe.</p>
          <Button className="mt-4" size="sm" variant="outline" icon={<RefreshCw className="size-4" />} onClick={loadSlots}>
            Check again
          </Button>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-[1fr_1fr]">
          <SlotCalendar slots={slots} value={day} onChange={(d) => { setDay(d); setPick(""); }} />
          <div className="rounded-3xl border border-line bg-white p-4 sm:p-5">
            <p className="font-bold">{day ? formatDate(day) : "Choose a day"}</p>
            {day ? (
              <div className="mt-3 grid grid-cols-3 gap-2">
                {daySlots.map((s) => (
                  <button key={s.id} type="button" onClick={() => setPick(s.id)} aria-pressed={pick === s.id} className={cn("rounded-2xl border-2 px-2 py-2.5 text-sm font-bold transition", pick === s.id ? "border-brand bg-brand text-white" : "border-line hover:border-brand")}>
                    {timeOf(s.startsAt)}
                  </button>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-sm text-muted">Days with free times are highlighted.</p>
            )}
            {pick && (
              <Button className="mt-5 w-full" loading={busy} onClick={book} icon={<CheckCircle2 className="size-4" />}>
                {changing ? "Move my interview" : "Book this time"}
              </Button>
            )}
            {changing && (
              <Button className="mt-2 w-full" variant="ghost" onClick={() => setChanging(false)}>
                Keep my current time
              </Button>
            )}
          </div>
        </div>
      )}
      {err && <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">{err}</p>}
    </div>
  );
}

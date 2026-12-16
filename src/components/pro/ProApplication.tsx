"use client";

import { AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, ClipboardCheck, Clock, LogOut, Mail, ShieldCheck, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, LinkButton } from "@/components/common/Button";
import { Checkbox, FieldWrap, Input, Select, Textarea } from "@/components/common/Field";
import { Honeypot } from "@/components/common/Honeypot";
import { Spinner } from "@/components/common/ui";
import { ChipMulti } from "@/components/pro/ProForms";
import { InterviewStep, VerificationStep } from "@/components/pro/ProVerification";
import { useActiveServices } from "@/hooks/useStore";
import { applicantCodeAction, myApplicationAction, saveDetailsAction, startQuizAction, submitQuizAction } from "@/lib/actions/applications";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { EXPERIENCE, ID_TYPES, WEEK, WORK_HOURS, type ApplicantDetails, type AppStatus, type DocType, type IdType, type MyApplication, type QuizResult } from "@/types/applications";

type Loaded = { signedIn: boolean; wrongAccount?: boolean; email?: string; app: MyApplication | null; docTypes: DocType[] };
type Step = "details" | "quiz" | "verification" | "interview";

/** Which step each status belongs to. Old-flow statuses are still mapped so nothing gets stuck. */
const STEP_OF: Partial<Record<AppStatus, Step>> = {
  draft: "details",
  details_completed: "quiz",
  quiz_pending: "quiz",
  documents_pending: "verification",
  documents_completed: "verification",
  more_information_required: "verification",
  interview_pending: "interview",
  interview_booked: "interview",
};

/**
 * Become a Pro: sign in with an email code → personal details → quiz → (only if passed) Identity & Verification
 * → book a video interview → the team decides. Every decision is made on the server.
 */
export function ProApplication() {
  const [state, setState] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState("");
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    const r = await myApplicationAction().catch(() => ({ ok: false as const, error: "Please check your connection and refresh the page." }));
    if (!r.ok) return setLoadError(r.error);
    setLoadError("");
    setState(r);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load of the server state
    void load();
  }, [load]);

  // Each new step starts at the top of the page (otherwise you land at the footer after the long details form)
  const view = !state?.app ? "start" : editing ? "edit" : state.app.status;
  const lastView = useRef(view);
  useEffect(() => {
    if (lastView.current !== view) window.scrollTo({ top: 0, behavior: "instant" });
    lastView.current = view;
  }, [view]);

  if (loadError) return <Shell><p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-danger">{loadError}</p></Shell>;
  if (!state) return <Shell><div className="py-20"><Spinner label="Loading your application" /></div></Shell>;
  if (!state.signedIn) return <Shell intro><SignIn onDone={load} /></Shell>;
  if (state.wrongAccount) return <Shell><WrongAccount email={state.email} /></Shell>;

  const app = state.app;
  const status = app?.status;
  const step: Step = !app || editing ? "details" : (STEP_OF[status!] ?? "interview");
  const final = !editing && !!status && !STEP_OF[status];

  return (
    <Shell email={state.email}>
      {!final && <Stepper step={step} status={status} />}
      <div className="mt-8">
        {final ? (
          <Outcome app={app!} />
        ) : step === "details" ? (
          <DetailsStep app={app} onSaved={async () => { setEditing(false); await load(); }} onCancel={app ? () => setEditing(false) : undefined} />
        ) : step === "quiz" ? (
          status === "details_completed" ? <QuizStart onEdit={() => setEditing(true)} onStarted={load} /> : <QuizStep app={app!} onChange={load} />
        ) : step === "verification" ? (
          <VerificationStep app={app!} onChange={load} />
        ) : (
          <InterviewStep app={app!} onChange={load} />
        )}
      </div>
    </Shell>
  );
}

/* ---------------------------------------------------------------- layout */

function Shell({ children, email, intro }: { children: React.ReactNode; email?: string; intro?: boolean }) {
  const out = async () => {
    await supabaseBrowser().auth.signOut();
    window.location.reload();
  };
  return (
    <div className="container-site max-w-3xl py-10 lg:py-14">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-bold tracking-wide text-brand uppercase">Become a Pro</p>
          <h1 className="mt-1 text-3xl font-extrabold sm:text-4xl">Apply to clean with Ginnara</h1>
        </div>
        {email && (
          <Button size="sm" variant="ghost" icon={<LogOut className="size-4" />} onClick={out}>
            Sign out
          </Button>
        )}
      </div>
      {intro && <p className="mt-3 text-ink-soft">Four steps: your details, a 20-question professional assessment, your identity documents, and a short video interview. You can stop and continue later — your progress is saved.</p>}
      {email && <p className="mt-2 text-sm text-muted">Signed in as {email}</p>}
      <div className="mt-6">{children}</div>
    </div>
  );
}

function Stepper({ step, status }: { step: Step; status?: AppStatus }) {
  const steps: { key: Step; label: string }[] = [
    { key: "details", label: "Details" },
    { key: "quiz", label: "Quiz" },
    { key: "verification", label: "Verification" },
    { key: "interview", label: "Interview" },
  ];
  const at = steps.findIndex((s) => s.key === step);
  const done = (i: number) => i < at || (i === 0 && !!status && status !== "draft") || (i === 3 && status === "interview_booked");
  return (
    <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Application steps">
      {steps.map((s, i) => (
        <li key={s.key} aria-current={i === at ? "step" : undefined} className={cn("rounded-2xl border-2 px-3 py-3 text-sm transition", i === at ? "border-brand bg-brand/5" : "border-line bg-white")}>
          <span className={cn("mr-2 inline-grid size-6 place-items-center rounded-full text-xs font-bold", done(i) && i !== at ? "bg-success text-white" : i === at ? "bg-brand text-white" : "bg-cream-2 text-muted")}>{done(i) && i !== at ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}</span>
          <span className="font-bold">{s.label}</span>
        </li>
      ))}
    </ol>
  );
}

/* ---------------------------------------------------------------- sign in (email code, no phone OTP) */

function SignIn({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [hp, setHp] = useState("");

  const send = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setErr("");
    setBusy(true);
    const r = await applicantCodeAction(email, hp).catch(() => ({ ok: false as const, error: "Please check your connection and try again." }));
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setSent(true);
  };
  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    const { error } = await supabaseBrowser().auth.verifyOtp({ email: email.trim().toLowerCase(), token: code.replace(/\s/g, ""), type: "email" });
    setBusy(false);
    if (error) return setErr("That code isn't right or has expired. Check the email or send a new code.");
    onDone();
  };

  return (
    <div className="rounded-3xl border border-line bg-white p-6 sm:p-8">
      <h2 className="text-xl font-extrabold">{sent ? "Check your email" : "Start or continue your application"}</h2>
      <p className="mt-1 text-ink-soft">{sent ? `We sent a sign-in code to ${email}. Enter it below.` : "Enter your email. We'll send you a code — no password needed. Use the same email to come back later."}</p>
      {!sent ? (
        <form onSubmit={send} className="mt-5 space-y-4">
          <Honeypot value={hp} onChange={setHp} />
          <Input label="Email address" type="email" name="apply-email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} leading={<Mail className="size-4" />} />
          <Button type="submit" loading={busy} className="w-full" iconRight={<ArrowRight className="size-4" />}>
            Send my code
          </Button>
        </form>
      ) : (
        <form onSubmit={verify} className="mt-5 space-y-4">
          <Input label="Code from the email" name="apply-code" inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} maxLength={10} />
          <Button type="submit" loading={busy} className="w-full">
            Continue
          </Button>
          <div className="flex justify-between text-sm">
            <button type="button" className="font-semibold text-brand hover:underline" onClick={() => { setSent(false); setCode(""); }}>
              Use a different email
            </button>
            <button type="button" className="font-semibold text-brand hover:underline" onClick={() => send()} disabled={busy}>
              Send a new code
            </button>
          </div>
        </form>
      )}
      {err && <p role="alert" className="mt-4 rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">{err}</p>}
    </div>
  );
}

function WrongAccount({ email }: { email?: string }) {
  return (
    <div className="rounded-3xl border border-line bg-white p-6 sm:p-8">
      <h2 className="text-xl font-extrabold">You&apos;re signed in with a customer or staff account</h2>
      <p className="mt-2 text-ink-soft">{email} can&apos;t be used to apply. Please sign out and apply with a different email address.</p>
      <Button
        className="mt-5"
        icon={<LogOut className="size-4" />}
        onClick={async () => {
          await supabaseBrowser().auth.signOut();
          window.location.reload();
        }}
      >
        Sign out
      </Button>
    </div>
  );
}

/* ---------------------------------------------------------------- step 1: details */

/** Age on today's date from a yyyy-mm-dd birthday (birthday not reached yet this year = one year younger) */
function ageOn(dob: string) {
  const [y, m, d] = dob.split("-").map(Number);
  const now = new Date();
  return now.getFullYear() - y - (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d) ? 1 : 0);
}
/** Shown as soon as a date is picked; the server checks the same rule again */
function dobError(dob: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return undefined;
  const age = ageOn(dob);
  if (age < 0 || dob.slice(0, 4) < "1920") return "Please enter a real date of birth.";
  if (age < 18) return `You must be at least 18 years old to apply. This date makes you ${age}.`;
  return undefined;
}

/** Where to find the number on each kind of ID */
const ID_HINT: Record<IdType, string> = {
  passport: "The passport number on your photo page, usually 9 characters, top right.",
  driving_licence: "The 16-character driving licence number (item 5 on the front of the card).",
  national_id: "The document or card number printed on your ID card.",
};

const empty = (): ApplicantDetails & { idNumber: string } => ({ firstName: "", lastName: "", dob: "", phone: "", street: "", city: "London", postcode: "", experience: "", previousWork: "", services: [], areas: "", availability: ["Mon", "Tue", "Wed", "Thu", "Fri"], hours: [], intro: "", photo: "", idType: "passport", idNumber: "" });

function DetailsStep({ app, onSaved, onCancel }: { app: MyApplication | null; onSaved: () => void; onCancel?: () => void }) {
  const services = useActiveServices().filter((s) => s.kind === "cleaning");
  const [v, setV] = useState(() => ({ ...empty(), ...(app?.details ?? {}), idNumber: "" }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [held, setHeld] = useState("");
  const [consent, setConsent] = useState(!!app);
  const set = <K extends keyof typeof v>(k: K, value: (typeof v)[K]) => setV((x) => ({ ...x, [k]: value }));
  const [maxDob] = useState(() => new Date(Date.now() - 18 * 365.25 * 86400000).toISOString().slice(0, 10));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    if (!v.dob || dobError(v.dob)) return setErr(dobError(v.dob) ?? "Please enter your date of birth.");
    if (!consent) return setErr("Please confirm the declaration at the bottom.");
    setBusy(true);
    const r = await saveDetailsAction({ ...v, availability: v.availability as (typeof WEEK)[number][] }).catch(() => ({ ok: false as const, error: "Please check your connection and try again." }));
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    if (r.held) return setHeld(r.message ?? "");
    onSaved();
  };

  if (held)
    return (
      <Notice tone="warn" title="We need to check your application" text={held}>
        <Button className="mt-4" onClick={onSaved}>OK</Button>
      </Notice>
    );

  return (
    <form onSubmit={submit} className="space-y-8" noValidate>
      <Section title="About you">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="First name *" name="firstName" autoComplete="given-name" value={v.firstName} onChange={(e) => set("firstName", e.target.value)} required />
          <Input label="Last name *" name="lastName" autoComplete="family-name" value={v.lastName} onChange={(e) => set("lastName", e.target.value)} required />
          <Input label="Date of birth *" name="dob" type="date" min="1920-01-01" max={maxDob} value={v.dob} onChange={(e) => set("dob", e.target.value)} error={dobError(v.dob)} hint="You must be 18 or over." required />
          <Input label="Phone number *" name="phone" type="tel" autoComplete="tel" value={v.phone} onChange={(e) => set("phone", e.target.value)} hint="So our team can contact you. No verification code." required />
        </div>
      </Section>

      <Section title="Your address">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Address *" name="street" autoComplete="street-address" wrapClassName="sm:col-span-2" value={v.street} onChange={(e) => set("street", e.target.value)} required />
          <Input label="City *" name="city" autoComplete="address-level2" value={v.city} onChange={(e) => set("city", e.target.value)} required />
          <Input label="Postcode *" name="postcode" autoComplete="postal-code" value={v.postcode} onChange={(e) => set("postcode", e.target.value.toUpperCase())} required />
        </div>
      </Section>

      <Section title="Your experience">
        <div className="grid gap-4">
          <Select label="Cleaning experience *" name="experience" value={v.experience} placeholder="Choose" options={EXPERIENCE.map((x) => ({ value: x, label: x }))} onChange={(e) => set("experience", e.target.value)} />
          <Textarea label="Previous work experience *" name="previousWork" value={v.previousWork} onChange={(e) => set("previousWork", e.target.value)} maxLength={1500} className="min-h-28" placeholder="e.g. 2 years as a housekeeper at a hotel; regular home cleaning for 5 families" />
          <FieldWrap label="Services you want to provide *">
            <ChipMulti options={services.map((s) => ({ value: s.id, label: s.name }))} value={v.services} onChange={(x) => set("services", x)} />
          </FieldWrap>
          <Textarea label="Areas or postcodes you can work in *" name="areas" value={v.areas} onChange={(e) => set("areas", e.target.value)} maxLength={500} className="min-h-20" placeholder="e.g. E1, E2, E14, anywhere in East London" />
        </div>
      </Section>

      <Section title="When you can work">
        <div className="grid gap-4">
          <FieldWrap label="Days *">
            <ChipMulti options={WEEK.map((d) => ({ value: d, label: d }))} value={v.availability} onChange={(x) => set("availability", x)} />
          </FieldWrap>
          <FieldWrap label="Preferred hours *">
            <ChipMulti options={WORK_HOURS.map((h) => ({ value: h, label: h }))} value={v.hours} onChange={(x) => set("hours", x)} />
          </FieldWrap>
          <Textarea label="Introduce yourself" optional name="intro" value={v.intro} onChange={(e) => set("intro", e.target.value)} maxLength={1000} className="min-h-24" placeholder="A few friendly lines customers will read, and anything else you'd like us to know." />
        </div>
      </Section>

      <Section title="Identity check" icon={<ShieldCheck className="size-5 text-success" />}>
        <p className="mb-4 text-sm text-ink-soft">To keep customers safe, each person can apply once. We use your document number only to check for duplicate applications — it is turned into a secure code and the number itself is never stored. You&apos;ll upload your documents after the assessment.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="ID document *" name="idType" value={v.idType} options={Object.entries(ID_TYPES).map(([value, label]) => ({ value, label }))} onChange={(e) => set("idType", e.target.value as IdType)} />
          <Input label="Document number *" name="idNumber" autoComplete="off" value={v.idNumber} onChange={(e) => set("idNumber", e.target.value)} hint={`${ID_HINT[v.idType]}${app ? " For your security we don't keep it, so please enter it again to save changes." : ""}`} required />
        </div>
      </Section>

      <Checkbox checked={consent} onChange={(e) => setConsent(e.target.checked)} label="I confirm these details are true, and I agree that Ginnara may check my documents and right to work in the UK." />
      {err && <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">{err}</p>}
      <div className="flex flex-wrap justify-end gap-3">
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" loading={busy} iconRight={<ArrowRight className="size-4" />}>
          {app ? "Save changes" : "Save and continue"}
        </Button>
      </div>
    </form>
  );
}

function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-3xl border border-line bg-white p-5 sm:p-7">
      <h2 className="mb-4 flex items-center gap-2 text-lg font-extrabold">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

/* ---------------------------------------------------------------- step 2: quiz */

function QuizStart({ onEdit, onStarted }: { onEdit: () => void; onStarted: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const start = async () => {
    setErr("");
    setBusy(true);
    const r = await startQuizAction().catch(() => ({ ok: false as const, error: "Please check your connection and try again." }));
    if (!r.ok) {
      setBusy(false);
      return setErr(r.error);
    }
    await onStarted();
  };
  return (
    <div className="rounded-3xl border border-line bg-white p-6 sm:p-8">
      <ClipboardCheck className="size-10 text-brand" />
      <h2 className="mt-3 text-2xl font-extrabold">Ginnara Professional Assessment</h2>
      <p className="mt-2 text-ink-soft">Thanks — your details are saved. Next is a short assessment about cleaning, safety and working with customers.</p>
      <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-ink-soft">
        <li>20 multiple-choice questions, about 10 minutes.</li>
        <li>You get one attempt, so take your time. Your answers are saved as you go.</li>
        <li>If you pass, you&apos;ll upload your identity documents and book a short video interview.</li>
      </ul>
      {err && <p role="alert" className="mt-4 rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">{err}</p>}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={onEdit}>
          Edit my details
        </Button>
        <Button loading={busy} onClick={start} iconRight={<ArrowRight className="size-4" />}>
          Start the assessment
        </Button>
      </div>
    </div>
  );
}

function QuizStep({ app, onChange }: { app: MyApplication; onChange: () => Promise<void> }) {
  const qs = app.quiz.questions ?? [];
  const id = app.quiz.attemptId ?? "";
  const storeKey = `ginnara-quiz-${id}`;
  const [answers, setAnswers] = useState<Record<string, number>>(() => {
    try {
      return JSON.parse(localStorage.getItem(storeKey) ?? "{}") as Record<string, number>;
    } catch {
      return {};
    }
  });
  const [i, setI] = useState(() => Math.min(Object.keys(answers).length, Math.max(0, qs.length - 1)));
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<QuizResult | null>(null);
  const submitted = useRef(false);

  const choose = (qid: string, n: number) => {
    const next = { ...answers, [qid]: n };
    setAnswers(next);
    try {
      localStorage.setItem(storeKey, JSON.stringify(next));
    } catch {
      /* private mode */
    }
  };

  const submit = async () => {
    if (submitted.current) return;
    submitted.current = true;
    setErr("");
    setBusy(true);
    const r = await submitQuizAction(id, answers).catch(() => ({ ok: false as const, error: "Please check your connection and try again." }));
    setBusy(false);
    if (!r.ok) {
      submitted.current = false;
      setConfirming(false);
      return setErr(r.error);
    }
    try {
      localStorage.removeItem(storeKey);
    } catch {
      /* ignore */
    }
    setResult(r.result);
  };

  if (result) return <QuizResultView result={result} onContinue={onChange} />;
  if (!id || !qs.length) return <Notice tone="info" title="Loading the assessment" text="Please refresh the page." />;

  const q = qs[i];
  const answered = qs.filter((x) => answers[x.id] !== undefined).length;
  const last = i === qs.length - 1;
  return (
    <div className="rounded-3xl border border-line bg-white p-5 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p className="font-bold text-brand">
          Question {i + 1} of {qs.length}
        </p>
        <p className="text-muted">{answered} answered</p>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-cream-2" aria-hidden>
        <div className="h-full rounded-full bg-brand transition-all duration-300" style={{ width: `${((i + 1) / qs.length) * 100}%` }} />
      </div>

      {!confirming ? (
        <fieldset key={q.id} className="mt-6">
          <legend className="text-lg font-extrabold sm:text-xl">{q.question}</legend>
          <div role="radiogroup" className="mt-4 space-y-2.5">
            {q.options.map((o, n) => {
              const on = answers[q.id] === n;
              return (
                <label key={n} className={cn("flex cursor-pointer items-start gap-3 rounded-2xl border-2 px-4 py-3.5 transition focus-within:ring-2 focus-within:ring-brand", on ? "border-brand bg-brand/5" : "border-line hover:border-ink/40")}>
                  <input type="radio" name={`q-${q.id}`} className="mt-1 size-4 accent-[var(--color-brand,#e85d2a)]" checked={on} onChange={() => choose(q.id, n)} />
                  <span>
                    <span className="mr-2 font-bold text-muted">{String.fromCharCode(65 + n)}.</span>
                    {o}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : (
        <div className="mt-6">
          <h2 className="text-xl font-extrabold">Ready to submit?</h2>
          <p className="mt-2 text-ink-soft">You&apos;ve answered all {qs.length} questions. Once you submit, your answers can&apos;t be changed and you&apos;ll see your result straight away.</p>
        </div>
      )}

      {err && <p role="alert" className="mt-4 rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">{err}</p>}
      <div className="mt-6 flex flex-wrap justify-between gap-3">
        <Button variant="ghost" icon={<ArrowLeft className="size-4" />} disabled={busy || (i === 0 && !confirming)} onClick={() => (confirming ? setConfirming(false) : setI(i - 1))}>
          Previous
        </Button>
        {confirming ? (
          <Button loading={busy} onClick={submit} icon={<Check className="size-4" />}>
            Submit quiz
          </Button>
        ) : last ? (
          <Button disabled={answered < qs.length} onClick={() => setConfirming(true)} iconRight={<ArrowRight className="size-4" />}>
            {answered < qs.length ? `Answer all questions (${qs.length - answered} left)` : "Review and submit"}
          </Button>
        ) : (
          <Button disabled={answers[q.id] === undefined} onClick={() => setI(i + 1)} iconRight={<ArrowRight className="size-4" />}>
            Next
          </Button>
        )}
      </div>
      {last && !confirming && answered < qs.length && (
        <p className="mt-3 text-right text-sm text-muted">
          Unanswered:{" "}
          {qs
            .map((x, n) => (answers[x.id] === undefined ? n + 1 : null))
            .filter(Boolean)
            .map((n) => (
              <button key={n} type="button" className="mx-0.5 font-bold text-brand underline" onClick={() => setI((n as number) - 1)}>
                {n}
              </button>
            ))}
        </p>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- results and outcomes */

function Stats({ r }: { r: QuizResult }) {
  const items: [string, string][] = [
    ["Total questions", String(r.total)],
    ["Correct", String(r.correct)],
    ["Incorrect", String(r.incorrect)],
    ["Your score", `${r.percent}%`],
  ];
  return (
    <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map(([k, v]) => (
        <div key={k} className="rounded-2xl bg-white/80 px-4 py-3 text-center ring-1 ring-line">
          <dt className="text-xs font-bold text-muted uppercase">{k}</dt>
          <dd className="mt-1 text-2xl font-extrabold">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function QuizResultView({ result: r, onContinue }: { result: QuizResult; onContinue?: () => void }) {
  return r.passed ? (
    <div className="rounded-3xl bg-success/10 p-6 ring-2 ring-success/30 sm:p-8" role="status">
      <CheckCircle2 className="size-12 text-success" />
      <p className="mt-3 inline-block rounded-full bg-success px-3 py-1 text-sm font-extrabold text-white">PASS</p>
      <h2 className="mt-3 text-2xl font-extrabold">Congratulations! You have successfully passed the Ginnara Professional Assessment.</h2>
      <p className="mt-2 text-ink-soft">Your application has progressed to the next stage.</p>
      <Stats r={r} />
      <div className="mt-5 rounded-2xl bg-white p-4 text-sm ring-1 ring-line">
        <p className="font-bold">What happens next</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-ink-soft">
          <li>Add your identity details and documents (NI number, right to work, passport, profile picture).</li>
          <li>Choose a time for a short online video interview.</li>
          <li>Our team makes a decision and emails you.</li>
        </ol>
      </div>
      {onContinue && (
        <Button className="mt-5" onClick={onContinue} iconRight={<ArrowRight className="size-4" />}>
          Continue to verification
        </Button>
      )}
    </div>
  ) : (
    <div className="rounded-3xl bg-danger/5 p-6 ring-2 ring-danger/20 sm:p-8" role="status">
      <XCircle className="size-12 text-danger" />
      <p className="mt-3 inline-block rounded-full bg-danger px-3 py-1 text-sm font-extrabold text-white">FAIL</p>
      <h2 className="mt-3 text-2xl font-extrabold">Thank you for completing the Ginnara Professional Assessment.</h2>
      <p className="mt-2 text-ink-soft">Unfortunately, you did not achieve the required passing score of {r.passMark}%. Your application cannot proceed to the next stage at this time.</p>
      <Stats r={r} />
      <p className="mt-4 text-sm font-semibold">Required passing percentage: {r.passMark}%</p>
    </div>
  );
}

function Outcome({ app }: { app: MyApplication }) {
  const r = app.quiz.result;
  switch (app.status) {
    case "quiz_failed":
      return r ? <QuizResultView result={r} /> : null;
    case "under_review":
    case "quiz_passed":
      return <Notice tone="info" title="Thanks for your interview" text="Our team is now making a final decision on your application. We'll email you with the outcome — usually within 3 working days." icon={<Clock className="size-6 text-brand" />} />;
    case "approved":
      return <Notice tone="ok" title="Your application is approved 🎉" text="Welcome to Ginnara! Our team will contact you shortly about your first jobs and next steps." />;
    case "rejected":
      return <Notice tone="bad" title="Your application wasn't successful" text={app.decisionReason ? `Thank you for applying. Reason: ${app.decisionReason}` : "Thank you for applying. We're unable to offer you a place at this time."} />;
    case "on_hold":
      return <Notice tone="warn" title="We need to check your application" text="Our records indicate that an application may already exist using these details. Please contact the Ginnara team if you believe this is an error." />;
    default:
      return null;
  }
}

function Notice({ tone, title, text, icon, children }: { tone: "ok" | "warn" | "bad" | "info"; title: string; text: string; icon?: React.ReactNode; children?: React.ReactNode }) {
  const cls = { ok: "bg-success/10 ring-success/30", warn: "bg-[#fff4d6] ring-[#e8b400]/40", bad: "bg-danger/5 ring-danger/20", info: "bg-brand/5 ring-brand/20" }[tone];
  const Icon = tone === "ok" ? CheckCircle2 : tone === "bad" ? XCircle : tone === "warn" ? AlertTriangle : Clock;
  return (
    <div className={cn("rounded-3xl p-6 ring-2 sm:p-8", cls)} role="status">
      {icon ?? <Icon className={cn("size-7", tone === "ok" ? "text-success" : tone === "bad" ? "text-danger" : tone === "warn" ? "text-[#b38600]" : "text-brand")} />}
      <h2 className="mt-3 text-xl font-extrabold">{title}</h2>
      <p className="mt-2 whitespace-pre-line text-ink-soft">{text}</p>
      {children}
      {(tone === "warn" || tone === "bad") && (
        <LinkButton href="/contact" size="sm" variant="outline" className="mt-4">
          Contact the Ginnara team
        </LinkButton>
      )}
    </div>
  );
}

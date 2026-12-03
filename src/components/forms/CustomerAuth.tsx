"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ComponentProps, type FormEvent, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/common/Button";
import { Checkbox, FieldWrap, Input } from "@/components/common/Field";
import { Honeypot } from "@/components/common/Honeypot";
import { useToast } from "@/components/common/Toast";
import { AuthLayout } from "@/components/forms/AuthForms";
import { IMG } from "@/data/images";
import { useCurrentCustomer, useHydrated } from "@/hooks/useStore";
import { saveMyPhoneAction } from "@/lib/actions/auth";
import { confirmSignup, loginCustomer, signInWithGoogle, startSignup, type SignupDetails } from "@/lib/auth";
import { safeNext } from "@/lib/safe-next";
import { syncAuth } from "@/lib/storage";
import { cn } from "@/lib/utils";
import { emailField, loginSchema, passwordField, phoneField, type LoginValues } from "@/lib/validation";

/* ---------------- Shared bits ---------------- */
const textLink = "font-semibold text-ink underline underline-offset-4 hover:text-brand";

function PasswordInput(props: ComponentProps<typeof Input>) {
  const [show, setShow] = useState(false);
  return (
    <Input
      {...props}
      type={show ? "text" : "password"}
      trailing={
        <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} className="grid size-9 place-items-center rounded-full text-muted hover:bg-cream hover:text-ink">
          {show ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
        </button>
      }
    />
  );
}

function FormError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
      {children}
    </p>
  );
}

function OrDivider() {
  return (
    <div className="my-6 flex items-center gap-4 text-sm text-muted">
      <span className="h-px flex-1 bg-line" /> or use your email <span className="h-px flex-1 bg-line" />
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" className="size-6" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

/** Opens Google's sign-in. `next` is the page to come back to afterwards. */
export function GoogleButton({ label, next }: { label: string; next?: string | null }) {
  const [loading, setLoading] = useState(false);
  const { error } = useToast();
  const start = async () => {
    setLoading(true);
    const problem = await signInWithGoogle(safeNext(next));
    if (!problem) return; // the browser is on its way to Google
    setLoading(false);
    error("Google sign-in isn't available", problem);
  };
  return (
    <button type="button" onClick={start} disabled={loading} className="flex h-14 w-full items-center justify-center gap-3 rounded-full border-[1.5px] border-line bg-white text-[16px] font-semibold transition hover:border-ink disabled:opacity-70">
      <GoogleIcon />
      {loading ? "Opening Google…" : label}
    </button>
  );
}

const GOOGLE_ERRORS: Record<string, string> = {
  google: "We couldn't sign you in with Google. Please try again.",
  cancelled: "Google sign-in was cancelled.",
  partner: "This email belongs to a cleaner account. Please use another email to book.",
  admin: "This email belongs to an admin account. Please use the admin login.",
  suspended: "This account has been suspended. Contact support.",
};

/* ---------------- After the first Google sign-in: phone number ---------------- */
export function WelcomeForm() {
  const router = useRouter();
  const params = useSearchParams();
  const hydrated = useHydrated();
  const customer = useCurrentCustomer();
  const [phone, setPhone] = useState("");
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const next = safeNext(params.get("next"));

  useEffect(() => {
    if (hydrated && !customer) router.replace(`/login?next=${encodeURIComponent(next)}`);
  }, [hydrated, customer, next, router]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = phoneField.safeParse(phone);
    if (!parsed.success) return setProblem(parsed.error.issues[0].message);
    setProblem("");
    setSaving(true);
    const res = await saveMyPhoneAction(parsed.data);
    if (!res.ok) {
      setSaving(false);
      return setProblem(res.error);
    }
    await syncAuth();
    router.push(next);
  };

  return (
    <AuthLayout title="One last thing" subtitle={`${customer?.firstName ? `Welcome, ${customer.firstName}! ` : ""}What's your phone number? Your cleaner needs it on the day.`} image={IMG.livingBright}>
      <form onSubmit={save} noValidate className="space-y-5">
        <Input label="Phone number" name="phone" type="tel" placeholder="07700 900123" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} error={problem} />
        <Button type="submit" size="lg" className="w-full" loading={saving} disabled={!customer}>
          Continue
        </Button>
      </form>
    </AuthLayout>
  );
}

/* ---------------- Log in ---------------- */
export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { success } = useToast();
  const [authError, setAuthError] = useState(GOOGLE_ERRORS[params.get("error") ?? ""] ?? "");
  const { register, handleSubmit, formState } = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });
  const next = params.get("next");

  const onSubmit = handleSubmit(async (v) => {
    setAuthError("");
    const res = await loginCustomer(v.email, v.password);
    if (!res.ok) return setAuthError(res.error);
    success(`Welcome back, ${res.customer.firstName ?? res.customer.name.split(" ")[0]}!`);
    router.push(safeNext(next));
  });

  return (
    <AuthLayout
      title="Welcome back"
      subtitle={
        <>
          New to Ginnara?{" "}
          <Link href={`/register${next ? `?next=${encodeURIComponent(next)}` : ""}`} className={textLink}>
            Create an account
          </Link>
        </>
      }
    >
      <GoogleButton label="Continue with Google" next={next} />
      <OrDivider />
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        <Input label="Email" type="email" autoComplete="email" error={formState.errors.email?.message} {...register("email")} />
        <div>
          <PasswordInput label="Password" autoComplete="current-password" error={formState.errors.password?.message} {...register("password")} />
          <Link href="/forgot-password" className="mt-2 inline-block text-sm font-semibold text-ink-soft underline underline-offset-4 hover:text-brand">
            Forgot your password?
          </Link>
        </div>
        {authError && <FormError>{authError}</FormError>}
        <Button type="submit" size="lg" className="w-full" loading={formState.isSubmitting}>
          Log in
        </Button>
      </form>
    </AuthLayout>
  );
}

/* ---------------- Sign up ---------------- */
const COUNTRIES = [
  ["+44", "UK"],
  ["+353", "IE"],
  ["+33", "FR"],
  ["+34", "ES"],
  ["+48", "PL"],
  ["+40", "RO"],
  ["+91", "IN"],
  ["+92", "PK"],
  ["+1", "US"],
];

const signupSchema = z
  .object({
    firstName: z.string().trim().min(2, "Enter your first name"),
    lastName: z.string().trim().min(2, "Enter your last name"),
    dial: z.string(),
    phone: z.string().trim().min(1, "Enter your phone number"),
    email: emailField,
    password: passwordField,
    marketing: z.boolean(),
  })
  .superRefine((v, ctx) => {
    const digits = v.phone.replace(/[\s()-]/g, "");
    const ok = v.dial === "+44" ? /^0?7\d{9}$|^0?[1-3]\d{8,9}$/.test(digits) : /^\d{6,14}$/.test(digits);
    if (!ok) ctx.addIssue({ code: "custom", path: ["phone"], message: v.dial === "+44" ? "Enter a valid UK number, e.g. 07700 900123" : "Enter a valid phone number" });
  });
type SignupValues = z.infer<typeof signupSchema>;

type PendingSignup = { email: string; password: string; details: SignupDetails };

/** "Check your email": the code proves the address is theirs, and they stay in the same tab (so a booking isn't lost) */
function ConfirmEmail({ pending, onBack, onDone }: { pending: PendingSignup; onBack: () => void; onDone: () => void }) {
  const { success } = useToast();
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState<"" | "confirm" | "resend">("");

  const confirm = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{6,10}$/.test(code.replace(/\s/g, ""))) return setProblem("Enter the code from the email");
    setProblem("");
    setBusy("confirm");
    const err = await confirmSignup(pending.email, code, pending.password, pending.details);
    setBusy("");
    if (err) setProblem(err);
    else onDone();
  };
  const resend = async () => {
    setBusy("resend");
    const err = await startSignup(pending.email);
    setBusy("");
    setProblem(err ?? "");
    if (!err) success("New code sent", "Use the newest email. Older codes no longer work.");
  };

  return (
    <AuthLayout
      title="Check your email"
      subtitle={
        <>
          We sent a code to <strong className="text-ink">{pending.email}</strong>. Can&apos;t see it? Check your spam folder.
        </>
      }
      image={IMG.livingBright}
    >
      <form onSubmit={confirm} noValidate className="space-y-5">
        <Input label="Confirmation code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={12} className="text-lg font-bold tracking-[0.3em]" value={code} onChange={(e) => setCode(e.target.value)} error={problem} />
        <Button type="submit" size="lg" className="w-full" loading={busy === "confirm"} disabled={!!busy}>
          Confirm email
        </Button>
      </form>
      <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <button type="button" onClick={resend} disabled={!!busy} className={cn(textLink, "disabled:opacity-60")}>
          {busy === "resend" ? "Sending…" : "Send a new code"}
        </button>
        <button type="button" onClick={onBack} disabled={!!busy} className={cn(textLink, "disabled:opacity-60")}>
          Change my details
        </button>
      </div>
    </AuthLayout>
  );
}

export function RegisterForm() {
  const [pending, setPending] = useState<PendingSignup | null>(null);
  const [hp, setHp] = useState("");
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next");
  const { success } = useToast();
  const [authError, setAuthError] = useState("");
  const { register, handleSubmit, formState } = useForm<SignupValues>({
    resolver: zodResolver(signupSchema),
    mode: "onTouched",
    defaultValues: { dial: "+44", marketing: false, firstName: "", lastName: "", phone: "", email: "", password: "" },
  });
  const errors = formState.errors;

  const onSubmit = handleSubmit(async (v) => {
    setAuthError("");
    const national = v.phone.replace(/[\s()-]/g, "").replace(/^0/, "");
    const problem = await startSignup(v.email, hp);
    if (problem) return setAuthError(problem);
    setPending({
      email: v.email,
      password: v.password,
      details: { firstName: v.firstName, lastName: v.lastName, phone: `${v.dial} ${national.slice(0, 4)} ${national.slice(4)}`.trim(), marketing: v.marketing },
    });
  });

  if (pending) {
    return (
      <ConfirmEmail
        pending={pending}
        onBack={() => setPending(null)}
        onDone={() => {
          success("Welcome to Ginnara!", "Your account is ready.");
          router.push(safeNext(next));
        }}
      />
    );
  }

  const loginHref = `/login${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  return (
    <AuthLayout
      title="Create your account"
      subtitle={
        <>
          Already have one?{" "}
          <Link href={loginHref} className={textLink}>
            Log in
          </Link>
        </>
      }
    >
      <GoogleButton label="Continue with Google" next={next} />
      <OrDivider />
      <form onSubmit={onSubmit} noValidate className="relative space-y-5">
        <Honeypot value={hp} onChange={setHp} />
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          <Input label="First name" autoComplete="given-name" error={errors.firstName?.message} {...register("firstName")} />
          <Input label="Last name" autoComplete="family-name" error={errors.lastName?.message} {...register("lastName")} />
        </div>
        <Input label="Email" type="email" autoComplete="email" error={errors.email?.message} {...register("email")} />
        <FieldWrap label="Phone number" htmlFor="phone" hint="So your cleaner can reach you on the day" error={errors.phone?.message}>
          <div className="flex gap-2">
            <select aria-label="Country code" className="h-12 shrink-0 rounded-2xl border-[1.5px] border-line bg-white px-3 text-[15px] focus:border-ink focus:outline-none" {...register("dial")}>
              {COUNTRIES.map(([dial, name]) => (
                <option key={dial} value={dial}>
                  {name} {dial}
                </option>
              ))}
            </select>
            <div className="min-w-0 flex-1">
              <Input id="phone" type="tel" autoComplete="tel-national" className={errors.phone && "border-danger"} {...register("phone")} />
            </div>
          </div>
        </FieldWrap>
        <PasswordInput label="Password" autoComplete="new-password" hint="At least 8 characters, with letters and numbers" error={errors.password?.message} {...register("password")} />
        <Checkbox label="Send me Ginnara offers and news" {...register("marketing")} />
        {authError && (
          <FormError>
            {authError}{" "}
            <Link href={loginHref} className="underline">
              Log in instead
            </Link>
          </FormError>
        )}
        <Button type="submit" size="lg" className="w-full" loading={formState.isSubmitting}>
          Create account
        </Button>
        <p className="text-center text-[13px] text-muted">
          By creating an account, you accept our{" "}
          <Link href="/terms" className="underline hover:text-ink">
            terms
          </Link>{" "}
          and{" "}
          <Link href="/privacy" className="underline hover:text-ink">
            privacy policy
          </Link>
          .
        </p>
      </form>
    </AuthLayout>
  );
}

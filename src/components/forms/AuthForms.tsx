"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Check, ArrowLeft, Mail, MailCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/common/Button";
import { Input } from "@/components/common/Field";
import { PasswordInput } from "@/components/common/PasswordInput";
import { useToast } from "@/components/common/Toast";
import { Photo } from "@/components/common/ui";
import { IMG } from "@/data/images";
import { exchangeRecoveryCode, sendPasswordReset, updatePassword, verifyRecoveryToken } from "@/lib/auth";
import { currentRole, isStaffRole } from "@/lib/storage";
import { emailField, passwordField } from "@/lib/validation";

const PERKS = ["Free cancellation more than 24 hours before", "Nothing to pay when you book", "Move or cancel a clean online"];

/** Shared layout of every account page: form on the left, photo on the right (desktop) */
export function AuthLayout({ title, subtitle, children, image = IMG.coupleKitchen }: { title: string; subtitle?: ReactNode; children: ReactNode; image?: string }) {
  return (
    <div className="container-site grid gap-10 py-10 lg:grid-cols-2 lg:gap-16 lg:py-14">
      <div className="mx-auto w-full max-w-md self-center">
        <h1 className="text-4xl font-extrabold">{title}</h1>
        {subtitle && <p className="mt-2 text-ink-soft">{subtitle}</p>}
        <div className="mt-8">{children}</div>
      </div>
      <div className="sticky top-28 hidden h-[min(640px,calc(100dvh-9rem))] min-h-[440px] self-start overflow-hidden rounded-[40px] lg:block">
        <Photo src={image} alt="" fill sizes="600px" />
        <div className="absolute inset-0 bg-gradient-to-t from-ink/85 via-ink/25 to-transparent" />
        <div className="absolute right-10 bottom-10 left-10 text-white">
          <p className="font-display text-4xl leading-tight font-extrabold">Come home to clean.</p>
          <ul className="mt-5 space-y-2.5 text-[15px] font-medium">
            {PERKS.map((t) => (
              <li key={t} className="flex items-center gap-2.5">
                <Check className="size-5 shrink-0 text-sun" strokeWidth={3} /> {t}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

const resetSchema = z.object({ password: passwordField, confirm: z.string() }).refine((v) => v.password === v.confirm, { message: "Passwords don't match", path: ["confirm"] });

export function ForgotPasswordForm() {
  const { success } = useToast();
  const router = useRouter();
  const [stage, setStage] = useState<"email" | "sent" | "reset">("email");
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState("");
  const [linkError, setLinkError] = useState("");
  const [loading, setLoading] = useState(false);
  const resetForm = useForm<z.infer<typeof resetSchema>>({ resolver: zodResolver(resetSchema) });

  // Opened from the reset email: swap the one-time code for a session, then ask for the new password
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const tokenHash = q.get("token_hash");
    const code = q.get("code");
    if (!tokenHash && !code) return;
    void (tokenHash ? verifyRecoveryToken(tokenHash) : exchangeRecoveryCode(code!)).then((err) => {
      window.history.replaceState(null, "", "/forgot-password");
      if (err) setLinkError(err);
      else setStage("reset");
    });
  }, []);

  return (
    <AuthLayout title={stage === "reset" ? "Choose a new password" : "Reset your password"} subtitle={stage === "email" ? "Enter your email and we'll send you a reset link." : undefined} image={IMG.livingFire}>
      {linkError && <p className="mb-5 rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">{linkError}</p>}
      {stage === "email" && (
        <form
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            const r = emailField.safeParse(email);
            if (!r.success) return setEmailError(r.error.issues[0].message);
            setEmailError("");
            setLoading(true);
            const err = await sendPasswordReset(email);
            setLoading(false);
            if (err) return setEmailError(err);
            setStage("sent");
          }}
          className="space-y-5"
        >
          <Input label="Email" name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} leading={<Mail className="size-4" />} error={emailError} />
          <Button type="submit" size="lg" className="w-full" loading={loading}>
            Send reset link
          </Button>
        </form>
      )}
      {stage === "sent" && (
        <div className="rounded-3xl bg-white p-6 text-center shadow-soft ring-1 ring-line">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-success/10 text-success">
            <MailCheck className="size-7" />
          </span>
          <h2 className="mt-4 text-xl font-extrabold">Check your inbox</h2>
          <p className="mt-2 text-sm text-ink-soft">If an account exists for {email}, we&apos;ve sent a link to reset your password. It works once and expires in 1 hour — check your spam folder if you can&apos;t see it.</p>
        </div>
      )}
      {stage === "reset" && (
        <form
          noValidate
          onSubmit={resetForm.handleSubmit(async (v) => {
            const err = await updatePassword(v.password);
            if (err) return resetForm.setError("password", { message: err });
            success("Password updated", "You're signed in with your new password.");
            const role = currentRole();
            router.push(isStaffRole(role) ? "/admin" : role === "pro" ? "/pro/dashboard" : "/account");
          })}
          className="space-y-5"
        >
          <PasswordInput label="New password" autoComplete="new-password" error={resetForm.formState.errors.password?.message} {...resetForm.register("password")} />
          <PasswordInput label="Confirm password" autoComplete="new-password" error={resetForm.formState.errors.confirm?.message} {...resetForm.register("confirm")} />
          <Button type="submit" size="lg" className="w-full" loading={resetForm.formState.isSubmitting}>
            Update password
          </Button>
        </form>
      )}
      <Link href="/login" className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-ink-soft hover:text-ink">
        <ArrowLeft className="size-4" /> Back to sign in
      </Link>
    </AuthLayout>
  );
}

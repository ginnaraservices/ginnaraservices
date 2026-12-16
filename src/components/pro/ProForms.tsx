"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Camera, Check, Lock, Mail, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/common/Button";
import { FieldWrap, Input } from "@/components/common/Field";
import { PasswordInput } from "@/components/common/PasswordInput";
import { useToast } from "@/components/common/Toast";
import { AuthLayout } from "@/components/forms/AuthForms";
import { IMG } from "@/data/images";
import { loginPro } from "@/lib/auth";
import { loginSchema, type LoginValues } from "@/lib/validation";
import { cn } from "@/lib/utils";

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const EXPERIENCE = ["Less than 1 year", "1-2 years", "3-5 years", "6+ years"];

export function ChipMulti({ options, value, onChange }: { options: { value: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <button
            type="button"
            key={o.value}
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
            className={cn("inline-flex items-center gap-1.5 rounded-full border-[1.5px] px-4 py-2 text-sm font-semibold transition", on ? "border-ink bg-ink text-white" : "border-line bg-white hover:border-ink/50")}
          >
            {on && <Check className="size-3.5" strokeWidth={3} />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function AvatarUpload({ value, onChange, required, error: missing, hint }: { value: string; onChange: (v: string) => void; required?: boolean; error?: string; hint?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  return (
    <FieldWrap label={required ? "Profile photo *" : "Profile photo"} hint={hint ?? `JPG or PNG, max 1MB. ${required ? "Required: a" : "A"} clear, friendly photo of your face helps customers choose you.`} error={error || missing}>
      <div className="flex items-center gap-4">
        <button type="button" onClick={() => input.current?.click()} className={cn("relative grid size-24 shrink-0 place-items-center overflow-hidden rounded-full border-2 border-dashed bg-cream-2 text-muted hover:border-ink", missing && !value ? "border-danger" : "border-line")} aria-label="Upload profile photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {value ? <img src={value} alt="Profile preview" className="size-full object-cover" /> : <Camera className="size-7" />}
        </button>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="soft" icon={<Upload className="size-4" />} onClick={() => input.current?.click()}>
            {value ? "Change photo" : "Upload photo"}
          </Button>
          {value && (
            <Button type="button" size="sm" variant="ghost" className="text-danger" icon={<Trash2 className="size-4" />} onClick={() => onChange("")}>
              Remove
            </Button>
          )}
        </div>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            if (!file.type.startsWith("image/")) return setError("Please choose an image file.");
            if (file.size > 1024 * 1024) return setError("That image is over 1MB — please choose a smaller one.");
            setError("");
            const reader = new FileReader();
            reader.onload = () => onChange(String(reader.result));
            reader.readAsDataURL(file);
          }}
        />
      </div>
    </FieldWrap>
  );
}

export function ProLoginForm() {
  const router = useRouter();
  const { success } = useToast();
  const [err, setErr] = useState("");
  const { register, handleSubmit, formState } = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });
  return (
    <AuthLayout title="Pro sign in" subtitle="Manage requests, your schedule and earnings." image={IMG.proWindow}>
      <form
        noValidate
        className="space-y-5"
        onSubmit={handleSubmit(async (v) => {
          setErr("");
          const res = await loginPro(v.email, v.password);
          if (!res.ok) return setErr(res.error);
          success(`Welcome back, ${res.pro.name.split(" ")[0]}!`);
          router.push("/pro/dashboard");
        })}
      >
        <Input label="Email" type="email" autoComplete="email" leading={<Mail className="size-4" />} error={formState.errors.email?.message} {...register("email")} />
        <PasswordInput label="Password" autoComplete="current-password" leading={<Lock className="size-4" />} error={formState.errors.password?.message} {...register("password")} />
        {err && (
          <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
            {err}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" loading={formState.isSubmitting}>
          Sign in
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-ink-soft">
        Not a Ginnara pro yet?{" "}
        <Link href="/pro/register" className="font-semibold text-brand hover:underline">
          Apply now
        </Link>
      </p>
    </AuthLayout>
  );
}

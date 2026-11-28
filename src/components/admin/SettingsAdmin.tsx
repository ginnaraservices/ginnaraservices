"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Cookie, Database, Download, KeyRound, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/common/Button";
import { Input } from "@/components/common/Field";
import { useToast } from "@/components/common/Toast";
import { Badge } from "@/components/common/ui";
import { Panel } from "@/components/dashboard/DashboardShell";
import { useSession, useStore } from "@/hooks/useStore";
import { logActivity } from "@/lib/admin";
import { read, reloadAll, write, type StoreKey } from "@/lib/storage";
import { updatePassword, verifyPassword } from "@/lib/auth";
import { formatDateTime, toISODate } from "@/lib/utils";
import { passwordField } from "@/lib/validation";

const pwSchema = z.object({ current: z.string().min(1, "Enter your current password"), password: passwordField, confirm: z.string() }).refine((v) => v.password === v.confirm, { message: "Passwords don't match", path: ["confirm"] });

const KEYS: StoreKey[] = ["services", "categories", "locations", "packages", "extras", "customers", "pros", "bookings", "reviews", "coupons", "contacts", "posts", "faqs", "content", "settings", "templates", "notifications", "activity", "admins"];


export function SettingsAdmin() {
  const session = useSession();
  const admins = useStore("admins");
  const consent = useStore("consent");
  const settings = useStore("settings");
  const { success } = useToast();
  const [reloading, setReloading] = useState(false);
  const me = admins.find((a) => a.id === session.adminId);
  const pw = useForm<z.infer<typeof pwSchema>>({ resolver: zodResolver(pwSchema) });

  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title={<span className="flex items-center gap-2"><KeyRound className="size-5 text-brand" /> My account</span>}>
          <p className="mb-4 text-sm text-ink-soft">
            Signed in as <strong className="text-ink">{me?.name}</strong> ({me?.email})
          </p>
          <form
            noValidate
            className="grid gap-4"
            onSubmit={pw.handleSubmit(async (v) => {
              if (!me || !(await verifyPassword(v.current))) return pw.setError("current", { message: "Current password is incorrect" });
              const err = await updatePassword(v.password);
              if (err) return pw.setError("password", { message: err });
              logActivity("Settings", "Changed own password");
              pw.reset({ current: "", password: "", confirm: "" });
              success("Password updated");
            })}
          >
            <Input label="Current password" type="password" autoComplete="current-password" error={pw.formState.errors.current?.message} {...pw.register("current")} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="New password" type="password" autoComplete="new-password" error={pw.formState.errors.password?.message} {...pw.register("password")} />
              <Input label="Confirm" type="password" autoComplete="new-password" error={pw.formState.errors.confirm?.message} {...pw.register("confirm")} />
            </div>
            <div>
              <Button type="submit" variant="dark">
                Update password
              </Button>
            </div>
          </form>
        </Panel>

        <Panel title={<span className="flex items-center gap-2"><Cookie className="size-5 text-brand" /> Cookie consent</span>}>
          <p className="text-sm text-ink-soft">The website asks every visitor for consent. Each visitor&apos;s choice is stored in their own browser. Your choice in this browser:</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Badge tone={consent.decided ? "success" : "warning"}>{consent.decided ? "Choice made" : "Not answered yet"}</Badge>
            <Badge tone={consent.preferences ? "success" : "neutral"}>Preferences: {consent.preferences ? "on" : "off"}</Badge>
            <Badge tone={consent.statistics ? "success" : "neutral"}>Statistics: {consent.statistics ? "on" : "off"}</Badge>
            <Badge tone={consent.marketing ? "success" : "neutral"}>Marketing: {consent.marketing ? "on" : "off"}</Badge>
          </div>
          {consent.decidedAt && <p className="mt-3 text-xs text-muted">Saved {formatDateTime(consent.decidedAt)}</p>}
          <Button
            size="sm"
            variant="soft"
            className="mt-4"
            onClick={() => {
              write("consent", { decided: false, preferences: false, statistics: false, marketing: false });
              logActivity("Settings", "Reset cookie consent for this browser");
              success("Consent reset", "The cookie banner will show again on the website.");
            }}
          >
            Show the cookie banner again
          </Button>
        </Panel>
      </div>

      <Panel title={<span className="flex items-center gap-2"><Database className="size-5 text-brand" /> Data</span>}>
        <p className="text-sm text-ink-soft">All data is stored securely in the Ginnara database (Supabase, London). Business: {settings.businessName} · {settings.website}.</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Button
            variant="soft"
            icon={<Download className="size-4" />}
            onClick={() => {
              const data = Object.fromEntries(KEYS.map((k) => [k, read(k)]));
              const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
              const a = document.createElement("a");
              a.href = url;
              a.download = `ginnara-data-${toISODate(new Date())}.json`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
              logActivity("Settings", "Exported all data (JSON)");
            }}
          >
            Export all data (JSON)
          </Button>
          <Button
            variant="outline"
            icon={<RefreshCw className="size-4" />}
            loading={reloading}
            onClick={async () => {
              setReloading(true);
              await reloadAll();
              setReloading(false);
              success("Data refreshed", "Loaded the latest data from the database.");
            }}
          >
            Refresh data
          </Button>
        </div>
      </Panel>

    </div>
  );
}

"use client";

import { AlertTriangle, BellRing, CheckCircle2, Mail, Send, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/common/Button";
import { useToast } from "@/components/common/Toast";
import { Badge, Spinner } from "@/components/common/ui";
import { Panel, StatCard } from "@/components/dashboard/DashboardShell";
import { adminEmailOverviewAction, adminSendRemindersAction, adminSendTestEmailAction, adminSetEmailKindAction } from "@/lib/actions/admin";
import { EMAIL_KINDS } from "@/lib/email/kinds";
import { formatDateTime } from "@/lib/utils";
import { Switch } from "./ServicesAdmin";

type Overview = Extract<Awaited<ReturnType<typeof adminEmailOverviewAction>>, { ok: true }>;
const LABEL = Object.fromEntries([...EMAIL_KINDS.map((k) => [k.kind, k.label]), ["password_reset", "Password reset"], ["confirm_email", "Confirm email code"], ["account_invite", "Set up your account"], ["test", "Test email"]]) as Record<string, string>;

/** Admin → Emails: which emails are sent, a test button, tomorrow's reminders and the recent email log */
export function EmailsAdmin() {
  const { success, error } = useToast();
  const [data, setData] = useState<Overview | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    adminEmailOverviewAction().then((r) => {
      if (!live) return;
      if (r.ok) setData(r);
      else setProblem(r.error);
    });
    return () => {
      live = false;
    };
  }, [version]);

  if (problem) return <p className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">{problem}</p>;
  if (!data) return <Spinner label="Loading emails" />;
  const sent = data.log.filter((l) => l.status === "sent").length;
  const failed = data.log.filter((l) => l.status === "failed");

  const toggle = async (kind: string, on: boolean) => {
    setBusy(kind);
    const r = await adminSetEmailKindAction(kind, on);
    setBusy("");
    if (!r.ok) return error("Couldn't save", r.error);
    setData({ ...data, disabled: r.disabled });
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Email sending" value={data.configured ? "On" : "Off"} icon={Mail} tone={data.configured ? "mint" : "blush"} hint={data.configured ? data.from : "RESEND_API_KEY / EMAIL_FROM missing"} />
        <StatCard label="Sent (recent)" value={sent} icon={CheckCircle2} tone="mint" hint={`Replies & admin alerts → ${data.inbox || "not set"}`} />
        <StatCard label="Failed (recent)" value={failed.length} icon={AlertTriangle} tone={failed.length ? "blush" : "sun"} hint={failed.length ? "See the log below" : "All good"} />
      </div>

      {!data.site.startsWith("https://") && (
        <p className="flex items-start gap-2 rounded-2xl bg-sun/25 px-4 py-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" /> Links in emails point to <strong className="mx-1">{data.site}</strong> — change NEXT_PUBLIC_SITE_URL to the live website address after going live.
        </p>
      )}

      <Panel
        title="Emails customers and admins receive"
        action={
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="soft"
              icon={<Send className="size-4" />}
              loading={busy === "test"}
              onClick={async () => {
                setBusy("test");
                const r = await adminSendTestEmailAction();
                setBusy("");
                setVersion((v) => v + 1);
                if (r.ok) success("Test email sent", `Check ${r.to}`);
                else error("Test email failed", r.error);
              }}
            >
              Send test email
            </Button>
            <Button
              size="sm"
              variant="soft"
              icon={<BellRing className="size-4" />}
              loading={busy === "remind"}
              onClick={async () => {
                setBusy("remind");
                const r = await adminSendRemindersAction();
                setBusy("");
                setVersion((v) => v + 1);
                if (r.ok) success("Reminders checked", `${r.sent} sent for ${r.date} (${r.candidates} booking${r.candidates === 1 ? "" : "s"}; already-reminded ones are skipped).`);
                else error("Couldn't send reminders", r.error);
              }}
            >
              Send tomorrow&apos;s reminders
            </Button>
          </div>
        }
      >
        <div className="grid gap-6 lg:grid-cols-2">
          {(["customer", "pro", "admin"] as const).map((aud) => (
            <div key={aud}>
              <p className="mb-2 text-xs font-bold tracking-wide text-muted uppercase">{aud === "customer" ? "To customers" : aud === "pro" ? "To cleaner applicants" : "To the admin inbox"}</p>
              <ul className="divide-y divide-line rounded-2xl border border-line">
                {EMAIL_KINDS.filter((k) => k.audience === aud).map((k) => {
                  const on = !data.disabled.includes(k.kind);
                  return (
                    <li key={k.kind} className="flex items-center justify-between gap-3 px-4 py-3">
                      <span>
                        <span className="block text-sm font-semibold">{k.label}</span>
                        <span className="block text-xs text-muted">{k.hint}</span>
                      </span>
                      <Switch on={on} label={`${on ? "Turn off" : "Turn on"} ${k.label}`} onChange={() => busy !== k.kind && void toggle(k.kind, !on)} />
                    </li>
                  );
                })}
                {aud === "customer" && (
                  <li className="flex items-center justify-between gap-3 px-4 py-3">
                    <span>
                      <span className="block text-sm font-semibold">Password reset, email code and account set-up</span>
                      <span className="block text-xs text-muted">Always on — needed to sign in</span>
                    </span>
                    <Badge tone="success">Always on</Badge>
                  </li>
                )}
              </ul>
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs text-muted">The day-before reminders go out automatically every evening once the website is live (daily timer). You can also send them now with the button above — nobody is reminded twice.</p>
      </Panel>

      <Panel title="Recent emails">
        {data.log.length === 0 ? (
          <p className="text-sm text-ink-soft">No emails yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs text-muted uppercase">
                <tr>
                  <th className="py-2 pr-3">When</th>
                  <th className="py-2 pr-3">Email</th>
                  <th className="py-2 pr-3">To</th>
                  <th className="py-2 pr-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.log.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2 pr-3 text-xs whitespace-nowrap text-ink-soft">{formatDateTime(l.createdAt)}</td>
                    <td className="py-2 pr-3">
                      <span className="block font-semibold">{LABEL[l.kind] ?? l.kind}</span>
                      <span className="block text-xs text-muted">
                        {l.subject}
                        {l.bookingRef ? ` · ${l.bookingRef}` : ""}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-xs">{l.toEmail}</td>
                    <td className="py-2 pr-3">
                      {l.status === "sent" ? (
                        <Badge tone="success">Sent</Badge>
                      ) : l.status === "failed" ? (
                        <span>
                          <Badge tone="danger">
                            <XCircle className="size-3" /> Failed
                          </Badge>
                          {l.error && <span className="mt-1 block text-xs text-danger">{l.error}</span>}
                        </span>
                      ) : (
                        <Badge tone="neutral">{l.status}</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

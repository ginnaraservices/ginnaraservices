import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Button, LinkButton } from "@/components/common/Button";
import { unsubscribe, validToken } from "@/lib/email/unsubscribe";

export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false } };

async function confirm(form: FormData) {
  "use server";
  const c = String(form.get("c") ?? "");
  const t = String(form.get("t") ?? "");
  let ok = false;
  try {
    ok = await unsubscribe(c, t);
  } catch {
    redirect(`/unsubscribe?c=${encodeURIComponent(c)}&t=${encodeURIComponent(t)}&error=1`);
  }
  redirect(ok ? "/unsubscribe?done=1" : "/unsubscribe");
}

export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const c = typeof q.c === "string" ? q.c : "";
  const t = typeof q.t === "string" ? q.t : "";
  const done = q.done === "1";
  const failed = q.error === "1";
  const valid = !done && validToken(c, t);

  return (
    <div className="bg-cream-2 py-16 lg:py-24">
      <div className="container-site max-w-lg">
        <div className="rounded-3xl bg-white p-8 text-center shadow-soft ring-1 ring-line/60">
          {done ? (
            <>
              <h1 className="text-3xl font-extrabold">You&apos;re unsubscribed</h1>
              <p className="mt-3 text-ink-soft">We won&apos;t email you offers any more. You&apos;ll still get emails about your bookings.</p>
              <LinkButton href="/" className="mt-6">
                Back to home
              </LinkButton>
            </>
          ) : valid ? (
            <>
              <h1 className="text-3xl font-extrabold">Stop offer emails?</h1>
              <p className="mt-3 text-ink-soft">You won&apos;t get discount codes and news from Ginnara any more. Emails about your bookings will still arrive.</p>
              {failed && <p className="mt-4 rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">Something went wrong. Please try again.</p>}
              <form action={confirm} className="mt-6">
                <input type="hidden" name="c" value={c} />
                <input type="hidden" name="t" value={t} />
                <Button type="submit">Unsubscribe</Button>
              </form>
            </>
          ) : (
            <>
              <h1 className="text-3xl font-extrabold">This link doesn&apos;t work</h1>
              <p className="mt-3 text-ink-soft">
                You can turn off offer emails yourself in <strong>My account → Settings → Offers and news</strong>.
              </p>
              <LinkButton href="/account?tab=settings" className="mt-6">
                Go to my settings
              </LinkButton>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

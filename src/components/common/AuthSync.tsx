"use client";

import { useEffect } from "react";
import { useToast } from "@/components/common/Toast";
import { supabaseBrowser } from "@/lib/supabase/client";
import { isSyncing, read, syncAuth } from "@/lib/storage";

/** Loads the visitor's login + data from Supabase, follows sign-outs in other tabs, and reports failed saves. */
export function AuthSync() {
  const { error, info } = useToast();

  useEffect(() => {
    void syncAuth();
    const sb = supabaseBrowser();
    const { data } = sb.auth.onAuthStateChange((event) => {
      // Sign-in/sign-up flows call syncAuth() themselves; here we only follow sign-outs and expired sessions.
      if (event === "SIGNED_OUT") setTimeout(() => void syncAuth(), 0);
    });
    const onError = (e: Event) => error("Couldn't save", (e as CustomEvent<string>).detail);
    window.addEventListener("ginnara:sync-error", onError);

    // All tabs share one login. If another tab signed in as someone else (e.g. the admin),
    // reload this tab's data when it's shown again so it never acts as the old account.
    const recheck = async (e: Event) => {
      if (document.visibilityState !== "visible" || isSyncing()) return; // a sign-in/out is already being handled
      const { data: s } = await sb.auth.getSession();
      const now = s.session?.user.id ?? null;
      const shown = read("session");
      const was = shown.customerId ?? shown.proId ?? shown.adminId ?? null;
      if (now === was) return;
      await syncAuth();
      // Only tell the user when they come back to this tab — not while they're signing in here
      if (was && e.type === "visibilitychange") info("Your account changed", "You signed in or out in another tab, so this page now shows the account that is signed in.");
    };
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("focus", recheck);
    return () => {
      data.subscription.unsubscribe();
      window.removeEventListener("ginnara:sync-error", onError);
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("focus", recheck);
    };
  }, [error, info]);

  return null;
}

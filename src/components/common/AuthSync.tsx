"use client";

import { useEffect } from "react";
import { useToast } from "@/components/common/Toast";
import { supabaseBrowser } from "@/lib/supabase/client";
import { syncAuth } from "@/lib/storage";

/** Loads the visitor's login + data from Supabase, follows sign-outs in other tabs, and reports failed saves. */
export function AuthSync() {
  const { error } = useToast();

  useEffect(() => {
    void syncAuth();
    const sb = supabaseBrowser();
    const { data } = sb.auth.onAuthStateChange((event) => {
      // Sign-in/sign-up flows call syncAuth() themselves; here we only follow sign-outs and expired sessions.
      if (event === "SIGNED_OUT") setTimeout(() => void syncAuth(), 0);
    });
    const onError = (e: Event) => error("Couldn't save", (e as CustomEvent<string>).detail);
    window.addEventListener("ginnara:sync-error", onError);
    return () => {
      data.subscription.unsubscribe();
      window.removeEventListener("ginnara:sync-error", onError);
    };
  }, [error]);

  return null;
}

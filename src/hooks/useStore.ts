"use client";

import { useSyncExternalStore } from "react";
import { isReady, read, readServer, subscribe, type Store, type StoreKey } from "@/lib/storage";

export function useStore<K extends StoreKey>(key: K): Store[K] {
  return useSyncExternalStore(
    subscribe,
    () => read(key),
    () => readServer(key),
  );
}

const noopSubscribe = () => () => {};

/** false during SSR + hydration, true once mounted in the browser (UI-only: portals, local preferences). */
export function useMounted() {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

/**
 * true once the visitor's login state and data have loaded from Supabase.
 * Use before showing or redirecting on session-dependent UI.
 */
export function useHydrated() {
  return useSyncExternalStore(subscribe, isReady, () => false);
}

export function useSession() {
  return useStore("session");
}

export function useCurrentCustomer() {
  const session = useSession();
  const customers = useStore("customers");
  return session.customerId ? customers.find((c) => c.id === session.customerId) ?? null : null;
}

export function useCurrentPro() {
  const session = useSession();
  const pros = useStore("pros");
  return session.proId ? pros.find((p) => p.id === session.proId) ?? null : null;
}

export function useActiveServices() {
  return useStore("services").filter((s) => s.active);
}

/** Active services that can be booked online (excludes WhatsApp-quote services) */
export function useBookableServices() {
  return useStore("services").filter((s) => s.active && s.bookingMode !== "quote");
}

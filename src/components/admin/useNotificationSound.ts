"use client";

import { useEffect, useRef, useState } from "react";
import { useStore } from "@/hooks/useStore";

const KEY = "ginnara:admin-sound";
let ctx: AudioContext | null = null;
const audio = () => (ctx ??= new AudioContext());

/** A short two-note chime, made in the browser (no sound file needed) */
function chime() {
  const c = audio();
  const asked = Date.now();
  void c.resume().then(() => {
    if (Date.now() - asked > 1500) return; // sound was blocked until a later click: too late to be useful
    [880, 1175].forEach((hz, i) => {
      const at = c.currentTime + i * 0.18;
      const osc = c.createOscillator();
      const vol = c.createGain();
      osc.frequency.value = hz;
      vol.gain.setValueAtTime(0.0001, at);
      vol.gain.exponentialRampToValueAtTime(0.35, at + 0.02);
      vol.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
      osc.connect(vol).connect(c.destination);
      osc.start(at);
      osc.stop(at + 0.6);
    });
  });
}

function savedOn() {
  try {
    return window.localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

/** Plays a chime when a new, unread notification arrives in the admin panel. Returns the on/off switch. */
export function useNotificationSound() {
  const notifications = useStore("notifications");
  const [on, setOn] = useState(savedOn);
  const seen = useRef<Set<string> | null>(null);

  // Browsers only allow sound after the first click or key press on the page
  useEffect(() => {
    const unlock = () => void audio().resume();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  useEffect(() => {
    const known = seen.current;
    const fresh = !!known && notifications.some((n) => !n.read && !known.has(n.id));
    seen.current = new Set([...(known ?? []), ...notifications.map((n) => n.id)]);
    if (fresh && on) chime();
  }, [notifications, on]);

  const toggle = () => {
    const next = !on;
    setOn(next);
    try {
      window.localStorage.setItem(KEY, next ? "on" : "off");
    } catch {
      /* not saved in private windows */
    }
    if (next) chime();
  };
  return { on, toggle };
}

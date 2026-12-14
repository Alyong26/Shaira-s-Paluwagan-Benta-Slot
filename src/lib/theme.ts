"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Light / dark mode. The choice is a per-device display preference, so it is
 * kept in localStorage (no data or secrets). "system" follows the phone or
 * computer setting. The class is first set by THEME_SCRIPT before the page
 * paints, so there is no white flash on a dark device.
 */
export type ThemeChoice = "light" | "dark" | "system";

const KEY = "mbh-theme";
const EVENT = "mbh-theme-change";
const DARK_QUERY = "(prefers-color-scheme: dark)";

export const THEME_SCRIPT = `(function(){try{var c=localStorage.getItem('${KEY}');var d=c==='dark'||(c!=='light'&&window.matchMedia('${DARK_QUERY}').matches);if(d)document.documentElement.classList.add('dark')}catch(e){}})()`;

function readChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

function systemDark() {
  return window.matchMedia(DARK_QUERY).matches;
}

function applyTheme(choice: ThemeChoice, animate: boolean) {
  const dark = choice === "dark" || (choice === "system" && systemDark());
  const root = document.documentElement;
  if (animate) {
    root.classList.add("theme-switching");
    window.setTimeout(() => root.classList.remove("theme-switching"), 300);
  }
  root.classList.toggle("dark", dark);
  document.querySelector('meta[name="theme-color"]:not([media])')?.setAttribute("content", dark ? "#0b1220" : "#55BCEB");
}

function subscribe(onChange: () => void) {
  const mq = window.matchMedia(DARK_QUERY);
  const onSystem = () => {
    if (readChoice() === "system") applyTheme("system", true);
    onChange();
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  mq.addEventListener("change", onSystem);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
    mq.removeEventListener("change", onSystem);
  };
}

/** Current choice plus whether dark is showing right now. */
export function useTheme() {
  const choice = useSyncExternalStore(subscribe, readChoice, () => "system" as ThemeChoice);
  const isDark = useSyncExternalStore(
    subscribe,
    () => document.documentElement.classList.contains("dark"),
    () => false
  );
  const setChoice = useCallback((c: ThemeChoice) => {
    try {
      if (c === "system") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, c);
    } catch {
      /* private mode: still switch for this visit */
    }
    applyTheme(c, true);
    window.dispatchEvent(new Event(EVENT));
  }, []);
  const toggle = useCallback(() => setChoice(document.documentElement.classList.contains("dark") ? "light" : "dark"), [setChoice]);
  return { choice, isDark, setChoice, toggle };
}

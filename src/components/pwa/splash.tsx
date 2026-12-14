"use client";

/* eslint-disable @next/next/no-img-element -- tiny static logo, shown before hydration */
import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/format";

const STEPS = [
  { at: 0, label: "Sign in" },
  { at: 30, label: "Load records" },
  { at: 90, label: "Prepare dashboard" },
];

/**
 * Branded loading screen with a live progress bar.
 * - With `pct`, the bar follows the real loading progress and keeps creeping
 *   forward between steps so it never looks frozen.
 * - Without `pct`, it shows a sliding bar (waiting for the sign-in check).
 * - `done` fills the bar to 100%, then fades the screen out and calls onDone.
 */
export function SplashScreen({
  label = "Loading your workspace",
  pct,
  done = false,
  onDone,
}: {
  label?: string;
  pct?: number;
  done?: boolean;
  onDone?: () => void;
}) {
  const target = done ? 100 : pct;
  const [shown, setShown] = useState(target ?? 0);
  const [leaving, setLeaving] = useState(false);
  const targetRef = useRef(target);
  const determinate = target !== undefined;
  useEffect(() => {
    targetRef.current = target;
  }, [target]);

  // Ease the shown value toward the target; creep a little past it while waiting.
  useEffect(() => {
    if (!determinate) return;
    const t = setInterval(() => {
      setShown((v) => {
        const goal = targetRef.current ?? 0;
        if (goal >= 100) return Math.min(100, v + Math.max(4, (100 - v) * 0.35));
        if (v < goal) return Math.min(goal, v + Math.max(1, (goal - v) * 0.25));
        const ceiling = Math.min(goal + 8, 97);
        return v < ceiling ? v + (ceiling - v) * 0.04 : v;
      });
    }, 60);
    return () => clearInterval(t);
  }, [determinate]);

  useEffect(() => {
    if (!done || shown < 100) return;
    const a = setTimeout(() => setLeaving(true), 150);
    const b = setTimeout(() => onDone?.(), 450);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [done, shown, onDone]);

  const value = Math.round(shown);

  return (
    <div
      className={cn(
        "fixed inset-0 z-[80] flex flex-col items-center justify-center bg-canvas px-6 transition-opacity duration-300",
        leaving ? "pointer-events-none opacity-0" : "opacity-100"
      )}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={determinate ? value : undefined}
      aria-busy={!leaving}
    >
      <div className="flex w-full max-w-xs animate-scale-in flex-col items-center">
        <div className="relative flex size-28 items-center justify-center">
          <span className="loader-ring absolute inset-0 rounded-full" aria-hidden />
          <span className="absolute inset-3 animate-loader-glow rounded-full bg-primary/10" aria-hidden />
          <img src="/brand-mark.png" alt="" width={203} height={256} className="relative h-14 w-auto animate-loader-breathe" />
        </div>
        <p className="mt-5 text-center text-lg font-medium text-ink">Shaira&apos;s Paluwagan and Benta Slot</p>
        <p key={label} className="mt-1 h-5 animate-fade-in text-center text-[13px] text-muted">
          {label}
          <span className="loader-dots" aria-hidden />
        </p>

        <div className="mt-6 w-full">
          <div className="relative h-2 w-full overflow-hidden rounded-full bg-primary-100">
            {determinate ? (
              <div className="loader-fill relative h-full rounded-full bg-gradient-to-r from-primary to-primary-700" style={{ width: `${Math.max(4, shown)}%` }}>
                <span className="loader-sheen absolute inset-0" aria-hidden />
              </div>
            ) : (
              <div className="loader-slide absolute inset-y-0 w-2/5 rounded-full bg-gradient-to-r from-primary to-primary-700" />
            )}
          </div>
          {determinate && (
            <div className="mt-3 flex items-center justify-between text-xs">
              <ol className="flex items-center gap-3 text-muted">
                {STEPS.map((s, i) => {
                  const next = STEPS[i + 1]?.at ?? 100;
                  const complete = shown >= next;
                  const current = !complete && shown >= s.at;
                  return (
                    <li key={s.label} className={cn("flex items-center gap-1 transition-colors duration-300", complete && "text-emerald-600", current && "font-medium text-ink")}>
                      <span
                        className={cn(
                          "inline-flex size-3.5 items-center justify-center rounded-full border transition-all duration-300",
                          complete ? "scale-100 border-emerald-500 bg-emerald-500 text-white" : current ? "animate-pulse border-primary bg-primary/20" : "border-slate-300"
                        )}
                      >
                        {complete && <Check className="size-2.5" strokeWidth={3} />}
                      </span>
                      <span className="hidden sm:inline">{s.label}</span>
                    </li>
                  );
                })}
              </ol>
              <span className="num font-medium text-primary-700">{value}%</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

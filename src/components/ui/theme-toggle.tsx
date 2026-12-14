"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { cn } from "@/lib/format";
import { useTheme, type ThemeChoice } from "@/lib/theme";

/** Sun/moon button for the top bar and login page. */
export function ThemeToggle({ className }: { className?: string }) {
  const { isDark, toggle } = useTheme();
  const label = isDark ? "Switch to light mode" : "Switch to dark mode";
  return (
    <button
      type="button"
      onClick={toggle}
      className={cn(
        "inline-grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg text-slate-600 transition hover:bg-primary-50 hover:text-primary-700 focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none",
        className
      )}
      aria-label={label}
      title={label}
    >
      <Sun className={cn("col-start-1 row-start-1 size-5 transition-all duration-300", isDark ? "scale-100 rotate-0 opacity-100" : "scale-50 -rotate-90 opacity-0")} strokeWidth={1.75} />
      <Moon className={cn("col-start-1 row-start-1 size-5 transition-all duration-300", isDark ? "scale-50 rotate-90 opacity-0" : "scale-100 rotate-0 opacity-100")} strokeWidth={1.75} />
    </button>
  );
}

const OPTIONS: { value: ThemeChoice; label: string; icon: React.ElementType }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Match device", icon: Monitor },
];

/** Three-way choice for Settings. */
export function ThemePicker() {
  const { choice, setChoice } = useTheme();
  return (
    <div role="radiogroup" aria-label="Appearance" className="grid grid-cols-3 gap-2">
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const on = choice === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => setChoice(value)}
            className={cn(
              "flex flex-col items-center gap-1.5 rounded-xl border px-3 py-3 text-[13px] transition duration-150 hover:-translate-y-px focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none",
              on ? "border-primary bg-primary-50 font-medium text-primary-700" : "border-line bg-card text-ink hover:border-primary/40 hover:bg-primary-50/60"
            )}
          >
            <Icon className="size-5" strokeWidth={1.75} />
            {label}
          </button>
        );
      })}
    </div>
  );
}

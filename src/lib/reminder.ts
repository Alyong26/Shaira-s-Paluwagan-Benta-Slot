import type { Index } from "./domain";
import { remainingOn } from "./domain";
import { formatDate, formatPeso, frequencyLabel } from "./format";
import type { DB, ID } from "./types";

/**
 * Ready-to-send Messenger reminder for one member: every unpaid period that is
 * overdue or due today (or, if none, the next one coming up), with the total.
 * Returns null when the member owes nothing.
 */
export function reminderText(db: DB, idx: Index, personId: ID): string | null {
  const p = idx.person.get(personId);
  if (!p) return null;
  const open = db.contributions
    .filter((c) => c.payerId === personId && idx.cStatus.get(c.id) !== "Paid" && !idx.group.get(c.groupId)?.archived)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  if (!open.length) return null;
  const dueNow = open.filter((c) => c.dueDate <= idx.today);
  const list = dueNow.length ? dueNow : open.slice(0, 1);
  const total = list.reduce((a, c) => a + remainingOn(idx, c), 0);
  const first = p.fullName.trim().split(/\s+/)[0];
  const lines = list.map((c) => {
    const g = idx.group.get(c.groupId)!;
    const st = idx.cStatus.get(c.id) === "Overdue" ? " (overdue)" : c.dueDate === idx.today ? " (due today)" : "";
    return `• ${g.name} (${frequencyLabel(g.frequency)}), period ${c.period}, due ${formatDate(c.dueDate)}: ${formatPeso(remainingOn(idx, c))}${st}`;
  });
  return [
    `Hi ${first}! Friendly reminder from ${db.settings.businessName}.`,
    "",
    dueNow.length ? "Your contribution to pay:" : "Your next contribution:",
    ...lines,
    "",
    `Total: ${formatPeso(total)}`,
    "",
    "Please send your payment and the screenshot here. Thank you!",
  ].join("\n");
}

/** Copies text; falls back for older browsers. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const t = document.createElement("textarea");
      t.value = text;
      t.style.position = "fixed";
      t.style.opacity = "0";
      document.body.appendChild(t);
      t.select();
      const ok = document.execCommand("copy");
      t.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

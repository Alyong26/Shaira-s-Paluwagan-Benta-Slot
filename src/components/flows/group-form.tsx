"use client";

import { AlertTriangle, Calculator, UsersRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { calcGroup } from "@/lib/domain";
import { addDays, FREQUENCIES, formatDate, formatPeso, frequencyLabel, parsePeso, todayISO } from "@/lib/format";
import { useData } from "@/lib/store";
import type { Frequency } from "@/lib/types";
import { Modal } from "@/components/ui/modal";
import { Button, Callout, Field, Input, MoneyInput, Select, Textarea } from "@/components/ui/primitives";

const blank = () => ({
  name: "",
  description: "",
  contribution: "",
  frequency: "weekly" as Frequency,
  startDate: addDays(todayISO(), 7),
  endDate: "",
});

/**
 * Create Paluwagan Group. The dates decide everything: one payment period per
 * due date from Start Date to End Date, one slot per period, and
 * payout = contribution × periods.
 */
export function GroupFormModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const data = useData();
  const router = useRouter();
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  /* eslint-disable react-hooks/set-state-in-effect -- reset when opened */
  useEffect(() => {
    if (!open || !data) return;
    const s = data.db.settings;
    setF({ ...blank(), frequency: s.defaultFrequency });
    setErrors({});
    setServerError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const contribution = parsePeso(f.contribution);
  // live figures from the dates
  const calc =
    f.startDate && f.endDate && f.endDate > f.startDate
      ? calcGroup({ contribution: contribution ?? 0, frequency: f.frequency, slotCount: 0, startDate: f.startDate, endDate: f.endDate, adminFee: 0 })
      : null;
  const offDate = !!calc && calc.periods > 0 && calc.endDate !== f.endDate;

  if (!data) return null;

  const set = (k: keyof ReturnType<typeof blank>) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setF((x) => ({ ...x, [k]: e.target.value }));

  function validate() {
    const e: Record<string, string> = {};
    if (f.name.trim().length < 2) e.name = "Enter a group name.";
    else if (data!.db.groups.some((g) => g.name.toLowerCase() === f.name.trim().toLowerCase())) e.name = "A group with this name already exists.";
    if (!contribution) e.contribution = "Enter the contribution amount.";
    if (!f.startDate) e.startDate = "Choose the start date.";
    if (!f.endDate) e.endDate = "Choose the end date.";
    else if (f.startDate && f.endDate <= f.startDate) e.endDate = "The End Date must be after the Start Date.";
    else if (calc && calc.periods < 2) e.endDate = "These dates give only 1 payment period. Choose a later End Date.";
    setErrors(e);
    return !Object.keys(e).length;
  }

  async function save() {
    if (!validate() || !data) return;
    setBusy(true);
    setServerError(null);
    const r = await data.actions.createGroup({
      name: f.name,
      description: f.description,
      contribution: contribution!,
      frequency: f.frequency,
      startDate: f.startDate,
      endDate: f.endDate,
      adminFee: 0,
      graceDays: 0,
    });
    setBusy(false);
    if (r.ok) {
      onClose();
      if (r.id) router.push(`/groups/${r.id}`);
    } else setServerError(r.error);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      icon={UsersRound}
      title="Create Paluwagan Group"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} loadingText="Creating…">
            Create Paluwagan Group
          </Button>
        </>
      }
    >
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field label="Group Name" required error={errors.name} className="sm:col-span-2">
          <Input value={f.name} onChange={set("name")} maxLength={60} placeholder="e.g. Group B" invalid={!!errors.name} data-autofocus />
        </Field>
        <Field label="Contribution Amount" required error={errors.contribution}>
          <MoneyInput value={f.contribution} onChange={set("contribution")} invalid={!!errors.contribution} />
        </Field>
        <Field label="Payment Frequency" required>
          <Select value={f.frequency} onChange={set("frequency")}>
            {FREQUENCIES.map((fr) => (
              <option key={fr} value={fr}>
                {frequencyLabel(fr)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Start Date" required error={errors.startDate}>
          <Input type="date" value={f.startDate} onChange={set("startDate")} invalid={!!errors.startDate} />
        </Field>
        <Field label="End Date" required error={errors.endDate} hint={offDate ? <span>Last due date: {formatDate(calc!.endDate)}</span> : undefined}>
          <Input type="date" value={f.endDate} min={f.startDate || undefined} onChange={set("endDate")} invalid={!!errors.endDate} />
        </Field>
        <Field label="Group Description" className="sm:col-span-2">
          <Textarea value={f.description} onChange={set("description")} maxLength={300} className="min-h-14" />
        </Field>
        <button type="submit" hidden />
      </form>

      <div className="mt-5 rounded-xl border border-line bg-slate-50/60 p-4" aria-live="polite">
        <p className="mb-2 flex items-center gap-2 text-[13px] font-medium text-ink">
          <Calculator className="size-4 text-primary-700" /> Summary
        </p>
        {calc && calc.periods >= 2 ? (
          <p className="num text-sm text-ink">
            <b>{calc.periods}</b> payment periods · <b>{calc.slots}</b> slots · Payout <b>{contribution ? formatPeso(calc.payoutPerSlot) : "—"}</b> each · {formatDate(calc.dueDates[0])} to {formatDate(calc.endDate)}
          </p>
        ) : (
          <p className="text-[13px] text-muted">Choose the Start Date and End Date to see the number of slots and the payout.</p>
        )}
        <p className="mt-1.5 text-xs text-muted">One slot per payment period. Payout = contribution × number of periods. The group starts collecting once every slot has a member.</p>
      </div>
      {serverError && (
        <Callout tone="error" icon={AlertTriangle} className="mt-4">
          {serverError}
        </Callout>
      )}
    </Modal>
  );
}

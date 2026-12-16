"use client";

import { AlertTriangle, ArrowLeft, ChevronDown, UserPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatPeso, frequencyLabel, todayISO } from "@/lib/format";
import { useData } from "@/lib/store";
import type { ID } from "@/lib/types";
import { Modal } from "@/components/ui/modal";
import { Button, Callout, Field, Input, Textarea } from "@/components/ui/primitives";
import { MembershipFields, type MembershipValue } from "./membership-fields";
import { PersonPicker } from "./person-picker";

const BLANK = { fullName: "", contactNumber: "", messengerName: "", address: "", notes: "" };

/**
 * "Add Member" opened from a group (group page or Payout Schedule).
 * The group is already known. Pick an existing person, or click "Add a new
 * person" to type the new person's details in this same pop-up. Saving a new
 * person creates them and adds them to the group in one save.
 */
export function GroupAddMemberModal({ open, onClose, groupId }: { open: boolean; onClose: () => void; groupId: ID | null }) {
  const data = useData();
  const [mode, setMode] = useState<"pick" | "new">("pick");
  const [personId, setPersonId] = useState<ID | null>(null);
  const [f, setF] = useState(BLANK);
  const [more, setMore] = useState(false);
  const [join, setJoin] = useState<MembershipValue>({ groupId: "", joinedAt: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // Switching to "new person": put the cursor in the name (not on phones, so the keyboard doesn't jump up)
  useEffect(() => {
    if (mode === "new" && window.matchMedia("(pointer: fine)").matches) nameRef.current?.focus();
  }, [mode]);

  /* eslint-disable react-hooks/set-state-in-effect -- reset when opened */
  useEffect(() => {
    if (!open) return;
    setMode("pick");
    setPersonId(null);
    setF(BLANK);
    setMore(false);
    setJoin({ groupId: groupId ?? "", joinedAt: todayISO() });
    setErrors({});
    setServerError(null);
  }, [open, groupId]);
  /* eslint-enable react-hooks/set-state-in-effect */

  if (!data || !groupId) return null;
  const g = data.idx.group.get(groupId);
  if (!g) return null;
  const slots = data.idx.groupSlots.get(groupId) ?? { filled: g.slotCount, total: g.slotCount };
  const taken = data.db.slots.some((s) => s.groupId === groupId && s.holderId === personId);
  const dupe =
    mode === "new" && f.fullName.trim().length > 2 && data.db.people.find((p) => p.fullName.toLowerCase() === f.fullName.trim().toLowerCase());
  const set = (k: keyof typeof BLANK) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  function validate() {
    const e: Record<string, string> = {};
    if (mode === "pick" && !personId) e.person = "Choose a person, or add a new one.";
    if (mode === "new") {
      if (f.fullName.trim().length < 2) e.fullName = "Enter the full name.";
      if (f.contactNumber.trim() && !/^(\+?63|0)9\d{2}[\s-]?\d{3}[\s-]?\d{4}$/.test(f.contactNumber.trim()))
        e.contactNumber = "Use a PH mobile number, e.g. 0917 123 4567.";
    }
    if (!join.joinedAt) e.joinedAt = "Enter the date joined.";
    else if (join.joinedAt > todayISO()) e.joinedAt = "Cannot be in the future.";
    setErrors(e);
    return !Object.keys(e).length;
  }

  async function save() {
    if (!data || !validate()) return;
    setBusy(true);
    setServerError(null);
    const r =
      mode === "new"
        ? await data.actions.addPerson(f, { groupId: groupId!, joinedAt: join.joinedAt })
        : await data.actions.assignSlot(groupId!, personId!, join.joinedAt);
    setBusy(false);
    if (r.ok) onClose();
    else setServerError(r.error);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      size="lg"
      icon={UserPlus}
      title={`Add Member to ${g.name}`}
      description={<span>{`${formatPeso(g.contribution)} ${frequencyLabel(g.frequency)} · ${slots.filled} of ${slots.total} slots filled`}</span>}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy} loadingText="Saving…" disabled={mode === "pick" && (!personId || taken)}>
            Add Member
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {mode === "pick" ? (
          <Field label="Member" required error={errors.person}>
            <PersonPicker value={personId} onChange={setPersonId} onCreateNew={() => setMode("new")} autoFocus />
          </Field>
        ) : (
          <div className="space-y-4 rounded-xl border border-line bg-slate-50/50 p-3 sm:p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-semibold text-ink">New person</p>
              <button type="button" onClick={() => setMode("pick")} className="inline-flex items-center gap-1 text-[13px] text-primary-700 hover:underline" disabled={busy}>
                <ArrowLeft className="size-3.5" /> Choose an existing person
              </button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Member's Full Name" required error={errors.fullName} className="sm:col-span-2">
                <Input ref={nameRef} value={f.fullName} onChange={set("fullName")} maxLength={80} autoComplete="off" invalid={!!errors.fullName} />
              </Field>
              <Field label="Contact Number" error={errors.contactNumber}>
                <Input type="tel" inputMode="tel" value={f.contactNumber} onChange={set("contactNumber")} placeholder="0917 123 4567" maxLength={20} invalid={!!errors.contactNumber} />
              </Field>
            </div>
            <button type="button" onClick={() => setMore((x) => !x)} className="inline-flex items-center gap-1 text-[13px] font-medium text-primary-700 hover:underline" aria-expanded={more}>
              <ChevronDown className={`size-4 transition-transform ${more ? "rotate-180" : ""}`} /> Messenger name, address and notes (optional)
            </button>
            {more && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Messenger name">
                  <Input value={f.messengerName} onChange={set("messengerName")} maxLength={80} />
                </Field>
                <Field label="Address">
                  <Input value={f.address} onChange={set("address")} maxLength={160} />
                </Field>
                <Field label="Notes" className="sm:col-span-2">
                  <Textarea value={f.notes} onChange={set("notes")} maxLength={500} />
                </Field>
              </div>
            )}
            {dupe && (
              <Callout tone="warning" icon={AlertTriangle} title="Possible duplicate">
                {dupe.fullName} is already a member record. Choose them instead, or save to create a second record.
              </Callout>
            )}
          </div>
        )}

        <MembershipFields value={join} onChange={setJoin} errors={errors} personId={mode === "pick" ? personId ?? undefined : undefined} lockGroup />

        {serverError && (
          <Callout tone="error" icon={AlertTriangle}>
            {serverError}
          </Callout>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

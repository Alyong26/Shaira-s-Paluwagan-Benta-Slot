/**
 * Pure business rules from the blueprint. No React, no I/O.
 * When the backend is built these rules move to the server unchanged;
 * the UI keeps using them only for previews.
 */
import { addDays, addPeriods, daysBetween, formatDate, formatPeso } from "./format";
import type {
  Alert,
  Cents,
  Contribution,
  DB,
  Group,
  GroupStoredStatus,
  ID,
  ISODate,
  Payout,
  Person,
  Slot,
  SlotSale,
} from "./types";

/* ------------------------------------------------- group calculations --- */

export interface GroupCalc {
  periods: number;
  /** one slot per period */
  slots: number;
  dueDates: ISODate[];
  /** payout date per position (index 0 = position 1) */
  payoutDates: ISODate[];
  endDate: ISODate;
  pot: Cents;
  payoutPerSlot: Cents;
  totalPerSlot: Cents;
  expectedTotal: Cents;
}

/** One due date per period, starting on the start date (used for older groups saved before End Date existed). */
export function generateDates(startDate: ISODate, frequency: Group["frequency"], count: number): ISODate[] {
  return Array.from({ length: Math.max(0, count) }, (_, i) => addPeriods(startDate, frequency, i));
}

const MAX_PERIODS = 520;

/** Every due date from the start date up to and including the end date (start, then every week / 15 days / month). */
export function datesUntil(startDate: ISODate, frequency: Group["frequency"], endDate: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let i = 0; i < MAX_PERIODS; i++) {
    const d = addPeriods(startDate, frequency, i);
    if (d > endDate) break;
    out.push(d);
  }
  return out;
}

/**
 * Group figures. The DATES decide everything: one payment period per due date
 * from Start Date to End Date, one slot per period, and
 * payout = contribution × periods. Position N is paid on period N's due date.
 * Older groups without an End Date use their member count (same as before).
 * Values the admin edited (dueDates, payoutDates, payoutAmount) win.
 */
export function calcGroup(
  g: Pick<Group, "contribution" | "frequency" | "slotCount" | "startDate" | "adminFee"> & Partial<Pick<Group, "dueDates" | "payoutDates" | "payoutAmount" | "endDate">>
): GroupCalc {
  const dueDates = g.dueDates?.length
    ? g.dueDates
    : g.endDate
      ? datesUntil(g.startDate, g.frequency, g.endDate)
      : generateDates(g.startDate, g.frequency, g.slotCount);
  const periods = dueDates.length;
  const payoutDates = g.payoutDates?.length === periods ? g.payoutDates : dueDates.slice();
  const pot = g.contribution * periods;
  return {
    periods,
    slots: periods,
    dueDates,
    payoutDates,
    endDate: dueDates[dueDates.length - 1] ?? g.startDate,
    pot,
    payoutPerSlot: g.payoutAmount ?? pot - g.adminFee,
    totalPerSlot: g.contribution * periods,
    expectedTotal: pot * periods,
  };
}

/* ------------------------------------------------------------ statuses --- */

/** Client-confirmed: only Paid, Unpaid, Overdue. A part-paid period stays Unpaid (or Overdue) until paid in full. */
export type ContributionStatus = "Paid" | "Overdue" | "Unpaid";
export type PayoutStatus = "Scheduled" | "Due" | "Released" | "Delayed";

/**
 * Client rule: Paid only once the admin approves it; Overdue as soon as the due
 * date has passed and it is still unpaid; otherwise Unpaid. (No grace period.)
 */
export function contributionStatus(c: Contribution, paid: Cents, today: ISODate): ContributionStatus {
  if (paid >= c.amountDue) return "Paid";
  if (daysBetween(c.dueDate, today) > 0) return "Overdue";
  return "Unpaid";
}

export function payoutStatus(p: Payout, today: ISODate): PayoutStatus {
  if (p.release) return "Released";
  const d = daysBetween(today, p.scheduledDate);
  if (d < 0) return "Delayed";
  if (d <= 7) return "Due";
  return "Scheduled";
}

/* --------------------------------------------------------------- index --- */

export interface SlotSummary {
  totalDue: Cents;
  paid: Cents;
  balance: Cents;
  nextDue: ISODate | null;
  overdueCount: number;
  overdueAmount: Cents;
}

export interface PersonSummary {
  isMember: boolean;
  isBuyer: boolean;
  slotsHeld: Slot[];
  paid: Cents;
  balance: Cents;
  overdueCount: number;
  overdueAmount: Cents;
  nextDue: ISODate | null;
  incomplete: boolean;
}

export interface Index {
  today: ISODate;
  person: Map<ID, Person>;
  group: Map<ID, Group>;
  slot: Map<ID, Slot>;
  payoutBySlot: Map<ID, Payout>;
  contributionsBySlot: Map<ID, Contribution[]>;
  paid: Map<ID, Cents>;
  cStatus: Map<ID, ContributionStatus>;
  pStatus: Map<ID, PayoutStatus>;
  groupStatus: Map<ID, GroupStoredStatus>;
  /** slots from the dates (total) and how many have a member (filled) */
  groupSlots: Map<ID, { total: number; filled: number }>;
  slotSummary: Map<ID, SlotSummary>;
  personSummary: Map<ID, PersonSummary>;
  /** the live (non-cancelled) sale on a slot, if any */
  activeSale: Map<ID, SlotSale>;
  alerts: Alert[];
}

export function buildIndex(db: DB, today: ISODate): Index {
  const person = new Map(db.people.map((p) => [p.id, p]));
  const group = new Map(db.groups.map((g) => [g.id, g]));
  const slot = new Map(db.slots.map((s) => [s.id, s]));
  const payoutBySlot = new Map(db.payouts.map((p) => [p.slotId, p]));

  const paid = new Map<ID, Cents>();
  for (const pay of db.payments) {
    if (pay.voided) continue;
    for (const a of pay.allocations) paid.set(a.contributionId, (paid.get(a.contributionId) ?? 0) + a.amount);
  }

  const contributionsBySlot = new Map<ID, Contribution[]>();
  const cStatus = new Map<ID, ContributionStatus>();
  for (const c of db.contributions) {
    const list = contributionsBySlot.get(c.slotId) ?? [];
    list.push(c);
    contributionsBySlot.set(c.slotId, list);
    cStatus.set(c.id, contributionStatus(c, paid.get(c.id) ?? 0, today));
  }
  for (const list of contributionsBySlot.values()) list.sort((a, b) => a.period - b.period);

  const pStatus = new Map(db.payouts.map((p) => [p.id, payoutStatus(p, today)]));

  const groupStatus = new Map<ID, GroupStoredStatus>();
  const groupSlots = new Map<ID, { total: number; filled: number }>();
  for (const g of db.groups) {
    const slots = db.slots.filter((s) => s.groupId === g.id);
    const payouts = db.payouts.filter((p) => p.groupId === g.id);
    const total = calcGroup(g).slots;
    const filled = slots.length;
    groupSlots.set(g.id, { total, filled });
    let st: GroupStoredStatus;
    // One slot per payment period. Open while slots are free (no contributions are due),
    // Full when every slot is taken but the start date has not come, then Active.
    if (g.status) st = g.status;
    else if (total > 0 && filled >= total && payouts.length > 0 && payouts.every((p) => p.release)) st = "Completed";
    else if (total === 0 || filled < total) st = "Open";
    else if (daysBetween(g.startDate, today) >= 0) st = "Active";
    else st = "Full";
    groupStatus.set(g.id, st);
  }

  const slotSummary = new Map<ID, SlotSummary>();
  for (const s of db.slots) {
    const list = contributionsBySlot.get(s.id) ?? [];
    let totalDue = 0,
      pd = 0,
      overdueCount = 0,
      overdueAmount = 0;
    let nextDue: ISODate | null = null;
    for (const c of list) {
      const p = paid.get(c.id) ?? 0;
      totalDue += c.amountDue;
      pd += Math.min(p, c.amountDue);
      const st = cStatus.get(c.id);
      if (st === "Overdue") {
        overdueCount++;
        overdueAmount += c.amountDue - p;
      }
      if (st !== "Paid" && !nextDue) nextDue = c.dueDate;
    }
    slotSummary.set(s.id, { totalDue, paid: pd, balance: totalDue - pd, nextDue, overdueCount, overdueAmount });
  }

  const activeSale = new Map<ID, SlotSale>();
  for (const sale of db.sales) if (sale.status !== "Cancelled") activeSale.set(sale.slotId, sale);

  const personSummary = new Map<ID, PersonSummary>();
  for (const p of db.people) {
    const myContribs = db.contributions.filter((c) => c.payerId === p.id);
    let pd = 0,
      due = 0,
      overdueCount = 0,
      overdueAmount = 0;
    let nextDue: ISODate | null = null;
    for (const c of myContribs) {
      const amt = Math.min(paid.get(c.id) ?? 0, c.amountDue);
      pd += amt;
      due += c.amountDue;
      const st = cStatus.get(c.id);
      if (st === "Overdue") {
        overdueCount++;
        overdueAmount += c.amountDue - amt;
      }
      if (st !== "Paid" && (!nextDue || c.dueDate < nextDue)) nextDue = c.dueDate;
    }
    personSummary.set(p.id, {
      isMember: db.slots.some((s) => s.originalMemberId === p.id),
      isBuyer: db.sales.some((s) => s.buyerId === p.id && s.status !== "Cancelled"),
      slotsHeld: db.slots.filter((s) => s.holderId === p.id),
      paid: pd,
      balance: due - pd,
      overdueCount,
      overdueAmount,
      nextDue,
      // Only a missing contact number makes a record incomplete (Messenger name is optional)
      incomplete: !p.contactNumber.trim(),
    });
  }

  const idx: Index = {
    today,
    person,
    group,
    slot,
    payoutBySlot,
    contributionsBySlot,
    paid,
    cStatus,
    pStatus,
    groupStatus,
    groupSlots,
    slotSummary,
    personSummary,
    activeSale,
    alerts: [],
  };
  idx.alerts = deriveAlerts(db, idx);
  return idx;
}

/* ----------------------------------------------------------- Benta Slot --- */

/** Blueprint "Eligibility rules". Returns the reasons a slot cannot be sold (empty = eligible). */
export function saleBlockers(db: DB, idx: Index, slotId: ID, ignoreSaleId?: ID): string[] {
  const reasons: string[] = [];
  const s = idx.slot.get(slotId);
  if (!s) return ["Slot not found."];
  const payout = idx.payoutBySlot.get(slotId);
  const g = idx.group.get(s.groupId)!;
  const gs = idx.groupStatus.get(g.id);
  if (!s.holderId) reasons.push("The slot has no member assigned.");
  if (!payout || payout.release) reasons.push("The payout has already been released.");
  else if (daysBetween(idx.today, payout.scheduledDate) <= 0) reasons.push("The payout date is not in the future.");
  if (gs !== "Active" && gs !== "Full") reasons.push(`The group is ${gs}; only Active or Full groups can sell slots.`);
  const sold = db.sales.some(
    (x) => x.slotId === slotId && x.id !== ignoreSaleId && (x.status === "Transferred" || x.status === "Completed")
  );
  if (sold) reasons.push("This slot has already been sold once.");
  const pending = db.sales.some(
    (x) => x.slotId === slotId && x.id !== ignoreSaleId && (x.status === "Available" || x.status === "Reserved")
  );
  if (pending) reasons.push("Another sale is already pending on this slot.");
  const arrears = sellerArrears(db, idx, slotId);
  if (arrears.length > 0)
    reasons.push(`The seller has ${arrears.length} unpaid contribution(s) due before today on this slot.`);
  return reasons;
}

export function sellerArrears(db: DB, idx: Index, slotId: ID): Contribution[] {
  const s = idx.slot.get(slotId);
  if (!s) return [];
  return (idx.contributionsBySlot.get(slotId) ?? []).filter(
    (c) => c.payerId === (s.originalMemberId ?? s.holderId) && c.dueDate < idx.today && idx.cStatus.get(c.id) !== "Paid"
  );
}

/** Contributions still to be paid from `date` on. The seller keeps paying these after a Benta Slot transfer. */
export function takeoverContributions(idx: Index, slotId: ID, date: ISODate): Contribution[] {
  return (idx.contributionsBySlot.get(slotId) ?? []).filter(
    (c) => c.dueDate >= date && idx.cStatus.get(c.id) !== "Paid"
  );
}

/** Unpaid contributions of a person in a group, due on or before `date`. */
export function arrearsInGroup(db: DB, idx: Index, personId: ID, groupId: ID, date: ISODate): Contribution[] {
  return db.contributions.filter(
    (c) => c.groupId === groupId && c.payerId === personId && c.dueDate <= date && idx.cStatus.get(c.id) !== "Paid"
  );
}

export function remainingOn(idx: Index, c: Contribution): Cents {
  return Math.max(0, c.amountDue - (idx.paid.get(c.id) ?? 0));
}

/* -------------------------------------------------------------- alerts --- */

function deriveAlerts(db: DB, idx: Index): Alert[] {
  const out: Alert[] = [];
  const name = (id: ID | null | undefined) => (id ? idx.person.get(id)?.fullName ?? "Unknown" : "Unassigned");
  const ts = (d: ISODate) => `${d}T08:00:00`;

  // Overdue contributions, one alert per slot + payer
  const overdue = new Map<string, { c: Contribution[]; amount: Cents }>();
  for (const c of db.contributions) {
    if (idx.cStatus.get(c.id) !== "Overdue" || idx.group.get(c.groupId)?.archived) continue;
    const k = `${c.slotId}:${c.payerId}`;
    const e = overdue.get(k) ?? { c: [], amount: 0 };
    e.c.push(c);
    e.amount += remainingOn(idx, c);
    overdue.set(k, e);
  }
  for (const [k, e] of overdue) {
    const first = e.c[0];
    const g = idx.group.get(first.groupId)!;
    const s = idx.slot.get(first.slotId)!;
    out.push({
      key: `overdue:${k}:${e.c.map((c) => c.period).join("-")}`,
      severity: "warning",
      title: "Contribution overdue",
      description: `${name(first.payerId)} has ${e.c.length} unpaid contribution(s) past the due date in ${g.name} (position ${s.position}), totalling ₱${(e.amount / 100).toLocaleString("en-PH", { minimumFractionDigits: 2 })}. Approve the payment once it arrives.`,
      module: "Payments",
      href: first.payerId ? `/people/${first.payerId}` : `/groups/${g.id}`,
      recordLabel: `${name(first.payerId)} · ${g.name}`,
      detectedAt: ts(addDays(first.dueDate, 1)),
      kind: "derived",
    });
  }

  for (const p of db.payouts) {
    const st = idx.pStatus.get(p.id);
    const g = idx.group.get(p.groupId)!;
    // payouts are only released from Active groups (every slot filled); open groups get the "open slots" notice instead
    if (g.archived || idx.groupStatus.get(g.id) !== "Active") continue;
    const s = idx.slot.get(p.slotId)!;
    const label = `${g.name} · position ${s.position}`;
    if (st === "Delayed") {
      out.push({
        key: `payout-delayed:${p.id}`,
        severity: "error",
        title: "Payout delayed",
        description: `The payout of ${label} to ${name(s.holderId)} was scheduled for ${formatDate(p.scheduledDate)} and has not been released yet. Release it in Payout Release.`,
        module: "Payouts",
        href: `/payout-release?focus=${p.id}`,
        recordLabel: label,
        detectedAt: ts(addDays(p.scheduledDate, 1)),
        kind: "derived",
      });
    } else if (st === "Due") {
      const today = daysBetween(idx.today, p.scheduledDate) === 0;
      out.push({
        key: `payout-due:${p.id}`,
        severity: today ? "warning" : "info",
        title: today ? "Payout due today" : "Upcoming payout",
        description: `${label} pays ${name(s.holderId)} on ${formatDate(p.scheduledDate)}.`,
        module: "Payouts",
        href: `/payout-release?focus=${p.id}`,
        recordLabel: label,
        detectedAt: ts(addDays(p.scheduledDate, -7)),
        kind: "derived",
      });
    }
    if (!s.holderId && idx.groupStatus.get(g.id) === "Active") {
      out.push({
        key: `payout-norecipient:${p.id}`,
        severity: "error",
        title: "Payout with no assigned recipient",
        description: `${label} has no holder, but the group is already Active. Assign the slot through a recorded change.`,
        module: "Groups",
        href: `/groups/${g.id}`,
        recordLabel: label,
        detectedAt: ts(g.startDate),
        kind: "derived",
      });
    }
  }

  // Groups that have started but still have free slots: nothing is due until every slot is filled
  for (const g of db.groups) {
    if (g.archived) continue;
    const gs = idx.groupSlots.get(g.id)!;
    if (idx.groupStatus.get(g.id) !== "Open" || gs.total === 0 || daysBetween(g.startDate, idx.today) < 0) continue;
    out.push({
      key: `open-slots:${g.id}:${gs.filled}-${gs.total}`,
      severity: "warning",
      title: "Group still has open slots",
      description: `${g.name} still has open slots (${gs.filled} of ${gs.total}). Add members or change the End Date.`,
      module: "Groups",
      href: `/groups/${g.id}`,
      recordLabel: g.name,
      detectedAt: ts(g.startDate),
      kind: "derived",
    });
  }

  for (const sale of db.sales) {
    const s = idx.slot.get(sale.slotId)!;
    const g = idx.group.get(s.groupId)!;
    const label = `${g.name} · position ${s.position}`;
    if (sale.status === "Reserved") {
      out.push({
        key: `sale-reserved:${sale.id}`,
        severity: "warning",
        title: "Reserved slot waiting for buyer payment",
        description: `${name(sale.buyerId)} reserved ${label}. Click Record buyer payment once they pay, or cancel the reservation.`,
        module: "Benta Slot",
        href: `/benta-slot?focus=${sale.id}`,
        recordLabel: label,
        detectedAt: ts(sale.reservedAt ?? sale.listedAt),
        kind: "derived",
      });
    }
    if ((sale.status === "Transferred" || sale.status === "Completed") && !sale.sellerPaid) {
      out.push({
        key: `sale-proceeds:${sale.id}`,
        severity: "warning",
        title: "Seller not yet given the money",
        description: `${name(sale.sellerId)} has not been given the buyer's payment of ${formatPeso(sale.price)} for ${label}. Send it, then click Gave seller ${formatPeso(sale.price)}.`,
        module: "Benta Slot",
        href: `/benta-slot?focus=${sale.id}`,
        recordLabel: label,
        detectedAt: ts(sale.transferredAt ?? sale.listedAt),
        kind: "derived",
      });
    }
    if (sale.status === "Transferred" && sale.transferredAt) {
      if (s.holderId !== sale.buyerId) {
        out.push({
          key: `sale-integrity:${sale.id}`,
          severity: "critical",
          title: "Payout not pointing to the buyer",
          description: `${label} was transferred to ${name(sale.buyerId)}, but the payout still points to someone else. Review the slot before releasing any money.`,
          module: "Benta Slot",
          href: `/groups/${g.id}`,
          recordLabel: label,
          detectedAt: ts(sale.transferredAt),
          kind: "derived",
        });
      }
    }
  }

  // People record quality
  const seen = new Map<string, Person>();
  for (const p of db.people) {
    if (!p.active) continue;
    const ps = idx.personSummary.get(p.id)!;
    if (ps.incomplete) {
      out.push({
        key: `person-incomplete:${p.id}`,
        severity: "warning",
        title: "Incomplete person record",
        description: `${p.fullName} has no contact number. Add one so you can reach them about payments.`,
        module: "People",
        href: `/people/${p.id}`,
        recordLabel: p.fullName,
        detectedAt: ts(p.createdAt),
        kind: "derived",
      });
    }
    const norm = p.fullName.toLowerCase().replace(/\s+/g, " ").trim();
    const dup = seen.get(norm);
    if (dup) {
      out.push({
        key: `person-dup:${dup.id}:${p.id}`,
        severity: "warning",
        title: "Possible duplicate person",
        description: `${p.fullName} appears twice in People. Check whether both records are the same person.`,
        module: "People",
        href: `/people/${p.id}`,
        recordLabel: p.fullName,
        detectedAt: ts(p.createdAt),
        kind: "derived",
      });
    } else seen.set(norm, p);
  }

  // Monthly backup reminder (a free database has no point-in-time restore)
  const hasData = db.people.length > 0 || db.groups.length > 0;
  const lastBackup = db.settings.lastBackupAt?.slice(0, 10);
  if (hasData && (!lastBackup || daysBetween(lastBackup, idx.today) >= 30)) {
    out.push({
      key: `backup:${idx.today.slice(0, 7)}`,
      severity: "info",
      title: "Time to download a backup",
      description: `${lastBackup ? `Your last backup was on ${formatDate(lastBackup)}.` : "You have not downloaded a backup yet."} Go to Settings > Export Data, download the Full backup (.json) and the Excel file, and keep them somewhere safe (for example Google Drive).`,
      module: "System",
      href: "/settings",
      recordLabel: "Backup",
      detectedAt: ts(idx.today),
      kind: "derived",
    });
  }

  return out;
}

export const severityRank: Record<Alert["severity"], number> = { critical: 0, error: 1, warning: 2, info: 3 };

/* ------------------------------------------------ member-in-group view --- */

/** Client's three payment statuses for one member in one group (one slot). */
export type MemberPayStatus = "Paid" | "Unpaid" | "Overdue";

/**
 * Overdue if any period is past due and unpaid; otherwise the status of the
 * current period (Paid once recorded, Unpaid while not yet paid). A slot whose
 * every period is paid is Paid.
 */
export function slotPaymentStatus(idx: Index, slotId: ID): { status: MemberPayStatus; current: Contribution | null } {
  const list = idx.contributionsBySlot.get(slotId) ?? [];
  const overdue = list.find((c) => idx.cStatus.get(c.id) === "Overdue");
  if (overdue) return { status: "Overdue", current: overdue };
  const current = list.find((c) => idx.cStatus.get(c.id) !== "Paid" && c.dueDate <= idx.today) ?? list.find((c) => c.dueDate >= idx.today) ?? null;
  if (!current || idx.cStatus.get(current.id) === "Paid") return { status: "Paid", current };
  return { status: "Unpaid", current };
}

/** When the current holder joined: the Benta Slot transfer date for a buyer, else the assignment date. */
export function slotJoinedAt(db: DB, idx: Index, s: Slot): ISODate | null {
  if (s.holderId && s.originalMemberId && s.holderId !== s.originalMemberId) {
    const sale = db.sales.find((x) => x.slotId === s.id && x.buyerId === s.holderId && x.transferredAt);
    if (sale?.transferredAt) return sale.transferredAt;
  }
  return s.joinedAt ?? idx.group.get(s.groupId)?.createdAt ?? null;
}

/* ------------------------------------------------------- payout release --- */

export interface PayoutRow {
  po: Payout;
  slot: Slot;
  group: Group;
  /** who receives the payout: whoever holds the slot (the buyer after a Benta Slot transfer) */
  holder: Person | undefined;
  /** the original member when the slot was sold, shown as "Bought from …" */
  seller: Person | undefined;
  /** who pays the slot's contributions (the original member, also after a sale) */
  payer: Person | undefined;
  /** the payer's unpaid contributions on this slot due on or before today (info only, never blocks) */
  owed: Cents;
  delayed: boolean;
  ready: boolean;
  /** why a payout that is due cannot be released yet */
  waiting?: string;
}

/**
 * Payout Release lists. A payout belongs to a SLOT and goes to whoever holds it.
 * Ready = payout date today or past, not released, group Active and not archived,
 * slot has a holder, and no Available or Reserved Benta Slot sale on it.
 */
export function payoutRows(db: DB, idx: Index): { ready: PayoutRow[]; upcoming: PayoutRow[]; released: PayoutRow[] } {
  const ready: PayoutRow[] = [];
  const upcoming: PayoutRow[] = [];
  const released: PayoutRow[] = [];
  for (const po of db.payouts) {
    const group = idx.group.get(po.groupId);
    const slot = idx.slot.get(po.slotId);
    if (!group || !slot || group.archived) continue;
    const holder = slot.holderId ? idx.person.get(slot.holderId) : undefined;
    const sold = !!slot.originalMemberId && !!slot.holderId && slot.holderId !== slot.originalMemberId;
    const seller = sold ? idx.person.get(slot.originalMemberId!) : undefined;
    const payerId = slot.originalMemberId ?? slot.holderId;
    const payer = payerId ? idx.person.get(payerId) : undefined;
    const owed = (idx.contributionsBySlot.get(slot.id) ?? [])
      .filter((c) => c.payerId === payerId && c.dueDate <= idx.today && idx.cStatus.get(c.id) !== "Paid")
      .reduce((a, c) => a + remainingOn(idx, c), 0);
    const row: PayoutRow = { po, slot, group, holder, seller, payer, owed, delayed: false, ready: false };
    if (po.release) {
      released.push(row);
      continue;
    }
    const sale = idx.activeSale.get(slot.id);
    const openSale = !!sale && (sale.status === "Available" || sale.status === "Reserved");
    const st = idx.groupStatus.get(group.id);
    const due = po.scheduledDate <= idx.today;
    row.delayed = po.scheduledDate < idx.today;
    const gs = idx.groupSlots.get(group.id);
    if (openSale) row.waiting = "Finish or cancel the Benta Slot sale first";
    else if (st === "Open") row.waiting = `The group still has open slots (${gs?.filled ?? 0} of ${gs?.total ?? 0})`;
    else if (!holder) row.waiting = "The slot has no member";
    // A Full group (every slot filled, not started yet) just waits for its dates: "Releases on [date]".
    row.ready = due && !row.waiting && st === "Active";
    (row.ready ? ready : upcoming).push(row);
  }
  ready.sort((a, b) => a.po.scheduledDate.localeCompare(b.po.scheduledDate) || a.slot.position - b.slot.position);
  upcoming.sort((a, b) => a.po.scheduledDate.localeCompare(b.po.scheduledDate) || a.slot.position - b.slot.position);
  released.sort((a, b) => b.po.release!.date.localeCompare(a.po.release!.date) || b.po.release!.recordedAt.localeCompare(a.po.release!.recordedAt));
  return { ready, upcoming, released };
}

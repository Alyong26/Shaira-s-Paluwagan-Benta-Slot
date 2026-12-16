import { calcGroup } from "./domain";
import type { Contribution, DB, Group, ID, Payout, Slot } from "./types";

let counter = 0;
const RAND = "0123456789ABCDEFGHJKLMNPQRSTUVWXYZ";
/**
 * Unique id with a readable prefix, e.g. PAY-MJ5K2X9A-7QH3.
 * Full timestamp + counter + random part, so ids never repeat across
 * sessions, devices or days (records are stored permanently).
 */
export function newId(prefix: string): ID {
  counter = (counter + 1) % 1296;
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => RAND[b % RAND.length]).join("");
  return `${prefix}-${Date.now().toString(36).toUpperCase()}${counter.toString(36).toUpperCase().padStart(2, "0")}-${rand}`;
}

/** Slots and their scheduled payouts are created together with the group. */
export function makeGroupSeats(g: Group, id: (p: string) => ID = newId): { slots: Slot[]; payouts: Payout[] } {
  const calc = calcGroup(g);
  const slots: Slot[] = [];
  const payouts: Payout[] = [];
  for (let pos = 1; pos <= g.slotCount; pos++) {
    const slot: Slot = { id: id("SLT"), groupId: g.id, position: pos, originalMemberId: null, holderId: null };
    slots.push(slot);
    payouts.push({
      id: id("PO"),
      slotId: slot.id,
      groupId: g.id,
      scheduledDate: calc.payoutDates[pos - 1],
      scheduledAmount: calc.payoutPerSlot,
      voidedReleases: [],
    });
  }
  return { slots, payouts };
}

/** "The system then creates that slot's full contribution schedule." */
export function makeSchedule(g: Group, slot: Slot, personId: ID, id: (p: string) => ID = newId): Contribution[] {
  return calcGroup(g).dueDates.map((dueDate, i) => ({
    id: id("CON"),
    slotId: slot.id,
    groupId: g.id,
    period: i + 1,
    dueDate,
    amountDue: g.contribution,
    payerId: personId,
  }));
}

/**
 * Slots come from the dates: one slot per payment period (Start Date to End
 * Date). Members fill slots; a slot's position never changes, so its payout
 * date stays put when someone else leaves. Whenever a member joins or leaves,
 * or the End Date changes, this brings contributions and payouts in line:
 *  - every slot's payout = contribution × periods, paid on its period's due date
 *  - contributions exist only while EVERY slot is filled (an open group has
 *    nothing due, so each period always collects the full payout amount)
 * Paid periods and released payouts are never removed or changed.
 */
export function resyncGroup(d: DB, groupId: ID, id: (p: string) => ID = newId) {
  const g = d.groups.find((x) => x.id === groupId);
  if (!g) return;
  const slots = d.slots.filter((s) => s.groupId === groupId).sort((a, b) => a.position - b.position);
  g.slotCount = slots.length;
  g.dueDates = undefined;
  g.payoutDates = undefined;
  g.payoutAmount = undefined;
  const calc = calcGroup(g);
  const full = calc.slots > 0 && slots.length >= calc.slots;
  const paidIds = new Set<ID>();
  const touched = new Set<ID>(); // in any payment, even a voided one: keep for history
  for (const p of d.payments)
    for (const a of p.allocations) {
      touched.add(a.contributionId);
      if (!p.voided) paidIds.add(a.contributionId);
    }
  for (const s of slots) {
    const mine = d.contributions.filter((c) => c.slotId === s.id);
    for (let i = 0; i < calc.periods; i++) {
      const ex = mine.find((c) => c.period === i + 1);
      if (ex) {
        if (!paidIds.has(ex.id)) {
          ex.dueDate = calc.dueDates[i];
          ex.amountDue = g.contribution;
        }
      } else if (full && s.holderId) {
        // The original member always pays, even after the slot's payout was sold.
        d.contributions.push({ id: id("CON"), slotId: s.id, groupId, period: i + 1, dueDate: calc.dueDates[i], amountDue: g.contribution, payerId: s.originalMemberId ?? s.holderId });
      }
    }
    // drop periods past the End Date, and everything not yet paid while slots are open
    const drop = new Set(mine.filter((c) => !touched.has(c.id) && (c.period > calc.periods || !full)).map((c) => c.id));
    if (drop.size) d.contributions = d.contributions.filter((c) => !drop.has(c.id));
    const date = calc.payoutDates[s.position - 1] ?? calc.endDate;
    const po = d.payouts.find((p) => p.slotId === s.id);
    if (!po) {
      d.payouts.push({ id: id("PO"), slotId: s.id, groupId, scheduledDate: date, scheduledAmount: calc.payoutPerSlot, voidedReleases: [] });
    } else if (!po.release) {
      po.scheduledDate = date;
      po.scheduledAmount = calc.payoutPerSlot;
    }
  }
}

/** Free payout positions of a group, lowest first. */
export function openPositions(d: DB, groupId: ID): number[] {
  const g = d.groups.find((x) => x.id === groupId);
  if (!g) return [];
  const taken = new Set(d.slots.filter((s) => s.groupId === groupId).map((s) => s.position));
  return Array.from({ length: calcGroup(g).slots }, (_, i) => i + 1).filter((p) => !taken.has(p));
}

/** Adds a member in the next open slot (lowest free payout position), then recalculates the group. */
export function addMemberSlot(d: DB, groupId: ID, personId: ID, joinedAt: string, id: (p: string) => ID = newId): Slot {
  const position = openPositions(d, groupId)[0];
  if (!position) throw new Error("All slots in this group are filled.");
  const slot: Slot = { id: id("SLT"), groupId, position, originalMemberId: personId, holderId: personId, joinedAt };
  d.slots.push(slot);
  resyncGroup(d, groupId, id);
  return slot;
}

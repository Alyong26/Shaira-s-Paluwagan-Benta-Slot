"use client";

/**
 * DATA LAYER
 * ----------
 * All data is loaded from Supabase when the admin signs in and kept in memory
 * while the app is open. Every action:
 *   - refuses to run while offline (financial actions need the server),
 *   - waits for the previous save to finish (actions run one at a time),
 *   - re-reads the LATEST state before validating (no stale double-submits),
 *   - applies the business rules, writes ledger + audit entries,
 *   - saves only the changed records to Supabase in one transaction,
 *   - returns { ok, error } so the UI can show actionable messages.
 * Nothing is shown as saved until the database confirms it.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useToast } from "@/components/ui/toast";
import {
  arrearsInGroup,
  buildIndex,
  calcGroup,
  remainingOn,
  saleBlockers,
  type Index,
} from "./domain";
import { addPeriods, daysBetween, formatDate, formatPeso, frequencyLabel, todayISO } from "./format";
import { addMemberSlot, newId, resyncGroup } from "./records";
import { loadDb, saveDiff, StaleError } from "./persist";
import { supabase, toLoginEmail } from "./supabase";
import type {
  Alert,
  AuditLog,
  Cents,
  DB,
  Frequency,
  Group,
  GroupManualStatus,
  ID,
  ISODate,
  LedgerEntry,
  Payment,
  PaymentMethod,
  Person,
  Settings,
} from "./types";

export type Result = { ok: true; id?: ID } | { ok: false; error: string; code?: "duplicate" | "offline" | "validation" };

type Outcome =
  | { ok: true; next: DB; toast?: { title: string; description?: string }; id?: ID }
  | { ok: false; error: string; code?: "duplicate" | "offline" | "validation"; next?: DB; title?: string; critical?: boolean };

export interface PersonInput {
  fullName: string;
  contactNumber: string;
  messengerName: string;
  address?: string;
  notes?: string;
}
export interface GroupInput {
  name: string;
  description?: string;
  contribution: Cents;
  frequency: Frequency;
  startDate: ISODate;
  /** required: the due dates run from startDate to here; one slot per period */
  endDate: ISODate;
  adminFee: Cents;
  graceDays: number;
  status?: GroupManualStatus;
}
/** Joining a group from the Add Member panel or "Add to Another Group". */
export interface JoinInput {
  groupId: ID;
  joinedAt: ISODate;
}
export interface MoneyIn {
  amount: Cents;
  date: ISODate;
  method: PaymentMethod;
  reference?: string;
  notes?: string;
}

const MAX_ATTEMPTS = 5;
const LOCK_MS = 60_000;

function useStoreValue() {
  const toast = useToast();
  const [db, setDb] = useState<DB | null>(null);
  const ref = useRef<DB | null>(null);
  const revision = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const busy = useRef(new Set<string>());
  const [today, setToday] = useState(todayISO);
  const [online, setOnline] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** First-load progress for the loading screen */
  const [progress, setProgress] = useState<{ pct: number; label: string }>({ pct: 0, label: "Checking your sign-in" });

  /* ------------------------------------------------------------- session --- */
  const [session, setSession] = useState<{ status: "unknown" | "out" | "in"; reason?: "expired" | "logout" }>({ status: "unknown" });
  const attempts = useRef<{ count: number; lockedUntil: number }>({ count: 0, lockedUntil: 0 });
  const pendingAudit = useRef<AuditLog[]>([]);
  const adminName = db?.settings.adminName ?? "Shaira";
  const adminLabel = `${adminName} (Admin)`;

  const clearData = useCallback(() => {
    ref.current = null;
    revision.current = 0;
    setDb(null);
  }, []);

  /* eslint-disable react-hooks/set-state-in-effect -- read browser-only state after mount */
  useEffect(() => {
    setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    const t = setInterval(() => setToday(todayISO()), 60_000);
    let sub: { unsubscribe: () => void } | undefined;
    try {
      const sb = supabase();
      sb.auth.getSession().then(({ data }) => setSession({ status: data.session ? "in" : "out" }));
      sub = sb.auth.onAuthStateChange((event) => {
        if (event === "SIGNED_OUT") {
          clearData();
          setSession((s) => (s.status === "out" ? s : { status: "out", reason: s.reason }));
        }
      }).data.subscription;
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
      setSession({ status: "out" });
    }
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      clearInterval(t);
      sub?.unsubscribe();
    };
  }, [clearData]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const audit = useCallback(
    (d: DB | null, action: AuditLog["action"], entity: string, summary: string, extra: Partial<AuditLog> = {}) => {
      const line: AuditLog = { id: newId("AUD"), at: new Date().toISOString(), admin: adminLabel, action, entity, summary, ...extra };
      if (d) enrichActivity(d, line);
      if (d) d.audit.unshift(line);
      else pendingAudit.current.unshift(line);
    },
    [adminLabel]
  );

  /** Runs fn after every earlier save has finished, so saves never overlap. */
  const serial = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    const p = queue.current.then(fn, fn);
    queue.current = p.catch(() => undefined);
    return p;
  }, []);

  /* -------------------------------------------------------------- loading --- */
  const loading = useRef(false);
  const load = useCallback(async () => {
    if (ref.current || loading.current) return;
    loading.current = true;
    setLoadError(null);
    setProgress({ pct: 5, label: "Signing you in" });
    try {
      const loaded = await loadDb((pct, label) => setProgress({ pct, label }));
      let cur = loaded.db;
      revision.current = loaded.revision;
      if (pendingAudit.current.length) {
        // Sign-in events recorded before the data was loaded
        setProgress({ pct: 95, label: "Finishing up" });
        const next = structuredClone(cur);
        next.audit.unshift(...pendingAudit.current);
        try {
          revision.current = await saveDiff(cur, next, revision.current);
          cur = next;
          pendingAudit.current = [];
        } catch {
          /* not critical: try again with the next action */
        }
      }
      // Groups made before End Date existed: save their current last due date as the
      // End Date. Nothing else changes (slots = members, same periods and payouts).
      const legacy = cur.groups.filter((g) => !g.endDate);
      if (legacy.length && navigator.onLine) {
        const next = structuredClone(cur);
        for (const g of next.groups) {
          if (g.endDate) continue;
          const c = calcGroup(g);
          g.endDate = g.slotCount > 0 ? c.endDate : addPeriods(g.startDate, g.frequency, 1);
          audit(next, "edit", "Group", `Saved End Date ${formatDate(g.endDate)} for ${g.name} (existing group; members, periods, payments and payouts unchanged)`, { entityId: g.id });
        }
        try {
          revision.current = await saveDiff(cur, next, revision.current);
          cur = next;
        } catch {
          /* another device saved first: it will be done on the next load */
        }
      }
      ref.current = cur;
      setProgress({ pct: 100, label: "Ready" });
      setDb(cur);
    } catch (e) {
      setLoadError(`Could not load your data: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      loading.current = false;
    }
  }, [audit]);

  /** Re-reads everything from the server (used after another tab saved first). */
  const reload = useCallback(async () => {
    const loaded = await loadDb();
    revision.current = loaded.revision;
    ref.current = loaded.db;
    setDb(loaded.db);
  }, []);

  const idx = useMemo<Index | null>(() => (db ? buildIndex(db, today) : null), [db, today]);

  /* ------------------------------------------------------ live sync --- */
  // Picks up changes saved from another device or tab: instantly through
  // Supabase Realtime, plus a check every 30 seconds while the page is visible
  // and right away when you come back to the tab. Reloads only when nothing
  // is being saved here.
  const hasDb = db !== null;
  const lastSync = useRef(0);
  useEffect(() => {
    if (!hasDb) return;
    let stop = false;
    const check = async (knownRevision?: number) => {
      if (stop || !navigator.onLine || busy.current.size || !ref.current) return;
      if (knownRevision === undefined) {
        // timer / tab focus: ask the server (at most every 5 seconds)
        if (document.hidden || Date.now() - lastSync.current < 5_000) return;
        lastSync.current = Date.now();
        const r = await supabase().from("app_state").select("revision").eq("id", 1).single();
        if (r.error) return;
        knownRevision = Number(r.data.revision);
      }
      // never go backwards, and skip our own saves (already applied here)
      if (stop || knownRevision <= revision.current || busy.current.size) return;
      const target = knownRevision;
      await serial(async () => {
        // a queued earlier reload may already have brought us up to date
        if (busy.current.size || target <= revision.current) return;
        await reload();
        toast.push({ kind: "info", title: "Updated", description: "Changes made on another device were loaded." });
      }).catch(() => undefined);
    };
    // Instant: Supabase Realtime sends an event whenever any device saves.
    let channel: ReturnType<ReturnType<typeof supabase>["channel"]> | null = null;
    try {
      channel = supabase()
        .channel("app-state-sync")
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "app_state" }, (payload) => {
          // the event carries the new revision, so no extra request is needed
          const rev = Number((payload.new as { revision?: number } | undefined)?.revision);
          check(Number.isFinite(rev) && rev > 0 ? rev : undefined);
        })
        .subscribe();
    } catch {
      /* the timer below still keeps data fresh */
    }
    // Backup: a regular check, in case the live connection drops.
    const t = setInterval(() => check(), 30_000);
    const onVisible = () => !document.hidden && check();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      stop = true;
      clearInterval(t);
      if (channel) supabase().removeChannel(channel).catch(() => undefined);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [hasDb, serial, reload, toast]);

  /* ----------------------------------------------------------- run action --- */
  const run = useCallback(
    async (lockKey: string, fn: (d: DB, ix: Index) => Outcome, opts: { silentErrorCodes?: string[] } = {}): Promise<Result> => {
      if (!navigator.onLine) {
        const error = "You are currently offline. Financial transactions cannot be approved until the server connection is restored.";
        toast.push({ kind: "error", title: "You are offline", description: error });
        return { ok: false, error, code: "offline" };
      }
      if (busy.current.has(lockKey)) {
        return { ok: false, error: "This record is already being processed. Wait for the first request to finish.", code: "validation" };
      }
      busy.current.add(lockKey);
      try {
        return await serial(async (): Promise<Result> => {
          let out: Outcome | undefined;
          // A save is refused when another window saved first: reload the latest
          // data and apply the action again (all rules are re-checked), once.
          for (let attempt = 0; attempt < 2; attempt++) {
            const cur = ref.current;
            if (!cur) return { ok: false, error: "Data is still loading. Try again in a moment." };
            const draft = structuredClone(cur);
            const pending = pendingAudit.current;
            if (pending.length) draft.audit.unshift(...pending);
            out = fn(draft, buildIndex(cur, todayISO()));
            if (!out.next) break;
            try {
              revision.current = await saveDiff(cur, out.next, revision.current);
              pendingAudit.current = [];
              ref.current = out.next;
              setDb(out.next);
              break;
            } catch (e) {
              const stale = e instanceof StaleError;
              if (stale && attempt === 0) {
                try {
                  await reload();
                  continue;
                } catch {
                  /* fall through to the error below */
                }
              }
              const error = stale
                ? "Your data was changed in another window or device. The latest data has been loaded. Please check and try again."
                : `Nothing was saved. The server could not be reached or refused the change (${e instanceof Error ? e.message : String(e)}). Please try again.`;
              toast.push({ kind: "error", title: "Not saved", description: error });
              return { ok: false, error, code: "validation" };
            }
          }
          if (!out) return { ok: false, error: "Nothing to save." };
          if (out.ok) {
            if (out.toast) toast.push({ kind: "success", ...out.toast });
            return { ok: true, id: out.id };
          }
          if (!opts.silentErrorCodes?.includes(out.code ?? "")) {
            toast.push({
              kind: out.critical ? "critical" : "error",
              title: out.title ?? "Action blocked",
              description: out.error,
            });
          }
          return { ok: false, error: out.error, code: out.code };
        });
      } finally {
        busy.current.delete(lockKey);
      }
    },
    [toast, serial, reload]
  );

  const fail = (error: string, title?: string): Outcome => ({ ok: false, error, title, code: "validation" });

  function eventAlert(d: DB, a: Omit<Alert, "key" | "detectedAt" | "kind">) {
    d.eventAlerts.unshift({ ...a, key: newId("ALT"), detectedAt: new Date().toISOString(), kind: "event" });
  }

  function addLedger(d: DB, e: Omit<LedgerEntry, "id" | "createdAt">) {
    const entry = { ...e, id: newId("LED"), createdAt: new Date().toISOString() };
    d.ledger.unshift(entry);
    return entry;
  }

  function voidLedgerFor(d: DB, sourceId: ID, reason: string, categories?: LedgerEntry["category"][]) {
    for (const e of d.ledger.filter((x) => x.sourceId === sourceId && !x.voided && !x.reverses && (!categories || categories.includes(x.category)))) {
      e.voided = true;
      addLedger(d, {
        date: todayISO(),
        category: "Adjustment",
        direction: e.direction === "in" ? "out" : "in",
        amount: e.amount,
        personId: e.personId,
        groupId: e.groupId,
        slotId: e.slotId,
        description: `Void of ${e.category.toLowerCase()} ${sourceId}: ${reason}`,
        sourceType: e.sourceType,
        sourceId,
        reverses: e.id,
      });
    }
  }

  const name = (ix: Index, id: ID | null | undefined) => (id ? ix.person.get(id)?.fullName ?? "Unknown" : "—");
  const validDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s).getTime());
  const cleanRef = (s?: string) => (s ?? "").trim().slice(0, 60) || undefined;

  /* ================================================================ AUTH === */

  const login = useCallback(
    async (username: string, pw: string): Promise<Result & { lockedFor?: number }> => {
      const now = Date.now();
      if (attempts.current.lockedUntil > now) {
        const secs = Math.ceil((attempts.current.lockedUntil - now) / 1000);
        return { ok: false, error: `Too many failed attempts. Try again in ${secs} seconds.`, lockedFor: secs };
      }
      if (!navigator.onLine) return { ok: false, error: "You are offline. Connect to the internet to sign in." };
      let sb;
      try {
        sb = supabase();
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      const { data, error } = await sb.auth.signInWithPassword({ email: toLoginEmail(username), password: pw });
      if (error || !data.user) {
        const bad = !error || error.status === 400 || /invalid/i.test(error.message);
        if (!bad) return { ok: false, error: `Could not sign in: ${error!.message}. Check your connection and try again.` };
        attempts.current.count++;
        audit(null, "login_failed", "Session", `Failed login attempt for "${username.trim().slice(0, 40)}"`);
        if (attempts.current.count >= MAX_ATTEMPTS) {
          attempts.current = { count: 0, lockedUntil: now + LOCK_MS };
          return { ok: false, error: "Too many failed attempts. Login is locked for 60 seconds.", lockedFor: 60 };
        }
        return {
          ok: false,
          error: `Incorrect username or password. ${MAX_ATTEMPTS - attempts.current.count} attempt(s) left before a temporary lock.`,
        };
      }
      // Only accounts listed as admins may use the system
      const adm = await sb.from("admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
      if (adm.error || !adm.data) {
        await sb.auth.signOut({ scope: "local" });
        return { ok: false, error: adm.error ? `Could not verify your account: ${adm.error.message}` : "This account does not have Admin access." };
      }
      attempts.current = { count: 0, lockedUntil: 0 };
      audit(null, "login", "Session", "Admin signed in");
      setSession({ status: "in" });
      return { ok: true };
    },
    [audit]
  );

  const logout = useCallback(
    async (reason: "logout" | "expired" = "logout") => {
      const cur = ref.current;
      if (cur && navigator.onLine) {
        const next = structuredClone(cur);
        audit(next, "logout", "Session", reason === "expired" ? "Session expired after inactivity" : "Admin signed out");
        await serial(() => saveDiff(cur, next, revision.current)).catch(() => undefined);
      }
      setSession({ status: "out", reason });
      // clear sensitive in-memory state
      clearData();
      // "local": only this device. The account is shared, so never sign out the others.
      await supabase().auth.signOut({ scope: "local" }).catch(() => undefined);
    },
    [audit, serial, clearData]
  );

  const changePassword = useCallback(
    async (current: string, next: string): Promise<Result> => {
      const bad = (error: string): Result => {
        toast.push({ kind: "error", title: "Password not changed", description: error });
        return { ok: false, error, code: "validation" };
      };
      if (next.length < 8) return bad("The new password must have at least 8 characters.");
      if (!/[A-Za-z]/.test(next) || !/\d/.test(next)) return bad("Use both letters and numbers in the new password.");
      if (!navigator.onLine) return bad("You are offline. Connect to the internet first.");
      const sb = supabase();
      const { data: u } = await sb.auth.getUser();
      if (!u.user?.email) return bad("Your session has ended. Sign in again.");
      const check = await sb.auth.signInWithPassword({ email: u.user.email, password: current });
      if (check.error) return bad("Your current password is incorrect.");
      const upd = await sb.auth.updateUser({ password: next });
      if (upd.error) return bad(`The server refused the new password: ${upd.error.message}`);
      return run("password", (d) => {
        audit(d, "settings", "Admin", "Changed the Admin password");
        return { ok: true, next: d, toast: { title: "Password changed", description: "Use the new password the next time you sign in." } };
      });
    },
    [run, audit, toast]
  );

  /* ============================================================== PEOPLE === */

  function validatePerson(p: PersonInput): string | null {
    if (p.fullName.trim().length < 2) return "Enter the person's full name.";
    if (p.fullName.trim().length > 80) return "The full name is too long (80 characters max).";
    if (p.contactNumber.trim() && !/^(\+?63|0)9\d{2}[\s-]?\d{3}[\s-]?\d{4}$/.test(p.contactNumber.trim()))
      return "Enter a valid PH mobile number, e.g. 0917 123 4567.";
    if ((p.notes ?? "").length > 500) return "Notes are too long (500 characters max).";
    return null;
  }

  /** Shared rules for putting a person in a group. Returns an error message, or null when allowed. */
  function joinBlocker(d: DB, ix: Index, personId: ID, j: JoinInput): string | null {
    const g = d.groups.find((x) => x.id === j.groupId);
    if (!g) return "Choose a Paluwagan group.";
    if (g.archived) return `${g.name} is archived. Restore it first.`;
    const st = ix.groupStatus.get(g.id);
    if (st === "Completed") return `${g.name} is Completed and is not taking new members.`;
    const slots = ix.groupSlots.get(g.id);
    if (slots && slots.filled >= slots.total) return `All ${slots.total} slots in ${g.name} are filled.`;
    if (!validDate(j.joinedAt)) return "Enter a valid Date Joined.";
    if (j.joinedAt > todayISO()) return "Date Joined cannot be in the future.";
    const p = d.people.find((x) => x.id === personId);
    if (p && !p.active) return `${p.fullName} is Inactive. Mark them Active first.`;
    return null;
  }

  function doJoin(d: DB, personId: ID, j: JoinInput) {
    const g = d.groups.find((x) => x.id === j.groupId)!;
    const sl = addMemberSlot(d, g.id, personId, j.joinedAt);
    return { g, sl };
  }

  const addPerson = (input: PersonInput, join?: JoinInput) =>
    run("person:new", (d, ix) => {
      const err = validatePerson(input);
      if (err) return fail(err, "Member not saved");
      const id = newId("PER");
      if (join) {
        const jb = joinBlocker(d, ix, id, join);
        if (jb) return fail(jb, "Member not saved");
      }
      const p: Person = {
        id,
        fullName: input.fullName.trim(),
        contactNumber: input.contactNumber.trim(),
        messengerName: input.messengerName.trim(),
        address: input.address?.trim() || undefined,
        notes: input.notes?.trim() || undefined,
        active: true,
        createdAt: todayISO(),
      };
      d.people.push(p);
      if (join) {
        const { g, sl } = doJoin(d, p.id, join);
        // one Activity Log entry for "new person + join group"
        audit(d, "create", "Person", `Added member ${p.fullName} to ${g.name} at position ${sl.position}`, {
          entityId: p.id,
          personId: p.id,
          groupId: g.id,
          after: { position: sl.position, person: p.fullName, joined: join.joinedAt },
        });
        return { ok: true, next: d, id: p.id, toast: { title: "Member added", description: `${p.fullName} joined ${g.name} at position ${sl.position}.` } };
      }
      audit(d, "create", "Person", `Added member ${p.fullName}`, { entityId: p.id });
      return { ok: true, next: d, id: p.id, toast: { title: "Member added", description: `${p.fullName} is now in People.` } };
    });

  const editPerson = (id: ID, input: PersonInput) =>
    run(`person:${id}`, (d) => {
      const err = validatePerson(input);
      if (err) return fail(err, "Changes not saved");
      const p = d.people.find((x) => x.id === id);
      if (!p) return fail("This person no longer exists.");
      const before = { fullName: p.fullName, contactNumber: p.contactNumber, messengerName: p.messengerName, address: p.address, notes: p.notes };
      Object.assign(p, {
        fullName: input.fullName.trim(),
        contactNumber: input.contactNumber.trim(),
        messengerName: input.messengerName.trim(),
        address: input.address?.trim() || undefined,
        notes: input.notes?.trim() || undefined,
      });
      audit(d, "edit", "Person", `Edited ${p.fullName}`, { entityId: id, before, after: { ...input } });
      return { ok: true, next: d, toast: { title: "Changes saved" } };
    });

  const setPersonActive = (id: ID, active: boolean) =>
    run(`person:${id}`, (d) => {
      const p = d.people.find((x) => x.id === id);
      if (!p) return fail("This person no longer exists.");
      p.active = active;
      audit(d, "edit", "Person", `Marked ${p.fullName} ${active ? "Active" : "Inactive"}`, {
        entityId: id,
        before: { active: !active },
        after: { active },
      });
      return { ok: true, next: d, toast: { title: active ? "Marked active" : "Marked inactive", description: p.fullName } };
    });

  const deletePerson = (id: ID) =>
    run(`person:${id}`, (d) => {
      const p = d.people.find((x) => x.id === id);
      if (!p) return fail("This person no longer exists.");
      const linked =
        d.slots.some((s) => s.holderId === id || s.originalMemberId === id) ||
        d.payments.some((x) => x.personId === id) ||
        d.sales.some((s) => s.sellerId === id || s.buyerId === id);
      if (linked)
        return fail(`${p.fullName} has slots or money history and cannot be deleted. Mark them Inactive instead.`, "Delete blocked");
      d.people = d.people.filter((x) => x.id !== id);
      audit(d, "edit", "Person", `Deleted ${p.fullName} (no linked records)`, { entityId: id });
      return { ok: true, next: d, toast: { title: "Person deleted" } };
    });

  /* ============================================================== GROUPS === */

  const createGroup = (input: GroupInput) =>
    run("group:new", (d) => {
      const nameT = input.name.trim();
      if (nameT.length < 2 || nameT.length > 60) return fail("Enter a group name (2–60 characters).", "Group not created");
      if (d.groups.some((g) => g.name.toLowerCase() === nameT.toLowerCase())) return fail("A group with this name already exists.", "Group not created");
      if (!(input.contribution > 0) || input.contribution > 100_000_000) return fail("Enter a contribution amount greater than ₱0.", "Group not created");
      if (!validDate(input.startDate)) return fail("Choose a valid start date.", "Group not created");
      if (!validDate(input.endDate)) return fail("Choose the End Date.", "Group not created");
      if (input.endDate <= input.startDate) return fail("The End Date must be after the Start Date.", "Group not created");
      if (!["weekly", "kinsenas", "monthly"].includes(input.frequency)) return fail("Choose the payment frequency.", "Group not created");
      const periods = calcGroup({ ...input, slotCount: 0 }).periods;
      if (periods < 2) return fail("The dates give only 1 payment period. Choose a later End Date (at least 2 periods).", "Group not created");
      if (input.adminFee < 0) return fail("The admin fee cannot be negative.", "Group not created");
      const g: Group = { ...input, slotCount: 0, name: nameT, description: input.description?.trim() || undefined, status: input.status || undefined, id: newId("GRP"), createdAt: todayISO() };
      d.groups.push(g);
      const c = calcGroup(g);
      audit(d, "create", "Group", `Created ${g.name}: ${formatPeso(g.contribution)} ${frequencyLabel(g.frequency)}, ${formatDate(g.startDate)} to ${formatDate(c.endDate)}, ${c.periods} slots, payout ${formatPeso(c.payoutPerSlot)}`, { entityId: g.id });
      return { ok: true, next: d, id: g.id, toast: { title: "Group created", description: g.name } };
    });

  /** Why a new End Date cannot be used (null = fine). */
  function endDateBlocker(d: DB, g: Group, endDate: ISODate): string | null {
    if (!validDate(endDate)) return "Enter a valid End Date.";
    if (endDate <= g.startDate) return "The End Date must be after the Start Date.";
    const periods = calcGroup({ ...g, endDate, dueDates: undefined, payoutDates: undefined, payoutAmount: undefined }).periods;
    if (periods < 2) return "The dates give only 1 payment period. Choose a later End Date (at least 2 periods).";
    const slots = d.slots.filter((s) => s.groupId === g.id);
    if (periods < slots.length) return `The group already has ${slots.length} members, but this End Date gives only ${periods} slots.`;
    const maxPos = Math.max(0, ...slots.map((s) => s.position));
    if (periods < maxPos) return `Position ${maxPos} is taken, but this End Date gives only ${periods} slots.`;
    const touched = new Set(d.payments.flatMap((p) => p.allocations.map((a) => a.contributionId)));
    const maxPaid = Math.max(0, ...d.contributions.filter((c) => c.groupId === g.id && touched.has(c.id)).map((c) => c.period));
    if (periods < maxPaid) return `Period ${maxPaid} already has a payment, but this End Date gives only ${periods} periods.`;
    const released = d.payouts.filter((p) => p.groupId === g.id && p.release).map((p) => slots.find((s) => s.id === p.slotId)?.position ?? 0);
    const maxRel = Math.max(0, ...released);
    if (periods < maxRel) return `The payout of position ${maxRel} was already released, but this End Date gives only ${periods} periods.`;
    return null;
  }

  const updateGroupInfo = (id: ID, patch: { name: string; description?: string; graceDays: number; endDate?: ISODate }) =>
    run(`group:${id}`, (d) => {
      const g = d.groups.find((x) => x.id === id);
      if (!g) return fail("Group not found.");
      const endBlock = patch.endDate && patch.endDate !== g.endDate ? endDateBlocker(d, g, patch.endDate) : null;
      if (endBlock) return fail(endBlock, "End Date not changed");
      const nameT = patch.name.trim();
      if (nameT.length < 2 || nameT.length > 60) return fail("Enter a group name (2–60 characters).");
      if (d.groups.some((x) => x.id !== id && x.name.toLowerCase() === nameT.toLowerCase())) return fail("A group with this name already exists.");
      if (patch.graceDays < 0 || patch.graceDays > 30) return fail("Grace days must be between 0 and 30.");
      const oldCalc = calcGroup(g);
      const before = { name: g.name, description: g.description, graceDays: g.graceDays, endDate: g.endDate, slots: oldCalc.slots, payout: formatPeso(oldCalc.payoutPerSlot) };
      g.name = nameT;
      g.description = patch.description?.trim() || undefined;
      g.graceDays = patch.graceDays;
      let extra = "";
      if (patch.endDate && patch.endDate !== g.endDate) {
        g.endDate = patch.endDate;
        resyncGroup(d, id);
        const c = calcGroup(g);
        extra = ` · End Date ${formatDate(c.endDate)}, ${c.slots} slots, payout ${formatPeso(c.payoutPerSlot)}`;
      }
      const now = calcGroup(g);
      audit(d, "edit", "Group", `Edited ${g.name}${extra}`, { entityId: id, before, after: { name: g.name, description: g.description, graceDays: g.graceDays, endDate: g.endDate, slots: now.slots, payout: formatPeso(now.payoutPerSlot) } });
      return { ok: true, next: d, toast: { title: "Group updated", description: extra ? `${now.slots} slots · payout ${formatPeso(now.payoutPerSlot)} each.` : undefined } };
    });

  const assignSlot = (groupId: ID, personId: ID, joinedAt: ISODate = todayISO()) =>
    run(`group:${groupId}`, (d, ix) => {
      const p = d.people.find((x) => x.id === personId);
      if (!p) return fail("The group or person no longer exists.");
      const jb = joinBlocker(d, ix, personId, { groupId, joinedAt });
      if (jb) return fail(jb, "Member not added");
      const { g, sl: s } = doJoin(d, personId, { groupId, joinedAt });
      audit(d, "edit", "Group", `Added ${p.fullName} to ${g.name} at position ${s.position}`, { entityId: groupId, personId: p.id, after: { position: s.position, person: p.fullName, members: g.slotCount } });
      return { ok: true, next: d, toast: { title: "Member added", description: `${p.fullName} · position ${s.position}. ${g.name}: ${g.slotCount} of ${calcGroup(g).slots} slots filled.` } };
    });

  const unassignSlot = (groupId: ID, slotId: ID) =>
    run(`group:${groupId}`, (d, ix) => {
      const g = d.groups.find((x) => x.id === groupId)!;
      const s = d.slots.find((x) => x.id === slotId);
      if (!s) return fail("This member is no longer in the group.");
      const cIds = new Set(d.contributions.filter((c) => c.slotId === slotId).map((c) => c.id));
      if (d.payments.some((p) => !p.voided && p.allocations.some((a) => cIds.has(a.contributionId))))
        return fail("This member already has approved payments in this group. Void them before removing the member.", "Change blocked");
      if (d.payouts.some((p) => p.slotId === slotId && p.release)) return fail("This member's payout was already released.", "Change blocked");
      if (d.sales.some((x) => x.slotId === slotId && x.status !== "Cancelled")) return fail("This position has a Benta Slot sale.", "Change blocked");
      const who = name(ix, s.holderId);
      const pos = s.position;
      d.slots = d.slots.filter((x) => x.id !== slotId);
      d.contributions = d.contributions.filter((c) => c.slotId !== slotId);
      d.payouts = d.payouts.filter((p) => p.slotId !== slotId);
      resyncGroup(d, groupId);
      audit(d, "edit", "Group", `Removed ${who} from ${g.name} (position ${pos})`, { entityId: groupId, personId: s.holderId ?? undefined, before: { position: pos, person: who }, after: { members: g.slotCount } });
      return { ok: true, next: d, toast: { title: "Member removed", description: `Slot ${pos} is open again. ${g.name}: ${g.slotCount} of ${calcGroup(g).slots} slots filled.` } };
    });

  const archiveGroup = (groupId: ID) =>
    run(`group:${groupId}`, (d) => {
      const g = d.groups.find((x) => x.id === groupId);
      if (!g) return fail("Group not found.");
      if (g.archived) return fail(`${g.name} is already archived.`);
      if (d.sales.some((s) => d.slots.find((x) => x.id === s.slotId)?.groupId === groupId && (s.status === "Available" || s.status === "Reserved")))
        return fail("Cancel the open Benta Slot sales in this group first.", "Archive blocked");
      g.archived = { at: new Date().toISOString() };
      audit(d, "archive", "Group", `Archived ${g.name}`, { entityId: groupId, after: { archived: true } });
      return { ok: true, next: d, toast: { title: "Group archived", description: `${g.name} moved to Settings > Archived Groups.` } };
    });

  const restoreGroup = (groupId: ID) =>
    run(`group:${groupId}`, (d) => {
      const g = d.groups.find((x) => x.id === groupId);
      if (!g?.archived) return fail("This group is not archived.");
      g.archived = undefined;
      audit(d, "edit", "Group", `Restored ${g.name} from the archive`, { entityId: groupId, before: { archived: true }, after: { archived: false } });
      return { ok: true, next: d, toast: { title: "Group restored", description: `${g.name} is back in Paluwagan Management.` } };
    });

  /* ============================================================ PAYMENTS === */

  const recordPayment = (
    input: { personId: ID; contributionIds: ID[] } & MoneyIn & { allowDuplicate?: boolean }
  ) =>
    run(
      `pay:${input.personId}`,
      (d, ix) => {
        const person = ix.person.get(input.personId);
        if (!person) return fail("Select the person who paid.", "Payment not recorded");
        if (!input.contributionIds.length) return fail("Tick at least one contribution period.", "Payment not recorded");
        if (!validDate(input.date)) return fail("Enter the date the money was received.", "Payment not recorded");
        if (daysBetween(todayISO(), input.date) > 0) return fail("The date received cannot be in the future.", "Payment not recorded");
        if (!(input.amount > 0)) return fail("Enter the amount received.", "Payment not recorded");

        const contribs = input.contributionIds.map((id) => d.contributions.find((c) => c.id === id));
        if (contribs.some((c) => !c)) return fail("One of the selected periods no longer exists. Reload and try again.", "Payment not recorded");
        for (const c of contribs) {
          if (c!.payerId !== input.personId)
            return fail(`Period ${c!.period} is owed by ${name(ix, c!.payerId)}, not ${person.fullName}. Check the slot holder.`, "Wrong payer");
          if (ix.cStatus.get(c!.id) === "Paid")
            return {
              ok: false,
              code: "validation",
              title: "Payment could not be approved",
              error: "A payment for this contribution period has already been recorded. Review the payment history before proceeding.",
            };
        }
        const sorted = (contribs as NonNullable<(typeof contribs)[number]>[]).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
        const totalRemaining = sorted.reduce((s, c) => s + remainingOn(ix, c), 0);
        if (input.amount > totalRemaining)
          return fail(`The amount is more than the balance of the selected periods (${formatPeso(totalRemaining)}). Correct the amount or tick another period.`, "Amount too high");
        if (input.amount < totalRemaining && !d.settings.allowPartial)
          return fail(`Partial payments are not allowed. Approve the full ${formatPeso(totalRemaining)} for ${sorted.length === 1 ? "this period" : "the selected periods"}.`, "Partial payment not allowed");

        // Duplicate guard (blueprint): same reference, or same person + amount + day.
        // Two payments that both have a reference number are only duplicates when the
        // references match, so a member paying two periods the same day is not flagged.
        const ref = cleanRef(input.reference);
        const dup = d.payments.find(
          (p) =>
            !p.voided &&
            ((ref && p.reference?.toLowerCase() === ref.toLowerCase()) ||
              (p.personId === input.personId && p.amount === input.amount && p.dateReceived === input.date && !(ref && p.reference)))
        );
        if (dup && !input.allowDuplicate) {
          return {
            ok: false,
            code: "duplicate",
            error: `${dup.reference && ref && dup.reference.toLowerCase() === ref.toLowerCase() ? `Reference ${ref}` : `A ${formatPeso(dup.amount)} payment from ${person.fullName}`} was already recorded on ${formatDate(dup.dateReceived)} (${dup.id}). Review the payment history before proceeding.`,
          };
        }

        let left = input.amount;
        const allocations = sorted.map((c) => {
          const a = Math.min(left, remainingOn(ix, c));
          left -= a;
          return { contributionId: c.id, amount: a };
        }).filter((a) => a.amount > 0);

        const pay: Payment = {
          id: newId("PAY"),
          kind: "contribution",
          personId: input.personId,
          allocations,
          amount: input.amount,
          dateReceived: input.date,
          method: input.method,
          reference: ref,
          notes: input.notes?.trim().slice(0, 300) || undefined,
          recordedBy: adminLabel,
          recordedAt: new Date().toISOString(),
        };
        d.payments.unshift(pay);
        // one ledger line per slot the payment touches
        const bySlot = new Map<ID, { amount: Cents; periods: number[]; groupId: ID }>();
        for (const a of allocations) {
          const c = sorted.find((x) => x.id === a.contributionId)!;
          const e = bySlot.get(c.slotId) ?? { amount: 0, periods: [], groupId: c.groupId };
          e.amount += a.amount;
          e.periods.push(c.period);
          bySlot.set(c.slotId, e);
        }
        for (const [slotId, e] of bySlot) {
          addLedger(d, {
            date: input.date,
            category: "Contribution",
            direction: "in",
            amount: e.amount,
            personId: input.personId,
            groupId: e.groupId,
            slotId,
            description: `${ix.group.get(e.groupId)?.name} · period ${e.periods.join(", ")}`,
            sourceType: "payment",
            sourceId: pay.id,
          });
        }
        if (dup) {
          eventAlert(d, {
            severity: "warning",
            title: "Possible duplicate payment recorded",
            description: `${pay.id} (${formatPeso(pay.amount)} from ${person.fullName}) was saved after the duplicate guard matched ${dup.id}. Confirm both payments really arrived; void one if not.`,
            module: "Payments",
            href: `/payment-history`,
            recordLabel: pay.id,
          });
        }
        audit(d, "record", "Payment", `Approved ${formatPeso(pay.amount)} from ${person.fullName} (${allocations.length} period${allocations.length > 1 ? "s" : ""}, ${pay.method}${ref ? ` · ${ref}` : ""})`, {
          entityId: pay.id,
          after: { status: "Paid", amount: formatPeso(pay.amount) },
        });
        return {
          ok: true,
          next: d,
          id: pay.id,
          toast: { title: "Payment approved", description: `${formatPeso(pay.amount)} from ${person.fullName} is recorded as Paid.` },
        };
      },
      { silentErrorCodes: ["duplicate"] }
    );

  const voidPayment = (paymentId: ID, reason: string) =>
    run(`payment:${paymentId}`, (d, ix) => {
      const p = d.payments.find((x) => x.id === paymentId);
      if (!p) return fail("Payment not found.");
      if (p.voided) return fail(`This payment was already voided on ${formatDate(p.voided.at.slice(0, 10))}.`, "Void blocked");
      if (p.kind === "slot_purchase") return fail("Slot purchase payments cannot be voided here. Use Reverse Transfer on the Benta Slot page.", "Void blocked");
      if (reason.trim().length < 5) return fail("Type a reason for voiding (at least 5 characters).");
      p.voided = { reason: reason.trim(), by: adminLabel, at: new Date().toISOString() };
      voidLedgerFor(d, p.id, reason.trim());
      audit(d, "void", "Payment", `Voided ${formatPeso(p.amount)} from ${name(ix, p.personId)} (${p.id}): ${reason.trim()}`, {
        entityId: p.id,
        before: { voided: false },
        after: { voided: true, reason: reason.trim() },
      });
      return { ok: true, next: d, toast: { title: "Payment voided", description: "The entry stays in history and balances were recalculated." } };
    });

  /* ============================================================= PAYOUTS === */

  const releasePayout = (payoutId: ID, input: MoneyIn & { deductArrears: boolean }) =>
    run(`payout:${payoutId}`, (d, ix) => {
      const po = d.payouts.find((x) => x.id === payoutId);
      if (!po) return fail("Payout not found.");
      const g = d.groups.find((x) => x.id === po.groupId)!;
      const s = d.slots.find((x) => x.id === po.slotId)!;
      const label = `${g.name} · position ${s.position}`;
      if (po.release) {
        eventAlert(d, {
          severity: "critical",
          title: "Attempt to release a payout twice",
          description: `A second release was attempted for ${label}, already released on ${formatDate(po.release.date)}. No money was recorded. Check that the money was not sent twice.`,
          module: "Payouts",
          href: `/payout-release?focus=${po.id}`,
          recordLabel: label,
        });
        audit(d, "release", "Payout", `BLOCKED duplicate release of ${label}`, { entityId: po.id });
        return { ok: false, next: d, critical: true, title: "Payout release blocked", error: `This payout was already released on ${formatDate(po.release.date)}. A critical notification was logged.` };
      }
      if (g.archived) return fail(`${g.name} is archived. Restore it before releasing payouts.`, "Payout release blocked");
      // A pot is complete only when every slot is filled (Active), and a payout is released on or after its date
      if (ix.groupStatus.get(g.id) !== "Active") {
        const gs = ix.groupSlots.get(g.id);
        return fail(`${g.name} is not Active yet${gs && gs.filled < gs.total ? ` (${gs.filled} of ${gs.total} slots filled)` : ""}. Payouts are released once the group is Active.`, "Payout release blocked");
      }
      if (po.scheduledDate > todayISO()) return fail(`This payout is not due yet. It can be released on ${formatDate(po.scheduledDate)}.`, "Payout release blocked");
      if (!s.holderId) return fail("This slot has no holder to pay. Assign the slot first.", "Payout release blocked");
      const pending = ix.activeSale.get(s.id);
      if (pending && (pending.status === "Available" || pending.status === "Reserved"))
        return fail("This slot has an open Benta Slot sale. Finish or cancel the sale before releasing.", "Payout release blocked");
      if (!validDate(input.date) || daysBetween(todayISO(), input.date) > 0) return fail("Enter the actual release date (not in the future).", "Payout release blocked");

      const arrears = arrearsInGroup(d, ix, s.holderId, g.id, input.date);
      const arrearsTotal = arrears.reduce((sum, c) => sum + remainingOn(ix, c), 0);
      const expected = po.scheduledAmount - (input.deductArrears ? arrearsTotal : 0);
      if (input.amount !== expected) {
        eventAlert(d, {
          severity: "error",
          title: "Payout amount mismatch",
          description: `Release of ${label} was blocked: ${formatPeso(input.amount)} was entered but ${formatPeso(expected)} is expected.`,
          module: "Payouts",
          href: `/payout-release?focus=${po.id}`,
          recordLabel: label,
        });
        return {
          ok: false,
          next: d,
          title: "Payout release blocked",
          error: `The recorded amount does not match the scheduled payout amount (${formatPeso(expected)}${input.deductArrears && arrearsTotal ? " after deducting arrears" : ""}). Verify the payout details.`,
        };
      }

      if (input.deductArrears && arrearsTotal > 0) {
        const pay: Payment = {
          id: newId("PAY"),
          kind: "contribution",
          personId: s.holderId,
          allocations: arrears.map((c) => ({ contributionId: c.id, amount: remainingOn(ix, c) })),
          amount: arrearsTotal,
          dateReceived: input.date,
          method: "Payout deduction",
          notes: `Deducted from payout ${po.id}`,
          recordedBy: adminLabel,
          recordedAt: new Date().toISOString(),
        };
        d.payments.unshift(pay);
        addLedger(d, {
          date: input.date,
          category: "Contribution",
          direction: "in",
          amount: arrearsTotal,
          personId: s.holderId,
          groupId: g.id,
          slotId: s.id,
          description: `${g.name} · arrears deducted from payout (periods ${arrears.map((c) => c.period).join(", ")})`,
          sourceType: "payment",
          sourceId: pay.id,
        });
      }

      po.release = {
        date: input.date,
        amount: input.amount,
        method: input.method,
        reference: cleanRef(input.reference),
        recipientId: s.holderId,
        deductedArrears: input.deductArrears ? arrearsTotal : 0,
        recordedBy: adminLabel,
        recordedAt: new Date().toISOString(),
      };
      addLedger(d, {
        date: input.date,
        category: "Payout",
        direction: "out",
        amount: po.scheduledAmount,
        personId: s.holderId,
        groupId: g.id,
        slotId: s.id,
        description: `${label} payout${po.release.deductedArrears ? ` (₱ sent ${formatPeso(input.amount)}; ${formatPeso(po.release.deductedArrears)} arrears deducted)` : ""}`,
        sourceType: "payout",
        sourceId: po.id,
      });
      const sale = d.sales.find((x) => x.slotId === s.id && x.status === "Transferred");
      if (sale) sale.status = "Completed";
      audit(d, "release", "Payout", `Released ${formatPeso(input.amount)} to ${name(ix, s.holderId)} for ${label}`, {
        entityId: po.id,
        before: { status: ix.pStatus.get(po.id) },
        after: { status: "Released", amount: formatPeso(input.amount), method: input.method },
      });
      return { ok: true, next: d, toast: { title: "Payout released", description: `${formatPeso(input.amount)} to ${name(ix, s.holderId)}.` } };
    });

  const voidPayoutRelease = (payoutId: ID, reason: string) =>
    run(`payout:${payoutId}`, (d, ix) => {
      const po = d.payouts.find((x) => x.id === payoutId);
      if (!po?.release) return fail("This payout has not been released.");
      if (reason.trim().length < 5) return fail("Type a reason for voiding (at least 5 characters).");
      const r = po.release;
      po.voidedReleases.push({ date: r.date, amount: r.amount, reason: reason.trim(), by: adminLabel, at: new Date().toISOString() });
      po.release = undefined;
      voidLedgerFor(d, po.id, reason.trim(), ["Payout"]);
      const ded = d.payments.find((p) => !p.voided && p.method === "Payout deduction" && p.notes === `Deducted from payout ${po.id}`);
      if (ded) {
        ded.voided = { reason: `Payout release voided: ${reason.trim()}`, by: adminLabel, at: new Date().toISOString() };
        voidLedgerFor(d, ded.id, "payout release voided");
      }
      const sale = d.sales.find((x) => x.slotId === po.slotId && x.status === "Completed");
      if (sale) sale.status = "Transferred";
      audit(d, "void", "Payout", `Voided payout release of ${formatPeso(r.amount)} to ${name(ix, r.recipientId)}: ${reason.trim()}`, {
        entityId: po.id,
        before: { status: "Released" },
        after: { status: "Not released" },
      });
      return { ok: true, next: d, toast: { title: "Payout release voided", description: "Record the release again with the correct details." } };
    });

  /* ========================================================== BENTA SLOT === */

  const listBody = (slotId: ID, price: Cents) => (d: DB, ix: Index): Outcome => {
      const blockers = saleBlockers(d, ix, slotId);
      if (blockers.length) {
        if (blockers.some((b) => b.includes("already been sold"))) {
          eventAlert(d, {
            severity: "critical",
            title: "Attempt to sell an already sold slot",
            description: `Listing was blocked: ${blockers.join(" ")}`,
            module: "Benta Slot",
            href: "/benta-slot",
          });
          return { ok: false, next: d, critical: true, title: "Transfer blocked", error: "This payout slot has already been sold. Select another eligible payout." };
        }
        return fail(blockers.join(" "), "Slot is not eligible");
      }
      const s = ix.slot.get(slotId)!;
      const po = ix.payoutBySlot.get(slotId)!;
      if (!(price > 0)) return fail("Enter a selling price greater than ₱0.");
      if (price > po.scheduledAmount) return fail(`The selling price cannot be more than the payout (${formatPeso(po.scheduledAmount)}).`);
      const sale = { id: newId("SALE"), slotId, sellerId: s.holderId!, buyerId: null, price, status: "Available" as const, listedAt: todayISO() };
      d.sales.unshift(sale);
      audit(d, "list", "Slot sale", `Listed ${ix.group.get(s.groupId)!.name} position ${s.position} for ${formatPeso(price)}`, { entityId: sale.id });
      return { ok: true, next: d, id: sale.id, toast: { title: "Slot listed", description: `Available for ${formatPeso(price)}.` } };
    };
  const listSlot = (slotId: ID, price: Cents) => run(`slot:${slotId}`, listBody(slotId, price));

  const reserveBody = (saleId: ID, buyerId: ID) => (d: DB, ix: Index): Outcome => {
      const sale = d.sales.find((x) => x.id === saleId);
      if (!sale) return fail("Sale not found.");
      if (sale.status !== "Available") return fail(`This sale is ${sale.status}; only Available slots can be reserved.`);
      if (buyerId === sale.sellerId) return fail("The buyer cannot be the seller.");
      const b = ix.person.get(buyerId);
      if (!b?.active) return fail("Choose an active person as the buyer.");
      sale.buyerId = buyerId;
      sale.status = "Reserved";
      sale.reservedAt = todayISO();
      audit(d, "reserve", "Slot sale", `Reserved slot for ${b.fullName}`, { entityId: saleId, before: { status: "Available" }, after: { status: "Reserved", buyer: b.fullName } });
      return { ok: true, next: d, toast: { title: "Slot reserved", description: `Waiting for ${b.fullName}'s payment.` } };
    };
  const reserveSale = (saleId: ID, buyerId: ID) => run(`sale:${saleId}`, reserveBody(saleId, buyerId));

  const transferBody = (saleId: ID, input: MoneyIn) => (d: DB, ix: Index): Outcome => {
      const sale = d.sales.find((x) => x.id === saleId);
      if (!sale) return fail("Sale not found.");
      const s = d.slots.find((x) => x.id === sale.slotId)!;
      const g = d.groups.find((x) => x.id === s.groupId)!;
      const label = `${g.name} · position ${s.position}`;
      if (sale.status === "Transferred" || sale.status === "Completed") {
        eventAlert(d, {
          severity: "critical",
          title: "Duplicate Benta Slot transfer attempt",
          description: `A second transfer was attempted for ${label}, already transferred to ${name(ix, sale.buyerId)}. Nothing was changed.`,
          module: "Benta Slot",
          href: `/benta-slot?focus=${sale.id}`,
          recordLabel: label,
        });
        return { ok: false, next: d, critical: true, title: "Transfer blocked", error: "This payout slot has already been sold. Select another eligible payout." };
      }
      if (sale.status !== "Reserved" || !sale.buyerId) return fail("Reserve the slot for a buyer before recording the transfer.", "Transfer blocked");
      const blockers = saleBlockers(d, ix, s.id, sale.id);
      if (blockers.length) return fail(`Eligibility re-check failed: ${blockers.join(" ")}`, "Transfer blocked");
      if (!validDate(input.date) || daysBetween(todayISO(), input.date) > 0) return fail("Enter the date the buyer's money was received.", "Transfer blocked");
      if (input.amount !== sale.price) return fail(`The buyer's payment must equal the selling price (${formatPeso(sale.price)}).`, "Transfer blocked");

      const ref = cleanRef(input.reference);
      const pay: Payment = {
        id: newId("PAY"),
        kind: "slot_purchase",
        personId: sale.buyerId,
        allocations: [],
        saleId: sale.id,
        amount: input.amount,
        dateReceived: input.date,
        method: input.method,
        reference: ref,
        notes: input.notes?.trim() || undefined,
        recordedBy: adminLabel,
        recordedAt: new Date().toISOString(),
      };
      d.payments.unshift(pay);
      addLedger(d, {
        date: input.date,
        category: "Slot purchase",
        direction: "in",
        amount: input.amount,
        personId: sale.buyerId,
        groupId: g.id,
        slotId: s.id,
        description: `Benta Slot purchase · ${label}`,
        sourceType: "sale",
        sourceId: sale.id,
      });
      // The buyer only receives the payout. The seller keeps paying every contribution of the slot.
      const seller = s.holderId;
      s.holderId = sale.buyerId;
      sale.status = "Transferred";
      sale.transferredAt = input.date;
      sale.buyerPaymentId = pay.id;
      audit(d, "transfer", "Slot sale", `Recorded ${name(ix, sale.buyerId)}'s ${formatPeso(input.amount)} and transferred ${label} from ${name(ix, seller)} (seller keeps paying the contributions)`, {
        entityId: sale.id,
        before: { holder: name(ix, seller), status: "Reserved" },
        after: { holder: name(ix, sale.buyerId), status: "Transferred" },
      });
      return {
        ok: true,
        next: d,
        toast: { title: "Benta Slot transferred", description: `${name(ix, sale.buyerId)} will receive the payout of ${label}. ${name(ix, seller)} keeps paying the contributions.` },
      };
    };
  const recordTransfer = (saleId: ID, input: MoneyIn) => run(`sale:${saleId}`, transferBody(saleId, input));

  const sellerPaidBody = (saleId: ID, input: { date: ISODate; method: PaymentMethod; reference?: string }) => (d: DB, ix: Index): Outcome => {
      const sale = d.sales.find((x) => x.id === saleId);
      if (!sale) return fail("Sale not found.");
      if (sale.status !== "Transferred" && sale.status !== "Completed") return fail("Seller proceeds can be paid only after the transfer.");
      if (sale.sellerPaid) return fail(`The seller was already paid on ${formatDate(sale.sellerPaid.date)}.`, "Already paid");
      if (!validDate(input.date) || daysBetween(todayISO(), input.date) > 0) return fail("Enter the date you sent the money (not in the future).");
      const s = d.slots.find((x) => x.id === sale.slotId)!;
      sale.sellerPaid = { date: input.date, method: input.method, reference: cleanRef(input.reference), at: new Date().toISOString() };
      addLedger(d, {
        date: input.date,
        category: "Seller proceeds",
        direction: "out",
        amount: sale.price,
        personId: sale.sellerId,
        groupId: s.groupId,
        slotId: s.id,
        description: `Seller proceeds · ${ix.group.get(s.groupId)!.name} position ${s.position}`,
        sourceType: "sale",
        sourceId: sale.id,
      });
      audit(d, "seller_paid", "Slot sale", `Gave seller ${name(ix, sale.sellerId)} ${formatPeso(sale.price)} (the buyer's payment)`, { entityId: sale.id });
      return { ok: true, next: d, toast: { title: "Seller given the money", description: `${formatPeso(sale.price)} to ${name(ix, sale.sellerId)}.` } };
    };
  const markSellerPaid = (saleId: ID, input: { date: ISODate; method: PaymentMethod; reference?: string }) => run(`sale:${saleId}`, sellerPaidBody(saleId, input));

  type SaleSteps = { buyerId?: ID | null; buyerPaid?: MoneyIn | null; sellerPaid?: { date: ISODate; method: PaymentMethod; reference?: string } | null };

  /** Runs whatever is left of a sale: reserve for the buyer, record the buyer's payment, pay the seller. All or nothing. */
  const continueSale = (d: DB, saleId: ID, input: SaleSteps, first?: Outcome): Outcome => {
    let last: Outcome | undefined = first;
    const sale = () => d.sales.find((x) => x.id === saleId)!;
    if (input.buyerId && sale().status === "Available") {
      last = reserveBody(saleId, input.buyerId)(d, buildIndex(d, todayISO()));
      if (!last.ok) return { ...last, next: undefined };
    }
    if (input.buyerPaid && sale().status === "Reserved") {
      last = transferBody(saleId, input.buyerPaid)(d, buildIndex(d, todayISO()));
      if (!last.ok) return { ...last, next: undefined };
    }
    if (input.sellerPaid && (sale().status === "Transferred" || sale().status === "Completed") && !sale().sellerPaid) {
      const paid = sellerPaidBody(saleId, input.sellerPaid)(d, buildIndex(d, todayISO()));
      if (!paid.ok) return { ...paid, next: undefined };
      last = last?.ok ? { ...last, next: d, toast: { title: "Slot sold", description: `${last.toast?.description ?? ""} Seller given the money.`.trim() } } : paid;
    }
    if (!last) return fail("Nothing to save.");
    return last.ok ? { ...last, id: saleId } : last;
  };

  /** One form for the whole sale: list the slot and, when given, the buyer, their payment and the seller's proceeds. */
  const sellSlot = (slotId: ID, input: { price: Cents } & SaleSteps) =>
    run(`slot:${slotId}`, (d) => {
      const listed = listBody(slotId, input.price)(d, buildIndex(d, todayISO()));
      if (!listed.ok || !input.buyerId) return listed;
      return continueSale(d, listed.id!, input, listed);
    });

  /** Finish a sale that was listed or reserved earlier. */
  const completeSale = (saleId: ID, input: SaleSteps) => run(`sale:${saleId}`, (d) => continueSale(d, saleId, input));

  const cancelSale = (saleId: ID, reason: string) =>
    run(`sale:${saleId}`, (d) => {
      const sale = d.sales.find((x) => x.id === saleId);
      if (!sale) return fail("Sale not found.");
      if (sale.status !== "Available" && sale.status !== "Reserved")
        return fail("Only Available or Reserved sales can be cancelled. After transfer, use Reverse Transfer.");
      if (reason.trim().length < 5) return fail("Type a reason for cancelling (at least 5 characters).");
      const before = sale.status;
      sale.status = "Cancelled";
      sale.cancelled = { reason: reason.trim(), at: new Date().toISOString(), refunded: 0 };
      audit(d, "cancel", "Slot sale", `Cancelled sale before transfer: ${reason.trim()}`, { entityId: saleId, before: { status: before }, after: { status: "Cancelled" } });
      return { ok: true, next: d, toast: { title: "Sale cancelled", description: "The slot can be listed again." } };
    });

  const reverseTransfer = (saleId: ID, input: { reason: string; refund: Cents; repaid: Cents; date: ISODate; method: PaymentMethod }) =>
    run(`sale:${saleId}`, (d, ix) => {
      const sale = d.sales.find((x) => x.id === saleId);
      if (!sale) return fail("Sale not found.");
      if (sale.status !== "Transferred") return fail(sale.status === "Completed" ? "The payout was already released to the buyer; this sale can no longer be reversed." : "Only transferred sales can be reversed.", "Reversal blocked");
      if (input.reason.trim().length < 5) return fail("Type a reason for the reversal.", "Reversal blocked");
      if (input.refund < 0 || input.repaid < 0) return fail("Amounts cannot be negative.", "Reversal blocked");
      if (sale.sellerPaid && input.repaid <= 0) return fail("The seller was already paid. Record how much the seller repaid before reversing.", "Reversal blocked");
      if (!validDate(input.date)) return fail("Enter the settlement date.", "Reversal blocked");
      const s = d.slots.find((x) => x.id === sale.slotId)!;
      const g = d.groups.find((x) => x.id === s.groupId)!;
      if (input.refund > 0)
        addLedger(d, { date: input.date, category: "Refund", direction: "out", amount: input.refund, personId: sale.buyerId, groupId: g.id, slotId: s.id, description: `Refund to buyer · reversal of ${g.name} position ${s.position}`, sourceType: "sale", sourceId: sale.id });
      if (input.repaid > 0)
        addLedger(d, { date: input.date, category: "Adjustment", direction: "in", amount: input.repaid, personId: sale.sellerId, groupId: g.id, slotId: s.id, description: `Seller repayment · reversal of ${g.name} position ${s.position}`, sourceType: "sale", sourceId: sale.id });
      s.holderId = sale.sellerId;
      // Older records may have moved contributions to the buyer: hand them back to the seller.
      for (const c of d.contributions)
        if (c.slotId === s.id && ix.cStatus.get(c.id) !== "Paid" && c.payerId === sale.buyerId) c.payerId = sale.sellerId;
      sale.status = "Cancelled";
      sale.reversed = { reason: input.reason.trim(), at: new Date().toISOString(), refunded: input.refund, repaid: input.repaid };
      audit(d, "reverse", "Slot sale", `Reversed transfer of ${g.name} position ${s.position}: ${input.reason.trim()} (refund ${formatPeso(input.refund)}, seller repaid ${formatPeso(input.repaid)})`, {
        entityId: sale.id,
        before: { holder: name(ix, sale.buyerId), status: "Transferred" },
        after: { holder: name(ix, sale.sellerId), status: "Cancelled (reversed)" },
      });
      return { ok: true, next: d, toast: { title: "Transfer reversed", description: `${name(ix, sale.sellerId)} holds the slot again.` } };
    });

  /* ============================================================== ALERTS === */

  const acknowledgeAlert = (key: string, note?: string) =>
    run(`alert:${key}`, (d) => {
      d.alertStates[key] = { status: "acknowledged", note: note?.trim() || undefined, at: new Date().toISOString() };
      audit(d, "alert_ack", "Notification", `Acknowledged notification ${key}${note ? `: ${note}` : ""}`);
      return { ok: true, next: d, toast: { title: "Notification acknowledged", description: "It stays open until the problem is fixed." } };
    });

  const resolveAlert = (key: string, note: string) =>
    run(`alert:${key}`, (d) => {
      const a = d.eventAlerts.find((x) => x.key === key);
      if (!a) return fail("Only logged events can be resolved by hand. Other notifications clear automatically when the underlying record is fixed.");
      if (note.trim().length < 5) return fail("Add a resolution note describing what was checked or corrected.");
      d.alertStates[key] = { status: "resolved", note: note.trim(), at: new Date().toISOString() };
      audit(d, "alert_resolve", "Notification", `Resolved "${a.title}": ${note.trim()}`);
      return { ok: true, next: d, toast: { title: "Notification resolved" } };
    });

  const markAllNotificationsRead = (keys: string[]) =>
    run("alerts:read", (d) => {
      d.readNotifications = Array.from(new Set([...(d.readNotifications ?? []), ...keys]));
      return { ok: true, next: d, toast: { title: "All notifications marked as read" } };
    });

  /* ============================================================ SETTINGS === */

  const updateSettings = (patch: Partial<Settings>, section: string) =>
    run("settings", (d) => {
      if (patch.businessName !== undefined && patch.businessName.trim().length < 2) return fail("Enter the business name.");
      if (patch.adminName !== undefined && patch.adminName.trim().length < 2) return fail("Enter the Admin name.");
      if (patch.defaultGraceDays !== undefined && (patch.defaultGraceDays < 0 || patch.defaultGraceDays > 30)) return fail("Grace days must be between 0 and 30.");
      if (patch.sessionTimeoutMinutes !== undefined && (patch.sessionTimeoutMinutes < 5 || patch.sessionTimeoutMinutes > 240)) return fail("Session timeout must be 5–240 minutes.");
      if (patch.paymentMethods !== undefined && patch.paymentMethods.length === 0) return fail("Keep at least one payment method.");
      const before: Record<string, unknown> = {};
      for (const k of Object.keys(patch) as (keyof Settings)[]) before[k] = d.settings[k];
      d.settings = { ...d.settings, ...patch };
      audit(d, "settings", "Settings", `Updated ${section}`, { before, after: patch as Record<string, unknown> });
      return { ok: true, next: d, toast: { title: "Settings saved", description: section } };
    });

  const recordBackup = (kind: string) =>
    run("backup", (d) => {
      d.settings = { ...d.settings, lastBackupAt: new Date().toISOString() };
      audit(d, "settings", "Settings", `Downloaded a backup (${kind})`);
      return { ok: true, next: d, toast: { title: "Backup downloaded", description: "Keep the file somewhere safe, for example Google Drive or an email to yourself." } };
    });

  return {
    db,
    idx,
    today,
    online,
    session,
    loadError,
    progress,
    load,
    login,
    logout,
    changePassword,
    actions: {
      addPerson,
      editPerson,
      setPersonActive,
      deletePerson,
      createGroup,
      updateGroupInfo,
      assignSlot,
      unassignSlot,
      archiveGroup,
      restoreGroup,
      markAllNotificationsRead,
      recordPayment,
      voidPayment,
      releasePayout,
      voidPayoutRelease,
      listSlot,
      sellSlot,
      completeSale,
      reserveSale,
      recordTransfer,
      markSellerPaid,
      cancelSale,
      reverseTransfer,
      acknowledgeAlert,
      resolveAlert,
      updateSettings,
      recordBackup,
    },
  };
}

export type Store = ReturnType<typeof useStoreValue>;
const StoreCtx = createContext<Store | null>(null);

/**
 * Activity Log: works out the category, member, group and amount of an admin
 * action from the record it touched, so every action is filed consistently.
 */
function enrichActivity(d: DB, line: AuditLog) {
  const id = line.entityId;
  const groupOfSlot = (slotId?: ID) => (slotId ? d.slots.find((x) => x.id === slotId)?.groupId : undefined);
  switch (line.entity) {
    case "Person":
      line.category ??= "Members";
      line.personId ??= id;
      break;
    case "Group":
      line.category ??= "Paluwagan Groups";
      line.groupId ??= id;
      if (line.action === "create") line.amount ??= d.groups.find((x) => x.id === id)?.contribution;
      break;
    case "Payment": {
      line.category ??= "Payments";
      const p = d.payments.find((x) => x.id === id);
      if (p) {
        line.personId ??= p.personId;
        line.amount ??= p.amount;
        const c = p.allocations.length ? d.contributions.find((x) => x.id === p.allocations[0].contributionId) : undefined;
        const sale = p.saleId ? d.sales.find((x) => x.id === p.saleId) : undefined;
        line.groupId ??= c?.groupId ?? groupOfSlot(sale?.slotId);
      }
      break;
    }
    case "Payout": {
      line.category ??= "Payouts";
      const po = d.payouts.find((x) => x.id === id);
      if (po) {
        line.groupId ??= po.groupId;
        const last = po.voidedReleases[po.voidedReleases.length - 1];
        line.amount ??= po.release?.amount ?? (line.action === "void" ? last?.amount : undefined);
        line.personId ??= po.release?.recipientId ?? d.slots.find((x) => x.id === po.slotId)?.holderId ?? undefined;
      }
      break;
    }
    case "Slot sale": {
      line.category ??= line.action === "reserve" ? "Buyers" : "Benta Slot";
      const sale = d.sales.find((x) => x.id === id);
      if (sale) {
        line.groupId ??= groupOfSlot(sale.slotId);
        line.amount ??= sale.price;
        line.personId ??= line.action === "list" || line.action === "seller_paid" ? sale.sellerId : sale.buyerId ?? sale.sellerId;
      }
      break;
    }
    case "Admin":
    case "Settings":
      line.category ??= "Settings";
      break;
  }
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const value = useStoreValue();
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}

export function useStore() {
  const s = useContext(StoreCtx);
  if (!s) throw new Error("useStore must be used inside StoreProvider");
  return s;
}

/** For pages: returns loaded data, or null while loading (show skeletons). */
export function useData() {
  const s = useStore();
  return s.db && s.idx ? { db: s.db, idx: s.idx, actions: s.actions, today: s.today } : null;
}

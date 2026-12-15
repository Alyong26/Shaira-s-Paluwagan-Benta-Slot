# Complete System Memory: Shaira's Paluwagan and Benta Slot

One document with everything about this system: what it is, the accounts, the code, the database, every screen and button, every process with its rules and calculations, operations, testing, history and decisions. Last updated 2026-12-15 (six simpler flows).

> Credentials are never written here (the repository is public). The Admin password lives only in Supabase Auth.

---

## Contents

1. What the system is
2. Accounts, links and hosting
3. Technology
4. Code map (every folder and file)
5. Data model (all record types)
6. How data is loaded, saved and synced
7. Database (Supabase)
8. Security
9. Navigation (sidebar, tabs, top bar)
10. Every screen, what it shows and its buttons
11. Processes, rules and calculations
12. Statuses
13. Notifications (all kinds)
14. Activity Log
15. Reports and exports
16. Look and feel (loading screen, dark mode, hover, phones, PWA)
17. Operations (deploy, keep-alive, backups, password reset, monitoring)
18. Testing done
19. Change history
20. Decisions made with the user
21. Known limits and ideas for later
22. Troubleshooting

---

## 1. What the system is

An admin-only website for running **paluwagan** (rotating savings groups) and **Benta Slot** (selling a member's future payout).

- Only the Admin account signs in. Members and buyers never log in or upload anything; they send proof of payment on Messenger and the Admin records it.
- **One shared account** (username `admin`) may be used by several people at the same time on different devices.
- Branding: "Shaira's Paluwagan and Benta Slot", logo `public/brand-logo.png` (full) and `public/brand-mark.png` (mark only). Colours: sky `#55BCEB` (primary), navy `#213A6E`, blue `#00619F`. Font: Roboto.
- The site started empty. Sample data exists only in code (`createSeed()` in `src/lib/seed.ts`) and is never used in production.

## 2. Accounts, links and hosting

| What | Value |
|---|---|
| Live site | https://shairas-paluwagan.vercel.app |
| Login | username `admin` = Supabase Auth user `admin@shairaspaluwagan.app` (not a real inbox) |
| GitHub | account **Alyong26**, repo `Alyong26/Shaira-s-Paluwagan-Benta-Slot` (public), branch `main` |
| Vercel | account **alyong26**, team `alyong26s-projects`, project `shairas-paluwagan` (id `prj_uStg0wz00uH3CllvO3khCV83jLVv`), functions region **sin1 (Singapore)**. Every push to `main` deploys to production. Vercel Authentication is off so the app's own login is used |
| Supabase | account **Alyong-0226**, org "Alyong-0226's Org", project `bxgrbqpitfpuwmemraoc` ("MY BUSINESS HUB – PALUWAGAN & BENTA SLOT MANAGEMENT SYSTEM"), region Singapore, Free plan |
| Env vars (Vercel, all environments) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (public values; also in `.env.example` format). Optional `CRON_SECRET` |

Use only these accounts (decided with the user).

## 3. Technology

- **Next.js 16** (App Router, Turbopack). This version has breaking changes: read `node_modules/next/dist/docs/` before changing framework code (see `AGENTS.md`).
- **React 19**, **TypeScript**, **Tailwind CSS v4**, **lucide-react** icons.
- **Supabase**: Postgres database, Auth (the login), Realtime (live sync).
- **Vercel**: hosting, CDN, a daily cron job.
- **GitHub Actions**: a second keep-alive job.
- Checks to run before any push (from the project root): `npx tsc --noEmit`, `npx eslint src`, `npm run build`.
- Run locally: `npm ci`, `cp .env.example .env.local` (fill the two Supabase values), `npm run dev`, open http://localhost:3000.

## 4. Code map

```
src/
  app/
    layout.tsx              Root layout: font, metadata, theme script (dark mode before paint), Toast + Store providers, service worker
    globals.css             Theme tokens, dark mode palette, animations, loading screen styles, print styles
    page.tsx                "/" → sends to /dashboard or /login
    login/page.tsx          Sign-in form (username/password, show password, lockout message, theme toggle)
    offline/page.tsx        Shown by the service worker when offline
    not-found.tsx           404 page
    manifest.ts             PWA manifest (name, icons, start_url /dashboard, standalone)
    favicon.ico, icon.png, apple-icon.png   Browser tab and home-screen icons (file convention)
    api/keep-alive/route.ts Daily Vercel cron target: calls public.keep_alive()
    (admin)/                Everything behind the login
      layout.tsx            Route guard, data load, loading screen, 30-minute idle sign-out
      dashboard/            Overview / Dashboard
      groups/               Paluwagan Management > Groups   (+ groups/[id] = one group)
      payouts/              Paluwagan Management > Payout Schedule
      people/               Member Management               (+ people/[id] = one member)
      benta-slot/           Benta Slot Management > Slot Sales
      buyers/               Benta Slot Management > Buyers
      payments/             Payment Approvals > Approve Payments
      payment-history/      Payment Approvals > Payment History
      reports/              Collections and Financial Reports
      activity-log/         Activity Log
      notifications/        Notifications
      settings/             Settings
  components/
    layout/app-shell.tsx    Sidebar (collapsible; drawer on phones), top bar (online badge, theme toggle, bell), page fade-in
    layout/nav.ts           The 9 sidebar items and which routes belong to each
    layout/section-tabs.tsx Page tabs that join two pages under one sidebar item
    flows/                  The pop-up forms, opened from anywhere through useFlows():
      flows-provider.tsx    recordPayment, addPerson, editPerson, joinGroup, newGroup, releasePayout, sellSlot
      group-form.tsx        Create Paluwagan Group
      person-form.tsx       Add Member / Edit member (with optional group join)
      membership-fields.tsx Group + date joined + calculated position/payout preview
      join-group.tsx        Add to a Group (from a member's page)
      group-add-member.tsx  Add Member from a group (group fixed; pick a person or type a new one in the same pop-up)
      person-picker.tsx     Searchable person list (with "Add a new person")
      record-payment.tsx    Approve Payment (form + modal) and QuickApproveModal (Approve on a list row)
      release-payout.tsx    Release Payout
      benta.tsx             Sell a Slot, Finish sale, Gave seller ₱X, Reverse Transfer
    payments-table.tsx      Payment history table with Void (+ warnings)
    copy-reminder.tsx       "Copy reminder" button (Messenger message)
    ui/primitives.tsx       Button, Card, StatCard, Field (auto-linked labels), Input/Select/Textarea/MoneyInput, Badge, Tabs, Table, Callout…
    ui/modal.tsx            Modal + ConfirmDialog (focus handling, Esc, keyboard trap)
    ui/toast.tsx            Toast messages
    ui/skeleton.tsx         Loading placeholders
    ui/theme-toggle.tsx     Sun/moon button + Light/Dark/Match device picker
    pwa/splash.tsx          Branded loading screen with live progress
    pwa/service-worker.tsx  Registers /sw.js, update banner
  lib/
    types.ts                All record types (section 5)
    store.tsx               The data store: session, loading, live sync, and EVERY action (section 6, 11)
    persist.ts              Load from / save to Supabase (diff → apply_changes)
    supabase.ts             Supabase client (session in sessionStorage), username → email
    domain.ts               Pure business rules: group calculations, statuses, index, sale eligibility, alerts
    records.ts              Record ids, group recalculation (resyncGroup / addMemberSlot)
    alerts.ts               Notification list, read/resolved state, counts
    ledger.ts               Money ledger totals, CSV download helper
    export.ts               Excel (.xlsx), CSV (.zip) and JSON backup builders
    reminder.ts             Messenger reminder text + copy to clipboard
    theme.ts                Dark mode choice and pre-paint script
    format.ts               Peso formatting (centavos), dates, helpers
    seed.ts                 Default settings, empty database, sample data (dev only)
    use-list.ts             Pagination helper
public/
  sw.js                     Service worker (cache "mbh-v6"): static assets + offline page only, never data
  pwa/                      Home-screen icons (192, 512, maskable 512, apple 180)
  brand-logo.png, brand-mark.png, logo.png
supabase/
  migrations/0001_init.sql            Tables, RLS, is_admin(), apply_changes()
  migrations/0002_hardening.sql       Revokes an internal function from API roles
  migrations/0003_keep_alive_and_realtime.sql   keep_alive table + function; app_state added to Realtime
  create-admin.sql                    Creates the Admin on a new project
.github/workflows/keep-alive.yml      GitHub Action: ping every 3 days, re-enables itself
vercel.json                          Region sin1 + daily cron
docs/                                This file, PROJECT-MEMORY.md, USER-MANUAL.md (+ PDF), HANDOVER.md, system flow (HTML/PDF)
```

## 5. Data model

All money is **integer centavos** (₱1.00 = 100) and shown with `formatPeso`. Dates are `YYYY-MM-DD` (local calendar).

| Record | Key fields | Notes |
|---|---|---|
| **Person** | fullName, contactNumber, messengerName, address, notes, active, createdAt | Members and buyers are both People. "Incomplete" = missing contact number or Messenger name |
| **Group** | name, description, contribution, frequency (weekly/monthly), slotCount, startDate, adminFee (0), graceDays (0), archived? | Optional admin-edited dueDates/payoutDates/payoutAmount/status (not exposed in the UI now) |
| **Slot** | groupId, position, originalMemberId, holderId, joinedAt | The heart of the model: contributions, payouts and sales hang off a slot. holderId receives the payout; changes to the buyer after a sale |
| **Contribution** | slotId, groupId, period, dueDate, amountDue, payerId | One per member per period. payerId stays the original member even after a sale |
| **Payment** | kind (contribution / slot_purchase), personId, allocations[{contributionId, amount}], amount, dateReceived, method, reference, notes, voided? | Never edited or deleted: voided with reason |
| **Payout** | slotId, scheduledDate, scheduledAmount, release?{date, amount, method, reference, recipientId}, voidedReleases[] | One per slot |
| **SlotSale** | slotId, sellerId, buyerId, price, status, listedAt/reservedAt/transferredAt, sellerPaid?, cancelled?, reversed? | Status: Available → Reserved → Transferred → Completed, or Cancelled |
| **LedgerEntry** | date, category, direction in/out, amount, person/group/slot, sourceType/sourceId, voided?, reverses? | Categories: Contribution, Slot purchase, Seller proceeds, Payout, Refund, Adjustment |
| **AuditLog** | at, admin, action, entity, summary, before/after, category, personId, groupId, amount | The Activity Log |
| **Alert** (event alerts) | key, severity, title, description, module, href | Logged events (duplicates, blocked double releases); derived alerts are computed live |
| **Settings** | adminName, adminEmail, paymentMethods, allowPartial (false), sessionTimeoutMinutes (30), notifyOverdue, notifyPayouts, defaultFrequency, lastBackupAt… | Stored once in app_state |

## 6. How data is loaded, saved and synced

**Load (after sign-in):** `loadDb()` reads `app_state` (revision, settings, alert states, read notifications) first, then all `records` in pages of 1,000 ordered by `seq`, and rebuilds the full in-memory database. The loading screen shows the real progress (Sign in → Load records → Prepare dashboard). The order (state first, then records) guarantees the app never holds records older than its revision.

**Every action** (`run()` in `store.tsx`):
1. Refuses while offline ("You are currently offline…").
2. Refuses a second click on the same record while the first is processing (lock key per record).
3. Waits for any earlier save to finish (saves run one at a time).
4. Copies the **latest** data, applies the business rules, adds ledger and audit entries.
5. `saveDiff()` sends only the changed records to `apply_changes()` in **one transaction** with the current revision.
6. If another device saved first, the database answers `stale_revision`; the app reloads the latest data and re-runs the action **once**, re-checking every rule (so a period or payout can never be paid twice).
7. Only after the database confirms does the screen show it as saved (toast). On failure: "Nothing was saved…".

**Live sync (real time):**
- Supabase Realtime sends an event to every signed-in device whenever `app_state` changes (every save moves `revision` up by one).
- The event carries the new revision; if it is newer than this device's, the app reloads (inside the save queue) and shows "Updated · Changes made on another device were loaded".
- Backups: a check every 30 seconds while visible, and on tab focus / coming back online.
- Measured on the live site: event arrives in about 1 second; full update 3.2–3.7 s from a far-away test machine (each request ~1 s there); expected about 1 s from the Philippines.
- Per device only: theme, sign-in, idle timer, and any form still being typed (not wiped by an update).

## 7. Database (Supabase)

| Object | Purpose |
|---|---|
| `public.records (collection, id, seq, data jsonb)` | One row per record of every collection (people, groups, slots, contributions, payments, payouts, sales, ledger, audit, eventAlerts). `seq` keeps insertion order |
| `public.app_state` (single row id=1) | `revision`, `settings`, `alert_states`, `read_notifications`. In the `supabase_realtime` publication |
| `public.admins (user_id)` | The only accounts allowed to use the system |
| `public.keep_alive` (single row) | `last_ping`, `last_source`, `pings` |
| `public.is_admin()` | True if the signed-in user is in admins |
| `public.apply_changes(p_base, p_upserts, p_deletes, p_meta)` | The **only** way to write. Admin only; locks app_state; rejects `stale_revision` if p_base is not current; deletes, upserts, updates meta, revision + 1, all in one transaction |
| `public.keep_alive(p_source)` | Updates the keep_alive row. Callable by anyone with the public key; touches nothing else |

- Row Level Security: only admins can read records/app_state; **nobody** can insert/update/delete tables directly.
- Signed-out Realtime listeners receive only an empty "401 Unauthorized" event (verified).
- Check the last keep-alive: `select * from public.keep_alive;`
- Add another login (not needed now; the account is shared): create a Supabase Auth user and insert its id into `public.admins`.

## 8. Security

- Admin-only data access enforced by the database (RLS + admin check in `apply_changes`), not just the UI.
- Session kept in **sessionStorage** (closing the tab signs out); never passwords or tokens in localStorage. localStorage holds only the theme choice and sidebar collapse.
- 5 wrong passwords → sign-in locked 60 seconds (per device).
- 30 minutes idle → signed out (per device).
- **Sign-out is local** (`signOut({ scope: "local" })`): one person signing out never signs out the others sharing the account.
- Password change re-checks the current password first; minimum 8 characters with letters and numbers.
- Content Security Policy allows scripts/styles from the site only, and network only to the Supabase project (https + wss).
- Service worker never caches financial data or Admin pages.
- Supabase advisor notes (accepted): `apply_changes`, `is_admin`, `keep_alive` are SECURITY DEFINER functions callable via the API by design. Recommended in the dashboard: turn on leaked-password protection.

## 9. Navigation

**Sidebar (9 items, in the client's order)** with badges:

| # | Item | Route(s) | Badge |
|---|---|---|---|
| 1 | Overview / Dashboard | /dashboard | |
| 2 | Paluwagan Management | /groups, /groups/[id], /payouts | red: payouts with no recipient (group errors) |
| 3 | Member Management | /people, /people/[id] | amber: active people with no contact number |
| 4 | Benta Slot Management | /benta-slot, /buyers | amber: reserved sales + sellers not yet given the money |
| 5 | Payment Approvals | /payments, /payment-history | red: number of overdue contributions |
| 6 | Collections and Financial Reports | /reports | |
| 7 | Activity Log | /activity-log | |
| 8 | Notifications | /notifications | red: unread notifications |
| 9 | Settings | /settings | |

- **Section tabs:** Paluwagan Management (Groups · Payout Schedule), Benta Slot Management (Slot Sales · Buyers), Payment Approvals (Approve Payments · Payment History).
- **Top bar:** menu button (phones), Online/Offline badge, sun/moon theme toggle, bell with unread count (pulses on new critical alerts).
- **Sidebar footer:** Admin name and sign-out arrow. Desktop sidebar can be collapsed («); phones use a slide-in drawer.
- **Quick actions** (dashboard buttons and other pages): Add Member, Create Paluwagan Group, Release Payout (lists only Due/Delayed payouts), Sell a Slot, Approve Payment (pop-up from the dashboard and member page; on the Payment Approvals page use the inline form or Approve on a list row).

## 10. Every screen

**Login** — Username, Password (eye to show), Sign in. Messages: wrong password (attempts left), lockout countdown, "session has expired". Theme toggle top right.

**Loading screen** — logo with spinning ring, progress bar with %, steps Sign in / Load records / Prepare dashboard, fades into the app. On error: "Could not load your data" with Try again / Sign out.

**Overview / Dashboard** — greeting with Admin name and date; period menu (This month, Last 30 days, This year, All time); quick buttons; 10 cards (each opens its list):
Total Registered Members · Total Active Paluwagan Members · Total Paluwagan Groups (open/active/completed) · Total Paluwagan Collections (+ "₱X of ₱Y due collected (Z%)" bar) · Total Payments Received · Total Unpaid Contributions (due now / later) · Total Overdue Contributions (Needs follow-up / All caught up) · Total Benta Slot Buyers · Total Available Benta Slots · Total Occupied Benta Slots (reserved/transferred, sellers to pay).

**Paluwagan Management > Groups** — search, status tabs, group cards (members, payout amount, collected to date, payouts released, progress), Create Paluwagan Group.

**Group page** — status, members · contribution · dates; buttons Edit details, Archive (or Restore), Add Member (one pop-up: group fixed, pick a person or "Add a new person" typed in the same pop-up, Date Joined today, one save); cards Members, Payout amount, Collected vs expected to date, Payouts released; facts (periods, frequency, total per member, expected collections); tabs **Members & payouts** (position, member, payout date/amount, paid, balance, next due/overdue, payout status, Benta Slot status, Remove / Sell / Release — Release only when Due or Delayed, otherwise "Releases on [date]") and **Collection grid** (member × period paid/unpaid/overdue).

**Paluwagan Management > Payout Schedule** — filter by group/status (Scheduled, Due in 7 days, Delayed, Released), cards (contributions collected, payouts released), per-group member list with Add member (same one-pop-up flow) / Remove member, Release payout (only Due/Delayed; otherwise "Releases on [date]") and Void release.

**Member Management** — search, filter by group and status (Active/Inactive/All), Overdue only; table Name (⚠ = no contact number), Tags (Member/Buyer), Slots held, Paid, Balance, Next due, Status; Export CSV; Add Member.

**Member page** — badges, Registered date; buttons Edit, Add to a Group, Mark inactive/active, Delete (only with no records), Copy reminder (when something is due), Approve Payment; warning when there is no contact number; cards Total paid, Remaining balance, Overdue, Next due; Details; Paluwagan groups joined (contribution, schedule, payment status, total paid, remaining, payout position, payment schedule); tabs Contributions, Payment history, Payouts received, Benta Slot.

**Benta Slot Management > Slot Sales** — cards Available, Reserved, Transferred, Money to give sellers; tabs Needs action / Cancelled; each sale shows seller → buyer, price, payout and date, badge "Seller not yet given the money" and the line "Send the buyer's payment of ₱X to [seller], then click Gave seller ₱X." until done, with Add buyer / Record buyer payment / Cancel / Gave seller ₱X / Release payout (only Due/Delayed, else "Releases on [date]") / Reverse; expandable "Four separate money records" (buyer's purchase, seller proceeds, seller contributions, payout to buyer).

**Benta Slot Management > Buyers** — search, sale status filter, cards (total buyers, slots bought, reserved, paid for slots), table buyer, slot bought, seller, price, payout, status.

**Payment Approvals > Approve Payments** — inline "Approve a payment" form (no pop-up button at the top); right side tabs **Overdue** and **Unpaid · due in 14 days** with group filter; each row has 💬 Copy reminder and **Approve**, which opens a small pop-up: member, group, position, period and due date as text, Amount (pre-filled), Date (today), Method (GCash), Reference, button "Approve ₱X"; closes on success and the row leaves the list.

**Payment Approvals > Payment History** — filters date range, group, method, type (Contribution/Slot purchase), status (Paid/Voided), search; table with Void.

**Collections and Financial Reports** — tabs Collections, Unpaid & overdue, Payouts, Benta Slot, Cash position, Group summary, Ledger; filters date range, group, person, category; Print and Export CSV.

**Activity Log** — category tabs with counts (All, Payments, Payouts, Members, Paluwagan Groups, Benta Slot, Buyers, Settings), date range, name search; columns Date and time, Category, Action, Member or group, Amount, Details ("Show before and after"); Export CSV.

**Notifications** — list newest/most severe first, unread dot, click opens the record; Mark All as Read; "Done" on logged events.

**Settings** — Admin Profile (Name, Email, Current/New/Confirm password, Save); Appearance (Light, Dark, Match device); Archived Groups (search, View, Restore); Export Data (Excel, CSV zip, Full backup JSON, last backup date).

## 11. Processes, rules and calculations

### Groups
- Create asks: name (2–60 chars, unique), contribution (> ₱0), weekly/monthly, start date, description.
- **No member limit. Members = slots = periods. Payout = contribution × members** (admin fee 0).
- Due dates: start date, then every week/month (month-end safe: Jan 31 + 1 month = Feb 28). Position N is paid on period N's due date.
- Adding/removing a member renumbers positions and recalculates periods, due dates, payout amount and payout dates (`resyncGroup`). **Paid periods and released payouts are never changed.**
- Example: 4 members × ₱1,000 weekly → 4 periods, each pays ₱4,000 in total, payout ₱4,000 each; expected collections ₱16,000.
- Status automatic: **Open** (before start or no members) → **Active** (started, has members) → **Completed** (all payouts released).
- Archive: allowed unless a sale is Available/Reserved; dialog lists what is still open (unpaid contributions, payouts not released, sellers not paid) → "Archive anyway". Archived groups leave daily lists and notifications; restore from Settings.

### Members
- Full name required (2–80), PH mobile format if given (`09xx xxx xxxx` / `+639…`), notes ≤ 500.
- Add Member from a group page or Payout Schedule: one pop-up, group fixed; pick an existing person or type a new one (name, contact, optional Messenger/address/notes); Date Joined defaults to today. A new person is created and joined in **one save** with **one** Activity Log entry.
- New members take the **next position**. Joining an Open or Active group is allowed; Completed is not. Date joined cannot be in the future. Late joiners owe the missed periods (Overdue).
- Remove from group only with no payments, no released payout and no sale on that slot. Delete a person only with no records at all; otherwise Mark inactive (inactive people cannot join groups or buy).
- Duplicate name warning when adding.
- **Incomplete record = no contact number** (Messenger name is optional and never flags a record).

### Payments (approval is one step)
- Inline form: pick member → group → period; amount fills in. Or click **Approve** on an Overdue/Unpaid row: small pop-up with the period filled in, "Approve ₱X". Date cannot be in the future. Methods: GCash, Bank transfer, Cash, Other.
- Partial payments are off: amount must equal the period's remaining balance. Over-payment blocked.
- A Paid period cannot be paid again ("A payment for this contribution period has already been recorded…").
- Duplicate guard: same reference number, **or** same person + same amount + same day when either payment has no reference → "Possible duplicate payment" with "Approve anyway" (which also logs a warning notification).
- Saves: payment (Paid at once), ledger "Contribution in" per slot, audit entry.
- **Void**: reason ≥ 5 chars; payment stays crossed out, ledger reversed, period unpaid again. Warning when the slot was sold or its payout released. Slot purchases cannot be voided here (use Reverse Transfer).
- **Copy reminder**: message listing every period overdue or due today (or the next one), with the total.

### Payouts
- Release Payout: offered only for **Due** (payout date today or within 7 days) or **Delayed** payouts; Scheduled ones show "Releases on [date]". Choose payout (or Release on a row); amount pre-filled with the full payout; button shows the amount. (The store's own checks are unchanged.)
- Always released **in full**. If the recipient still owes, a note shows how much; collect separately.
- Blocked: already released (logs a critical notification), archived group, no holder, open sale on the slot, future date, amount not equal to the payout (logs an error notification).
- Saves: release, ledger "Payout out", audit; a Transferred sale on that slot becomes **Completed**.
- Void release: reason; ledger reversed; sale goes back to Transferred.

### Benta Slot
- Buyer pays the selling price and receives the full payout; **buyer pays no contributions**. **Seller keeps paying every remaining contribution**.
- Eligible slot: has a holder; payout not released and date in the future; group Active; never sold before; no other pending sale; seller has no unpaid contributions due before today on that slot.
- Price > ₱0 and ≤ payout.
- Sell a Slot (one form): no buyer → **List as Available**; buyer not paid → **Reserve for buyer**; buyer paid (ticked by default) → **Sell slot** (transfer happens at once); optional "I already gave [seller] the money" → seller proceeds recorded too. All-or-nothing.
- Later: Add buyer (listed), Record buyer payment (reserved, amount must equal price), **Gave seller ₱X** (after you send the buyer's payment to the seller), Cancel (listed/reserved, reason).
- Transfer: buyer payment (kind slot_purchase), ledger "Slot purchase in", slot holder → buyer, sale Transferred.
- Reverse Transfer (before payout released): reason, refund to buyer and amount returned by seller pre-filled ("Change amounts"), button unlocks after a **5-second countdown**; ledger Refund out / Adjustment in; holder back to seller; sale Cancelled (reversed). If the seller was already paid, the returned amount must be > 0.
- A completed sale leaves "Needs action" once the seller is paid.

### Money ledger
Every money movement is a ledger line. Totals skip voided lines and the adjustments that reverse them, so nothing is counted twice. Cash position = total in − total out per category.

## 12. Statuses

- Contribution: **Paid** (approved), **Unpaid** (not paid, due date not passed), **Overdue** (due date passed, unpaid; no grace period). Part-paid stays Unpaid/Overdue.
- Member in a group: Overdue if any period overdue; else the current period's status; Paid when all paid.
- Payout: Scheduled, **Due** (within 7 days), **Delayed** (date passed, not released), Released.
- Group: Open, Active, Completed (+ Archived).
- Sale: Available, Reserved, Transferred, Completed, Cancelled.
- Person: Active / Inactive; tags Member / Buyer.

## 13. Notifications

Derived (clear by themselves when fixed): Contribution overdue (per member and slot) · Payout due today / Upcoming payout · Payout delayed · Payout with no assigned recipient · Reserved slot waiting for buyer payment · Seller not yet given the money ("Send it, then click Gave seller ₱X") · Payout not pointing to the buyer (critical) · Incomplete person record (only when the contact number is missing) · Possible duplicate person · Time to download a backup (after 30 days without a backup, monthly).

Logged events (need "Done"): Possible duplicate payment recorded · Attempt to release a payout twice (critical) · Payout amount mismatch · Attempt to sell an already sold slot / Duplicate transfer attempt (critical).

Settings switches: notifyOverdue, notifyPayouts. Archived groups produce none. "Mark All as Read" is shared by everyone on the account.

## 14. Activity Log

Every action is recorded with time, admin label, category, member/group, amount and before/after: sign-in, failed sign-in, sign-out (incl. "Session expired after inactivity"), create/edit/delete people, group create/edit/archive/restore, member added/removed, payment approved/voided, payout released/voided, slot listed/reserved/transferred/"Gave seller the money"/cancelled/reversed; "Added member X to G at position N" is one entry for a new person added from a group, notifications acknowledged/resolved, settings, password change, backup downloaded. All actions show the same Admin name (shared account; per-device names were declined).

## 15. Reports and exports

- Reports tabs: Collections (expected vs collected per period), Unpaid & overdue (who owes, days late), Payouts, Benta Slot (sales), Cash position (in/out/net by category), Group summary, Ledger. Print (light, no menus) and Export CSV.
- Export (Settings): **Excel .xlsx** with sheets Members, Groups, Archived Groups, Payment Schedules, Payments, Payouts, Benta Slots, Buyers, Activity Log; **CSV .zip** of the same; **Full backup .json** (all data). File name `Shairas-Paluwagan-Backup-YYYY-MM-DD`. Each export records the backup date. CSV cells are protected from spreadsheet formula injection.

## 16. Look and feel

- **Loading screen** with real progress (see section 10); progress indicators keep moving even with "reduce motion".
- **Hover**: buttons tint blue and lift 1px, cards lift with a blue border, table rows tint blue, sidebar items and tabs highlight.
- **Dark mode**: Light / Dark / Match device (default). Saved per device (localStorage `mbh-theme`), applied before the page paints. Colour tokens swap in `globals.css` (`html.dark`); use `bg-card`, not `bg-white`. Print is always light.
- **Phones**: fields use 16px text (iPhone does not zoom in); pop-ups do not pop the keyboard up on touch screens; `html, body { overflow-x: clip }` keeps every page exactly the screen width (wide tables scroll inside their own box); tested on Pixel 7 and iPhone 13 in light and dark.
- **Icons/PWA**: tab icon `favicon.ico` + `icon.png`, `apple-icon.png`, PWA icons in `public/pwa/` (maskable keeps the logo in the safe zone). Do **not** set `metadata.icons` in `layout.tsx` (it replaces the file icons and the tab shows a globe). Chrome installability check: no errors. Installable via Add to Home Screen / Install.

## 17. Operations

- **Deploy**: push to `main` → Vercel builds and deploys production automatically (~1 minute). Check the deployment is READY.
- **Keep the database awake** (Free Supabase pauses after 7 days without activity):
  1. Vercel cron daily 03:17 UTC → `/api/keep-alive`.
  2. GitHub Action "Keep database awake" every 3 days (also re-enables itself; GitHub disables schedules in public repos after 60 days without commits). Run manually: repo → Actions → Keep database awake → Run workflow.
  - Verify: `select * from public.keep_alive;` (last_ping, last_source). If the project ever pauses: Supabase dashboard → Restore project.
- **Backups**: Settings → Export Data monthly (reminder notification after 30 days). Consider Supabase Pro for daily backups and point-in-time restore.
- **Reset the Admin password** (no recovery email, the login address is not a real inbox): Supabase → SQL Editor:
  ```sql
  update auth.users
     set encrypted_password = extensions.crypt('NEW-PASSWORD-HERE', extensions.gen_salt('bf'))
   where email = 'admin@shairaspaluwagan.app';
  ```
  Then tell everyone using the shared account the new password.
- **Monitoring**: Vercel deployments and runtime logs; Supabase logs/advisors; the in-app Activity Log and Notifications.
- **Database changes**: add a new file in `supabase/migrations/` and apply it to the project; never write to tables directly.

## 18. Testing done

- End-to-end browser tests against an in-memory copy of the database (so the live data stayed clean): create group, add 4 members + buyer, approve payments, duplicate warning, two payments same day with different references, release payout, sell slot (buyer paid + seller paid), reports and dashboard totals checked by hand, edit member, void payment, notifications, activity log, archive/restore, settings, password change, exports (xlsx/csv/json), sign-out, mobile layout, dark mode on every page, two-device sync, reverse transfer with countdown, copy reminder, backup reminder, archive/void warnings.
- Live checks: `apply_changes` in a rolled-back transaction (save works, stale save refused); keep-alive from GitHub Action and Vercel route; Realtime event delivery (~1 s) and website auto-update (3/3); signed-out listener gets no data; local sign-out leaves other sessions working; Chrome installability; live sign-in.

## 19. Change history

| Commit | Change |
|---|---|
| 43b904c | Production release: Supabase database, real Admin login |
| fec85bd, 7808737 | Project memory: live links and accounts |
| 6a95c15 | Loading screen with live progress, hover effects, cursor-jump fix in pop-ups, duplicate-check fix, dashboard collections wording, linked form labels, user manual |
| b37c4a9 | Dark mode, live sync between devices |
| e470087, 5dc3163 | Keep-alive (Vercel cron + GitHub Action), Realtime instant sync, archive/void warnings, Copy reminder, backup reminder, handover guide |
| 6abc754 | Printable user manual (PDF) |
| 3714106 | Faster live sync (revision from the event) |
| 1ac15bb | Shared account: local sign-out; Vercel functions in Singapore |
| ca3233e | Tab icon fix, sharper app icons, phone fixes (16px fields, no auto keyboard, no page widening) |
| (this change) | Six simpler flows: one-pop-up Add Member from a group, incomplete = no contact number, "Gave seller ₱X", quick Approve pop-up from the lists, Release only when due, single approve path on Payment Approvals |

## 20. Decisions made with the user

- Admin only; no member or buyer accounts. **One account shared by several people.**
- Payment approval is one step; no pending queue, no rejected status. Contribution statuses only Paid, Unpaid, Overdue.
- Seller keeps paying after a sale; buyer "receives clean". Completed sale stays visible until the seller is paid.
- Simplify wherever possible: fewer screens, one-click saves.
- Keep the branding, logo and the light-blue button colour.
- No per-device user names in the Activity Log.
- Accounts: GitHub Alyong26, Vercel alyong26, Supabase Alyong-0226.

## 21. Known limits and ideas for later

- The Activity Log cannot tell which person on the shared account did an action.
- Supabase Free plan: no automatic point-in-time backups (use monthly exports or upgrade to Pro).
- Leaked-password protection is a Supabase dashboard setting (turn on if the plan allows).
- The whole database is loaded into the browser; fine for thousands of records, would need paging for very large histories.
- Ownership of Vercel/Supabase/GitHub can be transferred to the client if wanted.

## 22. Troubleshooting

| Problem | Fix |
|---|---|
| "You are offline" | Check internet; nothing is saved while offline |
| "Your data was changed in another window or device" | Latest data already loaded; repeat the action |
| "Session expired" | Sign in again (30 minutes idle) |
| Forgot password | Developer resets it with the SQL in section 17 |
| "Could not load your data" | Try again; check Supabase is not paused; check Vercel env vars |
| Tab shows a globe | Hard refresh; make sure `metadata.icons` is not set in `layout.tsx` |
| Phone zooms into a field | A field below 16px text; keep `text-base sm:text-sm` in `inputBase` |
| Page wider than the phone | Something overflows; wrap wide content in `overflow-x-auto` |
| Keep-alive failed (GitHub email) | Open Supabase; restore if paused; re-run the workflow |

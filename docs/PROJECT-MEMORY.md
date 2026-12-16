# Project Memory: Shaira's Paluwagan and Benta Slot

Everything needed to continue this project in a new session. Last updated 2026-12-16 (End Date, Kinsenas, Payout Release; confirmed client decisions).

## What it is

An admin-only website for Shaira to run paluwagan (rotating savings) groups and Benta Slot (selling a member's future payout). Only the admin logs in. Members and buyers never log in or upload anything; they send proof of payment through Messenger and Shaira records it.

- Branding: "Shaira's Paluwagan and Benta Slot", logo `public/logo.png`
- Login: username `admin` (= Supabase Auth user `admin@shairaspaluwagan.app`). The password is stored only in Supabase Auth; change it in Settings
- Live site: https://shairas-paluwagan.vercel.app (Vercel project `shairas-paluwagan`, account alyong26; env vars set for Production/Preview/Development; Vercel Authentication turned off so Shaira reaches the app's own login)
- Repository: https://github.com/Alyong26/Shaira-s-Paluwagan-Benta-Slot (branch `main`). Vercel deploys every push to `main` automatically
- Accounts (decided with the user, use only these): GitHub **Alyong26** · Vercel **alyong26** · Supabase **Alyong-0226** (org "Alyong-0226's Org")
- Supabase: org "Alyong-0226's Org", project `bxgrbqpitfpuwmemraoc` ("MY BUSINESS HUB – PALUWAGAN & BENTA SLOT MANAGEMENT SYSTEM", Singapore)

## Tech

- Next.js 16 App Router with Turbopack (see `AGENTS.md`: this version has breaking changes)
- Tailwind v4, TypeScript, lucide-react icons
- Supabase (Postgres + Auth). See "Database" below
- The app loads all data after sign-in and keeps a working copy in a React context (`src/lib/store.tsx`). Every action validates against the latest copy, then saves only the changed records to Supabase in one transaction. Nothing shows as saved until the database confirms it
- The site starts empty. Sample data is kept in `createSeed()` in `src/lib/seed.ts` (not used in production)
- Money is stored as whole centavos and shown with `formatPeso`
- Run checks from the project root: `npx tsc --noEmit`, `npx eslint src`, `npm run build`

## Rules that must not change

- Admin only; no member or buyer accounts
- Payment approval is one step: no pending queue, no rejected status
- Contribution statuses are only Paid, Unpaid and Overdue
- Never store passwords or tokens in localStorage (the Supabase session is kept in sessionStorage)
- Never cache financial data in the service worker
- Keep the branding and logo (the user confirmed the light-blue button colour is fine)
- Benta Slot: the **seller keeps paying every remaining contribution** until the group ends (contribution `payerId` stays the original member after a sale); the buyer pays only the selling price and receives the full payout (confirmed by the client 2026-12-16)
- **Partial payments are not allowed**: each period is paid in full, amount = the period's remaining balance; a short amount is refused with "Partial payments are not allowed. Approve the full ₱X for this period." (confirmed by the client 2026-12-16)

## Sidebar (10 items)

1. Overview / Dashboard
2. Paluwagan Management (Groups only, no tabs)
3. Member Management
4. Benta Slot Management (tabs: Slot Sales, Buyers)
5. Payment Approvals (tabs: Approve Payments, Payment History)
6. Payout Release (tabs: Ready to Release, Coming Up, Released; badge = slots Ready to Release)
7. Collections and Financial Reports
8. Activity Log
9. Notifications
10. Settings (Admin Profile, Appearance, Archived Groups, Export Data)

`/payouts` (old Payout Schedule) redirects to `/payout-release` (`next.config.ts`).

## How the main features work

### Groups
- Create Group asks only, in order: Group Name, Contribution Amount, Payment Frequency (Weekly, Kinsenas (15 days), Monthly), Start Date, **End Date** (required), Group Description. There is no Member Limit field
- **The dates decide everything.** Payment periods = the due dates from Start Date to End Date (weekly = every 7 days, Kinsenas = every 15 days, monthly = same day each month counted from the start, month-end safe). One slot per period. Payout = contribution × periods. If the End Date is not a due date, the last due date before it is used ("Last due date: …"). End Date must be after Start Date and give at least 2 periods. Live summary: "7 payment periods · 7 slots · Payout ₱7,000.00 each · Dec 1, 2026 to Jan 12, 2027"
- Slots: "Members: 5 of 7 slots". A new member takes the lowest open slot (payout position); positions never shift. Removing a member opens that slot again
- **Contributions exist only while every slot is filled** (`resyncGroup` in `src/lib/records.ts`): an Open group has nothing due, so every period collects the full payout amount. Paid periods and released payouts are never changed
- Status (automatic, `buildIndex`): **Open** (free slots; a notification "[Group] still has open slots (5 of 7). Add members or change the End Date." once the start date has passed), **Full** (every slot filled, start date not yet reached), **Active** (every slot filled and started), **Completed** (every payout released). Full/Completed groups are not offered in group dropdowns; the group page shows a disabled "All 7 slots are filled" button
- Edit details can change the End Date: slots and payout update with it. Blocked if it gives fewer periods than the members, the highest taken position, a period with a payment, or a released payout (the reason is shown)
- Groups made before End Date existed: on the first load after this change the app saved their current last due date as End Date (one Activity Log line per group). Their slots equal their members, so periods, payments and payouts are unchanged
- Archive instead of delete. Archived groups move to Settings > Archived Groups, where they can be viewed, searched and restored
- A member can be removed only if they have no payments, no released payout and no sale

### Members
- Fields: full name (required), contact number, Messenger name, address, notes. No username
- Member page shows their groups, balances, payment history, payouts and Benta Slot sales

### Payments
- Approve Payment: pick member, group, period; amount fills in; one click saves it as Paid. From the Overdue/Unpaid list, "Approve" opens a small pop-up with the period already filled in
- Duplicate payments are warned about before saving

### Payouts (Payout Release page, the only place to release)
- A payout belongs to a SLOT and goes to whoever holds it: the original member, or the buyer after a Benta Slot transfer ("Bought from [seller]")
- **Ready to Release**: payout date today or past, not released, group Active and not archived, slot has a holder, no Available/Reserved sale on the slot (`payoutRows()` in `src/lib/domain.ts`, also used by the sidebar badge and the release form's picker). Oldest first; past dates show "Delayed"; button "Release ₱7,000.00" opens the release form with slot, recipient and amount filled in. Info note (never blocks): "[payer] still owes ₱X in this group" (the payer of a sold slot is the seller)
- **Coming Up**: not-yet-due payouts, soonest first, "Releases on [date]", or "Finish or cancel the Benta Slot sale first" / "The group still has open slots"
- **Released**: history with method, reference and Void release
- Search by name (holder, seller, group) and group filter on all tabs; "Contributions collected" and "Payouts released" are two separate cards
- Release rules in the store: full amount only, no double release, recipient = slot holder, archived/open-sale/not-Active/not-yet-due are blocked, a Transferred sale becomes Completed on release, voiding a release restores it
- No Release buttons elsewhere: group page shows payout status and date; Benta Slot cards show a "Release in Payout Release" link when ready; the dashboard quick action opens the page

### Benta Slot (selling a payout)
- The buyer pays the selling price and receives the payout. The buyer pays no contributions
- The seller keeps paying every remaining contribution until the group ends
- Sell a Slot is one form: slot, price, buyer (optional), "buyer has paid", "I already gave the seller the money"
  - No buyer: List as Available
  - Buyer, not paid: Reserve for buyer
  - Buyer paid: Sell slot (transfer happens at once)
- A listed slot has "Add buyer"; a reserved slot has "Record buyer payment"; later "Gave seller ₱X"
- Reverse Transfer: type a reason, amounts are pre-filled (Change amounts link), button unlocks after a 5-second countdown
- Completed sales disappear from the Benta Slot page once the seller is paid. If the seller is still unpaid, the sale stays under "Needs action"

### Notifications and Activity Log
- Notifications: overdue contributions, payouts due or delayed, sale issues. "Mark All as Read" clears the sidebar count
- Activity Log: every action with category tabs, date range and name search, newest first

### Export (Settings)
- Excel (.xlsx), CSV (.zip of CSV files) and full backup (.json)
- File name: `Shairas-Paluwagan-Backup-YYYY-MM-DD`

## Database

- `public.records (collection, id, seq, data jsonb)`: one row per record of every collection (people, groups, slots, contributions, payments, payouts, sales, ledger, audit, eventAlerts). `seq` keeps insertion order
- `public.app_state` (single row): `revision`, `settings`, `alert_states`, `read_notifications`
- `public.admins (user_id)`: the only accounts allowed to use the system
- `public.apply_changes(p_base, p_upserts, p_deletes, p_meta)`: the only way to write. Admin-only, one transaction, rejects with `stale_revision` if another window saved first. The app then reloads and re-applies the action once, re-checking every rule (so a period can never be paid twice from two tabs)
- Row level security: only admins can read; nobody can write directly to the tables
- SQL lives in `supabase/migrations/`; `supabase/create-admin.sql` creates the Admin on a new project
- Client code: `src/lib/supabase.ts` (client, username → email), `src/lib/persist.ts` (load, diff, save)
- Env vars: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (also added to the CSP `connect-src` in `next.config.ts`)

## Important files

| Area | File |
|---|---|
| Data store and all actions | `src/lib/store.tsx` |
| Supabase client / save and load | `src/lib/supabase.ts`, `src/lib/persist.ts` |
| Database SQL | `supabase/` |
| Types | `src/lib/types.ts` |
| Status rules, alerts, eligibility | `src/lib/domain.ts` |
| Group recalculation | `src/lib/records.ts` |
| Empty start and sample data | `src/lib/seed.ts` |
| Export files | `src/lib/export.ts` |
| Forms (dialogs) | `src/components/flows/` |
| Sidebar | `src/components/layout/nav.ts` |
| Page tabs that join pages | `src/components/layout/section-tabs.tsx` |
| Pages | `src/app/(admin)/*/page.tsx` |

## Known limitations and next steps

- One Admin account. To add another, create a Supabase Auth user and insert its id into `public.admins`
- Supabase free projects pause after a week without activity; open the dashboard to restore if that happens (or upgrade to Pro)
- Leaked-password protection in Supabase Auth is a dashboard setting (Authentication > Policies); turn it on if available on the plan

## Changes made 2026-12-14 (production release)

- Added Supabase database and real Admin login; removed demo password and "frontend preview" texts
- Password change is now saved (Supabase Auth, current password re-checked)
- Record ids now include a random part (the old ones could repeat after ~17 hours, which matters once data is stored)
- Saves are queued one at a time; a save refused because another window saved first is retried once on fresh data
- A buyer's member page no longer shows the seller's payment status on a bought slot
- Service worker cache version bumped to `mbh-v3` (now `mbh-v4`)

## Changes made 2026-12-14 (full system check)

- Loading screen (`src/components/pwa/splash.tsx`) shows real progress: `loadDb()` reports steps and record pages, the store exposes `progress`, and the Admin layout keeps the screen up until the bar fills, then fades into the app. Progress indicators keep moving even with "reduce motion" turned on
- Stronger hover effects: buttons (blue tint and slight lift), clickable cards, table rows, tabs, sidebar items
- Fixed: pop-up forms moved the cursor back to the first field whenever the page re-rendered (typing could land in the wrong box)
- Fixed: two payments from the same person, same amount, same day were flagged as duplicates even with different reference numbers
- Dashboard Collections card now says "₱X of ₱Y due collected (Z%)" instead of mixing two totals
- Form labels are linked to their inputs (`Field` in `primitives.tsx`)
- Default Admin email is admin@shairaspaluwagan.app (was a .test placeholder)
- Tested end to end against an in-memory copy of the database (create group, members, payments, duplicates, payout, Benta Slot sale and reversal, void, archive/restore, settings, password, exports, notifications, reload, mobile); the live `apply_changes` was checked inside a rolled-back transaction

## Changes made 2026-12-14 (dark mode and live sync)

- Dark mode: `src/lib/theme.ts` (choice in localStorage `mbh-theme`: light/dark/system; `THEME_SCRIPT` in `app/layout.tsx` sets the `dark` class before paint), `src/components/ui/theme-toggle.tsx` (top bar + login toggle, Settings > Appearance picker)
- How dark mode works: colour tokens live in a plain `@theme` block (not `inline`) so `html.dark` in `globals.css` can swap them, including the slate/red/emerald/amber/violet/sky shades. Use `bg-card` (not `bg-white`) for surfaces; `dark:` variant is available. Print stays light
- Live sync: Supabase Realtime (`app_state` is in the `supabase_realtime` publication, migration 0003) triggers an immediate revision check; a 30 s timer and focus/visibility/online also check. If another device saved, the store reloads (inside the save queue) and shows an "Updated" toast

## Changes made 2026-12-14 (handover)

- Keep-alive: `public.keep_alive(text)` (migration 0003, anon may execute; it only updates one row of `public.keep_alive`). Called daily by the Vercel cron `/api/keep-alive` (`vercel.json`, optional `CRON_SECRET`) and every 3 days by `.github/workflows/keep-alive.yml` (re-enables itself against GitHub's 60-day rule)
- Instant sync via Supabase Realtime (see above)
- Archive dialog lists open items (unpaid contributions, payouts not released, sellers not paid) and says "Archive anyway"
- Void dialog warns when the payment's slot was sold or its payout released
- "Copy reminder" Messenger message (`src/lib/reminder.ts`, `src/components/copy-reminder.tsx`) on the member page and the Payments overdue/unpaid list
- Backup reminder: `settings.lastBackupAt` set by `recordBackup()` on every export; a monthly "Time to download a backup" notification after 30 days
- Modal autofocus no longer moves the cursor if a field is already focused
- `docs/HANDOVER.md` written for the client, with maintainer notes (password reset SQL, accounts, keep-alive checks)

## Shared account (decided with the user)

- One Admin account is shared by several people at the same time. Sign-out (manual and the 30-minute idle timeout) uses `signOut({ scope: "local" })` so it never ends the other people's sessions
- Vercel functions run in `sin1` (Singapore, `vercel.json`), next to the Supabase database

## Icons, PWA and phones (2026-12-14)

- Browser tab icon: `src/app/favicon.ico` (16–64 px) and `src/app/icon.png`; home screen: `src/app/apple-icon.png`, `public/pwa/*` (logo on white, maskable keeps the logo in the safe zone). Do not set `metadata.icons` in `layout.tsx`: it replaces the file icons and the tab shows a globe
- Form fields use 16px text on phones (`text-base sm:text-sm`), otherwise iPhone Safari zooms into every field
- Pop-ups do not auto-focus a field on touch screens (no keyboard jumping up)
- `html, body { overflow-x: clip }`: a wide table could make phones widen and zoom out the group page, so pop-ups opened off-screen
- Chrome installability check passes; service worker cache `mbh-v5`

## Changes made 2026-12-15 (six simpler flows; screens and labels only)

No database, `apply_changes`, money calculation or ledger changes.
1. **Add Member from a group in one pop-up** (`src/components/flows/group-add-member.tsx`, used by the group page and Payout Schedule): group is fixed (`MembershipFields lockGroup`), pick a person or click "Add a new person" to type name/contact (+ optional Messenger/address/notes) in the same pop-up; Date Joined defaults to today. New person = one `addPerson(input, join)` save, one toast and now **one** Activity Log entry ("Added member X to G at position N"). Member Management's Add Member still has the optional group picker
2. **Incomplete = no contact number only** (`domain.ts`): Messenger name no longer counts. Notification text, ⚠ marker (tooltip "No contact number"), member page warning and the Member Management badge follow it
3. **"Mark Seller Paid" → "Gave seller ₱X"** (button and pop-up), reminder line under the sale card "Send the buyer's payment of ₱X to [seller], then click Gave seller ₱X.", badge "Seller not yet given the money", card "Money to give sellers", notification "Seller not yet given the money", Activity Log action "Gave seller the money". The Sell a Slot checkbox "I already gave [seller] the money" is unchanged
4. **Approve from the Overdue / Unpaid list in a small pop-up** (`QuickApproveModal` in `record-payment.tsx`): member/group/period shown as text, Amount (pre-filled), Date (today), Method (GCash), Reference, "Approve ₱X". Same validation and duplicate warning; closes on success and the row leaves the list
5. **Release only when due** (superseded 2026-12-16 by the Payout Release page): the Release button shows only on Due (today or within 7 days) or Delayed payouts (group page, Payout Schedule, Benta Slot). Scheduled payouts show "Releases on [date]". The Release Payout picker lists only Due/Delayed (message when none). Store checks unchanged
6. **Payment Approvals page**: the top "Approve Payment" pop-up button was removed; the inline "Approve a payment" form stays. Dashboard and member page still open the pop-up
- Service worker cache `mbh-v6`

## Changes made 2026-12-16 (End Date, Kinsenas, Payout Release)

- New frequency **Kinsenas (15 days)** (`Frequency = "weekly" | "kinsenas" | "monthly"`; `frequencyLabel()` / `periodLabel()` in `format.ts` used everywhere, including exports and the Messenger reminder)
- **End Date** on groups (`Group.endDate`); `calcGroup()` counts due dates from Start to End Date; one slot per period; payout = contribution × periods; `datesUntil()` in `domain.ts`; `openPositions()` / `addMemberSlot()` in `records.ts`
- Status Open / Full / Active / Completed by slots (see Groups). `idx.groupSlots` gives total and filled slots
- Notification "still has open slots"; payout due/delayed notifications only for Active groups; payout links go to `/payout-release`
- New **Payout Release** page and sidebar item; Payout Schedule page removed; `/payouts` redirects
- Store: `createGroup` requires End Date (≥ 2 periods); `updateGroupInfo` can change End Date (`endDateBlocker`); `releasePayout` also blocks non-Active groups and payouts before their date
- Older groups got their End Date saved on first load (verified locally on a copy of the live data: only `groups.endDate` and Activity Log lines changed)
- Payment Approvals: the form and the list stack below 1536 px wide so the list's Approve buttons are never cut off
- Service worker cache `mbh-v7`

## Changes made 2026-12-16 (fix and docs)

- Payout Release > Coming Up: a **Full** group (every slot filled, start not reached) now shows "Releases on [date]"; "The group still has open slots (X of Y)" only for **Open** groups (`payoutRows()` in `domain.ts`). Ready to Release rules unchanged (still requires an Active group)
- Short payments refused with "Partial payments are not allowed. Approve the full ₱X for this period." (store and payment forms)
- Client decisions recorded in the rules (seller keeps paying; no partial payments)
- Doc fixes in the system memory and user manual; service worker cache `mbh-v8`

## Decisions made with the user

- Seller keeps paying after a sale; buyer "receives clean" (confirmed by the client 2026-12-16)
- No partial payments; each period paid in full (confirmed by the client 2026-12-16)
- Completed sale stays visible until the seller is paid
- Simplify wherever possible: fewer screens, fewer choices, one-click saves
- Every transaction is one form and one confirm, with amounts, names and dates filled in; money buttons show the exact amount ("Approve ₱1,000.00", "Release ₱7,000.00"); never ask for what the system knows (group, slot, recipient, payout amount); one toast; the item leaves its list
- Groups are sized by their dates (End Date), not a member limit

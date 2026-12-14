# Handover: Shaira's Paluwagan and Benta Slot

Welcome, Shaira! Your system is live and ready to use. This page covers everything you need on day one. The full guide for every screen is in the **User Manual** (`USER-MANUAL.md`).

---

## Your website

- **Link:** https://shairas-paluwagan.vercel.app
- **Username:** `admin`
- **Password:** your developer gives you the first password privately. Change it on your first sign-in (see below).

Works on phone, tablet and computer. On your phone you can tap **Add to Home Screen** so it opens like an app.

---

## First sign-in checklist (5 minutes)

1. Open the link and sign in with `admin` and the password you were given.
2. Go to **Settings > Admin Profile**:
   - Check your **Name** (it appears in "Good day, …" and in the Activity Log).
   - Under **Password**, type the current password, then a **new password** (at least 8 characters, with letters and numbers) twice. Click **Save**.
   - Write the new password somewhere safe. Your developer cannot see it.
3. Optional: in **Settings > Appearance**, choose **Light**, **Dark** or **Match device**.
4. You're ready. The system starts empty.

---

## Setting up your first group (in this order)

1. **Paluwagan Management > Create Paluwagan Group:** name, contribution, Weekly or Monthly, start date.
2. **Member Management > Add Member:** for each member, type the name and contact number and choose the group. Members get payout positions in the order you add them (1st added = 1st payout).
3. Check the group page. The payout amount, number of periods and all dates are calculated for you.

## Everyday work

| When this happens | Do this |
|---|---|
| A member sends proof of payment on Messenger | **Payment Approvals**: choose the member, group and period, add the reference number, then **Approve Payment** |
| A member is late | Open their page and click **Copy reminder**, then paste it in Messenger |
| It's someone's payout day | **Paluwagan Management > Payout Schedule**: click **Release**, then send the money |
| A member wants to sell their payout | **Benta Slot Management > Sell a Slot** |
| You entered something wrong | Payments and payouts are never deleted: use **Void** with a reason, then enter it again correctly |
| A group is finished | Open it and click **Archive** (you can restore it anytime in Settings) |

Check the **bell** (Notifications) once a day. It lists overdue payments, payouts due, sales waiting, and a monthly backup reminder.

## Once a month: download a backup

**Settings > Export Data**: download **Full backup (.json)** and **Excel (.xlsx)**, and save both to Google Drive or email them to yourself. The system reminds you if 30 days pass without a backup.

## Good to know

- **Only you sign in.** Members and buyers never log in.
- **Everything saves online instantly.** Nothing is saved while you are offline; a red banner tells you so.
- **Using phone and computer together is fine.** Changes appear on the other device automatically.
- **Signed out after 30 minutes idle**, or when you close the tab. Just sign in again.
- **5 wrong passwords** lock sign-in for 60 seconds.

## If something goes wrong

| Problem | What to do |
|---|---|
| Forgot your password | Ask your developer to reset it (the login email is not a real inbox, so there is no "Forgot password" email). |
| "Could not load your data" | Tap **Try again**. If it continues, contact your developer. |
| "Your data was changed in another window or device" | The newest data is already loaded. Check it and repeat the action. |
| Anything else looks wrong | Check the **Activity Log**: it shows every action with date and time. Then contact your developer. |

---

## For the developer / maintainer

| Item | Where |
|---|---|
| Code | GitHub `Alyong26/Shaira-s-Paluwagan-Benta-Slot`, branch `main` (every push deploys to production) |
| Hosting | Vercel project `shairas-paluwagan` (team alyong26s-projects) |
| Database and login | Supabase project `bxgrbqpitfpuwmemraoc` (org "Alyong-0226's Org"), region Singapore |
| How the system works | `docs/PROJECT-MEMORY.md` |
| Database SQL | `supabase/migrations/` (0001 schema, 0002 hardening, 0003 keep-alive and realtime) |

**Keeping the database awake** (free Supabase projects pause after 7 days without activity). Two independent pings call `public.keep_alive()`, which updates one timestamp row:
1. **Vercel cron**, daily at 03:17 UTC: `vercel.json` → `/api/keep-alive`.
2. **GitHub Action** "Keep database awake", every 3 days: `.github/workflows/keep-alive.yml`. Each run re-enables itself, because GitHub switches off schedules in public repositories after 60 days without commits. Run it by hand from the **Actions** tab.

Check the last ping in the Supabase SQL editor: `select * from public.keep_alive;`

**Reset the Admin password** (the login email `admin@shairaspaluwagan.app` is not a real inbox, so recovery emails can't be used). In the Supabase dashboard > SQL Editor, run, with your new password:

```sql
update auth.users
   set encrypted_password = extensions.crypt('NEW-PASSWORD-HERE', extensions.gen_salt('bf'))
 where email = 'admin@shairaspaluwagan.app';
```

Give the new password to Shaira privately and ask her to change it in Settings.

**Recommended Supabase dashboard settings** (not available through code):
- Authentication > Policies (or Attack Protection): turn on **leaked password protection** if the plan allows it.
- Consider the **Pro plan** for daily backups with point-in-time restore and no pausing at all.

**Transferring ownership (optional):** Vercel and Supabase projects can be transferred to an account the client owns (Vercel: Project Settings > Transfer; Supabase: Organization > move project). The GitHub repository can be transferred in its Settings. Keep at least one person with access to all three.

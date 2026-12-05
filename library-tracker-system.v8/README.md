# Library Tracker System

A mobile-first university library portal built with **HTML5, CSS3, vanilla JavaScript (ES modules) and Supabase** (PostgreSQL, Auth, Row Level Security, Realtime).

- **Students** register, verify their university email, then sign in with their **Student ID + password** to search the catalog, reserve books, book study rooms, join events, send fine payment requests and show a digital QR library card.
- **Staff** sign in with their **Staff ID + password** and manage users, inventory, borrowing, fines, facilities and events.

Supabase project: `https://iokvwmgnebosmohhpywu.supabase.co`

---

## Contents

1. [Folder structure](#1-folder-structure)
2. [Database setup (SQL scripts)](#2-database-setup-sql-scripts)
3. [Real email verification with custom SMTP](#3-real-email-verification-with-custom-smtp)
4. [Run the app](#4-run-the-app)
5. [Create accounts (student and staff)](#5-create-accounts-student-and-staff)
   - [5a. Deleting, reactivating and account history](#5a-deleting-reactivating-and-account-history)
6. [How registration and login work](#6-how-registration-and-login-work)
7. [Real-time data](#7-real-time-data)
8. [How to verify real-time data in Supabase](#8-how-to-verify-real-time-data-in-supabase)
9. [Database reference](#9-database-reference)
10. [Troubleshooting](#10-troubleshooting)
11. [Module 1 & 2 flowchart map](#11-module-1--2-flowchart-map)
12. [Module 3 & 4 flowchart map](#12-module-3--4-flowchart-map)
13. [Module 5 & 6 flowchart map](#13-module-5--6-flowchart-map)
14. [Questions answered and changes on 29 Nov 2026](#14-questions-answered-and-changes-on-29-nov-2026)

---

## 1. Folder structure

```
index.html                          Public University Library Portal (signed-out visitors only)
config/supabase-config.js           Supabase URL + publishable key, one shared client
css/                                base · layout · components · pages
components/application-shell.js     Sidebar + top bar for each role (page-level role check)
js/core/
  authentication-service.js         Register, ID login, verification email, password reset, role guard
  user-account-service.js           Calls the Edge Functions (add / delete accounts), profile validation
  realtime-sync.js                  Supabase Realtime subscriptions (auto re-fetch on change)
  user-interface-helpers.js         Toasts, modals, formatting, fine calculator
  catalog-helpers.js · google-books-service.js · qr-code-helpers.js
  library-records-helpers.js        Shared by modules: book status labels, find a student by ID
  history-view.js · history-sources.js   The History tab of every module (drawing + Supabase queries)
js/modules/                         Flowchart logic per module (pages call these)
  module-3-borrowing-and-reservations.js
  module-4-fines-and-payments.js
  module-5-facilities-and-room-booking.js
  module-6-events-and-workshops.js
js/pages/<folder>/                  One script per page, plus "section" scripts used inside a page:
  shared/library-card-section.js    Digital Library Card tab of My Profile
  student/saved-list-section.js     Saved List tab of Catalog
  student/book-request-section.js   Book Request and Report Issue tabs of Catalog
pages/authentication/               login · register · forgot-password · reset-password
pages/student/                      dashboard · borrowings-and-reservations · fines-and-payments
pages/shared/                       profile (with library card) · catalog (with saved list, book request,
                                    report issue) · facility-map · events (students & staff)
pages/staff/                        dashboard · user-management · inventory · requests-and-reports ·
                                    circulation-desk · fines-management · facility-management · event-management
database/                           SQL scripts (see section 2)
supabase/functions/                 Edge Function: create-user-account (already deployed)
assets/images/                      logo + illustration
MODULE-1-AND-2-SOURCE.md …          Read-only copies of each module's code in one document (for reading/printing).
MODULE-5-AND-6-SOURCE.md            They are not run by the app and are not pasted into Supabase.
```

All data comes from Supabase. There are no mock arrays and nothing is stored only in the browser (Supabase keeps the login session in `sessionStorage`, which is cleared when the tab is closed). The only fixed content in the code is the drawing of shelves, counter and entrance on the floor map; the rooms on the map come from the `facilities` table.

---

## 2. Database setup (SQL scripts)

> **Upgrading your existing project for the 30 Nov changes (required once):** paste all of `database/upgrades/upgrade-accounts-and-history.sql` into **SQL Editor → New query** and click **Run** (soft delete, History, student-only registration). If you already ran an earlier version of it on 30 Nov, run `database/upgrades/upgrade-student-only-registration.sql` instead (small).. It runs in one transaction and is safe to run twice.
>
> **Upgrading your existing project to Modules 3–6 (required once):** open **SQL Editor → New query**, paste all of `database/upgrades/upgrade-modules-3-to-6.sql`, click **Run**. It runs in one transaction (all or nothing).
> - **Part A (Modules 3 & 4):** adds `payment_requests` and `profiles.outstanding_fine_balance`, changes reservations to `pending`, replaces the empty `payment_transactions`. Skipped automatically if it was already done; stops without changing anything if `reservations` or `payment_transactions` contain rows.
> - **Part B (Modules 5 & 6):** room ID / location / level 3, booking cancellation reason, the new tables `facility_maintenance_periods` and `user_notifications`, event ID / speaker / cancellation reason, registration cancellation reason.
> - **Parts C–D:** reinstall files 02–05 and fill the new columns (room locations and IDs, 4 rooms on Level 3, event IDs and speakers). Safe to run twice.
> The last query should list `payment_requests`, `facility_maintenance_periods`, `user_notifications` and the new columns.

Your current Supabase project already has the database. Use these scripts only for a **new, empty** Supabase project, or to see exactly what exists.

**Fastest:** Supabase → **SQL Editor → New query** → paste all of `database/complete-setup.sql` → **Run**.

`complete-setup.sql` is files 01–06 joined in this order:

| Order | File | What it creates |
|---|---|---|
| 1 | `01-tables.sql` | 20 tables, constraints, indexes, the single `library_policies` row |
| 2 | `02-auth-functions-and-triggers.sql` | `is_staff()`, the **`on_auth_user_created`** trigger, the login lookup **`get_login_email`**, uniqueness checks, `updated_at` triggers, profile protection |
| 3 | `03-row-level-security.sql` | RLS turned on for every table and all policies |
| 4 | `04-library-business-functions.sql` | M3 borrowing record / status update / reservations, M4 fine records, payment requests and outstanding balance, renew, M5 room booking / timeslots / maintenance notices / room creation, M6 host / edit / cancel events, registration, feedback, attendance, dashboard numbers, **library card code, staff clock-in/out, delete-account check, archive-record check** |
| 5 | `05-realtime.sql` | adds every app table to the `supabase_realtime` publication |
| 6 | `06-sample-data.sql` | 20 books, 41 copies, 15 rooms (3 levels) with room IDs, 4 events with speakers and event IDs |
| — | `add-staff-member.sql` | add a staff member after creating their login in Authentication → Users (section 5) |

Files 02–05 are safe to run again (they use `create or replace`, `drop … if exists` and existence checks). Files 01 and 06 are for a new project only.

All scripts were tested end to end on PostgreSQL 16 with a Supabase-style `auth` schema: registration trigger, staff upsert, ID login lookup, RLS isolation between students, checkout/return/fine, payment requests, double-booking prevention, event registration and attendance.

---

## 3. Real email verification with custom SMTP

Keep **Confirm email ON** so every student must click a link in their university inbox before they can sign in.

> **Why custom SMTP is needed:** Supabase's built-in email service is only for trying things out. It sends **only to the email addresses of your Supabase team members** (anyone else gets *"Email address not authorized"*), and it allows only a few emails per hour (*"email rate limit exceeded"*). A custom SMTP provider removes both limits.

### Step 1 — Confirm email stays ON
Supabase Dashboard → **Authentication → Sign In / Providers → Email** → make sure **Confirm email** is **enabled** → **Save**.

### Step 2 — Get SMTP details from a free provider (choose one)

**Option A — Gmail (quickest for a student project)**
1. Use a Gmail account for the library (e.g. `librarytracker.noreply@gmail.com`).
2. Turn on **2-Step Verification**: Google Account → **Security → 2-Step Verification**. App passwords only appear after this is on.
3. Create an App Password: go to **https://myaccount.google.com/apppasswords**, name it `Supabase`, click **Create**, and copy the 16-character password (no spaces).
4. Your SMTP details:

| Field | Value |
|---|---|
| Host | `smtp.gmail.com` |
| Port | `465` |
| Username | your full Gmail address |
| Password | the 16-character App Password (not your normal Gmail password) |
| Sender email | the same Gmail address |

Gmail has a daily sending cap, which is plenty for a class project.

**Option B — Resend (better delivery; needs a domain you control)**
1. Sign up at **https://resend.com** (free plan).
2. **Domains → Add Domain**, add your domain (e.g. `mylibrary.com`) and add the DNS records Resend shows you. Wait until it says **Verified**.
3. **API Keys → Create API Key** (permission: *Sending access*) and copy it (starts with `re_`).
4. Your SMTP details:

| Field | Value |
|---|---|
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | your API key (`re_…`) |
| Sender email | an address on your verified domain, e.g. `no-reply@mylibrary.com` |

Without a verified domain, Resend only sends test emails to your own Resend account address, so students would not receive them.

### Step 3 — Enter the details in Supabase
1. Supabase Dashboard → **Authentication → Emails → SMTP Settings**. In older dashboards this is **Project Settings → Authentication → SMTP Settings**; direct link: `https://supabase.com/dashboard/project/iokvwmgnebosmohhpywu/auth/smtp`
2. Switch on **Enable Custom SMTP**.
3. Fill in **Sender email**, **Sender name** (`Library Tracker`), **Host**, **Port**, **Username**, **Password** from Step 2.
4. Click **Save**.

### Step 4 — Raise the email rate limit
After custom SMTP is on, Supabase starts with a limit of **30 emails per hour**.
Go to **Authentication → Rate Limits** → **Rate limit for sending emails** → set it to e.g. `100` per hour → **Save**.

### Step 5 — Set the redirect URLs (so verification and password-reset links open your app)
**Authentication → URL Configuration**:
- **Site URL:** `http://localhost:5500` (the address you open the app with)
- **Redirect URLs → Add URL**, add both:
  - `http://localhost:5500/**`
  - `http://127.0.0.1:5500/**`

`**` allows every page, including `pages/authentication/reset-password.html` and `login.html`. If an address is missing here, Supabase ignores the app's link and sends people to the Site URL instead — the reset form never appears. **When you publish the site, add its real address too** (for example `https://your-site.netlify.app/**`), and set the **Site URL** to that address while presenting, so verification links sent to phones open the public site instead of `localhost`.

**Password reset emails** use the same SMTP as verification emails (steps 2–4). Leave the **Reset Password** email template as it is (it must contain `{{ .ConfirmationURL }}`).

### Step 6 — Put the code in the "Confirm signup" email
The register page asks for the **code** from the email. Supabase only puts a code in the email if the template contains `{{ .Token }}`.

Supabase Dashboard → **Authentication → Emails → Templates → Confirm signup** (older dashboards: **Authentication → Email Templates**):
- **Subject:** `Your Library Tracker verification code`
- **Body** (replace everything):
```html
<h2>Library Tracker — verify your email</h2>
<p>Your verification code is:</p>
<p style="font-size:28px;font-weight:bold;letter-spacing:4px">{{ .Token }}</p>
<p>Type it on the registration page, or click this link instead: <a href="{{ .ConfirmationURL }}">Verify my email</a></p>
<p>The code works once and expires after 1 hour. If you did not register, ignore this email.</p>
```
Click **Save**. The **Resend** button and the login page's **Resend verification email** use the same template.

### Step 7 — Test it
Register a student with a real inbox you can open. The email should arrive within a minute (check spam the first time). Type the code on the register page (or click the link and sign in). If the email doesn't come, use **Email me a new code** on the register page, or **Resend verification email** on the login page.

Then test **Forgot password?** with the same account: the email should come from your SMTP sender (not `noreply@mail.app.supabase.io`), and the link should open **Choose a new password**. Open the link on the computer that runs the app, within 1 hour; each link works once.

---

## 4. Run the app

ES modules don't run from `file://`, so serve the folder over HTTP:
- **VS Code:** install *Live Server* → right-click `index.html` → **Open with Live Server** (usually `http://127.0.0.1:5500`; use `localhost` or `127.0.0.1` consistently with your Redirect URLs).
- **Terminal:** run `python -m http.server 5500` in this folder → open `http://localhost:5500`.

---

## 5. Create accounts (student and staff)

**There are no built-in passwords.** Each account uses the password chosen when it was created.

### Student
Open **Register**, fill in all fields, tick **I agree to follow the library policy**, submit, then type the code from the verification email (or click its link and sign in). Sign in later with the **Student ID** and password.

### Staff — created by an administrator (no staff sign-up on the website)
The **Register** page is for **students only**. Whatever someone sends from the browser, the sign-up trigger `handle_new_auth_user` always gives the role `student`, so nobody can make themselves staff.

**Add a new staff member (2 steps, about 1 minute):**
1. Supabase Dashboard → **Authentication → Users → Add user → Create new user**. Email = the staff member's Gmail, Password = the password they will use, tick **Auto Confirm User** → **Create user**.
   *(The trigger immediately makes a temporary student profile for this login, with an ID like `S1A2B3C4D`. That is expected.)*
2. **SQL Editor → New query**, open `database/add-staff-member.sql` (or paste the lines below), change the three values, **Run**:
```sql
select public.add_staff_member(
  'new.staff@gmail.com',   -- email used in Authentication → Users
  'STF003',                -- Staff ID they will sign in with
  'Full Name Here'         -- full name
);
```
It returns the saved staff profile. The staff member can now sign in on the login page with **STF003** and the password from step 1.

What `add_staff_member` does and checks:
- finds the login by email (upper/lower case and spaces don't matter) — if it doesn't exist: *"No login found … First create it in Authentication → Users"*
- Staff ID must be a letter then 2–11 letters/digits (e.g. `STF003`), and not used by another account
- turns the temporary profile into staff: sets Staff ID, name, email, role `staff`, status `active`, and clears the student-only fields
- running it again for the same email just updates the Staff ID or name
- only the SQL Editor can run it — the website (signed-out visitors and signed-in users) gets *permission denied*
- the change is recorded in that account's **History** (*Account registered*, *Profile updated: name, ID, role*)

Staff can also still create accounts inside the app: **User Management → Add New User** (Edge Function `create-user-account`).

### Manage staff data in the Supabase Dashboard
A staff member's data is in two places: the login (email, password) in **Authentication → Users**, and the profile (name, Staff ID, role, status) in the **`profiles`** table. Edits made in the Dashboard are allowed; the protection trigger only limits edits made from the app by students.

**Check / read**
1. **Table Editor → `profiles`** → **Filter** → `user_role` *equals* `staff`. Each row shows `full_name`, `library_identifier` (Staff ID), `email`, `phone_number`, `account_status`.
2. **Authentication → Users** → search the email to see the login: last sign-in, whether the email is confirmed.

**Update**
- Name, phone, Staff ID: **Table Editor → `profiles`** → double-click the cell → type → **Save**. Staff IDs must be unique and are saved in capitals.
- Stop someone signing in without deleting them: set `account_status` to `suspended` (or `archived`). Set it back to `active` to allow sign-in again.
- Make a staff member a student again: set `user_role` to `student`.
- New password: **Authentication → Users → ⋯ next to the user → Send password recovery** (they choose it), or the user changes it on **My Profile**.
- Email address: change it in **Authentication → Users → ⋯ → Edit user / Change email** *and* in the `profiles.email` cell, so login and profile match.

**Permanent delete (Dashboard only)**
1. **Authentication → Users** → find the email → **⋯ → Delete user** → confirm.
2. The `profiles` row and everything that belongs to that user (shifts, bookings, registrations, history, …) are erased with it automatically (`on delete cascade`). This cannot be undone.
3. The app itself never erases accounts — its **Delete** is a soft delete (section 5a). Use the Dashboard only when an account really must be erased (for example a test account, or a person who asks for their data to be removed).

---

## 5a. Deleting, reactivating and account history

### What "Delete account" did before, and why the email was still in Supabase
Before 30 Nov, **Delete account** was a **hard (permanent) delete**: the Edge Function `delete-user-account` removed the login from `auth.users`, and every row of that user was erased with it. The Supabase logs show that the account deleted on 29 Nov (a university student email) really was removed from `auth.users`. The similar-looking address still listed in **Authentication → Users** is a **different account** — a Gmail address registered on 25 Nov — which is why the email seemed to stay.

### What "Delete account" does now — a soft delete
**Delete account** (student: **My Profile → Delete my account**; staff: **User Management → Delete**) now runs the database function `deactivate_account`:
1. Same checks as flowchart 1.4: confirm first; staff may delete **student** accounts only (never staff or themselves); the account must have **no unreturned books and no unpaid fines**.
2. Things held for the future are released so other students can use them, and kept as *cancelled* history: pending reservations (the held copy goes back on the shelf), future room bookings, registrations for upcoming events.
3. The profile gets `account_status = 'deactivated'` and `deactivated_at`. **Nothing is erased**: the login in `auth.users`, borrowings, fines, payments, bookings, event registrations and the account history all stay. So the email **still appears in Authentication → Users — on purpose**, because the account can come back.
4. A deactivated account cannot open any page (it is sent to the login page) and does not count as an active student.

The Edge Function `delete-user-account` is no longer used by the app. You can remove it: Supabase → **Edge Functions → delete-user-account → ⋯ → Delete function**.

### Reactivating
- **By the student:** sign in with the Student ID and password as usual. The login page shows *"This account was deleted on …"* with **Reactivate my account** (or **Keep it deleted**, which signs out). Reactivate → the dashboard opens.
- **By staff:** **User Management → All users** → status filter **Deleted (deactivated)** → **Reactivate** on that row.
- Both call the database function `reactivate_account`. Only `deactivated` accounts can be reactivated (a *suspended* account is changed by staff with **Edit**).
- **The history comes back with the account:** nothing was erased, so every module shows the earlier records again — borrowings, fines and payments, room bookings, event registrations and every **History** tab. Reservations, bookings and registrations that were cancelled at deletion stay cancelled (History shows them as cancelled, reason *Account deleted*).
- Someone who deleted their account cannot register again with the same email (it still belongs to the deactivated account); they reactivate instead.

### Test it
1. As a student with no loans and no unpaid fines: **My Profile → Delete my account → Delete my account**. You are signed out.
2. Supabase → **Table Editor → `profiles`**: `account_status = deactivated`, `deactivated_at` filled. **Authentication → Users** still lists the email.
3. Sign in again with the Student ID → **Reactivate my account** → dashboard. **My Profile → History** shows *Account deleted (deactivated)* and *Account reactivated*; the old borrowings and fines are all there.
4. Staff path: delete a student in **User Management**, then click **Reactivate** on their row.

### History tab in every module
Each of the 6 modules has a **History** tab inside its page (the sidebar still has exactly 6 rows). Students see their own history; staff see everyone's, with a **User** column. Every tab reads straight from Supabase, has a search box, refreshes by itself when the data changes (Realtime), and turns into cards on phones.

| Module | Student page → History shows | Staff page → History shows |
|---|---|---|
| 1 Profile | **My Profile**: sign-ins, profile changes, password changes, account deleted / reactivated | **User Management**: the same for every user (marked *by library staff* when staff made the change), plus staff clock-in/out |
| 2 Catalog | **Catalog**: book acquisition requests, issue reports (with staff replies), books saved to / removed from the Saved List | **Catalog**: every request and issue report, and archived book records |
| 3 Borrowing | **Borrowing & Reservations**: returned or lost books; reservations collected, cancelled or expired | **Borrowing Management**: the same for every student |
| 4 Fines | **My Fines**: paid, waived or cancelled fines; payment requests approved, rejected or cancelled | **Fine Management**: the same for every student |
| 5 Facilities | **Room Booking**: bookings that are over, and cancelled bookings (by you, staff or maintenance) | **Facility Management**: the same for every student, plus finished maintenance notices |
| 6 Events | **Events & Workshops**: events attended or missed, cancelled registrations | **Event Management**: held and cancelled events, and every registration outcome |

How it is built:
- `js/core/history-view.js` draws any history list (table on computers, cards on phones, search, real-time refresh). The list loads the first time the tab is opened.
- `js/core/history-sources.js` has one short function per module that reads Supabase (`loadMyProfileHistory`, `loadCatalogHistory`, `loadBorrowingHistory`, `loadFineHistory`, `loadRoomBookingHistory`, `loadEventHistory`, `loadAllUsersHistory`). Students only ever receive their own rows because of RLS.
- Most history already existed in the module tables (returned borrowings, paid fines, cancelled bookings…). Two things were not recorded before, so a new table **`account_activity`** keeps them: profile events (written by the trigger `log_profile_changes`, plus `record_my_activity` for sign-in and password change) and Saved List changes (trigger `log_saved_list_changes`). Nobody can write to it from the browser.
- On the student Borrowing page the first tab is now called **My borrowings** (current and past loans, flowchart 3.2), so it is not confused with **History**.

---

## 6. How registration and login work

### Registration (`pages/authentication/register.html`)
The form collects and validates, and **will not submit** until every check passes:

| # | Field | Rule | Saved to `public.profiles` column |
|---|---|---|---|
| 1 | Full Name | at least 3 characters | `full_name` |
| 2 | Student ID / Staff ID | student: letter + 6–10 digits; staff: letter + 2–11 letters/digits; **unique** | `library_identifier` |
| 3 | Phone Number | 9–15 digits (spaces, dashes, + allowed) | `phone_number` |
| 4 | University Email | valid format, **unique** | `email` |
| 5 | Faculty | required (students only) | `faculty` |
| 6 | Year of Study | required (1–5, students only) | `year_of_study` |
| 7 | Programme | required (students only) | `programme` |
| 8 | Password + Confirm | strong password (8+ chars, upper, lower, number, symbol), both must match | stored securely by Supabase Auth (`auth.users`), never in `profiles` |
| 9 | "I agree to follow the library policy" | must be ticked | — |

Uniqueness is checked before sign-up by `is_library_identifier_available` and `is_email_available`, and enforced by `UNIQUE` constraints on `profiles.library_identifier` and `profiles.email`.

**What happens on submit:**
1. `supabase.auth.signUp()` creates the login in `auth.users` and stores the 7 fields as user metadata.
2. The trigger **`on_auth_user_created`** (function `public.handle_new_auth_user`) runs immediately and inserts all 7 fields into **`public.profiles`** with `user_role = 'student'` (always — staff are created by an administrator, section 5). The row appears straight away, even before the email is verified.
3. Supabase emails a verification code and link (through your SMTP). The register page asks for the code (`supabase.auth.verifyOtp`, type `email`); a correct code verifies the email and signs the user in. Students may click the link instead.

### Login (`pages/authentication/login.html`)
The form has only **Student ID / Staff ID** and **Password** (masked, with a show/hide button).

Supabase Auth signs in with **email + password**, so the app first calls:

```sql
public.get_login_email(p_library_identifier text) returns text
-- SECURITY DEFINER: reads public.profiles even though RLS hides it from signed-out visitors.
-- Returns only the email, only for an active account, or null.
```

Then it calls `supabase.auth.signInWithPassword({ email, password })`, reads the user's `user_role` from `public.profiles`, and opens the student or staff dashboard. If the email isn't verified yet, the page shows **Resend verification email**.

**No pre-filled details on shared computers:** the form and both fields use `autocomplete="off"`, and the fields are emptied when you come back to the page with the Back button. The session is kept in `sessionStorage`, so closing the tab signs the user out. If a browser has already saved someone's password, remove it in the browser's password settings (Chrome: **Settings → Autofill and passwords → Google Password Manager**) and click **Never** when the browser offers to save a password on a shared computer.

### Public portal vs. signed-in pages
- **Signed out:** `index.html` (University Library Portal) is the starting page. Searching, **View full catalog** and event **Register** open a "Please log in" box. Opening any app page while signed out also goes back to the portal with that box; after logging in, the user lands on the page they wanted.
- **Signed in:** the portal, login and register pages send the user straight to their dashboard. The logo in the sidebar opens the dashboard, not the portal. **Sign out** returns to the portal.

---

## 7. Real-time data

- Every create, update and delete in all 6 modules is written straight to Supabase tables, through `supabase.from('<table>')` or a database function called with `supabase.rpc(...)`.
- Every page subscribes to its tables with **Supabase Realtime** (`js/core/realtime-sync.js`). When a row changes, the page re-fetches and redraws within about half a second, including changes made by someone else in another browser.
- The page also re-fetches when you come back to its tab.
- Realtime follows RLS: a student only receives changes to rows they're allowed to see. For data that depends on other people's rows, the page also refreshes every 60 seconds: the floor map (other students' bookings) and the events page (seat counts).
- Every save shows a **green toast** on success or a **red toast** with the reason on failure.

The tables are added to Realtime by `database/05-realtime.sql`. To check: Supabase → **Database → Publications → supabase_realtime** should list all 19 tables.

---

## 8. How to verify real-time data in Supabase

Open **Supabase → Table Editor**, pick the table below (schema `public`), do the action in the app, then click **Refresh** in the Table Editor to see the new or changed row.

| Module | Action in the app | Table to click | What to look for |
|---|---|---|---|
| **M1 User Profile** | Register | **`profiles`** (and *Authentication → Users*) | new row with `full_name`, `library_identifier`, `phone_number`, `email`, `faculty`, `year_of_study`, `programme`, `user_role = student` |
| | Staff: Add New User | **`profiles`** (and *Authentication → Users*) | new row with the chosen `user_role` (`student` or `staff`) |
| | Delete account (staff or student) | **`profiles`** (and *Authentication → Users*) | the row is gone, together with that user's rows in every other table |
| | Open Digital Library Card the first time | **`profiles`** | `library_card_code` is filled in (e.g. `LC-4F9A…`) and stays the same afterwards |
| | Staff clock-in / clock-out | **`staff_attendance`** | new row with `start_time`; clocking out fills `end_time` |
| | Edit profile | **`profiles`** | changed `phone_number` / `faculty` / `programme` / `year_of_study`, new `updated_at` |
| | Staff edits role/status | **`profiles`** | `user_role`, `account_status` |
| **M2 Catalog & Inventory** | Add / edit / archive a book | **`books`** | the book row, `book_status` (`archived` after Archive/ Delete Record; its copies become `archived` in `book_items`) |
| | Add / edit copies | **`book_items`** | `item_barcode`, `item_status`, `item_condition` |
| | Heart a book | **`wishlist_items`** | `user_id` + `book_id` |
| | Request a book | **`acquisition_requests`** | `request_status = pending` (staff reply → `staff_response`) |
| | Report a problem | **`item_error_reports`** | `report_status = open` |
| **M3 Borrowing & Reservations** | Staff checks out | **`borrowings`** | `borrowing_status = borrowed`, `due_date`; **`book_items`** `item_status = borrowed` |
| | Student renews | **`borrowings`** | later `due_date`, `renewal_count = 1` |
| | Staff updates status | **`borrowings`** | `borrowing_status = returned` + `returned_at` (or `lost`); **`book_items`** back to `available` (or `lost`) |
| | Student reserves / edits / cancels | **`reservations`** | `reservation_status` (`pending` → `fulfilled` / `cancelled` / `expired`), `held_book_item_id`, `preferred_pickup_date`, `reservation_note`; **`book_items`** `item_status = on_hold` |
| | Staff deletes a reservation | **`reservations`** | row removed; held copy back to `available` |
| **M4 Fines** | Late return (automatic) | **`fines`** | `fine_type = overdue`, `fine_amount`, `fine_status = unpaid` |
| | Staff creates / edits / deletes a fine | **`fines`** | `fine_amount`, `fine_status`; **`profiles`** `outstanding_fine_balance` |
| | Student sends / edits / cancels a payment request | **`payment_requests`** | `payment_method`, `payment_reference`, `payment_date`, `request_status = pending` (→ `cancelled`) |
| | Staff approves (sets the fine to Paid) | **`payment_requests`** | `request_status = approved`, `reviewed_by_staff_id`; **`fines`** `fine_status = paid` |
| | Change rules | **`library_policies`** | the single row (fine per day, loan days, …) |
| **M5 Facilities** | Student books a room | **`facility_bookings`** | `booking_start`, `booking_end`, `booking_status = confirmed` |
| | Student edits date & time | **`facility_bookings`** | new `booking_start` / `booking_end` |
| | Student cancels / staff deletes | **`facility_bookings`** | `booking_status = cancelled`, `cancellation_reason`, `cancelled_by` (`student` / `staff`); staff delete also adds a row to **`user_notifications`** |
| | Staff posts a maintenance notice | **`facility_maintenance_periods`** | `maintenance_start`, `maintenance_end`, `maintenance_issue`, `other_issue_details`; bumped bookings get `cancelled_by = maintenance` and the students get a **`user_notifications`** row |
| | Staff adds a room | **`facilities`** | `facility_code` (`FAC-0016` …), `facility_name`, `facility_location`, `floor_level` (1–3), `capacity`, `amenities` (equipment) |
| | Student marks messages read | **`user_notifications`** | `is_read = true` |
| **M6 Events** | Staff hosts an event | **`events`** | `event_code` (`EVT-0005` …), `event_title`, `event_speaker`, `event_description`, `event_capacity`, `event_start` / `event_end` |
| | Staff edits / cancels | **`events`** | changed details; `event_status = cancelled`, `cancellation_reason` |
| | Student registers / cancels | **`event_registrations`** | `registration_status`, `cancellation_reason`, `cancelled_at` |
| | Staff checks a student in | **`event_registrations`** | `has_attended = true`, `attended_at` |
| | Student sends feedback | **`event_feedback`** | `feedback_rating`, `feedback_comment` |

**Tips:**
- To see only your rows, use **Filter → `user_id` equals** your id. Find the id in `profiles.id`; for `profiles` itself, filter by `library_identifier`.
- To fake an overdue book for testing: in **`borrowings`**, set a row's `due_date` to an earlier date, then set that borrowing to **Returned** in Borrowing Management. A row appears in **`fines`** automatically.
- The login itself (email, password, verification time) is in **Authentication → Users**, not in a table you edit.

---

## 9. Database reference

**Tables (schema `public`)**

| Module | Tables |
|---|---|
| Settings | `library_policies` |
| M1 | `profiles`, `staff_attendance`, `account_activity` |
| M2 | `books`, `book_items`, `wishlist_items`, `acquisition_requests`, `item_error_reports` |
| M3 | `borrowings`, `reservations` |
| M4 | `fines`, `payment_requests` (and `profiles.outstanding_fine_balance`) |
| M5 | `facilities`, `facility_bookings`, `facility_maintenance_periods`, `user_notifications` |
| M6 | `events`, `event_registrations`, `event_feedback` |

**`public.profiles` columns:** `id` (= `auth.users.id`), `library_identifier` (Student/Staff ID, unique), `library_card_code` (QR card number, unique), `full_name`, `email` (unique), `phone_number`, `faculty`, `programme`, `year_of_study`, `user_role` (`student`/`staff`), `account_status` (`active`/`suspended`/`archived`/`deactivated`), `deactivated_at` (when the account was deleted; empty again after reactivation), `outstanding_fine_balance` (sum of unpaid fines, updated by the database), `created_at`, `updated_at`.

**Edge Functions** (in `supabase/functions/`, already deployed to your project; they need the service-role key, which a browser must never have):
- `create-user-account`: flowchart 1.1 Staff. Checks the caller is active staff, validates the details, checks for a duplicate email, creates the confirmed login and assigns the role.
- Deleting an account no longer uses an Edge Function: it is a soft delete done by the database function `deactivate_account` (section 5a).

**Security**
- RLS is on for every table: students read and change only their own rows; staff (`public.is_staff()`) manage everything.
- Sensitive actions run in `SECURITY DEFINER` database functions that re-check the role and the library rules, so they can't be bypassed from the browser.
- The trigger `protect_profile_columns` stops students from changing their own role, ID, email or status.
- `get_login_email` reveals which email belongs to a Student/Staff ID. That's needed for ID login and is normally fine on campus, but it is a trade-off to be aware of.

---

## 10. Troubleshooting

| Problem | Fix |
|---|---|
| *"email rate limit exceeded"* when registering | Custom SMTP isn't set up yet, or the hourly limit is too low. See section 3, steps 3–4. |
| *"Email address not authorized"* | The built-in email service only sends to Supabase team members. Set up custom SMTP (section 3). |
| Verification email never arrives | Check spam; check SMTP username/password (Gmail needs an **App Password**); click **Resend verification email** on the login page. |
| Verification link opens an error page | Add your app address to **Authentication → URL Configuration → Redirect URLs** (section 3, step 5). |
| Password-reset email never arrives (Gmail) | Custom SMTP is not on yet: the built-in sender `noreply@mail.app.supabase.io` only delivers to your Supabase team's own addresses. Do section 3, steps 2–4. |
| Reset link opens the portal / the wrong page / nothing happens | Add `http://localhost:5500/**` and `http://127.0.0.1:5500/**` to **Redirect URLs** (section 3, step 5). The app now also forwards a reset link that lands on another page to the reset page. |
| "This reset link has expired or was already used" | Links work once, for 1 hour. Request a new one with **Forgot password?** and click only the newest email. |
| My ID and password appeared without typing | That is the browser's saved password, not the app. Remove it from the browser's password settings (section 6). |
| "No login found for … First create it in Authentication → Users" (SQL Editor) | Do step 1 of *Add a new staff member* (section 5) before running `add_staff_member`. |
| No code in the verification email / "This code is wrong or has expired" | Paste the email template with `{{ .Token }}` (section 3, step 6). Use the newest email; each code works once, for 1 hour. **Email me a new code** sends another. |
| "We couldn't find an active account with that ID" but the account looks **active** in Supabase | Login looks up the **Student/Staff ID** in `profiles.library_identifier`, not the email. Check that column: a login made with **Add user** has a temporary ID like `S1A2B3C4D` until you give it a real one (staff: `add_staff_member`; student: `update public.profiles set library_identifier = 'S2026xxx' where email = '…';`). Accounts deleted before 30 Nov were erased completely and cannot be recovered — register again with that email. |
| "This account was deleted on …" at login | The account was soft-deleted. Click **Reactivate my account**, or staff click **Reactivate** in User Management (section 5a). |
| "Please verify your university email first" | Click the link in the email, or use **Resend verification email**. |
| "We couldn't find an active account with that ID" | Check the ID (e.g. `S2026001`). Staff accounts are made with `add_staff_member` (section 5). An account made with **Add user** but not yet passed to `add_staff_member` only has a temporary ID such as `S1A2B3C4D`. Archived/suspended accounts can't sign in; deleted (deactivated) accounts can sign in only to reactivate. |
| A page doesn't update by itself | Check **Database → Publications → supabase_realtime** lists the table (re-run `05-realtime.sql`). Switching tabs also forces a refresh. |
| Blank page / nothing loads | Open the site through Live Server or `http.server`, not by double-clicking the file. |

---

## 11. Module 1 & 2 flowchart map

Every flowchart step is marked in the code with a comment such as `// Step: Decision - Email Already Registered?`. Backward arrows are real `while (true)` loops that wait for the next form submission (`createFormSubmissionWaiter` in `js/core/user-interface-helpers.js`).

| Flowchart | Page | Code |
|---|---|---|
| 1.1 Staff — Add New User | Staff → User Management → **Add New User** | `addNewUserFlow()` in `js/pages/staff/user-management-page.js` + Edge Function `create-user-account` |
| 1.1 Student — Registration | Register | `studentRegistrationFlow()` in `js/pages/authentication/register-page.js` |
| 1.2 Staff — View User Profile | User Management → **View User Profile** tab | `viewUserProfileFlow()` |
| 1.2 Student — View User Profile | My Profile | `viewUserProfileFlow()` in `js/pages/shared/profile-page.js` (inactive account → warning banner) |
| 1.3 Staff — Edit User Profile | User Management → **Edit** | `editUserProfileFlow()` |
| 1.3 Student — Edit User Profile | My Profile → **Edit User Profile** | `editUserProfileFlow()` in `profile-page.js` |
| 1.4 Staff — Delete Account | User Management → **Delete** (soft delete; **Reactivate** undoes it) | `deleteAccountFlow()` + `deactivate_account()`; `reactivateAccountFlow()` + `reactivate_account()` |
| 1.4 Student — Delete Account | My Profile → **Delete my account** | `deleteAccountFlow()` in `profile-page.js` + `check_unreturned_books_or_unpaid_fines()` |
| 1.5 Student — Digital Library Card / staff scan | My Profile → **Digital Library Card** tab; staff side: User Management → **Desk scan (QR)** | `openDigitalLibraryCard()` in `js/pages/shared/library-card-section.js`, `get_or_create_library_card_code()`; `handleStaffScansQrCode()` |
| 1.5 Staff — Digital Library Card + Clock-in | My Profile → **Card & Clock-in** tab | `handleClockButton()` + `record_staff_clock_event()` |
| 2.1 Staff — Add New Item | Catalog → **Add New Item** | `addNewItemFlow()` in `js/pages/staff/inventory-page.js` |
| 2.1 Student — Book Acquisition Request | Catalog → **Book Request** tab → **New Acquisition Request** | acquisition form handler in `js/pages/student/book-request-section.js` |
| 2.2 Staff — Search / Global Inventory Report | Catalog search (active titles) + **Report charts** | `searchInventoryFlow()`; charts and PNG/PDF downloads in `js/pages/staff/inventory-report-charts.js` |
| 2.2 Student — Search | Catalog (catalog) | `loadBooks()` / `renderBookGrid()` in `js/pages/shared/catalog-page.js` |
| 2.3 Staff — Edit Metadata | Catalog → **Edit** | `editItemMetadataFlow()` |
| 2.3 Student — Report Error/ Feedback | Book details → **Report Error/ Feedback** | `openErrorReportModal()` in `catalog-page.js` |
| 2.4 Staff — Archive/ Delete Record | Catalog → **Archive/ Delete Record**; **Archived** tab → **Unarchive / Restore** | `archiveOrDeleteRecordFlow()` + `check_active_borrowings_or_reservations()` / `archive_book_record()`; `restoreArchivedBook()` + `restore_book_record()` |
| 2.4 Student — Saved List | Catalog → **Saved List** → **Remove** | remove handler in `js/pages/student/saved-list-section.js` |

**Where the code follows your decisions rather than the drawing:**
- **1.5 Staff:** the "No" branch of *Clock-in?* is drawn the same as "Yes". It is built as clock-out (*Update end time → Display clock-out time*).
- **1.4 Staff:** the rule for *authorized to delete this specific role?* is "student accounts only, never your own". The same unreturned-books / unpaid-fines check as the student chart was added.
- **1.4 Staff and Student, 2.4 Student:** the "No" (cancel) branch box says *Display Account Deletion Error*. The app shows "deletion cancelled" or "removal cancelled". On the Saved List it is a cancelled removal, not an account deletion.
- **2.1 Staff:** *Input valid? No → Display Validation Error → End.* The save attempt ends, and the form stays open so staff can correct it and click *Add item* again (a new run of the flowchart).
- **1.1 Staff:** besides name, email, password and role, the form asks for the Student/Staff ID, because the app signs in by ID.

---

## 12. Module 3 & 4 flowchart map

Page scripts handle the screen; the flowchart logic lives in `js/modules/module-3-borrowing-and-reservations.js` and `js/modules/module-4-fines-and-payments.js`, and every database change runs in a `SECURITY DEFINER` function that re-checks the rule. The full source is in `MODULE-3-AND-4-SOURCE.md`.

| Flowchart | Page | Code |
|---|---|---|
| 3.1 Staff — Create Borrowing Record | Staff → **Borrowing Management** | `createBorrowingRecordFlow()` (Select Student → Select Book → *Book Available?* loop → dates) → `checkout_book_item()` |
| 3.1 Student — Reserve a Book | Catalogue → book → **Reserve** (also Saved List) | `reserveBookFlow()` → `reserve_book()` |
| 3.2 Staff — View records | Borrowing Management → records list | `loadBorrowingAndReservationRecords()` |
| 3.2 Student — Borrowing History | Borrowing History & Reservations | `viewBorrowingHistory()` |
| 3.3 Staff — Update Borrowing Status | records list → **Update status** | `updateBorrowingStatusFlow()` → `update_borrowing_status()` (returned → copy available + automatic overdue fine) |
| 3.3 Student — Edit Reservation | My Reservations → **Edit** | `editReservationDetailsFlow()` → `update_reservation_details()` |
| 3.4 Staff — Delete Reservation | records list → **Delete** | `deleteReservationRecordFlow()` → `delete_reservation_record()` |
| 3.4 Student — Cancel Reservation | My Reservations → **Cancel** | `cancelReservationFlow()` → `cancel_reservation()` |
| 4.1 Staff — Create Fine | **Fine Management → Create fine** | `createFineRecordFlow()` → `create_fine_record()` → `update_outstanding_balance()` |
| 4.1 Student — Pay Fine (simulated) | **My Fines → Pay** → choose method → **Pay** | `payFineFlow()` → `pay_fine()` → **Payment Complete** receipt |
| 4.2 Staff / Student — View fines | Fine Management / My Fines | `viewFineAndPaymentRecords()` / `viewMyFines()` |
| 4.3 Staff — Edit Fine | Fine Management → **Edit** | `editFineRecordFlow()` → `update_fine_record()` (Paid approves a pending request, Waived rejects it) |
| 4.4 Staff — Delete Fine | Fine Management → delete icon | `deleteFineRecordFlow()` |
| 4.5 Staff — Fine Report | Fine Management → **Fine report → Generate** | `generateFineReportFlow()` + `calculateFineReport()` |

**Decisions where the drawing left a choice:**
- **3.1 Student:** a reservation holds a copy that is on the shelf now (status *Reserved*) for the pickup window in the library rules; there is no waiting queue. Uncollected holds expire and the copy goes back to *Available*.
- **3.1 Staff:** a copy held for a reservation counts as *available* only for the student who reserved it. Borrowing limit and due date (after today) are checked too.
- **3.3 Staff:** the status choices are Borrowed (change due date), Returned and Lost. *Book Returned? Yes* makes the copy available and adds the automatic overdue fine; Lost marks the copy *Lost*.
- **3.3 Student:** the editable reservation details are the preferred pickup date and a note.
- **4.1 Student:** a simulated payment — no real money moves. The student chooses Online banking, E-wallet or Card and clicks **Pay**. The database makes a mock transaction number (e.g. `SIM-20261130-4F9A1C`), saves the payment (status *approved*), sets the fine to **Paid**, updates the outstanding balance, and the page shows a **Payment Complete** receipt (with **Print receipt**). There is no reference box to type and nothing to edit or cancel afterwards, so the former 4.3 / 4.4 Student charts (edit / cancel a pending request) no longer apply. Staff still see each payment in Fine Management and the reports.
- **Kept from earlier modules / the DFD:** student **Renew**, the overdue fine calculator and the library rules tab (daily fine rate is configurable there).

---

## 13. Module 5 & 6 flowchart map

The flowchart logic lives in `js/modules/module-5-facilities-and-room-booking.js` and `js/modules/module-6-events-and-workshops.js`; every database change runs in a `SECURITY DEFINER` function that re-checks the rule. The full source is in `MODULE-5-AND-6-SOURCE.md`.

| Flowchart | Page | Code |
|---|---|---|
| 5.1 Student — Create Room Booking | **Facility & Study Room Booking → Book a room** | `createRoomBookingFlow()` (*Is Selected Room Still Available?* loop) → `book_facility()` |
| 5.1 Staff — Add New Room | **Facility Management → Add new room** | `addNewRoomFlow()` → `check_room_name_and_location()` → `create_facility_room()` (room ID `FAC-…`) |
| 5.2 Staff/Student — Room Availability | Facility & Study Room Booking → **Room availability** | `viewRoomAvailabilityFlow()` (today → filter by date / room type → End searching) |
| 5.3 Student — Edit Booking Date & Time | Facility & Study Room Booking → **My bookings → Edit date & time** | `editBookingDateAndTimeFlow()` → `update_facility_booking_time()` |
| 5.3 Staff — Maintenance Notice | **Facility Management → Maintenance notices** | `maintenanceNoticeFlow()` → `create_maintenance_notice()` (bumps bookings, informs students, blocks the timeslots) |
| 5.4 Student — Cancel Booking | **My bookings → Cancel** | `cancelRoomBookingFlow()` → `cancel_facility_booking()` |
| 5.4 Staff — Delete Booking | **Facility Management → Room bookings → Delete** | `deleteRoomBookingFlow()` → `delete_facility_booking()` (informs the student) |
| 5.5 Staff/Student — Digital Map | Facility & Study Room Booking → **Digital map** (Level 1 / 2 / 3) | `openDigitalMapFlow()` |
| 6.1 Student — Register | **Events & Workshops → Register** | `registerForEventsFlow()` (*Is Event Capacity Still Available?* loop) → `register_for_event()` |
| 6.1 Staff — Host Event | **Event Management → Host event** | `hostEventFlow()` → `create_event()` (event ID `EVT-…`) |
| 6.2 Student — Event Details | Events & Workshops → **Event details** (search) | `viewEventDetailsFlow()` |
| 6.2 Staff — Events & Registrations | **Event Management** (search, list, **Records**) | `viewEventDetailsFlow()`, `openRegistrationsRecordsModal()` |
| 6.3 Student — Event Feedback | Events & Workshops → **Event feedback** | `eventFeedbackFlow()` → `send_event_feedback()` |
| 6.3 Staff — Edit Event | Event Management → **Edit** | `editEventDetailsFlow()` → `update_event_details()` |
| 6.4 Student — Cancel Registrations | Events & Workshops → **My registrations** | `cancelRegistrationsFlow()` → `cancel_event_registrations()` |
| 6.4 Staff — Cancel Event | Event Management → **Cancel** | `cancelEventFlow()` → `cancel_event()` |

**Decisions where the drawing left a choice:**
- **"Delete Selected Booking" / "Delete Selected Event":** the row is taken off the timetable / schedule but kept with status *cancelled* and the reason, so the student can still see what happened and the history stays complete.
- **"Inform Students" (5.3 Staff, 5.4 Staff):** a message in `user_notifications`, shown on the student's dashboard until they mark it read. No email is sent.
- **6.4 (first chart):** the drawing says "Staff Opens", but its steps (*Select Registered Events*, cancel registrations) match the other student charts, so it is built for students. They can cancel several registrations at once with one reason.
- **6.4 Staff:** the *Confirm Cancel? → No* arrow joins just before *Display Event Cancelled*. It is built as **No → End** (nothing is cancelled and no "cancelled" message is shown).
- **6.3 Student:** "registered or participated" events are those that have ended and that the student registered for or checked in to. Feedback opens after the event.
- **5.2:** one search form; if the date changed it is the *Filter by Date* branch, otherwise if the room type changed it is the *Filter by Room Type* branch. **End searching** ends the flow; **Search again** starts it again.
- **5.5:** *Facility Selected? Yes* shows today's timeslots for every room of the selected room's type, with the selected room underlined.
- **Room type, venue and category** are asked for besides the fields named in 5.1 Staff and 6.1 Staff, because the room-type filter (5.2) and the event list use them.
- **Kept from earlier versions / the DFD:** editing a room's status, booking setting and map position; event check-in by ID or QR (now registered students only) and the attendee CSV.
- **Removed (no flowchart):** staff moving a student's booking to another room or time, deleting a room, and permanently deleting an event.

---

## 14. Questions answered and changes on 29 Nov 2026

### Answers
**1. Do we need PL/pgSQL and TypeScript?**
- **TypeScript: no.** It was used only in the two Edge Functions, with just 3 type labels. They are removed, so `supabase/functions/*/index.ts` is now plain JavaScript (redeployed, same behaviour). The file name stays `index.ts` because that is the entry file Supabase looks for; Deno runs plain JavaScript in it. The browser code has always been plain JavaScript.
- **PL/pgSQL: yes, keep it.** The database functions (checkout, booking, fines, events…) must *refuse* bad requests (`if … then raise exception …`) and run several steps as one transaction. Plain SQL functions can't branch or raise clear errors like that. Moving the rules into the browser would let anyone skip them with the public key, because the browser can be changed by the user. Supabase Auth itself does not use our PL/pgSQL; security comes from RLS + these functions.
- **The Edge Functions themselves are needed:** creating and deleting login accounts needs the secret service-role key, which must never be in the browser.

**2. How are staff accounts created?** *(Updated 30 Nov: an administrator creates staff with **Add user** + `add_staff_member` — see section 5.)* Originally, the **first** staff account was made by hand in Supabase (*Authentication → Users → Add user*, then the SQL script). After that, staff add staff (or students) in the app: **User Management → Add New User** (flowchart 1.1 Staff).

**3. Managing staff in the Dashboard:** see *Manage staff data in the Supabase Dashboard* in section 5.

**4. Why were login details filled in automatically?** The browser's password manager saved the ID and password after an earlier login (the form invited it with `autocomplete="username"` / `"current-password"`) and filled them in the next time. Supabase never fills forms. Fixed as described in section 6 (`autocomplete="off"`, fields emptied after the Back button, session ends when the tab closes). *Correction (29 Nov, later):* an extra "read-only until clicked" lock on the two fields was removed because it could stop typing in some browsers.

### Bug fixes
- **Password reset (students and staff).** Diagnosed from the Supabase auth logs: the reset email was sent by Supabase's built-in sender (`noreply@mail.app.supabase.io`), which only delivers to the project team's own addresses and a few emails per hour, so other Gmail users never received it. When a link was opened, Supabase used the redirect address only if it is in **Redirect URLs**; otherwise people landed on the Site URL without the reset form. A second request from Google's servers tried the same link a few seconds later, showing that Gmail opens links to scan them.
  - **You need to change (Dashboard):** custom SMTP on (section 3, steps 2–4) and both Redirect URLs (section 3, step 5).
  - **Code:** a reset link that lands on any other page is forwarded to the reset page before it is used (`config/supabase-config.js`). The reset page explains expired / already-used links and offers **Request a new reset link**. The forgot-password message tells people the link works once, for 1 hour.
- **Public portal vs. dashboard:** see section 6.
- **Book acquisition request:** the **Author's name** is required — the form shows "Enter the author's name (required)." and the database refuses new requests without one (`acquisition_requests_authors_required`; older requests are kept).

### Simpler navigation
- The sidebar has the logo, **6 single-line rows** and **Sign out** — no "Overview", no "M1 · …" labels.
  - Students: My Profile · Catalog · Borrowing & Reservations · My Fines · Room Booking · Events & Workshops.
  - Staff: User Management · Catalog · Borrowing Management · Fine Management · Facility Management · Event Management. Staff open their own profile, card and clock-in from **My Profile & Clock-in** on User Management or from their name in the top bar.
- **My Profile** now has a **Digital Library Card** tab (staff: **Card & Clock-in**); the separate card page is gone.
- **Catalog** (students) now has **Browse · Saved List · Book Request · Report Issue** tabs and a **Saved List** button at the top right; the separate Saved List and Requests & Reports pages are gone.
- **Catalog** (staff) has a **Requests & Reports** button at the top right.
- The dashboard is still there: the logo opens it, and users land on it after logging in.

### Public link: how users' data is protected
Making the site link public is safe, because the protection is in the database, not in hiding the link:
- **The key in `config/supabase-config.js` is the publishable (public) key.** It is meant to be in the browser. It can only do what Row Level Security allows. Never put the `service_role` / secret key in any website file.
- **Row Level Security is on for every table.** A signed-out visitor can only see public things (catalog, events, library hours). A student sees only their own profile, loans, fines, bookings and registrations. Only staff see everyone's data.
- **Important actions run in checked database functions** (borrow, return, pay fine, book room, approve, …). Each one checks who is calling and their role, so changing the JavaScript in the browser can't skip a rule.
- **Students can't change protected columns** of their profile (role, status, ID) — trigger `protect_profile_columns`.
- **Nobody can register as staff.** The sign-up trigger always assigns `student`; staff are created only by an administrator in the Supabase Dashboard + SQL Editor.
- **Closed gap (29 Nov):** the helper `rls_auto_enable()` could be run by signed-out visitors; that permission is now removed.
- **Sessions end when the tab closes** (`sessionStorage`), which helps on shared/lab computers.

**Limit sign-ups (recommended before sharing the link):** Supabase Dashboard → **Authentication → Rate Limits**:
- **Sign-ups and sign-ins** per 5 minutes per IP → e.g. `30`
- **Rate limit for sending emails** → e.g. `100` per hour (Gmail allows about 500 a day)
- **Token verifications** → leave the default
Click **Save**. Optional: **Authentication → Attack Protection → Enable CAPTCHA** (hCaptcha/Turnstile) — this needs a site key added to the app, so leave it off for the presentation unless you need it.

### Changes (29 Nov, part 2)
- Staff could register with a shared staff code. *(Removed on 30 Nov: staff are created by an administrator — see section 5.)*
- `rls_auto_enable()` no longer callable by `anon` / `authenticated`.
- Redirect URL note for the Netlify address.

---

## 15. Changes on 30 Nov 2026

**1. Registration is for students only.** (Morning: staff could register with an approved email and an emailed code. Afternoon: removed on request.) Staff accounts are created by an administrator: **Authentication → Users → Add user**, then `select public.add_staff_member(...)` in the SQL Editor (section 5). Why: fewer moving parts and no way for anyone to become staff from the website.

**2. Soft delete + reactivate.** **Delete account** now deactivates the account instead of erasing it, so nothing is lost and the student (or staff) can reactivate it with its full history. Why: a deleted account used to lose all borrowing, fine and booking records, and the library could not undo a mistake. Permanent erasing is still possible in the Supabase Dashboard. (Section 5a.)

**3. History tab in all 6 modules** for students and staff, without new sidebar rows. Why: so past activity (returned books, paid fines, old bookings, events, account changes) can be checked in one place per module. (Section 5a.)

**Files**
- Database: `01-tables.sql` (status `deactivated`, `deactivated_at`, table `account_activity`), `02-auth-functions-and-triggers.sql` (student-only `handle_new_auth_user`, `add_staff_member`, `deactivate_account`, `reactivate_account`, history triggers, `record_my_activity`; `get_login_email` also finds deactivated accounts so they can reactivate), `03` (RLS for the new table), `05` (Realtime). Upgrades: **`upgrade-accounts-and-history.sql`** (everything) or, if you already ran this morning's version, **`upgrade-student-only-registration.sql`**. New `add-staff-member.sql` replaces `promote-staff-account.sql`. Removed: `upgrade-staff-registration-code.sql`, the `delete-user-account` Edge Function folder, and the database objects `approved_staff_emails`, `is_approved_staff_email`, `staff_registration_settings`, `check_staff_registration_code`.
- New: `js/core/history-view.js`, `js/core/history-sources.js`.
- Changed: register page (students only, plus the email-code step), login page (reactivate), `authentication-service.js` (removed `isApprovedStaffEmail`, `isValidStaffIdentifier`, the `requested_role` sign-up field), `user-account-service.js`, User Management (Reactivate, delete text; the Staff emails tab was added and removed the same day), My Profile (delete text), and the History tab on the 12 module pages.

**To do once in Supabase**
1. **SQL Editor → New query →** paste `database/upgrades/upgrade-student-only-registration.sql` → **Run** (your project already has this morning's upgrade; a new project runs `upgrade-accounts-and-history.sql` or `complete-setup.sql` instead).
2. **Authentication → Emails → Templates → Confirm signup:** paste the template from section 3, step 6.
3. Re-upload the website folder to Netlify (the JavaScript changed).

---

## 16. Changes on 30 Nov 2026 (evening)

### 1. QR scan showed `undefined` — fixed
**Cause:** the student's QR card holds the **card code**, not the Student ID: `LTS|LC-4F9A1C2B7D3E8A10` (made by `buildLibraryCardQrText`). When the code was read, `parseLibraryCardQrText` correctly returned `{ libraryCardCode: 'LC-…' }` — but **Borrowing Management** (`circulation-desk-page.js`) only read `.libraryIdentifier` from that result. A card QR has no `libraryIdentifier`, so the Student box was filled with `undefined` and staff had to type the ID. (User Management's desk scan and event check-in already looked the card up properly, which is why they worked.)

**Fix:** new helper `getLibraryIdentifierFromScan()` in `js/core/qr-code-helpers.js` looks up whose card it is (`profiles.library_card_code`) and returns that account's Student ID. Borrowing Management uses it for the camera scan *and* for text typed or pasted into the Student box, so the student is found straight away. If no account has that card: *"No account is linked to this library card."*

### 2. Simpler fine payment (simulated)
**My Fines → Pay** → choose Online banking / E-wallet / Card → **Pay RM x.xx** → **Payment Complete** receipt (receipt number, fine, amount, method, date and time, who paid, new outstanding balance, **Print receipt**). The reference-number, amount and date boxes are gone.
- New database function `pay_fine(fine, method)`: checks the fine is the student's own and unpaid, creates the mock reference `SIM-YYYYMMDD-XXXXXX` (the `payment_reference` column must not be empty), saves the payment as *approved*, sets the fine to *paid* with `paid_at`, and updates `outstanding_fine_balance` — all in one step.
- Removed (no longer used): `create_payment_request`, `update_payment_request`, `cancel_payment_request`, `get_payment_details_error`, and in the app `validatePaymentDetails`, `createPaymentRequest`, `updatePaymentRequest`, `cancelPaymentRequest`, `isPaymentRequestPending`, plus the Edit / Cancel buttons.

### 3. Charts in the Global Inventory Report (Catalog, staff)
Under the report figures, **Report charts** (Chart.js 4.4, loaded from cdnjs) follow the current search:
- **Bar chart** — copies in each category, stacked by status (available / borrowed / on hold / damaged or lost)
- **Line chart** — copies added per month and the total number of copies, last 12 months
- **Gantt chart** — the latest 12 borrowings of the books in the report, each bar from the borrow date to the return date (or due date / today if still out); green = returned, blue = on loan, red = overdue
- **Download:** each chart has a **PNG** button; **Download report (PDF)** saves one A4 PDF with the report figures and all three charts (jsPDF is loaded only when you click it).
- Without internet the charts are hidden with a short message; the report table still works.

### 4. Archiving — what was wrong, and the new Archived tab
**Cause:** archiving was never a real delete. `archive_book_record` sets `books.book_status = 'archived'` and the copies to `archived` (we checked: your archived book is still in the `books` table). But the inventory list showed **Active titles** by default, so the book simply vanished, and the archived list was only reachable through a status drop-down that was easy to miss. The old **Restore** also set the book back to active while leaving every copy *archived*, so a restored book had **0 copies available**.

**Fix:**
- The **Inventory** tab now shows active titles only (the confusing status drop-down is removed).
- New **Archived** tab (with a count): every archived book, the date it was archived and its number of copies, each with **Unarchive / Restore**.
- Restore runs the new database function `restore_book_record`: the book becomes active again **and** its archived copies become *available*. It refuses if the book is not archived (e.g. someone else already restored it). Staff only.
- After archiving, the toast says the book is now in the Archived tab, and both lists refresh at once (and in real time on other screens).

### Files
- Changed: `js/core/qr-code-helpers.js`, `js/pages/staff/circulation-desk-page.js`, `js/modules/module-4-fines-and-payments.js`, `js/pages/student/fines-and-payments-page.js`, `js/pages/staff/inventory-page.js`, `js/core/history-sources.js` (payments show as *Fine payment*), `css/pages.css` (chart layout), pages `student/fines-and-payments.html`, `staff/inventory.html`.
- New: `js/pages/staff/inventory-report-charts.js`.
- Database: `04-library-business-functions.sql` (`pay_fine`, `restore_book_record`; old payment-request functions removed). **Run once:** `database/upgrades/upgrade-payments-and-archive.sql` in **SQL Editor → New query → Run**, then re-upload the website to Netlify.


## 17. Changes on 3 Dec 2026 — mobile layout fix (Facility & Study Room Booking)

**Problem.** On phones the Facility pages (student *Book a room* and staff *Facility Management*) were squeezed to the left and the tabs were cut off at the screen edge. Measured at 390px wide, the page was 658px wide on *Room availability* and 500px on *Digital map*.

**Why it happened (3 causes).**
1. **Timeslot table:** the hidden screen-reader labels (`.visually-hidden`, `position: absolute`) inside the wide timetable were positioned against the page, not the table, because `.table-wrapper` had no `position`. They escaped the scroll area and made the whole page wider.
2. **Floor map:** `.floor-map` had `aspect-ratio: 5 / 3.4` **and** `min-height: 300px`. A 300px minimum height forces a minimum width of about 441px, wider than a phone. The page grid used `1fr`, which lets a wide child stretch the column.
3. **Tabs:** the tab bar stayed on one line, so the last tabs were pushed off-screen.

**What changed (CSS only, no HTML/JS/database change).**
- `css/components.css` — `.table-wrapper` now has `position: relative`, so hidden labels stay inside the table's scroll area.
- `css/layout.css` — `.grid-sidebar-layout` uses `grid-template-columns: minmax(0, 1fr)`, so a wide child can no longer stretch the page.
- `css/pages.css` — `.floor-map` scales with the screen width; `min-height: 300px` is only applied from 640px wide (`@media (min-width: 640px)`).
- `css/components.css` — on phones (`max-width: 639px`) `.tab-list` wraps onto a second line and `.tab-button` has slightly smaller padding, so every tab is visible.
- `css/pages.css` — on phones the room boxes on the map show only the room name (the location text is hidden; it is still shown in the timeslot list).

**Result.** Every tab of both Facility pages, and every other module page, now measures exactly the screen width (390px) with no horizontal scrolling. Desktop layout is unchanged.

**To deploy:** re-upload the `css/` folder (or the whole site) to Netlify. No SQL to run.

## 18. Changes on 3 Dec 2026 (night) — mobile alignment fixes and code cleanup

Every page and tab (student and staff, 54 screens) plus the main pop-ups were checked at 360px, 390px and 700px wide. None scroll sideways, and there are no script errors. The desktop layout is unchanged: every layout change is inside a phone-only media query, except the new `.item-list-actions` wrapper, which uses the same spacing as before.

**What was wrong on phones.** All the squeezing came from two shared patterns:
1. **Table cards** (`.data-table.is-responsive`): each cell was a flex row. Every piece of the value became its own narrow column: the title, its code chip, a second line of small text, and the label. So "Study Room 1" broke into three lines, an event title sat next to its code, and long values (like room equipment) were cut off at the card edge.
2. **List rows** (`.item-list-row`): the icon, text, status badge and buttons always shared one line. On *My bookings* the two buttons left the booking text one word wide.

| File | What changed |
| --- | --- |
| `css/components.css` | **Table cards on phones:** the label floats left and the value flows as normal text (`display: flow-root`), so a title, its chip and its second line use the full width. Action buttons now sit on their own row at the bottom of the card, under a thin divider. Action cells with no buttons are hidden, so there is no empty divider. **List rows on phones:** they use a grid of icon and text. The status badge goes under the text and the buttons go on a full-width bottom row with a divider, so the title is never squeezed. Added the `.item-list-actions` wrapper. Removed the unused `.page-loading-overlay`. |
| `css/pages.css` | Removed dead rules: `.floor-map-zone.is-partly-booked`, `.is-fully-booked`, `.legend-partly` (map zones are only available, unavailable or walk-in), `.library-card-refresh`, `.refresh-progress` (the card no longer auto-refreshes), `.payment-method-option(s)` (the pay modal uses plain radio buttons), and the whole old `.time-slot` / `.time-slot-grid` picker (replaced by the timetable). |
| `js/pages/shared/facility-map-page.js` | *My bookings*: the *Edit date & time* and *Cancel* buttons are wrapped in `.item-list-actions`, so on phones they move to the bottom of the row. |
| `js/pages/staff/circulation-desk-page.js` | *Select book* results: the status badge and *Select* button are wrapped in `.item-list-actions`. Removed a redundant ternary in the *Due date* cell (`isBorrowing ? record.dueDate : record.dueDate`). |
| `js/core/user-interface-helpers.js` | Removed five status-badge colours that no table ever stores: `successful`, `waiting`, `failed`, `full`, `partly_booked`. |

**Checked and already fine (no change):**
- *Events & Workshops → My registrations* is a list of tick boxes with the title and the date/time/venue at full width; the *Cancel selected registrations* button is below the list.
- *My Profile* shows the account status as a "Account status: active" row in the details list, not as a badge next to the email.
- The *Digital Library Card* already stacks the QR code, name, ID and programme in the centre, with one *Print card* button underneath. It has no *Show fullscreen* or *Download card* buttons, so none were added.

**Tests:** all 100 automated checks still pass (62 + 18 + 20). `node --check` passes on every JavaScript file. No HTML or SQL changed, so nothing needs to be run in Supabase. Re-upload the `css/` and `js/` folders (or the whole site) to Netlify.

## 19. Changes on 3 Dec 2026 (late) — booking form overflowing its card

**Problem.** On *Facility & Study Room Booking → Book a room*, after choosing a room, every field (Room, Date, Start time, Duration, Purpose) stuck out past the right edge of the white card. The page scrolled sideways on phones and also at a ~1000px window.

**Root cause.** The form is a CSS grid with `1fr` columns. A plain `1fr` column can never be narrower than its widest child. The hourly timeslot table (8–21, `min-width: 640px`) sits in that grid, so the column grew to 640px+ and dragged every input with it. On wider screens it was worse: the timeslot `<div class="spans-full">` did not span both columns, because the full-width rule only matched `.form-field.spans-full`. The table blew up the left column and pushed the right column (Date, Duration) off the card. The table was already inside a `.table-wrapper` (horizontal scroll), but the grid column grew before the scroll could take effect. The earlier mobile check missed this because it only looks at the form before a room is chosen.

**Fix (CSS only; no HTML, JavaScript or database change).**

| File | Change |
|---|---|
| `css/components.css` | `.form-grid` columns are now `minmax(0, 1fr)` (one column) and `repeat(2, minmax(0, 1fr))` (two columns), plus `.form-grid > * { min-width: 0; }`. Any `.spans-full` child of a form grid now spans both columns (it used to work only for `.form-field.spans-full`), so the timeslot table, messages and the *Book room* / *Post notice* buttons use the full width. Also `.form-field { min-width: 0 }`; inputs, selects and textareas get `max-width: 100%; min-width: 0`; `.card` gets `min-width: 0; max-width: 100%`; `.table-wrapper` gets `width: 100%; max-width: 100%; -webkit-overflow-scrolling: touch`, so the 8–21 grid scrolls inside the card. |
| `css/layout.css` | The `.grid-two/three/four-columns` helpers use `minmax(0, 1fr)` columns, and `.grid > * { min-width: 0; }`. `.application-main` and `.page-content` get `min-width: 0` (and `max-width: 100%` on the main column). |
| `css/base.css` | `html, body { max-width: 100%; overflow-x: clip; }` as a last safety net. It is `clip` rather than `hidden` on purpose: `overflow-x: hidden` on both html and body makes body a scroll box, and the sticky top bar then stops sticking. `box-sizing: border-box` was already global. |

**Checked:** every page and tab (student and staff), and 23 opened states. The opened states include: a room chosen in *Book a room*, a room clicked on the digital map, *Edit date & time*, the availability search, and every add/edit/view pop-up. Widths checked were 360, 700 and 1040px. For the check, `overflow-x: clip` was switched off so nothing could be hidden. The page width always equals the screen width, and no input, table or card goes past its card or pop-up. All 100 automated checks still pass. The desktop layout is unchanged except that the full-width rows on the booking and maintenance forms now really span both columns.

---

## 20. Changes on 4 Dec 2026 — defect found during test-plan runs

| File | Change |
| --- | --- |
| `js/pages/staff/circulation-desk-page.js` | *Create borrowing record*, step 1: pressing Enter with the Student ID box empty used to search for an empty ID and show "No student found for ." It now shows **"Enter a Student ID or scan the library card."** and stays on step 1. No other logic changed. |

**Checked:** the planned test data for all six modules (177 runs) and the Module 3–4 flowchart suite (18/18) pass.

---

## 21. Changes on 4 Dec 2026 — Student Fine Report (Module 4)

**Run once in Supabase first:** SQL Editor → New query → paste `database/upgrades/upgrade-fine-reports.sql` → Run. The last result should read `fine_reports | true | 4`. Until this is run, the My Fines page shows "Could not load your fines".

| File | Change |
| --- | --- |
| `database/upgrades/upgrade-fine-reports.sql` (new) | Creates `fine_reports` (fine, student, reason, explanation, status Pending review / Resolved / Rejected, staff reply), one pending report per fine, `updated_at` trigger, 4 RLS policies, Realtime. Safe to run twice. |
| `database/01-tables.sql`, `02-…`, `03-row-level-security.sql`, `05-realtime.sql`, `complete-setup.sql` | The same table, trigger, policies and Realtime for a new project. |
| `js/modules/module-4-fines-and-payments.js` | New: `FINE_REPORT_REASONS`, `FINE_REPORT_STATUS_LABELS`, `calculateStudentFineSummary`, `findPendingFineReport`, `validateFineReport`, `submitFineReport`, `retrieveOwnFineReports`, `retrieveAllFineReports`, `answerFineReport`. Existing functions unchanged. |
| `pages/student/fines-and-payments.html`, `js/pages/student/fines-and-payments-page.js` | Summary bar (Total unpaid / paid / waived), **Report issue** button on each fine, **My fine reports** card, **Print / Save fine report** button (fine statement). |
| `pages/staff/fines-management.html`, `js/pages/staff/fines-management-page.js` | New tab **Student fine reports** (pending count, status filter, Respond with status + reply, Edit fine). |
| `js/core/history-sources.js` | `loadFineHistory` also lists fine reports that staff answered. |
| `css/pages.css` | Print rules for the fine statement (`.fine-statement`, `body.is-printing-fine-statement`). |

**Checked:** RLS on a local copy of the database (students report only their own fines, only as Pending, cannot change or delete reports; staff read and answer all; second pending report on the same fine refused); 37 browser checks including 360 px phone layout with no horizontal scroll; flowchart suites 62/62, 18/18, 20/20.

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
6. [How registration and login work](#6-how-registration-and-login-work)
7. [Real-time data](#7-real-time-data)
8. [How to verify real-time data in Supabase](#8-how-to-verify-real-time-data-in-supabase)
9. [Database reference](#9-database-reference)
10. [Troubleshooting](#10-troubleshooting)
11. [Module 1 & 2 flowchart map](#11-module-1--2-flowchart-map)
12. [Module 3 & 4 flowchart map](#12-module-3--4-flowchart-map)
13. [Module 5 & 6 flowchart map](#13-module-5--6-flowchart-map)

---

## 1. Folder structure

```
index.html                          Landing page (live books & events)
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
js/modules/                         Flowchart logic per module (pages call these)
  module-3-borrowing-and-reservations.js
  module-4-fines-and-payments.js
  module-5-facilities-and-room-booking.js
  module-6-events-and-workshops.js
js/pages/<folder>/                  One script per page
pages/authentication/               login · register · forgot-password · reset-password
pages/student/                      dashboard · wishlist (Saved List) · requests-and-reports ·
                                    borrowings-and-reservations · fines-and-payments
pages/shared/                       profile · library-card · catalog · facility-map · events (students & staff)
pages/staff/                        dashboard · user-management · inventory · requests-and-reports ·
                                    circulation-desk · fines-management · facility-management · event-management
database/                           SQL scripts (see section 2)
supabase/functions/                 Edge Functions: create-user-account, delete-user-account (already deployed)
assets/images/                      logo + illustration
```

All data comes from Supabase. There are no mock arrays and nothing is stored only in `localStorage` (Supabase itself keeps the login session there). The only fixed content in the code is the drawing of shelves, counter and entrance on the floor map; the rooms on the map come from the `facilities` table.

---

## 2. Database setup (SQL scripts)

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
| — | `promote-staff-account.sql` | run **after** creating a staff login (section 5) |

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

### Step 5 — Set the redirect URLs (so the verification link opens your app)
**Authentication → URL Configuration**:
- **Site URL:** `http://localhost:5500` (or your Live Server address)
- **Redirect URLs → Add URL:** `http://localhost:5500/**`

When you publish the site, add its real address here too.

### Step 6 — Test it
Register a student with a real inbox you can open. The email should arrive within a minute (check spam the first time). Click the link and you'll land on the login page with "Email verified". If the email doesn't come, the login page offers **Resend verification email** once you try to sign in.

---

## 4. Run the app

ES modules don't run from `file://`, so serve the folder over HTTP:
- **VS Code:** install *Live Server* → right-click `index.html` → **Open with Live Server** (usually `http://127.0.0.1:5500`; use `localhost` or `127.0.0.1` consistently with your Redirect URLs).
- **Terminal:** run `python -m http.server 5500` in this folder → open `http://localhost:5500`.

---

## 5. Create accounts (student and staff)

**There are no built-in passwords.** Each account uses the password chosen when it was created.

### Student
Open **Register**, fill in all fields, tick **I agree to follow the library policy**, submit, then click the link in the verification email. Sign in with the **Student ID** and password.

### Staff
**Once one staff account exists**, staff can add more accounts in the app: **User Management → Add New User** (name, email, password, role and ID). The account is ready to use straight away, with no verification email, because staff created it.

To make the **first** staff account (public registration only creates students):
1. Supabase → **Authentication → Users → Add user → Create new user**. Enter the staff email and the password you want, and tick **Auto Confirm User** (no email needed).
   *(Alternatively register through the app and verify the email.)*
2. Open `database/promote-staff-account.sql`, change the three values at the top (`staff_email`, `staff_identifier`, `staff_full_name`), paste it into **SQL Editor** and click **Run**.
3. Sign in on the login page with the Staff ID (e.g. `STF001`) and the password from step 1.

`promote-staff-account.sql` uses an **UPSERT** on `public.profiles`:
- profile row exists → updated to staff
- profile row missing → created as staff
- no login with that email in Authentication → Users → **stops with an error** telling you to create it first, so it never silently changes 0 rows
- Staff ID already used by someone else → stops with an error

It ends by listing all profiles so you can see `user_role = staff`.

---

## 6. How registration and login work

### Registration (`pages/authentication/register.html`)
The form collects and validates, and **will not submit** until every check passes:

| # | Field | Rule | Saved to `public.profiles` column |
|---|---|---|---|
| 1 | Full Name | at least 3 characters | `full_name` |
| 2 | Student ID | letter + 6–10 digits, **unique** | `library_identifier` |
| 3 | Phone Number | 9–15 digits (spaces, dashes, + allowed) | `phone_number` |
| 4 | University Email | valid format, **unique** | `email` |
| 5 | Faculty | required | `faculty` |
| 6 | Year of Study | required (1–5) | `year_of_study` |
| 7 | Programme | required | `programme` |
| 8 | Password + Confirm | strong password (8+ chars, upper, lower, number, symbol), both must match | stored securely by Supabase Auth (`auth.users`), never in `profiles` |
| 9 | "I agree to follow the library policy" | must be ticked | — |

Uniqueness is checked before sign-up by `is_library_identifier_available` and `is_email_available`, and enforced by `UNIQUE` constraints on `profiles.library_identifier` and `profiles.email`.

**What happens on submit:**
1. `supabase.auth.signUp()` creates the login in `auth.users` and stores the 7 fields as user metadata.
2. The trigger **`on_auth_user_created`** (function `public.handle_new_auth_user`) runs immediately and inserts all 7 fields into **`public.profiles`** with `user_role = 'student'`. The row appears straight away, even before the email is verified.
3. Supabase emails the verification link (through your SMTP). The student can sign in only after clicking it.

### Login (`pages/authentication/login.html`)
The form has only **Student ID / Staff ID** and **Password** (masked, with a show/hide button).

Supabase Auth signs in with **email + password**, so the app first calls:

```sql
public.get_login_email(p_library_identifier text) returns text
-- SECURITY DEFINER: reads public.profiles even though RLS hides it from signed-out visitors.
-- Returns only the email, only for an active account, or null.
```

Then it calls `supabase.auth.signInWithPassword({ email, password })`, reads the user's `user_role` from `public.profiles`, and opens the student or staff dashboard. If the email isn't verified yet, the page shows **Resend verification email**.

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
| M1 | `profiles`, `staff_attendance` |
| M2 | `books`, `book_items`, `wishlist_items`, `acquisition_requests`, `item_error_reports` |
| M3 | `borrowings`, `reservations` |
| M4 | `fines`, `payment_requests` (and `profiles.outstanding_fine_balance`) |
| M5 | `facilities`, `facility_bookings`, `facility_maintenance_periods`, `user_notifications` |
| M6 | `events`, `event_registrations`, `event_feedback` |

**`public.profiles` columns:** `id` (= `auth.users.id`), `library_identifier` (Student/Staff ID, unique), `library_card_code` (QR card number, unique), `full_name`, `email` (unique), `phone_number`, `faculty`, `programme`, `year_of_study`, `user_role` (`student`/`staff`), `account_status` (`active`/`suspended`/`archived`), `outstanding_fine_balance` (sum of unpaid fines, updated by the database), `created_at`, `updated_at`.

**Edge Functions** (in `supabase/functions/`, already deployed to your project; they need the service-role key, which a browser must never have):
- `create-user-account`: flowchart 1.1 Staff. Checks the caller is active staff, validates the details, checks for a duplicate email, creates the confirmed login and assigns the role.
- `delete-user-account`: flowchart 1.4. A student may delete their own account; staff may delete **student** accounts only. Either way the account must have no unreturned books or unpaid fines.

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
| "Please verify your university email first" | Click the link in the email, or use **Resend verification email**. |
| "We couldn't find an active account with that ID" | Check the ID (e.g. `S2026001`). Staff must be promoted with `promote-staff-account.sql` first. Archived/suspended accounts can't sign in. |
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
| 1.4 Staff — Delete Account | User Management → **Delete** | `deleteAccountFlow()` + Edge Function `delete-user-account` |
| 1.4 Student — Delete Account | My Profile → **Delete my account** | `deleteAccountFlow()` in `profile-page.js` + `check_unreturned_books_or_unpaid_fines()` |
| 1.5 Student — Digital Library Card / staff scan | Digital Library Card; staff side: User Management → **Desk scan (QR)** | `openDigitalLibraryCard()` in `js/pages/shared/library-card-page.js`, `get_or_create_library_card_code()`; `handleStaffScansQrCode()` |
| 1.5 Staff — Digital Library Card + Clock-in | Card & Clock-in | `handleClockButton()` + `record_staff_clock_event()` |
| 2.1 Staff — Add New Item | Catalogue Dashboard → **Add New Item** | `addNewItemFlow()` in `js/pages/staff/inventory-page.js` |
| 2.1 Student — Book Acquisition Request | Catalogue Dashboard → **Request a Book** → **New Acquisition Request** | acquisition form handler in `js/pages/student/requests-and-reports-page.js` |
| 2.2 Staff — Search / Global Inventory Report | Catalogue Dashboard search | `searchInventoryFlow()` |
| 2.2 Student — Search | Catalogue Dashboard (catalog) | `loadBooks()` / `renderBookGrid()` in `js/pages/shared/catalog-page.js` |
| 2.3 Staff — Edit Metadata | Catalogue Dashboard → **Edit** | `editItemMetadataFlow()` |
| 2.3 Student — Report Error/ Feedback | Book details → **Report Error/ Feedback** | `openErrorReportModal()` in `catalog-page.js` |
| 2.4 Staff — Archive/ Delete Record | Catalogue Dashboard → **Archive/ Delete Record** | `archiveOrDeleteRecordFlow()` + `check_active_borrowings_or_reservations()` / `archive_book_record()` |
| 2.4 Student — Saved List | Saved List → **Remove** | remove handler in `js/pages/student/wishlist-page.js` |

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
| 4.1 Student — Payment Request | **My Fines → Pay** | `createPaymentRequestFlow()` → `create_payment_request()` (status Pending) |
| 4.2 Staff / Student — View fines | Fine Management / My Fines | `viewFineAndPaymentRecords()` / `viewMyFines()` |
| 4.3 Staff — Edit Fine | Fine Management → **Edit** | `editFineRecordFlow()` → `update_fine_record()` (Paid approves a pending request, Waived rejects it) |
| 4.3 Student — Edit Payment Request | My Fines → **Edit** (pending only) | `editPaymentRequestFlow()` → `update_payment_request()` |
| 4.4 Staff — Delete Fine | Fine Management → delete icon | `deleteFineRecordFlow()` |
| 4.4 Student — Cancel Payment Request | My Fines → **Cancel** | `cancelPaymentRequestFlow()` → `cancel_payment_request()` |
| 4.5 Staff — Fine Report | Fine Management → **Fine report → Generate** | `generateFineReportFlow()` + `calculateFineReport()` |

**Decisions where the drawing left a choice:**
- **3.1 Student:** a reservation holds a copy that is on the shelf now (status *Reserved*) for the pickup window in the library rules; there is no waiting queue. Uncollected holds expire and the copy goes back to *Available*.
- **3.1 Staff:** a copy held for a reservation counts as *available* only for the student who reserved it. Borrowing limit and due date (after today) are checked too.
- **3.3 Staff:** the status choices are Borrowed (change due date), Returned and Lost. *Book Returned? Yes* makes the copy available and adds the automatic overdue fine; Lost marks the copy *Lost*.
- **3.3 Student:** the editable reservation details are the preferred pickup date and a note.
- **4.1 Student:** no real money moves. The student pays by bank/e-wallet/card, then enters the reference; staff check it and set the fine to **Paid** in 4.3, which approves the request.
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


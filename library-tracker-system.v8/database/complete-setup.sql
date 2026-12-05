-- Library Tracker System — COMPLETE SETUP (files 01 to 06 joined in order). Run once in a NEW Supabase project: SQL Editor → paste → Run.

-- >>>>>>>>>> 01-tables.sql <<<<<<<<<<
-- =====================================================================
-- Library Tracker System — 01: Tables
-- Run the files in order: 01 → 02 → 03 → 04 → 05 → 06 (or run complete-setup.sql once).
-- For a NEW, empty Supabase project.
-- =====================================================================

create extension if not exists btree_gist with schema extensions; -- needed to block overlapping room bookings

-- ---------- Library rules (exactly one row) ----------
create table public.library_policies (
  id                              smallint primary key default 1 check (id = 1),
  loan_period_days                integer not null default 14,
  maximum_active_borrowings       integer not null default 5,
  maximum_renewals                integer not null default 1,
  renewal_extension_days          integer not null default 7,
  overdue_fine_per_day            numeric(10,2) not null default 0.50,
  maximum_fine_per_item           numeric(10,2) not null default 20.00,
  reservation_hold_days           integer not null default 3,
  library_opening_hour            integer not null default 8,
  library_closing_hour            integer not null default 22,
  maximum_booking_hours_per_day   integer not null default 2,
  currency_code                   text not null default 'RM'
);

-- ---------- M1: Profiles (one row per account; all 7 registration fields live here) ----------
create table public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  library_identifier  text not null unique,      -- Student ID (e.g. S2026001) or Staff ID (e.g. STF001)
  library_card_code   text unique,               -- M1 flowchart 1.5: unique code inside the QR library card (created on first open)
  full_name           text not null,
  email               text not null unique,      -- university email (copied from auth.users)
  phone_number        text,
  faculty             text,
  programme           text,
  year_of_study       integer check (year_of_study between 1 and 7),
  outstanding_fine_balance numeric(10,2) not null default 0,  -- M4: total of the student's unpaid fines (kept up to date by update_outstanding_balance)
  user_role           text not null default 'student' check (user_role in ('student', 'staff')),
  account_status      text not null default 'active' check (account_status in ('active', 'suspended', 'archived', 'deactivated')),
  deactivated_at      timestamptz,               -- set when the account is deleted (soft delete); cleared when reactivated
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- ---------- M1: Account activity (History tab of My Profile, and saved-list history of Catalog) ----------
-- Rows are written only by database functions and triggers, never directly by the browser.
create table public.account_activity (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.profiles (id) on delete cascade,
  module            text not null check (module in ('profile', 'catalog')),
  activity_type     text not null check (activity_type in ('account_registered', 'signed_in', 'profile_updated', 'password_changed',
                      'status_changed', 'account_deactivated', 'account_reactivated', 'saved_to_list', 'removed_from_list')),
  activity_details  text,
  done_by_staff_id  uuid references public.profiles (id) on delete set null,   -- filled when a staff member made the change
  created_at        timestamptz not null default now()
);
create index account_activity_user_time on public.account_activity (user_id, created_at desc);

-- ---------- M1 flowchart 1.5 (Staff): clock-in / clock-out with the digital library card ----------
create table public.staff_attendance (
  id             uuid primary key default gen_random_uuid(),
  staff_id       uuid not null references public.profiles (id) on delete cascade,
  start_time     timestamptz not null default now(),   -- "Update start time" (clock-in)
  end_time       timestamptz,                          -- "Update end time" (clock-out); null while clocked in
  created_at     timestamptz not null default now(),
  check (end_time is null or end_time >= start_time)
);
create unique index staff_attendance_one_open_session on public.staff_attendance (staff_id) where end_time is null;

-- ---------- M2: Catalog & Inventory ----------
create table public.books (
  id                uuid primary key default gen_random_uuid(),
  isbn              text unique,
  title             text not null,
  authors           text,
  publisher         text,
  published_year    text,
  category          text,
  description       text,
  cover_image_url   text,
  page_count        integer,
  shelf_location    text,
  book_status       text not null default 'active' check (book_status in ('active', 'archived')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table public.book_items (
  id               uuid primary key default gen_random_uuid(),
  book_id          uuid not null references public.books (id) on delete cascade,
  item_barcode     text not null unique,
  item_status      text not null default 'available'
                   check (item_status in ('available', 'borrowed', 'on_hold', 'damaged', 'lost', 'archived')),
  item_condition   text not null default 'good' check (item_condition in ('new', 'good', 'fair', 'poor')),
  acquired_date    date default current_date,
  created_at       timestamptz not null default now()
);

create table public.wishlist_items (
  user_id      uuid not null references public.profiles (id) on delete cascade,
  book_id      uuid not null references public.books (id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (user_id, book_id)
);

create table public.acquisition_requests (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  isbn               text,
  title              text not null,
  authors            text constraint acquisition_requests_authors_required check (authors is not null and length(trim(authors)) >= 2),  -- author's name is required
  request_reason     text,
  request_status     text not null default 'pending' check (request_status in ('pending', 'approved', 'rejected', 'purchased')),
  staff_response     text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table public.item_error_reports (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references public.profiles (id) on delete cascade,
  book_id              uuid references public.books (id) on delete cascade,
  report_category      text not null check (report_category in ('wrong_information', 'missing_item', 'damaged_item', 'wrong_shelf', 'other')),
  report_description   text not null,
  report_status        text not null default 'open' check (report_status in ('open', 'resolved', 'dismissed')),
  staff_response       text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

-- ---------- M3: Borrowing & Reservations ----------
create table public.borrowings (
  id                    uuid primary key default gen_random_uuid(),
  book_item_id          uuid not null references public.book_items (id),
  user_id               uuid not null references public.profiles (id) on delete cascade,
  borrowed_at           timestamptz not null default now(),
  due_date              date not null,
  returned_at           timestamptz,
  renewal_count         integer not null default 0,
  borrowing_status      text not null default 'borrowed' check (borrowing_status in ('borrowed', 'returned', 'lost')),
  processed_by_staff_id uuid references public.profiles (id),
  created_at            timestamptz not null default now()
);

create table public.reservations (
  id                     uuid primary key default gen_random_uuid(),
  book_id                uuid not null references public.books (id) on delete cascade,
  user_id                uuid not null references public.profiles (id) on delete cascade,
  -- M3 flowchart 3.1 Student: a reservation holds one AVAILABLE copy for the student to collect
  reservation_status     text not null default 'pending'
                         check (reservation_status in ('pending', 'fulfilled', 'cancelled', 'expired')),
  held_book_item_id      uuid references public.book_items (id),       -- the copy put on hold ("Update Book Availability")
  borrowing_id           uuid references public.borrowings (id),       -- filled when the reserved copy is checked out
  preferred_pickup_date  date,                                         -- M3 flowchart 3.3 Student: editable reservation details
  reservation_note       text,
  reserved_at            timestamptz not null default now(),
  hold_expires_at        timestamptz,                                  -- uncollected after this → expired, copy available again
  updated_at             timestamptz not null default now()
);

-- ---------- M4: Fines & Payments ----------
create table public.fines (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references public.profiles (id) on delete cascade,
  borrowing_id        uuid references public.borrowings (id),
  fine_type           text not null check (fine_type in ('overdue', 'damage', 'lost', 'other')),
  fine_amount         numeric(10,2) not null check (fine_amount >= 0),
  fine_reason         text,
  fine_status         text not null default 'unpaid' check (fine_status in ('unpaid', 'paid', 'waived', 'cancelled')),
  issued_by_staff_id  uuid references public.profiles (id),
  issued_at           timestamptz not null default now(),
  paid_at             timestamptz,
  updated_at          timestamptz not null default now()
);

-- M4 flowchart 4.1 Student: "Create Payment Request" → "Set Status to Pending"; staff approve it in flowchart 4.3 Staff
create table public.payment_requests (
  id                      uuid primary key default gen_random_uuid(),
  fine_id                 uuid not null references public.fines (id) on delete cascade,
  user_id                 uuid not null references public.profiles (id) on delete cascade,
  payment_amount          numeric(10,2) not null check (payment_amount > 0),
  payment_method          text not null check (payment_method in ('online_banking', 'e_wallet', 'card', 'counter_cash')),
  payment_reference       text not null,          -- transaction number; simulated payments get one like SIM-20261130-4F9A1C
  payment_date            date not null,
  request_status          text not null default 'pending' check (request_status in ('pending', 'approved', 'rejected', 'cancelled')),
  reviewed_by_staff_id    uuid references public.profiles (id),
  reviewed_at             timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
-- only one pending payment request per fine
create unique index payment_requests_one_pending_per_fine on public.payment_requests (fine_id) where request_status = 'pending';

-- M4 Student "Report Issue" on a fine (dispute): the student says why the fine is wrong; staff resolve or reject it
create table public.fine_reports (
  id                   uuid primary key default gen_random_uuid(),
  fine_id              uuid not null references public.fines (id) on delete cascade,
  user_id              uuid not null references public.profiles (id) on delete cascade,
  report_reason        text not null check (report_reason in ('already_returned', 'wrong_amount', 'not_my_fine', 'damaged_before_loan', 'already_paid', 'other')),
  report_description   text not null check (length(trim(report_description)) between 10 and 500),
  report_status        text not null default 'pending' check (report_status in ('pending', 'resolved', 'rejected')),
  staff_response       text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
-- only one report under review per fine (a new one can be sent after staff answer)
create unique index fine_reports_one_pending_per_fine on public.fine_reports (fine_id) where report_status = 'pending';

-- ---------- M5: Facilities ----------
create table public.facilities (
  id                   uuid primary key default gen_random_uuid(),
  facility_code        text unique,                    -- "Update New Room Facility ID" (flowchart 5.1 Staff), e.g. FAC-0012
  facility_name        text not null unique,
  facility_type        text not null check (facility_type in ('study_room', 'discussion_room', 'computer_lab', 'quiet_zone', 'event_hall')),
  floor_level          integer not null default 1 check (floor_level between 1 and 3),   -- digital map levels 1–3 (flowchart 5.5)
  facility_location    text,                           -- where on the floor, e.g. "North wing, beside the lifts"
  capacity             integer not null default 4 check (capacity between 1 and 200),
  amenities            text,                           -- shown as "Equipment"
  facility_status      text not null default 'available' check (facility_status in ('available', 'maintenance', 'closed')),
  maintenance_notice   text,
  is_bookable          boolean not null default true,
  map_position_left    numeric not null default 0,     -- position on the floor map, % of map width
  map_position_top     numeric not null default 0,     -- % of map height
  map_width            numeric not null default 20,
  map_height           numeric not null default 20,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
-- "Is Room Name and Location new and unused?" — the name is unique above; one room per location on each floor
create unique index facilities_unique_location_per_floor on public.facilities (floor_level, lower(facility_location)) where facility_location is not null;

create table public.facility_bookings (
  id                    uuid primary key default gen_random_uuid(),
  facility_id           uuid not null references public.facilities (id) on delete cascade,
  user_id               uuid not null references public.profiles (id) on delete cascade,
  booking_start         timestamptz not null,
  booking_end           timestamptz not null,
  booking_purpose       text,
  booking_status        text not null default 'confirmed' check (booking_status in ('confirmed', 'cancelled', 'completed')),
  cancellation_reason   text,                         -- "Write reason of deletion" (flowchart 5.4) or the maintenance issue (5.3 Staff)
  cancelled_by          text check (cancelled_by in ('student', 'staff', 'maintenance')),
  cancelled_at          timestamptz,
  staff_note            text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (booking_end > booking_start),
  constraint facility_bookings_no_overlap exclude using gist (   -- no two confirmed bookings overlap
    facility_id with =, tstzrange(booking_start, booking_end) with &&
  ) where (booking_status = 'confirmed')
);

-- M5 flowchart 5.3 Staff: "Maintenance Notice for Students" blocks a period on a room's timeslots
create table public.facility_maintenance_periods (
  id                    uuid primary key default gen_random_uuid(),
  facility_id           uuid not null references public.facilities (id) on delete cascade,
  maintenance_start     timestamptz not null,
  maintenance_end       timestamptz not null,
  maintenance_issue     text not null check (maintenance_issue in ('air_conditioning', 'electrical_and_lighting', 'projector_or_screen', 'furniture', 'cleaning', 'others')),
  other_issue_details   text,                          -- "Write other Issues" when the issue is Others
  created_by_staff_id   uuid references public.profiles (id) on delete set null,
  created_at            timestamptz not null default now(),
  check (maintenance_end > maintenance_start),
  check (maintenance_issue <> 'others' or length(trim(coalesce(other_issue_details, ''))) >= 5)
);

-- "Inform Students" (flowcharts 5.3 Staff and 5.4 Staff): messages shown on the student's dashboard
create table public.user_notifications (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references public.profiles (id) on delete cascade,
  notification_title    text not null,
  notification_message  text not null,
  is_read               boolean not null default false,
  created_at            timestamptz not null default now()
);

-- ---------- M6: Events ----------
create table public.events (
  id                  uuid primary key default gen_random_uuid(),
  event_code          text unique,                     -- "Update New Event ID" (flowchart 6.1 Staff), e.g. EVT-0005
  event_title         text not null,
  event_speaker       text,
  event_description   text,
  event_category      text not null default 'workshop' check (event_category in ('workshop', 'talk', 'book_club', 'exhibition', 'orientation', 'other')),
  event_venue         text,
  event_start         timestamptz not null,
  event_end           timestamptz not null,
  event_capacity      integer not null default 30 check (event_capacity between 1 and 1000),
  event_status        text not null default 'scheduled' check (event_status in ('scheduled', 'cancelled', 'completed')),
  cancellation_reason text,                            -- "Write reason of Cancellation" (flowchart 6.4 Staff)
  cancelled_at        timestamptz,
  created_by_staff_id uuid references public.profiles (id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (event_end > event_start)
);

create table public.event_registrations (
  id                    uuid primary key default gen_random_uuid(),
  event_id              uuid not null references public.events (id) on delete cascade,
  user_id               uuid not null references public.profiles (id) on delete cascade,
  registration_status   text not null default 'registered' check (registration_status in ('registered', 'cancelled')),
  has_attended          boolean not null default false,
  attended_at           timestamptz,
  registered_at         timestamptz not null default now(),
  cancellation_reason   text,                          -- "Write reason of Cancellation" (flowchart 6.4 Student)
  cancelled_at          timestamptz,
  unique (event_id, user_id)
);

create table public.event_feedback (
  id                uuid primary key default gen_random_uuid(),
  event_id          uuid not null references public.events (id) on delete cascade,
  user_id           uuid not null references public.profiles (id) on delete cascade,
  feedback_rating   integer not null check (feedback_rating between 1 and 5),
  feedback_comment  text,
  created_at        timestamptz not null default now(),
  unique (event_id, user_id)
);

-- ---------- Indexes ----------
create index on public.book_items (book_id);
create index on public.staff_attendance (staff_id, start_time desc);
create index on public.borrowings (user_id);
create index on public.borrowings (book_item_id);
create index on public.borrowings (borrowing_status, due_date);
create index on public.borrowings (processed_by_staff_id);
create index on public.reservations (book_id, reservation_status);
create index on public.reservations (user_id);
create index on public.reservations (held_book_item_id);
create index on public.reservations (borrowing_id);
create index on public.fines (user_id, fine_status);
create index on public.fines (borrowing_id);
create index on public.fines (issued_by_staff_id);
create index on public.payment_requests (fine_id);
create index on public.payment_requests (user_id);
create index on public.payment_requests (reviewed_by_staff_id);
create index on public.fine_reports (user_id);
create index on public.facility_bookings (user_id);
create index on public.facility_maintenance_periods (facility_id, maintenance_start);
create index on public.facility_maintenance_periods (created_by_staff_id);
create index on public.user_notifications (user_id, is_read);
create index on public.event_registrations (user_id);
create index on public.event_feedback (user_id);
create index on public.events (created_by_staff_id);
create index on public.wishlist_items (book_id);
create index on public.acquisition_requests (user_id);
create index on public.item_error_reports (user_id);
create index on public.item_error_reports (book_id);
create index on public.books using gin (to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(authors,'') || ' ' || coalesce(isbn,'')));

insert into public.library_policies (id) values (1);

-- >>>>>>>>>> 02-auth-functions-and-triggers.sql <<<<<<<<<<
-- =====================================================================
-- Library Tracker System — 02: Auth helper functions & triggers
-- Safe to re-run (create or replace / drop if exists).
-- =====================================================================

-- Is the signed-in user an active staff member? (used by RLS and every staff-only function)
create or replace function public.is_staff()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and user_role = 'staff' and account_status = 'active'
  );
$$;

-- Keep updated_at fresh on every update
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end; $$;

do $$
declare table_name text;
begin
  foreach table_name in array array['profiles','books','acquisition_requests','item_error_reports','reservations','fines','payment_requests','fine_reports','facilities','facility_bookings','events']
  loop
    execute format('drop trigger if exists set_%s_updated_at on public.%I', table_name, table_name);
    execute format('create trigger set_%s_updated_at before update on public.%I for each row execute function public.set_updated_at()', table_name, table_name);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- on_auth_user_created: the moment someone registers (supabase.auth.signUp), copy the registration
-- fields from the sign-up metadata into public.profiles. Everyone who registers is a STUDENT.
-- A login made in Authentication → Users → Add user also gets a (temporary) student profile here;
-- add_staff_member() below then turns it into a staff account.
-- ---------------------------------------------------------------------
create or replace function public.handle_new_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  sign_up_details jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (
    id, library_identifier, full_name, email, phone_number, faculty, programme, year_of_study, user_role
  ) values (
    new.id,
    -- accounts created in the dashboard have no metadata, so they get a temporary ID
    upper(coalesce(nullif(trim(sign_up_details->>'library_identifier'), ''), 'S' || substr(replace(new.id::text, '-', ''), 1, 8))),
    coalesce(nullif(trim(sign_up_details->>'full_name'), ''), split_part(new.email, '@', 1)),
    lower(new.email),
    nullif(trim(sign_up_details->>'phone_number'), ''),
    nullif(trim(sign_up_details->>'faculty'), ''),
    nullif(trim(sign_up_details->>'programme'), ''),
    nullif(sign_up_details->>'year_of_study', '')::integer,
    'student'   -- the role is never taken from the sign-up details, so nobody can register as staff
  );
  insert into public.account_activity (user_id, module, activity_type, activity_details)
  values (new.id, 'profile', 'account_registered', 'Registered as student');
  return new;
end; $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- Stop students from changing their own role, ID, email, status or QR card code (staff and the SQL Editor can)
create or replace function public.protect_profile_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- auth.uid() is null in the SQL Editor, so admins can still run updates there
  if (select auth.uid()) is not null and not public.is_staff() then
    new.user_role          := old.user_role;
    new.library_identifier := old.library_identifier;
    new.email              := old.email;
    -- account status may only be changed by deactivate_account() / reactivate_account() (they switch this flag on)
    if coalesce(current_setting('library.allow_status_change', true), '') <> 'on' then
      new.account_status := old.account_status;
      new.deactivated_at := old.deactivated_at;
    end if;
    -- the QR card code may only be set by get_or_create_library_card_code() (it switches this flag on)
    if coalesce(current_setting('library.allow_card_code_change', true), '') <> 'on' then
      new.library_card_code := old.library_card_code;
    end if;
    -- the outstanding fine balance may only be set by update_outstanding_balance() (it switches this flag on)
    if coalesce(current_setting('library.allow_balance_change', true), '') <> 'on' then
      new.outstanding_fine_balance := old.outstanding_fine_balance;
    end if;
  end if;
  new.library_identifier := upper(new.library_identifier);
  return new;
end; $$;

drop trigger if exists protect_profile_columns on public.profiles;
create trigger protect_profile_columns
  before update on public.profiles
  for each row execute function public.protect_profile_columns();

-- ---------------------------------------------------------------------
-- LOGIN BY ID: Supabase Auth signs in with email + password, so the login page first
-- asks this function for the email that belongs to a Student/Staff ID.
-- SECURITY DEFINER lets it read public.profiles even though RLS hides rows from
-- signed-out visitors. It returns ONLY the email, and only for active accounts — or deleted (deactivated)
-- accounts, so their owner can sign in once more and choose "Reactivate my account".
-- ---------------------------------------------------------------------
create or replace function public.get_login_email(p_library_identifier text)
returns text language sql stable security definer set search_path = '' as $$
  select email from public.profiles
  where library_identifier = upper(trim(p_library_identifier))
    and account_status in ('active', 'deactivated')
  limit 1;
$$;

-- Registration checks: are this Student ID / email still free?
create or replace function public.is_library_identifier_available(p_library_identifier text)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.profiles where library_identifier = upper(trim(p_library_identifier)));
$$;

create or replace function public.is_email_available(p_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.profiles where email = lower(trim(p_email)));
$$;

-- Permissions: trigger functions are not callable from the API; the three lookups are (signed-out visitors need them)
revoke execute on function public.handle_new_auth_user() from public, anon, authenticated;
revoke execute on function public.protect_profile_columns() from public, anon, authenticated;
revoke execute on function public.set_updated_at() from public, anon, authenticated;
revoke execute on function public.is_staff() from public, anon;
grant  execute on function public.is_staff() to authenticated;
grant  execute on function public.get_login_email(text) to anon, authenticated;
grant  execute on function public.is_library_identifier_available(text) to anon, authenticated;
grant  execute on function public.is_email_available(text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- STAFF ACCOUNTS are created by an administrator (README section 5):
--   1. Authentication → Users → Add user (tick "Auto Confirm User")
--   2. SQL Editor:  select public.add_staff_member('staff.email@gmail.com', 'STF003', 'Full Name');
-- Only the SQL Editor can run this function; the website (anon / authenticated) cannot.
-- ---------------------------------------------------------------------
create or replace function public.add_staff_member(p_email text, p_staff_id text, p_full_name text, p_phone_number text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  login_id uuid;
  clean_email text := lower(trim(p_email));
  clean_staff_id text := upper(trim(p_staff_id));
  saved_profile public.profiles;
begin
  -- The login must exist first (Authentication → Users → Add user)
  select id into login_id from auth.users where lower(email) = clean_email;
  if login_id is null then
    raise exception 'No login found for %. First create it in Authentication → Users → Add user (tick Auto Confirm User).', clean_email;
  end if;
  if clean_staff_id !~ '^[A-Z][A-Z0-9]{2,11}$' then
    raise exception 'Staff ID "%" is not valid. Use a letter, then 2–11 letters or digits, e.g. STF003.', clean_staff_id;
  end if;
  if length(trim(coalesce(p_full_name, ''))) < 3 then raise exception 'Please give the staff member''s full name.'; end if;
  if exists (select 1 from public.profiles where library_identifier = clean_staff_id and id <> login_id) then
    raise exception 'Staff ID % is already used by another account.', clean_staff_id;
  end if;

  -- Create the profile, or turn the temporary student profile made by "Add user" into a staff profile
  insert into public.profiles as profile (id, library_identifier, full_name, email, phone_number, user_role, account_status)
  values (login_id, clean_staff_id, trim(p_full_name), clean_email, nullif(trim(p_phone_number), ''), 'staff', 'active')
  on conflict (id) do update set
    library_identifier = excluded.library_identifier,
    full_name          = excluded.full_name,
    email              = excluded.email,
    phone_number       = coalesce(excluded.phone_number, profile.phone_number),
    user_role          = 'staff',
    account_status     = 'active',
    deactivated_at     = null,
    faculty = null, programme = null, year_of_study = null;   -- student-only details

  select * into saved_profile from public.profiles where id = login_id;
  return jsonb_build_object('staff_id', saved_profile.library_identifier, 'full_name', saved_profile.full_name,
    'email', saved_profile.email, 'user_role', saved_profile.user_role, 'account_status', saved_profile.account_status);
end; $$;

-- =====================================================================
-- ACCOUNT HISTORY (History tab of My Profile and of Catalog → saved list)
-- =====================================================================

-- Profile changes and status changes are written to account_activity automatically
create or replace function public.log_profile_changes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  changed_fields text[] := array[]::text[];
  staff_id uuid := null;
begin
  -- a staff member changing someone else's profile is recorded as "by staff"
  if (select auth.uid()) is not null and (select auth.uid()) <> new.id and public.is_staff() then staff_id := (select auth.uid()); end if;

  if new.full_name is distinct from old.full_name then changed_fields := changed_fields || 'name'::text; end if;
  if new.phone_number is distinct from old.phone_number then changed_fields := changed_fields || 'phone number'::text; end if;
  if new.faculty is distinct from old.faculty then changed_fields := changed_fields || 'faculty'::text; end if;
  if new.programme is distinct from old.programme then changed_fields := changed_fields || 'programme'::text; end if;
  if new.year_of_study is distinct from old.year_of_study then changed_fields := changed_fields || 'year of study'::text; end if;
  if new.library_identifier is distinct from old.library_identifier then changed_fields := changed_fields || 'ID'::text; end if;
  if new.email is distinct from old.email then changed_fields := changed_fields || 'email'::text; end if;
  if new.user_role is distinct from old.user_role then changed_fields := changed_fields || 'role'::text; end if;
  if cardinality(changed_fields) > 0 then
    insert into public.account_activity (user_id, module, activity_type, activity_details, done_by_staff_id)
    values (new.id, 'profile', 'profile_updated', 'Changed: ' || array_to_string(changed_fields, ', '), staff_id);
  end if;

  if new.account_status is distinct from old.account_status then
    insert into public.account_activity (user_id, module, activity_type, activity_details, done_by_staff_id)
    values (new.id, 'profile',
      case when new.account_status = 'deactivated' then 'account_deactivated'
           when old.account_status = 'deactivated' and new.account_status = 'active' then 'account_reactivated'
           else 'status_changed' end,
      'Status: ' || old.account_status || ' → ' || new.account_status, staff_id);
  end if;
  return null;
end; $$;

drop trigger if exists log_profile_changes on public.profiles;
create trigger log_profile_changes
  after update on public.profiles
  for each row execute function public.log_profile_changes();

-- Saved List (wishlist_items): adding and removing a book is kept as history
create or replace function public.log_saved_list_changes()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  changed_row public.wishlist_items := case when tg_op = 'DELETE' then old else new end;
  book_title text;
begin
  -- skip when the whole account is being removed (its history goes with it)
  if not exists (select 1 from public.profiles where id = changed_row.user_id) then return null; end if;
  select title into book_title from public.books where id = changed_row.book_id;
  insert into public.account_activity (user_id, module, activity_type, activity_details)
  values (changed_row.user_id, 'catalog',
    case when tg_op = 'DELETE' then 'removed_from_list' else 'saved_to_list' end,
    coalesce(book_title, 'A book that is no longer in the catalog'));
  return null;
end; $$;

drop trigger if exists log_saved_list_changes on public.wishlist_items;
create trigger log_saved_list_changes
  after insert or delete on public.wishlist_items
  for each row execute function public.log_saved_list_changes();

-- The browser reports two events that only it can see: a successful sign-in and a password change
create or replace function public.record_my_activity(p_activity_type text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Please sign in again.'; end if;
  if p_activity_type not in ('signed_in', 'password_changed') then raise exception 'Unknown activity.'; end if;
  insert into public.account_activity (user_id, module, activity_type, activity_details)
  values ((select auth.uid()), 'profile', p_activity_type,
          case when p_activity_type = 'signed_in' then 'Signed in' else 'Password changed' end);
end; $$;

-- =====================================================================
-- M1 flowchart 1.4: Delete Account = SOFT DELETE (the account is deactivated, nothing is erased)
-- The login and every record (borrowings, fines, bookings, registrations, history) are kept,
-- so the account can be reactivated later with its history. Permanent erase: Supabase Dashboard only.
-- =====================================================================
create or replace function public.deactivate_account(p_user_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := (select auth.uid());
  target public.profiles;
  is_own_account boolean;
  unreturned_book_count integer;
  unpaid_fine_count integer;
  cancelled_by_text text;
begin
  if caller_id is null then raise exception 'Please sign in again.'; end if;
  select * into target from public.profiles where id = coalesce(p_user_id, caller_id) for update;
  if target.id is null then raise exception 'Account not found.'; end if;
  is_own_account := target.id = caller_id;

  -- Students may delete their own account. Staff path: "Is the staff authorized to delete this specific role?"
  -- (student accounts only, never their own)
  if is_own_account and target.user_role <> 'student' then raise exception 'Permission Denied'; end if;
  if not is_own_account and not (public.is_staff() and target.user_role = 'student') then raise exception 'Permission Denied'; end if;
  if target.account_status = 'deactivated' then raise exception 'This account is already deleted (deactivated).'; end if;

  -- Decision: Check unreturned books or unpaid fines?
  select count(*) into unreturned_book_count from public.borrowings where user_id = target.id and borrowing_status = 'borrowed';
  select count(*) into unpaid_fine_count from public.fines where user_id = target.id and fine_status = 'unpaid';
  if unreturned_book_count > 0 or unpaid_fine_count > 0 then
    raise exception 'Cannot delete: % unreturned book(s) and % unpaid fine(s).', unreturned_book_count, unpaid_fine_count;
  end if;

  -- Free what the account was holding for the future, so other students can use it (kept as cancelled history)
  cancelled_by_text := case when is_own_account then 'student' else 'staff' end;
  update public.book_items set item_status = 'available'
    where item_status = 'on_hold'
      and id in (select held_book_item_id from public.reservations where user_id = target.id and reservation_status = 'pending');
  update public.reservations set reservation_status = 'cancelled' where user_id = target.id and reservation_status = 'pending';
  update public.facility_bookings
    set booking_status = 'cancelled', cancellation_reason = 'Account deleted', cancelled_by = cancelled_by_text, cancelled_at = now()
    where user_id = target.id and booking_status = 'confirmed' and booking_end > now();
  update public.event_registrations
    set registration_status = 'cancelled', cancellation_reason = 'Account deleted', cancelled_at = now()
    where user_id = target.id and registration_status = 'registered'
      and event_id in (select id from public.events where event_start > now());

  -- Account deleted (soft): deactivated, can be reactivated later
  perform set_config('library.allow_status_change', 'on', true);
  update public.profiles set account_status = 'deactivated', deactivated_at = now() where id = target.id;
  return jsonb_build_object('user_id', target.id, 'full_name', target.full_name, 'account_status', 'deactivated');
end; $$;

-- Reactivate: the student themself (after signing in) or a staff member. Every old record is still there.
create or replace function public.reactivate_account(p_user_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := (select auth.uid());
  target public.profiles;
begin
  if caller_id is null then raise exception 'Please sign in again.'; end if;
  select * into target from public.profiles where id = coalesce(p_user_id, caller_id) for update;
  if target.id is null then raise exception 'Account not found.'; end if;
  if target.id <> caller_id and not public.is_staff() then raise exception 'Permission Denied'; end if;
  if target.account_status <> 'deactivated' then
    raise exception 'Only deleted (deactivated) accounts can be reactivated. This account is %.', target.account_status;
  end if;

  perform set_config('library.allow_status_change', 'on', true);
  update public.profiles set account_status = 'active', deactivated_at = null where id = target.id;
  return jsonb_build_object('user_id', target.id, 'full_name', target.full_name, 'account_status', 'active');
end; $$;

revoke execute on function public.add_staff_member(text, text, text, text) from public, anon, authenticated;
revoke execute on function public.log_profile_changes() from public, anon, authenticated;
revoke execute on function public.log_saved_list_changes() from public, anon, authenticated;
revoke execute on function public.record_my_activity(text) from public, anon;
grant  execute on function public.record_my_activity(text) to authenticated;
revoke execute on function public.deactivate_account(uuid) from public, anon;
grant  execute on function public.deactivate_account(uuid) to authenticated;
revoke execute on function public.reactivate_account(uuid) from public, anon;
grant  execute on function public.reactivate_account(uuid) to authenticated;

-- >>>>>>>>>> 03-row-level-security.sql <<<<<<<<<<
-- =====================================================================
-- Library Tracker System — 03: Row Level Security (RLS)
-- Students see and change only their own rows; staff see and manage everything.
-- Safe to re-run: it removes this app's policies first, then creates them again.
-- =====================================================================

do $$
declare
  table_name text;
  policy_record record;
begin
  foreach table_name in array array[
    'library_policies','account_activity','profiles','staff_attendance','books','book_items','wishlist_items','acquisition_requests','item_error_reports',
    'borrowings','reservations','fines','payment_requests','fine_reports','facilities','facility_bookings',
    'facility_maintenance_periods','user_notifications','events','event_registrations','event_feedback']
  loop
    execute format('alter table public.%I enable row level security', table_name);
    for policy_record in select policyname from pg_policies where schemaname = 'public' and tablename = table_name loop
      execute format('drop policy %I on public.%I', policy_record.policyname, table_name);
    end loop;
  end loop;
end $$;

-- ---------- Account activity (history): read only; rows are written by database triggers and functions ----------
create policy "Users read own activity, staff read all" on public.account_activity for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));

-- ---------- Library rules ----------
create policy "Anyone can read library policies" on public.library_policies for select to anon, authenticated using (true);
create policy "Staff update library policies" on public.library_policies for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- ---------- M1 Profiles (rows are created by the on_auth_user_created trigger, never by the browser) ----------
create policy "Users read own profile, staff read all" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_staff()));
create policy "Users update own profile, staff update all" on public.profiles for update to authenticated
  using (id = (select auth.uid()) or (select public.is_staff()))
  with check (id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff delete profiles" on public.profiles for delete to authenticated using ((select public.is_staff()));

-- ---------- M1 Staff attendance (rows are written by record_staff_clock_event) ----------
create policy "Staff read attendance" on public.staff_attendance for select to authenticated
  using ((select public.is_staff()));

-- ---------- M2 Catalog: public reading, staff manage ----------
create policy "Anyone can read books" on public.books for select to anon, authenticated using (true);
create policy "Staff insert books" on public.books for insert to authenticated with check ((select public.is_staff()));
create policy "Staff update books" on public.books for update to authenticated using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "Staff delete books" on public.books for delete to authenticated using ((select public.is_staff()));

create policy "Anyone can read book items" on public.book_items for select to anon, authenticated using (true);
create policy "Staff insert book items" on public.book_items for insert to authenticated with check ((select public.is_staff()));
create policy "Staff update book items" on public.book_items for update to authenticated using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "Staff delete book items" on public.book_items for delete to authenticated using ((select public.is_staff()));

create policy "Users manage own wishlist" on public.wishlist_items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Staff read wishlists" on public.wishlist_items for select to authenticated using ((select public.is_staff()));

create policy "Users read own requests, staff read all" on public.acquisition_requests for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Users create own requests" on public.acquisition_requests for insert to authenticated
  with check (user_id = (select auth.uid()) and request_status = 'pending' and staff_response is null);
create policy "Staff update requests" on public.acquisition_requests for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "Users delete own pending requests, staff delete any" on public.acquisition_requests for delete to authenticated
  using ((user_id = (select auth.uid()) and request_status = 'pending') or (select public.is_staff()));

create policy "Users read own reports, staff read all" on public.item_error_reports for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Users create own reports" on public.item_error_reports for insert to authenticated
  with check (user_id = (select auth.uid()) and report_status = 'open' and staff_response is null);
create policy "Staff update reports" on public.item_error_reports for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "Users delete own open reports, staff delete any" on public.item_error_reports for delete to authenticated
  using ((user_id = (select auth.uid()) and report_status = 'open') or (select public.is_staff()));

-- ---------- M3 Borrowing (student changes go through functions in 04) ----------
create policy "Users read own borrowings, staff read all" on public.borrowings for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff manage borrowings" on public.borrowings for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

create policy "Users read own reservations, staff read all" on public.reservations for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff manage reservations" on public.reservations for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- ---------- M4 Fines ----------
create policy "Users read own fines, staff read all" on public.fines for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff manage fines" on public.fines for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Payment requests: students create / edit / cancel their own ONLY through the functions in 04 (flowcharts 4.1, 4.3, 4.4 Student)
create policy "Users read own payment requests, staff read all" on public.payment_requests for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff manage payment requests" on public.payment_requests for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Fine reports (Report Issue on a fine): a student reports only their OWN fine, as Pending with no staff reply;
-- staff read all reports and set Resolved / Rejected with a reply
create policy "Users read own fine reports, staff read all" on public.fine_reports for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Users report own fines" on public.fine_reports for insert to authenticated
  with check (user_id = (select auth.uid()) and report_status = 'pending' and staff_response is null
              and exists (select 1 from public.fines where fines.id = fine_id and fines.user_id = (select auth.uid())));
create policy "Staff update fine reports" on public.fine_reports for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "Staff delete fine reports" on public.fine_reports for delete to authenticated
  using ((select public.is_staff()));

-- ---------- M5 Facilities ----------
create policy "Anyone can read facilities" on public.facilities for select to anon, authenticated using (true);
create policy "Staff manage facilities" on public.facilities for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Students book, move and cancel only through book_facility / update_facility_booking_time / cancel_facility_booking
create policy "Users read own bookings, staff read all" on public.facility_bookings for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff manage bookings" on public.facility_bookings for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Everyone signed in sees maintenance periods (they block timeslots); staff add them through create_maintenance_notice
create policy "Signed-in users read maintenance periods" on public.facility_maintenance_periods for select to authenticated using (true);
create policy "Staff manage maintenance periods" on public.facility_maintenance_periods for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Notifications are written by database functions; users read their own and mark them read with mark_my_notifications_read
create policy "Users read own notifications" on public.user_notifications for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------- M6 Events ----------
create policy "Anyone can read events" on public.events for select to anon, authenticated using (true);
create policy "Staff manage events" on public.events for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Students register / cancel only through register_for_event and cancel_event_registrations
create policy "Users read own registrations, staff read all" on public.event_registrations for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff manage registrations" on public.event_registrations for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Students send feedback only through send_event_feedback (flowchart 6.3 Student)
create policy "Users read own feedback, staff read all" on public.event_feedback for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff delete feedback" on public.event_feedback for delete to authenticated
  using ((select public.is_staff()));

-- >>>>>>>>>> 04-library-business-functions.sql <<<<<<<<<<
-- =====================================================================
-- Library Tracker System — 04: Business functions (called from the app with supabase.rpc)
-- Each function re-checks the user's role and the library rules, so they can't be bypassed.
-- Safe to re-run (create or replace).
-- =====================================================================

-- Library local date (campus is in Malaysia)
create or replace function public.library_today()
returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Kuala_Lumpur')::date;
$$;

-- ===== M4: Automatic overdue fine = days late × rate, capped per item =====
create or replace function public.calculate_overdue_fine(p_due_date date, p_returned_at timestamptz default now())
returns numeric language sql stable set search_path = '' as $$
  select least(
    greatest(0, (p_returned_at at time zone 'Asia/Kuala_Lumpur')::date - p_due_date) * policy.overdue_fine_per_day,
    policy.maximum_fine_per_item
  )
  from public.library_policies policy where policy.id = 1;
$$;

-- =====================================================================
-- MODULE 3 — Borrowing & Reservations (flowcharts 3.1 – 3.4)
-- =====================================================================

-- Old versions replaced by the flowchart-based functions below (safe to re-run)
drop function if exists public.assign_book_item_to_next_reservation(uuid);
drop function if exists public.return_book_item(text, boolean);
drop function if exists public.get_my_reservation_queue_positions();
drop function if exists public.checkout_book_item(text, text);
drop function if exists public.reserve_book(uuid);
drop function if exists public.cancel_reservation(uuid);
drop function if exists public.simulate_fine_payment(uuid, text);

-- Reservations that were not collected in time expire, and their copy becomes available again
create or replace function public.expire_uncollected_reservations()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  expired_reservation record;
  expired_count integer := 0;
begin
  for expired_reservation in
    select id, held_book_item_id from public.reservations
    where reservation_status = 'pending' and hold_expires_at < now()
    for update skip locked
  loop
    update public.reservations set reservation_status = 'expired' where id = expired_reservation.id;
    update public.book_items set item_status = 'available'
      where id = expired_reservation.held_book_item_id and item_status = 'on_hold';
    expired_count := expired_count + 1;
  end loop;
  return expired_count;
end; $$;

-- ===== Flowchart 3.1 Staff: Create Borrowing Record =====
-- Select Student → Select Book → Book Available? → Set Borrowing Date and Due Date
-- → Create Borrowing Record → Update Book Availability → Show Confirmation
create or replace function public.checkout_book_item(p_item_barcode text, p_student_identifier text, p_due_date date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  policy public.library_policies;
  student public.profiles;
  item public.book_items;
  student_reservation public.reservations;
  active_borrowing_count integer;
  borrowing_due_date date;
  new_borrowing public.borrowings;
begin
  if not public.is_staff() then raise exception 'Only staff can create borrowing records.'; end if;
  select * into policy from public.library_policies where id = 1;
  perform public.expire_uncollected_reservations();

  -- Select Student
  select * into student from public.profiles where library_identifier = upper(trim(p_student_identifier));
  if student.id is null or student.user_role <> 'student' then raise exception 'No student found with ID %.', upper(trim(p_student_identifier)); end if;
  if student.account_status <> 'active' then raise exception 'This student account is %.', student.account_status; end if;

  -- Select Book (one physical copy)
  select * into item from public.book_items where item_barcode = upper(trim(p_item_barcode)) for update;
  if item.id is null then raise exception 'No copy found with barcode %.', upper(trim(p_item_barcode)); end if;

  -- Decision: Book Available?  (a copy on hold counts as available only for the student who reserved it)
  select * into student_reservation from public.reservations
    where held_book_item_id = item.id and reservation_status = 'pending' and user_id = student.id;
  if not (item.item_status = 'available' or (item.item_status = 'on_hold' and student_reservation.id is not null)) then
    raise exception 'Book unavailable: copy % is %.', item.item_barcode, replace(item.item_status, '_', ' ');
  end if;

  -- Library rule: each student may borrow only a limited number of books at a time
  select count(*) into active_borrowing_count from public.borrowings where user_id = student.id and borrowing_status = 'borrowed';
  if active_borrowing_count >= policy.maximum_active_borrowings then
    raise exception '% already has % books borrowed (limit %).', student.full_name, active_borrowing_count, policy.maximum_active_borrowings;
  end if;

  -- Set Borrowing Date and Due Date (borrowing date = today; due date chosen by staff or the default loan period)
  borrowing_due_date := coalesce(p_due_date, public.library_today() + policy.loan_period_days);
  if borrowing_due_date <= public.library_today() then raise exception 'The due date must be after today.'; end if;

  -- Create Borrowing Record
  insert into public.borrowings (book_item_id, user_id, due_date, processed_by_staff_id)
  values (item.id, student.id, borrowing_due_date, (select auth.uid()))
  returning * into new_borrowing;

  -- Update Book Availability (and close the student's reservation for this copy, if any)
  update public.book_items set item_status = 'borrowed' where id = item.id;
  if student_reservation.id is not null then
    update public.reservations set reservation_status = 'fulfilled', borrowing_id = new_borrowing.id where id = student_reservation.id;
  end if;

  return jsonb_build_object('borrowing_id', new_borrowing.id, 'borrowed_at', new_borrowing.borrowed_at, 'due_date', new_borrowing.due_date,
    'student_name', student.full_name, 'item_barcode', item.item_barcode);
end; $$;

-- ===== Flowchart 3.3 Staff: Update Borrowing Status =====
-- Update Borrowing Status → Confirm Changes? → Save Borrowing Record → Book Returned?
--   Yes → Update Book Availability → Show Success Message      No → Show Success Message
create or replace function public.update_borrowing_status(p_borrowing_id uuid, p_new_borrowing_status text, p_new_due_date date default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  borrowing public.borrowings;
  overdue_fine_amount numeric := 0;
  days_late integer := 0;
begin
  if not public.is_staff() then raise exception 'Only staff can update borrowing records.'; end if;

  select * into borrowing from public.borrowings where id = p_borrowing_id for update;
  if borrowing.id is null then raise exception 'Borrowing record not found.'; end if;
  if borrowing.borrowing_status <> 'borrowed' then raise exception 'This record is already %, so it cannot be changed.', borrowing.borrowing_status; end if;
  if p_new_borrowing_status not in ('borrowed', 'returned', 'lost') then raise exception 'Choose Borrowed, Returned or Lost.'; end if;

  -- Save Borrowing Record
  if p_new_borrowing_status = 'borrowed' then
    if p_new_due_date is null or p_new_due_date <= (borrowing.borrowed_at at time zone 'Asia/Kuala_Lumpur')::date then
      raise exception 'The due date must be after the borrowing date.';
    end if;
    update public.borrowings set due_date = p_new_due_date where id = borrowing.id;
  elsif p_new_borrowing_status = 'returned' then
    update public.borrowings set borrowing_status = 'returned', returned_at = now() where id = borrowing.id;
  else
    -- Lost: the copy can no longer be lent out, so it is recorded as lost together with the record
    update public.borrowings set borrowing_status = 'lost' where id = borrowing.id;
    update public.book_items set item_status = 'lost' where id = borrowing.book_item_id;
  end if;

  -- Decision: Book Returned?
  if p_new_borrowing_status = 'returned' then
    -- Yes → Update Book Availability
    update public.book_items set item_status = 'available' where id = borrowing.book_item_id;

    -- Library rule: overdue fines are calculated automatically when a late book comes back
    days_late := greatest(0, public.library_today() - borrowing.due_date);
    overdue_fine_amount := public.calculate_overdue_fine(borrowing.due_date, now());
    if overdue_fine_amount > 0 then
      insert into public.fines (user_id, borrowing_id, fine_type, fine_amount, fine_reason, issued_by_staff_id)
      values (borrowing.user_id, borrowing.id, 'overdue', overdue_fine_amount, 'Returned ' || days_late || ' day(s) late', (select auth.uid()));
      perform public.update_outstanding_balance(borrowing.user_id);
    end if;
  end if;

  return jsonb_build_object('borrowing_status', p_new_borrowing_status, 'is_book_returned', p_new_borrowing_status = 'returned',
    'days_late', days_late, 'overdue_fine_amount', overdue_fine_amount);
end; $$;

-- Self-renewal (from the DFD, process 3.3): one renewal, only while the book is not overdue
create or replace function public.renew_borrowing(p_borrowing_id uuid)
returns date language plpgsql security definer set search_path = '' as $$
declare
  policy public.library_policies;
  borrowing public.borrowings;
  new_due_date date;
begin
  select * into policy from public.library_policies where id = 1;
  select * into borrowing from public.borrowings where id = p_borrowing_id for update;

  if borrowing.id is null or (borrowing.user_id <> (select auth.uid()) and not public.is_staff()) then
    raise exception 'Borrowing record not found.';
  end if;
  if borrowing.borrowing_status <> 'borrowed' then raise exception 'This book has already been returned.'; end if;
  if borrowing.due_date < public.library_today() then raise exception 'Overdue books cannot be renewed. Please return it at the counter.'; end if;
  if borrowing.renewal_count >= policy.maximum_renewals then raise exception 'You have used all % renewal(s) for this book.', policy.maximum_renewals; end if;

  new_due_date := borrowing.due_date + policy.renewal_extension_days;
  update public.borrowings set due_date = new_due_date, renewal_count = renewal_count + 1 where id = borrowing.id;
  return new_due_date;
end; $$;

-- ===== Flowchart 3.1 Student: Reserve a Book =====
-- Search and Select Book → Book Available? → Confirm Reservation → Create Reservation Record
-- → Update Book Availability → Display Reservation Status
create or replace function public.reserve_book(p_book_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  policy public.library_policies;
  current_user_id uuid := (select auth.uid());
  available_item public.book_items;
  new_reservation public.reservations;
begin
  if current_user_id is null then raise exception 'Please sign in first.'; end if;
  select * into policy from public.library_policies where id = 1;
  perform public.expire_uncollected_reservations();

  if not exists (select 1 from public.books where id = p_book_id and book_status = 'active') then raise exception 'Book not found.'; end if;
  -- Data integrity: one active reservation per student per book
  if exists (select 1 from public.reservations where book_id = p_book_id and user_id = current_user_id and reservation_status = 'pending') then
    raise exception 'You already have a pending reservation for this book.';
  end if;

  -- Decision: Book Available?  (take one copy that is on the shelf)
  select * into available_item from public.book_items
    where book_id = p_book_id and item_status = 'available'
    order by item_barcode limit 1 for update skip locked;
  if available_item.id is null then raise exception 'Book unavailable: no copy is on the shelf right now.'; end if;

  -- Create Reservation Record (status Pending until the student collects the book)
  insert into public.reservations (book_id, user_id, reservation_status, held_book_item_id, preferred_pickup_date, hold_expires_at)
  values (p_book_id, current_user_id, 'pending', available_item.id, public.library_today(), now() + make_interval(days => policy.reservation_hold_days))
  returning * into new_reservation;

  -- Update Book Availability (the copy is kept aside for this student)
  update public.book_items set item_status = 'on_hold' where id = available_item.id;

  return jsonb_build_object('reservation_id', new_reservation.id, 'reservation_status', new_reservation.reservation_status,
    'held_item_barcode', available_item.item_barcode, 'hold_expires_at', new_reservation.hold_expires_at);
end; $$;

-- ===== Flowchart 3.3 Student: Edit Reservation Details =====
-- Edit Reservation Details → Valid Changes? → Confirm Changes? → Update Reservation Record → Show Success Message
create or replace function public.update_reservation_details(p_reservation_id uuid, p_preferred_pickup_date date, p_reservation_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  reservation public.reservations;
  last_pickup_date date;
begin
  select * into reservation from public.reservations where id = p_reservation_id for update;
  if reservation.id is null or reservation.user_id <> (select auth.uid()) then raise exception 'Reservation not found.'; end if;

  -- Decision: Valid Changes?  (the browser checks the same rules first)
  if reservation.reservation_status <> 'pending' then raise exception 'Only pending reservations can be changed.'; end if;
  last_pickup_date := (reservation.hold_expires_at at time zone 'Asia/Kuala_Lumpur')::date;
  if p_preferred_pickup_date is null or p_preferred_pickup_date < public.library_today() or p_preferred_pickup_date > last_pickup_date then
    raise exception 'Choose a pickup date between today and %.', to_char(last_pickup_date, 'DD Mon YYYY');
  end if;
  if length(coalesce(p_reservation_note, '')) > 300 then raise exception 'The note can be at most 300 characters.'; end if;

  -- Update Reservation Record
  update public.reservations
    set preferred_pickup_date = p_preferred_pickup_date, reservation_note = nullif(trim(p_reservation_note), '')
    where id = reservation.id;
  return jsonb_build_object('reservation_id', reservation.id, 'preferred_pickup_date', p_preferred_pickup_date);
end; $$;

-- ===== Flowchart 3.4 Student: Cancel Reservation =====
-- Reservation Pending? No → Display Cancellation Not Allowed
--   Yes → Confirm Cancellation? → Cancel Reservation → Update Book Availability → Display Cancellation Status
create or replace function public.cancel_reservation(p_reservation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  reservation public.reservations;
begin
  select * into reservation from public.reservations where id = p_reservation_id for update;
  if reservation.id is null or reservation.user_id <> (select auth.uid()) then raise exception 'Reservation not found.'; end if;

  -- Decision: Reservation Pending?
  if reservation.reservation_status <> 'pending' then
    raise exception 'Cancellation not allowed: this reservation is already %.', reservation.reservation_status;
  end if;

  -- Cancel Reservation
  update public.reservations set reservation_status = 'cancelled' where id = reservation.id;
  -- Update Book Availability (the held copy goes back on the shelf)
  update public.book_items set item_status = 'available' where id = reservation.held_book_item_id and item_status = 'on_hold';

  return jsonb_build_object('reservation_id', reservation.id, 'reservation_status', 'cancelled');
end; $$;

-- ===== Flowchart 3.4 Staff: Delete Reservation Record =====
-- Confirm Deletion? → Delete Reservation Record → Update Book Availability → Show Success Message
create or replace function public.delete_reservation_record(p_reservation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  reservation public.reservations;
begin
  if not public.is_staff() then raise exception 'Only staff can delete reservation records.'; end if;
  select * into reservation from public.reservations where id = p_reservation_id for update;
  if reservation.id is null then raise exception 'Reservation not found.'; end if;

  -- Delete Reservation Record
  delete from public.reservations where id = reservation.id;
  -- Update Book Availability (only a copy still held for this reservation is released)
  if reservation.reservation_status = 'pending' then
    update public.book_items set item_status = 'available' where id = reservation.held_book_item_id and item_status = 'on_hold';
  end if;

  return jsonb_build_object('deleted_reservation_id', reservation.id);
end; $$;

-- =====================================================================
-- MODULE 4 — Fines & Payments (flowcharts 4.1 – 4.5)
-- =====================================================================

-- "Update Outstanding Balance": recalculates a student's total of unpaid fines and stores it on their profile
create or replace function public.update_outstanding_balance(p_user_id uuid)
returns numeric language plpgsql security definer set search_path = '' as $$
declare
  new_outstanding_balance numeric;
begin
  if p_user_id <> (select auth.uid()) and not public.is_staff() and (select auth.uid()) is not null then
    raise exception 'Permission denied.';
  end if;
  select coalesce(sum(fine_amount), 0) into new_outstanding_balance
    from public.fines where user_id = p_user_id and fine_status = 'unpaid';

  -- the protect_profile_columns trigger only lets this function change the balance
  perform set_config('library.allow_balance_change', 'on', true);
  update public.profiles set outstanding_fine_balance = new_outstanding_balance where id = p_user_id;
  perform set_config('library.allow_balance_change', 'off', true);
  return new_outstanding_balance;
end; $$;

-- ===== Flowchart 4.1 Staff: Create Fine Record =====
-- Select Student → Select Borrowing Record → Enter Penalty Details and Fine Amount → Valid Details?
-- → Create Fine Record → (Update Outstanding Balance is the next step, called by the page)
create or replace function public.create_fine_record(p_user_id uuid, p_borrowing_id uuid, p_fine_type text, p_fine_amount numeric, p_fine_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  new_fine_id uuid;
begin
  if not public.is_staff() then raise exception 'Only staff can create fines.'; end if;

  -- Decision: Valid Details?
  if not exists (select 1 from public.profiles where id = p_user_id and user_role = 'student') then raise exception 'Select a student.'; end if;
  if not exists (select 1 from public.borrowings where id = p_borrowing_id and user_id = p_user_id) then
    raise exception 'Select one of this student''s borrowing records.';
  end if;
  if p_fine_type not in ('overdue', 'damage', 'lost', 'other') then raise exception 'Choose a penalty type.'; end if;
  if p_fine_amount is null or p_fine_amount <= 0 or p_fine_amount > 10000 or p_fine_amount <> round(p_fine_amount, 2) then
    raise exception 'Enter a fine amount between 0.01 and 10000.00.';
  end if;
  if length(trim(coalesce(p_fine_reason, ''))) < 5 then raise exception 'Describe the penalty (at least 5 characters).'; end if;

  -- Create Fine Record
  insert into public.fines (user_id, borrowing_id, fine_type, fine_amount, fine_reason, issued_by_staff_id)
  values (p_user_id, p_borrowing_id, p_fine_type, p_fine_amount, trim(p_fine_reason), (select auth.uid()))
  returning id into new_fine_id;
  return new_fine_id;
end; $$;

-- ===== Flowchart 4.1 Student: Pay Fine (SIMULATED online payment — no real money moves) =====
-- Select Outstanding Fine → Choose Payment Method → Pay → (mock transaction reference is created here)
-- → Fine set to Paid → Outstanding balance updated → Display "Payment Complete" receipt
-- The payment is kept in payment_requests with status "approved", so staff reports and History show it.
create or replace function public.pay_fine(p_fine_id uuid, p_payment_method text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  fine public.fines;
  transaction_reference text;
  new_payment public.payment_requests;
  new_outstanding_balance numeric;
begin
  select * into fine from public.fines where id = p_fine_id for update;
  if fine.id is null or fine.user_id <> (select auth.uid()) then raise exception 'Fine not found.'; end if;
  if fine.fine_status <> 'unpaid' then raise exception 'This fine is already %.', fine.fine_status; end if;
  if p_payment_method not in ('online_banking', 'e_wallet', 'card') then raise exception 'Please choose a payment method.'; end if;

  -- Mock transaction reference, e.g. SIM-20261130-4F9A1C
  transaction_reference := 'SIM-' || to_char(now() at time zone 'Asia/Kuala_Lumpur', 'YYYYMMDD') || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 6));

  insert into public.payment_requests (fine_id, user_id, payment_amount, payment_method, payment_reference, payment_date, request_status, reviewed_at)
  values (fine.id, fine.user_id, fine.fine_amount, p_payment_method, transaction_reference, public.library_today(), 'approved', now())
  returning * into new_payment;

  update public.fines set fine_status = 'paid', paid_at = now() where id = fine.id;
  new_outstanding_balance := public.update_outstanding_balance(fine.user_id);

  return jsonb_build_object(
    'payment_id', new_payment.id, 'payment_reference', transaction_reference, 'payment_amount', fine.fine_amount,
    'payment_method', p_payment_method, 'paid_at', new_payment.created_at, 'fine_type', fine.fine_type,
    'fine_reason', fine.fine_reason, 'outstanding_balance', new_outstanding_balance);
end; $$;

-- ===== Flowchart 4.3 Staff: Edit Fine Amount or Payment Status =====
-- Valid Changes? → Update Fine Record → (Update Outstanding Balance is the next step, called by the page)
create or replace function public.update_fine_record(p_fine_id uuid, p_fine_amount numeric, p_fine_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  fine public.fines;
  pending_request public.payment_requests;
begin
  if not public.is_staff() then raise exception 'Only staff can edit fines.'; end if;
  select * into fine from public.fines where id = p_fine_id for update;
  if fine.id is null then raise exception 'Fine not found.'; end if;
  select * into pending_request from public.payment_requests where fine_id = fine.id and request_status = 'pending' for update;

  -- Decision: Valid Changes?
  if p_fine_amount is null or p_fine_amount <= 0 or p_fine_amount > 10000 or p_fine_amount <> round(p_fine_amount, 2) then
    raise exception 'Enter a fine amount between 0.01 and 10000.00.';
  end if;
  if p_fine_status not in ('unpaid', 'paid', 'waived') then raise exception 'Choose Unpaid, Paid or Waived.'; end if;
  if pending_request.id is not null and p_fine_amount <> fine.fine_amount then
    raise exception 'A payment request of RM % is pending for this fine. Approve or reject it (set the payment status) before changing the amount.', pending_request.payment_amount;
  end if;
  if p_fine_amount = fine.fine_amount and p_fine_status = fine.fine_status then raise exception 'Nothing was changed.'; end if;

  -- Update Fine Record
  update public.fines
    set fine_amount = p_fine_amount, fine_status = p_fine_status,
        paid_at = case when p_fine_status = 'paid' then coalesce(fine.paid_at, now()) else null end
    where id = fine.id;

  -- A pending payment request follows the new payment status: Paid → approved, Waived → rejected
  if pending_request.id is not null and p_fine_status in ('paid', 'waived') then
    update public.payment_requests
      set request_status = case when p_fine_status = 'paid' then 'approved' else 'rejected' end,
          reviewed_by_staff_id = (select auth.uid()), reviewed_at = now()
      where id = pending_request.id;
  end if;

  return jsonb_build_object('fine_id', fine.id, 'user_id', fine.user_id, 'fine_amount', p_fine_amount, 'fine_status', p_fine_status);
end; $$;

-- =====================================================================
-- MODULE 5 — Facility & Study Room Booking (flowcharts 5.1 – 5.5)
-- =====================================================================

-- Old versions replaced by the flowchart-based functions below (safe to re-run)
drop function if exists public.get_facility_schedule(date);
drop function if exists public.cancel_facility_booking(uuid);

-- ===== 5.2 / 5.5: Room timeslots for one day (times only, so students never see who booked) =====
-- slot_type: 'booking' or 'maintenance' (a period blocked by a maintenance notice)
create or replace function public.get_facility_schedule(p_booking_date date)
returns table (facility_id uuid, slot_start timestamptz, slot_end timestamptz, slot_type text, is_my_booking boolean)
language sql stable security definer set search_path = '' as $$
  select b.facility_id, b.booking_start, b.booking_end, 'booking', b.user_id = (select auth.uid())
  from public.facility_bookings b
  where b.booking_status = 'confirmed'
    and (b.booking_start at time zone 'Asia/Kuala_Lumpur')::date = p_booking_date
  union all
  select m.facility_id, m.maintenance_start, m.maintenance_end, 'maintenance', false
  from public.facility_maintenance_periods m
  where (m.maintenance_start at time zone 'Asia/Kuala_Lumpur')::date <= p_booking_date
    and (m.maintenance_end at time zone 'Asia/Kuala_Lumpur')::date >= p_booking_date;
$$;

-- ===== Shared check for booking and moving a booking: returns an error message, or null when the period is fine =====
-- Messages that start with "Room is already booked" mean the room is not available (the "No" branch in 5.1 Student).
create or replace function public.get_room_booking_error(p_facility_id uuid, p_booking_start timestamptz, p_booking_end timestamptz,
                                                         p_user_id uuid, p_ignore_booking_id uuid default null)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  policy public.library_policies;
  facility public.facilities;
  local_start timestamp := p_booking_start at time zone 'Asia/Kuala_Lumpur';
  local_end   timestamp := p_booking_end at time zone 'Asia/Kuala_Lumpur';
  requested_hours numeric;
  hours_already_booked numeric;
begin
  select * into policy from public.library_policies where id = 1;
  select * into facility from public.facilities where id = p_facility_id;

  if facility.id is null then return 'Room not found.'; end if;
  if not facility.is_bookable then return facility.facility_name || ' is walk-in only and cannot be booked.'; end if;
  if facility.facility_status <> 'available' then return facility.facility_name || ' is closed for ' || facility.facility_status || '.'; end if;
  if p_booking_start is null or p_booking_end is null or p_booking_end <= p_booking_start then return 'The end time must be after the start time.'; end if;
  if p_booking_start <= now() then return 'Please choose a time in the future.'; end if;
  if local_start::date > public.library_today() + 14 then return 'You can book up to 14 days ahead.'; end if;
  if local_start::date <> local_end::date then return 'A booking must start and end on the same day.'; end if;
  if extract(minute from local_start) <> 0 or extract(minute from local_end) <> 0 then return 'Bookings are made in whole-hour slots.'; end if;
  if extract(hour from local_start) < policy.library_opening_hour or extract(hour from local_end) > policy.library_closing_hour then
    return 'The library is open from ' || policy.library_opening_hour || ':00 to ' || policy.library_closing_hour || ':00.';
  end if;

  -- Daily limit per student (staff are not limited)
  requested_hours := extract(epoch from (p_booking_end - p_booking_start)) / 3600;
  select coalesce(sum(extract(epoch from (booking_end - booking_start)) / 3600), 0) into hours_already_booked
    from public.facility_bookings
    where user_id = p_user_id and booking_status = 'confirmed'
      and id is distinct from p_ignore_booking_id
      and (booking_start at time zone 'Asia/Kuala_Lumpur')::date = local_start::date;
  if not exists (select 1 from public.profiles where id = p_user_id and user_role = 'staff')
     and hours_already_booked + requested_hours > policy.maximum_booking_hours_per_day then
    return 'You can book up to ' || policy.maximum_booking_hours_per_day || ' hour(s) per day. You already have ' || round(hours_already_booked, 1)::float || ' hour(s) booked that day.';
  end if;

  -- Is Selected Room Still Available? (another booking or a maintenance period in the same time)
  if exists (select 1 from public.facility_bookings
             where facility_id = p_facility_id and booking_status = 'confirmed' and id is distinct from p_ignore_booking_id
               and tstzrange(booking_start, booking_end) && tstzrange(p_booking_start, p_booking_end)) then
    return 'Room is already booked at that time. Please choose another room or time.';
  end if;
  if exists (select 1 from public.facility_maintenance_periods
             where facility_id = p_facility_id and tstzrange(maintenance_start, maintenance_end) && tstzrange(p_booking_start, p_booking_end)) then
    return 'Room is already booked for maintenance at that time. Please choose another room or time.';
  end if;
  return null;
end; $$;

-- ===== Flowchart 5.1 Student: Create Booking =====
-- Is Selected Room Still Available? → Yes → Book Room → Update Booked Room to Facility & Study Room Database
create or replace function public.book_facility(p_facility_id uuid, p_booking_start timestamptz, p_booking_end timestamptz, p_booking_purpose text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := (select auth.uid());
  booking_error text;
  new_booking_id uuid;
begin
  if current_user_id is null then raise exception 'Please sign in first.'; end if;
  perform pg_advisory_xact_lock(hashtext('room-booking-' || current_user_id::text)); -- one booking at a time per user (daily limit)

  booking_error := public.get_room_booking_error(p_facility_id, p_booking_start, p_booking_end, current_user_id);
  if booking_error is not null then raise exception '%', booking_error; end if;

  begin
    insert into public.facility_bookings (facility_id, user_id, booking_start, booking_end, booking_purpose)
    values (p_facility_id, current_user_id, p_booking_start, p_booking_end, nullif(trim(p_booking_purpose), ''))
    returning id into new_booking_id;
  exception when exclusion_violation then
    raise exception 'Room is already booked at that time. Someone took the slot a moment ago.';
  end;
  return new_booking_id;
end; $$;

-- ===== Flowchart 5.3 Student: Edit Bookings Date & Time =====
-- Confirm Changes? Yes → Update Selected Period to Facility & Study Room Timeslots
create or replace function public.update_facility_booking_time(p_booking_id uuid, p_booking_start timestamptz, p_booking_end timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := (select auth.uid());
  booking public.facility_bookings;
  booking_error text;
begin
  select * into booking from public.facility_bookings where id = p_booking_id for update;
  if booking.id is null or booking.user_id <> current_user_id then raise exception 'Booking not found.'; end if;
  if booking.booking_status <> 'confirmed' then raise exception 'Only confirmed bookings can be changed.'; end if;
  if booking.booking_start <= now() then raise exception 'This booking has already started and cannot be changed.'; end if;
  if booking.booking_start = p_booking_start and booking.booking_end = p_booking_end then raise exception 'Nothing was changed.'; end if;

  booking_error := public.get_room_booking_error(booking.facility_id, p_booking_start, p_booking_end, current_user_id, booking.id);
  if booking_error is not null then raise exception '%', booking_error; end if;

  begin
    update public.facility_bookings set booking_start = p_booking_start, booking_end = p_booking_end where id = booking.id;
  exception when exclusion_violation then
    raise exception 'Room is already booked at that time. Someone took the slot a moment ago.';
  end;
  return jsonb_build_object('booking_id', booking.id, 'booking_start', p_booking_start, 'booking_end', p_booking_end);
end; $$;

-- ===== Flowchart 5.4 Student: Cancel Room Booking =====
-- Write reason of deletion → Confirm Cancel? Yes → Delete Selected Booking (taken off the timetable, kept as "cancelled")
create or replace function public.cancel_facility_booking(p_booking_id uuid, p_cancellation_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  booking public.facility_bookings;
begin
  if length(trim(coalesce(p_cancellation_reason, ''))) < 3 then raise exception 'Please write the reason for cancelling.'; end if;
  select * into booking from public.facility_bookings where id = p_booking_id for update;
  if booking.id is null or booking.user_id <> (select auth.uid()) then raise exception 'Booking not found.'; end if;
  if booking.booking_status <> 'confirmed' then raise exception 'This booking is already %.', booking.booking_status; end if;
  if booking.booking_start <= now() then raise exception 'This booking has already started and cannot be cancelled.'; end if;

  update public.facility_bookings
    set booking_status = 'cancelled', cancellation_reason = trim(p_cancellation_reason), cancelled_by = 'student', cancelled_at = now()
    where id = booking.id;
  return jsonb_build_object('booking_id', booking.id, 'booking_status', 'cancelled');
end; $$;

-- ===== Flowchart 5.4 Staff: Delete Room Booking =====
-- Confirm Delete? Yes → Delete Selected Booking → Inform Students with Selected Booking
create or replace function public.delete_facility_booking(p_booking_id uuid, p_deletion_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  booking public.facility_bookings;
  room_name text;
begin
  if not public.is_staff() then raise exception 'Only staff can delete room bookings.'; end if;
  if length(trim(coalesce(p_deletion_reason, ''))) < 3 then raise exception 'Please write the reason for deleting this booking.'; end if;
  select * into booking from public.facility_bookings where id = p_booking_id for update;
  if booking.id is null then raise exception 'Booking not found.'; end if;
  if booking.booking_status <> 'confirmed' then raise exception 'This booking is already %.', booking.booking_status; end if;
  select facility_name into room_name from public.facilities where id = booking.facility_id;

  -- Delete Selected Booking
  update public.facility_bookings
    set booking_status = 'cancelled', cancellation_reason = trim(p_deletion_reason), cancelled_by = 'staff', cancelled_at = now()
    where id = booking.id;

  -- Inform Students with Selected Booking
  insert into public.user_notifications (user_id, notification_title, notification_message)
  values (booking.user_id, 'Room booking cancelled by the library',
          room_name || ', ' || to_char(booking.booking_start at time zone 'Asia/Kuala_Lumpur', 'DD Mon YYYY HH24:MI') || '–'
          || to_char(booking.booking_end at time zone 'Asia/Kuala_Lumpur', 'HH24:MI') || '. Reason: ' || trim(p_deletion_reason));

  return jsonb_build_object('booking_id', booking.id, 'is_student_informed', true);
end; $$;

-- ===== Flowchart 5.1 Staff: "Check Facilities & Study Room Database" → "Is Room Name and Location new and unused?" =====
create or replace function public.check_room_name_and_location(p_facility_name text, p_floor_level integer, p_facility_location text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  return jsonb_build_object(
    'is_name_used', exists (select 1 from public.facilities where lower(facility_name) = lower(trim(p_facility_name))),
    'is_location_used', exists (select 1 from public.facilities
                                where floor_level = p_floor_level and lower(facility_location) = lower(trim(p_facility_location))));
end; $$;

-- ===== Flowchart 5.1 Staff: Create New Room → Update New Room Facility ID → Update New Room to the database =====
create sequence if not exists public.facility_code_number_sequence;
create or replace function public.create_facility_room(p_facility_name text, p_facility_type text, p_capacity integer,
                                                       p_equipment text, p_floor_level integer, p_facility_location text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  name_and_location jsonb;
  rooms_on_floor integer;
  new_facility_id uuid;
  new_facility_code text;
begin
  if not public.is_staff() then raise exception 'Only staff can add rooms.'; end if;

  -- All Details Valid? (checked again here so the rule can't be skipped)
  if length(trim(coalesce(p_facility_name, ''))) < 3 then raise exception 'Validation error: the room name needs at least 3 characters.'; end if;
  if p_facility_type not in ('study_room', 'discussion_room', 'computer_lab', 'quiet_zone', 'event_hall') then raise exception 'Validation error: choose a room type.'; end if;
  if p_capacity is null or p_capacity < 1 or p_capacity > 200 then raise exception 'Validation error: capacity must be between 1 and 200.'; end if;
  if length(trim(coalesce(p_equipment, ''))) < 3 then raise exception 'Validation error: list the equipment in the room.'; end if;
  if p_floor_level is null or p_floor_level not between 1 and 3 then raise exception 'Validation error: the level must be 1, 2 or 3.'; end if;
  if length(trim(coalesce(p_facility_location, ''))) < 3 then raise exception 'Validation error: describe where the room is.'; end if;

  -- Is Room Name and Location new and unused?
  name_and_location := public.check_room_name_and_location(p_facility_name, p_floor_level, p_facility_location);
  if (name_and_location ->> 'is_name_used')::boolean then raise exception 'Room duplication error: a room named "%" already exists.', trim(p_facility_name); end if;
  if (name_and_location ->> 'is_location_used')::boolean then raise exception 'Room duplication error: level % already has a room at "%".', p_floor_level, trim(p_facility_location); end if;

  -- Create New Room (placed in the next free box along the top of the floor map; staff can move it later)
  select count(*) into rooms_on_floor from public.facilities where floor_level = p_floor_level;
  insert into public.facilities (facility_name, facility_type, capacity, amenities, floor_level, facility_location,
                                 is_bookable, map_position_left, map_position_top, map_width, map_height)
  values (trim(p_facility_name), p_facility_type, p_capacity, trim(p_equipment), p_floor_level, trim(p_facility_location),
          p_facility_type in ('study_room', 'discussion_room'), 2 + (rooms_on_floor % 5) * 19.5, 4, 18, 26)
  returning id into new_facility_id;

  -- Update New Room Facility ID
  new_facility_code := 'FAC-' || lpad(nextval('public.facility_code_number_sequence')::text, 4, '0');
  update public.facilities set facility_code = new_facility_code where id = new_facility_id;

  return jsonb_build_object('facility_id', new_facility_id, 'facility_code', new_facility_code);
end; $$;

-- ===== Flowchart 5.3 Staff: Maintenance Notice for Students =====
-- Issues = Others? → Write other Issues → Check database → Did selected period bump any bookings?
--   Yes → Auto Inform students with bumped bookings → Update Selected Period to Facility & Study Room Timeslots
create or replace function public.create_maintenance_notice(p_facility_id uuid, p_maintenance_start timestamptz, p_maintenance_end timestamptz,
                                                            p_maintenance_issue text, p_other_issue_details text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  facility public.facilities;
  issue_text text;
  bumped_booking record;
  bumped_booking_count integer := 0;
  new_maintenance_id uuid;
begin
  if not public.is_staff() then raise exception 'Only staff can post maintenance notices.'; end if;
  select * into facility from public.facilities where id = p_facility_id;
  if facility.id is null then raise exception 'Room not found.'; end if;
  if p_maintenance_start is null or p_maintenance_end is null or p_maintenance_end <= p_maintenance_start then
    raise exception 'The end time must be after the start time.';
  end if;
  if p_maintenance_end <= now() then raise exception 'The maintenance period has already passed.'; end if;
  if p_maintenance_issue not in ('air_conditioning', 'electrical_and_lighting', 'projector_or_screen', 'furniture', 'cleaning', 'others') then
    raise exception 'Choose an issue.';
  end if;

  -- Issues = Others? Yes → the written issue is required
  if p_maintenance_issue = 'others' then
    if length(trim(coalesce(p_other_issue_details, ''))) < 5 then raise exception 'Please describe the other issue (at least 5 characters).'; end if;
    issue_text := trim(p_other_issue_details);
  else
    issue_text := initcap(replace(p_maintenance_issue, '_', ' '));
  end if;

  -- Check Facilities & Study Room Database → Did selected period bump any bookings?
  for bumped_booking in
    select id, user_id, booking_start, booking_end from public.facility_bookings
    where facility_id = p_facility_id and booking_status = 'confirmed'
      and tstzrange(booking_start, booking_end) && tstzrange(p_maintenance_start, p_maintenance_end)
    for update
  loop
    update public.facility_bookings
      set booking_status = 'cancelled', cancelled_by = 'maintenance', cancelled_at = now(),
          cancellation_reason = 'Maintenance: ' || issue_text
      where id = bumped_booking.id;
    -- Yes → Auto Inform students with bumped bookings
    insert into public.user_notifications (user_id, notification_title, notification_message)
    values (bumped_booking.user_id, 'Room booking cancelled for maintenance',
            facility.facility_name || ', ' || to_char(bumped_booking.booking_start at time zone 'Asia/Kuala_Lumpur', 'DD Mon YYYY HH24:MI') || '–'
            || to_char(bumped_booking.booking_end at time zone 'Asia/Kuala_Lumpur', 'HH24:MI') || '. Issue: ' || issue_text || '. Please book another room.');
    bumped_booking_count := bumped_booking_count + 1;
  end loop;

  -- Update Selected Period to Facility & Study Room Timeslots
  insert into public.facility_maintenance_periods (facility_id, maintenance_start, maintenance_end, maintenance_issue, other_issue_details, created_by_staff_id)
  values (p_facility_id, p_maintenance_start, p_maintenance_end, p_maintenance_issue,
          case when p_maintenance_issue = 'others' then trim(p_other_issue_details) end, (select auth.uid()))
  returning id into new_maintenance_id;

  return jsonb_build_object('maintenance_id', new_maintenance_id, 'bumped_booking_count', bumped_booking_count, 'issue_text', issue_text);
end; $$;

-- Students mark their notifications as read (dashboard)
create or replace function public.mark_my_notifications_read()
returns integer language plpgsql security definer set search_path = '' as $$
declare updated_count integer;
begin
  update public.user_notifications set is_read = true where user_id = (select auth.uid()) and not is_read;
  get diagnostics updated_count = row_count;
  return updated_count;
end; $$;

-- =====================================================================
-- MODULE 6 — Events & Workshops (flowcharts 6.1 – 6.4)
-- =====================================================================

drop function if exists public.cancel_event_registration(uuid);

-- ===== Registration counts per event (public, no names) =====
create or replace function public.get_event_registration_counts()
returns table (event_id uuid, registered_count bigint)
language sql stable security definer set search_path = '' as $$
  select event_id, count(*) from public.event_registrations
  where registration_status = 'registered' group by event_id;
$$;

-- ===== 6.1 Staff / 6.3 Staff: "All Details Valid?" — returns an error message, or null when valid =====
create or replace function public.get_event_details_error(p_event_title text, p_event_speaker text, p_event_description text,
                                                          p_event_capacity integer, p_event_start timestamptz, p_event_end timestamptz,
                                                          p_existing_event_id uuid default null)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  registered_count integer := 0;
  existing_event public.events;
begin
  if length(trim(coalesce(p_event_title, ''))) < 5 then return 'The event title needs at least 5 characters.'; end if;
  if length(trim(coalesce(p_event_speaker, ''))) < 3 then return 'Enter the speaker''s name.'; end if;
  if length(trim(coalesce(p_event_description, ''))) < 20 then return 'The description needs at least 20 characters.'; end if;
  if p_event_capacity is null or p_event_capacity < 1 or p_event_capacity > 1000 then return 'Capacity must be between 1 and 1000.'; end if;
  if p_event_start is null or p_event_end is null then return 'Enter the date and time.'; end if;
  if p_event_end <= p_event_start then return 'The event must end after it starts.'; end if;
  if (p_event_start at time zone 'Asia/Kuala_Lumpur')::date <> (p_event_end at time zone 'Asia/Kuala_Lumpur')::date then
    return 'The event must start and end on the same day.';
  end if;

  if p_existing_event_id is null then
    if p_event_start <= now() then return 'The event must start in the future.'; end if;
  else
    select * into existing_event from public.events where id = p_existing_event_id;
    -- a new start time must be in the future; an unchanged one may already be past
    if p_event_start <> existing_event.event_start and p_event_start <= now() then return 'The new start time must be in the future.'; end if;
    select count(*) into registered_count from public.event_registrations where event_id = p_existing_event_id and registration_status = 'registered';
    if p_event_capacity < registered_count then
      return 'Capacity cannot be lower than the ' || registered_count || ' student(s) already registered.';
    end if;
  end if;
  return null;
end; $$;

-- ===== Flowchart 6.1 Staff: Host Event =====
-- Create New Event → Update New Event ID → Update New Event to Event & Registrations Database
create sequence if not exists public.event_code_number_sequence;
create or replace function public.create_event(p_event_title text, p_event_speaker text, p_event_description text, p_event_capacity integer,
                                               p_event_start timestamptz, p_event_end timestamptz,
                                               p_event_category text default 'workshop', p_event_venue text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  details_error text;
  new_event_id uuid;
  new_event_code text;
begin
  if not public.is_staff() then raise exception 'Only staff can host events.'; end if;
  details_error := public.get_event_details_error(p_event_title, p_event_speaker, p_event_description, p_event_capacity, p_event_start, p_event_end);
  if details_error is not null then raise exception 'Validation error: %', details_error; end if;

  -- Create New Event
  insert into public.events (event_title, event_speaker, event_description, event_capacity, event_start, event_end,
                             event_category, event_venue, created_by_staff_id)
  values (trim(p_event_title), trim(p_event_speaker), trim(p_event_description), p_event_capacity, p_event_start, p_event_end,
          coalesce(nullif(p_event_category, ''), 'workshop'), nullif(trim(coalesce(p_event_venue, '')), ''), (select auth.uid()))
  returning id into new_event_id;

  -- Update New Event ID
  new_event_code := 'EVT-' || lpad(nextval('public.event_code_number_sequence')::text, 4, '0');
  update public.events set event_code = new_event_code where id = new_event_id;

  return jsonb_build_object('event_id', new_event_id, 'event_code', new_event_code);
end; $$;

-- ===== Flowchart 6.3 Staff: Edit Event Details → Confirm Changes? Yes → Update Event Details =====
create or replace function public.update_event_details(p_event_id uuid, p_event_title text, p_event_speaker text, p_event_description text,
                                                       p_event_capacity integer, p_event_start timestamptz, p_event_end timestamptz,
                                                       p_event_category text, p_event_venue text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  event_record public.events;
  details_error text;
begin
  if not public.is_staff() then raise exception 'Only staff can edit events.'; end if;
  select * into event_record from public.events where id = p_event_id for update;
  if event_record.id is null then raise exception 'Event not found.'; end if;
  if event_record.event_status = 'cancelled' then raise exception 'A cancelled event cannot be edited.'; end if;

  details_error := public.get_event_details_error(p_event_title, p_event_speaker, p_event_description, p_event_capacity,
                                                  p_event_start, p_event_end, p_event_id);
  if details_error is not null then raise exception 'Validation error: %', details_error; end if;

  update public.events set
    event_title = trim(p_event_title), event_speaker = trim(p_event_speaker), event_description = trim(p_event_description),
    event_capacity = p_event_capacity, event_start = p_event_start, event_end = p_event_end,
    event_category = coalesce(nullif(p_event_category, ''), event_record.event_category),
    event_venue = nullif(trim(coalesce(p_event_venue, '')), '')
  where id = p_event_id;
  return jsonb_build_object('event_id', p_event_id, 'event_code', event_record.event_code);
end; $$;

-- ===== Flowchart 6.4 Staff: Cancel Event =====
-- Write reason of Cancellation → Confirm Cancel? Yes → Delete Selected Event (taken off the schedule, kept as "cancelled"
-- with the reason so registered students can still see what happened)
create or replace function public.cancel_event(p_event_id uuid, p_cancellation_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  event_record public.events;
  registered_count integer;
begin
  if not public.is_staff() then raise exception 'Only staff can cancel events.'; end if;
  if length(trim(coalesce(p_cancellation_reason, ''))) < 5 then raise exception 'Please write the reason for cancelling (at least 5 characters).'; end if;
  select * into event_record from public.events where id = p_event_id for update;
  if event_record.id is null then raise exception 'Event not found.'; end if;
  if event_record.event_status <> 'scheduled' then raise exception 'This event is already %.', event_record.event_status; end if;

  update public.events set event_status = 'cancelled', cancellation_reason = trim(p_cancellation_reason), cancelled_at = now()
  where id = p_event_id;
  select count(*) into registered_count from public.event_registrations where event_id = p_event_id and registration_status = 'registered';
  return jsonb_build_object('event_id', p_event_id, 'registered_count', registered_count);
end; $$;

-- ===== Flowchart 6.1 Student: Register for Event =====
-- Is Event Capacity Still Available? No → "Event capacity is full"; Yes → Register for Event → Update database
create or replace function public.register_for_event(p_event_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  event_record public.events;
  current_user_id uuid := (select auth.uid());
  registered_count integer;
begin
  if current_user_id is null then raise exception 'Please sign in first.'; end if;
  select * into event_record from public.events where id = p_event_id for update; -- lock so two people can't take the last seat
  if event_record.id is null then raise exception 'Event not found.'; end if;
  if event_record.event_status <> 'scheduled' then raise exception 'This event is %.', event_record.event_status; end if;
  if event_record.event_start <= now() then raise exception 'Registration has closed because the event has started.'; end if;
  if exists (select 1 from public.event_registrations where event_id = p_event_id and user_id = current_user_id and registration_status = 'registered') then
    raise exception 'You are already registered for this event.';
  end if;

  select count(*) into registered_count from public.event_registrations where event_id = p_event_id and registration_status = 'registered';
  if registered_count >= event_record.event_capacity then raise exception 'Event capacity is full.'; end if;

  insert into public.event_registrations (event_id, user_id) values (p_event_id, current_user_id)
  on conflict (event_id, user_id) do update
    set registration_status = 'registered', registered_at = now(), has_attended = false, attended_at = null,
        cancellation_reason = null, cancelled_at = null;
end; $$;

-- ===== Flowchart 6.4 Student: Cancel Registrations =====
-- Select Registered Events → Write reason of Cancellation → Confirm Cancel? Yes → Cancel Selected Registrations
create or replace function public.cancel_event_registrations(p_event_ids uuid[], p_cancellation_reason text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  cancelled_count integer;
begin
  if coalesce(array_length(p_event_ids, 1), 0) = 0 then raise exception 'Select at least one registered event.'; end if;
  if length(trim(coalesce(p_cancellation_reason, ''))) < 3 then raise exception 'Please write the reason for cancelling.'; end if;

  update public.event_registrations r
    set registration_status = 'cancelled', cancellation_reason = trim(p_cancellation_reason), cancelled_at = now()
    from public.events e
    where e.id = r.event_id and r.event_id = any (p_event_ids)
      and r.user_id = (select auth.uid()) and r.registration_status = 'registered' and e.event_start > now();
  get diagnostics cancelled_count = row_count;
  if cancelled_count = 0 then raise exception 'None of the selected registrations can be cancelled (already cancelled or the event has started).'; end if;
  return cancelled_count;
end; $$;

-- ===== Flowchart 6.3 Student: Event Feedback =====
-- Select Registered or Participated Events → Write Feedbacks → All Details Valid? Yes → Send Feedback to Staff
create or replace function public.send_event_feedback(p_event_id uuid, p_feedback_rating integer, p_feedback_comment text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := (select auth.uid());
  event_record public.events;
begin
  select * into event_record from public.events where id = p_event_id;
  if event_record.id is null then raise exception 'Event not found.'; end if;
  if not exists (select 1 from public.event_registrations
                 where event_id = p_event_id and user_id = current_user_id
                   and (registration_status = 'registered' or has_attended)) then
    raise exception 'You can only give feedback on events you registered for or took part in.';
  end if;
  if event_record.event_end > now() then raise exception 'Feedback opens after the event has ended.'; end if;
  if p_feedback_rating is null or p_feedback_rating not between 1 and 5 then raise exception 'Validation error: choose a rating from 1 to 5 stars.'; end if;
  if length(trim(coalesce(p_feedback_comment, ''))) < 10 or length(trim(p_feedback_comment)) > 1000 then
    raise exception 'Validation error: the feedback must be between 10 and 1000 characters.';
  end if;

  -- Send Feedback to Staff (one feedback per event; sending again replaces it)
  insert into public.event_feedback (event_id, user_id, feedback_rating, feedback_comment)
  values (p_event_id, current_user_id, p_feedback_rating, trim(p_feedback_comment))
  on conflict (event_id, user_id) do update
    set feedback_rating = excluded.feedback_rating, feedback_comment = excluded.feedback_comment, created_at = now();
  return jsonb_build_object('event_id', p_event_id, 'is_sent', true);
end; $$;

-- ===== Staff: check-in by Student ID / QR scan (kept from the DFD; registered students only) =====
create or replace function public.mark_event_attendance(p_event_id uuid, p_library_identifier text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  attendee public.profiles;
  registration public.event_registrations;
begin
  if not public.is_staff() then raise exception 'Only staff can mark attendance.'; end if;
  select * into attendee from public.profiles where library_identifier = upper(trim(p_library_identifier));
  if attendee.id is null then raise exception 'No user found with ID %.', upper(trim(p_library_identifier)); end if;
  select * into registration from public.event_registrations where event_id = p_event_id and user_id = attendee.id;
  if registration.id is null or registration.registration_status <> 'registered' then
    raise exception '% is not registered for this event.', attendee.full_name;
  end if;
  if registration.has_attended then raise exception '% is already checked in.', attendee.full_name; end if;
  update public.event_registrations set has_attended = true, attended_at = now() where id = registration.id;
  return attendee.full_name;
end; $$;

-- ===== M1: account deletion is done by the Edge Function "delete-user-account" (flowchart 1.4) =====
drop function if exists public.archive_my_account();

-- ===== M1 flowchart 1.4: "Check unreturned books or unpaid fines?" =====
-- Used before deleting an account (student deleting self, staff deleting a student). Self or staff only.
create or replace function public.check_unreturned_books_or_unpaid_fines(p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  unreturned_book_count integer;
  unpaid_fine_count integer;
  unpaid_fine_total numeric;
begin
  if p_user_id <> (select auth.uid()) and not public.is_staff() then raise exception 'Permission Denied'; end if;
  select count(*) into unreturned_book_count from public.borrowings where user_id = p_user_id and borrowing_status = 'borrowed';
  select count(*), coalesce(sum(fine_amount), 0) into unpaid_fine_count, unpaid_fine_total
    from public.fines where user_id = p_user_id and fine_status = 'unpaid';
  return jsonb_build_object(
    'unreturned_book_count', unreturned_book_count,
    'unpaid_fine_count', unpaid_fine_count,
    'unpaid_fine_total', unpaid_fine_total,
    'has_unreturned_books_or_unpaid_fines', unreturned_book_count > 0 or unpaid_fine_count > 0);
end; $$;

-- ===== M1 flowchart 1.5: Digital Library Card =====
-- "Retrieve User Profile and Unique User Identifier" → "Existing QR Card Available?"
--   Yes → "Retrieve Existing QR Card"
--   No  → "Generate Unique Scannable QR Code" → "Associate QR Code with User Profile"
create or replace function public.get_or_create_library_card_code()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  current_user_id uuid := (select auth.uid());
  existing_library_card_code text;
  new_library_card_code text;
begin
  if current_user_id is null then raise exception 'Please sign in first.'; end if;

  -- Step: Retrieve User Profile and Unique User Identifier
  select library_card_code into existing_library_card_code from public.profiles where id = current_user_id;
  if not found then raise exception 'Profile not found.'; end if;

  -- Decision: Existing QR Card Available?
  if existing_library_card_code is not null then
    -- Yes → Retrieve Existing QR Card
    return jsonb_build_object('library_card_code', existing_library_card_code, 'was_generated', false);
  end if;

  -- No → Generate Unique Scannable QR Code (random, unguessable, unique)
  loop
    new_library_card_code := 'LC-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));
    exit when not exists (select 1 from public.profiles where library_card_code = new_library_card_code);
  end loop;

  -- Associate QR Code with User Profile (flag lets the protect_profile_columns trigger accept this one change)
  perform set_config('library.allow_card_code_change', 'on', true);
  update public.profiles set library_card_code = new_library_card_code where id = current_user_id;
  perform set_config('library.allow_card_code_change', 'off', true);

  return jsonb_build_object('library_card_code', new_library_card_code, 'was_generated', true);
end; $$;

-- ===== M1 flowchart 1.5 (Staff): Decision "Clock-in?" =====
--   Yes (not clocked in yet) → "Update start time" → "Display clock-in time"
--   No  (already clocked in) → "Update end time"   → "Display clock-out time"
create or replace function public.record_staff_clock_event()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  open_session public.staff_attendance;
begin
  if not public.is_staff() then raise exception 'Only staff can clock in or out.'; end if;

  select * into open_session from public.staff_attendance
    where staff_id = (select auth.uid()) and end_time is null for update;

  if open_session.id is null then
    -- Clock-in? Yes → Update start time
    insert into public.staff_attendance (staff_id) values ((select auth.uid())) returning * into open_session;
    return jsonb_build_object('clock_action', 'clock_in', 'start_time', open_session.start_time, 'end_time', null);
  else
    -- Clock-in? No → Update end time (clock-out)
    update public.staff_attendance set end_time = now() where id = open_session.id returning * into open_session;
    return jsonb_build_object('clock_action', 'clock_out', 'start_time', open_session.start_time, 'end_time', open_session.end_time);
  end if;
end; $$;

-- ===== M2 flowchart 2.4 (Staff): Decision "Item have active borrowings or reservations?" =====
create or replace function public.check_active_borrowings_or_reservations(p_book_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  active_borrowing_count integer;
  active_reservation_count integer;
begin
  if not public.is_staff() then raise exception 'Only staff can archive records.'; end if;
  select count(*) into active_borrowing_count
    from public.borrowings b join public.book_items i on i.id = b.book_item_id
    where i.book_id = p_book_id and b.borrowing_status = 'borrowed';
  select count(*) into active_reservation_count
    from public.reservations where book_id = p_book_id and reservation_status = 'pending';
  return jsonb_build_object(
    'active_borrowing_count', active_borrowing_count,
    'active_reservation_count', active_reservation_count,
    'has_active_borrowings_or_reservations', active_borrowing_count > 0 or active_reservation_count > 0);
end; $$;

-- ===== M2 flowchart 2.4 (Staff): after "Click Confirm" → "Update item status" =====
-- Re-checks the decision inside the same transaction so nothing can be borrowed in between.
create or replace function public.archive_book_record(p_book_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  activity_check jsonb;
begin
  if not public.is_staff() then raise exception 'Only staff can archive records.'; end if;
  perform 1 from public.books where id = p_book_id for update;
  if not found then raise exception 'Book not found.'; end if;

  activity_check := public.check_active_borrowings_or_reservations(p_book_id);
  if (activity_check->>'has_active_borrowings_or_reservations')::boolean then
    raise exception 'Unable to archive: this item has active borrowings or reservations.';
  end if;

  update public.books set book_status = 'archived' where id = p_book_id;
  update public.book_items set item_status = 'archived' where book_id = p_book_id and item_status in ('available', 'damaged');
  return jsonb_build_object('archived', true);
end; $$;

-- ===== Archived History → "Unarchive / Restore" (staff) =====
-- The title goes back into the catalog and its archived copies go back on the shelf as "available".
-- (Copies that should stay damaged can be changed afterwards under Copies.)
create or replace function public.restore_book_record(p_book_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  restored_copy_count integer;
begin
  if not public.is_staff() then raise exception 'Only staff can restore records.'; end if;
  update public.books set book_status = 'active' where id = p_book_id and book_status = 'archived';
  if not found then raise exception 'This book is not archived (it may have been restored already).'; end if;

  update public.book_items set item_status = 'available' where book_id = p_book_id and item_status = 'archived';
  get diagnostics restored_copy_count = row_count;
  return jsonb_build_object('restored', true, 'restored_copy_count', restored_copy_count);
end; $$;

-- ===== Staff dashboard numbers in one call =====
create or replace function public.get_staff_dashboard_statistics()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_staff() then raise exception 'Staff only.'; end if;
  return jsonb_build_object(
    'total_titles',            (select count(*) from public.books where book_status = 'active'),
    'total_copies',            (select count(*) from public.book_items where item_status <> 'archived'),
    'copies_available',        (select count(*) from public.book_items where item_status = 'available'),
    'active_borrowings',       (select count(*) from public.borrowings where borrowing_status = 'borrowed'),
    'overdue_borrowings',      (select count(*) from public.borrowings where borrowing_status = 'borrowed' and due_date < public.library_today()),
    'pending_reservations',    (select count(*) from public.reservations where reservation_status = 'pending'),
    'pending_payment_requests', (select count(*) from public.payment_requests where request_status = 'pending'),
    'unpaid_fines_total',      (select coalesce(sum(fine_amount), 0) from public.fines where fine_status = 'unpaid'),
    'fines_collected_total',   (select coalesce(sum(fine_amount), 0) from public.fines where fine_status = 'paid'),
    'room_bookings_today',     (select count(*) from public.facility_bookings where booking_status = 'confirmed' and (booking_start at time zone 'Asia/Kuala_Lumpur')::date = public.library_today()),
    'rooms_in_maintenance',    (select count(*) from public.facilities where facility_status <> 'available'),
    'upcoming_events',         (select count(*) from public.events where event_status = 'scheduled' and event_start > now()),
    'total_students',          (select count(*) from public.profiles where user_role = 'student' and account_status = 'active'),
    'open_error_reports',      (select count(*) from public.item_error_reports where report_status = 'open'),
    'pending_acquisition_requests', (select count(*) from public.acquisition_requests where request_status = 'pending')
  );
end; $$;

-- ===== Permissions: signed-in users only (each function checks the role inside) =====
do $$
declare function_signature text;
begin
  foreach function_signature in array array[
    'public.expire_uncollected_reservations()', 'public.checkout_book_item(text, text, date)', 'public.update_borrowing_status(uuid, text, date)',
    'public.renew_borrowing(uuid)', 'public.reserve_book(uuid)', 'public.update_reservation_details(uuid, date, text)',
    'public.cancel_reservation(uuid)', 'public.delete_reservation_record(uuid)',
    'public.update_outstanding_balance(uuid)', 'public.create_fine_record(uuid, uuid, text, numeric, text)',
    'public.pay_fine(uuid, text)',
    'public.update_fine_record(uuid, numeric, text)', 'public.get_facility_schedule(date)',
    'public.book_facility(uuid, timestamptz, timestamptz, text)', 'public.update_facility_booking_time(uuid, timestamptz, timestamptz)',
    'public.cancel_facility_booking(uuid, text)', 'public.delete_facility_booking(uuid, text)',
    'public.check_room_name_and_location(text, integer, text)', 'public.create_facility_room(text, text, integer, text, integer, text)',
    'public.create_maintenance_notice(uuid, timestamptz, timestamptz, text, text)', 'public.mark_my_notifications_read()',
    'public.create_event(text, text, text, integer, timestamptz, timestamptz, text, text)',
    'public.update_event_details(uuid, text, text, text, integer, timestamptz, timestamptz, text, text)',
    'public.cancel_event(uuid, text)', 'public.register_for_event(uuid)', 'public.cancel_event_registrations(uuid[], text)',
    'public.send_event_feedback(uuid, integer, text)', 'public.mark_event_attendance(uuid, text)',
    'public.get_staff_dashboard_statistics()', 'public.check_unreturned_books_or_unpaid_fines(uuid)',
    'public.get_or_create_library_card_code()', 'public.record_staff_clock_event()',
    'public.check_active_borrowings_or_reservations(uuid)', 'public.archive_book_record(uuid)', 'public.restore_book_record(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon', function_signature);
    execute format('grant execute on function %s to authenticated', function_signature);
  end loop;
end $$;
grant execute on function public.get_event_registration_counts() to anon, authenticated;
-- Internal checks used inside the functions above (not callable through the API)
revoke execute on function public.get_room_booking_error(uuid, timestamptz, timestamptz, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.get_event_details_error(text, text, text, integer, timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.calculate_overdue_fine(date, timestamptz) to anon, authenticated;
grant execute on function public.library_today() to anon, authenticated;
-- rls_auto_enable() is a helper some Supabase projects get automatically; the app never calls it, so the API can't either
do $$ begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;

-- >>>>>>>>>> 05-realtime.sql <<<<<<<<<<
-- =====================================================================
-- Library Tracker System — 05: Supabase Realtime
-- Adds every app table to the "supabase_realtime" publication so open pages
-- update by themselves when a row is inserted, updated or deleted.
-- Realtime respects RLS: each user only receives changes to rows they can read.
-- Safe to re-run.
-- =====================================================================
do $$
declare table_name text;
begin
  foreach table_name in array array[
    'library_policies','account_activity','profiles','staff_attendance','books','book_items','wishlist_items','acquisition_requests','item_error_reports',
    'borrowings','reservations','fines','payment_requests','fine_reports','facilities','facility_bookings',
    'facility_maintenance_periods','user_notifications','events','event_registrations','event_feedback']
  loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = table_name) then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end $$;

-- >>>>>>>>>> 06-sample-data.sql <<<<<<<<<<
-- =====================================================================
-- Library Tracker System — 06: Sample data (books, copies, rooms, events)
-- Run once on a new project. No user accounts are created here — register them in the app.
-- =====================================================================

-- 20 books (cover images from Open Library by ISBN)
insert into public.books (isbn, title, authors, publisher, published_year, category, description, page_count, shelf_location, cover_image_url)
select isbn, title, authors, publisher, published_year, category, description, page_count, shelf_location,
       'https://covers.openlibrary.org/b/isbn/' || isbn || '-M.jpg'
from (values
 ('9780132350884','Clean Code: A Handbook of Agile Software Craftsmanship','Robert C. Martin','Prentice Hall','2008','Computer Science','Principles and practices for writing readable, maintainable code.',464,'Level 1 · Shelf A1'),
 ('9780262033848','Introduction to Algorithms','Thomas H. Cormen, Charles E. Leiserson, Ronald L. Rivest, Clifford Stein','MIT Press','2009','Computer Science','Comprehensive textbook covering a broad range of algorithms in depth.',1312,'Level 1 · Shelf A1'),
 ('9780201633610','Design Patterns: Elements of Reusable Object-Oriented Software','Erich Gamma, Richard Helm, Ralph Johnson, John Vlissides','Addison-Wesley','1994','Computer Science','Catalogue of 23 classic object-oriented design patterns.',395,'Level 1 · Shelf A2'),
 ('9781593279509','Eloquent JavaScript','Marijn Haverbeke','No Starch Press','2018','Computer Science','A modern introduction to programming with JavaScript.',472,'Level 1 · Shelf A2'),
 ('9780596517748','JavaScript: The Good Parts','Douglas Crockford','O''Reilly Media','2008','Computer Science','The reliable, readable subset of the JavaScript language.',176,'Level 1 · Shelf A2'),
 ('9780135957059','The Pragmatic Programmer','David Thomas, Andrew Hunt','Addison-Wesley','2019','Computer Science','Practical advice for becoming a better software developer.',352,'Level 1 · Shelf A3'),
 ('9781449373320','Designing Data-Intensive Applications','Martin Kleppmann','O''Reilly Media','2017','Computer Science','The big ideas behind reliable, scalable and maintainable systems.',616,'Level 1 · Shelf A3'),
 ('9780134685991','Effective Java','Joshua Bloch','Addison-Wesley','2017','Computer Science','Best practices for the Java platform.',416,'Level 1 · Shelf A3'),
 ('9780465050659','The Design of Everyday Things','Don Norman','Basic Books','2013','Design','How good design makes everyday objects understandable and usable.',368,'Level 1 · Shelf B1'),
 ('9780062316097','Sapiens: A Brief History of Humankind','Yuval Noah Harari','Harper','2015','History','How Homo sapiens came to dominate the world.',464,'Level 2 · Shelf C1'),
 ('9780374533557','Thinking, Fast and Slow','Daniel Kahneman','Farrar, Straus and Giroux','2013','Psychology','The two systems that drive the way we think.',512,'Level 2 · Shelf C2'),
 ('9780735211292','Atomic Habits','James Clear','Avery','2018','Self-Development','Tiny changes that lead to remarkable results.',320,'Level 2 · Shelf C2'),
 ('9780553380163','A Brief History of Time','Stephen Hawking','Bantam','1998','Science','From the Big Bang to black holes.',212,'Level 2 · Shelf D1'),
 ('9780393609394','Astrophysics for People in a Hurry','Neil deGrasse Tyson','W. W. Norton','2017','Science','The essentials of the universe in short chapters.',224,'Level 2 · Shelf D1'),
 ('9780061120084','To Kill a Mockingbird','Harper Lee','Harper Perennial','2006','Fiction','A classic novel of justice and growing up in the American South.',336,'Level 2 · Shelf F1'),
 ('9780451524935','1984','George Orwell','Signet Classics','1950','Fiction','A dystopian novel about surveillance and control.',328,'Level 2 · Shelf F1'),
 ('9780743273565','The Great Gatsby','F. Scott Fitzgerald','Scribner','2004','Fiction','A portrait of the Jazz Age and the American dream.',180,'Level 2 · Shelf F2'),
 ('9780141439518','Pride and Prejudice','Jane Austen','Penguin Classics','2002','Fiction','A witty novel of manners, love and first impressions.',480,'Level 2 · Shelf F2'),
 ('9780547928227','The Hobbit','J. R. R. Tolkien','Houghton Mifflin Harcourt','2012','Fiction','Bilbo Baggins sets out on an unexpected journey.',300,'Level 2 · Shelf F3'),
 ('9780316769488','The Catcher in the Rye','J. D. Salinger','Little, Brown','1991','Fiction','A teenager''s days in New York City.',277,'Level 2 · Shelf F3')
) as seed(isbn, title, authors, publisher, published_year, category, description, page_count, shelf_location);

-- 1–3 physical copies per title, barcodes LIB-0001, LIB-0002, ...
insert into public.book_items (book_id, item_barcode, item_condition)
select b.id,
       'LIB-' || lpad((row_number() over (order by b.title, copy_number))::text, 4, '0'),
       case when copy_number = 1 then 'good' else 'new' end
from public.books b
cross join generate_series(1, 3) as copy_number
where copy_number <= 1 + (abs(hashtext(b.isbn)) % 3);

-- Rooms and zones with floor-map positions (percent of the map)
insert into public.facilities (facility_name, facility_type, floor_level, capacity, amenities, is_bookable, map_position_left, map_position_top, map_width, map_height) values
 ('Study Room 1','study_room',1,4,'Whiteboard, Power sockets',true,  2, 4, 18, 26),
 ('Study Room 2','study_room',1,4,'Whiteboard, Power sockets',true, 22, 4, 18, 26),
 ('Study Room 3','study_room',1,6,'Whiteboard, TV screen',true,     42, 4, 18, 26),
 ('Discussion Room A','discussion_room',1,8,'TV screen, HDMI, Whiteboard',true, 62, 4, 18, 26),
 ('Computer Lab','computer_lab',1,24,'24 PCs, Printer, Scanner',false, 82, 4, 16, 44),
 ('Quiet Zone','quiet_zone',1,40,'Individual desks, Reading lamps',false, 2, 66, 30, 30),
 ('Event Hall','event_hall',1,80,'Projector, Sound system, Stage',false, 66, 66, 32, 30),
 ('Study Room 4','study_room',2,4,'Whiteboard, Power sockets',true,   2, 4, 18, 26),
 ('Study Room 5','study_room',2,4,'Whiteboard, Power sockets',true,  22, 4, 18, 26),
 ('Discussion Room B','discussion_room',2,10,'TV screen, HDMI, Conference phone',true, 42, 4, 24, 26),
 ('Postgraduate Research Room','study_room',2,6,'Desktop PC, Whiteboard',true, 68, 4, 30, 26);

-- Sample events (times are Malaysia time: 3, 7 and 10 days from today, plus one 5 days ago)
insert into public.events (event_title, event_description, event_category, event_venue, event_start, event_end, event_capacity, event_status)
select event_title, event_description, event_category, event_venue,
       (local_start at time zone 'Asia/Kuala_Lumpur'), (local_end at time zone 'Asia/Kuala_Lumpur'), event_capacity, event_status
from (values
 ('Research Skills: Finding Scholarly Sources','Learn to search academic databases, evaluate sources and manage citations with reference tools.','workshop','Event Hall',
   public.library_today() + interval '3 days 10 hours', public.library_today() + interval '3 days 12 hours', 40, 'scheduled'),
 ('Intro to Web Development with HTML & CSS','A hands-on beginner workshop. Bring your laptop!','workshop','Computer Lab',
   public.library_today() + interval '7 days 14 hours', public.library_today() + interval '7 days 17 hours', 24, 'scheduled'),
 ('Monthly Book Club: Atomic Habits','Join fellow readers to discuss this month''s pick over tea.','book_club','Discussion Room A',
   public.library_today() + interval '10 days 17 hours', public.library_today() + interval '10 days 18 hours 30 minutes', 8, 'scheduled'),
 ('Library Orientation for New Students','Tour of the library, borrowing rules and how to use the Library Tracker portal.','orientation','Event Hall',
   public.library_today() - interval '5 days' + interval '9 hours', public.library_today() - interval '5 days' + interval '10 hours', 80, 'completed')
) as seed(event_title, event_description, event_category, event_venue, local_start, local_end, event_capacity, event_status);

-- ---------- Modules 5 & 6: room locations, a Level 3 floor, room / event IDs and speakers ----------
update public.facilities set facility_location = location_name
from (values
  ('Study Room 1','North wing, room 1'), ('Study Room 2','North wing, room 2'), ('Study Room 3','North wing, room 3'),
  ('Discussion Room A','North-east corner'), ('Computer Lab','East wing'), ('Quiet Zone','South-west corner'), ('Event Hall','South-east hall'),
  ('Study Room 4','North wing, room 4'), ('Study Room 5','North wing, room 5'), ('Discussion Room B','North wing, centre'),
  ('Postgraduate Research Room','North-east corner')
) as room_location(room_name, location_name)
where facilities.facility_name = room_location.room_name and facilities.facility_location is null;

insert into public.facilities (facility_name, facility_type, floor_level, facility_location, capacity, amenities, is_bookable,
                               map_position_left, map_position_top, map_width, map_height) values
 ('Study Room 6','study_room',3,'North wing, room 6',4,'Whiteboard, Power sockets',true,  2, 4, 18, 26),
 ('Study Room 7','study_room',3,'North wing, room 7',4,'Whiteboard, Power sockets',true, 22, 4, 18, 26),
 ('Media Room','discussion_room',3,'North-east corner',8,'Large TV, Video conferencing camera, HDMI',true, 42, 4, 26, 26),
 ('Silent Study Hall','quiet_zone',3,'South wing',60,'Individual desks, Reading lamps',false, 2, 66, 60, 30)
on conflict (facility_name) do nothing;

-- Room IDs (FAC-0001 …) for every room that doesn't have one yet, in name order
update public.facilities set facility_code = 'FAC-' || lpad(nextval('public.facility_code_number_sequence')::text, 4, '0')
where id in (select id from public.facilities where facility_code is null order by floor_level, facility_name);

update public.events set event_speaker = speaker_name
from (values
  ('Research Skills: Finding Scholarly Sources','Puan Aisyah Rahman, Research Librarian'),
  ('Intro to Web Development with HTML & CSS','Mr. Daniel Tan, Faculty of Computing'),
  ('Monthly Book Club: Atomic Habits','Library Book Club volunteers'),
  ('Library Orientation for New Students','Library Services Team')
) as event_speaker_list(title, speaker_name)
where events.event_title = event_speaker_list.title and events.event_speaker is null;

-- Event IDs (EVT-0001 …) in date order
update public.events set event_code = 'EVT-' || lpad(nextval('public.event_code_number_sequence')::text, 4, '0')
where id in (select id from public.events where event_code is null order by event_start);

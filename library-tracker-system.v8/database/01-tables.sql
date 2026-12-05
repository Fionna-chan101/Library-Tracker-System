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

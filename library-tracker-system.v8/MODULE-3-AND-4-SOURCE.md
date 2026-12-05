# Library Tracker System — Module 3 (Borrowing & Reservations) & Module 4 (Fines) source

> **Read-only reference.** This document is a copy of the project's code so it can be read or printed in one place.
> It is not run by the app and is **not** pasted into Supabase. The working code is in the project folder
> (`js/`, `pages/`, `database/`, `supabase/functions/`); the database part is installed with
> `database/complete-setup.sql` (new project) or `database/upgrades/upgrade-modules-3-to-6.sql` (your project).
> If a file here and the project ever differ, the project file is the one that runs.

| File | What it does |
|---|---|
| `database/01-tables.sql` | The Module 3 and 4 tables (from `database/01-tables.sql`). |
| `database/04-library-business-functions.sql` | Checkout, status update + automatic overdue fine, reservations, fines, payment requests, outstanding balance. |
| `js/core/library-records-helpers.js` | Shared: book status labels, find a student by ID. |
| `js/modules/module-3-borrowing-and-reservations.js` | Module 3 logic and validation used by the pages. |
| `js/modules/module-4-fines-and-payments.js` | Module 4 logic, validation and the fine report totals. |
| `js/pages/staff/circulation-desk-page.js` | 3.1–3.4 Staff: Borrowing Management. |
| `pages/staff/circulation-desk.html` | Borrowing Management page. |
| `js/pages/student/borrowings-and-reservations-page.js` | 3.2–3.4 Student: history and My Reservations. |
| `pages/student/borrowings-and-reservations.html` | Borrowing & Reservations page. |
| `js/pages/staff/fines-management-page.js` | 4.1–4.5 Staff: Fine Management, report, fine rules. |
| `pages/staff/fines-management.html` | Fine Management page. |
| `js/pages/student/fines-and-payments-page.js` | 4.1–4.2 Student: My Fines, simulated Pay and the Payment Complete receipt. |
| `pages/student/fines-and-payments.html` | My Fines page. |

---

## Tables `borrowings`, `reservations`, `fines`, `payment_requests`

The Module 3 and 4 tables (from `database/01-tables.sql`).

```sql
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
```

## Module 3 & 4 functions (`database/04-library-business-functions.sql`)

Checkout, status update + automatic overdue fine, reservations, fines, payment requests, outstanding balance.

```sql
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
```

## `js/core/library-records-helpers.js`

Shared: book status labels, find a student by ID.

```javascript
/**
 * Shared helpers used by several modules (3, 4 and later 5, 6).
 * Keep only small, general lookups here; each module's own logic lives in js/modules/.
 */
import { supabaseClient } from '../../config/supabase-config.js';

/** Labels for book copy statuses, using the library's wording. */
export const BOOK_STATUS_LABELS = {
  available: 'Available',
  borrowed: 'Checked Out',
  on_hold: 'Reserved',
  damaged: 'Damaged',
  lost: 'Lost',
  archived: 'Archived',
};

/** Find an active student by Student ID (e.g. S2026001). Returns the profile, or null if not found. */
export async function findStudentByIdentifier(libraryIdentifier) {
  const cleanedIdentifier = String(libraryIdentifier || '').trim().toUpperCase();
  if (!cleanedIdentifier) return null;

  const { data: student, error } = await supabaseClient
    .from('profiles')
    .select('id, library_identifier, full_name, email, account_status, user_role, outstanding_fine_balance')
    .eq('library_identifier', cleanedIdentifier)
    .eq('user_role', 'student')
    .maybeSingle();
  if (error) throw error;
  return student;
}
```

## `js/modules/module-3-borrowing-and-reservations.js`

Module 3 logic and validation used by the pages.

```javascript
/**
 * =====================================================================
 * MODULE 3 — Borrowing & Reservations
 * Data and validation for flowcharts 3.1 – 3.4 (Staff and Student).
 * The pages call these functions in the exact order of the flowchart boxes.
 *
 *   3.1 Staff   Create Borrowing Record        → checkBookAvailable, createBorrowingRecord
 *   3.1 Student Reserve a Book                 → checkBookAvailableForReservation, createReservationRecord
 *   3.2 Staff   View Borrowing & Reservations  → retrieveBorrowingAndReservationRecords
 *   3.2 Student View Borrowing History         → retrieveOwnBorrowingRecords
 *   3.3 Staff   Update Borrowing Status        → saveBorrowingRecord
 *   3.3 Student Edit Reservation Details       → validateReservationChanges, updateReservationRecord
 *   3.4 Staff   Delete Reservation Record      → deleteReservationRecord
 *   3.4 Student Cancel Reservation             → isReservationPending, cancelReservation
 * =====================================================================
 */
import { supabaseClient } from '../../config/supabase-config.js';
import { confirmAction, formatDateTime, getDayDifference, getErrorMessage, getLibraryTodayDateString, showToast } from '../core/user-interface-helpers.js';

/* ---------------------------------------------------------------------
   3.1 Staff — Create Borrowing Record
   --------------------------------------------------------------------- */

/** "Select Book": find copies by barcode, title or ISBN, with their status. */
export async function searchBookCopies(searchText) {
  const cleanedText = String(searchText || '').replace(/[,()*%\\]/g, ' ').trim();
  if (!cleanedText) return [];

  // An exact barcode match comes first
  const { data: barcodeMatches, error: barcodeError } = await supabaseClient
    .from('book_items')
    .select('id, item_barcode, item_status, books!inner(id, title, authors, isbn, shelf_location)')
    .eq('item_barcode', cleanedText.toUpperCase());
  if (barcodeError) throw barcodeError;
  if (barcodeMatches.length > 0) return barcodeMatches;

  // Otherwise search by title or ISBN
  const { data: titleMatches, error: titleError } = await supabaseClient
    .from('book_items')
    .select('id, item_barcode, item_status, books!inner(id, title, authors, isbn, shelf_location)')
    .or(`title.ilike.%${cleanedText}%,isbn.ilike.%${cleanedText.replace(/-/g, '')}%`, { referencedTable: 'books' })
    .neq('item_status', 'archived')
    .order('item_barcode')
    .limit(30);
  if (titleError) throw titleError;
  return titleMatches;
}

/**
 * Decision "Book Available?" (3.1 Staff).
 * A copy is available if it is on the shelf, or if it is on hold for THIS student's own reservation.
 */
export async function checkBookAvailable(bookCopy, student) {
  if (bookCopy.item_status === 'available') {
    return { isAvailable: true, reason: '' };
  }

  if (bookCopy.item_status === 'on_hold') {
    const { data: studentReservation, error } = await supabaseClient
      .from('reservations')
      .select('id')
      .eq('held_book_item_id', bookCopy.id)
      .eq('user_id', student.id)
      .eq('reservation_status', 'pending')
      .maybeSingle();
    if (error) throw error;
    if (studentReservation) {
      return { isAvailable: true, reason: 'This copy was reserved by this student.' };
    }
    return { isAvailable: false, reason: 'This copy is reserved for another student.' };
  }

  return { isAvailable: false, reason: `This copy is ${bookCopy.item_status.replace('_', ' ')}.` };
}

/** Default due date for "Set Borrowing Date and Due Date" (today + loan period). */
export function getDefaultDueDate(libraryPolicies) {
  return getLibraryTodayDateString(libraryPolicies.loan_period_days);
}

/** Returns an error message for the chosen due date, or '' when it is fine. */
export function validateDueDate(dueDateString) {
  if (!dueDateString) return 'Choose a due date.';
  if (getDayDifference(getLibraryTodayDateString(), dueDateString) <= 0) return 'The due date must be after today.';
  return '';
}

/** "Create Borrowing Record" + "Update Book Availability" (both done together by the database). */
export async function createBorrowingRecord(itemBarcode, studentIdentifier, dueDateString) {
  const { data, error } = await supabaseClient.rpc('checkout_book_item', {
    p_item_barcode: itemBarcode,
    p_student_identifier: studentIdentifier,
    p_due_date: dueDateString,
  });
  if (error) throw error;
  return data; // { borrowing_id, borrowed_at, due_date, student_name, item_barcode }
}

/* ---------------------------------------------------------------------
   3.2 — View records
   --------------------------------------------------------------------- */

/** 3.2 Student: "Retrieve Own Borrowing Records" (newest first). */
export async function retrieveOwnBorrowingRecords(userId) {
  const { data: borrowingRecords, error } = await supabaseClient
    .from('borrowings')
    .select('id, borrowed_at, due_date, returned_at, renewal_count, borrowing_status, book_items(item_barcode, books(title, authors))')
    .eq('user_id', userId)
    .order('borrowed_at', { ascending: false });
  if (error) throw error;
  return borrowingRecords;
}

/**
 * 3.2 Staff: "Retrieve Borrowing and Reservation Records".
 * Both kinds are returned in one list with the same fields, ready for
 * "Display Student, Book, Due Date and Status".
 */
export async function retrieveBorrowingAndReservationRecords() {
  const { data: borrowingRecords, error: borrowingError } = await supabaseClient
    .from('borrowings')
    .select('id, user_id, borrowed_at, due_date, returned_at, borrowing_status, profiles!borrowings_user_id_fkey(full_name, library_identifier), book_items(item_barcode, books(title))')
    .order('borrowed_at', { ascending: false })
    .limit(300);
  if (borrowingError) throw borrowingError;

  const { data: reservationRecords, error: reservationError } = await supabaseClient
    .from('reservations')
    .select('id, reservation_status, reserved_at, hold_expires_at, preferred_pickup_date, profiles(full_name, library_identifier), books(title), book_items(item_barcode)')
    .order('reserved_at', { ascending: false })
    .limit(300);
  if (reservationError) throw reservationError;

  const allRecords = [];
  for (const borrowing of borrowingRecords) {
    allRecords.push({
      recordType: 'borrowing',
      id: borrowing.id,
      studentName: borrowing.profiles.full_name,
      studentIdentifier: borrowing.profiles.library_identifier,
      bookTitle: borrowing.book_items.books.title,
      itemBarcode: borrowing.book_items.item_barcode,
      dueDate: borrowing.due_date,
      status: borrowing.borrowing_status,
      startedAt: borrowing.borrowed_at,
      originalRecord: borrowing,
    });
  }
  for (const reservation of reservationRecords) {
    allRecords.push({
      recordType: 'reservation',
      id: reservation.id,
      studentName: reservation.profiles.full_name,
      studentIdentifier: reservation.profiles.library_identifier,
      bookTitle: reservation.books.title,
      itemBarcode: reservation.book_items?.item_barcode || '',
      dueDate: reservation.hold_expires_at, // a reservation is "due" when its pickup hold ends
      status: reservation.reservation_status,
      startedAt: reservation.reserved_at,
      originalRecord: reservation,
    });
  }

  // Newest first
  allRecords.sort((firstRecord, secondRecord) => new Date(secondRecord.startedAt) - new Date(firstRecord.startedAt));
  return allRecords;
}

/* ---------------------------------------------------------------------
   3.3 Staff — Update Borrowing Status
   --------------------------------------------------------------------- */

export const BORROWING_STATUS_OPTIONS = ['borrowed', 'returned', 'lost'];

/**
 * "Save Borrowing Record". The database answers "Book Returned?" and, when Yes,
 * also does "Update Book Availability" (plus the automatic overdue fine).
 */
export async function saveBorrowingRecord(borrowingId, newBorrowingStatus, newDueDate) {
  const { data, error } = await supabaseClient.rpc('update_borrowing_status', {
    p_borrowing_id: borrowingId,
    p_new_borrowing_status: newBorrowingStatus,
    p_new_due_date: newBorrowingStatus === 'borrowed' ? newDueDate : null,
  });
  if (error) throw error;
  return data; // { borrowing_status, is_book_returned, days_late, overdue_fine_amount }
}

/** Self-renewal for students (from the DFD; one renewal while not overdue). */
export async function renewBorrowing(borrowingId) {
  const { data: newDueDate, error } = await supabaseClient.rpc('renew_borrowing', { p_borrowing_id: borrowingId });
  if (error) throw error;
  return newDueDate;
}

/* ---------------------------------------------------------------------
   3.1 Student — Reserve a Book
   --------------------------------------------------------------------- */

/** Decision "Book Available?" (3.1 Student): is at least one copy on the shelf right now? */
export async function checkBookAvailableForReservation(bookId) {
  const { count, error } = await supabaseClient
    .from('book_items')
    .select('id', { count: 'exact', head: true })
    .eq('book_id', bookId)
    .eq('item_status', 'available');
  if (error) throw error;
  return count > 0;
}

/** "Create Reservation Record" + "Update Book Availability" (one copy is put on hold). */
export async function createReservationRecord(bookId) {
  const { data, error } = await supabaseClient.rpc('reserve_book', { p_book_id: bookId });
  if (error) throw error;
  return data; // { reservation_id, reservation_status, held_item_barcode, hold_expires_at }
}

/**
 * Flowchart 3.1 Student — the steps after "Search and Select Book".
 * Used by the catalogue and the Saved List, which both let a student select a book.
 *   Book Available?  No  → Display Unavailable → (back to Search and Select Book)
 *                    Yes → Confirm Reservation → Create Reservation Record
 *                          → Update Book Availability → Display Reservation Status → End
 * Returns the new reservation, or null when nothing was reserved.
 */
export async function reserveBookFlow(book, reservationHoldDays) {
  // Decision: Book Available?
  const isBookAvailable = await checkBookAvailableForReservation(book.id);
  if (!isBookAvailable) {
    // No → Display Unavailable → the student goes back to searching
    showToast(`"${book.title}" is unavailable — no copy is on the shelf right now. Please search for another book.`, 'warning', 6000);
    return null;
  }

  // Yes → Confirm Reservation
  const isReservationConfirmed = await confirmAction({
    title: 'Confirm reservation',
    message: `Reserve "${book.title}"? One copy will be kept for you for ${reservationHoldDays} day(s).`,
    confirmLabel: 'Reserve',
  });
  if (!isReservationConfirmed) return null;

  try {
    // Create Reservation Record → Update Book Availability (one database call)
    const newReservation = await createReservationRecord(book.id);
    // Output: Display Reservation Status → End
    showToast(`Reservation ${newReservation.reservation_status}: copy ${newReservation.held_item_barcode} is kept for you until ${formatDateTime(newReservation.hold_expires_at)}.`, 'success', 7000);
    return newReservation;
  } catch (reservationError) {
    // e.g. the last copy was taken a moment ago → still "unavailable"
    showToast(getErrorMessage(reservationError), 'error', 6000);
    return null;
  }
}

/* ---------------------------------------------------------------------
   3.3 / 3.4 Student — My Reservations
   --------------------------------------------------------------------- */

/** "Open My Reservations": the student's reservations, newest first. */
export async function retrieveOwnReservations(userId) {
  const { data: reservations, error } = await supabaseClient
    .from('reservations')
    .select('id, reservation_status, reserved_at, hold_expires_at, preferred_pickup_date, reservation_note, books(title, shelf_location), book_items(item_barcode)')
    .eq('user_id', userId)
    .order('reserved_at', { ascending: false });
  if (error) throw error;
  return reservations;
}

/** Decision "Reservation Pending?" (3.4 Student). */
export function isReservationPending(reservation) {
  return reservation.reservation_status === 'pending';
}

/** Last day the student can collect the book (the end of the hold), as YYYY-MM-DD. */
export function getLastPickupDate(reservation) {
  return new Date(reservation.hold_expires_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
}

/**
 * Decision "Valid Changes?" (3.3 Student). Returns { fieldName: message } — empty when valid.
 * Editable details: preferred pickup date (today … end of hold) and a short note.
 */
export function validateReservationChanges(reservationChanges, reservation) {
  const validationErrors = {};

  if (!isReservationPending(reservation)) {
    validationErrors.preferred_pickup_date = 'Only pending reservations can be changed.';
    return validationErrors;
  }

  const lastPickupDate = getLastPickupDate(reservation);
  const pickupDate = reservationChanges.preferred_pickup_date;
  if (!pickupDate) {
    validationErrors.preferred_pickup_date = 'Choose a pickup date.';
  } else if (getDayDifference(getLibraryTodayDateString(), pickupDate) < 0) {
    validationErrors.preferred_pickup_date = 'The pickup date cannot be in the past.';
  } else if (getDayDifference(pickupDate, lastPickupDate) < 0) {
    validationErrors.preferred_pickup_date = `Pick up by ${lastPickupDate} at the latest.`;
  }

  if ((reservationChanges.reservation_note || '').length > 300) {
    validationErrors.reservation_note = 'The note can be at most 300 characters.';
  }
  return validationErrors;
}

/** "Update Reservation Record" (3.3 Student). */
export async function updateReservationRecord(reservationId, reservationChanges) {
  const { data, error } = await supabaseClient.rpc('update_reservation_details', {
    p_reservation_id: reservationId,
    p_preferred_pickup_date: reservationChanges.preferred_pickup_date,
    p_reservation_note: reservationChanges.reservation_note || '',
  });
  if (error) throw error;
  return data;
}

/** "Cancel Reservation" + "Update Book Availability" (3.4 Student). */
export async function cancelReservation(reservationId) {
  const { data, error } = await supabaseClient.rpc('cancel_reservation', { p_reservation_id: reservationId });
  if (error) throw error;
  return data; // { reservation_id, reservation_status: 'cancelled' }
}

/* ---------------------------------------------------------------------
   3.4 Staff — Delete Reservation Record
   --------------------------------------------------------------------- */

/** "Delete Reservation Record" + "Update Book Availability" (3.4 Staff). */
export async function deleteReservationRecord(reservationId) {
  const { data, error } = await supabaseClient.rpc('delete_reservation_record', { p_reservation_id: reservationId });
  if (error) throw error;
  return data;
}
```

## `js/modules/module-4-fines-and-payments.js`

Module 4 logic, validation and the fine report totals.

```javascript
/**
 * =====================================================================
 * MODULE 4 — Fines & Payments
 * Data and validation for flowcharts 4.1 – 4.5 (Staff and Student).
 * The pages call these functions in the exact order of the flowchart boxes.
 *
 *   4.1 Staff   Create Fine Record            → retrieveStudentBorrowingRecords, validatePenaltyDetails,
 *                                               createFineRecord, updateOutstandingBalance
 *   4.1 Student Pay Fine (simulated payment)  → payFine
 *   4.2 Staff   View Fine & Payment Records   → retrieveFineAndPaymentRecords
 *   4.2 Student View My Fines                 → retrieveOwnFineAndPaymentRecords
 *   4.3 Staff   Edit Fine Amount / Status     → validateFineChanges, updateFineRecord, updateOutstandingBalance
 *   4.4 Staff   Delete Fine Record            → deleteFineRecord, updateOutstandingBalance
 *   4.5 Staff   Generate Fine Report          → retrieveAllFineAndPaymentRecords, calculateFineReport
 * =====================================================================
 */
import { supabaseClient } from '../../config/supabase-config.js';

export const FINE_TYPE_LABELS = { overdue: 'Overdue', damage: 'Damage', lost: 'Lost book', other: 'Other' };
export const FINE_STATUS_OPTIONS = ['unpaid', 'paid', 'waived'];
export const PAYMENT_METHOD_LABELS = { online_banking: 'Online banking (FPX)', e_wallet: 'E-wallet', card: 'Debit / credit card', counter_cash: 'Cash at counter' };
export const STUDENT_PAYMENT_METHODS = ['online_banking', 'e_wallet', 'card'];

const MAXIMUM_FINE_AMOUNT = 10000;

/** True when the value is a number with at most 2 decimal places, between 0.01 and the maximum. */
function isValidMoneyAmount(amountValue) {
  // Check the text form, e.g. "12" or "12.50" (avoids rounding problems such as 0.29 * 100 = 28.999…)
  if (!/^\d+(\.\d{1,2})?$/.test(String(amountValue).trim())) return false;
  const amount = Number(amountValue);
  return amount > 0 && amount <= MAXIMUM_FINE_AMOUNT;
}

/* ---------------------------------------------------------------------
   Shared step: "Update Outstanding Balance"
   --------------------------------------------------------------------- */

/** Recalculates the student's total of unpaid fines, stores it on their profile and returns it. */
export async function updateOutstandingBalance(studentId) {
  const { data: outstandingBalance, error } = await supabaseClient.rpc('update_outstanding_balance', { p_user_id: studentId });
  if (error) throw error;
  return Number(outstandingBalance);
}

/* ---------------------------------------------------------------------
   4.1 Staff — Create Fine Record
   --------------------------------------------------------------------- */

/** "Select Borrowing Record": all of one student's borrowings (newest first). */
export async function retrieveStudentBorrowingRecords(studentId) {
  const { data: borrowingRecords, error } = await supabaseClient
    .from('borrowings')
    .select('id, borrowed_at, due_date, returned_at, borrowing_status, book_items(item_barcode, books(title))')
    .eq('user_id', studentId)
    .order('borrowed_at', { ascending: false });
  if (error) throw error;
  return borrowingRecords;
}

/** Decision "Valid Details?" (4.1 Staff). Returns { fieldName: message } — empty when valid. */
export function validatePenaltyDetails(penaltyDetails) {
  const validationErrors = {};
  if (!penaltyDetails.borrowing_id) validationErrors.borrowing_id = 'Select a borrowing record.';
  if (!FINE_TYPE_LABELS[penaltyDetails.fine_type]) validationErrors.fine_type = 'Choose a penalty type.';
  if (!isValidMoneyAmount(penaltyDetails.fine_amount)) validationErrors.fine_amount = `Enter an amount between 0.01 and ${MAXIMUM_FINE_AMOUNT}.00 (2 decimal places).`;
  if ((penaltyDetails.fine_reason || '').trim().length < 5) validationErrors.fine_reason = 'Describe the penalty (at least 5 characters).';
  return validationErrors;
}

/** "Create Fine Record". */
export async function createFineRecord(studentId, penaltyDetails) {
  const { data: newFineId, error } = await supabaseClient.rpc('create_fine_record', {
    p_user_id: studentId,
    p_borrowing_id: penaltyDetails.borrowing_id,
    p_fine_type: penaltyDetails.fine_type,
    p_fine_amount: Number(penaltyDetails.fine_amount),
    p_fine_reason: penaltyDetails.fine_reason,
  });
  if (error) throw error;
  return newFineId;
}

/* ---------------------------------------------------------------------
   4.2 — View records
   --------------------------------------------------------------------- */

const FINE_FIELDS = 'id, user_id, fine_type, fine_amount, fine_reason, fine_status, issued_at, paid_at, borrowings(due_date, book_items(item_barcode, books(title)))';
const PAYMENT_REQUEST_FIELDS = 'id, fine_id, user_id, payment_amount, payment_method, payment_reference, payment_date, request_status, reviewed_at, created_at';

/** 4.2 Student: "Retrieve Own Fine and Payment Records" (+ the stored outstanding balance). */
export async function retrieveOwnFineAndPaymentRecords(userId) {
  const { data: fines, error: finesError } = await supabaseClient
    .from('fines').select(FINE_FIELDS).eq('user_id', userId).order('issued_at', { ascending: false });
  if (finesError) throw finesError;

  const { data: paymentRequests, error: requestsError } = await supabaseClient
    .from('payment_requests').select(PAYMENT_REQUEST_FIELDS).eq('user_id', userId).order('created_at', { ascending: false });
  if (requestsError) throw requestsError;

  const { data: profile, error: profileError } = await supabaseClient
    .from('profiles').select('outstanding_fine_balance').eq('id', userId).single();
  if (profileError) throw profileError;

  return { fines, paymentRequests, outstandingBalance: Number(profile.outstanding_fine_balance) };
}

/** 4.2 Staff / 4.5 Staff: "Retrieve (All) Fine and Payment Records" for every student. */
export async function retrieveFineAndPaymentRecords() {
  const { data: fines, error: finesError } = await supabaseClient
    .from('fines')
    .select(`${FINE_FIELDS}, profiles!fines_user_id_fkey(full_name, library_identifier, outstanding_fine_balance)`)
    .order('issued_at', { ascending: false });
  if (finesError) throw finesError;

  const { data: paymentRequests, error: requestsError } = await supabaseClient
    .from('payment_requests').select(PAYMENT_REQUEST_FIELDS).order('created_at', { ascending: false });
  if (requestsError) throw requestsError;

  return { fines, paymentRequests };
}
export const retrieveAllFineAndPaymentRecords = retrieveFineAndPaymentRecords;

/** The pending payment request for one fine, or null. */
export function findPendingPaymentRequest(paymentRequests, fineId) {
  for (const paymentRequest of paymentRequests) {
    if (paymentRequest.fine_id === fineId && paymentRequest.request_status === 'pending') return paymentRequest;
  }
  return null;
}

/** Payment status shown for a fine: Paid / Waived / Payment pending / Unpaid. */
export function getFinePaymentStatus(fine, paymentRequests) {
  if (fine.fine_status !== 'unpaid') return fine.fine_status;
  if (findPendingPaymentRequest(paymentRequests, fine.id)) return 'pending';
  return 'unpaid';
}

/* ---------------------------------------------------------------------
   4.1 Student — Pay a fine (SIMULATED payment: no real money moves)
   --------------------------------------------------------------------- */

/**
 * Pay → the database makes a mock transaction reference (e.g. SIM-20261130-4F9A1C),
 * sets the fine to Paid and updates the outstanding balance.
 * Returns the receipt: { payment_reference, payment_amount, payment_method, paid_at, fine_type, fine_reason, outstanding_balance }
 */
export async function payFine(fineId, paymentMethod) {
  const { data, error } = await supabaseClient.rpc('pay_fine', { p_fine_id: fineId, p_payment_method: paymentMethod });
  if (error) throw error;
  return data;
}

/* ---------------------------------------------------------------------
   4.3 / 4.4 Staff — Edit or delete a fine
   --------------------------------------------------------------------- */

/** Decision "Valid Changes?" (4.3 Staff). Returns { fieldName: message } — empty when valid. */
export function validateFineChanges(fineChanges, fine, pendingPaymentRequest) {
  const validationErrors = {};
  if (!isValidMoneyAmount(fineChanges.fine_amount)) {
    validationErrors.fine_amount = `Enter an amount between 0.01 and ${MAXIMUM_FINE_AMOUNT}.00 (2 decimal places).`;
  }
  if (!FINE_STATUS_OPTIONS.includes(fineChanges.fine_status)) validationErrors.fine_status = 'Choose Unpaid, Paid or Waived.';

  const isAmountChanged = Number(fineChanges.fine_amount) !== Number(fine.fine_amount);
  if (pendingPaymentRequest && isAmountChanged) {
    validationErrors.fine_amount = 'A payment request is pending for this fine. Set the payment status first, then change the amount.';
  }
  if (!isAmountChanged && fineChanges.fine_status === fine.fine_status) {
    validationErrors.fine_status = 'Nothing was changed.';
  }
  return validationErrors;
}

/** "Update Fine Record" (4.3 Staff). A pending payment request follows the new status (Paid → approved, Waived → rejected). */
export async function updateFineRecord(fineId, fineChanges) {
  const { data, error } = await supabaseClient.rpc('update_fine_record', {
    p_fine_id: fineId,
    p_fine_amount: Number(fineChanges.fine_amount),
    p_fine_status: fineChanges.fine_status,
  });
  if (error) throw error;
  return data;
}

/** "Delete Fine Record" (4.4 Staff). Its payment requests are deleted with it. */
export async function deleteFineRecord(fineId) {
  const { error } = await supabaseClient.from('fines').delete().eq('id', fineId);
  if (error) throw error;
}

/* ---------------------------------------------------------------------
   4.5 Staff — Generate Fine Report
   --------------------------------------------------------------------- */

/**
 * "Calculate Total Fine Amount" → "Calculate Paid and Outstanding Amounts" → "Generate Fine Report".
 * Returns the totals and one summary row per student.
 */
export function calculateFineReport(fines, paymentRequests) {
  // Calculate Total Fine Amount
  let totalFineAmount = 0;
  for (const fine of fines) {
    totalFineAmount += Number(fine.fine_amount);
  }

  // Calculate Paid and Outstanding Amounts (waived fines are neither paid nor outstanding)
  let paidAmount = 0;
  let outstandingAmount = 0;
  let waivedAmount = 0;
  for (const fine of fines) {
    if (fine.fine_status === 'paid') paidAmount += Number(fine.fine_amount);
    else if (fine.fine_status === 'unpaid') outstandingAmount += Number(fine.fine_amount);
    else waivedAmount += Number(fine.fine_amount);
  }

  let pendingPaymentAmount = 0;
  for (const paymentRequest of paymentRequests) {
    if (paymentRequest.request_status === 'pending') pendingPaymentAmount += Number(paymentRequest.payment_amount);
  }

  // Generate Fine Report: one row per student
  const rowsByStudent = {};
  for (const fine of fines) {
    const studentKey = fine.user_id;
    if (!rowsByStudent[studentKey]) {
      rowsByStudent[studentKey] = {
        studentName: fine.profiles.full_name, studentIdentifier: fine.profiles.library_identifier,
        fineCount: 0, totalAmount: 0, paidAmount: 0, outstandingAmount: 0,
      };
    }
    const studentRow = rowsByStudent[studentKey];
    studentRow.fineCount += 1;
    studentRow.totalAmount += Number(fine.fine_amount);
    if (fine.fine_status === 'paid') studentRow.paidAmount += Number(fine.fine_amount);
    if (fine.fine_status === 'unpaid') studentRow.outstandingAmount += Number(fine.fine_amount);
  }
  const studentRows = Object.values(rowsByStudent).sort((firstRow, secondRow) => secondRow.outstandingAmount - firstRow.outstandingAmount);

  return {
    generatedAt: new Date().toISOString(),
    fineCount: fines.length,
    totalFineAmount, paidAmount, outstandingAmount, waivedAmount, pendingPaymentAmount,
    studentRows,
  };
}
```

## `js/pages/staff/circulation-desk-page.js`

3.1–3.4 Staff: Borrowing Management.

```javascript
/**
 * MODULE 3 (Staff) — Borrowing Management
 *   3.1 Staff  Create Borrowing Record
 *   3.2 Staff  View Borrowing and Reservation Records
 *   3.3 Staff  Update Borrowing Status
 *   3.4 Staff  Delete Reservation Record
 */
import { startProtectedPage } from '../../../components/application-shell.js';
import { findStudentByIdentifier, BOOK_STATUS_LABELS } from '../../core/library-records-helpers.js';
import { getLibraryIdentifierFromScan, openCameraScannerModal } from '../../core/qr-code-helpers.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  BORROWING_STATUS_OPTIONS, checkBookAvailable, createBorrowingRecord, deleteReservationRecord, getDefaultDueDate,
  retrieveBorrowingAndReservationRecords, saveBorrowingRecord, searchBookCopies, validateDueDate,
} from '../../modules/module-3-borrowing-and-reservations.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, debounce, escapeHtml, fetchLibraryPolicies, formatCurrency,
  formatDate, formatStatusLabel, getBorrowingDisplayStatus, getErrorMessage, getLibraryTodayDateString, icon, openModal,
  refreshIcons, renderEmptyState, renderLoadingState, setButtonLoading, showToast, waitForAnswerButton, setupTabs,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadBorrowingHistory } from '../../core/history-sources.js';

// Start → Open Borrowing Management
await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'circulation-desk', pageTitle: 'Borrowing Management' });
const libraryPolicies = await fetchLibraryPolicies();

const selectStudentForm = document.getElementById('select-student-form');
const selectBookForm = document.getElementById('select-book-form');
const setDatesForm = document.getElementById('set-dates-form');
const selectedStudentPanel = document.getElementById('selected-student-panel');
const bookSearchResults = document.getElementById('book-search-results');
const createBorrowingMessage = document.getElementById('create-borrowing-message');

const selectStudentWaiter = createFormSubmissionWaiter(selectStudentForm);
const selectBookWaiter = createFormSubmissionWaiter(selectBookForm);
const setDatesWaiter = createFormSubmissionWaiter(setDatesForm);

function showMessage(element, message, variant) {
  element.innerHTML = message ? `<div class="notice ${variant}">${icon(variant === 'is-success' ? 'circle-check' : 'circle-alert')}<div>${message}</div></div>` : '';
  refreshIcons();
}

/* =====================================================================
   Flowchart 3.1 Staff — Create Borrowing Record
   Select Student → Select Book → Book Available?
     No  → Show Book Unavailable → back to Select Book
     Yes → Set Borrowing Date and Due Date → Create Borrowing Record
           → Update Book Availability → Show Confirmation → End
   ===================================================================== */

/** Input: Select Student (asks again until an active student is found). */
async function selectStudent() {
  while (true) {
    const formValues = await selectStudentWaiter.nextSubmission();
    if (formValues === null) return null;

    // A typed Student ID or a scanned/pasted library-card code ("LTS|LC-…") both work
    const enteredText = formValues.student_identifier.trim();
    const studentIdentifier = await getLibraryIdentifierFromScan(enteredText).catch(() => null);
    const student = studentIdentifier ? await findStudentByIdentifier(studentIdentifier) : null;
    if (!student) {
      showMessage(selectedStudentPanel, `No student found for <strong>${escapeHtml(enteredText.toUpperCase())}</strong>.`, 'is-danger');
      continue;
    }
    if (student.account_status !== 'active') {
      showMessage(selectedStudentPanel, `${escapeHtml(student.full_name)}'s account is ${escapeHtml(student.account_status)}.`, 'is-danger');
      continue;
    }
    return student;
  }
}

/** Input: Select Book (search, then click one copy in the results).
 *  previousSearchValues: after "Book Unavailable", the last search is shown again so another copy can be picked. */
let lastBookSearchValues = null;
async function selectBook(previousSearchValues) {
  let formValues = previousSearchValues || await selectBookWaiter.nextSubmission();
  while (true) {
    if (formValues === null) return null;
    lastBookSearchValues = formValues;

    bookSearchResults.innerHTML = renderLoadingState('Searching…');
    const bookCopies = await searchBookCopies(formValues.book_search_text);
    if (bookCopies.length === 0) {
      bookSearchResults.innerHTML = renderEmptyState({ iconName: 'search-x', title: 'No copies found', message: 'Try a barcode, title or ISBN.' });
      refreshIcons();
      formValues = await selectBookWaiter.nextSubmission();
      continue;
    }

    // Show the copies; the staff member clicks the one they are lending
    bookSearchResults.innerHTML = `<ul class="item-list">${bookCopies.map((bookCopy) => `
      <li class="item-list-row">
        <div class="item-list-content">
          <p class="item-list-title">${escapeHtml(bookCopy.books.title)}</p>
          <p class="item-list-meta">${escapeHtml(bookCopy.item_barcode)} · ${escapeHtml(bookCopy.books.shelf_location || '')}</p>
        </div>
        <div class="item-list-actions">
          ${createStatusBadge(bookCopy.item_status, BOOK_STATUS_LABELS[bookCopy.item_status])}
          <button type="button" class="button button-secondary button-small" data-answer="${bookCopy.id}">Select</button>
        </div>
      </li>`).join('')}</ul>`;
    refreshIcons();

    // Wait for a click on "Select" — or a new search, which runs this step again with the new words
    const clickOrNewSearch = await Promise.race([
      waitForAnswerButton(bookSearchResults).then((selectedCopyId) => ({ selectedCopyId })),
      selectBookWaiter.nextSubmission().then((newSearchValues) => ({ newSearchValues })),
    ]);
    if ('newSearchValues' in clickOrNewSearch) {
      formValues = clickOrNewSearch.newSearchValues;
      continue;
    }
    selectBookWaiter.cancelPendingSubmission(); // stop listening for searches
    return bookCopies.find((bookCopy) => bookCopy.id === clickOrNewSearch.selectedCopyId);
  }
}

/** Output + Input: Set Borrowing Date and Due Date (asks again until the due date is valid). */
async function setBorrowingDateAndDueDate() {
  document.getElementById('borrowing-date-input').value = getLibraryTodayDateString();
  document.getElementById('due-date-input').value = getDefaultDueDate(libraryPolicies);
  document.getElementById('due-date-input').min = getLibraryTodayDateString(1);
  setDatesForm.hidden = false;

  while (true) {
    const formValues = await setDatesWaiter.nextSubmission();
    if (formValues === null) return null;
    const dueDateError = validateDueDate(formValues.due_date);
    const dueDateErrorElement = setDatesForm.querySelector('[data-error-for="due_date"]');
    dueDateErrorElement.textContent = dueDateError;
    dueDateErrorElement.hidden = !dueDateError;
    if (!dueDateError) return formValues.due_date;
  }
}

/** Lock a step's form once it is done (Start over unlocks everything). */
function setFormLocked(formElement, isLocked) {
  formElement.querySelectorAll('input, button').forEach((formControl) => { formControl.disabled = isLocked; });
}

function resetCreateBorrowingForm() {
  setFormLocked(selectStudentForm, false);
  setFormLocked(selectBookForm, false);
  selectStudentForm.reset();
  selectBookForm.reset();
  selectedStudentPanel.innerHTML = '';
  bookSearchResults.innerHTML = '';
  document.getElementById('select-book-step').hidden = true;
  setDatesForm.hidden = true;
}

async function createBorrowingRecordFlow() {
  resetCreateBorrowingForm();

  // Input: Select Student
  const student = await selectStudent();
  if (!student) return;
  setFormLocked(selectStudentForm, true);
  showMessage(selectedStudentPanel, `<p><strong>${escapeHtml(student.full_name)}</strong> (${escapeHtml(student.library_identifier)})</p>
    ${Number(student.outstanding_fine_balance) > 0 ? `<p>Outstanding fines: ${formatCurrency(student.outstanding_fine_balance)}</p>` : ''}`, 'is-success');
  document.getElementById('select-book-step').hidden = false;
  document.getElementById('book-search-input').focus();

  // Input: Select Book — the "No" arrow of "Book Available?" comes back to this loop
  let selectedBookCopy = null;
  lastBookSearchValues = null;
  while (true) {
    selectedBookCopy = await selectBook(lastBookSearchValues);
    if (!selectedBookCopy) return;

    // Decision: Book Available?
    const bookAvailability = await checkBookAvailable(selectedBookCopy, student);
    if (bookAvailability.isAvailable) {
      break; // Yes
    }
    // No → Show Book Unavailable → back to Select Book
    showMessage(createBorrowingMessage, `<p><strong>Book unavailable.</strong> ${escapeHtml(selectedBookCopy.item_barcode)}: ${escapeHtml(bookAvailability.reason)} Please select another book.</p>`, 'is-danger');
  }
  showMessage(createBorrowingMessage, '', '');
  setFormLocked(selectBookForm, true);
  document.getElementById('selected-book-summary').textContent =
    `${selectedBookCopy.books.title} — copy ${selectedBookCopy.item_barcode}, for ${student.full_name}`;

  // Yes → Set Borrowing Date and Due Date
  const dueDate = await setBorrowingDateAndDueDate();
  if (!dueDate) return;

  // Create Borrowing Record → Update Book Availability (one database call does both safely)
  const createButton = document.getElementById('create-borrowing-button');
  setButtonLoading(createButton, true, 'Creating…');
  try {
    const borrowingRecord = await createBorrowingRecord(selectedBookCopy.item_barcode, student.library_identifier, dueDate);

    // Output: Show Confirmation → End
    resetCreateBorrowingForm();
    showMessage(createBorrowingMessage, `<p><strong>Borrowing recorded.</strong> ${escapeHtml(borrowingRecord.item_barcode)} lent to
      ${escapeHtml(borrowingRecord.student_name)} on ${formatDate(borrowingRecord.borrowed_at)}, due ${formatDate(borrowingRecord.due_date)}.</p>`, 'is-success');
    showToast('Borrowing record created.');
  } catch (createError) {
    // The database re-checks availability and the borrowing limit
    showMessage(createBorrowingMessage, `<p>${escapeHtml(getErrorMessage(createError))}</p>`, 'is-danger');
    showToast('The borrowing record was not created.', 'error');
  } finally {
    setButtonLoading(createButton, false);
  }
  loadBorrowingAndReservationRecords();
}

/** Keep the flow running: after it ends (or "Start over"), a new run begins. */
async function keepCreateBorrowingFlowRunning() {
  while (true) {
    try {
      await createBorrowingRecordFlow();
    } catch (flowError) {
      showToast(getErrorMessage(flowError), 'error');
    }
    // After a confirmation, keep the message on screen while the next run starts
  }
}

document.getElementById('start-over-button').addEventListener('click', () => {
  // End the current waits; the flow returns and starts again from "Select Student"
  selectStudentWaiter.cancelPendingSubmission();
  selectBookWaiter.cancelPendingSubmission();
  setDatesWaiter.cancelPendingSubmission();
  showMessage(createBorrowingMessage, '', '');
});

// Camera helpers for the two "Select" inputs
document.getElementById('scan-student-button').addEventListener('click', () => {
  openCameraScannerModal({
    title: 'Scan library card',
    onResult: async (scannedText) => {
      // The card QR holds the card code ("LTS|LC-…"), not the Student ID, so look up whose card it is first
      const studentIdentifier = await getLibraryIdentifierFromScan(scannedText).catch(() => null);
      if (!studentIdentifier) return showToast('No account is linked to this library card. Type the Student ID instead.', 'error');
      document.getElementById('student-identifier-input').value = studentIdentifier;
      selectStudentForm.requestSubmit();
    },
  });
});
document.getElementById('scan-book-button').addEventListener('click', () => {
  openCameraScannerModal({
    title: 'Scan book barcode',
    onResult: (scannedText) => {
      document.getElementById('book-search-input').value = scannedText.trim().toUpperCase();
      selectBookForm.requestSubmit();
    },
  });
});

/* =====================================================================
   Flowchart 3.2 Staff — View Borrowing and Reservation Records
   Retrieve Borrowing and Reservation Records → Records Found?
     No  → Display No Records Found → End
     Yes → Display Student, Book, Due Date and Status → End
   ===================================================================== */
let allRecords = [];
const recordsContainer = document.getElementById('records-container');

async function loadBorrowingAndReservationRecords() {
  recordsContainer.innerHTML = renderLoadingState();
  try {
    // Retrieve Borrowing and Reservation Records
    allRecords = await retrieveBorrowingAndReservationRecords();
  } catch (loadError) {
    recordsContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load records', message: getErrorMessage(loadError) });
    refreshIcons();
    return;
  }
  displayRecords();
}

function displayRecords() {
  // Apply the filters chosen above the table
  const searchText = document.getElementById('records-search-input').value.trim().toLowerCase();
  const typeFilter = document.getElementById('record-type-filter').value;
  const statusFilter = document.getElementById('record-status-filter').value;
  const shownRecords = [];
  for (const record of allRecords) {
    if (typeFilter && record.recordType !== typeFilter) continue;
    if (statusFilter === 'active' && record.status !== 'borrowed' && record.status !== 'pending') continue;
    const searchableText = `${record.studentName} ${record.studentIdentifier} ${record.bookTitle} ${record.itemBarcode}`.toLowerCase();
    if (searchText && !searchableText.includes(searchText)) continue;
    shownRecords.push(record);
  }

  // Decision: Records Found?
  if (shownRecords.length === 0) {
    // No → Display No Records Found
    recordsContainer.innerHTML = renderEmptyState({ iconName: 'inbox', title: 'No records found' });
    refreshIcons();
    return;
  }

  // Yes → Display Student, Book, Due Date and Status
  recordsContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Borrowing and reservation records</caption>
      <thead><tr><th>Type</th><th>Student</th><th>Book</th><th>Due date</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${shownRecords.map((record) => {
        const isBorrowing = record.recordType === 'borrowing';
        const displayStatus = isBorrowing ? getBorrowingDisplayStatus(record.originalRecord) : record.status;
        let actionButton = '';
        if (isBorrowing && record.status === 'borrowed') {
          actionButton = `<button class="button button-secondary button-small" data-update-borrowing="${record.id}">${icon('pencil')} Update status</button>`;
        }
        if (!isBorrowing) {
          actionButton = `<button class="button button-ghost button-small" data-delete-reservation="${record.id}">${icon('trash-2')} Delete</button>`;
        }
        return `
        <tr>
          <td data-label="Type">${isBorrowing ? 'Borrowing' : 'Reservation'}</td>
          <td data-label="Student"><span class="table-primary-text">${escapeHtml(record.studentName)}</span><br><small>${escapeHtml(record.studentIdentifier)}</small></td>
          <td data-label="Book">${escapeHtml(record.bookTitle)}<br><small>${escapeHtml(record.itemBarcode)}</small></td>
          <td data-label="Due date">${formatDate(record.dueDate)}${isBorrowing ? '' : '<br><small>pickup by</small>'}</td>
          <td data-label="Status">${createStatusBadge(displayStatus)}</td>
          <td class="table-actions">${actionButton}</td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
  refreshIcons();
}

recordsContainer.addEventListener('click', (event) => {
  const updateButton = event.target.closest('[data-update-borrowing]');
  const deleteButton = event.target.closest('[data-delete-reservation]');
  if (updateButton) updateBorrowingStatusFlow(allRecords.find((record) => record.id === updateButton.dataset.updateBorrowing));
  if (deleteButton) deleteReservationRecordFlow(allRecords.find((record) => record.id === deleteButton.dataset.deleteReservation));
});

/* =====================================================================
   Flowchart 3.3 Staff — Update Borrowing Status
   Select Borrowing Record → Update Borrowing Status → Confirm Changes?
     No  → End
     Yes → Save Borrowing Record → Book Returned?
             Yes → Update Book Availability → Show Success Message → End
             No  → Show Success Message → End
   ===================================================================== */
function updateBorrowingStatusFlow(borrowingRecord) {
  // Input: Update Borrowing Status (status + due date while still borrowed)
  const { modalElement, closeModal } = openModal({
    title: 'Update borrowing status',
    bodyHtml: `
      <p><strong>${escapeHtml(borrowingRecord.bookTitle)}</strong> (${escapeHtml(borrowingRecord.itemBarcode)})<br>
        ${escapeHtml(borrowingRecord.studentName)} · due ${formatDate(borrowingRecord.dueDate)}</p>
      <form id="update-status-form" class="form-grid">
        <div class="form-field"><label class="form-label" for="new-status-select">New status</label>
          <select class="form-select" id="new-status-select" name="borrowing_status">
            ${BORROWING_STATUS_OPTIONS.map((statusOption) => `<option value="${statusOption}">${formatStatusLabel(statusOption)}</option>`).join('')}
          </select></div>
        <div class="form-field" id="new-due-date-field"><label class="form-label" for="new-due-date-input">Due date</label>
          <input class="form-input" id="new-due-date-input" name="due_date" type="date" value="${borrowingRecord.dueDate}"></div>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Cancel</button><button class="button button-primary" id="save-status-button">Save</button>',
  });
  const statusSelect = modalElement.querySelector('#new-status-select');
  statusSelect.addEventListener('change', () => {
    modalElement.querySelector('#new-due-date-field').hidden = statusSelect.value !== 'borrowed';
  });

  modalElement.querySelector('#save-status-button').addEventListener('click', async (event) => {
    const saveButton = event.currentTarget;
    const newBorrowingStatus = statusSelect.value;
    const newDueDate = modalElement.querySelector('#new-due-date-input').value;

    // Decision: Confirm Changes?
    const isChangeConfirmed = await confirmAction({
      title: 'Confirm changes?',
      message: `Set this borrowing to "${formatStatusLabel(newBorrowingStatus)}"${newBorrowingStatus === 'borrowed' ? ` with due date ${formatDate(newDueDate)}` : ''}?`,
      confirmLabel: 'Yes, save',
    });
    if (!isChangeConfirmed) {
      // No → End
      closeModal();
      return;
    }

    // Yes → Save Borrowing Record
    setButtonLoading(saveButton, true, 'Saving…');
    try {
      const saveResult = await saveBorrowingRecord(borrowingRecord.id, newBorrowingStatus, newDueDate);
      closeModal();

      // Decision: Book Returned?
      if (saveResult.is_book_returned) {
        // Yes → Update Book Availability (done by the database) → Show Success Message
        let successMessage = `${borrowingRecord.itemBarcode} returned and is available again.`;
        if (Number(saveResult.overdue_fine_amount) > 0) {
          successMessage += ` ${saveResult.days_late} day(s) late — an overdue fine of ${formatCurrency(saveResult.overdue_fine_amount)} was added.`;
        }
        showToast(successMessage);
      } else {
        // No → Show Success Message
        showToast(`Borrowing status saved as "${formatStatusLabel(saveResult.borrowing_status)}".`);
      }
    } catch (saveError) {
      setButtonLoading(saveButton, false);
      showToast(getErrorMessage(saveError), 'error');
    }
    loadBorrowingAndReservationRecords();
  });
}

/* =====================================================================
   Flowchart 3.4 Staff — Delete Reservation Record
   Select Reservation Record → Confirm Deletion?
     No  → End
     Yes → Delete Reservation Record → Update Book Availability → Show Success Message → End
   ===================================================================== */
async function deleteReservationRecordFlow(reservationRecord) {
  // Decision: Confirm Deletion?
  const isDeletionConfirmed = await confirmAction({
    title: 'Confirm deletion?',
    message: `Delete ${reservationRecord.studentName}'s reservation for "${reservationRecord.bookTitle}"? A copy on hold goes back on the shelf.`,
    confirmLabel: 'Delete', isDanger: true,
  });
  if (!isDeletionConfirmed) {
    return; // No → End
  }

  // Yes → Delete Reservation Record → Update Book Availability
  try {
    await deleteReservationRecord(reservationRecord.id);
    // Output: Show Success Message
    showToast('Reservation deleted.');
  } catch (deleteError) {
    showToast(getErrorMessage(deleteError), 'error');
  }
  loadBorrowingAndReservationRecords();
}

/* ---------------- Start ---------------- */
document.getElementById('records-search-input').addEventListener('input', debounce(displayRecords));
document.getElementById('record-type-filter').addEventListener('change', displayRecords);
document.getElementById('record-status-filter').addEventListener('change', displayRecords);

const prefilledStudentIdentifier = new URLSearchParams(window.location.search).get('student');
loadBorrowingAndReservationRecords();
keepCreateBorrowingFlowRunning();
if (prefilledStudentIdentifier) {
  document.getElementById('student-identifier-input').value = prefilledStudentIdentifier;
  selectStudentForm.requestSubmit();
}

// Real-time: re-fetch when any borrowing, reservation or copy changes
subscribeToTableChanges({
  channelName: 'borrowing-management',
  tableNames: ['borrowings', 'reservations', 'book_items'],
  onChange: loadBorrowingAndReservationRecords,
});

// History tab (Module 3): every returned / lost book and closed reservation
setupTabs(document.getElementById('module-tabs'));
startHistoryTab({ loadHistoryItems: () => loadBorrowingHistory(), realtimeTables: ['borrowings', 'reservations'], showPerson: true });
```

## `pages/staff/circulation-desk.html`

Borrowing Management page. (page body; the build adds the shared `<head>` and layout)

```html
<!-- title: Borrowing Management | layout: application | script: staff/circulation-desk-page.js | extra_scripts: html5qrcode -->
<div class="page-header">
  <div>
    <h2>Borrowing management</h2>
    <p>Create borrowing records, update their status and manage reservations.</p>
  </div>
</div>

<div class="tab-list" role="tablist" aria-label="Sections" id="module-tabs">
  <button class="tab-button" role="tab" id="main-tab" aria-controls="main-panel" aria-selected="true" data-tab-key="main">Borrowing records</button>
  <button class="tab-button" role="tab" id="module-history-tab" aria-controls="module-history-panel" aria-selected="false" tabindex="-1" data-tab-key="module-history"><i data-lucide="history"></i> History</button>
</div>

<section id="main-panel" role="tabpanel" aria-labelledby="main-tab">
<!-- Flowchart 3.1 Staff: Create Borrowing Record -->
<section class="card" aria-labelledby="create-borrowing-heading" style="margin-bottom:1.25rem">
  <div class="card-header">
    <h3 id="create-borrowing-heading">Create borrowing record</h3>
    <button type="button" class="button button-ghost button-small" id="start-over-button"><i data-lucide="rotate-ccw"></i> Start over</button>
  </div>

  <div class="grid grid-two-columns">
    <!-- Step 1: Select Student -->
    <div>
      <form id="select-student-form" class="form-field" novalidate>
        <label class="form-label" for="student-identifier-input">1. Select student (Student ID)</label>
        <div class="input-with-button">
          <input class="form-input" id="student-identifier-input" name="student_identifier" placeholder="S2026001" autocapitalize="characters" autocomplete="off">
          <button type="button" class="button button-secondary" id="scan-student-button" aria-label="Scan library card QR"><i data-lucide="scan-line"></i></button>
          <button type="submit" class="button button-primary">Select</button>
        </div>
      </form>
      <div id="selected-student-panel" aria-live="polite" style="margin-top:0.75rem"></div>
    </div>

    <!-- Step 2: Select Book -->
    <div id="select-book-step" hidden>
      <form id="select-book-form" class="form-field" novalidate>
        <label class="form-label" for="book-search-input">2. Select book (barcode, title or ISBN)</label>
        <div class="input-with-button">
          <input class="form-input" id="book-search-input" name="book_search_text" placeholder="LIB-0001 or Atomic Habits" autocomplete="off">
          <button type="button" class="button button-secondary" id="scan-book-button" aria-label="Scan book barcode"><i data-lucide="barcode"></i></button>
          <button type="submit" class="button button-primary">Find</button>
        </div>
      </form>
      <div id="book-search-results" aria-live="polite" style="margin-top:0.75rem"></div>
    </div>
  </div>

  <!-- Step 3: Set Borrowing Date and Due Date -->
  <form id="set-dates-form" class="form-grid has-two-columns" hidden novalidate style="margin-top:1rem">
    <div class="form-field spans-full"><p class="form-label" id="selected-book-summary" style="margin:0"></p></div>
    <div class="form-field">
      <label class="form-label" for="borrowing-date-input">3. Borrowing date</label>
      <input class="form-input" id="borrowing-date-input" type="date" readonly>
    </div>
    <div class="form-field">
      <label class="form-label" for="due-date-input">Due date</label>
      <input class="form-input" id="due-date-input" name="due_date" type="date" required>
      <span class="form-error" data-error-for="due_date" hidden></span>
    </div>
    <div class="form-actions spans-full form-field">
      <button type="submit" class="button button-primary" id="create-borrowing-button"><i data-lucide="book-up"></i> Create borrowing record</button>
    </div>
  </form>

  <div id="create-borrowing-message" aria-live="assertive" style="margin-top:1rem"></div>
</section>

<!-- Flowchart 3.2 Staff: Display Student, Book, Due Date and Status (+ 3.3 / 3.4 actions) -->
<section class="card" aria-labelledby="records-heading">
  <div class="card-header"><h3 id="records-heading">Borrowing &amp; reservation records</h3></div>
  <div class="filter-bar">
    <div class="search-bar"><i data-lucide="search"></i>
      <label for="records-search-input" class="visually-hidden">Search records</label>
      <input class="form-input" id="records-search-input" type="search" placeholder="Student, book or barcode">
    </div>
    <label for="record-type-filter" class="visually-hidden">Record type</label>
    <select class="form-select" id="record-type-filter">
      <option value="">Borrowings &amp; reservations</option><option value="borrowing">Borrowings only</option><option value="reservation">Reservations only</option>
    </select>
    <label for="record-status-filter" class="visually-hidden">Status</label>
    <select class="form-select" id="record-status-filter">
      <option value="active">Active (borrowed / pending)</option><option value="">All statuses</option>
    </select>
  </div>
  <div class="table-wrapper" id="records-container" aria-live="polite"></div>
</section>
</section>

<!-- History tab: past activity of this module, read live from Supabase (js/core/history-view.js) -->
<section id="module-history-panel" role="tabpanel" aria-labelledby="module-history-tab" hidden>
  <div class="card">
    <div class="card-header"><h2 id="module-history-heading">History</h2></div>
    <p class="text-muted" style="margin-top:0">Every returned or lost book, and every reservation that was collected, cancelled or expired.</p>
    <div id="module-history-container"></div>
  </div>
</section>
```

## `js/pages/student/borrowings-and-reservations-page.js`

3.2–3.4 Student: history and My Reservations.

```javascript
/**
 * MODULE 3 (Student) — Borrowing History and My Reservations
 *   3.2 Student  View Borrowing History
 *   3.3 Student  Edit Reservation Details
 *   3.4 Student  Cancel Reservation
 */
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  cancelReservation, getLastPickupDate, isReservationPending, renewBorrowing, retrieveOwnBorrowingRecords,
  retrieveOwnReservations, updateReservationRecord, validateReservationChanges,
} from '../../modules/module-3-borrowing-and-reservations.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, escapeHtml, fetchLibraryPolicies, formatCurrency, formatDate,
  formatDateTime, getBorrowingDisplayStatus, getErrorMessage, getLibraryTodayDateString, icon, openModal, refreshIcons,
  renderEmptyState, renderLoadingState, setButtonLoading, setupTabs, showToast,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadBorrowingHistory } from '../../core/history-sources.js';

const userProfile = await startProtectedPage({ allowedRoles: ['student'], activePageKey: 'borrowings-and-reservations', pageTitle: 'Borrowings & Reservations' });
const libraryPolicies = await fetchLibraryPolicies();

const { selectTab } = setupTabs(document.getElementById('borrowing-tabs'));
if (window.location.hash === '#reservations') selectTab(document.getElementById('reservations-tab'));

document.getElementById('borrowing-rules-text').textContent =
  `Loans last ${libraryPolicies.loan_period_days} days. A reserved book is kept for you for ${libraryPolicies.reservation_hold_days} day(s). `
  + `Late returns cost ${formatCurrency(libraryPolicies.overdue_fine_per_day)}/day.`;

/* =====================================================================
   Flowchart 3.2 Student — View Borrowing History
   Open Borrowing History → Retrieve Own Borrowing Records → Records Found?
     No  → Display No Records Found → End
     Yes → Display Book, Dates and Status → End
   ===================================================================== */
const borrowingHistoryContainer = document.getElementById('borrowing-history-container');

async function viewBorrowingHistory() {
  borrowingHistoryContainer.innerHTML = renderLoadingState();

  // Retrieve Own Borrowing Records
  let borrowingRecords;
  try {
    borrowingRecords = await retrieveOwnBorrowingRecords(userProfile.id);
  } catch (loadError) {
    borrowingHistoryContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load your records', message: getErrorMessage(loadError) });
    refreshIcons();
    return;
  }

  // Decision: Records Found?
  if (borrowingRecords.length === 0) {
    // No → Display No Records Found
    borrowingHistoryContainer.innerHTML = renderEmptyState({ iconName: 'history', title: 'No records found', message: 'Books you borrow at the counter will appear here.' });
    refreshIcons();
    return;
  }

  // Yes → Display Book, Dates and Status
  borrowingHistoryContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Your borrowing history</caption>
      <thead><tr><th>Book</th><th>Borrowed</th><th>Due</th><th>Returned</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${borrowingRecords.map((borrowing) => {
        const displayStatus = getBorrowingDisplayStatus(borrowing);
        const canRenew = borrowing.borrowing_status === 'borrowed' && displayStatus !== 'overdue' && borrowing.renewal_count < libraryPolicies.maximum_renewals;
        return `
        <tr>
          <td data-label="Book"><span class="table-primary-text">${escapeHtml(borrowing.book_items.books.title)}</span><br><small>${escapeHtml(borrowing.book_items.item_barcode)}</small></td>
          <td data-label="Borrowed">${formatDate(borrowing.borrowed_at)}</td>
          <td data-label="Due">${formatDate(borrowing.due_date)}</td>
          <td data-label="Returned">${borrowing.returned_at ? formatDate(borrowing.returned_at) : '—'}</td>
          <td data-label="Status">${createStatusBadge(displayStatus)}</td>
          <td class="table-actions">${canRenew ? `<button class="button button-ghost button-small" data-renew-borrowing="${borrowing.id}">${icon('refresh-cw')} Renew</button>` : ''}</td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
  refreshIcons();
}

// Self-renewal from the library's DFD (not part of flowchart 3.2): one renewal while not overdue
borrowingHistoryContainer.addEventListener('click', async (event) => {
  const renewButton = event.target.closest('[data-renew-borrowing]');
  if (!renewButton) return;
  setButtonLoading(renewButton, true, 'Renewing…');
  try {
    const newDueDate = await renewBorrowing(renewButton.dataset.renewBorrowing);
    showToast(`Renewed. New due date: ${formatDate(newDueDate)}.`);
  } catch (renewError) {
    showToast(getErrorMessage(renewError), 'error');
  }
  viewBorrowingHistory();
});

/* ---------------------------------------------------------------------
   Open My Reservations (shared start of flowcharts 3.3 and 3.4)
   --------------------------------------------------------------------- */
const myReservationsContainer = document.getElementById('my-reservations-container');
let myReservations = [];

async function openMyReservations() {
  myReservationsContainer.innerHTML = renderLoadingState();
  try {
    myReservations = await retrieveOwnReservations(userProfile.id);
  } catch (loadError) {
    myReservationsContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load reservations', message: getErrorMessage(loadError) });
    refreshIcons();
    return;
  }

  let pendingCount = 0;
  for (const reservation of myReservations) {
    if (isReservationPending(reservation)) pendingCount += 1;
  }
  document.getElementById('pending-reservations-count').textContent = pendingCount;

  if (myReservations.length === 0) {
    myReservationsContainer.innerHTML = renderEmptyState({
      iconName: 'bookmark', title: 'No reservations yet', message: 'Reserve a book that is on the shelf and we will keep it for you.',
      actionHtml: '<a class="button button-secondary button-small" href="../shared/catalog.html">Open catalogue</a>',
    });
    refreshIcons();
    return;
  }

  myReservationsContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Your reservations</caption>
      <thead><tr><th>Book</th><th>Reserved</th><th>Pickup</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${myReservations.map((reservation) => `
        <tr>
          <td data-label="Book"><span class="table-primary-text">${escapeHtml(reservation.books.title)}</span><br>
            <small>${escapeHtml(reservation.books.shelf_location || '')}${reservation.book_items ? ` · copy ${escapeHtml(reservation.book_items.item_barcode)}` : ''}</small></td>
          <td data-label="Reserved">${formatDate(reservation.reserved_at)}</td>
          <td data-label="Pickup">${isReservationPending(reservation)
            ? `Planned ${formatDate(reservation.preferred_pickup_date)}<br><small>collect by ${formatDateTime(reservation.hold_expires_at)}</small>`
            : '—'}${reservation.reservation_note ? `<br><small>Note: ${escapeHtml(reservation.reservation_note)}</small>` : ''}</td>
          <td data-label="Status">${createStatusBadge(reservation.reservation_status)}</td>
          <td class="table-actions">
            ${isReservationPending(reservation) ? `<button class="button button-secondary button-small" data-edit-reservation="${reservation.id}">${icon('pencil')} Edit</button>` : ''}
            <button class="button button-ghost button-small" data-cancel-reservation="${reservation.id}">${icon('x')} Cancel</button>
          </td>
        </tr>`).join('')}</tbody>
    </table>`;
  refreshIcons();
}

// Input: Select Reservation
myReservationsContainer.addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-edit-reservation]');
  const cancelButton = event.target.closest('[data-cancel-reservation]');
  if (editButton) editReservationDetailsFlow(myReservations.find((reservation) => reservation.id === editButton.dataset.editReservation));
  if (cancelButton) cancelReservationFlow(myReservations.find((reservation) => reservation.id === cancelButton.dataset.cancelReservation));
});

/* =====================================================================
   Flowchart 3.3 Student — Edit Reservation Details
   Select Reservation → Edit Reservation Details → Valid Changes?
     No  → Show Error Message → back to Edit Reservation Details
     Yes → Confirm Changes?  No → End
                             Yes → Update Reservation Record → Show Success Message → End
   ===================================================================== */
async function editReservationDetailsFlow(reservation) {
  const lastPickupDate = getLastPickupDate(reservation);
  const { modalElement, closeModal } = openModal({
    title: 'Edit reservation details',
    bodyHtml: `
      <p><strong>${escapeHtml(reservation.books.title)}</strong></p>
      <div id="edit-reservation-message" aria-live="assertive"></div>
      <form id="edit-reservation-form" class="form-grid" novalidate>
        <div class="form-field"><label class="form-label" for="pickup-date-input">Planned pickup date</label>
          <input class="form-input" id="pickup-date-input" name="preferred_pickup_date" type="date"
                 value="${reservation.preferred_pickup_date || ''}" min="${getLibraryTodayDateString()}" max="${lastPickupDate}">
          <span class="form-help">You can collect it until ${formatDate(lastPickupDate)}.</span>
          <span class="form-error" data-error-for="preferred_pickup_date" hidden></span></div>
        <div class="form-field"><label class="form-label" for="reservation-note-input">Note for the library (optional)</label>
          <textarea class="form-textarea" id="reservation-note-input" name="reservation_note" maxlength="300">${escapeHtml(reservation.reservation_note || '')}</textarea>
          <span class="form-error" data-error-for="reservation_note" hidden></span></div>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-primary" type="submit" form="edit-reservation-form">Save changes</button>',
    onClose: () => editFormWaiter.cancel(),
  });
  const editForm = modalElement.querySelector('#edit-reservation-form');
  const editFormWaiter = createFormSubmissionWaiter(editForm);

  // The "No" arrow of "Valid Changes?" returns to this loop
  while (true) {
    // Input: Edit Reservation Details
    const reservationChanges = await editFormWaiter.nextSubmission();
    if (reservationChanges === null) return; // dialog closed → End

    // Decision: Valid Changes?
    const validationErrors = validateReservationChanges(reservationChanges, reservation);
    for (const errorElement of editForm.querySelectorAll('[data-error-for]')) {
      const message = validationErrors[errorElement.dataset.errorFor] || '';
      errorElement.textContent = message;
      errorElement.hidden = !message;
    }
    if (Object.keys(validationErrors).length > 0) {
      // No → Show Error Message → back to Edit Reservation Details
      modalElement.querySelector('#edit-reservation-message').innerHTML = `<div class="notice is-danger" style="margin-bottom:1rem">${icon('circle-alert')}<p>Please fix the highlighted details.</p></div>`;
      refreshIcons();
      continue;
    }

    // Yes → Decision: Confirm Changes?
    const isChangeConfirmed = await confirmAction({
      title: 'Confirm changes?',
      message: `Planned pickup on ${formatDate(reservationChanges.preferred_pickup_date)}${reservationChanges.reservation_note ? ' with your note' : ''}.`,
      confirmLabel: 'Yes, save',
    });
    if (!isChangeConfirmed) {
      closeModal(); // No → End
      return;
    }

    // Yes → Update Reservation Record
    try {
      await updateReservationRecord(reservation.id, reservationChanges);
      closeModal();
      // Output: Show Success Message → End
      showToast('Reservation updated.');
    } catch (updateError) {
      showToast(getErrorMessage(updateError), 'error');
    }
    openMyReservations();
    return;
  }
}

/* =====================================================================
   Flowchart 3.4 Student — Cancel Reservation
   Select Reservation → Reservation Pending?
     No  → Display Cancellation Not Allowed → End
     Yes → Confirm Cancellation?  No → End
                                  Yes → Cancel Reservation → Update Book Availability
                                        → Display Cancellation Status → End
   ===================================================================== */
async function cancelReservationFlow(reservation) {
  // Decision: Reservation Pending?
  if (!isReservationPending(reservation)) {
    // No → Display Cancellation Not Allowed → End
    showToast(`Cancellation not allowed: this reservation is already ${reservation.reservation_status}.`, 'warning');
    return;
  }

  // Yes → Decision: Confirm Cancellation?
  const isCancellationConfirmed = await confirmAction({
    title: 'Confirm cancellation?',
    message: `Cancel your reservation for "${reservation.books.title}"? The copy will go back on the shelf for others.`,
    confirmLabel: 'Cancel reservation', isDanger: true,
  });
  if (!isCancellationConfirmed) {
    return; // No → End
  }

  // Yes → Cancel Reservation → Update Book Availability (one database call)
  try {
    const cancellationResult = await cancelReservation(reservation.id);
    // Output: Display Cancellation Status → End
    showToast(`Reservation ${cancellationResult.reservation_status}. The book is available to others again.`);
  } catch (cancelError) {
    showToast(getErrorMessage(cancelError), 'error');
  }
  openMyReservations();
}

/* ---------------- Start ---------------- */
viewBorrowingHistory();
openMyReservations();

subscribeToTableChanges({
  channelName: 'my-borrowings-and-reservations',
  tableNames: ['borrowings', 'reservations'],
  onChange: () => Promise.all([viewBorrowingHistory(), openMyReservations()]),
});

// History tab (Module 3): returned / lost books and closed reservations
startHistoryTab({ loadHistoryItems: () => loadBorrowingHistory({ userId: userProfile.id }), realtimeTables: ['borrowings', 'reservations'] });
```

## `pages/student/borrowings-and-reservations.html`

Borrowing & Reservations page. (page body; the build adds the shared `<head>` and layout)

```html
<!-- title: Borrowings & Reservations | layout: application | script: student/borrowings-and-reservations-page.js -->
<div class="page-header">
  <div>
    <h2>Borrowings &amp; reservations</h2>
    <p id="borrowing-rules-text">Your borrowing history and reservations.</p>
  </div>
  <a class="button button-secondary" href="../shared/catalog.html"><i data-lucide="search"></i> Reserve a book</a>
</div>

<div class="tab-list" role="tablist" aria-label="Borrowing sections" id="borrowing-tabs">
  <button class="tab-button" role="tab" id="history-tab" aria-controls="history-panel" aria-selected="true" data-tab-key="history">My borrowings</button>
  <button class="tab-button" role="tab" id="reservations-tab" aria-controls="reservations-panel" aria-selected="false" tabindex="-1" data-tab-key="reservations">My reservations <span class="tab-count" id="pending-reservations-count">0</span></button>
  <button class="tab-button" role="tab" id="module-history-tab" aria-controls="module-history-panel" aria-selected="false" tabindex="-1" data-tab-key="module-history"><i data-lucide="history"></i> History</button>
</div>

<!-- Flowchart 3.2 Student -->
<section id="history-panel" role="tabpanel" aria-labelledby="history-tab" class="card">
  <div class="table-wrapper" id="borrowing-history-container" aria-live="polite"></div>
</section>

<!-- Flowcharts 3.3 and 3.4 Student -->
<section id="reservations-panel" role="tabpanel" aria-labelledby="reservations-tab" class="card" hidden>
  <div class="table-wrapper" id="my-reservations-container" aria-live="polite"></div>
</section>

<!-- History tab: past activity of this module, read live from Supabase (js/core/history-view.js) -->
<section id="module-history-panel" role="tabpanel" aria-labelledby="module-history-tab" hidden>
  <div class="card">
    <div class="card-header"><h2 id="module-history-heading">History</h2></div>
    <p class="text-muted" style="margin-top:0">Books you returned (or reported lost) and reservations that were collected, cancelled or expired.</p>
    <div id="module-history-container"></div>
  </div>
</section>
```

## `js/pages/staff/fines-management-page.js`

4.1–4.5 Staff: Fine Management, report, fine rules.

```javascript
/**
 * MODULE 4 (Staff) — Fine Management
 *   4.1 Staff  Create Fine Record
 *   4.2 Staff  View Fine and Payment Records
 *   4.3 Staff  Edit Fine Amount or Payment Status (this is where payment requests are approved)
 *   4.4 Staff  Delete Fine Record
 *   4.5 Staff  Generate Fine Report
 * Also kept: the automatic overdue fine calculator and the library rules (configurable daily rate).
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { findStudentByIdentifier } from '../../core/library-records-helpers.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  FINE_STATUS_OPTIONS, FINE_TYPE_LABELS, PAYMENT_METHOD_LABELS, calculateFineReport, createFineRecord, deleteFineRecord,
  findPendingPaymentRequest, getFinePaymentStatus, retrieveAllFineAndPaymentRecords, retrieveFineAndPaymentRecords,
  retrieveStudentBorrowingRecords, updateFineRecord, updateOutstandingBalance, validateFineChanges, validatePenaltyDetails,
} from '../../modules/module-4-fines-and-payments.js';
import {
  calculateOverdueFine, confirmAction, createFormSubmissionWaiter, createStatusBadge, debounce, escapeHtml, fetchLibraryPolicies,
  formatCurrency, formatDate, formatDateTime, formatStatusLabel, getErrorMessage, getFormValues, getLibraryTodayDateString, icon,
  openModal, refreshIcons, renderEmptyState, renderLoadingState, setButtonLoading, setupTabs, showToast,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadFineHistory } from '../../core/history-sources.js';

// Start → Open Fine Management
await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'fines-management', pageTitle: 'Fine Management' });
let libraryPolicies = await fetchLibraryPolicies();
const currencyCode = libraryPolicies.currency_code;
const { selectTab } = setupTabs(document.getElementById('fine-management-tabs'));
if (window.location.hash === '#report') selectTab(document.getElementById('report-tab'));

const fineSearchInput = document.getElementById('fine-search-input');
fineSearchInput.value = new URLSearchParams(window.location.search).get('student') || '';

let allFines = [];
let allPaymentRequests = [];

/** Show a validation message under each field that has data-error-for="<name>". */
function showFieldErrors(formElement, validationErrors) {
  for (const errorElement of formElement.querySelectorAll('[data-error-for]')) {
    const message = validationErrors[errorElement.dataset.errorFor] || '';
    errorElement.textContent = message;
    errorElement.hidden = !message;
  }
}

function showModalMessage(modalElement, message, variant = 'is-danger') {
  modalElement.querySelector('.modal-message').innerHTML = message
    ? `<div class="notice ${variant}" style="margin-bottom:1rem">${icon('circle-alert')}<p>${escapeHtml(message)}</p></div>` : '';
  refreshIcons();
}

/* =====================================================================
   Flowchart 4.2 Staff — View Fine and Payment Records
   Open Fine Management → Retrieve Fine and Payment Records → Records Found?
     No  → Display No Records Found → End
     Yes → Display Student, Fine Amount and Payment Status → End
   ===================================================================== */
const finesContainer = document.getElementById('fines-container');

async function viewFineAndPaymentRecords() {
  finesContainer.innerHTML = renderLoadingState();

  // Retrieve Fine and Payment Records
  try {
    const fineAndPaymentRecords = await retrieveFineAndPaymentRecords();
    allFines = fineAndPaymentRecords.fines;
    allPaymentRequests = fineAndPaymentRecords.paymentRequests;
  } catch (loadError) {
    finesContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load fines', message: getErrorMessage(loadError) });
    refreshIcons();
    return;
  }

  let pendingRequestCount = 0;
  for (const paymentRequest of allPaymentRequests) {
    if (paymentRequest.request_status === 'pending') pendingRequestCount += 1;
  }
  document.getElementById('pending-requests-count').textContent = pendingRequestCount;
  displayFineRecords();
}

function displayFineRecords() {
  // Filters above the table
  const searchText = fineSearchInput.value.trim().toLowerCase();
  const paymentStatusFilter = document.getElementById('payment-status-filter').value;
  const shownFines = [];
  for (const fine of allFines) {
    const paymentStatus = getFinePaymentStatus(fine, allPaymentRequests);
    if (paymentStatusFilter && paymentStatus !== paymentStatusFilter) continue;
    const studentText = `${fine.profiles.full_name} ${fine.profiles.library_identifier}`.toLowerCase();
    if (searchText && !studentText.includes(searchText)) continue;
    shownFines.push(fine);
  }

  // Decision: Records Found?
  if (shownFines.length === 0) {
    // No → Display No Records Found
    finesContainer.innerHTML = renderEmptyState({ iconName: 'receipt', title: 'No records found' });
    refreshIcons();
    return;
  }

  // Yes → Display Student, Fine Amount and Payment Status
  finesContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Fine and payment records</caption>
      <thead><tr><th>Student</th><th>Fine</th><th>Fine amount</th><th>Payment status</th><th>Outstanding balance</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${shownFines.map((fine) => {
        const paymentStatus = getFinePaymentStatus(fine, allPaymentRequests);
        const bookTitle = fine.borrowings?.book_items?.books?.title;
        return `
        <tr>
          <td data-label="Student"><span class="table-primary-text">${escapeHtml(fine.profiles.full_name)}</span><br><small>${escapeHtml(fine.profiles.library_identifier)}</small></td>
          <td data-label="Fine">${escapeHtml(FINE_TYPE_LABELS[fine.fine_type] || fine.fine_type)}${bookTitle ? ` · ${escapeHtml(bookTitle)}` : ''}<br><small>${escapeHtml(fine.fine_reason || '')} · ${formatDate(fine.issued_at)}</small></td>
          <td data-label="Fine amount"><strong>${formatCurrency(fine.fine_amount, currencyCode)}</strong></td>
          <td data-label="Payment status">${createStatusBadge(paymentStatus, paymentStatus === 'pending' ? 'Payment pending' : null)}</td>
          <td data-label="Outstanding balance">${formatCurrency(fine.profiles.outstanding_fine_balance, currencyCode)}</td>
          <td class="table-actions">
            <button class="button button-secondary button-small" data-edit-fine="${fine.id}">${icon('pencil')} Edit</button>
            <button class="button button-ghost button-small" data-delete-fine="${fine.id}" aria-label="Delete fine">${icon('trash-2')}</button>
          </td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
  refreshIcons();
}

// Input: Select Fine Record
finesContainer.addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-edit-fine]');
  const deleteButton = event.target.closest('[data-delete-fine]');
  if (editButton) editFineRecordFlow(allFines.find((fine) => fine.id === editButton.dataset.editFine));
  if (deleteButton) deleteFineRecordFlow(allFines.find((fine) => fine.id === deleteButton.dataset.deleteFine));
});

/* =====================================================================
   Flowchart 4.1 Staff — Create Fine Record
   Select Student → Select Borrowing Record → Enter Penalty Details and Fine Amount → Valid Details?
     No  → Show Error Message → back to Enter Penalty Details and Fine Amount
     Yes → Create Fine Record → Update Outstanding Balance → Show Success Message → End
   ===================================================================== */
async function createFineRecordFlow() {
  const { modalElement, closeModal } = openModal({
    title: 'Create fine',
    isWide: true,
    bodyHtml: `
      <div class="modal-message" aria-live="assertive"></div>
      <form id="fine-student-form" class="form-field" novalidate>
        <label class="form-label" for="fine-student-input">1. Select student (Student ID)</label>
        <div class="input-with-button">
          <input class="form-input" id="fine-student-input" name="student_identifier" placeholder="S2026001" autocapitalize="characters" autocomplete="off">
          <button class="button button-secondary" type="submit">Select</button>
        </div>
      </form>
      <form id="penalty-details-form" class="form-grid has-two-columns" hidden novalidate style="margin-top:1rem">
        <p class="form-field spans-full" id="selected-fine-student" style="margin:0"></p>
        <div class="form-field spans-full"><label class="form-label" for="fine-borrowing-select">2. Select borrowing record</label>
          <select class="form-select" id="fine-borrowing-select" name="borrowing_id"></select>
          <span class="form-error" data-error-for="borrowing_id" hidden></span></div>
        <div class="form-field"><label class="form-label" for="fine-type-select">3. Penalty type</label>
          <select class="form-select" id="fine-type-select" name="fine_type">
            <option value="">Choose…</option>
            ${Object.entries(FINE_TYPE_LABELS).map(([fineType, label]) => `<option value="${fineType}">${label}</option>`).join('')}
          </select><span class="form-error" data-error-for="fine_type" hidden></span></div>
        <div class="form-field"><label class="form-label" for="fine-amount-input">Fine amount (${currencyCode})</label>
          <input class="form-input" id="fine-amount-input" name="fine_amount" inputmode="decimal" placeholder="10.00">
          <span class="form-error" data-error-for="fine_amount" hidden></span></div>
        <div class="form-field spans-full"><label class="form-label" for="fine-reason-input">Penalty details</label>
          <textarea class="form-textarea" id="fine-reason-input" name="fine_reason" placeholder="e.g. Water damage to the cover and pages 10–40"></textarea>
          <span class="form-error" data-error-for="fine_reason" hidden></span></div>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-primary" type="submit" form="penalty-details-form" id="save-fine-button" hidden>Create fine</button>',
    onClose: () => { studentFormWaiter.cancel(); penaltyFormWaiter.cancel(); },
  });
  const studentForm = modalElement.querySelector('#fine-student-form');
  const penaltyForm = modalElement.querySelector('#penalty-details-form');
  const studentFormWaiter = createFormSubmissionWaiter(studentForm);
  const penaltyFormWaiter = createFormSubmissionWaiter(penaltyForm);

  // Input: Select Student — and Select Borrowing Record (a fine needs one of the student's borrowings)
  let student = null;
  let borrowingRecords = [];
  while (true) {
    const studentFormValues = await studentFormWaiter.nextSubmission();
    if (studentFormValues === null) return;
    student = await findStudentByIdentifier(studentFormValues.student_identifier);
    if (!student) {
      showModalMessage(modalElement, `No student found with ID ${studentFormValues.student_identifier.toUpperCase()}.`);
      continue;
    }
    borrowingRecords = await retrieveStudentBorrowingRecords(student.id);
    if (borrowingRecords.length === 0) {
      showModalMessage(modalElement, `${student.full_name} has no borrowing records, so there is nothing to fine. Select another student.`);
      continue;
    }
    break;
  }
  showModalMessage(modalElement, '');
  modalElement.querySelector('#selected-fine-student').innerHTML =
    `Student: <strong>${escapeHtml(student.full_name)}</strong> (${escapeHtml(student.library_identifier)}) · outstanding ${formatCurrency(student.outstanding_fine_balance, currencyCode)}`;
  modalElement.querySelector('#fine-borrowing-select').innerHTML = '<option value="">Choose…</option>' + borrowingRecords.map((borrowing) =>
    `<option value="${borrowing.id}">${escapeHtml(borrowing.book_items.books.title)} (${escapeHtml(borrowing.book_items.item_barcode)}) · borrowed ${formatDate(borrowing.borrowed_at)} · ${formatStatusLabel(borrowing.borrowing_status)}</option>`).join('');
  studentForm.querySelectorAll('input, button').forEach((formControl) => { formControl.disabled = true; });
  penaltyForm.hidden = false;
  modalElement.querySelector('#save-fine-button').hidden = false;

  // The "No" arrow of "Valid Details?" returns to this loop
  while (true) {
    // Input: Enter Penalty Details and Fine Amount
    const penaltyDetails = await penaltyFormWaiter.nextSubmission();
    if (penaltyDetails === null) return;

    // Decision: Valid Details?
    const validationErrors = validatePenaltyDetails(penaltyDetails);
    showFieldErrors(penaltyForm, validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      // No → Show Error Message → back to Enter Penalty Details and Fine Amount
      showModalMessage(modalElement, 'Please fix the highlighted details.');
      continue;
    }

    const saveButton = modalElement.querySelector('#save-fine-button');
    setButtonLoading(saveButton, true, 'Creating…');
    try {
      // Yes → Create Fine Record
      await createFineRecord(student.id, penaltyDetails);
      // Update Outstanding Balance
      const newOutstandingBalance = await updateOutstandingBalance(student.id);
      closeModal();
      // Output: Show Success Message → End
      showToast(`Fine of ${formatCurrency(penaltyDetails.fine_amount, currencyCode)} created. ${student.full_name}'s outstanding balance is now ${formatCurrency(newOutstandingBalance, currencyCode)}.`);
      viewFineAndPaymentRecords();
      return;
    } catch (createError) {
      setButtonLoading(saveButton, false);
      showModalMessage(modalElement, getErrorMessage(createError));
    }
  }
}
document.getElementById('create-fine-button').addEventListener('click', createFineRecordFlow);

/* =====================================================================
   Flowchart 4.3 Staff — Edit Fine Amount or Payment Status
   Select Fine Record → Edit Fine Amount or Payment Status → Valid Changes?
     No  → Show Error Message → back to Edit Fine Amount or Payment Status
     Yes → Update Fine Record → Update Outstanding Balance → Show Success Message → End
   Setting the status to Paid approves the student's pending payment request; Waived rejects it.
   ===================================================================== */
async function editFineRecordFlow(fine) {
  const pendingPaymentRequest = findPendingPaymentRequest(allPaymentRequests, fine.id);
  const { modalElement, closeModal } = openModal({
    title: 'Edit fine',
    bodyHtml: `
      <div class="modal-message" aria-live="assertive"></div>
      <p><strong>${escapeHtml(fine.profiles.full_name)}</strong> (${escapeHtml(fine.profiles.library_identifier)})<br>
        ${escapeHtml(FINE_TYPE_LABELS[fine.fine_type] || fine.fine_type)} — ${escapeHtml(fine.fine_reason || '')}</p>
      ${pendingPaymentRequest ? `
        <div class="notice" style="margin-bottom:1rem">${icon('hourglass')}<div>
          <p><strong>Payment request pending:</strong> ${formatCurrency(pendingPaymentRequest.payment_amount, currencyCode)} by ${escapeHtml(PAYMENT_METHOD_LABELS[pendingPaymentRequest.payment_method])}</p>
          <p>Reference <strong>${escapeHtml(pendingPaymentRequest.payment_reference)}</strong>, paid ${formatDate(pendingPaymentRequest.payment_date)}, sent ${formatDateTime(pendingPaymentRequest.created_at)}.</p>
          <p>Check the payment, then set the status to <strong>Paid</strong> to approve it (or <strong>Waived</strong>).</p></div></div>` : ''}
      <form id="edit-fine-form" class="form-grid has-two-columns" novalidate>
        <div class="form-field"><label class="form-label" for="edit-fine-amount">Fine amount (${currencyCode})</label>
          <input class="form-input" id="edit-fine-amount" name="fine_amount" inputmode="decimal" value="${Number(fine.fine_amount).toFixed(2)}">
          <span class="form-error" data-error-for="fine_amount" hidden></span></div>
        <div class="form-field"><label class="form-label" for="edit-fine-status">Payment status</label>
          <select class="form-select" id="edit-fine-status" name="fine_status">
            ${FINE_STATUS_OPTIONS.map((fineStatus) => `<option value="${fineStatus}" ${fine.fine_status === fineStatus ? 'selected' : ''}>${formatStatusLabel(fineStatus)}</option>`).join('')}
          </select><span class="form-error" data-error-for="fine_status" hidden></span></div>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-primary" type="submit" form="edit-fine-form" id="update-fine-button">Save changes</button>',
    onClose: () => editFormWaiter.cancel(),
  });
  const editForm = modalElement.querySelector('#edit-fine-form');
  const editFormWaiter = createFormSubmissionWaiter(editForm);

  // The "No" arrow of "Valid Changes?" returns to this loop
  while (true) {
    // Input: Edit Fine Amount or Payment Status
    const fineChanges = await editFormWaiter.nextSubmission();
    if (fineChanges === null) return;

    // Decision: Valid Changes?
    const validationErrors = validateFineChanges(fineChanges, fine, pendingPaymentRequest);
    showFieldErrors(editForm, validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      // No → Show Error Message → back to Edit Fine Amount or Payment Status
      showModalMessage(modalElement, 'Please fix the highlighted changes.');
      continue;
    }

    const updateButton = modalElement.querySelector('#update-fine-button');
    setButtonLoading(updateButton, true, 'Saving…');
    try {
      // Yes → Update Fine Record
      await updateFineRecord(fine.id, fineChanges);
      // Update Outstanding Balance
      const newOutstandingBalance = await updateOutstandingBalance(fine.user_id);
      closeModal();
      // Output: Show Success Message → End
      let successMessage = `Fine updated (${formatStatusLabel(fineChanges.fine_status)}).`;
      if (pendingPaymentRequest && fineChanges.fine_status === 'paid') successMessage += ' The payment request was approved.';
      if (pendingPaymentRequest && fineChanges.fine_status === 'waived') successMessage += ' The payment request was rejected.';
      showToast(`${successMessage} Outstanding balance: ${formatCurrency(newOutstandingBalance, currencyCode)}.`);
      viewFineAndPaymentRecords();
      return;
    } catch (updateError) {
      setButtonLoading(updateButton, false);
      showModalMessage(modalElement, getErrorMessage(updateError));
    }
  }
}

/* =====================================================================
   Flowchart 4.4 Staff — Delete Fine Record
   Select Fine Record → Confirm Deletion?
     No  → End
     Yes → Delete Fine Record → Update Outstanding Balance → Show Success Message → End
   ===================================================================== */
async function deleteFineRecordFlow(fine) {
  // Decision: Confirm Deletion?
  const isDeletionConfirmed = await confirmAction({
    title: 'Confirm deletion?',
    message: `Delete ${fine.profiles.full_name}'s ${formatCurrency(fine.fine_amount, currencyCode)} fine? Its payment requests are deleted too. This cannot be undone.`,
    confirmLabel: 'Delete fine', isDanger: true,
  });
  if (!isDeletionConfirmed) {
    return; // No → End
  }

  try {
    // Yes → Delete Fine Record
    await deleteFineRecord(fine.id);
    // Update Outstanding Balance
    const newOutstandingBalance = await updateOutstandingBalance(fine.user_id);
    // Output: Show Success Message → End
    showToast(`Fine deleted. ${fine.profiles.full_name}'s outstanding balance is now ${formatCurrency(newOutstandingBalance, currencyCode)}.`);
  } catch (deleteError) {
    showToast(getErrorMessage(deleteError), 'error');
  }
  viewFineAndPaymentRecords();
}

/* =====================================================================
   Flowchart 4.5 Staff — Generate Fine Report
   Select Generate Fine Report → Retrieve All Fine and Payment Records → Calculate Total Fine Amount
   → Calculate Paid and Outstanding Amounts → Generate Fine Report → Display Fine Report → End
   ===================================================================== */
async function generateFineReportFlow() {
  const reportContainer = document.getElementById('fine-report-container');
  const generateButton = document.getElementById('generate-report-button');
  setButtonLoading(generateButton, true, 'Generating…');
  try {
    // Retrieve All Fine and Payment Records
    const { fines, paymentRequests } = await retrieveAllFineAndPaymentRecords();
    // Calculate Total Fine Amount → Calculate Paid and Outstanding Amounts → Generate Fine Report
    const fineReport = calculateFineReport(fines, paymentRequests);

    // Output: Display Fine Report → End
    reportContainer.innerHTML = `
      <div class="card" style="margin-bottom:1rem">
        <h3 style="margin-bottom:0.25rem">Fine report</h3>
        <p class="text-muted" style="margin:0">Generated ${formatDateTime(fineReport.generatedAt)} · ${fineReport.fineCount} fine(s)</p>
      </div>
      <div class="grid grid-four-columns" style="margin-bottom:1rem">
        <div class="card statistic-card"><span class="statistic-icon">${icon('sigma')}</span><span><span class="statistic-value">${formatCurrency(fineReport.totalFineAmount, currencyCode)}</span><br><span class="statistic-label">Total fine amount</span></span></div>
        <div class="card statistic-card"><span class="statistic-icon is-success">${icon('circle-check')}</span><span><span class="statistic-value">${formatCurrency(fineReport.paidAmount, currencyCode)}</span><br><span class="statistic-label">Paid</span></span></div>
        <div class="card statistic-card"><span class="statistic-icon is-danger">${icon('hourglass')}</span><span><span class="statistic-value">${formatCurrency(fineReport.outstandingAmount, currencyCode)}</span><br><span class="statistic-label">Outstanding (${formatCurrency(fineReport.pendingPaymentAmount, currencyCode)} awaiting approval)</span></span></div>
        <div class="card statistic-card"><span class="statistic-icon">${icon('hand-heart')}</span><span><span class="statistic-value">${formatCurrency(fineReport.waivedAmount, currencyCode)}</span><br><span class="statistic-label">Waived</span></span></div>
      </div>
      <div class="card">
        <div class="card-header"><h3>By student</h3></div>
        ${fineReport.studentRows.length === 0 ? '<p class="text-muted">No fines recorded.</p>' : `
        <table class="data-table is-responsive">
          <thead><tr><th>Student</th><th>Fines</th><th>Total</th><th>Paid</th><th>Outstanding</th></tr></thead>
          <tbody>${fineReport.studentRows.map((studentRow) => `
            <tr>
              <td data-label="Student"><span class="table-primary-text">${escapeHtml(studentRow.studentName)}</span><br><small>${escapeHtml(studentRow.studentIdentifier)}</small></td>
              <td data-label="Fines">${studentRow.fineCount}</td>
              <td data-label="Total">${formatCurrency(studentRow.totalAmount, currencyCode)}</td>
              <td data-label="Paid">${formatCurrency(studentRow.paidAmount, currencyCode)}</td>
              <td data-label="Outstanding"><strong>${formatCurrency(studentRow.outstandingAmount, currencyCode)}</strong></td>
            </tr>`).join('')}</tbody>
        </table>`}
      </div>`;
    document.getElementById('print-report-button').hidden = false;
    refreshIcons();
  } catch (reportError) {
    showToast(getErrorMessage(reportError), 'error');
  } finally {
    setButtonLoading(generateButton, false);
  }
}
document.getElementById('generate-report-button').addEventListener('click', generateFineReportFlow);
document.getElementById('print-report-button').addEventListener('click', () => window.print());

/* ================= Automatic overdue fine calculator (library rule) ================= */
const calculatorDueDateInput = document.getElementById('calculator-due-date');
const calculatorReturnDateInput = document.getElementById('calculator-return-date');
calculatorDueDateInput.value = getLibraryTodayDateString(-10);
calculatorReturnDateInput.value = getLibraryTodayDateString();

function updateFineCalculator() {
  if (!calculatorDueDateInput.value || !calculatorReturnDateInput.value) return;
  const { daysLate, fineAmount, isCapped } = calculateOverdueFine(calculatorDueDateInput.value, calculatorReturnDateInput.value, libraryPolicies);
  document.getElementById('fine-calculator-result').innerHTML = `
    <div class="notice ${fineAmount ? 'is-warning' : 'is-success'}">${icon(fineAmount ? 'receipt' : 'circle-check')}
      <div>
        <p style="font-size:1.4rem;font-weight:700">${formatCurrency(fineAmount, currencyCode)}</p>
        <p>${daysLate} day(s) late × ${formatCurrency(libraryPolicies.overdue_fine_per_day, currencyCode)}/day${isCapped ? ` — capped at the ${formatCurrency(libraryPolicies.maximum_fine_per_item, currencyCode)} maximum` : ''}.</p>
      </div>
    </div>`;
  refreshIcons();
}
calculatorDueDateInput.addEventListener('input', updateFineCalculator);
calculatorReturnDateInput.addEventListener('input', updateFineCalculator);

/* ================= Library rules (library_policies table — configurable daily fine rate) ================= */
const POLICY_FIELDS = [
  { fieldName: 'loan_period_days', label: 'Loan period (days)', step: 1 },
  { fieldName: 'maximum_active_borrowings', label: 'Max books per student', step: 1 },
  { fieldName: 'maximum_renewals', label: 'Renewals allowed', step: 1 },
  { fieldName: 'renewal_extension_days', label: 'Days added per renewal', step: 1 },
  { fieldName: 'overdue_fine_per_day', label: `Overdue fine per day (${currencyCode})`, step: 0.1 },
  { fieldName: 'maximum_fine_per_item', label: `Max overdue fine per book (${currencyCode})`, step: 0.5 },
  { fieldName: 'reservation_hold_days', label: 'Reservation pickup window (days)', step: 1 },
  { fieldName: 'maximum_booking_hours_per_day', label: 'Room hours per student per day', step: 1 },
  { fieldName: 'library_opening_hour', label: 'Opening hour (0–23)', step: 1 },
  { fieldName: 'library_closing_hour', label: 'Closing hour (1–24)', step: 1 },
];
const policiesForm = document.getElementById('library-policies-form');
policiesForm.innerHTML = POLICY_FIELDS.map((policyField) => `
  <div class="form-field"><label class="form-label" for="policy-${policyField.fieldName}">${policyField.label}</label>
    <input class="form-input" id="policy-${policyField.fieldName}" name="${policyField.fieldName}" type="number" min="0" step="${policyField.step}" value="${libraryPolicies[policyField.fieldName]}" required></div>`).join('')
  + '<div class="form-actions spans-full form-field"><button class="button button-primary" type="submit" id="save-policies-button">Save rules</button></div>';

policiesForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const formValues = getFormValues(policiesForm);
  const updatedPolicies = {};
  for (const policyField of POLICY_FIELDS) {
    updatedPolicies[policyField.fieldName] = Number(formValues[policyField.fieldName]);
  }
  if (updatedPolicies.library_opening_hour >= updatedPolicies.library_closing_hour) return showToast('Opening hour must be before closing hour.', 'error');

  const saveButton = document.getElementById('save-policies-button');
  setButtonLoading(saveButton, true, 'Saving…');
  const { data, error } = await supabaseClient.from('library_policies').update(updatedPolicies).eq('id', 1).select().single();
  setButtonLoading(saveButton, false);
  if (error) return showToast(getErrorMessage(error), 'error');
  libraryPolicies = data;
  updateFineCalculator();
  showToast('Library rules updated. New loans, fines and bookings will use them.');
});

/* ================= Start ================= */
document.getElementById('payment-status-filter').addEventListener('change', displayFineRecords);
fineSearchInput.addEventListener('input', debounce(displayFineRecords));
updateFineCalculator();
viewFineAndPaymentRecords();

subscribeToTableChanges({
  channelName: 'fine-management',
  tableNames: ['fines', 'payment_requests', 'profiles'],
  onChange: viewFineAndPaymentRecords,
});

// History tab (Module 4): every closed fine and answered payment request
startHistoryTab({ loadHistoryItems: () => loadFineHistory(), realtimeTables: ['fines', 'payment_requests'], showPerson: true });
```

## `pages/staff/fines-management.html`

Fine Management page. (page body; the build adds the shared `<head>` and layout)

```html
<!-- title: Fine Management | layout: application | script: staff/fines-management-page.js -->
<div class="page-header">
  <div>
    <h2>Fine management</h2>
    <p>Create, edit and delete fines, confirm students' payment requests and generate the fine report.</p>
  </div>
  <button class="button button-primary" id="create-fine-button"><i data-lucide="file-plus-2"></i> Create fine</button>
</div>

<div class="tab-list" role="tablist" aria-label="Fine management sections" id="fine-management-tabs">
  <button class="tab-button" role="tab" id="fines-tab" aria-controls="fines-panel" aria-selected="true" data-tab-key="fines">Fine &amp; payment records <span class="tab-count" id="pending-requests-count">0</span></button>
  <button class="tab-button" role="tab" id="report-tab" aria-controls="report-panel" aria-selected="false" tabindex="-1" data-tab-key="report">Fine report</button>
  <button class="tab-button" role="tab" id="calculator-tab" aria-controls="calculator-panel" aria-selected="false" tabindex="-1" data-tab-key="calculator">Calculator &amp; rules</button>
  <button class="tab-button" role="tab" id="module-history-tab" aria-controls="module-history-panel" aria-selected="false" tabindex="-1" data-tab-key="module-history"><i data-lucide="history"></i> History</button>
</div>

<!-- Flowchart 4.2 Staff (+ 4.3 / 4.4 actions) -->
<section id="fines-panel" role="tabpanel" aria-labelledby="fines-tab" class="card">
  <div class="filter-bar">
    <div class="search-bar"><i data-lucide="search"></i>
      <label for="fine-search-input" class="visually-hidden">Search fines</label>
      <input class="form-input" id="fine-search-input" type="search" placeholder="Student name or ID">
    </div>
    <label for="payment-status-filter" class="visually-hidden">Payment status</label>
    <select class="form-select" id="payment-status-filter">
      <option value="">All payment statuses</option><option value="pending">Payment pending</option><option value="unpaid">Unpaid</option><option value="paid">Paid</option><option value="waived">Waived</option>
    </select>
  </div>
  <div class="table-wrapper" id="fines-container" aria-live="polite"></div>
</section>

<!-- Flowchart 4.5 Staff -->
<section id="report-panel" role="tabpanel" aria-labelledby="report-tab" hidden>
  <div class="card no-print" style="margin-bottom:1rem">
    <div class="cluster-between">
      <p class="text-muted" style="margin:0">Totals of every fine and payment record in the library.</p>
      <div class="cluster">
        <button class="button button-primary" id="generate-report-button"><i data-lucide="file-bar-chart"></i> Generate fine report</button>
        <button class="button button-ghost" id="print-report-button" hidden><i data-lucide="printer"></i> Print</button>
      </div>
    </div>
  </div>
  <div id="fine-report-container" aria-live="polite"></div>
</section>

<section id="calculator-panel" role="tabpanel" aria-labelledby="calculator-tab" hidden>
  <div class="grid grid-two-columns">
    <div class="card">
      <div class="card-header"><h3><i data-lucide="calculator" style="width:18px;height:18px;vertical-align:-3px"></i> Overdue fine calculator</h3></div>
      <form id="fine-calculator-form" class="form-grid has-two-columns">
        <div class="form-field"><label class="form-label" for="calculator-due-date">Due date</label><input class="form-input" type="date" id="calculator-due-date" required></div>
        <div class="form-field"><label class="form-label" for="calculator-return-date">Return date</label><input class="form-input" type="date" id="calculator-return-date" required></div>
      </form>
      <div id="fine-calculator-result" aria-live="polite" style="margin-top:1rem"></div>
    </div>
    <div class="card">
      <div class="card-header"><h3>Library rules</h3></div>
      <form id="library-policies-form" class="form-grid has-two-columns"></form>
    </div>
  </div>
</section>

<!-- History tab: past activity of this module, read live from Supabase (js/core/history-view.js) -->
<section id="module-history-panel" role="tabpanel" aria-labelledby="module-history-tab" hidden>
  <div class="card">
    <div class="card-header"><h2 id="module-history-heading">History</h2></div>
    <p class="text-muted" style="margin-top:0">Every paid, waived or cancelled fine, and every payment request that was approved, rejected or cancelled.</p>
    <div id="module-history-container"></div>
  </div>
</section>
```

## `js/pages/student/fines-and-payments-page.js`

4.1–4.2 Student: My Fines, simulated Pay and the Payment Complete receipt.

```javascript
/**
 * MODULE 4 (Student) — My Fines and My Payments
 *   4.1 Student  Pay Fine (simulated payment: choose a method → Pay → "Payment Complete" receipt)
 *   4.2 Student  View My Fines
 */
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  FINE_TYPE_LABELS, PAYMENT_METHOD_LABELS, STUDENT_PAYMENT_METHODS, getFinePaymentStatus, payFine, retrieveOwnFineAndPaymentRecords,
} from '../../modules/module-4-fines-and-payments.js';
import {
  createStatusBadge, escapeHtml, fetchLibraryPolicies, formatCurrency, formatDate, formatDateTime,
  getErrorMessage, icon, openModal, refreshIcons, renderEmptyState, renderLoadingState, setButtonLoading, setupTabs,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadFineHistory } from '../../core/history-sources.js';

// Start → Open My Fines (Open Fine Module / Open My Payment Requests use the same page)
const userProfile = await startProtectedPage({ allowedRoles: ['student'], activePageKey: 'fines-and-payments', pageTitle: 'My Fines' });
const libraryPolicies = await fetchLibraryPolicies();
document.getElementById('fine-policy-text').textContent =
  `Overdue fines are ${formatCurrency(libraryPolicies.overdue_fine_per_day)} per day (max ${formatCurrency(libraryPolicies.maximum_fine_per_item)} per book). `
  + 'Choose a payment method and click Pay (payments are simulated for this project).';

let myFines = [];
let myPaymentRequests = [];

/* =====================================================================
   Flowchart 4.2 Student — View My Fines
   Open My Fines → Retrieve Own Fine and Payment Records → Records Found?
     No  → Display No Records Found → End
     Yes → Display Fine Details and Outstanding Balance → Display Payment Status and History → End
   ===================================================================== */
async function viewMyFines() {
  const myFinesContainer = document.getElementById('my-fines-container');
  myFinesContainer.innerHTML = renderLoadingState();

  // Retrieve Own Fine and Payment Records
  let fineAndPaymentRecords;
  try {
    fineAndPaymentRecords = await retrieveOwnFineAndPaymentRecords(userProfile.id);
  } catch (loadError) {
    myFinesContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load your fines', message: getErrorMessage(loadError) });
    refreshIcons();
    return;
  }
  myFines = fineAndPaymentRecords.fines;
  myPaymentRequests = fineAndPaymentRecords.paymentRequests;

  // Decision: Records Found?
  const noRecordsElement = document.getElementById('no-fine-records');
  const recordsContent = document.getElementById('fine-records-content');
  if (myFines.length === 0 && myPaymentRequests.length === 0) {
    // No → Display No Records Found
    noRecordsElement.innerHTML = `<div class="card">${renderEmptyState({ iconName: 'party-popper', title: 'No records found', message: 'You have no fines. Keep returning books on time!' })}</div>`;
    noRecordsElement.hidden = false;
    recordsContent.hidden = true;
    refreshIcons();
    return;
  }
  noRecordsElement.hidden = true;
  recordsContent.hidden = false;

  // Yes → Display Fine Details and Outstanding Balance
  displayFineDetailsAndOutstandingBalance(fineAndPaymentRecords.outstandingBalance);
  // → Display Payment Status and History
  displayPaymentStatusAndHistory();
}

function displayFineDetailsAndOutstandingBalance(outstandingBalance) {
  document.getElementById('outstanding-balance-chip').textContent = `Outstanding: ${formatCurrency(outstandingBalance)}`;
  const myFinesContainer = document.getElementById('my-fines-container');
  if (myFines.length === 0) {
    myFinesContainer.innerHTML = '<p class="text-muted">No fines.</p>';
    return;
  }
  myFinesContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Your fines</caption>
      <thead><tr><th>Type</th><th>Details</th><th>Issued</th><th>Amount</th><th>Payment status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${myFines.map((fine) => {
        const paymentStatus = getFinePaymentStatus(fine, myPaymentRequests);
        const bookTitle = fine.borrowings?.book_items?.books?.title;
        return `
        <tr>
          <td data-label="Type">${escapeHtml(FINE_TYPE_LABELS[fine.fine_type] || fine.fine_type)}</td>
          <td data-label="Details">${bookTitle ? `<span class="table-primary-text">${escapeHtml(bookTitle)}</span><br>` : ''}<small>${escapeHtml(fine.fine_reason || '')}</small></td>
          <td data-label="Issued">${formatDate(fine.issued_at)}</td>
          <td data-label="Amount"><strong>${formatCurrency(fine.fine_amount)}</strong></td>
          <td data-label="Payment status">${createStatusBadge(paymentStatus, paymentStatus === 'pending' ? 'Payment pending' : null)}</td>
          <td class="table-actions">${paymentStatus === 'unpaid'
            ? `<button class="button button-primary button-small" data-pay-fine="${fine.id}">${icon('credit-card')} Pay</button>` : ''}</td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
  refreshIcons();
}

function displayPaymentStatusAndHistory() {
  const paymentRequestsContainer = document.getElementById('payment-requests-container');
  if (myPaymentRequests.length === 0) {
    paymentRequestsContainer.innerHTML = '<p class="text-muted">No payments yet. Use "Pay" on a fine above.</p>';
    return;
  }
  paymentRequestsContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Your payments</caption>
      <thead><tr><th>Paid on</th><th>Method</th><th>Receipt no.</th><th>Amount</th><th>Status</th></tr></thead>
      <tbody>${myPaymentRequests.map((paymentRequest) => `
        <tr>
          <td data-label="Paid on">${formatDateTime(paymentRequest.created_at)}</td>
          <td data-label="Method">${escapeHtml(PAYMENT_METHOD_LABELS[paymentRequest.payment_method])}</td>
          <td data-label="Receipt no."><small>${escapeHtml(paymentRequest.payment_reference)}</small></td>
          <td data-label="Amount">${formatCurrency(paymentRequest.payment_amount)}</td>
          <td data-label="Status">${createStatusBadge(paymentRequest.request_status, paymentRequest.request_status === 'approved' ? 'Paid' : null)}</td>
        </tr>`).join('')}</tbody>
    </table>`;
  refreshIcons();
}

/* =====================================================================
   Flowchart 4.1 Student — Pay Fine (SIMULATED online payment)
   Select Outstanding Fine → Choose Payment Method → Pay
     no method chosen → Show Error Message → back to Choose Payment Method
     → (database) mock transaction reference, fine set to Paid, balance updated
     → Display "Payment Complete" receipt → End
   ===================================================================== */
async function payFineFlow(fine) {
  const fineLabel = `${FINE_TYPE_LABELS[fine.fine_type] || fine.fine_type} fine`;
  const { modalElement, closeModal } = openModal({
    title: 'Pay fine',
    bodyHtml: `
      <dl class="detail-list" style="margin-bottom:1rem">
        <dt>Fine</dt><dd>${escapeHtml(fineLabel)}${fine.fine_reason ? ` — ${escapeHtml(fine.fine_reason)}` : ''}</dd>
        <dt>Amount to pay</dt><dd><strong>${formatCurrency(fine.fine_amount)}</strong></dd>
      </dl>
      <form id="pay-fine-form" novalidate>
        <fieldset class="form-field" style="border:none;padding:0;margin:0">
          <legend class="form-label">Payment method</legend>
          ${STUDENT_PAYMENT_METHODS.map((paymentMethod) => `
            <label class="cluster" style="gap:0.5rem;padding:0.4rem 0"><input type="radio" name="payment_method" value="${paymentMethod}"> ${escapeHtml(PAYMENT_METHOD_LABELS[paymentMethod])}</label>`).join('')}
          <span class="form-error" data-error-for="payment_method" hidden></span>
        </fieldset>
        <p class="form-help">This is a simulated payment for the project: no money is taken.</p>
      </form>`,
    footerHtml: `<button class="button button-secondary" data-close-modal>Cancel</button>
                 <button class="button button-primary" type="submit" form="pay-fine-form" id="pay-now-button">${icon('credit-card')} Pay ${formatCurrency(fine.fine_amount)}</button>`,
  });
  refreshIcons();

  modalElement.querySelector('#pay-fine-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const paymentMethod = event.target.querySelector('input[name="payment_method"]:checked')?.value;
    const errorElement = event.target.querySelector('[data-error-for="payment_method"]');
    errorElement.textContent = paymentMethod ? '' : 'Choose a payment method.';
    errorElement.hidden = Boolean(paymentMethod);
    if (!paymentMethod) return; // back to Choose Payment Method

    const payButton = modalElement.querySelector('#pay-now-button');
    setButtonLoading(payButton, true, 'Processing payment…');
    try {
      const receipt = await payFine(fine.id, paymentMethod);
      closeModal();
      showPaymentCompleteReceipt(receipt, fineLabel);
      viewMyFines();
    } catch (paymentError) {
      setButtonLoading(payButton, false);
      errorElement.textContent = getErrorMessage(paymentError);
      errorElement.hidden = false;
    }
  });
}

/** Output: Display "Payment Complete" with the receipt details */
function showPaymentCompleteReceipt(receipt, fineLabel) {
  openModal({
    title: 'Payment Complete',
    bodyHtml: `
      <div class="notice is-success" style="margin-bottom:1rem">${icon('circle-check')}<p><strong>Thank you! Your fine is paid.</strong></p></div>
      <h3 style="margin:0 0 0.75rem">Library Tracker — payment receipt</h3>
      <dl class="detail-list" id="payment-receipt">
        <dt>Receipt no.</dt><dd><strong>${escapeHtml(receipt.payment_reference)}</strong></dd>
        <dt>Paid for</dt><dd>${escapeHtml(fineLabel)}${receipt.fine_reason ? ` — ${escapeHtml(receipt.fine_reason)}` : ''}</dd>
        <dt>Amount paid</dt><dd>${formatCurrency(receipt.payment_amount)}</dd>
        <dt>Payment method</dt><dd>${escapeHtml(PAYMENT_METHOD_LABELS[receipt.payment_method])}</dd>
        <dt>Date and time</dt><dd>${escapeHtml(formatDateTime(receipt.paid_at))}</dd>
        <dt>Paid by</dt><dd>${escapeHtml(userProfile.full_name)} (${escapeHtml(userProfile.library_identifier)})</dd>
        <dt>Outstanding balance now</dt><dd>${formatCurrency(receipt.outstanding_balance)}</dd>
      </dl>`,
    footerHtml: `<button class="button button-secondary" id="print-receipt-button">${icon('printer')} Print receipt</button>
                 <button class="button button-primary" data-close-modal>Done</button>`,
  }).modalElement.querySelector('#print-receipt-button').addEventListener('click', () => {
    document.body.classList.add('is-printing-receipt'); // css/pages.css prints only the receipt
    window.print();
    document.body.classList.remove('is-printing-receipt');
  });
  refreshIcons();
}

/* ---------------- Input: Select Outstanding Fine ---------------- */
document.getElementById('my-fines-container').addEventListener('click', (event) => {
  const payButton = event.target.closest('[data-pay-fine]');
  if (payButton) payFineFlow(myFines.find((fine) => fine.id === payButton.dataset.payFine));
});

/* ---------------- Start ---------------- */
viewMyFines();

subscribeToTableChanges({
  channelName: 'my-fines',
  tableNames: ['fines', 'payment_requests', 'profiles'],
  onChange: viewMyFines,
});

// History tab (Module 4): paid / waived / cancelled fines and answered payment requests
setupTabs(document.getElementById('module-tabs'));
startHistoryTab({ loadHistoryItems: () => loadFineHistory({ userId: userProfile.id }), realtimeTables: ['fines', 'payment_requests'] });
```

## `pages/student/fines-and-payments.html`

My Fines page. (page body; the build adds the shared `<head>` and layout)

```html
<!-- title: My Fines | layout: application | script: student/fines-and-payments-page.js -->
<div class="page-header">
  <div>
    <h2>My fines &amp; payments</h2>
    <p id="fine-policy-text">Pay your fines online. Payments here are simulated for this project.</p>
  </div>
</div>

<div class="tab-list" role="tablist" aria-label="Sections" id="module-tabs">
  <button class="tab-button" role="tab" id="main-tab" aria-controls="main-panel" aria-selected="true" data-tab-key="main">My fines</button>
  <button class="tab-button" role="tab" id="module-history-tab" aria-controls="module-history-panel" aria-selected="false" tabindex="-1" data-tab-key="module-history"><i data-lucide="history"></i> History</button>
</div>

<section id="main-panel" role="tabpanel" aria-labelledby="main-tab">
<!-- Flowchart 4.2 Student: Records Found? → No -->
<div id="no-fine-records" hidden></div>

<div id="fine-records-content">
  <!-- Display Fine Details and Outstanding Balance -->
  <section class="card" aria-labelledby="my-fines-heading" style="margin-bottom:1.25rem">
    <div class="card-header">
      <h3 id="my-fines-heading">Fine details</h3>
      <span class="chip" id="outstanding-balance-chip">Outstanding: RM 0.00</span>
    </div>
    <div class="table-wrapper" id="my-fines-container" aria-live="polite"></div>
  </section>

  <!-- Display Payment Status and History: every payment with its receipt number -->
  <section class="card" aria-labelledby="payment-requests-heading">
    <div class="card-header"><h3 id="payment-requests-heading">My payments</h3></div>
    <div class="table-wrapper" id="payment-requests-container" aria-live="polite"></div>
  </section>
</div>
</section>

<!-- History tab: past activity of this module, read live from Supabase (js/core/history-view.js) -->
<section id="module-history-panel" role="tabpanel" aria-labelledby="module-history-tab" hidden>
  <div class="card">
    <div class="card-header"><h2 id="module-history-heading">History</h2></div>
    <p class="text-muted" style="margin-top:0">Fines that are paid, waived or cancelled, and every payment you made.</p>
    <div id="module-history-container"></div>
  </div>
</section>
```
